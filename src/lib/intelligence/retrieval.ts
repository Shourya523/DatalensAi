import { Mixedbread } from "@mixedbread/sdk";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/src/db";
import {
  glossaryTerms,
  knowledgeEmbeddings,
  qualityFindings,
  schemaKnowledge,
} from "@/src/db/schema";
import { loadStoredSnapshot } from "./persistence";
import { assertNoRowLevelData } from "./ai";
import { formatSafeDatabaseError, redactSecretsFromText } from "./privacy-guard";
import {
  buildKnowledgeDocuments,
  chunkArray,
  computeBm25Scores,
  deduplicateKnowledgeDocuments,
  expandRelatedTables,
  reciprocalRankFusion,
  type KnowledgeDocument,
  type KnowledgeLevel,
} from "./retrieval-core";
import { tableKey } from "./types";
import type { TableRbacPolicy } from "@/src/lib/security/tableRbac";

const EMBEDDING_DIMENSIONS = 1024;
const EMBEDDING_MODEL = "mixedbread-ai/mxbai-embed-large-v1";
export const KNOWLEDGE_INSERT_CHUNK_SIZE = 10;

function getMixedbreadClient(): Mixedbread {
  const apiKey = process.env.MIXEDBREAD_API_KEY;
  if (!apiKey) {
    throw new Error("MIXEDBREAD_API_KEY is not configured.");
  }
  return new Mixedbread({ apiKey });
}

function assertValidEmbeddingVector(vec: number[]): void {
  if (!Array.isArray(vec) || vec.length !== EMBEDDING_DIMENSIONS) {
    throw new Error(
      `Expected ${EMBEDDING_DIMENSIONS}-dim embedding vector, got ${vec?.length ?? 0}.`
    );
  }
  for (let i = 0; i < vec.length; i++) {
    if (!Number.isFinite(vec[i])) {
      throw new Error("Embedding vector contains non-finite value.");
    }
  }
}

function toPgVectorLiteral(vec: number[]): string {
  assertValidEmbeddingVector(vec);
  return `[${vec.join(",")}]`;
}

async function embedBatch(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];
  const scrubbedTexts = texts.map((t) => redactSecretsFromText(t));
  assertNoRowLevelData({ embeddingsInputCount: scrubbedTexts.length });
  const mxbai = getMixedbreadClient();
  const batchSize = 32;
  const vectors: number[][] = [];

  for (let i = 0; i < scrubbedTexts.length; i += batchSize) {
    const slice = scrubbedTexts.slice(i, i + batchSize);
    const res = await mxbai.embeddings.create({
      model: EMBEDDING_MODEL,
      input: slice,
      normalized: true,
    });
    for (const item of res.data) {
      vectors.push(item.embedding as number[]);
    }
  }
  return vectors;
}

async function loadConnectionAuxiliaryData(connectionId: string) {
  const [findings, glossary] = await Promise.all([
    db
      .select()
      .from(qualityFindings)
      .where(eq(qualityFindings.connectionId, connectionId))
      .catch(() => []),
    db
      .select()
      .from(glossaryTerms)
      .where(eq(glossaryTerms.connectionId, connectionId))
      .catch(() => []),
  ]);

  return {
    findings: findings.map((f) => ({
      ruleCode: f.ruleCode,
      severity: f.severity,
      schemaName: f.schemaName,
      tableName: f.tableName,
      columnName: f.columnName,
      title: f.title,
      remediation: f.remediation,
    })),
    glossary: glossary.map((g) => ({
      term: g.term,
      definition: g.definition,
      relatedTables: Array.isArray(g.relatedTables) ? g.relatedTables : [],
      provenance: g.provenance as "user_confirmed" | "ai_inferred" | "verified_db" | "unknown",
    })),
  };
}

/**
 * Indexes ALL 7 metadata-only knowledge levels for a connection directly into
 * Postgres `knowledge_embeddings` (pgvector `vector(1024)` + HNSW cosine index).
 * Zero row-level data is ever embedded.
 */
