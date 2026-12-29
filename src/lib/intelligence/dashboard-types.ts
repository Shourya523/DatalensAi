import { z } from "zod";

export const DASHBOARD_GENERATOR_VERSION = 4;

export const ChartTypeSchema = z.enum([
  "kpi",
  "bar",
  "line",
  "area",
  "pie",
  "scatter",
  "radar",
  "composed",
  "table",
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

export const DashboardFilterSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  type: z.enum(["date_range", "search", "select"]),
  table: z.string().min(1),
  column: z.string().min(1),
  options: z.array(z.string()).optional(),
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

export const DashboardSpecSchema = z.object({
  title: z.string().min(1),
  description: z.string().default(""),
  generatedBy: z.enum(["ai_agent", "deterministic"]).default("ai_agent"),
  generatorVersion: z.number().int().optional(),
  sectionOrder: z.array(DashboardSectionSchema).optional(),
  sectionTitles: z.record(z.string(), z.string()).optional(),
  filters: z.array(DashboardFilterSchema).default([]),
  widgets: z.array(DashboardWidgetSchema).min(1),
});
export type DashboardSpec = z.infer<typeof DashboardSpecSchema>;

export type FilterValueMap = Record<string, { from?: string; to?: string; value?: string }>;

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
