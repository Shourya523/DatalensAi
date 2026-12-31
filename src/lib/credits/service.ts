import { and, desc, eq, gte, sql } from "drizzle-orm";
import { db } from "@/src/db";
import {
  billingPeriods,
  creditPricingRules,
  creditReservations,
  creditTransactions,
  creditUsage,
  creditWallets,
  subscriptionPlans,
  usageLimits,
} from "@/src/db/schema";
import { calculateCreditsFromCost } from "@/src/lib/gateway/models";
import type { AiOperationType, GatewayResponse } from "@/src/lib/gateway/types";
import {
  computeAvailableCredits,
  computeSettlementDelta,
  DEFAULT_CREDIT_PLANS,
  evaluateRateLimits,
  getPlanDefinition,
  getPricingRule,
  isCreditChargedOperation,
} from "./core";

export type WalletRecord = typeof creditWallets.$inferSelect;

function getWindowKeys(now = new Date()) {
  const iso = now.toISOString();
  return {
    hourly: iso.slice(0, 13), // YYYY-MM-DDTHH
    daily: iso.slice(0, 10), // YYYY-MM-DD
  };
}

/**
 * Ensures a wallet exists for the given user (idempotent, grants starter Free allowance once).
 */
export async function getOrCreateCreditWallet(
  userId: string,
  workspaceId?: string | null
): Promise<WalletRecord> {
  const [existing] = await db
    .select()
    .from(creditWallets)
    .where(eq(creditWallets.userId, userId))
    .limit(1);
  if (existing) return existing;

  const freePlan = DEFAULT_CREDIT_PLANS[0];
  const now = new Date();
  const periodEnd = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  const walletId = crypto.randomUUID();

  await db
    .insert(creditWallets)
    .values({
      id: walletId,
      userId,
      workspaceId: workspaceId ?? null,
      planId: freePlan.id,
      balanceCredits: freePlan.monthlyCreditAllowance,
      reservedCredits: 0,
      lifetimeGrantedCredits: freePlan.monthlyCreditAllowance,
      lifetimeConsumedCredits: 0,
      byokEnabled: false,
      version: 1,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing({ target: creditWallets.userId });

  const [wallet] = await db
    .select()
    .from(creditWallets)
    .where(eq(creditWallets.userId, userId))
    .limit(1);
  if (!wallet) {
    throw new Error("Could not initialize credit wallet.");
  }

  // Record opening grant & billing period only if we actually created the row
  if (wallet.id === walletId) {
    await db
      .insert(creditTransactions)
      .values({
        id: crypto.randomUUID(),
        walletId: wallet.id,
        userId,
        idempotencyKey: `opening-grant:${wallet.id}`,
        type: "grant",
        amountCredits: freePlan.monthlyCreditAllowance,
        balanceAfter: freePlan.monthlyCreditAllowance,
        reason: "Initial Free plan credit allowance",
        createdAt: now,
      })
      .onConflictDoNothing({ target: creditTransactions.idempotencyKey });

    await db.insert(billingPeriods).values({
      id: crypto.randomUUID(),
      walletId: wallet.id,
      periodStart: now,
      periodEnd,
      allowanceCredits: freePlan.monthlyCreditAllowance,
      rolloverCredits: 0,
      usedCredits: 0,
      status: "open",
      createdAt: now,
    });
  }

  return wallet;
}

/**
 * Reserves credits BEFORE an expensive operation starts.
 * Uses conditional atomic SQL UPDATE so concurrent requests can NEVER overspend or go negative.
 */
export async function reserveCredits(params: {
  userId: string;
  workspaceId?: string | null;
  operationType: AiOperationType;
  estimatedCredits: number;
  idempotencyKey: string;
  metadata?: Record<string, unknown>;
}): Promise<{
  success: boolean;
  reservationId?: string;
  wallet?: WalletRecord;
  error?: string;
}> {
  if (!isCreditChargedOperation(params.operationType) || params.estimatedCredits <= 0) {
    return { success: true };
  }

  // Idempotency check — return existing active reservation if retried
  const [dup] = await db
    .select()
    .from(creditReservations)
    .where(eq(creditReservations.idempotencyKey, params.idempotencyKey))
    .limit(1);
  if (dup) {
    return { success: true, reservationId: dup.id };
  }

  const wallet = await getOrCreateCreditWallet(params.userId, params.workspaceId);

  // Load effective plan limits (DB override if seeded, else code default)
  const [dbPlan] = await db
    .select()
    .from(subscriptionPlans)
    .where(eq(subscriptionPlans.id, wallet.planId))
    .limit(1);
  const plan = dbPlan ? { ...dbPlan, id: getPlanDefinition(dbPlan.id).id } : getPlanDefinition(wallet.planId);

  // Rate limit check
  const win = getWindowKeys();
  const [hourly] = await db
    .select()
    .from(usageLimits)
    .where(
      and(
        eq(usageLimits.scopeType, "user"),
        eq(usageLimits.scopeId, params.userId),
        eq(usageLimits.windowKind, "hourly"),
        eq(usageLimits.windowKey, win.hourly)
      )
    )
    .limit(1);
  const [daily] = await db
    .select()
    .from(usageLimits)
    .where(
      and(
        eq(usageLimits.scopeType, "user"),
        eq(usageLimits.scopeId, params.userId),
        eq(usageLimits.windowKind, "daily"),
        eq(usageLimits.windowKey, win.daily)
      )
    )
    .limit(1);

  const rl = evaluateRateLimits({
    plan,
    hourlyRequestCount: hourly?.requestCount ?? 0,
    dailyCreditsUsed: daily?.creditsUsed ?? 0,
    activeConcurrentOps: hourly?.activeConcurrent ?? 0,
    estimatedCredits: params.estimatedCredits,
  });
  if (!rl.allowed) {
    return { success: false, error: rl.reason };
  }

  // Atomic reserve guard: (balance_credits - reserved_credits) >= estimatedCredits
  const [updated] = await db
    .update(creditWallets)
    .set({
      reservedCredits: sql`${creditWallets.reservedCredits} + ${params.estimatedCredits}`,
      version: sql`${creditWallets.version} + 1`,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(creditWallets.id, wallet.id),
        sql`(${creditWallets.balanceCredits} - ${creditWallets.reservedCredits}) >= ${params.estimatedCredits}`
      )
    )
    .returning();

  if (!updated) {
    const avail = computeAvailableCredits(wallet.balanceCredits, wallet.reservedCredits);
    return {
      success: false,
      error: `Insufficient credits. Need ${params.estimatedCredits}, available ${avail}.`,
    };
  }

  const reservationId = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
  await db.insert(creditReservations).values({
    id: reservationId,
    walletId: wallet.id,
    userId: params.userId,
    idempotencyKey: params.idempotencyKey,
    operationType: params.operationType,
    estimatedCredits: params.estimatedCredits,
    status: "reserved",
    expiresAt,
    metadata: params.metadata ?? null,
    createdAt: new Date(),
  });

  // Increment hourly counter atomically
  await db
    .insert(usageLimits)
    .values({
      id: crypto.randomUUID(),
      scopeType: "user",
      scopeId: params.userId,
      windowKind: "hourly",
      windowKey: win.hourly,
      requestCount: 1,
      creditsUsed: 0,
      activeConcurrent: 1,
    })
    .onConflictDoUpdate({
      target: [
        usageLimits.scopeType,
        usageLimits.scopeId,
        usageLimits.windowKind,
        usageLimits.windowKey,
      ],
      set: {
        requestCount: sql`${usageLimits.requestCount} + 1`,
        activeConcurrent: sql`${usageLimits.activeConcurrent} + 1`,
        updatedAt: new Date(),
      },
    });

  return { success: true, reservationId, wallet: updated };
}

/**
 * Settles a credit reservation using actual provider cost and refunds any unused hold.
 */
export async function settleCreditReservation(params: {
  reservationId?: string;
  userId: string;
  connectionId?: string | null;
  operationType: AiOperationType;
  gatewayResponse: GatewayResponse;
  idempotencyKey: string;
}): Promise<{ creditsCharged: number; refundedCredits: number }> {
  const rule =
    (
      await db
        .select()
        .from(creditPricingRules)
        .where(eq(creditPricingRules.operationType, params.operationType))
        .limit(1)
    )[0] ?? getPricingRule(params.operationType);

  const actualCredits =
    params.gatewayResponse.byokUsed || !rule.isBillable
      ? 0
      : calculateCreditsFromCost({
          providerCostUsd: params.gatewayResponse.usage.providerCostUsd,
          flatComputeFeeUsd: rule.flatComputeFeeUsd,
          marginMultiplier: rule.marginMultiplier,
          creditValueUsd: rule.creditValueUsd,
          minCredits: rule.minCredits,
          maxCredits: rule.maxCredits,
        });

  const wallet = await getOrCreateCreditWallet(params.userId);
  let refundedCredits = 0;
  let chargedCredits = actualCredits;

  if (params.reservationId) {
    const [res] = await db
      .select()
      .from(creditReservations)
      .where(
        and(
          eq(creditReservations.id, params.reservationId),
          eq(creditReservations.status, "reserved")
        )
      )
      .limit(1);

    if (res) {
      const delta = computeSettlementDelta({
        estimatedCredits: res.estimatedCredits,
        actualCredits,
        currentBalance: wallet.balanceCredits,
        currentReserved: wallet.reservedCredits,
      });
      chargedCredits = delta.chargedCredits;
      refundedCredits = delta.refundedCredits;

      await db
        .update(creditWallets)
        .set({
          balanceCredits: delta.nextBalance,
          reservedCredits: delta.nextReserved,
          lifetimeConsumedCredits: sql`${creditWallets.lifetimeConsumedCredits} + ${chargedCredits}`,
          version: sql`${creditWallets.version} + 1`,
          updatedAt: new Date(),
        })
        .where(eq(creditWallets.id, wallet.id));

      await db
        .update(creditReservations)
        .set({
          status: "settled",
          actualCredits: chargedCredits,
          settledAt: new Date(),
        })
        .where(eq(creditReservations.id, res.id));

      await db
        .insert(creditTransactions)
        .values({
          id: crypto.randomUUID(),
          walletId: wallet.id,
          userId: params.userId,
          reservationId: res.id,
          idempotencyKey: `settle:${params.idempotencyKey}`,
          type: "settlement",
          amountCredits: -chargedCredits,
          balanceAfter: delta.nextBalance,
          operationType: params.operationType,
          reason: `${rule.displayName} (${params.gatewayResponse.model})`,
          metadata: {
            provider: params.gatewayResponse.provider,
            model: params.gatewayResponse.model,
            inputTokens: params.gatewayResponse.usage.inputTokens,
            outputTokens: params.gatewayResponse.usage.outputTokens,
            providerCostUsd: params.gatewayResponse.usage.providerCostUsd,
            refundedFromHold: refundedCredits,
          },
          createdAt: new Date(),
        })
        .onConflictDoNothing({ target: creditTransactions.idempotencyKey });

      // Release concurrent slot & track daily spend
      const win = getWindowKeys();
      await db
        .update(usageLimits)
        .set({
          activeConcurrent: sql`GREATEST(0, ${usageLimits.activeConcurrent} - 1)`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(usageLimits.scopeType, "user"),
            eq(usageLimits.scopeId, params.userId),
            eq(usageLimits.windowKind, "hourly"),
            eq(usageLimits.windowKey, win.hourly)
          )
        );
      await db
        .insert(usageLimits)
        .values({
          id: crypto.randomUUID(),
          scopeType: "user",
          scopeId: params.userId,
          windowKind: "daily",
          windowKey: win.daily,
          requestCount: 1,
          creditsUsed: chargedCredits,
          activeConcurrent: 0,
        })
        .onConflictDoUpdate({
          target: [
            usageLimits.scopeType,
            usageLimits.scopeId,
            usageLimits.windowKind,
            usageLimits.windowKey,
          ],
          set: {
            requestCount: sql`${usageLimits.requestCount} + 1`,
            creditsUsed: sql`${usageLimits.creditsUsed} + ${chargedCredits}`,
            updatedAt: new Date(),
          },
        });
    }
  }

  // Record granular usage metering entry
  await db.insert(creditUsage).values({
    id: crypto.randomUUID(),
    walletId: wallet.id,
    userId: params.userId,
    connectionId: params.connectionId ?? null,
    reservationId: params.reservationId ?? null,
    operationType: params.operationType,
    provider: params.gatewayResponse.provider,
    model: params.gatewayResponse.model,
    qualityTier: params.gatewayResponse.qualityTier,
    inputTokens: params.gatewayResponse.usage.inputTokens,
    outputTokens: params.gatewayResponse.usage.outputTokens,
    embeddingTokens: params.gatewayResponse.usage.embeddingTokens,
    providerCostUsd: params.gatewayResponse.usage.providerCostUsd,
    marginMultiplier: rule.marginMultiplier,
    creditsCharged: chargedCredits,
    latencyMs: params.gatewayResponse.latencyMs,
    fallbackUsed: params.gatewayResponse.fallbackUsed,
    byokUsed: params.gatewayResponse.byokUsed,
    status: "success",
    createdAt: new Date(),
  });

  return { creditsCharged: chargedCredits, refundedCredits };
}

/**
 * Full refund on failed provider calls — users are NEVER charged when an operation errors.
 */
export async function refundCreditReservation(params: {
  reservationId?: string;
  userId: string;
  operationType: AiOperationType;
  reason: string;
}): Promise<void> {
  if (!params.reservationId) return;
  const [res] = await db
    .select()
    .from(creditReservations)
    .where(
      and(
        eq(creditReservations.id, params.reservationId),
        eq(creditReservations.status, "reserved")
      )
    )
    .limit(1);
  if (!res) return;

  await db
    .update(creditWallets)
    .set({
      reservedCredits: sql`GREATEST(0, ${creditWallets.reservedCredits} - ${res.estimatedCredits})`,
      updatedAt: new Date(),
    })
    .where(eq(creditWallets.id, res.walletId));

  await db
    .update(creditReservations)
    .set({ status: "refunded", actualCredits: 0, settledAt: new Date() })
    .where(eq(creditReservations.id, res.id));

  const win = getWindowKeys();
  await db
    .update(usageLimits)
    .set({
      activeConcurrent: sql`GREATEST(0, ${usageLimits.activeConcurrent} - 1)`,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(usageLimits.scopeType, "user"),
        eq(usageLimits.scopeId, params.userId),
        eq(usageLimits.windowKind, "hourly"),
        eq(usageLimits.windowKey, win.hourly)
      )
    );

  await db.insert(creditUsage).values({
    id: crypto.randomUUID(),
    walletId: res.walletId,
    userId: params.userId,
    reservationId: res.id,
    operationType: params.operationType,
    provider: "gateway",
    model: "failed",
    qualityTier: "balanced",
    providerCostUsd: 0,
    marginMultiplier: 0,
    creditsCharged: 0,
    latencyMs: 0,
    status: "refunded",
    errorMessage: params.reason.slice(0, 300),
    createdAt: new Date(),
  });
}

/**
 * Audited admin/top-up balance adjustment (idempotent).
 */
export async function grantOrAdjustCredits(params: {
  userId: string;
  amountCredits: number;
  type: "grant" | "topup" | "adjustment" | "expiry";
  reason: string;
  actorUserId?: string;
  idempotencyKey: string;
}): Promise<{ success: boolean; balanceAfter?: number; error?: string }> {
  const wallet = await getOrCreateCreditWallet(params.userId);
  const delta = Math.round(params.amountCredits);
  const nextBalance = Math.max(0, wallet.balanceCredits + delta);

  const [txExists] = await db
    .select({ id: creditTransactions.id })
    .from(creditTransactions)
    .where(eq(creditTransactions.idempotencyKey, params.idempotencyKey))
    .limit(1);
  if (txExists) {
    return { success: true, balanceAfter: wallet.balanceCredits };
  }

  await db
    .update(creditWallets)
    .set({
      balanceCredits: nextBalance,
      lifetimeGrantedCredits:
        delta > 0
          ? sql`${creditWallets.lifetimeGrantedCredits} + ${delta}`
          : creditWallets.lifetimeGrantedCredits,
      version: sql`${creditWallets.version} + 1`,
      updatedAt: new Date(),
    })
    .where(eq(creditWallets.id, wallet.id));

  await db.insert(creditTransactions).values({
    id: crypto.randomUUID(),
    walletId: wallet.id,
    userId: params.userId,
    idempotencyKey: params.idempotencyKey,
    type: params.type,
    amountCredits: delta,
    balanceAfter: nextBalance,
    reason: params.reason,
    actorUserId: params.actorUserId ?? null,
    createdAt: new Date(),
  });

  return { success: true, balanceAfter: nextBalance };
}

/**
 * Fetches complete customer Usage & Billing Dashboard data.
 */
export async function getUsageDashboardData(userId: string) {
  const wallet = await getOrCreateCreditWallet(userId);
  const [dbPlan] = await db
    .select()
    .from(subscriptionPlans)
    .where(eq(subscriptionPlans.id, wallet.planId))
    .limit(1);
  const plan = dbPlan ? { ...dbPlan, id: getPlanDefinition(dbPlan.id).id } : getPlanDefinition(wallet.planId);

  const [period] = await db
    .select()
    .from(billingPeriods)
    .where(and(eq(billingPeriods.walletId, wallet.id), eq(billingPeriods.status, "open")))
    .orderBy(desc(billingPeriods.periodStart))
    .limit(1);

  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const usageRows = await db
    .select()
    .from(creditUsage)
    .where(and(eq(creditUsage.userId, userId), gte(creditUsage.createdAt, thirtyDaysAgo)))
    .orderBy(desc(creditUsage.createdAt))
    .limit(200);

  const transactions = await db
    .select()
    .from(creditTransactions)
    .where(eq(creditTransactions.walletId, wallet.id))
    .orderBy(desc(creditTransactions.createdAt))
    .limit(40);

  const byFeatureMap = new Map<string, { operationType: string; credits: number; count: number; costUsd: number }>();
  const byModelMap = new Map<string, { model: string; provider: string; credits: number; tokens: number; count: number }>();

  for (const row of usageRows) {
    const f = byFeatureMap.get(row.operationType) ?? {
      operationType: row.operationType,
      credits: 0,
      count: 0,
      costUsd: 0,
    };
    f.credits += row.creditsCharged;
    f.count += 1;
    f.costUsd += row.providerCostUsd;
    byFeatureMap.set(row.operationType, f);

    const m = byModelMap.get(row.model) ?? {
      model: row.model,
      provider: row.provider,
      credits: 0,
      tokens: 0,
      count: 0,
    };
    m.credits += row.creditsCharged;
    m.tokens += row.inputTokens + row.outputTokens;
    m.count += 1;
    byModelMap.set(row.model, m);
  }

  const available = computeAvailableCredits(wallet.balanceCredits, wallet.reservedCredits);
  const totalTokens30d = usageRows.reduce((acc, r) => acc + r.inputTokens + r.outputTokens + r.embeddingTokens, 0);
  const totalRequests30d = usageRows.length;
  return {
    wallet: {
      id: wallet.id,
      planId: wallet.planId,
      planName: plan.name,
      balanceCredits: wallet.balanceCredits,
      reservedCredits: wallet.reservedCredits,
      availableCredits: available,
      monthlyAllowance: plan.monthlyCreditAllowance,
      lifetimeGrantedCredits: wallet.lifetimeGrantedCredits,
      lifetimeConsumedCredits: wallet.lifetimeConsumedCredits,
      totalTokens30d,
      totalRequests30d,
      byokAllowed: plan.byokAllowed,
      byokEnabled: wallet.byokEnabled,
      resetDate: period?.periodEnd?.toISOString() ?? null,
    },
    estimatedRemaining: {
      schemaChats: Math.floor(available / 8),
      nlToSql: Math.floor(available / 6),
      dashboards: Math.floor(available / 25),
      analyses: Math.floor(available / 60),
    },
    usageByFeature: Array.from(byFeatureMap.values()).sort((a, b) => b.credits - a.credits),
    usageByModel: Array.from(byModelMap.values()).sort((a, b) => b.credits - a.credits),
    transactions: transactions.map((t) => ({
      id: t.id,
      type: t.type,
      amountCredits: t.amountCredits,
      balanceAfter: t.balanceAfter,
      operationType: t.operationType,
      reason: t.reason,
      createdAt: t.createdAt.toISOString(),
    })),
    topUpHistory: transactions
      .filter((t) => t.type === "topup" || t.type === "grant")
      .map((t) => ({
        id: t.id,
        type: t.type,
        amountCredits: t.amountCredits,
        reason: t.reason,
        createdAt: t.createdAt.toISOString(),
      })),
  };
}
