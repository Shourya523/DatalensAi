"use client";

import { useMemo, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useRouter } from "next/navigation";
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  BarChart3,
  Check,
  CheckCircle2,
  ChevronRight,
  Gauge,
  LayoutGrid,
  LineChart,
  Loader2,
  PieChart,
  Radar,
  ScatterChart,
  ShieldCheck,
  Sparkles,
  Table2,
  TrendingUp,
} from "lucide-react";
import { toast } from "sonner";
import { estimateStage2Usage } from "@/src/lib/credits/estimate";
import {
  interpretDashboardGoalAction,
  saveAndGenerateTailoredDashboardAction,
} from "@/src/actions/dashboardIntent";
import {
  syncDepartmentRbacWithAudience,
  type ContextualIntentSuggestions,
  type DashboardIntentConfig,
  type DepartmentAccessRule,
  type SchemaExplorerSummary,
} from "@/src/lib/intelligence/dashboard-intent";
import { TableCombinationBuilder } from "./TableCombinationBuilder";
import {
  OnboardingProgressCard,
  type OnboardingProgressState,
} from "./OnboardingProgressCard";
import { Button } from "@/src/components/ui/button";
import { Input } from "@/src/components/ui/input";
import { cn } from "@/src/lib/utils";

const OBJECTIVE_OPTIONS = [
  "Overall business performance",
  "Revenue and profitability analysis",
  "Sales performance",
  "Customer behaviour and segmentation",
  "Inventory and supply chain monitoring",
  "Operational efficiency",
  "Employee and departmental performance",
  "Trend analysis and forecasting",
  "Anomaly detection",
];

const AUDIENCE_OPTIONS = [
  "Business owner / Founder",
  "CEO / Executive management",
  "Finance team",
  "Sales and marketing team",
  "Operations team",
  "Data analysts",
  "Department managers",
  "General employees",
];

const VIZ_OPTIONS = [
  { id: "kpi", label: "KPI cards", icon: Gauge },
  { id: "bar", label: "Bar charts", icon: BarChart3 },
  { id: "line", label: "Line charts", icon: LineChart },
  { id: "area", label: "Area charts", icon: TrendingUp },
  { id: "pie", label: "Pie & donut", icon: PieChart },
  { id: "scatter", label: "Scatter plots", icon: ScatterChart },
  { id: "radar", label: "Radar", icon: Radar },
  { id: "composed", label: "Bar + Line", icon: Activity },
  { id: "table", label: "Data tables", icon: Table2 },
];

const CALC_OPTIONS = [
  "Sum & totals",
  "Average",
  "Median",
  "Minimum & maximum",
  "Count & distinct count",
  "Growth rates",
  "Percentage change",
  "Ratios & margins",
  "Rankings",
  "Variance analysis",
  "Moving averages",
  "Percentiles",
];

const ANALYSIS_OPTIONS = [
  "Trend analysis",
  "Comparative analysis",
  "Anomaly detection",
  "Forecasting",
  "Correlation analysis",
  "Performance rankings",
  "Actionable recommendations",
];

const STEP_SECTIONS = [
  { id: "objectives", label: "Objectives", short: "A" },
  { id: "combine", label: "Tables & Joins", short: "B" },
  { id: "audience", label: "Audience", short: "C" },
  { id: "visuals", label: "Visualizations", short: "D" },
  { id: "metrics", label: "Metrics", short: "E" },
  { id: "analytics", label: "Dimensions & Time", short: "F" },
  { id: "final", label: "Preferences", short: "G" },
] as const;

type StepId = (typeof STEP_SECTIONS)[number]["id"];

function toggleItem(list: string[], item: string): string[] {
  return list.includes(item) ? list.filter((x) => x !== item) : [...list, item];
}

type LayoutVariant = "executive" | "balanced" | "analytical";
type DetailVariant = "executive" | "balanced" | "detailed";

const DETAIL_OPTIONS: Array<{
  id: DetailVariant;
  title: string;
  desc: string;
  badge: string;
}> = [
  {
    id: "executive",
    title: "Executive overview",
    desc: "High-level KPIs & headline trends",
    badge: "Concise",
  },
  {
    id: "balanced",
    title: "Balanced analytics",
    desc: "KPIs + core breakdowns & trends",
    badge: "Standard",
  },
  {
    id: "detailed",
    title: "Detailed workspace",
    desc: "Deep comparisons & granular tables",
    badge: "Granular",
  },
];

const LAYOUT_OPTIONS: Array<{
  id: LayoutVariant;
  title: string;
  desc: string;
  badge: string;
}> = [
  {
    id: "executive",
    title: "Executive layout",
    desc: "Clean headline KPIs, trend curves & executive brief",
    badge: "4–6 high-level tiles",
  },
  {
    id: "balanced",
    title: "Balanced layout",
    desc: "KPI strip, interactive charts, breakdowns & filters",
    badge: "8–10 mixed charts",
  },
  {
    id: "analytical",
    title: "Analytical layout",
    desc: "Deep distributions, correlations & drill-down tables",
    badge: "12+ multi-chart view",
  },
];

