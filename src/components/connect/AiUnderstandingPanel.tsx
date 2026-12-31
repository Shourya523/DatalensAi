"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Database,
  Edit3,
  GitBranch,
  HelpCircle,
  History,
  Layers,
  List,
  Loader2,
  Network,
  Plus,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  Sigma,
  Sparkles,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import {
  saveUnderstandingDraftAction,
  type GenerationProgressStep,
} from "@/src/actions/understanding";
import {
  OnboardingProgressCard,
  type OnboardingProgressState,
} from "./OnboardingProgressCard";
import { UnderstandingGraphCanvas } from "@/src/components/knowledge-graph/UnderstandingGraphCanvas";
import { estimateStage1Usage } from "@/src/lib/credits/estimate";
import {
  countUnderstandingReviewStats,
  explainColumnConfidence,
  explainTableConfidence,
} from "@/src/lib/intelligence/understanding-core";
import type {
  DatabaseUnderstanding,
  UnderstandingRevision,
  UnderstandingSectionKey,
  UnderstandingSessionDTO,
} from "@/src/lib/intelligence/understanding-types";
import { Button } from "@/src/components/ui/button";
import { Input } from "@/src/components/ui/input";
import { cn } from "@/src/lib/utils";

const SECTIONS: Array<{
  key: UnderstandingSectionKey;
  short: string;
  label: string;
  hint: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { key: "overview", short: "A", label: "Overview", hint: "Domain & purpose", icon: Database },
  { key: "tables", short: "B", label: "Tables & Columns", hint: "Entities & fields", icon: Layers },
  { key: "relationships", short: "C", label: "Relationships", hint: "FK & logical links", icon: GitBranch },
  { key: "metrics", short: "D", label: "Metrics", hint: "KPIs & formulas", icon: Sigma },
  { key: "rules", short: "E", label: "Business Rules", hint: "Logic & lifecycles", icon: BookOpen },
  { key: "ambiguities", short: "F", label: "Ambiguities", hint: "Clarifications", icon: HelpCircle },
  { key: "context", short: "G", label: "Extra Context", hint: "Org & glossary", icon: Edit3 },
];

