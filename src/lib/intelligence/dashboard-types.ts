import { z } from "zod";

export const DASHBOARD_GENERATOR_VERSION = 4;

export const ChartTypeSchema = z.enum([
  "kpi",
  "bar",
  "hbar",
  "stacked_bar",
  "line",
  "area",
  "stacked_area",
  "pie",
  "donut",
  "scatter",
  "radar",
  "composed",
  "funnel",
  "gauge",
  "treemap",
  "heatmap",
  "waterfall",
  "matrix",
  "table",
  "text",
]);
export type ChartType = z.infer<typeof ChartTypeSchema>;

export const DashboardSectionSchema = z.enum([
  "kpis",
  "trends",
  "breakdowns",
  "relationships",
  "snapshots",
]);
export type DashboardSection = z.infer<typeof DashboardSectionSchema>;

export const ValueFormatSchema = z.enum(["number", "currency", "percent", "compact"]);
export type ValueFormat = z.infer<typeof ValueFormatSchema>;

export const WidgetPaletteSchema = z.enum(["default", "emerald", "ocean", "violet", "amber", "mono"]);
export type WidgetPalette = z.infer<typeof WidgetPaletteSchema>;

export const PALETTE_SWATCHES: Record<WidgetPalette, string[]> = {
  default: ["#3b82f6", "#10b981", "#8b5cf6", "#f59e0b", "#06b6d4", "#ec4899"],
  emerald: ["#10b981", "#34d399", "#059669", "#14b8a6", "#6ee7b7", "#047857"],
  ocean: ["#0ea5e9", "#3b82f6", "#06b6d4", "#6366f1", "#38bdf8", "#0284c7"],
  violet: ["#8b5cf6", "#a78bfa", "#c084fc", "#6366f1", "#ec4899", "#7c3aed"],
  amber: ["#f59e0b", "#fbbf24", "#f97316", "#eab308", "#fb923c", "#d97706"],
  mono: ["#e5e7eb", "#9ca3af", "#6b7280", "#d1d5db", "#4b5563", "#f3f4f6"],
};

export const WidgetAppearanceSchema = z.object({
  palette: WidgetPaletteSchema.optional(),
  showLegend: z.boolean().optional(),
  showGrid: z.boolean().optional(),
  showLabels: z.boolean().optional(),
  decimals: z.number().int().min(0).max(4).optional(),
  locked: z.boolean().optional(),
  accentBorder: z.boolean().optional(),
  dataBars: z.boolean().optional(),
  colorScale: z.boolean().optional(),
  textContent: z.string().max(4000).optional(),
  drillEnabled: z.boolean().optional(),
});
export type WidgetAppearance = z.infer<typeof WidgetAppearanceSchema>;

export const DashboardFilterTypeSchema = z.enum([
  "date_range",
  "search",
  "select",
  "numeric_range",
  "boolean",
]);
export type DashboardFilterType = z.infer<typeof DashboardFilterTypeSchema>;

export const DashboardFilterSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  type: DashboardFilterTypeSchema,
  table: z.string().min(1),
  column: z.string().min(1),
  options: z.array(z.string()).optional(),
  scope: z.enum(["global", "page"]).optional(),
});
export type DashboardFilterSpec = z.infer<typeof DashboardFilterSchema>;

export const DashboardWidgetSchema = z.object({
  id: z.string().min(1),
  type: ChartTypeSchema,
  section: DashboardSectionSchema.optional(),
  title: z.string().min(1),
  subtitle: z.string().optional().default(""),
  span: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).default(2),
  sql: z.string().min(1),
  xKey: z.string().optional().default(""),
  yKey: z.string().optional().default(""),
  yKey2: z.string().optional(),
  format: ValueFormatSchema.optional().default("number"),
  reasoning: z.string().optional().default(""),
  hidden: z.boolean().optional(),
  pinnedFromSql: z.boolean().optional(),
  appearance: WidgetAppearanceSchema.optional(),
  matrixConfig: z
    .object({
      rowKey: z.string().optional(),
      colKey: z.string().optional(),
      valKey: z.string().optional(),
      agg: z.enum(["sum", "avg", "count"]).default("sum"),
      showTotals: z.boolean().default(true),
    })
    .optional(),
  sourceTables: z.array(z.string()).default([]),
  filterColumns: z
    .array(
      z.object({
        filterId: z.string(),
        columnRef: z.string(), // e.g. "created_at" or "o.created_at"
      })
    )
    .optional()
    .default([]),
});
export type DashboardWidgetSpec = z.infer<typeof DashboardWidgetSchema>;

export const FilterValueEntrySchema = z.object({
  from: z.string().optional(),
  to: z.string().optional(),
  value: z.string().optional(),
  min: z.string().optional(),
  max: z.string().optional(),
  bool: z.enum(["true", "false"]).optional(),
});
export type FilterValueEntry = z.infer<typeof FilterValueEntrySchema>;

export type FilterValueMap = Record<string, FilterValueEntry>;

export const DashboardBookmarkSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(80),
  sectionFilter: z.union([DashboardSectionSchema, z.literal("all")]).default("all"),
  filterValues: z.record(z.string(), FilterValueEntrySchema).default({}),
  createdAt: z.string(),
});
export type DashboardBookmark = z.infer<typeof DashboardBookmarkSchema>;

export const DashboardThemeSchema = z.enum(["default", "emerald", "ocean", "slate"]);
export type DashboardTheme = z.infer<typeof DashboardThemeSchema>;

export const DashboardPageMetaSchema = z.object({
  icon: z.string().max(32).optional(),
  hiddenFromNav: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
  theme: DashboardThemeSchema.optional(),
  templateId: z.string().optional(),
  bookmarks: z.array(DashboardBookmarkSchema).optional(),
});
export type DashboardPageMeta = z.infer<typeof DashboardPageMetaSchema>;

export const DashboardSpecSchema = z.object({
  title: z.string().min(1),
  description: z.string().default(""),
  generatedBy: z.enum(["ai_agent", "deterministic"]).default("ai_agent"),
  generatorVersion: z.number().int().optional(),
  sectionOrder: z.array(DashboardSectionSchema).optional(),
  sectionTitles: z.record(z.string(), z.string()).optional(),
  pageMeta: DashboardPageMetaSchema.optional(),
  filters: z.array(DashboardFilterSchema).default([]),
  widgets: z.array(DashboardWidgetSchema).min(1),
});
export type DashboardSpec = z.infer<typeof DashboardSpecSchema>;

export type ChartLocalStats = {
  pointCount: number;
  numericColumn: string | null;
  min: number | null;
  max: number | null;
  sum: number | null;
  avg: number | null;
  firstValue: number | null;
  lastValue: number | null;
  trendDirection: "up" | "down" | "flat" | "unknown";
  trendPct: number | null;
  topLabel: string | null;
  bottomLabel: string | null;
  columns: string[];
};

export type SavedDashboardDTO = {
  id: string;
  connectionId: string;
  title: string;
  description: string | null;
  prompt: string | null;
  spec: DashboardSpec;
  isDefault: boolean;
  isCustomGroup?: boolean;
  groupName?: string | null;
  assignedTables?: string[];
  createdAt: string;
  updatedAt: string;
};