function LayoutPreviewScreen({ layout }: { layout: LayoutVariant | DetailVariant }) {
  const normalized: LayoutVariant = layout === "detailed" ? "analytical" : layout;
  return (
    <div className="w-full rounded-xl border border-border/80 dark:border-white/[0.12] bg-background/95 dark:bg-zinc-950/95 p-3 shadow-2xl space-y-2.5 text-[10px]">
      {/* Mini window header */}
      <div className="flex items-center justify-between border-b border-border/50 pb-1.5">
        <div className="flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-rose-400/70" />
          <span className="w-2 h-2 rounded-full bg-amber-400/70" />
          <span className="w-2 h-2 rounded-full bg-emerald-400/80" />
          <span className="ml-1 font-semibold capitalize text-foreground">
            {layout === "detailed" ? "Detailed Workspace" : `${normalized} Dashboard`} Example
          </span>
        </div>
        <span className="px-1.5 py-0.5 rounded bg-primary/15 text-primary font-mono text-[9px]">
          {normalized === "executive" ? "Summary" : normalized === "balanced" ? "Standard" : "Deep Dive"}
        </span>
      </div>

      {/* Mini Filter bar (Balanced & Analytical) */}
      {normalized !== "executive" && (
        <div className="flex items-center gap-1.5">
          <div className="h-3.5 w-16 rounded bg-secondary/80 border border-border/50" />
          <div className="h-3.5 w-20 rounded bg-secondary/80 border border-border/50" />
          <div className="h-3.5 flex-1 rounded bg-secondary/40" />
        </div>
      )}

      {/* KPI Strip */}
      <div className={cn("grid gap-1.5", normalized === "executive" ? "grid-cols-3" : "grid-cols-4")}>
        {Array.from({ length: normalized === "executive" ? 3 : 4 }).map((_, i) => (
          <div
            key={i}
            className="rounded-lg border border-border/60 bg-card/80 p-1.5 space-y-1"
          >
            <div className="h-1.5 w-8 rounded bg-muted-foreground/30" />
            <div className="h-2.5 w-10 rounded bg-primary/40" />
            <div className="h-1 w-6 rounded bg-emerald-500/50" />
          </div>
        ))}
      </div>

      {/* Layout-specific Chart Grid */}
      {normalized === "executive" && (
        <div className="grid grid-cols-3 gap-1.5">
          <div className="col-span-2 rounded-lg border border-border/60 bg-card/70 p-2 flex flex-col justify-between h-24">
            <div className="h-1.5 w-16 rounded bg-muted-foreground/30" />
            <svg viewBox="0 0 120 42" className="w-full h-14 overflow-visible">
              <defs>
                <linearGradient id="execGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="rgb(16,185,129)" stopOpacity="0.35" />
                  <stop offset="100%" stopColor="rgb(16,185,129)" stopOpacity="0" />
                </linearGradient>
              </defs>
              <path
                d="M0 36 L20 28 L42 30 L64 18 L86 21 L108 10 L120 6 L120 42 L0 42 Z"
                fill="url(#execGrad)"
              />
              <path
                d="M0 36 L20 28 L42 30 L64 18 L86 21 L108 10 L120 6"
                fill="none"
                stroke="rgb(16,185,129)"
                strokeWidth="2"
              />
            </svg>
          </div>
          <div className="rounded-lg border border-border/60 bg-primary/5 p-2 space-y-1.5 h-24">
            <div className="h-1.5 w-12 rounded bg-primary/60" />
            <div className="h-1.5 w-full rounded bg-muted-foreground/25" />
            <div className="h-1.5 w-5/6 rounded bg-muted-foreground/25" />
            <div className="h-1.5 w-4/5 rounded bg-muted-foreground/25" />
            <div className="h-1.5 w-3/4 rounded bg-emerald-500/35" />
          </div>
        </div>
      )}

      {normalized === "balanced" && (
        <div className="grid grid-cols-2 gap-1.5">
          {/* Bar Chart */}
          <div className="rounded-lg border border-border/60 bg-card/70 p-2 h-20 flex flex-col justify-between">
            <div className="h-1.5 w-14 rounded bg-muted-foreground/30" />
            <div className="flex items-end gap-1.5 h-11 pt-1">
              {[45, 80, 62, 95, 70, 52].map((h, i) => (
                <div
                  key={i}
                  className="flex-1 rounded-t bg-primary/65"
                  style={{ height: `${h}%` }}
                />
              ))}
            </div>
          </div>
          {/* Donut + Trend */}
          <div className="rounded-lg border border-border/60 bg-card/70 p-2 h-20 flex items-center gap-2">
            <div className="w-11 h-11 rounded-full border-[5px] border-primary/70 border-t-emerald-400 border-r-sky-400 shrink-0" />
            <div className="flex-1 space-y-1.5">
              <div className="h-1.5 w-full rounded bg-primary/40" />
              <div className="h-1.5 w-4/5 rounded bg-sky-400/50" />
              <div className="h-1.5 w-3/5 rounded bg-emerald-400/50" />
            </div>
          </div>
        </div>
      )}

      {normalized === "analytical" && (
        <div className="space-y-1.5">
          <div className="grid grid-cols-3 gap-1.5">
            <div className="rounded-lg border border-border/60 bg-card/70 p-1.5 h-14 flex items-end gap-1">
              {[35, 70, 55, 90, 60, 82, 48].map((h, i) => (
                <div key={i} className="flex-1 rounded-t bg-primary/70" style={{ height: `${h}%` }} />
              ))}
            </div>
            <div className="rounded-lg border border-border/60 bg-card/70 p-1.5 h-14 relative overflow-hidden">
              {[
                [14, 70],
                [28, 45],
                [42, 60],
                [56, 25],
                [72, 35],
                [85, 20],
              ].map(([x, y], i) => (
                <span
                  key={i}
                  className="absolute w-1.5 h-1.5 rounded-full bg-sky-400"
                  style={{ left: `${x}%`, top: `${y}%` }}
                />
              ))}
            </div>
            <div className="rounded-lg border border-border/60 bg-card/70 p-1.5 h-14 flex flex-col justify-center gap-1">
              <div className="h-1.5 w-full rounded bg-emerald-500/50" />
              <div className="h-1.5 w-4/5 rounded bg-primary/45" />
              <div className="h-1.5 w-2/3 rounded bg-amber-400/50" />
            </div>
          </div>
          {/* Mini Data Table Matrix */}
          <div className="rounded-lg border border-border/60 bg-card/60 p-1.5 space-y-1">
            {[0, 1, 2].map((r) => (
              <div key={r} className="grid grid-cols-4 gap-1">
                <div className="h-1.5 rounded bg-muted-foreground/25" />
                <div className="h-1.5 rounded bg-muted-foreground/20" />
                <div className="h-1.5 rounded bg-primary/35" />
                <div className="h-1.5 rounded bg-emerald-500/35" />
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function DashboardIntentPanel({
  connectionId,
  connectionName,
  dialect,
  environment,
  schemaContext,
  suggestions,
  initialConfig,
}: {
  connectionId: string;
  connectionName: string;
  dialect: string;
  environment: string;
  schemaContext: SchemaExplorerSummary;
  suggestions: ContextualIntentSuggestions;
  initialConfig: DashboardIntentConfig;
}) {
  const router = useRouter();
  const [config, setConfig] = useState<DashboardIntentConfig>(initialConfig);
  const [activeStep, setActiveStep] = useState<StepId>("objectives");
  const [hoveredLayout, setHoveredLayout] = useState<LayoutVariant | null>(null);
  const [hoveredDetail, setHoveredDetail] = useState<DetailVariant | null>(null);
  const [interpreting, setInterpreting] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [buildProgress, setBuildProgress] = useState<OnboardingProgressState | null>(null);
  const [error, setError] = useState<string | null>(null);

  const stepIdx = STEP_SECTIONS.findIndex((s) => s.id === activeStep);
  const prevStep = stepIdx > 0 ? STEP_SECTIONS[stepIdx - 1] : null;
  const nextStep = stepIdx < STEP_SECTIONS.length - 1 ? STEP_SECTIONS[stepIdx + 1] : null;

  const handleInterpretGoal = async () => {
    if (!config.plainEnglishGoal.trim()) return;
    setInterpreting(true);
    setError(null);
    const res = await interpretDashboardGoalAction(connectionId, config.plainEnglishGoal);
    setInterpreting(false);
    if (!res.success || !res.interpretation) {
      toast.error(res.error || "Could not interpret description.");
      return;
    }
    const interp = res.interpretation;
    setConfig((prev) => ({
      ...prev,
      extractedInterpretation: interp,
      objectives: Array.from(new Set([...prev.objectives, ...interp.suggestedObjectives])),
      dimensions: Array.from(new Set([...prev.dimensions, ...interp.suggestedDimensions])),
      visualizationTypes:
        interp.suggestedVisualizations.length > 0
          ? Array.from(new Set([...prev.visualizationTypes, ...interp.suggestedVisualizations]))
          : prev.visualizationTypes,
    }));
    toast.success("Extracted goals, KPIs & dimensions from your description.");
  };

  const handleSubmit = async (useDefaults = false) => {
    setGenerating(true);
    setError(null);
    const startedAt = Date.now();
    const stages = [
      { p: 20, label: "Saving analytics intent", detail: "Storing objectives, target tables & layout preferences…" },
      { p: 48, label: "Synthesizing SQL widgets", detail: "Designing verified charts, KPIs, and relationships…" },
      { p: 76, label: "Validating chart queries", detail: "Running safe read-only SQL against your data source…" },
      { p: 92, label: "Finalizing dashboard", detail: "Compiling summaries, filters, and layout…" },
    ];
    setBuildProgress({
      step: 1,
      totalSteps: 4,
      percent: stages[0].p,
      label: stages[0].label,
      detail: stages[0].detail,
      elapsedSec: 0,
    });
    const timer = setInterval(() => {
      const elapsedSec = Math.floor((Date.now() - startedAt) / 1000);
      const stageIdx = elapsedSec < 3 ? 0 : elapsedSec < 7 ? 1 : elapsedSec < 12 ? 2 : 3;
      const st = stages[stageIdx];
      setBuildProgress({
        step: stageIdx + 1,
        totalSteps: 4,
        percent: Math.min(95, st.p + Math.min(8, elapsedSec)),
        label: st.label,
        detail: st.detail,
        elapsedSec,
      });
    }, 800);

    const payload = useDefaults ? suggestions.defaultConfig : config;
    try {
      const res = await saveAndGenerateTailoredDashboardAction(connectionId, payload);
      clearInterval(timer);
      if (!res.success) {
        setBuildProgress(null);
        setError(res.error || "Dashboard generation failed.");
        setGenerating(false);
        return;
      }
      setBuildProgress({
        step: 4,
        totalSteps: 4,
        percent: 100,
        label: "Dashboard Ready",
        detail: "Redirecting to your generated dashboard…",
        elapsedSec: Math.floor((Date.now() - startedAt) / 1000),
      });
      try {
        localStorage.setItem("last_connection_id", connectionId);
        window.dispatchEvent(new CustomEvent("datalens:connections-updated"));
      } catch {
        // ignore
      }
      if (res.offlineOnly) {
        toast.success("Preferences saved! Opening Intelligence Workspace.");
        router.push(`/dashboard/intelligence/${encodeURIComponent(connectionId)}`);
      } else {
        toast.success(`Tailored dashboard built with ${res.widgetCount ?? "multiple"} insights!`);
        router.push("/dashboard");
      }
    } catch (err: unknown) {
      clearInterval(timer);
      setBuildProgress(null);
      setError(err instanceof Error ? err.message : "Generation failed.");
      setGenerating(false);
    }
  };

  const targetCountLabel =
    config.chartCountPreset === "compact"
      ? "4–6 charts"
      : config.chartCountPreset === "standard"
        ? "7–10 charts"
        : config.chartCountPreset === "detailed"
          ? "11–15 charts"
          : `${config.customChartCount} charts`;

  const numericTargetCharts =
    config.chartCountPreset === "compact"
      ? 5
      : config.chartCountPreset === "standard"
        ? 8
        : config.chartCountPreset === "detailed"
          ? 13
          : config.customChartCount;

  const stage2Usage = useMemo(
    () =>
      estimateStage2Usage({
        chartCount: numericTargetCharts,
        preferredTablesCount: config.preferredTables.length,
        tableCombinationsCount: config.tableCombinations.length,
        includeSummaries: config.includeAiSummaries,
        includeRecommendations: config.includeRecommendations,
        requirementsChars: config.plainEnglishGoal.length,
        detailLevel: config.detailLevel,
      }),
    [config, numericTargetCharts]
  );

  return (
    <>
      {/* Signature emerald ambient blurred gradients + fine fractal noise */}
      <div className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-background dark:bg-[#0c0e0d]">
        <div className="absolute -top-40 -left-32 h-[540px] w-[540px] rounded-full bg-emerald-500/[0.13] dark:bg-emerald-500/[0.14] blur-[140px]" />
        <div className="absolute top-[30%] -right-40 h-[500px] w-[500px] rounded-full bg-primary/[0.09] dark:bg-emerald-400/[0.09] blur-[150px]" />
        <div className="absolute -bottom-48 left-[25%] h-[460px] w-[620px] rounded-full bg-teal-500/[0.07] dark:bg-emerald-600/[0.09] blur-[150px]" />
        <div className="datalens-noise-overlay absolute inset-0 opacity-[0.03] dark:opacity-[0.048] mix-blend-overlay" />
      </div>

      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
        className="relative w-full space-y-6 pb-28"
      >
        {/* 4-Step Onboarding Rail */}
        <div className="flex flex-wrap items-center justify-between gap-4 px-1">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 text-muted-foreground">
              <CheckCircle2 className="w-3.5 h-3.5 text-primary" /> 1. Connect
            </span>
            <ChevronRight className="w-3.5 h-3.5 text-muted-foreground/40" />
            <span className="inline-flex items-center gap-1.5 text-muted-foreground">
              <CheckCircle2 className="w-3.5 h-3.5 text-primary" /> 2. Review &amp; Enrich
            </span>
            <ChevronRight className="w-3.5 h-3.5 text-muted-foreground/40" />
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-primary/12 text-primary border border-primary/25 font-medium">
              <span className="w-1.5 h-1.5 rounded-full bg-primary" />
              3. Dashboard Intent
            </span>
            <ChevronRight className="w-3.5 h-3.5 text-muted-foreground/40" />
            <span className="text-muted-foreground/70">4. Generate</span>
          </div>
          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1 rounded-full bg-zinc-200/70 dark:bg-zinc-800/70 text-muted-foreground border border-border/60 dark:border-white/[0.08]">
            <ShieldCheck className="w-3 h-3 text-primary" />
            {dialect.toUpperCase()} · {environment}
          </span>
        </div>

        {/* Header */}
        <div className="rounded-2xl border border-border/70 dark:border-white/[0.08] bg-card/80 dark:bg-zinc-900/60 backdrop-blur-xl p-5 sm:p-6 shadow-[0_8px_40px_-20px_rgba(0,0,0,0.45)] flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="space-y-1">
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-primary">
              Stage 2 · Analytics Consultation
            </p>
            <h1 className="text-2xl font-semibold tracking-tight">
              Configure your dashboard for {connectionName}
            </h1>
            <p className="text-xs sm:text-[13px] text-muted-foreground max-w-2xl">
              Tell DataLens what you want to learn. We combine your approved Stage 1 schema understanding with these preferences before generating a single chart.
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            disabled={generating}
            onClick={() => handleSubmit(true)}
            className="h-9 rounded-lg text-xs shrink-0 bg-background/60 dark:bg-zinc-800/60"
          >
            Skip &amp; Use AI Defaults
          </Button>
        </div>

        {/* Horizontal Step Pills */}
        <div className="flex flex-wrap gap-1.5">
          {STEP_SECTIONS.map((s) => {
            const active = s.id === activeStep;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => setActiveStep(s.id)}
                className={cn(
                  "inline-flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors",
                  active
                    ? "bg-primary/12 border-primary/30 text-foreground"
                    : "border-transparent bg-card/40 dark:bg-zinc-900/40 text-muted-foreground hover:text-foreground hover:bg-zinc-800/40"
                )}
              >
                <span className={cn("text-[10px] font-mono", active ? "text-primary" : "text-muted-foreground/70")}>
                  {s.short}
                </span>
                {s.label}
              </button>
            );
          })}
        </div>

        {/* Main Split: Guided Form + Live Summary */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
          {/* Guided Form Canvas */}
          <div className="lg:col-span-2">
            <AnimatePresence mode="wait">
              <motion.div
                key={activeStep}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.16 }}
                className="rounded-2xl border border-border/70 dark:border-white/[0.08] bg-card/80 dark:bg-zinc-900/55 backdrop-blur-xl p-5 sm:p-6 space-y-5 shadow-[0_8px_40px_-22px_rgba(0,0,0,0.45)]"
              >
                {/* SECTION A: OBJECTIVES & PLAIN-ENGLISH GOAL */}
                {activeStep === "objectives" && (
                  <div className="space-y-5">
                    <div>
                      <h2 className="text-base font-semibold">Describe what you want to understand</h2>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        Write in plain English — no SQL or analytics jargon needed.
                      </p>
                    </div>
                    <div className="space-y-2">
                      <textarea
                        rows={3}
                        value={config.plainEnglishGoal}
                        onChange={(e) => setConfig((p) => ({ ...p, plainEnglishGoal: e.target.value }))}
                        placeholder={suggestions.examplePrompt}
                        className="w-full rounded-xl border border-border/70 dark:border-white/[0.09] bg-background/70 dark:bg-zinc-950/45 p-3.5 text-[13px] leading-relaxed focus:outline-none focus:ring-2 focus:ring-primary/25 focus:border-primary/40"
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setConfig((p) => ({ ...p, plainEnglishGoal: suggestions.examplePrompt }))}
                          className="text-[11px] text-muted-foreground hover:text-primary underline underline-offset-2"
                        >
                          Use tailored example
                        </button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={interpreting || !config.plainEnglishGoal.trim()}
                          onClick={handleInterpretGoal}
                          className="h-8 gap-1.5 text-xs rounded-lg border-primary/30 text-primary hover:bg-primary/10"
                        >
                          {interpreting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                          Interpret Goal with AI
                        </Button>
                      </div>
                    </div>

                    {config.extractedInterpretation && (
                      <div className="rounded-xl border border-primary/25 bg-primary/[0.06] p-4 space-y-2 text-xs">
                        <p className="font-semibold text-primary">AI Extracted Understanding (pre-applied below)</p>
                        <p className="text-foreground/90">{config.extractedInterpretation.summary}</p>
                        {config.extractedInterpretation.suggestedKpis.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {config.extractedInterpretation.suggestedKpis.map((k) => (
                              <span key={k} className="px-2 py-0.5 rounded-full bg-background/70 border border-border/60 text-[11px]">
                                {k}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="space-y-2">
                      <p className="text-xs font-medium text-muted-foreground">Select business objectives</p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {OBJECTIVE_OPTIONS.map((obj) => {
                          const selected = config.objectives.includes(obj);
                          return (
                            <button
                              key={obj}
                              type="button"
                              onClick={() => setConfig((p) => ({ ...p, objectives: toggleItem(p.objectives, obj) }))}
                              className={cn(
                                "flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border text-xs text-left transition-colors",
                                selected
                                  ? "bg-primary/12 border-primary/35 text-foreground font-medium"
                                  : "bg-background/40 dark:bg-zinc-800/30 border-border/60 dark:border-white/[0.07] text-muted-foreground hover:text-foreground"
                              )}
                            >
                              <span>{obj}</span>
                              {selected && <Check className="w-3.5 h-3.5 text-primary shrink-0" />}
                            </button>
                          );
                        })}
                      </div>
                      <Input
                        value={config.customObjective}
                        onChange={(e) => setConfig((p) => ({ ...p, customObjective: e.target.value }))}
                        placeholder="Custom objective (optional)…"
                        className="h-9 text-xs bg-background/60 mt-2"
                      />
                    </div>
                  </div>
                )}

                {/* SECTION B: DATA FOCUS, PRIORITY FEATURES & TABLE COMBINATIONS */}
                {activeStep === "combine" && (
                  <div className="space-y-4">
                    <div>
                      <h2 className="text-base font-semibold">
                        Choose your priority tables, features &amp; combinations
                      </h2>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        Tell DataLens which tables and columns matter most, add custom tags, and explicitly connect tables together with your preferred chart or table type.
                      </p>
                    </div>
                    <TableCombinationBuilder
                      schema={schemaContext}
                      value={{
                        preferredTables: config.preferredTables,
                        preferredColumns: config.preferredColumns,
                        customTags: config.customTags,
                        tableCombinations: config.tableCombinations,
                      }}
                      onChange={(nextFocus) =>
                        setConfig((prev) => ({
                          ...prev,
                          preferredTables: nextFocus.preferredTables,
                          preferredColumns: nextFocus.preferredColumns,
                          customTags: nextFocus.customTags,
                          tableCombinations: nextFocus.tableCombinations,
                        }))
                      }
                    />
                  </div>
                )}

                {/* SECTION C: AUDIENCE, DETAIL & DEPARTMENT-WISE RBAC */}
                {activeStep === "audience" && (
                  <div className="space-y-5">
                    <div>
                      <h2 className="text-base font-semibold">Who will use this dashboard?</h2>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        Tailors terminology, density, and department-wise RBAC access rules for each team.
                      </p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {AUDIENCE_OPTIONS.map((aud) => {
                        const selected = config.audience.includes(aud);
                        return (
                          <button
                            key={aud}
                            type="button"
                            onClick={() =>
                              setConfig((p) => {
                                const nextAud = toggleItem(p.audience, aud);
                                return {
                                  ...p,
                                  audience: nextAud,
                                  departmentRbac: syncDepartmentRbacWithAudience(
                                    nextAud,
                                    p.customAudience,
                                    p.departmentRbac
                                  ),
                                };
                              })
                            }
                            className={cn(
                              "flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border text-xs text-left transition-colors",
                              selected
                                ? "bg-primary/12 border-primary/35 text-foreground font-medium"
                                : "bg-background/40 dark:bg-zinc-800/30 border-border/60 dark:border-white/[0.07] text-muted-foreground hover:text-foreground"
                            )}
                          >
                            <span>{aud}</span>
                            {selected && <Check className="w-3.5 h-3.5 text-primary shrink-0" />}
                          </button>
                        );
                      })}
                    </div>
                    <Input
                      value={config.customAudience}
                      onChange={(e) => {
                        const val = e.target.value;
                        setConfig((p) => ({
                          ...p,
                          customAudience: val,
                          departmentRbac: syncDepartmentRbacWithAudience(
                            p.audience,
                            val,
                            p.departmentRbac
                          ),
                        }));
                      }}
                      placeholder="Other department / audience (optional)…"
                      className="h-9 text-xs bg-background/60"
                    />

                    {/* Department-Wise RBAC Matrix */}
                    {(() => {
                      const deptRules = syncDepartmentRbacWithAudience(
                        config.audience,
                        config.customAudience,
                        config.departmentRbac
                      );
                      const updateDeptRule = (
                        department: string,
                        patch: Partial<DepartmentAccessRule>
                      ) => {
                        setConfig((p) => {
                          const synced = syncDepartmentRbacWithAudience(
                            p.audience,
                            p.customAudience,
                            p.departmentRbac
                          );
                          return {
                            ...p,
                            departmentRbac: synced.map((r) =>
                              r.department === department ? { ...r, ...patch } : r
                            ),
                          };
                        });
                      };
                      if (deptRules.length === 0) return null;
                      return (
                        <div className="space-y-2.5 pt-3 border-t border-border/45">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <p className="text-xs font-semibold flex items-center gap-1.5">
                                <ShieldCheck className="w-3.5 h-3.5 text-primary" />
                                Department-Wise Access (RBAC)
                              </p>
                              <p className="text-[11px] text-muted-foreground">
                                Set default workspace role, permissions, and optional teammate emails per selected department.
                              </p>
                            </div>
                          </div>

                          <div className="space-y-2">
                            {deptRules.map((rule) => (
                              <div
                                key={rule.department}
                                className="rounded-xl border border-border/70 dark:border-white/[0.08] bg-background/50 dark:bg-zinc-950/35 p-3 space-y-2.5 text-xs"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="font-semibold text-foreground">{rule.department}</span>
                                  <select
                                    value={rule.role}
                                    onChange={(e) => {
                                      const nextRole = e.target.value as DepartmentAccessRule["role"];
                                      updateDeptRule(rule.department, {
                                        role: nextRole,
                                        canExecuteSql:
                                          nextRole === "owner" ||
                                          nextRole === "admin" ||
                                          nextRole === "editor" ||
                                          nextRole === "analyst",
                                        canEditDocs: nextRole !== "viewer",
                                      });
                                    }}
                                    className="h-7 rounded-md border border-border bg-background px-2 text-[11px] capitalize text-foreground"
                                  >
                                    {(["owner", "admin", "editor", "analyst", "viewer"] as const).map((r) => (
                                      <option key={r} value={r}>
                                        Role: {r}
                                      </option>
                                    ))}
                                  </select>
                                </div>

                                <div className="flex flex-wrap items-center gap-3 text-[11px]">
                                  {(
                                    [
                                      ["canViewDashboard", "View Dashboard"],
                                      ["canExecuteSql", "Run SQL"],
                                      ["canEditDocs", "Edit Docs"],
                                      ["canExport", "Export"],
                                    ] as const
                                  ).map(([permKey, label]) => (
                                    <label key={permKey} className="inline-flex items-center gap-1.5 cursor-pointer text-muted-foreground hover:text-foreground">
                                      <input
                                        type="checkbox"
                                        checked={rule[permKey]}
                                        onChange={(e) =>
                                          updateDeptRule(rule.department, { [permKey]: e.target.checked })
                                        }
                                        className="accent-emerald-500"
                                      />
                                      <span>{label}</span>
                                    </label>
                                  ))}
                                </div>

                                <Input
                                  value={rule.allowedEmails.join(", ")}
                                  onChange={(e) =>
                                    updateDeptRule(rule.department, {
                                      allowedEmails: e.target.value
                                        .split(/[,;]+/)
                                        .map((s) => s.trim())
                                        .filter(Boolean),
                                    })
                                  }
                                  placeholder="Optional emails for this department (e.g. alice@co.com, bob@co.com)"
                                  className="h-8 text-[11px] bg-background"
                                />
                              </div>
                            ))}
                          </div>
                          <p className="text-[10.5px] text-muted-foreground">
                            Saved with your dashboard blueprint. Manage active workspace memberships anytime in Team &amp; Governance.
                          </p>
                        </div>
                      );
                    })()}

                    <div className="space-y-2.5 pt-1">
                      <p className="text-xs font-medium text-muted-foreground">
                        Preferred analytical detail{" "}
                        <span className="text-[11px] opacity-80">(hover any option to preview screen)</span>
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 relative">
                        {DETAIL_OPTIONS.map((opt) => {
                          const isSelected = config.detailLevel === opt.id;
                          const isHovered = hoveredDetail === opt.id;
                          return (
                            <div
                              key={opt.id}
                              className="relative"
                              onMouseEnter={() => setHoveredDetail(opt.id)}
                              onMouseLeave={() => setHoveredDetail((cur) => (cur === opt.id ? null : cur))}
                              onFocus={() => setHoveredDetail(opt.id)}
                              onBlur={() => setHoveredDetail((cur) => (cur === opt.id ? null : cur))}
                            >
                              <button
                                type="button"
                                onClick={() => setConfig((p) => ({ ...p, detailLevel: opt.id }))}
                                className={cn(
                                  "w-full p-3.5 rounded-xl border text-left transition-all space-y-1.5",
                                  isSelected
                                    ? "bg-primary/12 border-primary/45 text-foreground shadow-xs"
                                    : "bg-background/40 dark:bg-zinc-800/30 border-border/60 dark:border-white/[0.07] hover:border-primary/35"
                                )}
                              >
                                <div className="flex items-center justify-between gap-1.5">
                                  <p className="text-xs font-semibold">{opt.title}</p>
                                  <span className="text-[9.5px] px-1.5 py-0.5 rounded bg-secondary text-muted-foreground font-mono">
                                    {opt.badge}
                                  </span>
                                </div>
                                <p className="text-[11px] text-muted-foreground leading-snug">{opt.desc}</p>
                              </button>

                              {/* Animated Floating Small-Screen Preview Popup on Hover */}
                              <AnimatePresence>
                                {isHovered && (
                                  <motion.div
                                    initial={{ opacity: 0, y: 10, scale: 0.94 }}
                                    animate={{ opacity: 1, y: 0, scale: 1 }}
                                    exit={{ opacity: 0, y: 6, scale: 0.96 }}
                                    transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                                    className="pointer-events-none hidden sm:block absolute left-1/2 -translate-x-1/2 bottom-[calc(100%+10px)] w-72 z-50"
                                  >
                                    <LayoutPreviewScreen layout={opt.id} />
                                  </motion.div>
                                )}
                              </AnimatePresence>
                            </div>
                          );
                        })}
                      </div>

                      {/* Responsive Inline Preview for Mobile or Active Selection */}
                      <motion.div
                        key={hoveredDetail ?? config.detailLevel}
                        initial={{ opacity: 0.65, scale: 0.985 }}
                        animate={{ opacity: 1, scale: 1 }}
                        transition={{ duration: 0.18 }}
                        className="pt-1"
                      >
                        <LayoutPreviewScreen
                          layout={hoveredDetail ?? (config.detailLevel as DetailVariant) ?? "balanced"}
                        />
                      </motion.div>
                    </div>
                  </div>
                )}

                {/* SECTION C: VISUALIZATIONS */}
                {activeStep === "visuals" && (
                  <div className="space-y-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="text-base font-semibold">Visualization Preferences</h2>
                        <p className="text-xs text-muted-foreground mt-0.5">Pick preferred chart types or let DataLens choose automatically.</p>
                      </div>
                      <label className="inline-flex items-center gap-2 text-xs px-3 py-1.5 rounded-lg border border-border/60 bg-background/50 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={config.autoCharts}
                          onChange={(e) => setConfig((p) => ({ ...p, autoCharts: e.target.checked }))}
                          className="accent-emerald-500"
                        />
                        <span>Let AI decide automatically</span>
                      </label>
                    </div>
                    <div className={cn("grid grid-cols-2 sm:grid-cols-3 gap-2.5", config.autoCharts && "opacity-55")}>
                      {VIZ_OPTIONS.map((v) => {
                        const Icon = v.icon;
                        const selected = config.visualizationTypes.includes(v.id);
                        return (
                          <button
                            key={v.id}
                            type="button"
                            onClick={() =>
                              setConfig((p) => ({
                                ...p,
                                autoCharts: false,
                                visualizationTypes: toggleItem(p.visualizationTypes, v.id),
                              }))
                            }
                            className={cn(
                              "flex items-center gap-2.5 p-3 rounded-xl border text-xs transition-colors",
                              selected
                                ? "bg-primary/12 border-primary/35 text-foreground font-medium"
                                : "bg-background/40 dark:bg-zinc-800/30 border-border/60 dark:border-white/[0.07] text-muted-foreground hover:text-foreground"
                            )}
                          >
                            <Icon className={cn("w-4 h-4 shrink-0", selected && "text-primary")} />
                            <span>{v.label}</span>
                          </button>
                        );
                      })}
                    </div>

                    <div className="space-y-2 pt-1">
                      <p className="text-xs font-medium text-muted-foreground">Target number of visualizations</p>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        {(
                          [
                            ["compact", "Compact", "4–6 charts"],
                            ["standard", "Standard", "7–10 charts"],
                            ["detailed", "Detailed", "11–15 charts"],
                            ["custom", "Custom", `${config.customChartCount} charts`],
                          ] as const
                        ).map(([id, title, sub]) => (
                          <button
                            key={id}
                            type="button"
                            onClick={() => setConfig((p) => ({ ...p, chartCountPreset: id }))}
                            className={cn(
                              "p-2.5 rounded-xl border text-left transition-colors",
                              config.chartCountPreset === id
                                ? "bg-primary/12 border-primary/35"
                                : "bg-background/40 dark:bg-zinc-800/30 border-border/60 dark:border-white/[0.07]"
                            )}
                          >
                            <p className="text-xs font-semibold">{title}</p>
                            <p className="text-[11px] text-muted-foreground">{sub}</p>
                          </button>
                        ))}
                      </div>
                      {config.chartCountPreset === "custom" && (
                        <Input
                          type="number"
                          min={3}
                          max={24}
                          value={config.customChartCount}
                          onChange={(e) => setConfig((p) => ({ ...p, customChartCount: Math.max(3, Math.min(24, Number(e.target.value) || 8)) }))}
                          className="h-9 w-32 text-xs font-mono bg-background/60"
                        />
                      )}
                    </div>
                  </div>
                )}

                {/* SECTION D: METRICS & CALCULATIONS */}
                {activeStep === "metrics" && (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="text-base font-semibold">Metrics &amp; Calculations</h2>
                        <p className="text-xs text-muted-foreground mt-0.5">Choose calculations to prioritize alongside automatic metric discovery.</p>
                      </div>
                      <label className="inline-flex items-center gap-2 text-xs px-3 py-1.5 rounded-lg border border-border/60 bg-background/50 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={config.autoMetrics}
                          onChange={(e) => setConfig((p) => ({ ...p, autoMetrics: e.target.checked }))}
                          className="accent-emerald-500"
                        />
                        <span>Auto-discover metrics</span>
                      </label>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {CALC_OPTIONS.map((calc) => {
                        const selected = config.calculations.includes(calc);
                        return (
                          <button
                            key={calc}
                            type="button"
                            onClick={() => setConfig((p) => ({ ...p, calculations: toggleItem(p.calculations, calc) }))}
                            className={cn(
                              "px-3 py-1.5 rounded-full border text-xs transition-colors",
                              selected
                                ? "bg-primary/12 border-primary/35 text-foreground font-medium"
                                : "bg-background/40 dark:bg-zinc-800/30 border-border/60 dark:border-white/[0.07] text-muted-foreground hover:text-foreground"
                            )}
                          >
                            {calc}
                          </button>
                        );
                      })}
                    </div>
                    {suggestions.suggestedMetrics.length > 0 && (
                      <div className="rounded-xl border border-border/60 bg-background/45 p-3.5 space-y-2 text-xs">
                        <p className="font-medium text-muted-foreground">Recommended from your approved Stage 1 understanding:</p>
                        <div className="flex flex-wrap gap-1.5">
                          {suggestions.suggestedMetrics.map((m) => (
                            <span key={m} className="px-2 py-0.5 rounded-md bg-primary/10 text-primary border border-primary/20 text-[11px]">
                              {m}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* SECTION E: DIMENSIONS, TIME & ANALYSIS */}
                {activeStep === "analytics" && (
                  <div className="space-y-5">
                    <div>
                      <h2 className="text-base font-semibold">Dimensions, Time Range &amp; Analysis</h2>
                      <p className="text-xs text-muted-foreground mt-0.5">Suggested dynamically from your connected schema.</p>
                    </div>
                    <div className="space-y-2">
                      <p className="text-xs font-medium text-muted-foreground">Analytical Dimensions</p>
                      <div className="flex flex-wrap gap-2">
                        {suggestions.suggestedDimensions.map((dim) => {
                          const selected = config.dimensions.includes(dim);
                          return (
                            <button
                              key={dim}
                              type="button"
                              onClick={() => setConfig((p) => ({ ...p, dimensions: toggleItem(p.dimensions, dim) }))}
                              className={cn(
                                "px-3 py-1.5 rounded-full border text-xs transition-colors",
                                selected
                                  ? "bg-primary/12 border-primary/35 text-foreground font-medium"
                                  : "bg-background/40 dark:bg-zinc-800/30 border-border/60 dark:border-white/[0.07] text-muted-foreground hover:text-foreground"
                              )}
                            >
                              {dim}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    <div className="space-y-2">
                      <p className="text-xs font-medium text-muted-foreground">Preferred Time Range</p>
                      <div className="flex flex-wrap gap-2">
                        {(
                          [
                            ["ai_recommended", "AI recommended"],
                            ["7d", "Last 7 days"],
                            ["30d", "Last 30 days"],
                            ["3m", "Last 3 months"],
                            ["6m", "Last 6 months"],
                            ["12m", "Last 12 months"],
                            ["all", "All historical data"],
                            ["custom", "Custom"],
                          ] as const
                        ).map(([id, label]) => (
                          <button
                            key={id}
                            type="button"
                            onClick={() => setConfig((p) => ({ ...p, timeRange: id }))}
                            className={cn(
                              "px-3 py-1.5 rounded-lg border text-xs transition-colors",
                              config.timeRange === id
                                ? "bg-primary/12 border-primary/35 text-foreground font-medium"
                                : "bg-background/40 dark:bg-zinc-800/30 border-border/60 dark:border-white/[0.07] text-muted-foreground hover:text-foreground"
                            )}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                      {config.timeRange === "custom" && (
                        <Input
                          value={config.customTimeRange}
                          onChange={(e) => setConfig((p) => ({ ...p, customTimeRange: e.target.value }))}
                          placeholder="e.g. FY 2025–2026"
                          className="h-9 max-w-xs text-xs bg-background/60"
                        />
                      )}
                    </div>
                    <div className="space-y-2">
                      <p className="text-xs font-medium text-muted-foreground">Preferred Analysis Types</p>
                      <div className="flex flex-wrap gap-2">
                        {ANALYSIS_OPTIONS.map((a) => {
                          const selected = config.analysisTypes.includes(a);
                          return (
                            <button
                              key={a}
                              type="button"
                              onClick={() => setConfig((p) => ({ ...p, analysisTypes: toggleItem(p.analysisTypes, a) }))}
                              className={cn(
                                "px-3 py-1.5 rounded-full border text-xs transition-colors",
                                selected
                                  ? "bg-primary/12 border-primary/35 text-foreground font-medium"
                                  : "bg-background/40 dark:bg-zinc-800/30 border-border/60 dark:border-white/[0.07] text-muted-foreground hover:text-foreground"
                              )}
                            >
                              {a}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}

                {/* SECTION F: FINAL PREFERENCES */}
                {activeStep === "final" && (
                  <div className="space-y-5">
                    <div>
                      <h2 className="text-base font-semibold">Final Dashboard Preferences</h2>
                      <p className="text-xs text-muted-foreground mt-0.5">Quick finishing touches before we generate your dashboard.</p>
                    </div>
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-medium text-muted-foreground">
                          Dashboard Layout Style <span className="text-[11px] opacity-80">(hover any card to preview screen)</span>
                        </p>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 relative">
                        {LAYOUT_OPTIONS.map((opt) => {
                          const isSelected = config.layout === opt.id;
                          const isHovered = hoveredLayout === opt.id;
                          return (
                            <div
                              key={opt.id}
                              className="relative"
                              onMouseEnter={() => setHoveredLayout(opt.id)}
                              onMouseLeave={() => setHoveredLayout((cur) => (cur === opt.id ? null : cur))}
                              onFocus={() => setHoveredLayout(opt.id)}
                              onBlur={() => setHoveredLayout((cur) => (cur === opt.id ? null : cur))}
                            >
                              <button
                                type="button"
                                onClick={() => setConfig((p) => ({ ...p, layout: opt.id }))}
                                className={cn(
                                  "w-full p-3.5 rounded-xl border text-left transition-all space-y-1.5",
                                  isSelected
                                    ? "bg-primary/12 border-primary/45 text-foreground shadow-xs"
                                    : "bg-background/40 dark:bg-zinc-800/30 border-border/60 dark:border-white/[0.07] text-muted-foreground hover:border-primary/35 hover:text-foreground"
                                )}
                              >
                                <div className="flex items-center justify-between gap-1.5">
                                  <span className="text-xs font-semibold capitalize">{opt.title}</span>
                                  <span className="text-[9.5px] px-1.5 py-0.5 rounded bg-secondary text-muted-foreground font-mono">
                                    {opt.badge}
                                  </span>
                                </div>
                                <p className="text-[11px] opacity-85 leading-snug">{opt.desc}</p>
                              </button>

                              {/* Animated Floating Small-Screen Preview Popup on Hover */}
                              <AnimatePresence>
                                {isHovered && (
                                  <motion.div
                                    initial={{ opacity: 0, y: 10, scale: 0.94 }}
                                    animate={{ opacity: 1, y: 0, scale: 1 }}
                                    exit={{ opacity: 0, y: 6, scale: 0.96 }}
                                    transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                                    className="pointer-events-none hidden sm:block absolute left-1/2 -translate-x-1/2 bottom-[calc(100%+10px)] w-72 z-50"
                                  >
                                    <LayoutPreviewScreen layout={opt.id} />
                                  </motion.div>
                                )}
                              </AnimatePresence>
                            </div>
                          );
                        })}
                      </div>

                      {/* Smooth Always-Visible Inline Preview for Mobile or Active Selection */}
                      <motion.div
                        key={hoveredLayout ?? config.layout}
                        initial={{ opacity: 0.6, scale: 0.985 }}
                        animate={{ opacity: 1, scale: 1 }}
                        transition={{ duration: 0.18 }}
                        className="pt-1"
                      >
                        <LayoutPreviewScreen layout={hoveredLayout ?? (config.layout as LayoutVariant) ?? "balanced"} />
                      </motion.div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {(
                        [
                          ["historical", "Historical analysis"],
                          ["realtime", "Real-time monitoring"],
                        ] as const
                      ).map(([m, label]) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setConfig((p) => ({ ...p, monitoringMode: m }))}
                          className={cn(
                            "p-3 rounded-xl border text-left text-xs font-medium transition-colors",
                            config.monitoringMode === m
                              ? "bg-primary/12 border-primary/35 text-foreground"
                              : "bg-background/40 dark:bg-zinc-800/30 border-border/60 dark:border-white/[0.07] text-muted-foreground"
                          )}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <div className="space-y-2.5 text-xs">
                      <label className="flex items-center gap-2.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={config.includeAiSummaries}
                          onChange={(e) => setConfig((p) => ({ ...p, includeAiSummaries: e.target.checked }))}
                          className="accent-emerald-500"
                        />
                        <span>Include AI-generated written summaries alongside visualizations</span>
                      </label>
                      <label className="flex items-center gap-2.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={config.includeRecommendations}
                          onChange={(e) => setConfig((p) => ({ ...p, includeRecommendations: e.target.checked }))}
                          className="accent-emerald-500"
                        />
                        <span>Generate actionable business recommendations</span>
                      </label>
                      <label className="flex items-center gap-2.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={config.includeFilters}
                          onChange={(e) => setConfig((p) => ({ ...p, includeFilters: e.target.checked }))}
                          className="accent-emerald-500"
                        />
                        <span>Include interactive global filters (date range, categories, search)</span>
                      </label>
                    </div>
                  </div>
                )}

                {/* Prev / Next Navigation */}
                <div className="flex items-center justify-between pt-4 border-t border-border/45">
                  {prevStep ? (
                    <Button variant="ghost" size="sm" onClick={() => setActiveStep(prevStep.id)} className="h-8 text-xs gap-1.5 text-muted-foreground">
                      <ArrowLeft className="w-3.5 h-3.5" /> {prevStep.label}
                    </Button>
                  ) : <span />}
                  {nextStep && (
                    <Button variant="secondary" size="sm" onClick={() => setActiveStep(nextStep.id)} className="h-8 text-xs gap-1.5 rounded-lg">
                      Next: {nextStep.label} <ArrowRight className="w-3.5 h-3.5" />
                    </Button>
                  )}
                </div>
              </motion.div>
            </AnimatePresence>
          </div>

          {/* Live Preferences Summary Card */}
          <aside className="rounded-2xl border border-border/70 dark:border-white/[0.08] bg-card/80 dark:bg-zinc-900/55 backdrop-blur-xl p-5 space-y-4 lg:sticky lg:top-6 text-xs">
            <div className="flex items-center gap-2 pb-2 border-b border-border/50">
              <LayoutGrid className="w-4 h-4 text-primary" />
              <h3 className="text-sm font-semibold">Live Blueprint Summary</h3>
            </div>
            <div className="space-y-3">
              <div>
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Audience &amp; Depth</p>
                <p className="font-medium mt-0.5">{config.audience.slice(0, 2).join(", ") || "General"} · <span className="capitalize text-primary">{config.detailLevel}</span></p>
                {config.departmentRbac.length > 0 && (
                  <div className="flex flex-wrap gap-1 mt-1.5">
                    {config.departmentRbac.slice(0, 4).map((r) => (
                      <span key={r.department} className="text-[10px] px-2 py-0.5 rounded-full bg-secondary/80 text-foreground/85 capitalize">
                        {r.department}: <span className="text-primary font-medium">{r.role}</span>
                      </span>
                    ))}
                    {config.departmentRbac.length > 4 && (
                      <span className="text-[10px] text-muted-foreground">+{config.departmentRbac.length - 4}</span>
                    )}
                  </div>
                )}
              </div>
              <div>
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Visualizations</p>
                <p className="font-medium mt-0.5">
                  {targetCountLabel} · {config.autoCharts ? "AI auto-selected" : `${config.visualizationTypes.length} types`}
                </p>
              </div>
              <div>
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Objectives ({config.objectives.length})</p>
                <div className="flex flex-wrap gap-1 mt-1">
                  {config.objectives.slice(0, 4).map((o) => (
                    <span key={o} className="text-[10px] px-2 py-0.5 rounded-full bg-zinc-200/70 dark:bg-zinc-800/80 text-foreground/85">{o}</span>
                  ))}
                  {config.objectives.length > 4 && (
                    <span className="text-[10px] text-muted-foreground">+{config.objectives.length - 4}</span>
                  )}
                </div>
              </div>
              <div>
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Data Focus &amp; Joins</p>
                <p className="font-medium mt-0.5">
                  {config.preferredTables.length} priority table{config.preferredTables.length !== 1 ? "s" : ""} ·{" "}
                  {config.preferredColumns.length} field{config.preferredColumns.length !== 1 ? "s" : ""} ·{" "}
                  {config.tableCombinations.length} combo{config.tableCombinations.length !== 1 ? "s" : ""}
                </p>
                {config.customTags.length > 0 && (
                  <div className="flex flex-wrap gap-1 mt-1">
                    {config.customTags.slice(0, 5).map((tg) => (
                      <span key={tg} className="text-[10px] px-2 py-0.5 rounded-full bg-primary/10 text-primary">
                        #{tg}
                      </span>
                    ))}
                  </div>
                )}
              </div>
              <div>
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Dimensions</p>
                <p className="text-foreground/85 mt-0.5">{config.dimensions.join(", ") || "Auto"}</p>
              </div>
              <div>
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Est. Token Usage</p>
                <span
                  title={stage2Usage.hint}
                  className={cn(
                    "mt-1 inline-flex items-center px-2 py-0.5 rounded-full text-[10.5px] font-medium tabular-nums",
                    stage2Usage.exceedsNormalLimit
                      ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                      : "bg-primary/12 text-primary"
                  )}
                >
                  {stage2Usage.label}
                </span>
                <p className="text-[10px] text-muted-foreground mt-1">{stage2Usage.hint}</p>
              </div>
              <div>
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Options</p>
                <p className="text-foreground/85 mt-0.5">
                  {config.layout} · {config.monitoringMode} · {config.includeFilters ? "Filters on" : "No filters"}
                </p>
              </div>
            </div>
          </aside>
        </div>

        {generating && buildProgress && (
          <OnboardingProgressCard
            progress={buildProgress}
            stages={["Save Intent", "Synthesize SQL", "Validate Charts", "Build Dashboard"]}
          />
        )}

        {error && (
          <div className="rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-xs text-destructive">
            {error}
          </div>
        )}

        {/* Floating Bottom Generate Bar */}
        <div className="fixed bottom-4 inset-x-4 z-40 max-w-7xl mx-auto">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border/80 dark:border-white/[0.1] bg-card/85 dark:bg-zinc-900/80 backdrop-blur-2xl px-4 sm:px-5 py-3 shadow-[0_12px_40px_-12px_rgba(0,0,0,0.55)]">
            <div className="flex items-center gap-3 text-xs">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => router.push(`/connect/review/${encodeURIComponent(connectionId)}`)}
                disabled={generating}
                className="h-8 px-2.5 text-xs text-muted-foreground hover:text-foreground"
              >
                <ArrowLeft className="w-3.5 h-3.5 mr-1" /> Back to Review
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => router.push(`/dashboard/knowledge-graph/${encodeURIComponent(connectionId)}`)}
                disabled={generating}
                className="h-8 px-2.5 text-xs text-primary hover:bg-primary/10 hidden sm:inline-flex"
              >
                Knowledge Graph
              </Button>
              <span className="h-4 w-px bg-border/70 hidden sm:inline-block" />
              <span className="text-[11px] text-muted-foreground hidden sm:inline">
                {stage2Usage.exceedsNormalLimit ? stage2Usage.label : "Within free limit · Stage 1 + Stage 2"}
              </span>
            </div>

            <Button
              size="sm"
              onClick={() => handleSubmit(false)}
              disabled={generating}
              className="h-9 px-5 gap-2 rounded-xl font-semibold shadow-sm"
            >
              {generating ? (
                <><Loader2 className="w-4 h-4 animate-spin" /> Building Tailored Dashboard…</>
              ) : (
                <><Sparkles className="w-4 h-4" /> Generate Tailored Dashboard</>
              )}
            </Button>
          </div>
        </div>
      </motion.div>
    </>
  );
}
