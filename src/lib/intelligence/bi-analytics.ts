import type { DbDialect } from "./types";

export type DrillLevel = "year" | "quarter" | "month" | "day";
export type RelativeDatePreset = "7d" | "30d" | "90d" | "ytd" | "12m" | "all";
export type MatrixAgg = "sum" | "avg" | "count";

export type PivotMatrixResult = {
  rowKey: string;
  colKey: string;
  valKey: string;
  rows: string[];
  cols: string[];
  cells: Record<string, Record<string, number>>;
  rowTotals: Record<string, number>;
  colTotals: Record<string, number>;
  grandTotal: number;
  minCell: number;
  maxCell: number;
};

function fmtIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/**
 * Resolves Power BI-style relative date presets into exact parameterized YYYY-MM-DD bounds.
 */
export function resolveRelativeDatePreset(
  preset: RelativeDatePreset,
  now: Date = new Date()
): { from?: string; to?: string } {
  if (preset === "all") return { from: "", to: "" };
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const start = new Date(end);

  switch (preset) {
    case "7d":
      start.setDate(start.getDate() - 6);
      break;
    case "30d":
      start.setDate(start.getDate() - 29);
      break;
    case "90d":
      start.setDate(start.getDate() - 89);
      break;
    case "ytd":
      start.setMonth(0, 1);
      break;
    case "12m":
      start.setFullYear(start.getFullYear() - 1);
      break;
  }

  return { from: fmtIsoDate(start), to: fmtIsoDate(end) };
}

/**
 * Detects whether a widget SQL contains a temporal truncation expression suitable
 * for interactive Year → Quarter → Month → Day drill-down.
 */
export function supportsTemporalDrill(sql: string): boolean {
  return (
    /TO_CHAR\s*\(\s*DATE_TRUNC\s*\(\s*'(year|quarter|month|day)'/i.test(sql) ||
    /DATE_TRUNC\s*\(\s*'(year|quarter|month|day)'/i.test(sql) ||
    /DATE_FORMAT\s*\([^,]+,\s*'%Y(-%m(-%d)?)?'\s*\)/i.test(sql)
  );
}

/**
 * Safely rewrites temporal truncation grain in a validated SQL query for drill-down.
 */
export function applyTemporalDrillLevel(
  sql: string,
  level: DrillLevel,
  dialect: DbDialect
): string {
  if (dialect === "mysql") {
    if (level === "quarter") {
      return sql.replace(
        /DATE_FORMAT\s*\(([^,]+),\s*'%Y(?:-%m(?:-%d)?)?'\s*\)/gi,
        `CONCAT(YEAR($1), '-Q', QUARTER($1))`
      );
    }
    const fmt =
      level === "year" ? "%Y" : level === "day" ? "%Y-%m-%d" : "%Y-%m";
    return sql.replace(
      /DATE_FORMAT\s*\(([^,]+),\s*'%Y(?:-%m(?:-%d)?)?'\s*\)/gi,
      `DATE_FORMAT($1, '${fmt}')`
    );
  }

  // Postgres & Snowflake
  const pgFmt =
    level === "year"
      ? "YYYY"
      : level === "quarter"
        ? `YYYY-"Q"Q`
        : level === "day"
          ? "YYYY-MM-DD"
          : "YYYY-MM";

  let out = sql.replace(
    /TO_CHAR\s*\(\s*DATE_TRUNC\s*\(\s*'(?:year|quarter|month|day)'\s*,\s*([^)]+?)\s*\)\s*,\s*'[^']+'\s*\)/gi,
    `TO_CHAR(DATE_TRUNC('${level}', $1), '${pgFmt}')`
  );
  if (out === sql) {
    out = sql.replace(
      /DATE_TRUNC\s*\(\s*'(?:year|quarter|month|day)'\s*,\s*([^)]+?)\s*\)/gi,
      `DATE_TRUNC('${level}', $1)`
    );
  }
  return out;
}

/**
 * Computes a complete Pivot Matrix with row/column grouping, aggregation,
 * subtotals, grand total, and min/max bounds for conditional color scales & data bars.
 */
export function buildPivotMatrix(
  data: Record<string, unknown>[],
  opts: {
    rowKey?: string;
    colKey?: string;
    valKey?: string;
    agg?: MatrixAgg;
    maxRows?: number;
    maxCols?: number;
  } = {}
): PivotMatrixResult {
  const sample = data[0] ?? {};
  const keys = Object.keys(sample);
  const isNum = (k: string) => {
    const v = sample[k];
    return typeof v === "number" || (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)));
  };
  const nonNumKeys = keys.filter((k) => !isNum(k));
  const numKeys = keys.filter(isNum);

  const rowKey = (opts.rowKey && keys.includes(opts.rowKey) ? opts.rowKey : nonNumKeys[0]) ?? keys[0] ?? "row";
  const colKey =
    (opts.colKey && keys.includes(opts.colKey) ? opts.colKey : nonNumKeys.find((k) => k !== rowKey)) ??
    keys.find((k) => k !== rowKey && k !== numKeys[0]) ??
    "Metric";
  const valKey =
    (opts.valKey && keys.includes(opts.valKey) ? opts.valKey : numKeys[0]) ??
    keys.find((k) => k !== rowKey && k !== colKey) ??
    rowKey;
  const agg = opts.agg ?? "sum";

  const bucketSum: Record<string, Record<string, number>> = {};
  const bucketCnt: Record<string, Record<string, number>> = {};
  const rowSet = new Set<string>();
  const colSet = new Set<string>();

  for (const row of data) {
    const rk = String(row[rowKey] ?? "—");
    const ck = colKey === "Metric" && !keys.includes("Metric") ? valKey : String(row[colKey] ?? "—");
    const rawNum = Number(row[valKey]);
    const val = Number.isFinite(rawNum) ? rawNum : 0;

    rowSet.add(rk);
    colSet.add(ck);
    if (!bucketSum[rk]) {
      bucketSum[rk] = {};
      bucketCnt[rk] = {};
    }
    bucketSum[rk][ck] = (bucketSum[rk][ck] ?? 0) + val;
    bucketCnt[rk][ck] = (bucketCnt[rk][ck] ?? 0) + 1;
  }

  const maxRows = opts.maxRows ?? 25;
  const maxCols = opts.maxCols ?? 12;

  const colTotalsAll: Array<[string, number]> = Array.from(colSet).map((c) => {
    let total = 0;
    for (const r of rowSet) {
      total += agg === "count" ? (bucketCnt[r]?.[c] ?? 0) : (bucketSum[r]?.[c] ?? 0);
    }
    return [c, total];
  });
  const cols = colTotalsAll
    .sort((a, b) => b[1] - a[1])
    .slice(0, maxCols)
    .map(([c]) => c);

  const cells: Record<string, Record<string, number>> = {};
  const rowTotals: Record<string, number> = {};
  let minCell = Infinity;
  let maxCell = -Infinity;

  for (const r of rowSet) {
    cells[r] = {};
    let rSum = 0;
    let rCnt = 0;
    for (const c of cols) {
      const cnt = bucketCnt[r]?.[c] ?? 0;
      const sum = bucketSum[r]?.[c] ?? 0;
      const v =
        cnt === 0 ? 0 : agg === "count" ? cnt : agg === "avg" ? sum / cnt : sum;
      cells[r][c] = v;
      if (cnt > 0) {
        if (v < minCell) minCell = v;
        if (v > maxCell) maxCell = v;
      }
      rSum += agg === "count" ? cnt : sum;
      rCnt += cnt;
    }
    rowTotals[r] = rCnt === 0 ? 0 : agg === "avg" ? rSum / rCnt : rSum;
  }

  const rows = Array.from(rowSet)
    .sort((a, b) => (rowTotals[b] ?? 0) - (rowTotals[a] ?? 0))
    .slice(0, maxRows);

  const colTotals: Record<string, number> = {};
  let grandSum = 0;
  let grandCnt = 0;
  for (const c of cols) {
    let cs = 0;
    let cc = 0;
    for (const r of rows) {
      const cnt = bucketCnt[r]?.[c] ?? 0;
      cs += agg === "count" ? cnt : (bucketSum[r]?.[c] ?? 0);
      cc += cnt;
    }
    colTotals[c] = cc === 0 ? 0 : agg === "avg" ? cs / cc : cs;
    grandSum += cs;
    grandCnt += cc;
  }

  const grandTotal =
    grandCnt === 0 ? 0 : agg === "avg" ? grandSum / grandCnt : grandSum;

  return {
    rowKey,
    colKey,
    valKey,
    rows,
    cols,
    cells,
    rowTotals,
    colTotals,
    grandTotal,
    minCell: Number.isFinite(minCell) ? minCell : 0,
    maxCell: Number.isFinite(maxCell) ? maxCell : 0,
  };
}

