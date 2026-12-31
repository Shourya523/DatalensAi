import { pgTable, text, timestamp, boolean, customType, unique, index, integer, real, jsonb } from "drizzle-orm/pg-core";

// Custom types for pgvector support (serialize as pgvector literal "[v1,v2,...]")
// 768 dimensions matches legacy gemini/text-embedding-004 rows in schema_knowledge
const vector = customType<{ data: number[]; driverData: string }>({
  dataType() {
    return "vector(768)";
  },
  toDriver(value: number[]): string {
    return `[${value.join(",")}]`;
  },
  fromDriver(value: string): number[] {
    return value.slice(1, -1).split(",").filter(Boolean).map(Number);
  },
});

// 1024 dimensions matches Mixedbread mxbai-embed-large-v1 in knowledge_embeddings
const vector1024 = customType<{ data: number[]; driverData: string }>({
  dataType() {
    return "vector(1024)";
  },
  toDriver(value: number[]): string {
    return `[${value.join(",")}]`;
  },
  fromDriver(value: string): number[] {
    return value.slice(1, -1).split(",").filter(Boolean).map(Number);
  },
});

// Auth Tables
export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull(),
  image: text("image"),
  createdAt: timestamp("created_at").notNull(),
  updatedAt: timestamp("updated_at").notNull(),
});

export const session = pgTable("session", {
  id: text("id").primaryKey(),
  expiresAt: timestamp("expires_at").notNull(),
  token: text("token").notNull().unique(),
  createdAt: timestamp("created_at").notNull(),
  updatedAt: timestamp("updated_at").notNull(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id").notNull().references(() => user.id),
});

export const account = pgTable("account", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id").notNull().references(() => user.id),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: timestamp("access_token_expires_at"),
  refreshTokenExpiresAt: timestamp("refresh_token_expires_at"),
  scope: text("scope"),
  password: text("password"),
  createdAt: timestamp("created_at").notNull(),
  updatedAt: timestamp("updated_at").notNull(),
});

export const verification = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at"),
  updatedAt: timestamp("updated_at"),
});

// Workspaces & Workspace Memberships (Phase 2 — legacy per-connection workspace_members is untouched)
export const workspaces = pgTable("workspaces", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  isPersonal: boolean("is_personal").notNull().default(false),
  createdBy: text("created_by").notNull().references(() => user.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  index("idx_workspaces_created_by").on(t.createdBy),
]);

export const workspaceMemberships = pgTable("workspace_memberships", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  role: text("role").notNull().default("viewer"), // owner | admin | editor | analyst | viewer
  invitedBy: text("invited_by").references(() => user.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  unique("unique_workspace_membership").on(t.workspaceId, t.userId),
  index("idx_workspace_memberships_workspace").on(t.workspaceId),
  index("idx_workspace_memberships_user").on(t.userId),
]);

export const connections = pgTable("connections", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => user.id),
  workspaceId: text("workspace_id").references(() => workspaces.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  provider: text("provider").notNull(),
  environment: text("environment").notNull().default("cloud"),
  tableUri: text("table_uri").notNull(),
  uriFingerprint: text("uri_fingerprint"),
  description: text("description"),
  neo4jUri: text("neo4j_uri"),
  neo4jUser: text("neo4j_user"),
  neo4jPassword: text("neo4j_password"),
  neo4jDatabase: text("neo4j_database"),
  lastScannedAt: timestamp("last_scanned_at"),
  lastSchemaHash: text("last_schema_hash"),
  latestScanVersion: integer("latest_scan_version").notNull().default(0),
  rbacEnabled: boolean("rbac_enabled").notNull().default(false),
  joinSecretHash: text("join_secret_hash"),
  joinSecretEncrypted: text("join_secret_encrypted"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  index("idx_connections_workspace").on(t.workspaceId),
]);

