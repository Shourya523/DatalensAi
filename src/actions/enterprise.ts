"use server";

import { and, desc, eq, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/src/db";
import {
  aiDashboards,
  aiEvaluations,
  auditLogs,
  docComments,
  glossaryTerms,
  metrics,
  savedQueries,
  user,
  workspaceMemberships,
  workspaces,
} from "@/src/db/schema";
import { headers } from "next/headers";
import { auth } from "@/src/lib/auth-server";
import {
  getCurrentSessionUserId,
  requireWorkspacePermission,
  resolveAuthorizedConnection,
} from "@/src/lib/security/connections";
import { getTableRbacPolicy, validateSqlTableAccess } from "@/src/lib/security/tableRbac";
import { ensurePersonalWorkspace } from "@/src/lib/security/workspaces";
import {
  DEFAULT_QUERY_TIMEOUT_MS,
  quoteIdentifier,
  validateHostedSchemaSql,
  validateReadOnlySql,
} from "@/src/lib/security/sql-safety";
import { getMySQLDriverOptions, getPostgresDriverOptions } from "@/src/lib/security/network";
import {
  ASSIGNABLE_WORKSPACE_ROLES,
  getPermissionsForRole,
  hasPermission,
  normalizeWorkspaceRole,
  type AssignableWorkspaceRole,
  type WorkspaceRole,
} from "@/src/lib/security/rbac";
import { loadSnapshotForAgent } from "@/src/lib/intelligence/chat-agent";
import {
  analyzeSqlPerformance,
  parseMysqlExplainJson,
  parsePostgresExplainJson,
  type SqlPerformanceAnalysis,
} from "@/src/lib/intelligence/sql-explain-core";
import {
  analyzeMetricDependencies,
  type MetricDependencyReport,
} from "@/src/lib/intelligence/metrics-core";
import {
  runDeterministicEvaluationSuite,
  type EvalRunSummary,
} from "@/src/lib/intelligence/eval-core";
import { redactSecretsFromText } from "@/src/lib/intelligence/privacy-guard";

const getPostgres = async () => (await import("postgres")).default;
const getMySQL = async () => (await import("mysql2/promise")).default;

async function writeAudit(entry: {
  userId?: string | null;
  connectionId?: string | null;
  action: string;
  status?: "success" | "blocked" | "error";
  details?: Record<string, unknown>;
}) {
  try {
    await db.insert(auditLogs).values({
      userId: entry.userId ?? null,
      connectionId: entry.connectionId ?? null,
      action: entry.action,
      status: entry.status ?? "success",
      details: entry.details ?? null,
    });
  } catch {
    // Non-fatal
  }
}

// -----------------------------------------------------------------------------
// 1. SQL Performance & EXPLAIN Plan Analyzer (read-only, estimated cost only!)
// -----------------------------------------------------------------------------

export async function analyzeSqlPlanAction(
  connectionId: string,
  sqlInput: string
): Promise<{
  success: boolean;
  analysis?: SqlPerformanceAnalysis;
  rawExplainNote?: string;
  error?: string;
}> {
  try {
    const resolved = await resolveAuthorizedConnection(connectionId);
    if (!resolved) return { success: false, error: "Unauthorized or connection not found." };
    if (resolved.needsReconnect) {
      return {
        success: false,
        error: "This connection was encrypted with a different key. Reconnect it in /connect to run EXPLAIN analysis.",
      };
    }

    const validation = validateReadOnlySql(sqlInput, resolved.dialect);
    if (!validation.valid) {
      return { success: false, error: `Blocked unsafe SQL: ${validation.reason}` };
    }

    const safeSql = validation.normalizedSql;
    if (resolved.hostedSchema) {
      const schemaGuard = validateHostedSchemaSql(safeSql, resolved.hostedSchema);
      if (!schemaGuard.valid) {
        return { success: false, error: `Blocked unsafe SQL: ${schemaGuard.reason}` };
      }
    }

    const policy = await getTableRbacPolicy(resolved.id, undefined, resolved);
    const tableAccess = validateSqlTableAccess(safeSql, policy);
    if (!tableAccess.allowed) {
      return {
        success: false,
        error: `Access denied: Your RBAC group does not grant permission to analyze SQL referencing table(s): ${tableAccess.blockedTables.join(", ")}`,
      };
    }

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
    let planTree = null;
    let rawExplainNote = "Estimated planner output (EXPLAIN without ANALYZE — zero rows executed or sent to AI).";

    if (resolved.dialect === "postgres") {
      const postgres = await getPostgres();
      const conn = postgres(resolved.uri, getPostgresDriverOptions(resolved.uri, 10));
      try {
        const res = await conn.begin("read only", async (tx) => {
          await tx.unsafe(`SET LOCAL statement_timeout = ${DEFAULT_QUERY_TIMEOUT_MS}`);
          if (resolved.hostedSchema) {
            await tx.unsafe(
              `SET LOCAL search_path TO ${quoteIdentifier(resolved.hostedSchema, "postgres")}`
            );
          }
          return await tx.unsafe(`EXPLAIN (FORMAT JSON) ${safeSql}`);
        });
        const firstRow = res?.[0] as Record<string, unknown> | undefined;
        const planJson = firstRow?.["QUERY PLAN"];
        planTree = parsePostgresExplainJson(planJson);
      } catch (e: unknown) {
        rawExplainNote = `Live EXPLAIN skipped (${redactSecretsFromText(e instanceof Error ? e.message : String(e))}). Showing static analysis + schema index checks.`;
      } finally {
        await conn.end();
      }
    } else if (resolved.dialect === "mysql") {
      const mysql = await getMySQL();
      const conn = await mysql.createConnection(getMySQLDriverOptions(resolved.uri, 10_000));
      try {
        const [rows] = await conn.execute(`EXPLAIN FORMAT=JSON ${safeSql}`);
        const first = (rows as Record<string, unknown>[])?.[0];
        const raw = typeof first?.["EXPLAIN"] === "string" ? JSON.parse(first["EXPLAIN"]) : first?.["EXPLAIN"];
        planTree = parseMysqlExplainJson(raw);
      } catch (e: unknown) {
        rawExplainNote = `Live EXPLAIN skipped (${redactSecretsFromText(e instanceof Error ? e.message : String(e))}). Showing static analysis + schema index checks.`;
      } finally {
        await conn.end();
      }
    } else {
      rawExplainNote = "Snowflake live EXPLAIN JSON is not invoked automatically; showing deterministic static + index analysis.";
    }

    const analysis = analyzeSqlPerformance(safeSql, resolved.dialect, planTree, snapshot);
    await writeAudit({
      userId: resolved.userId,
      connectionId: resolved.id,
      action: "sql_explain_analyze",
      details: { dialect: resolved.dialect, complexityScore: analysis.complexityScore, hasPlan: Boolean(planTree) },
    });

    return { success: true, analysis, rawExplainNote };
  } catch (err: unknown) {
    return {
      success: false,
      error: redactSecretsFromText(err instanceof Error ? err.message : String(err)),
    };
  }
}

// -----------------------------------------------------------------------------
// 2. Metric Registry & Dependency Engine
// -----------------------------------------------------------------------------

export type MetricDTO = {
  id: string;
  connectionId: string;
  name: string;
  definition: string;
  formulaSql: string;
  sourceTables: string[];
  sourceColumns: string[];
  dependsOnMetricIds: string[];
  unit: string | null;
  format: string;
  owner: string | null;
  status: string;
  version: number;
  createdAt: string;
  updatedAt: string;
};

function toMetricDTO(r: typeof metrics.$inferSelect): MetricDTO {
  return {
    id: r.id,
    connectionId: r.connectionId,
    name: r.name,
    definition: r.definition,
    formulaSql: r.formulaSql,
    sourceTables: Array.isArray(r.sourceTables) ? r.sourceTables : [],
    sourceColumns: Array.isArray(r.sourceColumns) ? r.sourceColumns : [],
    dependsOnMetricIds: Array.isArray(r.dependsOnMetricIds) ? r.dependsOnMetricIds : [],
    unit: r.unit ?? null,
    format: r.format,
    owner: r.owner ?? null,
    status: r.status,
    version: r.version,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

export async function listMetricsAction(connectionId: string): Promise<{
  success: boolean;
  metrics: MetricDTO[];
  circularPairs: MetricDependencyReport["circularPairs"];
  duplicateFormulas: MetricDependencyReport["duplicateFormulas"];
  error?: string;
}> {
  try {
    const resolved = await resolveAuthorizedConnection(connectionId);
    if (!resolved) return { success: false, metrics: [], circularPairs: [], duplicateFormulas: [], error: "Unauthorized." };

    const policy = await getTableRbacPolicy(resolved.id, undefined, resolved);
    const rows = await db
      .select()
      .from(metrics)
      .where(eq(metrics.connectionId, resolved.id))
      .orderBy(desc(metrics.updatedAt));

    const dtos = rows
      .map(toMetricDTO)
      .filter(
        (m) =>
          !policy.restricted ||
          m.sourceTables.length === 0 ||
          m.sourceTables.some((t) => policy.canAccessTable(t))
      );
    const depReport = analyzeMetricDependencies(dtos);
    return {
      success: true,
      metrics: dtos,
      circularPairs: depReport.circularPairs,
      duplicateFormulas: depReport.duplicateFormulas,
    };
  } catch (err: unknown) {
    return {
      success: false,
      metrics: [],
      circularPairs: [],
      duplicateFormulas: [],
      error: redactSecretsFromText(err instanceof Error ? err.message : String(err)),
    };
  }
}

export async function upsertMetricAction(input: {
  id?: string;
  connectionId: string;
  name: string;
  definition: string;
  formulaSql: string;
  sourceTables?: string[];
  sourceColumns?: string[];
  dependsOnMetricIds?: string[];
  unit?: string | null;
  format?: string;
  owner?: string | null;
  status?: "draft" | "approved" | "deprecated";
}): Promise<{ success: boolean; data?: MetricDTO; error?: string }> {
  try {
    const resolved = await requireWorkspacePermission(input.connectionId, "manage_metrics");
    if (!resolved) return { success: false, error: "Unauthorized or insufficient role to manage metrics." };
    if (!input.name.trim() || !input.formulaSql.trim()) {
      return { success: false, error: "Metric name and SQL formula are required." };
    }

    const now = new Date();
    let saved: typeof metrics.$inferSelect;

    if (input.id) {
      const [prev] = await db
        .select()
        .from(metrics)
        .where(and(eq(metrics.id, input.id), eq(metrics.connectionId, resolved.id)))
        .limit(1);
      if (!prev) return { success: false, error: "Metric not found." };
      const [updated] = await db
        .update(metrics)
        .set({
          name: input.name.trim(),
          definition: input.definition.trim(),
          formulaSql: input.formulaSql.trim(),
          sourceTables: input.sourceTables ?? [],
          sourceColumns: input.sourceColumns ?? [],
          dependsOnMetricIds: input.dependsOnMetricIds ?? [],
          unit: input.unit?.trim() || null,
          format: input.format || "number",
          owner: input.owner?.trim() || null,
          status: input.status ?? "draft",
          version: (prev.version ?? 1) + 1,
          updatedAt: now,
        })
        .where(eq(metrics.id, prev.id))
        .returning();
      saved = updated;
    } else {
      const [inserted] = await db
        .insert(metrics)
        .values({
          id: crypto.randomUUID(),
          connectionId: resolved.id,
          name: input.name.trim(),
          definition: input.definition.trim(),
          formulaSql: input.formulaSql.trim(),
          sourceTables: input.sourceTables ?? [],
          sourceColumns: input.sourceColumns ?? [],
          dependsOnMetricIds: input.dependsOnMetricIds ?? [],
          unit: input.unit?.trim() || null,
          format: input.format || "number",
          owner: input.owner?.trim() || null,
          status: input.status ?? "draft",
          version: 1,
          createdBy: resolved.userId,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      saved = inserted;
    }

    await writeAudit({
      userId: resolved.userId,
      connectionId: resolved.id,
      action: input.id ? "metric_updated" : "metric_created",
      details: { metricName: saved.name, status: saved.status, version: saved.version },
    });
    revalidatePath(`/dashboard/metrics/${resolved.id}`);
    return { success: true, data: toMetricDTO(saved) };
  } catch (err: unknown) {
    return {
      success: false,
      error: redactSecretsFromText(err instanceof Error ? err.message : String(err)),
    };
  }
}

export async function deleteMetricAction(connectionId: string, metricId: string) {
  try {
    const resolved = await requireWorkspacePermission(connectionId, "manage_metrics");
    if (!resolved) return { success: false, error: "Unauthorized or insufficient role to delete metrics." };
    await db
      .delete(metrics)
      .where(and(eq(metrics.id, metricId), eq(metrics.connectionId, resolved.id)));
    revalidatePath(`/dashboard/metrics/${resolved.id}`);
    return { success: true };
  } catch (err: unknown) {
    return {
      success: false,
      error: redactSecretsFromText(err instanceof Error ? err.message : String(err)),
    };
  }
}

// -----------------------------------------------------------------------------
// 3. Unified Cross-Artifact Dependency Impact Scanner
// -----------------------------------------------------------------------------

export async function analyzeUnifiedImpactAction(
  connectionId: string,
  targetTable: string,
  targetColumn?: string
): Promise<{
  success: boolean;
  data?: {
    verifiedDbForeignKeys: Array<{ from: string; to: string }>;
    affectedMetrics: Array<{ id: string; name: string; status: string; classification: "verified_datalens" }>;
    affectedDashboards: Array<{ id: string; title: string; widgetTitle: string; classification: "verified_datalens" | "inferred" }>;
    affectedQueries: Array<{ id: string; title: string; classification: "inferred" }>;
    affectedGlossary: Array<{ id: string; term: string; classification: "verified_datalens" }>;
    unknownNote: string;
  };
  error?: string;
}> {
  try {
    const resolved = await resolveAuthorizedConnection(connectionId);
    if (!resolved) return { success: false, error: "Unauthorized." };

    const policy = await getTableRbacPolicy(resolved.id, undefined, resolved);
    if (!policy.canAccessTable(targetTable)) {
      return {
        success: false,
        error: `Access denied: You don't have permission to analyze impact for table '${targetTable}'.`,
      };
    }

    const tblShort = targetTable.trim().split(".").pop()!.toLowerCase();
    const colLower = targetColumn?.trim().toLowerCase() || "";
    const snapshot = await loadSnapshotForAgent(resolved);

    const verifiedDbForeignKeys = (snapshot?.relationships ?? [])
      .filter(
        (r) =>
          (r.targetTable.toLowerCase() === tblShort ||
            r.sourceTable.toLowerCase() === tblShort) &&
          (!policy.restricted ||
            (policy.canAccessTable(r.sourceTable, r.sourceSchema) &&
              policy.canAccessTable(r.targetTable, r.targetSchema)))
      )
      .map((r) => ({
        from: `${r.sourceSchema}.${r.sourceTable}.${r.sourceColumn}`,
        to: `${r.targetSchema}.${r.targetTable}.${r.targetColumn}`,
      }));

    const metricRows = await db.select().from(metrics).where(eq(metrics.connectionId, resolved.id));
    const scopedMetricDtos = metricRows
      .map(toMetricDTO)
      .filter(
        (m) =>
          !policy.restricted ||
          m.sourceTables.length === 0 ||
          m.sourceTables.some((t) => policy.canAccessTable(t))
      );
    const depReport = analyzeMetricDependencies(scopedMetricDtos);
    const affectedMetrics = (
      colLower ? depReport.affectedByColumn(tblShort, colLower) : depReport.affectedByTable(tblShort)
    ).map((m) => ({
      id: m.id,
      name: m.name,
      status: m.status,
      classification: "verified_datalens" as const,
    }));

    const dashRows = await db.select().from(aiDashboards).where(eq(aiDashboards.connectionId, resolved.id));
    const affectedDashboards: Array<{ id: string; title: string; widgetTitle: string; classification: "verified_datalens" | "inferred" }> = [];
    for (const d of dashRows) {
      if (policy.restricted && !policy.allowedDashboardIds.includes(d.id)) continue;
      const spec = d.spec as { widgets?: Array<{ title: string; sql?: string; sourceTables?: string[] }> };
      for (const w of spec.widgets ?? []) {
        const tableHit = (w.sourceTables ?? []).some((t) => t.toLowerCase().endsWith(tblShort));
        const sqlHit = (w.sql ?? "").toLowerCase().includes(tblShort) && (!colLower || (w.sql ?? "").toLowerCase().includes(colLower));
        if (tableHit || sqlHit) {
          affectedDashboards.push({
            id: d.id,
            title: d.title,
            widgetTitle: w.title,
            classification: tableHit && !colLower ? "verified_datalens" : "inferred",
          });
        }
      }
    }

    const queryRows = await db.select().from(savedQueries).where(eq(savedQueries.connectionId, resolved.id));
    const affectedQueries = queryRows
      .filter((q) => {
        if (policy.restricted && !validateSqlTableAccess(q.sql, policy).allowed) return false;
        const lowerSql = q.sql.toLowerCase();
        return lowerSql.includes(tblShort) && (!colLower || lowerSql.includes(colLower));
      })
      .map((q) => ({ id: q.id, title: q.title, classification: "inferred" as const }));

    const glossRows = await db.select().from(glossaryTerms).where(eq(glossaryTerms.connectionId, resolved.id));
    const affectedGlossary = glossRows
      .filter(
        (g) =>
          (g.relatedTables ?? []).some((t) => t.toLowerCase().endsWith(tblShort)) &&
          (!policy.restricted || (g.relatedTables ?? []).every((t) => policy.canAccessTable(t)))
      )
      .map((g) => ({ id: g.id, term: g.term, classification: "verified_datalens" as const }));

    return {
      success: true,
      data: {
        verifiedDbForeignKeys,
        affectedMetrics,
        affectedDashboards,
        affectedQueries,
        affectedGlossary,
        unknownNote: "External application code, ETL pipelines, and BI tools outside DataLens are untracked unless explicitly indexed.",
      },
    };
  } catch (err: unknown) {
    return {
      success: false,
      error: redactSecretsFromText(err instanceof Error ? err.message : String(err)),
    };
  }
}

// -----------------------------------------------------------------------------
// 4. Real AI Evaluation & Regression History (ZERO fabricated scores!)
// -----------------------------------------------------------------------------

export type EvalHistoryDTO = EvalRunSummary & { id: string };

export async function runAndSaveEvaluationAction(connectionId: string): Promise<{
  success: boolean;
  data?: EvalHistoryDTO;
  error?: string;
}> {
  try {
    const resolved = await resolveAuthorizedConnection(connectionId);
    if (!resolved) return { success: false, error: "Unauthorized." };

    const summary = runDeterministicEvaluationSuite();
    const id = crypto.randomUUID();
    await db.insert(aiEvaluations).values({
      id,
      connectionId: resolved.id,
      overallScore: summary.overallScore,
      totalCases: summary.totalCases,
      passedCases: summary.passedCases,
      failedCases: summary.failedCases,
      suites: summary.suites,
      results: summary.results,
      durationMs: summary.durationMs,
      runBy: resolved.userId,
    });

    await writeAudit({
      userId: resolved.userId,
      connectionId: resolved.id,
      action: "ai_evaluation_run",
      details: { overallScore: summary.overallScore, passed: summary.passedCases, total: summary.totalCases },
    });

    return { success: true, data: { ...summary, id } };
  } catch (err: unknown) {
    return {
      success: false,
      error: redactSecretsFromText(err instanceof Error ? err.message : String(err)),
    };
  }
}

export async function listEvaluationHistoryAction(connectionId: string): Promise<{
  success: boolean;
  runs: EvalHistoryDTO[];
  error?: string;
}> {
  try {
    const resolved = await resolveAuthorizedConnection(connectionId);
    if (!resolved) return { success: false, runs: [], error: "Unauthorized." };

    const rows = await db
      .select()
      .from(aiEvaluations)
      .where(eq(aiEvaluations.connectionId, resolved.id))
      .orderBy(desc(aiEvaluations.createdAt))
      .limit(20);

    return {
      success: true,
      runs: rows.map((r) => ({
        id: r.id,
        overallScore: r.overallScore,
        totalCases: r.totalCases,
        passedCases: r.passedCases,
        failedCases: r.failedCases,
        suites: r.suites as EvalRunSummary["suites"],
        results: r.results as EvalRunSummary["results"],
        durationMs: r.durationMs,
        executedAt: r.createdAt.toISOString(),
      })),
    };
  } catch (err: unknown) {
    return {
      success: false,
      runs: [],
      error: redactSecretsFromText(err instanceof Error ? err.message : String(err)),
    };
  }
}

// -----------------------------------------------------------------------------
// 5. Enterprise Workspace Team, Roles, Comments & Audit History
// -----------------------------------------------------------------------------

export async function getWorkspaceCollaborationAction(connectionId: string): Promise<{
  success: boolean;
  data?: {
    workspaceId: string | null;
    workspaceName: string;
    currentUserRole: WorkspaceRole;
    canManageTeam: boolean;
    members: Array<{
      id: string;
      userId: string;
      email: string;
      name: string;
      role: WorkspaceRole;
      permissions: string[];
      isOwner: boolean;
      createdAt: string;
    }>;
    comments: Array<{
      id: string;
      targetTable: string;
      targetColumn: string | null;
      authorEmail: string;
      body: string;
      resolved: boolean;
      createdAt: string;
    }>;
    audits: Array<{
      id: string;
      action: string;
      status: string;
      details: Record<string, unknown> | null;
      createdAt: string;
    }>;
  };
  error?: string;
}> {
  try {
    const resolved = await resolveAuthorizedConnection(connectionId);
    if (!resolved) return { success: false, error: "Unauthorized." };

    let workspaceId = resolved.workspaceId;
    if (!workspaceId && !resolved.isDemo && resolved.userId) {
      workspaceId = (await ensurePersonalWorkspace(resolved.userId)).workspaceId;
    }

    const currentUserRole: WorkspaceRole = resolved.workspaceRole ?? "viewer";
    const canManageTeam = !resolved.isDemo && hasPermission(currentUserRole, "manage_team");

    const [wsRow, memberRows, commentRows, auditRows] = await Promise.all([
      workspaceId
        ? db
            .select({ id: workspaces.id, name: workspaces.name, createdBy: workspaces.createdBy })
            .from(workspaces)
            .where(eq(workspaces.id, workspaceId))
            .limit(1)
        : Promise.resolve([]),
      workspaceId
        ? db
            .select({
              id: workspaceMemberships.id,
              userId: workspaceMemberships.userId,
              role: workspaceMemberships.role,
              createdAt: workspaceMemberships.createdAt,
              email: user.email,
              name: user.name,
            })
            .from(workspaceMemberships)
            .innerJoin(user, eq(workspaceMemberships.userId, user.id))
            .where(eq(workspaceMemberships.workspaceId, workspaceId))
            .orderBy(desc(workspaceMemberships.createdAt))
        : Promise.resolve([]),
      db
        .select()
        .from(docComments)
        .where(eq(docComments.connectionId, resolved.id))
        .orderBy(desc(docComments.createdAt))
        .limit(50),
      db
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.connectionId, resolved.id))
        .orderBy(desc(auditLogs.createdAt))
        .limit(50),
    ]);

    const ws = wsRow[0] ?? null;

    return {
      success: true,
      data: {
        workspaceId,
        workspaceName: ws?.name ?? "Personal Workspace",
        currentUserRole,
        canManageTeam,
        members: memberRows.map((m) => {
          const role = normalizeWorkspaceRole(m.role);
          const isOwner = role === "owner" || (ws?.createdBy ? m.userId === ws.createdBy : false);
          return {
            id: m.id,
            userId: m.userId,
            email: m.email,
            name: m.name,
            role,
            permissions: getPermissionsForRole(role),
            isOwner,
            createdAt: m.createdAt.toISOString(),
          };
        }),
        comments: commentRows.map((c) => ({
          id: c.id,
          targetTable: c.targetTable,
          targetColumn: c.targetColumn ?? null,
          authorEmail: c.authorEmail,
          body: c.body,
          resolved: c.resolved,
          createdAt: c.createdAt.toISOString(),
        })),
        audits: auditRows.map((a) => ({
          id: a.id,
          action: a.action,
          status: a.status,
          details: (a.details as Record<string, unknown> | null) ?? null,
          createdAt: a.createdAt.toISOString(),
        })),
      },
    };
  } catch (err: unknown) {
    return {
      success: false,
      error: redactSecretsFromText(err instanceof Error ? err.message : String(err)),
    };
  }
}

export async function addWorkspaceMemberAction(
  connectionId: string,
  email: string,
  role: WorkspaceRole
) {
  try {
    const inviterId = await getCurrentSessionUserId();
    if (!inviterId) return { success: false, error: "Unauthorized." };

    const resolved = await requireWorkspacePermission(connectionId, "manage_team", inviterId);
    if (!resolved || !resolved.workspaceId) {
      return {
        success: false,
        error: "Unauthorized. Only workspace owners and admins can invite members.",
      };
    }

    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail || !normalizedEmail.includes("@")) {
      return { success: false, error: "Please enter a valid email address." };
    }

    const safeRole: AssignableWorkspaceRole = (
      ASSIGNABLE_WORKSPACE_ROLES as readonly string[]
    ).includes(role)
      ? (role as AssignableWorkspaceRole)
      : "viewer";

    const [targetUser] = await db
      .select({ id: user.id, email: user.email, name: user.name })
      .from(user)
      .where(sql`LOWER(${user.email}) = ${normalizedEmail}`)
      .limit(1);

    if (!targetUser) {
      return {
        success: false,
        error: "No DataLens account found for that email. Ask your teammate to sign in once first.",
      };
    }

    const [existing] = await db
      .select({ id: workspaceMemberships.id, role: workspaceMemberships.role })
      .from(workspaceMemberships)
      .where(
        and(
          eq(workspaceMemberships.workspaceId, resolved.workspaceId),
          eq(workspaceMemberships.userId, targetUser.id)
        )
      )
      .limit(1);

    if (existing) {
      if (existing.role === "owner") {
        return { success: false, error: "The workspace owner already has full access." };
      }
      await db
        .update(workspaceMemberships)
        .set({ role: safeRole, updatedAt: new Date() })
        .where(eq(workspaceMemberships.id, existing.id));
    } else {
      await db.insert(workspaceMemberships).values({
        id: crypto.randomUUID(),
        workspaceId: resolved.workspaceId,
        userId: targetUser.id,
        role: safeRole,
        invitedBy: inviterId,
      });
    }

    await writeAudit({
      userId: inviterId,
      connectionId: resolved.id,
      action: "workspace_member_added",
      details: { targetUserId: targetUser.id, email: targetUser.email, role: safeRole },
    });

    revalidatePath(`/dashboard/team/${connectionId}`);
    return { success: true };
  } catch (err: unknown) {
    return {
      success: false,
      error: redactSecretsFromText(err instanceof Error ? err.message : String(err)),
    };
  }
}

export async function updateWorkspaceMemberRoleAction(
  connectionId: string,
  memberId: string,
  role: WorkspaceRole
) {
  try {
    const actorId = await getCurrentSessionUserId();
    if (!actorId) return { success: false, error: "Unauthorized." };

    const resolved = await requireWorkspacePermission(connectionId, "manage_team", actorId);
    if (!resolved || !resolved.workspaceId) {
      return {
        success: false,
        error: "Unauthorized. Only workspace owners and admins can manage roles.",
      };
    }

    const safeRole: AssignableWorkspaceRole = (
      ASSIGNABLE_WORKSPACE_ROLES as readonly string[]
    ).includes(role)
      ? (role as AssignableWorkspaceRole)
      : "viewer";

    const [target] = await db
      .select({ id: workspaceMemberships.id, role: workspaceMemberships.role, userId: workspaceMemberships.userId })
      .from(workspaceMemberships)
      .where(
        and(
          eq(workspaceMemberships.id, memberId),
          eq(workspaceMemberships.workspaceId, resolved.workspaceId)
        )
      )
      .limit(1);

    if (!target) {
      return { success: false, error: "Workspace member not found." };
    }
    if (target.role === "owner") {
      return { success: false, error: "The workspace owner's role cannot be changed." };
    }

    await db
      .update(workspaceMemberships)
      .set({ role: safeRole, updatedAt: new Date() })
      .where(
        and(
          eq(workspaceMemberships.id, memberId),
          eq(workspaceMemberships.workspaceId, resolved.workspaceId)
        )
      );

    await writeAudit({
      userId: actorId,
      connectionId: resolved.id,
      action: "workspace_role_updated",
      details: { targetUserId: target.userId, role: safeRole },
    });
    revalidatePath(`/dashboard/team/${connectionId}`);
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: redactSecretsFromText(err instanceof Error ? err.message : String(err)) };
  }
}

export async function removeWorkspaceMemberAction(connectionId: string, memberId: string) {
  try {
    const actorId = await getCurrentSessionUserId();
    if (!actorId) return { success: false, error: "Unauthorized." };

    const resolved = await requireWorkspacePermission(connectionId, "manage_team", actorId);
    if (!resolved || !resolved.workspaceId) {
      return {
        success: false,
        error: "Unauthorized. Only workspace owners and admins can remove members.",
      };
    }

    const [target] = await db
      .select({ id: workspaceMemberships.id, role: workspaceMemberships.role, userId: workspaceMemberships.userId })
      .from(workspaceMemberships)
      .where(
        and(
          eq(workspaceMemberships.id, memberId),
          eq(workspaceMemberships.workspaceId, resolved.workspaceId)
        )
      )
      .limit(1);

    if (!target) {
      return { success: false, error: "Workspace member not found." };
    }
    if (target.role === "owner") {
      return { success: false, error: "The workspace owner cannot be removed." };
    }

    await db
      .delete(workspaceMemberships)
      .where(
        and(
          eq(workspaceMemberships.id, memberId),
          eq(workspaceMemberships.workspaceId, resolved.workspaceId)
        )
      );

    await writeAudit({
      userId: actorId,
      connectionId: resolved.id,
      action: "workspace_member_removed",
      details: { targetUserId: target.userId },
    });
    revalidatePath(`/dashboard/team/${connectionId}`);
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: redactSecretsFromText(err instanceof Error ? err.message : String(err)) };
  }
}