/**
 * Generates a real multi-sheet Excel XML SpreadsheetML workbook (.xls) with zero
 * external dependencies — opens natively in Microsoft Excel, Google Sheets & LibreOffice.
 */
export function buildExcelWorkbookXml(
  sheets: Array<{ name: string; rows: Record<string, unknown>[] }>
): string {
  const escXml = (raw: unknown) =>
    String(raw ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  const safeSheetName = (raw: string, idx: number) =>
    (raw.replace(/[\\/?*[\]:]/g, " ").trim().slice(0, 28) || `Sheet${idx + 1}`);

  const usedNames = new Set<string>();
  const worksheets = sheets
    .filter((s) => s.rows.length > 0)
    .map((s, idx) => {
      let name = safeSheetName(s.name, idx);
      let n = 2;
      while (usedNames.has(name)) {
        name = `${safeSheetName(s.name, idx).slice(0, 24)} ${n++}`;
      }
      usedNames.add(name);

      const cols = Object.keys(s.rows[0] ?? {});
      const headerRow = `<Row>${cols
        .map((c) => `<Cell><Data ss:Type="String">${escXml(c)}</Data></Cell>`)
        .join("")}</Row>`;
      const dataRows = s.rows
        .map(
          (row) =>
            `<Row>${cols
              .map((c) => {
                const v = row[c];
                const isNum = typeof v === "number" && Number.isFinite(v);
                return `<Cell><Data ss:Type="${isNum ? "Number" : "String"}">${escXml(
                  v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : v
                )}</Data></Cell>`;
              })
              .join("")}</Row>`
        )
        .join("");

      return `<Worksheet ss:Name="${escXml(name)}"><Table>${headerRow}${dataRows}</Table></Worksheet>`;
    });

  return `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
${worksheets.join("\n")}
</Workbook>`;
}
