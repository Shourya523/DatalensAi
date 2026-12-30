"use server";

import { db } from "../db";
import {
  auditLogs,
  connectionRoles,
  connections,
  customDashboardMembers,
  workspaceMembers,
  workspaceMemberships,
} from "../db/schema";
import { revalidatePath } from "next/cache";
import { eq, and, sql, count, ne, inArray, or } from "drizzle-orm";
import {
  decryptCredential,
  encryptCredential,
  fingerprintCredential,
  redactUri,
} from "@/src/lib/security/credentials";
import {
  DEMO_CONNECTION_ID,
  getCurrentSessionUserId,
  requireWorkspacePermission,
  resolveAuthorizedConnection,
  toSafeConnectionDTO,
  type SafeConnectionDTO,
} from "@/src/lib/security/connections";
import { normalizeWorkspaceRole, type WorkspaceRole } from "@/src/lib/security/rbac";
import { ensurePersonalWorkspace } from "@/src/lib/security/workspaces";
import { invalidateConnectionCache } from "@/src/lib/cache/cache";
import { redactSecretsFromText } from "@/src/lib/intelligence/privacy-guard";
import {
  ALL_SIDEBAR_FEATURE_KEYS,
  type SidebarFeatureKey,
} from "@/src/lib/security/rbac";
import { ensureRbacSchema } from "@/src/lib/security/rbac-schema";
import {
  DEFAULT_QUERY_TIMEOUT_MS,
  DEFAULT_ROW_LIMIT,
  enforceRowLimit,
  quoteIdentifier,
  quoteQualifiedTable,
  stripSqlLiteralsAndComments,
  validateHostedSchemaSql,
  validateReadOnlySql,
} from "@/src/lib/security/sql-safety";
import { assertNoRowLevelData } from "@/src/lib/intelligence/ai";
import { scanDatabase, snapshotToLegacyMetadata } from "@/src/lib/intelligence/scanner";
import { loadStoredSnapshot } from "@/src/lib/intelligence/persistence";
import {
  assertAllowedDirectConnectionHost,
  classifyConnectionEnvironment,
  getMySQLDriverOptions,
  getPostgresDriverOptions,
} from "@/src/lib/security/network";
import {
  getDatabaseMetadata,
  getDatabaseRelations,
  getSingleTableDetails,
  getTableQuality,
  getTableRows,
  resolvePostgresTarget,
  splitSchemaAndTable,
} from "@/src/lib/db/raw-introspection";
import {
  filterSchemaAndRelationsByPolicy,
  getTableRbacPolicy,
  validateSqlTableAccess,
  type RelationLike,
  type SchemaColumnLike,
} from "@/src/lib/security/tableRbac";

// --- Lazy Loader Helpers (Prevents Client-Side Bundle Errors) ---
const getPostgres = async () => (await import("postgres")).default;
const getMySQL = async () => (await import("mysql2/promise")).default;
const getSnowflake = async () => (await import("snowflake-sdk")).default;

async function recordAuditLog(entry: {
  userId?: string | null;
  connectionId?: string | null;
  action: string;
  status: "success" | "blocked" | "error";
  details?: Record<string, unknown>;
  durationMs?: number;
}) {
  try {
    await db.insert(auditLogs).values({
      userId: entry.userId ?? null,
      connectionId: entry.connectionId ?? null,
      action: entry.action,
      status: entry.status,
      details: entry.details ?? null,
      durationMs: entry.durationMs ?? null,
    });
  } catch {
    // Best-effort until audit_logs migration is applied in all environments
  }
}

const RECONNECT_REQUIRED_MSG =
  "This connection's credentials were encrypted with a different key. Reconnect it in /connect or Settings to run live queries.";

function isNonLiveConnection(resolved: { uri: string; needsReconnect?: boolean }): boolean {
  return (
    Boolean(resolved.needsReconnect) ||
    resolved.uri.startsWith("needs-reconnect://") ||
    resolved.uri.startsWith("schema-upload://") ||
    resolved.uri.startsWith("local-bridge://")
  );
}

