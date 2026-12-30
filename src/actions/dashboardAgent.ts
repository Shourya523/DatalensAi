"use server";

import { and, desc, eq } from "drizzle-orm";
import { db } from "@/src/db";
import { aiDashboards } from "@/src/db/schema";
import {
  DEMO_CONNECTION_ID,
  getCurrentSessionUserId,
  requireWorkspacePermission,
  resolveAuthorizedConnection,
} from "@/src/lib/security/connections";
import { ensureRbacSchema } from "@/src/lib/security/rbac-schema";
import { getAssignedCustomDashboardIdsForUser } from "./customDashboards";
import { getTableRbacPolicy, validateSqlTableAccess } from "@/src/lib/security/tableRbac";
import {
  DEFAULT_QUERY_TIMEOUT_MS,
  enforceRowLimit,
  quoteIdentifier,
  validateHostedSchemaSql,
  validateReadOnlySql,
} from "@/src/lib/security/sql-safety";
import { getMySQLDriverOptions, getPostgresDriverOptions } from "@/src/lib/security/network";
import { assertNoRowLevelData, generateGeminiText } from "@/src/lib/intelligence/ai";
import {
  buildFocusPromptSection,
  DashboardFocusSelectionSchema,
  type DashboardFocusSelection,
} from "@/src/lib/intelligence/dashboard-intent";
import { generateDashboardWithAgent } from "@/src/lib/intelligence/dashboard-agent";
import {
  applyWidgetFilters,
  buildDeterministicStarterDashboard,
  computeChartStats,
} from "@/src/lib/intelligence/dashboard-stats";
import {
  DASHBOARD_GENERATOR_VERSION,
  DashboardSpecSchema,
  DashboardWidgetSchema,
  type ChartLocalStats,
  type DashboardFilterSpec,
  type DashboardSection,
  type DashboardSpec,
  type DashboardWidgetSpec,
  type FilterValueMap,
  type SavedDashboardDTO,
} from "@/src/lib/intelligence/dashboard-types";
import { loadSnapshotForAgent } from "@/src/lib/intelligence/chat-agent";
import { redactSecretsFromText } from "@/src/lib/intelligence/privacy-guard";
import {
  getCachedValue,
  hashCachePayload,
  invalidateConnectionCache,
  setCachedValue,
} from "@/src/lib/cache/cache";

const getPostgres = async () => (await import("postgres")).default;
const getMySQL = async () => (await import("mysql2/promise")).default;
const getSnowflake = async () => (await import("snowflake-sdk")).default;

