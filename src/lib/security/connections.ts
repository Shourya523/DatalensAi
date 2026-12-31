import { headers } from "next/headers";
import { and, eq } from "drizzle-orm";
import { db } from "@/src/db";
import {
  connections,
  workspaceMemberships,
} from "@/src/db/schema";
import { auth } from "@/src/lib/auth-server";
import { decryptCredential, redactUri } from "./credentials";
import {
  classifyConnectionEnvironment,
  isInternalAppDatabaseUri,
  type ConnectionEnvironment,
} from "./network";
import {
  ALL_SIDEBAR_FEATURE_KEYS,
  hasMinRole,
  hasPermission,
  normalizeWorkspaceRole,
  type SidebarFeatureKey,
  type WorkspacePermission,
  type WorkspaceRole,
} from "./rbac";
import { detectDialect } from "../intelligence/scanner";
import type { DbDialect } from "../intelligence/types";
import { resolveStageRbacMembership } from "./stage-access";

export const DEMO_CONNECTION_ID = "demo-neon-db";
const HOSTED_CSV_PREFIX = "hosted-csv://";

export type SafeConnectionDTO = {
  id: string;
  userId: string;
  workspaceId?: string | null;
  workspaceRole?: WorkspaceRole | null;
  name: string;
  provider: string;
  environment: ConnectionEnvironment;
  description: string | null;
  redactedUri: string;
  hasCustomNeo4j: boolean;
  needsReconnect?: boolean;
  isDemo: boolean;
  isOwner: boolean;
  rbacEnabled: boolean;
  roleName: string | null;
  allowedFeatures: SidebarFeatureKey[];
  createdAt: Date;
  updatedAt: Date;
};

export type ResolvedConnection = {
  id: string;
  name: string;
  provider: string;
  environment: ConnectionEnvironment;
  dialect: DbDialect;
  uri: string;
  hostedSchema: string | null;
  userId: string | null;
  workspaceId: string | null;
  workspaceRole: WorkspaceRole | null;
  hasCustomNeo4j: boolean;
  needsReconnect?: boolean;
  isDemo: boolean;
  isOwner: boolean;
  rbacEnabled: boolean;
  roleName: string | null;
  allowedFeatures: SidebarFeatureKey[];
};

function inferDialectFromProvider(provider: string | null | undefined): DbDialect {
  const lower = (provider || "").toLowerCase();
  if (lower.includes("mysql") || lower.includes("maria")) return "mysql";
  if (lower.includes("snow")) return "snowflake";
  return "postgres";
}

export async function getCurrentSessionUserId(): Promise<string | null> {
  let reqHeaders: Headers;
  try {
    reqHeaders = await headers();
  } catch {
    return null;
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const session = await auth.api.getSession({ headers: reqHeaders });
      return session?.user?.id ?? null;
    } catch {
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 150));
      }
    }
  }
  return null;
}

export function getDemoFallbackUri(): string {
  const demoUri = (process.env.FALLBACK_DATABASE_URL || "").trim();
  if (!demoUri) return "";
  if (isInternalAppDatabaseUri(demoUri)) {
    console.warn(
      "[Security] Blocked FALLBACK_DATABASE_URL because it matches the internal application/payment database."
    );
    return "";
  }
  return demoUri;
}