export function AiUnderstandingPanel({
  session,
  onBack,
}: {
  session: UnderstandingSessionDTO;
  onBack?: () => void;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<DatabaseUnderstanding>(session.userDraft);
  const [revisions, setRevisions] = useState<UnderstandingRevision[]>(session.revisions ?? []);
  const [activeSection, setActiveSection] = useState<UnderstandingSectionKey>("overview");
  const [viewMode, setViewMode] = useState<"sections" | "graph">("sections");
  const [tableSearch, setTableSearch] = useState("");
  const [tableFilter, setTableFilter] = useState<"all" | "low" | "unverified">("all");
  const [expandedTable, setExpandedTable] = useState<string | null>(
    session.userDraft.tables[0]?.key ?? null
  );
  const [showRevisions, setShowRevisions] = useState(false);

  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("saved");
  const [lastSavedAt, setLastSavedAt] = useState<string>(session.updatedAt);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingNoteRef = useRef<{ section: string; note: string } | undefined>(undefined);
  const isFirstRender = useRef(true);

  const [isGenerating, setIsGenerating] = useState(false);
  const [genSteps, setGenSteps] = useState<GenerationProgressStep[] | null>(null);
  const [genError, setGenError] = useState<string | null>(null);
  const [genProgress, setGenProgress] = useState<OnboardingProgressState | null>(null);

  const [newTerm, setNewTerm] = useState("");
  const [newTermDef, setNewTermDef] = useState("");
  const [newTermSyns, setNewTermSyns] = useState("");

  const stats = useMemo(() => countUnderstandingReviewStats(draft), [draft]);
  const usageEst = useMemo(
    () =>
      estimateStage1Usage({
        tableCount: draft.tables.length,
        columnCount: draft.tables.reduce((acc, t) => acc + t.columns.length, 0),
        relationshipCount: draft.relationships.length,
        metricCount: draft.metrics.filter((m) => m.included).length,
        ruleCount: draft.rules.length,
        extraContextChars:
          draft.additionalContext.organizationDescription.length +
          draft.additionalContext.calculationRules.length +
          draft.additionalContext.abbreviations.length,
      }),
    [draft]
  );
  const activeIdx = SECTIONS.findIndex((s) => s.key === activeSection);
  const prevSec = activeIdx > 0 ? SECTIONS[activeIdx - 1] : null;
  const nextSec = activeIdx < SECTIONS.length - 1 ? SECTIONS[activeIdx + 1] : null;

  // Debounced autosave keeping original AI draft separate in Neon
  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }
    setSaveState("saving");
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(async () => {
      const note = pendingNoteRef.current;
      pendingNoteRef.current = undefined;
      const res = await saveUnderstandingDraftAction(session.connectionId, draft, note);
      if (res.success) {
        setSaveState("saved");
        if (res.updatedAt) setLastSavedAt(res.updatedAt);
        if (note) {
          setRevisions((prev) => [
            ...prev.slice(-49),
            { at: res.updatedAt ?? new Date().toISOString(), ...note },
          ]);
        }
      } else {
        setSaveState("error");
      }
    }, 650);

    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, [draft, session.connectionId]);

  const mutate = (
    updater: (prev: DatabaseUnderstanding) => DatabaseUnderstanding,
    section: string,
    note?: string
  ) => {
    if (note) pendingNoteRef.current = { section, note };
    setDraft(updater);
  };

  const toggleSectionApproved = (key: UnderstandingSectionKey) => {
    mutate(
      (prev) => {
        const has = prev.approvedSections.includes(key);
        return {
          ...prev,
          approvedSections: has
            ? prev.approvedSections.filter((s) => s !== key)
            : [...prev.approvedSections, key],
        };
      },
      key,
      `${draft.approvedSections.includes(key) ? "Unapproved" : "Approved"} ${key} section`
    );
  };

  const handleResetToAi = () => {
    mutate(() => session.aiDraft, "overview", "Reset draft to original AI interpretation");
    toast.success("Restored original AI draft.");
  };

  const handleApproveAndGenerate = async () => {
    setIsGenerating(true);
    setGenError(null);
    setGenSteps(null);
    const startedAt = Date.now();
    setGenProgress({
      step: 1,
      totalSteps: 4,
      percent: 12,
      label: "Saving Dictionary & Rules",
      detail: "Starting workspace generation stream…",
      elapsedSec: 0,
    });
    const timer = setInterval(() => {
      const elapsedSec = Math.floor((Date.now() - startedAt) / 1000);
      setGenProgress((prev) => (prev ? { ...prev, elapsedSec } : prev));
    }, 1000);

    try {
      const response = await fetch("/api/connect/generate-stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ connectionId: session.connectionId, draft }),
      });

      if (!response.ok || !response.body) {
        clearInterval(timer);
        setGenProgress(null);
        setGenError("Workspace generation failed to start.");
        setIsGenerating(false);
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let finalSteps: GenerationProgressStep[] | undefined;
      let streamError: string | undefined;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line) continue;
          try {
            const ev = JSON.parse(line);
            const elapsedSec = Math.floor((Date.now() - startedAt) / 1000);
            if (ev.type === "progress") {
              setGenProgress({
                step: ev.step,
                totalSteps: ev.totalSteps,
                percent: ev.percent,
                label: ev.label,
                detail: ev.detail,
                elapsedSec,
              });
            } else if (ev.type === "done" && ev.steps) {
              finalSteps = ev.steps as GenerationProgressStep[];
            } else if (ev.type === "error") {
              streamError = ev.error || "Workspace generation failed.";
            }
          } catch {
            // ignore partial chunk
          }
        }
      }

      clearInterval(timer);
      if (streamError || !finalSteps) {
        setGenProgress(null);
        setGenError(streamError || "Workspace generation failed.");
        setIsGenerating(false);
        return;
      }
      setGenSteps(finalSteps);
      try {
        localStorage.setItem("last_connection_id", session.connectionId);
        window.dispatchEvent(new CustomEvent("datalens:connections-updated"));
        window.dispatchEvent(new CustomEvent("datalens:credits-updated"));
      } catch {
        // ignore
      }
      toast.success("Workspace generated from your approved understanding!");
      setIsGenerating(false);
    } catch (err: unknown) {
      clearInterval(timer);
      setGenProgress(null);
      setGenError(err instanceof Error ? err.message : "Failed to generate workspace.");
      setIsGenerating(false);
    }
  };

  const filteredTables = useMemo(() => {
    const q = tableSearch.trim().toLowerCase();
    return draft.tables.filter((t) => {
      if (tableFilter === "low" && t.confidence >= 0.75) return false;
      if (tableFilter === "unverified" && t.verified) return false;
      if (!q) return true;
      return (
        t.key.toLowerCase().includes(q) ||
        t.domain.toLowerCase().includes(q) ||
        t.purpose.toLowerCase().includes(q) ||
        t.columns.some((c) => c.name.toLowerCase().includes(q))
      );
    });
  }, [draft.tables, tableSearch, tableFilter]);

  return (
    <>
      {/* Award-winning faint ambient backdrop: layered emerald blurred gradients + fine fractal noise */}
      <div className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-background dark:bg-[#0c0e0d]">
        <div className="absolute -top-40 -left-32 h-[540px] w-[540px] rounded-full bg-emerald-500/[0.13] dark:bg-emerald-500/[0.14] blur-[140px]" />
        <div className="absolute top-[28%] -right-40 h-[500px] w-[500px] rounded-full bg-primary/[0.09] dark:bg-emerald-400/[0.09] blur-[150px]" />
        <div className="absolute -bottom-48 left-[22%] h-[460px] w-[620px] rounded-full bg-teal-500/[0.07] dark:bg-emerald-600/[0.09] blur-[150px]" />
        <div className="datalens-noise-overlay absolute inset-0 opacity-[0.03] dark:opacity-[0.048] mix-blend-overlay" />
      </div>

      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
        className="relative w-full space-y-6 pb-28"
      >
        {/* 4-Step Onboarding Rail (matches Stage 2 Dashboard Intent) */}
        <div className="flex flex-wrap items-center justify-between gap-4 px-1">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 text-muted-foreground">
              <CheckCircle2 className="w-3.5 h-3.5 text-primary" /> 1. Connect
            </span>
            <ChevronRight className="w-3.5 h-3.5 text-muted-foreground/40" />
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-primary/12 text-primary border border-primary/25 font-medium">
              <span className="w-1.5 h-1.5 rounded-full bg-primary" />
              2. Review &amp; Enrich
            </span>
            <ChevronRight className="w-3.5 h-3.5 text-muted-foreground/40" />
            <span className="text-muted-foreground/70">3. Dashboard Intent</span>
            <ChevronRight className="w-3.5 h-3.5 text-muted-foreground/40" />
            <span className="text-muted-foreground/70">4. Generate</span>
          </div>

          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1 rounded-full bg-zinc-200/70 dark:bg-zinc-800/70 text-muted-foreground border border-border/60 dark:border-white/[0.08]">
              <ShieldCheck className="w-3 h-3 text-primary" />
              {session.dialect.toUpperCase()} · {session.environment}
            </span>
          </div>
        </div>

        {/* Soft Charcoal Staging Header */}
        <div className="rounded-2xl border border-border/70 dark:border-white/[0.08] bg-card/80 dark:bg-zinc-900/60 backdrop-blur-xl p-5 sm:p-6 space-y-5 shadow-[0_8px_40px_-20px_rgba(0,0,0,0.45)]">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
            <div className="space-y-1">
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-primary">
                Staging Draft · Before Workspace Generation
              </p>
              <h1 className="text-2xl sm:text-[26px] font-semibold tracking-tight text-foreground">
                {session.connectionName}
              </h1>
              <p className="text-xs sm:text-[13px] text-muted-foreground max-w-2xl leading-relaxed">
                Review what DataLens learned from your schema before we build your Dictionary, RAG index, Quality Audit, and Dashboard. Every edit autosaves separately from the original AI draft.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowRevisions((v) => !v)}
                className="h-8 gap-1.5 text-xs rounded-lg border-border/70 dark:border-white/[0.09] bg-background/60 dark:bg-zinc-800/60 hover:bg-zinc-800"
              >
                <History className="w-3.5 h-3.5 text-muted-foreground" />
                Revisions
                <span className="text-[10px] px-1.5 rounded bg-secondary dark:bg-zinc-700/70 tabular-nums">{revisions.length}</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={handleResetToAi}
                className="h-8 gap-1.5 text-xs rounded-lg border-border/70 dark:border-white/[0.09] bg-background/60 dark:bg-zinc-800/60 hover:bg-zinc-800"
              >
                <RotateCcw className="w-3.5 h-3.5 text-muted-foreground" />
                Reset to AI
              </Button>
            </div>
          </div>

          {/* Clean Metrics Strip + Emerald Progress Bar */}
          <div className="pt-4 border-t border-border/50 dark:border-white/[0.07] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-6 text-xs tabular-nums">
                <div>
                  <span className="text-muted-foreground">Sections approved</span>{" "}
                  <span className="font-semibold text-foreground ml-1">
                    {stats.approvedCount}/{stats.totalSections}
                  </span>
                </div>
                <div>
                  <span className="text-muted-foreground">Tables verified</span>{" "}
                  <span className="font-semibold text-foreground ml-1">
                    {stats.verifiedTables}/{stats.totalTables}
                  </span>
                </div>
                {stats.openAmbiguities > 0 && (
                  <span className="text-amber-600 dark:text-amber-400 font-medium">
                    {stats.openAmbiguities} clarification{stats.openAmbiguities !== 1 ? "s" : ""} open
                  </span>
                )}
                {stats.lowConfidenceTables > 0 && (
                  <span className="text-muted-foreground font-medium">
                    {stats.lowConfidenceTables} low confidence
                  </span>
                )}
              </div>
              <span className="text-xs font-semibold tabular-nums text-primary">
                {stats.progressPct}% reviewed
              </span>
            </div>

            <div className="h-1.5 w-full rounded-full bg-secondary/80 dark:bg-zinc-800/90 overflow-hidden">
              <motion.div
                className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-400"
                initial={{ width: 0 }}
                animate={{ width: `${Math.max(4, stats.progressPct)}%` }}
                transition={{ duration: 0.35 }}
              />
            </div>
          </div>

          {showRevisions && (
            <div className="rounded-xl border border-border/60 dark:border-white/[0.07] bg-background/60 dark:bg-zinc-950/50 p-3.5 max-h-44 overflow-y-auto no-scrollbar space-y-1.5 text-[11px]">
              {revisions.slice().reverse().map((r, i) => (
                <div key={i} className="flex items-center justify-between gap-3">
                  <span className="truncate text-foreground/85">
                    <span className="font-mono text-primary mr-2">[{r.section}]</span>
                    {r.note}
                  </span>
                  <span className="text-muted-foreground tabular-nums shrink-0">
                    {new Date(r.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

      {/* View Mode Switcher + Horizontal Step Pills (identical layout to Stage 2 / Step 3) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center rounded-xl border border-border/70 dark:border-white/[0.09] bg-card/60 dark:bg-zinc-900/60 p-0.5 shrink-0">
          <button
            type="button"
            onClick={() => setViewMode("sections")}
            className={cn(
              "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors",
              viewMode === "sections"
                ? "bg-foreground text-background shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            <List className="w-3.5 h-3.5" />
            Sections
          </button>
          <button
            type="button"
            onClick={() => setViewMode("graph")}
            className={cn(
              "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors",
              viewMode === "graph"
                ? "bg-emerald-600 text-white shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            <Network className="w-3.5 h-3.5" />
            Knowledge Graph
          </button>
        </div>

      </div>

      {viewMode === "graph" ? (
        <div className="fixed inset-0 z-50 bg-background">
          <UnderstandingGraphCanvas
            mode="onboarding"
            connectionId={session.connectionId}
            connectionName={session.connectionName}
            draft={draft}
            aiDraft={session.aiDraft}
            revisions={revisions}
            onChangeDraft={(next, note) => mutate(() => next, "knowledge_graph", note)}
            onResetToAi={handleResetToAi}
            onExitGraph={() => setViewMode("sections")}
            onApproveOnboarding={() => {
              setViewMode("sections");
              handleApproveAndGenerate();
            }}
          />
        </div>
      ) : (
      <>
      <div className="flex flex-wrap gap-1.5">
        {SECTIONS.map((sec) => {
          const isActive = activeSection === sec.key;
          const approved = draft.approvedSections.includes(sec.key);
          const badge =
            sec.key === "tables"
              ? draft.tables.length
              : sec.key === "relationships"
                ? draft.relationships.length
                : sec.key === "metrics"
                  ? draft.metrics.filter((m) => m.included).length
                  : sec.key === "rules"
                    ? draft.rules.length
                    : sec.key === "ambiguities"
                      ? draft.ambiguities.filter((a) => a.status === "open").length
                      : null;

          return (
            <button
              key={sec.key}
              type="button"
              onClick={() => setActiveSection(sec.key)}
              className={cn(
                "inline-flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors",
                isActive
                  ? "bg-primary/12 border-primary/30 text-foreground"
                  : "border-transparent bg-card/40 dark:bg-zinc-900/40 text-muted-foreground hover:text-foreground hover:bg-zinc-800/40"
              )}
            >
              <span className={cn("text-[10px] font-mono", isActive ? "text-primary" : "text-muted-foreground/70")}>
                {sec.short}
              </span>
              {sec.label}
              {badge !== null && (
                <span
                  className={cn(
                    "text-[10px] px-1.5 py-0.5 rounded-md tabular-nums",
                    sec.key === "ambiguities" && badge > 0
                      ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                      : "bg-secondary/80 text-muted-foreground"
                  )}
                >
                  {badge}
                </span>
              )}
              {approved && <CheckCircle2 className="w-3 h-3 text-primary" />}
            </button>
          );
        })}
      </div>

      {/* Main Split: Active Section Canvas (2/3) + Live Review Summary (1/3) — mirrors Step 3 */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        <div className="lg:col-span-2 min-w-0">
          <AnimatePresence mode="wait">
            <motion.div
              key={activeSection}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16 }}
              className="rounded-2xl border border-border/70 dark:border-white/[0.08] bg-card/80 dark:bg-zinc-900/55 backdrop-blur-xl p-5 sm:p-6 space-y-5 shadow-[0_8px_40px_-22px_rgba(0,0,0,0.45)]"
            >
              {/* Section Header */}
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-border/50">
                <div>
                  <h2 className="text-base font-semibold tracking-tight text-foreground">
                    {SECTIONS[activeIdx]?.label}
                  </h2>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {SECTIONS[activeIdx]?.hint} — click any field to edit.
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => toggleSectionApproved(activeSection)}
                  className={cn(
                    "h-8 text-xs rounded-lg gap-1.5 transition-colors",
                    draft.approvedSections.includes(activeSection) &&
                      "bg-primary/12 border-primary/30 text-primary hover:bg-primary/20"
                  )}
                >
                  <Check className="w-3.5 h-3.5" />
                  {draft.approvedSections.includes(activeSection) ? "Approved" : "Approve Section"}
                </Button>
              </div>

              {/* 1. OVERVIEW */}
              {activeSection === "overview" && (
                <div className="space-y-4">
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-medium text-muted-foreground">
                      Database Summary
                    </label>
                    <textarea
                      rows={4}
                      value={draft.overview.summary}
                      onChange={(e) =>
                        mutate(
                          (prev) => ({ ...prev, overview: { ...prev.overview, summary: e.target.value } }),
                          "overview",
                          "Edited database summary"
                        )
                      }
                      className="w-full rounded-xl border border-border/70 bg-background/70 p-3.5 text-[13px] leading-relaxed focus:outline-none focus:ring-2 focus:ring-primary/25 focus:border-primary/40"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <label className="text-[11px] font-medium text-muted-foreground">
                        Business Domain
                      </label>
                      <Input
                        value={draft.overview.businessDomain}
                        onChange={(e) =>
                          mutate(
                            (prev) => ({ ...prev, overview: { ...prev.overview, businessDomain: e.target.value } }),
                            "overview"
                          )
                        }
                        className="h-10 text-[13px] bg-background/70"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-[11px] font-medium text-muted-foreground">
                        Primary Use Case
                      </label>
                      <Input
                        value={draft.overview.likelyUseCase}
                        onChange={(e) =>
                          mutate(
                            (prev) => ({ ...prev, overview: { ...prev.overview, likelyUseCase: e.target.value } }),
                            "overview"
                          )
                        }
                        className="h-10 text-[13px] bg-background/70"
                      />
                    </div>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs text-muted-foreground hover:text-foreground cursor-pointer pt-1">
                    <input
                      type="checkbox"
                      checked={draft.overview.verified}
                      onChange={(e) =>
                        mutate(
                          (prev) => ({
                            ...prev,
                            overview: {
                              ...prev.overview,
                              verified: e.target.checked,
                              confidence: e.target.checked ? 1 : prev.overview.confidence,
                            },
                          }),
                          "overview",
                          e.target.checked ? "Verified overview" : "Marked overview unverified"
                        )
                      }
                      className="rounded accent-emerald-500"
                    />
                    <span>Mark database overview as verified</span>
                  </label>
                </div>
              )}

              {/* 2. TABLES & COLUMNS (no cramped inner scroll box — clean natural flow!) */}
              {activeSection === "tables" && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative flex-1 min-w-[220px]">
                      <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                      <Input
                        value={tableSearch}
                        onChange={(e) => setTableSearch(e.target.value)}
                        placeholder="Search tables or columns…"
                        className="h-9 pl-9 text-xs bg-background/70"
                      />
                    </div>
                    <div className="inline-flex items-center p-0.5 rounded-lg bg-secondary/50 border border-border/50">
                      {(["all", "unverified", "low"] as const).map((f) => (
                        <button
                          key={f}
                          type="button"
                          onClick={() => setTableFilter(f)}
                          className={cn(
                            "px-3 py-1 rounded-md text-[11px] font-medium capitalize transition-colors",
                            tableFilter === f
                              ? "bg-background text-foreground shadow-xs"
                              : "text-muted-foreground hover:text-foreground"
                          )}
                        >
                          {f === "low" ? "Low conf." : f}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-3">
                    {filteredTables.map((t) => {
                      const open = expandedTable === t.key;
                      const tableReasons = explainTableConfidence(t, draft.relationships);
                      const isLowConfTable = !t.verified && t.confidence < 0.75;
                      return (
                        <div
                          key={t.key}
                          className={cn(
                            "rounded-xl border transition-colors overflow-hidden",
                            open
                              ? "border-primary/25 bg-zinc-800/35"
                              : "border-border/60 dark:border-white/[0.07] bg-background/40 dark:bg-zinc-800/20 hover:bg-background/60 dark:hover:bg-zinc-800/35"
                          )}
                        >
                          <button
                            type="button"
                            onClick={() => setExpandedTable(open ? null : t.key)}
                            className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              {open ? (
                                <ChevronDown className="w-4 h-4 text-primary shrink-0" />
                              ) : (
                                <ChevronRight className="w-4 h-4 text-muted-foreground/60 shrink-0" />
                              )}
                              <div className="min-w-0">
                                <div className="flex items-center gap-2 min-w-0">
                                  <span className="font-mono text-[13px] font-semibold truncate">{t.key}</span>
                                  <span className="hidden sm:inline-flex text-[10px] px-2 py-0.5 rounded-full bg-secondary/80 text-muted-foreground shrink-0">
                                    {t.domain}
                                  </span>
                                  <span className="text-[11px] text-muted-foreground tabular-nums shrink-0">
                                    {t.columns.length} cols
                                  </span>
                                </div>
                                {isLowConfTable && tableReasons[0] && (
                                  <p className="text-[10.5px] text-amber-600/90 dark:text-amber-400/90 truncate mt-0.5">
                                    Why low conf.: {tableReasons[0]}
                                  </p>
                                )}
                              </div>
                            </div>
                            <div className="flex items-center gap-2.5 shrink-0">
                              <span
                                className={cn(
                                  "text-[10px] font-medium px-2 py-0.5 rounded-full tabular-nums",
                                  t.verified
                                    ? "bg-primary/12 text-primary"
                                    : t.confidence < 0.75
                                      ? "bg-amber-500/12 text-amber-600 dark:text-amber-400"
                                      : "bg-secondary/70 text-muted-foreground"
                                )}
                              >
                                {t.verified ? "Verified" : `${Math.round(t.confidence * 100)}% conf.`}
                              </span>
                            </div>
                          </button>

                          {open && (
                            <div className="px-4 pb-4 pt-3 border-t border-border/45 space-y-4 text-xs">
                              {isLowConfTable && tableReasons.length > 0 && (
                                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 space-y-1.5">
                                  <p className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
                                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                    Why this table has lower confidence ({Math.round(t.confidence * 100)}%)
                                  </p>
                                  <ul className="list-disc list-inside space-y-0.5 text-[11px] text-amber-700/90 dark:text-amber-200/90">
                                    {tableReasons.map((reason, idx) => (
                                      <li key={idx}>{reason}</li>
                                    ))}
                                  </ul>
                                </div>
                              )}
                              {!isLowConfTable && t.evidence && t.evidence.length > 0 && (
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-[10px] uppercase tracking-wider text-muted-foreground">Evidence:</span>
                                  {t.evidence.slice(0, 4).map((ev, idx) => (
                                    <span key={idx} className="text-[10px] px-2 py-0.5 rounded-full bg-primary/10 text-primary">
                                      {ev}
                                    </span>
                                  ))}
                                </div>
                              )}
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <div className="space-y-1">
                                  <label className="text-[10.5px] font-medium text-muted-foreground">
                                    Business Domain
                                  </label>
                                  <Input
                                    value={t.domain}
                                    onChange={(e) =>
                                      mutate(
                                        (prev) => ({
                                          ...prev,
                                          tables: prev.tables.map((x) => (x.key === t.key ? { ...x, domain: e.target.value } : x)),
                                        }),
                                        "tables"
                                      )
                                    }
                                    className="h-9 text-xs bg-card/70"
                                  />
                                </div>
                                <div className="space-y-1">
                                  <label className="text-[10.5px] font-medium text-muted-foreground">
                                    Entity Category
                                  </label>
                                  <Input
                                    value={t.category}
                                    onChange={(e) =>
                                      mutate(
                                        (prev) => ({
                                          ...prev,
                                          tables: prev.tables.map((x) => (x.key === t.key ? { ...x, category: e.target.value } : x)),
                                        }),
                                        "tables"
                                      )
                                    }
                                    placeholder="master, transaction, lookup, junction…"
                                    className="h-9 text-xs bg-card/70"
                                  />
                                </div>
                              </div>

                              <div className="space-y-1">
                                <label className="text-[10.5px] font-medium text-muted-foreground">
                                  Business Purpose
                                </label>
                                <textarea
                                  rows={2}
                                  value={t.purpose}
                                  onChange={(e) =>
                                    mutate(
                                      (prev) => ({
                                        ...prev,
                                        tables: prev.tables.map((x) => (x.key === t.key ? { ...x, purpose: e.target.value } : x)),
                                      }),
                                      "tables",
                                      `Edited purpose for ${t.name}`
                                    )
                                  }
                                  className="w-full rounded-lg border border-border/70 bg-card/70 p-2.5 text-xs leading-relaxed focus:outline-none focus:ring-1 focus:ring-primary/40"
                                />
                              </div>

                              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                                <div className="flex-1 space-y-1">
                                  <label className="text-[10.5px] font-medium text-muted-foreground">
                                    Additional Notes (optional)
                                  </label>
                                  <Input
                                    value={t.notes}
                                    onChange={(e) =>
                                      mutate(
                                        (prev) => ({
                                          ...prev,
                                          tables: prev.tables.map((x) => (x.key === t.key ? { ...x, notes: e.target.value } : x)),
                                        }),
                                        "tables"
                                      )
                                    }
                                    placeholder="Caveats, retention rules, ownership…"
                                    className="h-9 text-xs bg-card/70"
                                  />
                                </div>
                                <label className="inline-flex items-center gap-2 h-9 px-3 rounded-lg border border-border/60 bg-card/50 text-xs cursor-pointer shrink-0">
                                  <input
                                    type="checkbox"
                                    checked={t.verified}
                                    onChange={(e) =>
                                      mutate(
                                        (prev) => ({
                                          ...prev,
                                          tables: prev.tables.map((x) =>
                                            x.key === t.key
                                              ? { ...x, verified: e.target.checked, confidence: e.target.checked ? 1 : x.confidence }
                                              : x
                                          ),
                                        }),
                                        "tables",
                                        `${e.target.checked ? "Verified" : "Unverified"} table ${t.name}`
                                      )
                                    }
                                    className="accent-emerald-500"
                                  />
                                  <span>Verified</span>
                                </label>
                              </div>

                              {/* Clean Hairline Column Editor */}
                              <div className="rounded-xl border border-border/50 overflow-x-auto no-scrollbar bg-card/40">
                                <table className="w-full text-left text-xs border-collapse">
                                  <thead>
                                    <tr className="border-b border-border/50 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                                      <th className="px-3.5 py-2.5">Column</th>
                                      <th className="px-3.5 py-2.5">Type</th>
                                      <th className="px-3.5 py-2.5">Business Meaning &amp; Confidence</th>
                                      <th className="px-3.5 py-2.5 text-center w-20">Verified</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-border/35">
                                    {t.columns.map((c) => {
                                      const colReasons = explainColumnConfidence(c);
                                      const isLowCol = !c.verified && c.confidence < 0.75;
                                      return (
                                      <tr key={c.name} className="hover:bg-secondary/25 transition-colors align-top">
                                        <td className="px-3.5 py-2 font-mono font-medium whitespace-nowrap">
                                          {c.name}
                                          {c.isPrimaryKey && (
                                            <span className="ml-1.5 text-[9px] font-semibold px-1 py-0.5 rounded bg-primary/15 text-primary">
                                              PK
                                            </span>
                                          )}
                                          {c.isForeignKey && (
                                            <span className="ml-1.5 text-[9px] font-semibold px-1 py-0.5 rounded bg-secondary/80 dark:bg-zinc-800/70 text-primary">
                                              FK
                                            </span>
                                          )}
                                        </td>
                                        <td className="px-3.5 py-2 font-mono text-[11px] text-muted-foreground whitespace-nowrap">
                                          {c.dataType}
                                        </td>
                                        <td className="px-3.5 py-1.5 min-w-[260px]">
                                          <div className="flex items-center gap-1.5">
                                            <input
                                              type="text"
                                              value={c.businessMeaning}
                                              onChange={(e) =>
                                                mutate(
                                                  (prev) => ({
                                                    ...prev,
                                                    tables: prev.tables.map((x) =>
                                                      x.key === t.key
                                                        ? {
                                                            ...x,
                                                            columns: x.columns.map((col) =>
                                                              col.name === c.name ? { ...col, businessMeaning: e.target.value } : col
                                                            ),
                                                          }
                                                        : x
                                                    ),
                                                  }),
                                                  "tables"
                                                )
                                              }
                                              className="w-full h-8 rounded-md border border-transparent hover:border-border/70 focus:border-primary/50 bg-transparent focus:bg-background px-2 text-xs focus:outline-none transition-colors"
                                            />
                                            <span
                                              className={cn(
                                                "text-[9.5px] font-medium px-1.5 py-0.5 rounded-full tabular-nums shrink-0",
                                                c.verified
                                                  ? "bg-primary/12 text-primary"
                                                  : isLowCol
                                                    ? "bg-amber-500/12 text-amber-600 dark:text-amber-400"
                                                    : "bg-secondary/70 text-muted-foreground"
                                              )}
                                            >
                                              {c.verified ? "100%" : `${Math.round(c.confidence * 100)}%`}
                                            </span>
                                          </div>
                                          {isLowCol && colReasons.length > 0 && (
                                            <p className="px-2 pt-0.5 pb-1 text-[10px] leading-snug text-amber-600/90 dark:text-amber-400/90">
                                              Why low conf.: {colReasons.join(" · ")}
                                            </p>
                                          )}
                                        </td>
                                        <td className="px-3.5 py-2 text-center">
                                          <input
                                            type="checkbox"
                                            checked={c.verified}
                                            onChange={(e) =>
                                              mutate(
                                                (prev) => ({
                                                  ...prev,
                                                  tables: prev.tables.map((x) =>
                                                    x.key === t.key
                                                      ? {
                                                          ...x,
                                                          columns: x.columns.map((col) =>
                                                            col.name === c.name
                                                              ? {
                                                                  ...col,
                                                                  verified: e.target.checked,
                                                                  confidence: e.target.checked ? 1 : col.confidence,
                                                                }
                                                              : col
                                                          ),
                                                        }
                                                      : x
                                                  ),
                                                }),
                                                "tables"
                                              )
                                            }
                                            className="accent-emerald-500"
                                          />
                                        </td>
                                      </tr>
                                      );
                                    })}
                                  </tbody>
                                </table>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 3. RELATIONSHIPS */}
              {activeSection === "relationships" && (
                <div className="space-y-3">
                  {draft.relationships.length === 0 ? (
                    <p className="text-xs text-muted-foreground">No foreign keys discovered — add logical relationships below.</p>
                  ) : (
                    draft.relationships.map((r) => (
                      <div key={r.id} className="rounded-xl border border-border/60 bg-background/45 p-4 space-y-2 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono font-medium">
                            {r.sourceTable}.{r.sourceColumn} → {r.targetTable}.{r.targetColumn}
                          </span>
                          <span className="text-[10px] px-2 py-0.5 rounded-full bg-secondary text-muted-foreground">{r.source}</span>
                        </div>
                        <Input
                          value={r.meaning}
                          onChange={(e) =>
                            mutate(
                              (prev) => ({
                                ...prev,
                                relationships: prev.relationships.map((x) => (x.id === r.id ? { ...x, meaning: e.target.value } : x)),
                              }),
                              "relationships"
                            )
                          }
                          placeholder="Describe the business meaning of this relationship…"
                          className="h-9 text-xs bg-card/70"
                        />
                      </div>
                    ))
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 gap-1.5 text-xs rounded-lg"
                    onClick={() =>
                      mutate(
                        (prev) => ({
                          ...prev,
                          relationships: [
                            ...prev.relationships,
                            {
                              id: `user-rel-${Date.now()}`,
                              sourceTable: prev.tables[0]?.key ?? "table_a",
                              sourceColumn: "ref_id",
                              targetTable: prev.tables[1]?.key ?? "table_b",
                              targetColumn: "id",
                              relationType: "many_to_one",
                              meaning: "User-defined logical relationship",
                              source: "user_added",
                              confidence: 1,
                              verified: true,
                            },
                          ],
                        }),
                        "relationships",
                        "Added custom logical relationship"
                      )
                    }
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Logical Relationship
                  </Button>
                </div>
              )}

              {/* 4. METRICS */}
              {activeSection === "metrics" && (
                <div className="space-y-3">
                  {draft.metrics.map((m) => (
                    <div key={m.id} className="rounded-xl border border-border/60 bg-background/45 p-4 space-y-2.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <label className="inline-flex items-center gap-2 font-medium cursor-pointer">
                          <input
                            type="checkbox"
                            checked={m.included}
                            onChange={(e) =>
                              mutate(
                                (prev) => ({
                                  ...prev,
                                  metrics: prev.metrics.map((x) => (x.id === m.id ? { ...x, included: e.target.checked } : x)),
                                }),
                                "metrics"
                              )
                            }
                            className="accent-emerald-500"
                          />
                          <span>Include in Metric Registry</span>
                        </label>
                        <button
                          type="button"
                          onClick={() => mutate((prev) => ({ ...prev, metrics: prev.metrics.filter((x) => x.id !== m.id) }), "metrics")}
                          className="text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <Input
                          value={m.name}
                          onChange={(e) =>
                            mutate((prev) => ({ ...prev, metrics: prev.metrics.map((x) => (x.id === m.id ? { ...x, name: e.target.value } : x)) }), "metrics")
                          }
                          className="h-9 text-xs sm:col-span-2 bg-card/70"
                        />
                        <Input
                          value={m.unit}
                          onChange={(e) =>
                            mutate((prev) => ({ ...prev, metrics: prev.metrics.map((x) => (x.id === m.id ? { ...x, unit: e.target.value } : x)) }), "metrics")
                          }
                          placeholder="unit (currency, count, %)"
                          className="h-9 text-xs bg-card/70"
                        />
                      </div>
                      <Input
                        value={m.definition}
                        onChange={(e) =>
                          mutate((prev) => ({ ...prev, metrics: prev.metrics.map((x) => (x.id === m.id ? { ...x, definition: e.target.value } : x)) }), "metrics")
                        }
                        placeholder="Business definition…"
                        className="h-9 text-xs bg-card/70"
                      />
                      <Input
                        value={m.formulaSql}
                        onChange={(e) =>
                          mutate((prev) => ({ ...prev, metrics: prev.metrics.map((x) => (x.id === m.id ? { ...x, formulaSql: e.target.value } : x)) }), "metrics")
                        }
                        placeholder="SQL formula…"
                        className="h-9 text-xs font-mono bg-card/70"
                      />
                    </div>
                  ))}
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 gap-1.5 text-xs rounded-lg"
                    onClick={() =>
                      mutate(
                        (prev) => ({
                          ...prev,
                          metrics: [
                            ...prev.metrics,
                            {
                              id: `user-metric-${Date.now()}`,
                              name: "Custom KPI",
                              definition: "",
                              formulaSql: "",
                              sourceTables: [],
                              unit: "number",
                              confidence: 1,
                              verified: true,
                              included: true,
                            },
                          ],
                        }),
                        "metrics",
                        "Added custom metric"
                      )
                    }
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Custom Metric
                  </Button>
                </div>
              )}

              {/* 5. BUSINESS RULES */}
              {activeSection === "rules" && (
                <div className="space-y-3">
                  {draft.rules.map((r) => (
                    <div key={r.id} className="rounded-xl border border-border/60 bg-background/45 p-4 space-y-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <Input
                          value={r.title}
                          onChange={(e) =>
                            mutate((prev) => ({ ...prev, rules: prev.rules.map((x) => (x.id === r.id ? { ...x, title: e.target.value } : x)) }), "rules")
                          }
                          className="h-9 text-xs font-medium bg-card/70"
                        />
                        <button
                          type="button"
                          onClick={() => mutate((prev) => ({ ...prev, rules: prev.rules.filter((x) => x.id !== r.id) }), "rules")}
                          className="text-muted-foreground hover:text-destructive shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <textarea
                        rows={2}
                        value={r.description}
                        onChange={(e) =>
                          mutate((prev) => ({ ...prev, rules: prev.rules.map((x) => (x.id === r.id ? { ...x, description: e.target.value } : x)) }), "rules")
                        }
                        className="w-full rounded-lg border border-border/70 bg-card/70 p-2.5 text-xs"
                      />
                    </div>
                  ))}
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 gap-1.5 text-xs rounded-lg"
                    onClick={() =>
                      mutate(
                        (prev) => ({
                          ...prev,
                          rules: [
                            ...prev.rules,
                            {
                              id: `user-rule-${Date.now()}`,
                              title: "New Business Rule",
                              description: "",
                              relatedTables: [],
                              confidence: 1,
                              verified: true,
                            },
                          ],
                        }),
                        "rules",
                        "Added custom business rule"
                      )
                    }
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Business Rule
                  </Button>
                </div>
              )}

              {/* 6. AMBIGUITIES */}
              {activeSection === "ambiguities" && (
                <div className="space-y-3">
                  {draft.ambiguities.length === 0 ? (
                    <p className="text-xs text-muted-foreground">No ambiguities flagged.</p>
                  ) : (
                    draft.ambiguities.map((a) => (
                      <div key={a.id} className="rounded-xl border border-amber-500/20 bg-amber-500/[0.04] p-4 space-y-2.5 text-xs">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="font-mono text-[11px] font-semibold text-amber-600 dark:text-amber-400">{a.target}</p>
                            <p className="text-foreground mt-0.5 leading-relaxed">{a.question}</p>
                            {a.reason && <p className="text-[11px] text-muted-foreground mt-0.5">{a.reason}</p>}
                          </div>
                          <span className="text-[10px] uppercase px-2 py-0.5 rounded-full bg-background/70 border border-border/60 text-muted-foreground shrink-0">
                            {a.status}
                          </span>
                        </div>
                        <Input
                          value={a.answer}
                          onChange={(e) =>
                            mutate(
                              (prev) => ({
                                ...prev,
                                ambiguities: prev.ambiguities.map((x) =>
                                  x.id === a.id
                                    ? { ...x, answer: e.target.value, status: e.target.value.trim() ? "answered" : "open" }
                                    : x
                                ),
                              }),
                              "ambiguities"
                            )
                          }
                          placeholder="Clarify what this means in your business (or skip)…"
                          className="h-9 text-xs bg-background/80"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            mutate(
                              (prev) => ({
                                ...prev,
                                ambiguities: prev.ambiguities.map((x) => (x.id === a.id ? { ...x, status: "skipped" } : x)),
                              }),
                              "ambiguities"
                            )
                          }
                          className="text-[11px] text-muted-foreground hover:text-foreground underline underline-offset-2"
                        >
                          Skip for now
                        </button>
                      </div>
                    ))
                  )}
                </div>
              )}

              {/* 7. EXTRA CONTEXT */}
              {activeSection === "context" && (
                <div className="space-y-4 text-xs">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-[11px] text-muted-foreground font-medium">Organization Description</label>
                      <Input
                        value={draft.additionalContext.organizationDescription}
                        onChange={(e) =>
                          mutate((prev) => ({ ...prev, additionalContext: { ...prev.additionalContext, organizationDescription: e.target.value } }), "context")
                        }
                        placeholder="What does your company/app do?"
                        className="h-9 text-xs bg-background/70"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px] text-muted-foreground font-medium">Industry / Vertical</label>
                      <Input
                        value={draft.additionalContext.industry}
                        onChange={(e) =>
                          mutate((prev) => ({ ...prev, additionalContext: { ...prev.additionalContext, industry: e.target.value } }), "context")
                        }
                        placeholder="e.g. FinTech, Healthcare, HR, eCommerce"
                        className="h-9 text-xs bg-background/70"
                      />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] text-muted-foreground font-medium">Calculation Rules &amp; Exceptions</label>
                    <textarea
                      rows={2}
                      value={draft.additionalContext.calculationRules}
                      onChange={(e) =>
                        mutate((prev) => ({ ...prev, additionalContext: { ...prev.additionalContext, calculationRules: e.target.value } }), "context")
                      }
                      placeholder="e.g. Active salaries have to_date = '9999-01-01'; exclude test accounts."
                      className="w-full rounded-lg border border-border/70 bg-background/70 p-2.5 text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] text-muted-foreground font-medium">Domain Abbreviations &amp; Operational Workflows</label>
                    <textarea
                      rows={2}
                      value={draft.additionalContext.abbreviations}
                      onChange={(e) =>
                        mutate((prev) => ({ ...prev, additionalContext: { ...prev.additionalContext, abbreviations: e.target.value } }), "context")
                      }
                      placeholder="e.g. DMRC = Delhi Metro Rail Corp, EMP = employee, DEPT = department"
                      className="w-full rounded-lg border border-border/70 bg-background/70 p-2.5 text-xs"
                    />
                  </div>

                  <div className="rounded-xl border border-border/60 bg-background/45 p-4 space-y-2.5">
                    <p className="font-semibold">Custom Business Terminology</p>
                    {draft.additionalContext.terminology.map((term) => (
                      <div key={term.id} className="flex items-start justify-between gap-2 text-[11px] rounded-lg bg-card border border-border/50 p-2.5">
                        <div>
                          <span className="font-semibold">{term.term}</span>: {term.definition}
                          {term.synonyms.length > 0 && (
                            <span className="text-muted-foreground ml-1.5">(≈ {term.synonyms.join(", ")})</span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            mutate(
                              (prev) => ({
                                ...prev,
                                additionalContext: {
                                  ...prev.additionalContext,
                                  terminology: prev.additionalContext.terminology.filter((x) => x.id !== term.id),
                                },
                              }),
                              "context"
                            )
                          }
                          className="text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <Input value={newTerm} onChange={(e) => setNewTerm(e.target.value)} placeholder="Term (e.g. Active Employee)" className="h-8 text-xs bg-card/70" />
                      <Input value={newTermDef} onChange={(e) => setNewTermDef(e.target.value)} placeholder="Definition…" className="h-8 text-xs bg-card/70" />
                      <Input value={newTermSyns} onChange={(e) => setNewTermSyns(e.target.value)} placeholder="Synonyms (comma-sep)" className="h-8 text-xs bg-card/70" />
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs gap-1 rounded-md"
                      disabled={!newTerm.trim() || !newTermDef.trim()}
                      onClick={() => {
                        mutate(
                          (prev) => ({
                            ...prev,
                            additionalContext: {
                              ...prev.additionalContext,
                              terminology: [
                                ...prev.additionalContext.terminology,
                                {
                                  id: `term-${Date.now()}`,
                                  term: newTerm.trim(),
                                  definition: newTermDef.trim(),
                                  synonyms: newTermSyns.split(",").map((s) => s.trim()).filter(Boolean),
                                },
                              ],
                            },
                          }),
                          "context",
                          `Added glossary term "${newTerm.trim()}"`
                        );
                        setNewTerm("");
                        setNewTermDef("");
                        setNewTermSyns("");
                      }}
                    >
                      <Plus className="w-3 h-3" /> Add Term
                    </Button>
                  </div>
                </div>
              )}

              {/* Prev / Next Section Stepper */}
              <div className="flex items-center justify-between pt-4 border-t border-border/45">
                {prevSec ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setActiveSection(prevSec.key)}
                    className="h-8 text-xs gap-1.5 text-muted-foreground hover:text-foreground"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" /> {prevSec.label}
                  </Button>
                ) : <span />}
                {nextSec && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setActiveSection(nextSec.key)}
                    className="h-8 text-xs gap-1.5 rounded-lg"
                  >
                    Next: {nextSec.label} <ArrowRight className="w-3.5 h-3.5" />
                  </Button>
                )}
              </div>
            </motion.div>
          </AnimatePresence>
        </div>

        {/* Sticky Live Review Summary Card (matches Stage 2 / Step 3 Live Blueprint Summary) */}
        <aside className="rounded-2xl border border-border/70 dark:border-white/[0.08] bg-card/80 dark:bg-zinc-900/55 backdrop-blur-xl p-5 space-y-4 lg:sticky lg:top-6 text-xs">
          <div className="flex items-center gap-2 pb-2 border-b border-border/50">
            <Database className="w-4 h-4 text-primary" />
            <h3 className="text-sm font-semibold">Live Review Summary</h3>
          </div>
          <div className="space-y-3">
            <div>
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Domain &amp; Confidence</p>
              <p className="font-medium mt-0.5">
                {draft.overview.businessDomain || "General"} ·{" "}
                <span className="text-primary">{draft.overview.verified ? "Verified" : `${Math.round(draft.overview.confidence * 100)}%`}</span>
              </p>
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Progress</p>
              <p className="font-medium mt-0.5 tabular-nums">
                {stats.approvedCount}/{stats.totalSections} sections · {stats.verifiedTables}/{stats.totalTables} tables verified
              </p>
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Needs Attention</p>
              <div className="flex flex-wrap gap-1.5 mt-1">
                <span
                  className={cn(
                    "text-[10px] px-2 py-0.5 rounded-full tabular-nums",
                    stats.lowConfidenceTables > 0
                      ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                      : "bg-primary/10 text-primary"
                  )}
                >
                  {stats.lowConfidenceTables} low-conf. table{stats.lowConfidenceTables !== 1 ? "s" : ""}
                </span>
                <span
                  className={cn(
                    "text-[10px] px-2 py-0.5 rounded-full tabular-nums",
                    stats.openAmbiguities > 0
                      ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                      : "bg-primary/10 text-primary"
                  )}
                >
                  {stats.openAmbiguities} open question{stats.openAmbiguities !== 1 ? "s" : ""}
                </span>
              </div>
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Schema Inventory</p>
              <p className="text-foreground/85 mt-0.5 tabular-nums">
                {draft.relationships.length} relationships · {draft.metrics.filter((m) => m.included).length} metrics · {draft.rules.length} rules
              </p>
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Est. Usage</p>
              <span
                title={usageEst.hint}
                className={cn(
                  "mt-1 inline-flex items-center px-2 py-0.5 rounded-full text-[10.5px] font-medium tabular-nums",
                  usageEst.exceedsNormalLimit
                    ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                    : "bg-primary/12 text-primary"
                )}
              >
                {usageEst.label}
              </span>
              <p className="text-[10px] text-muted-foreground mt-1">{usageEst.hint}</p>
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Next Step</p>
              <p className="text-muted-foreground mt-0.5 leading-relaxed">
                After approving, you&apos;ll continue to <span className="text-foreground font-medium">3. Dashboard Intent</span> to configure charts &amp; department access.
              </p>
            </div>
          </div>
        </aside>
      </div>
      </>
      )}

      {/* Generation Summary After Approval */}
      {genSteps && (
        <div className="rounded-2xl border border-emerald-500/30 bg-card/85 p-5 space-y-3">
          <p className="text-xs font-semibold uppercase tracking-wider text-emerald-500">
            Workspace Generated From Approved Understanding
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            {genSteps.map((s) => (
              <div key={s.step} className="flex items-start gap-2">
                {s.status === "ok" ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                )}
                <div className="min-w-0 break-words">
                  <span className="font-semibold">{s.step}:</span>{" "}
                  <span className="text-muted-foreground">{s.detail}</span>
                </div>
              </div>
            ))}
          </div>
          <div className="flex flex-col sm:flex-row gap-2 pt-1">
            <Button
              type="button"
              variant="outline"
              className="flex-1 h-10 gap-2 rounded-xl border-primary/40 hover:bg-primary/10"
              onClick={() => setViewMode("graph")}
            >
              <Network className="w-4 h-4 text-primary" />
              View Knowledge Graph
            </Button>
            <Button
              className="flex-1 h-10 gap-2 rounded-xl"
              onClick={() => router.push(`/connect/dashboard-intent/${encodeURIComponent(session.connectionId)}`)}
            >
              Continue to Stage 2: Configure Dashboard <ArrowRight className="w-4 h-4" />
            </Button>
          </div>
          <p className="text-[11px] text-muted-foreground">
            Your interactive Knowledge Graph is live — inspect or refine it right here before continuing, or open it anytime at{" "}
            <button
              type="button"
              onClick={() => router.push(`/dashboard/knowledge-graph/${encodeURIComponent(session.connectionId)}`)}
              className="text-primary hover:underline font-medium"
            >
              /dashboard/knowledge-graph
            </button>.
          </p>
        </div>
      )}

      {/* Embedded Knowledge Graph Preview right after workspace generation */}
      {genSteps && (
        <div className="rounded-2xl border border-border/80 bg-card/80 overflow-hidden">
          <div className="px-4 py-2.5 border-b border-border/60 flex items-center justify-between text-xs">
            <span className="font-semibold flex items-center gap-2">
              <Network className="w-4 h-4 text-primary" />
              Knowledge Graph Preview
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 text-[11px] text-primary"
              onClick={() => setViewMode("graph")}
            >
              Expand Fullscreen
            </Button>
          </div>
          <div className="h-[460px] w-full relative">
            <UnderstandingGraphCanvas
              mode="onboarding"
              embedded
              connectionId={session.connectionId}
              connectionName={session.connectionName}
              draft={draft}
              aiDraft={session.aiDraft}
              revisions={revisions}
              onChangeDraft={(next, note) => mutate(() => next, "knowledge_graph", note)}
              onResetToAi={handleResetToAi}
              onExitGraph={() => setViewMode("sections")}
            />
          </div>
        </div>
      )}

      {genError && (
        <div className="rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-xs text-destructive">
          {genError}
        </div>
      )}

      {isGenerating && genProgress && (
        <OnboardingProgressCard
          progress={genProgress}
          stages={["Save Dictionary", "Knowledge Graph", "Quality Audit", "RAG Index"]}
        />
      )}

      {/* Clean Full-Width Floating Bottom Staging Bar (never clips content!) */}
      {!genSteps && (
        <div className="fixed bottom-4 inset-x-4 z-40 max-w-7xl mx-auto">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border/80 dark:border-white/[0.1] bg-card/85 dark:bg-zinc-900/80 backdrop-blur-2xl px-4 sm:px-5 py-3 shadow-[0_12px_40px_-12px_rgba(0,0,0,0.55)]">
            <div className="flex items-center gap-3 text-xs">
              {onBack && (
                <Button variant="ghost" size="sm" onClick={onBack} disabled={isGenerating} className="h-8 px-2.5 text-xs text-muted-foreground hover:text-foreground">
                  <ArrowLeft className="w-3.5 h-3.5 mr-1" /> Back
                </Button>
              )}
              <span className="h-4 w-px bg-border/70 hidden sm:inline-block" />
              <span className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
                {saveState === "saving" ? (
                  <><Loader2 className="w-3 h-3 animate-spin" /> Saving draft…</>
                ) : saveState === "error" ? (
                  <><AlertTriangle className="w-3 h-3 text-rose-500" /> Save failed</>
                ) : (
                  <><Save className="w-3 h-3 text-primary" /> Draft saved · {new Date(lastSavedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</>
                )}
              </span>
            </div>

            <Button
              size="sm"
              onClick={handleApproveAndGenerate}
              disabled={isGenerating}
              className="h-9 px-5 gap-2 rounded-xl font-semibold shadow-sm transition-colors"
            >
              {isGenerating ? (
                <><Loader2 className="w-4 h-4 animate-spin" /> Generating Workspace…</>
              ) : (
                <><Sparkles className="w-4 h-4" /> Approve &amp; Generate Workspace</>
              )}
            </Button>
          </div>
        </div>
      )}
      </motion.div>
    </>
  );
}