function toDTO(row: typeof aiDashboards.$inferSelect): SavedDashboardDTO {
  return {
    id: row.id,
    connectionId: row.connectionId,
    title: row.title,
    description: row.description,
    prompt: row.prompt,
    spec: DashboardSpecSchema.parse(row.spec),
    isDefault: row.isDefault,
    isCustomGroup: row.isCustomGroup,
    groupName: row.groupName ?? null,
    assignedTables: Array.isArray(row.assignedTables) ? row.assignedTables : [],
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listDashboardsAction(
  connectionId: string
): Promise<{ success: boolean; data: SavedDashboardDTO[]; error?: string }> {
  try {
    await ensureRbacSchema();
    const resolved = await resolveAuthorizedConnection(connectionId);
    if (!resolved) {
      return { success: false, data: [], error: "Unauthorized or connection not found." };
    }

    const sessionUserId = await getCurrentSessionUserId();
    const rows = await db
      .select()
      .from(aiDashboards)
      .where(eq(aiDashboards.connectionId, resolved.id))
      .orderBy(desc(aiDashboards.isDefault), desc(aiDashboards.createdAt));

    const hasCustomGroups = rows.some((r) => r.isCustomGroup);
    if (!resolved.isOwner && hasCustomGroups) {
      const assignedIds = new Set(
        await getAssignedCustomDashboardIdsForUser(resolved.id, sessionUserId)
      );
      const allowed = rows.filter((r) => r.isCustomGroup && assignedIds.has(r.id)).map(toDTO);
      return { success: true, data: allowed };
    }

    const cacheHit = await getCachedValue<SavedDashboardDTO[]>(
      sessionUserId ?? resolved.userId,
      resolved.id,
      "dashboards",
      "list",
      120
    );
    if (cacheHit.hit) {
      return { success: true, data: cacheHit.data };
    }

    const dtos = rows.map(toDTO);
    await setCachedValue(sessionUserId ?? resolved.userId, resolved.id, "dashboards", "list", dtos, 120);
    return { success: true, data: dtos };
  } catch (err: unknown) {
    return {
      success: false,
      data: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Loads the default dashboard for a database, or automatically generates one
 * strictly from canonical metadata (deterministic instant starter so first load is fast & rock-solid!).
 */
export async function getOrCreateDefaultDashboardAction(
  connectionId: string
): Promise<{
  success: boolean;
  data?: SavedDashboardDTO;
  all?: SavedDashboardDTO[];
  restrictedToCustomGroups?: boolean;
  error?: string;
}> {
  try {
    await ensureRbacSchema();
    const resolved = await resolveAuthorizedConnection(connectionId);
    if (!resolved) {
      return { success: false, error: "Unauthorized or connection not found." };
    }

    const existing = await db
      .select()
      .from(aiDashboards)
      .where(eq(aiDashboards.connectionId, resolved.id))
      .orderBy(desc(aiDashboards.isDefault), desc(aiDashboards.createdAt));

    const hasCustomGroups = existing.some((r) => r.isCustomGroup);
    if (!resolved.isOwner && hasCustomGroups) {
      const sessionUserId = await getCurrentSessionUserId();
      const assignedIds = new Set(
        await getAssignedCustomDashboardIdsForUser(resolved.id, sessionUserId)
      );
      const allowedDtos = existing
        .filter((r) => r.isCustomGroup && assignedIds.has(r.id))
        .map(toDTO);
      if (allowedDtos.length === 0) {
        return {
          success: false,
          restrictedToCustomGroups: true,
          error:
            "Access restricted. No custom dashboard group has been assigned to your account.",
        };
      }
      return {
        success: true,
        restrictedToCustomGroups: true,
        data: allowedDtos[0],
        all: allowedDtos,
      };
    }

    if (existing.length > 0) {
      const dtos = existing.map(toDTO);
      const primary = dtos[0];

      // Auto-upgrade legacy sparse deterministic v1 starter dashboards to the
      // unrestricted comprehensive v2 engine on first load.
      if (
        primary.isDefault &&
        primary.spec.generatedBy === "deterministic" &&
        (primary.spec.generatorVersion ?? 1) < DASHBOARD_GENERATOR_VERSION
      ) {
        const snapshot = await loadSnapshotForAgent(resolved);
        if (snapshot && snapshot.tables.length > 0) {
          const upgradedSpec = buildDeterministicStarterDashboard(snapshot);
          const now = new Date();
          const [updated] = await db
            .update(aiDashboards)
            .set({
              title: upgradedSpec.title,
              description: upgradedSpec.description,
              spec: upgradedSpec,
              updatedAt: now,
            })
            .where(eq(aiDashboards.id, primary.id))
            .returning();
          const upgradedDto = toDTO(updated);
          return {
            success: true,
            data: upgradedDto,
            all: [upgradedDto, ...dtos.slice(1)],
          };
        }
      }

      return { success: true, data: primary, all: dtos };
    }

    const snapshot = await loadSnapshotForAgent(resolved);
    if (!snapshot || snapshot.tables.length === 0) {
      return {
        success: false,
        error: "Could not inspect tables for this database connection.",
      };
    }

    const spec = buildDeterministicStarterDashboard(snapshot);
    const id = crypto.randomUUID();
    const now = new Date();

    // Persist blueprint (zero row data stored)
    const [inserted] = await db
      .insert(aiDashboards)
      .values({
        id,
        connectionId: resolved.id,
        userId: resolved.userId,
        title: spec.title,
        description: spec.description,
        prompt: null,
        spec,
        isDefault: true,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    const dto = toDTO(inserted);
    return { success: true, data: dto, all: [dto] };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Runs the Zero-Row Privacy AI Dashboard Builder Agent with all chart tools
 * to design & persist a brand-new custom dashboard from natural language.
 */
export async function generateDashboardFromPromptAction(
  connectionId: string,
  prompt: string,
  focusConfig?: DashboardFocusSelection
): Promise<{ success: boolean; data?: SavedDashboardDTO; error?: string }> {
  try {
    const resolved = await requireWorkspacePermission(connectionId, "manage_dashboards");
    if (!resolved) {
      return { success: false, error: "Unauthorized or insufficient role to manage dashboards." };
    }

    const snapshot = await loadSnapshotForAgent(resolved);
    if (!snapshot || snapshot.tables.length === 0) {
      return { success: false, error: "No database metadata available for this connection." };
    }

    let combinedPrompt = prompt.trim();
    if (focusConfig) {
      const parsedFocus = DashboardFocusSelectionSchema.parse(focusConfig);
      const focusSection = buildFocusPromptSection(parsedFocus);
      if (focusSection) {
        combinedPrompt = `${combinedPrompt || "Build a tailored analytical dashboard focused on the user's selected tables, features, tags, and combinations."}\n${focusSection}`;
      }
    }

    const spec: DashboardSpec = await generateDashboardWithAgent(snapshot, combinedPrompt);
    const id = crypto.randomUUID();
    const now = new Date();

    const [inserted] = await db
      .insert(aiDashboards)
      .values({
        id,
        connectionId: resolved.id,
        userId: resolved.userId,
        title: spec.title,
        description: spec.description,
        prompt: prompt.trim() || null,
        spec,
        isDefault: false,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    await invalidateConnectionCache(resolved.userId, resolved.id);
    return { success: true, data: toDTO(inserted) };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function rebuildDefaultDashboardAction(
  connectionId: string
): Promise<{ success: boolean; data?: SavedDashboardDTO; error?: string }> {
  try {
    const resolved = await requireWorkspacePermission(connectionId, "manage_dashboards");
    if (!resolved) {
      return { success: false, error: "Unauthorized or insufficient role to manage dashboards." };
    }

    const snapshot = await loadSnapshotForAgent(resolved);
    if (!snapshot || snapshot.tables.length === 0) {
      return { success: false, error: "Could not inspect tables for this database connection." };
    }

    const spec = buildDeterministicStarterDashboard(snapshot);
    const existing = await db
      .select()
      .from(aiDashboards)
      .where(and(eq(aiDashboards.connectionId, resolved.id), eq(aiDashboards.isDefault, true)));

    const now = new Date();
    if (existing.length > 0) {
      const [updated] = await db
        .update(aiDashboards)
        .set({
          title: spec.title,
          description: spec.description,
          spec,
          updatedAt: now,
        })
        .where(eq(aiDashboards.id, existing[0].id))
        .returning();
      await invalidateConnectionCache(resolved.userId, resolved.id);
      return { success: true, data: toDTO(updated) };
    }

    const [inserted] = await db
      .insert(aiDashboards)
      .values({
        id: crypto.randomUUID(),
        connectionId: resolved.id,
        userId: resolved.userId,
        title: spec.title,
        description: spec.description,
        prompt: null,
        spec,
        isDefault: true,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    await invalidateConnectionCache(resolved.userId, resolved.id);
    return { success: true, data: toDTO(inserted) };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function deleteDashboardAction(connectionId: string, dashboardId: string) {
  try {
    const resolved = await requireWorkspacePermission(connectionId, "manage_dashboards");
    if (!resolved) return { success: false, error: "Unauthorized or insufficient role." };

    await db
      .delete(aiDashboards)
      .where(and(eq(aiDashboards.id, dashboardId), eq(aiDashboards.connectionId, resolved.id)));

    await invalidateConnectionCache(resolved.userId, resolved.id);
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Updates widget order, span sizes, hidden flags, section order, and section titles
 * on any Overview / AI Dashboard (and custom dashboards).
 */
export async function updateDashboardLayoutAction(
  connectionId: string,
  dashboardId: string,
  layout: {
    widgets: DashboardWidgetSpec[];
    sectionOrder?: DashboardSection[];
    sectionTitles?: Record<string, string>;
  }
): Promise<{ success: boolean; data?: SavedDashboardDTO; error?: string }> {
  try {
    await ensureRbacSchema();
    const isDemo = connectionId === DEMO_CONNECTION_ID || connectionId === "demo-mode";
    const resolved = isDemo
      ? await resolveAuthorizedConnection(connectionId)
      : await requireWorkspacePermission(connectionId, "manage_dashboards");

    if (!resolved) {
      return { success: false, error: "Unauthorized or insufficient role to edit dashboard." };
    }

    const [existing] = await db
      .select()
      .from(aiDashboards)
      .where(and(eq(aiDashboards.id, dashboardId), eq(aiDashboards.connectionId, resolved.id)))
      .limit(1);

    if (!existing) {
      return { success: false, error: "Dashboard not found." };
    }

    if (!layout.widgets || layout.widgets.length === 0) {
      return { success: false, error: "Keep at least one chart on the dashboard (or hide it instead)." };
    }

    const parsedSpec = DashboardSpecSchema.parse(existing.spec);
    const parsedWidgets = DashboardWidgetSchema.array().min(1).parse(layout.widgets);
    const nextSpec = {
      ...parsedSpec,
      widgets: parsedWidgets,
      ...(layout.sectionOrder !== undefined ? { sectionOrder: layout.sectionOrder } : {}),
      ...(layout.sectionTitles !== undefined ? { sectionTitles: layout.sectionTitles } : {}),
    };

    const [updated] = await db
      .update(aiDashboards)
      .set({
        spec: nextSpec,
        updatedAt: new Date(),
      })
      .where(eq(aiDashboards.id, existing.id))
      .returning();

    const sessionUserId = await getCurrentSessionUserId();
    await invalidateConnectionCache(sessionUserId ?? resolved.userId, resolved.id);
    return { success: true, data: toDTO(updated) };
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export type WidgetExecutionResult = {
  success: boolean;
  rows: Record<string, unknown>[];
  stats?: ChartLocalStats;
  appliedSql?: string;
  cached?: "l1";
  error?: string;
};

/**
 * Executes ALL dashboard widget queries in ONE single Server Action round-trip
 * using per-(user, connection) local LRU caching AND one pooled DB
 * connection for misses. ZERO result rows are ever sent to any AI provider.
 */
export async function executeDashboardWidgetsBatchAction(
  connectionId: string,
  widgets: DashboardWidgetSpec[],
  filterValues: FilterValueMap = {},
  options: {
    skipCache?: boolean;
    ttlSeconds?: number;
    filterSpecs?: DashboardFilterSpec[];
    dashboardId?: string;
  } = {}
): Promise<{
  success: boolean;
  results: Record<string, WidgetExecutionResult>;
  cacheHits?: number;
  error?: string;
}> {
  const results: Record<string, WidgetExecutionResult> = {};
  let cacheHits = 0;
  if (!widgets || widgets.length === 0) {
    return { success: true, results, cacheHits: 0 };
  }

  try {
    await ensureRbacSchema();
    const resolved = await resolveAuthorizedConnection(connectionId);
    if (!resolved) {
      return { success: false, results, error: "Unauthorized or connection not found." };
    }
    if (resolved.needsReconnect) {
      return {
        success: false,
        results,
        error: "This connection was encrypted with a different key. Reconnect it to load live widget data.",
      };
    }

    if (!resolved.isOwner) {
      const customRows = await db
        .select({ id: aiDashboards.id, assignedTables: aiDashboards.assignedTables })
        .from(aiDashboards)
        .where(and(eq(aiDashboards.connectionId, resolved.id), eq(aiDashboards.isCustomGroup, true)));

      if (customRows.length > 0) {
        const sessionUserId = await getCurrentSessionUserId();
        const assignedIds = new Set(
          await getAssignedCustomDashboardIdsForUser(resolved.id, sessionUserId)
        );
        if (options.dashboardId && !assignedIds.has(options.dashboardId)) {
          return {
            success: false,
            results,
            error: "Access restricted: you do not have permission to view this dashboard group.",
          };
        }
        if (assignedIds.size === 0) {
          return {
            success: false,
            results,
            error: "Access restricted: no custom dashboard group assigned to your account.",
          };
        }
      }
    }

    const ttlSeconds = options.ttlSeconds ?? 180;

    // Prepare, validate, and check per-(user, connection) local LRU cache before touching DB
    const preparedWithNulls = await Promise.all(
      widgets.map(async (widget) => {
        const filtered = applyWidgetFilters(
          widget.sql,
          widget,
          filterValues,
          resolved.dialect,
          options.filterSpecs
        );
        const validation = validateReadOnlySql(filtered.sql, resolved.dialect);
        if (!validation.valid) {
          results[widget.id] = {
            success: false,
            rows: [],
            error: `Blocked: ${validation.reason}`,
          };
          return null;
        }
        if (resolved.hostedSchema) {
          const schemaCheck = validateHostedSchemaSql(validation.normalizedSql, resolved.hostedSchema);
          if (!schemaCheck.valid) {
            results[widget.id] = {
              success: false,
              rows: [],
              error: `Blocked: ${schemaCheck.reason}`,
            };
            return null;
          }
        }
        const safeSql = enforceRowLimit(validation.normalizedSql, 250, resolved.dialect);
        const cacheKey = hashCachePayload({
          widgetId: widget.id,
          sql: safeSql,
          params: filtered.params,
        });

        if (!options.skipCache) {
          const hit = await getCachedValue<WidgetExecutionResult>(
            resolved.userId,
            resolved.id,
            "widget",
            cacheKey,
            ttlSeconds
          );
          if (hit.hit && hit.data.success) {
            cacheHits++;
            results[widget.id] = { ...hit.data, cached: hit.source };
            return null;
          }
        }

        return { widget, params: filtered.params, safeSql, cacheKey };
      })
    );

    const prepared = preparedWithNulls.filter((item): item is NonNullable<typeof item> => item !== null);

    if (prepared.length === 0) {
      return { success: true, results, cacheHits };
    }

    const saveCacheTasks: Promise<void>[] = [];

    if (resolved.dialect === "postgres") {
      const postgres = await getPostgres();
      const opts = getPostgresDriverOptions(resolved.uri, 10);
      const pool = postgres(resolved.uri, { ...opts, max: Math.min(8, Math.max(2, prepared.length)) });
      try {
        await Promise.all(
          prepared.map(async ({ widget, params, safeSql, cacheKey }) => {
            try {
              const res = await pool.begin("read only", async (tx) => {
                await tx.unsafe(`SET LOCAL statement_timeout = ${DEFAULT_QUERY_TIMEOUT_MS}`);
                if (resolved.hostedSchema) {
                  await tx.unsafe(
                    `SET LOCAL search_path TO ${quoteIdentifier(resolved.hostedSchema, "postgres")}`
                  );
                }
                return await tx.unsafe(safeSql, params as never[]);
              });
              const rows: Record<string, unknown>[] = JSON.parse(JSON.stringify(res));
              const stats = computeChartStats(rows, widget.xKey, widget.yKey);
              const payload: WidgetExecutionResult = { success: true, rows, stats, appliedSql: safeSql };
              results[widget.id] = payload;
              saveCacheTasks.push(
                setCachedValue(resolved.userId, resolved.id, "widget", cacheKey, payload, ttlSeconds)
              );
            } catch (err: unknown) {
              results[widget.id] = {
                success: false,
                rows: [],
                appliedSql: safeSql,
                error: err instanceof Error ? err.message : String(err),
              };
            }
          })
        );
      } finally {
        await pool.end();
      }
    } else if (resolved.dialect === "mysql") {
      const mysql = await getMySQL();
      const baseOpts = getMySQLDriverOptions(resolved.uri, 10_000);
      const pool = mysql.createPool({
        ...baseOpts,
        connectionLimit: Math.min(8, Math.max(2, prepared.length)),
      });
      try {
        await Promise.all(
          prepared.map(async ({ widget, params, safeSql, cacheKey }) => {
            const conn = await pool.getConnection();
            try {
              await conn.execute(`SET SESSION MAX_EXECUTION_TIME = ${Math.floor(DEFAULT_QUERY_TIMEOUT_MS)}`).catch(() => {});
              await conn.query("START TRANSACTION READ ONLY").catch(() => {});
              const [res] = await conn.execute(safeSql, params as never[]);
              await conn.query("ROLLBACK").catch(() => {});
              const rows: Record<string, unknown>[] = JSON.parse(JSON.stringify(res));
              const stats = computeChartStats(rows, widget.xKey, widget.yKey);
              const payload: WidgetExecutionResult = { success: true, rows, stats, appliedSql: safeSql };
              results[widget.id] = payload;
              saveCacheTasks.push(
                setCachedValue(resolved.userId, resolved.id, "widget", cacheKey, payload, ttlSeconds)
              );
            } catch (err: unknown) {
              await conn.query("ROLLBACK").catch(() => {});
              results[widget.id] = {
                success: false,
                rows: [],
                appliedSql: safeSql,
                error: redactSecretsFromText(err instanceof Error ? err.message : String(err)),
              };
            } finally {
              conn.release();
            }
          })
        );
      } finally {
        await pool.end();
      }
    } else if (resolved.dialect === "snowflake") {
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
        for (const { widget, params, safeSql, cacheKey } of prepared) {
          try {
            const res = await new Promise<Record<string, unknown>[]>((resolve, reject) => {
              connection.execute({
                sqlText: safeSql,
                binds: params as never[],
                complete: (err, _stmt, data) =>
                  err ? reject(err) : resolve((data as Record<string, unknown>[]) ?? []),
              });
            });
            const rows: Record<string, unknown>[] = JSON.parse(JSON.stringify(res));
            const stats = computeChartStats(rows, widget.xKey, widget.yKey);
            const payload: WidgetExecutionResult = { success: true, rows, stats, appliedSql: safeSql };
            results[widget.id] = payload;
            saveCacheTasks.push(
              setCachedValue(resolved.userId, resolved.id, "widget", cacheKey, payload, ttlSeconds)
            );
          } catch (err: unknown) {
            results[widget.id] = {
              success: false,
              rows: [],
              appliedSql: safeSql,
              error: err instanceof Error ? err.message : String(err),
            };
          }
        }
      } finally {
        await new Promise<void>((resolve) => connection.destroy(() => resolve()));
      }
    }

    await Promise.allSettled(saveCacheTasks);
    return { success: true, results, cacheHits };
  } catch (err: unknown) {
    return {
      success: false,
      results,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Executes a single chart widget's validated read-only SQL directly against the DB
 * and returns rows STRAIGHT to the browser + deterministic local stats.
 * ZERO result rows are ever sent back to any AI provider.
 */
export async function executeWidgetQueryAction(
  connectionId: string,
  widget: DashboardWidgetSpec,
  filterValues: FilterValueMap = {},
  filterSpecs?: DashboardFilterSpec[]
): Promise<WidgetExecutionResult> {
  try {
    const resolved = await resolveAuthorizedConnection(connectionId);
    if (!resolved) {
      return { success: false, rows: [], error: "Unauthorized or connection not found." };
    }
    if (resolved.needsReconnect) {
      return {
        success: false,
        rows: [],
        error: "This connection was encrypted with a different key. Reconnect it to load live widget data.",
      };
    }

    const filtered = applyWidgetFilters(
      widget.sql,
      widget,
      filterValues,
      resolved.dialect,
      filterSpecs
    );
    const validation = validateReadOnlySql(filtered.sql, resolved.dialect);
    if (!validation.valid) {
      return { success: false, rows: [], error: `Blocked: ${validation.reason}` };
    }
    if (resolved.hostedSchema) {
      const schemaCheck = validateHostedSchemaSql(validation.normalizedSql, resolved.hostedSchema);
      if (!schemaCheck.valid) {
        return { success: false, rows: [], error: `Blocked: ${schemaCheck.reason}` };
      }
    }

    const policy = await getTableRbacPolicy(resolved.id, undefined, resolved);
    const rbacCheck = validateSqlTableAccess(validation.normalizedSql, policy);
    if (!rbacCheck.allowed) {
      return {
        success: false,
        rows: [],
        error: `Access denied: Your RBAC group does not grant permission to query table(s): ${rbacCheck.blockedTables.join(", ")}`,
      };
    }

    const safeSql = enforceRowLimit(validation.normalizedSql, 250, resolved.dialect);
    let rows: Record<string, unknown>[] = [];

    if (resolved.dialect === "postgres") {
      const postgres = await getPostgres();
      const sqlConn = postgres(resolved.uri, getPostgresDriverOptions(resolved.uri, 10));
      try {
        const res = await sqlConn.begin("read only", async (tx) => {
          await tx.unsafe(`SET LOCAL statement_timeout = ${DEFAULT_QUERY_TIMEOUT_MS}`);
          if (resolved.hostedSchema) {
            await tx.unsafe(
              `SET LOCAL search_path TO ${quoteIdentifier(resolved.hostedSchema, "postgres")}`
            );
          }
          return await tx.unsafe(safeSql, filtered.params as never[]);
        });
        rows = JSON.parse(JSON.stringify(res));
      } finally {
        await sqlConn.end();
      }
    } else if (resolved.dialect === "mysql") {
      const mysql = await getMySQL();
      const conn = await mysql.createConnection(getMySQLDriverOptions(resolved.uri, 10_000));
      try {
        await conn.execute(`SET SESSION MAX_EXECUTION_TIME = ${Math.floor(DEFAULT_QUERY_TIMEOUT_MS)}`).catch(() => {});
        await conn.query("START TRANSACTION READ ONLY").catch(() => {});
        const [res] = await conn.execute(safeSql, filtered.params as never[]);
        await conn.query("ROLLBACK").catch(() => {});
        rows = JSON.parse(JSON.stringify(res));
      } finally {
        await conn.end();
      }
    } else if (resolved.dialect === "snowflake") {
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
        const res = await new Promise<Record<string, unknown>[]>((resolve, reject) => {
          connection.execute({
            sqlText: safeSql,
            binds: filtered.params as never[],
            complete: (err, _stmt, data) =>
              err ? reject(err) : resolve((data as Record<string, unknown>[]) ?? []),
          });
        });
        rows = JSON.parse(JSON.stringify(res));
      } finally {
        await new Promise<void>((resolve) => connection.destroy(() => resolve()));
      }
    }

    const stats = computeChartStats(rows, widget.xKey, widget.yKey);
    return { success: true, rows, stats, appliedSql: safeSql };
  } catch (err: unknown) {
    return {
      success: false,
      rows: [],
      error: redactSecretsFromText(err instanceof Error ? err.message : String(err)),
    };
  }
}

/**
 * Executes a validated read-only SQL block directly from the Chat UI.
 * Results stream STRAIGHT from the user's database to the browser — ZERO rows
 * are ever sent to Gemini or any external AI provider (strict Zero-Row Privacy).
 */
export async function executeInlineChatSqlAction(
  connectionId: string,
  rawSql: string
): Promise<{
  success: boolean;
  rows: Record<string, unknown>[];
  appliedSql?: string;
  durationMs?: number;
  offlineOnly?: boolean;
  error?: string;
}> {
  const started = Date.now();
  try {
    const isDemo = connectionId === DEMO_CONNECTION_ID || connectionId === "demo-mode";
    const resolved = isDemo
      ? await resolveAuthorizedConnection(connectionId)
      : await requireWorkspacePermission(connectionId, "execute_sql");
    if (!resolved) {
      return { success: false, rows: [], error: "Unauthorized or insufficient role to execute SQL." };
    }

    // Schema-only uploads / bridge metadata syncs / key-mismatched connections have no live reachable DB URI
    if (
      resolved.needsReconnect ||
      resolved.uri.startsWith("needs-reconnect://") ||
      resolved.uri.startsWith("schema-upload://") ||
      resolved.uri.startsWith("local-bridge://")
    ) {
      return {
        success: false,
        rows: [],
        offlineOnly: true,
        error: "Metadata-only connection — live SQL execution requires a reachable database.",
      };
    }

    const validation = validateReadOnlySql(rawSql, resolved.dialect);
    if (!validation.valid) {
      return { success: false, rows: [], error: `Blocked: ${validation.reason}` };
    }
    if (resolved.hostedSchema) {
      const schemaCheck = validateHostedSchemaSql(validation.normalizedSql, resolved.hostedSchema);
      if (!schemaCheck.valid) {
        return { success: false, rows: [], error: `Blocked: ${schemaCheck.reason}` };
      }
    }

    const policy = await getTableRbacPolicy(resolved.id, undefined, resolved);
    const rbacCheck = validateSqlTableAccess(validation.normalizedSql, policy);
    if (!rbacCheck.allowed) {
      return {
        success: false,
        rows: [],
        error: `Access denied: Your RBAC group does not grant permission to run SQL on table(s): ${rbacCheck.blockedTables.join(", ")}`,
      };
    }

    const safeSql = enforceRowLimit(validation.normalizedSql, 50, resolved.dialect);
    let rows: Record<string, unknown>[] = [];

    if (resolved.dialect === "postgres") {
      const postgres = await getPostgres();
      const sqlConn = postgres(resolved.uri, getPostgresDriverOptions(resolved.uri, 10));
      try {
        const res = await sqlConn.begin("read only", async (tx) => {
          await tx.unsafe(`SET LOCAL statement_timeout = ${DEFAULT_QUERY_TIMEOUT_MS}`);
          if (resolved.hostedSchema) {
            await tx.unsafe(
              `SET LOCAL search_path TO ${quoteIdentifier(resolved.hostedSchema, "postgres")}`
            );
          }
          return await tx.unsafe(safeSql);
        });
        rows = JSON.parse(JSON.stringify(res));
      } finally {
        await sqlConn.end();
      }
    } else if (resolved.dialect === "mysql") {
      const mysql = await getMySQL();
      const conn = await mysql.createConnection(getMySQLDriverOptions(resolved.uri, 10_000));
      try {
        await conn.execute(`SET SESSION MAX_EXECUTION_TIME = ${Math.floor(DEFAULT_QUERY_TIMEOUT_MS)}`).catch(() => {});
        await conn.query("START TRANSACTION READ ONLY").catch(() => {});
        const [res] = await conn.execute(safeSql);
        await conn.query("ROLLBACK").catch(() => {});
        rows = JSON.parse(JSON.stringify(res));
      } finally {
        await conn.end();
      }
    } else if (resolved.dialect === "snowflake") {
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
        const res = await new Promise<Record<string, unknown>[]>((resolve, reject) => {
          connection.execute({
            sqlText: safeSql,
            complete: (err, _stmt, data) =>
              err ? reject(err) : resolve((data as Record<string, unknown>[]) ?? []),
          });
        });
        rows = JSON.parse(JSON.stringify(res));
      } finally {
        await new Promise<void>((resolve) => connection.destroy(() => resolve()));
      }
    }

    return {
      success: true,
      rows,
      appliedSql: safeSql,
      durationMs: Date.now() - started,
    };
  } catch (err: unknown) {
    return {
      success: false,
      rows: [],
      durationMs: Date.now() - started,
      error: redactSecretsFromText(err instanceof Error ? err.message : String(err)),
    };
  }
}

/**
 * Per-chart Q&A in STRICT Zero-Row Privacy Mode:
 * Sends ONLY the chart metadata, SQL definition, related table dictionary,
 * and aggregate local stats (min/max/avg/trend/count) — NEVER raw row arrays!
 */
export async function askAboutChartAction(
  connectionId: string,
  widget: DashboardWidgetSpec,
  question: string,
  localStats: ChartLocalStats | null
): Promise<{ success: boolean; answer?: string; error?: string }> {
  try {
    const resolved = await resolveAuthorizedConnection(connectionId);
    if (!resolved) return { success: false, error: "Unauthorized." };

    const snapshot = await loadSnapshotForAgent(resolved);
    const sourceMeta = (snapshot?.tables ?? [])
      .filter((t) =>
        widget.sourceTables.some((st) => {
          const lower = st.toLowerCase();
          return lower === t.name.toLowerCase() || lower === `${t.schema}.${t.name}`.toLowerCase();
        })
      )
      .map((t) => ({
        table: `${t.schema}.${t.name}`,
        description: t.businessDescription ?? t.comment ?? null,
        columns: t.columns.map((c) => ({
          name: c.name,
          type: c.dataType,
          description: c.businessDescription ?? c.comment ?? null,
        })),
      }));

    const contextPayload: Record<string, unknown> = {
      chartTitle: widget.title,
      chartType: widget.type,
      subtitle: widget.subtitle,
      sql: widget.sql,
      xKey: widget.xKey,
      yKey: widget.yKey,
      sourceTableMetadata: sourceMeta,
      aggregateSummaryStats: localStats
        ? {
            pointCount: localStats.pointCount,
            numericColumn: localStats.numericColumn,
            min: localStats.min,
            max: localStats.max,
            sum: localStats.sum,
            avg: localStats.avg,
            firstValue: localStats.firstValue,
            lastValue: localStats.lastValue,
            trendDirection: localStats.trendDirection,
            trendPct: localStats.trendPct,
          }
        : null,
    };

    // Enforce zero-row privacy invariant
    assertNoRowLevelData(contextPayload);

    const systemInstruction = `You are a concise analytics assistant explaining a SINGLE dashboard chart in STRICT ZERO-ROW PRIVACY MODE.
You receive ONLY the chart's SQL query, table/column metadata, and aggregate summary numbers (min, max, avg, sum, trend %, count). You do NOT see individual raw rows.
- Answer directly, clearly, and concisely (2-5 sentences or tight bullets).
- Never invent specific individual row values or entity names you were not given.
- Reference exact column names and aggregate stats when explaining what is happening.
- Suggest a logical follow-up breakdown or filter if helpful.`;

    const prompt = `CHART CONTEXT (metadata + aggregates only):\n${JSON.stringify(contextPayload, null, 2)}\n\nUSER QUESTION: ${question}`;
    const answer = await generateGeminiText(systemInstruction, prompt, { temperature: 0.2 });
    return { success: true, answer };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
