"use server";

import { GoogleGenerativeAI } from "@google/generative-ai";
import { and, eq } from "drizzle-orm";
import { db } from "../db";
import { qualityFindings, schemaKnowledge } from "../db/schema";
import {
  DEMO_CONNECTION_ID,
  getCurrentSessionUserId,
  resolveAuthorizedConnection,
} from "@/src/lib/security/connections";
import { assertNoRowLevelData, getPrimaryGeminiModel } from "@/src/lib/intelligence/ai";
import {
  formatSafeDatabaseError,
  redactSecretsFromText,
} from "@/src/lib/intelligence/privacy-guard";
import { generateDictionaryForConnection } from "@/src/lib/intelligence/dictionary";
import { loadStoredSnapshot } from "@/src/lib/intelligence/persistence";
import { analyzeSchemaQuality } from "@/src/lib/intelligence/quality-core";
import {
  indexKnowledgeForConnection,
  retrieveDatabaseContext,
} from "@/src/lib/intelligence/retrieval";
import { validateSqlAgainstSnapshot } from "@/src/lib/intelligence/sql-validator";
import { getTableRbacPolicy, validateSqlTableAccess } from "@/src/lib/security/tableRbac";

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY!);

export async function syncAIDocumentation(connectionId: string) {
  if (!connectionId) return { success: false, error: "Connection ID required." };

  try {
    const resolved = await resolveAuthorizedConnection(connectionId);
    if (!resolved) {
      return { success: false, error: "Unauthorized or connection not found." };
    }
    if (resolved.isDemo) {
      return { success: false, error: "AI sync requires a saved database connection." };
    }

    // 1. Metadata-only AI Data Dictionary generation (preserves user-approved docs, zero raw rows)
    const dictSummary = await generateDictionaryForConnection(resolved.id);
    if (!dictSummary.success) {
      return { success: false, error: dictSummary.error || "Dictionary generation failed." };
    }

    // 2. Deterministic quality findings + executive summary refresh
    try {
      await getOrGenerateBusinessReport(resolved.id, resolved.userId ?? "");
    } catch (e) {
      console.error("[RAG Backend] Business report refresh skipped:", e);
    }

    // 3. Unified multi-level semantic indexing (metadata only)
    try {
      await indexKnowledgeForConnection(resolved.id);
    } catch (err) {
      console.error("[RAG Backend] Unified pgvector indexing failed:", err);
    }

    return {
      success: true,
      message: `Documented ${dictSummary.generatedCount} table(s), skipped ${dictSummary.skippedCount} unchanged, preserved ${dictSummary.preservedApprovedCount} approved.`,
    };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("Documentation generation failed:", error);
    return { success: false, error: message };
  }
}

export async function indexRemoteDatabase(connectionId: string, _connectionString?: string) {
  try {
    const resolved = await resolveAuthorizedConnection(connectionId);
    if (!resolved) {
      return { success: false, error: "Unauthorized or connection not found." };
    }
    const res = await indexKnowledgeForConnection(resolved.id);
    if (!res.success) return { success: false, error: res.error };
    return {
      success: true,
      message: `Indexed ${res.indexedCount} metadata-only documents into the unified knowledge store.`,
    };
  } catch (error: unknown) {
    const message = formatSafeDatabaseError(error);
    console.error("pgvector Indexing Error:", message);
    return { success: false, error: message };
  }
}

export async function getRelevantTables(userQuery: string, connectionId: string) {
  try {
    const resolved = await resolveAuthorizedConnection(connectionId);
    if (!resolved) {
      return { success: false, error: "Unauthorized or connection not found." };
    }
    const policy = await getTableRbacPolicy(resolved.id, undefined, resolved);
    const retrieval = await retrieveDatabaseContext(userQuery, resolved.id, {
      topK: 10,
      expandHops: 1,
      policy,
    });
    return {
      success: true,
      data: retrieval.documents.map((d) => ({
        level: d.level,
        table_name: d.tableName,
        content: d.content,
        provenance: d.provenance,
      })),
      relevantTables: retrieval.relevantTables,
      relationshipContext: retrieval.relationshipContext,
      contextString: retrieval.contextString,
    };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return { success: false, error: message };
  }
}

