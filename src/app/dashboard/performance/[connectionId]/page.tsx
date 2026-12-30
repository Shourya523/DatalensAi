"use client";

import { use, useEffect, useRef, useState } from "react";
import DashboardLayout from "@/src/components/dashboard/DashboardLayout";
import { analyzeSqlPlanAction } from "@/src/actions/enterprise";
import type {
  ParsedPlanNode,
  SqlPerformanceAnalysis,
} from "@/src/lib/intelligence/sql-explain-core";
import { Button } from "@/src/components/ui/button";
import { InfoTip } from "@/src/components/ui/info-tip";
import { useNavLoadingHold } from "@/src/hooks/use-nav-loading-hold";
import {
  AlertTriangle,
  Check,
  Copy,
  Gauge,
  Loader2,
  Play,
  ShieldCheck,
} from "lucide-react";
import { cn } from "@/src/lib/utils";
import { toast } from "sonner";

function PlanNodeView({ node, depth = 0 }: { node: ParsedPlanNode; depth?: number }) {
  return (
    <div className={cn("space-y-1.5", depth > 0 && "ml-5 pl-3 border-l border-border/60")}>
      <div className="rounded-lg border border-border/60 bg-background/70 px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-foreground">{node.nodeType}</span>
          {node.relation && (
            <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-secondary">
              {node.relation}
            </span>
          )}
          {node.indexName && (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-mono">
              idx: {node.indexName}
            </span>
          )}
        </div>
        <div className="flex items-center gap-3 text-[11px] text-muted-foreground tabular-nums">
          {node.totalCost !== undefined && (
            <span className="inline-flex items-center gap-1">
              cost: {node.totalCost.toFixed(1)}
              <InfoTip label="Planner's estimated cumulative cost for this node and its child steps (in arbitrary planner units, not milliseconds). Lower is cheaper." />
            </span>
          )}
          {node.planRows !== undefined && (
            <span className="inline-flex items-center gap-1">
              est rows: {node.planRows.toLocaleString()}
              <InfoTip label="Estimated number of rows the query planner expects this step to output based on table statistics." />
            </span>
          )}
        </div>
      </div>
      {node.filter && (
        <p className="text-[11px] font-mono text-muted-foreground pl-2">filter: {node.filter}</p>
      )}
      {node.children.map((c, idx) => (
        <PlanNodeView key={idx} node={c} depth={depth + 1} />
      ))}
    </div>
  );
}

