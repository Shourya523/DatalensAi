"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import {
  ChevronDown,
  ChevronUp,
  LayoutGrid,
  Loader2,
  Pencil,
  Pin,
  Radio,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  SlidersHorizontal,
  Table2,
  Trash2,
  Users,
  X,
} from "lucide-react";
import {
  deleteCustomDashboardAction,
  getCustomDashboardByIdAction,
  pinSavedQueryToCustomDashboardAction,
  rebuildCustomDashboardAction,
  updateCustomDashboardWidgetsAction,
  type SidebarCustomDashboardItem,
} from "@/src/actions/customDashboards";
import {
  executeDashboardWidgetsBatchAction,
  type WidgetExecutionResult,
} from "@/src/actions/dashboardAgent";
import { listSavedQueries, type SavedQuery } from "@/src/actions/savedQueries";
import { authClient } from "@/src/components/landing/auth";
import type {
  ChartType,
  DashboardSection,
  FilterValueMap,
  SavedDashboardDTO,
} from "@/src/lib/intelligence/dashboard-types";
import {
  EditableDashboardSections,
  type DashboardLayoutUpdate,
} from "./EditableDashboardSections";
import { ActionTooltip } from "@/src/components/ui/info-tip";
import { Button } from "@/src/components/ui/button";
import { Input } from "@/src/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/src/components/ui/dialog";
import { cn } from "@/src/lib/utils";
import { toast } from "sonner";

const LIVE_INTERVAL_OPTIONS: Array<{ label: string; seconds: 30 | 60 | 300 }> = [
  { label: "30s", seconds: 30 },
  { label: "1m", seconds: 60 },
  { label: "5m", seconds: 300 },
];

const PIN_CHART_TYPES: Array<{ value: ChartType; label: string; defaultSpan: 1 | 2 | 3 | 4 }> = [
  { value: "table", label: "Table", defaultSpan: 4 },
  { value: "kpi", label: "KPI Card", defaultSpan: 1 },
  { value: "bar", label: "Bar Chart", defaultSpan: 2 },
  { value: "line", label: "Line Chart", defaultSpan: 2 },
  { value: "area", label: "Area Chart", defaultSpan: 2 },
  { value: "pie", label: "Pie Chart", defaultSpan: 2 },
];