export async function getConnectionMetadataAction(connectionId: string) {
  const resolved = await resolveAuthorizedConnection(connectionId);
  if (!resolved) {
    return { success: false as const, error: "Unauthorized or connection not found." };
  }
  const policy = await getTableRbacPolicy(resolved.id, undefined, resolved);

  if (isNonLiveConnection(resolved)) {
    const snap = await loadStoredSnapshot(resolved.id);
    if (snap) {
      const { schema, counts } = snapshotToLegacyMetadata(snap);
      const scoped = filterSchemaAndRelationsByPolicy(schema as SchemaColumnLike[], [], policy, "strict");
      const filteredCounts = policy.restricted
        ? (counts ?? []).filter((c) => policy.canAccessTable(c.table_name, c.table_schema))
        : counts;
      const scopedSnap = policy.restricted
        ? {
            ...snap,
            tables: snap.tables.filter((t) => policy.canAccessTable(t.name, t.schema)),
            relationships: snap.relationships.filter(
              (r) =>
                policy.canAccessTable(r.sourceTable, r.sourceSchema) &&
                policy.canAccessTable(r.targetTable, r.targetSchema)
            ),
          }
        : snap;
      return {
        success: true as const,
        data: {
          schema: scoped.schema,
          counts: filteredCounts,
          snapshot: scopedSnap,
          rbacRestricted: policy.restricted,
          allowedTables: policy.allowedTables,
        },
      };
    }
    if (resolved.needsReconnect) {
      return { success: false as const, error: RECONNECT_REQUIRED_MSG };
    }
  }

  const liveRes = await getDatabaseMetadata(
    resolved.uri,
    resolved.hostedSchema ? [resolved.hostedSchema] : undefined
  );
  if (!liveRes.success || !liveRes.data) return liveRes;
  if (!policy.restricted) {
    return {
      success: true as const,
      data: { ...liveRes.data, rbacRestricted: false, allowedTables: policy.allowedTables },
    };
  }

  const scoped = filterSchemaAndRelationsByPolicy(
    (liveRes.data.schema as SchemaColumnLike[]) ?? [],
    [],
    policy,
    "strict"
  );
  const filteredCounts = (liveRes.data.counts ?? []).filter((c) =>
    policy.canAccessTable(c.table_name, c.table_schema)
  );
  return {
    success: true as const,
    data: {
      ...liveRes.data,
      schema: scoped.schema,
      counts: filteredCounts,
      rbacRestricted: true,
      allowedTables: policy.allowedTables,
    },
  };
}

export async function getConnectionRelationsAction(
  connectionId: string,
  options?: { scope?: "strict" | "lineage" }
) {
  const scopeMode = options?.scope ?? "strict";
  const resolved = await resolveAuthorizedConnection(connectionId);
  if (!resolved) {
    return { success: false as const, error: "Unauthorized or connection not found." };
  }
  const policy = await getTableRbacPolicy(resolved.id, undefined, resolved);

  if (isNonLiveConnection(resolved)) {
    const snap = await loadStoredSnapshot(resolved.id);
    if (snap) {
      const { schema, relations } = snapshotToLegacyMetadata(snap);
      const scoped = filterSchemaAndRelationsByPolicy(
        schema as SchemaColumnLike[],
        relations as RelationLike[],
        policy,
        scopeMode
      );
      const accessibleSet = new Set(scoped.accessibleTables);
      const visibleSet = new Set([...scoped.accessibleTables, ...scoped.restrictedTables]);
      const scopedSnap = policy.restricted
        ? {
            ...snap,
            tables: snap.tables
              .filter((t) => visibleSet.has(t.name))
              .map((t) =>
                accessibleSet.has(t.name)
                  ? t
                  : {
                      ...t,
                      businessDescription: undefined,
                      comment: undefined,
                      columns: t.columns.slice(0, 6).map((c, idx) =>
                        c.isForeignKey || c.isPrimaryKey
                          ? c
                          : {
                              ...c,
                              name: `restricted_field_${idx + 1}`,
                              dataType: "restricted",
                              businessDescription: undefined,
                              comment: undefined,
                            }
                      ),
                    }
              ),
            relationships: snap.relationships.filter(
              (r) =>
                (accessibleSet.has(r.sourceTable) || accessibleSet.has(r.targetTable)) &&
                visibleSet.has(r.sourceTable) &&
                visibleSet.has(r.targetTable)
            ),
          }
        : snap;
      return {
        success: true as const,
        data: {
          schema: scoped.schema,
          relations: scoped.relations,
          snapshot: scopedSnap,
          rbacRestricted: policy.restricted,
          accessibleTables: scoped.accessibleTables,
          restrictedTables: scoped.restrictedTables,
        },
      };
    }
    if (resolved.needsReconnect) {
      return { success: false as const, error: RECONNECT_REQUIRED_MSG };
    }
  }
  const liveRes = await getDatabaseRelations(
    resolved.uri,
    resolved.hostedSchema ? [resolved.hostedSchema] : undefined
  );
  if (!liveRes.success) return liveRes;

  const mergedRels = [...liveRes.data.relations];
  if (!resolved.isDemo) {
    try {
      const stored = await loadStoredSnapshot(resolved.id);
      if (stored && stored.relationships.length > 0) {
        const existingKeys = new Set(
          mergedRels.map(
            (r) => `${r.source_table}.${r.source_column}->${r.target_table}.${r.target_column}`.toLowerCase()
          )
        );
        for (const sr of stored.relationships) {
          const k = `${sr.sourceTable}.${sr.sourceColumn}->${sr.targetTable}.${sr.targetColumn}`.toLowerCase();
          if (!existingKeys.has(k)) {
            existingKeys.add(k);
            mergedRels.push({
              source_schema: sr.sourceSchema,
              source_table: sr.sourceTable,
              source_column: sr.sourceColumn,
              target_schema: sr.targetSchema,
              target_table: sr.targetTable,
              target_column: sr.targetColumn,
              relation_type: sr.relationType,
              constraint_name: sr.constraintName,
            });
          }
        }
      }
    } catch {
      // Non-fatal
    }
  }

  const scoped = filterSchemaAndRelationsByPolicy(
    (liveRes.data.schema as SchemaColumnLike[]) ?? [],
    mergedRels as RelationLike[],
    policy,
    scopeMode
  );
  return {
    success: true as const,
    data: {
      ...liveRes.data,
      schema: scoped.schema,
      relations: scoped.relations,
      rbacRestricted: policy.restricted,
      accessibleTables: scoped.accessibleTables,
      restrictedTables: scoped.restrictedTables,
    },
  };
}

