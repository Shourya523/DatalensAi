"use client";

import React, { useMemo, useState } from "react";
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  KeyRound,
  Link2,
  Search,
  Table2,
} from "lucide-react";
import {
  describeRelationshipPlainly,
  formatCardinalityShort,
  formatRelationshipOrigin,
} from "@/src/lib/intelligence/kg-explorer-core";
import type { DatabaseUnderstanding } from "@/src/lib/intelligence/understanding-types";
import { cn } from "@/src/lib/utils";

type SchemaProps = {
  draft: DatabaseUnderstanding;
  searchQuery: string;
  onSelectTableInGraph: (tableKey: string) => void;
  onSelectRelInGraph: (relId: string) => void;
};

/**
 * Structured, expandable Schema View backed by the exact same graph model.
 */
export function ExplorerSchemaView({
  draft,
  searchQuery,
  onSelectTableInGraph,
  onSelectRelInGraph,
}: SchemaProps) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [localFilter, setLocalFilter] = useState("");
  const q = (localFilter || searchQuery).trim().toLowerCase();

  const tables = useMemo(() => {
    return draft.tables.filter((t) => {
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        t.key.toLowerCase().includes(q) ||
        (t.domain || "").toLowerCase().includes(q) ||
        t.columns.some((c) => c.name.toLowerCase().includes(q))
      );
    });
  }, [draft.tables, q]);

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-8 py-6">
      <div className="w-full max-w-[1440px] mx-auto space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold tracking-tight text-foreground">Schema</h2>
            <p className="text-xs text-muted-foreground">
              {tables.length} table{tables.length === 1 ? "" : "s"} · click any row to inspect columns or jump to Graph View
            </p>
          </div>
          <div className="relative w-60">
            <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={localFilter}
              onChange={(e) => setLocalFilter(e.target.value)}
              placeholder="Filter tables or columns…"
              className="w-full h-8 pl-8 pr-3 rounded-lg border border-border bg-card text-xs focus:outline-none focus:ring-1 focus:ring-ring"
            />
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card divide-y divide-border overflow-hidden">
          {tables.length === 0 ? (
            <p className="text-xs text-muted-foreground py-12 text-center">No matching tables.</p>
          ) : (
            tables.map((t) => {
              const open = Boolean(expanded[t.key]);
              const rels = draft.relationships.filter(
                (r) => r.sourceTable === t.key || r.targetTable === t.key
              );
              return (
                <div key={t.key}>
                  <div className="flex items-center gap-3 px-4 py-3 hover:bg-secondary/40 transition-colors">
                    <button
                      type="button"
                      onClick={() => setExpanded((p) => ({ ...p, [t.key]: !open }))}
                      className="flex items-center gap-2.5 min-w-0 flex-1 text-left"
                    >
                      {open ? (
                        <ChevronDown className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                      )}
                      <Table2 className="w-4 h-4 text-primary shrink-0" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-foreground truncate">
                            {t.name}
                          </span>
                          <span className="text-[10.5px] text-muted-foreground hidden sm:inline">
                            {t.domain || "General"}
                          </span>
                          {t.verified && (
                            <Check className="w-3 h-3 text-primary shrink-0" />
                          )}
                        </div>
                        <p className="text-[11px] text-muted-foreground truncate max-w-xl">
                          {t.purpose || "No description yet."}
                        </p>
                      </div>
                    </button>

                    <div className="flex items-center gap-3 shrink-0 text-[11px] text-muted-foreground tabular-nums">
                      <span className="hidden sm:inline">{t.columns.length} cols</span>
                      <span className="hidden sm:inline">{rels.length} links</span>
                      <button
                        type="button"
                        onClick={() => onSelectTableInGraph(t.key)}
                        className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md border border-border bg-background hover:bg-secondary text-foreground text-[11px] font-medium transition-colors"
                      >
                        Graph
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    </div>
                  </div>

                  {open && (
                    <div className="px-4 sm:px-10 pb-4 pt-1 bg-background/50 border-t border-border/60 space-y-3">
                      <div className="overflow-x-auto">
                        <table className="w-full text-[11.5px]">
                          <thead>
                            <tr className="text-left text-[10.5px] text-muted-foreground border-b border-border/70">
                              <th className="py-1.5 pr-3 font-medium">Column</th>
                              <th className="py-1.5 pr-3 font-medium">Type</th>
                              <th className="py-1.5 pr-3 font-medium">Key</th>
                              <th className="py-1.5 font-medium">Description</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border/40">
                            {t.columns.map((c) => (
                              <tr key={c.name}>
                                <td className="py-1.5 pr-3 font-mono text-foreground">{c.name}</td>
                                <td className="py-1.5 pr-3 font-mono text-muted-foreground">
                                  {c.dataType}
                                </td>
                                <td className="py-1.5 pr-3">
                                  {c.isPrimaryKey ? (
                                    <span className="inline-flex items-center gap-1 text-[10px] text-amber-600 dark:text-amber-400">
                                      <KeyRound className="w-2.5 h-2.5" /> PK
                                    </span>
                                  ) : c.isForeignKey ? (
                                    <span className="inline-flex items-center gap-1 text-[10px] text-primary">
                                      <Link2 className="w-2.5 h-2.5" /> FK
                                    </span>
                                  ) : (
                                    <span className="text-muted-foreground/50">—</span>
                                  )}
                                </td>
                                <td className="py-1.5 text-muted-foreground">
                                  {c.businessMeaning || "—"}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      {rels.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {rels.map((r) => (
                            <button
                              key={r.id}
                              type="button"
                              onClick={() => onSelectRelInGraph(r.id)}
                              className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md border border-border bg-card hover:bg-secondary text-[11px] font-mono text-foreground/85"
                            >
                              <span>{r.sourceTable.split(".").pop()}.{r.sourceColumn}</span>
                              <span className="text-muted-foreground">→</span>
                              <span>{r.targetTable.split(".").pop()}.{r.targetColumn}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

type RelationsProps = {
  draft: DatabaseUnderstanding;
  searchQuery: string;
  onSelectRelInGraph: (relId: string) => void;
  onToggleVerify?: (relId: string, verified: boolean) => void;
  canEdit: boolean;
};

/**
 * Structured Relationship View backed by the exact same graph model.
 */
export function ExplorerRelationsView({
  draft,
  searchQuery,
  onSelectRelInGraph,
  onToggleVerify,
  canEdit,
}: RelationsProps) {
  const [originFilter, setOriginFilter] = useState<"all" | "verified_db" | "ai_inferred" | "user_added">("all");
  const [localFilter, setLocalFilter] = useState("");
  const q = (localFilter || searchQuery).trim().toLowerCase();

  const rels = useMemo(() => {
    return draft.relationships.filter((r) => {
      if (originFilter !== "all" && r.source !== originFilter) return false;
      if (!q) return true;
      return `${r.sourceTable} ${r.sourceColumn} ${r.targetTable} ${r.targetColumn} ${r.meaning}`
        .toLowerCase()
        .includes(q);
    });
  }, [draft.relationships, originFilter, q]);

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-8 py-6">
      <div className="w-full max-w-[1440px] mx-auto space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold tracking-tight text-foreground">Relationships</h2>
            <p className="text-xs text-muted-foreground">
              {rels.length} connection{rels.length === 1 ? "" : "s"} between tables
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={originFilter}
              onChange={(e) => setOriginFilter(e.target.value as typeof originFilter)}
              className="h-8 rounded-lg border border-border bg-card px-2.5 text-xs"
            >
              <option value="all">All sources</option>
              <option value="verified_db">Foreign keys</option>
              <option value="ai_inferred">Inferred</option>
              <option value="user_added">Custom</option>
            </select>
            <div className="relative w-52">
              <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                value={localFilter}
                onChange={(e) => setLocalFilter(e.target.value)}
                placeholder="Filter relationships…"
                className="w-full h-8 pl-8 pr-3 rounded-lg border border-border bg-card text-xs focus:outline-none focus:ring-1 focus:ring-ring"
              />
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-[11px] text-muted-foreground border-b border-border bg-secondary/30">
                <th className="py-2.5 px-4 font-medium">Connection</th>
                <th className="py-2.5 px-3 font-medium">Meaning</th>
                <th className="py-2.5 px-3 font-medium">Type</th>
                <th className="py-2.5 px-3 font-medium">Source</th>
                <th className="py-2.5 px-3 font-medium">Status</th>
                <th className="py-2.5 px-4 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {rels.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-muted-foreground">
                    No matching relationships.
                  </td>
                </tr>
              ) : (
                rels.map((r) => {
                  const origin = formatRelationshipOrigin(r.source);
                  return (
                    <tr key={r.id} className="hover:bg-secondary/30 transition-colors">
                      <td className="py-2.5 px-4 font-mono whitespace-nowrap">
                        <span className="font-semibold text-foreground">
                          {r.sourceTable.split(".").pop()}
                        </span>
                        <span className="text-muted-foreground">.{r.sourceColumn}</span>
                        <span className="mx-1.5 text-muted-foreground">→</span>
                        <span className="font-semibold text-foreground">
                          {r.targetTable.split(".").pop()}
                        </span>
                        <span className="text-muted-foreground">.{r.targetColumn}</span>
                      </td>
                      <td className="py-2.5 px-3 text-muted-foreground max-w-xs truncate">
                        {describeRelationshipPlainly(r)}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-muted-foreground whitespace-nowrap">
                        {formatCardinalityShort(r.relationType)}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span
                          className={cn(
                            "text-[10.5px] px-2 py-0.5 rounded-full border",
                            origin.tone === "db"
                              ? "border-primary/30 bg-primary/10 text-primary"
                              : origin.tone === "ai"
                                ? "border-amber-500/35 bg-amber-500/10 text-amber-600 dark:text-amber-400"
                                : "border-sky-500/35 bg-sky-500/10 text-sky-600 dark:text-sky-400"
                          )}
                        >
                          {origin.label}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        {canEdit && onToggleVerify ? (
                          <button
                            type="button"
                            onClick={() => onToggleVerify(r.id, !r.verified)}
                            className={cn(
                              "text-[11px] font-medium",
                              r.verified ? "text-primary" : "text-muted-foreground hover:text-foreground"
                            )}
                          >
                            {r.verified ? "Verified" : "Mark verified"}
                          </button>
                        ) : (
                          <span className={r.verified ? "text-primary" : "text-muted-foreground"}>
                            {r.verified ? "Verified" : "Unverified"}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onSelectRelInGraph(r.id)}
                          className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md border border-border bg-background hover:bg-secondary text-[11px] font-medium"
                        >
                          Graph
                          <ArrowRight className="w-3 h-3" />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
