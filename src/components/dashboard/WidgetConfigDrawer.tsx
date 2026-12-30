"use client";

import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  X,
  SlidersHorizontal,
  Loader2,
  Lock,
  Unlock,
  Check,
  Code2,
  Palette,
  LayoutTemplate,
} from "lucide-react";
import {
  PALETTE_SWATCHES,
  type ChartType,
  type DashboardWidgetSpec,
  type ValueFormat,
  type WidgetAppearance,
  type WidgetPalette,
} from "@/src/lib/intelligence/dashboard-types";
import { Button } from "@/src/components/ui/button";
import { Input } from "@/src/components/ui/input";
import { cn } from "@/src/lib/utils";

const CHART_TYPE_OPTIONS: Array<{ id: ChartType; label: string }> = [
  { id: "kpi", label: "KPI" },
  { id: "bar", label: "Bar" },
  { id: "hbar", label: "H-Bar" },
  { id: "stacked_bar", label: "Stacked Bar" },
  { id: "line", label: "Line" },
  { id: "area", label: "Area" },
  { id: "stacked_area", label: "Stacked Area" },
  { id: "pie", label: "Pie" },
  { id: "donut", label: "Donut" },
  { id: "scatter", label: "Scatter" },
  { id: "radar", label: "Radar" },
  { id: "composed", label: "Composed" },
  { id: "funnel", label: "Funnel" },
  { id: "gauge", label: "Gauge" },
  { id: "treemap", label: "Treemap" },
  { id: "heatmap", label: "Heatmap" },
  { id: "waterfall", label: "Waterfall" },
  { id: "matrix", label: "Pivot Matrix" },
  { id: "table", label: "Table" },
  { id: "text", label: "Text Block" },
];

const PALETTE_OPTIONS: WidgetPalette[] = ["default", "emerald", "ocean", "violet", "amber", "mono"];
const FORMAT_OPTIONS: ValueFormat[] = ["number", "currency", "percent", "compact"];

export type WidgetConfigPatch = {
  type?: ChartType;
  title?: string;
  subtitle?: string;
  span?: 1 | 2 | 3 | 4;
  format?: ValueFormat;
  sql?: string;
  xKey?: string;
  yKey?: string;
  yKey2?: string;
  appearance?: WidgetAppearance;
};

