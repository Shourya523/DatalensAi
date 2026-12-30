"use client";

import { use, useCallback, useEffect, useState } from "react";
import DashboardLayout from "@/src/components/dashboard/DashboardLayout";
import {
  analyzeUnifiedImpactAction,
  deleteMetricAction,
  listMetricsAction,
  upsertMetricAction,
  type MetricDTO,
} from "@/src/actions/enterprise";
import { Button } from "@/src/components/ui/button";
import { Input } from "@/src/components/ui/input";
import { InfoTip } from "@/src/components/ui/info-tip";
import { useNavLoadingHold } from "@/src/hooks/use-nav-loading-hold";
import {
  AlertTriangle,
  CheckCircle2,
  Edit3,
  GitFork,
  Loader2,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";

export default function MetricRegistryPage({
  params,
}: {
  params: Promise<{ connectionId: string }>;
}) {
  const { connectionId } = use(params);
  const decodedId = decodeURIComponent(connectionId);

  const [metrics, setMetrics] = useState<MetricDTO[]>([]);
  const [circularPairs, setCircularPairs] = useState<Array<[string, string]>>([]);
  const [duplicateFormulas, setDuplicateFormulas] = useState<Array<{ formula: string; metricNames: string[] }>>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [definition, setDefinition] = useState("");
  const [formulaSql, setFormulaSql] = useState("");
  const [sourceTables, setSourceTables] = useState("");
  const [sourceColumns, setSourceColumns] = useState("");
  const [unit, setUnit] = useState("");
  const [owner, setOwner] = useState("");
  const [status, setStatus] = useState<"draft" | "approved" | "deprecated">("draft");

  // Unified Cross-Artifact Impact checker
  const [impactTable, setImpactTable] = useState("");
  const [impactCol, setImpactCol] = useState("");
  const [impactResult, setImpactResult] = useState<Awaited<ReturnType<typeof analyzeUnifiedImpactAction>>["data"]>(undefined);
  const [checkingImpact, setCheckingImpact] = useState(false);

  useNavLoadingHold(loading || saving || checkingImpact);

  const load = useCallback(async () => {
    setLoading(true);
    const res = await listMetricsAction(decodedId);
    if (res.success) {
      setMetrics(res.metrics);
      setCircularPairs(res.circularPairs);
      setDuplicateFormulas(res.duplicateFormulas);
    }
    setLoading(false);
  }, [decodedId]);

  useEffect(() => {
    load();
  }, [load]);

  const resetForm = () => {
    setEditingId(null);
    setName("");
    setDefinition("");
    setFormulaSql("");
    setSourceTables("");
    setSourceColumns("");
    setUnit("");
    setOwner("");
    setStatus("draft");
    setShowForm(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const res = await upsertMetricAction({
      id: editingId ?? undefined,
      connectionId: decodedId,
      name,
      definition,
      formulaSql,
      sourceTables: sourceTables.split(",").map((s) => s.trim()).filter(Boolean),
      sourceColumns: sourceColumns.split(",").map((s) => s.trim()).filter(Boolean),
      unit: unit.trim() || null,
      owner: owner.trim() || null,
      status,
    });
    setSaving(false);
    if (!res.success) {
      toast.error(res.error || "Could not save metric.");
      return;
    }
    toast.success(editingId ? "Updated metric (version bumped)." : "Created metric.");
    resetForm();
    load();
  };

  const handleImpactCheck = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!impactTable.trim()) return;
    setCheckingImpact(true);
    const res = await analyzeUnifiedImpactAction(decodedId, impactTable, impactCol || undefined);
    setCheckingImpact(false);
    if (res.success) setImpactResult(res.data);
    else toast.error(res.error || "Impact scan failed.");
  };

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-2xl font-semibold tracking-tight">Metric Registry</h1>
              <InfoTip label="Distinct business terms remain separate unless explicitly mapped. Detects circular dependencies and duplicate SQL formulas automatically." />
            </div>
            <p className="text-sm text-muted-foreground mt-0.5">
              Define versioned, approved business metrics and check cross-artifact breakage across dashboards, queries, and glossary entries.
            </p>
          </div>
          <Button
            size="sm"
            className="h-9 gap-1.5 rounded-lg"
            onClick={() => {
              resetForm();
              setShowForm(true);
            }}
          >
            <Plus className="w-3.5 h-3.5" /> New Metric
          </Button>
        </div>

        {(circularPairs.length > 0 || duplicateFormulas.length > 0) && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs space-y-1 text-amber-700 dark:text-amber-300">
            {circularPairs.length > 0 && (
              <p className="flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5" />
                Circular dependency detected: {circularPairs.map((p) => `${p[0]} ↔ ${p[1]}`).join(", ")}
                <InfoTip label="Two or more metrics reference each other in a loop, which can cause infinite recursion or inconsistent calculations." />
              </p>
            )}
            {duplicateFormulas.length > 0 && (
              <p className="flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5" />
                Duplicate SQL formulas shared across: {duplicateFormulas.map((d) => d.metricNames.join(" / ")).join("; ")}
                <InfoTip label="Multiple metric definitions share the exact same SQL expression — consider consolidating or clarifying distinct names." />
              </p>
            )}
          </div>
        )}

        {showForm && (
          <form onSubmit={handleSubmit} className="rounded-xl border border-border/80 bg-card/70 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">{editingId ? "Edit Metric" : "Create Business Metric"}</h2>
              <button type="button" onClick={resetForm}><X className="w-4 h-4 text-muted-foreground" /></button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Metric name (e.g. Net Profit)" className="h-9 text-xs" required />
              <Input value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="Unit (e.g. USD, %)" className="h-9 text-xs" />
              <select value={status} onChange={(e) => setStatus(e.target.value as "draft" | "approved" | "deprecated")} className="h-9 rounded-lg border border-border bg-background px-2.5 text-xs">
                <option value="draft">Draft</option>
                <option value="approved">Approved</option>
                <option value="deprecated">Deprecated</option>
              </select>
            </div>
            <textarea
              value={definition}
              onChange={(e) => setDefinition(e.target.value)}
              placeholder="Explicit business definition (e.g. Gross revenue minus refunds and discounts)"
              rows={2}
              className="w-full rounded-lg border border-border bg-background p-2.5 text-xs"
            />
            <Input
              value={formulaSql}
              onChange={(e) => setFormulaSql(e.target.value)}
              placeholder="SQL Formula (e.g. SUM(orders.total_amount - orders.discount_amount))"
              className="h-9 text-xs font-mono"
              required
            />
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <Input value={sourceTables} onChange={(e) => setSourceTables(e.target.value)} placeholder="Source tables (orders, refunds)" className="h-9 text-xs font-mono" />
              <Input value={sourceColumns} onChange={(e) => setSourceColumns(e.target.value)} placeholder="Source columns (orders.total_amount)" className="h-9 text-xs font-mono" />
              <Input value={owner} onChange={(e) => setOwner(e.target.value)} placeholder="Owner (e.g. Finance)" className="h-9 text-xs" />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={resetForm}>Cancel</Button>
              <Button type="submit" size="sm" disabled={saving} className="gap-1.5">
                {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Save Metric
              </Button>
            </div>
          </form>
        )}

        {/* Metrics List */}
        {loading ? (
          <div className="py-16 flex justify-center"><Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /></div>
        ) : metrics.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border/70 py-14 text-center text-xs text-muted-foreground">
            No metrics registered yet. Add metrics like Average Order Value, MRR, or Customer Retention.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {metrics.map((m) => (
              <div key={m.id} className="rounded-xl border border-border/70 bg-card/60 p-4 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-semibold">{m.name}</h3>
                      <span className="text-[10px] font-mono text-muted-foreground">v{m.version}</span>
                      <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-secondary text-muted-foreground">
                        {m.status === "approved" && <CheckCircle2 className="w-2.5 h-2.5 text-emerald-500" />}
                        {m.status}
                      </span>
                    </div>
                    {m.owner && <p className="text-[11px] text-muted-foreground">Owner: {m.owner}</p>}
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(m.id);
                        setName(m.name);
                        setDefinition(m.definition);
                        setFormulaSql(m.formulaSql);
                        setSourceTables(m.sourceTables.join(", "));
                        setSourceColumns(m.sourceColumns.join(", "));
                        setUnit(m.unit ?? "");
                        setOwner(m.owner ?? "");
                        setStatus(m.status as "draft" | "approved" | "deprecated");
                        setShowForm(true);
                      }}
                      className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary/70"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const r = await deleteMetricAction(decodedId, m.id);
                        if (r.success) {
                          setMetrics((prev) => prev.filter((x) => x.id !== m.id));
                          toast.success("Deleted metric.");
                        }
                      }}
                      className="p-1.5 rounded-md text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <p className="text-xs text-foreground/85">{m.definition}</p>
                <pre className="rounded-lg border border-border/60 bg-background/70 px-3 py-2 text-[11px] font-mono overflow-x-auto">
                  {m.formulaSql}
                </pre>
                {m.sourceTables.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {m.sourceTables.map((t) => (
                      <span key={t} className="text-[10px] font-mono px-1.5 py-0.5 rounded border border-border/60">
                        {t}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {/* Unified Cross-Artifact Dependency Impact Checker */}
        <div className="rounded-xl border border-border/70 bg-card/60 p-5 space-y-4">
          <div className="flex items-center gap-2">
            <GitFork className="w-4 h-4 text-muted-foreground" />
            <h2 className="text-sm font-semibold">Cross-Artifact Impact Check</h2>
            <InfoTip label="Distinguishes verified database FKs, verified DataLens-managed dependencies, inferred SQL references, and untracked external code." />
          </div>
          <form onSubmit={handleImpactCheck} className="flex flex-col sm:flex-row gap-2">
            <Input
              value={impactTable}
              onChange={(e) => setImpactTable(e.target.value)}
              placeholder="Table name (e.g. orders)"
              className="h-9 text-xs font-mono"
            />
            <Input
              value={impactCol}
              onChange={(e) => setImpactCol(e.target.value)}
              placeholder="Optional column (e.g. total_amount)"
              className="h-9 text-xs font-mono"
            />
            <Button type="submit" size="sm" disabled={checkingImpact || !impactTable.trim()} className="h-9 gap-1.5 shrink-0">
              {checkingImpact ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
              Scan Impact
            </Button>
          </form>

          {impactResult && (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 text-xs pt-1">
              <div className="rounded-lg border border-border/60 bg-background/60 p-3 space-y-1.5">
                <p className="font-semibold">DB Foreign Keys ({impactResult.verifiedDbForeignKeys.length})</p>
                <p className="text-[10px] text-emerald-600 dark:text-emerald-400">verified_db</p>
                {impactResult.verifiedDbForeignKeys.map((fk, i) => (
                  <p key={i} className="font-mono text-[10px] text-muted-foreground truncate">{fk.from} → {fk.to}</p>
                ))}
              </div>
              <div className="rounded-lg border border-border/60 bg-background/60 p-3 space-y-1.5">
                <p className="font-semibold">Metrics ({impactResult.affectedMetrics.length})</p>
                <p className="text-[10px] text-sky-600 dark:text-sky-400">verified_datalens</p>
                {impactResult.affectedMetrics.map((m) => (
                  <p key={m.id} className="text-[11px]">{m.name} ({m.status})</p>
                ))}
              </div>
              <div className="rounded-lg border border-border/60 bg-background/60 p-3 space-y-1.5">
                <p className="font-semibold">Dashboards ({impactResult.affectedDashboards.length})</p>
                {impactResult.affectedDashboards.map((d, i) => (
                  <p key={i} className="text-[11px]">{d.widgetTitle} <span className="text-muted-foreground">({d.classification})</span></p>
                ))}
              </div>
              <div className="rounded-lg border border-border/60 bg-background/60 p-3 space-y-1.5">
                <p className="font-semibold">Queries ({impactResult.affectedQueries.length})</p>
                <p className="text-[10px] text-amber-600 dark:text-amber-400">inferred</p>
                {impactResult.affectedQueries.map((q) => (
                  <p key={q.id} className="text-[11px]">{q.title}</p>
                ))}
              </div>
              <p className="md:col-span-2 lg:col-span-4 text-[11px] text-muted-foreground">
                Note: {impactResult.unknownNote}
              </p>
            </div>
          )}
        </div>
      </div>
    </DashboardLayout>
  );
}
