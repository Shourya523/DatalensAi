import {
  bindFiltersToWidgets,
  buildDeterministicStarterDashboard,
} from "./dashboard-stats";
import {
  DASHBOARD_GENERATOR_VERSION,
  type DashboardFilterSpec,
  type DashboardSpec,
  type DashboardWidgetSpec,
} from "./dashboard-types";
import { tableKey, type DatabaseSnapshot, type TableNode } from "./types";
import { quoteIdentifier, quoteQualifiedTable } from "../security/sql-safety";

export type DashboardTemplateMeta = {
  id: string;
  name: string;
  description: string;
  icon: string;
  category: string;
  keywords: string[];
  defaultCharts: string[];
  recommended?: boolean;
  matchScore?: number;
  matchedTables?: string[];
};

const TEMPLATES: Omit<DashboardTemplateMeta, "recommended" | "matchScore" | "matchedTables">[] = [
  {
    id: "executive-overview",
    name: "Executive Overview",
    description: "Headline KPIs, monthly trajectory, distributions, and cross-table rankings.",
    icon: "layout-dashboard",
    category: "Leadership",
    keywords: ["order", "sale", "revenue", "salary", "employee", "customer", "invoice", "payment", "user"],
    defaultCharts: ["KPI", "Area", "Donut", "H-Bar"],
  },
  {
    id: "sales-revenue",
    name: "Sales & Revenue Analytics",
    description: "Order value, revenue trends, top segments, funnel, and recent transactions.",
    icon: "trending-up",
    category: "Revenue",
    keywords: ["sale", "order", "revenue", "invoice", "deal", "transaction", "cart", "checkout", "price"],
    defaultCharts: ["KPI", "Composed", "Funnel", "Bar"],
  },
  {
    id: "financial-performance",
    name: "Financial Performance",
    description: "Payroll, spend totals, average amounts, variance trends, and ledger snapshot.",
    icon: "wallet",
    category: "Finance",
    keywords: ["salary", "payroll", "payment", "ledger", "expense", "budget", "account", "invoice", "amount", "billing"],
    defaultCharts: ["KPI", "Stacked Bar", "Line", "Gauge"],
  },
  {
    id: "hr-people",
    name: "HR & People Analytics",
    description: "Headcount, department structure, compensation distribution, and title history.",
    icon: "users",
    category: "People",
    keywords: ["employee", "staff", "department", "title", "salary", "hr", "hire", "manager", "role", "attendance"],
    defaultCharts: ["KPI", "H-Bar", "Donut", "Table"],
  },
  {
    id: "inventory-ops",
    name: "Inventory & Operations",
    description: "Stock levels, fulfillment trends, supplier breakdowns, and low-stock watch table.",
    icon: "package",
    category: "Operations",
    keywords: ["inventory", "product", "stock", "warehouse", "shipment", "delivery", "supplier", "item", "sku", "order"],
    defaultCharts: ["KPI", "Bar", "Gauge", "Table"],
  },
  {
    id: "customer-insights",
    name: "Customer Insights",
    description: "Cohort growth, retention signals, segment mix, and high-value customer rankings.",
    icon: "user-check",
    category: "Growth",
    keywords: ["customer", "client", "user", "account", "member", "subscription", "lead", "segment", "review", "ticket"],
    defaultCharts: ["KPI", "Area", "Funnel", "Table"],
  },
];

function scoreTableMatch(t: TableNode, keywords: string[]): number {
  const hay = `${t.schema}.${t.name} ${t.businessDescription ?? ""} ${t.columns.map((c) => c.name).join(" ")}`.toLowerCase();
  let score = 0;
  for (const kw of keywords) {
    if (hay.includes(kw)) score += 1;
  }
  return score;
}

/**
 * Recommends dashboard templates based on the actual connected schema & column names.
 */