function extractSqlFromResponse(text: string): string {
  const codeBlockMatch = text.match(/```(?:sql|postgresql|postgres|mysql|snowflake)?\s*([\s\S]*?)```/i);
  if (codeBlockMatch) return codeBlockMatch[1].trim();
  const selectMatch = text.match(/((?:WITH|SELECT)[\s\S]+)/i);
  return selectMatch ? selectMatch[1].trim() : text.trim();
}

export async function textToSqlAction(userQuestion: string, connectionId: string) {
  try {
    const resolved = await resolveAuthorizedConnection(connectionId);
    if (!resolved) {
      return { success: false, error: "Unauthorized or connection not found." };
    }

    const policy = await getTableRbacPolicy(resolved.id, undefined, resolved);
    const rawSnapshot = await loadStoredSnapshot(resolved.id);
    const snapshot =
      rawSnapshot && policy.restricted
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

    const retrieval = await retrieveDatabaseContext(userQuestion, resolved.id, {
      topK: 14,
      expandHops: 1,
      policy,
    });

    if (!retrieval.contextString) {
      return {
        success: false,
        error: "Could not find relevant schema context. Scan and sync your tables first.",
      };
    }

    const dialectLabel =
      resolved.dialect === "mysql"
        ? "MySQL"
        : resolved.dialect === "snowflake"
          ? "Snowflake SQL"
          : "PostgreSQL";

    const model = genAI.getGenerativeModel({
      model: getPrimaryGeminiModel(),
      systemInstruction: `You are a ${dialectLabel} expert. Generate precise, read-only SQL from metadata ONLY (no row-level values exist).

Rules:
- Only generate SELECT or WITH queries (strictly read-only).
- Use ONLY exact schema, table, and column names present in the retrieved metadata.
- Always append LIMIT 100 unless the user explicitly asks for a smaller limit or single aggregate.
- Do NOT invent tables, columns, or example filter values. If information is missing, explain clearly.
- Return a concise explanation (1-2 sentences) followed by a SQL code block.`,
    });

    const prompt = `${retrieval.contextString}\n\nUSER QUESTION:\n${userQuestion}\n\nRespond with:\n1. A short explanation of how the query works.\n2. A ${dialectLabel} code block with the SQL.`;

    const result = await model.generateContent(prompt);
    const fullText = result.response.text();
    const rawSql = extractSqlFromResponse(fullText);
    const explanation = fullText.replace(/```[\s\S]*?```/g, "").trim();

    // Schema-grounded safety & table existence validation BEFORE execution
    const validation = validateSqlAgainstSnapshot(rawSql, snapshot, resolved.dialect, 100);
    if (policy.restricted) {
      const rbacCheck = validateSqlTableAccess(rawSql, policy);
      if (!rbacCheck.allowed) {
        return {
          success: false,
          error: `Access denied: Your RBAC group cannot query table(s): ${rbacCheck.blockedTables.join(", ")}`,
        };
      }
    }

    return {
      success: true,
      data: {
        sql: validation.valid ? validation.safeSql : rawSql,
        explanation,
        raw: fullText,
        dialect: resolved.dialect,
        relevantTables: retrieval.relevantTables,
        validation,
      },
    };
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("Text-to-SQL Error:", e);
    return { success: false, error: message };
  }
}

