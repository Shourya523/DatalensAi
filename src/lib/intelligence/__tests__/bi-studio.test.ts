import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { applyWidgetFilters } from "../dashboard-stats";
import {
  buildDashboardFromTemplate,
  recommendTemplatesForSnapshot,
} from "../dashboard-templates";
import {
  ChartTypeSchema,
  DashboardSpecSchema,
  type DashboardWidgetSpec,
} from "../dashboard-types";
import { checkDashboardPageQuota } from "../../security/entitlements";
import { DatabaseSnapshotSchema, SCHEMA_CONTRACT_VERSION } from "../types";

const hrSnapshot = DatabaseSnapshotSchema.parse({
  contractVersion: SCHEMA_CONTRACT_VERSION,
  connectionId: "conn-hr",
  dialect: "postgres",
  databaseName: "employees",
  snapshotHash: "hash-hr",
  scannedAt: "2026-12-30T00:00:00.000Z",
  schemas: [{ name: "employees", comment: null, tableCount: 3 }],
  tables: [
    {
      schema: "employees",
      name: "employee",
      type: "table",
      rowCount: 300000,
      columns: [
        { name: "id", dataType: "bigint", nullable: false, ordinalPosition: 1, isPrimaryKey: true },
        { name: "department_name", dataType: "varchar", nullable: false, ordinalPosition: 2 },
        { name: "hire_date", dataType: "date", nullable: false, ordinalPosition: 3 },
        { name: "is_active", dataType: "boolean", nullable: false, ordinalPosition: 4 },
      ],
    },
    {
      schema: "employees",
      name: "salary",
      type: "table",
      rowCount: 2800000,
      columns: [
        { name: "employee_id", dataType: "bigint", nullable: false, ordinalPosition: 1, isForeignKey: true, references: { schema: "employees", table: "employee", column: "id" } },
        { name: "amount", dataType: "bigint", nullable: false, ordinalPosition: 2 },
        { name: "from_date", dataType: "date", nullable: false, ordinalPosition: 3 },
      ],
    },
    {
      schema: "employees",
      name: "department",
      type: "table",
      rowCount: 9,
      columns: [
        { name: "id", dataType: "char(4)", nullable: false, ordinalPosition: 1, isPrimaryKey: true },
        { name: "dept_name", dataType: "varchar", nullable: false, ordinalPosition: 2 },
      ],
    },
  ],
  relationships: [
    {
      sourceSchema: "employees",
      sourceTable: "salary",
      sourceColumn: "employee_id",
      targetSchema: "employees",
      targetTable: "employee",
      targetColumn: "id",
      relationType: "many_to_one",
    },
  ],
  stats: {
    schemaCount: 1,
    tableCount: 3,
    viewCount: 0,
    columnCount: 9,
    relationshipCount: 1,
    indexCount: 0,
    totalEstimatedRows: 3100009,
  },
});

describe("BI Studio Types & Templates", () => {
  it("supports all 15 visualization types in ChartTypeSchema", () => {
    const types = [
      "kpi", "bar", "hbar", "stacked_bar", "line", "area", "stacked_area",
      "pie", "donut", "scatter", "radar", "composed", "funnel", "gauge", "table",
    ];
    for (const t of types) {
      assert.equal(ChartTypeSchema.parse(t), t);
    }
  });

  it("recommends HR template strongly for an employee/salary schema", () => {
    const recs = recommendTemplatesForSnapshot(hrSnapshot);
    assert.ok(recs.length >= 6);
    const hr = recs.find((r) => r.id === "hr-people");
    assert.ok(hr?.recommended, "HR template should be recommended");
    assert.ok((hr?.matchScore ?? 0) >= 3);
  });

  it("builds valid schema-grounded DashboardSpec for templates", () => {
    for (const tplId of ["executive-overview", "hr-people", "financial-performance"]) {
      const spec = buildDashboardFromTemplate(hrSnapshot, tplId);
      const parsed = DashboardSpecSchema.parse(spec);
      assert.ok(parsed.widgets.length >= 3);
      assert.equal(parsed.pageMeta?.templateId, tplId);
    }
  });
});

describe("BI Studio Extended Filter Types", () => {
  const widget: DashboardWidgetSpec = {
    id: "w-num",
    type: "kpi",
    title: "Total Salary",
    subtitle: "",
    span: 1,
    sql: `SELECT COALESCE(SUM("amount"), 0) AS value FROM "employees"."salary"`,
    xKey: "",
    yKey: "value",
    format: "currency",
    reasoning: "",
    sourceTables: ["employees.salary"],
    filterColumns: [
      { filterId: "salary_range", columnRef: "amount" },
      { filterId: "active_only", columnRef: "is_active" },
    ],
  };

  it("parameterizes numeric_range (min/max) and boolean filters safely", () => {
    const pgRes = applyWidgetFilters(
      widget.sql,
      widget,
      { salary_range: { min: "50000", max: "120000" }, active_only: { bool: "true" } },
      "postgres"
    );
    assert.deepEqual(pgRes.params, [50000, 120000, true]);
    assert.match(pgRes.sql, /"amount" >= \$1 AND "amount" <= \$2 AND "is_active" = \$3/);

    const mysqlRes = applyWidgetFilters(
      `SELECT SUM(amount) AS value FROM salary`,
      widget,
      { salary_range: { min: "40000" } },
      "mysql"
    );
    assert.deepEqual(mysqlRes.params, [40000]);
    assert.match(mysqlRes.sql, /`amount` >= \?/);
  });
});

describe("Plan Entitlements", () => {
  it("enforces Free vs Premium dashboard page limits server-side", () => {
    const prev = process.env.DATALENS_DEFAULT_PLAN;
    try {
      process.env.DATALENS_DEFAULT_PLAN = "free";
      assert.equal(checkDashboardPageQuota(0).allowed, true);
      assert.equal(checkDashboardPageQuota(1).allowed, false);

      process.env.DATALENS_DEFAULT_PLAN = "premium";
      assert.equal(checkDashboardPageQuota(5).allowed, true);
    } finally {
      if (prev === undefined) delete process.env.DATALENS_DEFAULT_PLAN;
      else process.env.DATALENS_DEFAULT_PLAN = prev;
    }
  });
});
