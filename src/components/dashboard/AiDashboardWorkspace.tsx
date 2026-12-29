"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Sparkles,
  RefreshCw,
  ShieldCheck,
  Loader2,
  Trash2,
  SlidersHorizontal,
  X,
  Plus,
  LayoutGrid,
  AlertCircle,
  Cpu,
  CheckCircle2,
  Pencil,
  RotateCcw,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import {
  deleteDashboardAction,
  executeDashboardWidgetsBatchAction,
  generateDashboardFromPromptAction,
  getOrCreateDefaultDashboardAction,
  rebuildDefaultDashboardAction,
  updateDashboardLayoutAction,
  type WidgetExecutionResult,
} from "@/src/actions/dashboardAgent";
import { getDashboardIntentContextAction } from "@/src/actions/dashboardIntent";
import type {
  DashboardFocusSelection,
  SchemaExplorerSummary,
} from "@/src/lib/intelligence/dashboard-intent";
import { TableCombinationBuilder } from "@/src/components/connect/TableCombinationBuilder";
import type {
  DashboardSection,
  FilterValueMap,
  SavedDashboardDTO,
} from "@/src/lib/intelligence/dashboard-types";
import {
  EditableDashboardSections,
  type DashboardLayoutUpdate,
} from "./EditableDashboardSections";
import { ActionTooltip, InfoTip } from "@/src/components/ui/info-tip";
import { Button } from "@/src/components/ui/button";
import { cn } from "@/src/lib/utils";
import { toast } from "sonner";

const PROMPT_SUGGESTIONS = [
  "Full executive & analytical suite covering every table and relationship",
  "Deep-dive revenue, numeric sums, averages, and monthly growth trends",
  "Cross-table foreign key join rankings & entity comparisons",
  "Correlation scatter plots, radar profiles & operational distributions",
];

