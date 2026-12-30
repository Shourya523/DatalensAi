"use server";

import crypto from "crypto";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/src/db";
import {
  aiDashboards,
  auditLogs,
  connectionRoles,
  connections,
  customDashboardMembers,
  user,
  workspaceMembers,
} from "@/src/db/schema";
import {
  getCurrentSessionUserId,
  resolveAuthorizedConnection,
} from "@/src/lib/security/connections";
import { decryptCredential, encryptCredential } from "@/src/lib/security/credentials";
import {
  DEFAULT_RBAC_STAGES,
  mapStageNameToLegacyRole,
} from "@/src/lib/security/rbac";
import { ensureRbacSchema } from "@/src/lib/security/rbac-schema";
import { invalidateConnectionCache } from "@/src/lib/cache/cache";
import { loadSnapshotForAgent } from "@/src/lib/intelligence/chat-agent";
import {
  buildDeterministicStarterDashboard,
  buildScopedSnapshotForTables,
} from "@/src/lib/intelligence/dashboard-stats";
import {
  DashboardSpecSchema,
  DashboardWidgetSchema,
  type ChartType,
  type DashboardSection,
  type DashboardWidgetSpec,
  type SavedDashboardDTO,
  type ValueFormat,
} from "@/src/lib/intelligence/dashboard-types";
import { validateSqlAgainstSnapshot } from "@/src/lib/intelligence/sql-validator";
import { validateHostedSchemaSql, validateReadOnlySql } from "@/src/lib/security/sql-safety";
import type { SchemaExplorerSummary } from "@/src/lib/intelligence/dashboard-intent";
import { applyRbacSetupForConnection } from "./rbac";

export type SidebarCustomDashboardItem = {
  id: string;
  connectionId: string;
  title: string;
  groupName: string;
  assignedTables: string[];
  widgetCount: number;
};

export type CustomDashboardMemberSummary = {
  id: string;
  email: string;
  name: string | null;
  roleName: string;
  department: string | null;
  joined: boolean;
};

export type CustomDashboardGroupMatrixItem = {
  id: string;
  connectionId: string;
  title: string;
  groupName: string;
  description: string | null;
  assignedTables: string[];
  widgetCount: number;
  memberIds: string[];
  createdAt: string;
};

function hashJoinSecret(secret: string): string {
  return crypto.createHash("sha256").update(secret.trim()).digest("hex");
}

function generateJoinSecret(): string {
  return `dl_join_${crypto.randomBytes(14).toString("base64url")}`;
}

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

/**
 * Resolves the current session user's `workspace_members` IDs for a connection.
 */
async function getMemberIdsForCurrentUser(
  connectionId: string,
  sessionUserId: string | null
): Promise<string[]> {
  if (!sessionUserId) return [];

  const [currentUser] = await db
    .select({ id: user.id, email: user.email })
    .from(user)
    .where(eq(user.id, sessionUserId))
    .limit(1);

  const emailLower = currentUser?.email?.trim().toLowerCase() ?? null;

  const rows = await db
    .select({
      id: workspaceMembers.id,
      userId: workspaceMembers.userId,
      email: workspaceMembers.email,
    })
    .from(workspaceMembers)
    .where(eq(workspaceMembers.connectionId, connectionId));

  return rows
    .filter(
      (r) =>
        r.userId === sessionUserId ||
        (emailLower !== null && r.email.trim().toLowerCase() === emailLower)
    )
    .map((r) => r.id);
}

/**
 * Returns the custom dashboard IDs assigned to the current non-owner user.
 */
export async function getAssignedCustomDashboardIdsForUser(
  connectionId: string,
  sessionUserId: string | null
): Promise<string[]> {
  await ensureRbacSchema();
  const memberIds = await getMemberIdsForCurrentUser(connectionId, sessionUserId);
  if (memberIds.length === 0) return [];

  const links = await db
    .select({ dashboardId: customDashboardMembers.dashboardId })
    .from(customDashboardMembers)
    .where(
      and(
        eq(customDashboardMembers.connectionId, connectionId),
        inArray(customDashboardMembers.memberId, memberIds)
      )
    );

  return Array.from(new Set(links.map((l) => l.dashboardId)));
}

async function listConnectionMemberSummaries(
  connectionId: string
): Promise<CustomDashboardMemberSummary[]> {
  const [memberRows, users] = await Promise.all([
    db
      .select()
      .from(workspaceMembers)
      .where(eq(workspaceMembers.connectionId, connectionId))
      .orderBy(asc(workspaceMembers.createdAt)),
    db.select({ id: user.id, name: user.name, email: user.email }).from(user),
  ]);

  const userById = new Map(users.map((u) => [u.id, u]));
  const userByEmail = new Map(users.map((u) => [u.email.trim().toLowerCase(), u]));

  return memberRows.map((m) => {
    const matched =
      (m.userId ? userById.get(m.userId) : undefined) ??
      userByEmail.get(m.email.trim().toLowerCase());
    return {
      id: m.id,
      email: m.email,
      name: matched?.name ?? null,
      roleName: m.roleName || m.role || "Member",
      department: m.department ?? null,
      joined: Boolean(m.userId),
    };
  });
}

/**
 * Loads schema tables, RBAC status, and existing team members for the Custom Dashboard Builder page.
 */