export async function askAiAction(userQuestion: string, connectionId: string, userId?: string) {
  try {
    const isDemo = connectionId === DEMO_CONNECTION_ID || connectionId === "demo-mode";
    const sessionUserId = await getCurrentSessionUserId();
    if (!isDemo && (!sessionUserId || (userId && userId !== sessionUserId))) {
      return { success: false, error: "Unauthorized or connection not found." };
    }
    const resolved = await resolveAuthorizedConnection(connectionId, isDemo ? null : sessionUserId);
    if (!resolved) {
      return { success: false, error: "Unauthorized or connection not found." };
    }

    const policy = await getTableRbacPolicy(resolved.id, isDemo ? null : sessionUserId, resolved);
    const retrieval = await retrieveDatabaseContext(userQuestion, resolved.id, {
      topK: 12,
      expandHops: 1,
      policy,
    });

    if (!retrieval.contextString) {
      return {
        success: false,
        error: "Could not load schema context. Please scan and sync the connection first.",
      };
    }

    const model = genAI.getGenerativeModel({
      model: getPrimaryGeminiModel(),
      systemInstruction: `You are DataLens AI, a database intelligence assistant operating in Zero-Row Privacy Mode.
You receive ONLY structural schema metadata (never raw row values).
- Reference exact table and column names.
- Distinguish verified DB facts from AI-inferred descriptions.
- If SQL is requested, generate a read-only SELECT/WITH query with LIMIT 100.
- Admit clearly when the metadata is insufficient.`,
    });

    const prompt = `${retrieval.contextString}\n\nUSER QUESTION:\n${userQuestion}`;
    const result = await model.generateContent(prompt);
    return { success: true, answer: result.response.text() };
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("AI Action Error:", e);
    return { success: false, error: message };
  }
}

/**
 * Generates an executive report backed strictly by DETERMINISTIC quality checks.
 * Never allows the LLM to invent quality issues.
 */
