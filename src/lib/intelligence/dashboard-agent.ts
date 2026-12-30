import { google } from "@ai-sdk/google";
import { generateText, stepCountIs, tool, zodSchema } from "ai";
import { z } from "zod";
import { assertNoRowLevelData, getPrimaryGeminiModel } from "./ai";
import { bindFiltersToWidgets, buildDeterministicStarterDashboard } from "./dashboard-stats";
import {
  DASHBOARD_GENERATOR_VERSION,
  DashboardSectionSchema,
  type ChartType,
  type DashboardFilterSpec,
  type DashboardSection,
  type DashboardSpec,
  type DashboardWidgetSpec,
} from "./dashboard-types";
import { validateSqlAgainstSnapshot } from "./sql-validator";
import { tableKey, type DatabaseSnapshot } from "./types";

export const DASHBOARD_CHART_TOOL_NAMES = [
  "get_data_dictionary",
  "validate_widget_sql",
  "add_dashboard_filter",
  "create_kpi_card",
  "create_bar_chart",
  "create_line_chart",
  "create_area_chart",
  "create_pie_chart",
  "create_scatter_chart",
  "create_radar_chart",
  "create_composed_chart",
  "create_table_widget",
] as const;

const DEFAULT_SECTION: Record<ChartType, DashboardSection> = {
  kpi: "kpis",
  gauge: "kpis",
  text: "kpis",
  area: "trends",
  stacked_area: "trends",
  line: "trends",
  composed: "trends",
  waterfall: "trends",
  pie: "breakdowns",
  donut: "breakdowns",
  bar: "breakdowns",
  hbar: "breakdowns",
  stacked_bar: "breakdowns",
  funnel: "breakdowns",
  treemap: "breakdowns",
  scatter: "relationships",
  radar: "relationships",
  heatmap: "relationships",
  matrix: "snapshots",
  table: "snapshots",
};

function makeChartTool(
  type: ChartType,
  description: string,
  snapshot: DatabaseSnapshot,
  widgets: DashboardWidgetSpec[]
) {
  return tool({
    description,
    inputSchema: zodSchema(
      z.object({
        title: z.string().min(1).describe("Concise executive widget title"),
        subtitle: z.string().optional().describe("Short explanation of the metric or grouping"),
        section: DashboardSectionSchema.optional().describe(
          "Logical dashboard section: kpis, trends, breakdowns, relationships, or snapshots"
        ),
        span: z
          .union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)])
          .optional()
          .describe("Grid width out of 4 columns (1 for KPI, 2 for standard charts, 4 for full-width table)"),
        sql: z.string().describe("Read-only aggregate SQL using ONLY exact schema/table/column names from get_data_dictionary"),
        xKey: z.string().optional().describe("Exact SQL alias/column name for X-axis or Pie category"),
        yKey: z.string().optional().describe("Exact SQL alias/column name for primary numeric measure"),
        yKey2: z.string().optional().describe("Optional second numeric alias for composed/multi-series/radar charts"),
        format: z.enum(["number", "currency", "percent", "compact"]).optional(),
        reasoning: z.string().optional().describe("Why this chart helps understand the database"),
        filterMappings: z
          .array(
            z.object({
              filterId: z.string(),
              columnRef: z.string().describe("Exact column or alias.column in the SQL query"),
            })
          )
          .optional(),
      })
    ),
    execute: async (input) => {
      const validation = validateSqlAgainstSnapshot(input.sql, snapshot, snapshot.dialect, 250);
      if (!validation.valid) {
        return {
          added: false,
          error: validation.errors.join(" "),
          hint: "Fix table names using exact names from get_data_dictionary and ensure read-only SELECT/WITH SQL.",
        };
      }

      const id = `${type}-${widgets.length + 1}`;
      const widget: DashboardWidgetSpec = {
        id,
        type,
        section: input.section ?? DEFAULT_SECTION[type],
        title: input.title,
        subtitle: input.subtitle ?? "",
        span: input.span ?? (type === "kpi" ? 1 : type === "table" ? 4 : 2),
        sql: validation.safeSql,
        xKey: input.xKey ?? "",
        yKey: input.yKey ?? (type === "kpi" ? "value" : ""),
        yKey2: input.yKey2,
        format: input.format ?? (type === "kpi" ? "compact" : "number"),
        reasoning: input.reasoning ?? "",
        sourceTables: validation.referencedTables,
        filterColumns: input.filterMappings ?? [],
      };
      widgets.push(widget);
      return {
        added: true,
        widgetId: id,
        type,
        validatedSql: validation.safeSql,
      };
    },
  });
}

/**
 * Runs the Zero-Row Privacy AI Dashboard Builder Agent using dedicated chart tools.
 * - Reads ONLY canonical metadata & data dictionary descriptions (ZERO raw rows).
 * - Unrestricted insight breadth: covers every meaningful table, metric, trend, breakdown,
 *   FK join, correlation, and non-PII table snapshot in the first go.
 * - Every chart tool validates its SQL against the real schema before accepting the widget.
 * - Falls back cleanly to the comprehensive deterministic dashboard if the LLM fails or emits 0 valid widgets.
 */