// RAG Knowledge Table
export const schemaKnowledge = pgTable("schema_knowledge", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  connectionId: text("connection_id")
    .notNull()
    .references(() => connections.id, { onDelete: "cascade" }),
  entityName: text("entity_name").notNull(),
  markdownContent: text("markdown_content").notNull(),
  summary: text("summary"),
  embeddingId: text("embedding_id"),
  embedding: vector("embedding"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  unique("unique_connection_entity").on(t.connectionId, t.entityName),
  index("idx_entity_name").on(t.entityName)
]);
// Metadata Tables (Canonical Intelligence Layer)
export const entities = pgTable("entities", {
  id: text("id").primaryKey(),
  connectionId: text("connection_id").notNull().references(() => connections.id, { onDelete: 'cascade' }),
  schemaName: text("schema_name").notNull().default("public"),
  name: text("name").notNull(),
  tableType: text("table_type").notNull().default("table"),
  rowCount: integer("row_count"),
  comment: text("comment"),
  businessDescription: text("business_description"),
  technicalPurpose: text("technical_purpose"),
  domain: text("domain"),
  entityCategory: text("entity_category"),
  provenance: text("provenance").notNull().default("verified_db"),
  confidence: real("confidence").notNull().default(1),
  isApproved: boolean("is_approved").notNull().default(false),
  schemaHash: text("schema_hash"),
  scanVersion: integer("scan_version").notNull().default(1),
  lastScannedAt: timestamp("last_scanned_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  index("idx_entities_conn_schema_name").on(t.connectionId, t.schemaName, t.name),
]);

export const fields = pgTable("fields", {
  id: text("id").primaryKey(),
  entityId: text("entity_id").notNull().references(() => entities.id, { onDelete: 'cascade' }),
  name: text("name").notNull(),
  type: text("type").notNull(),
  isNullable: boolean("is_nullable").notNull().default(true),
  isPrimaryKey: boolean("is_primary_key").notNull().default(false),
  isForeignKey: boolean("is_foreign_key").notNull().default(false),
  isUnique: boolean("is_unique").notNull().default(false),
  defaultValue: text("default_value"),
  ordinalPosition: integer("ordinal_position").notNull().default(0),
  comment: text("comment"),
  businessDescription: text("business_description"),
  technicalDescription: text("technical_description"),
  semanticType: text("semantic_type"),
  exampleUsage: text("example_usage"),
  provenance: text("provenance").notNull().default("verified_db"),
  confidence: real("confidence").notNull().default(1),
  isApproved: boolean("is_approved").notNull().default(false),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  index("idx_fields_entity_name").on(t.entityId, t.name),
]);

export const relationships = pgTable("relationships", {
  id: text("id").primaryKey(),
  connectionId: text("connection_id").references(() => connections.id, { onDelete: 'cascade' }),
  sourceFieldId: text("source_field_id").notNull().references(() => fields.id, { onDelete: 'cascade' }),
  targetFieldId: text("target_field_id").notNull().references(() => fields.id, { onDelete: 'cascade' }),
  constraintName: text("constraint_name"),
  relationType: text("relation_type").notNull().default("one_to_many"),
  onDelete: text("on_delete"),
  onUpdate: text("on_update"),
  provenance: text("provenance").notNull().default("verified_db"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  index("idx_relationships_conn").on(t.connectionId),
]);

export const tableIndexes = pgTable("table_indexes", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  entityId: text("entity_id").notNull().references(() => entities.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  columns: jsonb("columns").$type<string[]>().notNull().default([]),
  isUnique: boolean("is_unique").notNull().default(false),
  isPrimary: boolean("is_primary").notNull().default(false),
  method: text("method"),
  definition: text("definition"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  index("idx_table_indexes_entity").on(t.entityId),
]);

export const schemaScans = pgTable("schema_scans", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  connectionId: text("connection_id").notNull().references(() => connections.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  contractVersion: text("contract_version").notNull().default("1.0.0"),
  status: text("status").notNull().default("completed"),
  snapshotHash: text("snapshot_hash").notNull(),
  tableCount: integer("table_count").notNull().default(0),
  columnCount: integer("column_count").notNull().default(0),
  relationshipCount: integer("relationship_count").notNull().default(0),
  diffSummary: jsonb("diff_summary"),
  durationMs: integer("duration_ms").notNull().default(0),
  errorMessage: text("error_message"),
  scannedAt: timestamp("scanned_at").defaultNow().notNull(),
}, (t) => [
  index("idx_schema_scans_conn_version").on(t.connectionId, t.version),
]);

export const qualityFindings = pgTable("quality_findings", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  connectionId: text("connection_id").notNull().references(() => connections.id, { onDelete: "cascade" }),
  ruleCode: text("rule_code").notNull(),
  severity: text("severity").notNull(),
  schemaName: text("schema_name").notNull().default("public"),
  tableName: text("table_name"),
  columnName: text("column_name"),
  title: text("title").notNull(),
  evidence: jsonb("evidence"),
  remediation: text("remediation").notNull(),
  status: text("status").notNull().default("open"),
  detectedAt: timestamp("detected_at").defaultNow().notNull(),
}, (t) => [
  index("idx_quality_findings_conn").on(t.connectionId),
]);

export const glossaryTerms = pgTable("glossary_terms", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  connectionId: text("connection_id").notNull().references(() => connections.id, { onDelete: "cascade" }),
  term: text("term").notNull(),
  definition: text("definition").notNull(),
  synonyms: jsonb("synonyms").$type<string[]>().notNull().default([]),
  relatedTables: jsonb("related_tables").$type<string[]>().notNull().default([]),
  mappedColumns: jsonb("mapped_columns").$type<string[]>().notNull().default([]),
  formula: text("formula"),
  owner: text("owner"),
  status: text("status").notNull().default("approved"),
  provenance: text("provenance").notNull().default("user_confirmed"),
  createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  index("idx_glossary_terms_conn").on(t.connectionId),
]);

export const auditLogs = pgTable("audit_logs", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
  connectionId: text("connection_id"),
  action: text("action").notNull(),
  status: text("status").notNull().default("success"),
  details: jsonb("details"),
  durationMs: integer("duration_ms"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("idx_audit_logs_conn_created").on(t.connectionId, t.createdAt),
]);

// Unified pgvector Knowledge Index (replaces Qdrant)
export const knowledgeEmbeddings = pgTable("knowledge_embeddings", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  connectionId: text("connection_id")
    .notNull()
    .references(() => connections.id, { onDelete: "cascade" }),
  docId: text("doc_id").notNull(),
  level: text("level").notNull(),
  schemaName: text("schema_name"),
  tableName: text("table_name"),
  columnName: text("column_name"),
  provenance: text("provenance").notNull().default("verified_db"),
  content: text("content").notNull(),
  embedding: vector1024("embedding").notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  unique("unique_knowledge_conn_doc").on(t.connectionId, t.docId),
  index("idx_knowledge_conn_level").on(t.connectionId, t.level),
  index("idx_knowledge_conn_table").on(t.connectionId, t.tableName),
]);