export async function indexKnowledgeForConnection(connectionId: string) {
  const snapshot = await loadStoredSnapshot(connectionId);
  if (!snapshot || snapshot.tables.length === 0) {
    return { success: false, error: "No canonical metadata found. Sync tables first." };
  }

  const aux = await loadConnectionAuxiliaryData(connectionId);
  const docs = deduplicateKnowledgeDocuments(
    buildKnowledgeDocuments(snapshot, aux.findings, aux.glossary)
  );
  const vectors = await embedBatch(docs.map((d) => d.content));
  for (const vec of vectors) {
    assertValidEmbeddingVector(vec);
  }
  const now = new Date();

  // Remove stale vectors for this connection so dropped tables/columns never linger
  await db
    .delete(knowledgeEmbeddings)
    .where(eq(knowledgeEmbeddings.connectionId, connectionId));

  // Upsert in small chunks so Neon HTTP requests stay compact and concurrent runs stay idempotent
  const entries = docs.map((d, idx) => ({
    connectionId,
    docId: d.id,
    level: d.level,
    schemaName: d.schemaName ?? null,
    tableName: d.tableName ?? null,
    columnName: d.columnName ?? null,
    provenance: d.provenance,
    content: d.content,
    embedding: vectors[idx],
    updatedAt: now,
  }));

  for (const chunk of chunkArray(entries, KNOWLEDGE_INSERT_CHUNK_SIZE)) {
    await db
      .insert(knowledgeEmbeddings)
      .values(chunk)
      .onConflictDoUpdate({
        target: [knowledgeEmbeddings.connectionId, knowledgeEmbeddings.docId],
        set: {
          level: sql`excluded.level`,
          schemaName: sql`excluded.schema_name`,
          tableName: sql`excluded.table_name`,
          columnName: sql`excluded.column_name`,
          provenance: sql`excluded.provenance`,
          content: sql`excluded.content`,
          embedding: sql`excluded.embedding`,
          updatedAt: now,
        },
      });
  }

  // Record embedding marker on schema_knowledge rows for UI status compatibility
  await db
    .update(schemaKnowledge)
    .set({ embeddingId: `pgvector:${snapshot.snapshotHash.slice(0, 12)}` })
    .where(eq(schemaKnowledge.connectionId, connectionId))
    .catch(() => {});

  return {
    success: true,
    indexedCount: docs.length,
    levels: docs.reduce<Record<string, number>>((acc, d) => {
      acc[d.level] = (acc[d.level] ?? 0) + 1;
      return acc;
    }, {}),
  };
}

/**
 * Incrementally re-indexes a single table (and its columns/relationships) in pgvector
 * after a user edits or approves documentation.
 */
export async function reindexTableKnowledge(
  connectionId: string,
  schemaName: string,
  tableName: string
): Promise<void> {
  try {
    const snapshot = await loadStoredSnapshot(connectionId);
    if (!snapshot) return;
    const allDocs = buildKnowledgeDocuments(snapshot);
    const affectedDocs = deduplicateKnowledgeDocuments(
      allDocs.filter(
        (d) =>
          (d.schemaName === schemaName && d.tableName === tableName) ||
          d.id === `table:${tableKey(schemaName, tableName)}`
      )
    );
    if (affectedDocs.length === 0) return;

    const vectors = await embedBatch(affectedDocs.map((d) => d.content));
    for (const vec of vectors) {
      assertValidEmbeddingVector(vec);
    }
    const docIds = affectedDocs.map((d) => d.id);
    const now = new Date();

    await db
      .delete(knowledgeEmbeddings)
      .where(
        and(
          eq(knowledgeEmbeddings.connectionId, connectionId),
          inArray(knowledgeEmbeddings.docId, docIds)
        )
      );

    const entries = affectedDocs.map((d, idx) => ({
      connectionId,
      docId: d.id,
      level: d.level,
      schemaName: d.schemaName ?? null,
      tableName: d.tableName ?? null,
      columnName: d.columnName ?? null,
      provenance: d.provenance,
      content: d.content,
      embedding: vectors[idx],
      updatedAt: now,
    }));

    for (const chunk of chunkArray(entries, KNOWLEDGE_INSERT_CHUNK_SIZE)) {
      await db
        .insert(knowledgeEmbeddings)
        .values(chunk)
        .onConflictDoUpdate({
          target: [knowledgeEmbeddings.connectionId, knowledgeEmbeddings.docId],
          set: {
            level: sql`excluded.level`,
            schemaName: sql`excluded.schema_name`,
            tableName: sql`excluded.table_name`,
            columnName: sql`excluded.column_name`,
            provenance: sql`excluded.provenance`,
            content: sql`excluded.content`,
            embedding: sql`excluded.embedding`,
            updatedAt: now,
          },
        });
    }
  } catch (err) {
    console.warn(
      "[Hybrid RAG / pgvector] Incremental table re-index skipped:",
      formatSafeDatabaseError(err)
    );
  }
}

