import { eq } from "drizzle-orm";
import { db } from "@/src/db";
import { paymentOrders } from "@/src/db/schema";
import { ensurePaymentSchema, fulfillRazorpayOrder } from "./fulfill";

export interface RazorpayWebhookEnvelope {
  event: string;
  payload?: {
    payment?: {
      entity?: {
        id?: string;
        order_id?: string;
        method?: string;
        status?: string;
        error_code?: string | null;
        error_description?: string | null;
      };
    };
    order?: {
      entity?: {
        id?: string;
        status?: string;
      };
    };
  };
}

export async function processRazorpayWebhookEvent(params: {
  body: RazorpayWebhookEnvelope;
  webhookEventId?: string | null;
}): Promise<{
  handled: boolean;
  event: string;
  orderId?: string;
  status: string;
  alreadyFulfilled?: boolean;
}> {
  await ensurePaymentSchema();
  const { body, webhookEventId } = params;
  const event = body.event || "unknown";
  const paymentEntity = body.payload?.payment?.entity;
  const orderEntity = body.payload?.order?.entity;
  const razorpayOrderId = paymentEntity?.order_id || orderEntity?.id;

  if (!razorpayOrderId) {
    return { handled: false, event, status: "ignored_missing_order_id" };
  }

  const [order] = await db
    .select()
    .from(paymentOrders)
    .where(eq(paymentOrders.razorpayOrderId, razorpayOrderId))
    .limit(1);

  if (!order) {
    return { handled: false, event, orderId: razorpayOrderId, status: "order_not_found" };
  }

  if (event === "payment.captured" || event === "order.paid") {
    const paymentId = paymentEntity?.id || `pay_wh_${razorpayOrderId.slice(-10)}`;
    const res = await fulfillRazorpayOrder({
      order,
      razorpayPaymentId: paymentId,
      paymentMethod: paymentEntity?.method ?? order.paymentMethod,
      source: "webhook",
      webhookEventId: webhookEventId ?? `evt_${Date.now()}`,
    });
    return {
      handled: true,
      event,
      orderId: razorpayOrderId,
      status: res.alreadyFulfilled ? "already_fulfilled" : "fulfilled",
      alreadyFulfilled: res.alreadyFulfilled,
    };
  }

  if (event === "payment.failed") {
    const errMsg =
      paymentEntity?.error_description ||
      paymentEntity?.error_code ||
      "Payment failed on Razorpay gateway.";
    await db
      .update(paymentOrders)
      .set({
        ...(paymentEntity?.id ? { razorpayPaymentId: paymentEntity.id } : {}),
        status: order.fulfilledAt ? order.status : "failed",
        lastError: errMsg,
        webhookEventId: webhookEventId ?? `evt_${Date.now()}`,
        webhookStatus: "processed",
        updatedAt: new Date(),
      })
      .where(eq(paymentOrders.id, order.id));

    return {
      handled: true,
      event,
      orderId: razorpayOrderId,
      status: "marked_failed_for_recovery",
    };
  }

  return { handled: false, event, orderId: razorpayOrderId, status: "ignored_event" };
}
