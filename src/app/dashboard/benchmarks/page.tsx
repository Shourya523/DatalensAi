"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  FlaskConical,
  Loader2,
  Play,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import DashboardLayout from "@/src/components/dashboard/DashboardLayout";
import {
  getBenchmarkRunDetailsAction,
  listBenchmarkRunsAction,
  runBenchmarkExperimentAction,
} from "@/src/actions/benchmark";
import type {
  BenchmarkArchitecture,
  BenchmarkDatasetId,
  BenchmarkDatasetMeta,
} from "@/src/lib/benchmark/datasets";
import { Button } from "@/src/components/ui/button";
import { cn } from "@/src/lib/utils";

type RunRow = {
  id: string;
  dataset: string;
  architecture: string;
  model: string;
  totalQuestions: number;
  passedQuestions: number;
  failedQuestions: number;
  executionAccuracy: number;
  avgLatencyMs: number;
  totalCostUsd: number;
  totalCredits: number;
  createdAt: string;
};

type ResultRow = {
  id: string;
  questionId: string;
  difficulty: string;
  question: string;
  referenceSql: string;
  generatedSql: string | null;
  passed: boolean;
  schemaLinkingScore: number;
  failureCategory: string | null;
  latencyMs: number;
  errorMessage: string | null;
};

export default function BenchmarkLabPage() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [datasets, setDatasets] = useState<BenchmarkDatasetMeta[]>([]);
  const [runs, setRuns] = useState<RunRow[]>([]);
  const [selectedRun, setSelectedRun] = useState<RunRow | null>(null);
  const [results, setResults] = useState<ResultRow[]>([]);

  const [dataset, setDataset] = useState<BenchmarkDatasetId>("chinook");
  const [architecture, setArchitecture] = useState<BenchmarkArchitecture>("kg_assisted");
  const [running, setRunning] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await listBenchmarkRunsAction();
    if (!res.success) {
      setError(res.error || "Access denied.");
    } else {
      setDatasets(res.datasets ?? []);
      setRuns((res.runs as RunRow[]) ?? []);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const openRun = async (runId: string) => {
    const res = await getBenchmarkRunDetailsAction(runId);
    if (res.success && res.run) {
      setSelectedRun(res.run as RunRow);
      setResults((res.results as ResultRow[]) ?? []);
    }
  };

  const handleRun = async () => {
    setRunning(true);
    const res = await runBenchmarkExperimentAction({ dataset, architecture });
    setRunning(false);
    if (!res.success) {
      toast.error(res.error || "Benchmark run failed.");
      return;
    }
    toast.success(`Completed: ${res.passed}/${res.total} passed (${res.accuracy}%)`);
    await load();
    if (res.runId) openRun(res.runId);
  };

  return (
    <DashboardLayout>
      <div className="w-full space-y-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight flex items-center gap-2">
            <FlaskConical className="w-5 h-5 text-primary" />
            Database Benchmark Lab
          </h1>
          <p className="text-xs text-muted-foreground mt-1">
            Internal evaluation platform measuring SQL correctness, schema linking, latency, and cost across Chinook, BIRD Mini-Dev, Spider 1.0, and Spider 2.0.
          </p>
        </div>

        {loading ? (
          <div className="py-20 flex justify-center">
            <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
          </div>
        ) : error ? (
          <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-6 flex items-center gap-3 text-xs text-amber-700 dark:text-amber-300">
            <ShieldAlert className="w-5 h-5 shrink-0" />
            <span>{error}</span>
          </div>
        ) : (
          <>
            {/* Experiment Runner */}
            <div className="rounded-xl border border-border bg-card p-4 flex flex-wrap items-end gap-3">
              <div className="space-y-1">
                <label className="text-[11px] text-muted-foreground">Dataset</label>
                <select
                  value={dataset}
                  onChange={(e) => setDataset(e.target.value as BenchmarkDatasetId)}
                  className="block h-8 rounded-md border border-input bg-background px-2.5 text-xs"
                >
                  {datasets.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} ({d.builtinQuestions > 0 ? `${d.builtinQuestions} built-in` : "import locally"})
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] text-muted-foreground">Architecture</label>
                <select
                  value={architecture}
                  onChange={(e) => setArchitecture(e.target.value as BenchmarkArchitecture)}
                  className="block h-8 rounded-md border border-input bg-background px-2.5 text-xs"
                >
                  <option value="direct_single">Direct single-model SQL</option>
                  <option value="schema_context">Schema context SQL</option>
                  <option value="kg_assisted">Knowledge-graph-assisted SQL</option>
                  <option value="multi_agent">Multi-agent SQL</option>
                  <option value="multi_agent_rag">Multi-agent + Graph RAG</option>
                </select>
              </div>

              <Button type="button" size="sm" disabled={running} onClick={handleRun} className="h-8 text-xs gap-1.5 font-semibold">
                {running ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                {running ? "Running…" : "Run Benchmark"}
              </Button>
            </div>

            {/* Dataset Attribution Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {datasets.map((d) => (
                <div key={d.id} className="rounded-xl border border-border bg-card p-3.5 space-y-1">
                  <p className="text-xs font-semibold text-foreground">{d.name}</p>
                  <p className="text-[11px] text-muted-foreground">{d.description}</p>
                  <p className="text-[10px] text-muted-foreground/80 pt-1">{d.licenseNote}</p>
                </div>
              ))}
            </div>

            {/* Run History */}
            <div className="rounded-xl border border-border bg-card overflow-x-auto">
              <div className="px-4 py-3 border-b border-border">
                <h2 className="text-sm font-semibold">Experiment History</h2>
              </div>
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-[11px] text-muted-foreground border-b border-border">
                    <th className="py-2 px-4 font-medium">Dataset</th>
                    <th className="py-2 px-3 font-medium">Architecture</th>
                    <th className="py-2 px-3 font-medium">Model</th>
                    <th className="py-2 px-3 font-medium text-right">Accuracy</th>
                    <th className="py-2 px-3 font-medium text-right">Latency</th>
                    <th className="py-2 px-3 font-medium text-right">Cost</th>
                    <th className="py-2 px-4 text-right font-medium">Inspect</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {runs.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-muted-foreground">
                        No benchmark runs yet. Run Chinook above to establish a baseline.
                      </td>
                    </tr>
                  ) : (
                    runs.map((r) => (
                      <tr key={r.id} className="hover:bg-secondary/30">
                        <td className="py-2 px-4 font-mono">{r.dataset}</td>
                        <td className="py-2 px-3">{r.architecture}</td>
                        <td className="py-2 px-3 font-mono text-muted-foreground">{r.model}</td>
                        <td className="py-2 px-3 text-right font-semibold tabular-nums">
                          {r.executionAccuracy}% ({r.passedQuestions}/{r.totalQuestions})
                        </td>
                        <td className="py-2 px-3 text-right tabular-nums text-muted-foreground">
                          {r.avgLatencyMs}ms
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">
                          ${r.totalCostUsd.toFixed(5)}
                        </td>
                        <td className="py-2 px-4 text-right">
                          <Button variant="outline" size="sm" className="h-6 px-2 text-[11px]" onClick={() => openRun(r.id)}>
                            Details
                          </Button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Per-Question Failure Analysis */}
            {selectedRun && (
              <div className="rounded-xl border border-border bg-card p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold">
                    Results: {selectedRun.dataset} · {selectedRun.architecture} ({selectedRun.executionAccuracy}%)
                  </h2>
                  <button
                    type="button"
                    onClick={() => setSelectedRun(null)}
                    className="text-xs text-muted-foreground hover:text-foreground"
                  >
                    Close
                  </button>
                </div>
                <div className="space-y-2">
                  {results.map((r) => (
                    <div
                      key={r.id}
                      className={cn(
                        "rounded-lg border p-3 space-y-1.5 text-xs",
                        r.passed ? "border-border bg-background/50" : "border-amber-500/35 bg-amber-500/[0.04]"
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium flex items-center gap-1.5">
                          {r.passed ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-primary shrink-0" />
                          ) : (
                            <XCircle className="w-3.5 h-3.5 text-destructive shrink-0" />
                          )}
                          [{r.difficulty}] {r.question}
                        </span>
                        <span className="text-[10.5px] font-mono text-muted-foreground shrink-0">
                          {r.failureCategory || "passed"} · {Math.round(r.schemaLinkingScore * 100)}% link
                        </span>
                      </div>
                      {!r.passed && r.errorMessage && (
                        <p className="text-[11px] text-amber-600 dark:text-amber-400">{r.errorMessage}</p>
                      )}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-1 text-[10.5px] font-mono">
                        <div className="rounded bg-card border border-border p-2 overflow-x-auto">
                          <p className="text-[9.5px] text-muted-foreground mb-1">Reference SQL</p>
                          {r.referenceSql}
                        </div>
                        <div className="rounded bg-card border border-border p-2 overflow-x-auto">
                          <p className="text-[9.5px] text-muted-foreground mb-1">Generated SQL</p>
                          {r.generatedSql || "—"}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </DashboardLayout>
  );
}