export async function getOrGenerateBusinessReport(connectionId: string, _userId: string) {
  if (!connectionId) return { success: false, error: "Connection ID required." };

  try {
    const resolved = await resolveAuthorizedConnection(connectionId);
    if (!resolved) {
      return { success: false, error: "Unauthorized or connection not found." };
    }
    const policy = await getTableRbacPolicy(resolved.id, undefined, resolved);
    const rawSnapshot = await loadStoredSnapshot(resolved.id);
    if (!rawSnapshot || rawSnapshot.tables.length === 0) {
      if (policy.restricted) {
        return { success: false, error: "No accessible metadata found for your RBAC group." };
      }
      // Serve cached legacy report if canonical snapshot isn't populated yet
      const [cached] = await db
        .select()
        .from(schemaKnowledge)
        .where(
          and(
            eq(schemaKnowledge.connectionId, connectionId),
            eq(schemaKnowledge.entityName, "__business_report__")
          )
        )
        .limit(1);
      if (cached) {
        try {
          return { success: true, data: JSON.parse(cached.markdownContent) };
        } catch {
          // ignore invalid JSON
        }
      }
      return { success: false, error: "No metadata found. Please scan/sync tables first." };
    }

    const scopedTables = policy.restricted
      ? rawSnapshot.tables.filter((t) => policy.canAccessTable(t.name, t.schema))
      : rawSnapshot.tables;

    if (policy.restricted && scopedTables.length === 0) {
      return {
        success: false,
        error: "Access restricted: No custom dashboard tables have been assigned to your account.",
      };
    }

    const scopedRels = policy.restricted
      ? rawSnapshot.relationships.filter(
          (r) =>
            policy.canAccessTable(r.sourceTable, r.sourceSchema) &&
            policy.canAccessTable(r.targetTable, r.targetSchema)
        )
      : rawSnapshot.relationships;

    const snapshot = policy.restricted
      ? {
          ...rawSnapshot,
          tables: scopedTables,
          relationships: scopedRels,
          stats: {
            ...rawSnapshot.stats,
            tableCount: scopedTables.filter((t) => t.type !== "view").length,
            viewCount: scopedTables.filter((t) => t.type === "view").length,
            columnCount: scopedTables.reduce((sum, t) => sum + t.columns.length, 0),
            relationshipCount: scopedRels.length,
            totalEstimatedRows: scopedTables.reduce((sum, t) => sum + (t.rowCount ?? 0), 0),
          },
        }
      : rawSnapshot;

    // 1. Deterministic evidence-backed quality audit (zero LLM hallucination)
    const qualityReport = analyzeSchemaQuality(snapshot);

    // Persist deterministic findings only for unrestricted workspace views
    if (!policy.restricted) {
      try {
        await db.delete(qualityFindings).where(eq(qualityFindings.connectionId, connectionId));
        if (qualityReport.findings.length > 0) {
          await db.insert(qualityFindings).values(
            qualityReport.findings.map((f) => ({
              connectionId,
              ruleCode: f.ruleCode,
              severity: f.severity,
              schemaName: f.schemaName,
              tableName: f.tableName,
              columnName: f.columnName,
              title: f.title,
              evidence: f.evidence,
              remediation: f.remediation,
              status: "open",
            }))
          );
        }
      } catch {
        // Best-effort persistence
      }
    }

    // 2. Ask Gemini ONLY for concise executive narrative (domain + overview + recommendations)
    const schemaSummary = snapshot.tables
      .map((t) => {
        const cols = t.columns.map((c) => `${c.name} (${c.dataType})`).join(", ");
        return `${t.schema}.${t.name} [${t.type}, ~${t.rowCount ?? 0} rows]: ${cols}`;
      })
      .join("\n");

    let domain = `${snapshot.dialect.toUpperCase()} Database`;
    let overview = `Structured database with ${snapshot.stats.tableCount} tables, ${snapshot.stats.columnCount} columns, and ${snapshot.stats.relationshipCount} verified relationships.`;
    let keyFindings: string[] = qualityReport.findings.slice(0, 4).map((f) => f.title);
    let recommendations: string[] = qualityReport.findings.slice(0, 4).map((f) => f.remediation);
    let dataGovernance = `Detected ${qualityReport.piiColumnCount} column(s) requiring PII/security review. Zero row-level data is exposed to AI pipelines.`;
    let overallAssessment = `Structural Health Score: ${qualityReport.healthScore}% (Grade ${qualityReport.grade}) based on ${qualityReport.findings.length} deterministic metadata checks.`;

    try {
      const model = genAI.getGenerativeModel({
        model: getPrimaryGeminiModel(),
        systemInstruction: `You are an enterprise data architect summarizing a database schema from metadata ONLY (no row data).
Do NOT invent quality issues. Return strict JSON only:
{
  "domain": "concise domain label",
  "overview": "1-2 sentence overview",
  "keyFindings": ["up to 4 concise findings grounded in the provided counts/issues"],
  "recommendations": ["up to 4 concise remediation priorities"],
  "dataGovernance": "concise PII & zero-row privacy governance summary",
  "overallAssessment": "1-sentence assessment"
}`,
      });
      const promptPayload = {
        schemaSummary,
        qualitySummary: {
          healthScore: qualityReport.healthScore,
          grade: qualityReport.grade,
          criticalCount: qualityReport.criticalCount,
          warningCount: qualityReport.warningCount,
          infoCount: qualityReport.infoCount,
          piiColumnCount: qualityReport.piiColumnCount,
          topFindings: qualityReport.findings.slice(0, 8).map((f) => `[${f.severity}] ${f.title}`),
        },
      };
      assertNoRowLevelData(promptPayload);
      const prompt = `SCHEMA METADATA:\n${redactSecretsFromText(promptPayload.schemaSummary)}\n\nDETERMINISTIC QUALITY SUMMARY:\n${JSON.stringify(promptPayload.qualitySummary)}`;
      const res = await model.generateContent(prompt);
      const clean = res.response.text().replace(/```(?:json)?/gi, "").trim();
      const parsed = JSON.parse(clean);
      domain = parsed.domain || domain;
      overview = parsed.overview || overview;
      if (Array.isArray(parsed.keyFindings) && parsed.keyFindings.length > 0) keyFindings = parsed.keyFindings;
      if (Array.isArray(parsed.recommendations) && parsed.recommendations.length > 0) recommendations = parsed.recommendations;
      dataGovernance = parsed.dataGovernance || dataGovernance;
      overallAssessment = parsed.overallAssessment || overallAssessment;
    } catch {
      // Deterministic fallback above already has grounded findings
    }

    const report = {
      domain,
      overview,
      keyFindings,
      recommendations,
      dataGovernance,
      overallAssessment,
      healthScore: qualityReport.healthScore,
      grade: qualityReport.grade,
      tableCount: snapshot.stats.tableCount + snapshot.stats.viewCount,
      columnCount: snapshot.stats.columnCount,
      totalRows: snapshot.stats.totalEstimatedRows,
      piiCount: qualityReport.piiColumnCount,
      relationsCount: snapshot.stats.relationshipCount,
      qualityIssues: qualityReport.findings.map((f) => ({
        severity: f.severity === "critical" ? "critical" : "warning",
        ruleCode: f.ruleCode,
        table: `${f.schemaName}.${f.tableName}`,
        column: f.columnName ?? "—",
        issue: f.title,
        suggestion: f.remediation,
        evidence: f.evidence,
      })),
    };

    if (!policy.restricted) {
      await db
        .insert(schemaKnowledge)
        .values({
          connectionId,
          entityName: "__business_report__",
          markdownContent: JSON.stringify(report),
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [schemaKnowledge.connectionId, schemaKnowledge.entityName],
          set: { markdownContent: JSON.stringify(report), updatedAt: new Date() },
        });
    }

    return { success: true, data: report };
  } catch (error: unknown) {
    const message = redactSecretsFromText(error instanceof Error ? error.message : String(error));
    console.error("Failed to get or generate business report:", message);
    return { success: false, error: message };
  }
}

export async function analyzeQueryResultsAction(
  userQuestion: string,
  sql: string,
  dataSample: any[]
) {
  try {
    const sessionUserId = await getCurrentSessionUserId();
    if (!sessionUserId) {
      return { success: false, error: "Unauthorized." };
    }
    // Privacy guardrail: NEVER send raw row values to AI.
    // Summarize only structural shape (row count + column names + inferred value types).
    const rowCount = Array.isArray(dataSample) ? dataSample.length : 0;
    const firstRow =
      rowCount > 0 && dataSample[0] && typeof dataSample[0] === "object" ? dataSample[0] : {};
    const columnProfile = Object.entries(firstRow).map(([col, val]) => ({
      column: col,
      inferredType:
        val === null
          ? "null"
          : typeof val === "number"
            ? "number"
            : typeof val === "boolean"
              ? "boolean"
              : "string",
    }));

    const aiPayload = { userQuestion, sql: redactSecretsFromText(sql), rowCount, columnProfile };
    assertNoRowLevelData(aiPayload);

    const model = genAI.getGenerativeModel({
      model: getPrimaryGeminiModel(),
      systemInstruction: `You are a data analyst recommending chart visualizations WITHOUT seeing raw row values (zero-row privacy mode).
Given the user question, SQL query, row count, and column types only, respond in strict JSON:
{
  "insight": "1-2 sentence explanation of what this query measures and how to read the chart.",
  "recommendedChart": "bar" | "pie" | "line",
  "labelKey": "string (best categorical/temporal column name from columnProfile)",
  "valueKey": "string (best numeric column name from columnProfile)"
}`,
    });

    const prompt = `USER QUESTION: ${userQuestion}\nSQL: ${sql}\nRESULT SHAPE: ${JSON.stringify({ rowCount, columnProfile })}`;
    const result = await model.generateContent(prompt);
    const textResult = result.response.text().replace(/```(?:json)?/gi, "").trim();
    return { success: true, data: JSON.parse(textResult) };
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("AI Analysis Error:", e);
    return { success: false, error: message };
  }
}
