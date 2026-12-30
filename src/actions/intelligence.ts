"use server";

import { and, desc, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/src/db";
import {
  entities,
  glossaryTerms,
  knowledgeEmbeddings,
  qualityFindings,
  schemaScans,
} from "@/src/db/schema";
import {
  requireWorkspacePermission,
  resolveAuthorizedConnection,
} from "@/src/lib/security/connections";
import { getTableRbacPolicy } from "@/src/lib/security/tableRbac";
import { loadSnapshotForAgent } from "@/src/lib/intelligence/chat-agent";
import {
  classifyColumnSemantics,
  computeDocumentationCoverage,
  type ColumnSemanticProfile,
  type DocumentationCoverageSummary,
} from "@/src/lib/intelligence/semantic-core";
import { indexKnowledgeForConnection } from "@/src/lib/intelligence/retrieval";
import { PROVIDER_PRIVACY_POLICY, redactSecretsFromText } from "@/src/lib/intelligence/privacy-guard";
import { analyzeSchemaQuality } from "@/src/lib/intelligence/quality-core";

export type GlossaryTermDTO = {
  id: string;
  connectionId: string;
  term: string;
  definition: string;
  synonyms: string[];
  relatedTables: string[];
  mappedColumns: string[];
  formula: string | null;
  owner: string | null;
  status: string;
  provenance: string;
  createdAt: string;
  updatedAt: string;
};

export type SchemaScanDTO = {
  id: string;
  version: number;
  status: string;
  snapshotHash: string;
  tableCount: number;
  columnCount: number;
  relationshipCount: number;
  durationMs: number;
  scannedAt: string;
  diffSummary: {
    hasChanges?: boolean;
    addedTables?: string[];
    removedTables?: string[];
    modifiedTables?: Array<{
      key?: string;
      schema?: string;
      name?: string;
      addedColumns?: string[];
      removedColumns?: string[];
      modifiedColumns?: Array<{ name: string; changes?: Array<{ field: string; before: unknown; after: unknown }> }>;
      indexesChanged?: boolean;
      constraintsChanged?: boolean;
    }>;
  } | null;
};

function toGlossaryDTO(row: typeof glossaryTerms.$inferSelect): GlossaryTermDTO {
  return {
    id: row.id,
    connectionId: row.connectionId,
    term: row.term,
    definition: row.definition,
    synonyms: Array.isArray(row.synonyms) ? row.synonyms : [],
    relatedTables: Array.isArray(row.relatedTables) ? row.relatedTables : [],
    mappedColumns: Array.isArray(row.mappedColumns) ? row.mappedColumns : [],
    formula: row.formula ?? null,
    owner: row.owner ?? null,
    status: row.status ?? "approved",
    provenance: row.provenance,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

// -----------------------------------------------------------------------------
// 1. Semantic Intelligence Center
// -----------------------------------------------------------------------------

export async function getSemanticIntelligenceAction(connectionId: string): Promise<{
  success: boolean;
  data?: {
    connectionName: string;
    dialect: string;
    environment: string;
    scannedAt: string;
    coverage: DocumentationCoverageSummary;
    columnProfiles: Record<string, ColumnSemanticProfile[]>;
    tableDescriptions: Record<string, { description: string | null; technicalPurpose: string | null; provenance: string; isApproved: boolean; comment: string | null }>;
    glossary: GlossaryTermDTO[];
    reviewQueue: Array<{
      key: string;
      schema: string;
      name: string;
      description: string;
      domain: string;
      category: string;
      confidence: number;
      evidence: string[];
      provenance: string;
    }>;
  };
  error?: string;
}> {
  try {
    const resolved = await resolveAuthorizedConnection(connectionId);
    if (!resolved) return { success: false, error: "Unauthorized or connection not found." };

    const policy = await getTableRbacPolicy(resolved.id, undefined, resolved);
    const rawSnapshot = await loadSnapshotForAgent(resolved);
    if (!rawSnapshot) return { success: false, error: "Could not load schema metadata." };

    const snapshot = policy.restricted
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

    const coverage = computeDocumentationCoverage(snapshot);
    const columnProfiles: Record<string, ColumnSemanticProfile[]> = {};
    const tableDescriptions: Record<
      string,
      { description: string | null; technicalPurpose: string | null; provenance: string; isApproved: boolean; comment: string | null }
    > = {};

    for (const t of snapshot.tables) {
      const key = `${t.schema}.${t.name}`;
      columnProfiles[key] = t.columns.map(classifyColumnSemantics);
      tableDescriptions[key] = {
        description: t.businessDescription ?? null,
        technicalPurpose: t.technicalPurpose ?? null,
        provenance: t.provenance,
        isApproved: Boolean(t.isApproved),
        comment: t.comment ?? null,
      };
    }

    const reviewQueue = coverage.profiles
      .filter((p) => !p.isApproved && Boolean(tableDescriptions[p.key]?.description))
      .map((p) => ({
        key: p.key,
        schema: p.schema,
        name: p.name,
        description: tableDescriptions[p.key]?.description ?? "",
        domain: p.domain,
        category: p.category,
        confidence: p.confidence,
        evidence: p.evidence,
        provenance: tableDescriptions[p.key]?.provenance ?? "ai_inferred",
      }));

    let glossary: GlossaryTermDTO[] = [];
    if (!resolved.isDemo) {
      const rows = await db
        .select()
        .from(glossaryTerms)
        .where(eq(glossaryTerms.connectionId, resolved.id))
        .orderBy(desc(glossaryTerms.updatedAt));
      glossary = rows
        .map(toGlossaryDTO)
        .filter(
          (g) =>
            !policy.restricted ||
            g.relatedTables.length === 0 ||
            g.relatedTables.some((t) => policy.canAccessTable(t))
        );
    }

    return {
      success: true,
      data: {
        connectionName: resolved.name,
        dialect: snapshot.dialect,
        environment: resolved.environment,
        scannedAt: snapshot.scannedAt,
        coverage,
        columnProfiles,
        tableDescriptions,
        glossary,
        reviewQueue,
      },
    };
  } catch (err: unknown) {
    return {
      success: false,
      error: redactSecretsFromText(err instanceof Error ? err.message : String(err)),
    };
  }
}

export async function reviewTableDocumentationAction(input: {
  connectionId: string;
  schemaName: string;
  tableName: string;
  decision: "approve" | "reject" | "edit";
  businessDescription?: string;
  domain?: string;
  entityCategory?: string;
}): Promise<{ success: boolean; error?: string }> {
  try {
    const resolved = await requireWorkspacePermission(input.connectionId, "approve_docs");
    if (!resolved) {
      return { success: false, error: "Unauthorized or insufficient role to review documentation." };
    }
    const policy = await getTableRbacPolicy(resolved.id, undefined, resolved);
    if (!policy.canAccessTable(input.tableName, input.schemaName)) {
      return {
        success: false,
        error: `Access denied: You don't have permission to review documentation for '${input.tableName}'.`,
      };
    }

    const [existing] = await db
      .select()
      .from(entities)
      .where(
        and(
          eq(entities.connectionId, resolved.id),
          eq(entities.schemaName, input.schemaName),
          eq(entities.name, input.tableName)
        )
      )
      .limit(1);

    if (!existing) {
      return { success: false, error: `Entity "${input.schemaName}.${input.tableName}" is not persisted yet. Run a scan first.` };
    }

    const now = new Date();
    if (input.decision === "approve") {
      await db
        .update(entities)
        .set({
          isApproved: true,
          provenance: "user_confirmed",
          confidence: 1,
          ...(input.domain ? { domain: input.domain } : {}),
          ...(input.entityCategory ? { entityCategory: input.entityCategory } : {}),
          updatedAt: now,
        })
        .where(eq(entities.id, existing.id));
    } else if (input.decision === "reject") {
      await db
        .update(entities)
        .set({
          businessDescription: null,
          isApproved: false,
          provenance: "unknown",
          confidence: 0,
          updatedAt: now,
        })
        .where(eq(entities.id, existing.id));
    } else {
      await db
        .update(entities)
        .set({
          businessDescription: input.businessDescription?.trim() || existing.businessDescription,
          isApproved: true,
          provenance: "user_confirmed",
          confidence: 1,
          ...(input.domain ? { domain: input.domain } : {}),
          ...(input.entityCategory ? { entityCategory: input.entityCategory } : {}),
          updatedAt: now,
        })
        .where(eq(entities.id, existing.id));
    }

    // Best-effort refresh of vector knowledge index so approved edits propagate to Chat/RAG
    indexKnowledgeForConnection(resolved.id).catch(() => undefined);

    revalidatePath(`/dashboard/intelligence/${resolved.id}`);
    revalidatePath(`/dashboard/tables/${resolved.id}`);
    return { success: true };
  } catch (err: unknown) {
    return {
      success: false,
      error: redactSecretsFromText(err instanceof Error ? err.message : String(err)),
    };
  }
}

// -----------------------------------------------------------------------------
// 2. Business Glossary & Metric Center
// -----------------------------------------------------------------------------

export async function listGlossaryTermsAction(
  connectionId: string
): Promise<{ success: boolean; data: GlossaryTermDTO[]; isDemo?: boolean; error?: string }> {
  try {
    const resolved = await resolveAuthorizedConnection(connectionId);
    if (!resolved) return { success: false, data: [], error: "Unauthorized." };
    if (resolved.isDemo) return { success: true, data: [], isDemo: true };

    const policy = await getTableRbacPolicy(resolved.id, undefined, resolved);
    const rows = await db
      .select()
      .from(glossaryTerms)
      .where(eq(glossaryTerms.connectionId, resolved.id))
      .orderBy(desc(glossaryTerms.updatedAt));

    const visible = rows
      .map(toGlossaryDTO)
      .filter((g) => {
        if (!policy.restricted) return true;
        if (g.relatedTables.length === 0 && g.mappedColumns.length === 0) return true;
        const tableHit = g.relatedTables.some((t) => policy.canAccessTable(t));
        const colHit = g.mappedColumns.some((c) => {
          const parts = c.split(".");
          return parts.length >= 2 ? policy.canAccessTable(parts[parts.length - 2]) : false;
        });
        return tableHit || colHit;
      });

    return { success: true, data: visible, isDemo: false };
  } catch (err: unknown) {
    return {
      success: false,
      data: [],
      error: redactSecretsFromText(err instanceof Error ? err.message : String(err)),
    };
  }
}

export async function upsertGlossaryTermAction(input: {
  id?: string;
  connectionId: string;
  term: string;
  definition: string;
  synonyms?: string[];
  relatedTables?: string[];
  mappedColumns?: string[];
  formula?: string | null;
  owner?: string | null;
  status?: "draft" | "approved";
}): Promise<{ success: boolean; data?: GlossaryTermDTO; error?: string }> {
  try {
    const resolved = await requireWorkspacePermission(input.connectionId, "edit_glossary");
    if (!resolved) {
      return { success: false, error: "Unauthorized or insufficient role to edit glossary terms." };
    }
    if (!input.term.trim() || !input.definition.trim()) {
      return { success: false, error: "Term and definition are required." };
    }

    const cleanSynonyms = (input.synonyms ?? []).map((s) => s.trim()).filter(Boolean);
    const cleanTables = (input.relatedTables ?? []).map((s) => s.trim()).filter(Boolean);
    const cleanColumns = (input.mappedColumns ?? []).map((s) => s.trim()).filter(Boolean);
    const now = new Date();

    let saved: typeof glossaryTerms.$inferSelect;
    if (input.id) {
      const [updated] = await db
        .update(glossaryTerms)
        .set({
          term: input.term.trim(),
          definition: input.definition.trim(),
          synonyms: cleanSynonyms,
          relatedTables: cleanTables,
          mappedColumns: cleanColumns,
          formula: input.formula?.trim() || null,
          owner: input.owner?.trim() || null,
          status: input.status ?? "approved",
          provenance: "user_confirmed",
          updatedAt: now,
        })
        .where(and(eq(glossaryTerms.id, input.id), eq(glossaryTerms.connectionId, resolved.id)))
        .returning();
      saved = updated;
    } else {
      const [inserted] = await db
        .insert(glossaryTerms)
        .values({
          id: crypto.randomUUID(),
          connectionId: resolved.id,
          term: input.term.trim(),
          definition: input.definition.trim(),
          synonyms: cleanSynonyms,
          relatedTables: cleanTables,
          mappedColumns: cleanColumns,
          formula: input.formula?.trim() || null,
          owner: input.owner?.trim() || null,
          status: input.status ?? "approved",
          provenance: "user_confirmed",
          createdBy: resolved.userId,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      saved = inserted;
    }

    // Best-effort propagate glossary into Hybrid RAG index
    indexKnowledgeForConnection(resolved.id).catch(() => undefined);

    revalidatePath(`/dashboard/glossary/${resolved.id}`);
    revalidatePath(`/dashboard/intelligence/${resolved.id}`);
    return { success: true, data: toGlossaryDTO(saved) };
  } catch (err: unknown) {
    return {
      success: false,
      error: redactSecretsFromText(err instanceof Error ? err.message : String(err)),
    };
  }
}

export async function deleteGlossaryTermAction(
  connectionId: string,
  termId: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const resolved = await requireWorkspacePermission(connectionId, "edit_glossary");
    if (!resolved) return { success: false, error: "Unauthorized or insufficient role." };
    await db
      .delete(glossaryTerms)
      .where(and(eq(glossaryTerms.id, termId), eq(glossaryTerms.connectionId, resolved.id)));
    revalidatePath(`/dashboard/glossary/${resolved.id}`);
    return { success: true };
  } catch (err: unknown) {
    return {
      success: false,
      error: redactSecretsFromText(err instanceof Error ? err.message : String(err)),
    };
  }
}

// -----------------------------------------------------------------------------
// 3. Schema Change Center
// -----------------------------------------------------------------------------

export async function getSchemaChangeHistoryAction(connectionId: string): Promise<{
  success: boolean;
  data?: {
    connectionName: string;
    dialect: string;
    isDemo: boolean;
    scans: SchemaScanDTO[];
  };
  error?: string;
}> {
  try {
    const resolved = await resolveAuthorizedConnection(connectionId);
    if (!resolved) return { success: false, error: "Unauthorized." };

    if (resolved.isDemo) {
      return {
        success: true,
        data: {
          connectionName: resolved.name,
          dialect: resolved.dialect,
          isDemo: true,
          scans: [],
        },
      };
    }

    const policy = await getTableRbacPolicy(resolved.id, undefined, resolved);

    const rows = await db
      .select()
      .from(schemaScans)
      .where(eq(schemaScans.connectionId, resolved.id))
      .orderBy(desc(schemaScans.version))
      .limit(30);

    return {
      success: true,
      data: {
        connectionName: resolved.name,
        dialect: resolved.dialect,
        isDemo: false,
        scans: rows.map((r) => {
          const rawDiff = (r.diffSummary as SchemaScanDTO["diffSummary"]) ?? null;
          if (!policy.restricted || !rawDiff) {
            return {
              id: r.id,
              version: r.version,
              status: r.status,
              snapshotHash: r.snapshotHash,
              tableCount: r.tableCount,
              columnCount: r.columnCount,
              relationshipCount: r.relationshipCount,
              durationMs: r.durationMs,
              scannedAt: r.scannedAt.toISOString(),
              diffSummary: rawDiff,
            };
          }

          const addedTables = (rawDiff.addedTables ?? []).filter((t) => policy.canAccessTable(t));
          const removedTables = (rawDiff.removedTables ?? []).filter((t) => policy.canAccessTable(t));
          const modifiedTables = (rawDiff.modifiedTables ?? []).filter((mt) =>
            policy.canAccessTable(mt.name ?? mt.key ?? "", undefined)
          );
          const hasChanges =
            addedTables.length > 0 || removedTables.length > 0 || modifiedTables.length > 0;

          return {
            id: r.id,
            version: r.version,
            status: r.status,
            snapshotHash: r.snapshotHash,
            tableCount: policy.allowedTables.length,
            columnCount: r.columnCount,
            relationshipCount: r.relationshipCount,
            durationMs: r.durationMs,
            scannedAt: r.scannedAt.toISOString(),
            diffSummary: {
              ...rawDiff,
              addedTables,
              removedTables,
              modifiedTables,
              hasChanges,
            },
          };
        }),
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
// 4. Quality Finding Triage (real persistence)
// -----------------------------------------------------------------------------

export async function updateQualityFindingStatusAction(
  connectionId: string,
  findingId: string,
  status: "open" | "reviewed" | "dismissed" | "resolved"
): Promise<{ success: boolean; error?: string }> {
  try {
    const resolved = await resolveAuthorizedConnection(connectionId);
    if (!resolved) return { success: false, error: "Unauthorized." };
    await db
      .update(qualityFindings)
      .set({ status })
      .where(and(eq(qualityFindings.id, findingId), eq(qualityFindings.connectionId, resolved.id)));
    revalidatePath(`/dashboard/quality/${resolved.id}`);
    return { success: true };
  } catch (err: unknown) {
    return {
      success: false,
      error: redactSecretsFromText(err instanceof Error ? err.message : String(err)),
    };
  }
}

// -----------------------------------------------------------------------------
// 5. MCP & Integrations Center (honest live config status — ZERO secret values)
// -----------------------------------------------------------------------------

export async function getIntegrationsStatusAction(connectionId: string): Promise<{
  success: boolean;
  data?: {
    connectionId: string;
    connectionName: string;
    dialect: string;
    environment: string;
    providers: Array<{
      name: string;
      purpose: string;
      configured: boolean;
      notes: string;
    }>;
    indexedDocsCount: number;
    qualityHealthScore: number | null;
    privacyPolicy: typeof PROVIDER_PRIVACY_POLICY;
  };
  error?: string;
}> {
  try {
    const resolved = await resolveAuthorizedConnection(connectionId);
    if (!resolved) return { success: false, error: "Unauthorized." };

    let indexedDocsCount = 0;
    try {
      const rows = await db
        .select({ id: knowledgeEmbeddings.id })
        .from(knowledgeEmbeddings)
        .where(eq(knowledgeEmbeddings.connectionId, resolved.id));
      indexedDocsCount = rows.length;
    } catch {
      indexedDocsCount = 0;
    }

    let qualityHealthScore: number | null = null;
    try {
      const policy = await getTableRbacPolicy(resolved.id, undefined, resolved);
      const snapshot = await loadSnapshotForAgent(resolved);
      if (snapshot) {
        const scopedSnap = policy.restricted
          ? {
              ...snapshot,
              tables: snapshot.tables.filter((t) => policy.canAccessTable(t.name, t.schema)),
              relationships: snapshot.relationships.filter(
                (r) =>
                  policy.canAccessTable(r.sourceTable, r.sourceSchema) &&
                  policy.canAccessTable(r.targetTable, r.targetSchema)
              ),
            }
          : snapshot;
        qualityHealthScore = analyzeSchemaQuality(scopedSnap).healthScore;
      }
    } catch {
      qualityHealthScore = null;
    }

    return {
      success: true,
      data: {
        connectionId: resolved.id,
        connectionName: resolved.name,
        dialect: resolved.dialect,
        environment: resolved.environment,
        providers: [
          {
            name: "Gemini 2.5 Flash",
            purpose: "Data Dictionary, Zero-Row Chat Agent, Dashboard Architect & Ask-this-Chart",
            configured: Boolean(process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY),
            notes: `Model: ${process.env.GEMINI_MODEL || "gemini-2.5-flash"}`,
          },
          {
            name: "Mixedbread Embeddings",
            purpose: "1024-dim semantic vectors stored in PostgreSQL pgvector",
            configured: Boolean(process.env.MIXEDBREAD_API_KEY),
            notes: `${indexedDocsCount} metadata documents indexed for this DB`,
          },
          {
            name: "PostgreSQL pgvector",
            purpose: "Unified vector + metadata store (replaces Qdrant)",
            configured: Boolean(process.env.DATABASE_URL),
            notes: "HNSW cosine similarity index",
          },
          {
            name: "Neo4j Graph",
            purpose: "Knowledge graph, lineage traversal & impact analysis",
            configured: Boolean(process.env.NEO4J_URI || resolved.hasCustomNeo4j),
            notes: resolved.hasCustomNeo4j ? "Using custom BYO Neo4j instance" : "Using shared/auto-provisioned graph",
          },
          {
            name: "Groq LLM",
            purpose: "Fallback / secondary inference provider",
            configured: Boolean(process.env.GROQ_API_KEY),
            notes: "Metadata-only payloads",
          },
        ],
        indexedDocsCount,
        qualityHealthScore,
        privacyPolicy: PROVIDER_PRIVACY_POLICY,
      },
    };
  } catch (err: unknown) {
    return {
      success: false,
      error: redactSecretsFromText(err instanceof Error ? err.message : String(err)),
    };
  }
}
