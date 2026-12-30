"use server";

import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/src/db";
import { databaseUnderstandings, glossaryTerms } from "@/src/db/schema";
import { runCustomQuery } from "@/src/actions/db";
import { listSavedQueries, type SavedQuery } from "@/src/actions/savedQueries";
import {
  DEMO_CONNECTION_ID,
  getCurrentSessionUserId,
  requireWorkspacePermission,
  resolveAuthorizedConnection,
} from "@/src/lib/security/connections";
import { loadSnapshotForAgent } from "@/src/lib/intelligence/chat-agent";
import { getTableRbacPolicy, validateSqlTableAccess } from "@/src/lib/security/tableRbac";
import { assertNoRowLevelData, generateStructuredJson } from "@/src/lib/intelligence/ai";
import { redactSecretsFromText } from "@/src/lib/intelligence/privacy-guard";
import { getCachedValue, setCachedValue } from "@/src/lib/cache/cache";
import { validateSqlAgainstSnapshot } from "@/src/lib/intelligence/sql-validator";
import {
  AggregationSchema,
  compileVisualQueryToSql,
  FilterOperatorSchema,
  findSchemaForeignKey,
  generateTableAlias,
  JoinOperatorSchema,
  JoinTypeSchema,
  type VisualQueryState,
} from "@/src/lib/intelligence/visual-sql-core";
import {
  DatabaseUnderstandingSchema,
  type DatabaseUnderstanding,
} from "@/src/lib/intelligence/understanding-types";
import type { DatabaseSnapshot, DbDialect } from "@/src/lib/intelligence/types";

export type VisualStudioContext = {
  connectionId: string;
  connectionName: string;
  dialect: DbDialect;
  environment: string;
  offlineOnly: boolean;
  snapshot: DatabaseSnapshot;
  understandingSummary: {
    domain: string;
    hasApproved: boolean;
    glossaryCount: number;
  };
  savedQueries: SavedQuery[];
};

export async function getVisualStudioContextAction(connectionId: string): Promise<{
  success: boolean;
  data?: VisualStudioContext;
  error?: string;
}> {
  try {
    const resolved = await resolveAuthorizedConnection(connectionId);
    if (!resolved) {
      return { success: false, error: "Unauthorized or connection not found." };
    }

    const userId = await getCurrentSessionUserId();
    const policy = await getTableRbacPolicy(resolved.id, userId, resolved);
    const scopeKey = policy.restricted
      ? `meta:${policy.allowedDashboardIds.slice().sort().join(",") || "none"}`
      : "meta:all";

    const cachedMeta = await getCachedValue<Omit<VisualStudioContext, "savedQueries">>(
      resolved.userId,
      resolved.id,
      "visual_studio",
      scopeKey,
      300
    );

    if (cachedMeta.hit) {
      const savedRes = userId
        ? await listSavedQueries(userId, resolved.id)
        : { success: true, data: [] as SavedQuery[] };
      const savedQueries = policy.restricted
        ? (savedRes.data ?? []).filter((sq) => validateSqlTableAccess(sq.sql, policy).allowed)
        : savedRes.data ?? [];
      return {
        success: true,
        data: { ...cachedMeta.data, savedQueries },
      };
    }

    const rawSnapshot = await loadSnapshotForAgent(resolved);
    if (!rawSnapshot) {
      return {
        success: false,
        error: "Schema metadata could not be loaded for this connection. Try rescanning first.",
      };
    }

    const snapshot: DatabaseSnapshot = policy.restricted
      ? {
          ...rawSnapshot,
          tables: rawSnapshot.tables.filter((t) => policy.canAccessTable(t.name, t.schema)),
          relationships: rawSnapshot.relationships.filter(
            (r) =>
              policy.canAccessTable(r.sourceTable, r.sourceSchema) &&
              policy.canAccessTable(r.targetTable, r.targetSchema)
          ),
        }
      : rawSnapshot;

    let domain = "General";
    let hasApproved = false;
    let glossaryCount = 0;

    if (!resolved.isDemo) {
      const [[uRow], gRows] = await Promise.all([
        db
          .select({
            status: databaseUnderstandings.status,
            userDraft: databaseUnderstandings.userDraft,
          })
          .from(databaseUnderstandings)
          .where(eq(databaseUnderstandings.connectionId, resolved.id))
          .limit(1),
        db
          .select({ id: glossaryTerms.id })
          .from(glossaryTerms)
          .where(eq(glossaryTerms.connectionId, resolved.id)),
      ]);
      glossaryCount = gRows.length;
      if (uRow) {
        hasApproved = uRow.status === "approved";
        try {
          const parsed = DatabaseUnderstandingSchema.parse(uRow.userDraft);
          domain = parsed.overview.businessDomain || "General";
        } catch {
          domain = "General";
        }
      }
    }

    const metaPayload: Omit<VisualStudioContext, "savedQueries"> = {
      connectionId: resolved.id,
      connectionName: resolved.name,
      dialect: resolved.dialect,
      environment: resolved.environment,
      offlineOnly:
        resolved.uri.startsWith("schema-upload://") ||
        resolved.uri.startsWith("local-bridge://"),
      snapshot,
      understandingSummary: { domain, hasApproved, glossaryCount },
    };

    const [, savedRes] = await Promise.all([
      setCachedValue(resolved.userId, resolved.id, "visual_studio", scopeKey, metaPayload, 300),
      userId ? listSavedQueries(userId, resolved.id) : Promise.resolve({ success: true, data: [] as SavedQuery[] }),
    ]);

    const savedQueries = policy.restricted
      ? (savedRes.data ?? []).filter((sq) => validateSqlTableAccess(sq.sql, policy).allowed)
      : savedRes.data ?? [];

    return {
      success: true,
      data: { ...metaPayload, savedQueries },
    };
  } catch (err: unknown) {
    return {
      success: false,
      error: redactSecretsFromText(err instanceof Error ? err.message : String(err)),
    };
  }
}

