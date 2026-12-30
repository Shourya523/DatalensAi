"use client";

import React, { useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  Gauge,
  GitFork,
  GripVertical,
  Pencil,
  PieChart,
  RotateCcw,
  SlidersHorizontal,
  Table2,
  TrendingUp,
  X,
} from "lucide-react";
import type { WidgetExecutionResult } from "@/src/actions/dashboardAgent";
import type {
  DashboardSection,
  DashboardWidgetSpec,
  FilterValueMap,
  SavedDashboardDTO,
} from "@/src/lib/intelligence/dashboard-types";
import { DashboardChartCard } from "./DashboardChartCard";
import { ActionTooltip, InfoTip } from "@/src/components/ui/info-tip";
import { Button } from "@/src/components/ui/button";
import { Input } from "@/src/components/ui/input";
import { cn } from "@/src/lib/utils";
import { toast } from "sonner";

export const SECTION_META: Record<
  DashboardSection,
  { label: string; desc: string; icon: React.ComponentType<{ className?: string }> }
> = {
  kpis: {
    label: "Key Metrics",
    desc: "Live record counts and key numeric measures",
    icon: Gauge,
  },
  trends: {
    label: "Trends & Time Series",
    desc: "Chronological volume and metric trends over time",
    icon: TrendingUp,
  },
  breakdowns: {
    label: "Distributions & Breakdowns",
    desc: "Category donuts, segment bars, and entity comparisons",
    icon: PieChart,
  },
  relationships: {
    label: "Relationships & Correlations",
    desc: "Cross-table JOIN rankings, scatter correlations, and multi-metric profiles",
    icon: GitFork,
  },
  snapshots: {
    label: "Record Snapshots",
    desc: "Latest non-sensitive entries ready for inspection",
    icon: Table2,
  },
};

export const DEFAULT_SECTION_ORDER: DashboardSection[] = [
  "kpis",
  "trends",
  "breakdowns",
  "relationships",
  "snapshots",
];

export function inferSection(w: DashboardWidgetSpec): DashboardSection {
  if (w.section) return w.section;
  if (w.type === "kpi") return "kpis";
  if (w.type === "area" || w.type === "line" || w.type === "composed") return "trends";
  if (w.type === "pie" || w.type === "bar") return "breakdowns";
  if (w.type === "scatter" || w.type === "radar") return "relationships";
  return "snapshots";
}

export function resolveSectionOrder(savedOrder?: DashboardSection[]): DashboardSection[] {
  if (!savedOrder || savedOrder.length === 0) return [...DEFAULT_SECTION_ORDER];
  const seen = new Set<DashboardSection>();
  const out: DashboardSection[] = [];
  for (const s of savedOrder) {
    if (s in SECTION_META && !seen.has(s)) {
      seen.add(s);
      out.push(s);
    }
  }
  for (const s of DEFAULT_SECTION_ORDER) {
    if (!seen.has(s)) {
      seen.add(s);
      out.push(s);
    }
  }
  return out;
}

export interface DashboardLayoutUpdate {
  widgets: DashboardWidgetSpec[];
  sectionOrder?: DashboardSection[];
  sectionTitles?: Record<string, string>;
}

interface EditableDashboardSectionsProps {
  dashboard: SavedDashboardDTO;
  connectionId: string;
  filterValues: FilterValueMap;
  widgetResults: Record<string, WidgetExecutionResult>;
  batchLoading: boolean;
  editMode: boolean;
  canEdit: boolean;
  onOpenEditMode?: () => void;
  sectionFilter: DashboardSection | "all";
  onSectionFilterChange: (sec: DashboardSection | "all") => void;
  onUpdateLayout: (next: DashboardLayoutUpdate, successMsg?: string) => void | Promise<void>;
  onRestoreTriggered?: () => void;
  onConfigureWidget?: (widget: DashboardWidgetSpec) => void;
  onCrossFilter?: (widget: DashboardWidgetSpec, value: string) => void;
  renderFiltersBar?: () => React.ReactNode;
}

