"use server";

import { desc, eq } from "drizzle-orm";
import { db } from "@/src/db";
import { benchmarkResults, benchmarkRuns } from "@/src/db/schema";
import { auth } from "@/src/lib/auth-server";
import { headers } from "next/headers";
import { invokeAiGateway } from "@/src/lib/gateway/gateway";
import { calculateCreditsFromCost } from "@/src/lib/gateway/models";
import {
  BENCHMARK_DATASETS,
  CHINOOK_SCHEMA_DDL,
  getQuestionsForDataset,
  type BenchmarkArchitecture,
  type BenchmarkDatasetId,
} from "@/src/lib/benchmark/datasets";
import { evaluateGeneratedSqlStructurally } from "@/src/lib/benchmark/evaluator";
import { formatSafeDatabaseError } from "@/src/lib/intelligence/privacy-guard";

async function requireBenchmarkAdmin() {
  const session = await auth.api.getSession({ headers: await headers() });
  const email = session?.user?.email?.trim().toLowerCase();
  const userId = session?.user?.id;
  if (!userId || !email) return null;

  const allowRaw = process.env.PLATFORM_ADMIN_EMAILS?.trim() ?? "";
  if (!allowRaw) {
    return process.env.NODE_ENV !== "production" ? { userId, email } : null;
  }
  return allowRaw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .includes(email)
    ? { userId, email }
    : null;
}

export async function listBenchmarkRunsAction() {
  const admin = await requireBenchmarkAdmin();
  if (!admin) return { success: false, error: "Internal Benchmark Lab access required." };

  try {
    const runs = await db
      .select()
      .from(benchmarkRuns)
      .orderBy(desc(benchmarkRuns.createdAt))
      .limit(30);
    return {
      success: true,
      datasets: BENCHMARK_DATASETS,
      runs: runs.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })),
    };
  } catch (err) {
    return { success: false, error: formatSafeDatabaseError(err) };
  }
}

export async function getBenchmarkRunDetailsAction(runId: string) {
  const admin = await requireBenchmarkAdmin();
  if (!admin) return { success: false, error: "Internal Benchmark Lab access required." };

  try {
    const [run] = await db
      .select()
      .from(benchmarkRuns)
      .where(eq(benchmarkRuns.id, runId))
      .limit(1);
    if (!run) return { success: false, error: "Benchmark run not found." };

    const results = await db
      .select()
      .from(benchmarkResults)
      .where(eq(benchmarkResults.runId, runId));

    return {
      success: true,
      run: { ...run, createdAt: run.createdAt.toISOString() },
      results: results.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })),
    };
  } catch (err) {
    return { success: false, error: formatSafeDatabaseError(err) };
  }
}

/**
 * Runs an internal benchmark experiment through the centralized AI Gateway,
 * evaluates schema-linking, SQL safety, and structural/reference equivalence,
 * and persists results + cost + failure categories to PostgreSQL.
 */