export async function generateDashboardWithAgent(
  snapshot: DatabaseSnapshot,
  userPrompt?: string
): Promise<DashboardSpec> {
  if (!process.env.GEMINI_API_KEY && !process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
    return buildDeterministicStarterDashboard(snapshot);
  }
  if (process.env.GEMINI_API_KEY && !process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
    process.env.GOOGLE_GENERATIVE_AI_API_KEY = process.env.GEMINI_API_KEY;
  }

  const widgets: DashboardWidgetSpec[] = [];
  const filters: DashboardFilterSpec[] = [];
  const validTableNames = new Set(snapshot.tables.map((t) => t.name.toLowerCase()));
  const validFullNames = new Set(snapshot.tables.map((t) => tableKey(t.schema, t.name).toLowerCase()));

  const tools = {
    get_data_dictionary: tool({
      description:
        "Retrieve the canonical Data Dictionary metadata (schemas, tables, columns, data types, PK/FK, descriptions, estimated row counts). Contains ZERO row-level data.",
      inputSchema: zodSchema(z.object({})),
      execute: async () => {
        const payload = {
          dialect: snapshot.dialect,
          databaseName: snapshot.databaseName,
          tables: snapshot.tables.map((t) => ({
            schema: t.schema,
            name: t.name,
            type: t.type,
            estimatedRowCount: t.rowCount,
            description: t.businessDescription ?? t.comment ?? null,
            columns: t.columns.map((c) => ({
              name: c.name,
              dataType: c.dataType,
              isPrimaryKey: c.isPrimaryKey,
              isForeignKey: c.isForeignKey,
              references: c.references
                ? `${c.references.schema}.${c.references.table}.${c.references.column}`
                : null,
              semanticType: c.semanticType,
              description: c.businessDescription ?? c.comment ?? null,
            })),
          })),
          relationships: snapshot.relationships.map((r) => ({
            from: `${r.sourceSchema}.${r.sourceTable}.${r.sourceColumn}`,
            to: `${r.targetSchema}.${r.targetTable}.${r.targetColumn}`,
            type: r.relationType,
          })),
        };
        assertNoRowLevelData(payload);
        return payload;
      },
    }),

    validate_widget_sql: tool({
      description: "Pre-check a SQL query for read-only safety and real table existence without executing it.",
      inputSchema: zodSchema(z.object({ sql: z.string() })),
      execute: async ({ sql }) =>
        validateSqlAgainstSnapshot(sql, snapshot, snapshot.dialect, 250),
    }),

    add_dashboard_filter: tool({
      description: "Add an interactive global filter (date_range, search, or select) bound to a real table and column.",
      inputSchema: zodSchema(
        z.object({
          id: z.string().min(1),
          label: z.string().min(1),
          type: z.enum(["date_range", "search", "select"]),
          table: z.string().min(1),
          column: z.string().min(1),
          options: z.array(z.string()).optional(),
        })
      ),
      execute: async (input) => {
        const lower = input.table.toLowerCase();
        const shortName = lower.includes(".") ? lower.split(".").pop()! : lower;
        const tableObj = snapshot.tables.find(
          (t) =>
            tableKey(t.schema, t.name).toLowerCase() === lower ||
            t.name.toLowerCase() === shortName
        );
        if (!tableObj || (!validFullNames.has(lower) && !validTableNames.has(shortName))) {
          return { added: false, error: `Table "${input.table}" does not exist in schema.` };
        }
        const colExists = tableObj.columns.some(
          (c) => c.name.toLowerCase() === input.column.toLowerCase()
        );
        if (!colExists) {
          return {
            added: false,
            error: `Column "${input.column}" does not exist on table "${tableObj.name}".`,
          };
        }
        if (filters.length >= 12) {
          return { added: false, error: "Maximum 12 global filters reached." };
        }
        if (filters.some((f) => f.id === input.id)) {
          return { added: false, error: `Filter ID "${input.id}" already exists.` };
        }
        filters.push({
          ...input,
          table: tableKey(tableObj.schema, tableObj.name),
        });
        return { added: true, filterId: input.id };
      },
    }),

    create_kpi_card: makeChartTool(
      "kpi",
      "Create a single KPI metric card (SQL should return one row with numeric column alias `value`). Use span=1, section='kpis'.",
      snapshot,
      widgets
    ),
    create_bar_chart: makeChartTool(
      "bar",
      "Create a Bar Chart for comparing categories, FK join rankings, or numeric metrics by segment. Always include ORDER BY and LIMIT.",
      snapshot,
      widgets
    ),
    create_line_chart: makeChartTool(
      "line",
      "Create a Line Chart for time-series or sequential trends.",
      snapshot,
      widgets
    ),
    create_area_chart: makeChartTool(
      "area",
      "Create an Area Chart for volume/cumulative trends over time.",
      snapshot,
      widgets
    ),
    create_pie_chart: makeChartTool(
      "pie",
      "Create a Pie/Donut Chart for composition/share across 2-8 distinct categories.",
      snapshot,
      widgets
    ),
    create_scatter_chart: makeChartTool(
      "scatter",
      "Create a Scatter Plot comparing two numeric columns (xKey and yKey must both be numeric).",
      snapshot,
      widgets
    ),
    create_radar_chart: makeChartTool(
      "radar",
      "Create a Radar Chart comparing metrics (yKey and optionally yKey2) across 3-8 categories.",
      snapshot,
      widgets
    ),
    create_composed_chart: makeChartTool(
      "composed",
      "Create a Composed Bar + Line Chart comparing two numeric measures (yKey and yKey2) across xKey.",
      snapshot,
      widgets
    ),
    create_table_widget: makeChartTool(
      "table",
      "Create a clean summary Table widget (exclude sensitive columns like passwords, tokens, emails, phones). Use span=4, section='snapshots'.",
      snapshot,
      widgets
    ),
  };

  const goal =
    userPrompt?.trim() ||
    "Build a comprehensive, exhaustive executive & analytical dashboard covering EVERY meaningful business table, relationship, metric, trend, breakdown, correlation, and non-PII table snapshot in this database. Do not hold back insights.";

  const systemPrompt = `You are DataLens AI Dashboard Architect — operating in STRICT ZERO-ROW PRIVACY MODE.

DIALECT: ${snapshot.dialect}
PRIVACY GUARANTEE: You see ONLY the structural Data Dictionary (tables, columns, types, PK/FK, descriptions, estimated row counts). You NEVER see raw row values.

INSTRUCTIONS:
1. Call \`get_data_dictionary\` FIRST.
2. Map out ALL core business tables, their numeric measures, temporal columns, categorical dimensions, and foreign-key relationships. Ignore internal auth/migration tables unless requested.
3. Add comprehensive global filters via \`add_dashboard_filter\` (date_range on every key temporal column + search/select on key status/category columns).
4. **DO NOT artificially restrict the number of charts or insights!** Build EVERY genuinely useful insight supported by the schema in the first go, calling tools in parallel batches when possible:
   - \`kpis\`: Create ONLY high-signal, executive business KPIs (4–8 total). Prioritize financial/operational sums & averages (e.g., Total Salary, Average Salary, Total Expenditure, Total Revenue, Order Value) and core primary entity counts (e.g., Total Employees, Total Customers, Total Orders, Total Departments). NEVER create noisy KPIs for lookup/junction/mapping tables (like titles, roles, department_employee, tags, logs) or generic/identifier columns (like emp_no, dept_no, code, or raw "value").
   - \`trends\`: Monthly volume area/line charts AND composed (bar volume + line measure) charts for every table with dates.
   - \`breakdowns\`: Pie/bar distributions for categorical columns, measure-by-category aggregations (e.g., total amount by status), and record volume across tables.
   - \`relationships\`: Cross-table FK JOIN rankings (bar charts linking child → parent tables), scatter correlations for numeric pairs, and radar multi-metric comparisons.
   - \`snapshots\`: Clean non-PII summary table widgets for primary tables.
5. Rules for SQL in every widget:
   - Strictly read-only SELECT / WITH queries valid for **${snapshot.dialect}**.
   - Use exact schema/table/column names from \`get_data_dictionary\` (never invent a single column or table!).
   - For Postgres, qualify non-public schemas and use \`TO_CHAR(DATE_TRUNC('month', col), 'YYYY-MM')\` for monthly grouping.
   - For MySQL, use \`DATE_FORMAT(col, '%Y-%m')\`.
   - Never select password, token, secret, ssn, card, email, or phone columns in table widgets.
   - Give every chart clean output column aliases matching \`xKey\`, \`yKey\`, \`yKey2\`.
   - Keep \`GROUP BY\` valid for strict SQL mode.
6. After creating all widgets, return a concise 1-sentence summary of the dashboard scope.`;

  try {
    const result = await generateText({
      model: google(getPrimaryGeminiModel()),
      system: systemPrompt,
      prompt: goal,
      tools,
      stopWhen: stepCountIs(30),
      temperature: 0.15,
    });

    if (widgets.length === 0) {
      return buildDeterministicStarterDashboard(snapshot);
    }

    const boundWidgets = bindFiltersToWidgets(widgets, filters);

    return {
      title: userPrompt?.trim()
        ? userPrompt.trim().slice(0, 64)
        : `${snapshot.databaseName || "Database"} Complete Intelligence`,
      description:
        result.text?.trim().slice(0, 260) ||
        `Built with ${boundWidgets.length} verified insights across ${snapshot.stats.tableCount} tables (Zero-Row Privacy Mode).`,
      generatedBy: "ai_agent",
      generatorVersion: DASHBOARD_GENERATOR_VERSION,
      filters,
      widgets: boundWidgets,
    };
  } catch (err) {
    console.warn("[Dashboard Agent] Falling back to deterministic starter dashboard:", err);
    return buildDeterministicStarterDashboard(snapshot);
  }
}
