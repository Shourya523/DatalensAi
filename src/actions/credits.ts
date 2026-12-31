"use server";

import { and, desc, eq, gte } from "drizzle-orm";
import { db } from "@/src/db";
import {
  aiModelConfigs,
  creditPricingRules,
  creditUsage,
  creditWallets,
  customerByokKeys,
  subscriptionPlans,
  user,
} from "@/src/db/schema";
import { auth } from "@/src/lib/auth-server";
import { headers } from "next/headers";
import { getCurrentSessionUserId } from "@/src/lib/security/connections";
import { encryptCredential } from "@/src/lib/security/credentials";
import { estimateOperationCost, DEFAULT_MODEL_CATALOG } from "@/src/lib/gateway/models";
import type { AiOperationType, AiProvider } from "@/src/lib/gateway/types";
import {
  DEFAULT_CREDIT_PLANS,
  DEFAULT_PRICING_RULES,
  getPlanDefinition,
  getPricingRule,
  isCreditChargedOperation,
} from "@/src/lib/credits/core";
import { getOrCreateCreditWallet, getUsageDashboardData, grantOrAdjustCredits } from "@/src/lib/credits/service";
import { creditTransactions } from "@/src/db/schema";
import { revalidatePath } from "next/cache";
import { formatSafeDatabaseError } from "@/src/lib/intelligence/privacy-guard";
import { z } from "zod";

/**
 * Checks whether the current authenticated user is a Platform Admin.
 * Configured via server-only `PLATFORM_ADMIN_EMAILS` env var (comma-separated).
 * Never trusts any client-supplied role/flag.
 */
async function requirePlatformAdmin(): Promise<{ userId: string; email: string } | null> {
  const session = await auth.api.getSession({ headers: await headers() });
  const email = session?.user?.email?.trim().toLowerCase();
  const userId = session?.user?.id;
  if (!userId || !email) return null;

  const allowRaw = process.env.PLATFORM_ADMIN_EMAILS?.trim() ?? "";
  if (!allowRaw) {
    // Allow access strictly in non-production local dev when env isn't set
    if (process.env.NODE_ENV !== "production") {
      return { userId, email };
    }
    return null;
  }
  const allowed = allowRaw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return allowed.includes(email) ? { userId, email } : null;
}

export async function isCurrentUserPlatformAdminAction(): Promise<boolean> {
  return Boolean(await requirePlatformAdmin());
}

export async function listPlansAction() {
  try {
    const dbPlans = await db.select().from(subscriptionPlans);
    return {
      success: true,
      plans: dbPlans.length > 0 ? dbPlans : DEFAULT_CREDIT_PLANS,
    };
  } catch {
    return { success: true, plans: DEFAULT_CREDIT_PLANS };
  }
}

export async function getCurrentPlanBillingStateAction(): Promise<{
  authenticated: boolean;
  currentPlanId: string | null;
  currentPlanName: string | null;
  hasPaidPlan: boolean;
  availableCredits: number;
  userName: string | null;
  userEmail: string | null;
}> {
  try {
    const session = await auth.api.getSession({ headers: await headers() });
    const userId = session?.user?.id;
    if (!userId) {
      return {
        authenticated: false,
        currentPlanId: null,
        currentPlanName: null,
        hasPaidPlan: false,
        availableCredits: 0,
        userName: null,
        userEmail: null,
      };
    }

    const wallet = await getOrCreateCreditWallet(userId);
    const planDef = getPlanDefinition(wallet.planId);
    return {
      authenticated: true,
      currentPlanId: planDef.id,
      currentPlanName: planDef.name,
      hasPaidPlan: planDef.id !== "free",
      availableCredits: Math.max(0, wallet.balanceCredits - wallet.reservedCredits),
      userName: session.user.name ?? null,
      userEmail: session.user.email ?? null,
    };
  } catch {
    return {
      authenticated: false,
      currentPlanId: null,
      currentPlanName: null,
      hasPaidPlan: false,
      availableCredits: 0,
      userName: null,
      userEmail: null,
    };
  }
}

const CheckoutPlanSchema = z.object({
  planId: z.enum(["starter", "pro", "business", "enterprise"]),
  billingCycle: z.enum(["monthly", "yearly"]),
  paymentMethodLabel: z.string().trim().min(2).max(120),
});