export function toSafeConnectionDTO(
  row: typeof connections.$inferSelect,
  workspaceRoleOrMeta?:
    | WorkspaceRole
    | null
    | {
        isOwner?: boolean;
        workspaceRole?: WorkspaceRole | null;
        roleName?: string | null;
        allowedFeatures?: SidebarFeatureKey[];
      }
): SafeConnectionDTO {
  const rbacMeta =
    workspaceRoleOrMeta && typeof workspaceRoleOrMeta === "object"
      ? workspaceRoleOrMeta
      : { workspaceRole: workspaceRoleOrMeta ?? null };
  const workspaceRole = rbacMeta.workspaceRole ?? null;
  let redacted = "***";
  let env: ConnectionEnvironment = row.environment === "local" ? "local" : "cloud";
  let needsReconnect = false;
  try {
    const plain = decryptCredential(row.tableUri);
    if (plain.startsWith(HOSTED_CSV_PREFIX)) {
      const schemaName = plain.slice(HOSTED_CSV_PREFIX.length);
      redacted = `Hosted Spreadsheet (${schemaName})`;
      env = "local";
    } else {
      redacted = redactUri(plain);
      env =
        row.environment === "schema_only" || row.environment === "bridge" || row.environment === "hosted_csv"
          ? "local"
          : classifyConnectionEnvironment(plain);
    }
  } catch {
    needsReconnect =
      row.environment !== "schema_only" &&
      row.environment !== "bridge" &&
      row.environment !== "hosted_csv";
    redacted = needsReconnect ? "Needs reconnect (encryption key mismatch)" : "Stored schema";
  }

  const isOwner = rbacMeta.isOwner ?? (workspaceRole ? workspaceRole === "owner" : true);
  return {
    id: row.id,
    userId: row.userId,
    workspaceId: row.workspaceId ?? null,
    workspaceRole,
    name: row.name,
    provider: row.provider,
    environment: env,
    description: row.description,
    redactedUri: redacted,
    hasCustomNeo4j: Boolean(row.neo4jUri),
    needsReconnect,
    isDemo: false,
    isOwner,
    rbacEnabled: Boolean(row.rbacEnabled),
    roleName: rbacMeta.roleName ?? (isOwner ? "Owner" : null),
    allowedFeatures: rbacMeta.allowedFeatures ?? [...ALL_SIDEBAR_FEATURE_KEYS],
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * Pure access evaluator for unit-testing cross-workspace isolation rules.
 * Legacy per-connection `workspace_members` is intentionally NEVER consulted here.
 */
export function evaluateConnectionAccess(input: {
  sessionUserId: string | null;
  connectionOwnerId: string;
  connectionWorkspaceId: string | null;
  membership: { workspaceId: string; userId: string; role: string } | null;
  requiredPermission?: WorkspacePermission;
  minRole?: WorkspaceRole;
}): { allowed: true; role: WorkspaceRole } | { allowed: false; reason: string } {
  if (!input.sessionUserId) {
    return { allowed: false, reason: "Unauthenticated." };
  }

  let effectiveRole: WorkspaceRole | null = null;
  if (input.connectionOwnerId === input.sessionUserId) {
    effectiveRole = "owner";
  } else if (
    input.membership &&
    input.connectionWorkspaceId &&
    input.membership.workspaceId === input.connectionWorkspaceId &&
    input.membership.userId === input.sessionUserId
  ) {
    effectiveRole = normalizeWorkspaceRole(input.membership.role);
  }

  if (!effectiveRole) {
    return { allowed: false, reason: "Not a member of this connection's workspace." };
  }

  if (input.requiredPermission && !hasPermission(effectiveRole, input.requiredPermission)) {
    return {
      allowed: false,
      reason: `Role "${effectiveRole}" lacks "${input.requiredPermission}" permission.`,
    };
  }

  if (input.minRole && !hasMinRole(effectiveRole, input.minRole)) {
    return {
      allowed: false,
      reason: `Role "${effectiveRole}" does not meet minimum role "${input.minRole}".`,
    };
  }

  return { allowed: true, role: effectiveRole };
}

/**
 * Resolves a connection URI server-side with strict session checks across ownership,
 * Secret-Key joined RBAC stages (`workspace_members` + `connection_roles`), and
 * workspace membership (`workspace_memberships`). Never exposes plaintext URIs to clients.
 */
export async function resolveAuthorizedConnection(
  connectionId: string,
  explicitUserId?: string | null
): Promise<ResolvedConnection | null> {
  if (!connectionId) return null;

  if (connectionId === DEMO_CONNECTION_ID || connectionId === "demo-mode") {
    const uri = getDemoFallbackUri();
    if (!uri) return null;
    const dialect = detectDialect(uri) ?? "postgres";
    return {
      id: DEMO_CONNECTION_ID,
      name: "Demo eCommerce Database",
      provider: dialect,
      environment: classifyConnectionEnvironment(uri),
      dialect,
      uri,
      hostedSchema: null,
      userId: null,
      workspaceId: null,
      workspaceRole: "viewer",
      hasCustomNeo4j: false,
      isDemo: true,
      isOwner: true,
      rbacEnabled: false,
      roleName: null,
      allowedFeatures: [...ALL_SIDEBAR_FEATURE_KEYS],
    };
  }

  const sessionUserId = await getCurrentSessionUserId();
  if (!sessionUserId) {
    console.warn(`[Auth] resolveAuthorizedConnection(${connectionId}) denied: no active session.`);
    return null;
  }
  if (explicitUserId && sessionUserId !== explicitUserId) {
    console.warn(`[Auth] resolveAuthorizedConnection(${connectionId}) denied: session user mismatch.`);
    return null;
  }

  const [conn] = await db
    .select()
    .from(connections)
    .where(eq(connections.id, connectionId))
    .limit(1);

  if (!conn) {
    console.warn(`[Auth] resolveAuthorizedConnection(${connectionId}) denied: connection not found.`);
    return null;
  }

  const isOwner = conn.userId === sessionUserId;
  let workspaceRole: WorkspaceRole | null = isOwner ? "owner" : null;
  let roleName: string | null = isOwner ? "Owner" : null;
  let allowedFeatures: SidebarFeatureKey[] = [...ALL_SIDEBAR_FEATURE_KEYS];

  if (!isOwner) {
    const stageAccess = await resolveStageRbacMembership(conn, sessionUserId);

    if (stageAccess) {
      roleName = stageAccess.roleName;
      workspaceRole = stageAccess.workspaceRole;
      allowedFeatures = stageAccess.allowedFeatures;
    } else {
      let membership: { workspaceId: string; userId: string; role: string } | null = null;
      if (conn.workspaceId) {
        const [row] = await db
          .select({
            workspaceId: workspaceMemberships.workspaceId,
            userId: workspaceMemberships.userId,
            role: workspaceMemberships.role,
          })
          .from(workspaceMemberships)
          .where(
            and(
              eq(workspaceMemberships.workspaceId, conn.workspaceId),
              eq(workspaceMemberships.userId, sessionUserId)
            )
          )
          .limit(1);
        membership = row ?? null;
      }

      const decision = evaluateConnectionAccess({
        sessionUserId,
        connectionOwnerId: conn.userId,
        connectionWorkspaceId: conn.workspaceId ?? null,
        membership,
      });

      if (!decision.allowed) {
        console.warn(`[Auth] resolveAuthorizedConnection(${connectionId}) denied: ${decision.reason}`);
        return null;
      }
      workspaceRole = decision.role;
      roleName = decision.role;
    }
  }

  let storedUri = "";
  let needsReconnect = false;
  try {
    storedUri = decryptCredential(conn.tableUri);
  } catch {
    if (conn.environment === "schema_only" || conn.environment === "bridge") {
      storedUri = `${conn.environment}://stored`;
    } else {
      needsReconnect = true;
      storedUri = "needs-reconnect://stored";
      console.warn(
        `[Security] Failed to decrypt credentials for connection ${conn.id}; allowing metadata-only access until reconnected.`
      );
    }
  }

  if (storedUri.startsWith(HOSTED_CSV_PREFIX)) {
    const hostedSchema = storedUri.slice(HOSTED_CSV_PREFIX.length).trim();
    const appDbUrl = process.env.DATABASE_URL?.trim();
    if (!hostedSchema || !appDbUrl) return null;

    return {
      id: conn.id,
      name: conn.name,
      provider: conn.provider,
      environment: "local",
      dialect: "postgres",
      uri: appDbUrl,
      hostedSchema,
      userId: conn.userId,
      workspaceId: conn.workspaceId ?? null,
      workspaceRole,
      hasCustomNeo4j: Boolean(conn.neo4jUri),
      needsReconnect: false,
      isDemo: false,
      isOwner,
      rbacEnabled: Boolean(conn.rbacEnabled),
      roleName,
      allowedFeatures,
    };
  }

  if (
    !needsReconnect &&
    !storedUri.startsWith("schema-upload://") &&
    !storedUri.startsWith("local-bridge://") &&
    isInternalAppDatabaseUri(storedUri)
  ) {
    console.warn(
      `[Security] Blocked stored connection ${conn.id}: targets internal application/payment database.`
    );
    return null;
  }

  const dialect = needsReconnect
    ? inferDialectFromProvider(conn.provider)
    : detectDialect(storedUri) ?? inferDialectFromProvider(conn.provider);

  return {
    id: conn.id,
    name: conn.name,
    provider: conn.provider,
    environment: needsReconnect
      ? conn.environment === "local"
        ? "local"
        : "cloud"
      : classifyConnectionEnvironment(storedUri),
    dialect,
    uri: storedUri,
    hostedSchema: null,
    userId: conn.userId,
    workspaceId: conn.workspaceId ?? null,
    workspaceRole,
    hasCustomNeo4j: Boolean(conn.neo4jUri),
    needsReconnect,
    isDemo: false,
    isOwner,
    rbacEnabled: Boolean(conn.rbacEnabled),
    roleName,
    allowedFeatures,
  };
}

export async function requireWorkspacePermission(
  connectionId: string,
  permission: WorkspacePermission,
  explicitUserId?: string | null
): Promise<ResolvedConnection | null> {
  const resolved = await resolveAuthorizedConnection(connectionId, explicitUserId);
  if (!resolved || resolved.isDemo || !resolved.workspaceRole) return null;
  if (!hasPermission(resolved.workspaceRole, permission)) return null;
  return resolved;
}

export async function requireWorkspaceRole(
  connectionId: string,
  minRole: WorkspaceRole,
  explicitUserId?: string | null
): Promise<ResolvedConnection | null> {
  const resolved = await resolveAuthorizedConnection(connectionId, explicitUserId);
  if (!resolved || resolved.isDemo || !resolved.workspaceRole) return null;
  if (!hasMinRole(resolved.workspaceRole, minRole)) return null;
  return resolved;
}
