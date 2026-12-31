import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/src/db";
import {
  databaseUnderstandings,
  entities,
  fields,
  glossaryTerms,
  metrics,
  schemaKnowledge,
} from "@/src/db/schema";
import {
  assertAllowedDirectConnectionHost,
  classifyConnectionEnvironment,
} from "@/src/lib/security/network";
import { resolveAuthorizedConnection } from "@/src/lib/security/connections";
import { invalidateConnectionCache } from "@/src/lib/cache/cache";
import { detectDialect, scanDatabase } from "@/src/lib/intelligence/scanner";
import { parseSqlDdlToSnapshot } from "@/src/lib/intelligence/ddl-parser";
import { persistCanonicalSnapshot } from "@/src/lib/intelligence/persistence";
import { indexKnowledgeForConnection } from "@/src/lib/intelligence/retrieval";
import {
  formatSafeDatabaseError,
  redactSecretsFromText,
} from "@/src/lib/intelligence/privacy-guard";
import { generateAiUnderstandingDraft } from "@/src/lib/intelligence/understanding";
import {
  DatabaseUnderstandingSchema,
  type DatabaseUnderstanding,
  type UnderstandingRevision,
  type UnderstandingSessionDTO,
} from "@/src/lib/intelligence/understanding-types";
import {
  provisionNeo4jDatabaseForConnection,
  testCustomNeo4jConnection,
} from "@/src/lib/neo4j";
import { applyRbacSetupForConnection, type RbacSetupInput } from "@/src/actions/rbac";
import { saveScanConnectionRecordAction } from "@/src/actions/understanding";
import { buildGraphForInference } from "@/src/actions/graphBuilder";
import { getOrGenerateBusinessReport } from "@/src/actions/rag";

export type OnboardingStreamEvent =
  | {
      type: "progress";
      step: number;
      totalSteps: number;
      percent: number;
      label: string;
      detail: string;
    }
  | {
      type: "done";
      session?: UnderstandingSessionDTO;
      joinSecret?: string | null;
      steps?: Array<{ step: string; status: "ok" | "skipped" | "warning"; detail: string }>;
    }
  | {
      type: "error";
      error: string;
    };

export type StageScanInputPayload = {
  name: string;
  uri?: string;
  ddl?: string;
  provider?: string;
  dialect?: "postgres" | "mysql" | "snowflake";
  rbac?: RbacSetupInput;
  customNeo4j?: {
    uri: string;
    user: string;
    password: string;
    database?: string;
  } | null;
};