export async function switchUserPlanCheckoutAction(input: {
  planId: "starter" | "pro" | "business" | "enterprise";
  billingCycle: "monthly" | "yearly";
  paymentMethodLabel: string;
}): Promise<{
  success: boolean;
  newPlanId?: string;
  newPlanName?: string;
  balanceAfter?: number;
  error?: string;
}> {
  try {
    const userId = await getCurrentSessionUserId();
    if (!userId) {
      return { success: false, error: "Please sign in before confirming a plan change." };
    }

    const parsed = CheckoutPlanSchema.safeParse(input);
    if (!parsed.success) {
      return { success: false, error: "Invalid plan or payment details." };
    }

    const targetPlan = getPlanDefinition(parsed.data.planId);
    const wallet = await getOrCreateCreditWallet(userId);
    const previousPlan = getPlanDefinition(wallet.planId);

    const nextBalance =
      targetPlan.monthlyCreditAllowance > wallet.balanceCredits
        ? targetPlan.monthlyCreditAllowance
        : wallet.balanceCredits;
    const creditDelta = nextBalance - wallet.balanceCredits;

    const now = new Date();
    await db
      .update(creditWallets)
      .set({
        planId: targetPlan.id,
        balanceCredits: nextBalance,
        byokEnabled: targetPlan.byokAllowed,
        lifetimeGrantedCredits:
          creditDelta > 0
            ? wallet.lifetimeGrantedCredits + creditDelta
            : wallet.lifetimeGrantedCredits,
        version: wallet.version + 1,
        updatedAt: now,
      })
      .where(eq(creditWallets.id, wallet.id));

    await db.insert(creditTransactions).values({
      id: crypto.randomUUID(),
      walletId: wallet.id,
      userId,
      idempotencyKey: `plan-checkout:${userId}:${targetPlan.id}:${Date.now()}`,
      type: "grant",
      amountCredits: creditDelta,
      balanceAfter: nextBalance,
      reason: `Plan switched from ${previousPlan.name} to ${targetPlan.name} (${parsed.data.billingCycle}) via ${parsed.data.paymentMethodLabel}`,
      actorUserId: userId,
      createdAt: now,
    });

    revalidatePath("/plans");
    revalidatePath("/plans/checkout");
    revalidatePath("/dashboard/settings");
    revalidatePath("/dashboard/usage");

    return {
      success: true,
      newPlanId: targetPlan.id,
      newPlanName: targetPlan.name,
      balanceAfter: nextBalance,
    };
  } catch (err) {
    return { success: false, error: formatSafeDatabaseError(err) };
  }
}

export async function estimateOperationCreditsAction(
  operationType: AiOperationType,
  promptText?: string
) {
  const rule = getPricingRule(operationType);
  if (!isCreditChargedOperation(operationType)) {
    return {
      success: true,
      isBillable: false,
      estimatedCredits: 0,
      label: "Free operation — 0 credits",
    };
  }
  const est = estimateOperationCost({
    operationType,
    promptText,
    marginMultiplier: rule.marginMultiplier,
    creditValueUsd: rule.creditValueUsd,
  });
  return {
    success: true,
    isBillable: true,
    estimatedCredits: Math.max(rule.minCredits, Math.min(rule.maxCredits, est.estimatedCredits)),
    selectedModel: est.selectedModel,
    label: `This operation is expected to consume approximately ${est.estimatedCredits} credits.`,
  };
}

export async function getUsageDashboardAction() {
  try {
    const userId = await getCurrentSessionUserId();
    if (!userId) return { success: false, error: "Sign in to view usage and credits." };

    const data = await getUsageDashboardData(userId);
    const byokKeys = await db
      .select({
        id: customerByokKeys.id,
        provider: customerByokKeys.provider,
        keyHint: customerByokKeys.keyHint,
        isActive: customerByokKeys.isActive,
        updatedAt: customerByokKeys.updatedAt,
      })
      .from(customerByokKeys)
      .where(eq(customerByokKeys.userId, userId));

    return {
      success: true,
      data: {
        ...data,
        pricingRules: DEFAULT_PRICING_RULES,
        byokKeys: byokKeys.map((k) => ({ ...k, updatedAt: k.updatedAt.toISOString() })),
      },
    };
  } catch (err) {
    return { success: false, error: formatSafeDatabaseError(err) };
  }
}

const SaveByokSchema = z.object({
  provider: z.enum(["openai", "anthropic", "gemini", "groq", "litellm"]),
  apiKey: z.string().min(10).max(300),
});

export async function saveByokKeyAction(input: { provider: AiProvider; apiKey: string }) {
  try {
    const userId = await getCurrentSessionUserId();
    if (!userId) return { success: false, error: "Unauthorized." };

    const parsed = SaveByokSchema.safeParse(input);
    if (!parsed.success) return { success: false, error: "Invalid provider or API key format." };

    const trimmed = parsed.data.apiKey.trim();
    const encryptedApiKey = encryptCredential(trimmed);
    const keyHint = `…${trimmed.slice(-4)}`;
    const now = new Date();

    await db
      .insert(customerByokKeys)
      .values({
        id: crypto.randomUUID(),
        userId,
        provider: parsed.data.provider,
        encryptedApiKey,
        keyHint,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [customerByokKeys.userId, customerByokKeys.provider],
        set: { encryptedApiKey, keyHint, isActive: true, updatedAt: now },
      });

    return { success: true, keyHint };
  } catch (err) {
    return { success: false, error: formatSafeDatabaseError(err) };
  }
}

