import { validateReadOnlySql } from "@/src/lib/security/sql-safety";
import type { BenchmarkQuestion } from "./datasets";

export type FailureCategory =
  | "incorrect_schema"
  | "incorrect_entity"
  | "missing_relationship"
  | "incorrect_join"
  | "incorrect_aggregation"
  | "incorrect_filtering"
  | "syntax_error"
  | "wrong_dialect"
  | "ambiguous_request"
  | "insufficient_context"
  | "reasoning_error"
  | "timeout";

function normalizeValue(v: unknown): string {
  if (v === null || v === undefined) return "__NULL__";
  if (typeof v === "number") return Number.isFinite(v) ? v.toFixed(4) : String(v);
  if (typeof v === "boolean") return v ? "true" : "false";
  return String(v).trim().toLowerCase();
}

/**
 * Compares two SQL result sets for equivalence:
 * - Column-name/order insensitive (compares sorted value tuples per row)
 * - Row-order insensitive unless `orderSensitive` is true
 * - Floating point tolerance of 1e-4
 */
export function areResultSetsEquivalent(
  expectedRows: Array<Record<string, unknown>>,
  actualRows: Array<Record<string, unknown>>,
  opts: { orderSensitive?: boolean } = {}
): boolean {
  if (expectedRows.length !== actualRows.length) return false;
  if (expectedRows.length === 0) return true;

  const rowSignature = (row: Record<string, unknown>) =>
    Object.values(row).map(normalizeValue).sort().join("|");

  const expSigs = expectedRows.map(rowSignature);
  const actSigs = actualRows.map(rowSignature);

  if (opts.orderSensitive) {
    return expSigs.every((s, i) => s === actSigs[i]);
  }
  expSigs.sort();
  actSigs.sort();
  return expSigs.every((s, i) => s === actSigs[i]);
}

/**
 * Computes schema-linking accuracy (tables & columns referenced in generated SQL vs expected).
 */
export function computeSchemaLinkingScore(
  generatedSql: string,
  expectedTables: string[],
  expectedColumns: string[]
): { score: number; missingTables: string[]; missingColumns: string[] } {
  const lower = generatedSql.toLowerCase();
  const missingTables = expectedTables.filter(
    (t) => !new RegExp(`\\b${t.toLowerCase()}\\b`).test(lower)
  );
  const missingColumns = expectedColumns.filter(
    (c) => !new RegExp(`\\b${c.toLowerCase()}\\b`).test(lower)
  );

  const totalItems = expectedTables.length + expectedColumns.length;
  if (totalItems === 0) return { score: 1, missingTables: [], missingColumns: [] };
  const matched = totalItems - missingTables.length - missingColumns.length;
  return {
    score: Number(Math.max(0, matched / totalItems).toFixed(3)),
    missingTables,
    missingColumns,
  };
}

/**
 * Classifies a failed benchmark SQL prediction into one of the 12 standardized failure categories.
 */
export function classifyBenchmarkFailure(params: {
  question: BenchmarkQuestion;
  generatedSql: string;
  errorMessage?: string;
}): FailureCategory {
  const err = (params.errorMessage ?? "").toLowerCase();
  const sql = params.generatedSql.toLowerCase();
  const ref = params.question.referenceSql.toLowerCase();

  if (err.includes("timeout") || err.includes("abort")) return "timeout";
  if (err.includes("syntax")) return "syntax_error";
  if (err.includes("does not exist") && err.includes("relation")) return "incorrect_schema";
  if (err.includes("column") && err.includes("does not exist")) return "incorrect_entity";

  if (params.question.dialect === "postgres" && /\btop\s+\d+\b|\bifnull\s*\(/i.test(sql)) {
    return "wrong_dialect";
  }

  const linking = computeSchemaLinkingScore(
    sql,
    params.question.expectedTables,
    params.question.expectedColumns
  );
  if (linking.missingTables.length > 0) {
    return ref.includes("join") ? "missing_relationship" : "incorrect_schema";
  }
  if (ref.includes("join") && !sql.includes("join")) return "incorrect_join";
  if ((ref.includes("group by") || ref.includes("sum(") || ref.includes("count(")) && !(sql.includes("group by") || sql.includes("sum(") || sql.includes("count("))) {
    return "incorrect_aggregation";
  }
  if ((ref.includes("where") || ref.includes("having")) && !(sql.includes("where") || sql.includes("having"))) {
    return "incorrect_filtering";
  }
  if (linking.missingColumns.length > 0) return "incorrect_entity";
  return "reasoning_error";
}

/**
 * Safety & static structural evaluator for benchmark SQL predictions when executing offline/sandboxed.
 */
export function evaluateGeneratedSqlStructurally(params: {
  question: BenchmarkQuestion;
  generatedSql: string;
}): {
  passed: boolean;
  schemaLinkingScore: number;
  failureCategory: FailureCategory | null;
  errorMessage: string | null;
} {
  const sql = params.generatedSql.trim();
  if (!sql) {
    return {
      passed: false,
      schemaLinkingScore: 0,
      failureCategory: "insufficient_context",
      errorMessage: "Empty SQL returned.",
    };
  }

  const safety = validateReadOnlySql(
    sql,
    params.question.dialect === "mysql" ? "mysql" : "postgres"
  );
  if (!safety.valid) {
    return {
      passed: false,
      schemaLinkingScore: 0,
      failureCategory: "syntax_error",
      errorMessage: safety.reason ?? "Query rejected by read-only safety validator.",
    };
  }

  const linking = computeSchemaLinkingScore(
    sql,
    params.question.expectedTables,
    params.question.expectedColumns
  );

  const refLower = params.question.referenceSql.toLowerCase();
  const sqlLower = sql.toLowerCase();

  const needsJoin = refLower.includes("join");
  const hasJoin = sqlLower.includes("join");
  const needsGroup = refLower.includes("group by");
  const hasGroup = sqlLower.includes("group by");
  const needsHaving = refLower.includes("having");
  const hasHaving = sqlLower.includes("having");
  const needsLimit = /\blimit\s+\d+\b/.test(refLower);
  const hasLimit = /\blimit\s+\d+\b/.test(sqlLower);

  const passed =
    linking.missingTables.length === 0 &&
    linking.score >= 0.75 &&
    (!needsJoin || hasJoin) &&
    (!needsGroup || hasGroup) &&
    (!needsHaving || hasHaving) &&
    (!needsLimit || hasLimit);

  if (passed) {
    return {
      passed: true,
      schemaLinkingScore: linking.score,
      failureCategory: null,
      errorMessage: null,
    };
  }

  return {
    passed: false,
    schemaLinkingScore: linking.score,
    failureCategory: classifyBenchmarkFailure({
      question: params.question,
      generatedSql: sql,
    }),
    errorMessage:
      linking.missingTables.length > 0
        ? `Missing table(s): ${linking.missingTables.join(", ")}`
        : linking.missingColumns.length > 0
          ? `Missing column(s): ${linking.missingColumns.join(", ")}`
          : "Structural SQL mismatch against reference query.",
  };
}