// Saved AI Dashboard Blueprints (stores chart specs & SQL only — ZERO row data)
export const aiDashboards = pgTable("ai_dashboards", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  connectionId: text("connection_id").notNull(),
  userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
  title: text("title").notNull(),
  description: text("description"),
  prompt: text("prompt"),
  spec: jsonb("spec").notNull(),
  isDefault: boolean("is_default").notNull().default(false),
  isCustomGroup: boolean("is_custom_group").notNull().default(false),
  groupName: text("group_name"),
  assignedTables: jsonb("assigned_tables").$type<string[]>().notNull().default([]),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  index("idx_ai_dashboards_conn").on(t.connectionId),
]);

export const savedQueries = pgTable("saved_queries", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  connectionId: text("connection_id").notNull(),
  title: text("title").notNull(),
  naturalLanguage: text("natural_language"),
  sql: text("sql").notNull(),
  tags: text("tags"),
  isFavorite: boolean("is_favorite").notNull().default(false),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  index("idx_saved_queries_user_conn").on(t.userId, t.connectionId),
]);

export const schemaDocImages = pgTable("schema_doc_images", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  connectionId: text("connection_id").notNull(),
  entityName: text("entity_name").notNull(),
  pageNumber: integer("page_number").notNull(),
  imagePath: text("image_path").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
}, (t) => [
  index("doc_images_conn_entity_idx").on(t.connectionId, t.entityName)
]);

// Reusable Business Metric Registry
export const metrics = pgTable("metrics", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  connectionId: text("connection_id").notNull(),
  name: text("name").notNull(),
  definition: text("definition").notNull(),
  formulaSql: text("formula_sql").notNull(),
  sourceTables: jsonb("source_tables").$type<string[]>().notNull().default([]),
  sourceColumns: jsonb("source_columns").$type<string[]>().notNull().default([]),
  dependsOnMetricIds: jsonb("depends_on_metric_ids").$type<string[]>().notNull().default([]),
  unit: text("unit"),
  format: text("format").notNull().default("number"),
  owner: text("owner"),
  status: text("status").notNull().default("draft"),
  version: integer("version").notNull().default(1),
  createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  index("idx_metrics_conn").on(t.connectionId),
]);

