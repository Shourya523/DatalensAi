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
  Treemap,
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
  SlidersHorizontal,
  Download,
  ArrowUpDown,
  Search,
  Lock,
} from "lucide-react";
import {
  askAboutChartAction,
  executeWidgetQueryAction,
  type WidgetExecutionResult,
} from "@/src/actions/dashboardAgent";
import { drillWidgetQueryAction } from "@/src/actions/dashboardPages";
import {
  buildPivotMatrix,
  supportsTemporalDrill,
  type DrillLevel,
} from "@/src/lib/intelligence/bi-analytics";
import {
  PALETTE_SWATCHES,
  type ChartLocalStats,
  type DashboardFilterSpec,
  type DashboardWidgetSpec,
  type FilterValueMap,
  type ValueFormat,
} from "@/src/lib/intelligence/dashboard-types";
import { ActionTooltip, InfoTip } from "@/src/components/ui/info-tip";
import { cn } from "@/src/lib/utils";

const CHART_PALETTE = PALETTE_SWATCHES.default;

function formatValue(
  val: unknown,
  format: ValueFormat = "number",
  decimals?: number
): string {
  const num = typeof val === "number" ? val : Number(val);
  if (!Number.isFinite(num)) return String(val ?? "—");

  if (format === "currency") {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      maximumFractionDigits: decimals ?? (Math.abs(num) >= 100 ? 0 : 2),
      notation: Math.abs(num) >= 1_000_000 ? "compact" : "standard",
    }).format(num);
  }
  if (format === "percent") {
    return `${num.toFixed(decimals ?? 1)}%`;
  }
  if (format === "compact") {
    return new Intl.NumberFormat("en-US", {
      notation: Math.abs(num) >= 10_000 ? "compact" : "standard",
      maximumFractionDigits: decimals ?? (Math.abs(num) >= 10_000 ? 1 : 0),
    }).format(num);
  }
  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits: decimals ?? (Number.isInteger(num) ? 0 : 2),
  }).format(num);
}

