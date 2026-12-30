"use server";

import Groq from "groq-sdk";
import { db } from "../db";
import { schemaKnowledge, schemaDocImages } from "../db/schema";
import { eq, and, inArray, asc } from "drizzle-orm";
import { getEntitySchemaContext } from "./graphQueries";
import { resolveAuthorizedConnection } from "@/src/lib/security/connections";
import { getTableRbacPolicy } from "@/src/lib/security/tableRbac";
import {
  indexKnowledgeForConnection,
  retrieveDatabaseContext,
} from "@/src/lib/intelligence/retrieval";
import { formatSafeDatabaseError } from "@/src/lib/intelligence/privacy-guard";

const groq = new Groq({ apiKey: process.env.GROQ_API_KEY! });

export async function checkEmbeddingStatus(connectionId: string) {
  try {
    const resolved = await resolveAuthorizedConnection(connectionId);
    if (!resolved) return { embedded: false, total: 0, embeddedCount: 0 };

    const records = await db
      .select({ embeddingId: schemaKnowledge.embeddingId })
      .from(schemaKnowledge)
      .where(eq(schemaKnowledge.connectionId, resolved.id));

    if (records.length === 0) return { embedded: false, total: 0, embeddedCount: 0 };

    let embeddedCount = 0;
    records.forEach((r) => {
      if (r.embeddingId) embeddedCount++;
    });

    return {
      embedded: embeddedCount === records.length && records.length > 0,
      total: records.length,
      embeddedCount,
    };
  } catch (e) {
    console.error("Failed to check embedding status:", e);
    return { embedded: false, total: 0, embeddedCount: 0 };
  }
}

export async function embedDocumentationData(connectionId: string) {
  if (!connectionId) return { success: false, error: "Connection ID required." };

  try {
    const resolved = await resolveAuthorizedConnection(connectionId);
    if (!resolved) {
      return { success: false, error: "Unauthorized or connection not found." };
    }

    const result = await indexKnowledgeForConnection(resolved.id);
    if (!result.success) {
      return { success: false, error: result.error || "Indexing failed." };
    }

    return {
      success: true,
      message: `Indexed ${result.indexedCount} metadata-only knowledge documents across all levels.`,
    };
  } catch (error: unknown) {
    const message = formatSafeDatabaseError(error);
    console.error("Documentation embedding failed:", message);
    return { success: false, error: message };
  }
}

export async function chatWithSchema(
  query: string,
  connectionId: string,
  history: Array<{ role: string; content: string }> = [],
  returnContext: boolean = false
) {
  try {
    const resolved = await resolveAuthorizedConnection(connectionId);
    if (!resolved) {
      return { success: false, error: "Unauthorized or connection not found." };
    }

    const policy = await getTableRbacPolicy(resolved.id, undefined, resolved);

    // Hybrid RAG: pgvector cosine + BM25 keyword + RRF + 1-hop relationship expansion
    // STRICTLY metadata-only — zero row-level values ever retrieved or sent to AI.
    const retrieval = await retrieveDatabaseContext(query, resolved.id, {
      topK: 12,
      expandHops: 1,
      policy,
    });

    if (!retrieval.contextString) {
      return {
        success: false,
        error: policy.restricted
          ? "Access restricted: No schema metadata is available for your assigned RBAC tables."
          : "No schema metadata indexed yet for this connection. Click 'SYNC ALL' first.",
      };
    }

    const rbacRule = policy.restricted
      ? `\n6. TABLE RBAC SCOPE: You ONLY have access to these tables: ${
          policy.allowedTables.length > 0 ? policy.allowedTables.join(", ") : "NONE"
        }. If asked about any other table, clearly state the user lacks RBAC access to it.`
      : "";

    const systemPrompt = `You are DataLens AI, a trustworthy database intelligence assistant.

STRICT GROUNDING & PRIVACY RULES:
1. Answer using ONLY the retrieved schema metadata below. You have ZERO access to row-level data.
2. Reference exact schema, table, and column names.
3. Explicitly distinguish verified database facts (keys, types, constraints, foreign keys) from AI-inferred descriptions or user-confirmed definitions.
4. NEVER invent tables, columns, relationships, or sample row values. If the context does not contain enough information, state that clearly.
5. Keep answers structured, concise, and helpful for follow-up questions.${rbacRule}

${retrieval.contextString}`;

    // Preserve bounded conversation history for natural follow-up questions
    const safeHistory = (Array.isArray(history) ? history : [])
      .slice(-8)
      .filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
      .map((m) => ({
        role: m.role as "user" | "assistant",
        content: m.content.slice(0, 2000),
      }));

    const messages: Array<{ role: "system" | "user" | "assistant"; content: string }> = [
      { role: "system", content: systemPrompt },
      ...safeHistory,
      { role: "user", content: query },
    ];

    const chatCompletion = await groq.chat.completions.create({
      messages,
      model: "openai/gpt-oss-20b",
      temperature: 0.2,
      max_tokens: 1500,
    });

    const answer = chatCompletion.choices[0]?.message?.content || "No response generated.";

    const discoveredEntities = retrieval.relevantTables;
    const { answer: finalAnswer, citations } = await buildFinalChatResponse(
      answer,
      resolved.id,
      discoveredEntities
    );

    return {
      success: true,
      answer: finalAnswer,
      citations,
      retrievalMeta: {
        usedVector: retrieval.usedVector,
        usedBm25: retrieval.usedBm25,
        relevantTables: retrieval.relevantTables,
      },
      context: returnContext ? retrieval.documents.map((d) => d.content) : undefined,
    };
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("Chat Action Error:", e);
    return { success: false, error: message };
  }
}