// Persisted AI Evaluation Runs (actual executed assertions only)
export const aiEvaluations = pgTable("ai_evaluations", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  connectionId: text("connection_id"),
  overallScore: integer("overall_score").notNull(),
  totalCases: integer("total_cases").notNull(),
  passedCases: integer("passed_cases").notNull(),
  failedCases: integer("failed_cases").notNull(),
  suites: jsonb("suites").notNull(),
  results: jsonb("results").notNull(),
  durationMs: integer("duration_ms").notNull().default(0),
  runBy: text("run_by").references(() => user.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("idx_ai_evals_created").on(t.createdAt),
]);

// Custom RBAC Stages / Roles per Connection
export const connectionRoles = pgTable("connection_roles", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  connectionId: text("connection_id")
    .notNull()
    .references(() => connections.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  allowedFeatures: jsonb("allowed_features").$type<string[]>().notNull().default([]),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  index("idx_connection_roles_conn").on(t.connectionId),
]);

// Connection Department RBAC Definitions
export const connectionDepartments = pgTable("connection_departments", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  connectionId: text("connection_id")
    .notNull()
    .references(() => connections.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description"),
  allowedFeatures: jsonb("allowed_features").$type<string[] | null>(),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  index("idx_connection_departments_conn").on(t.connectionId),
]);

// Enterprise Workspace Role Assignments
export const workspaceMembers = pgTable("workspace_members", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  connectionId: text("connection_id").notNull(),
  email: text("email").notNull(),
  role: text("role").notNull().default("viewer"),
  roleId: text("role_id").references(() => connectionRoles.id, { onDelete: "set null" }),
  roleName: text("role_name"),
  department: text("department"),
  userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
  joinedAt: timestamp("joined_at"),
  invitedBy: text("invited_by").references(() => user.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  index("idx_workspace_members_conn").on(t.connectionId),
  index("idx_workspace_members_user").on(t.userId),
]);

// Custom Dashboard Group Access Assignments (maps workspace_members to specific custom dashboards)
export const customDashboardMembers = pgTable("custom_dashboard_members", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  connectionId: text("connection_id").notNull(),
  dashboardId: text("dashboard_id").notNull().references(() => aiDashboards.id, { onDelete: "cascade" }),
  memberId: text("member_id").notNull().references(() => workspaceMembers.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  unique("unique_custom_dashboard_member").on(t.dashboardId, t.memberId),
  index("idx_custom_dash_members_conn").on(t.connectionId),
  index("idx_custom_dash_members_dash").on(t.dashboardId),
  index("idx_custom_dash_members_member").on(t.memberId),
]);

// Collaborative Documentation Comments on Tables / Columns
export const docComments = pgTable("doc_comments", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  connectionId: text("connection_id").notNull(),
  targetTable: text("target_table").notNull(),
  targetColumn: text("target_column"),
  authorEmail: text("author_email").notNull(),
  body: text("body").notNull(),
  resolved: boolean("resolved").notNull().default(false),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("idx_doc_comments_conn").on(t.connectionId),
]);

// Outbound HTTPS Local Bridge Pairing Sessions (zero DB password leaves user's machine)
export const bridgeSessions = pgTable("bridge_sessions", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  tokenHash: text("token_hash").notNull().unique(),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  connectionId: text("connection_id"),
  connectionName: text("connection_name").notNull(),
  dialect: text("dialect").notNull().default("mysql"),
  status: text("status").notNull().default("waiting"),
  lastHeartbeatAt: timestamp("last_heartbeat_at"),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("idx_bridge_sessions_user").on(t.userId),
]);

