"use server";

import { and, desc, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/src/db";
import {
  auditLogs,
  databaseUnderstandings,
  entities,
  fields,
  glossaryTerms,
  metrics,
  schemaKnowledge,
} from "@/src/db/schema";
import {
  getCurrentSessionUserId,
  requireWorkspacePermission,
  resolveAuthorizedConnection,
} from "@/src/lib/security/connections";
import { hasPermission } from "@/src/lib/security/rbac";
import { invalidateConnectionCache } from "@/src/lib/cache/cache";
import { loadSnapshotForAgent } from "@/src/lib/intelligence/chat-agent";
import {
  assertNoRowLevelData,
  formatSafeDatabaseError,
  redactSecretsFromText,
} from "@/src/lib/intelligence/privacy-guard";
import { generateStructuredJson } from "@/src/lib/intelligence/ai";
import { generateAiUnderstandingDraft } from "@/src/lib/intelligence/understanding";
import { buildDeterministicUnderstanding } from "@/src/lib/intelligence/understanding-core";
import {
  DatabaseUnderstandingSchema,
  type DatabaseUnderstanding,
  type UnderstandingRevision,
  type UnderstandingSessionDTO,
} from "@/src/lib/intelligence/understanding-types";
import {
  DEFAULT_STUDIO_METADATA,
  StudioMetadataSchema,
  type GraphAssistantProposal,
  type GraphAssistantResponse,
  type PublishedGraphVersion,
  type StudioMetadata,
} from "@/src/lib/intelligence/kg-studio-types";
import {
  buildDeterministicGraphAnalysis,
  validateKnowledgeGraph,
} from "@/src/lib/intelligence/kg-studio-engine";
import { indexKnowledgeForConnection } from "@/src/lib/intelligence/retrieval";
import { provisionNeo4jDatabaseForConnection } from "@/src/lib/neo4j";
import { buildGraphForInference } from "@/src/actions/graphBuilder";
import { z } from "zod";

const KG_PUBLISH_ACTION = "kg_studio_publish";
const KG_DRAFT_META_ACTION = "kg_studio_draft_meta";

export type KnowledgeGraphSyncStep = {
  step: string;
  status: "ok" | "warning" | "skipped";
  detail: string;
};

export type KnowledgeGraphPayload = {
  session: UnderstandingSessionDTO;
  studioMeta: StudioMetadata;
  publishedVersion: number;
  publishedAt: string | null;
  versions: PublishedGraphVersion[];
  canEdit: boolean;
  isDemo: boolean;
};

async function loadStudioVersionsAndMeta(connectionId: string): Promise<{
  versions: PublishedGraphVersion[];
  draftMeta: StudioMetadata;
  publishedVersion: number;
  publishedAt: string | null;
}> {
  const publishRows = await db
    .select()
    .from(auditLogs)
    .where(and(eq(auditLogs.connectionId, connectionId), eq(auditLogs.action, KG_PUBLISH_ACTION)))
    .orderBy(desc(auditLogs.createdAt))
    .limit(25);

  const versions: PublishedGraphVersion[] = [];
  for (const row of publishRows) {
    const d = row.details as Record<string, unknown> | null;
    if (!d || typeof d !== "object" || !d.snapshot) continue;
    try {
      versions.push({
        version: Number(d.version) || versions.length + 1,
        publishedAt: row.createdAt.toISOString(),
        publishedBy: String(d.publishedBy || "user"),
        note: String(d.note || "Published graph"),
        summary: (d.summary as PublishedGraphVersion["summary"]) ?? {
          nodes: 0,
          relationships: 0,
          metrics: 0,
          rules: 0,
          terms: 0,
        },
        snapshot: DatabaseUnderstandingSchema.parse(d.snapshot),
        studioMeta: StudioMetadataSchema.parse(d.studioMeta ?? DEFAULT_STUDIO_METADATA),
      });
    } catch {
      // skip malformed legacy log
    }
  }

  // Load latest draft studioMeta (if saved separately from publish)
  const [metaRow] = await db
    .select()
    .from(auditLogs)
    .where(and(eq(auditLogs.connectionId, connectionId), eq(auditLogs.action, KG_DRAFT_META_ACTION)))
    .orderBy(desc(auditLogs.createdAt))
    .limit(1);

  let draftMeta = DEFAULT_STUDIO_METADATA;
  if (metaRow?.details && typeof metaRow.details === "object") {
    try {
      draftMeta = StudioMetadataSchema.parse(
        (metaRow.details as Record<string, unknown>).studioMeta ?? DEFAULT_STUDIO_METADATA
      );
    } catch {
      draftMeta = versions[0]?.studioMeta ?? DEFAULT_STUDIO_METADATA;
    }
  } else if (versions[0]) {
    draftMeta = versions[0].studioMeta;
  }

  return {
    versions,
    draftMeta,
    publishedVersion: versions[0]?.version ?? 0,
    publishedAt: versions[0]?.publishedAt ?? null,
  };
}

/**
 * Loads the complete Knowledge Graph Studio state:
 *  - original untouched AI draft
 *  - editable user draft
 *  - separated graph/AI/visualization Studio config & saved views
 *  - immutable published version history (for diff & rollback)
 */
export async function getKnowledgeGraphAction(
  connectionId: string
): Promise<{ success: boolean; data?: KnowledgeGraphPayload; error?: string }> {
  try {
    const resolved = await resolveAuthorizedConnection(connectionId);
    if (!resolved) {
      return { success: false, error: "Unauthorized or connection not found." };
    }

    if (resolved.isDemo) {
      const snapshot = await loadSnapshotForAgent(resolved);
      if (!snapshot) {
        return { success: false, error: "Could not load demo schema metadata." };
      }
      const baseline = buildDeterministicUnderstanding(snapshot);
      const nowIso = new Date().toISOString();
      return {
        success: true,
        data: {
          canEdit: false,
          isDemo: true,
          studioMeta: DEFAULT_STUDIO_METADATA,
          publishedVersion: 1,
          publishedAt: nowIso,
          versions: [
            {
              version: 1,
              publishedAt: nowIso,
              publishedBy: "demo",
              note: "Initial demo graph",
              summary: {
                nodes: baseline.tables.length,
                relationships: baseline.relationships.length,
                metrics: baseline.metrics.length,
                rules: baseline.rules.length,
                terms: baseline.additionalContext.terminology.length,
              },
              snapshot: baseline,
              studioMeta: DEFAULT_STUDIO_METADATA,
            },
          ],
          session: {
            id: "demo-graph",
            connectionId: resolved.id,
            connectionName: resolved.name || "Demo eCommerce",
            dialect: resolved.dialect,
            environment: resolved.environment,
            status: "approved",
            aiDraft: baseline,
            userDraft: baseline,
            revisions: [],
            updatedAt: nowIso,
            approvedAt: nowIso,
          },
        },
      };
    }

    const canEdit = Boolean(
      resolved.isOwner ||
        (resolved.workspaceRole && hasPermission(resolved.workspaceRole, "edit_docs"))
    );

    let [existing] = await db
      .select()
      .from(databaseUnderstandings)
      .where(eq(databaseUnderstandings.connectionId, resolved.id))
      .limit(1);

    if (!existing) {
      const snapshot = await loadSnapshotForAgent(resolved);
      if (!snapshot) {
        return { success: false, error: "No metadata snapshot found for this connection yet." };
      }
      const aiDraft = await generateAiUnderstandingDraft(snapshot);
      const now = new Date();
      const revisions: UnderstandingRevision[] = [
        {
          at: now.toISOString(),
          section: "knowledge_graph",
          note: `Initialized graph from ${snapshot.stats.tableCount} tables.`,
        },
      ];
      const [created] = await db
        .insert(databaseUnderstandings)
        .values({
          id: crypto.randomUUID(),
          connectionId: resolved.id,
          userId: resolved.userId!,
          status: "approved",
          aiDraft,
          userDraft: aiDraft,
          revisions,
          createdAt: now,
          updatedAt: now,
          approvedAt: now,
        })
        .returning();
      existing = created;
    }

    const versionState = await loadStudioVersionsAndMeta(resolved.id);

    return {
      success: true,
      data: {
        canEdit,
        isDemo: false,
        studioMeta: versionState.draftMeta,
        publishedVersion: versionState.publishedVersion,
        publishedAt: versionState.publishedAt,
        versions: versionState.versions,
        session: {
          id: existing.id,
          connectionId: resolved.id,
          connectionName: resolved.name,
          dialect: resolved.dialect,
          environment: resolved.environment,
          status: existing.status === "approved" ? "approved" : "draft",
          aiDraft: DatabaseUnderstandingSchema.parse(existing.aiDraft),
          userDraft: DatabaseUnderstandingSchema.parse(existing.userDraft),
          revisions: Array.isArray(existing.revisions) ? existing.revisions : [],
          updatedAt: existing.updatedAt.toISOString(),
          approvedAt: existing.approvedAt?.toISOString() ?? null,
        },
      },
    };
  } catch (err: unknown) {
    return { success: false, error: formatSafeDatabaseError(err) };
  }
}

/**
 * Saves the DRAFT workspace (graph structure + separated Studio config/viz/AI settings)
 * WITHOUT altering the live production graph, Dictionary, RAG, or Chat until published.
 */
export async function saveKnowledgeGraphDraftAction(
  connectionId: string,
  draftInput: DatabaseUnderstanding,
  studioMetaInput?: StudioMetadata,
  revisionNote?: string
): Promise<{
  success: boolean;
  updatedAt?: string;
  revisions?: UnderstandingRevision[];
  error?: string;
}> {
  try {
    const actorUserId = await getCurrentSessionUserId();
    const resolved = await requireWorkspacePermission(connectionId, "edit_docs");
    if (!resolved || !resolved.userId) {
      return { success: false, error: "You do not have permission to edit this graph." };
    }

    const draft = DatabaseUnderstandingSchema.parse(draftInput);
    const now = new Date();

    const [existing] = await db
      .select({ id: databaseUnderstandings.id, revisions: databaseUnderstandings.revisions })
      .from(databaseUnderstandings)
      .where(eq(databaseUnderstandings.connectionId, resolved.id))
      .limit(1);

    const prevRevisions = Array.isArray(existing?.revisions) ? existing.revisions : [];
    const nextRevisions: UnderstandingRevision[] = [
      ...prevRevisions.slice(-49),
      {
        at: now.toISOString(),
        section: "draft",
        note: revisionNote?.trim() || "Saved draft",
      },
    ];

    if (existing) {
      await db
        .update(databaseUnderstandings)
        .set({ userDraft: draft, revisions: nextRevisions, updatedAt: now })
        .where(eq(databaseUnderstandings.id, existing.id));
    } else {
      await db.insert(databaseUnderstandings).values({
        id: crypto.randomUUID(),
        connectionId: resolved.id,
        userId: resolved.userId,
        status: "draft",
        aiDraft: draft,
        userDraft: draft,
        revisions: nextRevisions,
        createdAt: now,
        updatedAt: now,
      });
    }

    if (studioMetaInput) {
      const validatedMeta = StudioMetadataSchema.parse(studioMetaInput);
      // Upsert-like insert (latest row wins on read) — prune old draft_meta rows to stay lean
      await db
        .delete(auditLogs)
        .where(
          and(eq(auditLogs.connectionId, resolved.id), eq(auditLogs.action, KG_DRAFT_META_ACTION))
        );
      await db.insert(auditLogs).values({
        id: crypto.randomUUID(),
        userId: actorUserId ?? resolved.userId,
        connectionId: resolved.id,
        action: KG_DRAFT_META_ACTION,
        status: "success",
        details: { studioMeta: validatedMeta },
        createdAt: now,
      });
    }

    return { success: true, updatedAt: now.toISOString(), revisions: nextRevisions };
  } catch (err: unknown) {
    return { success: false, error: formatSafeDatabaseError(err) };
  }
}

/**
 * Validates, creates a new immutable published version, and propagates GLOBALLY:
 *  1. `database_understandings.userDraft` (preserving untouched `aiDraft`)
 *  2. `entities`, `fields`, `schema_knowledge` (Data Dictionary & Semantics)
 *  3. `metrics` Registry (respecting included flag)
 *  4. `glossary_terms` (respecting AI inclusion rules)
 *  5. `knowledge_embeddings` (`pgvector` Hybrid RAG)
 *  6. Neo4j Knowledge Graph (best-effort)
 *  7. Immutable published version snapshot inside `audit_logs`
 *  8. O(1) cache invalidation + Next.js path revalidation
 */
export async function applyKnowledgeGraphGloballyAction(
  connectionId: string,
  updatedDraftInput: DatabaseUnderstanding,
  revisionNote?: string,
  studioMetaInput?: StudioMetadata
): Promise<{
  success: boolean;
  updatedAt?: string;
  revisions?: UnderstandingRevision[];
  syncSteps?: KnowledgeGraphSyncStep[];
  publishedVersion?: number;
  versions?: PublishedGraphVersion[];
  error?: string;
}> {
  const syncSteps: KnowledgeGraphSyncStep[] = [];
  try {
    const actorUserId = await getCurrentSessionUserId();
    const resolved = await requireWorkspacePermission(connectionId, "edit_docs");
    if (!resolved || !resolved.userId) {
      return {
        success: false,
        error: "You do not have permission to publish changes for this connection.",
      };
    }

    const draft = DatabaseUnderstandingSchema.parse(updatedDraftInput);
    const studioMeta = StudioMetadataSchema.parse(studioMetaInput ?? DEFAULT_STUDIO_METADATA);

    // 0. Server-side integrity validation before global publish
    const report = validateKnowledgeGraph(draft, studioMeta);
    if (!report.valid) {
      const firstErr = report.issues.find((i) => i.severity === "error");
      return {
        success: false,
        syncSteps,
        error: `Validation failed: ${firstErr?.message ?? "Fix broken references before publishing."}`,
      };
    }
    syncSteps.push({
      step: "Validation",
      status: "ok",
      detail: `Health ${report.healthScore}/100 · ${report.stats.brokenReferences} broken refs.`,
    });

    const now = new Date();
    const excludedTableSet = new Set(studioMeta.graphConfig.excludedTables.map((t) => t.toLowerCase()));

    // Determine next published version number
    const prior = await loadStudioVersionsAndMeta(resolved.id);
    const nextVersion = prior.publishedVersion + 1;

    // 1. Save canonical userDraft
    const [existing] = await db
      .select({ id: databaseUnderstandings.id, revisions: databaseUnderstandings.revisions })
      .from(databaseUnderstandings)
      .where(eq(databaseUnderstandings.connectionId, resolved.id))
      .limit(1);

    const prevRevisions = Array.isArray(existing?.revisions) ? existing.revisions : [];
    const noteText =
      revisionNote?.trim() ||
      `Published v${nextVersion} (${draft.tables.length} tables, ${draft.relationships.length} relations, ${draft.metrics.filter((m) => m.included).length} metrics).`;

    const nextRevisions: UnderstandingRevision[] = [
      ...prevRevisions.slice(-49),
      { at: now.toISOString(), section: `v${nextVersion}`, note: noteText },
    ];

    if (existing) {
      await db
        .update(databaseUnderstandings)
        .set({
          status: "approved",
          userDraft: draft,
          revisions: nextRevisions,
          approvedAt: now,
          updatedAt: now,
        })
        .where(eq(databaseUnderstandings.id, existing.id));
    } else {
      await db.insert(databaseUnderstandings).values({
        id: crypto.randomUUID(),
        connectionId: resolved.id,
        userId: resolved.userId,
        status: "approved",
        aiDraft: draft,
        userDraft: draft,
        revisions: nextRevisions,
        createdAt: now,
        updatedAt: now,
        approvedAt: now,
      });
    }

    // 2. Propagate to Data Dictionary (`entities`, `fields`, `schema_knowledge`)
    const dbEntities = await db
      .select()
      .from(entities)
      .where(eq(entities.connectionId, resolved.id));
    const entityByKey = new Map(dbEntities.map((e) => [`${e.schemaName}.${e.name}`, e]));
    const entityIds = dbEntities.map((e) => e.id);
    const dbFields =
      entityIds.length > 0
        ? await db.select().from(fields).where(inArray(fields.entityId, entityIds))
        : [];
    const fieldByEntityCol = new Map(dbFields.map((f) => [`${f.entityId}::${f.name}`, f]));

    let updatedTableCount = 0;
    let updatedFieldCount = 0;
    for (const tbl of draft.tables) {
      const entity = entityByKey.get(tbl.key);
      if (!entity) continue;
      updatedTableCount++;

      const isExcluded = excludedTableSet.has(tbl.key.toLowerCase());
      await db
        .update(entities)
        .set({
          businessDescription:
            tbl.purpose +
            (tbl.notes ? `\n\nNotes: ${tbl.notes}` : "") +
            (isExcluded ? "\n\n[Excluded from AI graph reasoning]" : ""),
          domain: tbl.domain,
          entityCategory: tbl.category,
          provenance: tbl.verified ? "user_confirmed" : "ai_inferred",
          confidence: tbl.verified ? 1 : tbl.confidence,
          isApproved: tbl.verified,
          updatedAt: now,
        })
        .where(eq(entities.id, entity.id));

      for (const col of tbl.columns) {
        const f = fieldByEntityCol.get(`${entity.id}::${col.name}`);
        if (!f) continue;
        await db
          .update(fields)
          .set({
            businessDescription:
              col.businessMeaning + (col.customNotes ? ` (${col.customNotes})` : ""),
            semanticType: col.semanticType,
            provenance: col.verified ? "user_confirmed" : "ai_inferred",
            confidence: col.verified ? 1 : col.confidence,
            isApproved: col.verified,
            updatedAt: now,
          })
          .where(eq(fields.id, f.id));
        updatedFieldCount++;
      }

      // Respect disabled relationships & AI relationship policy
      const activeRels = draft.relationships.filter((r) => {
        if (r.sourceTable !== tbl.key && r.targetTable !== tbl.key) return false;
        if (studioMeta.graphConfig.disabledRelIds.includes(r.id)) return false;
        const pol = studioMeta.aiConfig.relationshipPolicy;
        if (pol === "verified_only") return r.source === "verified_db" || r.verified;
        if (pol === "manually_approved") return r.verified;
        return true;
      });
      const relLines = activeRels.map(
        (r) =>
          `- ${r.sourceTable}.${r.sourceColumn} → ${r.targetTable}.${r.targetColumn} (${r.relationType}): ${r.meaning}`
      );
      const colLines = tbl.columns.map(
        (c) =>
          `| \`${c.name}\` | \`${c.dataType}\` | ${c.isPrimaryKey ? "PK" : c.isForeignKey ? "FK" : "—"} | ${c.businessMeaning || "—"} |`
      );
      const md = [
        `# ${tbl.key}`,
        `**Domain:** ${tbl.domain} · **Category:** ${tbl.category} · **Version:** v${nextVersion} · **Status:** ${tbl.verified ? "Verified" : "Draft"}`,
        "",
        tbl.purpose,
        tbl.notes ? `\n**Notes:** ${tbl.notes}` : "",
        "",
        "## Columns",
        "| Column | Type | Key | Description |",
        "| --- | --- | --- | --- |",
        ...colLines,
        ...(relLines.length > 0 ? ["", "## Active Relationships", ...relLines] : []),
      ].join("\n");

      await db
        .insert(schemaKnowledge)
        .values({
          id: crypto.randomUUID(),
          connectionId: resolved.id,
          entityName: tbl.name,
          markdownContent: md,
          summary: tbl.purpose.slice(0, 260),
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [schemaKnowledge.connectionId, schemaKnowledge.entityName],
          set: { markdownContent: md, summary: tbl.purpose.slice(0, 260), updatedAt: now },
        });
    }
    syncSteps.push({
      step: "Data Dictionary",
      status: "ok",
      detail: `Updated ${updatedTableCount} table(s), ${updatedFieldCount} column(s).`,
    });

    // 3. Upsert Metrics
    const existingMetrics = await db
      .select({ id: metrics.id, name: metrics.name })
      .from(metrics)
      .where(eq(metrics.connectionId, resolved.id));
    const metricIdByName = new Map(existingMetrics.map((m) => [m.name.trim().toLowerCase(), m.id]));
    let metricCount = 0;
    if (studioMeta.aiConfig.includeMetricsInRag) {
      for (const m of draft.metrics.filter((x) => x.included && x.name.trim() && x.formulaSql.trim())) {
        const cleanName = m.name.trim();
        const normKey = cleanName.toLowerCase();
        const existingId = metricIdByName.get(normKey);
        if (existingId) {
          await db
            .update(metrics)
            .set({
              name: cleanName,
              definition: m.definition.trim() || cleanName,
              formulaSql: m.formulaSql.trim(),
              sourceTables: m.sourceTables,
              unit: m.unit || null,
              format: m.unit === "currency" ? "currency" : "number",
              status: m.verified ? "approved" : "draft",
              updatedAt: now,
            })
            .where(eq(metrics.id, existingId));
        } else {
          const newId = crypto.randomUUID();
          await db.insert(metrics).values({
            id: newId,
            connectionId: resolved.id,
            name: cleanName,
            definition: m.definition.trim() || cleanName,
            formulaSql: m.formulaSql.trim(),
            sourceTables: m.sourceTables,
            sourceColumns: [],
            dependsOnMetricIds: [],
            unit: m.unit || null,
            format: m.unit === "currency" ? "currency" : "number",
            status: m.verified ? "approved" : "draft",
            version: nextVersion,
            createdBy: actorUserId ?? resolved.userId,
            createdAt: now,
            updatedAt: now,
          });
          metricIdByName.set(normKey, newId);
        }
        metricCount++;
      }
    }
    syncSteps.push({
      step: "Metrics",
      status: studioMeta.aiConfig.includeMetricsInRag ? "ok" : "skipped",
      detail: studioMeta.aiConfig.includeMetricsInRag
        ? `Synced ${metricCount} metric(s).`
        : "Excluded by AI interpretation policy.",
    });

    // 4. Upsert Glossary, Rules & Context
    const existingGlossary = await db
      .select({ id: glossaryTerms.id, term: glossaryTerms.term })
      .from(glossaryTerms)
      .where(eq(glossaryTerms.connectionId, resolved.id));
    const glossaryIdByTerm = new Map(existingGlossary.map((g) => [g.term.trim().toLowerCase(), g.id]));
    const upsertGlossary = async (entry: {
      term: string;
      definition: string;
      synonyms: string[];
      relatedTables: string[];
      mappedColumns: string[];
      status: string;
      provenance: string;
    }) => {
      const cleanTerm = entry.term.trim();
      const normKey = cleanTerm.toLowerCase();
      const existingId = glossaryIdByTerm.get(normKey);
      if (existingId) {
        await db
          .update(glossaryTerms)
          .set({
            term: cleanTerm,
            definition: entry.definition,
            synonyms: entry.synonyms,
            relatedTables: entry.relatedTables,
            mappedColumns: entry.mappedColumns,
            status: entry.status,
            provenance: entry.provenance,
            updatedAt: now,
          })
          .where(eq(glossaryTerms.id, existingId));
      } else {
        const newId = crypto.randomUUID();
        await db.insert(glossaryTerms).values({
          id: newId,
          connectionId: resolved.id,
          term: cleanTerm,
          definition: entry.definition,
          synonyms: entry.synonyms,
          relatedTables: entry.relatedTables,
          mappedColumns: entry.mappedColumns,
          status: entry.status,
          provenance: entry.provenance,
          createdBy: actorUserId ?? resolved.userId,
          createdAt: now,
          updatedAt: now,
        });
        glossaryIdByTerm.set(normKey, newId);
      }
    };

    let glossCount = 0;
    const ctx = draft.additionalContext;
    if (ctx.organizationDescription.trim()) {
      await upsertGlossary({
        term: "Organization Context",
        definition: `${ctx.organizationDescription.trim()}${ctx.industry ? ` (Industry: ${ctx.industry})` : ""}`,
        synonyms: [],
        relatedTables: [],
        mappedColumns: [],
        status: "approved",
        provenance: "user_confirmed",
      });
      glossCount++;
    }
    if (studioMeta.aiConfig.includeGlossaryInRag) {
      for (const term of ctx.terminology) {
        if (!term.term.trim() || !term.definition.trim()) continue;
        await upsertGlossary({
          term: term.term.trim(),
          definition: term.definition.trim(),
          synonyms: term.synonyms,
          relatedTables: [],
          mappedColumns: [],
          status: "approved",
          provenance: "user_confirmed",
        });
        glossCount++;
      }
    }
    if (studioMeta.aiConfig.includeRulesInRag) {
      for (const rule of draft.rules) {
        await upsertGlossary({
          term: `Business Rule: ${rule.title}`,
          definition: rule.description,
          synonyms: [],
          relatedTables: rule.relatedTables,
          mappedColumns: [],
          status: rule.verified ? "approved" : "draft",
          provenance: rule.verified ? "user_confirmed" : "ai_inferred",
        });
        glossCount++;
      }
    }
    for (const amb of draft.ambiguities) {
      if (amb.status === "answered" && amb.answer.trim()) {
        await upsertGlossary({
          term: `Clarification: ${amb.target}`,
          definition: `${amb.question} → ${amb.answer.trim()}`,
          synonyms: [],
          relatedTables: [amb.target.split(".")[0]],
          mappedColumns: [amb.target],
          status: "approved",
          provenance: "user_confirmed",
        });
        glossCount++;
      }
    }
    syncSteps.push({
      step: "Glossary & Rules",
      status: "ok",
      detail: `Synced ${glossCount} context & rule entries.`,
    });

    // 5. Re-index pgvector Hybrid RAG
    try {
      const idx = await indexKnowledgeForConnection(resolved.id);
      syncSteps.push({
        step: "RAG Vector Index",
        status: idx.success ? "ok" : "warning",
        detail: idx.success
          ? `Re-indexed ${idx.indexedCount ?? 0} documents.`
          : `Skipped: ${formatSafeDatabaseError(idx.error)}`,
      });
    } catch (e: unknown) {
      syncSteps.push({
        step: "RAG Vector Index",
        status: "warning",
        detail: `Skipped: ${formatSafeDatabaseError(e)}`,
      });
    }

    // 6. Sync Neo4j graph
    if (!resolved.uri.startsWith("schema-upload://")) {
      try {
        await provisionNeo4jDatabaseForConnection(resolved.id).catch(() => undefined);
        const gRes = await buildGraphForInference(resolved.id);
        syncSteps.push({
          step: "Neo4j Graph",
          status: gRes.success ? "ok" : "warning",
          detail: gRes.success ? "Synced." : `Skipped: ${gRes.error}`,
        });
      } catch (e: unknown) {
        syncSteps.push({
          step: "Neo4j Graph",
          status: "warning",
          detail: `Skipped: ${redactSecretsFromText(e instanceof Error ? e.message : String(e))}`,
        });
      }
    } else {
      syncSteps.push({
        step: "Neo4j Graph",
        status: "skipped",
        detail: "Schema-only upload.",
      });
    }

    // 7. Record immutable published version snapshot in audit_logs
    const summary = {
      nodes: draft.tables.length + studioMeta.graphConfig.customEntities.length,
      relationships: draft.relationships.length,
      metrics: draft.metrics.filter((m) => m.included).length,
      rules: draft.rules.length,
      terms: draft.additionalContext.terminology.length,
    };
    await db.insert(auditLogs).values({
      id: crypto.randomUUID(),
      userId: actorUserId ?? resolved.userId,
      connectionId: resolved.id,
      action: KG_PUBLISH_ACTION,
      status: "success",
      details: {
        version: nextVersion,
        publishedBy: actorUserId ?? resolved.userId,
        note: noteText,
        summary,
        snapshot: draft,
        studioMeta,
      },
      createdAt: now,
    });
    // Sync draft meta marker cleanly
    await db
      .delete(auditLogs)
      .where(
        and(eq(auditLogs.connectionId, resolved.id), eq(auditLogs.action, KG_DRAFT_META_ACTION))
      );
    await db.insert(auditLogs).values({
      id: crypto.randomUUID(),
      userId: actorUserId ?? resolved.userId,
      connectionId: resolved.id,
      action: KG_DRAFT_META_ACTION,
      status: "success",
      details: { studioMeta },
      createdAt: now,
    });

    // 8. Invalidate O(1) cache & Next.js paths
    await invalidateConnectionCache(resolved.userId, resolved.id, resolved.workspaceId);
    if (actorUserId && actorUserId !== resolved.userId) {
      await invalidateConnectionCache(actorUserId, resolved.id, resolved.workspaceId);
    }

    const enc = encodeURIComponent(resolved.id);
    revalidatePath("/dashboard");
    revalidatePath(`/dashboard/knowledge-graph/${enc}`);
    revalidatePath(`/dashboard/intelligence/${enc}`);
    revalidatePath(`/dashboard/tables/${enc}`);
    revalidatePath(`/dashboard/glossary/${enc}`);
    revalidatePath(`/dashboard/metrics/${enc}`);
    revalidatePath(`/dashboard/lineage/${enc}`);
    revalidatePath(`/dashboard/chat/${enc}`);
    revalidatePath(`/dashboard/visual-studio/${enc}`);
    revalidatePath(`/dashboard/settings/${enc}`);
    revalidatePath(`/connect/review/${enc}`);

    syncSteps.push({
      step: `Published v${nextVersion}`,
      status: "ok",
      detail: "Cache invalidated across Chat, RAG, Dashboard & SQL Studio.",
    });

    const refreshedVersions = await loadStudioVersionsAndMeta(resolved.id);
    return {
      success: true,
      updatedAt: now.toISOString(),
      revisions: nextRevisions,
      syncSteps,
      publishedVersion: nextVersion,
      versions: refreshedVersions.versions,
    };
  } catch (err: unknown) {
    return {
      success: false,
      syncSteps,
      error: formatSafeDatabaseError(err),
    };
  }
}

/**
 * Rolls back the draft (and optionally publishes immediately) to any prior published version.
 */
export async function rollbackKnowledgeGraphVersionAction(
  connectionId: string,
  targetVersion: number,
  publishImmediately: boolean = false
): Promise<{
  success: boolean;
  snapshot?: DatabaseUnderstanding;
  studioMeta?: StudioMetadata;
  publishedVersion?: number;
  versions?: PublishedGraphVersion[];
  syncSteps?: KnowledgeGraphSyncStep[];
  error?: string;
}> {
  try {
    const resolved = await requireWorkspacePermission(connectionId, "edit_docs");
    if (!resolved) return { success: false, error: "Permission denied." };

    const { versions } = await loadStudioVersionsAndMeta(resolved.id);
    const match = versions.find((v) => v.version === targetVersion);
    if (!match) return { success: false, error: `Version v${targetVersion} not found.` };

    if (publishImmediately) {
      const pub = await applyKnowledgeGraphGloballyAction(
        resolved.id,
        match.snapshot,
        `Rolled back to v${targetVersion}`,
        match.studioMeta
      );
      if (!pub.success) return { success: false, error: pub.error };
      return {
        success: true,
        snapshot: match.snapshot,
        studioMeta: match.studioMeta,
        publishedVersion: pub.publishedVersion,
        versions: pub.versions,
        syncSteps: pub.syncSteps,
      };
    }

    await saveKnowledgeGraphDraftAction(
      resolved.id,
      match.snapshot,
      match.studioMeta,
      `Loaded v${targetVersion} into draft`
    );
    return {
      success: true,
      snapshot: match.snapshot,
      studioMeta: match.studioMeta,
      versions,
    };
  } catch (err: unknown) {
    return { success: false, error: formatSafeDatabaseError(err) };
  }
}

const AssistantProposalsSchema = z.object({
  answer: z.string(),
  proposals: z
    .array(
      z.object({
        title: z.string(),
        kind: z.enum([
          "add_relationship",
          "update_description",
          "set_domain",
          "add_rule",
          "add_metric",
        ]),
        current: z.string(),
        proposed: z.string(),
        reason: z.string(),
        impact: z.string(),
        confidence: z.number().min(0).max(1),
        sourceTable: z.string().optional(),
        sourceColumn: z.string().optional(),
        targetTable: z.string().optional(),
        targetColumn: z.string().optional(),
        domain: z.string().optional(),
        description: z.string().optional(),
        formulaSql: z.string().optional(),
      })
    )
    .default([]),
});

/**
 * Zero-row privacy safe AI Graph Assistant:
 * Inspects ONLY graph metadata (never database rows) and proposes reviewable edits.
 */
export async function askKnowledgeGraphAssistantAction(
  connectionId: string,
  draftInput: DatabaseUnderstanding,
  question: string
): Promise<{ success: boolean; data?: GraphAssistantResponse; error?: string }> {
  try {
    const resolved = await resolveAuthorizedConnection(connectionId);
    if (!resolved) return { success: false, error: "Unauthorized." };

    const draft = DatabaseUnderstandingSchema.parse(draftInput);
    const det = buildDeterministicGraphAnalysis(draft, question);

    if (!process.env.GEMINI_API_KEY && !process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
      return { success: true, data: det };
    }

    const compactMetadata = {
      overview: draft.overview,
      tables: draft.tables.slice(0, 40).map((t) => ({
        key: t.key,
        domain: t.domain,
        purpose: t.purpose,
        verified: t.verified,
        columns: t.columns.slice(0, 20).map((c) => `${c.name}:${c.dataType}${c.isPrimaryKey ? "[PK]" : c.isForeignKey ? "[FK]" : ""}`),
      })),
      relationships: draft.relationships.slice(0, 50).map((r) => ({
        from: `${r.sourceTable}.${r.sourceColumn}`,
        to: `${r.targetTable}.${r.targetColumn}`,
        source: r.source,
        verified: r.verified,
      })),
      metrics: draft.metrics.slice(0, 15).map((m) => m.name),
      rules: draft.rules.slice(0, 15).map((r) => r.title),
      terms: draft.additionalContext.terminology.slice(0, 20).map((t) => t.term),
    };

    assertNoRowLevelData(compactMetadata);

    try {
      const llm = await generateStructuredJson(
        `You are the DataLens Knowledge Graph Advisor. Operate in strict ZERO-ROW PRIVACY mode (metadata only).
Answer the user's question concisely and propose concrete, grounded graph edits ONLY referencing real tables and columns from the provided schema. Never invent tables or columns.`,
        `QUESTION: ${question}\n\nGRAPH METADATA:\n${JSON.stringify(compactMetadata)}`,
        AssistantProposalsSchema,
        { temperature: 0.2 }
      );

      const proposals: GraphAssistantProposal[] = llm.proposals.map((p, idx) => ({
        id: `ai-prop-${idx}-${Date.now()}`,
        kind: p.kind,
        title: p.title,
        current: p.current,
        proposed: p.proposed,
        reason: p.reason,
        impact: p.impact,
        confidence: p.confidence,
        payload: {
          sourceTable: p.sourceTable,
          sourceColumn: p.sourceColumn,
          targetTable: p.targetTable,
          targetColumn: p.targetColumn,
          domain: p.domain,
          description: p.description,
          formulaSql: p.formulaSql,
        },
      }));

      // Include deterministic missing-FK proposals if LLM returned none
      return {
        success: true,
        data: {
          answer: llm.answer,
          proposals: proposals.length > 0 ? proposals : det.proposals,
        },
      };
    } catch {
      return { success: true, data: det };
    }
  } catch (err: unknown) {
    return { success: false, error: formatSafeDatabaseError(err) };
  }
}