export function EditableDashboardSections({
  dashboard,
  connectionId,
  filterValues,
  widgetResults,
  batchLoading,
  editMode,
  canEdit,
  onOpenEditMode,
  sectionFilter,
  onSectionFilterChange,
  onUpdateLayout,
  onRestoreTriggered,
  onConfigureWidget,
  onCrossFilter,
  renderFiltersBar,
}: EditableDashboardSectionsProps) {
  const [hiddenDrawerOpen, setHiddenDrawerOpen] = useState(false);

  // Widget drag state
  const [draggingWidgetId, setDraggingWidgetId] = useState<string | null>(null);
  const [dragOverWidgetId, setDragOverWidgetId] = useState<string | null>(null);

  // Section heading drag & inline rename state
  const [draggingSectionId, setDraggingSectionId] = useState<DashboardSection | null>(null);
  const [dragOverSectionId, setDragOverSectionId] = useState<DashboardSection | null>(null);
  const [editingHeadingId, setEditingHeadingId] = useState<DashboardSection | null>(null);
  const [headingDraft, setHeadingDraft] = useState("");

  const sectionOrder = useMemo(
    () => resolveSectionOrder(dashboard.spec.sectionOrder),
    [dashboard.spec.sectionOrder]
  );

  const sectionTitles = useMemo(
    () => dashboard.spec.sectionTitles ?? {},
    [dashboard.spec.sectionTitles]
  );

  const visibleWidgets = useMemo(
    () => dashboard.spec.widgets.filter((w) => !w.hidden),
    [dashboard.spec.widgets]
  );

  const hiddenWidgets = useMemo(
    () => dashboard.spec.widgets.filter((w) => Boolean(w.hidden)),
    [dashboard.spec.widgets]
  );

  const getSectionTitle = (sec: DashboardSection) =>
    sectionTitles[sec]?.trim() || SECTION_META[sec].label;

  const groupedSections = useMemo(() => {
    const buckets: Record<DashboardSection, DashboardWidgetSpec[]> = {
      kpis: [],
      trends: [],
      breakdowns: [],
      relationships: [],
      snapshots: [],
    };
    for (const w of visibleWidgets) {
      buckets[inferSection(w)].push(w);
    }
    return sectionOrder
      .filter((sec) => buckets[sec].length > 0)
      .map((sec) => ({
        id: sec,
        title: sectionTitles[sec]?.trim() || SECTION_META[sec].label,
        isCustomTitle: Boolean(
          sectionTitles[sec]?.trim() && sectionTitles[sec]?.trim() !== SECTION_META[sec].label
        ),
        meta: SECTION_META[sec],
        widgets: buckets[sec],
      }));
  }, [visibleWidgets, sectionOrder, sectionTitles]);

  const emptySections = useMemo(() => {
    const present = new Set(groupedSections.map((s) => s.id));
    return sectionOrder.filter((s) => !present.has(s));
  }, [groupedSections, sectionOrder]);

  const visibleSections = useMemo(
    () =>
      sectionFilter === "all"
        ? groupedSections
        : groupedSections.filter((s) => s.id === sectionFilter),
    [groupedSections, sectionFilter]
  );

  const commitLayout = (
    nextWidgets: DashboardWidgetSpec[],
    nextOrder: DashboardSection[] = sectionOrder,
    nextTitles: Record<string, string> = sectionTitles,
    successMsg?: string
  ) => {
    onUpdateLayout(
      {
        widgets: nextWidgets,
        sectionOrder: nextOrder,
        sectionTitles: nextTitles,
      },
      successMsg
    );
  };

  const handleMoveWidgetInSection = (
    sectionWidgets: DashboardWidgetSpec[],
    widgetId: string,
    direction: -1 | 1
  ) => {
    const secIdx = sectionWidgets.findIndex((w) => w.id === widgetId);
    const targetSecIdx = secIdx + direction;
    if (secIdx < 0 || targetSecIdx < 0 || targetSecIdx >= sectionWidgets.length) return;

    const otherId = sectionWidgets[targetSecIdx].id;
    const all = [...dashboard.spec.widgets];
    const iA = all.findIndex((w) => w.id === widgetId);
    const iB = all.findIndex((w) => w.id === otherId);
    if (iA < 0 || iB < 0) return;
    [all[iA], all[iB]] = [all[iB], all[iA]];
    commitLayout(all);
  };

  const handleDropWidgetOnWidget = (sourceId: string, targetId: string) => {
    if (sourceId === targetId) return;
    const all = [...dashboard.spec.widgets];
    const fromIdx = all.findIndex((w) => w.id === sourceId);
    const toIdx = all.findIndex((w) => w.id === targetId);
    if (fromIdx < 0 || toIdx < 0) return;

    const targetSection = inferSection(all[toIdx]);
    const [moved] = all.splice(fromIdx, 1);
    const updatedMoved: DashboardWidgetSpec = { ...moved, section: targetSection };
    const adjustedToIdx = all.findIndex((w) => w.id === targetId);
    all.splice(adjustedToIdx < 0 ? toIdx : adjustedToIdx, 0, updatedMoved);

    const movedAcrossSections = inferSection(moved) !== targetSection;
    commitLayout(
      all,
      sectionOrder,
      sectionTitles,
      movedAcrossSections ? `Moved chart to "${getSectionTitle(targetSection)}".` : undefined
    );
  };

  const handleMoveWidgetToSection = (sourceId: string, targetSection: DashboardSection) => {
    const all = [...dashboard.spec.widgets];
    const fromIdx = all.findIndex((w) => w.id === sourceId);
    if (fromIdx < 0) return;
    const [moved] = all.splice(fromIdx, 1);
    all.push({ ...moved, section: targetSection });
    commitLayout(
      all,
      sectionOrder,
      sectionTitles,
      `Moved chart to "${getSectionTitle(targetSection)}".`
    );
  };

  const handleResizeSpan = (widgetId: string, span: 1 | 2 | 3 | 4) => {
    const next = dashboard.spec.widgets.map((w) =>
      w.id === widgetId ? { ...w, span } : w
    );
    commitLayout(next);
  };

  const handleHideWidget = (widgetId: string) => {
    const next = dashboard.spec.widgets.map((w) =>
      w.id === widgetId ? { ...w, hidden: true } : w
    );
    commitLayout(
      next,
      sectionOrder,
      sectionTitles,
      "Chart hidden. Restore it anytime from Hidden Charts."
    );
  };

  const handleRestoreWidget = (widgetId: string) => {
    const next = dashboard.spec.widgets.map((w) =>
      w.id === widgetId ? { ...w, hidden: false } : w
    );
    onRestoreTriggered?.();
    commitLayout(next, sectionOrder, sectionTitles, "Chart restored.");
  };

  const handleRemoveWidget = (widgetId: string) => {
    if (dashboard.spec.widgets.length <= 1) {
      toast.error("Keep at least one chart on the dashboard (or hide it instead).");
      return;
    }
    const next = dashboard.spec.widgets.filter((w) => w.id !== widgetId);
    commitLayout(next, sectionOrder, sectionTitles, "Chart removed from dashboard.");
  };

  const handleMoveSectionOrder = (secId: DashboardSection, direction: -1 | 1) => {
    const visibleIds = groupedSections.map((s) => s.id);
    const visIdx = visibleIds.indexOf(secId);
    const targetVisIdx = visIdx + direction;
    if (visIdx < 0 || targetVisIdx < 0 || targetVisIdx >= visibleIds.length) return;
    const neighborId = visibleIds[targetVisIdx];

    const nextOrder = [...sectionOrder];
    const iA = nextOrder.indexOf(secId);
    const iB = nextOrder.indexOf(neighborId);
    if (iA < 0 || iB < 0) return;
    [nextOrder[iA], nextOrder[iB]] = [nextOrder[iB], nextOrder[iA]];
    commitLayout(dashboard.spec.widgets, nextOrder, sectionTitles);
  };

  const handleDropSectionOrder = (sourceSec: DashboardSection, targetSec: DashboardSection) => {
    if (sourceSec === targetSec) return;
    const nextOrder = [...sectionOrder];
    const fromIdx = nextOrder.indexOf(sourceSec);
    const toIdx = nextOrder.indexOf(targetSec);
    if (fromIdx < 0 || toIdx < 0) return;
    const [moved] = nextOrder.splice(fromIdx, 1);
    nextOrder.splice(toIdx, 0, moved);
    commitLayout(dashboard.spec.widgets, nextOrder, sectionTitles, "Section order updated.");
  };

  const startRenameHeading = (sec: DashboardSection) => {
    setEditingHeadingId(sec);
    setHeadingDraft(getSectionTitle(sec));
  };

  const commitRenameHeading = (sec: DashboardSection) => {
    const trimmed = headingDraft.trim();
    const nextTitles = { ...sectionTitles };
    if (!trimmed || trimmed === SECTION_META[sec].label) {
      delete nextTitles[sec];
    } else {
      nextTitles[sec] = trimmed;
    }
    setEditingHeadingId(null);
    commitLayout(dashboard.spec.widgets, sectionOrder, nextTitles, "Section title updated.");
  };

  const resetHeadingTitle = (sec: DashboardSection) => {
    const nextTitles = { ...sectionTitles };
    delete nextTitles[sec];
    setEditingHeadingId(null);
    commitLayout(dashboard.spec.widgets, sectionOrder, nextTitles, "Section title reset.");
  };

  const clearDragState = () => {
    setDraggingWidgetId(null);
    setDragOverWidgetId(null);
    setDraggingSectionId(null);
    setDragOverSectionId(null);
  };

  return (
    <div className="space-y-4">
      {/* Edit Mode Instructions & Hidden Charts Drawer */}
      {canEdit && editMode && (
        <div className="rounded-xl border border-primary/35 bg-primary/[0.05] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="w-4 h-4 text-primary shrink-0" />
            <span>
              <strong>Drag & Drop Edit Mode:</strong> Drag <strong>section headings</strong> or <strong>charts</strong> to reorder (even across sections). Drag the <strong>right edge</strong> of any card or use <strong>1x–4x</strong> to resize width, or click any heading to rename it.
            </span>
          </div>

          {hiddenWidgets.length > 0 && (
            <button
              type="button"
              onClick={() => setHiddenDrawerOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full border border-border bg-background text-xs font-medium hover:bg-secondary/60"
            >
              <Eye className="w-3.5 h-3.5 text-primary" />
              Hidden Charts ({hiddenWidgets.length})
              {hiddenDrawerOpen ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            </button>
          )}
        </div>
      )}

      {canEdit && editMode && hiddenDrawerOpen && hiddenWidgets.length > 0 && (
        <div className="rounded-xl border border-border/70 bg-card/70 p-4 space-y-2.5">
          <p className="text-xs font-semibold text-muted-foreground">
            Hidden Charts ({hiddenWidgets.length}) — click Restore to show again
          </p>
          <div className="flex flex-wrap gap-2">
            {hiddenWidgets.map((hw) => (
              <div
                key={hw.id}
                className="inline-flex items-center gap-2 rounded-lg border border-border/70 bg-background/80 px-3 py-1.5 text-xs"
              >
                <span className="font-medium">{hw.title}</span>
                <span className="text-[10px] uppercase text-muted-foreground">{hw.type}</span>
                <button
                  type="button"
                  onClick={() => handleRestoreWidget(hw.id)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline ml-1"
                >
                  <Eye className="w-3 h-3" />
                  Restore
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Section Focus Bar + Optional Filters Bar */}
      {(groupedSections.length > 1 || renderFiltersBar) && (
        <div className="space-y-2.5">
          {groupedSections.length > 1 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => onSectionFilterChange("all")}
                className={cn(
                  "inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-full border transition-all",
                  sectionFilter === "all"
                    ? "bg-primary/10 text-primary border-primary/30 font-medium"
                    : "bg-card/40 text-muted-foreground border-border/60 hover:text-foreground hover:border-border"
                )}
              >
                All Sections
                <span className="text-[10px] opacity-75 tabular-nums">
                  {visibleWidgets.length}
                </span>
              </button>
              {groupedSections.map((sec) => {
                const Icon = sec.meta.icon;
                const active = sectionFilter === sec.id;
                return (
                  <ActionTooltip key={sec.id} label={sec.meta.desc}>
                    <button
                      type="button"
                      onClick={() => onSectionFilterChange(sec.id)}
                      className={cn(
                        "inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-full border transition-all",
                        active
                          ? "bg-primary/10 text-primary border-primary/30 font-medium"
                          : "bg-card/40 text-muted-foreground border-border/60 hover:text-foreground hover:border-border"
                      )}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      {sec.title}
                      <span className="text-[10px] opacity-75 tabular-nums">
                        {sec.widgets.length}
                      </span>
                    </button>
                  </ActionTooltip>
                );
              })}
            </div>
          )}

          {renderFiltersBar?.()}
        </div>
      )}

      {/* Charts Grid */}
      {visibleSections.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border/70 py-14 text-center space-y-3">
          <EyeOff className="w-7 h-7 text-muted-foreground/45 mx-auto" />
          <p className="text-sm font-medium">All charts are currently hidden</p>
          {canEdit && hiddenWidgets.length > 0 && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                onOpenEditMode?.();
                setHiddenDrawerOpen(true);
              }}
              className="rounded-full gap-1.5"
            >
              <Eye className="w-3.5 h-3.5" />
              Restore Hidden Charts ({hiddenWidgets.length})
            </Button>
          )}
        </div>
      ) : (
        <div className="space-y-9">
          {visibleSections.map((sec, visIdx) => {
            const Icon = sec.meta.icon;
            const isSectionDragOver = dragOverSectionId === sec.id;
            const isEditingHeading = editingHeadingId === sec.id;

            return (
              <section
                key={sec.id}
                onDragOver={(e) => {
                  if (!canEdit || !editMode) return;
                  if (draggingSectionId || draggingWidgetId) {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    if (dragOverSectionId !== sec.id) {
                      setDragOverSectionId(sec.id);
                    }
                  }
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    if (dragOverSectionId === sec.id) {
                      setDragOverSectionId(null);
                    }
                  }
                }}
                onDrop={(e) => {
                  if (!canEdit || !editMode) return;
                  e.preventDefault();
                  if (draggingSectionId) {
                    handleDropSectionOrder(draggingSectionId, sec.id);
                    clearDragState();
                    return;
                  }
                  if (draggingWidgetId) {
                    handleMoveWidgetToSection(draggingWidgetId, sec.id);
                    clearDragState();
                  }
                }}
                className={cn(
                  "space-y-3.5 rounded-2xl transition-all",
                  editMode && "p-3 -mx-3 border",
                  editMode && isSectionDragOver
                    ? "border-primary bg-primary/[0.04] ring-2 ring-primary/25"
                    : editMode
                      ? "border-dashed border-border/60 bg-card/20"
                      : "border-transparent"
                )}
              >
                {/* Section Heading Header */}
                <div
                  draggable={Boolean(canEdit && editMode && !isEditingHeading)}
                  onDragStart={(e) => {
                    if (!canEdit || !editMode || isEditingHeading) return;
                    e.dataTransfer.setData("text/datalens-section", sec.id);
                    e.dataTransfer.effectAllowed = "move";
                    setDraggingSectionId(sec.id);
                    setDraggingWidgetId(null);
                  }}
                  onDragEnd={clearDragState}
                  className={cn(
                    "flex flex-wrap items-center justify-between gap-2 px-0.5 rounded-xl",
                    editMode && !isEditingHeading && "cursor-grab active:cursor-grabbing py-1 px-1.5 hover:bg-secondary/40 transition-colors"
                  )}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {editMode && (
                      <GripVertical
                        className="w-4 h-4 text-muted-foreground shrink-0"
                        aria-hidden
                      />
                    )}
                    <div className="w-6 h-6 rounded-lg bg-secondary/80 border border-border/60 flex items-center justify-center shrink-0">
                      <Icon className="w-3.5 h-3.5 text-primary" />
                    </div>

                    {isEditingHeading ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          commitRenameHeading(sec.id);
                        }}
                        className="flex items-center gap-1.5"
                      >
                        <Input
                          value={headingDraft}
                          onChange={(e) => setHeadingDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Escape") {
                              setEditingHeadingId(null);
                            }
                          }}
                          autoFocus
                          className="h-7 w-52 text-xs font-semibold px-2"
                        />
                        <button
                          type="submit"
                          title="Save heading title"
                          className="p-1 rounded-md bg-primary text-primary-foreground hover:opacity-90"
                        >
                          <Check className="w-3 h-3" />
                        </button>
                        {sec.isCustomTitle && (
                          <button
                            type="button"
                            onClick={() => resetHeadingTitle(sec.id)}
                            title="Reset to default title"
                            className="p-1 rounded-md border border-border/70 bg-background text-muted-foreground hover:text-foreground"
                          >
                            <RotateCcw className="w-3 h-3" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setEditingHeadingId(null)}
                          title="Cancel"
                          className="p-1 rounded-md border border-border/70 bg-background text-muted-foreground hover:text-foreground"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </form>
                    ) : (
                      <div className="flex items-center gap-1.5 min-w-0">
                        <h3
                          onClick={() => {
                            if (canEdit && editMode) startRenameHeading(sec.id);
                          }}
                          title={editMode ? "Click to rename section heading" : undefined}
                          className={cn(
                            "text-sm font-semibold tracking-tight text-foreground truncate",
                            editMode && "hover:text-primary cursor-text"
                          )}
                        >
                          {sec.title}
                        </h3>
                        {canEdit && editMode && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              startRenameHeading(sec.id);
                            }}
                            title="Rename section heading"
                            className="p-0.5 rounded text-muted-foreground hover:text-primary transition-colors"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    )}

                    <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-secondary/70 text-muted-foreground tabular-nums">
                      {sec.widgets.length}
                    </span>
                    <InfoTip label={sec.meta.desc} />
                  </div>

                  {canEdit && editMode && !isEditingHeading && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={visIdx === 0}
                        onClick={() => handleMoveSectionOrder(sec.id, -1)}
                        title="Move section up"
                        className="p-1 rounded-md border border-border/60 bg-background/70 text-muted-foreground hover:text-foreground disabled:opacity-35"
                      >
                        <ArrowUp className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        disabled={visIdx === visibleSections.length - 1}
                        onClick={() => handleMoveSectionOrder(sec.id, 1)}
                        title="Move section down"
                        className="p-1 rounded-md border border-border/60 bg-background/70 text-muted-foreground hover:text-foreground disabled:opacity-35"
                      >
                        <ArrowDown className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                </div>

                {/* Cards Grid */}
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                  {sec.widgets.map((widget, wIdx) => (
                    <DashboardChartCard
                      key={`${dashboard.id}-${widget.id}`}
                      connectionId={connectionId}
                      widget={widget}
                      filterValues={filterValues}
                      filterSpecs={dashboard.spec.filters}
                      prefetched={widgetResults[widget.id]}
                      batchLoading={batchLoading}
                      onConfigure={canEdit ? onConfigureWidget : undefined}
                      onCrossFilter={onCrossFilter}
                      editControls={
                        canEdit && editMode
                          ? {
                              enabled: true,
                              canMoveLeft: wIdx > 0,
                              canMoveRight: wIdx < sec.widgets.length - 1,
                              isDragOver: dragOverWidgetId === widget.id,
                              onMoveLeft: () =>
                                handleMoveWidgetInSection(sec.widgets, widget.id, -1),
                              onMoveRight: () =>
                                handleMoveWidgetInSection(sec.widgets, widget.id, 1),
                              onResizeSpan: (sp) => handleResizeSpan(widget.id, sp),
                              onHide: () => handleHideWidget(widget.id),
                              onRemove: () => handleRemoveWidget(widget.id),
                              onDragStart: () => {
                                setDraggingWidgetId(widget.id);
                                setDraggingSectionId(null);
                              },
                              onDragOver: (e) => {
                                e.preventDefault();
                                e.dataTransfer.dropEffect = "move";
                                if (dragOverWidgetId !== widget.id) {
                                  setDragOverWidgetId(widget.id);
                                }
                              },
                              onDrop: () => {
                                if (draggingWidgetId) {
                                  handleDropWidgetOnWidget(draggingWidgetId, widget.id);
                                }
                                clearDragState();
                              },
                              onDragEnd: clearDragState,
                            }
                          : undefined
                      }
                    />
                  ))}
                </div>
              </section>
            );
          })}

          {/* Drop targets for empty sections while dragging a chart */}
          {canEdit && editMode && draggingWidgetId && emptySections.length > 0 && sectionFilter === "all" && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pt-1">
              {emptySections.map((emptySec) => {
                const EmptyIcon = SECTION_META[emptySec].icon;
                const isOver = dragOverSectionId === emptySec;
                return (
                  <div
                    key={emptySec}
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.dataTransfer.dropEffect = "move";
                      if (dragOverSectionId !== emptySec) setDragOverSectionId(emptySec);
                    }}
                    onDragLeave={() => {
                      if (dragOverSectionId === emptySec) setDragOverSectionId(null);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (draggingWidgetId) {
                        handleMoveWidgetToSection(draggingWidgetId, emptySec);
                      }
                      clearDragState();
                    }}
                    className={cn(
                      "rounded-xl border border-dashed px-4 py-3 flex items-center gap-2 text-xs transition-all",
                      isOver
                        ? "border-primary bg-primary/10 text-primary font-medium"
                        : "border-border/70 bg-card/30 text-muted-foreground"
                    )}
                  >
                    <EmptyIcon className="w-3.5 h-3.5 shrink-0" />
                    <span>Drop here to move chart into {getSectionTitle(emptySec)}</span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
