import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyTemporalDrillLevel,
  buildExcelWorkbookXml,
  buildPivotMatrix,
  resolveRelativeDatePreset,
  supportsTemporalDrill,
} from "../bi-analytics";
import { ChartTypeSchema } from "../dashboard-types";

describe("Power BI Phase 2 Analytics Helpers", () => {
  it("accepts all 20 visualization & analytical widget types", () => {
    const all20 = [
      "kpi", "bar", "hbar", "stacked_bar", "line", "area", "stacked_area",
      "pie", "donut", "scatter", "radar", "composed", "funnel", "gauge",
      "treemap", "heatmap", "waterfall", "matrix", "table", "text",
    ];
    for (const t of all20) {
      assert.equal(ChartTypeSchema.parse(t), t);
    }
  });

  it("resolves relative date presets deterministically", () => {
    const fixed = new Date(2026, 11, 30); // 2026-12-30
    assert.deepEqual(resolveRelativeDatePreset("7d", fixed), {
      from: "2026-12-24",
      to: "2026-12-30",
    });
    assert.deepEqual(resolveRelativeDatePreset("ytd", fixed), {
      from: "2026-01-01",
      to: "2026-12-30",
    });
    assert.deepEqual(resolveRelativeDatePreset("all", fixed), {
      from: "",
      to: "",
    });
  });

  it("detects and rewrites temporal drill-down SQL across Postgres & MySQL", () => {
    const pgSql = `SELECT TO_CHAR(DATE_TRUNC('month', "from_date"), 'YYYY-MM') AS period, COUNT(*) AS count FROM "employees"."salary" GROUP BY 1`;
    assert.equal(supportsTemporalDrill(pgSql), true);
    assert.match(applyTemporalDrillLevel(pgSql, "year", "postgres"), /DATE_TRUNC\('year'/);
    assert.match(applyTemporalDrillLevel(pgSql, "quarter", "postgres"), /YYYY-"Q"Q/);
    assert.match(applyTemporalDrillLevel(pgSql, "day", "postgres"), /'YYYY-MM-DD'/);

    const mysqlSql = `SELECT DATE_FORMAT(created_at, '%Y-%m') AS period, COUNT(*) AS c FROM orders GROUP BY 1`;
    assert.equal(supportsTemporalDrill(mysqlSql), true);
    assert.match(applyTemporalDrillLevel(mysqlSql, "quarter", "mysql"), /QUARTER\(created_at\)/);
    assert.match(applyTemporalDrillLevel(mysqlSql, "year", "mysql"), /'%Y'/);

    assert.equal(supportsTemporalDrill("SELECT COUNT(*) FROM orders"), false);
  });

  it("computes pivot matrix cells, row/col subtotals, grand total, and min/max bounds", () => {
    const rows = [
      { dept: "Sales", qtr: "Q1", revenue: 100 },
      { dept: "Sales", qtr: "Q2", revenue: 200 },
      { dept: "HR", qtr: "Q1", revenue: 50 },
      { dept: "HR", qtr: "Q2", revenue: 150 },
    ];
    const pivot = buildPivotMatrix(rows, { rowKey: "dept", colKey: "qtr", valKey: "revenue", agg: "sum" });
    assert.deepEqual(pivot.rows, ["Sales", "HR"]);
    assert.equal(pivot.cells.Sales.Q1, 100);
    assert.equal(pivot.cells.HR.Q2, 150);
    assert.equal(pivot.rowTotals.Sales, 300);
    assert.equal(pivot.colTotals.Q1, 150);
    assert.equal(pivot.grandTotal, 500);
    assert.equal(pivot.minCell, 50);
    assert.equal(pivot.maxCell, 200);
  });

  it("generates valid multi-sheet SpreadsheetML Excel XML with escaping", () => {
    const xml = buildExcelWorkbookXml([
      { name: "Sales & Ops / Q1", rows: [{ item: "A < B", amount: 42 }] },
      { name: "Sales & Ops / Q1", rows: [{ item: "C", amount: 99 }] },
    ]);
    assert.match(xml, /<\?mso-application progid="Excel\.Sheet"\?>/);
    assert.match(xml, /<Data ss:Type="String">A &lt; B<\/Data>/);
    assert.match(xml, /<Data ss:Type="Number">42<\/Data>/);
    assert.equal((xml.match(/<Worksheet /g) ?? []).length, 2);
  });
});
