import { eq, sql } from "drizzle-orm";
import { db } from "@/src/db";
import {
  creditPricingRules,
  creditTransactions,
  creditUsage,
  creditWallets,
} from "@/src/db/schema";
import { auth } from "@/src/lib/auth-server";
import { headers } from "next/headers";
import {
  calculateCreditsFromCost,
  calculateProviderCostUsd,
  resolveQualityTier,
} from "@/src/lib/gateway/models";
import type { AiOperationType, AiProvider, AiQualityTier } from "@/src/lib/gateway/types";
import { getPricingRule, isCreditChargedOperation } from "./core";
import { getOrCreateCreditWallet } from "./service";

async function resolveSessionUserIdSafe(): Promise<string | null> {
  try {
    const hdrs = await headers();
    const session = await auth.api.getSession({ headers: hdrs });
    return session?.user?.id ?? null;
  } catch {
    return null;
  }
}

export type RecordAiUsageParams = {
  userId?: string | null;
  connectionId?: string | null;
  operationType: AiOperationType;
  provider: AiProvider;
  model: string;
  qualityTier?: AiQualityTier;
  inputTokens: number;
  outputTokens: number;
  embeddingTokens?: number;
  latencyMs: number;
  fallbackUsed?: boolean;
  byokUsed?: boolean;
  status?: "success" | "error" | "refunded";
  errorMessage?: string;
  metadata?: Record<string, unknown>;
};

/**
 * Central, non-blocking live usage & credit recorder.
 * Safely writes real token usage into `credit_usage`, decrements `credit_wallets`,
 * and records an immutable row in `credit_transactions`.
 * Never throws into caller flows so user requests stay resilient.
 */
export async function recordAiUsageEvent(
  params: RecordAiUsageParams
): Promise<{ tracked: boolean; creditsCharged: number; providerCostUsd: number }> {
  try {
    const userId = params.userId ?? (await resolveSessionUserIdSafe());
    if (!userId) {
      return { tracked: false, creditsCharged: 0, providerCostUsd: 0 };
    }

    const inputTokens = Math.max(0, Math.round(params.inputTokens));
    const outputTokens = Math.max(0, Math.round(params.outputTokens));
    const embeddingTokens = Math.max(0, Math.round(params.embeddingTokens ?? 0));
    const status = params.status ?? "success";

    const tier = resolveQualityTier(params.operationType, params.qualityTier);
    const providerCostUsd = calculateProviderCostUsd({
      model: params.model,
      inputTokens,
      outputTokens,
      embeddingTokens,
    });

    const dbRule = (
      await db
        .select()
        .from(creditPricingRules)
        .where(eq(creditPricingRules.operationType, params.operationType))
        .limit(1)
    )[0];
    const rule = dbRule ?? getPricingRule(params.operationType);

    const isBillable =
      status === "success" &&
      !params.byokUsed &&
      rule.isBillable &&
      isCreditChargedOperation(params.operationType);

    const creditsCharged = isBillable
      ? calculateCreditsFromCost({
          providerCostUsd,
          flatComputeFeeUsd: rule.flatComputeFeeUsd,
          marginMultiplier: rule.marginMultiplier,
          creditValueUsd: rule.creditValueUsd,
          minCredits: rule.minCredits,
          maxCredits: rule.maxCredits,
        })
      : 0;

    const wallet = await getOrCreateCreditWallet(userId);
    const now = new Date();
    const usageId = crypto.randomUUID();

    // Always log real token consumption (even when cost is 0 or refunded)
    await db.insert(creditUsage).values({
      id: usageId,
      walletId: wallet.id,
      userId,
      connectionId: params.connectionId ?? null,
      operationType: params.operationType,
      provider: params.provider,
      model: params.model,
      qualityTier: tier,
      inputTokens,
      outputTokens,
      embeddingTokens,
      providerCostUsd,
      marginMultiplier: rule.marginMultiplier,
      creditsCharged,
      latencyMs: Math.max(0, Math.round(params.latencyMs)),
      fallbackUsed: Boolean(params.fallbackUsed),
      byokUsed: Boolean(params.byokUsed),
      status,
      errorMessage: params.errorMessage ? params.errorMessage.slice(0, 300) : null,
      metadata: params.metadata ?? null,
      createdAt: now,
    });

    // Atomically debit wallet & record immutable ledger transaction when billable
    if (creditsCharged > 0) {
      const [updated] = await db
        .update(creditWallets)
        .set({
          balanceCredits: sql`GREATEST(0, ${creditWallets.balanceCredits} - ${creditsCharged})`,
          lifetimeConsumedCredits: sql`${creditWallets.lifetimeConsumedCredits} + ${creditsCharged}`,
          version: sql`${creditWallets.version} + 1`,
          updatedAt: now,
        })
        .where(eq(creditWallets.id, wallet.id))
        .returning({ balanceCredits: creditWallets.balanceCredits });

      await db
        .insert(creditTransactions)
        .values({
          id: crypto.randomUUID(),
          walletId: wallet.id,
          userId,
          idempotencyKey: `usage:${usageId}`,
          type: "settlement",
          amountCredits: -creditsCharged,
          balanceAfter: updated?.balanceCredits ?? Math.max(0, wallet.balanceCredits - creditsCharged),
          operationType: params.operationType,
          reason: `${rule.displayName} (${params.model} · ${(inputTokens + outputTokens).toLocaleString()} tokens)`,
          metadata: {
            provider: params.provider,
            model: params.model,
            inputTokens,
            outputTokens,
            providerCostUsd,
          },
          createdAt: now,
        })
        .onConflictDoNothing({ target: creditTransactions.idempotencyKey });
    }

    return { tracked: true, creditsCharged, providerCostUsd };
  } catch (err) {
    console.warn(
      "[Credits Meter] Non-blocking tracking warning:",
      err instanceof Error ? err.message : String(err)
    );
    return { tracked: false, creditsCharged: 0, providerCostUsd: 0 };
  }
}