export async function deleteByokKeyAction(provider: string) {
  try {
    const userId = await getCurrentSessionUserId();
    if (!userId) return { success: false, error: "Unauthorized." };

    await db
      .delete(customerByokKeys)
      .where(and(eq(customerByokKeys.userId, userId), eq(customerByokKeys.provider, provider)));
    return { success: true };
  } catch (err) {
    return { success: false, error: formatSafeDatabaseError(err) };
  }
}

// ── GLOBAL ADMINISTRATION (Strictly Admin-Gated) ──────────────────────

export async function adminGetPlatformOverviewAction() {
  const admin = await requirePlatformAdmin();
  if (!admin) return { success: false, error: "Platform administrator access required." };

  try {
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const [usageRows, wallets, models, dbPlans, dbRules, failedRows] = await Promise.all([
      db
        .select()
        .from(creditUsage)
        .where(gte(creditUsage.createdAt, thirtyDaysAgo))
        .orderBy(desc(creditUsage.createdAt))
        .limit(500),
      db
        .select({
          walletId: creditWallets.id,
          userId: creditWallets.userId,
          email: user.email,
          planId: creditWallets.planId,
          balanceCredits: creditWallets.balanceCredits,
          reservedCredits: creditWallets.reservedCredits,
          lifetimeConsumedCredits: creditWallets.lifetimeConsumedCredits,
        })
        .from(creditWallets)
        .leftJoin(user, eq(creditWallets.userId, user.id))
        .limit(50),
      db.select().from(aiModelConfigs),
      db.select().from(subscriptionPlans),
      db.select().from(creditPricingRules),
      db
        .select()
        .from(creditUsage)
        .where(eq(creditUsage.status, "refunded"))
        .orderBy(desc(creditUsage.createdAt))
        .limit(25),
    ]);

    const totalCostUsd = usageRows.reduce((acc, r) => acc + r.providerCostUsd, 0);
    const totalCredits = usageRows.reduce((acc, r) => acc + r.creditsCharged, 0);
    const impliedRevenueUsd = totalCredits * 0.001; // baseline $0.001/credit

    return {
      success: true,
      data: {
        summary: {
          totalRequests30d: usageRows.length,
          totalProviderCostUsd: Number(totalCostUsd.toFixed(6)),
          totalCreditsCharged: totalCredits,
          impliedRevenueUsd: Number(impliedRevenueUsd.toFixed(4)),
          grossMarginPct:
            impliedRevenueUsd > 0
              ? Number((((impliedRevenueUsd - totalCostUsd) / impliedRevenueUsd) * 100).toFixed(1))
              : 0,
          activeWallets: wallets.length,
        },
        wallets,
        models: models.length > 0 ? models : DEFAULT_MODEL_CATALOG,
        plans: dbPlans.length > 0 ? dbPlans : DEFAULT_CREDIT_PLANS,
        pricingRules: dbRules.length > 0 ? dbRules : DEFAULT_PRICING_RULES,
        failedRequests: failedRows.map((f) => ({
          id: f.id,
          operationType: f.operationType,
          model: f.model,
          errorMessage: f.errorMessage,
          createdAt: f.createdAt.toISOString(),
        })),
        gatewayMode: process.env.LITELLM_BASE_URL ? "LiteLLM Proxy" : "Direct Multi-Provider",
      },
    };
  } catch (err) {
    return { success: false, error: formatSafeDatabaseError(err) };
  }
}

export async function adminAdjustCreditsAction(input: {
  targetUserId: string;
  amountCredits: number;
  reason: string;
}) {
  const admin = await requirePlatformAdmin();
  if (!admin) return { success: false, error: "Platform administrator access required." };
  if (!input.reason.trim()) return { success: false, error: "Audit reason is required." };

  const res = await grantOrAdjustCredits({
    userId: input.targetUserId,
    amountCredits: input.amountCredits,
    type: "adjustment",
    reason: `[Admin ${admin.email}] ${input.reason.trim()}`,
    actorUserId: admin.userId,
    idempotencyKey: `admin-adj:${admin.userId}:${input.targetUserId}:${Date.now()}`,
  });
  return res;
}

export async function adminUpdateModelConfigAction(input: {
  id: string;
  provider: string;
  displayName: string;
  qualityTier: "fast" | "balanced" | "reasoning";
  inputCostPer1mUsd: number;
  outputCostPer1mUsd: number;
  priority: number;
  isEnabled: boolean;
}) {
  const admin = await requirePlatformAdmin();
  if (!admin) return { success: false, error: "Platform administrator access required." };

  try {
    await db
      .insert(aiModelConfigs)
      .values({ ...input, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: aiModelConfigs.id,
        set: {
          provider: input.provider,
          displayName: input.displayName,
          qualityTier: input.qualityTier,
          inputCostPer1mUsd: input.inputCostPer1mUsd,
          outputCostPer1mUsd: input.outputCostPer1mUsd,
          priority: input.priority,
          isEnabled: input.isEnabled,
          updatedAt: new Date(),
        },
      });
    return { success: true };
  } catch (err) {
    return { success: false, error: formatSafeDatabaseError(err) };
  }
}
