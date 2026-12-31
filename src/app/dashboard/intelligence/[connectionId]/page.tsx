"use client";

import { use, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import DashboardLayout from "@/src/components/dashboard/DashboardLayout";
import {
  getSemanticIntelligenceAction,
  reviewTableDocumentationAction,
} from "@/src/actions/intelligence";
import type {
  ColumnSemanticProfile,
  DocumentationCoverageSummary,
} from "@/src/lib/intelligence/semantic-core";
import { Button } from "@/src/components/ui/button";
import { ActionTooltip, InfoTip } from "@/src/components/ui/info-tip";
import { useNavLoadingHold } from "@/src/hooks/use-nav-loading-hold";
import {
  Check,
  ChevronRight,
  Edit3,
  Layers,
  Loader2,
  Network,
  RefreshCw,
  Search,
  ShieldAlert,
  Table2,
  X,
  BookOpen,
} from "lucide-react";
import { cn } from "@/src/lib/utils";
import { toast } from "sonner";

type IntelligenceData = {
  connectionName: string;
  dialect: string;
  environment: string;
  scannedAt: string;
  coverage: DocumentationCoverageSummary;
  columnProfiles: Record<string, ColumnSemanticProfile[]>;
  tableDescriptions: Record<
    string,
    { description: string | null; technicalPurpose: string | null; provenance: string; isApproved: boolean; comment: string | null }
  >;
  reviewQueue: Array<{
    key: string;
    schema: string;
    name: string;
    description: string;
    domain: string;
    category: string;
    confidence: number;
    evidence: string[];
    provenance: string;
  }>;
};

type TabKey = "domains" | "entities" | "review" | "coverage";

export default function SemanticIntelligencePage({
  params,
}: {
  params: Promise<{ connectionId: string }>;
}) {
  const { connectionId } = use(params);
  const decodedId = decodeURIComponent(connectionId);

  const [data, setData] = useState<IntelligenceData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<TabKey>("domains");
  const [search, setSearch] = useState("");
  const [selectedTable, setSelectedTable] = useState<string | null>(null);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [busyKey, setBusyKey] = useState<string | null>(null);

  useNavLoadingHold(loading || Boolean(busyKey));

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await getSemanticIntelligenceAction(decodedId);
    if (!res.success || !res.data) {
      setError(res.error || "Unable to load semantic intelligence.");
    } else {
      setData(res.data);
      if (!selectedTable && res.data.coverage.profiles.length > 0) {
        setSelectedTable(res.data.coverage.profiles[0].key);
      }
    }
    setLoading(false);
  }, [decodedId, selectedTable]);

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [decodedId]);

  const handleReview = async (
    item: { schema: string; name: string; key: string; domain?: string; category?: string },
    decision: "approve" | "reject" | "edit",
    customDesc?: string
  ) => {
    setBusyKey(item.key);
    const res = await reviewTableDocumentationAction({
      connectionId: decodedId,
      schemaName: item.schema,
      tableName: item.name,
      decision,
      businessDescription: customDesc,
      domain: item.domain,
      entityCategory: item.category,
    });
    setBusyKey(null);

    if (!res.success) {
      toast.error(res.error || "Could not save review decision.");
      return;
    }
    toast.success(
      decision === "approve"
        ? `Approved ${item.name}`
        : decision === "reject"
          ? `Rejected AI description for ${item.name}`
          : `Saved description for ${item.name}`
    );
    setEditingKey(null);
    load();
  };

  const filteredProfiles = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    if (!q) return data.coverage.profiles;
    return data.coverage.profiles.filter(
      (p) =>
        p.key.toLowerCase().includes(q) ||
        p.domain.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q)
    );
  }, [data, search]);

  const selectedProfile = data?.coverage.profiles.find((p) => p.key === selectedTable) ?? null;
  const selectedCols = selectedTable ? data?.columnProfiles[selectedTable] ?? [] : [];

  return (
    <DashboardLayout>
      <div data-tour="intelligence-workspace" className="space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-2xl font-semibold tracking-tight">Semantic Intelligence</h1>
              <InfoTip label="Deterministic, evidence-backed classification of tables, business domains, column semantics, sensitivity, and documentation provenance." />
            </div>
            <p className="text-sm text-muted-foreground mt-0.5">
              {data
                ? `${data.connectionName} · ${data.dialect.toUpperCase()} · Last scan ${new Date(data.scannedAt).toLocaleDateString()}`
                : "Analyzing schema semantics and documentation coverage…"}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search tables, domains…"
                className="h-9 w-52 pl-8 pr-3 rounded-lg border border-border bg-background text-xs focus:outline-none focus:ring-1 focus:ring-ring"
              />
            </div>
            <ActionTooltip label="Refresh semantic analysis">
              <Button variant="outline" size="sm" onClick={load} disabled={loading} className="h-9 gap-1.5 rounded-lg">
                <RefreshCw className={cn("w-3.5 h-3.5", loading && "animate-spin")} />
                Refresh
              </Button>
            </ActionTooltip>
            <Link href={`/dashboard/knowledge-graph/${encodeURIComponent(decodedId)}`}>
              <Button size="sm" variant="outline" className="h-9 gap-1.5 rounded-lg border-emerald-500/35 text-emerald-400 hover:bg-emerald-500/10">
                <Network className="w-3.5 h-3.5" />
                Knowledge Graph
              </Button>
            </Link>
            <Link href={`/dashboard/glossary/${encodeURIComponent(decodedId)}`}>
              <Button size="sm" variant="secondary" className="h-9 gap-1.5 rounded-lg">
                <BookOpen className="w-3.5 h-3.5" />
                Glossary
              </Button>
            </Link>
          </div>
        </div>

        {error && (
          <div className="rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-xs text-destructive">
            {error}
          </div>
        )}

        {loading && !data ? (
          <div className="py-24 flex justify-center">
            <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
          </div>
        ) : data ? (
          <>
            {/* Summary Metrics */}
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
              {[
                { label: "Tables", value: data.coverage.totalTables, tip: "Total tables and views discovered in the database schema." },
                { label: "Columns", value: data.coverage.totalColumns, tip: "Total columns profiled across all discovered tables." },
                { label: "Documented", value: data.coverage.documentedTables, tip: "Tables that already have a business description (from DB comments, AI, or team edits)." },
                { label: "Review Queue", value: data.coverage.reviewQueueCount, tip: "Tables with AI-inferred descriptions waiting for human approval, editing, or rejection." },
                { label: "Domains", value: data.coverage.domainCount, tip: "Functional business domains (e.g. Commerce, HR, Auth) auto-grouped from table semantics." },
                { label: "Coverage", value: `${data.coverage.coveragePct}%`, tip: "Percentage of tables that currently have documentation." },
              ].map((m) => (
                <div
                  key={m.label}
                  className="rounded-xl border border-border/70 bg-card/60 px-4 py-3"
                >
                  <p className="text-[11px] font-medium text-muted-foreground inline-flex items-center gap-1">
                    {m.label}
                    <InfoTip label={m.tip} />
                  </p>
                  <p className="text-2xl font-semibold tabular-nums tracking-tight mt-0.5">
                    {m.value}
                  </p>
                </div>
              ))}
            </div>

            {/* Section Tabs */}
            <div className="flex flex-wrap items-center gap-1.5 border-b border-border/60 pb-2.5">
              {(
                [
                  { id: "domains", label: "Business Domains", count: data.coverage.domainCount },
                  { id: "entities", label: "Semantic Entities", count: filteredProfiles.length },
                  { id: "review", label: "Review Queue", count: data.reviewQueue.length },
                  { id: "coverage", label: "Coverage Gaps", count: data.coverage.undocumentedTables },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={cn(
                    "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors",
                    tab === t.id
                      ? "bg-secondary text-foreground"
                      : "text-muted-foreground hover:text-foreground hover:bg-secondary/40"
                  )}
                >
                  {t.label}
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-background/80 text-muted-foreground tabular-nums">
                    {t.count}
                  </span>
                </button>
              ))}
            </div>

            {/* A. Business Domains */}
            {tab === "domains" && (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {data.coverage.domains.map((domain) => {
                  const pct =
                    domain.tableCount > 0
                      ? Math.round((domain.documentedCount / domain.tableCount) * 100)
                      : 0;
                  return (
                    <div
                      key={domain.name}
                      className="rounded-xl border border-border/70 bg-card/60 p-4 space-y-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Layers className="w-4 h-4 text-muted-foreground shrink-0" />
                          <h3 className="text-sm font-semibold">{domain.name}</h3>
                        </div>
                        <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-secondary text-muted-foreground tabular-nums">
                          {domain.tableCount} tables
                        </span>
                      </div>
                      <div className="space-y-1">
                        <div className="flex justify-between text-[11px] text-muted-foreground tabular-nums">
                          <span>Documentation coverage</span>
                          <span>{pct}%</span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-secondary overflow-hidden">
                          <div
                            className="h-full bg-foreground/80 rounded-full transition-all"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {domain.tables.slice(0, 8).map((tbl) => (
                          <button
                            key={tbl}
                            type="button"
                            onClick={() => {
                              setSelectedTable(tbl);
                              setTab("entities");
                            }}
                            className="text-[11px] font-mono px-2 py-0.5 rounded-md border border-border/60 bg-background/70 hover:bg-secondary transition-colors"
                          >
                            {tbl.includes(".") ? tbl.split(".")[1] : tbl}
                          </button>
                        ))}
                        {domain.tables.length > 8 && (
                          <span className="text-[11px] text-muted-foreground px-1">
                            +{domain.tables.length - 8} more
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* B. Semantic Entities Explorer */}
            {tab === "entities" && (
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                <div className="rounded-xl border border-border/70 bg-card/50 divide-y divide-border/50 max-h-[620px] overflow-y-auto">
                  {filteredProfiles.map((p) => (
                    <button
                      key={p.key}
                      type="button"
                      onClick={() => setSelectedTable(p.key)}
                      className={cn(
                        "w-full text-left px-4 py-3 flex items-center justify-between gap-2 transition-colors",
                        selectedTable === p.key ? "bg-secondary/80" : "hover:bg-secondary/40"
                      )}
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-mono font-medium truncate">{p.key}</p>
                        <p className="text-[11px] text-muted-foreground mt-0.5">
                          {p.domain} · {p.category}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-[10px] tabular-nums text-muted-foreground">
                          {Math.round(p.confidence * 100)}%
                        </span>
                        <ChevronRight className="w-3.5 h-3.5 text-muted-foreground/50" />
                      </div>
                    </button>
                  ))}
                </div>

                <div className="lg:col-span-2 rounded-xl border border-border/70 bg-card/60 p-5 space-y-5">
                  {selectedProfile ? (
                    <>
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="flex items-center gap-2">
                            <Table2 className="w-4 h-4 text-muted-foreground" />
                            <h3 className="text-base font-semibold font-mono">{selectedProfile.key}</h3>
                          </div>
                          <p className="text-xs text-muted-foreground mt-1">
                            {selectedProfile.domain} · Classified as{" "}
                            <span className="font-medium text-foreground">{selectedProfile.category}</span>{" "}
                            ({Math.round(selectedProfile.confidence * 100)}% confidence ·{" "}
                            {selectedProfile.provenance})
                          </p>
                        </div>
                        <Link
                          href={`/dashboard/tables/${encodeURIComponent(decodedId)}/${encodeURIComponent(selectedProfile.name)}`}
                        >
                          <Button variant="outline" size="sm" className="h-8 text-xs rounded-lg">
                            Open Dictionary
                          </Button>
                        </Link>
                      </div>

                      {/* Evidence */}
                      <div className="rounded-lg border border-border/60 bg-background/60 p-3.5 space-y-1.5">
                        <p className="text-[11px] font-semibold text-muted-foreground">
                          Classification Evidence
                        </p>
                        <ul className="space-y-1 text-xs text-foreground/85 list-disc list-inside">
                          {selectedProfile.evidence.map((ev, i) => (
                            <li key={i}>{ev}</li>
                          ))}
                        </ul>
                      </div>

                      {/* Column Semantic & Sensitivity Matrix */}
                      <div className="overflow-x-auto rounded-lg border border-border/60">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-muted/60 border-b border-border/60 text-[10px] uppercase tracking-wider text-muted-foreground">
                            <tr>
                              <th className="px-3 py-2 font-medium">Column</th>
                              <th className="px-3 py-2 font-medium">Type</th>
                              <th className="px-3 py-2 font-medium">
                                <span className="inline-flex items-center gap-1">
                                  Semantic Class
                                  <InfoTip label="Inferred business meaning of the column (e.g. identifier, currency_amount, timestamp, email) derived from name and SQL type." />
                                </span>
                              </th>
                              <th className="px-3 py-2 font-medium">
                                <span className="inline-flex items-center gap-1">
                                  Sensitivity
                                  <InfoTip label="Privacy classification: PII or sensitive columns (passwords, tokens, emails, SSNs) are automatically masked from AI and snapshots." />
                                </span>
                              </th>
                              <th className="px-3 py-2 font-medium">
                                <span className="inline-flex items-center gap-1">
                                  Provenance
                                  <InfoTip label="Where the metadata originated: verified_db (schema catalog), ai_inferred (LLM), user_confirmed (human-approved), or unknown." />
                                </span>
                              </th>
                              <th className="px-3 py-2 font-medium text-right">
                                <span className="inline-flex items-center gap-1 justify-end">
                                  Conf.
                                  <InfoTip label="Classification confidence score (0–100%) based on naming clarity, constraints, and DB comments." />
                                </span>
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border/40">
                            {selectedCols.map((c) => (
                              <tr key={c.name} className="hover:bg-muted/25">
                                <td className="px-3 py-2 font-mono font-medium">{c.name}</td>
                                <td className="px-3 py-2 text-muted-foreground font-mono">{c.dataType}</td>
                                <td className="px-3 py-2">{c.semanticCategory}</td>
                                <td className="px-3 py-2">
                                  {c.sensitivity === "sensitive" || c.sensitivity === "pii" ? (
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-500/15 text-amber-600 dark:text-amber-400">
                                      <ShieldAlert className="w-3 h-3" />
                                      {c.sensitivity}
                                    </span>
                                  ) : (
                                    <span className="text-muted-foreground">{c.sensitivity}</span>
                                  )}
                                </td>
                                <td className="px-3 py-2 text-muted-foreground">{c.provenance}</td>
                                <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">
                                  {Math.round(c.confidence * 100)}%
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </>
                  ) : (
                    <p className="text-xs text-muted-foreground">Select a table to inspect semantics.</p>
                  )}
                </div>
              </div>
            )}

            {/* C. Documentation Review Queue */}
            {tab === "review" && (
              <div className="space-y-3">
                {data.reviewQueue.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-border/70 py-14 text-center text-xs text-muted-foreground">
                    No AI-generated descriptions awaiting review.
                  </div>
                ) : (
                  data.reviewQueue.map((item) => {
                    const isEditing = editingKey === item.key;
                    const busy = busyKey === item.key;
                    return (
                      <div
                        key={item.key}
                        className="rounded-xl border border-border/70 bg-card/60 p-4 space-y-3"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <p className="text-sm font-mono font-semibold">{item.key}</p>
                            <p className="text-[11px] text-muted-foreground">
                              {item.domain} · {item.category} · {item.provenance} ·{" "}
                              {Math.round(item.confidence * 100)}% confidence
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              onClick={() => {
                                setEditingKey(item.key);
                                setEditText(item.description);
                              }}
                              className="h-8 gap-1 text-xs rounded-lg"
                            >
                              <Edit3 className="w-3 h-3" /> Edit
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              onClick={() => handleReview(item, "reject")}
                              className="h-8 gap-1 text-xs rounded-lg text-destructive hover:text-destructive"
                            >
                              <X className="w-3 h-3" /> Reject
                            </Button>
                            <Button
                              size="sm"
                              disabled={busy}
                              onClick={() => handleReview(item, "approve")}
                              className="h-8 gap-1 text-xs rounded-lg"
                            >
                              {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
                              Approve
                            </Button>
                          </div>
                        </div>

                        {isEditing ? (
                          <div className="space-y-2">
                            <textarea
                              value={editText}
                              onChange={(e) => setEditText(e.target.value)}
                              rows={3}
                              className="w-full rounded-lg border border-border bg-background p-2.5 text-xs focus:outline-none focus:ring-1 focus:ring-ring"
                            />
                            <div className="flex gap-2">
                              <Button
                                size="sm"
                                className="h-8 text-xs rounded-lg"
                                disabled={busy || !editText.trim()}
                                onClick={() => handleReview(item, "edit", editText)}
                              >
                                Save &amp; Approve
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-8 text-xs rounded-lg"
                                onClick={() => setEditingKey(null)}
                              >
                                Cancel
                              </Button>
                            </div>
                          </div>
                        ) : (
                          <p className="text-xs text-foreground/90 leading-relaxed">{item.description}</p>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {/* D. Coverage Gaps */}
            {tab === "coverage" && (
              <div className="rounded-xl border border-border/70 bg-card/60 divide-y divide-border/50">
                {data.coverage.profiles.filter((p) => !p.hasDescription).length === 0 ? (
                  <div className="py-12 text-center text-xs text-muted-foreground">
                    All tables have descriptions documented.
                  </div>
                ) : (
                  data.coverage.profiles
                    .filter((p) => !p.hasDescription)
                    .map((p) => (
                      <div
                        key={p.key}
                        className="px-4 py-3 flex items-center justify-between gap-3 text-xs"
                      >
                        <div>
                          <p className="font-mono font-medium">{p.key}</p>
                          <p className="text-[11px] text-muted-foreground">
                            {p.domain} · {p.columnCount} columns · missing business description
                          </p>
                        </div>
                        <Link
                          href={`/dashboard/tables/${encodeURIComponent(decodedId)}/${encodeURIComponent(p.name)}`}
                        >
                          <Button variant="outline" size="sm" className="h-7 text-xs rounded-lg">
                            Document
                          </Button>
                        </Link>
                      </div>
                    ))
                )}
              </div>
            )}
          </>
        ) : null}
      </div>
    </DashboardLayout>
  );
}