export async function runScanForReviewWithProgress(
  userId: string,
  input: StageScanInputPayload,
  emit: (ev: OnboardingStreamEvent) => void
): Promise<{
  success: boolean;
  session?: UnderstandingSessionDTO;
  joinSecret?: string | null;
  error?: string;
}> {
  try {
    emit({
      type: "progress",
      step: 1,
      totalSteps: 4,
      percent: 15,
      label: "Validating Connection",
      detail: "Checking target dialect, host rules, and workspace access…",
    });

    const isDdlUpload = Boolean(input.ddl?.trim());
    let connectionId = crypto.randomUUID();
    let dialect: "postgres" | "mysql" | "snowflake" = input.dialect ?? "postgres";
    let environment = "schema_only";
    let snapshot;

    if (isDdlUpload) {
      emit({
        type: "progress",
        step: 2,
        totalSteps: 4,
        percent: 38,
        label: "Scanning Schema Metadata",
        detail: "Parsing CREATE TABLE statements, keys & foreign-key references…",
      });
      snapshot = parseSqlDdlToSnapshot(input.ddl!, {
        connectionId,
        databaseName: input.name.trim() || "Uploaded Schema",
        dialect: input.dialect,
      });
      if (snapshot.tables.length === 0) {
        const msg = "No CREATE TABLE statements found in the uploaded SQL.";
        emit({ type: "error", error: msg });
        return { success: false, error: msg };
      }
      dialect = snapshot.dialect;
      const provider = dialect === "postgres" ? "postgresql" : dialect;
      const placeholderUri = `schema-upload://${provider}/${encodeURIComponent(
        (input.name.trim() || "schema").toLowerCase().replace(/\s+/g, "_")
      )}`;

      const savedConn = await saveScanConnectionRecordAction({
        userId,
        name: input.name.trim() || "Uploaded Schema",
        provider,
        environment: "schema_only",
        tableUriPlain: placeholderUri,
        fingerprintSource: snapshot.snapshotHash,
        description: "Pending user review in AI Understanding stage.",
      });
      connectionId = savedConn.connectionId;
    } else {
      const trimmedUri = input.uri?.trim() || "";
      if (!trimmedUri) {
        const msg = "Connection URI is required.";
        emit({ type: "error", error: msg });
        return { success: false, error: msg };
      }

      const detected = detectDialect(trimmedUri);
      if (!detected) {
        const msg = "Unsupported database URI. Use postgresql://, mysql://, or snowflake://.";
        emit({ type: "error", error: msg });
        return { success: false, error: msg };
      }
      const hostCheck = assertAllowedDirectConnectionHost(trimmedUri, "Database");
      if (!hostCheck.allowed) {
        emit({ type: "error", error: hostCheck.error });
        return { success: false, error: hostCheck.error };
      }
      dialect = detected;
      environment = classifyConnectionEnvironment(trimmedUri);
      const provider = input.provider || (dialect === "postgres" ? "postgresql" : dialect);

      let customNeo4j = null;
      if (input.customNeo4j?.uri?.trim()) {
        const neoHostCheck = assertAllowedDirectConnectionHost(
          input.customNeo4j.uri.trim(),
          "Neo4j"
        );
        if (!neoHostCheck.allowed) {
          emit({ type: "error", error: neoHostCheck.error });
          return { success: false, error: neoHostCheck.error };
        }
        const testRes = await testCustomNeo4jConnection({
          uri: input.customNeo4j.uri.trim(),
          user: input.customNeo4j.user?.trim() || "neo4j",
          password: input.customNeo4j.password || "",
          database: input.customNeo4j.database?.trim() || null,
        });
        if (!testRes.success) {
          const msg = `Custom Neo4j connection failed: ${testRes.error}`;
          emit({ type: "error", error: msg });
          return { success: false, error: msg };
        }
        customNeo4j = {
          uri: input.customNeo4j.uri.trim(),
          user: input.customNeo4j.user?.trim() || "neo4j",
          password: input.customNeo4j.password || "",
          database: input.customNeo4j.database?.trim() || null,
        };
      }

      emit({
        type: "progress",
        step: 2,
        totalSteps: 4,
        percent: 34,
        label: "Scanning Schema Metadata",
        detail: "Introspecting tables, columns, indexes & constraints (zero rows read)…",
      });

      const scanRes = await scanDatabase("pending", trimmedUri, {
        includePolymorphic: false,
      });
      if (!scanRes.success) {
        const friendly =
          environment === "local" && /ECONNREFUSED|ETIMEDOUT|ENOTFOUND/i.test(scanRes.error)
            ? `${scanRes.error} — Cloud deployments cannot reach your laptop's localhost/127.0.0.1 directly. Use "Local Bridge" or "Upload .sql" instead.`
            : scanRes.error;
        const msg = redactSecretsFromText(friendly);
        emit({ type: "error", error: msg });
        return { success: false, error: msg };
      }
      snapshot = scanRes.snapshot;

      const savedConn = await saveScanConnectionRecordAction({
        userId,
        name: input.name.trim() || `${provider.toUpperCase()} (${environment})`,
        provider,
        environment,
        tableUriPlain: trimmedUri,
        fingerprintSource: trimmedUri,
        customNeo4j,
      });
      connectionId = savedConn.connectionId;
    }

    let joinSecret: string | null = null;
    if (input.rbac?.enabled) {
      const rbacRes = await applyRbacSetupForConnection(connectionId, userId, input.rbac);
      if (rbacRes.success) joinSecret = rbacRes.joinSecret ?? null;
    }

    emit({
      type: "progress",
      step: 3,
      totalSteps: 4,
      percent: 58,
      label: "Saving Metadata Snapshot",
      detail: `Found ${snapshot.stats.tableCount} tables & ${snapshot.stats.columnCount} columns — persisting structural snapshot…`,
    });

    const persistedSnapshot = { ...snapshot, connectionId };
    await persistCanonicalSnapshot(connectionId, persistedSnapshot);

    emit({
      type: "progress",
      step: 4,
      totalSteps: 4,
      percent: 76,
      label: "AI Understanding Draft",
      detail: "Synthesizing business domain, KPIs, rules & ambiguity checks (metadata only)…",
    });

    // Sub-stage heartbeats inside the open stream while Gemini analyzes large schemas
    const aiPhases = [
      { p: 82, detail: "Mapping business domains & core entity roles…" },
      { p: 88, detail: "Inferring KPI formulas & operational business rules…" },
      { p: 93, detail: "Preparing clarification questions & final draft…" },
    ];
    let aiIdx = 0;
    const heartbeat = setInterval(() => {
      if (aiIdx >= aiPhases.length) return;
      const phase = aiPhases[aiIdx++];
      emit({
        type: "progress",
        step: 4,
        totalSteps: 4,
        percent: phase.p,
        label: "AI Understanding Draft",
        detail: phase.detail,
      });
    }, 1800);

    let aiDraft: DatabaseUnderstanding;
    try {
      aiDraft = await generateAiUnderstandingDraft(persistedSnapshot);
    } finally {
      clearInterval(heartbeat);
    }

    const now = new Date();
    const revisions: UnderstandingRevision[] = [
      {
        at: now.toISOString(),
        section: "overview",
        note: `Initial AI understanding drafted from ${persistedSnapshot.stats.tableCount} tables (${persistedSnapshot.stats.columnCount} columns).`,
      },
    ];

    const [saved] = await db
      .insert(databaseUnderstandings)
      .values({
        id: crypto.randomUUID(),
        connectionId,
        userId,
        status: "draft",
        aiDraft,
        userDraft: aiDraft,
        revisions,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: databaseUnderstandings.connectionId,
        set: {
          status: "draft",
          aiDraft,
          userDraft: aiDraft,
          revisions,
          updatedAt: now,
        },
      })
      .returning();

    const session: UnderstandingSessionDTO = {
      id: saved.id,
      connectionId,
      connectionName: input.name.trim() || snapshot.databaseName || "Database",
      dialect,
      environment,
      status: "draft",
      aiDraft,
      userDraft: aiDraft,
      revisions,
      updatedAt: saved.updatedAt.toISOString(),
      approvedAt: null,
    };

    emit({
      type: "progress",
      step: 4,
      totalSteps: 4,
      percent: 100,
      label: "Ready for Review",
      detail: `Drafted understanding across ${snapshot.stats.tableCount} tables.`,
    });
    emit({ type: "done", session, joinSecret });

    return { success: true, session, joinSecret };
  } catch (err: unknown) {
    const msg = redactSecretsFromText(err instanceof Error ? err.message : String(err));
    emit({ type: "error", error: msg });
    return { success: false, error: msg };
  }
}