export async function executeVisualQueryAction(
  connectionId: string,
  sqlText: string,
  params: (string | number | boolean)[] = [],
  options: { maxRows?: number; timeoutMs?: number } = {}
): Promise<{
  success: boolean;
  rows?: Record<string, unknown>[];
  columns?: string[];
  rowCount?: number;
  executionTimeMs?: number;
  appliedSql?: string;
  warnings?: string[];
  error?: string;
}> {
  const startedAt = Date.now();
  try {
    const isDemo = connectionId === DEMO_CONNECTION_ID || connectionId === "demo-mode";
    const resolved = isDemo
      ? await resolveAuthorizedConnection(connectionId)
      : await requireWorkspacePermission(connectionId, "execute_sql");
    if (!resolved) {
      return { success: false, error: "Unauthorized or insufficient role to execute SQL." };
    }

    if (
      resolved.needsReconnect ||
      resolved.uri.startsWith("needs-reconnect://") ||
      resolved.uri.startsWith("schema-upload://") ||
      resolved.uri.startsWith("local-bridge://")
    ) {
      return {
        success: false,
        error: resolved.needsReconnect
          ? "This connection was encrypted with a different key. Reconnect it in Settings or /connect to run live SQL."
          : "This connection is schema-only (no live database tunnel). Copy the generated SQL and run it directly in your local SQL client.",
      };
    }

    const policy = await getTableRbacPolicy(resolved.id, undefined, resolved);
    const rawSnapshot = await loadSnapshotForAgent(resolved);
    const snapshot =
      rawSnapshot && policy.restricted
        ? {
            ...rawSnapshot,
            tables: rawSnapshot.tables.filter((t) => policy.canAccessTable(t.name, t.schema)),
            relationships: rawSnapshot.relationships.filter(
              (r) =>
                policy.canAccessTable(r.sourceTable, r.sourceSchema) &&
                policy.canAccessTable(r.targetTable, r.targetSchema)
            ),
          }
        : rawSnapshot;
    const maxRows = Math.min(1000, Math.max(1, options.maxRows ?? 200));
    const validation = validateSqlAgainstSnapshot(sqlText, snapshot, resolved.dialect, maxRows);
    if (!validation.valid) {
      return {
        success: false,
        error: validation.errors.join(" "),
        warnings: validation.warnings,
      };
    }

    const rbacCheck = validateSqlTableAccess(validation.safeSql, policy);
    if (!rbacCheck.allowed) {
      return {
        success: false,
        error: `Access denied: Your RBAC group cannot query table(s): ${rbacCheck.blockedTables.join(", ")}`,
        warnings: validation.warnings,
      };
    }

    const execRes = await runCustomQuery(
      resolved.id,
      undefined,
      validation.safeSql,
      params,
      { maxRows, timeoutMs: options.timeoutMs ?? 15_000 }
    );

    if (!execRes.success) {
      return {
        success: false,
        error: redactSecretsFromText(execRes.error || "Query execution failed."),
        warnings: validation.warnings,
      };
    }

    const rawRows = Array.isArray(execRes.data) ? (execRes.data as Record<string, unknown>[]) : [];
    const columns = rawRows.length > 0 ? Object.keys(rawRows[0]) : [];
    return {
      success: true,
      rows: rawRows,
      columns,
      rowCount: rawRows.length,
      executionTimeMs: Date.now() - startedAt,
      appliedSql: execRes.appliedSql ?? validation.safeSql,
      warnings: validation.warnings,
    };
  } catch (err: unknown) {
    return {
      success: false,
      error: redactSecretsFromText(err instanceof Error ? err.message : String(err)),
      executionTimeMs: Date.now() - startedAt,
    };
  }
}

