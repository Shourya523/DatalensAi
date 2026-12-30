import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/src/db";
import {
  aiDashboards,
  customDashboardMembers,
  user,
  workspaceMembers,
} from "@/src/db/schema";
import {
  getCurrentSessionUserId,
  resolveAuthorizedConnection,
  type ResolvedConnection,
} from "./connections";
import { ensureRbacSchema } from "./rbac-schema";
import { stripSqlLiteralsAndComments } from "./sql-safety";

export interface TableRbacPolicy {
  restricted: boolean;
  isOwner: boolean;
  connectionId: string;
  allowedTables: string[];
  allowedDashboardIds: string[];
  allowedDashboardNames: string[];
  canAccessTable: (tableName: string, schemaName?: string | null) => boolean;
}

const SYSTEM_CATALOG_SCHEMAS = new Set([
  "information_schema",
  "pg_catalog",
  "pg_toast",
  "mysql",
  "performance_schema",
  "sys",
]);

const SYSTEM_CATALOG_TABLES = new Set([
  "sqlite_master",
  "sqlite_schema",
  "sqlite_temp_master",
]);

export function normalizeTableKey(raw: string): string {
  return raw
    .trim()
    .replace(/[`"\[\]]/g, "")
    .replace(/\s+/g, "")
    .toLowerCase();
}

export function extractBareTableName(raw: string): string {
  const norm = normalizeTableKey(raw);
  if (!norm) return "";
  const parts = norm.split(".").filter(Boolean);
  return parts[parts.length - 1] ?? norm;
}

/**
 * Pure policy builder — safe for unit tests without DB connectivity.
 */
export function buildTableRbacPolicy(params: {
  connectionId: string;
  restricted: boolean;
  isOwner: boolean;
  allowedTables: string[];
  allowedDashboardIds?: string[];
  allowedDashboardNames?: string[];
}): TableRbacPolicy {
  const allowedExactSet = new Set<string>();
  const allowedBareSet = new Set<string>();

  for (const raw of params.allowedTables) {
    const norm = normalizeTableKey(raw);
    if (!norm) continue;
    allowedExactSet.add(norm);
    const bare = extractBareTableName(norm);
    if (bare) allowedBareSet.add(bare);
  }

  const canAccessTable = (tableName: string, schemaName?: string | null): boolean => {
    if (!params.restricted || params.isOwner) return true;
    const normTable = normalizeTableKey(tableName);
    if (!normTable) return false;

    if (allowedExactSet.has(normTable)) return true;

    const bare = extractBareTableName(normTable);
    if (schemaName) {
      const qualified = `${normalizeTableKey(schemaName)}.${bare}`;
      if (allowedExactSet.has(qualified)) return true;
      // Also allow when the custom dashboard stored the bare table name without schema prefix
      if (allowedBareSet.has(bare)) {
        const hasQualifiedVariantForBare = Array.from(allowedExactSet).some(
          (entry) => entry.includes(".") && entry.endsWith(`.${bare}`)
        );
        if (!hasQualifiedVariantForBare) return true;
      }
      return false;
    }

    return allowedBareSet.has(bare);
  };

  return {
    restricted: params.restricted && !params.isOwner,
    isOwner: params.isOwner,
    connectionId: params.connectionId,
    allowedTables: Array.from(new Set(params.allowedTables)),
    allowedDashboardIds: params.allowedDashboardIds ?? [],
    allowedDashboardNames: params.allowedDashboardNames ?? [],
    canAccessTable,
  };
}

/**
 * Resolves table-level RBAC policy from `custom_dashboard_members` for the current user.
 *
 * Rules:
 * - Connection owners and demo connections are never table-restricted.
 * - If no custom dashboard groups exist on the connection, all workspace members keep full table access.
 * - Once custom dashboard groups exist on a connection, non-owners may only access tables
 *   explicitly included in their assigned custom dashboard group(s) (0 tables if unassigned).
 */
export async function getTableRbacPolicy(
  connectionId: string,
  explicitUserId?: string | null,
  preResolved?: ResolvedConnection | null
): Promise<TableRbacPolicy> {
  const resolved =
    preResolved ?? (await resolveAuthorizedConnection(connectionId, explicitUserId));

  if (!resolved) {
    return buildTableRbacPolicy({
      connectionId,
      restricted: true,
      isOwner: false,
      allowedTables: [],
    });
  }

  if (resolved.isOwner || resolved.isDemo) {
    return buildTableRbacPolicy({
      connectionId: resolved.id,
      restricted: false,
      isOwner: resolved.isOwner,
      allowedTables: [],
    });
  }

  await ensureRbacSchema();

  const customGroups = await db
    .select({
      id: aiDashboards.id,
      title: aiDashboards.title,
      groupName: aiDashboards.groupName,
      assignedTables: aiDashboards.assignedTables,
    })
    .from(aiDashboards)
    .where(
      and(
        eq(aiDashboards.connectionId, resolved.id),
        eq(aiDashboards.isCustomGroup, true)
      )
    );

  if (customGroups.length === 0) {
    return buildTableRbacPolicy({
      connectionId: resolved.id,
      restricted: false,
      isOwner: false,
      allowedTables: [],
    });
  }

  const sessionUserId = explicitUserId ?? (await getCurrentSessionUserId());
  if (!sessionUserId) {
    return buildTableRbacPolicy({
      connectionId: resolved.id,
      restricted: true,
      isOwner: false,
      allowedTables: [],
    });
  }

  const [currentUser] = await db
    .select({ id: user.id, email: user.email })
    .from(user)
    .where(eq(user.id, sessionUserId))
    .limit(1);

  const emailLower = currentUser?.email?.trim().toLowerCase() ?? null;

  const memberRows = await db
    .select({
      id: workspaceMembers.id,
      userId: workspaceMembers.userId,
      email: workspaceMembers.email,
    })
    .from(workspaceMembers)
    .where(eq(workspaceMembers.connectionId, resolved.id));

  const memberIds = memberRows
    .filter(
      (r) =>
        r.userId === sessionUserId ||
        (emailLower !== null && r.email.trim().toLowerCase() === emailLower)
    )
    .map((r) => r.id);

  if (memberIds.length === 0) {
    return buildTableRbacPolicy({
      connectionId: resolved.id,
      restricted: true,
      isOwner: false,
      allowedTables: [],
    });
  }

  const links = await db
    .select({ dashboardId: customDashboardMembers.dashboardId })
    .from(customDashboardMembers)
    .where(
      and(
        eq(customDashboardMembers.connectionId, resolved.id),
        inArray(customDashboardMembers.memberId, memberIds)
      )
    );

  const assignedDashIds = new Set(links.map((l) => l.dashboardId));
  const assignedGroups = customGroups.filter((g) => assignedDashIds.has(g.id));

  const allowedTables: string[] = [];
  const allowedDashboardNames: string[] = [];
  for (const g of assignedGroups) {
    allowedDashboardNames.push(g.groupName || g.title);
    if (Array.isArray(g.assignedTables)) {
      for (const t of g.assignedTables) {
        if (typeof t === "string" && t.trim()) {
          allowedTables.push(t.trim());
        }
      }
    }
  }

  return buildTableRbacPolicy({
    connectionId: resolved.id,
    restricted: true,
    isOwner: false,
    allowedTables,
    allowedDashboardIds: Array.from(assignedDashIds),
    allowedDashboardNames,
  });
}

export interface SchemaColumnLike {
  table_name?: string;
  TABLE_NAME?: string;
  table_schema?: string;
  TABLE_SCHEMA?: string;
  column_name?: string;
  COLUMN_NAME?: string;
  data_type?: string;
  DATA_TYPE?: string;
  is_primary_key?: boolean | string;
  is_foreign_key?: boolean | string;
  is_restricted_table?: boolean;
  [key: string]: unknown;
}

export interface RelationLike {
  source_table: string;
  source_column: string;
  target_table: string;
  target_column: string;
  source_schema?: string;
  target_schema?: string;
  relation_type?: string;
  [key: string]: unknown;
}

/**
 * Filters raw schema rows and FK relations according to Table RBAC policy.
 * - `strict`: only accessible tables and relations exclusively between accessible tables.
 * - `lineage`: accessible tables PLUS 1-hop related FK neighbors, with restricted neighbors
 *   having non-FK column names/types masked and flagged `is_restricted_table: true`.
 */
export function filterSchemaAndRelationsByPolicy<
  S extends SchemaColumnLike,
  R extends RelationLike
>(
  schema: S[],
  relations: R[],
  policy: TableRbacPolicy,
  mode: "strict" | "lineage" = "strict"
): {
  schema: S[];
  relations: R[];
  accessibleTables: string[];
  restrictedTables: string[];
} {
  const tableSchemasMap = new Map<string, string | undefined>();
  const allTableNames: string[] = [];

  for (const col of schema) {
    const tName = col.table_name ?? col.TABLE_NAME;
    const tSchema = col.table_schema ?? col.TABLE_SCHEMA;
    if (typeof tName === "string" && tName && !tableSchemasMap.has(tName)) {
      tableSchemasMap.set(tName, typeof tSchema === "string" ? tSchema : undefined);
      allTableNames.push(tName);
    }
  }

  if (!policy.restricted) {
    return {
      schema,
      relations,
      accessibleTables: allTableNames,
      restrictedTables: [],
    };
  }

  const accessibleSet = new Set<string>();
  for (const tName of allTableNames) {
    if (policy.canAccessTable(tName, tableSchemasMap.get(tName))) {
      accessibleSet.add(tName);
    }
  }

  if (mode === "strict") {
    const filteredSchema = schema.filter((col) => {
      const tName = String(col.table_name ?? col.TABLE_NAME ?? "");
      return accessibleSet.has(tName);
    });
    const filteredRels = relations.filter(
      (r) => accessibleSet.has(r.source_table) && accessibleSet.has(r.target_table)
    );
    return {
      schema: filteredSchema,
      relations: filteredRels,
      accessibleTables: Array.from(accessibleSet),
      restrictedTables: allTableNames.filter((t) => !accessibleSet.has(t)),
    };
  }

  // Lineage mode: include accessible tables AND 1-hop related FK tables
  const relatedRestrictedSet = new Set<string>();
  const fkColsOnRestricted = new Set<string>();

  const lineageRels = relations.filter((r) => {
    const srcAllowed = accessibleSet.has(r.source_table);
    const tgtAllowed = accessibleSet.has(r.target_table);
    if (!srcAllowed && !tgtAllowed) return false;
    if (!srcAllowed) {
      relatedRestrictedSet.add(r.source_table);
      fkColsOnRestricted.add(`${r.source_table}.${r.source_column}`);
    }
    if (!tgtAllowed) {
      relatedRestrictedSet.add(r.target_table);
      fkColsOnRestricted.add(`${r.target_table}.${r.target_column}`);
    }
    return true;
  });

  // Track masked sequential counters per restricted table so column UI still renders blurred shape
  const maskedCounters = new Map<string, number>();
  const filteredSchema: S[] = [];

  for (const col of schema) {
    const tName = String(col.table_name ?? col.TABLE_NAME ?? "");
    const cName = String(col.column_name ?? col.COLUMN_NAME ?? "");
    if (accessibleSet.has(tName)) {
      filteredSchema.push({ ...col, is_restricted_table: false });
      continue;
    }
    if (relatedRestrictedSet.has(tName)) {
      const isJoinCol = fkColsOnRestricted.has(`${tName}.${cName}`);
      if (isJoinCol) {
        filteredSchema.push({
          ...col,
          data_type: "restricted",
          DATA_TYPE: "restricted",
          is_restricted_table: true,
        });
      } else {
        const nextIdx = (maskedCounters.get(tName) ?? 0) + 1;
        maskedCounters.set(tName, nextIdx);
        // Cap synthetic placeholders at 8 columns per restricted node
        if (nextIdx <= 8) {
          filteredSchema.push({
            ...col,
            column_name: `restricted_field_${nextIdx}`,
            COLUMN_NAME: `restricted_field_${nextIdx}`,
            data_type: "restricted",
            DATA_TYPE: "restricted",
            is_primary_key: false,
            is_foreign_key: false,
            is_restricted_table: true,
          });
        }
      }
    }
  }

  return {
    schema: filteredSchema,
    relations: lineageRels,
    accessibleTables: Array.from(accessibleSet),
    restrictedTables: Array.from(relatedRestrictedSet),
  };
}

/**
 * Extracts table identifiers referenced inside SQL queries (FROM / JOIN / CTE / comma joins),
 * while ignoring CTE names introduced in WITH clauses.
 */
export function extractSqlTableReferences(sqlText: string): string[] {
  const cleaned = stripSqlLiteralsAndComments(sqlText).replace(
    /\b(?:EXTRACT|TRIM|SUBSTRING|OVERLAY)\s*\([^()]*\)/gi,
    " "
  );
  const cteNames = new Set<string>();

  // Match CTE aliases: WITH cte_name AS (, ...), other_cte AS (
  const ctePattern = /(?:\bWITH(?:\s+RECURSIVE)?|,)\s*([`"\[\]\w]+)\s*(?:\([^)]*\))?\s+AS\s*\(/gi;
  let cteMatch: RegExpExecArray | null;
  while ((cteMatch = ctePattern.exec(cleaned)) !== null) {
    const bare = extractBareTableName(cteMatch[1]);
    if (bare) cteNames.add(bare);
  }

  const refs: string[] = [];
  const seen = new Set<string>();
  const addRef = (rawToken: string) => {
    const norm = normalizeTableKey(rawToken);
    if (!norm) return;
    const bare = extractBareTableName(norm);
    if (!bare || cteNames.has(bare)) return;
    if (seen.has(norm)) return;
    seen.add(norm);
    refs.push(norm);
  };

  // Match JOIN <table>
  const joinPattern = /\bJOIN\s+(?!\()([`"\[\]\w.]+)/gi;
  let m: RegExpExecArray | null;
  while ((m = joinPattern.exec(cleaned)) !== null) {
    addRef(m[1]);
  }

  // Match FROM <table> or FROM <t1> alias1, <t2> alias2
  const fromListPattern =
    /\bFROM\s+(?!\()(.+?)(?=\b(?:WHERE|GROUP|HAVING|ORDER|LIMIT|OFFSET|FETCH|JOIN|LEFT|RIGHT|INNER|OUTER|FULL|CROSS|NATURAL|UNION|INTERSECT|EXCEPT|ON|USING|FOR|WINDOW|RETURNING)\b|;|\)|$)/gi;
  let fromMatch: RegExpExecArray | null;
  while ((fromMatch = fromListPattern.exec(cleaned)) !== null) {
    const segment = fromMatch[1];
    // Skip FROM ONLY if Postgres table-inheritance keyword appears
    const cleanedSegment = segment.replace(/\bONLY\b/gi, "");
    for (const part of cleanedSegment.split(",")) {
      const trimmed = part.trim();
      if (!trimmed || trimmed.startsWith("(")) continue;
      // Ignore table-valued function calls like generate_series(1, 10)
      const fnCheck = trimmed.match(/^([`"\[\]\w.]+)\s*\(/);
      if (fnCheck) continue;
      const firstIdent = trimmed.match(/^([`"\[\]\w.]+)/);
      if (firstIdent) addRef(firstIdent[1]);
    }
  }

  return refs;
}

/**
 * Validates that every table referenced in a SQL statement is accessible under the user's Table RBAC policy.
 * When `policy.restricted` is true, also blocks reading internal database catalogs (`information_schema`, `pg_catalog`, etc.).
 */
export function validateSqlTableAccess(
  sqlText: string,
  policy: TableRbacPolicy
): { allowed: boolean; blockedTables: string[] } {
  if (!policy.restricted || policy.isOwner) {
    return { allowed: true, blockedTables: [] };
  }

  const refs = extractSqlTableReferences(sqlText);
  const blocked: string[] = [];

  for (const ref of refs) {
    const parts = ref.split(".").filter(Boolean);
    const schemaPart = parts.length > 1 ? parts[parts.length - 2] : undefined;
    const tablePart = parts[parts.length - 1] ?? ref;

    if (
      (schemaPart && SYSTEM_CATALOG_SCHEMAS.has(schemaPart)) ||
      SYSTEM_CATALOG_TABLES.has(tablePart)
    ) {
      blocked.push(ref);
      continue;
    }

    if (!policy.canAccessTable(tablePart, schemaPart)) {
      blocked.push(ref);
    }
  }

  return {
    allowed: blocked.length === 0,
    blockedTables: blocked,
  };
}