export async function runApproveWorkspaceWithProgress(
  connectionId: string,
  finalDraftInput: DatabaseUnderstanding,
  emit: (ev: OnboardingStreamEvent) => void
): Promise<{
  success: boolean;
  steps: Array<{ step: string; status: "ok" | "skipped" | "warning"; detail: string }>;
  error?: string;
}> {
  const steps: Array<{ step: string; status: "ok" | "skipped" | "warning"; detail: string }> = [];
  try {
    emit({
      type: "progress",
      step: 1,
      totalSteps: 4,
      percent: 18,
      label: "Saving Dictionary & Rules",
      detail: "Applying verified descriptions, metrics & business terminology…",
    });

    const resolved = await resolveAuthorizedConnection(connectionId);
    if (!resolved || !resolved.userId) {
      const msg = "Unauthorized or connection not found.";
      emit({ type: "error", error: msg });
      return { success: false, steps, error: msg };
    }

    const draft = DatabaseUnderstandingSchema.parse(finalDraftInput);
    const now = new Date();

    const [existing] = await db
      .select({ id: databaseUnderstandings.id, revisions: databaseUnderstandings.revisions })
      .from(databaseUnderstandings)
      .where(eq(databaseUnderstandings.connectionId, resolved.id))
      .limit(1);

    if (existing) {
      const nextRevisions = [
        ...(Array.isArray(existing.revisions) ? existing.revisions : []).slice(-49),
        {
          at: now.toISOString(),
          section: "approval",
          note: `User approved understanding (${draft.tables.length} tables, ${draft.metrics.filter((m) => m.included).length} metrics, ${draft.rules.length} rules).`,
        },
      ];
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
    }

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

    let appliedTables = 0;
    for (const tbl of draft.tables) {
      const entity = entityByKey.get(tbl.key);
      if (!entity) continue;
      appliedTables++;

      await db
        .update(entities)
        .set({
          businessDescription: tbl.purpose + (tbl.notes ? `\n\nNotes: ${tbl.notes}` : ""),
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
      }

      const relLines = draft.relationships
        .filter((r) => r.sourceTable === tbl.key || r.targetTable === tbl.key)
        .map(
          (r) =>
            `- ${r.sourceTable}.${r.sourceColumn} → ${r.targetTable}.${r.targetColumn}: ${r.meaning}`
        );
      const colLines = tbl.columns.map(
        (c) =>
          `| \`${c.name}\` | \`${c.dataType}\` | ${c.isPrimaryKey ? "PK" : c.isForeignKey ? "FK" : "—"} | ${c.businessMeaning || "—"} |`
      );
      const md = [
        `# ${tbl.key}`,
        `**Domain:** ${tbl.domain} · **Category:** ${tbl.category} · **Status:** ${tbl.verified ? "User Verified" : "Reviewed Draft"}`,
        "",
        tbl.purpose,
        tbl.notes ? `\n**Additional Notes:** ${tbl.notes}` : "",
        "",
        "## Columns",
        "| Column | Type | Key | Business Meaning |",
        "| --- | --- | --- | --- |",
        ...colLines,
        ...(relLines.length > 0 ? ["", "## Relationships", ...relLines] : []),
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
          set: {
            markdownContent: md,
            summary: tbl.purpose.slice(0, 260),
            updatedAt: now,
          },
        });
    }
    steps.push({
      step: "Data Dictionary",
      status: "ok",
      detail: `Applied user-validated descriptions to ${appliedTables} table(s).`,
    });

    // 3. Save approved Metrics into Metric Registry (upsert by normalized name to prevent duplicates)
    const includedMetrics = draft.metrics.filter(
      (m) => m.included && m.name.trim() && m.formulaSql.trim()
    );
    const existingMetrics = await db
      .select({ id: metrics.id, name: metrics.name })
      .from(metrics)
      .where(eq(metrics.connectionId, resolved.id));
    const metricIdByName = new Map(
      existingMetrics.map((m) => [m.name.trim().toLowerCase(), m.id])
    );
    let savedMetricCount = 0;
    for (const m of includedMetrics) {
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
          version: 1,
          createdBy: resolved.userId,
          createdAt: now,
          updatedAt: now,
        });
        metricIdByName.set(normKey, newId);
      }
      savedMetricCount++;
    }
    steps.push({
      step: "Metric Registry",
      status: "ok",
      detail: `Registered ${savedMetricCount} business metric(s).`,
    });

    // 4. Save Business Terminology, Context & Answered Ambiguities into Glossary (upsert by normalized term)
    const existingGlossary = await db
      .select({ id: glossaryTerms.id, term: glossaryTerms.term })
      .from(glossaryTerms)
      .where(eq(glossaryTerms.connectionId, resolved.id));
    const glossaryIdByTerm = new Map(
      existingGlossary.map((g) => [g.term.trim().toLowerCase(), g.id])
    );
    const upsertGlossaryEntry = async (entry: {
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
          createdBy: resolved.userId,
          createdAt: now,
          updatedAt: now,
        });
        glossaryIdByTerm.set(normKey, newId);
      }
    };

    let glossCount = 0;
    const ctx = draft.additionalContext;
    if (ctx.organizationDescription.trim()) {
      await upsertGlossaryEntry({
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
    for (const term of ctx.terminology) {
      if (!term.term.trim() || !term.definition.trim()) continue;
      await upsertGlossaryEntry({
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
    for (const rule of draft.rules) {
      await upsertGlossaryEntry({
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
    for (const amb of draft.ambiguities) {
      if (amb.status === "answered" && amb.answer.trim()) {
        await upsertGlossaryEntry({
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
    steps.push({
      step: "Glossary & Context",
      status: "ok",
      detail: `Saved ${glossCount} context, terminology, rule & clarification entries.`,
    });

    emit({
      type: "progress",
      step: 2,
      totalSteps: 4,
      percent: 42,
      label: "Syncing Knowledge Graph",
      detail: "Building Neo4j entity & relationship lineage graph…",
    });

    if (!resolved.uri.startsWith("schema-upload://")) {
      try {
        await provisionNeo4jDatabaseForConnection(resolved.id).catch(() => undefined);
        const gRes = await buildGraphForInference(resolved.id);
        steps.push({
          step: "Lineage Graph",
          status: gRes.success ? "ok" : "warning",
          detail: gRes.success ? "Neo4j Knowledge Graph synced." : `Skipped: ${gRes.error}`,
        });
      } catch (e: unknown) {
        steps.push({
          step: "Lineage Graph",
          status: "warning",
          detail: `Skipped: ${redactSecretsFromText(e instanceof Error ? e.message : String(e))}`,
        });
      }
    } else {
      steps.push({
        step: "Lineage Graph",
        status: "skipped",
        detail: "Schema-only upload — ER metadata available in Data Dictionary.",
      });
    }

    emit({
      type: "progress",
      step: 3,
      totalSteps: 4,
      percent: 68,
      label: "Running Quality Audit",
      detail: "Scoring schema health, documentation coverage & key integrity…",
    });

    try {
      const rep = await getOrGenerateBusinessReport(resolved.id, resolved.userId);
      steps.push({
        step: "Quality Audit",
        status: rep.success ? "ok" : "warning",
        detail: rep.success
          ? `Health Score: ${rep.data?.healthScore ?? "—"}% (Grade ${rep.data?.grade ?? "—"}).`
          : `Skipped: ${rep.error}`,
      });
    } catch {
      steps.push({ step: "Quality Audit", status: "warning", detail: "Quality audit skipped." });
    }

    emit({
      type: "progress",
      step: 4,
      totalSteps: 4,
      percent: 88,
      label: "Building Hybrid RAG Index",
      detail: "Embedding validated tables & glossary terms into pgvector…",
    });

    try {
      const idx = await indexKnowledgeForConnection(resolved.id);
      steps.push({
        step: "RAG Vector Index",
        status: idx.success ? "ok" : "warning",
        detail: idx.success
          ? `Indexed ${idx.indexedCount ?? 0} validated metadata documents into pgvector.`
          : `Skipped: ${formatSafeDatabaseError(idx.error)}`,
      });
    } catch (e: unknown) {
      steps.push({
        step: "RAG Vector Index",
        status: "warning",
        detail: `Skipped: ${formatSafeDatabaseError(e)}`,
      });
    }

    await invalidateConnectionCache(resolved.userId, resolved.id, resolved.workspaceId);

    steps.push({
      step: "AI Dashboard",
      status: "skipped",
      detail: "Deferred to Stage 2 — configure your dashboard goals next.",
    });

    emit({
      type: "progress",
      step: 4,
      totalSteps: 4,
      percent: 100,
      label: "Workspace Ready",
      detail: "All schema intelligence artifacts generated cleanly.",
    });
    emit({ type: "done", steps });

    return { success: true, steps };
  } catch (err: unknown) {
    const msg = formatSafeDatabaseError(err);
    emit({ type: "error", error: msg });
    return { success: false, steps, error: msg };
  }
}
