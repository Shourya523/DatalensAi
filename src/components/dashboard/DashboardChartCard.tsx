"use client";

import React, { useEffect, useState, useCallback, useMemo, useRef } from "react";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  LineChart,
  Line,
  AreaChart,
  Area,
  PieChart,
  Pie,
  Cell,
  ScatterChart,
  Scatter,
  RadarChart,
  Radar,
  PolarGrid,
  PolarAngleAxis,
  PolarRadiusAxis,
  ComposedChart,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RechartsTooltip,
  Legend,
} from "recharts";
import {
  RefreshCw,
  Code2,
  MessageSquare,
  Send,
  X,
  TrendingUp,
  TrendingDown,
  Minus,
  ShieldCheck,
  Loader2,
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Copy,
  Check,
  Database,
  EyeOff,
  GripVertical,
  MoveHorizontal,
  Pin,
  Trash2,
} from "lucide-react";
import {
  askAboutChartAction,
  executeWidgetQueryAction,
  type WidgetExecutionResult,
} from "@/src/actions/dashboardAgent";
import type {
  ChartLocalStats,
  DashboardFilterSpec,
  DashboardWidgetSpec,
  FilterValueMap,
  ValueFormat,
} from "@/src/lib/intelligence/dashboard-types";
import { ActionTooltip, InfoTip } from "@/src/components/ui/info-tip";
import { cn } from "@/src/lib/utils";

const CHART_PALETTE = [
  "#3b82f6", // blue
  "#10b981", // emerald
  "#8b5cf6", // violet
  "#f59e0b", // amber
  "#06b6d4", // cyan
  "#ec4899", // pink
  "#6366f1", // indigo
  "#14b8a6", // teal
];

function formatValue(val: unknown, format: ValueFormat = "number"): string {
  const num = typeof val === "number" ? val : Number(val);
  if (!Number.isFinite(num)) return String(val ?? "—");

  if (format === "currency") {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      maximumFractionDigits: Math.abs(num) >= 100 ? 0 : 2,
      notation: Math.abs(num) >= 1_000_000 ? "compact" : "standard",
    }).format(num);
  }
  if (format === "percent") {
    return `${num.toFixed(1)}%`;
  }
  if (format === "compact") {
    return new Intl.NumberFormat("en-US", {
      notation: Math.abs(num) >= 10_000 ? "compact" : "standard",
      maximumFractionDigits: Math.abs(num) >= 10_000 ? 1 : 0,
    }).format(num);
  }
  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits: Number.isInteger(num) ? 0 : 2,
  }).format(num);
}

function formatAxisLabel(val: unknown): string {
  const str = String(val ?? "");
  return str.length > 16 ? `${str.slice(0, 15)}…` : str;
}

function normalizeRows(
  rows: Record<string, unknown>[],
  xKey?: string,
  yKey?: string,
  yKey2?: string
): { data: Record<string, unknown>[]; x: string; y: string; y2?: string } {
  if (!rows.length) return { data: [], x: xKey || "", y: yKey || "", y2: yKey2 };
  const cols = Object.keys(rows[0] ?? {});
  const y =
    (yKey && cols.includes(yKey) ? yKey : null) ??
    cols.find((c) => {
      const v = rows[0][c];
      return typeof v === "number" || (typeof v === "string" && v.trim() !== "" && !Number.isNaN(Number(v)));
    }) ??
    cols[cols.length - 1] ??
    "";
  const x =
    (xKey && cols.includes(xKey) ? xKey : null) ??
    cols.find((c) => c !== y) ??
    cols[0] ??
    "";
  const y2 = yKey2 && cols.includes(yKey2) ? yKey2 : undefined;

  const data = rows.map((r) => {
    const out: Record<string, unknown> = { ...r };
    if (y && r[y] !== undefined && r[y] !== null) {
      const n = Number(r[y]);
      if (Number.isFinite(n)) out[y] = n;
    }
    if (y2 && r[y2] !== undefined && r[y2] !== null) {
      const n2 = Number(r[y2]);
      if (Number.isFinite(n2)) out[y2] = n2;
    }
    return out;
  });

  return { data, x, y, y2 };
}