export async function getConnectionTableDetailsAction(
  connectionId: string,
  tableName: string
) {
  const resolved = await resolveAuthorizedConnection(connectionId);
  if (!resolved) {
    return { success: false, error: "Unauthorized or connection not found." };
  }
  const policy = await getTableRbacPolicy(resolved.id, undefined, resolved);
  if (!policy.canAccessTable(tableName, resolved.hostedSchema)) {
    return {
      success: false as const,
      restricted: true,
      data: undefined,
      error: "You don't have access to this table.",
    };
  }
  if (resolved.needsReconnect) {
    return { success: false, error: RECONNECT_REQUIRED_MSG };
  }
  return getSingleTableDetails(resolved.uri, tableName, resolved.hostedSchema);
}

export async function getConnectionTableRowsAction(
  connectionId: string,
  tableName: string,
  page = 1,
  pageSize = 50
) {
  const resolved = await resolveAuthorizedConnection(connectionId);
  if (!resolved) {
    return { success: false, error: "Unauthorized or connection not found." };
  }
  const policy = await getTableRbacPolicy(resolved.id, undefined, resolved);
  if (!policy.canAccessTable(tableName, resolved.hostedSchema)) {
    return {
      success: false as const,
      restricted: true,
      data: undefined,
      error: "You don't have access to this table's data.",
    };
  }
  if (resolved.needsReconnect) {
    return { success: false, error: RECONNECT_REQUIRED_MSG };
  }
  return getTableRows(resolved.uri, tableName, page, pageSize, resolved.hostedSchema);
}

export async function getConnectionTableQualityAction(
  connectionId: string,
  tableName: string,
  columns: any[]
) {
  const resolved = await resolveAuthorizedConnection(connectionId);
  if (!resolved) {
    return { success: false, error: "Unauthorized or connection not found." };
  }
  const policy = await getTableRbacPolicy(resolved.id, undefined, resolved);
  if (!policy.canAccessTable(tableName, resolved.hostedSchema)) {
    return {
      success: false as const,
      restricted: true,
      data: undefined,
      error: "You don't have access to quality metrics for this table.",
    };
  }
  if (resolved.needsReconnect) {
    return { success: false, error: RECONNECT_REQUIRED_MSG };
  }
  const hintedCols = resolved.hostedSchema
    ? columns.map((c) => ({ ...c, table_schema: c?.table_schema ?? resolved.hostedSchema }))
    : columns;
  return getTableQuality(resolved.uri, tableName, hintedCols);
}

export const getDbInventory = async () => {
  const sessionUserId = await getCurrentSessionUserId();
  if (!sessionUserId) {
    throw new Error("Unauthorized.");
  }
  try {
    const tables = await db.execute(
      sql`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`
    );
    const columns = await db.execute(
      sql`SELECT table_name, column_name, data_type FROM information_schema.columns WHERE table_schema = 'public' ORDER BY table_name`
    );
    return { tables: tables.rows, columns: columns.rows };
  } catch {
    throw new Error("Failed to fetch schema");
  }
};

async function requireMatchingSessionUser(claimedUserId?: string): Promise<string | null> {
  const sessionUserId = await getCurrentSessionUserId();
  if (!sessionUserId) return null;
  if (claimedUserId && claimedUserId !== sessionUserId) return null;
  return sessionUserId;
}

export const getConnectionStringById = async (id: string, userId: string) => {
  try {
    const authUserId = await requireMatchingSessionUser(userId);
    if (!authUserId) return null;
    const [conn] = await db
      .select({ tableUri: connections.tableUri })
      .from(connections)
      .where(and(eq(connections.id, id), eq(connections.userId, authUserId)))
      .limit(1);
    return conn?.tableUri ? decryptCredential(conn.tableUri) : null;
  } catch {
    return null;
  }
};

