"use client";

import { use, useCallback, useEffect, useState } from "react";
import DashboardLayout from "@/src/components/dashboard/DashboardLayout";
import {
  listEvaluationHistoryAction,
  runAndSaveEvaluationAction,
  type EvalHistoryDTO,
} from "@/src/actions/enterprise";
import { Button } from "@/src/components/ui/button";
import { InfoTip } from "@/src/components/ui/info-tip";
import { useNavLoadingHold } from "@/src/hooks/use-nav-loading-hold";
import { CheckCircle2, Loader2, Play, XCircle } from "lucide-react";
import { cn } from "@/src/lib/utils";
import { toast } from "sonner";

export default function AiEvaluationsPage({
  params,
}: {
  params: Promise<{ connectionId: string }>;
}) {
  const { connectionId } = use(params);
  const decodedId = decodeURIComponent(connectionId);

  const [runs, setRuns] = useState<EvalHistoryDTO[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);

  useNavLoadingHold(loading || running);

  const load = useCallback(async () => {
    setLoading(true);
    const res = await listEvaluationHistoryAction(decodedId);
    if (res.success) {
      setRuns(res.runs);
      if (res.runs.length > 0 && !selectedId) setSelectedId(res.runs[0].id);
    }
    setLoading(false);
  }, [decodedId, selectedId]);

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [decodedId]);

  const handleRun = async () => {
    setRunning(true);
    const res = await runAndSaveEvaluationAction(decodedId);
    setRunning(false);
    if (!res.success || !res.data) {
      toast.error(res.error || "Evaluation run failed.");
      return;
    }
    setRuns((prev) => [res.data!, ...prev]);
    setSelectedId(res.data.id);
    toast.success(`Evaluation complete: ${res.data.overallScore}% (${res.data.passedCases}/${res.data.totalCases})`);
  };

  const active = runs.find((r) => r.id === selectedId) ?? runs[0] ?? null;

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-2xl font-semibold tracking-tight">AI Evaluations</h1>
              <InfoTip label="Automated regression test suite that verifies SQL safety, hybrid search retrieval, intent routing, and privacy enforcement against the live codebase." />
            </div>
            <p className="text-sm text-muted-foreground mt-0.5">
              Real executed regression checks for SQL safety, RAG/BM25 retrieval, glossary resolution, intent routing, and Zero-Row Privacy. Zero fabricated scores.
            </p>
          </div>
          <Button size="sm" onClick={handleRun} disabled={running} className="h-9 gap-1.5 rounded-lg">
            {running ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
            Run Evaluation
          </Button>
        </div>

        {loading ? (
          <div className="py-20 flex justify-center"><Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /></div>
        ) : !active ? (
          <div className="rounded-xl border border-dashed border-border/70 py-16 text-center space-y-2 text-xs text-muted-foreground">
            <p className="text-sm font-medium text-foreground">No evaluation runs recorded yet</p>
            <p>Click <span className="font-medium text-foreground">Run Evaluation</span> to execute the real suite and persist baseline results.</p>
          </div>
        ) : (
          <div className="space-y-5">
            {/* Score Cards */}
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
              <div className="rounded-xl border border-border/70 bg-card/60 px-4 py-3">
                <p className="text-[11px] text-muted-foreground inline-flex items-center gap-1">
                  Overall Score
                  <InfoTip label="Percentage of all evaluation test cases that passed in this run." />
                </p>
                <p className="text-2xl font-semibold tabular-nums mt-0.5">{active.overallScore}%</p>
              </div>
              {(
                [
                  [
                    "SQL Safety",
                    active.suites.sql_safety,
                    "Tests that read-only SQL validation blocks DDL/DML mutations, multi-statement injections, and forbidden functions while allowing valid SELECT/WITH queries.",
                  ],
                  [
                    "RAG Retrieval",
                    active.suites.rag_retrieval,
                    "Tests Hybrid RAG (pgvector + BM25 + Reciprocal Rank Fusion + FK expansion) accuracy on retrieving the right schema context.",
                  ],
                  [
                    "Intent Routing",
                    active.suites.intent_routing,
                    "Tests whether user questions are accurately classified into schema exploration, SQL generation, quality audit, or glossary lookup intents.",
                  ],
                  [
                    "Privacy Guard",
                    active.suites.privacy_guard,
                    "Verifies assertNoRowLevelData() and secret redaction block raw row values and database URIs from reaching external AI providers.",
                  ],
                ] as const
              ).map(([label, stat, tip]) => (
                <div key={label} className="rounded-xl border border-border/70 bg-card/60 px-4 py-3">
                  <p className="text-[11px] text-muted-foreground inline-flex items-center gap-1">
                    {label}
                    <InfoTip label={tip} />
                  </p>
                  <p className="text-2xl font-semibold tabular-nums mt-0.5">
                    {stat.accuracyPct}%
                    <span className="text-xs font-normal text-muted-foreground ml-1.5">
                      {stat.passed}/{stat.total}
                    </span>
                  </p>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-4 gap-5">
              {/* History */}
              <div className="rounded-xl border border-border/70 bg-card/50 divide-y divide-border/50 max-h-[520px] overflow-y-auto">
                {runs.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setSelectedId(r.id)}
                    className={cn(
                      "w-full text-left px-3.5 py-2.5 text-xs transition-colors",
                      active.id === r.id ? "bg-secondary/80" : "hover:bg-secondary/40"
                    )}
                  >
                    <div className="flex justify-between font-medium tabular-nums">
                      <span>{r.overallScore}%</span>
                      <span className="text-muted-foreground">{r.passedCases}/{r.totalCases}</span>
                    </div>
                    <p className="text-[10px] text-muted-foreground mt-0.5">
                      {new Date(r.executedAt).toLocaleString()} · {r.durationMs}ms
                    </p>
                  </button>
                ))}
              </div>

              {/* Test Case Results */}
              <div className="lg:col-span-3 rounded-xl border border-border/70 bg-card/60 divide-y divide-border/40 overflow-hidden">
                {active.results.map((c) => (
                  <div key={c.id} className="px-4 py-2.5 flex items-start justify-between gap-3 text-xs">
                    <div className="flex items-start gap-2.5 min-w-0">
                      {c.passed ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                      ) : (
                        <XCircle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0">
                        <p className="font-medium">{c.name}</p>
                        <p className="text-[11px] text-muted-foreground">{c.detail}</p>
                      </div>
                    </div>
                    <span className="text-[10px] uppercase font-mono text-muted-foreground shrink-0">
                      {c.suite}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