export default function SqlPerformancePage({
  params,
}: {
  params: Promise<{ connectionId: string }>;
}) {
  const { connectionId } = use(params);
  const decodedId = decodeURIComponent(connectionId);

  const [sql, setSql] = useState(
    "SELECT *\nFROM public.orders\nORDER BY created_at DESC\nLIMIT 50"
  );
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<SqlPerformanceAnalysis | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useNavLoadingHold(analyzing);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(136, Math.min(el.scrollHeight, 420))}px`;
  }, [sql]);

  const handleAnalyze = async () => {
    if (!sql.trim()) return;
    setAnalyzing(true);
    setError(null);
    const res = await analyzeSqlPlanAction(decodedId, sql);
    setAnalyzing(false);
    if (!res.success || !res.analysis) {
      setError(res.error || "Failed to analyze SQL plan.");
      return;
    }
    setAnalysis(res.analysis);
    setNote(res.rawExplainNote ?? null);
  };

  const copyDdl = async (ddl: string, idx: number) => {
    await navigator.clipboard.writeText(ddl);
    setCopiedIdx(idx);
    toast.success("Copied suggested index DDL");
    setTimeout(() => setCopiedIdx(null), 1500);
  };

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-2xl font-semibold tracking-tight">SQL Performance</h1>
              <InfoTip label="Runs estimated EXPLAIN (without ANALYZE) in a read-only transaction — zero raw rows are returned or sent to AI." />
            </div>
            <p className="text-sm text-muted-foreground mt-0.5">
              Analyze execution plans, identify bottlenecks, and inspect evidence-backed index recommendations with trade-offs.
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1 rounded-full border border-emerald-500/25 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 self-start">
            <ShieldCheck className="w-3.5 h-3.5" /> Read-only EXPLAIN (Estimated Only)
          </span>
        </div>

        {/* SQL Input Card */}
        <div className="rounded-xl border border-border/70 bg-card/60 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <label className="text-xs font-medium text-muted-foreground">Read-Only SQL Query</label>
            <Button
              size="sm"
              onClick={handleAnalyze}
              disabled={analyzing || !sql.trim()}
              className="h-8 gap-1.5 rounded-lg"
            >
              {analyzing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
              Analyze Plan
            </Button>
          </div>
          <textarea
            ref={textareaRef}
            value={sql}
            onChange={(e) => setSql(e.target.value)}
            rows={6}
            spellCheck={false}
            className="w-full min-h-[136px] resize-none rounded-lg border border-border bg-background/90 p-3 font-mono text-xs leading-relaxed focus:outline-none focus:ring-1 focus:ring-ring"
          />
          {error && (
            <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive flex items-center gap-2">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              {error}
            </div>
          )}
        </div>

        {analysis && (
          <div className="space-y-5">
            {/* Summary Metrics */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="rounded-xl border border-border/70 bg-card/60 px-4 py-3">
                <p className="text-[11px] text-muted-foreground inline-flex items-center gap-1">
                  Complexity Score
                  <InfoTip label="0–100 heuristic score measuring how heavy the query plan is based on joins, sequential scans, sorts, and aggregations. Higher means more expensive or complex execution." />
                </p>
                <p className="text-2xl font-semibold tabular-nums mt-0.5">
                  {analysis.complexityScore}
                  <span className="text-xs font-normal text-muted-foreground ml-1.5 uppercase">
                    {analysis.complexityLevel}
                  </span>
                </p>
              </div>
              <div className="rounded-xl border border-border/70 bg-card/60 px-4 py-3">
                <p className="text-[11px] text-muted-foreground inline-flex items-center gap-1">
                  Estimated Cost
                  <InfoTip label="The database query planner's estimated total work (disk I/O + CPU cost units, NOT milliseconds or dollars). Compare relative costs before and after indexing — lower is faster." />
                </p>
                <p className="text-2xl font-semibold tabular-nums mt-0.5">
                  {analysis.estimatedTotalCost !== null ? analysis.estimatedTotalCost.toFixed(1) : "—"}
                </p>
              </div>
              <div className="rounded-xl border border-border/70 bg-card/60 px-4 py-3">
                <p className="text-[11px] text-muted-foreground inline-flex items-center gap-1">
                  Bottlenecks
                  <InfoTip label="Slow or risky operations spotted in the execution plan — such as full Sequential Scans on large tables, Nested Loops without indexes, or expensive in-memory Sorts." />
                </p>
                <p className="text-2xl font-semibold tabular-nums mt-0.5">{analysis.bottlenecks.length}</p>
              </div>
              <div className="rounded-xl border border-border/70 bg-card/60 px-4 py-3">
                <p className="text-[11px] text-muted-foreground inline-flex items-center gap-1">
                  Index Suggestions
                  <InfoTip label="Suggested CREATE INDEX DDL statements for unindexed foreign keys or filter columns involved in this query. Never auto-applied — review write-overhead trade-offs before running." />
                </p>
                <p className="text-2xl font-semibold tabular-nums mt-0.5">{analysis.indexRecommendations.length}</p>
              </div>
            </div>

            {note && (
              <p className="text-xs text-muted-foreground px-1">{note}</p>
            )}

            {/* Plan Tree */}
            {analysis.planTree && (
              <div className="rounded-xl border border-border/70 bg-card/60 p-4 space-y-3">
                <div className="flex items-center gap-2">
                  <Gauge className="w-4 h-4 text-muted-foreground" />
                  <h2 className="text-sm font-semibold">Execution Plan Tree (Estimated)</h2>
                  <InfoTip label="Step-by-step tree showing how the database engine plans to scan, filter, sort, and join tables from child nodes (bottom) up to the root result." />
                </div>
                <PlanNodeView node={analysis.planTree} />
              </div>
            )}

            {/* Bottlenecks */}
            <div className="rounded-xl border border-border/70 bg-card/60 p-4 space-y-3">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold">Performance Findings</h2>
                <InfoTip label="Structural bottlenecks detected from the estimated execution plan and schema metadata, ranked by severity (critical, warning, info)." />
              </div>
              {analysis.bottlenecks.length === 0 ? (
                <p className="text-xs text-muted-foreground">No obvious structural bottlenecks detected.</p>
              ) : (
                <div className="space-y-2.5">
                  {analysis.bottlenecks.map((b, idx) => (
                    <div
                      key={idx}
                      className="rounded-lg border border-border/60 bg-background/60 p-3 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold">{b.title}</span>
                        <span
                          className={cn(
                            "text-[10px] font-medium uppercase px-1.5 py-0.5 rounded",
                            b.severity === "critical"
                              ? "bg-rose-500/15 text-rose-500"
                              : b.severity === "warning"
                                ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                                : "bg-secondary text-muted-foreground"
                          )}
                        >
                          {b.severity}
                        </span>
                      </div>
                      <p className="text-muted-foreground">{b.evidence}</p>
                      <p className="text-foreground/85">{b.recommendation}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Index Recommendations */}
            <div className="rounded-xl border border-border/70 bg-card/60 p-4 space-y-3">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold">Index Recommendations (Never Auto-Applied)</h2>
                <InfoTip label="Creating an index speeds up SELECT joins and WHERE lookups, at the trade-off of extra disk storage and slightly slower INSERT/UPDATE/DELETE writes." />
              </div>
              {analysis.indexRecommendations.length === 0 ? (
                <p className="text-xs text-muted-foreground">No unindexed foreign keys found among referenced tables.</p>
              ) : (
                <div className="space-y-3">
                  {analysis.indexRecommendations.map((rec, idx) => (
                    <div key={idx} className="rounded-lg border border-border/60 bg-background/60 p-3.5 space-y-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold">{rec.table} ({rec.columns.join(", ")})</span>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => copyDdl(rec.suggestedDdl, idx)}
                          className="h-7 gap-1 text-[11px] rounded-md"
                        >
                          {copiedIdx === idx ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                          Copy DDL
                        </Button>
                      </div>
                      <p className="text-foreground/85">{rec.reason}</p>
                      <pre className="rounded bg-card border border-border/60 px-2.5 py-1.5 font-mono text-[11px] overflow-x-auto">
                        {rec.suggestedDdl}
                      </pre>
                      <p className="text-[11px] text-muted-foreground">Trade-off: {rec.tradeOff}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