const AiVisualPlanSchema = z.object({
  explanation: z.string().default(""),
  tables: z
    .array(
      z.object({
        schema: z.string().default("public"),
        name: z.string(),
        alias: z.string().default(""),
      })
    )
    .default([]),
  joins: z
    .array(
      z.object({
        sourceTable: z.string(),
        sourceColumn: z.string(),
        targetTable: z.string(),
        targetColumn: z.string(),
        joinType: JoinTypeSchema.default("INNER"),
        operator: JoinOperatorSchema.default("="),
      })
    )
    .default([]),
  selects: z
    .array(
      z.object({
        table: z.string(),
        column: z.string(),
        alias: z.string().default(""),
        aggregation: AggregationSchema.default("NONE"),
      })
    )
    .default([]),
  distinct: z.boolean().default(false),
  filters: z
    .array(
      z.object({
        logic: z.enum(["AND", "OR"]).default("AND"),
        table: z.string(),
        column: z.string(),
        operator: FilterOperatorSchema.default("="),
        value: z.string().default(""),
      })
    )
    .default([]),
  groupBy: z
    .array(
      z.object({
        table: z.string(),
        column: z.string(),
      })
    )
    .default([]),
  orderBy: z
    .array(
      z.object({
        table: z.string(),
        column: z.string(),
        aggregation: AggregationSchema.default("NONE"),
        direction: z.enum(["ASC", "DESC"]).default("DESC"),
      })
    )
    .default([]),
  limit: z.number().int().min(1).max(1000).nullable().default(25),
});

/**
 * AI-powered Visual Query Builder using Gemini 2.5 Flash.
 * Strictly grounded on schema metadata + Stage 1 understanding + glossary (ZERO raw rows).
 */