export const getSchemaDocumentation = async (connectionId: string, userId: string) => {
  try {
    const isDemo = connectionId === DEMO_CONNECTION_ID || connectionId === "demo-mode";
    const authUserId = isDemo ? undefined : await requireMatchingSessionUser(userId);
    if (!isDemo && !authUserId) {
      return { success: false, error: "Unauthorized or connection not found." };
    }
    const resolved = await resolveAuthorizedConnection(connectionId, authUserId ?? null);
    if (!resolved) {
      return { success: false, error: "Unauthorized or connection not found." };
    }

    const policy = await getTableRbacPolicy(resolved.id, authUserId ?? null, resolved);

    const { schemaKnowledge } = await import("../db/schema");
    const docs = await db
      .select({
        tableName: schemaKnowledge.entityName,
        content: schemaKnowledge.markdownContent,
        updatedAt: schemaKnowledge.updatedAt,
      })
      .from(schemaKnowledge)
      .where(eq(schemaKnowledge.connectionId, resolved.id))
      .orderBy(schemaKnowledge.entityName);

    const visibleDocs = policy.restricted
      ? docs.filter((d) => policy.canAccessTable(d.tableName))
      : docs;

    return { success: true, data: visibleDocs };
  } catch (error: any) {
    console.error("Failed to fetch schema documentation:", redactSecretsFromText(String(error?.message || error)));
    return { success: false, error: redactSecretsFromText(error?.message || "Failed to fetch documentation.") };
  }
};

export const saveConnection = async (values: {
  userId: string;
  name: string;
  provider: string;
  uri: string;
}) => {
  try {
    const authUserId = await requireMatchingSessionUser(values.userId);
    if (!authUserId) return { success: false, error: "Unauthorized." };

    const trimmedUri = values.uri.trim();
    const hostCheck = assertAllowedDirectConnectionHost(trimmedUri, "Database");
    if (!hostCheck.allowed) {
      return { success: false, error: hostCheck.error };
    }
    const fingerprint = fingerprintCredential(trimmedUri);

    const existingConns = await db
      .select({ id: connections.id, tableUri: connections.tableUri, uriFingerprint: connections.uriFingerprint })
      .from(connections)
      .where(eq(connections.userId, authUserId));

    const match = existingConns.find((c) => {
      if (c.uriFingerprint && c.uriFingerprint === fingerprint) return true;
      try {
        return decryptCredential(c.tableUri) === trimmedUri;
      } catch {
        return false;
      }
    });

    if (match) return { success: true, id: match.id, alreadyExists: true };

    const encryptedUri = encryptCredential(trimmedUri);
    const environment = classifyConnectionEnvironment(trimmedUri);
    const { workspaceId } = await ensurePersonalWorkspace(authUserId);
    const newId = crypto.randomUUID();
    await db.insert(connections).values({
      id: newId,
      userId: authUserId,
      workspaceId,
      name: values.name,
      provider: values.provider,
      environment,
      tableUri: encryptedUri,
      uriFingerprint: fingerprint,
    });

    revalidatePath("/dashboard");
    revalidatePath("/dashboard/tables");
    return { success: true, id: newId, alreadyExists: false };
  } catch (error: any) {
    return { success: false, error: redactSecretsFromText(error?.message || "Failed to save connection.") };
  }
};

async function listAccessibleConnections(authUserId: string): Promise<SafeConnectionDTO[]> {
  await ensureRbacSchema();

  const [memberships, joinedMembers] = await Promise.all([
    db
      .select({
        workspaceId: workspaceMemberships.workspaceId,
        role: workspaceMemberships.role,
      })
      .from(workspaceMemberships)
      .where(eq(workspaceMemberships.userId, authUserId)),
    db
      .select()
      .from(workspaceMembers)
      .where(eq(workspaceMembers.userId, authUserId)),
  ]);

  const roleByWorkspace = new Map<string, WorkspaceRole>();
  const wsIds: string[] = [];
  for (const m of memberships) {
    roleByWorkspace.set(m.workspaceId, normalizeWorkspaceRole(m.role));
    wsIds.push(m.workspaceId);
  }

  const joinedConnIds = Array.from(new Set(joinedMembers.map((m) => m.connectionId)));

  const filters = [eq(connections.userId, authUserId)];
  if (wsIds.length > 0) filters.push(inArray(connections.workspaceId, wsIds));
  if (joinedConnIds.length > 0) filters.push(inArray(connections.id, joinedConnIds));

  const rows = await db
    .select()
    .from(connections)
    .where(or(...filters));

  const [roleRows, customDashMemberRows] =
    joinedConnIds.length > 0
      ? await Promise.all([
          db
            .select()
            .from(connectionRoles)
            .where(inArray(connectionRoles.connectionId, joinedConnIds)),
          db
            .select({
              connectionId: customDashboardMembers.connectionId,
              memberId: customDashboardMembers.memberId,
            })
            .from(customDashboardMembers)
            .where(inArray(customDashboardMembers.connectionId, joinedConnIds)),
        ])
      : [[], []];

  const validFeatures = new Set<string>(ALL_SIDEBAR_FEATURE_KEYS);

  return rows.map((row) => {
    const isOwner = row.userId === authUserId;
    if (isOwner) {
      return toSafeConnectionDTO(row, {
        isOwner: true,
        workspaceRole: "owner",
        roleName: "Owner",
        allowedFeatures: [...ALL_SIDEBAR_FEATURE_KEYS],
      });
    }

    const stageMember = joinedMembers.find((m) => m.connectionId === row.id);
    if (stageMember) {
      const roleName = stageMember.roleName || stageMember.role || "Member";
      const matchedRole =
        (stageMember.roleId ? roleRows.find((r) => r.id === stageMember.roleId) : undefined) ??
        roleRows.find(
          (r) =>
            r.connectionId === row.id &&
            r.name.toLowerCase() === roleName.toLowerCase()
        );
      let allowedFeatures = row.rbacEnabled
        ? (Array.isArray(matchedRole?.allowedFeatures) ? matchedRole.allowedFeatures : []).filter(
            (f): f is SidebarFeatureKey => validFeatures.has(f)
          )
        : [...ALL_SIDEBAR_FEATURE_KEYS];

      if (
        row.rbacEnabled &&
        !allowedFeatures.includes("dashboard") &&
        customDashMemberRows.some(
          (cd) => cd.connectionId === row.id && cd.memberId === stageMember.id
        )
      ) {
        allowedFeatures = ["dashboard", ...allowedFeatures];
      }

      return toSafeConnectionDTO(row, {
        isOwner: false,
        workspaceRole: "analyst",
        roleName: matchedRole?.name ?? roleName,
        allowedFeatures,
      });
    }

    const wsRole: WorkspaceRole =
      (row.workspaceId ? roleByWorkspace.get(row.workspaceId) : undefined) ?? "viewer";
    return toSafeConnectionDTO(row, {
      isOwner: false,
      workspaceRole: wsRole,
      roleName: wsRole,
      allowedFeatures: [...ALL_SIDEBAR_FEATURE_KEYS],
    });
  });
}