export function WidgetConfigDrawer({
  widget,
  saving,
  error,
  onClose,
  onSave,
}: {
  widget: DashboardWidgetSpec | null;
  saving?: boolean;
  error?: string | null;
  onClose: () => void;
  onSave: (widgetId: string, patch: WidgetConfigPatch) => void | Promise<void>;
}) {
  const [title, setTitle] = useState("");
  const [subtitle, setSubtitle] = useState("");
  const [type, setType] = useState<ChartType>("bar");
  const [span, setSpan] = useState<1 | 2 | 3 | 4>(2);
  const [format, setFormat] = useState<ValueFormat>("number");
  const [sql, setSql] = useState("");
  const [xKey, setXKey] = useState("");
  const [yKey, setYKey] = useState("");
  const [yKey2, setYKey2] = useState("");
  const [palette, setPalette] = useState<WidgetPalette>("default");
  const [showLegend, setShowLegend] = useState(true);
  const [showGrid, setShowGrid] = useState(true);
  const [decimals, setDecimals] = useState<number>(1);
  const [locked, setLocked] = useState(false);
  const [accentBorder, setAccentBorder] = useState(false);
  const [dataBars, setDataBars] = useState(false);
  const [colorScale, setColorScale] = useState(true);
  const [textContent, setTextContent] = useState("");
  const [tab, setTab] = useState<"visual" | "appearance" | "data">("visual");

  useEffect(() => {
    if (!widget) return;
    setTitle(widget.title);
    setSubtitle(widget.subtitle ?? "");
    setType(widget.type);
    setSpan(widget.span);
    setFormat(widget.format ?? "number");
    setSql(widget.sql);
    setXKey(widget.xKey ?? "");
    setYKey(widget.yKey ?? "");
    setYKey2(widget.yKey2 ?? "");
    setPalette(widget.appearance?.palette ?? "default");
    setShowLegend(widget.appearance?.showLegend ?? true);
    setShowGrid(widget.appearance?.showGrid ?? true);
    setDecimals(widget.appearance?.decimals ?? 1);
    setLocked(widget.appearance?.locked ?? false);
    setAccentBorder(widget.appearance?.accentBorder ?? false);
    setDataBars(widget.appearance?.dataBars ?? false);
    setColorScale(widget.appearance?.colorScale ?? true);
    setTextContent(widget.appearance?.textContent ?? "");
    setTab("visual");
  }, [widget]);

  useEffect(() => {
    if (!widget) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [widget, onClose]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!widget || !title.trim() || !sql.trim()) return;
    onSave(widget.id, {
      title: title.trim(),
      subtitle: subtitle.trim(),
      type,
      span,
      format,
      sql: sql.trim(),
      xKey: xKey.trim(),
      yKey: yKey.trim(),
      yKey2: yKey2.trim(),
      appearance: {
        palette,
        showLegend,
        showGrid,
        decimals,
        locked,
        accentBorder,
        dataBars,
        colorScale,
        textContent,
      },
    });
  };

  return (
    <AnimatePresence>
      {widget && (
        <>
          <motion.div
            key="cfg-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 z-[60] bg-black/45 backdrop-blur-[2px]"
          />
          <motion.aside
            key="cfg-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Configure Visualization"
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ type: "spring", stiffness: 360, damping: 34 }}
            className="fixed inset-y-0 right-0 z-[70] w-full max-w-md border-l border-border bg-card shadow-2xl flex flex-col"
          >
            <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-primary/12 border border-primary/25 flex items-center justify-center shrink-0">
                  <SlidersHorizontal className="w-4 h-4 text-primary" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold truncate">Configure Visualization</h2>
                  <p className="text-[11px] text-muted-foreground font-mono truncate">{widget.id}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
                aria-label="Close configuration panel"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Panel tabs */}
            <div className="grid grid-cols-3 border-b border-border bg-muted/20 text-xs">
              {(
                [
                  { id: "visual", label: "Visual", icon: LayoutTemplate },
                  { id: "appearance", label: "Style", icon: Palette },
                  { id: "data", label: "Data & SQL", icon: Code2 },
                ] as const
              ).map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTab(id)}
                  className={cn(
                    "py-2.5 inline-flex items-center justify-center gap-1.5 border-b-2 transition-colors font-medium",
                    tab === id
                      ? "border-primary text-primary bg-background/60"
                      : "border-transparent text-muted-foreground hover:text-foreground"
                  )}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {label}
                </button>
              ))}
            </div>

            {/* Live Preview Strip */}
            <div className="border-b border-border bg-muted/10 px-5 py-2.5 flex items-center justify-between gap-3 text-[11px]">
              <div className="min-w-0">
                <p className="font-semibold text-foreground truncate">{title || "Untitled Widget"}</p>
                <p className="text-[10px] text-muted-foreground font-mono">
                  {type.replace("_", " ")} · {span}/4 cols · {format} ({decimals}d)
                </p>
              </div>
              <div className="flex items-center gap-0.5 shrink-0">
                {PALETTE_SWATCHES[palette].slice(0, 5).map((hex) => (
                  <span key={hex} className="w-3 h-3 rounded-sm" style={{ backgroundColor: hex }} />
                ))}
              </div>
            </div>

            <form onSubmit={handleSubmit} className="flex-1 flex flex-col min-h-0">
              <div className="flex-1 overflow-y-auto p-5 space-y-5">
                {error && (
                  <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
                    {error}
                  </div>
                )}

                {tab === "visual" && (
                  <>
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-foreground">Chart Title</label>
                      <Input
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        className="h-9 text-xs"
                        required
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-foreground">Subtitle</label>
                      <Input
                        value={subtitle}
                        onChange={(e) => setSubtitle(e.target.value)}
                        placeholder="Short description or metric unit…"
                        className="h-9 text-xs"
                      />
                    </div>

                    <div className="space-y-2">
                      <label className="text-xs font-medium text-foreground">Visualization Type (20)</label>
                      <div className="grid grid-cols-3 gap-1.5">
                        {CHART_TYPE_OPTIONS.map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setType(opt.id)}
                            className={cn(
                              "px-2.5 py-2 rounded-lg border text-[11px] font-medium transition-colors",
                              type === opt.id
                                ? "bg-primary/15 border-primary text-primary"
                                : "border-border/70 bg-background/50 text-muted-foreground hover:text-foreground hover:border-border"
                            )}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-2">
                      <label className="text-xs font-medium text-foreground">Grid Width (out of 4 columns)</label>
                      <div className="grid grid-cols-4 gap-1.5">
                        {([1, 2, 3, 4] as const).map((sp) => (
                          <button
                            key={sp}
                            type="button"
                            onClick={() => setSpan(sp)}
                            className={cn(
                              "py-2 rounded-lg border text-xs font-medium tabular-nums transition-colors",
                              span === sp
                                ? "bg-primary text-primary-foreground border-primary"
                                : "border-border/70 bg-background/50 text-muted-foreground hover:text-foreground"
                            )}
                          >
                            {sp} col{sp > 1 ? "s" : ""}
                          </button>
                        ))}
                      </div>
                    </div>

                    {type === "text" && (
                      <div className="space-y-1.5">
                        <label className="text-xs font-medium text-foreground">Text / Callout Content</label>
                        <textarea
                          value={textContent}
                          onChange={(e) => setTextContent(e.target.value)}
                          rows={4}
                          placeholder="Add commentary, KPI definitions, or executive takeaways…"
                          className="w-full rounded-xl border border-border bg-background/90 p-3 text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-primary/30"
                        />
                      </div>
                    )}

                    <div className="flex items-center justify-between rounded-xl border border-border/70 bg-background/50 px-3.5 py-3">
                      <div className="flex items-center gap-2 text-xs">
                        {locked ? <Lock className="w-3.5 h-3.5 text-amber-500" /> : <Unlock className="w-3.5 h-3.5 text-muted-foreground" />}
                        <div>
                          <p className="font-medium text-foreground">Lock Position</p>
                          <p className="text-[11px] text-muted-foreground">Prevent accidental dragging in Edit Mode</p>
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={locked}
                        onChange={(e) => setLocked(e.target.checked)}
                        className="accent-emerald-500 h-4 w-4"
                      />
                    </div>
                  </>
                )}

                {tab === "appearance" && (
                  <>
                    <div className="space-y-2">
                      <label className="text-xs font-medium text-foreground">Color Palette</label>
                      <div className="grid grid-cols-2 gap-2">
                        {PALETTE_OPTIONS.map((p) => (
                          <button
                            key={p}
                            type="button"
                            onClick={() => setPalette(p)}
                            className={cn(
                              "flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-xs capitalize transition-colors",
                              palette === p
                                ? "border-primary bg-primary/10 text-foreground font-medium"
                                : "border-border/70 bg-background/50 text-muted-foreground hover:text-foreground"
                            )}
                          >
                            <span>{p}</span>
                            <span className="flex items-center gap-0.5">
                              {PALETTE_SWATCHES[p].slice(0, 4).map((hex) => (
                                <span
                                  key={hex}
                                  className="w-2.5 h-2.5 rounded-full"
                                  style={{ backgroundColor: hex }}
                                />
                              ))}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-2">
                      <label className="text-xs font-medium text-foreground">Number Format</label>
                      <div className="grid grid-cols-4 gap-1.5">
                        {FORMAT_OPTIONS.map((f) => (
                          <button
                            key={f}
                            type="button"
                            onClick={() => setFormat(f)}
                            className={cn(
                              "py-2 rounded-lg border text-[11px] capitalize font-medium transition-colors",
                              format === f
                                ? "bg-primary/15 border-primary text-primary"
                                : "border-border/70 bg-background/50 text-muted-foreground hover:text-foreground"
                            )}
                          >
                            {f}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-foreground">Decimal Precision ({decimals})</label>
                      <input
                        type="range"
                        min={0}
                        max={4}
                        step={1}
                        value={decimals}
                        onChange={(e) => setDecimals(Number(e.target.value))}
                        className="w-full accent-emerald-500"
                      />
                    </div>

                    <div className="space-y-2.5">
                      {[
                        { label: "Show legend", checked: showLegend, set: setShowLegend },
                        { label: "Show gridlines", checked: showGrid, set: setShowGrid },
                        { label: "Emerald accent border", checked: accentBorder, set: setAccentBorder },
                        { label: "Inline data bars (tables/matrix)", checked: dataBars, set: setDataBars },
                        { label: "Color scale (matrix/heatmap)", checked: colorScale, set: setColorScale },
                      ].map((row) => (
                        <label
                          key={row.label}
                          className="flex items-center justify-between rounded-xl border border-border/70 bg-background/50 px-3.5 py-2.5 text-xs cursor-pointer"
                        >
                          <span className="font-medium text-foreground">{row.label}</span>
                          <input
                            type="checkbox"
                            checked={row.checked}
                            onChange={(e) => row.set(e.target.checked)}
                            className="accent-emerald-500 h-4 w-4"
                          />
                        </label>
                      ))}
                    </div>
                  </>
                )}

                {tab === "data" && (
                  <>
                    <div className="grid grid-cols-3 gap-2">
                      <div className="space-y-1">
                        <label className="text-[11px] font-medium text-muted-foreground">xKey</label>
                        <Input value={xKey} onChange={(e) => setXKey(e.target.value)} className="h-8 text-xs font-mono" />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[11px] font-medium text-muted-foreground">yKey</label>
                        <Input value={yKey} onChange={(e) => setYKey(e.target.value)} className="h-8 text-xs font-mono" />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[11px] font-medium text-muted-foreground">yKey2</label>
                        <Input value={yKey2} onChange={(e) => setYKey2(e.target.value)} className="h-8 text-xs font-mono" placeholder="optional" />
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-foreground">Read-Only SQL Blueprint</label>
                      <textarea
                        value={sql}
                        onChange={(e) => setSql(e.target.value)}
                        rows={8}
                        className="w-full rounded-xl border border-border bg-background/90 p-3 font-mono text-[11px] leading-relaxed focus:outline-none focus:ring-2 focus:ring-primary/30"
                      />
                      <p className="text-[11px] text-muted-foreground">
                        Validated server-side before saving. Mutations and multi-statements are always rejected.
                      </p>
                    </div>
                  </>
                )}
              </div>

              <div className="border-t border-border px-5 py-3.5 flex items-center justify-end gap-2 bg-muted/15">
                <Button type="button" variant="outline" size="sm" onClick={onClose} className="h-9 text-xs">
                  Cancel
                </Button>
                <Button type="submit" size="sm" disabled={saving || !title.trim() || !sql.trim()} className="h-9 text-xs gap-1.5">
                  {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                  Save Changes
                </Button>
              </div>
            </form>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}
