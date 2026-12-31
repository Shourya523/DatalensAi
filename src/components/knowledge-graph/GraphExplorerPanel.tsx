"use client";

import React, { useMemo, useState } from "react";
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Database,
  HelpCircle,
  Search,
  Sigma,
  Table2,
  Tag,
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
import type { DatabaseUnderstanding } from "@/src/lib/intelligence/understanding-types";
import { cn } from "@/src/lib/utils";

type ExplorerProps = {
  connectionName: string;
  draft: DatabaseUnderstanding;
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string, focusTableColumn?: string) => void;
  onClose: () => void;
};

export function GraphExplorerPanel({
  draft,
  selectedNodeId,
  onSelectNode,
}: ExplorerProps) {
  const [query, setQuery] = useState("");
  const [onlyUnreviewed, setOnlyUnreviewed] = useState(false);
  const [expandedDomains, setExpandedDomains] = useState<Record<string, boolean>>({});
  const [openSections, setOpenSections] = useState({
    tables: true,
    questions: true,
    metrics: true,
    rules: true,
    terms: true,
  });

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
        tables: tables.filter((t) => {
          if (onlyUnreviewed && t.verified) return false;
          if (!q) return true;
          return (
            t.name.toLowerCase().includes(q) ||
            domain.toLowerCase().includes(q) ||
            t.purpose.toLowerCase().includes(q) ||
            t.columns.some((c) => c.name.toLowerCase().includes(q))
          );
        }),
        allCount: tables.length,
        verifiedCount: tables.filter((t) => t.verified).length,
      }))
      .filter((g) => !q || g.tables.length > 0 || g.domain.toLowerCase().includes(q));
  }, [draft.tables, q, onlyUnreviewed]);

  const filteredQuestions = useMemo(
    () =>
      draft.ambiguities.filter((a) => {
        if (onlyUnreviewed && a.status === "answered") return false;
        if (!q) return true;
        return (
          a.target.toLowerCase().includes(q) ||
          a.question.toLowerCase().includes(q) ||
          a.answer.toLowerCase().includes(q)
        );
      }),
    [draft.ambiguities, q, onlyUnreviewed]
  );

  const filteredMetrics = useMemo(
    () =>
      draft.metrics.filter((m) => {
        if (onlyUnreviewed && m.verified) return false;
        if (!q) return true;
        return m.name.toLowerCase().includes(q) || m.definition.toLowerCase().includes(q);
      }),
    [draft.metrics, q, onlyUnreviewed]
  );

  const filteredRules = useMemo(
    () =>
      draft.rules.filter((r) => {
        if (onlyUnreviewed && r.verified) return false;
        if (!q) return true;
        return r.title.toLowerCase().includes(q) || r.description.toLowerCase().includes(q);
      }),
    [draft.rules, q, onlyUnreviewed]
  );

  const filteredTerms = useMemo(
    () =>
      draft.additionalContext.terminology.filter((t) => {
        if (onlyUnreviewed) return false;
        if (!q) return true;
        return (
          t.term.toLowerCase().includes(q) ||
          t.definition.toLowerCase().includes(q) ||
          t.synonyms.some((s) => s.toLowerCase().includes(q))
        );
      }),
    [draft.additionalContext.terminology, q, onlyUnreviewed]
  );

  const verifiedTables = draft.tables.filter((t) => t.verified).length;
  const openQs = draft.ambiguities.filter((a) => a.status === "open").length;

  return (
    <div className="h-full flex flex-col bg-sidebar border-r border-border select-none">
      {/* Search + Segmented Filter */}
      <div className="p-2.5 border-b border-border space-y-2">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter…"
            className="w-full h-7 pl-8 pr-6 rounded-md bg-background border border-input text-[12px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              aria-label="Clear filter"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>

        <div className="flex items-center justify-between text-[11px] text-muted-foreground">
          <div className="inline-flex rounded-md border border-border bg-secondary/60 p-0.5">
            <button
              type="button"
              onClick={() => setOnlyUnreviewed(false)}
              className={cn(
                "px-2 py-0.5 rounded-[4px] font-medium transition-colors",
                !onlyUnreviewed ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
              )}
            >
              All
            </button>
            <button
              type="button"
              onClick={() => setOnlyUnreviewed(true)}
              className={cn(
                "px-2 py-0.5 rounded-[4px] font-medium transition-colors",
                onlyUnreviewed ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
              )}
            >
              Unreviewed
            </button>
          </div>
          <span className="tabular-nums font-mono text-[10.5px]">
            {verifiedTables}/{draft.tables.length}
          </span>
        </div>
      </div>

      {/* Tree */}
      <div className="flex-1 overflow-y-auto px-1.5 py-2 space-y-3 text-[12px]">
        {/* Root */}
        <button
          type="button"
          onClick={() => onSelectNode(DATABASE_NODE_ID)}
          className={cn(
            "w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-left transition-colors",
            selectedNodeId === DATABASE_NODE_ID
              ? "bg-secondary text-foreground font-medium"
              : "text-foreground/80 hover:bg-secondary/60"
          )}
        >
          <Database className="w-3.5 h-3.5 text-primary shrink-0" />
          <span className="truncate flex-1">Overview</span>
          {draft.overview.verified && <Check className="w-3 h-3 text-primary shrink-0" />}
        </button>

        {/* Tables grouped by Domain */}
        <div className="space-y-0.5">
          <button
            type="button"
            onClick={() => setOpenSections((s) => ({ ...s, tables: !s.tables }))}
            className="w-full flex items-center justify-between px-2 py-1 text-[11px] font-medium text-muted-foreground hover:text-foreground"
          >
            <span className="flex items-center gap-1">
              {openSections.tables ? (
                <ChevronDown className="w-3 h-3" />
              ) : (
                <ChevronRight className="w-3 h-3" />
              )}
              Tables
            </span>
            <span className="tabular-nums font-mono text-[10.5px]">{draft.tables.length}</span>
          </button>

          {openSections.tables &&
            groupedDomains.map((g) => {
              const isOpen = expandedDomains[g.domain] ?? true;
              const domId = makeDomainNodeId(g.domain);
              return (
                <div key={g.domain}>
                  <div className="flex items-center gap-0.5 px-1">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedDomains((prev) => ({ ...prev, [g.domain]: !isOpen }))
                      }
                      className="p-1 text-muted-foreground hover:text-foreground"
                      aria-label={`Toggle ${g.domain}`}
                    >
                      {isOpen ? (
                        <ChevronDown className="w-3 h-3" />
                      ) : (
                        <ChevronRight className="w-3 h-3" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => onSelectNode(domId)}
                      className={cn(
                        "flex-1 flex items-center justify-between gap-2 px-1.5 py-1 rounded-md text-left min-w-0 transition-colors",
                        selectedNodeId === domId
                          ? "bg-secondary text-foreground"
                          : "text-muted-foreground hover:text-foreground hover:bg-secondary/60"
                      )}
                    >
                      <span className="truncate font-medium text-[11.5px]">{g.domain}</span>
                      <span className="text-[10px] font-mono text-muted-foreground tabular-nums shrink-0">
                        {g.allCount}
                      </span>
                    </button>
                  </div>

                  {isOpen && (
                    <div className="ml-4 pl-2 border-l border-border space-y-px mt-0.5 mb-1">
                      {g.tables.map((t) => {
                        const tid = makeTableNodeId(t.key);
                        const lowConf = !t.verified && t.confidence < 0.75;
                        return (
                          <button
                            key={t.key}
                            type="button"
                            onClick={() => onSelectNode(tid)}
                            className={cn(
                              "w-full flex items-center justify-between gap-2 px-2 py-1 rounded-md text-left transition-colors",
                              selectedNodeId === tid
                                ? "bg-secondary text-foreground"
                                : "text-muted-foreground hover:text-foreground hover:bg-secondary/60"
                            )}
                          >
                            <span className="flex items-center gap-1.5 min-w-0">
                              <Table2 className="w-3 h-3 opacity-70 shrink-0" />
                              <span className="truncate font-mono text-[11.5px]">{t.name}</span>
                            </span>
                            {t.verified ? (
                              <Check className="w-3 h-3 text-primary shrink-0" />
                            ) : lowConf ? (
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

        {/* Questions */}
        {filteredQuestions.length > 0 && (
          <div className="space-y-0.5 pt-2 border-t border-border">
            <button
              type="button"
              onClick={() => setOpenSections((s) => ({ ...s, questions: !s.questions }))}
              className="w-full flex items-center justify-between px-2 py-1 text-[11px] font-medium text-muted-foreground hover:text-foreground"
            >
              <span className="flex items-center gap-1">
                {openSections.questions ? (
                  <ChevronDown className="w-3 h-3" />
                ) : (
                  <ChevronRight className="w-3 h-3" />
                )}
                Questions
              </span>
              <span className="tabular-nums font-mono text-[10.5px]">
                {openQs > 0 ? openQs : filteredQuestions.length}
              </span>
            </button>
            {openSections.questions &&
              filteredQuestions.map((a) => {
                const aid = makeAmbiguityNodeId(a.id);
                return (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => onSelectNode(aid)}
                    className={cn(
                      "w-full flex items-center gap-2 px-2 py-1 rounded-md text-left transition-colors",
                      selectedNodeId === aid
                        ? "bg-secondary text-foreground"
                        : "text-muted-foreground hover:text-foreground hover:bg-secondary/60"
                    )}
                  >
                    <HelpCircle className="w-3 h-3 text-rose-500 shrink-0" />
                    <span className="truncate font-mono text-[11px] flex-1">{a.target}</span>
                    {a.status === "answered" ? (
                      <Check className="w-3 h-3 text-primary shrink-0" />
                    ) : a.status === "open" ? (
                      <span className="w-1.5 h-1.5 rounded-full bg-rose-500 shrink-0" />
                    ) : null}
                  </button>
                );
              })}
          </div>
        )}

        {/* Metrics */}
        {filteredMetrics.length > 0 && (
          <div className="space-y-0.5 pt-2 border-t border-border">
            <button
              type="button"
              onClick={() => setOpenSections((s) => ({ ...s, metrics: !s.metrics }))}
              className="w-full flex items-center justify-between px-2 py-1 text-[11px] font-medium text-muted-foreground hover:text-foreground"
            >
              <span className="flex items-center gap-1">
                {openSections.metrics ? (
                  <ChevronDown className="w-3 h-3" />
                ) : (
                  <ChevronRight className="w-3 h-3" />
                )}
                Metrics
              </span>
              <span className="tabular-nums font-mono text-[10.5px]">{filteredMetrics.length}</span>
            </button>
            {openSections.metrics &&
              filteredMetrics.map((m) => {
                const mid = makeMetricNodeId(m.id);
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => onSelectNode(mid)}
                    className={cn(
                      "w-full flex items-center gap-2 px-2 py-1 rounded-md text-left transition-colors",
                      selectedNodeId === mid
                        ? "bg-secondary text-foreground"
                        : "text-muted-foreground hover:text-foreground hover:bg-secondary/60",
                      !m.included && "opacity-45"
                    )}
                  >
                    <Sigma className="w-3 h-3 text-sky-500 shrink-0" />
                    <span className="truncate text-[11.5px] flex-1">{m.name}</span>
                    {m.verified && <Check className="w-3 h-3 text-primary shrink-0" />}
                  </button>
                );
              })}
          </div>
        )}

        {/* Rules */}
        {filteredRules.length > 0 && (
          <div className="space-y-0.5 pt-2 border-t border-border">
            <button
              type="button"
              onClick={() => setOpenSections((s) => ({ ...s, rules: !s.rules }))}
              className="w-full flex items-center justify-between px-2 py-1 text-[11px] font-medium text-muted-foreground hover:text-foreground"
            >
              <span className="flex items-center gap-1">
                {openSections.rules ? (
                  <ChevronDown className="w-3 h-3" />
                ) : (
                  <ChevronRight className="w-3 h-3" />
                )}
                Rules
              </span>
              <span className="tabular-nums font-mono text-[10.5px]">{filteredRules.length}</span>
            </button>
            {openSections.rules &&
              filteredRules.map((r) => {
                const rid = makeRuleNodeId(r.id);
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => onSelectNode(rid)}
                    className={cn(
                      "w-full flex items-center gap-2 px-2 py-1 rounded-md text-left transition-colors",
                      selectedNodeId === rid
                        ? "bg-secondary text-foreground"
                        : "text-muted-foreground hover:text-foreground hover:bg-secondary/60"
                    )}
                  >
                    <BookOpen className="w-3 h-3 text-violet-500 shrink-0" />
                    <span className="truncate text-[11.5px] flex-1">{r.title}</span>
                    {r.verified && <Check className="w-3 h-3 text-primary shrink-0" />}
                  </button>
                );
              })}
          </div>
        )}

        {/* Terms */}
        {filteredTerms.length > 0 && (
          <div className="space-y-0.5 pt-2 border-t border-border">
            <button
              type="button"
              onClick={() => setOpenSections((s) => ({ ...s, terms: !s.terms }))}
              className="w-full flex items-center justify-between px-2 py-1 text-[11px] font-medium text-muted-foreground hover:text-foreground"
            >
              <span className="flex items-center gap-1">
                {openSections.terms ? (
                  <ChevronDown className="w-3 h-3" />
                ) : (
                  <ChevronRight className="w-3 h-3" />
                )}
                Terms
              </span>
              <span className="tabular-nums font-mono text-[10.5px]">{filteredTerms.length}</span>
            </button>
            {openSections.terms &&
              filteredTerms.map((t) => {
                const tid = makeTermNodeId(t.id);
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => onSelectNode(tid)}
                    className={cn(
                      "w-full flex items-center gap-2 px-2 py-1 rounded-md text-left transition-colors",
                      selectedNodeId === tid
                        ? "bg-secondary text-foreground"
                        : "text-muted-foreground hover:text-foreground hover:bg-secondary/60"
                    )}
                  >
                    <Tag className="w-3 h-3 text-amber-500 shrink-0" />
                    <span className="truncate text-[11.5px] flex-1">{t.term}</span>
                  </button>
                );
              })}
          </div>
        )}
      </div>
    </div>
  );
}