// Interactive Database Understanding & Enrichment Stage (AI draft kept separate from user edits!)
export const databaseUnderstandings = pgTable("database_understandings", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  connectionId: text("connection_id").notNull().unique().references(() => connections.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  status: text("status").notNull().default("draft"), // draft | approved
  aiDraft: jsonb("ai_draft").notNull(),
  userDraft: jsonb("user_draft").notNull(),
  revisions: jsonb("revisions").$type<Array<{ at: string; section: string; note: string }>>().notNull().default([]),
  approvedAt: timestamp("approved_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  index("idx_db_understandings_conn").on(t.connectionId),
]);

// Stage 2: Dashboard Intent & Analytics Configuration (stored separately from schema & Stage 1)
export const dashboardIntents = pgTable("dashboard_intents", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  connectionId: text("connection_id").notNull().unique().references(() => connections.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  version: integer("version").notNull().default(1),
  config: jsonb("config").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  index("idx_dashboard_intents_conn").on(t.connectionId),
]);

// =====================================================================
// PHASE 1–3: AI Gateway, Global Credit Ledger & Benchmark Lab
// =====================================================================

export const subscriptionPlans = pgTable("subscription_plans", {
  id: text("id").primaryKey(), // free | starter | pro | business | enterprise
  name: text("name").notNull(),
  monthlyPriceUsd: real("monthly_price_usd").notNull().default(0),
  monthlyCreditAllowance: integer("monthly_credit_allowance").notNull().default(1000),
  hourlyRateLimit: integer("hourly_rate_limit").notNull().default(30),
  dailyCreditCap: integer("daily_credit_cap").notNull().default(500),
  maxConcurrentAiOps: integer("max_concurrent_ai_ops").notNull().default(2),
  maxOperationCostCredits: integer("max_operation_cost_credits").notNull().default(500),
  databaseLimit: integer("database_limit").notNull().default(2),
  rolloverEnabled: boolean("rollover_enabled").notNull().default(false),
  creditExpiryDays: integer("credit_expiry_days").notNull().default(30),
  topUpEnabled: boolean("top_up_enabled").notNull().default(true),
  byokAllowed: boolean("byok_allowed").notNull().default(false),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const creditWallets = pgTable("credit_wallets", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  workspaceId: text("workspace_id").references(() => workspaces.id, { onDelete: "set null" }),
  planId: text("plan_id").notNull().default("free"),
  balanceCredits: integer("balance_credits").notNull().default(1000),
  reservedCredits: integer("reserved_credits").notNull().default(0),
  lifetimeGrantedCredits: integer("lifetime_granted_credits").notNull().default(1000),
  lifetimeConsumedCredits: integer("lifetime_consumed_credits").notNull().default(0),
  byokEnabled: boolean("byok_enabled").notNull().default(false),
  version: integer("version").notNull().default(1),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  unique("unique_credit_wallet_user").on(t.userId),
  index("idx_credit_wallets_workspace").on(t.workspaceId),
]);

export const subscriptionAllowances = pgTable("subscription_allowances", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  walletId: text("wallet_id").notNull().references(() => creditWallets.id, { onDelete: "cascade" }),
  planId: text("plan_id").notNull().references(() => subscriptionPlans.id),
  allowanceCredits: integer("allowance_credits").notNull(),
  grantedAt: timestamp("granted_at").defaultNow().notNull(),
  expiresAt: timestamp("expires_at"),
  status: text("status").notNull().default("active"), // active | expired | superseded
}, (t) => [
  index("idx_sub_allowances_wallet").on(t.walletId),
]);

export const billingPeriods = pgTable("billing_periods", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  walletId: text("wallet_id").notNull().references(() => creditWallets.id, { onDelete: "cascade" }),
  periodStart: timestamp("period_start").notNull(),
  periodEnd: timestamp("period_end").notNull(),
  allowanceCredits: integer("allowance_credits").notNull().default(0),
  rolloverCredits: integer("rollover_credits").notNull().default(0),
  usedCredits: integer("used_credits").notNull().default(0),
  status: text("status").notNull().default("open"), // open | closed
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("idx_billing_periods_wallet_start").on(t.walletId, t.periodStart),
]);