export type HybridRetrievalOptions = {
  topK?: number;
  levels?: KnowledgeLevel[];
  expandHops?: number;
  policy?: TableRbacPolicy;
};

export type HybridRetrievalResult = {
  documents: KnowledgeDocument[];
  relevantTables: string[];
  relationshipContext: string;
  usedVector: boolean;
  usedBm25: boolean;
  contextString: string;
};

/**
 * Hybrid context retrieval backed by Postgres pgvector (no external vector DB needed):
 * 1. pgvector HNSW cosine similarity search on `knowledge_embeddings`
 * 2. BM25 keyword search over canonical snapshot metadata (works even without embeddings)
 * 3. Reciprocal Rank Fusion (RRF) merging both rankings
 * 4. Relationship-aware 1-hop expansion using canonical FK edges
 *
 * Strictly metadata-only: zero row-level data is ever returned or sent to AI.
 */
export async function retrieveDatabaseContext(
  query: string,
  connectionId: string,
  options: HybridRetrievalOptions = {}
): Promise<HybridRetrievalResult> {
  const topK = options.topK ?? 12;
  const expandHops = options.expandHops ?? 1;
  const policy = options.policy;

  const rawSnapshot = await loadStoredSnapshot(connectionId);
  const rawAux = await loadConnectionAuxiliaryData(connectionId);

  const snapshot =
    rawSnapshot && policy?.restricted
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

  const aux = policy?.restricted
    ? {
        findings: rawAux.findings.filter(
          (f) => !f.tableName || policy.canAccessTable(f.tableName, f.schemaName)
        ),
        glossary: rawAux.glossary.filter(
          (g) =>
            g.relatedTables.length === 0 ||
            g.relatedTables.some((t) => policy.canAccessTable(t))
        ),
      }
    : rawAux;

  const builtDocs = snapshot ? buildKnowledgeDocuments(snapshot, aux.findings, aux.glossary) : [];
  const allDocs = policy?.restricted
    ? builtDocs.filter(
        (d) =>
          d.level !== "database" &&
          (!d.tableName || policy.canAccessTable(d.tableName, d.schemaName))
      )
    : builtDocs;
  const docById = new Map(allDocs.map((d) => [d.id, d]));

  // 1. BM25 keyword ranking (fast, deterministic, always available)
  const scopedDocs =
    options.levels && options.levels.length > 0
      ? allDocs.filter((d) => options.levels!.includes(d.level))
      : allDocs;
  const bm25Ranked = computeBm25Scores(query, scopedDocs).slice(0, topK * 2);

  // 2. pgvector cosine similarity ranking (best-effort)
  let vectorRanked: Array<{ id: string; weight: number }> = [];
  let usedVector = false;

  if (process.env.MIXEDBREAD_API_KEY) {
    try {
      const [queryVec] = await embedBatch([query]);
      const vectorLiteral = toPgVectorLiteral(queryVec);
      const limit = topK * 2;

      const levelCondition =
        options.levels && options.levels.length > 0
          ? sql`AND level = ANY(${options.levels})`
          : sql``;

      const rows = await db.execute(sql`
        SELECT
          doc_id,
          level,
          schema_name,
          table_name,
          column_name,
          provenance,
          content,
          1 - (embedding <=> ${vectorLiteral}::vector) AS similarity
        FROM knowledge_embeddings
        WHERE connection_id = ${connectionId}
          ${levelCondition}
        ORDER BY embedding <=> ${vectorLiteral}::vector ASC
        LIMIT ${limit}
      `);

      const rowList = (rows.rows ?? []) as Array<{
        doc_id: string;
        level: KnowledgeLevel;
        schema_name: string | null;
        table_name: string | null;
        column_name: string | null;
        provenance: KnowledgeDocument["provenance"];
        content: string;
        similarity: number;
      }>;

      usedVector = rowList.length > 0;
      const accessibleRows = policy?.restricted
        ? rowList.filter(
            (row) =>
              row.level !== "database" &&
              (!row.table_name || policy.canAccessTable(row.table_name, row.schema_name))
          )
        : rowList;

      vectorRanked = accessibleRows.map((row) => {
        const id = row.doc_id;
        if (!docById.has(id) && row.content) {
          docById.set(id, {
            id,
            connectionId,
            level: row.level ?? "table",
            schemaName: row.schema_name ?? undefined,
            tableName: row.table_name ?? undefined,
            columnName: row.column_name ?? undefined,
            provenance: row.provenance ?? "verified_db",
            content: row.content,
            metadata: {},
          });
        }
        return { id, weight: 1.2 };
      });
    } catch {
      // Gracefully fall back to BM25 + canonical FK graph
    }
  }

  // 3. Reciprocal Rank Fusion
  const fused = reciprocalRankFusion([
    vectorRanked,
    bm25Ranked.map((r) => ({ id: r.doc.id, weight: 1.0 })),
  ]);

  let rankedDocs = Array.from(fused.entries())
    .sort(([, a], [, b]) => b - a)
    .map(([id]) => docById.get(id))
    .filter((d): d is KnowledgeDocument => Boolean(d))
    .slice(0, topK);

  const dbSummaryDoc = docById.get(`db:${connectionId}`);
  if (!policy?.restricted && dbSummaryDoc && !rankedDocs.some((d) => d.level === "database")) {
    rankedDocs = [dbSummaryDoc, ...rankedDocs.slice(0, Math.max(1, topK - 1))];
  }

  // 4. Relationship-aware 1-hop expansion
  const seedTables = Array.from(
    new Set(rankedDocs.map((d) => d.tableName).filter((t): t is string => Boolean(t)))
  );
  const relationships = snapshot?.relationships ?? [];
  const expandedTables =
    seedTables.length > 0 && expandHops > 0
      ? expandRelatedTables(seedTables, relationships, expandHops)
      : seedTables;

  const relevantLower = new Set(expandedTables.map((t) => t.toLowerCase()));
  const relLines = relationships
    .filter(
      (r) =>
        relevantLower.has(r.sourceTable.toLowerCase()) ||
        relevantLower.has(r.targetTable.toLowerCase())
    )
    .map(
      (r) =>
        `- ${r.sourceSchema}.${r.sourceTable}.${r.sourceColumn} -> ${r.targetSchema}.${r.targetTable}.${r.targetColumn} (${r.relationType})`
    );
  const relationshipContext = [...new Set(relLines)].join("\n");

  const contextParts: string[] = [];
  if (rankedDocs.length > 0) {
    contextParts.push(
      "RETRIEVED DATABASE KNOWLEDGE (metadata only — zero raw rows):\n" +
        rankedDocs
          .map((d) => `[${d.level.toUpperCase()} | ${d.provenance}]\n${d.content}`)
          .join("\n\n---\n\n")
    );
  }
  if (relationshipContext) {
    contextParts.push("RELATIONSHIP GRAPH CONTEXT:\n" + relationshipContext);
  }

  return {
    documents: rankedDocs,
    relevantTables: expandedTables,
    relationshipContext,
    usedVector,
    usedBm25: bm25Ranked.length > 0,
    contextString: contextParts.join("\n\n"),
  };
}
