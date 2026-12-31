import { NextResponse } from "next/server";
import {
  getRazorpayConfig,
  verifyRazorpayWebhookSignature,
} from "@/src/lib/payments/razorpay";
import {
  processRazorpayWebhookEvent,
  type RazorpayWebhookEnvelope,
} from "@/src/lib/payments/webhook-handler";

/**
 * Razorpay Webhook receiver (`payment.captured`, `order.paid`, `payment.failed`).
 * Validates `x-razorpay-signature` against raw request body via timing-safe HMAC-SHA256.
 */
export async function POST(req: Request) {
  try {
    const rawBody = await req.text();
    const signature = req.headers.get("x-razorpay-signature") ?? "";
    const eventId = req.headers.get("x-razorpay-event-id");
    const config = getRazorpayConfig();

    if (!config.webhookSecret) {
      return NextResponse.json(
        { error: "RAZORPAY_WEBHOOK_SECRET is not configured." },
        { status: 500 }
      );
    }

    const valid = verifyRazorpayWebhookSignature({
      rawBody,
      signature,
      webhookSecret: config.webhookSecret,
    });

    if (!valid) {
      return NextResponse.json(
        { error: "Invalid Razorpay webhook signature." },
        { status: 401 }
      );
    }

    const body = JSON.parse(rawBody) as RazorpayWebhookEnvelope;
    const outcome = await processRazorpayWebhookEvent({
      body,
      webhookEventId: eventId,
    });

    return NextResponse.json({ ok: true, mode: config.isTestMode ? "test" : "live", ...outcome });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Webhook processing failed." },
      { status: 500 }
    );
  }
}