async function fetchEntityImages(connectionId: string, entities: string[]) {
  if (!entities || entities.length === 0) return [];
  try {
    const uniqueEntities = Array.from(new Set(entities));
    const images = await db
      .select()
      .from(schemaDocImages)
      .where(
        and(
          eq(schemaDocImages.connectionId, connectionId),
          inArray(schemaDocImages.entityName, uniqueEntities)
        )
      )
      .orderBy(asc(schemaDocImages.pageNumber));

    const groupedImages = images.reduce((acc: Record<string, string[]>, img) => {
      if (!acc[img.entityName]) acc[img.entityName] = [];
      acc[img.entityName].push(img.imagePath);
      return acc;
    }, {});

    return Object.keys(groupedImages).map((entity) => ({
      entity,
      images: groupedImages[entity],
    }));
  } catch {
    return [];
  }
}

function injectCitations(
  answer: string,
  imageReferences: { entity: string; images: string[]; schema?: any }[]
) {
  let finalAnswer = answer;
  const citations: any[] = [];
  let marker = 1;

  for (const ref of imageReferences) {
    if (citations.length >= 8) break;
    if (ref.images.length === 0 && !ref.schema) continue;

    const regex = new RegExp(`\\b(${ref.entity.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})\\b`, "i");
    const match = finalAnswer.match(regex);

    if (match && match.index !== undefined) {
      const injectionPoint = match.index + match[0].length;
      finalAnswer =
        finalAnswer.substring(0, injectionPoint) +
        ` [${marker}]` +
        finalAnswer.substring(injectionPoint);
    } else {
      finalAnswer += finalAnswer.endsWith("\n")
        ? `\n[${marker}] ${ref.entity} reference`
        : `\n\n[${marker}] ${ref.entity} reference`;
    }

    const pks =
      ref.schema?.columns?.filter((c: any) => c.isPrimaryKey).map((c: any) => c.name) || [];
    const fks =
      ref.schema?.columns
        ?.filter((c: any) => c.isForeignKey)
        .map((c: any) => ({
          column: c.name,
          references: c.references,
        })) || [];

    citations.push({
      marker,
      entity: ref.entity,
      images: ref.images,
      pks,
      fks,
    });
    marker++;
  }

  return { answer: finalAnswer, citations };
}

async function buildFinalChatResponse(
  answer: string,
  connectionId: string,
  discoveredEntities: string[]
) {
  const sortedEntities = Array.from(new Set(discoveredEntities)).slice(0, 8);

  const [imageReferences, schemaContexts] = await Promise.all([
    fetchEntityImages(connectionId, sortedEntities),
    Promise.all(
      sortedEntities.map((entity) =>
        getEntitySchemaContext(entity, connectionId).catch(() => ({
          tableName: entity,
          columns: [],
        }))
      )
    ),
  ]);

  const unifiedReferences = sortedEntities.map((entity) => ({
    entity,
    images: imageReferences.find((r) => r.entity === entity)?.images || [],
    schema: schemaContexts.find((s) => s.tableName === entity),
  }));

  return injectCitations(answer, unifiedReferences);
}