function downloadRowsCsv(title: string, rows: Record<string, unknown>[], visibleCols: string[]) {
  if (!rows.length || !visibleCols.length) return;
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [
    visibleCols.map(esc).join(","),
    ...rows.map((r) => visibleCols.map((c) => esc(r[c])).join(",")),
  ].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${title.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "data"}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

function CustomTreemapCell(props: {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  name?: string;
  fill?: string;
  value?: number;
  onSelect?: (name: string) => void;
}) {
  const { x = 0, y = 0, width = 0, height = 0, name, fill, value, onSelect } = props;
  if (width <= 2 || height <= 2) return <g />;
  return (
    <g>
      <rect
        x={x}
        y={y}
        width={width}
        height={height}
        fill={fill || "#10b981"}
        fillOpacity={0.86}
        stroke="rgba(15,17,23,0.85)"
        strokeWidth={2}
        rx={4}
        style={{ cursor: onSelect ? "pointer" : "default" }}
        onClick={() => name && onSelect?.(name)}
      />
      {width > 54 && height > 28 && (
        <>
          <text x={x + 8} y={y + 18} fill="#fff" fontSize={11} fontWeight={600}>
            {String(name ?? "").slice(0, Math.floor(width / 7))}
          </text>
          <text x={x + 8} y={y + 33} fill="rgba(255,255,255,0.82)" fontSize={10}>
            {formatValue(value, "compact")}
          </text>
        </>
      )}
    </g>
  );
}

function PivotMatrixWidget({
  data,
  format,
  decimals,
  colorScale,
  dataBars,
  matrixConfig,
}: {
  data: Record<string, unknown>[];
  format?: ValueFormat;
  decimals?: number;
  colorScale?: boolean;
  dataBars?: boolean;
  matrixConfig?: {
    rowKey?: string;
    colKey?: string;
    valKey?: string;
    agg?: "sum" | "avg" | "count";
    showTotals?: boolean;
  };
}) {
  const pivot = useMemo(
    () => buildPivotMatrix(data, matrixConfig),
    [data, matrixConfig]
  );
  const range = Math.max(1e-9, pivot.maxCell - pivot.minCell);
  const showTotals = matrixConfig?.showTotals ?? true;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-muted-foreground font-mono">
        <span>
          rows: {pivot.rowKey} × cols: {pivot.colKey} ({matrixConfig?.agg ?? "sum"} of {pivot.valKey})
        </span>
        <span className="tabular-nums">
          {pivot.rows.length} rows · {pivot.cols.length} cols
        </span>
      </div>
      <div className="w-full overflow-x-auto max-h-80 rounded-lg border border-border/60">
        <table className="w-full text-xs border-collapse">
          <thead className="sticky top-0 z-10 bg-muted/95 backdrop-blur-sm border-b border-border/60">
            <tr>
              <th className="sticky left-0 z-20 bg-muted px-3 py-2 text-left text-[10px] uppercase tracking-wider text-muted-foreground font-semibold whitespace-nowrap border-r border-border/50">
                {pivot.rowKey}
              </th>
              {pivot.cols.map((c) => (
                <th
                  key={c}
                  className="px-3 py-2 text-right text-[10px] uppercase tracking-wider text-muted-foreground font-semibold whitespace-nowrap"
                >
                  {c}
                </th>
              ))}
              {showTotals && (
                <th className="px-3 py-2 text-right text-[10px] uppercase tracking-wider text-primary font-semibold whitespace-nowrap border-l border-border/50">
                  Total
                </th>
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-border/40">
            {pivot.rows.map((r) => (
              <tr key={r} className="hover:bg-muted/20">
                <td className="sticky left-0 z-10 bg-card px-3 py-2 font-medium text-foreground whitespace-nowrap border-r border-border/40">
                  {r}
                </td>
                {pivot.cols.map((c) => {
                  const v = pivot.cells[r]?.[c] ?? 0;
                  const norm = Math.max(0, Math.min(1, (v - pivot.minCell) / range));
                  const bg =
                    colorScale && v > 0
                      ? `rgba(16, 185, 129, ${(0.08 + norm * 0.34).toFixed(2)})`
                      : undefined;
                  return (
                    <td
                      key={c}
                      style={{ backgroundColor: bg }}
                      className="px-3 py-2 text-right tabular-nums whitespace-nowrap relative"
                    >
                      {dataBars && v > 0 && (
                        <span
                          className="absolute inset-y-1 left-1 rounded-sm bg-emerald-500/20 pointer-events-none"
                          style={{ width: `${Math.max(4, Math.round(norm * 88))}%` }}
                        />
                      )}
                      <span className="relative z-10">
                        {v === 0 ? "—" : formatValue(v, format, decimals)}
                      </span>
                    </td>
                  );
                })}
                {showTotals && (
                  <td className="px-3 py-2 text-right font-semibold tabular-nums whitespace-nowrap border-l border-border/40 bg-muted/20">
                    {formatValue(pivot.rowTotals[r] ?? 0, format, decimals)}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
          {showTotals && (
            <tfoot className="sticky bottom-0 z-10 bg-muted/95 border-t border-border/70 font-semibold">
              <tr>
                <td className="sticky left-0 z-20 bg-muted px-3 py-2 text-[10.5px] uppercase tracking-wider text-primary border-r border-border/50">
                  Grand Total
                </td>
                {pivot.cols.map((c) => (
                  <td key={c} className="px-3 py-2 text-right tabular-nums whitespace-nowrap">
                    {formatValue(pivot.colTotals[c] ?? 0, format, decimals)}
                  </td>
                ))}
                <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap text-primary border-l border-border/50">
                  {formatValue(pivot.grandTotal, format, decimals)}
                </td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}

function AdvancedTableWidget({
  title,
  data,
  dataBars = false,
}: {
  title: string;
  data: Record<string, unknown>[];
  dataBars?: boolean;
}) {
  const allCols = useMemo(() => Object.keys(data[0] ?? {}), [data]);
  const [search, setSearch] = useState("");
  const [sortCol, setSortCol] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(10);
  const [hiddenCols, setHiddenCols] = useState<Set<string>>(() => new Set());
  const [colMenuOpen, setColMenuOpen] = useState(false);

  const visibleCols = useMemo(
    () => allCols.filter((c) => !hiddenCols.has(c)),
    [allCols, hiddenCols]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const base = q
      ? data.filter((row) =>
          visibleCols.some((c) => String(row[c] ?? "").toLowerCase().includes(q))
        )
      : data;
    if (!sortCol) return base;
    return [...base].sort((a, b) => {
      const av = a[sortCol];
      const bv = b[sortCol];
      const an = Number(av);
      const bn = Number(bv);
      const cmp =
        av !== "" && bv !== "" && Number.isFinite(an) && Number.isFinite(bn)
          ? an - bn
          : String(av ?? "").localeCompare(String(bv ?? ""));
      return sortDir === "asc" ? cmp : -cmp;
    });
  }, [data, search, sortCol, sortDir, visibleCols]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages - 1);
  const pageRows = filtered.slice(safePage * pageSize, (safePage + 1) * pageSize);

  const colMaxes = useMemo(() => {
    if (!dataBars) return {} as Record<string, number>;
    const maxMap: Record<string, number> = {};
    for (const col of visibleCols) {
      let max = 0;
      let numericCount = 0;
      for (const r of filtered) {
        const raw = r[col];
        if (raw === null || raw === undefined || raw === "") continue;
        const n = Number(raw);
        if (Number.isFinite(n)) {
          numericCount++;
          if (Math.abs(n) > max) max = Math.abs(n);
        }
      }
      if (numericCount >= Math.max(1, Math.floor(filtered.length * 0.6)) && max > 0) {
        maxMap[col] = max;
      }
    }
    return maxMap;
  }, [dataBars, filtered, visibleCols]);

  const toggleSort = (col: string) => {
    if (sortCol === col) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortCol(col);
      setSortDir("asc");
    }
  };

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="relative flex-1 min-w-[160px] max-w-xs">
          <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(0);
            }}
            placeholder="Search rows…"
            className="h-8 w-full rounded-lg border border-border/70 bg-background/80 pl-8 pr-2.5 text-xs focus:outline-none focus:ring-1 focus:ring-primary/40"
          />
        </div>
        <div className="flex items-center gap-1.5 relative">
          <span className="text-[11px] text-muted-foreground tabular-nums mr-1">
            {filtered.length} rows
          </span>
          <button
            type="button"
            onClick={() => setColMenuOpen((v) => !v)}
            className="h-8 px-2.5 rounded-lg border border-border/70 bg-background/70 text-[11px] text-muted-foreground hover:text-foreground transition-colors"
          >
            Columns ({visibleCols.length}/{allCols.length})
          </button>
          {colMenuOpen && (
            <div className="absolute right-12 top-9 z-30 w-48 rounded-xl border border-border bg-card shadow-xl p-2 space-y-1 max-h-56 overflow-y-auto">
              {allCols.map((col) => {
                const checked = !hiddenCols.has(col);
                return (
                  <label
                    key={col}
                    className="flex items-center gap-2 px-2 py-1 rounded hover:bg-secondary/60 text-[11px] cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setHiddenCols((prev) => {
                          const next = new Set(prev);
                          if (next.has(col) && visibleCols.length >= 1) next.delete(col);
                          else if (visibleCols.length > 1) next.add(col);
                          return next;
                        })
                      }
                      className="accent-emerald-500"
                    />
                    <span className="truncate font-mono">{col}</span>
                  </label>
                );
              })}
            </div>
          )}
          <button
            type="button"
            onClick={() => downloadRowsCsv(title, filtered, visibleCols)}
            className="h-8 px-2.5 rounded-lg border border-border/70 bg-background/70 text-[11px] text-muted-foreground hover:text-foreground inline-flex items-center gap-1 transition-colors"
            title="Export filtered rows to CSV"
          >
            <Download className="w-3 h-3" />
            CSV
          </button>
        </div>
      </div>

      <div className="w-full overflow-x-auto max-h-80 rounded-lg border border-border/50">
        <table className="w-full text-left text-xs border-collapse">
          <thead className="sticky top-0 bg-muted/90 backdrop-blur-sm z-10 border-b border-border/60">
            <tr>
              {visibleCols.map((col) => (
                <th
                  key={col}
                  onClick={() => toggleSort(col)}
                  className="px-3.5 py-2.5 font-medium text-muted-foreground uppercase tracking-wider text-[10px] whitespace-nowrap cursor-pointer hover:text-foreground select-none"
                >
                  <span className="inline-flex items-center gap-1">
                    {col}
                    <ArrowUpDown className={cn("w-3 h-3", sortCol === col ? "text-primary" : "opacity-40")} />
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border/40">
            {pageRows.map((row, rIdx) => (
              <tr key={rIdx} className="hover:bg-muted/30 transition-colors">
                {visibleCols.map((col) => {
                  const val = row[col];
                  const display =
                    val === null || val === undefined
                      ? "—"
                      : typeof val === "object"
                        ? JSON.stringify(val)
                        : String(val);
                  const maxVal = colMaxes[col];
                  const pct =
                    maxVal && Number.isFinite(Number(val))
                      ? Math.max(2, Math.min(100, Math.round((Math.abs(Number(val)) / maxVal) * 100)))
                      : 0;
                  return (
                    <td
                      key={col}
                      className="px-3.5 py-2 text-foreground/90 whitespace-nowrap max-w-[240px] truncate tabular-nums relative"
                      title={display}
                    >
                      {pct > 0 && (
                        <span
                          className="absolute inset-y-1 left-1 rounded-sm bg-emerald-500/18 pointer-events-none"
                          style={{ width: `calc(${pct}% - 8px)` }}
                        />
                      )}
                      <span className="relative z-10">{display}</span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {filtered.length > 10 && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
          <div className="flex items-center gap-1.5">
            <span>Rows per page:</span>
            <select
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                setPage(0);
              }}
              className="h-7 rounded-md border border-border bg-background px-1.5 text-[11px]"
            >
              {[10, 25, 50].map((n) => (
                <option key={n} value={n}>{n}</option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-2">
            <span className="tabular-nums">
              Page {safePage + 1} / {totalPages}
            </span>
            <button
              type="button"
              disabled={safePage === 0}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              className="p-1 rounded border border-border/60 disabled:opacity-35 hover:bg-secondary"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={safePage >= totalPages - 1}
              onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
              className="p-1 rounded border border-border/60 disabled:opacity-35 hover:bg-secondary"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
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
  onConfigure,
  onCrossFilter,
}: {
  connectionId: string;
  widget: DashboardWidgetSpec;
  filterValues: FilterValueMap;
  filterSpecs?: DashboardFilterSpec[];
  prefetched?: WidgetExecutionResult;
  batchLoading?: boolean;
  editControls?: ChartEditControls;
  onConfigure?: (widget: DashboardWidgetSpec) => void;
  onCrossFilter?: (widget: DashboardWidgetSpec, value: string) => void;
}) {
  const palette = PALETTE_SWATCHES[widget.appearance?.palette ?? "default"] ?? CHART_PALETTE;
  const showLegend = widget.appearance?.showLegend ?? true;
  const showGrid = widget.appearance?.showGrid ?? true;
  const decimals = widget.appearance?.decimals;
  const isLocked = Boolean(widget.appearance?.locked);
  const fmtVal = (v: unknown, f?: ValueFormat) => formatValue(v, f ?? widget.format, decimals);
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
  const isText = widget.type === "text";
  const canDrill = supportsTemporalDrill(widget.sql);
  const [drillLevel, setDrillLevel] = useState<DrillLevel>("month");
  const [drilling, setDrilling] = useState(false);

  const handleDrill = async (nextLevel: DrillLevel) => {
    setDrillLevel(nextLevel);
    setDrilling(true);
    setError(null);
    try {
      const res = await drillWidgetQueryAction(
        connectionId,
        widget,
        nextLevel,
        filterValues,
        filterSpecs
      );
      if (!res.success) {
        setError(res.error || "Drill-down failed");
      } else {
        setRows(res.rows);
        setStats(res.stats ?? null);
        if (res.appliedSql) setAppliedSql(res.appliedSql);
      }
    } finally {
      setDrilling(false);
    }
  };

  const renderVisualization = () => {
    if (isText) {
      return (
        <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/[0.04] px-4 py-3 text-sm text-foreground/90 whitespace-pre-wrap leading-relaxed">
          {widget.appearance?.textContent || widget.subtitle || "Add commentary in Configure Visualization."}
        </div>
      );
    }

    if (loading || drilling) {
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
                {fmtVal(raw)}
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

      case "hbar":
        return (
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart layout="vertical" data={data.slice(0, 12)} margin={{ top: 4, right: 18, left: 6, bottom: 8 }}>
                {showGrid && <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" horizontal={false} />}
                <XAxis
                  type="number"
                  tickFormatter={(v) => formatValue(v, "compact")}
                  tick={{ fill: "rgba(148,163,184,0.85)", fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  type="category"
                  dataKey={x}
                  tickFormatter={formatAxisLabel}
                  tick={{ fill: "rgba(148,163,184,0.85)", fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  width={96}
                />
                <RechartsTooltip
                  contentStyle={TOOLTIP_STYLE}
                  formatter={(v) => [fmtVal(v), y]}
                />
                <Bar
                  dataKey={y}
                  radius={[0, 6, 6, 0]}
                  maxBarSize={26}
                  className={onCrossFilter ? "cursor-pointer" : undefined}
                  onClick={(entry) => {
                    if (onCrossFilter && entry?.[x] != null) onCrossFilter(widget, String(entry[x]));
                  }}
                >
                  {data.slice(0, 12).map((_, idx) => (
                    <Cell key={idx} fill={palette[idx % palette.length]} fillOpacity={0.9} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        );

      case "stacked_bar":
        return (
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 16 }}>
                {showGrid && <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" vertical={false} />}
                <XAxis dataKey={x} tickFormatter={formatAxisLabel} tick={{ fill: "rgba(148,163,184,0.85)", fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={(v) => formatValue(v, "compact")} tick={{ fill: "rgba(148,163,184,0.85)", fontSize: 11 }} axisLine={false} tickLine={false} width={48} />
                <RechartsTooltip contentStyle={TOOLTIP_STYLE} formatter={(v) => [fmtVal(v), ""]} />
                {showLegend && <Legend iconSize={8} wrapperStyle={{ fontSize: "11px" }} />}
                <Bar dataKey={y} stackId="a" fill={palette[0]} radius={y2 ? [0, 0, 0, 0] : [6, 6, 0, 0]} maxBarSize={42} />
                {y2 && <Bar dataKey={y2} stackId="a" fill={palette[1]} radius={[6, 6, 0, 0]} maxBarSize={42} />}
              </BarChart>
            </ResponsiveContainer>
          </div>
        );

      case "stacked_area": {
        const g1 = `sa1-${widget.id.replace(/[^a-zA-Z0-9_-]/g, "")}`;
        const g2 = `sa2-${widget.id.replace(/[^a-zA-Z0-9_-]/g, "")}`;
        return (
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 16 }}>
                <defs>
                  <linearGradient id={g1} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor={palette[0]} stopOpacity={0.42} />
                    <stop offset="95%" stopColor={palette[0]} stopOpacity={0.05} />
                  </linearGradient>
                  <linearGradient id={g2} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor={palette[1]} stopOpacity={0.38} />
                    <stop offset="95%" stopColor={palette[1]} stopOpacity={0.05} />
                  </linearGradient>
                </defs>
                {showGrid && <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" vertical={false} />}
                <XAxis dataKey={x} tickFormatter={formatAxisLabel} tick={{ fill: "rgba(148,163,184,0.85)", fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={(v) => formatValue(v, "compact")} tick={{ fill: "rgba(148,163,184,0.85)", fontSize: 11 }} axisLine={false} tickLine={false} width={48} />
                <RechartsTooltip contentStyle={TOOLTIP_STYLE} />
                {showLegend && <Legend iconSize={8} wrapperStyle={{ fontSize: "11px" }} />}
                <Area type="monotone" dataKey={y} stackId="1" stroke={palette[0]} fill={`url(#${g1})`} strokeWidth={2} />
                {y2 && <Area type="monotone" dataKey={y2} stackId="1" stroke={palette[1]} fill={`url(#${g2})`} strokeWidth={2} />}
              </AreaChart>
            </ResponsiveContainer>
          </div>
        );
      }

      case "donut": {
        const sliced = data.slice(0, 8);
        const total = sliced.reduce((acc, r) => acc + (Number(r[y]) || 0), 0);
        return (
          <div className="h-64 w-full relative">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={sliced}
                  dataKey={y}
                  nameKey={x}
                  cx="50%"
                  cy="46%"
                  innerRadius={62}
                  outerRadius={88}
                  paddingAngle={2}
                  stroke="rgba(0,0,0,0)"
                  className={onCrossFilter ? "cursor-pointer" : undefined}
                  onClick={(entry) => {
                    if (onCrossFilter && entry?.[x] != null) onCrossFilter(widget, String(entry[x]));
                  }}
                >
                  {sliced.map((_, idx) => (
                    <Cell key={idx} fill={palette[idx % palette.length]} />
                  ))}
                </Pie>
                <RechartsTooltip contentStyle={TOOLTIP_STYLE} formatter={(v) => [fmtVal(v), y]} />
                {showLegend && (
                  <Legend verticalAlign="bottom" height={28} iconType="circle" iconSize={8} wrapperStyle={{ fontSize: "11px" }} />
                )}
              </PieChart>
            </ResponsiveContainer>
            <div className="pointer-events-none absolute inset-x-0 top-[36%] text-center">
              <p className="text-[10px] text-muted-foreground uppercase tracking-wider">Total</p>
              <p className="text-base font-semibold tabular-nums text-foreground">{fmtVal(total)}</p>
            </div>
          </div>
        );
      }

      case "funnel": {
        const items = data.slice(0, 8).map((r) => ({
          label: String(r[x] ?? "—"),
          val: Number(r[y]) || 0,
        })).sort((a, b) => b.val - a.val);
        const maxVal = Math.max(1, items[0]?.val ?? 1);
        return (
          <div className="h-64 flex flex-col justify-center gap-2 py-2 overflow-y-auto">
            {items.map((item, idx) => {
              const pct = Math.max(8, Math.round((item.val / maxVal) * 100));
              const share = Math.round((item.val / maxVal) * 100);
              return (
                <button
                  key={`${item.label}-${idx}`}
                  type="button"
                  onClick={() => onCrossFilter?.(widget, item.label)}
                  className="group/fn flex items-center gap-3 text-left w-full"
                >
                  <span className="w-28 text-[11px] text-muted-foreground truncate shrink-0">
                    {item.label}
                  </span>
                  <div className="flex-1 flex items-center justify-center">
                    <div
                      className="h-7 rounded-md flex items-center justify-center text-[11px] font-semibold text-white/95 transition-all group-hover/fn:opacity-90 tabular-nums px-2 truncate"
                      style={{
                        width: `${pct}%`,
                        backgroundColor: palette[idx % palette.length],
                      }}
                    >
                      {fmtVal(item.val)}
                    </div>
                  </div>
                  <span className="w-9 text-right text-[10.5px] font-mono text-muted-foreground tabular-nums shrink-0">
                    {share}%
                  </span>
                </button>
              );
            })}
          </div>
        );
      }

      case "gauge": {
        const raw = Number(data[0]?.[y]) || 0;
        const maxRef = Math.max(raw, stats?.max ?? raw, widget.format === "percent" ? 100 : raw * 1.25 || 100);
        const ratio = Math.max(0, Math.min(1, raw / maxRef));
        const r = 74;
        const circumference = Math.PI * r;
        const dashOffset = circumference * (1 - ratio);
        return (
          <div className="h-56 flex flex-col items-center justify-center gap-1">
            <svg viewBox="0 0 200 120" className="w-56 h-36">
              <path
                d="M 26 100 A 74 74 0 0 1 174 100"
                fill="none"
                stroke="rgba(148,163,184,0.18)"
                strokeWidth="16"
                strokeLinecap="round"
              />
              <path
                d="M 26 100 A 74 74 0 0 1 174 100"
                fill="none"
                stroke={palette[0]}
                strokeWidth="16"
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={dashOffset}
                className="transition-all duration-500"
              />
              <text x="100" y="92" textAnchor="middle" className="fill-foreground text-[22px] font-semibold">
                {fmtVal(raw)}
              </text>
              <text x="100" y="112" textAnchor="middle" className="fill-muted-foreground text-[10px]">
                {Math.round(ratio * 100)}% of {fmtVal(maxRef, "compact")}
              </text>
            </svg>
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
                <Bar
                  dataKey={y}
                  fill={palette[0]}
                  radius={[6, 6, 0, 0]}
                  maxBarSize={44}
                  className={onCrossFilter ? "cursor-pointer" : undefined}
                  onClick={(entry) => {
                    if (onCrossFilter && entry?.[x] != null) onCrossFilter(widget, String(entry[x]));
                  }}
                >
                  {data.map((_, idx) => (
                    <Cell key={idx} fill={palette[idx % palette.length]} fillOpacity={0.9} />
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

      case "treemap": {
        const tmData = data.slice(0, 18).map((r, i) => ({
          name: String(r[x] ?? `Item ${i + 1}`),
          size: Math.max(0.01, Math.abs(Number(r[y]) || 0)),
          fill: palette[i % palette.length],
        }));
        return (
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <Treemap
                data={tmData}
                dataKey="size"
                nameKey="name"
                stroke="rgba(15,17,23,0.9)"
                content={
                  <CustomTreemapCell
                    onSelect={onCrossFilter ? (name) => onCrossFilter(widget, name) : undefined}
                  />
                }
              >
                <RechartsTooltip contentStyle={TOOLTIP_STYLE} formatter={(v) => [fmtVal(v), y]} />
              </Treemap>
            </ResponsiveContainer>
          </div>
        );
      }

      case "heatmap": {
        const hm = buildPivotMatrix(data, {
          rowKey: widget.matrixConfig?.rowKey,
          colKey: widget.matrixConfig?.colKey,
          valKey: widget.matrixConfig?.valKey,
          agg: widget.matrixConfig?.agg ?? "sum",
          maxRows: 10,
          maxCols: 10,
        });
        const range = Math.max(1e-9, hm.maxCell - hm.minCell);
        return (
          <div className="overflow-x-auto max-h-64">
            <div className="inline-grid gap-1 min-w-full" style={{ gridTemplateColumns: `minmax(90px,auto) repeat(${hm.cols.length}, minmax(48px, 1fr))` }}>
              <div />
              {hm.cols.map((c) => (
                <div key={c} className="text-[9.5px] font-mono text-muted-foreground text-center truncate px-1">
                  {c}
                </div>
              ))}
              {hm.rows.map((r) => (
                <React.Fragment key={r}>
                  <div className="text-[10.5px] text-foreground/90 font-medium truncate pr-2 flex items-center">
                    {r}
                  </div>
                  {hm.cols.map((c) => {
                    const v = hm.cells[r]?.[c] ?? 0;
                    const norm = Math.max(0, Math.min(1, (v - hm.minCell) / range));
                    return (
                      <div
                        key={c}
                        title={`${r} · ${c}: ${fmtVal(v)}`}
                        onClick={() => onCrossFilter?.(widget, r)}
                        style={{
                          backgroundColor: v > 0 ? `rgba(16, 185, 129, ${(0.14 + norm * 0.78).toFixed(2)})` : "rgba(148,163,184,0.08)",
                        }}
                        className="h-8 rounded flex items-center justify-center text-[9.5px] font-mono tabular-nums text-white/95 cursor-pointer hover:ring-1 hover:ring-white/40 transition-all"
                      >
                        {v > 0 ? formatValue(v, "compact") : "—"}
                      </div>
                    );
                  })}
                </React.Fragment>
              ))}
            </div>
          </div>
        );
      }

      case "waterfall": {
        let running = 0;
        const wf = data.slice(0, 12).map((r) => {
          const val = Number(r[y]) || 0;
          const base = val >= 0 ? running : running + val;
          running += val;
          return {
            name: String(r[x] ?? ""),
            base,
            delta: Math.abs(val),
            raw: val,
            isNeg: val < 0,
          };
        });
        wf.push({ name: "Total", base: 0, delta: Math.abs(running), raw: running, isNeg: running < 0 });
        return (
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={wf} margin={{ top: 8, right: 12, left: 0, bottom: 16 }}>
                {showGrid && <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" vertical={false} />}
                <XAxis dataKey="name" tickFormatter={formatAxisLabel} tick={{ fill: "rgba(148,163,184,0.85)", fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={(v) => formatValue(v, "compact")} tick={{ fill: "rgba(148,163,184,0.85)", fontSize: 11 }} axisLine={false} tickLine={false} width={48} />
                <RechartsTooltip
                  contentStyle={TOOLTIP_STYLE}
                  formatter={(_v, name, item) =>
                    name === "base" ? [null, null] : [fmtVal(item?.payload?.raw), "Delta"]
                  }
                />
                <Bar dataKey="base" stackId="wf" fill="transparent" isAnimationActive={false} />
                <Bar dataKey="delta" stackId="wf" radius={[4, 4, 0, 0]} maxBarSize={38}>
                  {wf.map((entry, idx) => (
                    <Cell
                      key={idx}
                      fill={
                        idx === wf.length - 1
                          ? "#3b82f6"
                          : entry.isNeg
                            ? "#f43f5e"
                            : palette[1] ?? "#10b981"
                      }
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        );
      }

      case "matrix":
        return (
          <PivotMatrixWidget
            data={data}
            format={widget.format}
            decimals={decimals}
            colorScale={widget.appearance?.colorScale ?? true}
            dataBars={widget.appearance?.dataBars ?? false}
            matrixConfig={widget.matrixConfig}
          />
        );

      case "table":
        return (
          <AdvancedTableWidget
            title={widget.title}
            data={data}
            dataBars={Boolean(widget.appearance?.dataBars)}
          />
        );
    }
  };

  return (
    <div
      ref={cardRef}
      draggable={Boolean(editControls?.enabled && !isLocked && resizePreviewSpan === null)}
      onDragStart={(e) => {
        if (!editControls?.enabled || isLocked || resizePreviewSpan !== null) return;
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
              : widget.appearance?.accentBorder
                ? "border-emerald-500/40 hover:border-emerald-500/65"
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
            {isLocked && (
              <span className="inline-flex items-center text-amber-500" title="Position locked">
                <Lock className="w-3 h-3" />
              </span>
            )}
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
          {canDrill && !isText && (
            <div className="hidden sm:inline-flex items-center rounded-md border border-border/60 bg-background/70 p-0.5 mr-0.5 text-[9.5px] font-mono">
              {(["year", "quarter", "month", "day"] as const).map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  disabled={drilling}
                  onClick={() => handleDrill(lvl)}
                  title={`Drill to ${lvl}`}
                  className={cn(
                    "px-1.5 py-0.5 rounded uppercase transition-colors",
                    drillLevel === lvl
                      ? "bg-primary text-primary-foreground font-semibold"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {lvl[0]}
                </button>
              ))}
            </div>
          )}
          {onConfigure && (
            <ActionTooltip label="Configure chart type, palette, formatting, lock & SQL">
              <button
                type="button"
                onClick={() => onConfigure(widget)}
                className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary/80 transition-colors"
                aria-label="Configure visualization"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
              </button>
            </ActionTooltip>
          )}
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
