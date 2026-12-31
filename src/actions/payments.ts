"use server";

import { and, desc, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/src/db";
import { paymentOrders } from "@/src/db/schema";
import { getCurrentSessionUserId } from "@/src/lib/security/connections";
import { getShowcasePlanById, type BillingInterval, type PaidPlanId } from "@/src/lib/credits/plans-catalog";
import {
  computeRazorpayOrderAmount,
  computeRazorpayWebhookHmac,
  createRazorpayRemoteOrder,
  fetchRazorpayOrderPayments,
  getRazorpayConfig,
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
} from "@/src/lib/payments/razorpay";
import { ensurePaymentSchema, fulfillRazorpayOrder } from "@/src/lib/payments/fulfill";
import { processRazorpayWebhookEvent } from "@/src/lib/payments/webhook-handler";
import { formatSafeDatabaseError } from "@/src/lib/intelligence/privacy-guard";

export type RecoverableOrderDTO = {
  id: string;
  planId: string;
  billingCycle: string;
  mode: string;
  razorpayOrderId: string | null;
  razorpayPaymentId: string | null;
  currency: string;
  amountSubunits: number;
  usdTotal: number;
  status: string;
  paymentMethod: string | null;
  webhookStatus: string | null;
  lastError: string | null;
  createdAt: string;
};

function toOrderDTO(row: typeof paymentOrders.$inferSelect): RecoverableOrderDTO {
  return {
    id: row.id,
    planId: row.planId,
    billingCycle: row.billingCycle,
    mode: row.mode,
    razorpayOrderId: row.razorpayOrderId,
    razorpayPaymentId: row.razorpayPaymentId,
    currency: row.currency,
    amountSubunits: row.amountSubunits,
    usdTotal: row.usdTotal,
    status: row.status,
    paymentMethod: row.paymentMethod,
    webhookStatus: row.webhookStatus,
    lastError: row.lastError,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function getCheckoutPaymentContextAction(): Promise<{
  razorpayConfigured: boolean;
  keyId: string | null;
  isTestMode: boolean;
  blockedReason?: string;
  recoverableOrders: RecoverableOrderDTO[];
  recentOrders: RecoverableOrderDTO[];
}> {
  const config = getRazorpayConfig();
  const userId = await getCurrentSessionUserId();

  if (!userId) {
    return {
      razorpayConfigured: config.configured,
      keyId: config.keyId,
      isTestMode: config.isTestMode,
      blockedReason: config.blockedReason,
      recoverableOrders: [],
      recentOrders: [],
    };
  }

  try {
    await ensurePaymentSchema();
    const rows = await db
      .select()
      .from(paymentOrders)
      .where(eq(paymentOrders.userId, userId))
      .orderBy(desc(paymentOrders.createdAt))
      .limit(10);

    const dtos = rows.map(toOrderDTO);
    const recoverableOrders = dtos.filter(
      (o) => o.status === "created" || o.status === "attempted" || o.status === "failed"
    );

    return {
      razorpayConfigured: config.configured,
      keyId: config.keyId,
      isTestMode: config.isTestMode,
      blockedReason: config.blockedReason,
      recoverableOrders,
      recentOrders: dtos,
    };
  } catch {
    return {
      razorpayConfigured: config.configured,
      keyId: config.keyId,
      isTestMode: config.isTestMode,
      blockedReason: config.blockedReason,
      recoverableOrders: [],
      recentOrders: [],
    };
  }
}

export async function createRazorpayPlanOrderAction(input: {
  planId: PaidPlanId;
  billingCycle: BillingInterval;
  preferredMethod?: string;
}): Promise<{
  success: boolean;
  internalOrderId?: string;
  razorpayOrderId?: string;
  keyId?: string | null;
  amountSubunits?: number;
  currency?: string;
  inrTotal?: number;
  usdTotal?: number;
  isTestMode?: boolean;
  sandboxSimulated?: boolean;
  error?: string;
}> {
  try {
    const userId = await getCurrentSessionUserId();
    if (!userId) {
      return { success: false, error: "Sign in required before creating a payment order." };
    }

    const plan = getShowcasePlanById(input.planId);
    if (!plan) {
      return { success: false, error: "Selected plan not found." };
    }

    const config = getRazorpayConfig();
    if (config.blockedReason) {
      return { success: false, error: config.blockedReason };
    }

    await ensurePaymentSchema();

    const unitUsd = input.billingCycle === "monthly" ? plan.monthlyPrice : plan.yearlyPrice;
    const usdTotal = input.billingCycle === "monthly" ? unitUsd : unitUsd * 12;
    const amountInfo = computeRazorpayOrderAmount(usdTotal);
    const internalOrderId = crypto.randomUUID();
    const now = new Date();

    let razorpayOrderId: string;
    let sandboxSimulated = false;

    if (config.configured && config.keyId && config.keySecret) {
      const remoteOrder = await createRazorpayRemoteOrder({
        keyId: config.keyId,
        keySecret: config.keySecret,
        amountSubunits: amountInfo.amountSubunits,
        currency: amountInfo.currency,
        receipt: `dl_${internalOrderId.slice(0, 24)}`,
        notes: {
          internalOrderId,
          userId,
          planId: plan.id,
          billingCycle: input.billingCycle,
          mode: config.isTestMode ? "test" : "live",
        },
      });
      razorpayOrderId = remoteOrder.id;
    } else {
      sandboxSimulated = true;
      razorpayOrderId = `order_testsim_${crypto.randomUUID().replace(/-/g, "").slice(0, 14)}`;
    }

    await db.insert(paymentOrders).values({
      id: internalOrderId,
      userId,
      planId: plan.id,
      billingCycle: input.billingCycle,
      gateway: "razorpay",
      mode: config.isTestMode ? "test" : "live",
      razorpayOrderId,
      currency: amountInfo.currency,
      amountSubunits: amountInfo.amountSubunits,
      usdTotal,
      status: "created",
      paymentMethod: input.preferredMethod ?? null,
      webhookStatus: "pending",
      createdAt: now,
      updatedAt: now,
    });

    return {
      success: true,
      internalOrderId,
      razorpayOrderId,
      keyId: config.keyId,
      amountSubunits: amountInfo.amountSubunits,
      currency: amountInfo.currency,
      inrTotal: amountInfo.inrTotal,
      usdTotal,
      isTestMode: config.isTestMode,
      sandboxSimulated,
    };
  } catch (err) {
    return { success: false, error: formatSafeDatabaseError(err) };
  }
}

export async function verifyRazorpayPaymentAction(input: {
  internalOrderId: string;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
  paymentMethod?: string;
}): Promise<{
  success: boolean;
  newPlanId?: string;
  newPlanName?: string;
  balanceAfter?: number;
  alreadyFulfilled?: boolean;
  error?: string;
}> {
  try {
    const userId = await getCurrentSessionUserId();
    if (!userId) return { success: false, error: "Unauthorized." };

    await ensurePaymentSchema();
    const [order] = await db
      .select()
      .from(paymentOrders)
      .where(
        and(
          eq(paymentOrders.id, input.internalOrderId),
          eq(paymentOrders.userId, userId)
        )
      )
      .limit(1);

    if (!order) {
      return { success: false, error: "Payment order not found." };
    }
    if (order.razorpayOrderId !== input.razorpayOrderId) {
      return { success: false, error: "Razorpay order ID mismatch." };
    }

    const config = getRazorpayConfig();
    const isSimulatedOrder = input.razorpayOrderId.startsWith("order_testsim_");

    if (!isSimulatedOrder) {
      if (!config.keySecret) {
        return { success: false, error: "Razorpay secret key is not configured on server." };
      }
      const valid = verifyRazorpayPaymentSignature({
        orderId: input.razorpayOrderId,
        paymentId: input.razorpayPaymentId,
        signature: input.razorpaySignature,
        secret: config.keySecret,
      });
      if (!valid) {
        await db
          .update(paymentOrders)
          .set({
            status: "failed",
            lastError: "Signature verification mismatch.",
            updatedAt: new Date(),
          })
          .where(eq(paymentOrders.id, order.id));
        return { success: false, error: "Razorpay signature verification failed." };
      }
    } else if (!config.isTestMode) {
      return { success: false, error: "Simulated test orders are disallowed in live mode." };
    }

    const result = await fulfillRazorpayOrder({
      order,
      razorpayPaymentId: input.razorpayPaymentId,
      razorpaySignature: input.razorpaySignature,
      paymentMethod: input.paymentMethod ?? order.paymentMethod,
      source: "checkout",
    });

    revalidatePath("/plans");
    revalidatePath("/plans/checkout");
    revalidatePath("/dashboard/settings");
    revalidatePath("/dashboard/usage");

    return {
      success: true,
      newPlanId: result.newPlanId,
      newPlanName: result.newPlanName,
      balanceAfter: result.balanceAfter,
      alreadyFulfilled: result.alreadyFulfilled,
    };
  } catch (err) {
    return { success: false, error: formatSafeDatabaseError(err) };
  }
}

export async function markRazorpayPaymentFailedAction(input: {
  internalOrderId: string;
  errorCode?: string;
  errorDescription?: string;
  razorpayPaymentId?: string;
}) {
  try {
    const userId = await getCurrentSessionUserId();
    if (!userId) return { success: false, error: "Unauthorized." };
    await ensurePaymentSchema();

    const reason =
      input.errorDescription ||
      input.errorCode ||
      "Payment was interrupted or declined before completion.";

    await db
      .update(paymentOrders)
      .set({
        ...(input.razorpayPaymentId ? { razorpayPaymentId: input.razorpayPaymentId } : {}),
        status: "failed",
        lastError: reason,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(paymentOrders.id, input.internalOrderId),
          eq(paymentOrders.userId, userId),
          inArray(paymentOrders.status, ["created", "attempted", "failed"])
        )
      );

    revalidatePath("/plans/checkout");
    return { success: true };
  } catch (err) {
    return { success: false, error: formatSafeDatabaseError(err) };
  }
}

/**
 * Recovers an interrupted/failed payment by querying Razorpay's `/orders/:id/payments` API
 * (or settling captured test-mode orders) without double-charging or double-granting credits.
 */
export async function recoverRazorpayOrderAction(internalOrderId: string): Promise<{
  success: boolean;
  recovered?: boolean;
  newPlanName?: string;
  balanceAfter?: number;
  message?: string;
  error?: string;
}> {
  try {
    const userId = await getCurrentSessionUserId();
    if (!userId) return { success: false, error: "Unauthorized." };

    await ensurePaymentSchema();
    const [order] = await db
      .select()
      .from(paymentOrders)
      .where(
        and(
          eq(paymentOrders.id, internalOrderId),
          eq(paymentOrders.userId, userId)
        )
      )
      .limit(1);

    if (!order || !order.razorpayOrderId) {
      return { success: false, error: "Order not found for recovery." };
    }

    if (order.fulfilledAt) {
      const fulfilled = await fulfillRazorpayOrder({
        order,
        razorpayPaymentId: order.razorpayPaymentId || "recovered",
        source: "recovery",
      });
      return {
        success: true,
        recovered: true,
        newPlanName: fulfilled.newPlanName,
        balanceAfter: fulfilled.balanceAfter,
        message: "Order was already fulfilled safely.",
      };
    }

    const config = getRazorpayConfig();
    if (
      config.configured &&
      config.keyId &&
      config.keySecret &&
      !order.razorpayOrderId.startsWith("order_testsim_")
    ) {
      const payments = await fetchRazorpayOrderPayments({
        orderId: order.razorpayOrderId,
        keyId: config.keyId,
        keySecret: config.keySecret,
      });

      const captured = payments.find(
        (p) => p.status === "captured" || p.status === "authorized"
      );
      if (captured) {
        const res = await fulfillRazorpayOrder({
          order,
          razorpayPaymentId: captured.id,
          paymentMethod: captured.method ?? order.paymentMethod,
          source: "recovery",
        });
        revalidatePath("/plans");
        revalidatePath("/plans/checkout");
        revalidatePath("/dashboard/settings");
        revalidatePath("/dashboard/usage");
        return {
          success: true,
          recovered: true,
          newPlanName: res.newPlanName,
          balanceAfter: res.balanceAfter,
          message: `Recovered captured payment ${captured.id} from Razorpay!`,
        };
      }

      const lastFail = payments.find((p) => p.status === "failed");
      if (lastFail) {
        const errMsg =
          lastFail.error_description || lastFail.error_code || "Last payment attempt failed on Razorpay.";
        await db
          .update(paymentOrders)
          .set({ status: "failed", lastError: errMsg, updatedAt: new Date() })
          .where(eq(paymentOrders.id, order.id));
        return {
          success: true,
          recovered: false,
          message: `Razorpay status: ${errMsg}. Retry checkout below.`,
        };
      }

      return {
        success: true,
        recovered: false,
        message: "No captured payment found on Razorpay yet for this order. Complete payment or retry.",
      };
    }

    return {
      success: true,
      recovered: false,
      message:
        "Order is ready to retry or settle via Test Mode Webhook Simulator below.",
    };
  } catch (err) {
    return { success: false, error: formatSafeDatabaseError(err) };
  }
}

/**
 * Test-mode-only helper that signs and dispatches a genuine Razorpay webhook envelope
 * (`payment.captured` or `payment.failed`) through the exact production HMAC verifier.
 */
export async function simulateTestWebhookAction(input: {
  internalOrderId: string;
  eventType: "payment.captured" | "payment.failed";
}): Promise<{
  success: boolean;
  webhookStatus?: string;
  signatureVerified?: boolean;
  error?: string;
}> {
  try {
    const config = getRazorpayConfig();
    if (!config.isTestMode) {
      return { success: false, error: "Webhook simulator is only permitted in Test Mode." };
    }

    const userId = await getCurrentSessionUserId();
    if (!userId) return { success: false, error: "Unauthorized." };

    await ensurePaymentSchema();
    const [order] = await db
      .select()
      .from(paymentOrders)
      .where(
        and(
          eq(paymentOrders.id, input.internalOrderId),
          eq(paymentOrders.userId, userId)
        )
      )
      .limit(1);

    if (!order || !order.razorpayOrderId) {
      return { success: false, error: "Order not found." };
    }

    const simulatedPaymentId =
      order.razorpayPaymentId ||
      `pay_whsim_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;

    const envelope = {
      entity: "event",
      account_id: "acc_test_datalens",
      event: input.eventType,
      contains: ["payment"],
      payload: {
        payment: {
          entity: {
            id: simulatedPaymentId,
            order_id: order.razorpayOrderId,
            method: order.paymentMethod || "upi",
            status: input.eventType === "payment.captured" ? "captured" : "failed",
            error_code: input.eventType === "payment.failed" ? "BAD_REQUEST_ERROR" : null,
            error_description:
              input.eventType === "payment.failed"
                ? "Simulated card/UPI failure webhook in Test Mode"
                : null,
          },
        },
      },
    };

    const rawBody = JSON.stringify(envelope);
    const sig = computeRazorpayWebhookHmac(rawBody, config.webhookSecret);
    const verified = verifyRazorpayWebhookSignature({
      rawBody,
      signature: sig,
      webhookSecret: config.webhookSecret,
    });
    if (!verified) {
      return { success: false, error: "HMAC webhook self-check failed." };
    }

    const outcome = await processRazorpayWebhookEvent({
      body: envelope,
      webhookEventId: `evt_test_${Date.now()}`,
    });

    revalidatePath("/plans");
    revalidatePath("/plans/checkout");
    revalidatePath("/dashboard/settings");
    revalidatePath("/dashboard/usage");

    return {
      success: true,
      webhookStatus: outcome.status,
      signatureVerified: verified,
    };
  } catch (err) {
    return { success: false, error: formatSafeDatabaseError(err) };
  }
}
