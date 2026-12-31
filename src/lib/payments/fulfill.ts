import { eq, sql } from "drizzle-orm";
import { db } from "@/src/db";
import { creditTransactions, creditWallets, paymentOrders } from "@/src/db/schema";
import { getPlanDefinition } from "@/src/lib/credits/core";
import { getOrCreateCreditWallet } from "@/src/lib/credits/service";

let paymentSchemaPromise: Promise<void> | null = null;

/**
 * Ensures `payment_orders` table exists even before manual `drizzle-kit push`.
 */
export async function ensurePaymentSchema(): Promise<void> {
  if (!paymentSchemaPromise) {
    paymentSchemaPromise = db
      .execute(
        sql`
          CREATE TABLE IF NOT EXISTS "payment_orders" (
            "id" text PRIMARY KEY NOT NULL,
            "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
            "plan_id" text NOT NULL,
            "billing_cycle" text NOT NULL DEFAULT 'monthly',
            "gateway" text NOT NULL DEFAULT 'razorpay',
            "mode" text NOT NULL DEFAULT 'test',
            "razorpay_order_id" text UNIQUE,
            "razorpay_payment_id" text,
            "razorpay_signature" text,
            "currency" text NOT NULL DEFAULT 'INR',
            "amount_subunits" integer NOT NULL,
            "usd_total" real NOT NULL,
            "status" text NOT NULL DEFAULT 'created',
            "payment_method" text,
            "webhook_event_id" text,
            "webhook_status" text DEFAULT 'pending',
            "last_error" text,
            "fulfilled_at" timestamp,
            "created_at" timestamp DEFAULT now() NOT NULL,
            "updated_at" timestamp DEFAULT now() NOT NULL
          );
          CREATE INDEX IF NOT EXISTS "idx_payment_orders_user" ON "payment_orders" ("user_id", "created_at");
          CREATE INDEX IF NOT EXISTS "idx_payment_orders_status" ON "payment_orders" ("status");
        `
      )
      .then(() => undefined)
      .catch(() => {
        paymentSchemaPromise = null;
      });
  }
  await paymentSchemaPromise;
}

/**
 * Idempotently fulfills a verified or webhook-captured Razorpay order.
 * Safe when both checkout callback and webhook fire concurrently.
 */
export async function fulfillRazorpayOrder(params: {
  order: typeof paymentOrders.$inferSelect;
  razorpayPaymentId: string;
  razorpaySignature?: string | null;
  paymentMethod?: string | null;
  source: "checkout" | "webhook" | "recovery";
  webhookEventId?: string | null;
}): Promise<{
  alreadyFulfilled: boolean;
  newPlanId: string;
  newPlanName: string;
  balanceAfter: number;
}> {
  await ensurePaymentSchema();
  const { order } = params;
  const targetPlan = getPlanDefinition(order.planId);
  const wallet = await getOrCreateCreditWallet(order.userId);

  if (order.fulfilledAt) {
    // Still update webhook telemetry if this was the delayed webhook arriving after checkout verify
    if (params.source === "webhook" && params.webhookEventId) {
      await db
        .update(paymentOrders)
        .set({
          webhookEventId: params.webhookEventId,
          webhookStatus: "processed",
          updatedAt: new Date(),
        })
        .where(eq(paymentOrders.id, order.id));
    }
    return {
      alreadyFulfilled: true,
      newPlanId: targetPlan.id,
      newPlanName: targetPlan.name,
      balanceAfter: wallet.balanceCredits,
    };
  }

  const now = new Date();
  const nextStatus = params.source === "recovery" ? "recovered" : "paid";
  const nextBalance =
    targetPlan.monthlyCreditAllowance > wallet.balanceCredits
      ? targetPlan.monthlyCreditAllowance
      : wallet.balanceCredits;
  const creditDelta = nextBalance - wallet.balanceCredits;
  const previousPlan = getPlanDefinition(wallet.planId);

  await db
    .update(paymentOrders)
    .set({
      razorpayPaymentId: params.razorpayPaymentId,
      ...(params.razorpaySignature ? { razorpaySignature: params.razorpaySignature } : {}),
      ...(params.paymentMethod ? { paymentMethod: params.paymentMethod } : {}),
      ...(params.webhookEventId ? { webhookEventId: params.webhookEventId } : {}),
      ...(params.source === "webhook" ? { webhookStatus: "processed" } : {}),
      status: nextStatus,
      lastError: null,
      fulfilledAt: now,
      updatedAt: now,
    })
    .where(eq(paymentOrders.id, order.id));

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

  await db
    .insert(creditTransactions)
    .values({
      id: crypto.randomUUID(),
      walletId: wallet.id,
      userId: order.userId,
      idempotencyKey: `razorpay-fulfill:${order.id}`,
      type: "grant",
      amountCredits: creditDelta,
      balanceAfter: nextBalance,
      reason: `Razorpay (${order.mode.toUpperCase()} · ${params.source}) switched ${previousPlan.name} -> ${targetPlan.name} [${params.razorpayPaymentId}]`,
      actorUserId: order.userId,
      createdAt: now,
    })
    .onConflictDoNothing({ target: creditTransactions.idempotencyKey });

  return {
    alreadyFulfilled: false,
    newPlanId: targetPlan.id,
    newPlanName: targetPlan.name,
    balanceAfter: nextBalance,
  };
}