export async function addDocCommentAction(input: {
  connectionId: string;
  targetTable: string;
  targetColumn?: string;
  authorEmail?: string;
  body: string;
}) {
  try {
    const resolved = await requireWorkspacePermission(input.connectionId, "edit_docs");
    if (!resolved) return { success: false, error: "Unauthorized or insufficient role to comment on documentation." };
    if (!input.targetTable.trim() || !input.body.trim()) {
      return { success: false, error: "Table name and comment body are required." };
    }
    const session = await auth.api.getSession({ headers: await headers() });
    const authorEmail = session?.user?.email || "team@datalens.local";
    await db.insert(docComments).values({
      id: crypto.randomUUID(),
      connectionId: resolved.id,
      targetTable: input.targetTable.trim(),
      targetColumn: input.targetColumn?.trim() || null,
      authorEmail,
      body: input.body.trim(),
    });
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: redactSecretsFromText(err instanceof Error ? err.message : String(err)) };
  }
}

export async function toggleDocCommentResolvedAction(
  connectionId: string,
  commentId: string,
  resolvedFlag: boolean
) {
  try {
    const resolved = await resolveAuthorizedConnection(connectionId);
    if (!resolved) return { success: false, error: "Unauthorized." };
    await db
      .update(docComments)
      .set({ resolved: resolvedFlag })
      .where(and(eq(docComments.id, commentId), eq(docComments.connectionId, resolved.id)));
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: redactSecretsFromText(err instanceof Error ? err.message : String(err)) };
  }
}
