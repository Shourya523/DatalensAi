import { tool, zodSchema } from "ai";
import { z } from "zod";
import { db } from "@/src/db";
import { glossaryTerms } from "@/src/db/schema";
import type { ResolvedConnection } from "@/src/lib/security/connections";
import { validateSqlTableAccess, type TableRbacPolicy } from "@/src/lib/security/tableRbac";
import { assertNoRowLevelData } from "./ai";
import { loadStoredSnapshot } from "./persistence";
import { analyzeSchemaQuality } from "./quality-core";
import { retrieveDatabaseContext } from "./retrieval";
import { findShortestJoinPath } from "./retrieval-core";
import { scanDatabase } from "./scanner";
import { validateSqlAgainstSnapshot } from "./sql-validator";
import { tableKey, type DatabaseSnapshot } from "./types";

import { buildChatAgentSystemPrompt } from "./chat-agent-prompt";
export { buildChatAgentSystemPrompt, CHAT_AGENT_TOOL_NAMES } from "./chat-agent-prompt";

/**
 * Loads the canonical metadata snapshot for a connection.
 * Uses the persisted Postgres store first; falls back to a live metadata-only
 * schema scan (zero row reads!) if the connection hasn't been synced yet.
 */
export async function loadSnapshotForAgent(
  resolved: ResolvedConnection
): Promise<DatabaseSnapshot | null> {
  if (!resolved.isDemo) {
    const stored = await loadStoredSnapshot(resolved.id);
    if (stored && stored.tables.length > 0) return stored;
  }

  const scan = await scanDatabase(resolved.id, resolved.uri, {
    includePolymorphic: false,
    schemas: resolved.hostedSchema ? [resolved.hostedSchema] : undefined,
  });
  return scan.success ? scan.snapshot : null;
}

/**
 * Creates strictly metadata-only AI SDK v6 tools bound to the already-authorized connection.
 * The model cannot switch connections or read raw rows through any tool.
 */