export async function getCustomDashboardBuilderContextAction(connectionId: string): Promise<{
  success: boolean;
  data?: {
    connectionId: string;
    connectionName: string;
    isDemo: boolean;
    isOwner: boolean;
    rbacEnabled: boolean;
    joinSecret: string | null;
    schemaContext: SchemaExplorerSummary;
    members: CustomDashboardMemberSummary[];
    existingCustomDashboards: Array<{
      id: string;
      title: string;
      groupName: string;
      assignedTables: string[];
      memberIds: string[];
    }>;
  };
  error?: string;
}> {
  try {
    await ensureRbacSchema();
    const resolved = await resolveAuthorizedConnection(connectionId);
    if (!resolved) {
      return { success: false, error: "Unauthorized or connection not found." };
    }
    if (!resolved.isOwner && !resolved.isDemo) {
      return {
        success: false,
        error: "Only the connection owner can create custom dashboards.",
      };
    }

    const snapshot = await loadSnapshotForAgent(resolved);
    const schemaContext: SchemaExplorerSummary = snapshot
      ? {
          tables: snapshot.tables.map((t) => ({
            schema: t.schema,
            name: t.name,
            fullName: `${t.schema}.${t.name}`,
            purpose: t.businessDescription ?? t.comment ?? undefined,
            columns: t.columns.map((c) => ({
              name: c.name,
              dataType: c.dataType,
              isPrimaryKey: c.isPrimaryKey,
              isForeignKey: c.isForeignKey,
            })),
          })),
          relationships: snapshot.relationships.map((r) => ({
            sourceTable: r.sourceTable,
            sourceColumn: r.sourceColumn,
            targetTable: r.targetTable,
            targetColumn: r.targetColumn,
          })),
        }
      : { tables: [], relationships: [] };

    let rbacEnabled = false;
    let joinSecret: string | null = null;
    if (!resolved.isDemo) {
      const [conn] = await db
        .select({
          rbacEnabled: connections.rbacEnabled,
          joinSecretEncrypted: connections.joinSecretEncrypted,
        })
        .from(connections)
        .where(eq(connections.id, resolved.id))
        .limit(1);
      rbacEnabled = Boolean(conn?.rbacEnabled);
      if (conn?.joinSecretEncrypted) {
        try {
          joinSecret = decryptCredential(conn.joinSecretEncrypted);
        } catch {
          joinSecret = null;
        }
      }
    }

    const [members, existingRows, memberLinks] = await Promise.all([
      listConnectionMemberSummaries(resolved.id),
      db
        .select()
        .from(aiDashboards)
        .where(
          and(
            eq(aiDashboards.connectionId, resolved.id),
            eq(aiDashboards.isCustomGroup, true)
          )
        )
        .orderBy(asc(aiDashboards.createdAt)),
      db
        .select()
        .from(customDashboardMembers)
        .where(eq(customDashboardMembers.connectionId, resolved.id)),
    ]);

    const memberIdsByDash = new Map<string, string[]>();
    for (const link of memberLinks) {
      const list = memberIdsByDash.get(link.dashboardId) ?? [];
      list.push(link.memberId);
      memberIdsByDash.set(link.dashboardId, list);
    }

    return {
      success: true,
      data: {
        connectionId: resolved.id,
        connectionName: resolved.name,
        isDemo: resolved.isDemo,
        isOwner: resolved.isOwner,
        rbacEnabled,
        joinSecret,
        schemaContext,
        members,
        existingCustomDashboards: existingRows.map((r) => ({
          id: r.id,
          title: r.title,
          groupName: r.groupName || r.title,
          assignedTables: Array.isArray(r.assignedTables) ? r.assignedTables : [],
          memberIds: memberIdsByDash.get(r.id) ?? [],
        })),
      },
    };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export type CreateCustomDashboardGroupInput = {
  existingId?: string;
  name: string;
  description?: string;
  tables: string[];
  memberIds: string[];
};

/**
 * Enables RBAC for security, creates or updates table-scoped custom dashboards for each group,
 * and saves member access permissions for each group.
 */
export async function createCustomDashboardsBatchAction(input: {
  connectionId: string;
  enableRbac: boolean;
  syncExisting?: boolean;
  groups: CreateCustomDashboardGroupInput[];
  newTeammates?: Array<{ email: string; groupIndexes: number[] }>;
}): Promise<{
  success: boolean;
  dashboards?: SidebarCustomDashboardItem[];
  joinSecret?: string | null;
  error?: string;
}> {
  try {
    await ensureRbacSchema();
    if (!input.enableRbac) {
      return {
        success: false,
        error: "RBAC must be turned on before creating custom dashboards.",
      };
    }

    const resolved = await resolveAuthorizedConnection(input.connectionId);
    if (!resolved) {
      return { success: false, error: "Unauthorized or connection not found." };
    }
    if (!resolved.isOwner && !resolved.isDemo) {
      return {
        success: false,
        error: "Only the connection owner can create custom dashboards.",
      };
    }

    const validGroups = input.groups.filter(
      (g) => g.name.trim().length > 0 && g.tables.length > 0
    );
    if (validGroups.length === 0) {
      return {
        success: false,
        error: "Add at least one dashboard group with a name and at least one table.",
      };
    }

    const snapshot = await loadSnapshotForAgent(resolved);
    if (!snapshot || snapshot.tables.length === 0) {
      return {
        success: false,
        error: "Could not inspect tables for this connection.",
      };
    }

    const sessionUserId = resolved.userId ?? (await getCurrentSessionUserId());
    let joinSecret: string | null = null;
    let defaultStageId: string | null = null;
    let defaultStageName = "Member";

    if (!resolved.isDemo) {
      const [conn] = await db
        .select({
          rbacEnabled: connections.rbacEnabled,
          joinSecretEncrypted: connections.joinSecretEncrypted,
        })
        .from(connections)
        .where(eq(connections.id, resolved.id))
        .limit(1);

      const existingRoles = await db
        .select()
        .from(connectionRoles)
        .where(eq(connectionRoles.connectionId, resolved.id))
        .orderBy(asc(connectionRoles.sortOrder), asc(connectionRoles.createdAt));

      if (existingRoles.length === 0 && sessionUserId) {
        const rbacRes = await applyRbacSetupForConnection(resolved.id, sessionUserId, {
          enabled: true,
          stages: DEFAULT_RBAC_STAGES.map((s) => ({ ...s, emails: [] })),
        });
        if (!rbacRes.success) {
          return {
            success: false,
            error: rbacRes.error || "Failed to enable RBAC on this connection.",
          };
        }
        joinSecret = rbacRes.joinSecret ?? null;

        const createdRoles = await db
          .select()
          .from(connectionRoles)
          .where(eq(connectionRoles.connectionId, resolved.id))
          .orderBy(asc(connectionRoles.sortOrder));
        if (createdRoles[0]) {
          defaultStageId = createdRoles[0].id;
          defaultStageName = createdRoles[0].name;
        }
      } else {
        defaultStageId = existingRoles[0]?.id ?? null;
        defaultStageName = existingRoles[0]?.name ?? "Member";

        if (conn?.joinSecretEncrypted) {
          try {
            joinSecret = decryptCredential(conn.joinSecretEncrypted);
          } catch {
            joinSecret = generateJoinSecret();
          }
        } else {
          joinSecret = generateJoinSecret();
        }

        await db
          .update(connections)
          .set({
            rbacEnabled: true,
            joinSecretHash: hashJoinSecret(joinSecret),
            joinSecretEncrypted: encryptCredential(joinSecret),
            updatedAt: new Date(),
          })
          .where(eq(connections.id, resolved.id));
      }
    }

    // Add any newly entered teammates from the RBAC security popup
    const addedMemberIdsByGroupIdx = new Map<number, string[]>();
    if (input.newTeammates && input.newTeammates.length > 0) {
      const existingMembers = await db
        .select()
        .from(workspaceMembers)
        .where(eq(workspaceMembers.connectionId, resolved.id));
      const existingByEmail = new Map(
        existingMembers.map((m) => [m.email.trim().toLowerCase(), m.id])
      );

      for (const teammate of input.newTeammates) {
        const cleanEmail = teammate.email.trim().toLowerCase();
        if (!cleanEmail || !cleanEmail.includes("@")) continue;

        let memberId = existingByEmail.get(cleanEmail);
        if (!memberId) {
          memberId = crypto.randomUUID();
          await db.insert(workspaceMembers).values({
            id: memberId,
            connectionId: resolved.id,
            email: cleanEmail,
            role: mapStageNameToLegacyRole(defaultStageName),
            roleId: defaultStageId,
            roleName: defaultStageName,
            invitedBy: sessionUserId ?? null,
          });
          existingByEmail.set(cleanEmail, memberId);
        }

        for (const gIdx of teammate.groupIndexes) {
          const list = addedMemberIdsByGroupIdx.get(gIdx) ?? [];
          list.push(memberId);
          addedMemberIdsByGroupIdx.set(gIdx, list);
        }
      }
    }

    const createdDashboards: SidebarCustomDashboardItem[] = [];
    const now = new Date();
    const existingRowsOnConn = await db
      .select({ id: aiDashboards.id })
      .from(aiDashboards)
      .where(
        and(
          eq(aiDashboards.connectionId, resolved.id),
          eq(aiDashboards.isCustomGroup, true)
        )
      );
    const existingIdSet = new Set(existingRowsOnConn.map((r) => r.id));
    const keptExistingIds = new Set<string>();

    for (let idx = 0; idx < validGroups.length; idx++) {
      const group = validGroups[idx];
      const cleanName = group.name.trim();
      const scopedSnapshot = buildScopedSnapshotForTables(snapshot, group.tables);
      if (scopedSnapshot.tables.length === 0) {
        return {
          success: false,
          error: `None of the tables selected for "${cleanName}" exist in the active schema.`,
        };
      }

      const normalizedTables = scopedSnapshot.tables.map((t) => `${t.schema}.${t.name}`);
      const customDescription =
        group.description?.trim() ||
        `Custom ${cleanName} workspace covering ${scopedSnapshot.tables.map((t) => t.name).join(", ")}.`;

      const spec = buildDeterministicStarterDashboard(scopedSnapshot, {
        includeAllSelectedTables: true,
        customTitle: cleanName,
        customDescription,
      });

      const isUpdatingExisting = Boolean(
        group.existingId && existingIdSet.has(group.existingId)
      );
      const dashboardId = isUpdatingExisting ? group.existingId! : crypto.randomUUID();

      if (isUpdatingExisting) {
        keptExistingIds.add(dashboardId);
        await db
          .update(aiDashboards)
          .set({
            title: cleanName,
            description: spec.description,
            prompt: `Custom dashboard group: ${cleanName} (${normalizedTables.join(", ")})`,
            spec,
            groupName: cleanName,
            assignedTables: normalizedTables,
            updatedAt: now,
          })
          .where(
            and(
              eq(aiDashboards.id, dashboardId),
              eq(aiDashboards.connectionId, resolved.id),
              eq(aiDashboards.isCustomGroup, true)
            )
          );
        await db
          .delete(customDashboardMembers)
          .where(eq(customDashboardMembers.dashboardId, dashboardId));
      } else {
        await db.insert(aiDashboards).values({
          id: dashboardId,
          connectionId: resolved.id,
          userId: sessionUserId ?? null,
          title: cleanName,
          description: spec.description,
          prompt: `Custom dashboard group: ${cleanName} (${normalizedTables.join(", ")})`,
          spec,
          isDefault: false,
          isCustomGroup: true,
          groupName: cleanName,
          assignedTables: normalizedTables,
          createdAt: now,
          updatedAt: now,
        });
      }

      const mergedMemberIds = Array.from(
        new Set([
          ...group.memberIds,
          ...(addedMemberIdsByGroupIdx.get(idx) ?? []),
        ])
      );

      for (const memberId of mergedMemberIds) {
        await db
          .insert(customDashboardMembers)
          .values({
            id: crypto.randomUUID(),
            connectionId: resolved.id,
            dashboardId,
            memberId,
          })
          .onConflictDoNothing();
      }

      revalidatePath(`/dashboard/custom/${dashboardId}`);
      createdDashboards.push({
        id: dashboardId,
        connectionId: resolved.id,
        title: cleanName,
        groupName: cleanName,
        assignedTables: normalizedTables,
        widgetCount: spec.widgets.length,
      });
    }

    // Delete any custom dashboard groups that the user removed during editing
    if (input.syncExisting) {
      const idsToDelete = Array.from(existingIdSet).filter((id) => !keptExistingIds.has(id));
      if (idsToDelete.length > 0) {
        await db
          .delete(aiDashboards)
          .where(
            and(
              eq(aiDashboards.connectionId, resolved.id),
              eq(aiDashboards.isCustomGroup, true),
              inArray(aiDashboards.id, idsToDelete)
            )
          );
      }
    }

    // Invalidate caches for owner and all members
    const allMembers = await db
      .select({ userId: workspaceMembers.userId })
      .from(workspaceMembers)
      .where(eq(workspaceMembers.connectionId, resolved.id));
    if (sessionUserId) {
      await invalidateConnectionCache(sessionUserId, resolved.id);
    }
    for (const m of allMembers) {
      if (m.userId) {
        await invalidateConnectionCache(m.userId, resolved.id);
      }
    }

    await db
      .insert(auditLogs)
      .values({
        userId: sessionUserId ?? null,
        connectionId: resolved.id,
        action: "custom_dashboards_created",
        status: "success",
        details: {
          count: createdDashboards.length,
          groups: createdDashboards.map((d) => d.groupName),
        },
      })
      .catch(() => {});

    revalidatePath("/dashboard");
    revalidatePath("/dashboard/custom");
    if (!resolved.isDemo) {
      revalidatePath(`/dashboard/team/${resolved.id}`);
    }

    return {
      success: true,
      dashboards: createdDashboards,
      joinSecret,
    };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Returns the custom dashboard items visible in the sidebar dropdown for the active user & connection.
 * Non-owners ONLY see the custom dashboards assigned to their group.
 */
export async function getSidebarCustomDashboardsAction(connectionId: string): Promise<{
  success: boolean;
  isOwner: boolean;
  hasCustomDashboards: boolean;
  dashboards: SidebarCustomDashboardItem[];
}> {
  try {
    await ensureRbacSchema();
    const resolved = await resolveAuthorizedConnection(connectionId);
    if (!resolved) {
      return {
        success: false,
        isOwner: false,
        hasCustomDashboards: false,
        dashboards: [],
      };
    }

    const allCustomRows = await db
      .select()
      .from(aiDashboards)
      .where(
        and(
          eq(aiDashboards.connectionId, resolved.id),
          eq(aiDashboards.isCustomGroup, true)
        )
      )
      .orderBy(asc(aiDashboards.createdAt));

    const hasCustomDashboards = allCustomRows.length > 0;
    if (!hasCustomDashboards) {
      return {
        success: true,
        isOwner: resolved.isOwner,
        hasCustomDashboards: false,
        dashboards: [],
      };
    }

    let visibleRows = allCustomRows;
    if (!resolved.isOwner) {
      const sessionUserId = await getCurrentSessionUserId();
      const assignedIds = new Set(
        await getAssignedCustomDashboardIdsForUser(resolved.id, sessionUserId)
      );
      visibleRows = allCustomRows.filter((r) => assignedIds.has(r.id));
    }

    return {
      success: true,
      isOwner: resolved.isOwner,
      hasCustomDashboards: true,
      dashboards: visibleRows.map((r) => {
        const parsed = DashboardSpecSchema.safeParse(r.spec);
        return {
          id: r.id,
          connectionId: r.connectionId,
          title: r.title,
          groupName: r.groupName || r.title,
          assignedTables: Array.isArray(r.assignedTables) ? r.assignedTables : [],
          widgetCount: parsed.success ? parsed.data.widgets.length : 0,
        };
      }),
    };
  } catch {
    return {
      success: false,
      isOwner: false,
      hasCustomDashboards: false,
      dashboards: [],
    };
  }
}

/**
 * Loads a single custom dashboard page, enforcing strict RBAC group isolation.
 */
export async function getCustomDashboardByIdAction(dashboardId: string): Promise<{
  success: boolean;
  accessRestricted?: boolean;
  dashboard?: SavedDashboardDTO;
  connectionName?: string;
  isOwner?: boolean;
  allowedDashboards?: SidebarCustomDashboardItem[];
  assignedMemberIds?: string[];
  allMembers?: CustomDashboardMemberSummary[];
  error?: string;
}> {
  try {
    await ensureRbacSchema();
    const [row] = await db
      .select()
      .from(aiDashboards)
      .where(eq(aiDashboards.id, dashboardId))
      .limit(1);

    if (!row) {
      return { success: false, error: "Custom dashboard not found." };
    }

    const resolved = await resolveAuthorizedConnection(row.connectionId);
    if (!resolved) {
      return {
        success: false,
        accessRestricted: true,
        error: "You do not have access to this workspace.",
      };
    }

    if (!resolved.isOwner) {
      const sessionUserId = await getCurrentSessionUserId();
      const assignedIds = await getAssignedCustomDashboardIdsForUser(
        resolved.id,
        sessionUserId
      );
      const assignedSet = new Set(assignedIds);

      if (!row.isCustomGroup || !assignedSet.has(row.id)) {
        const sidebarRes = await getSidebarCustomDashboardsAction(resolved.id);
        return {
          success: false,
          accessRestricted: true,
          connectionName: resolved.name,
          isOwner: false,
          allowedDashboards: sidebarRes.dashboards,
          error:
            "Access restricted. You can only view custom dashboard pages assigned to your group.",
        };
      }
    }

    let assignedMemberIds: string[] | undefined;
    let allMembers: CustomDashboardMemberSummary[] | undefined;
    if (resolved.isOwner) {
      const [links, members] = await Promise.all([
        db
          .select({ memberId: customDashboardMembers.memberId })
          .from(customDashboardMembers)
          .where(eq(customDashboardMembers.dashboardId, row.id)),
        listConnectionMemberSummaries(resolved.id),
      ]);
      assignedMemberIds = links.map((l) => l.memberId);
      allMembers = members;
    }

    return {
      success: true,
      dashboard: toDTO(row),
      connectionName: resolved.name,
      isOwner: resolved.isOwner,
      assignedMemberIds,
      allMembers,
    };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Loads all custom dashboards & member assignments for the RBAC page editor.
 */
export async function getCustomDashboardRbacMatrixAction(connectionId: string): Promise<{
  success: boolean;
  data?: {
    dashboards: CustomDashboardGroupMatrixItem[];
    members: CustomDashboardMemberSummary[];
  };
  error?: string;
}> {
  try {
    await ensureRbacSchema();
    const resolved = await resolveAuthorizedConnection(connectionId);
    if (!resolved || !resolved.isOwner) {
      return { success: false, error: "Only the connection owner can manage custom dashboard RBAC." };
    }

    const [dashRows, linkRows, members] = await Promise.all([
      db
        .select()
        .from(aiDashboards)
        .where(
          and(
            eq(aiDashboards.connectionId, resolved.id),
            eq(aiDashboards.isCustomGroup, true)
          )
        )
        .orderBy(asc(aiDashboards.createdAt)),
      db
        .select()
        .from(customDashboardMembers)
        .where(eq(customDashboardMembers.connectionId, resolved.id)),
      listConnectionMemberSummaries(resolved.id),
    ]);

    const membersByDash = new Map<string, string[]>();
    for (const link of linkRows) {
      const list = membersByDash.get(link.dashboardId) ?? [];
      list.push(link.memberId);
      membersByDash.set(link.dashboardId, list);
    }

    return {
      success: true,
      data: {
        dashboards: dashRows.map((r) => {
          const parsed = DashboardSpecSchema.safeParse(r.spec);
          return {
            id: r.id,
            connectionId: r.connectionId,
            title: r.title,
            groupName: r.groupName || r.title,
            description: r.description,
            assignedTables: Array.isArray(r.assignedTables) ? r.assignedTables : [],
            widgetCount: parsed.success ? parsed.data.widgets.length : 0,
            memberIds: membersByDash.get(r.id) ?? [],
            createdAt: r.createdAt.toISOString(),
          };
        }),
        members,
      },
    };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Replaces the assigned team members for a specific custom dashboard group.
 */
export async function updateCustomDashboardMembersAction(
  connectionId: string,
  dashboardId: string,
  memberIds: string[]
): Promise<{ success: boolean; error?: string }> {
  try {
    await ensureRbacSchema();
    const resolved = await resolveAuthorizedConnection(connectionId);
    if (!resolved || !resolved.isOwner) {
      return { success: false, error: "Only the connection owner can edit custom dashboard members." };
    }

    const [dash] = await db
      .select()
      .from(aiDashboards)
      .where(
        and(
          eq(aiDashboards.id, dashboardId),
          eq(aiDashboards.connectionId, resolved.id),
          eq(aiDashboards.isCustomGroup, true)
        )
      )
      .limit(1);

    if (!dash) {
      return { success: false, error: "Custom dashboard not found." };
    }

    const validMembers = await db
      .select({ id: workspaceMembers.id, userId: workspaceMembers.userId })
      .from(workspaceMembers)
      .where(eq(workspaceMembers.connectionId, resolved.id));
    const validIdSet = new Set(validMembers.map((m) => m.id));
    const cleanMemberIds = Array.from(new Set(memberIds.filter((id) => validIdSet.has(id))));

    await db
      .delete(customDashboardMembers)
      .where(eq(customDashboardMembers.dashboardId, dashboardId));

    for (const memberId of cleanMemberIds) {
      await db
        .insert(customDashboardMembers)
        .values({
          id: crypto.randomUUID(),
          connectionId: resolved.id,
          dashboardId,
          memberId,
        })
        .onConflictDoNothing();
    }

    // Ensure RBAC is enabled if custom dashboard member access is actively managed
    if (!resolved.isDemo) {
      await db
        .update(connections)
        .set({ rbacEnabled: true, updatedAt: new Date() })
        .where(eq(connections.id, resolved.id));
    }

    const sessionUserId = resolved.userId ?? (await getCurrentSessionUserId());
    if (sessionUserId) {
      await invalidateConnectionCache(sessionUserId, resolved.id);
    }
    for (const m of validMembers) {
      if (m.userId) {
        await invalidateConnectionCache(m.userId, resolved.id);
      }
    }

    await db
      .insert(auditLogs)
      .values({
        userId: sessionUserId ?? null,
        connectionId: resolved.id,
        action: "custom_dashboard_members_updated",
        status: "success",
        details: {
          dashboardId,
          groupName: dash.groupName || dash.title,
          memberCount: cleanMemberIds.length,
        },
      })
      .catch(() => {});

    revalidatePath("/dashboard");
    revalidatePath(`/dashboard/custom/${dashboardId}`);
    if (!resolved.isDemo) {
      revalidatePath(`/dashboard/team/${resolved.id}`);
    }

    return { success: true };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Adds a teammate by email to the connection's member pool WITHOUT automatically assigning them to any custom dashboard group.
 */
export async function addWorkspaceMemberToPoolAction(
  connectionId: string,
  email: string
): Promise<{ success: boolean; member?: CustomDashboardMemberSummary; alreadyExists?: boolean; error?: string }> {
  try {
    await ensureRbacSchema();
    const resolved = await resolveAuthorizedConnection(connectionId);
    if (!resolved || !resolved.isOwner) {
      return { success: false, error: "Only the connection owner can add members." };
    }

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes("@")) {
      return { success: false, error: "Enter a valid email address." };
    }

    const sessionUserId = resolved.userId ?? (await getCurrentSessionUserId());

    const [existing] = await db
      .select()
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.connectionId, resolved.id),
          sql`LOWER(${workspaceMembers.email}) = ${cleanEmail}`
        )
      )
      .limit(1);

    if (existing) {
      return {
        success: true,
        alreadyExists: true,
        member: {
          id: existing.id,
          email: existing.email,
          name: null,
          roleName: existing.roleName || existing.role || "Member",
          department: existing.department ?? null,
          joined: Boolean(existing.userId),
        },
      };
    }

    let defaultRoleId: string | null = null;
    let roleName = "Member";
    if (!resolved.isDemo) {
      const [firstStage] = await db
        .select()
        .from(connectionRoles)
        .where(eq(connectionRoles.connectionId, resolved.id))
        .orderBy(asc(connectionRoles.sortOrder))
        .limit(1);
      if (firstStage) {
        defaultRoleId = firstStage.id;
        roleName = firstStage.name;
      }
    }

    const memberId = crypto.randomUUID();
    await db.insert(workspaceMembers).values({
      id: memberId,
      connectionId: resolved.id,
      email: cleanEmail,
      role: mapStageNameToLegacyRole(roleName),
      roleId: defaultRoleId,
      roleName,
      invitedBy: sessionUserId ?? null,
    });

    revalidatePath("/dashboard");
    if (!resolved.isDemo) {
      revalidatePath(`/dashboard/team/${resolved.id}`);
    }

    return {
      success: true,
      alreadyExists: false,
      member: {
        id: memberId,
        email: cleanEmail,
        name: null,
        roleName,
        department: null,
        joined: false,
      },
    };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Adds a teammate by email (if not already present) and assigns them to a custom dashboard group.
 */
export async function addMemberAndAssignCustomDashboardAction(
  connectionId: string,
  dashboardId: string,
  email: string
): Promise<{ success: boolean; member?: CustomDashboardMemberSummary; error?: string }> {
  try {
    await ensureRbacSchema();
    const resolved = await resolveAuthorizedConnection(connectionId);
    if (!resolved || !resolved.isOwner) {
      return { success: false, error: "Only the connection owner can add members." };
    }

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes("@")) {
      return { success: false, error: "Enter a valid email address." };
    }

    const sessionUserId = resolved.userId ?? (await getCurrentSessionUserId());

    const [existing] = await db
      .select()
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.connectionId, resolved.id),
          sql`LOWER(${workspaceMembers.email}) = ${cleanEmail}`
        )
      )
      .limit(1);

    let memberId = existing?.id;
    let roleName = existing?.roleName || "Member";

    if (!memberId) {
      let defaultRoleId: string | null = null;
      if (!resolved.isDemo) {
        const [firstStage] = await db
          .select()
          .from(connectionRoles)
          .where(eq(connectionRoles.connectionId, resolved.id))
          .orderBy(asc(connectionRoles.sortOrder))
          .limit(1);
        if (firstStage) {
          defaultRoleId = firstStage.id;
          roleName = firstStage.name;
        }
      }

      memberId = crypto.randomUUID();
      await db.insert(workspaceMembers).values({
        id: memberId,
        connectionId: resolved.id,
        email: cleanEmail,
        role: mapStageNameToLegacyRole(roleName),
        roleId: defaultRoleId,
        roleName,
        invitedBy: sessionUserId ?? null,
      });
    }

    await db
      .insert(customDashboardMembers)
      .values({
        id: crypto.randomUUID(),
        connectionId: resolved.id,
        dashboardId,
        memberId,
      })
      .onConflictDoNothing();

    if (existing?.userId) {
      await invalidateConnectionCache(existing.userId, resolved.id);
    }

    revalidatePath("/dashboard");
    revalidatePath(`/dashboard/custom/${dashboardId}`);
    if (!resolved.isDemo) {
      revalidatePath(`/dashboard/team/${resolved.id}`);
    }

    return {
      success: true,
      member: {
        id: memberId,
        email: cleanEmail,
        name: null,
        roleName,
        department: existing?.department ?? null,
        joined: Boolean(existing?.userId),
      },
    };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Deletes a custom dashboard group and cleans up its member assignments.
 */
export async function deleteCustomDashboardAction(
  connectionId: string,
  dashboardId: string
): Promise<{ success: boolean; error?: string }> {
  try {
    await ensureRbacSchema();
    const resolved = await resolveAuthorizedConnection(connectionId);
    if (!resolved || !resolved.isOwner) {
      return { success: false, error: "Only the connection owner can delete custom dashboards." };
    }

    await db
      .delete(aiDashboards)
      .where(
        and(
          eq(aiDashboards.id, dashboardId),
          eq(aiDashboards.connectionId, resolved.id),
          eq(aiDashboards.isCustomGroup, true)
        )
      );

    const sessionUserId = resolved.userId ?? (await getCurrentSessionUserId());
    if (sessionUserId) {
      await invalidateConnectionCache(sessionUserId, resolved.id);
    }

    revalidatePath("/dashboard");
    if (!resolved.isDemo) {
      revalidatePath(`/dashboard/team/${resolved.id}`);
    }
    return { success: true };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Rebuilds a custom dashboard's charts from its assigned tables (or an updated table list).
 */
export async function rebuildCustomDashboardAction(
  connectionId: string,
  dashboardId: string,
  tables?: string[]
): Promise<{ success: boolean; dashboard?: SavedDashboardDTO; error?: string }> {
  try {
    await ensureRbacSchema();
    const resolved = await resolveAuthorizedConnection(connectionId);
    if (!resolved || !resolved.isOwner) {
      return { success: false, error: "Only the connection owner can rebuild custom dashboards." };
    }

    const [existing] = await db
      .select()
      .from(aiDashboards)
      .where(
        and(
          eq(aiDashboards.id, dashboardId),
          eq(aiDashboards.connectionId, resolved.id),
          eq(aiDashboards.isCustomGroup, true)
        )
      )
      .limit(1);

    if (!existing) {
      return { success: false, error: "Custom dashboard not found." };
    }

    const targetTables =
      tables && tables.length > 0
        ? tables
        : Array.isArray(existing.assignedTables)
          ? existing.assignedTables
          : [];

    if (targetTables.length === 0) {
      return { success: false, error: "Select at least one table for this dashboard." };
    }

    const snapshot = await loadSnapshotForAgent(resolved);
    if (!snapshot) {
      return { success: false, error: "Could not load schema metadata." };
    }

    const scopedSnapshot = buildScopedSnapshotForTables(snapshot, targetTables);
    if (scopedSnapshot.tables.length === 0) {
      return { success: false, error: "Assigned tables not found in schema." };
    }

    const normalizedTables = scopedSnapshot.tables.map((t) => `${t.schema}.${t.name}`);
    const cleanName = existing.groupName || existing.title;
    const spec = buildDeterministicStarterDashboard(scopedSnapshot, {
      includeAllSelectedTables: true,
      customTitle: cleanName,
      customDescription: `Custom ${cleanName} workspace covering ${scopedSnapshot.tables.map((t) => t.name).join(", ")}.`,
    });

    const [updated] = await db
      .update(aiDashboards)
      .set({
        spec,
        description: spec.description,
        assignedTables: normalizedTables,
        updatedAt: new Date(),
      })
      .where(eq(aiDashboards.id, existing.id))
      .returning();

    const sessionUserId = resolved.userId ?? (await getCurrentSessionUserId());
    if (sessionUserId) {
      await invalidateConnectionCache(sessionUserId, resolved.id);
    }

    revalidatePath(`/dashboard/custom/${existing.id}`);
    return { success: true, dashboard: toDTO(updated) };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

const DEFAULT_SECTION_BY_TYPE: Record<ChartType, DashboardSection> = {
  kpi: "kpis",
  gauge: "kpis",
  text: "kpis",
  area: "trends",
  stacked_area: "trends",
  line: "trends",
  composed: "trends",
  waterfall: "trends",
  pie: "breakdowns",
  donut: "breakdowns",
  bar: "breakdowns",
  hbar: "breakdowns",
  stacked_bar: "breakdowns",
  funnel: "breakdowns",
  treemap: "breakdowns",
  scatter: "relationships",
  radar: "relationships",
  heatmap: "relationships",
  matrix: "snapshots",
  table: "snapshots",
};

/**
 * Updates widget order, span sizes, hidden flags, section order, or section titles on a custom dashboard.
 */
export async function updateCustomDashboardWidgetsAction(
  connectionId: string,
  dashboardId: string,
  widgets: DashboardWidgetSpec[],
  options?: {
    sectionOrder?: DashboardSection[];
    sectionTitles?: Record<string, string>;
  }
): Promise<{ success: boolean; dashboard?: SavedDashboardDTO; error?: string }> {
  try {
    await ensureRbacSchema();
    const resolved = await resolveAuthorizedConnection(connectionId);
    if (!resolved || !resolved.isOwner) {
      return { success: false, error: "Only the connection owner can edit dashboard charts." };
    }

    const [existing] = await db
      .select()
      .from(aiDashboards)
      .where(
        and(
          eq(aiDashboards.id, dashboardId),
          eq(aiDashboards.connectionId, resolved.id),
          eq(aiDashboards.isCustomGroup, true)
        )
      )
      .limit(1);

    if (!existing) {
      return { success: false, error: "Custom dashboard not found." };
    }

    if (!widgets || widgets.length === 0) {
      return { success: false, error: "Keep at least one chart on the dashboard (or hide it instead)." };
    }

    const parsedSpec = DashboardSpecSchema.parse(existing.spec);
    const parsedWidgets = DashboardWidgetSchema.array().min(1).parse(widgets);
    const nextSpec = {
      ...parsedSpec,
      widgets: parsedWidgets,
      ...(options?.sectionOrder !== undefined ? { sectionOrder: options.sectionOrder } : {}),
      ...(options?.sectionTitles !== undefined ? { sectionTitles: options.sectionTitles } : {}),
    };

    const [updated] = await db
      .update(aiDashboards)
      .set({
        spec: nextSpec,
        updatedAt: new Date(),
      })
      .where(eq(aiDashboards.id, existing.id))
      .returning();

    const sessionUserId = resolved.userId ?? (await getCurrentSessionUserId());
    if (sessionUserId) {
      await invalidateConnectionCache(sessionUserId, resolved.id);
    }
    const members = await db
      .select({ userId: workspaceMembers.userId })
      .from(workspaceMembers)
      .where(eq(workspaceMembers.connectionId, resolved.id));
    for (const m of members) {
      if (m.userId) await invalidateConnectionCache(m.userId, resolved.id);
    }

    revalidatePath(`/dashboard/custom/${existing.id}`);
    revalidatePath("/dashboard");
    return { success: true, dashboard: toDTO(updated) };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Pins a saved or active read-only SQL query from SQL Studio directly onto a custom dashboard group.
 */
export async function pinSavedQueryToCustomDashboardAction(input: {
  connectionId: string;
  dashboardId: string;
  title: string;
  sql: string;
  type: ChartType;
  span?: 1 | 2 | 3 | 4;
  xKey?: string;
  yKey?: string;
  yKey2?: string;
  format?: ValueFormat;
  subtitle?: string;
}): Promise<{
  success: boolean;
  dashboard?: SavedDashboardDTO;
  widget?: DashboardWidgetSpec;
  error?: string;
}> {
  try {
    await ensureRbacSchema();
    const resolved = await resolveAuthorizedConnection(input.connectionId);
    if (!resolved || !resolved.isOwner) {
      return { success: false, error: "Only the connection owner can pin queries to custom dashboards." };
    }

    const cleanTitle = input.title.trim();
    if (!cleanTitle) {
      return { success: false, error: "Enter a title for the pinned widget." };
    }

    const validation = validateReadOnlySql(input.sql, resolved.dialect);
    if (!validation.valid) {
      return { success: false, error: `Blocked unsafe SQL: ${validation.reason}` };
    }

    if (resolved.hostedSchema) {
      const schemaGuard = validateHostedSchemaSql(validation.normalizedSql, resolved.hostedSchema);
      if (!schemaGuard.valid) {
        return { success: false, error: `Blocked unsafe SQL: ${schemaGuard.reason}` };
      }
    }

    let safeSql = validation.normalizedSql;
    let referencedTables: string[] = [];
    const snapshot = await loadSnapshotForAgent(resolved);
    if (snapshot) {
      const snapCheck = validateSqlAgainstSnapshot(safeSql, snapshot, resolved.dialect, 250);
      if (!snapCheck.valid) {
        return { success: false, error: snapCheck.errors.join(" ") };
      }
      safeSql = snapCheck.safeSql;
      referencedTables = snapCheck.referencedTables;
    }

    const [existing] = await db
      .select()
      .from(aiDashboards)
      .where(
        and(
          eq(aiDashboards.id, input.dashboardId),
          eq(aiDashboards.connectionId, resolved.id),
          eq(aiDashboards.isCustomGroup, true)
        )
      )
      .limit(1);

    if (!existing) {
      return { success: false, error: "Target custom dashboard not found." };
    }

    const parsedSpec = DashboardSpecSchema.parse(existing.spec);
    const defaultSpan: 1 | 2 | 3 | 4 =
      input.type === "kpi" ? 1 : input.type === "table" ? 4 : 2;

    const newWidget: DashboardWidgetSpec = DashboardWidgetSchema.parse({
      id: `pinned-${crypto.randomUUID().slice(0, 8)}`,
      type: input.type,
      section: DEFAULT_SECTION_BY_TYPE[input.type],
      title: cleanTitle,
      subtitle: input.subtitle?.trim() || "Pinned from SQL Studio",
      span: input.span ?? defaultSpan,
      sql: safeSql,
      xKey: input.xKey?.trim() ?? "",
      yKey: input.yKey?.trim() ?? (input.type === "kpi" ? "value" : ""),
      yKey2: input.yKey2?.trim() || undefined,
      format: input.format ?? (input.type === "kpi" ? "compact" : "number"),
      reasoning: "Pinned custom query from Visual SQL Studio",
      pinnedFromSql: true,
      sourceTables: referencedTables,
      filterColumns: [],
    });

    const nextSpec = {
      ...parsedSpec,
      widgets: [...parsedSpec.widgets, newWidget],
    };

    const [updated] = await db
      .update(aiDashboards)
      .set({
        spec: nextSpec,
        updatedAt: new Date(),
      })
      .where(eq(aiDashboards.id, existing.id))
      .returning();

    const sessionUserId = resolved.userId ?? (await getCurrentSessionUserId());
    if (sessionUserId) {
      await invalidateConnectionCache(sessionUserId, resolved.id);
    }
    const members = await db
      .select({ userId: workspaceMembers.userId })
      .from(workspaceMembers)
      .where(eq(workspaceMembers.connectionId, resolved.id));
    for (const m of members) {
      if (m.userId) await invalidateConnectionCache(m.userId, resolved.id);
    }

    revalidatePath(`/dashboard/custom/${existing.id}`);
    revalidatePath("/dashboard");
    return { success: true, dashboard: toDTO(updated), widget: newWidget };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
