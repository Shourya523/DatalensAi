import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  computeRazorpayOrderAmount,
  computeRazorpayPaymentHmac,
  computeRazorpayWebhookHmac,
  getRazorpayConfig,
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
} from "../razorpay";

describe("Razorpay Test Mode Gateway Security & Math", () => {
  it("computes integer INR paise accurately for Razorpay orders", () => {
    const out = computeRazorpayOrderAmount(39);
    assert.equal(out.currency, "INR");
    assert.equal(out.inrTotal, 39 * 85);
    assert.equal(out.amountSubunits, 39 * 85 * 100);
  });

  it("verifies payment signatures via timing-safe HMAC-SHA256 and rejects tampered inputs", () => {
    const secret = "rzp_test_secret_123";
    const orderId = "order_TestABC123";
    const paymentId = "pay_TestXYZ999";
    const validSig = computeRazorpayPaymentHmac(orderId, paymentId, secret);

    assert.equal(
      verifyRazorpayPaymentSignature({
        orderId,
        paymentId,
        signature: validSig,
        secret,
      }),
      true
    );

    assert.equal(
      verifyRazorpayPaymentSignature({
        orderId,
        paymentId: "pay_Tampered",
        signature: validSig,
        secret,
      }),
      false
    );
  });

  it("verifies webhook signatures on raw JSON payloads", () => {
    const webhookSecret = "whsec_test_12345";
    const rawBody = JSON.stringify({
      event: "payment.captured",
      payload: { payment: { entity: { id: "pay_1", order_id: "order_1" } } },
    });
    const sig = computeRazorpayWebhookHmac(rawBody, webhookSecret);

    assert.equal(
      verifyRazorpayWebhookSignature({
        rawBody,
        signature: sig,
        webhookSecret,
      }),
      true
    );

    assert.equal(
      verifyRazorpayWebhookSignature({
        rawBody: rawBody + " ",
        signature: sig,
        webhookSecret,
      }),
      false
    );
  });

  it("blocks rzp_live_ keys unless RAZORPAY_ALLOW_LIVE=true", () => {
    const prevId = process.env.RAZORPAY_KEY_ID;
    const prevSec = process.env.RAZORPAY_KEY_SECRET;
    const prevAllow = process.env.RAZORPAY_ALLOW_LIVE;
    try {
      process.env.RAZORPAY_KEY_ID = "rzp_live_blocked";
      process.env.RAZORPAY_KEY_SECRET = "live_secret";
      delete process.env.RAZORPAY_ALLOW_LIVE;

      const blocked = getRazorpayConfig();
      assert.equal(blocked.configured, false);
      assert.equal(blocked.isTestMode, true);
      assert.match(blocked.blockedReason ?? "", /blocked while testing/i);

      process.env.RAZORPAY_KEY_ID = "rzp_test_allowed";
      process.env.RAZORPAY_KEY_SECRET = "test_secret";
      const allowed = getRazorpayConfig();
      assert.equal(allowed.configured, true);
      assert.equal(allowed.isTestMode, true);
    } finally {
      if (prevId === undefined) delete process.env.RAZORPAY_KEY_ID;
      else process.env.RAZORPAY_KEY_ID = prevId;
      if (prevSec === undefined) delete process.env.RAZORPAY_KEY_SECRET;
      else process.env.RAZORPAY_KEY_SECRET = prevSec;
      if (prevAllow === undefined) delete process.env.RAZORPAY_ALLOW_LIVE;
      else process.env.RAZORPAY_ALLOW_LIVE = prevAllow;
    }
  });
});