export function createChatAgentTools(
  resolved: ResolvedConnection,
  policy?: TableRbacPolicy
) {
  let cachedSnapshot: DatabaseSnapshot | null = null;
  const getSnapshot = async () => {
    if (!cachedSnapshot) {
      const raw = await loadSnapshotForAgent(resolved);
      if (raw && policy?.restricted) {
        const scopedTables = raw.tables.filter((t) => policy.canAccessTable(t.name, t.schema));
        const scopedRels = raw.relationships.filter(
          (r) =>
            policy.canAccessTable(r.sourceTable, r.sourceSchema) &&
            policy.canAccessTable(r.targetTable, r.targetSchema)
        );
        cachedSnapshot = {
          ...raw,
          tables: scopedTables,
          relationships: scopedRels,
          stats: {
            ...raw.stats,
            tableCount: scopedTables.filter((t) => t.type !== "view").length,
            viewCount: scopedTables.filter((t) => t.type === "view").length,
            columnCount: scopedTables.reduce((sum, t) => sum + t.columns.length, 0),
            relationshipCount: scopedRels.length,
            totalEstimatedRows: scopedTables.reduce((sum, t) => sum + (t.rowCount ?? 0), 0),
          },
        };
      } else {
        cachedSnapshot = raw;
      }
    }
    return cachedSnapshot;
  };

  return {
    get_database_overview: tool({
      description:
        "Return high-level metadata overview of the connected SQL database: dialect, schemas, table/view names, column counts, estimated row counts, and relationship stats. Contains zero row-level data.",
      inputSchema: zodSchema(z.object({})),
      execute: async () => {
        const snapshot = await getSnapshot();
        if (!snapshot) {
          return { success: false, error: "Could not load database schema metadata." };
        }
        const payload = {
          success: true,
          dialect: snapshot.dialect,
          databaseName: snapshot.databaseName,
          scannedAt: snapshot.scannedAt,
          stats: snapshot.stats,
          schemas: snapshot.schemas,
          tables: snapshot.tables.map((t) => ({
            schema: t.schema,
            name: t.name,
            type: t.type,
            columnCount: t.columns.length,
            indexCount: t.indexes.length,
            estimatedRowCount: t.rowCount,
            description: t.businessDescription ?? t.comment ?? null,
            provenance: t.businessDescription ? t.provenance : t.comment ? "verified_db" : "unknown",
          })),
        };
        assertNoRowLevelData(payload);
        return payload;
      },
    }),

    search_database_knowledge: tool({
      description:
        "Run Hybrid RAG search (pgvector cosine + BM25 keyword + Reciprocal Rank Fusion + 1-hop FK expansion) over metadata, dictionary descriptions, relationships, quality findings, and glossary terms.",
      inputSchema: zodSchema(
        z.object({
          query: z.string().describe("Natural-language search query about the database schema"),
          topK: z.number().int().min(1).max(20).optional().describe("Max results (default 10)"),
        })
      ),
      execute: async ({ query, topK }) => {
        const result = await retrieveDatabaseContext(query, resolved.id, {
          topK: topK ?? 10,
          expandHops: 1,
          policy,
        });

        // Fallback search over live snapshot if nothing is persisted yet (e.g. demo or unsynced DB)
        if (result.documents.length === 0) {
          const snapshot = await getSnapshot();
          if (!snapshot) {
            return { success: false, error: "No metadata available to search." };
          }
          const q = query.toLowerCase();
          const matched = snapshot.tables.filter(
            (t) =>
              t.name.toLowerCase().includes(q) ||
              t.schema.toLowerCase().includes(q) ||
              t.columns.some((c) => c.name.toLowerCase().includes(q))
          );
          const list = (matched.length > 0 ? matched : snapshot.tables.slice(0, 8)).map((t) => ({
            level: "table",
            table: tableKey(t.schema, t.name),
            columns: t.columns.map((c) => `${c.name} (${c.dataType})`).join(", "),
          }));
          return {
            success: true,
            usedVector: false,
            usedBm25: false,
            results: list,
            note: "Matched from live metadata scan (sync the connection to enable full vector+BM25 hybrid RAG).",
          };
        }

        return {
          success: true,
          usedVector: result.usedVector,
          usedBm25: result.usedBm25,
          relevantTables: result.relevantTables,
          relationshipContext: result.relationshipContext,
          documents: result.documents.map((d) => ({
            level: d.level,
            table: d.tableName ?? null,
            column: d.columnName ?? null,
            provenance: d.provenance,
            content: d.content,
          })),
        };
      },
    }),

    describe_table: tool({
      description:
        "Inspect full canonical metadata for a specific table or view: columns, types, nullability, defaults, PK/FK/UNIQUE flags, indexes, descriptions with provenance/confidence, and incoming/outgoing FK relationships.",
      inputSchema: zodSchema(
        z.object({
          tableName: z.string().describe("Table or view name (with or without schema prefix)"),
          schemaName: z.string().optional().describe("Optional schema name (e.g. 'public')"),
        })
      ),
      execute: async ({ tableName, schemaName }) => {
        const cleaned = tableName.trim();
        const [maybeSchema, maybeName] = cleaned.includes(".")
          ? cleaned.split(".", 2)
          : [schemaName, cleaned];

        if (policy?.restricted && !policy.canAccessTable(maybeName, maybeSchema)) {
          return {
            success: false,
            restricted: true,
            error: `Access denied: You don't have permission to inspect table "${cleaned}" under your RBAC group.`,
          };
        }

        const snapshot = await getSnapshot();
        if (!snapshot) return { success: false, error: "Schema metadata unavailable." };

        const table = snapshot.tables.find(
          (t) =>
            t.name.toLowerCase() === maybeName.toLowerCase() &&
            (!maybeSchema || t.schema.toLowerCase() === maybeSchema.toLowerCase())
        );

        if (!table) {
          return {
            success: false,
            error: `Table "${cleaned}" not found. Available tables: ${snapshot.tables
              .slice(0, 25)
              .map((t) => tableKey(t.schema, t.name))
              .join(", ")}`,
          };
        }

        const outgoing = snapshot.relationships.filter(
          (r) => r.sourceSchema === table.schema && r.sourceTable === table.name
        );
        const incoming = snapshot.relationships.filter(
          (r) => r.targetSchema === table.schema && r.targetTable === table.name
        );

        const payload = {
          success: true,
          schema: table.schema,
          name: table.name,
          type: table.type,
          estimatedRowCount: table.rowCount,
          dbComment: table.comment,
          businessDescription: table.businessDescription,
          technicalPurpose: table.technicalPurpose,
          provenance: table.businessDescription
            ? table.provenance
            : table.comment
              ? "verified_db"
              : "unknown",
          confidence: table.confidence,
          columns: table.columns.map((c) => ({
            name: c.name,
            dataType: c.dataType,
            nullable: c.nullable,
            defaultValue: c.defaultValue,
            isPrimaryKey: c.isPrimaryKey,
            isForeignKey: c.isForeignKey,
            isUnique: c.isUnique,
            references: c.references
              ? `${c.references.schema}.${c.references.table}.${c.references.column}`
              : null,
            semanticType: c.semanticType,
            description: c.businessDescription ?? c.comment ?? c.technicalDescription ?? null,
            provenance: c.businessDescription
              ? c.provenance
              : c.comment
                ? "verified_db"
                : "unknown",
          })),
          indexes: table.indexes.map((i) => ({
            name: i.name,
            columns: i.columns,
            isUnique: i.isUnique,
            isPrimary: i.isPrimary,
            method: i.method,
          })),
          outgoingRelationships: outgoing,
          incomingRelationships: incoming,
        };
        assertNoRowLevelData(payload);
        return payload;
      },
    }),

    find_join_path: tool({
      description:
        "Find the shortest verified foreign-key join path between two tables so SQL JOINs are exact and accurate.",
      inputSchema: zodSchema(
        z.object({
          sourceTable: z.string().describe("Starting table name"),
          targetTable: z.string().describe("Destination table name"),
        })
      ),
      execute: async ({ sourceTable, targetTable }) => {
        if (
          policy?.restricted &&
          (!policy.canAccessTable(sourceTable) || !policy.canAccessTable(targetTable))
        ) {
          return {
            success: false,
            restricted: true,
            error: "Access denied: Your RBAC group does not grant access to one or more requested tables.",
          };
        }
        const snapshot = await getSnapshot();
        if (!snapshot) return { success: false, error: "Schema metadata unavailable." };

        const srcShort = sourceTable.includes(".") ? sourceTable.split(".").pop()! : sourceTable;
        const tgtShort = targetTable.includes(".") ? targetTable.split(".").pop()! : targetTable;
        const path = findShortestJoinPath(srcShort, tgtShort, snapshot.relationships);

        if (!path) {
          return {
            success: true,
            connected: false,
            message: `No declared foreign-key path found between "${sourceTable}" and "${targetTable}".`,
          };
        }
        return {
          success: true,
          connected: true,
          hops: path.length,
          joinPath: path.map((r) => ({
            from: `${r.sourceSchema}.${r.sourceTable}.${r.sourceColumn}`,
            to: `${r.targetSchema}.${r.targetTable}.${r.targetColumn}`,
            relationType: r.relationType,
          })),
        };
      },
    }),

    analyze_schema_quality: tool({
      description:
        "Run deterministic structural data quality checks (missing PKs, unindexed FKs, duplicate/redundant indexes, isolated tables, PII column review, naming inconsistencies) and compute the Database Health Score and Grade. Zero LLM hallucinations.",
      inputSchema: zodSchema(z.object({})),
      execute: async () => {
        const snapshot = await getSnapshot();
        if (!snapshot) return { success: false, error: "Schema metadata unavailable." };
        const report = analyzeSchemaQuality(snapshot);
        return {
          success: true,
          healthScore: report.healthScore,
          grade: report.grade,
          criticalCount: report.criticalCount,
          warningCount: report.warningCount,
          infoCount: report.infoCount,
          piiColumnCount: report.piiColumnCount,
          isolatedTables: report.isolatedTables,
          findings: report.findings.slice(0, 30),
        };
      },
    }),

    validate_sql_query: tool({
      description:
        "Validate a proposed read-only SQL query against the connected dialect and real schema tables WITHOUT executing it. Always call this before presenting SQL to the user.",
      inputSchema: zodSchema(
        z.object({
          sql: z.string().describe("Proposed read-only SELECT/WITH SQL query"),
        })
      ),
      execute: async ({ sql }) => {
        if (policy?.restricted) {
          const tableCheck = validateSqlTableAccess(sql, policy);
          if (!tableCheck.allowed) {
            return {
              success: true,
              valid: false,
              errors: [
                `RBAC Access Denied: You do not have permission to query table(s): ${tableCheck.blockedTables.join(", ")}`,
              ],
              warnings: [],
              safeSql: sql,
              executed: false,
            };
          }
        }
        const snapshot = await getSnapshot();
        const validation = validateSqlAgainstSnapshot(sql, snapshot, resolved.dialect, 100);
        return {
          success: true,
          ...validation,
          executed: false,
        };
      },
    }),

    save_glossary_term: tool({
      description:
        "Save an approved business term/definition provided by the user so future answers and searches respect the team's terminology.",
      inputSchema: zodSchema(
        z.object({
          term: z.string().min(1).describe("Business term name, e.g. 'GMV' or 'Active User'"),
          definition: z.string().min(1).describe("Clear business definition"),
          relatedTables: z.array(z.string()).optional().describe("Related table names"),
        })
      ),
      execute: async ({ term, definition, relatedTables }) => {
        if (resolved.isDemo) {
          return {
            success: false,
            error: "Cannot save glossary terms on the read-only demo connection.",
          };
        }
        await db.insert(glossaryTerms).values({
          connectionId: resolved.id,
          term: term.trim(),
          definition: definition.trim(),
          relatedTables: relatedTables ?? [],
          provenance: "user_confirmed",
          createdBy: resolved.userId,
        });
        return {
          success: true,
          message: `Saved glossary term "${term.trim()}" (re-sync knowledge index to include it in vector search).`,
        };
      },
    }),
  };
}