export function CustomDashboardViewer({ dashboardId }: { dashboardId: string }) {
  const router = useRouter();
  const { data: session } = authClient.useSession();

  const [loading, setLoading] = useState(true);
  const [accessRestricted, setAccessRestricted] = useState(false);
  const [allowedDashboards, setAllowedDashboards] = useState<SidebarCustomDashboardItem[]>([]);
  const [error, setError] = useState<string | null>(null);

  const [dashboard, setDashboard] = useState<SavedDashboardDTO | null>(null);
  const [isOwner, setIsOwner] = useState(false);
  const [assignedMemberCount, setAssignedMemberCount] = useState(0);

  const [filterValues, setFilterValues] = useState<FilterValueMap>({});
  const [filtersOpen, setFiltersOpen] = useState(true);
  const [sectionFilter, setSectionFilter] = useState<DashboardSection | "all">("all");
  const [refreshTick, setRefreshTick] = useState(0);
  const [widgetResults, setWidgetResults] = useState<Record<string, WidgetExecutionResult>>({});
  const [batchLoading, setBatchLoading] = useState(true);
  const [initialReady, setInitialReady] = useState(false);
  const [rebuilding, setRebuilding] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Live refresh state
  const [liveRefresh, setLiveRefresh] = useState(false);
  const [liveIntervalSec, setLiveIntervalSec] = useState<30 | 60 | 300>(30);
  const [secondsLeft, setSecondsLeft] = useState<number>(30);

  // Owner layout editing state
  const [editMode, setEditMode] = useState(false);
  const [savingLayout, setSavingLayout] = useState(false);

  // Pin saved query dialog state
  const [pinDialogOpen, setPinDialogOpen] = useState(false);
  const [savedQueries, setSavedQueries] = useState<SavedQuery[]>([]);
  const [loadingSavedQueries, setLoadingSavedQueries] = useState(false);
  const [selectedQueryId, setSelectedQueryId] = useState<string>("");
  const [pinTitle, setPinTitle] = useState("");
  const [pinType, setPinType] = useState<ChartType>("table");
  const [pinSpan, setPinSpan] = useState<1 | 2 | 3 | 4>(4);
  const [pinXKey, setPinXKey] = useState("");
  const [pinYKey, setPinYKey] = useState("");
  const [pinning, setPinning] = useState(false);

  const navReleasedRef = useRef(false);

  const releaseNavHold = useCallback(() => {
    if (!navReleasedRef.current) {
      navReleasedRef.current = true;
      window.dispatchEvent(new Event("datalens:nav-release"));
    }
  }, []);

  const applyDashboardResponse = useCallback(
    (res: Awaited<ReturnType<typeof getCustomDashboardByIdAction>>) => {
      if (!res.success || !res.dashboard) {
        setDashboard(null);
        setAccessRestricted(Boolean(res.accessRestricted));
        setAllowedDashboards(res.allowedDashboards ?? []);
        setError(res.error || "Unable to load custom dashboard.");
        setBatchLoading(false);
        setLoading(false);
        setInitialReady(true);
        releaseNavHold();
        return;
      }

      setDashboard(res.dashboard);
      setIsOwner(Boolean(res.isOwner));
      setAssignedMemberCount(res.assignedMemberIds?.length ?? 0);
      setFilterValues({});
      setSectionFilter("all");
      setBatchLoading(true);
      try {
        localStorage.setItem("last_connection_id", res.dashboard.connectionId);
      } catch {
        // ignore
      }
      setLoading(false);
    },
    [releaseNavHold]
  );

  useEffect(() => {
    let cancelled = false;
    navReleasedRef.current = false;
    window.dispatchEvent(new Event("datalens:nav-hold"));

    getCustomDashboardByIdAction(dashboardId)
      .then((res) => {
        if (!cancelled) applyDashboardResponse(res);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Unable to load custom dashboard.");
          setBatchLoading(false);
          setLoading(false);
          setInitialReady(true);
          releaseNavHold();
        }
      });

    return () => {
      cancelled = true;
      releaseNavHold();
    };
  }, [dashboardId, applyDashboardResponse, releaseNavHold]);

  // Live auto-refresh countdown & tick
  useEffect(() => {
    if (!liveRefresh || !initialReady) return;
    const timer = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          setRefreshTick((t) => t + 1);
          return liveIntervalSec;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [liveRefresh, liveIntervalSec, initialReady]);

  const activeFiltersJson = useMemo(() => JSON.stringify(filterValues), [filterValues]);

  useEffect(() => {
    if (!dashboard) return;
    const widgetsToRun = dashboard.spec.widgets.filter((w) => !w.hidden);

    let cancelled = false;
    const runPromise =
      widgetsToRun.length === 0
        ? Promise.resolve({ success: true, results: {} as Record<string, WidgetExecutionResult>, error: undefined })
        : executeDashboardWidgetsBatchAction(
            dashboard.connectionId,
            widgetsToRun,
            filterValues,
            {
              dashboardId: dashboard.id,
              filterSpecs: dashboard.spec.filters,
              skipCache: refreshTick > 0,
            }
          );

    runPromise
      .then((res) => {
        if (cancelled) return;
        setWidgetResults(res.results ?? {});
        if (!res.success && res.error) {
          setError(res.error);
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Failed to execute dashboard widgets.");
      })
      .finally(() => {
        if (!cancelled) {
          setBatchLoading(false);
          setInitialReady(true);
          releaseNavHold();
        }
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dashboard?.id, dashboard?.updatedAt, activeFiltersJson, refreshTick]);

  const persistLayout = useCallback(
    async (next: DashboardLayoutUpdate, successMsg?: string) => {
      if (!dashboard) return;
      const previous = dashboard;
      setDashboard({
        ...dashboard,
        spec: {
          ...dashboard.spec,
          widgets: next.widgets,
          sectionOrder: next.sectionOrder ?? dashboard.spec.sectionOrder,
          sectionTitles: next.sectionTitles ?? dashboard.spec.sectionTitles,
        },
      });
      setSavingLayout(true);
      const res = await updateCustomDashboardWidgetsAction(
        dashboard.connectionId,
        dashboard.id,
        next.widgets,
        {
          sectionOrder: next.sectionOrder,
          sectionTitles: next.sectionTitles,
        }
      );
      setSavingLayout(false);
      if (!res.success || !res.dashboard) {
        setDashboard(previous);
        toast.error(res.error || "Failed to save chart layout.");
        return;
      }
      setDashboard(res.dashboard);
      if (successMsg) toast.success(successMsg);
    },
    [dashboard]
  );

  const handleOpenPinDialog = async () => {
    if (!dashboard) return;
    setPinDialogOpen(true);
    if (!session?.user?.id) return;
    setLoadingSavedQueries(true);
    const res = await listSavedQueries(session.user.id, dashboard.connectionId);
    setLoadingSavedQueries(false);
    if (res.success && res.data) {
      setSavedQueries(res.data);
      if (res.data[0] && !selectedQueryId) {
        setSelectedQueryId(res.data[0].id);
        setPinTitle(res.data[0].title);
      }
    }
  };

  const handleSelectSavedQueryForPin = (sq: SavedQuery) => {
    setSelectedQueryId(sq.id);
    setPinTitle(sq.title);
  };

  const handleConfirmPinQuery = async () => {
    if (!dashboard) return;
    const sq = savedQueries.find((q) => q.id === selectedQueryId);
    if (!sq) {
      toast.error("Select a saved query to pin.");
      return;
    }
    setPinning(true);
    const res = await pinSavedQueryToCustomDashboardAction({
      connectionId: dashboard.connectionId,
      dashboardId: dashboard.id,
      title: pinTitle.trim() || sq.title,
      sql: sq.sql,
      type: pinType,
      span: pinSpan,
      xKey: pinXKey.trim(),
      yKey: pinYKey.trim(),
    });
    setPinning(false);
    if (!res.success || !res.dashboard) {
      toast.error(res.error || "Failed to pin saved query.");
      return;
    }
    setDashboard(res.dashboard);
    setBatchLoading(true);
    setRefreshTick((t) => t + 1);
    setPinDialogOpen(false);
    setPinTitle("");
    setPinXKey("");
    setPinYKey("");
    toast.success(`Pinned "${res.widget?.title ?? sq.title}" to ${dashboard.groupName || dashboard.title}.`);
  };

  const handleRebuild = async () => {
    if (!dashboard || rebuilding) return;
    setRebuilding(true);
    const res = await rebuildCustomDashboardAction(dashboard.connectionId, dashboard.id);
    setRebuilding(false);
    if (!res.success || !res.dashboard) {
      toast.error(res.error || "Failed to rebuild custom dashboard.");
      return;
    }
    setDashboard(res.dashboard);
    setBatchLoading(true);
    setRefreshTick((t) => t + 1);
    window.dispatchEvent(new CustomEvent("datalens:custom-dashboards-updated"));
    toast.success("Custom dashboard charts rebuilt from assigned tables.");
  };

  const handleDelete = async () => {
    if (!dashboard || deleting) return;
    setDeleting(true);
    const res = await deleteCustomDashboardAction(dashboard.connectionId, dashboard.id);
    setDeleting(false);
    if (!res.success) {
      toast.error(res.error || "Failed to delete dashboard.");
      return;
    }
    window.dispatchEvent(new CustomEvent("datalens:custom-dashboards-updated"));
    toast.success(`Deleted "${dashboard.groupName || dashboard.title}".`);
    router.push("/dashboard");
  };

  const activeFilterCount = Object.values(filterValues).filter(
    (fv) => Boolean(fv.from || fv.to || (fv.value && fv.value.trim()))
  ).length;

  const updateFilter = (
    filterId: string,
    patch: Partial<{ from: string; to: string; value: string }>
  ) => {
    setBatchLoading(true);
    setFilterValues((prev) => ({
      ...prev,
      [filterId]: { ...(prev[filterId] ?? {}), ...patch },
    }));
  };

  if (loading || !initialReady) {
    return (
      <div className="space-y-6">
        <div className="rounded-2xl border border-border/60 bg-card/60 p-6 flex items-center gap-3">
          <Loader2 className="w-5 h-5 animate-spin text-emerald-500 shrink-0" />
          <div>
            <p className="text-sm font-semibold text-foreground">
              Loading custom dashboard &amp; live charts…
            </p>
            <p className="text-xs text-muted-foreground">
              Executing read-only queries for your assigned table group
            </p>
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 1, 1, 1, 2, 2, 2, 2].map((span, idx) => (
            <div
              key={idx}
              className={cn(
                "rounded-2xl border border-border/50 bg-card/40 p-5 animate-pulse",
                span === 2 ? "lg:col-span-2 h-72" : "lg:col-span-1 h-32"
              )}
            />
          ))}
        </div>
      </div>
    );
  }

  if (accessRestricted) {
    return (
      <div className="max-w-lg mx-auto my-20 rounded-2xl border border-border/70 bg-card/75 p-8 text-center space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-amber-500/10 border border-amber-500/25 flex items-center justify-center mx-auto">
          <ShieldAlert className="w-5 h-5 text-amber-500" />
        </div>
        <div className="space-y-1.5">
          <h2 className="text-lg font-semibold tracking-tight">Dashboard Access Restricted</h2>
          <p className="text-xs text-muted-foreground leading-relaxed">
            {error ||
              "This custom dashboard group is protected by RBAC. You can only view dashboard pages assigned to your group."}
          </p>
        </div>

        {allowedDashboards.length > 0 ? (
          <div className="pt-2 space-y-2">
            <p className="text-[11px] font-medium text-muted-foreground">
              Your Assigned Dashboard Pages:
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              {allowedDashboards.map((d) => (
                <Link key={d.id} href={`/dashboard/custom/${encodeURIComponent(d.id)}`}>
                  <Button size="sm" variant="outline" className="gap-1.5 rounded-full text-xs">
                    <LayoutGrid className="w-3.5 h-3.5 text-primary" />
                    {d.groupName || d.title}
                  </Button>
                </Link>
              ))}
            </div>
          </div>
        ) : (
          <p className="text-[11px] text-muted-foreground">
            Ask the connection owner to assign you to a custom dashboard group in Team &amp; Governance.
          </p>
        )}
      </div>
    );
  }

  if (!dashboard) {
    return (
      <div className="max-w-lg mx-auto my-20 rounded-2xl border border-border/70 bg-card/70 p-8 text-center space-y-3">
        <LayoutGrid className="w-8 h-8 text-muted-foreground/50 mx-auto" />
        <p className="text-sm font-semibold">{error || "Custom dashboard not found."}</p>
        <Link href="/dashboard">
          <Button size="sm" variant="outline" className="rounded-full">
            Return to Dashboard
          </Button>
        </Link>
      </div>
    );
  }

  const assignedTables = dashboard.assignedTables ?? [];

  return (
    <div className="space-y-6">
      {/* Custom Dashboard Header */}
      <div className="rounded-2xl border border-border/70 bg-gradient-to-br from-card via-card/90 to-primary/[0.04] p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-2.5 min-w-0">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight truncate">
            {dashboard.groupName || dashboard.title}
          </h1>

          {assignedTables.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10.5px] font-medium text-muted-foreground mr-0.5">
                Tables:
              </span>
              {assignedTables.map((tbl) => (
                <span
                  key={tbl}
                  className="inline-flex items-center gap-1 rounded-md border border-border/70 bg-background/70 px-2 py-0.5 text-[11px] font-mono"
                >
                  <Table2 className="w-3 h-3 text-primary" />
                  {tbl.includes(".") ? tbl.split(".").pop() : tbl}
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {/* Animated Live Auto-Refresh Control */}
          <div
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border p-1 transition-all duration-300",
              liveRefresh
                ? "border-emerald-500/45 bg-emerald-500/10 shadow-[0_0_18px_-4px_rgba(16,185,129,0.45)]"
                : "border-border/70 bg-background/60"
            )}
          >
            <button
              type="button"
              onClick={() => {
                setLiveRefresh((prev) => {
                  const next = !prev;
                  if (next) {
                    setSecondsLeft(liveIntervalSec);
                  }
                  return next;
                });
              }}
              aria-pressed={liveRefresh}
              className="inline-flex items-center gap-2 pl-2 pr-2.5 py-1 rounded-full text-xs font-medium transition-colors"
              title={liveRefresh ? "Disable live auto-refresh" : "Enable live auto-refresh"}
            >
              <span className="relative flex h-2 w-2 items-center justify-center">
                {liveRefresh && (
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                )}
                <span
                  className={cn(
                    "relative inline-flex rounded-full h-2 w-2 transition-colors",
                    liveRefresh ? "bg-emerald-500" : "bg-muted-foreground/50"
                  )}
                />
              </span>

              <Radio
                className={cn(
                  "w-3.5 h-3.5 transition-colors",
                  liveRefresh ? "text-emerald-500" : "text-muted-foreground"
                )}
              />
              <span className={liveRefresh ? "text-emerald-600 dark:text-emerald-400 font-semibold" : "text-muted-foreground"}>
                Live
              </span>

              {/* Animated mini switch track */}
              <span
                className={cn(
                  "relative inline-flex h-4 w-7 items-center rounded-full p-0.5 transition-colors duration-200",
                  liveRefresh ? "bg-emerald-500" : "bg-muted"
                )}
              >
                <motion.span
                  layout
                  transition={{ type: "spring", stiffness: 500, damping: 32 }}
                  className={cn(
                    "h-3 w-3 rounded-full bg-white shadow-xs",
                    liveRefresh ? "ml-3" : "ml-0"
                  )}
                />
              </span>
            </button>

            <AnimatePresence initial={false}>
              {liveRefresh && (
                <motion.div
                  key="live-intervals"
                  initial={{ opacity: 0, width: 0 }}
                  animate={{ opacity: 1, width: "auto" }}
                  exit={{ opacity: 0, width: 0 }}
                  transition={{ duration: 0.2 }}
                  className="flex items-center gap-1 overflow-hidden pr-1"
                >
                  <div className="inline-flex items-center rounded-full bg-background/80 border border-emerald-500/25 p-0.5">
                    {LIVE_INTERVAL_OPTIONS.map((opt) => (
                      <button
                        key={opt.seconds}
                        type="button"
                        onClick={() => {
                          setLiveIntervalSec(opt.seconds);
                          setSecondsLeft(opt.seconds);
                        }}
                        className={cn(
                          "px-2 py-0.5 rounded-full text-[10.5px] font-medium transition-colors",
                          liveIntervalSec === opt.seconds
                            ? "bg-emerald-500 text-white"
                            : "text-muted-foreground hover:text-foreground"
                        )}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  <span className="text-[10.5px] font-mono text-emerald-600 dark:text-emerald-400 tabular-nums px-1 min-w-[30px] text-center">
                    {secondsLeft}s
                  </span>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <ActionTooltip label="Refresh all live queries in this dashboard">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setBatchLoading(true);
                setRefreshTick((t) => t + 1);
                if (liveRefresh) setSecondsLeft(liveIntervalSec);
              }}
              className="h-9 rounded-full gap-1.5 text-xs"
            >
              <RefreshCw className={cn("w-3.5 h-3.5", batchLoading && "animate-spin")} />
              Refresh
            </Button>
          </ActionTooltip>

          {isOwner && (
            <>
              <ActionTooltip label="Hide, remove, reorder, or resize individual charts on this dashboard">
                <Button
                  type="button"
                  variant={editMode ? "default" : "outline"}
                  size="sm"
                  onClick={() => setEditMode((v) => !v)}
                  className="h-9 rounded-full gap-1.5 text-xs"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  {editMode ? "Done Editing" : "Edit Charts"}
                  {savingLayout && <Loader2 className="w-3 h-3 animate-spin" />}
                </Button>
              </ActionTooltip>

              <ActionTooltip label="Pin a saved SQL Studio query onto this custom dashboard">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleOpenPinDialog}
                  className="h-9 rounded-full gap-1.5 text-xs"
                >
                  <Pin className="w-3.5 h-3.5 text-primary" />
                  Pin Query
                </Button>
              </ActionTooltip>

              <ActionTooltip label="Regenerate charts from the tables assigned to this group">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={rebuilding}
                  onClick={handleRebuild}
                  className="h-9 rounded-full gap-1.5 text-xs"
                >
                  <RotateCcw className={cn("w-3.5 h-3.5", rebuilding && "animate-spin")} />
                  Rebuild
                </Button>
              </ActionTooltip>

              {dashboard.connectionId !== "demo-neon-db" && (
                <Link href={`/dashboard/team/${encodeURIComponent(dashboard.connectionId)}?tab=custom_dashboards`}>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-9 rounded-full gap-1.5 text-xs"
                  >
                    <Users className="w-3.5 h-3.5 text-primary" />
                    Edit Members ({assignedMemberCount})
                  </Button>
                </Link>
              )}

              <ActionTooltip label="Delete this custom dashboard">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={deleting}
                  onClick={handleDelete}
                  className="h-9 w-9 p-0 rounded-full text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                >
                  <Trash2 className="w-4 h-4" />
                </Button>
              </ActionTooltip>
            </>
          )}
        </div>
      </div>

      {/* Sections, Filters & Charts Grid */}
      <EditableDashboardSections
        dashboard={dashboard}
        connectionId={dashboard.connectionId}
        filterValues={filterValues}
        widgetResults={widgetResults}
        batchLoading={batchLoading}
        editMode={editMode}
        canEdit={isOwner}
        onOpenEditMode={() => setEditMode(true)}
        sectionFilter={sectionFilter}
        onSectionFilterChange={setSectionFilter}
        onUpdateLayout={persistLayout}
        onRestoreTriggered={() => setBatchLoading(true)}
        renderFiltersBar={() =>
          dashboard.spec.filters.length > 0 ? (
            <div className="rounded-2xl border border-border/60 bg-card/50 backdrop-blur-sm overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-border/40 bg-muted/20">
                <div className="flex items-center gap-2">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-muted-foreground" />
                  <span className="text-xs font-semibold text-foreground">Filters</span>
                  <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-secondary text-muted-foreground tabular-nums">
                    {dashboard.spec.filters.length} available
                  </span>
                  {activeFilterCount > 0 && (
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-primary/15 text-primary tabular-nums">
                      {activeFilterCount} active
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {activeFilterCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setBatchLoading(true);
                        setFilterValues({});
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground hover:text-foreground px-2 py-1 rounded-md hover:bg-secondary/60"
                    >
                      <X className="w-3 h-3" />
                      Clear all
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setFiltersOpen((v) => !v)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground hover:text-foreground px-2 py-1 rounded-md hover:bg-secondary/60"
                  >
                    {filtersOpen ? (
                      <>
                        Hide <ChevronUp className="w-3.5 h-3.5" />
                      </>
                    ) : (
                      <>
                        Show <ChevronDown className="w-3.5 h-3.5" />
                      </>
                    )}
                  </button>
                </div>
              </div>

              {filtersOpen && (
                <div className="p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {dashboard.spec.filters.map((f) => {
                    const val = filterValues[f.id] ?? {};
                    const labelText = f.label.replace(/_/g, " ");

                    if (f.type === "date_range") {
                      const isSet = Boolean(val.from || val.to);
                      return (
                        <div
                          key={f.id}
                          className={cn(
                            "rounded-xl border px-3 py-2.5 bg-background/70 space-y-1.5",
                            isSet ? "border-primary/40 bg-primary/[0.03]" : "border-border/60"
                          )}
                        >
                          <span className="block text-[11px] font-medium text-muted-foreground capitalize truncate">
                            {labelText}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <input
                              type="date"
                              value={val.from ?? ""}
                              onChange={(e) => updateFilter(f.id, { from: e.target.value })}
                              className="h-8 flex-1 min-w-0 rounded-lg border border-border/70 bg-background px-2 text-xs"
                            />
                            <span className="text-muted-foreground/60 text-xs">to</span>
                            <input
                              type="date"
                              value={val.to ?? ""}
                              onChange={(e) => updateFilter(f.id, { to: e.target.value })}
                              className="h-8 flex-1 min-w-0 rounded-lg border border-border/70 bg-background px-2 text-xs"
                            />
                          </div>
                        </div>
                      );
                    }

                    return (
                      <div
                        key={f.id}
                        className="rounded-xl border border-border/60 px-3 py-2.5 bg-background/70 space-y-1.5"
                      >
                        <span className="block text-[11px] font-medium text-muted-foreground capitalize truncate">
                          {labelText}
                        </span>
                        <input
                          type="text"
                          value={val.value ?? ""}
                          onChange={(e) => updateFilter(f.id, { value: e.target.value })}
                          placeholder={`Filter ${labelText.toLowerCase()}…`}
                          className="h-8 w-full rounded-lg border border-border/70 bg-background px-2.5 text-xs"
                        />
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : null
        }
      />

      {/* Pin Saved SQL Query Modal */}
      <Dialog open={pinDialogOpen} onOpenChange={setPinDialogOpen}>
        <DialogContent className="sm:max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <Pin className="w-4 h-4 text-primary" />
              Pin Saved SQL Query to {dashboard.groupName || dashboard.title}
            </DialogTitle>
            <DialogDescription className="text-xs">
              Pick a query saved in SQL Studio to add it as a live widget on this custom dashboard.
            </DialogDescription>
          </DialogHeader>

          {loadingSavedQueries ? (
            <div className="py-10 flex items-center justify-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="w-4 h-4 animate-spin text-primary" />
              Loading saved queries…
            </div>
          ) : savedQueries.length === 0 ? (
            <div className="py-8 text-center space-y-2">
              <p className="text-xs text-muted-foreground">
                No saved queries found for this database yet.
              </p>
              <Link href={`/dashboard/visual-studio/${encodeURIComponent(dashboard.connectionId)}`}>
                <Button size="sm" variant="outline" className="rounded-full text-xs">
                  Open SQL Studio to Save a Query
                </Button>
              </Link>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-foreground">
                  Select Saved Query
                </label>
                <div className="max-h-44 overflow-y-auto space-y-1.5 pr-1">
                  {savedQueries.map((sq) => {
                    const selected = sq.id === selectedQueryId;
                    return (
                      <button
                        key={sq.id}
                        type="button"
                        onClick={() => handleSelectSavedQueryForPin(sq)}
                        className={cn(
                          "w-full text-left rounded-xl border p-2.5 transition-colors",
                          selected
                            ? "border-primary bg-primary/10"
                            : "border-border/70 bg-background/70 hover:bg-secondary/50"
                        )}
                      >
                        <p className="text-xs font-semibold truncate">{sq.title}</p>
                        <p className="text-[10.5px] font-mono text-muted-foreground truncate mt-0.5">
                          {sq.sql}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-foreground">Widget Title</label>
                <Input
                  value={pinTitle}
                  onChange={(e) => setPinTitle(e.target.value)}
                  placeholder="Widget title…"
                  className="h-8 text-xs"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-foreground">Display Type</label>
                  <select
                    value={pinType}
                    onChange={(e) => {
                      const t = e.target.value as ChartType;
                      setPinType(t);
                      const found = PIN_CHART_TYPES.find((c) => c.value === t);
                      if (found) setPinSpan(found.defaultSpan);
                    }}
                    className="h-8 w-full rounded-lg border border-border bg-background px-2.5 text-xs"
                  >
                    {PIN_CHART_TYPES.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-foreground">Card Width</label>
                  <select
                    value={pinSpan}
                    onChange={(e) => setPinSpan(Number(e.target.value) as 1 | 2 | 3 | 4)}
                    className="h-8 w-full rounded-lg border border-border bg-background px-2.5 text-xs"
                  >
                    <option value={1}>1 / 4 width (1x)</option>
                    <option value={2}>2 / 4 width (2x)</option>
                    <option value={3}>3 / 4 width (3x)</option>
                    <option value={4}>Full width (4x)</option>
                  </select>
                </div>
              </div>

              {pinType !== "table" && (
                <div className="grid grid-cols-2 gap-3">
                  {pinType !== "kpi" && (
                    <div className="space-y-1">
                      <label className="text-[11px] font-medium text-muted-foreground">
                        X-Axis / Category Column (optional)
                      </label>
                      <Input
                        value={pinXKey}
                        onChange={(e) => setPinXKey(e.target.value)}
                        placeholder="Auto-detect"
                        className="h-8 text-xs font-mono"
                      />
                    </div>
                  )}
                  <div className={cn("space-y-1", pinType === "kpi" && "col-span-2")}>
                    <label className="text-[11px] font-medium text-muted-foreground">
                      Y-Axis / Value Column (optional)
                    </label>
                    <Input
                      value={pinYKey}
                      onChange={(e) => setPinYKey(e.target.value)}
                      placeholder="Auto-detect"
                      className="h-8 text-xs font-mono"
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setPinDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={handleConfirmPinQuery}
              disabled={pinning || !selectedQueryId || savedQueries.length === 0}
              className="gap-1.5"
            >
              {pinning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Pin className="w-3.5 h-3.5" />}
              Pin to Dashboard
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