/**
 * Returns safe connection DTOs (owned + workspace + joined RBAC workspaces) without exposing raw credentials.
 */
export const getUserConnections = async (
  userId: string
): Promise<{ success: boolean; data?: SafeConnectionDTO[]; error?: string }> => {
  try {
    const authUserId = await requireMatchingSessionUser(userId);
    if (!authUserId) return { success: false, error: "Unauthorized." };

    const data = await listAccessibleConnections(authUserId);
    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: redactSecretsFromText(error?.message || "Failed to list connections.") };
  }
};

export const getDashboardStats = async (userId: string) => {
  try {
    const authUserId = await requireMatchingSessionUser(userId);
    if (!authUserId) {
      return { success: false, error: "Unauthorized." };
    }
    const safeConns = await listAccessibleConnections(authUserId);
    const connIds = safeConns.map((c) => c.id);

    let documentedTables = 0;
    if (connIds.length > 0) {
      const { schemaKnowledge } = await import("../db/schema");
      const [result] = await db
        .select({ value: count() })
        .from(schemaKnowledge)
        .where(
          and(
            inArray(schemaKnowledge.connectionId, connIds),
            ne(schemaKnowledge.entityName, "__business_report__")
          )
        );
      documentedTables = result?.value ?? 0;
    }

    const providers = [...new Set(safeConns.map((c) => c.provider))];

    return {
      success: true,
      data: {
        connections: safeConns,
        connectionCount: safeConns.length,
        documentedTables,
        providerCount: providers.length,
        providers,
      },
    };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
};

export async function deleteConnection(connectionId: string, userId: string) {
  try {
    const authUserId = await requireMatchingSessionUser(userId);
    if (!authUserId) return { success: false, error: "Unauthorized." };

    // Strictly Owner-only for connection deletion
    const resolved = await requireWorkspacePermission(connectionId, "delete_connection", authUserId);
    if (!resolved || resolved.userId !== authUserId) {
      return { success: false, error: "Unauthorized. Only the connection owner can delete this connection." };
    }

    const result = await db
      .delete(connections)
      .where(and(eq(connections.id, connectionId), eq(connections.userId, authUserId)))
      .returning({ deletedId: connections.id });
    if (result.length === 0) return { success: false, error: "Unauthorized." };
    await invalidateConnectionCache(authUserId, connectionId);
    revalidatePath("/dashboard/connections");
    revalidatePath("/dashboard/tables");

    return { success: true };
  } catch (error: any) {
    return { success: false, error: redactSecretsFromText(error?.message || "Failed to delete connection.") };
  }
}

export async function updateConnectionName(
  connectionId: string,
  userId: string,
  newName: string
) {
  try {
    const authUserId = await requireMatchingSessionUser(userId);
    if (!authUserId) return { success: false, error: "Unauthorized." };

    const resolved = await requireWorkspacePermission(connectionId, "manage_connections", authUserId);
    if (!resolved) {
      return { success: false, error: "Unauthorized or insufficient role to rename connection." };
    }

    const result = await db
      .update(connections)
      .set({ name: newName, updatedAt: new Date() })
      .where(eq(connections.id, resolved.id))
      .returning({ updatedId: connections.id });

    if (result.length === 0)
      return { success: false, error: "Unauthorized or connection not found." };

    await invalidateConnectionCache(authUserId, resolved.id);
    if (resolved.userId && resolved.userId !== authUserId) {
      await invalidateConnectionCache(resolved.userId, resolved.id);
    }
    revalidatePath("/dashboard");
    revalidatePath("/dashboard/tables");
    revalidatePath("/dashboard/studio");
    revalidatePath("/dashboard/impact");

    return { success: true };
  } catch (error: any) {
    return { success: false, error: redactSecretsFromText(error?.message || "Failed to update connection name.") };
  }
}

export async function runCustomQuery(
  connectionId: string,
  userId: string | undefined,
  sqlText: string,
  params?: any[],
  options: { maxRows?: number; timeoutMs?: number } = {}
) {
  const startedAt = Date.now();
  try {
    const isDemo = connectionId === DEMO_CONNECTION_ID || connectionId === "demo-mode";
    const authUserId = isDemo ? undefined : await requireMatchingSessionUser(userId);
    if (!isDemo && !authUserId) {
      return { success: false, error: "Unauthorized or connection not found." };
    }
    const resolved = isDemo
      ? await resolveAuthorizedConnection(connectionId, null)
      : await requireWorkspacePermission(connectionId, "execute_sql", authUserId ?? null);
    if (!resolved) {
      return { success: false, error: "Unauthorized or insufficient role to execute SQL." };
    }
    if (resolved.needsReconnect) {
      return { success: false, error: RECONNECT_REQUIRED_MSG };
    }

    // Server-side SQL safety validation (read-only + single-statement + forbidden functions)
    const validation = validateReadOnlySql(sqlText, resolved.dialect);
    if (!validation.valid) {
      await recordAuditLog({
        userId: resolved.userId,
        connectionId: resolved.id,
        action: "query.blocked",
        status: "blocked",
        details: { reason: validation.reason, sqlPreview: sqlText.slice(0, 200) },
      });
      return { success: false, error: `Security Policy: ${validation.reason}` };
    }

    if (resolved.hostedSchema) {
      const schemaGuard = validateHostedSchemaSql(validation.normalizedSql, resolved.hostedSchema);
      if (!schemaGuard.valid) {
        return { success: false, error: `Security Policy: ${schemaGuard.reason}` };
      }
    }

    const policy = await getTableRbacPolicy(resolved.id, authUserId ?? null, resolved);
    const tableAccess = validateSqlTableAccess(validation.normalizedSql, policy);
    if (!tableAccess.allowed) {
      await recordAuditLog({
        userId: resolved.userId,
        connectionId: resolved.id,
        action: "query.blocked_rbac",
        status: "blocked",
        details: {
          blockedTables: tableAccess.blockedTables,
          sqlPreview: sqlText.slice(0, 200),
        },
      });
      return {
        success: false,
        restricted: true,
        error: `Access denied: Your RBAC group does not grant permission to query table(s): ${tableAccess.blockedTables.join(", ")}`,
      };
    }

    const maxRows = options.maxRows ?? DEFAULT_ROW_LIMIT;
    const timeoutMs = options.timeoutMs ?? DEFAULT_QUERY_TIMEOUT_MS;
    const limitedSql = enforceRowLimit(validation.normalizedSql, maxRows, resolved.dialect);

    if (resolved.dialect === "postgres") {
      const postgres = await getPostgres();
      const sqlConnection = postgres(resolved.uri, getPostgresDriverOptions(resolved.uri, 10));
      try {
        const result = await sqlConnection.begin("read only", async (tx) => {
          await tx.unsafe(`SET LOCAL statement_timeout = ${Math.floor(timeoutMs)}`);
          if (resolved.hostedSchema) {
            await tx.unsafe(
              `SET LOCAL search_path TO ${quoteIdentifier(resolved.hostedSchema, "postgres")}`
            );
          }
          return await tx.unsafe(limitedSql, params || []);
        });
        await recordAuditLog({
          userId: resolved.userId,
          connectionId: resolved.id,
          action: "query.execute",
          status: "success",
          details: { dialect: "postgres", rowCount: result.length, sqlPreview: limitedSql.slice(0, 200) },
          durationMs: Date.now() - startedAt,
        });
        return { success: true, data: JSON.parse(JSON.stringify(result)), appliedSql: limitedSql };
      } finally {
        await sqlConnection.end();
      }
    }

    if (resolved.dialect === "mysql") {
      const mysql = await getMySQL();
      let conn;
      try {
        conn = await mysql.createConnection(getMySQLDriverOptions(resolved.uri, 10_000));
        await conn.execute(`SET SESSION MAX_EXECUTION_TIME = ${Math.floor(timeoutMs)}`).catch(() => {});
        const [rows] = await conn.execute(limitedSql, params || []);
        const data = JSON.parse(JSON.stringify(rows));
        await recordAuditLog({
          userId: resolved.userId,
          connectionId: resolved.id,
          action: "query.execute",
          status: "success",
          details: { dialect: "mysql", rowCount: Array.isArray(data) ? data.length : 0 },
          durationMs: Date.now() - startedAt,
        });
        return { success: true, data, appliedSql: limitedSql };
      } finally {
        if (conn) await conn.end();
      }
    }

    if (resolved.dialect === "snowflake") {
      const snowflake = await getSnowflake();
      const url = new URL(resolved.uri);
      const connection = snowflake.createConnection({
        account: url.hostname,
        username: decodeURIComponent(url.username),
        password: decodeURIComponent(url.password),
        database: url.pathname.split("/")[1],
        schema: url.pathname.split("/")[2] || "PUBLIC",
        warehouse: url.searchParams.get("warehouse") || undefined,
      });
      await new Promise<void>((res, rej) => connection.connect((err) => (err ? rej(err) : res())));
      try {
        const rows = await new Promise<any[]>((res, rej) => {
          connection.execute({
            sqlText: limitedSql,
            binds: (params || []) as never[],
            complete: (err, _stmt, data) => (err ? rej(err) : res((data as any[]) ?? [])),
          });
        });
        await recordAuditLog({
          userId: resolved.userId,
          connectionId: resolved.id,
          action: "query.execute",
          status: "success",
          details: { dialect: "snowflake", rowCount: rows.length },
          durationMs: Date.now() - startedAt,
        });
        return { success: true, data: JSON.parse(JSON.stringify(rows)), appliedSql: limitedSql };
      } finally {
        await new Promise<void>((resolve) => connection.destroy(() => resolve()));
      }
    }

    return { success: false, error: `Unsupported dialect: ${resolved.dialect}` };
  } catch (error: any) {
    return { success: false, error: redactSecretsFromText(error?.message || "Query execution failed.") };
  }
}

export async function analyzeImpactAction(query: string) {
  try {
    const sessionUserId = await getCurrentSessionUserId();
    if (!sessionUserId) {
      return { success: false, error: "Unauthorized." };
    }
    const apiKey = process.env.GROQ_API_KEY;
    if (!apiKey) {
      throw new Error("GROQ_API_KEY is not configured on the server.");
    }

    // Strip SQL string literals/comments and scrub secrets before sending to Groq
    const sanitizedQuery = redactSecretsFromText(stripSqlLiteralsAndComments(query));
    assertNoRowLevelData({ query: sanitizedQuery });

    const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "openai/gpt-oss-20b",
        messages: [
          {
            role: "system",
            content:
              'Analyze the provided SQL query. Identify table relationships as a graph. Determine the \'depth\' (number of joins/hops). Provide a JSON response: { "depth": number, "relations": ["tableA -> tableB"], "impact": "description" }',
          },
          { role: "user", content: sanitizedQuery },
        ],
        response_format: { type: "json_object" },
      }),
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error?.message || "Groq API Error");
    }

    if (data.choices && data.choices.length > 0) {
      return { success: true, data: JSON.parse(data.choices[0].message.content) };
    }

    return { success: false, error: "No analysis generated from Groq." };
  } catch (err: any) {
    console.error("Groq Analysis Failed", err);
    return { success: false, error: err.message || "Groq Analysis Failed" };
  }
}

