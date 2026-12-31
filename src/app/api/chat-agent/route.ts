import { google } from "@ai-sdk/google";
import { convertToModelMessages, stepCountIs, streamText } from "ai";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/src/db";
import { glossaryTerms } from "@/src/db/schema";
import { getPrimaryGeminiModel } from "@/src/lib/intelligence/ai";
import {
  buildChatAgentSystemPrompt,
  createChatAgentTools,
  loadSnapshotForAgent,
} from "@/src/lib/intelligence/chat-agent";
import { assertNoRowLevelData } from "@/src/lib/intelligence/ai";
import { classifyQueryIntent } from "@/src/lib/intelligence/intent-core";
import { redactSecretsFromText } from "@/src/lib/intelligence/privacy-guard";
import { matchGlossaryTerms } from "@/src/lib/intelligence/semantic-core";
import { getCurrentSessionUserId, resolveAuthorizedConnection } from "@/src/lib/security/connections";
import { recordAiUsageEvent } from "@/src/lib/credits/meter";
import { getTableRbacPolicy } from "@/src/lib/security/tableRbac";

function extractLatestUserText(messages: unknown[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i] as Record<string, unknown> | null;
    if (!m || m.role !== "user") continue;
    if (typeof m.content === "string") return m.content;
    if (Array.isArray(m.parts)) {
      const textPart = m.parts.find(
        (p) => p && typeof p === "object" && (p as { type?: string }).type === "text"
      ) as { text?: string } | undefined;
      if (textPart?.text) return textPart.text;
    }
  }
  return "";
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const { messages, connectionId, contextTables } = body ?? {};

    if (!connectionId || typeof connectionId !== "string") {
      return NextResponse.json({ error: "connectionId is required." }, { status: 400 });
    }

    if (!Array.isArray(messages)) {
      return NextResponse.json({ error: "messages array is required." }, { status: 400 });
    }

    const resolved = await resolveAuthorizedConnection(connectionId);
    if (!resolved) {
      return NextResponse.json(
        { error: "Unauthorized or database connection not found." },
        { status: 403 }
      );
    }

    // Reuse existing GEMINI_API_KEY env var seamlessly with @ai-sdk/google
    if (process.env.GEMINI_API_KEY && !process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
      process.env.GOOGLE_GENERATIVE_AI_API_KEY = process.env.GEMINI_API_KEY;
    }

    const policy = await getTableRbacPolicy(resolved.id, resolved.userId, resolved);
    const latestQuery = extractLatestUserText(messages);
    const intent = classifyQueryIntent(latestQuery);

    // Resolve matching Business Glossary terms & approved formulas (metadata-only!)
    let glossaryContext = "";
    if (!resolved.isDemo && latestQuery) {
      try {
        const dbTerms = await db
          .select()
          .from(glossaryTerms)
          .where(eq(glossaryTerms.connectionId, resolved.id));
        const accessibleTerms = policy.restricted
          ? dbTerms.filter((t) => {
              const rels = Array.isArray(t.relatedTables) ? t.relatedTables : [];
              return rels.length === 0 || rels.some((tbl) => policy.canAccessTable(tbl));
            })
          : dbTerms;
        const matched = matchGlossaryTerms(
          latestQuery,
          accessibleTerms.map((t) => ({
            id: t.id,
            term: t.term,
            definition: t.definition,
            synonyms: Array.isArray(t.synonyms) ? t.synonyms : [],
            relatedTables: Array.isArray(t.relatedTables) ? t.relatedTables : [],
            formula: t.formula ?? null,
            status: t.status,
          }))
        );
        if (matched.length > 0) {
          glossaryContext = `\n\nMATCHED BUSINESS GLOSSARY DEFINITIONS (authoritative — do not silently conflate distinct terms):\n${matched
            .slice(0, 6)
            .map(
              (m) =>
                `- **${m.term.term}** (matched "${m.matchedOn}"): ${m.term.definition}${
                  m.term.formula ? ` | Formula: \`${m.term.formula}\`` : ""
                }${
                  m.term.relatedTables?.length
                    ? ` | Tables: ${m.term.relatedTables.join(", ")}`
                    : ""
                }`
            )
            .join("\n")}`;
        }
      } catch {
        // Non-fatal; proceed without glossary augmentation
      }
    }

    // Resolve pinned user-selected tables as focused metadata-only context
    let pinnedTablesContext = "";
    const selectedList = Array.isArray(contextTables)
      ? contextTables.filter((t): t is string => typeof t === "string" && t.trim().length > 0).slice(0, 20)
      : [];

    if (selectedList.length > 0) {
      try {
        const snapshot = await loadSnapshotForAgent(resolved);
        if (snapshot) {
          const pinnedBlocks: string[] = [];
          for (const rawTarget of selectedList) {
            const cleaned = rawTarget.trim().toLowerCase();
            const matched = snapshot.tables.find(
              (t) =>
                `${t.schema}.${t.name}`.toLowerCase() === cleaned ||
                t.name.toLowerCase() === cleaned
            );
            if (!matched) continue;
            if (policy.restricted && !policy.canAccessTable(matched.name, matched.schema)) {
              continue;
            }
            const outgoing = snapshot.relationships.filter(
              (r) =>
                r.sourceSchema === matched.schema &&
                r.sourceTable === matched.name &&
                (!policy.restricted || policy.canAccessTable(r.targetTable, r.targetSchema))
            );
            const incoming = snapshot.relationships.filter(
              (r) =>
                r.targetSchema === matched.schema &&
                r.targetTable === matched.name &&
                (!policy.restricted || policy.canAccessTable(r.sourceTable, r.sourceSchema))
            );
            const tableMeta = {
              table: `${matched.schema}.${matched.name}`,
              type: matched.type,
              estimatedRowCount: matched.rowCount,
              description: matched.businessDescription ?? matched.comment ?? null,
              technicalPurpose: matched.technicalPurpose ?? null,
              columns: matched.columns.map((c) => ({
                name: c.name,
                dataType: c.dataType,
                nullable: c.nullable,
                pk: c.isPrimaryKey,
                fk: c.isForeignKey && c.references ? `${c.references.schema}.${c.references.table}.${c.references.column}` : null,
                description: c.businessDescription ?? c.comment ?? null,
              })),
              outgoingRelationships: outgoing.map(
                (r) => `${r.sourceColumn} -> ${r.targetSchema}.${r.targetTable}.${r.targetColumn} (${r.relationType})`
              ),
              incomingRelationships: incoming.map(
                (r) => `${r.sourceSchema}.${r.sourceTable}.${r.sourceColumn} -> ${r.targetColumn} (${r.relationType})`
              ),
            };
            assertNoRowLevelData(tableMeta);
            pinnedBlocks.push(JSON.stringify(tableMeta));
          }
          if (pinnedBlocks.length > 0) {
            pinnedTablesContext = `\n\nPINNED USER-SELECTED TABLE CONTEXT (the user explicitly attached these tables to their prompt — prioritize and focus on them; metadata only, zero raw rows):\n${pinnedBlocks.join("\n")}`;
          }
        }
      } catch {
        // Non-fatal; proceed without pinned table expansion
      }
    }

    const rbacGuidance = policy.restricted
      ? `\n\nSTRICT TABLE RBAC POLICY: This user ONLY has access to the following tables: ${
          policy.allowedTables.length > 0 ? policy.allowedTables.join(", ") : "NONE"
        }. You MUST NEVER reveal schemas, columns, relationships, or generate SQL for any table outside this list. If the user asks about any other table or topic requiring restricted tables, refuse politely stating they don't have RBAC access to those tables.`
      : "";

    const routingGuidance = `\n\nDETECTED QUERY INTENT: \`${intent.intent}\` (confidence: ${Math.round(
      intent.confidence * 100
    )}%). Prefer these tools first to minimize unnecessary calls: ${intent.recommendedTools.join(", ")}.${rbacGuidance}${glossaryContext}${pinnedTablesContext}`;

    const chatStartedAt = Date.now();
    const billingUserId = await getCurrentSessionUserId();
    const chatModel = getPrimaryGeminiModel();

    const result = streamText({
      model: google(chatModel),
      system: buildChatAgentSystemPrompt(resolved) + routingGuidance,
      messages: await convertToModelMessages(messages),
      tools: createChatAgentTools(resolved, policy),
      stopWhen: stepCountIs(8),
      temperature: 0.2,
      onFinish: async ({ usage }) => {
        if (!billingUserId) return;
        const inputTokens = usage?.inputTokens ?? 0;
        const outputTokens = usage?.outputTokens ?? 0;
        await recordAiUsageEvent({
          userId: billingUserId,
          connectionId: resolved.id,
          operationType: "ai_schema_chat",
          provider: "gemini",
          model: chatModel,
          inputTokens,
          outputTokens,
          latencyMs: Date.now() - chatStartedAt,
          status: "success",
        });
      },
    });

    return result.toUIMessageStreamResponse();
  } catch (error: unknown) {
    const message = redactSecretsFromText(
      error instanceof Error ? error.message : String(error)
    );
    console.error("[Chat Agent API] Error:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
