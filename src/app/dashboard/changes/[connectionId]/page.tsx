"use client";

import { use, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import DashboardLayout from "@/src/components/dashboard/DashboardLayout";
import {
  getSchemaChangeHistoryAction,
  type SchemaScanDTO,
} from "@/src/actions/intelligence";
import { Button } from "@/src/components/ui/button";
import { InfoTip } from "@/src/components/ui/info-tip";
import { useNavLoadingHold } from "@/src/hooks/use-nav-loading-hold";
import {
  Clock,
  GitCommitHorizontal,
  Loader2,
  Minus,
  Pencil,
  Plus,
  RefreshCw,
} from "lucide-react";
import { cn } from "@/src/lib/utils";

export default function SchemaChangesPage({
  params,
}: {
  params: Promise<{ connectionId: string }>;
}) {
  const { connectionId } = use(params);
  const decodedId = decodeURIComponent(connectionId);

  const [connectionName, setConnectionName] = useState("");
  const [isDemo, setIsDemo] = useState(false);
  const [scans, setScans] = useState<SchemaScanDTO[]>([]);
  const [selectedVersion, setSelectedVersion] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useNavLoadingHold(loading);

  const applyScanRes = useCallback(
    (res: Awaited<ReturnType<typeof getSchemaChangeHistoryAction>>) => {
      if (!res.success || !res.data) {
        setError(res.error || "Could not load schema change history.");
      } else {
        setError(null);
        setConnectionName(res.data.connectionName);
        setIsDemo(res.data.isDemo);
        setScans(res.data.scans);
        if (res.data.scans.length > 0 && selectedVersion === null) {
          setSelectedVersion(res.data.scans[0].version);
        }
      }
      setLoading(false);
    },
    [selectedVersion]
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await getSchemaChangeHistoryAction(decodedId);
    applyScanRes(res);
  }, [decodedId, applyScanRes]);

  useEffect(() => {
    let cancelled = false;
    getSchemaChangeHistoryAction(decodedId)
      .then((res) => {
        if (!cancelled) applyScanRes(res);
      })
      .catch(() => {
        if (!cancelled) {
          setError("Could not load schema change history.");
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [decodedId]);

  const activeScan = scans.find((s) => s.version === selectedVersion) ?? scans[0] ?? null;
  const diff = activeScan?.diffSummary;

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-2xl font-semibold tracking-tight">Schema Changes</h1>
              <InfoTip label="Every scan records an immutable snapshot hash and structural diff against the previous version." />
            </div>
            <p className="text-sm text-muted-foreground mt-0.5">
              {connectionName || "Versioned schema scan history and structural diffs."}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={load} disabled={loading} className="h-9 gap-1.5 rounded-lg">
              <RefreshCw className={cn("w-3.5 h-3.5", loading && "animate-spin")} />
              Refresh
            </Button>
            <Link href="/connect">
              <Button size="sm" className="h-9 rounded-lg">
                Run Rescan
              </Button>
            </Link>
          </div>
        </div>

        {error && (
          <div className="rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-xs text-destructive">
            {error}
          </div>
        )}

        {loading ? (
          <div className="py-20 flex justify-center">
            <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
          </div>
        ) : isDemo ? (
          <div className="rounded-xl border border-dashed border-border/70 py-14 text-center space-y-2 text-xs text-muted-foreground">
            <GitCommitHorizontal className="w-7 h-7 mx-auto opacity-40" />
            <p className="text-sm font-medium text-foreground">Connect a database to track schema versions</p>
            <p>Each scan on a saved connection records snapshots and highlights added, modified, and removed objects.</p>
          </div>
        ) : scans.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border/70 py-14 text-center text-xs text-muted-foreground">
            No completed schema scans recorded yet for this connection.
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {/* Version Timeline */}
            <div className="rounded-xl border border-border/70 bg-card/50 divide-y divide-border/50 max-h-[600px] overflow-y-auto">
              {scans.map((scan) => {
                const hasChanges = Boolean(scan.diffSummary?.hasChanges);
                return (
                  <button
                    key={scan.id}
                    type="button"
                    onClick={() => setSelectedVersion(scan.version)}
                    className={cn(
                      "w-full text-left px-4 py-3.5 transition-colors space-y-1",
                      activeScan?.id === scan.id ? "bg-secondary/80" : "hover:bg-secondary/40"
                    )}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold font-mono">v{scan.version}</span>
                      <span
                        className={cn(
                          "text-[10px] font-medium px-2 py-0.5 rounded-md",
                          hasChanges
                            ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                            : "bg-secondary text-muted-foreground"
                        )}
                      >
                        {hasChanges ? "Changed" : "No diff"}
                      </span>
                    </div>
                    <p className="text-[11px] text-muted-foreground tabular-nums">
                      {scan.tableCount} tables · {scan.columnCount} cols · {scan.relationshipCount} FKs
                    </p>
                    <p className="text-[10px] text-muted-foreground/75 flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      {new Date(scan.scannedAt).toLocaleString()}
                    </p>
                  </button>
                );
              })}
            </div>

            {/* Selected Diff Inspector */}
            <div className="lg:col-span-2 rounded-xl border border-border/70 bg-card/60 p-5 space-y-5">
              {activeScan && (
                <>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h2 className="text-base font-semibold font-mono">Snapshot v{activeScan.version}</h2>
                      <p className="text-xs text-muted-foreground font-mono mt-0.5 inline-flex items-center gap-1.5">
                        hash: {activeScan.snapshotHash.slice(0, 16)}… · {activeScan.durationMs}ms
                        <InfoTip label="Deterministic cryptographic hash of all tables, columns, indexes, and foreign keys in this version. Identical hashes mean zero structural drift." />
                      </p>
                    </div>
                  </div>

                  {!diff || !diff.hasChanges ? (
                    <p className="text-xs text-muted-foreground py-8 text-center border border-dashed border-border/60 rounded-lg">
                      No structural changes detected compared to the previous snapshot.
                    </p>
                  ) : (
                    <div className="space-y-4">
                      {/* Added */}
                      {(diff.addedTables?.length ?? 0) > 0 && (
                        <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-3.5 space-y-2">
                          <p className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                            <Plus className="w-3.5 h-3.5" /> Added Tables ({diff.addedTables!.length})
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {diff.addedTables!.map((tbl) => (
                              <Link
                                key={tbl}
                                href={`/dashboard/tables/${encodeURIComponent(decodedId)}/${encodeURIComponent(tbl.split(".").pop() || tbl)}`}
                                className="text-[11px] font-mono px-2 py-0.5 rounded bg-background border border-emerald-500/30 hover:bg-emerald-500/10"
                              >
                                + {tbl}
                              </Link>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Removed */}
                      {(diff.removedTables?.length ?? 0) > 0 && (
                        <div className="rounded-lg border border-rose-500/25 bg-rose-500/5 p-3.5 space-y-2">
                          <p className="text-xs font-semibold text-rose-600 dark:text-rose-400 flex items-center gap-1.5">
                            <Minus className="w-3.5 h-3.5" /> Removed Tables (Potentially Breaking · {diff.removedTables!.length})
                            <InfoTip label="Tables present in the previous snapshot that no longer exist — dashboards, metrics, or SQL queries referencing them may fail." />
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {diff.removedTables!.map((tbl) => (
                              <span
                                key={tbl}
                                className="text-[11px] font-mono px-2 py-0.5 rounded bg-background border border-rose-500/30"
                              >
                                − {tbl}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Modified */}
                      {(diff.modifiedTables?.length ?? 0) > 0 && (
                        <div className="rounded-lg border border-amber-500/25 bg-amber-500/5 p-3.5 space-y-2.5">
                          <p className="text-xs font-semibold text-amber-600 dark:text-amber-400 flex items-center gap-1.5">
                            <Pencil className="w-3.5 h-3.5" /> Modified Tables ({diff.modifiedTables!.length})
                          </p>
                          {diff.modifiedTables!.map((mt, idx) => (
                            <div
                              key={mt.key ?? idx}
                              className="rounded-md bg-background/80 border border-border/60 p-3 text-xs space-y-1.5"
                            >
                              <div className="flex items-center justify-between">
                                <span className="font-mono font-medium">{mt.key ?? `${mt.schema}.${mt.name}`}</span>
                                {mt.name && (
                                  <Link
                                    href={`/dashboard/tables/${encodeURIComponent(decodedId)}/${encodeURIComponent(mt.name)}`}
                                    className="text-[11px] text-primary hover:underline"
                                  >
                                    Inspect
                                  </Link>
                                )}
                              </div>
                              {(mt.addedColumns?.length ?? 0) > 0 && (
                                <p className="text-[11px] text-emerald-600 dark:text-emerald-400 font-mono">
                                  + cols: {mt.addedColumns!.join(", ")}
                                </p>
                              )}
                              {(mt.removedColumns?.length ?? 0) > 0 && (
                                <p className="text-[11px] text-rose-600 dark:text-rose-400 font-mono">
                                  − cols: {mt.removedColumns!.join(", ")}
                                </p>
                              )}
                              {(mt.modifiedColumns?.length ?? 0) > 0 && (
                                <p className="text-[11px] text-amber-600 dark:text-amber-400 font-mono">
                                  ~ modified: {mt.modifiedColumns!.map((c) => c.name).join(", ")}
                                </p>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