export async function runBenchmarkExperimentAction(params: {
  dataset: BenchmarkDatasetId;
  architecture: BenchmarkArchitecture;
  preferredModel?: string;
}) {
  const admin = await requireBenchmarkAdmin();
  if (!admin) return { success: false, error: "Internal Benchmark Lab access required." };

  const questions = getQuestionsForDataset(params.dataset);
  if (questions.length === 0) {
    return {
      success: false,
      error: `Dataset "${params.dataset}" requires importing local benchmark files (licensing compliance). Use Chinook for built-in verification.`,
    };
  }

  try {
    const runId = crypto.randomUUID();
    let passed = 0;
    let totalLatencyMs = 0;
    let totalCostUsd = 0;
    let totalCredits = 0;
    let modelUsed = params.preferredModel || "auto";

    const rowsToInsert: Array<typeof benchmarkResults.$inferInsert> = [];

    for (const q of questions) {
      const systemPrompt =
        params.architecture === "direct_single"
          ? "Return ONLY a single valid PostgreSQL SELECT query answering the question. No prose, no markdown fences."
          : params.architecture === "kg_assisted" || params.architecture === "multi_agent_rag"
            ? `You are a DataLens SQL specialist using Knowledge Graph relationships. Return ONLY one read-only PostgreSQL SELECT query.\n\nSCHEMA & RELATIONS:\n${CHINOOK_SCHEMA_DDL}`
            : `You are a SQL analyst. Return ONLY one read-only PostgreSQL SELECT query.\n\nSCHEMA:\n${CHINOOK_SCHEMA_DDL}`;

      let generatedSql = "";
      let latencyMs = 0;
      let inputTokens = 0;
      let outputTokens = 0;
      let costUsd = 0;
      let credits = 0;

      try {
        const res = await invokeAiGateway({
          operationType:
            params.architecture === "multi_agent" || params.architecture === "multi_agent_rag"
              ? "multi_agent_workflow"
              : "nl_to_sql",
          systemInstruction: systemPrompt,
          prompt: q.question,
          preferredModel: params.preferredModel,
          temperature: 0,
        });
        modelUsed = res.model;
        generatedSql = res.text.replace(/```sql|```/gi, "").trim();
        latencyMs = res.latencyMs;
        inputTokens = res.usage.inputTokens;
        outputTokens = res.usage.outputTokens;
        costUsd = res.usage.providerCostUsd;
        credits = calculateCreditsFromCost({ providerCostUsd: costUsd, marginMultiplier: 1 });
      } catch (err) {
        rowsToInsert.push({
          id: crypto.randomUUID(),
          runId,
          questionId: q.id,
          databaseId: q.databaseId,
          difficulty: q.difficulty,
          question: q.question,
          referenceSql: q.referenceSql,
          generatedSql: null,
          passed: false,
          schemaLinkingScore: 0,
          failureCategory: "timeout",
          latencyMs: 0,
          inputTokens: 0,
          outputTokens: 0,
          costUsd: 0,
          credits: 0,
          errorMessage: formatSafeDatabaseError(err),
        });
        continue;
      }

      const evalRes = evaluateGeneratedSqlStructurally({ question: q, generatedSql });
      if (evalRes.passed) passed++;
      totalLatencyMs += latencyMs;
      totalCostUsd += costUsd;
      totalCredits += credits;

      rowsToInsert.push({
        id: crypto.randomUUID(),
        runId,
        questionId: q.id,
        databaseId: q.databaseId,
        difficulty: q.difficulty,
        question: q.question,
        referenceSql: q.referenceSql,
        generatedSql,
        passed: evalRes.passed,
        schemaLinkingScore: evalRes.schemaLinkingScore,
        failureCategory: evalRes.failureCategory,
        latencyMs,
        inputTokens,
        outputTokens,
        costUsd,
        credits,
        errorMessage: evalRes.errorMessage,
      });
    }

    const total = questions.length;
    const accuracy = Number(((passed / Math.max(1, total)) * 100).toFixed(1));
    const avgLatencyMs = Math.round(totalLatencyMs / Math.max(1, total));

    await db.insert(benchmarkRuns).values({
      id: runId,
      dataset: params.dataset,
      architecture: params.architecture,
      model: modelUsed,
      pipelineVersion: "v2.5.0",
      totalQuestions: total,
      passedQuestions: passed,
      failedQuestions: total - passed,
      executionAccuracy: accuracy,
      avgLatencyMs,
      totalCostUsd: Number(totalCostUsd.toFixed(6)),
      totalCredits,
      runBy: admin.userId,
      config: { preferredModel: params.preferredModel ?? "auto" },
    });

    if (rowsToInsert.length > 0) {
      await db.insert(benchmarkResults).values(rowsToInsert);
    }

    return { success: true, runId, accuracy, passed, total };
  } catch (err) {
    return { success: false, error: formatSafeDatabaseError(err) };
  }
}