export async function inspectConnectionSchema(
  connectionId: string,
  userId?: string,
  options: { sampleRows?: number; includeSamples?: boolean } = {}
) {
  const { sampleRows = 3, includeSamples = false } = options;
  const safeSampleRows = Math.max(0, Math.min(10, Math.floor(sampleRows)));

  try {
    const isDemo = connectionId === DEMO_CONNECTION_ID || connectionId === "demo-mode";
    const authUserId = isDemo ? undefined : await requireMatchingSessionUser(userId);
    if (!isDemo && !authUserId) {
      return { success: false, error: "Unauthorized or connection not found." };
    }
    const resolved = isDemo
      ? await resolveAuthorizedConnection(connectionId, null)
      : await requireWorkspacePermission(connectionId, "execute_sql", authUserId ?? null);
    if (!resolved) {
      return { success: false, error: "Unauthorized or insufficient role to execute SQL." };
    }
    if (resolved.needsReconnect) {
      return { success: false, error: RECONNECT_REQUIRED_MSG };
    }

    const scanResult = await scanDatabase(resolved.id, resolved.uri, {
      includePolymorphic: false,
    });
    if (!scanResult.success) {
      return { success: false, error: scanResult.error };
    }

    const { snapshot } = scanResult;
    const tableDetails: Record<string, { rowCount: number; sample: any[]; columns: any[] }> = {};

    let sqlConn: ReturnType<Awaited<ReturnType<typeof getPostgres>>> | null = null;
    if (includeSamples && safeSampleRows > 0 && resolved.dialect === "postgres") {
      const postgres = await getPostgres();
      sqlConn = postgres(resolved.uri, { max: 1, connect_timeout: 10 });
    }

    try {
      for (const table of snapshot.tables) {
        let sample: any[] = [];
        if (sqlConn && includeSamples && safeSampleRows > 0) {
          try {
            const qTable = quoteQualifiedTable(table.schema, table.name, "postgres");
            sample = JSON.parse(
              JSON.stringify(await sqlConn.unsafe(`SELECT * FROM ${qTable} LIMIT $1`, [safeSampleRows]))
            );
          } catch {
            sample = [];
          }
        }
        tableDetails[table.name] = {
          rowCount: table.rowCount ?? 0,
          sample,
          columns: table.columns.map((c) => ({
            table_name: table.name,
            column_name: c.name,
            data_type: c.dataType,
            is_nullable: c.nullable ? "YES" : "NO",
            column_default: c.defaultValue,
          })),
        };
      }
    } finally {
      if (sqlConn) await sqlConn.end();
    }

    return {
      success: true,
      data: {
        connectionId: resolved.id,
        uri: redactUri(resolved.uri),
        tableCount: snapshot.tables.length,
        tables: snapshot.tables.map((t) => t.name),
        pkFkRelationships: snapshot.relationships,
        tableDetails,
        snapshot,
      },
    };
  } catch (error: any) {
    console.error("[inspectConnectionSchema] Error:", error);
    return { success: false, error: error.message };
  }
}