export function AiDashboardWorkspace({
  connectionId,
  connectionName,
}: {
  connectionId: string;
  connectionName?: string;
}) {
  const [dashboards, setDashboards] = useState<SavedDashboardDTO[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [restrictedToCustomGroups, setRestrictedToCustomGroups] = useState(false);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [rebuilding, setRebuilding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [prompt, setPrompt] = useState("");
  const [filterValues, setFilterValues] = useState<FilterValueMap>({});
  const [debouncedFilterValues, setDebouncedFilterValues] = useState<FilterValueMap>({});
  const [filtersOpen, setFiltersOpen] = useState(true);
  const [sectionFilter, setSectionFilter] = useState<DashboardSection | "all">("all");
  const [refreshTick, setRefreshTick] = useState(0);
  const [widgetResults, setWidgetResults] = useState<Record<string, WidgetExecutionResult>>({});
  const [batchLoading, setBatchLoading] = useState(true);
  const [editMode, setEditMode] = useState(false);
  const [savingLayout, setSavingLayout] = useState(false);
  const [focusOpen, setFocusOpen] = useState(false);
  const [architectOpen, setArchitectOpen] = useState(false);
  const [schemaLoading, setSchemaLoading] = useState(false);
  const [schemaContext, setSchemaContext] = useState<SchemaExplorerSummary | null>(null);
  const [focusConfig, setFocusConfig] = useState<DashboardFocusSelection>({
    preferredTables: [],
    preferredColumns: [],
    customTags: [],
    tableCombinations: [],
  });
  const loadSeqRef = useRef(0);
  const promptInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!architectOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setArchitectOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    const focusTimer = window.setTimeout(() => promptInputRef.current?.focus(), 140);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.clearTimeout(focusTimer);
    };
  }, [architectOpen]);

  const loadDashboards = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const res = await getOrCreateDefaultDashboardAction(connectionId);
      if (seq !== loadSeqRef.current) return;
      if (!res.success || !res.data) {
        setError(res.error || "Unable to load AI dashboard for this database.");
        setRestrictedToCustomGroups(Boolean(res.restrictedToCustomGroups));
        setDashboards([]);
        setActiveId(null);
      } else {
        const list = res.all && res.all.length > 0 ? res.all : [res.data];
        setRestrictedToCustomGroups(Boolean(res.restrictedToCustomGroups));
        setDashboards(list);
        setActiveId(res.data.id);
        setFilterValues({});
        setSectionFilter("all");
      }
    } catch (e: unknown) {
      if (seq !== loadSeqRef.current) return;
      setError(e instanceof Error ? e.message : "Failed to initialize dashboard.");
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  }, [connectionId]);

  useEffect(() => {
    loadDashboards();
    return () => {
      loadSeqRef.current++;
    };
  }, [loadDashboards]);

  const activeDashboard = dashboards.find((d) => d.id === activeId) ?? dashboards[0] ?? null;

  // Debounce text filter typing (250ms) so queries don't spam per keystroke
  const rawFiltersJson = useMemo(() => JSON.stringify(filterValues), [filterValues]);
  useEffect(() => {
    const isEmpty = Object.values(filterValues).every(
      (fv) => !fv.from && !fv.to && !(fv.value && fv.value.trim())
    );
    if (isEmpty) {
      setDebouncedFilterValues({});
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedFilterValues(filterValues);
    }, 250);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rawFiltersJson]);

  const activeFiltersJson = useMemo(
    () => JSON.stringify(debouncedFilterValues),
    [debouncedFilterValues]
  );

  // Execute ALL widget queries in ONE batched server action call on ONE pooled DB connection
  useEffect(() => {
    if (!activeDashboard || activeDashboard.connectionId !== connectionId) {
      setWidgetResults({});
      setBatchLoading(false);
      return;
    }

    let cancelled = false;
    setBatchLoading(true);
    const widgetsToRun = activeDashboard.spec.widgets.filter((w) => !w.hidden);
    executeDashboardWidgetsBatchAction(
      connectionId,
      widgetsToRun,
      debouncedFilterValues,
      {
        filterSpecs: activeDashboard.spec.filters,
        dashboardId: activeDashboard.id,
      }
    )
      .then((res) => {
        if (cancelled) return;
        setWidgetResults(res.results ?? {});
        if (!res.success && res.error) {
          setError(res.error);
        } else if (res.success) {
          setError(null);
        }
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : "Failed to load dashboard metrics.");
      })
      .finally(() => {
        if (!cancelled) setBatchLoading(false);
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connectionId, activeDashboard?.id, activeDashboard?.updatedAt, activeFiltersJson, refreshTick]);

  const handleUpdateLayout = useCallback(
    async (next: DashboardLayoutUpdate, successMsg?: string) => {
      if (!activeDashboard) return;
      const previous = dashboards;
      setDashboards((prev) =>
        prev.map((d) =>
          d.id === activeDashboard.id
            ? {
                ...d,
                spec: {
                  ...d.spec,
                  widgets: next.widgets,
                  sectionOrder: next.sectionOrder ?? d.spec.sectionOrder,
                  sectionTitles: next.sectionTitles ?? d.spec.sectionTitles,
                },
              }
            : d
        )
      );
      setSavingLayout(true);
      const res = await updateDashboardLayoutAction(connectionId, activeDashboard.id, {
        widgets: next.widgets,
        sectionOrder: next.sectionOrder,
        sectionTitles: next.sectionTitles,
      });
      setSavingLayout(false);
      if (!res.success || !res.data) {
        setDashboards(previous);
        toast.error(res.error || "Failed to save dashboard layout.");
        return;
      }
      setDashboards((prev) =>
        prev.map((d) => (d.id === res.data!.id ? res.data! : d))
      );
      if (successMsg) toast.success(successMsg);
    },
    [activeDashboard, connectionId, dashboards]
  );

  const hasFocusSelection =
    focusConfig.preferredTables.length > 0 ||
    focusConfig.preferredColumns.length > 0 ||
    focusConfig.customTags.length > 0 ||
    focusConfig.tableCombinations.length > 0;

  // Reset lazy-loaded schema context when switching databases
  useEffect(() => {
    setSchemaContext(null);
    setFocusOpen(false);
    setFocusConfig({
      preferredTables: [],
      preferredColumns: [],
      customTags: [],
      tableCombinations: [],
    });
  }, [connectionId]);

  const handleToggleFocus = async () => {
    const nextOpen = !focusOpen;
    setFocusOpen(nextOpen);
    if (nextOpen && !schemaContext && !schemaLoading) {
      setSchemaLoading(true);
      try {
        const res = await getDashboardIntentContextAction(connectionId);
        if (res.success && res.data) {
          setSchemaContext(res.data.schemaContext);
          const existing = res.data.existingConfig;
          if (existing) {
            setFocusConfig({
              preferredTables: existing.preferredTables ?? [],
              preferredColumns: existing.preferredColumns ?? [],
              customTags: existing.customTags ?? [],
              tableCombinations: existing.tableCombinations ?? [],
            });
          }
        }
      } finally {
        setSchemaLoading(false);
      }
    }
  };

  const handleGenerate = async (e?: React.FormEvent, presetPrompt?: string) => {
    e?.preventDefault();
    const targetPrompt = (presetPrompt ?? prompt).trim();
    if ((!targetPrompt && !hasFocusSelection) || generating) return;
    const effectivePrompt =
      targetPrompt ||
      "Build a tailored dashboard focusing on my selected priority tables, fields, tags, and table combinations.";
    setGenerating(true);
    setError(null);
    try {
      const res = await generateDashboardFromPromptAction(
        connectionId,
        effectivePrompt,
        hasFocusSelection ? focusConfig : undefined
      );
      if (!res.success || !res.data) {
        setError(res.error || "Could not generate dashboard.");
      } else {
        setDashboards((prev) => [res.data!, ...prev]);
        setActiveId(res.data.id);
        setFilterValues({});
        setSectionFilter("all");
        setPrompt("");
        setFocusOpen(false);
        setArchitectOpen(false);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Dashboard agent error.");
    } finally {
      setGenerating(false);
    }
  };

  const handleRebuildFull = async () => {
    if (rebuilding) return;
    setRebuilding(true);
    setError(null);
    try {
      const res = await rebuildDefaultDashboardAction(connectionId);
      if (!res.success || !res.data) {
        setError(res.error || "Failed to rebuild comprehensive dashboard.");
      } else {
        setDashboards((prev) => {
          const exists = prev.some((d) => d.id === res.data!.id);
          return exists
            ? prev.map((d) => (d.id === res.data!.id ? res.data! : d))
            : [res.data!, ...prev];
        });
        setActiveId(res.data.id);
        setFilterValues({});
        setSectionFilter("all");
        setRefreshTick((t) => t + 1);
        setArchitectOpen(false);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Rebuild failed.");
    } finally {
      setRebuilding(false);
    }
  };

  const handleDelete = async (id: string) => {
    const res = await deleteDashboardAction(connectionId, id);
    if (res.success) {
      setDashboards((prev) => {
        const next = prev.filter((d) => d.id !== id);
        if (activeId === id) {
          setActiveId(next[0]?.id ?? null);
          setFilterValues({});
        }
        return next;
      });
    }
  };

  const activeFilterCount = Object.values(filterValues).filter(
    (fv) => Boolean(fv.from || fv.to || (fv.value && fv.value.trim()))
  ).length;
  const hasActiveFilters = activeFilterCount > 0;

  const updateFilter = (filterId: string, patch: Partial<{ from: string; to: string; value: string }>) => {
    setFilterValues((prev) => ({
      ...prev,
      [filterId]: { ...(prev[filterId] ?? {}), ...patch },
    }));
  };

  return (
    <div className={cn("space-y-6", !restrictedToCustomGroups && "pb-20")}>
      {restrictedToCustomGroups && activeDashboard && (
        <div className="rounded-2xl border border-border/60 bg-card/60 px-5 py-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4 text-primary" />
            </div>
            <div>
              <h2 className="text-sm font-semibold tracking-tight text-foreground">
                {activeDashboard.groupName || activeDashboard.title}
              </h2>
              <p className="text-xs text-muted-foreground">
                Assigned Custom Dashboard Group · RBAC Scoped Access
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setRefreshTick((t) => t + 1)}
            disabled={loading || !activeDashboard}
            className="h-8 rounded-full text-xs gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </Button>
        </div>
      )}
      {/* Error banner */}
      {error && (
        <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-400">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span className="flex-1">{error}</span>
          <button type="button" onClick={() => setError(null)} className="opacity-70 hover:opacity-100">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Saved Dashboard Switcher Pills */}
      {dashboards.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {dashboards.map((d) => {
              const isActive = d.id === activeDashboard?.id;
              return (
                <div
                  key={d.id}
                  className={cn(
                    "group inline-flex items-center gap-1.5 rounded-full border pl-3 pr-2 py-1.5 text-xs transition-all cursor-pointer",
                    isActive
                      ? "bg-foreground text-background border-foreground font-medium shadow-sm"
                      : "bg-card/60 text-muted-foreground border-border/60 hover:text-foreground hover:border-border"
                  )}
                  onClick={() => {
                    setActiveId(d.id);
                    setFilterValues({});
                    setSectionFilter("all");
                  }}
                >
                  <LayoutGrid className="w-3 h-3 shrink-0 opacity-75" />
                  <span className="max-w-[210px] truncate">{d.title}</span>
                  <span
                    className={cn(
                      "text-[10px] tabular-nums px-1.5 rounded-full",
                      isActive ? "bg-background/15 text-background" : "bg-secondary text-muted-foreground"
                    )}
                  >
                    {d.spec.widgets.length}
                  </span>
                  {d.spec.generatedBy === "deterministic" ? (
                    <ActionTooltip label="Auto-generated deterministically from schema metadata">
                      <CheckCircle2 className={cn("w-3 h-3 shrink-0", isActive ? "text-emerald-400" : "text-emerald-500/80")} />
                    </ActionTooltip>
                  ) : (
                    <ActionTooltip label="Built by AI Dashboard Agent using validated SQL blueprints">
                      <Cpu className={cn("w-3 h-3 shrink-0", isActive ? "text-sky-300" : "text-primary/80")} />
                    </ActionTooltip>
                  )}
                  {!d.isDefault && !restrictedToCustomGroups && (
                    <ActionTooltip label="Delete this custom dashboard">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDelete(d.id);
                        }}
                        className={cn(
                          "ml-0.5 p-0.5 rounded-full transition-colors",
                          isActive
                            ? "hover:bg-background/20 text-background/70 hover:text-background"
                            : "hover:bg-destructive/15 text-muted-foreground/60 hover:text-destructive"
                        )}
                        aria-label={`Delete ${d.title}`}
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </ActionTooltip>
                  )}
                </div>
              );
            })}
          </div>

          <div className="flex items-center gap-2.5 ml-auto">
            {activeDashboard && (
              <p className="text-xs text-muted-foreground hidden 2xl:block truncate max-w-md">
                {activeDashboard.description}
              </p>
            )}
            {activeDashboard && !restrictedToCustomGroups && (
              <ActionTooltip label="Drag-and-drop section headings and charts, rename sections, resize width, or hide charts">
                <Button
                  type="button"
                  variant={editMode ? "default" : "outline"}
                  size="sm"
                  onClick={() => setEditMode((v) => !v)}
                  className="h-8 rounded-full gap-1.5 text-xs"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  {editMode ? "Done Editing" : "Edit Charts"}
                  {savingLayout && <Loader2 className="w-3 h-3 animate-spin" />}
                </Button>
              </ActionTooltip>
            )}
          </div>
        </div>
      )}

      {/* Sectioned Widget Grids, Focus Bar & Global Filter Bar */}
      {loading ? (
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
      ) : activeDashboard ? (
        <EditableDashboardSections
          dashboard={activeDashboard}
          connectionId={connectionId}
          filterValues={debouncedFilterValues}
          widgetResults={widgetResults}
          batchLoading={batchLoading}
          editMode={editMode}
          canEdit={!restrictedToCustomGroups}
          onOpenEditMode={() => setEditMode(true)}
          sectionFilter={sectionFilter}
          onSectionFilterChange={setSectionFilter}
          onUpdateLayout={handleUpdateLayout}
          onRestoreTriggered={() => setBatchLoading(true)}
          renderFiltersBar={() =>
            activeDashboard.spec.filters.length > 0 ? (
              <div className="rounded-2xl border border-border/60 bg-card/50 backdrop-blur-sm overflow-hidden">
              {/* Filter Bar Header */}
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-border/40 bg-muted/20">
                <div className="flex items-center gap-2">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-muted-foreground" />
                  <span className="text-xs font-semibold text-foreground">Filters</span>
                  <InfoTip label="Filter values are injected strictly as parameterized SQL bindings ($1/$2 or ?) directly into matching widgets." />
                  <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-secondary text-muted-foreground tabular-nums">
                    {activeDashboard.spec.filters.length} available
                  </span>
                  {activeFilterCount > 0 && (
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-primary/15 text-primary tabular-nums">
                      {activeFilterCount} active
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {hasActiveFilters && (
                    <ActionTooltip label="Reset all dashboard filters">
                      <button
                        type="button"
                        onClick={() => setFilterValues({})}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground hover:text-foreground px-2 py-1 rounded-md hover:bg-secondary/60 transition-colors"
                      >
                        <X className="w-3 h-3" />
                        Clear all
                      </button>
                    </ActionTooltip>
                  )}
                  <button
                    type="button"
                    onClick={() => setFiltersOpen((v) => !v)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground hover:text-foreground px-2 py-1 rounded-md hover:bg-secondary/60 transition-colors"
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

              {/* Clean Responsive Filter Grid */}
              {filtersOpen && (
                <div className="p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {activeDashboard.spec.filters.map((f) => {
                    const val = filterValues[f.id] ?? {};
                    const labelText = f.label.replace(/_/g, " ");

                    if (f.type === "date_range") {
                      const isSet = Boolean(val.from || val.to);
                      return (
                        <div
                          key={f.id}
                          className={cn(
                            "rounded-xl border px-3 py-2.5 bg-background/70 space-y-1.5 transition-colors",
                            isSet ? "border-primary/40 bg-primary/[0.03]" : "border-border/60"
                          )}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-medium text-muted-foreground capitalize truncate">
                              {labelText}
                            </span>
                            {isSet && (
                              <button
                                type="button"
                                onClick={() => updateFilter(f.id, { from: "", to: "" })}
                                className="text-[10px] text-muted-foreground hover:text-foreground"
                                aria-label={`Clear ${labelText}`}
                              >
                                Reset
                              </button>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5">
                            <input
                              type="date"
                              value={val.from ?? ""}
                              onChange={(e) => updateFilter(f.id, { from: e.target.value })}
                              className="h-8 flex-1 min-w-0 rounded-lg border border-border/70 bg-background px-2 text-xs focus:outline-none focus:ring-1 focus:ring-primary/40"
                              aria-label={`${f.label} start date`}
                            />
                            <span className="text-muted-foreground/60 text-xs shrink-0">to</span>
                            <input
                              type="date"
                              value={val.to ?? ""}
                              onChange={(e) => updateFilter(f.id, { to: e.target.value })}
                              className="h-8 flex-1 min-w-0 rounded-lg border border-border/70 bg-background px-2 text-xs focus:outline-none focus:ring-1 focus:ring-primary/40"
                              aria-label={`${f.label} end date`}
                            />
                          </div>
                        </div>
                      );
                    }

                    if (f.type === "select" && f.options && f.options.length > 0) {
                      const isSet = Boolean(val.value);
                      return (
                        <div
                          key={f.id}
                          className={cn(
                            "rounded-xl border px-3 py-2.5 bg-background/70 space-y-1.5 transition-colors",
                            isSet ? "border-primary/40 bg-primary/[0.03]" : "border-border/60"
                          )}
                        >
                          <span className="block text-[11px] font-medium text-muted-foreground capitalize truncate">
                            {labelText}
                          </span>
                          <select
                            value={val.value ?? ""}
                            onChange={(e) => updateFilter(f.id, { value: e.target.value })}
                            className="h-8 w-full rounded-lg border border-border/70 bg-background px-2.5 text-xs focus:outline-none focus:ring-1 focus:ring-primary/40"
                          >
                            <option value="">All</option>
                            {f.options.map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        </div>
                      );
                    }

                    const isSet = Boolean(val.value && val.value.trim());
                    return (
                      <div
                        key={f.id}
                        className={cn(
                          "rounded-xl border px-3 py-2.5 bg-background/70 space-y-1.5 transition-colors",
                          isSet ? "border-primary/40 bg-primary/[0.03]" : "border-border/60"
                        )}
                      >
                        <span className="block text-[11px] font-medium text-muted-foreground capitalize truncate">
                          {labelText}
                        </span>
                        <input
                          type="text"
                          value={val.value ?? ""}
                          onChange={(e) => updateFilter(f.id, { value: e.target.value })}
                          placeholder={`Filter ${labelText.toLowerCase()}…`}
                          className="h-8 w-full rounded-lg border border-border/70 bg-background px-2.5 text-xs focus:outline-none focus:ring-1 focus:ring-primary/40"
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
      ) : (
        <div className="rounded-2xl border border-dashed border-border/70 py-16 text-center px-6 space-y-3">
          <LayoutGrid className="w-8 h-8 text-muted-foreground/40 mx-auto" />
          <div>
            <p className="text-sm font-medium text-foreground">No dashboard ready yet</p>
            <p className="text-xs text-muted-foreground mt-1 max-w-sm mx-auto">
              Connect a database or open the floating AI Dashboard Architect to generate an interactive dashboard from your Data Dictionary.
            </p>
          </div>
          {!restrictedToCustomGroups && (
            <Button
              type="button"
              size="sm"
              onClick={() => setArchitectOpen(true)}
              className="rounded-full gap-1.5 bg-emerald-500 hover:bg-emerald-400 text-emerald-950 font-medium"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Open AI Architect
            </Button>
          )}
        </div>
      )}

      {/* Floating Green AI Dashboard Architect Panel & Launcher */}
      {!restrictedToCustomGroups && (
      <>
      <AnimatePresence>
        {architectOpen && (
          <>
            <motion.button
              key="architect-backdrop"
              type="button"
              aria-label="Close AI Dashboard Architect"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              onClick={() => setArchitectOpen(false)}
              className="fixed inset-0 z-40 bg-black/45 backdrop-blur-[2px] cursor-default"
            />
            <motion.div
              key="architect-panel"
              role="dialog"
              aria-modal="true"
              aria-label="AI Dashboard Architect"
              initial={{ opacity: 0, scale: 0.94, y: 18 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 12 }}
              transition={{ type: "spring", stiffness: 360, damping: 30, mass: 0.85 }}
              className={cn(
                "fixed bottom-24 right-4 sm:right-6 z-50 origin-bottom-right",
                "w-[calc(100vw-2rem)] sm:w-[700px] max-h-[calc(100vh-8rem)] overflow-y-auto",
                focusOpen && "lg:w-[880px]",
                "rounded-2xl border border-emerald-500/25 bg-card/95 backdrop-blur-2xl p-5 sm:p-6",
                "shadow-[0_24px_64px_-16px_rgba(0,0,0,0.65),0_0_0_1px_rgba(16,185,129,0.08)]"
              )}
            >
              <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center shrink-0 shadow-[0_0_20px_-4px_rgba(16,185,129,0.5)]">
                    <Sparkles className="w-4.5 h-4.5 text-emerald-400" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm font-semibold tracking-tight text-foreground">
                        AI Dashboard Architect
                      </h2>
                      <span className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/25">
                        <ShieldCheck className="w-3 h-3" />
                        Zero-Row Privacy
                      </span>
                      {activeDashboard && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full bg-secondary text-muted-foreground border border-border/60 tabular-nums">
                          {activeDashboard.spec.widgets.length} insights
                          {activeDashboard.spec.filters.length > 0 && ` · ${activeDashboard.spec.filters.length} filters`}
                        </span>
                      )}
                      <InfoTip label="The AI agent reads ONLY your Data Dictionary (tables, columns, types, PK/FK, descriptions) to pick chart tools and write validated read-only SQL blueprints. Raw rows go directly from your database to your browser and are never sent to AI." />
                    </div>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {connectionName ? `${connectionName} · ` : ""}
                      Unrestricted insight discovery across all 9 chart tools (KPI, area, line, composed, bar, pie, scatter, radar, table)
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <ActionTooltip label="Re-scan metadata and rebuild ALL deterministic insights across every table & relationship">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleRebuildFull}
                      disabled={rebuilding || loading}
                      className="h-8 rounded-full text-xs gap-1.5"
                    >
                      <RotateCcw className={cn("w-3.5 h-3.5", rebuilding && "animate-spin")} />
                      {rebuilding ? "Rebuilding…" : "Rebuild All"}
                    </Button>
                  </ActionTooltip>

                  <ActionTooltip label="Re-run every chart query on the active dashboard">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setRefreshTick((t) => t + 1)}
                      disabled={loading || !activeDashboard}
                      className="h-8 rounded-full text-xs gap-1.5"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Refresh
                    </Button>
                  </ActionTooltip>

                  <button
                    type="button"
                    onClick={() => setArchitectOpen(false)}
                    aria-label="Close AI Dashboard Architect"
                    className="h-8 w-8 rounded-full border border-border/60 bg-secondary/40 hover:bg-secondary flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {error && (
                <div className="mb-3 flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span className="flex-1 min-w-0 break-words">{error}</span>
                  <button type="button" onClick={() => setError(null)} className="opacity-70 hover:opacity-100">
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              <form onSubmit={handleGenerate} className="flex flex-col sm:flex-row gap-2.5">
                <div className="relative flex-1">
                  <input
                    ref={promptInputRef}
                    type="text"
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                    disabled={generating}
                    placeholder="Ask the AI agent to build any custom dashboard (e.g., 'Complete revenue, FK join rankings & correlations')…"
                    className="w-full h-11 rounded-xl border border-border/70 bg-background/85 pl-4 pr-4 text-sm placeholder:text-muted-foreground/70 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500/45 transition-all"
                  />
                </div>
                <ActionTooltip label="Ask the AI Dashboard Agent to design and save an unrestricted multi-section dashboard from your Data Dictionary">
                  <Button
                    type="submit"
                    disabled={generating || (!prompt.trim() && !hasFocusSelection)}
                    className="h-11 px-5 rounded-xl gap-2 shrink-0 font-medium bg-emerald-500 hover:bg-emerald-400 text-emerald-950 shadow-sm"
                  >
                    {generating ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Architecting…
                      </>
                    ) : (
                      <>
                        <Plus className="w-4 h-4" />
                        Build Dashboard
                      </>
                    )}
                  </Button>
                </ActionTooltip>
              </form>

              {/* Starter chips + Combine Tables & Focus trigger */}
              <div className="flex flex-wrap items-center justify-between gap-2 mt-3.5">
                <div className="flex flex-wrap items-center gap-2">
                  {PROMPT_SUGGESTIONS.map((s) => (
                    <ActionTooltip key={s} label="Generate this custom dashboard using schema metadata only">
                      <button
                        type="button"
                        disabled={generating}
                        onClick={() => handleGenerate(undefined, s)}
                        className="text-[11px] px-3 py-1.5 rounded-full border border-border/60 bg-secondary/45 hover:bg-secondary hover:border-border text-muted-foreground hover:text-foreground transition-colors disabled:opacity-50 text-left"
                      >
                        {s}
                      </button>
                    </ActionTooltip>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={handleToggleFocus}
                  className={cn(
                    "inline-flex items-center gap-1.5 text-[11px] font-medium px-3 py-1.5 rounded-full border transition-colors shrink-0",
                    focusOpen || hasFocusSelection
                      ? "bg-emerald-500/12 border-emerald-500/35 text-emerald-400"
                      : "border-border/60 bg-secondary/45 text-muted-foreground hover:text-foreground hover:bg-secondary"
                  )}
                >
                  <SlidersHorizontal className="w-3 h-3" />
                  Tables &amp; Combinations
                  {hasFocusSelection && (
                    <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-emerald-500 text-emerald-950 text-[9px] tabular-nums font-semibold">
                      {focusConfig.preferredTables.length +
                        focusConfig.preferredColumns.length +
                        focusConfig.customTags.length +
                        focusConfig.tableCombinations.length}
                    </span>
                  )}
                  {focusOpen ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                </button>
              </div>

              {/* Expandable Data Focus & Table Combination Builder */}
              {focusOpen && (
                <div className="mt-4 pt-4 border-t border-border/50 space-y-3">
                  {schemaLoading ? (
                    <div className="py-8 flex items-center justify-center gap-2 text-xs text-muted-foreground">
                      <Loader2 className="w-4 h-4 animate-spin text-emerald-400" />
                      Loading schema tables &amp; verified relationships…
                    </div>
                  ) : schemaContext ? (
                    <>
                      <TableCombinationBuilder
                        compact
                        schema={schemaContext}
                        value={focusConfig}
                        onChange={setFocusConfig}
                      />
                      <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-border/45">
                        {hasFocusSelection && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-8 text-xs text-muted-foreground"
                            onClick={() =>
                              setFocusConfig({
                                preferredTables: [],
                                preferredColumns: [],
                                customTags: [],
                                tableCombinations: [],
                              })
                            }
                          >
                            Clear Selections
                          </Button>
                        )}
                        <Button
                          type="button"
                          size="sm"
                          disabled={generating || (!prompt.trim() && !hasFocusSelection)}
                          onClick={() => handleGenerate()}
                          className="h-8 rounded-lg gap-1.5 text-xs bg-emerald-500 hover:bg-emerald-400 text-emerald-950 font-medium"
                        >
                          {generating ? (
                            <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Building…</>
                          ) : (
                            <><Sparkles className="w-3.5 h-3.5" /> Build Focused Dashboard</>
                          )}
                        </Button>
                      </div>
                    </>
                  ) : (
                    <p className="text-xs text-muted-foreground py-4">
                      Could not load schema tables for this connection yet.
                    </p>
                  )}
                </div>
              )}
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* Floating Green AI Launcher Button */}
      <ActionTooltip
        side="left"
        disabled={architectOpen}
        label="Open AI Dashboard Architect (build custom dashboards, rebuild, or combine tables)"
      >
        <motion.button
          type="button"
          whileHover={{ scale: 1.05 }}
          whileTap={{ scale: 0.96 }}
          onClick={() => setArchitectOpen((v) => !v)}
          aria-expanded={architectOpen}
          aria-label={architectOpen ? "Close AI Dashboard Architect" : "Open AI Dashboard Architect"}
          className={cn(
            "fixed bottom-6 right-6 z-50 inline-flex items-center justify-center gap-2 rounded-full",
            "bg-gradient-to-br from-emerald-400 via-emerald-500 to-green-600 text-emerald-950",
            "border border-emerald-200/45 font-semibold text-xs tracking-tight",
            "shadow-[0_12px_32px_-6px_rgba(16,185,129,0.6),0_0_0_1px_rgba(16,185,129,0.2)]",
            "hover:shadow-[0_16px_40px_-6px_rgba(16,185,129,0.78),0_0_0_4px_rgba(16,185,129,0.16)]",
            "transition-shadow cursor-pointer",
            architectOpen ? "h-12 w-12" : "h-12 px-4 sm:px-5"
          )}
        >
          {generating || rebuilding ? (
            <Loader2 className="w-4.5 h-4.5 animate-spin shrink-0" />
          ) : architectOpen ? (
            <X className="w-4.5 h-4.5 shrink-0" />
          ) : (
            <>
              <Sparkles className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">AI Architect</span>
            </>
          )}
          {!architectOpen && hasFocusSelection && !(generating || rebuilding) && (
            <span className="absolute -top-1 -right-1 h-5 min-w-[20px] px-1 rounded-full bg-foreground text-background text-[10px] font-bold flex items-center justify-center tabular-nums shadow">
              {focusConfig.preferredTables.length +
                focusConfig.preferredColumns.length +
                focusConfig.customTags.length +
                focusConfig.tableCombinations.length}
            </span>
          )}
        </motion.button>
      </ActionTooltip>
      </>
      )}
    </div>
  );
}