export function recommendTemplatesForSnapshot(snapshot: DatabaseSnapshot): DashboardTemplateMeta[] {
  const tables = snapshot.tables.filter((t) => t.type === "table" || t.type === "view");
  return TEMPLATES.map((tpl) => {
    const scored = tables
      .map((t) => ({ key: tableKey(t.schema, t.name), score: scoreTableMatch(t, tpl.keywords) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score);
    const total = scored.reduce((sum, x) => sum + x.score, 0);
    return {
      ...tpl,
      matchScore: total,
      recommended: tpl.id === "executive-overview" || total >= 3,
      matchedTables: scored.slice(0, 4).map((x) => x.key),
    };
  }).sort((a, b) => (b.matchScore ?? 0) - (a.matchScore ?? 0));
}

function isNumericCol(dt: string): boolean {
  return /(int|numeric|decimal|float|double|real|money|bigint|smallint|number)/i.test(dt);
}

function isMeasureCol(name: string, dt: string): boolean {
  if (!isNumericCol(dt)) return false;
  return !/(^id$|_id$|^emp_no$|^dept_no$|zip|postal|phone|year|month|day|index|version)/i.test(name);
}

function isDateCol(dt: string): boolean {
  return /(date|timestamp|datetime|time)/i.test(dt);
}

function isCategoryCol(name: string, dt: string): boolean {
  if (!/(char|text|enum|varchar|string)/i.test(dt)) return false;
  return !/(email|phone|password|token|secret|hash|ssn|address|url|uri|note|desc)/i.test(name);
}

function isSensitiveCol(name: string): boolean {
  return /(password|passwd|token|secret|hash|ssn|credit_card|card_num|api_key|email|phone)/i.test(name);
}

function pretty(raw: string): string {
  return raw.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Generates a real, schema-grounded DashboardSpec for the chosen template ID.
 * Uses ONLY real tables/columns from the snapshot — zero hardcoded mock queries.
 */
export function buildDashboardFromTemplate(
  snapshot: DatabaseSnapshot,
  templateId: string
): DashboardSpec {
  const tpl = TEMPLATES.find((t) => t.id === templateId);
  if (!tpl || tpl.id === "executive-overview") {
    const base = buildDeterministicStarterDashboard(snapshot);
    return {
      ...base,
      title: tpl?.name ?? "Executive Overview",
      description: tpl?.description ?? base.description,
      pageMeta: {
        icon: tpl?.icon ?? "layout-dashboard",
        templateId: tpl?.id ?? "executive-overview",
        theme: "emerald",
        bookmarks: [],
      },
    };
  }

  const dialect = snapshot.dialect;
  const rankedTables = [...snapshot.tables]
    .filter((t) => t.type === "table" || t.type === "view")
    .map((t) => ({ table: t, score: scoreTableMatch(t, tpl.keywords) }))
    .sort((a, b) => b.score - a.score);

  const focusedTables = rankedTables.filter((x) => x.score > 0).slice(0, 5).map((x) => x.table);
  const pool = focusedTables.length > 0 ? focusedTables : snapshot.tables.slice(0, 5);

  const widgets: DashboardWidgetSpec[] = [];
  const filters: DashboardFilterSpec[] = [];

  const qTable = (t: TableNode) => quoteQualifiedTable(t.schema, t.name, dialect);
  const periodExpr = (col: string) => {
    const qc = quoteIdentifier(col, dialect);
    if (dialect === "mysql") return `DATE_FORMAT(${qc}, '%Y-%m')`;
    return `TO_CHAR(DATE_TRUNC('month', ${qc}), 'YYYY-MM')`;
  };
  const castText = (expr: string) =>
    dialect === "mysql" ? `CAST(${expr} AS CHAR)` : `CAST(${expr} AS TEXT)`;

  // Filters: date_range + search + numeric_range from focused tables
  for (const t of pool) {
    const full = tableKey(t.schema, t.name);
    const dCol = t.columns.find((c) => isDateCol(c.dataType));
    if (dCol && filters.length < 4) {
      filters.push({
        id: `tpl_date_${t.name}`,
        label: `${pretty(t.name)} date`,
        type: "date_range",
        table: full,
        column: dCol.name,
        scope: "page",
      });
    }
    const cCol = t.columns.find((c) => isCategoryCol(c.name, c.dataType));
    if (cCol && filters.length < 6) {
      filters.push({
        id: `tpl_cat_${t.name}_${cCol.name}`,
        label: `${pretty(cCol.name)}`,
        type: "search",
        table: full,
        column: cCol.name,
        scope: "page",
      });
    }
    const mCol = t.columns.find((c) => isMeasureCol(c.name, c.dataType));
    if (mCol && filters.length < 7) {
      filters.push({
        id: `tpl_num_${t.name}_${mCol.name}`,
        label: `${pretty(mCol.name)} range`,
        type: "numeric_range",
        table: full,
        column: mCol.name,
        scope: "page",
      });
    }
  }

  // 1. KPIs (up to 4 high-signal KPIs)
  for (const t of pool) {
    if (widgets.filter((w) => w.type === "kpi").length >= 4) break;
    const measure = t.columns.find((c) => isMeasureCol(c.name, c.dataType));
    if (measure) {
      const qm = quoteIdentifier(measure.name, dialect);
      widgets.push({
        id: `tpl-kpi-sum-${t.name}-${measure.name}`,
        type: "kpi",
        section: "kpis",
        title: `Total ${pretty(measure.name)}`,
        subtitle: `${t.name} · sum`,
        span: 1,
        sql: `SELECT COALESCE(SUM(${qm}), 0) AS value FROM ${qTable(t)}`,
        xKey: "",
        yKey: "value",
        format: /(amount|salary|price|revenue|cost|total|pay)/i.test(measure.name) ? "currency" : "compact",
        reasoning: `Headline total for ${tpl.name}.`,
        sourceTables: [tableKey(t.schema, t.name)],
        filterColumns: [],
        appearance: { palette: "emerald", accentBorder: true },
      });
    }
    if (widgets.filter((w) => w.type === "kpi").length >= 4) break;
    widgets.push({
      id: `tpl-kpi-cnt-${t.name}`,
      type: "kpi",
      section: "kpis",
      title: `Total ${pretty(t.name)}`,
      subtitle: "Live record count",
      span: 1,
      sql: `SELECT COUNT(*) AS value FROM ${qTable(t)}`,
      xKey: "",
      yKey: "value",
      format: "compact",
      reasoning: `Core entity volume for ${tpl.name}.`,
      sourceTables: [tableKey(t.schema, t.name)],
      filterColumns: [],
    });
  }

  // 2. Trend chart (Area / Line)
  for (const t of pool) {
    if (widgets.filter((w) => w.section === "trends").length >= 2) break;
    const dCol = t.columns.find((c) => isDateCol(c.dataType));
    if (!dCol) continue;
    const measure = t.columns.find((c) => isMeasureCol(c.name, c.dataType));
    const pe = periodExpr(dCol.name);
    const valExpr = measure
      ? `COALESCE(SUM(${quoteIdentifier(measure.name, dialect)}), 0)`
      : `COUNT(*)`;
    const isFirst = widgets.filter((w) => w.section === "trends").length === 0;
    widgets.push({
      id: `tpl-trend-${t.name}`,
      type: isFirst ? "area" : "line",
      section: "trends",
      title: `${pretty(t.name)} Monthly ${measure ? pretty(measure.name) : "Volume"}`,
      subtitle: `Grouped by ${dCol.name}`,
      span: 2,
      sql: `SELECT ${pe} AS period, ${valExpr} AS value FROM ${qTable(t)} WHERE ${quoteIdentifier(dCol.name, dialect)} IS NOT NULL GROUP BY 1 ORDER BY 1 ASC LIMIT 36`,
      xKey: "period",
      yKey: "value",
      format: measure && /(amount|salary|price|revenue|cost|pay)/i.test(measure.name) ? "currency" : "compact",
      reasoning: `Tracks ${tpl.name} trajectory over time.`,
      sourceTables: [tableKey(t.schema, t.name)],
      filterColumns: [],
      appearance: { palette: tpl.id === "financial-performance" ? "ocean" : "emerald", showGrid: true },
    });
  }

  // 3. Breakdowns using rich visual variety (Donut, H-Bar, Funnel)
  const breakdownTypes: DashboardWidgetSpec["type"][] =
    tpl.id === "sales-revenue" || tpl.id === "customer-insights"
      ? ["funnel", "donut", "hbar"]
      : ["donut", "hbar", "bar"];

  let bIdx = 0;
  for (const t of pool) {
    if (bIdx >= 3) break;
    const cCol = t.columns.find((c) => isCategoryCol(c.name, c.dataType));
    if (!cCol) continue;
    const measure = t.columns.find((c) => isMeasureCol(c.name, c.dataType));
    const qc = quoteIdentifier(cCol.name, dialect);
    const wType = breakdownTypes[bIdx % breakdownTypes.length];
    bIdx++;
    widgets.push({
      id: `tpl-bd-${t.name}-${cCol.name}`,
      type: wType,
      section: "breakdowns",
      title: `${pretty(t.name)} by ${pretty(cCol.name)}`,
      subtitle: measure ? `Sum of ${measure.name}` : "Record count",
      span: 2,
      sql: `SELECT COALESCE(${castText(qc)}, 'Unknown') AS category, ${measure ? `COALESCE(SUM(${quoteIdentifier(measure.name, dialect)}), 0)` : "COUNT(*)"} AS value FROM ${qTable(t)} GROUP BY 1 ORDER BY 2 DESC LIMIT ${wType === "donut" ? 8 : 10}`,
      xKey: "category",
      yKey: "value",
      format: measure && /(amount|salary|price|revenue|cost|pay)/i.test(measure.name) ? "currency" : "compact",
      reasoning: `Key segmentation for ${tpl.name}.`,
      sourceTables: [tableKey(t.schema, t.name)],
      filterColumns: [],
      appearance: { showLegend: true, palette: tpl.id === "hr-people" ? "violet" : "default" },
    });
  }

  // 4. Snapshot Table (non-PII columns only)
  const primary = pool[0];
  if (primary) {
    const safeCols = primary.columns.filter((c) => !isSensitiveCol(c.name)).slice(0, 7);
    if (safeCols.length > 0) {
      widgets.push({
        id: `tpl-table-${primary.name}`,
        type: "table",
        section: "snapshots",
        title: `${pretty(primary.name)} Snapshot`,
        subtitle: "Searchable, sortable table · PII excluded",
        span: 4,
        sql: `SELECT ${safeCols.map((c) => quoteIdentifier(c.name, dialect)).join(", ")} FROM ${qTable(primary)} LIMIT 100`,
        xKey: "",
        yKey: "",
        format: "number",
        reasoning: `Inspect non-sensitive records driving ${tpl.name}.`,
        sourceTables: [tableKey(primary.schema, primary.name)],
        filterColumns: [],
      });
    }
  }

  if (widgets.length === 0) {
    return buildDeterministicStarterDashboard(snapshot);
  }

  return {
    title: tpl.name,
    description: tpl.description,
    generatedBy: "deterministic",
    generatorVersion: DASHBOARD_GENERATOR_VERSION,
    pageMeta: {
      icon: tpl.icon,
      templateId: tpl.id,
      theme: tpl.id === "financial-performance" ? "ocean" : "emerald",
      bookmarks: [],
    },
    filters,
    widgets: bindFiltersToWidgets(widgets, filters),
  };
}