export async function aiBuildVisualQueryAction(
  connectionId: string,
  userPrompt: string
): Promise<{
  success: boolean;
  state?: VisualQueryState;
  explanation?: string;
  warnings?: string[];
  error?: string;
}> {
  try {
    const prompt = userPrompt.trim();
    if (!prompt) return { success: false, error: "Enter a natural-language query description." };

    const resolved = await resolveAuthorizedConnection(connectionId);
    if (!resolved) return { success: false, error: "Unauthorized or connection not found." };

    const policy = await getTableRbacPolicy(resolved.id, undefined, resolved);
    const rawSnapshot = await loadSnapshotForAgent(resolved);
    if (!rawSnapshot || rawSnapshot.tables.length === 0) {
      return { success: false, error: "No schema metadata available for AI query building." };
    }

    const snapshot: DatabaseSnapshot = policy.restricted
      ? {
          ...rawSnapshot,
          tables: rawSnapshot.tables.filter((t) => policy.canAccessTable(t.name, t.schema)),
          relationships: rawSnapshot.relationships.filter(
            (r) =>
              policy.canAccessTable(r.sourceTable, r.sourceSchema) &&
              policy.canAccessTable(r.targetTable, r.targetSchema)
          ),
        }
      : rawSnapshot;

    if (snapshot.tables.length === 0) {
      return {
        success: false,
        error: "Access restricted: No custom dashboard tables are assigned to your account.",
      };
    }

    let understanding: DatabaseUnderstanding | null = null;
    let glossaryContext: { term: string; definition: string }[] = [];
    if (!resolved.isDemo) {
      const [[uRow], gRows] = await Promise.all([
        db
          .select({ userDraft: databaseUnderstandings.userDraft })
          .from(databaseUnderstandings)
          .where(eq(databaseUnderstandings.connectionId, resolved.id))
          .limit(1),
        db
          .select({ term: glossaryTerms.term, definition: glossaryTerms.definition })
          .from(glossaryTerms)
          .where(eq(glossaryTerms.connectionId, resolved.id))
          .limit(20),
      ]);
      glossaryContext = gRows;
      if (uRow) {
        try {
          understanding = DatabaseUnderstandingSchema.parse(uRow.userDraft);
        } catch {
          understanding = null;
        }
      }
    }

    // Build compact, zero-row metadata payload
    const schemaSummary = {
      dialect: resolved.dialect,
      domain: understanding?.overview.businessDomain ?? "General",
      tables: snapshot.tables.slice(0, 60).map((t) => ({
        schema: t.schema,
        name: t.name,
        columns: t.columns.slice(0, 40).map((c) => ({
          name: c.name,
          type: c.dataType,
          pk: c.isPrimaryKey || undefined,
          fk: c.isForeignKey || undefined,
        })),
      })),
      relationships: snapshot.relationships.slice(0, 80).map((r) => ({
        from: `${r.sourceTable}.${r.sourceColumn}`,
        to: `${r.targetTable}.${r.targetColumn}`,
      })),
      glossary: glossaryContext.slice(0, 15),
    };
    assertNoRowLevelData(schemaSummary);

    const systemPrompt = `You are an expert Visual SQL Query Architect for ${resolved.dialect.toUpperCase()}.
Translate the user's natural-language request into a STRICT JSON object matching THIS EXACT SHAPE (no markdown, no extra keys):
{
  "explanation": "Short 1-2 sentence summary of what the query returns and any assumptions.",
  "tables": [
    { "schema": "exact_schema_name", "name": "exact_table_name", "alias": "short_alias" }
  ],
  "joins": [
    { "sourceTable": "table_name_or_alias", "sourceColumn": "col", "targetTable": "table_name_or_alias", "targetColumn": "col", "joinType": "INNER", "operator": "=" }
  ],
  "selects": [
    { "table": "table_name_or_alias", "column": "col", "alias": "optional_alias", "aggregation": "NONE" }
  ],
  "distinct": false,
  "filters": [
    { "logic": "AND", "table": "table_name_or_alias", "column": "col", "operator": "=", "value": "val" }
  ],
  "groupBy": [
    { "table": "table_name_or_alias", "column": "col" }
  ],
  "orderBy": [
    { "table": "table_name_or_alias", "column": "col", "aggregation": "NONE", "direction": "DESC" }
  ],
  "limit": 10
}

STRICT ENUM VALUES:
- joinType: "INNER" | "LEFT" | "RIGHT" | "FULL OUTER"
- operator (joins): "=" | "!=" | "<" | "<=" | ">" | ">="
- aggregation: "NONE" | "COUNT" | "COUNT_DISTINCT" | "SUM" | "AVG" | "MIN" | "MAX"
- operator (filters): "=" | "!=" | "<" | "<=" | ">" | ">=" | "LIKE" | "ILIKE" | "IN" | "IS NULL" | "IS NOT NULL"
- logic: "AND" | "OR"
- direction: "ASC" | "DESC"

STRICT RULES:
- Use EXACT table, schema, and column names from the provided schema metadata. NEVER invent tables, columns, or relationships.
- Use exact schema foreign keys for joins whenever available.
- Put only the bare table name (without schema prefix) in "name".
- If using aggregations (SUM/COUNT/AVG/MIN/MAX), include all non-aggregated SELECT columns in groupBy.
- Keep limit reasonable (e.g. 10 for "top 10", 25-100 otherwise).
- Never assume or fabricate raw data rows.`;

    const plan = await generateStructuredJson(
      systemPrompt,
      JSON.stringify({ request: prompt, schema: schemaSummary }),
      AiVisualPlanSchema,
      { temperature: 0.1 }
    );

    const warnings: string[] = [];
    const lookupTable = (rawName: string, schemaHint?: string) => {
      const cleaned = rawName.trim().replace(/[`"]/g, "");
      const parts = cleaned.split(".");
      const bareName = parts[parts.length - 1].toLowerCase();
      const inferredSchema = (parts.length > 1 ? parts[parts.length - 2] : schemaHint)?.toLowerCase();
      return (
        snapshot.tables.find(
          (t) =>
            t.name.toLowerCase() === bareName &&
            (!inferredSchema || t.schema.toLowerCase() === inferredSchema)
        ) ?? snapshot.tables.find((t) => t.name.toLowerCase() === bareName)
      );
    };

    const tables: VisualQueryState["tables"] = [];
    const tableIdByKey = new Map<string, string>();
    const existingAliases: string[] = [];

    const registerTable = (rawName: string, schemaHint?: string, preferredAlias?: string) => {
      const found = lookupTable(rawName, schemaHint);
      if (!found) {
        warnings.push(`Skipped unknown table "${rawName}" returned by AI.`);
        return null;
      }
      const key = `${found.schema}.${found.name}`.toLowerCase();
      if (tableIdByKey.has(key)) return tableIdByKey.get(key)!;

      const idx = tables.length;
      const safePreferred = preferredAlias?.trim().toLowerCase() || "";
      const alias =
        safePreferred &&
        /^[a-zA-Z][a-zA-Z0-9_]*$/.test(safePreferred) &&
        !existingAliases.includes(safePreferred) &&
        safePreferred !== "tit"
          ? safePreferred
          : generateTableAlias(found.name, existingAliases);
      existingAliases.push(alias);

      const id = `tbl-${found.schema}-${found.name}-${idx}`;
      tableIdByKey.set(key, id);
      tableIdByKey.set(found.name.toLowerCase(), id);
      tableIdByKey.set(alias, id);

      const col = idx % 3;
      const row = Math.floor(idx / 3);
      tables.push({
        id,
        schema: found.schema,
        name: found.name,
        alias,
        position: { x: 80 + col * 330, y: 60 + row * 290 },
        collapsed: false,
      });
      return id;
    };

    for (const pt of plan.tables) {
      registerTable(pt.name, pt.schema, pt.alias);
    }

    // Recovery fallback: if AI omitted top-level `tables` array but referenced real tables in joins/selects
    if (tables.length === 0) {
      for (const pj of plan.joins) {
        registerTable(pj.sourceTable);
        registerTable(pj.targetTable);
      }
      for (const ps of plan.selects) {
        registerTable(ps.table);
      }
      for (const pf of plan.filters) {
        registerTable(pf.table);
      }
    }

    if (tables.length === 0) {
      return {
        success: false,
        error:
          "AI could not match any valid tables from your schema for that request. Try naming a table directly (e.g. employee, salary, department).",
      };
    }

    const resolveValidColumn = (rawTableRef: string, rawColName: string) => {
      const cleanedTbl = rawTableRef.trim().replace(/[`"]/g, "");
      const tblParts = cleanedTbl.split(".");
      const bareTbl = tblParts[tblParts.length - 1].toLowerCase();
      const tId =
        tableIdByKey.get(cleanedTbl.toLowerCase()) ??
        tableIdByKey.get(bareTbl);
      if (!tId) return null;
      const node = tables.find((t) => t.id === tId);
      if (!node) return null;
      const cleanedCol = rawColName.trim().replace(/[`"]/g, "");
      const colParts = cleanedCol.split(".");
      const colName = colParts[colParts.length - 1];
      if (colName === "*") return { tableId: tId, node, column: "*" };
      const snapTbl = lookupTable(node.name, node.schema);
      const col = snapTbl?.columns.find((c) => c.name.toLowerCase() === colName.toLowerCase());
      if (!col) return null;
      return { tableId: tId, node, column: col.name };
    };

    const joins: VisualQueryState["joins"] = [];
    for (const pj of plan.joins) {
      const src = resolveValidColumn(pj.sourceTable, pj.sourceColumn);
      const tgt = resolveValidColumn(pj.targetTable, pj.targetColumn);
      if (!src || !tgt || src.tableId === tgt.tableId) continue;
      const fk = findSchemaForeignKey(
        snapshot,
        src.node.schema,
        src.node.name,
        src.column,
        tgt.node.schema,
        tgt.node.name,
        tgt.column
      );
      joins.push({
        id: `join-ai-${joins.length}`,
        sourceTableId: src.tableId,
        sourceColumn: src.column,
        targetTableId: tgt.tableId,
        targetColumn: tgt.column,
        joinType: pj.joinType,
        operator: pj.operator,
        isVerifiedFk: fk.isVerifiedFk,
        constraintName: fk.constraintName,
      });
    }

    const selects: VisualQueryState["selects"] = [];
    for (const ps of plan.selects) {
      const resolvedCol = resolveValidColumn(ps.table, ps.column);
      if (!resolvedCol) continue;
      selects.push({
        id: `sel-ai-${selects.length}`,
        tableId: resolvedCol.tableId,
        column: resolvedCol.column,
        alias: ps.alias || "",
        aggregation: ps.aggregation,
      });
    }

    const filters: VisualQueryState["filters"] = [];
    for (const pf of plan.filters) {
      const resolvedCol = resolveValidColumn(pf.table, pf.column);
      if (!resolvedCol) continue;
      filters.push({
        id: `flt-ai-${filters.length}`,
        logic: pf.logic,
        tableId: resolvedCol.tableId,
        column: resolvedCol.column,
        operator: pf.operator,
        value: pf.value,
        groupId: null,
      });
    }

    const groupBy: VisualQueryState["groupBy"] = [];
    for (const pg of plan.groupBy) {
      const resolvedCol = resolveValidColumn(pg.table, pg.column);
      if (!resolvedCol) continue;
      groupBy.push({ tableId: resolvedCol.tableId, column: resolvedCol.column });
    }

    const orderBy: VisualQueryState["orderBy"] = [];
    for (const po of plan.orderBy) {
      const resolvedCol = resolveValidColumn(po.table, po.column);
      if (!resolvedCol) continue;
      orderBy.push({
        id: `ord-ai-${orderBy.length}`,
        tableId: resolvedCol.tableId,
        column: resolvedCol.column,
        aggregation: po.aggregation,
        direction: po.direction,
      });
    }

    const state: VisualQueryState = {
      tables,
      joins,
      selects,
      distinct: plan.distinct,
      filters,
      filterGroups: [],
      groupBy,
      having: [],
      orderBy,
      limit: plan.limit ?? 25,
      offset: null,
    };

    const compiled = compileVisualQueryToSql(state, resolved.dialect);
    return {
      success: true,
      state,
      explanation: plan.explanation,
      warnings: [...warnings, ...compiled.warnings],
    };
  } catch (err: unknown) {
    return {
      success: false,
      error: redactSecretsFromText(err instanceof Error ? err.message : String(err)),
    };
  }
}
