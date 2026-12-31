"use client";

import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  GitCompare,
  History,
  Info,
  Loader2,
  RotateCcw,
  ShieldCheck,
} from "lucide-react";
import { diffGraphVersions, validateKnowledgeGraph } from "@/src/lib/intelligence/kg-studio-engine";
import type { PublishedGraphVersion, StudioMetadata } from "@/src/lib/intelligence/kg-studio-types";
import type { DatabaseUnderstanding } from "@/src/lib/intelligence/understanding-types";
import { Button } from "@/src/components/ui/button";
import { Input } from "@/src/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/src/components/ui/dialog";
import { cn } from "@/src/lib/utils";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialTab?: "publish" | "versions";
  draft: DatabaseUnderstanding;
  studioMeta: StudioMetadata;
  publishedVersion: number;
  versions: PublishedGraphVersion[];
  publishing: boolean;
  onConfirmPublish: (note: string) => Promise<void> | void;
  onRollback: (version: number, publishImmediately: boolean) => Promise<void> | void;
};

export function StudioPublishDialog({
  open,
  onOpenChange,
  initialTab = "publish",
  draft,
  studioMeta,
  publishedVersion,
  versions,
  publishing,
  onConfirmPublish,
  onRollback,
}: Props) {
  const [tab, setTab] = useState<"publish" | "versions">(initialTab);
  const [note, setNote] = useState("");
  const [compareFrom, setCompareFrom] = useState<number>(versions[1]?.version ?? versions[0]?.version ?? 0);
  const [compareTo, setCompareTo] = useState<number>(versions[0]?.version ?? 0);

  React.useEffect(() => {
    if (open) {
      setTab(initialTab);
      if (versions.length >= 2) {
        setCompareFrom(versions[1].version);
        setCompareTo(versions[0].version);
      } else if (versions.length === 1) {
        setCompareFrom(versions[0].version);
        setCompareTo(versions[0].version);
      }
    }
  }, [open, initialTab, versions]);

  const report = useMemo(() => validateKnowledgeGraph(draft, studioMeta), [draft, studioMeta]);

  const diff = useMemo(() => {
    const a = versions.find((v) => v.version === compareFrom);
    const b = versions.find((v) => v.version === compareTo);
    if (!a || !b || a.version === b.version) return null;
    return diffGraphVersions(a, b);
  }, [versions, compareFrom, compareTo]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-hidden flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <ShieldCheck className="w-4 h-4 text-primary" />
            Knowledge Graph Publishing &amp; Versions
          </DialogTitle>
          <DialogDescription className="text-xs">
            Draft changes stay local until validated and published to DataLens services.
          </DialogDescription>
        </DialogHeader>

        <div className="flex border-b border-border text-xs -mx-6 px-6">
          <button
            type="button"
            onClick={() => setTab("publish")}
            className={cn(
              "px-3 py-2 border-b-2 font-medium transition-colors",
              tab === "publish" ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"
            )}
          >
            Publish v{publishedVersion + 1}
          </button>
          <button
            type="button"
            onClick={() => setTab("versions")}
            className={cn(
              "px-3 py-2 border-b-2 font-medium transition-colors inline-flex items-center gap-1.5",
              tab === "versions" ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"
            )}
          >
            <History className="w-3.5 h-3.5" />
            Versions ({versions.length})
          </button>
        </div>

        <div className="flex-1 overflow-y-auto py-3 space-y-4 text-xs">
          {tab === "publish" ? (
            <>
              {/* Validation Summary */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {[
                  { label: "Health Score", value: `${report.healthScore}/100`, tone: report.healthScore >= 80 ? "text-primary" : "text-amber-500" },
                  { label: "Entities", value: report.stats.entities, tone: "text-foreground" },
                  { label: "Active AI Links", value: report.stats.activeAiRelationships, tone: "text-foreground" },
                  { label: "Broken Refs", value: report.stats.brokenReferences, tone: report.stats.brokenReferences > 0 ? "text-destructive" : "text-primary" },
                ].map((s) => (
                  <div key={s.label} className="rounded-lg border border-border bg-card p-2.5">
                    <p className="text-[10px] text-muted-foreground">{s.label}</p>
                    <p className={cn("text-lg font-semibold tabular-nums mt-0.5", s.tone)}>
                      {s.value}
                    </p>
                  </div>
                ))}
              </div>

              {/* Issues */}
              {report.issues.length > 0 && (
                <div className="rounded-lg border border-border bg-background/60 p-3 space-y-1.5 max-h-40 overflow-y-auto">
                  <p className="text-[11px] font-semibold">Validation Checks</p>
                  {report.issues.map((iss) => (
                    <div key={iss.id} className="flex items-start gap-2 text-[11px]">
                      {iss.severity === "error" ? (
                        <AlertTriangle className="w-3.5 h-3.5 text-destructive shrink-0 mt-0.5" />
                      ) : iss.severity === "warning" ? (
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
                      ) : (
                        <Info className="w-3.5 h-3.5 text-muted-foreground shrink-0 mt-0.5" />
                      )}
                      <span className="text-muted-foreground">{iss.message}</span>
                    </div>
                  ))}
                </div>
              )}

              {/* Impacted Services */}
              <div className="space-y-2">
                <p className="text-[11px] font-semibold">Impacted DataLens Services</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {report.impactedServices.map((svc) => (
                    <div key={svc.name} className="flex items-start gap-2 rounded-md border border-border bg-card px-2.5 py-2">
                      <CheckCircle2 className="w-3.5 h-3.5 text-primary shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <p className="font-medium text-foreground text-[11px]">{svc.name}</p>
                        <p className="text-[10px] text-muted-foreground truncate">{svc.detail}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Change note */}
              <div className="space-y-1.5">
                <label className="text-[11px] font-medium">Release note (optional)</label>
                <Input
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder={`e.g. Verified core relationships and added revenue rules`}
                  className="h-8 text-xs"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
                <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
                  Cancel
                </Button>
                <Button
                  size="sm"
                  disabled={!report.valid || publishing}
                  onClick={() => onConfirmPublish(note)}
                  className="gap-1.5"
                >
                  {publishing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {publishing ? "Publishing…" : `Publish v${publishedVersion + 1} Globally`}
                </Button>
              </div>
            </>
          ) : (
            <>
              {versions.length === 0 ? (
                <p className="text-muted-foreground py-8 text-center">
                  No published versions yet. Click Publish to create v1.
                </p>
              ) : (
                <>
                  {/* Version Compare */}
                  {versions.length >= 2 && (
                    <div className="rounded-lg border border-border bg-card p-3 space-y-2.5">
                      <div className="flex flex-wrap items-center gap-2 text-[11px]">
                        <GitCompare className="w-3.5 h-3.5 text-primary" />
                        <span className="font-semibold">Compare:</span>
                        <select
                          value={compareFrom}
                          onChange={(e) => setCompareFrom(Number(e.target.value))}
                          className="h-7 rounded border border-input bg-background px-2 text-xs"
                        >
                          {versions.map((v) => (
                            <option key={v.version} value={v.version}>
                              v{v.version}
                            </option>
                          ))}
                        </select>
                        <span className="text-muted-foreground">→</span>
                        <select
                          value={compareTo}
                          onChange={(e) => setCompareTo(Number(e.target.value))}
                          className="h-7 rounded border border-input bg-background px-2 text-xs"
                        >
                          {versions.map((v) => (
                            <option key={v.version} value={v.version}>
                              v{v.version}
                            </option>
                          ))}
                        </select>
                      </div>

                      {diff && (
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-[10.5px] text-muted-foreground pt-1">
                          <div>Tables: <span className="text-foreground">+{diff.addedTables.length} / -{diff.removedTables.length} / ~{diff.modifiedTables.length}</span></div>
                          <div>Relations: <span className="text-foreground">+{diff.addedRelationships.length} / -{diff.removedRelationships.length}</span></div>
                          <div>Metrics: <span className="text-foreground">+{diff.addedMetrics.length} / -{diff.removedMetrics.length}</span></div>
                          <div>Rules: <span className="text-foreground">+{diff.addedRules.length} / -{diff.removedRules.length}</span></div>
                          <div>Terms: <span className="text-foreground">+{diff.addedTerms.length} / -{diff.removedTerms.length}</span></div>
                          <div>Config: <span className="text-foreground">{diff.configChanged ? "Changed" : "Same"}</span></div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* List */}
                  <div className="space-y-2">
                    {versions.map((v, idx) => (
                      <div
                        key={v.version}
                        className="rounded-lg border border-border bg-card p-3 flex flex-wrap items-start justify-between gap-3"
                      >
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-semibold text-foreground">
                              v{v.version}
                            </span>
                            {idx === 0 && (
                              <span className="text-[9.5px] px-1.5 py-0.5 rounded bg-primary/15 text-primary font-medium">
                                Published
                              </span>
                            )}
                            <span className="text-[10px] text-muted-foreground">
                              {new Date(v.publishedAt).toLocaleString()}
                            </span>
                          </div>
                          <p className="text-[11.5px] text-foreground/85">{v.note}</p>
                          <p className="text-[10px] text-muted-foreground tabular-nums">
                            {v.summary.nodes} entities · {v.summary.relationships} relations · {v.summary.metrics} metrics · {v.summary.rules} rules
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={publishing}
                            className="h-7 px-2.5 text-[11px] gap-1"
                            onClick={() => onRollback(v.version, false)}
                          >
                            <RotateCcw className="w-3 h-3" />
                            Load draft
                          </Button>
                          {idx !== 0 && (
                            <Button
                              size="sm"
                              disabled={publishing}
                              className="h-7 px-2.5 text-[11px]"
                              onClick={() => onRollback(v.version, true)}
                            >
                              Restore live
                            </Button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