export async function getSampleRowsAction(
  connectionId: string,
  tableName: string,
  userId?: string,
  schemaName?: string
) {
  const isDemo = connectionId === DEMO_CONNECTION_ID || connectionId === "demo-mode";
  const authUserId = isDemo ? undefined : await requireMatchingSessionUser(userId);
  if (!isDemo && !authUserId) return { success: false, error: "Unauthorized or connection not found." };
  const resolved = await resolveAuthorizedConnection(connectionId, authUserId ?? null);
  if (!resolved) return { success: false, error: "Unauthorized or connection not found." };
  const policy = await getTableRbacPolicy(resolved.id, authUserId ?? null, resolved);
  if (!policy.canAccessTable(tableName, schemaName ?? resolved.hostedSchema)) {
    return {
      success: false,
      restricted: true,
      error: "You don't have access to this table's data.",
    };
  }
  if (resolved.needsReconnect) return { success: false, error: RECONNECT_REQUIRED_MSG };

  if (resolved.dialect === "postgres") {
    const postgres = await getPostgres();
    const sqlConnection = postgres(resolved.uri, { max: 1, connect_timeout: 10 });
    try {
      const target = await resolvePostgresTarget(
        sqlConnection,
        tableName,
        schemaName ?? resolved.hostedSchema
      );
      const data = await sqlConnection.unsafe(`SELECT * FROM ${target.quoted} LIMIT 2`);
      return { success: true, data: JSON.parse(JSON.stringify(data)) };
    } catch (error: any) {
      return { success: false, error: error.message };
    } finally {
      await sqlConnection.end();
    }
  } else if (resolved.dialect === "mysql") {
    const mysql = await getMySQL();
    let connection;
    try {
      connection = await mysql.createConnection({ uri: resolved.uri, connectTimeout: 10_000 });
      const parsed = splitSchemaAndTable(tableName);
      const quoted = quoteQualifiedTable(schemaName ?? parsed.schema, parsed.table, "mysql");
      const [rows]: any = await connection.execute(`SELECT * FROM ${quoted} LIMIT 2`);
      return { success: true, data: JSON.parse(JSON.stringify(rows)) };
    } catch (error: any) {
      return { success: false, error: error.message };
    } finally {
      if (connection) await connection.end();
    }
  } else if (resolved.dialect === "snowflake") {
    const snowflake = await getSnowflake();
    try {
      const url = new URL(resolved.uri);
      const connection = snowflake.createConnection({
        account: url.hostname,
        username: decodeURIComponent(url.username),
        password: decodeURIComponent(url.password),
        database: url.pathname.split("/")[1],
        schema: url.pathname.split("/")[2] || "PUBLIC",
        warehouse: url.searchParams.get("warehouse") || undefined,
      });

      await new Promise<void>((res, rej) => connection.connect((err) => (err ? rej(err) : res())));
      try {
        const parsed = splitSchemaAndTable(tableName);
        const quoted = quoteQualifiedTable(schemaName ?? parsed.schema, parsed.table, "snowflake");
        const rows: any = await new Promise((res, rej) => {
          connection.execute({
            sqlText: `SELECT * FROM ${quoted} LIMIT 2`,
            complete: (err, _stmt, data) => (err ? rej(err) : res(data)),
          });
        });
        return { success: true, data: rows };
      } finally {
        await new Promise<void>((resolve) => connection.destroy(() => resolve()));
      }
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  }
  return { success: false, error: "Unsupported database provider." };
}