const TOOLTIP_STYLE = {
  backgroundColor: "rgba(15, 17, 23, 0.94)",
  border: "1px solid rgba(255, 255, 255, 0.1)",
  borderRadius: "10px",
  fontSize: "12px",
  color: "#f8fafc",
  boxShadow: "0 12px 32px rgba(0,0,0,0.35)",
};

const SPAN_CLASS: Record<number, string> = {
  1: "lg:col-span-1",
  2: "lg:col-span-2",
  3: "lg:col-span-3",
  4: "lg:col-span-4",
};

interface ChartQaMessage {
  role: "user" | "assistant";
  content: string;
}

export interface ChartEditControls {
  enabled: boolean;
  canMoveLeft: boolean;
  canMoveRight: boolean;
  isDragOver?: boolean;
  onMoveLeft: () => void;
  onMoveRight: () => void;
  onResizeSpan: (span: 1 | 2 | 3 | 4) => void;
  onHide: () => void;
  onRemove: () => void;
  onDragStart: () => void;
  onDragOver: (e: React.DragEvent) => void;
  onDrop: () => void;
  onDragEnd: () => void;
}

export const DashboardChartCard = React.memo(function DashboardChartCard({
  connectionId,
  widget,
  filterValues,
  filterSpecs,
  prefetched,
  batchLoading,
  editControls,
}: {
  connectionId: string;
  widget: DashboardWidgetSpec;
  filterValues: FilterValueMap;
  filterSpecs?: DashboardFilterSpec[];
  prefetched?: WidgetExecutionResult;
  batchLoading?: boolean;
  editControls?: ChartEditControls;
}) {
  const [rows, setRows] = useState<Record<string, unknown>[]>(prefetched?.rows ?? []);
  const [stats, setStats] = useState<ChartLocalStats | null>(prefetched?.stats ?? null);
  const [appliedSql, setAppliedSql] = useState<string>(prefetched?.appliedSql ?? widget.sql);
  const [loading, setLoading] = useState(batchLoading ?? !prefetched);
  const [error, setError] = useState<string | null>(
    prefetched && !prefetched.success ? prefetched.error ?? "Query failed" : null
  );

  const [showSql, setShowSql] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);
  const [showAsk, setShowAsk] = useState(false);
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [qaMessages, setQaMessages] = useState<ChartQaMessage[]>([]);
  const cardRef = useRef<HTMLDivElement>(null);
  const resizeSpanRef = useRef<1 | 2 | 3 | 4>(widget.span);
  const [resizePreviewSpan, setResizePreviewSpan] = useState<1 | 2 | 3 | 4 | null>(null);

  const handleStartDragResize = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!editControls?.enabled) return;
      e.preventDefault();
      e.stopPropagation();

      const cardEl = cardRef.current;
      const gridEl = cardEl?.parentElement;
      if (!cardEl || !gridEl) return;

      const cardRect = cardEl.getBoundingClientRect();
      const gridRect = gridEl.getBoundingClientRect();
      const colWidth = Math.max(120, gridRect.width / 4);

      resizeSpanRef.current = widget.span;
      setResizePreviewSpan(widget.span);

      const onPointerMove = (ev: PointerEvent) => {
        const desiredWidth = Math.max(colWidth * 0.5, ev.clientX - cardRect.left);
        const snapped = Math.max(1, Math.min(4, Math.round(desiredWidth / colWidth))) as
          | 1
          | 2
          | 3
          | 4;
        if (resizeSpanRef.current !== snapped) {
          resizeSpanRef.current = snapped;
          setResizePreviewSpan(snapped);
        }
      };

      const finishResize = () => {
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", finishResize);
        window.removeEventListener("pointercancel", finishResize);
        const finalSpan = resizeSpanRef.current;
        setResizePreviewSpan(null);
        if (finalSpan !== widget.span) {
          editControls.onResizeSpan(finalSpan);
        }
      };

      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", finishResize);
      window.addEventListener("pointercancel", finishResize);
    },
    [editControls, widget.span]
  );

  // Sync from single batched server action response (zero extra round-trips!)
  useEffect(() => {
    if (batchLoading) {
      setLoading(true);
      setError(null);
      return;
    }
    if (prefetched) {
      setLoading(false);
      if (!prefetched.success) {
        setError(prefetched.error || "Query failed");
        setRows([]);
        setStats(null);
      } else {
        setError(null);
        setRows(prefetched.rows);
        setStats(prefetched.stats ?? null);
        if (prefetched.appliedSql) setAppliedSql(prefetched.appliedSql);
      }
    }
  }, [prefetched, batchLoading]);

  // Individual card refresh (runs only on user click)
  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await executeWidgetQueryAction(connectionId, widget, filterValues, filterSpecs);
      if (!res.success) {
        setError(res.error || "Query failed");
        setRows([]);
        setStats(null);
      } else {
        setRows(res.rows);
        setStats(res.stats ?? null);
        if (res.appliedSql) setAppliedSql(res.appliedSql);
      }
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed to load chart data");
    } finally {
      setLoading(false);
    }
  }, [connectionId, widget, filterValues, filterSpecs]);

  const normalized = useMemo(
    () => normalizeRows(rows, widget.xKey, widget.yKey, widget.yKey2),
    [rows, widget.xKey, widget.yKey, widget.yKey2]
  );

  const handleCopySql = async () => {
    try {
      await navigator.clipboard.writeText(appliedSql);
      setCopiedSql(true);
      setTimeout(() => setCopiedSql(false), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleAsk = async (e?: React.FormEvent, presetQuestion?: string) => {
    e?.preventDefault();
    const q = (presetQuestion ?? question).trim();
    if (!q || asking) return;
    setQuestion("");
    setQaMessages((prev) => [...prev, { role: "user", content: q }]);
    setAsking(true);
    try {
      const res = await askAboutChartAction(connectionId, widget, q, stats);
      setQaMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: res.success
            ? res.answer || "No explanation returned."
            : `Error: ${res.error || "Unable to explain chart."}`,
        },
      ]);
    } catch (err: unknown) {
      setQaMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: `Error: ${err instanceof Error ? err.message : "Request failed."}`,
        },
      ]);
    } finally {
      setAsking(false);
    }
  };

  const TrendIcon =
    stats?.trendDirection === "up"
      ? TrendingUp
      : stats?.trendDirection === "down"
        ? TrendingDown
        : Minus;

  const trendColor =
    stats?.trendDirection === "up"
      ? "text-emerald-500 bg-emerald-500/10 border-emerald-500/20"
      : stats?.trendDirection === "down"
        ? "text-rose-500 bg-rose-500/10 border-rose-500/20"
        : "text-muted-foreground bg-secondary/60 border-border/60";

  const isKpi = widget.type === "kpi";
  const isTable = widget.type === "table";

  const renderVisualization = () => {
    if (loading) {
      return (
        <div className={cn("w-full flex flex-col justify-center gap-3", isKpi ? "h-16" : "h-64")}>
          <div className="h-3 w-2/3 rounded-full bg-muted/60 animate-pulse" />
          <div className="h-3 w-1/2 rounded-full bg-muted/40 animate-pulse" />
          {!isKpi && <div className="h-36 w-full rounded-xl bg-muted/30 animate-pulse mt-2" />}
        </div>
      );
    }

    if (error) {
      return (
        <div className={cn("flex flex-col items-center justify-center text-center px-4", isKpi ? "h-16" : "h-64")}>
          <AlertCircle className="w-5 h-5 text-rose-400 mb-2 shrink-0" />
          <p className="text-xs text-rose-400/90 font-medium line-clamp-2">{error}</p>
        </div>
      );
    }

    if (normalized.data.length === 0) {
      return (
        <div className={cn("flex flex-col items-center justify-center text-center px-4 text-muted-foreground", isKpi ? "h-16" : "h-64")}>
          <Database className="w-5 h-5 mb-2 opacity-40" />
          <p className="text-xs">No matching rows for current filters.</p>
        </div>
      );
    }

    const { data, x, y, y2 } = normalized;

    switch (widget.type) {
      case "kpi": {
        const raw = data[0]?.[y];
        return (
          <div className="flex items-end justify-between gap-3 pt-1">
            <div>
              <p className="text-3xl font-semibold tracking-tight tabular-nums text-foreground">
                {formatValue(raw, widget.format)}
              </p>
              {widget.sourceTables.length > 0 && (
                <p className="text-[11px] text-muted-foreground/75 mt-1 font-mono truncate max-w-[220px]">
                  {widget.sourceTables[0]}
                </p>
              )}
            </div>
            {stats && stats.trendPct !== null && (
              <span className={cn("inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full border", trendColor)}>
                <TrendIcon className="w-3 h-3" />
                {stats.trendPct > 0 ? `+${stats.trendPct}%` : `${stats.trendPct}%`}
              </span>
            )}
          </div>
        );
      }

      case "bar":
        return (
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 16 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" vertical={false} />
                <XAxis
                  dataKey={x}
                  tickFormatter={formatAxisLabel}
                  tick={{ fill: "rgba(148,163,184,0.85)", fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tickFormatter={(v) => formatValue(v, "compact")}
                  tick={{ fill: "rgba(148,163,184,0.85)", fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  width={48}
                />
                <RechartsTooltip
                  contentStyle={TOOLTIP_STYLE}
                  formatter={(v) => [formatValue(v, widget.format), y]}
                />
                <Bar dataKey={y} fill={CHART_PALETTE[0]} radius={[6, 6, 0, 0]} maxBarSize={44}>
                  {data.map((_, idx) => (
                    <Cell key={idx} fill={CHART_PALETTE[idx % CHART_PALETTE.length]} fillOpacity={0.9} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        );

      case "line":
        return (
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 16 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" vertical={false} />
                <XAxis
                  dataKey={x}
                  tickFormatter={formatAxisLabel}
                  tick={{ fill: "rgba(148,163,184,0.85)", fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tickFormatter={(v) => formatValue(v, "compact")}
                  tick={{ fill: "rgba(148,163,184,0.85)", fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  width={48}
                />
                <RechartsTooltip
                  contentStyle={TOOLTIP_STYLE}
                  formatter={(v) => [formatValue(v, widget.format), y]}
                />
                <Line
                  type="monotone"
                  dataKey={y}
                  stroke={CHART_PALETTE[0]}
                  strokeWidth={2.5}
                  dot={{ r: 3, fill: CHART_PALETTE[0], strokeWidth: 0 }}
                  activeDot={{ r: 5 }}
                />
                {y2 && (
                  <Line
                    type="monotone"
                    dataKey={y2}
                    stroke={CHART_PALETTE[1]}
                    strokeWidth={2}
                    dot={{ r: 2.5 }}
                  />
                )}
              </LineChart>
            </ResponsiveContainer>
          </div>
        );

      case "area": {
        const gradId = `area-grad-${widget.id.replace(/[^a-zA-Z0-9_-]/g, "")}`;
        return (
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 16 }}>
                <defs>
                  <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor={CHART_PALETTE[0]} stopOpacity={0.35} />
                    <stop offset="95%" stopColor={CHART_PALETTE[0]} stopOpacity={0.0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" vertical={false} />
                <XAxis
                  dataKey={x}
                  tickFormatter={formatAxisLabel}
                  tick={{ fill: "rgba(148,163,184,0.85)", fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tickFormatter={(v) => formatValue(v, "compact")}
                  tick={{ fill: "rgba(148,163,184,0.85)", fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  width={48}
                />
                <RechartsTooltip
                  contentStyle={TOOLTIP_STYLE}
                  formatter={(v) => [formatValue(v, widget.format), y]}
                />
                <Area
                  type="monotone"
                  dataKey={y}
                  stroke={CHART_PALETTE[0]}
                  strokeWidth={2.25}
                  fill={`url(#${gradId})`}
                  activeDot={{ r: 5 }}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        );
      }

      case "pie":
        return (
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={data.slice(0, 8)}
                  dataKey={y}
                  nameKey={x}
                  cx="50%"
                  cy="50%"
                  innerRadius={56}
                  outerRadius={86}
                  paddingAngle={2}
                  stroke="rgba(0,0,0,0)"
                >
                  {data.slice(0, 8).map((_, idx) => (
                    <Cell key={idx} fill={CHART_PALETTE[idx % CHART_PALETTE.length]} />
                  ))}
                </Pie>
                <RechartsTooltip
                  contentStyle={TOOLTIP_STYLE}
                  formatter={(v) => [formatValue(v, widget.format), y]}
                />
                <Legend
                  verticalAlign="bottom"
                  height={28}
                  iconType="circle"
                  iconSize={8}
                  wrapperStyle={{ fontSize: "11px", color: "rgba(148,163,184,0.9)" }}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>
        );

      case "scatter":
        return (
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ScatterChart margin={{ top: 8, right: 12, left: 0, bottom: 16 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" />
                <XAxis
                  type="number"
                  dataKey={x}
                  name={x}
                  tickFormatter={(v) => formatValue(v, "compact")}
                  tick={{ fill: "rgba(148,163,184,0.85)", fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  type="number"
                  dataKey={y}
                  name={y}
                  tickFormatter={(v) => formatValue(v, "compact")}
                  tick={{ fill: "rgba(148,163,184,0.85)", fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  width={48}
                />
                <RechartsTooltip cursor={{ strokeDasharray: "3 3" }} contentStyle={TOOLTIP_STYLE} />
                <Scatter name={widget.title} data={data} fill={CHART_PALETTE[2]} fillOpacity={0.85} />
              </ScatterChart>
            </ResponsiveContainer>
          </div>
        );

      case "radar":
        return (
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <RadarChart cx="50%" cy="50%" outerRadius="72%" data={data.slice(0, 8)}>
                <PolarGrid stroke="rgba(148,163,184,0.2)" />
                <PolarAngleAxis dataKey={x} tick={{ fill: "rgba(148,163,184,0.9)", fontSize: 11 }} />
                <PolarRadiusAxis tick={{ fill: "rgba(148,163,184,0.65)", fontSize: 10 }} />
                <Radar
                  name={y}
                  dataKey={y}
                  stroke={CHART_PALETTE[2]}
                  fill={CHART_PALETTE[2]}
                  fillOpacity={0.35}
                />
                {y2 && (
                  <Radar
                    name={y2}
                    dataKey={y2}
                    stroke={CHART_PALETTE[1]}
                    fill={CHART_PALETTE[1]}
                    fillOpacity={0.22}
                  />
                )}
                <RechartsTooltip contentStyle={TOOLTIP_STYLE} />
              </RadarChart>
            </ResponsiveContainer>
          </div>
        );

      case "composed":
        return (
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 16 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" vertical={false} />
                <XAxis
                  dataKey={x}
                  tickFormatter={formatAxisLabel}
                  tick={{ fill: "rgba(148,163,184,0.85)", fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tickFormatter={(v) => formatValue(v, "compact")}
                  tick={{ fill: "rgba(148,163,184,0.85)", fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  width={48}
                />
                <RechartsTooltip contentStyle={TOOLTIP_STYLE} />
                <Legend iconSize={8} wrapperStyle={{ fontSize: "11px" }} />
                <Bar dataKey={y} fill={CHART_PALETTE[0]} radius={[5, 5, 0, 0]} maxBarSize={36} />
                {y2 && (
                  <Line
                    type="monotone"
                    dataKey={y2}
                    stroke={CHART_PALETTE[3]}
                    strokeWidth={2.5}
                    dot={{ r: 3 }}
                  />
                )}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        );

      case "table": {
        const cols = Object.keys(data[0] ?? {});
        return (
          <div className="w-full overflow-x-auto max-h-72 rounded-lg border border-border/50">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="sticky top-0 bg-muted/80 backdrop-blur-sm z-10 border-b border-border/60">
                <tr>
                  {cols.map((col) => (
                    <th
                      key={col}
                      className="px-3.5 py-2.5 font-medium text-muted-foreground uppercase tracking-wider text-[10px] whitespace-nowrap"
                    >
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border/40">
                {data.slice(0, 15).map((row, rIdx) => (
                  <tr key={rIdx} className="hover:bg-muted/30 transition-colors">
                    {cols.map((col) => {
                      const val = row[col];
                      const display =
                        val === null || val === undefined
                          ? "—"
                          : typeof val === "object"
                            ? JSON.stringify(val)
                            : String(val);
                      return (
                        <td
                          key={col}
                          className="px-3.5 py-2 text-foreground/90 whitespace-nowrap max-w-[240px] truncate tabular-nums"
                          title={display}
                        >
                          {display}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      }
    }
  };

  return (
    <div
      ref={cardRef}
      draggable={Boolean(editControls?.enabled && resizePreviewSpan === null)}
      onDragStart={(e) => {
        if (!editControls?.enabled || resizePreviewSpan !== null) return;
        e.dataTransfer.setData("text/datalens-widget", widget.id);
        e.dataTransfer.effectAllowed = "move";
        editControls.onDragStart();
      }}
      onDragOver={(e) => {
        if (!editControls?.enabled) return;
        if (e.dataTransfer.types.includes("text/datalens-section")) return;
        editControls.onDragOver(e);
      }}
      onDrop={(e) => {
        if (!editControls?.enabled) return;
        if (e.dataTransfer.types.includes("text/datalens-section")) return;
        e.preventDefault();
        e.stopPropagation();
        editControls.onDrop();
      }}
      onDragEnd={() => editControls?.onDragEnd()}
      className={cn(
        "group relative flex flex-col rounded-2xl border bg-card/60 backdrop-blur-sm p-5 transition-all",
        resizePreviewSpan !== null
          ? "border-primary ring-2 ring-primary/40 shadow-lg select-none"
          : editControls?.isDragOver
            ? "border-primary ring-2 ring-primary/30 bg-primary/[0.04]"
            : editControls?.enabled
              ? "border-primary/35 hover:border-primary/60"
              : "border-border/60 hover:border-border",
        SPAN_CLASS[resizePreviewSpan ?? widget.span] || "lg:col-span-2"
      )}
    >
      {/* Live drag-to-resize indicator */}
      {resizePreviewSpan !== null && (
        <div className="pointer-events-none absolute -top-3 right-3 z-20 inline-flex items-center gap-1 rounded-full bg-primary px-2.5 py-0.5 text-[10.5px] font-semibold text-primary-foreground shadow-md tabular-nums">
          <MoveHorizontal className="w-3 h-3" />
          {resizePreviewSpan} / 4 cols
        </div>
      )}
      {/* Owner Layout Edit Bar */}
      {editControls?.enabled && (
        <div className="mb-3 pb-2 border-b border-border/50 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            <span
              className="inline-flex items-center gap-1 text-[10px] font-medium text-muted-foreground cursor-grab active:cursor-grabbing pr-1"
              title="Drag to reorder"
            >
              <GripVertical className="w-3.5 h-3.5" />
            </span>
            <button
              type="button"
              disabled={!editControls.canMoveLeft}
              onClick={editControls.onMoveLeft}
              title="Move earlier"
              className="p-1 rounded-md border border-border/60 bg-background/70 text-muted-foreground hover:text-foreground disabled:opacity-35"
            >
              <ChevronLeft className="w-3 h-3" />
            </button>
            <button
              type="button"
              disabled={!editControls.canMoveRight}
              onClick={editControls.onMoveRight}
              title="Move later"
              className="p-1 rounded-md border border-border/60 bg-background/70 text-muted-foreground hover:text-foreground disabled:opacity-35"
            >
              <ChevronRight className="w-3 h-3" />
            </button>
          </div>

          <div className="flex items-center gap-1">
            <div className="inline-flex items-center rounded-md border border-border/60 bg-background/70 p-0.5 text-[10px]">
              {([1, 2, 3, 4] as const).map((sp) => (
                <button
                  key={sp}
                  type="button"
                  onClick={() => editControls.onResizeSpan(sp)}
                  title={`Span ${sp} of 4 columns`}
                  className={cn(
                    "px-1.5 py-0.5 rounded font-medium tabular-nums transition-colors",
                    widget.span === sp
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {sp}x
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={editControls.onHide}
              title="Hide chart (can restore later)"
              className="p-1 rounded-md border border-border/60 bg-background/70 text-muted-foreground hover:text-amber-500 transition-colors"
            >
              <EyeOff className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={editControls.onRemove}
              title="Remove chart permanently"
              className="p-1 rounded-md border border-border/60 bg-background/70 text-muted-foreground hover:text-destructive transition-colors"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
        </div>
      )}

      {/* Header */}
      <div className="flex items-start justify-between gap-3 mb-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <h3 className="text-sm font-semibold tracking-tight text-foreground truncate">
              {widget.title}
            </h3>
            {widget.pinnedFromSql && (
              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded-full bg-primary/12 text-primary border border-primary/25 text-[9.5px] font-medium shrink-0">
                <Pin className="w-2.5 h-2.5" />
                Pinned
              </span>
            )}
            {widget.reasoning && <InfoTip label={widget.reasoning} />}
          </div>
          {widget.subtitle && (
            <p className="text-xs text-muted-foreground mt-0.5 line-clamp-1">{widget.subtitle}</p>
          )}
        </div>

        {/* Subtle action buttons */}
        <div className="flex items-center gap-1 shrink-0 opacity-80 group-hover:opacity-100 transition-opacity">
          <ActionTooltip label="Ask AI about this chart's trend & aggregates (Zero-Row Privacy)">
            <button
              type="button"
              onClick={() => {
                setShowAsk((v) => !v);
                setShowSql(false);
              }}
              className={cn(
                "p-1.5 rounded-lg border transition-colors",
                showAsk
                  ? "bg-primary/15 text-primary border-primary/30"
                  : "border-transparent text-muted-foreground hover:text-foreground hover:bg-secondary/80"
              )}
              aria-label="Ask this chart"
            >
              <MessageSquare className="w-3.5 h-3.5" />
            </button>
          </ActionTooltip>

          <ActionTooltip label="Inspect the read-only SQL query powering this widget">
            <button
              type="button"
              onClick={() => {
                setShowSql((v) => !v);
                setShowAsk(false);
              }}
              className={cn(
                "p-1.5 rounded-lg border transition-colors",
                showSql
                  ? "bg-primary/15 text-primary border-primary/30"
                  : "border-transparent text-muted-foreground hover:text-foreground hover:bg-secondary/80"
              )}
              aria-label="View SQL"
            >
              <Code2 className="w-3.5 h-3.5" />
            </button>
          </ActionTooltip>

          <ActionTooltip label="Re-run this chart query against the live database">
            <button
              type="button"
              onClick={fetchData}
              disabled={loading}
              className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary/80 transition-colors disabled:opacity-40"
              aria-label="Refresh chart"
            >
              <RefreshCw className={cn("w-3.5 h-3.5", loading && "animate-spin")} />
            </button>
          </ActionTooltip>
        </div>
      </div>

      {/* Main Chart Body */}
      <div className="flex-1 min-w-0">{renderVisualization()}</div>

      {/* Footer mini-stats strip for non-KPI charts */}
      {!isKpi && !isTable && stats && stats.pointCount > 0 && !loading && !error && (
        <div className="mt-3 pt-2.5 border-t border-border/40 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
          <div className="flex flex-wrap items-center gap-3 tabular-nums">
            <span>{stats.pointCount} pts</span>
            {stats.min !== null && <span>Min: {formatValue(stats.min, widget.format)}</span>}
            {stats.max !== null && <span>Max: {formatValue(stats.max, widget.format)}</span>}
            {stats.avg !== null && <span>Avg: {formatValue(stats.avg, widget.format)}</span>}
          </div>
          {stats.trendDirection !== "unknown" && (
            <span className={cn("inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] font-medium", trendColor)}>
              <TrendIcon className="w-3 h-3" />
              {stats.trendPct !== null
                ? `${stats.trendPct > 0 ? "+" : ""}${stats.trendPct}%`
                : stats.trendDirection}
            </span>
          )}
        </div>
      )}

      {/* Expandable SQL Viewer */}
      {showSql && (
        <div className="mt-3 rounded-xl border border-border/60 bg-background/80 overflow-hidden">
          <div className="flex items-center justify-between px-3 py-1.5 border-b border-border/50 text-[11px] text-muted-foreground">
            <span className="font-medium">Read-only SQL · {widget.sourceTables.join(", ") || "Validated"}</span>
            <button
              type="button"
              onClick={handleCopySql}
              className="inline-flex items-center gap-1 hover:text-foreground transition-colors"
            >
              {copiedSql ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
              {copiedSql ? "Copied" : "Copy"}
            </button>
          </div>
          <pre className="p-3 text-[11px] font-mono text-foreground/85 overflow-x-auto leading-relaxed">
            {appliedSql}
          </pre>
        </div>
      )}

      {/* Expandable Per-Chart Q&A Drawer (Zero-Row Privacy Mode) */}
      {showAsk && (
        <div className="mt-3 rounded-xl border border-primary/25 bg-background/85 p-3.5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
              <span className="text-xs font-medium">Ask this Chart</span>
              <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-emerald-500/10 text-emerald-500 border border-emerald-500/20">
                Zero-Row Privacy
              </span>
              <InfoTip label="Only this chart's SQL blueprint, table metadata, and local aggregate numbers (min/max/avg/trend) are sent to Gemini — never raw rows." />
            </div>
            <button
              type="button"
              onClick={() => setShowAsk(false)}
              className="text-muted-foreground hover:text-foreground"
              aria-label="Close chart chat"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {qaMessages.length === 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {[
                "What is happening in this chart?",
                "Explain the SQL behind this metric",
                "What follow-up breakdown should I check?",
              ].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => handleAsk(undefined, preset)}
                  className="text-[11px] px-2.5 py-1 rounded-full border border-border/70 bg-secondary/40 hover:bg-secondary text-muted-foreground hover:text-foreground transition-colors"
                >
                  {preset}
                </button>
              ))}
            </div>
          ) : (
            <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
              {qaMessages.map((m, idx) => (
                <div
                  key={idx}
                  className={cn(
                    "text-xs rounded-lg px-3 py-2 leading-relaxed",
                    m.role === "user"
                      ? "bg-primary/15 text-foreground ml-6"
                      : "bg-secondary/60 text-foreground/90 mr-2 whitespace-pre-wrap"
                  )}
                >
                  {m.content}
                </div>
              ))}
              {asking && (
                <div className="flex items-center gap-2 text-xs text-muted-foreground px-2">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  Analyzing aggregate stats…
                </div>
              )}
            </div>
          )}

          <form onSubmit={handleAsk} className="flex items-center gap-2">
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Ask what is happening where it's at…"
              className="flex-1 text-xs rounded-lg border border-border/70 bg-card/80 px-3 py-2 focus:outline-none focus:ring-1 focus:ring-primary/50"
            />
            <ActionTooltip label="Send question (metadata + aggregates only)">
              <button
                type="submit"
                disabled={asking || !question.trim()}
                className="p-2 rounded-lg bg-primary text-primary-foreground hover:opacity-90 disabled:opacity-40 transition-opacity"
                aria-label="Send question"
              >
                {asking ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
              </button>
            </ActionTooltip>
          </form>
        </div>
      )}

      {/* Drag-to-resize right-edge & corner handles (hidden below lg grid) */}
      {editControls?.enabled && (
        <>
          <div
            data-resize-handle
            onPointerDown={handleStartDragResize}
            title="Drag horizontally to resize chart width (1–4 columns)"
            className="hidden lg:flex absolute top-3 bottom-3 -right-1.5 w-3 cursor-ew-resize items-center justify-center group/resize z-10"
          >
            <div className="h-10 w-1 rounded-full bg-primary/25 group-hover/resize:bg-primary group-hover/resize:h-14 transition-all" />
          </div>
          <div
            data-resize-handle
            onPointerDown={handleStartDragResize}
            title="Drag to resize chart width (1–4 columns)"
            className="hidden lg:flex absolute bottom-1.5 right-1.5 w-4 h-4 cursor-nwse-resize items-end justify-end opacity-60 hover:opacity-100 z-10"
          >
            <svg width="10" height="10" viewBox="0 0 10 10" className="text-primary">
              <path
                d="M9 1L1 9M9 5L5 9"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
          </div>
        </>
      )}
    </div>
  );
});