export const creditReservations = pgTable("credit_reservations", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  walletId: text("wallet_id").notNull().references(() => creditWallets.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  idempotencyKey: text("idempotency_key").notNull().unique(),
  operationType: text("operation_type").notNull(),
  estimatedCredits: integer("estimated_credits").notNull(),
  actualCredits: integer("actual_credits"),
  status: text("status").notNull().default("reserved"), // reserved | settled | refunded | expired
  expiresAt: timestamp("expires_at").notNull(),
  settledAt: timestamp("settled_at"),
  metadata: jsonb("metadata"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("idx_credit_res_wallet_status").on(t.walletId, t.status),
]);

export const creditTransactions = pgTable("credit_transactions", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  walletId: text("wallet_id").notNull().references(() => creditWallets.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  reservationId: text("reservation_id").references(() => creditReservations.id, { onDelete: "set null" }),
  idempotencyKey: text("idempotency_key").notNull().unique(),
  type: text("type").notNull(), // grant | reservation | settlement | refund | topup | adjustment | expiry
  amountCredits: integer("amount_credits").notNull(), // positive=credit, negative=debit
  balanceAfter: integer("balance_after").notNull(),
  operationType: text("operation_type"),
  reason: text("reason").notNull(),
  actorUserId: text("actor_user_id"),
  metadata: jsonb("metadata"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("idx_credit_tx_wallet_created").on(t.walletId, t.createdAt),
]);

export const creditUsage = pgTable("credit_usage", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  walletId: text("wallet_id").references(() => creditWallets.id, { onDelete: "set null" }),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  connectionId: text("connection_id"),
  reservationId: text("reservation_id").references(() => creditReservations.id, { onDelete: "set null" }),
  operationType: text("operation_type").notNull(),
  provider: text("provider").notNull(),
  model: text("model").notNull(),
  qualityTier: text("quality_tier").notNull().default("balanced"),
  inputTokens: integer("input_tokens").notNull().default(0),
  outputTokens: integer("output_tokens").notNull().default(0),
  embeddingTokens: integer("embedding_tokens").notNull().default(0),
  providerCostUsd: real("provider_cost_usd").notNull().default(0),
  marginMultiplier: real("margin_multiplier").notNull().default(2.5),
  creditsCharged: integer("credits_charged").notNull().default(0),
  latencyMs: integer("latency_ms").notNull().default(0),
  fallbackUsed: boolean("fallback_used").notNull().default(false),
  byokUsed: boolean("byok_used").notNull().default(false),
  status: text("status").notNull().default("success"), // success | error | refunded
  errorMessage: text("error_message"),
  metadata: jsonb("metadata"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("idx_credit_usage_user_created").on(t.userId, t.createdAt),
  index("idx_credit_usage_op").on(t.operationType, t.createdAt),
]);

export const creditPricingRules = pgTable("credit_pricing_rules", {
  operationType: text("operation_type").primaryKey(),
  displayName: text("display_name").notNull(),
  isBillable: boolean("is_billable").notNull().default(true),
  defaultTier: text("default_tier").notNull().default("balanced"), // fast | balanced | reasoning
  marginMultiplier: real("margin_multiplier").notNull().default(2.5),
  creditValueUsd: real("credit_value_usd").notNull().default(0.001), // 1 credit = $0.001
  flatComputeFeeUsd: real("flat_compute_fee_usd").notNull().default(0),
  minCredits: integer("min_credits").notNull().default(1),
  maxCredits: integer("max_credits").notNull().default(500),
  estimatedAvgCredits: integer("estimated_avg_credits").notNull().default(10),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const usageLimits = pgTable("usage_limits", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  scopeType: text("scope_type").notNull(), // user | workspace
  scopeId: text("scope_id").notNull(),
  windowKind: text("window_kind").notNull(), // hourly | daily
  windowKey: text("window_key").notNull(), // e.g. 2026-12-31T19 or 2026-12-31
  requestCount: integer("request_count").notNull().default(0),
  creditsUsed: integer("credits_used").notNull().default(0),
  activeConcurrent: integer("active_concurrent").notNull().default(0),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  unique("unique_usage_limit_bucket").on(t.scopeType, t.scopeId, t.windowKind, t.windowKey),
]);

export const aiModelConfigs = pgTable("ai_model_configs", {
  id: text("id").primaryKey(), // e.g. gemini-2.5-flash
  provider: text("provider").notNull(), // litellm | gemini | groq | openai | anthropic | compatible
  displayName: text("display_name").notNull(),
  qualityTier: text("quality_tier").notNull().default("balanced"), // fast | balanced | reasoning
  inputCostPer1mUsd: real("input_cost_per_1m_usd").notNull().default(0.15),
  outputCostPer1mUsd: real("output_cost_per_1m_usd").notNull().default(0.6),
  maxOutputTokens: integer("max_output_tokens").notNull().default(8192),
  priority: integer("priority").notNull().default(10),
  isEnabled: boolean("is_enabled").notNull().default(true),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const customerByokKeys = pgTable("customer_byok_keys", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  provider: text("provider").notNull(), // openai | anthropic | gemini | groq | litellm
  encryptedApiKey: text("encrypted_api_key").notNull(),
  keyHint: text("key_hint").notNull(), // last 4 chars only
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  unique("unique_byok_user_provider").on(t.userId, t.provider),
]);

export const benchmarkRuns = pgTable("benchmark_runs", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  dataset: text("dataset").notNull(), // chinook | bird_minidev | spider_1 | spider_2
  architecture: text("architecture").notNull(), // direct_single | schema_context | kg_assisted | multi_agent | multi_agent_rag
  model: text("model").notNull(),
  pipelineVersion: text("pipeline_version").notNull().default("v2.5.0"),
  totalQuestions: integer("total_questions").notNull().default(0),
  passedQuestions: integer("passed_questions").notNull().default(0),
  failedQuestions: integer("failed_questions").notNull().default(0),
  executionAccuracy: real("execution_accuracy").notNull().default(0),
  avgLatencyMs: integer("avg_latency_ms").notNull().default(0),
  totalCostUsd: real("total_cost_usd").notNull().default(0),
  totalCredits: integer("total_credits").notNull().default(0),
  runBy: text("run_by").references(() => user.id, { onDelete: "set null" }),
  config: jsonb("config"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("idx_benchmark_runs_dataset").on(t.dataset, t.createdAt),
]);

export const benchmarkResults = pgTable("benchmark_results", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  runId: text("run_id").notNull().references(() => benchmarkRuns.id, { onDelete: "cascade" }),
  questionId: text("question_id").notNull(),
  databaseId: text("database_id").notNull(),
  difficulty: text("difficulty").notNull().default("medium"),
  question: text("question").notNull(),
  referenceSql: text("reference_sql").notNull(),
  generatedSql: text("generated_sql"),
  passed: boolean("passed").notNull().default(false),
  schemaLinkingScore: real("schema_linking_score").notNull().default(0),
  failureCategory: text("failure_category"),
  latencyMs: integer("latency_ms").notNull().default(0),
  inputTokens: integer("input_tokens").notNull().default(0),
  outputTokens: integer("output_tokens").notNull().default(0),
  costUsd: real("cost_usd").notNull().default(0),
  credits: integer("credits").notNull().default(0),
  errorMessage: text("error_message"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("idx_benchmark_results_run").on(t.runId),
]);

// =====================================================================
// Payment Orders (Razorpay Test/Live Checkout + Webhooks + Recovery)
// =====================================================================

export const paymentOrders = pgTable("payment_orders", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  planId: text("plan_id").notNull(),
  billingCycle: text("billing_cycle").notNull().default("monthly"),
  gateway: text("gateway").notNull().default("razorpay"),
  mode: text("mode").notNull().default("test"), // test | live
  razorpayOrderId: text("razorpay_order_id").unique(),
  razorpayPaymentId: text("razorpay_payment_id"),
  razorpaySignature: text("razorpay_signature"),
  currency: text("currency").notNull().default("INR"),
  amountSubunits: integer("amount_subunits").notNull(), // paise for INR
  usdTotal: real("usd_total").notNull(),
  status: text("status").notNull().default("created"), // created | attempted | paid | failed | recovered
  paymentMethod: text("payment_method"),
  webhookEventId: text("webhook_event_id"),
  webhookStatus: text("webhook_status").default("pending"), // pending | processed | failed
  lastError: text("last_error"),
  fulfilledAt: timestamp("fulfilled_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  index("idx_payment_orders_user").on(t.userId, t.createdAt),
  index("idx_payment_orders_status").on(t.status),
]);

// =====================================================================
// Enterprise Sales Inquiries (/plans?plan=enterprise Contact Sales Form)
// =====================================================================

export const enterpriseInquiries = pgTable("enterprise_inquiries", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id"),
  fullName: text("full_name").notNull(),
  email: text("email").notNull(),
  companyEmail: text("company_email").notNull(),
  enterpriseName: text("enterprise_name").notNull(),
  teamSize: text("team_size").notNull(),
  databaseScope: text("database_scope").notNull(),
  phoneOrRole: text("phone_role"),
  requirements: text("requirements"),
  billingCycle: text("billing_cycle").notNull().default("yearly"),
  status: text("status").notNull().default("new"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});