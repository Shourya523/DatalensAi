import crypto from "crypto";

export const USD_TO_INR_RATE = 85;

export interface RazorpayRuntimeConfig {
  configured: boolean;
  keyId: string | null;
  keySecret: string | null;
  webhookSecret: string;
  isTestMode: boolean;
  blockedReason?: string;
}

/**
 * Resolves Razorpay configuration safely and blocks live keys (`rzp_live_...`)
 * unless `RAZORPAY_ALLOW_LIVE=true` is explicitly configured.
 */
export function getRazorpayConfig(): RazorpayRuntimeConfig {
  const keyId = (process.env.RAZORPAY_KEY_ID || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || "").trim();
  const keySecret = (process.env.RAZORPAY_KEY_SECRET || "").trim();
  const webhookSecret =
    (process.env.RAZORPAY_WEBHOOK_SECRET || "").trim() ||
    (process.env.NODE_ENV !== "production" ? "datalens_test_webhook_secret" : "");

  if (keyId.startsWith("rzp_live_") && process.env.RAZORPAY_ALLOW_LIVE !== "true") {
    return {
      configured: false,
      keyId: null,
      keySecret: null,
      webhookSecret,
      isTestMode: true,
      blockedReason:
        "Live Razorpay keys (rzp_live_*) are blocked while testing. Use rzp_test_* keys or set RAZORPAY_ALLOW_LIVE=true when ready for production.",
    };
  }

  const configured = Boolean(keyId && keySecret);
  const isTestMode = !configured || keyId.startsWith("rzp_test_");

  return {
    configured,
    keyId: configured ? keyId : null,
    keySecret: configured ? keySecret : null,
    webhookSecret,
    isTestMode,
  };
}

/**
 * Converts a USD plan price into integer INR paise (1 INR = 100 paise) for Razorpay orders.
 */
export function computeRazorpayOrderAmount(usdTotal: number): {
  currency: "INR";
  inrTotal: number;
  amountSubunits: number;
} {
  const inrTotal = Math.max(100, Math.round(usdTotal * USD_TO_INR_RATE));
  return {
    currency: "INR",
    inrTotal,
    amountSubunits: inrTotal * 100,
  };
}

function timingSafeHexEqual(a: string, b: string): boolean {
  const normA = a.trim().toLowerCase();
  const normB = b.trim().toLowerCase();
  if (normA.length === 0 || normA.length !== normB.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(normA, "utf8"), Buffer.from(normB, "utf8"));
  } catch {
    return false;
  }
}

export function computeRazorpayPaymentHmac(
  orderId: string,
  paymentId: string,
  secret: string
): string {
  return crypto
    .createHmac("sha256", secret)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");
}

export function verifyRazorpayPaymentSignature(params: {
  orderId: string;
  paymentId: string;
  signature: string;
  secret: string;
}): boolean {
  if (!params.orderId || !params.paymentId || !params.signature || !params.secret) {
    return false;
  }
  const expected = computeRazorpayPaymentHmac(
    params.orderId,
    params.paymentId,
    params.secret
  );
  return timingSafeHexEqual(expected, params.signature);
}

export function computeRazorpayWebhookHmac(rawBody: string, webhookSecret: string): string {
  return crypto
    .createHmac("sha256", webhookSecret)
    .update(rawBody)
    .digest("hex");
}

export function verifyRazorpayWebhookSignature(params: {
  rawBody: string;
  signature: string;
  webhookSecret: string;
}): boolean {
  if (!params.rawBody || !params.signature || !params.webhookSecret) {
    return false;
  }
  const expected = computeRazorpayWebhookHmac(params.rawBody, params.webhookSecret);
  return timingSafeHexEqual(expected, params.signature);
}

export async function createRazorpayRemoteOrder(params: {
  keyId: string;
  keySecret: string;
  amountSubunits: number;
  currency: string;
  receipt: string;
  notes: Record<string, string>;
}): Promise<{ id: string; amount: number; currency: string; status: string }> {
  const auth = Buffer.from(`${params.keyId}:${params.keySecret}`).toString("base64");
  const res = await fetch("https://api.razorpay.com/v1/orders", {
    method: "POST",
    headers: {
      Authorization: `Basic ${auth}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      amount: params.amountSubunits,
      currency: params.currency,
      receipt: params.receipt.slice(0, 40),
      notes: params.notes,
    }),
  });

  const payload = (await res.json().catch(() => ({}))) as {
    id?: string;
    amount?: number;
    currency?: string;
    status?: string;
    error?: { description?: string; reason?: string };
  };
  if (!res.ok || !payload.id) {
    throw new Error(
      payload.error?.description ||
        payload.error?.reason ||
        `Razorpay order creation failed (${res.status}).`
    );
  }

  return {
    id: payload.id,
    amount: payload.amount ?? params.amountSubunits,
    currency: payload.currency ?? params.currency,
    status: payload.status ?? "created",
  };
}

export interface RazorpayRemotePayment {
  id: string;
  order_id: string;
  status: string; // created | authorized | captured | refunded | failed
  method?: string;
  error_code?: string | null;
  error_description?: string | null;
}

export async function fetchRazorpayOrderPayments(params: {
  orderId: string;
  keyId: string;
  keySecret: string;
}): Promise<RazorpayRemotePayment[]> {
  const auth = Buffer.from(`${params.keyId}:${params.keySecret}`).toString("base64");
  const res = await fetch(
    `https://api.razorpay.com/v1/orders/${encodeURIComponent(params.orderId)}/payments`,
    {
      headers: {
        Authorization: `Basic ${auth}`,
      },
      cache: "no-store",
    }
  );
  if (!res.ok) return [];
  const data = (await res.json().catch(() => ({}))) as { items?: RazorpayRemotePayment[] };
  return Array.isArray(data.items) ? data.items : [];
}
