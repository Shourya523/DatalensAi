"use client";

import React, { useMemo, useState } from "react";
import {
  Bookmark,
  BookOpen,
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  Database,
  Filter,
  HelpCircle,
  Loader2,
  Search,
  Send,
  Sigma,
  SlidersHorizontal,
  Sparkles,
  Table2,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import {
  DATABASE_NODE_ID,
  makeAmbiguityNodeId,
  makeDomainNodeId,
  makeMetricNodeId,
  makeRuleNodeId,
  makeTableNodeId,
  makeTermNodeId,
} from "@/src/lib/intelligence/knowledge-graph-core";
import type {
  AiRelationshipPolicy,
  GraphAssistantProposal,
  GraphLayoutAlgorithm,
  SavedGraphView,
  SimpleDetailLevel,
  SimpleShowMode,
  StudioMetadata,
} from "@/src/lib/intelligence/kg-studio-types";
import type { DatabaseUnderstanding } from "@/src/lib/intelligence/understanding-types";
import { Button } from "@/src/components/ui/button";
import { Input } from "@/src/components/ui/input";
import { cn } from "@/src/lib/utils";

export type StudioLeftTab = "explore" | "simple" | "filters" | "advanced" | "ai";

export type StudioFilterState = {
  entityTypes: string[]; // empty = all
  verifiedFilter: "all" | "verified" | "unverified";
  provenanceFilter: "all" | "verified_db" | "ai_inferred" | "user_added";
  minConfidence: number;
  connectionFilter: "all" | "connected" | "isolated";
};

type Props = {
  connectionName: string;
  draft: DatabaseUnderstanding;
  studioMeta: StudioMetadata;
  filters: StudioFilterState;
  selectedNodeId: string | null;
  activeTab: StudioLeftTab;
  onChangeTab: (tab: StudioLeftTab) => void;
  onChangeStudioMeta: (next: StudioMetadata) => void;
  onChangeFilters: (next: StudioFilterState) => void;
  onSelectNode: (nodeId: string) => void;
  onAskAssistant: (question: string) => Promise<{ answer: string; proposals: GraphAssistantProposal[] } | null>;
  onAcceptProposal: (proposal: GraphAssistantProposal) => void;
  onSaveView: (name: string) => void;
  onLoadView: (view: SavedGraphView) => void;
  onDeleteView: (id: string) => void;
  canEdit: boolean;
};

export function StudioLeftPanel({
  draft,
  studioMeta,
  filters,
  selectedNodeId,
  activeTab,
  onChangeTab,
  onChangeStudioMeta,
  onChangeFilters,
  onSelectNode,
  onAskAssistant,
  onAcceptProposal,
  onSaveView,
  onLoadView,
  onDeleteView,
  canEdit,
}: Props) {
  const [query, setQuery] = useState("");
  const [expandedDomains, setExpandedDomains] = useState<Record<string, boolean>>({});
  const [openAdv, setOpenAdv] = useState<Record<string, boolean>>({
    nodes: true,
    rels: false,
    ai: false,
    gen: false,
    viz: true,
  });
  const [newViewName, setNewViewName] = useState("");

  // AI Assistant state
  const [aiInput, setAiInput] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const [aiAnswer, setAiAnswer] = useState<string | null>(null);
  const [aiProposals, setAiProposals] = useState<GraphAssistantProposal[]>([]);
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(new Set());

  const { graphConfig, aiConfig, vizConfig } = studioMeta;
  const q = query.trim().toLowerCase();

  const groupedDomains = useMemo(() => {
    const map = new Map<string, typeof draft.tables>();
    for (const t of draft.tables) {
      const dom = (t.domain || "General").trim() || "General";
      const list = map.get(dom) ?? [];
      list.push(t);
      map.set(dom, list);
    }
    return Array.from(map.entries())
      .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
      .map(([domain, tables]) => ({
        domain,
        tables: tables.filter(
          (t) =>
            !q ||
            t.name.toLowerCase().includes(q) ||
            domain.toLowerCase().includes(q) ||
            t.columns.some((c) => c.name.toLowerCase().includes(q))
        ),
        allCount: tables.length,
      }))
      .filter((g) => !q || g.tables.length > 0 || g.domain.toLowerCase().includes(q));
  }, [draft.tables, q]);

  const submitAssistant = async (promptText?: string) => {
    const text = (promptText ?? aiInput).trim();
    if (!text) return;
    setAiBusy(true);
    if (!promptText) setAiInput("");
    const res = await onAskAssistant(text);
    setAiBusy(false);
    if (res) {
      setAiAnswer(res.answer);
      setAiProposals(res.proposals);
      setDismissedIds(new Set());
    }
  };

  const setViz = (patch: Partial<StudioMetadata["vizConfig"]>) =>
    onChangeStudioMeta({ ...studioMeta, vizConfig: { ...vizConfig, ...patch } });
  const setAi = (patch: Partial<StudioMetadata["aiConfig"]>) =>
    onChangeStudioMeta({ ...studioMeta, aiConfig: { ...aiConfig, ...patch } });
  const setGraphCfg = (patch: Partial<StudioMetadata["graphConfig"]>) =>
    onChangeStudioMeta({ ...studioMeta, graphConfig: { ...graphConfig, ...patch } });

  const toggleEntityType = (type: string) => {
    const exists = filters.entityTypes.includes(type);
    onChangeFilters({
      ...filters,
      entityTypes: exists
        ? filters.entityTypes.filter((t) => t !== type)
        : [...filters.entityTypes, type],
    });
  };

  const toggleExcludedTable = (key: string) => {
    const set = new Set(graphConfig.excludedTables);
    if (set.has(key)) set.delete(key);
    else set.add(key);
    setGraphCfg({ excludedTables: Array.from(set) });
  };

  return (
    <div className="h-full flex flex-col bg-sidebar border-r border-border text-[12px]">
      {/* Tab Bar */}
      <div className="grid grid-cols-5 border-b border-border px-1 pt-1 bg-sidebar shrink-0">
        {(
          [
            { k: "explore" as const, label: "Nodes", icon: Database },
            { k: "simple" as const, label: "Simple", icon: Sparkles },
            { k: "filters" as const, label: "Filter", icon: Filter },
            { k: "advanced" as const, label: "Config", icon: SlidersHorizontal },
            { k: "ai" as const, label: "Ask", icon: Bot },
          ]
        ).map((t) => (
          <button
            key={t.k}
            type="button"
            onClick={() => onChangeTab(t.k)}
            className={cn(
              "flex flex-col items-center justify-center gap-0.5 py-2 border-b-2 text-[10px] font-medium transition-colors",
              activeTab === t.k
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground"
            )}
          >
            <t.icon className="w-3.5 h-3.5" />
            <span>{t.label}</span>
          </button>
        ))}
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-3 space-y-4">
        {/* ── EXPLORE TAB ── */}
        {activeTab === "explore" && (
          <div className="space-y-3">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search nodes & properties…"
                className="w-full h-8 pl-8 pr-6 rounded-md bg-background border border-input text-xs focus:outline-none focus:ring-1 focus:ring-ring"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => onSelectNode(DATABASE_NODE_ID)}
              className={cn(
                "w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-left transition-colors",
                selectedNodeId === DATABASE_NODE_ID
                  ? "bg-secondary text-foreground font-medium"
                  : "hover:bg-secondary/60 text-foreground/85"
              )}
            >
              <Database className="w-3.5 h-3.5 text-primary shrink-0" />
              <span className="truncate flex-1">Database Overview</span>
            </button>

            <div className="space-y-1">
              <p className="text-[10.5px] font-medium text-muted-foreground px-1">
                Entities ({draft.tables.length})
              </p>
              {groupedDomains.map((g) => {
                const open = expandedDomains[g.domain] ?? true;
                const domId = makeDomainNodeId(g.domain);
                return (
                  <div key={g.domain}>
                    <div className="flex items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => setExpandedDomains((p) => ({ ...p, [g.domain]: !open }))}
                        className="p-1 text-muted-foreground hover:text-foreground"
                      >
                        {open ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => onSelectNode(domId)}
                        className={cn(
                          "flex-1 flex items-center justify-between px-1.5 py-1 rounded-md text-left min-w-0",
                          selectedNodeId === domId
                            ? "bg-secondary text-foreground"
                            : "text-muted-foreground hover:text-foreground hover:bg-secondary/50"
                        )}
                      >
                        <span className="truncate font-medium text-[11.5px]">{g.domain}</span>
                        <span className="text-[10px] font-mono tabular-nums">{g.allCount}</span>
                      </button>
                    </div>
                    {open && (
                      <div className="ml-4 pl-2 border-l border-border space-y-px mt-0.5 mb-1">
                        {g.tables.map((t) => {
                          const tid = makeTableNodeId(t.key);
                          const isExcluded = graphConfig.excludedTables.includes(t.key);
                          return (
                            <button
                              key={t.key}
                              type="button"
                              onClick={() => onSelectNode(tid)}
                              className={cn(
                                "w-full flex items-center justify-between gap-2 px-2 py-1 rounded-md text-left",
                                selectedNodeId === tid
                                  ? "bg-secondary text-foreground"
                                  : "text-muted-foreground hover:text-foreground hover:bg-secondary/50",
                                isExcluded && "opacity-45 line-through"
                              )}
                            >
                              <span className="flex items-center gap-1.5 min-w-0">
                                <Table2 className="w-3 h-3 shrink-0" />
                                <span className="truncate font-mono text-[11px]">
                                  {graphConfig.nodeDisplayNames[t.key] || t.name}
                                </span>
                              </span>
                              {t.verified ? (
                                <Check className="w-3 h-3 text-primary shrink-0" />
                              ) : t.confidence < 0.75 ? (
                                <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
                              ) : null}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {draft.metrics.length > 0 && (
              <div className="space-y-0.5 pt-2 border-t border-border">
                <p className="text-[10.5px] font-medium text-muted-foreground px-1">
                  Metrics ({draft.metrics.length})
                </p>
                {draft.metrics.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => onSelectNode(makeMetricNodeId(m.id))}
                    className={cn(
                      "w-full flex items-center gap-2 px-2 py-1 rounded-md text-left",
                      selectedNodeId === makeMetricNodeId(m.id)
                        ? "bg-secondary text-foreground"
                        : "text-muted-foreground hover:text-foreground hover:bg-secondary/50",
                      !m.included && "opacity-45"
                    )}
                  >
                    <Sigma className="w-3 h-3 text-sky-500 shrink-0" />
                    <span className="truncate text-[11px]">{m.name}</span>
                  </button>
                ))}
              </div>
            )}

            {draft.rules.length > 0 && (
              <div className="space-y-0.5 pt-2 border-t border-border">
                <p className="text-[10.5px] font-medium text-muted-foreground px-1">
                  Rules ({draft.rules.length})
                </p>
                {draft.rules.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => onSelectNode(makeRuleNodeId(r.id))}
                    className={cn(
                      "w-full flex items-center gap-2 px-2 py-1 rounded-md text-left",
                      selectedNodeId === makeRuleNodeId(r.id)
                        ? "bg-secondary text-foreground"
                        : "text-muted-foreground hover:text-foreground hover:bg-secondary/50"
                    )}
                  >
                    <BookOpen className="w-3 h-3 text-violet-500 shrink-0" />
                    <span className="truncate text-[11px]">{r.title}</span>
                  </button>
                ))}
              </div>
            )}

            {draft.additionalContext.terminology.length > 0 && (
              <div className="space-y-0.5 pt-2 border-t border-border">
                <p className="text-[10.5px] font-medium text-muted-foreground px-1">
                  Terms ({draft.additionalContext.terminology.length})
                </p>
                {draft.additionalContext.terminology.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => onSelectNode(makeTermNodeId(t.id))}
                    className={cn(
                      "w-full flex items-center gap-2 px-2 py-1 rounded-md text-left",
                      selectedNodeId === makeTermNodeId(t.id)
                        ? "bg-secondary text-foreground"
                        : "text-muted-foreground hover:text-foreground hover:bg-secondary/50"
                    )}
                  >
                    <Tag className="w-3 h-3 text-amber-500 shrink-0" />
                    <span className="truncate text-[11px]">{t.term}</span>
                  </button>
                ))}
              </div>
            )}

            {draft.ambiguities.length > 0 && (
              <div className="space-y-0.5 pt-2 border-t border-border">
                <p className="text-[10.5px] font-medium text-muted-foreground px-1">
                  Questions ({draft.ambiguities.filter((a) => a.status === "open").length} open)
                </p>
                {draft.ambiguities.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => onSelectNode(makeAmbiguityNodeId(a.id))}
                    className={cn(
                      "w-full flex items-center gap-2 px-2 py-1 rounded-md text-left",
                      selectedNodeId === makeAmbiguityNodeId(a.id)
                        ? "bg-secondary text-foreground"
                        : "text-muted-foreground hover:text-foreground hover:bg-secondary/50"
                    )}
                  >
                    <HelpCircle
                      className={cn(
                        "w-3 h-3 shrink-0",
                        a.status === "answered" ? "text-primary" : "text-rose-500"
                      )}
                    />
                    <span className="truncate font-mono text-[11px]">{a.target}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ── SIMPLE MODE (Default User-Friendly Experience) ── */}
        {activeTab === "simple" && (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold text-foreground">
                What should your graph show?
              </p>
              <div className="space-y-1">
                {(
                  [
                    { k: "all_entities", label: "All entities & concepts", hint: "Tables, domains, metrics, rules & terms" },
                    { k: "tables_and_relations", label: "Tables & relationships", hint: "Clean view of core data links" },
                    { k: "important_only", label: "Important entities only", hint: "Core or high-importance entities" },
                    { k: "with_attributes", label: "Entities with attributes", hint: "Show key PK/FK & column counts" },
                  ] as Array<{ k: SimpleShowMode; label: string; hint: string }>
                ).map((opt) => (
                  <button
                    key={opt.k}
                    type="button"
                    onClick={() => setViz({ simpleShowMode: opt.k })}
                    className={cn(
                      "w-full text-left px-2.5 py-2 rounded-lg border transition-colors",
                      vizConfig.simpleShowMode === opt.k
                        ? "border-primary/50 bg-primary/10 text-foreground"
                        : "border-border bg-background/50 hover:bg-secondary/60 text-foreground/85"
                    )}
                  >
                    <p className="text-[11.5px] font-medium">{opt.label}</p>
                    <p className="text-[10px] text-muted-foreground">{opt.hint}</p>
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold text-foreground">
                How detailed should it be?
              </p>
              <div className="grid grid-cols-3 gap-1">
                {(["minimal", "balanced", "detailed"] as SimpleDetailLevel[]).map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() =>
                      setViz({
                        detailLevel: d,
                        showEdgeLabels: d === "detailed" ? "always" : d === "balanced" ? "hover" : "never",
                      })
                    }
                    className={cn(
                      "h-8 rounded-md border text-[11px] font-medium capitalize transition-colors",
                      vizConfig.detailLevel === d
                        ? "border-primary/50 bg-primary/10 text-foreground"
                        : "border-border text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {d}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold text-foreground">
                How should it be organized?
              </p>
              <div className="grid grid-cols-2 gap-1">
                {(
                  [
                    { k: "force", label: "Force" },
                    { k: "hierarchical", label: "Hierarchy" },
                    { k: "radial", label: "Radial" },
                    { k: "circular", label: "Circular" },
                    { k: "grid", label: "Grid" },
                  ] as Array<{ k: GraphLayoutAlgorithm; label: string }>
                ).map((l) => (
                  <button
                    key={l.k}
                    type="button"
                    onClick={() => setViz({ layout: l.k })}
                    className={cn(
                      "h-8 rounded-md border text-[11px] font-medium transition-colors",
                      vizConfig.layout === l.k
                        ? "border-primary/50 bg-primary/10 text-foreground"
                        : "border-border text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {l.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5 pt-2 border-t border-border">
              <div className="flex items-center justify-between">
                <p className="text-[11px] font-semibold text-foreground">
                  What should AI use?
                </p>
                <span className="text-[9.5px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-500 font-medium">
                  Affects AI
                </span>
              </div>
              <div className="space-y-1">
                {(
                  [
                    { k: "verified_only", label: "Verified relationships only", hint: "DB foreign keys & verified links" },
                    { k: "verified_and_inferred", label: "Verified + AI-inferred", hint: "Includes suggested joins" },
                    { k: "manually_approved", label: "Manually approved only", hint: "Strictest human control" },
                  ] as Array<{ k: AiRelationshipPolicy; label: string; hint: string }>
                ).map((opt) => (
                  <button
                    key={opt.k}
                    type="button"
                    disabled={!canEdit}
                    onClick={() => setAi({ relationshipPolicy: opt.k })}
                    className={cn(
                      "w-full text-left px-2.5 py-2 rounded-lg border transition-colors",
                      aiConfig.relationshipPolicy === opt.k
                        ? "border-primary/50 bg-primary/10 text-foreground"
                        : "border-border bg-background/50 hover:bg-secondary/60 text-foreground/85"
                    )}
                  >
                    <p className="text-[11.5px] font-medium">{opt.label}</p>
                    <p className="text-[10px] text-muted-foreground">{opt.hint}</p>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* ── FILTERS & SAVED VIEWS ── */}
        {activeTab === "filters" && (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold">Entity types</p>
              <div className="flex flex-wrap gap-1">
                {["domain", "table", "metric", "rule", "term", "ambiguity"].map((type) => {
                  const active = filters.entityTypes.length === 0 || filters.entityTypes.includes(type);
                  return (
                    <button
                      key={type}
                      type="button"
                      onClick={() => toggleEntityType(type)}
                      className={cn(
                        "px-2 py-1 rounded-md border text-[10.5px] capitalize",
                        active
                          ? "bg-secondary border-primary/40 text-foreground"
                          : "border-border text-muted-foreground"
                      )}
                    >
                      {type === "ambiguity" ? "question" : type}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold">Verification status</p>
              <div className="grid grid-cols-3 gap-1">
                {(["all", "verified", "unverified"] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => onChangeFilters({ ...filters, verifiedFilter: st })}
                    className={cn(
                      "h-7 rounded-md border text-[10.5px] capitalize",
                      filters.verifiedFilter === st
                        ? "bg-secondary border-primary/40 text-foreground"
                        : "border-border text-muted-foreground"
                    )}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold">Relationship source</p>
              <select
                value={filters.provenanceFilter}
                onChange={(e) =>
                  onChangeFilters({
                    ...filters,
                    provenanceFilter: e.target.value as StudioFilterState["provenanceFilter"],
                  })
                }
                className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs"
              >
                <option value="all">All sources</option>
                <option value="verified_db">Foreign key</option>
                <option value="ai_inferred">AI inferred</option>
                <option value="user_added">Manual</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold">Min confidence</span>
                <span className="font-mono text-muted-foreground">
                  {Math.round(filters.minConfidence * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={Math.round(filters.minConfidence * 100)}
                onChange={(e) =>
                  onChangeFilters({ ...filters, minConfidence: Number(e.target.value) / 100 })
                }
                className="w-full accent-primary"
              />
            </div>

            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold">Connectivity</p>
              <div className="grid grid-cols-3 gap-1">
                {(["all", "connected", "isolated"] as const).map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => onChangeFilters({ ...filters, connectionFilter: c })}
                    className={cn(
                      "h-7 rounded-md border text-[10.5px] capitalize",
                      filters.connectionFilter === c
                        ? "bg-secondary border-primary/40 text-foreground"
                        : "border-border text-muted-foreground"
                    )}
                  >
                    {c}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              onClick={() =>
                onChangeFilters({
                  entityTypes: [],
                  verifiedFilter: "all",
                  provenanceFilter: "all",
                  minConfidence: 0,
                  connectionFilter: "all",
                })
              }
              className="w-full h-7 rounded-md border border-border text-[11px] text-muted-foreground hover:text-foreground hover:bg-secondary/60"
            >
              Reset filters
            </button>

            {/* Saved Views (Visualization only!) */}
            <div className="space-y-2 pt-3 border-t border-border">
              <div className="flex items-center justify-between">
                <p className="text-[11px] font-semibold flex items-center gap-1.5">
                  <Bookmark className="w-3 h-3 text-primary" />
                  Saved views
                </p>
                <span className="text-[9.5px] px-1.5 py-0.5 rounded bg-secondary text-muted-foreground">
                  Visual only
                </span>
              </div>
              <div className="flex gap-1">
                <Input
                  value={newViewName}
                  onChange={(e) => setNewViewName(e.target.value)}
                  placeholder="View name…"
                  className="h-7 text-xs"
                />
                <Button
                  type="button"
                  size="sm"
                  className="h-7 px-2.5 text-[11px]"
                  disabled={!newViewName.trim()}
                  onClick={() => {
                    onSaveView(newViewName.trim());
                    setNewViewName("");
                  }}
                >
                  Save
                </Button>
              </div>
              <div className="space-y-1">
                {studioMeta.savedViews.map((v) => (
                  <div
                    key={v.id}
                    className="flex items-center justify-between gap-1 rounded-md border border-border bg-background/60 px-2 py-1.5"
                  >
                    <button
                      type="button"
                      onClick={() => onLoadView(v)}
                      className="text-left truncate flex-1 text-[11.5px] hover:text-primary"
                    >
                      {v.name}
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteView(v.id)}
                      className="text-muted-foreground hover:text-destructive p-0.5"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* ── ADVANCED SETTINGS (Collapsible categories, Visual vs AI clearly tagged) ── */}
        {activeTab === "advanced" && (
          <div className="space-y-2">
            {/* A. Nodes */}
            <div className="rounded-lg border border-border bg-background/40 overflow-hidden">
              <button
                type="button"
                onClick={() => setOpenAdv((p) => ({ ...p, nodes: !p.nodes }))}
                className="w-full px-3 py-2 flex items-center justify-between text-[11.5px] font-medium"
              >
                <span>Nodes &amp; Inclusion</span>
                <span className="text-[9.5px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-500">
                  Affects AI
                </span>
              </button>
              {openAdv.nodes && (
                <div className="px-3 pb-3 pt-1 border-t border-border space-y-1.5 max-h-48 overflow-y-auto">
                  <p className="text-[10px] text-muted-foreground">
                    Toggle tables included in graph &amp; AI reasoning:
                  </p>
                  {draft.tables.map((t) => {
                    const included = !graphConfig.excludedTables.includes(t.key);
                    return (
                      <label key={t.key} className="flex items-center justify-between gap-2 text-[11px] cursor-pointer">
                        <span className="truncate font-mono">{t.name}</span>
                        <input
                          type="checkbox"
                          disabled={!canEdit}
                          checked={included}
                          onChange={() => toggleExcludedTable(t.key)}
                          className="accent-primary"
                        />
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            {/* B. Relationships */}
            <div className="rounded-lg border border-border bg-background/40 overflow-hidden">
              <button
                type="button"
                onClick={() => setOpenAdv((p) => ({ ...p, rels: !p.rels }))}
                className="w-full px-3 py-2 flex items-center justify-between text-[11.5px] font-medium"
              >
                <span>Relationships</span>
                <span className="text-[9.5px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-500">
                  Affects AI
                </span>
              </button>
              {openAdv.rels && (
                <div className="px-3 pb-3 pt-2 border-t border-border space-y-2.5 text-[11px]">
                  <label className="flex items-center justify-between gap-2 cursor-pointer">
                    <span>Auto-create inferred links</span>
                    <input
                      type="checkbox"
                      disabled={!canEdit}
                      checked={aiConfig.autoCreateInferredRelationships}
                      onChange={(e) => setAi({ autoCreateInferredRelationships: e.target.checked })}
                      className="accent-primary"
                    />
                  </label>
                  <div className="space-y-1">
                    <div className="flex justify-between">
                      <span>Confidence threshold</span>
                      <span className="font-mono text-muted-foreground">
                        {Math.round(aiConfig.inferenceConfidenceThreshold * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      disabled={!canEdit}
                      min={30}
                      max={100}
                      step={5}
                      value={Math.round(aiConfig.inferenceConfidenceThreshold * 100)}
                      onChange={(e) => setAi({ inferenceConfidenceThreshold: Number(e.target.value) / 100 })}
                      className="w-full accent-primary"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* C. AI Interpretation */}
            <div className="rounded-lg border border-border bg-background/40 overflow-hidden">
              <button
                type="button"
                onClick={() => setOpenAdv((p) => ({ ...p, ai: !p.ai }))}
                className="w-full px-3 py-2 flex items-center justify-between text-[11.5px] font-medium"
              >
                <span>AI Interpretation</span>
                <span className="text-[9.5px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-500">
                  Affects AI
                </span>
              </button>
              {openAdv.ai && (
                <div className="px-3 pb-3 pt-2 border-t border-border space-y-2 text-[11px]">
                  {[
                    { k: "autoGenerateDescriptions" as const, label: "AI descriptions" },
                    { k: "semanticClassification" as const, label: "Semantic classification" },
                    { k: "duplicateDetection" as const, label: "Duplicate detection" },
                    { k: "includeGlossaryInRag" as const, label: "Include glossary in RAG" },
                    { k: "includeMetricsInRag" as const, label: "Include metrics in RAG" },
                    { k: "includeRulesInRag" as const, label: "Include rules in RAG" },
                  ].map((item) => (
                    <label key={item.k} className="flex items-center justify-between gap-2 cursor-pointer">
                      <span>{item.label}</span>
                      <input
                        type="checkbox"
                        disabled={!canEdit}
                        checked={aiConfig[item.k]}
                        onChange={(e) => setAi({ [item.k]: e.target.checked })}
                        className="accent-primary"
                      />
                    </label>
                  ))}
                </div>
              )}
            </div>

            {/* D. Generation */}
            <div className="rounded-lg border border-border bg-background/40 overflow-hidden">
              <button
                type="button"
                onClick={() => setOpenAdv((p) => ({ ...p, gen: !p.gen }))}
                className="w-full px-3 py-2 flex items-center justify-between text-[11.5px] font-medium"
              >
                <span>Generation</span>
                <span className="text-[9.5px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-500">
                  Affects AI
                </span>
              </button>
              {openAdv.gen && (
                <div className="px-3 pb-3 pt-2 border-t border-border space-y-2 text-[11px]">
                  {[
                    { k: "autoDetectPk" as const, label: "Auto-detect PKs" },
                    { k: "autoDetectFk" as const, label: "Auto-detect FKs" },
                    { k: "incrementalUpdates" as const, label: "Incremental updates" },
                    { k: "syncOnSchemaChange" as const, label: "Sync on schema change" },
                  ].map((item) => (
                    <label key={item.k} className="flex items-center justify-between gap-2 cursor-pointer">
                      <span>{item.label}</span>
                      <input
                        type="checkbox"
                        disabled={!canEdit}
                        checked={graphConfig[item.k]}
                        onChange={(e) => setGraphCfg({ [item.k]: e.target.checked })}
                        className="accent-primary"
                      />
                    </label>
                  ))}
                </div>
              )}
            </div>

            {/* E. Visualization Only */}
            <div className="rounded-lg border border-border bg-background/40 overflow-hidden">
              <button
                type="button"
                onClick={() => setOpenAdv((p) => ({ ...p, viz: !p.viz }))}
                className="w-full px-3 py-2 flex items-center justify-between text-[11.5px] font-medium"
              >
                <span>Visualization</span>
                <span className="text-[9.5px] px-1.5 py-0.5 rounded bg-secondary text-muted-foreground">
                  Visual only
                </span>
              </button>
              {openAdv.viz && (
                <div className="px-3 pb-3 pt-2 border-t border-border space-y-2.5 text-[11px]">
                  <div className="space-y-1">
                    <label className="text-muted-foreground">Node size</label>
                    <div className="grid grid-cols-3 gap-1">
                      {(["sm", "md", "lg"] as const).map((sz) => (
                        <button
                          key={sz}
                          type="button"
                          onClick={() => setViz({ nodeSize: sz })}
                          className={cn(
                            "h-7 rounded border uppercase text-[10px]",
                            vizConfig.nodeSize === sz ? "bg-secondary border-primary/50 text-foreground" : "border-border text-muted-foreground"
                          )}
                        >
                          {sz}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="space-y-1">
                    <label className="text-muted-foreground">Edge style</label>
                    <div className="grid grid-cols-3 gap-1">
                      {(["straight", "curved", "step"] as const).map((es) => (
                        <button
                          key={es}
                          type="button"
                          onClick={() => setViz({ edgeStyle: es })}
                          className={cn(
                            "h-7 rounded border capitalize text-[10px]",
                            vizConfig.edgeStyle === es ? "bg-secondary border-primary/50 text-foreground" : "border-border text-muted-foreground"
                          )}
                        >
                          {es}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="space-y-1">
                    <label className="text-muted-foreground">Edge labels</label>
                    <div className="grid grid-cols-3 gap-1">
                      {(["hover", "always", "never"] as const).map((el) => (
                        <button
                          key={el}
                          type="button"
                          onClick={() => setViz({ showEdgeLabels: el })}
                          className={cn(
                            "h-7 rounded border capitalize text-[10px]",
                            vizConfig.showEdgeLabels === el ? "bg-secondary border-primary/50 text-foreground" : "border-border text-muted-foreground"
                          )}
                        >
                          {el}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Spacing</span>
                      <span className="font-mono">{vizConfig.spacing.toFixed(1)}×</span>
                    </div>
                    <input
                      type="range"
                      min={0.7}
                      max={1.7}
                      step={0.1}
                      value={vizConfig.spacing}
                      onChange={(e) => setViz({ spacing: Number(e.target.value) })}
                      className="w-full accent-primary"
                    />
                  </div>
                  <label className="flex items-center justify-between cursor-pointer">
                    <span>Show minimap</span>
                    <input
                      type="checkbox"
                      checked={vizConfig.showMinimap}
                      onChange={(e) => setViz({ showMinimap: e.target.checked })}
                      className="accent-primary"
                    />
                  </label>
                  <label className="flex items-center justify-between cursor-pointer">
                    <span>Show dot grid</span>
                    <input
                      type="checkbox"
                      checked={vizConfig.showDotGrid}
                      onChange={(e) => setViz({ showDotGrid: e.target.checked })}
                      className="accent-primary"
                    />
                  </label>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ── AI GRAPH ASSISTANT ── */}
        {activeTab === "ai" && (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-1">
              {[
                "Explain this database",
                "Find missing relationships",
                "Find isolated entities",
                "Identify duplicate entities",
              ].map((chip) => (
                <button
                  key={chip}
                  type="button"
                  disabled={aiBusy}
                  onClick={() => submitAssistant(chip)}
                  className="text-[10.5px] px-2 py-1 rounded-full border border-border bg-background/60 hover:bg-secondary text-foreground/85 transition-colors"
                >
                  {chip}
                </button>
              ))}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                submitAssistant();
              }}
              className="flex gap-1.5"
            >
              <Input
                value={aiInput}
                onChange={(e) => setAiInput(e.target.value)}
                placeholder="Ask about your graph…"
                className="h-8 text-xs"
                disabled={aiBusy}
              />
              <Button type="submit" size="sm" disabled={aiBusy || !aiInput.trim()} className="h-8 px-2.5">
                {aiBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
              </Button>
            </form>

            {aiAnswer && (
              <div className="rounded-lg border border-border bg-background/70 p-3 text-[11.5px] leading-relaxed whitespace-pre-line text-foreground/90">
                {aiAnswer}
              </div>
            )}

            {aiProposals.filter((p) => !dismissedIds.has(p.id)).length > 0 && (
              <div className="space-y-2">
                <p className="text-[10.5px] font-semibold text-muted-foreground">
                  Proposed changes
                </p>
                {aiProposals
                  .filter((p) => !dismissedIds.has(p.id))
                  .map((p) => (
                    <div
                      key={p.id}
                      className="rounded-lg border border-primary/30 bg-primary/[0.04] p-2.5 space-y-1.5 text-[11px]"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="font-semibold text-foreground">{p.title}</p>
                        <span className="text-[9.5px] font-mono text-primary shrink-0">
                          {Math.round(p.confidence * 100)}%
                        </span>
                      </div>
                      <p className="text-muted-foreground">
                        <span className="line-through mr-1">{p.current}</span> →{" "}
                        <span className="text-foreground">{p.proposed}</span>
                      </p>
                      <p className="text-[10.5px] text-muted-foreground">{p.reason}</p>
                      <p className="text-[10px] text-amber-500/90">Impact: {p.impact}</p>
                      {canEdit && (
                        <div className="flex gap-1.5 pt-1">
                          <Button
                            type="button"
                            size="sm"
                            className="flex-1 h-7 text-[11px]"
                            onClick={() => {
                              onAcceptProposal(p);
                              setDismissedIds((prev) => new Set(prev).add(p.id));
                            }}
                          >
                            Accept
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="flex-1 h-7 text-[11px]"
                            onClick={() => setDismissedIds((prev) => new Set(prev).add(p.id))}
                          >
                            Reject
                          </Button>
                        </div>
                      )}
                    </div>
                  ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
