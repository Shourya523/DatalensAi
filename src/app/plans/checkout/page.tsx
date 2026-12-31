"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ChevronDown,
  CreditCard,
  FlaskConical,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Webhook,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { getCurrentPlanBillingStateAction } from "@/src/actions/credits";
import {
  createRazorpayPlanOrderAction,
  getCheckoutPaymentContextAction,
  markRazorpayPaymentFailedAction,
  recoverRazorpayOrderAction,
  simulateTestWebhookAction,
  verifyRazorpayPaymentAction,
  type RecoverableOrderDTO,
} from "@/src/actions/payments";
import { authClient } from "@/src/components/landing/auth";
import { useNavLoadingHold } from "@/src/hooks/use-nav-loading-hold";
import {
  getPlanTierRank,
  getShowcasePlanById,
  SHOWCASE_PLANS,
  type BillingInterval,
} from "@/src/lib/credits/plans-catalog";
import { Button } from "@/src/components/ui/button";
import { Input } from "@/src/components/ui/input";
import { cn } from "@/src/lib/utils";

type PaymentKind = "upi" | "card" | "invoice";

interface RazorpaySuccessResponse {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}

interface RazorpayFailureResponse {
  error?: {
    code?: string;
    description?: string;
    metadata?: {
      payment_id?: string;
      order_id?: string;
    };
  };
}

interface RazorpayCheckoutInstance {
  open: () => void;
  on: (event: string, cb: (resp: RazorpayFailureResponse) => void) => void;
}

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => RazorpayCheckoutInstance;
  }
}

const USD_TO_INR_RATE = 85;

function loadRazorpayCheckoutScript(): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(false);
  if (window.Razorpay) return Promise.resolve(true);

  return new Promise((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://checkout.razorpay.com/v1/checkout.js"]'
    );
    if (existing) {
      existing.addEventListener("load", () => resolve(Boolean(window.Razorpay)), {
        once: true,
      });
      existing.addEventListener("error", () => resolve(false), { once: true });
      return;
    }

    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.onload = () => resolve(Boolean(window.Razorpay));
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

function CheckoutPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const planSpec = getShowcasePlanById(searchParams.get("plan")) ?? SHOWCASE_PLANS[1];
  const billing: BillingInterval =
    searchParams.get("billing") === "yearly" ? "yearly" : "monthly";

  const [loading, setLoading] = useState(true);
  const [paying, setPaying] = useState(false);
  const [recoveringOrderId, setRecoveringOrderId] = useState<string | null>(null);
  const [simulatingOrderId, setSimulatingOrderId] = useState<string | null>(null);
  const [showWebhookGuide, setShowWebhookGuide] = useState(false);

  const [completed, setCompleted] = useState<{
    planName: string;
    balanceAfter: number;
    paymentId?: string;
    via?: string;
  } | null>(null);

  const [activeSandboxOrder, setActiveSandboxOrder] = useState<{
    internalOrderId: string;
    razorpayOrderId: string;
    inrTotal: number;
    usdTotal: number;
  } | null>(null);

  const [billingState, setBillingState] = useState<
    Awaited<ReturnType<typeof getCurrentPlanBillingStateAction>>
  >({
    authenticated: false,
    currentPlanId: null,
    currentPlanName: null,
    hasPaidPlan: false,
    availableCredits: 0,
    userName: null,
    userEmail: null,
  });

  const [paymentCtx, setPaymentCtx] = useState<{
    razorpayConfigured: boolean;
    keyId: string | null;
    isTestMode: boolean;
    blockedReason?: string;
    recoverableOrders: RecoverableOrderDTO[];
    recentOrders: RecoverableOrderDTO[];
  }>({
    razorpayConfigured: false,
    keyId: null,
    isTestMode: true,
    recoverableOrders: [],
    recentOrders: [],
  });

  // Saved / editable payment method
  const [paymentKind, setPaymentKind] = useState<PaymentKind>("card");
  const [cardLast4, setCardLast4] = useState("4242");
  const [upiId, setUpiId] = useState("ansh@okicici");
  const [companyBilling, setCompanyBilling] = useState("Corporate Invoice (Net-30)");
  const [editingPayment, setEditingPayment] = useState(false);

  useNavLoadingHold(
    loading ||
      paying ||
      recoveringOrderId !== null ||
      simulatingOrderId !== null
  );

  const refreshContext = useCallback(async () => {
    const [billingRes, ctxRes] = await Promise.all([
      getCurrentPlanBillingStateAction(),
      getCheckoutPaymentContextAction(),
    ]);
    setBillingState(billingRes);
    setPaymentCtx(ctxRes);
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([
      getCurrentPlanBillingStateAction(),
      getCheckoutPaymentContextAction(),
    ])
      .then(([billingRes, ctxRes]) => {
        if (!active) return;
        setBillingState(billingRes);
        setPaymentCtx(ctxRes);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const monthlyUnitPrice =
    billing === "monthly" ? planSpec.monthlyPrice : planSpec.yearlyPrice;
  const totalDue = billing === "monthly" ? monthlyUnitPrice : monthlyUnitPrice * 12;
  const subtotal = Number((totalDue / 1.18).toFixed(2));
  const taxAmount = Number((totalDue - subtotal).toFixed(2));
  const inrTotal = Math.max(1, Math.round(totalDue * USD_TO_INR_RATE));

  const activePaymentLabel =
    paymentKind === "upi"
      ? `UPI ${upiId.trim() || "user@okicici"}`
      : paymentKind === "card"
        ? `Visa ending in ${cardLast4.replace(/\D/g, "").slice(-4) || "4242"}`
        : companyBilling.trim() || "Corporate Invoice";

  const isUpgrade =
    billingState.hasPaidPlan &&
    getPlanTierRank(planSpec.id) > getPlanTierRank(billingState.currentPlanId);

  const finishSuccess = async (
    planName: string,
    balanceAfter: number,
    paymentId?: string,
    via?: string
  ) => {
    window.dispatchEvent(new Event("datalens:credits-updated"));
    setActiveSandboxOrder(null);
    setCompleted({ planName, balanceAfter, paymentId, via });
    await refreshContext();
  };

  const handlePayNow = async () => {
    if (!billingState.authenticated) {
      toast.error("Please sign in first to confirm your plan.");
      return;
    }

    if (paymentCtx.blockedReason) {
      toast.error(paymentCtx.blockedReason);
      return;
    }

    setPaying(true);
    const orderRes = await createRazorpayPlanOrderAction({
      planId: planSpec.id,
      billingCycle: billing,
      preferredMethod: activePaymentLabel,
    });

    if (!orderRes.success || !orderRes.internalOrderId || !orderRes.razorpayOrderId) {
      setPaying(false);
      toast.error(orderRes.error || "Could not initialize Razorpay order.");
      return;
    }

    // If Razorpay Test API keys aren't set in .env yet, launch built-in Test Simulator
    if (orderRes.sandboxSimulated || !orderRes.keyId) {
      setPaying(false);
      setActiveSandboxOrder({
        internalOrderId: orderRes.internalOrderId,
        razorpayOrderId: orderRes.razorpayOrderId,
        inrTotal: orderRes.inrTotal ?? inrTotal,
        usdTotal: orderRes.usdTotal ?? totalDue,
      });
      toast.info("Razorpay Test Mode sandbox order created. Choose a test outcome below.");
      await refreshContext();
      return;
    }

    const loaded = await loadRazorpayCheckoutScript();
    if (!loaded || !window.Razorpay) {
      await markRazorpayPaymentFailedAction({
        internalOrderId: orderRes.internalOrderId,
        errorCode: "SCRIPT_LOAD_FAILED",
        errorDescription: "Razorpay Checkout SDK could not be loaded.",
      });
      setPaying(false);
      toast.error("Failed to load Razorpay Checkout SDK. Saved order for recovery.");
      await refreshContext();
      return;
    }

    let settled = false;
    const rzp = new window.Razorpay({
      key: orderRes.keyId,
      amount: orderRes.amountSubunits,
      currency: orderRes.currency ?? "INR",
      name: "DataLens AI",
      description: `${planSpec.name} (${billing}) — Test Mode`,
      order_id: orderRes.razorpayOrderId,
      prefill: {
        name: billingState.userName ?? undefined,
        email: billingState.userEmail ?? undefined,
        method: paymentKind === "upi" ? "upi" : paymentKind === "card" ? "card" : undefined,
      },
      notes: {
        internalOrderId: orderRes.internalOrderId,
        planId: planSpec.id,
        billingCycle: billing,
        environment: "test_mode",
      },
      theme: {
        color: "#22c55e",
      },
      handler: async (response: RazorpaySuccessResponse) => {
        settled = true;
        const verifyRes = await verifyRazorpayPaymentAction({
          internalOrderId: orderRes.internalOrderId!,
          razorpayOrderId: response.razorpay_order_id,
          razorpayPaymentId: response.razorpay_payment_id,
          razorpaySignature: response.razorpay_signature,
          paymentMethod: activePaymentLabel,
        });
        setPaying(false);

        if (!verifyRes.success) {
          toast.error(verifyRes.error || "Payment verification failed. Use recovery below.");
          await refreshContext();
          return;
        }

        toast.success(`Payment verified! Switched to DataLens ${verifyRes.newPlanName}.`);
        await finishSuccess(
          verifyRes.newPlanName || planSpec.name,
          verifyRes.balanceAfter ?? planSpec.monthlyCreditAllowance,
          response.razorpay_payment_id,
          "Razorpay Test Checkout"
        );
      },
      modal: {
        ondismiss: async () => {
          if (settled) return;
          await markRazorpayPaymentFailedAction({
            internalOrderId: orderRes.internalOrderId!,
            errorCode: "CHECKOUT_DISMISSED",
            errorDescription: "Checkout popup closed before completion — eligible for recovery.",
          });
          setPaying(false);
          toast.warning("Payment paused. You can recover or retry from Pending Orders below.");
          await refreshContext();
        },
      },
    });

    rzp.on("payment.failed", async (resp: RazorpayFailureResponse) => {
      settled = true;
      await markRazorpayPaymentFailedAction({
        internalOrderId: orderRes.internalOrderId!,
        errorCode: resp.error?.code ?? "PAYMENT_FAILED",
        errorDescription:
          resp.error?.description ?? "Razorpay test payment failed.",
        razorpayPaymentId: resp.error?.metadata?.payment_id,
      });
      setPaying(false);
      toast.error(
        resp.error?.description ||
          "Test payment failed. Saved to Payment Recovery below."
      );
      await refreshContext();
    });

    rzp.open();
  };

  const handleSandboxSuccess = async () => {
    if (!activeSandboxOrder) return;
    setPaying(true);
    const fakePaymentId = `pay_testsim_${activeSandboxOrder.razorpayOrderId.replace(/^order_testsim_/, "")}`;
    const verifyRes = await verifyRazorpayPaymentAction({
      internalOrderId: activeSandboxOrder.internalOrderId,
      razorpayOrderId: activeSandboxOrder.razorpayOrderId,
      razorpayPaymentId: fakePaymentId,
      razorpaySignature: "sandbox_test_hmac",
      paymentMethod: activePaymentLabel,
    });
    setPaying(false);

    if (!verifyRes.success) {
      toast.error(verifyRes.error || "Verification failed.");
      await refreshContext();
      return;
    }

    toast.success(`Test payment captured! Switched to DataLens ${verifyRes.newPlanName}.`);
    await finishSuccess(
      verifyRes.newPlanName || planSpec.name,
      verifyRes.balanceAfter ?? planSpec.monthlyCreditAllowance,
      fakePaymentId,
      "Razorpay Test Simulator"
    );
  };

  const handleSandboxFail = async () => {
    if (!activeSandboxOrder) return;
    setPaying(true);
    await markRazorpayPaymentFailedAction({
      internalOrderId: activeSandboxOrder.internalOrderId,
      errorCode: "SIMULATED_GATEWAY_DROP",
      errorDescription:
        "Simulated network timeout during bank OTP — test recovery or webhook capture below.",
    });
    setPaying(false);
    setActiveSandboxOrder(null);
    toast.warning("Simulated failure recorded. Test Payment Recovery or Webhook below.");
    await refreshContext();
  };

  const handleRecoverOrder = async (order: RecoverableOrderDTO) => {
    setRecoveringOrderId(order.id);
    const res = await recoverRazorpayOrderAction(order.id);
    setRecoveringOrderId(null);

    if (!res.success) {
      toast.error(res.error || "Recovery check failed.");
      await refreshContext();
      return;
    }

    if (res.recovered && res.newPlanName) {
      toast.success(res.message || `Recovered payment for ${res.newPlanName}!`);
      await finishSuccess(
        res.newPlanName,
        res.balanceAfter ?? planSpec.monthlyCreditAllowance,
        order.razorpayPaymentId ?? undefined,
        "Payment Recovery"
      );
      return;
    }

    toast.info(res.message || "No captured payment yet. Try Simulate Webhook or retry checkout.");
    await refreshContext();
  };

  const handleSimulateWebhook = async (
    internalOrderId: string,
    eventType: "payment.captured" | "payment.failed"
  ) => {
    setSimulatingOrderId(internalOrderId);
    const res = await simulateTestWebhookAction({ internalOrderId, eventType });
    setSimulatingOrderId(null);

    if (!res.success) {
      toast.error(res.error || "Webhook simulation failed.");
      return;
    }

    if (eventType === "payment.captured") {
      toast.success("Signed webhook payment.captured processed — plan & credits updated!");
      window.dispatchEvent(new Event("datalens:credits-updated"));
      await refreshContext();
      setActiveSandboxOrder(null);
    } else {
      toast.warning("Signed webhook payment.failed processed — order marked recoverable.");
      await refreshContext();
    }
  };

  const handleGoogleSignIn = async () => {
    const callbackURL = `/plans/checkout?plan=${planSpec.id}&billing=${billing}`;
    await authClient.signIn.social({
      provider: "google",
      callbackURL,
      newUserCallbackURL: callbackURL,
      errorCallbackURL: callbackURL,
    });
  };

  return (
    <div className="min-h-screen bg-background text-foreground flex items-center justify-center p-4 sm:p-6">
      <motion.div
        initial={{ opacity: 0, y: 14, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.25, ease: "easeOut" }}
        className="w-full max-w-lg rounded-2xl border border-border/80 bg-card/95 backdrop-blur-xl p-6 sm:p-7 shadow-2xl space-y-5"
      >
        {loading ? (
          <div className="py-16 flex flex-col items-center gap-3 text-xs text-muted-foreground">
            <Loader2 className="w-6 h-6 animate-spin text-primary" />
            Loading Razorpay Test Mode &amp; plan details…
          </div>
        ) : completed ? (
          <div className="py-6 text-center space-y-5">
            <div className="w-12 h-12 rounded-full bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-6 h-6 text-emerald-500" />
            </div>
            <div className="space-y-1.5">
              <h1 className="text-xl font-bold tracking-tight">
                Welcome to DataLens {completed.planName}
              </h1>
              <p className="text-xs text-muted-foreground">
                Your wallet has been updated to{" "}
                <strong className="text-foreground">
                  {completed.balanceAfter.toLocaleString()} credits
                </strong>{" "}
                via {completed.via || activePaymentLabel}.
              </p>
              {completed.paymentId && (
                <p className="text-[11px] font-mono text-muted-foreground">
                  Test Payment ID: {completed.paymentId}
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
              <Link href="/dashboard">
                <Button className="rounded-full h-10 px-6 text-xs font-semibold">
                  Go to Dashboard
                </Button>
              </Link>
              <Link href="/dashboard/settings?tab=credits">
                <Button variant="outline" className="rounded-full h-10 px-5 text-xs">
                  View Credits &amp; Billing
                </Button>
              </Link>
            </div>
          </div>
        ) : (
          <>
            {/* Header + Test Mode Pill */}
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 border border-amber-500/30 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-amber-500">
                    <FlaskConical className="w-3 h-3" />
                    Razorpay Test Mode
                  </span>
                  <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground font-mono">
                    {paymentCtx.razorpayConfigured
                      ? `Key: ${paymentCtx.keyId}`
                      : "Local Test Sandbox"}
                  </span>
                </div>
                <h1 className="text-xl font-semibold tracking-tight text-foreground">
                  Confirm plan changes
                </h1>
                <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
                  {isUpgrade
                    ? `You're upgrading from ${billingState.currentPlanName} to DataLens ${planSpec.name}. No real money is charged in Test Mode.`
                    : billingState.hasPaidPlan
                      ? `You're switching from ${billingState.currentPlanName} to DataLens ${planSpec.name}.`
                      : `You're subscribing to DataLens ${planSpec.name} via Razorpay Test Mode.`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => router.push(`/plans?plan=${planSpec.id}&billing=${billing}`)}
                aria-label="Back to plan comparison"
                className="h-8 w-8 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary/70 transition-colors shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {paymentCtx.blockedReason && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-400 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{paymentCtx.blockedReason}</span>
              </div>
            )}

            {/* Plan Breakdown */}
            <div className="space-y-3 text-xs sm:text-sm">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="font-semibold text-foreground">DataLens {planSpec.name}</p>
                  <p className="text-xs text-muted-foreground">
                    Billed {billing === "yearly" ? "annually" : "monthly"}, starting today ·{" "}
                    {planSpec.creditsLabel}
                  </p>
                </div>
                <span className="font-medium tabular-nums">${subtotal.toFixed(2)}</span>
              </div>

              <div className="border-t border-border/60 pt-3 space-y-2">
                <div className="flex items-center justify-between text-muted-foreground">
                  <span>Subtotal</span>
                  <span className="tabular-nums">${subtotal.toFixed(2)}</span>
                </div>
                <div className="flex items-center justify-between text-muted-foreground">
                  <span>Tax (18% GST incl.)</span>
                  <span className="tabular-nums">${taxAmount.toFixed(2)}</span>
                </div>
              </div>

              <div className="border-t border-border/60 pt-3 flex items-center justify-between font-semibold text-foreground">
                <span>Total due today</span>
                <div className="text-right">
                  <span className="text-base tabular-nums">${totalDue.toFixed(2)}</span>
                  <p className="text-[11px] font-normal text-muted-foreground tabular-nums">
                    ₹{inrTotal.toLocaleString("en-IN")}.00 INR (Razorpay Test)
                  </p>
                </div>
              </div>
            </div>

            {/* Saved Payment Method Box */}
            <div className="rounded-xl border border-border/80 bg-background/60 p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="h-7 w-9 rounded border border-border/80 bg-card flex items-center justify-center shrink-0">
                    {paymentKind === "upi" ? (
                      <Smartphone className="w-3.5 h-3.5 text-emerald-500" />
                    ) : paymentKind === "card" ? (
                      <CreditCard className="w-3.5 h-3.5 text-sky-400" />
                    ) : (
                      <Building2 className="w-3.5 h-3.5 text-amber-400" />
                    )}
                  </div>
                  <span className="text-xs sm:text-sm font-medium truncate">
                    {activePaymentLabel}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => setEditingPayment((v) => !v)}
                  className="px-3.5 py-1.5 rounded-full bg-secondary hover:bg-secondary/80 text-xs font-medium text-foreground transition-colors shrink-0 cursor-pointer"
                >
                  {editingPayment ? "Done" : "Change"}
                </button>
              </div>

              <AnimatePresence initial={false}>
                {editingPayment && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                    className="overflow-hidden border-t border-border/50 pt-3 space-y-3"
                  >
                    <div className="grid grid-cols-3 gap-2">
                      {(
                        [
                          { id: "card", label: "Card" },
                          { id: "upi", label: "UPI" },
                          { id: "invoice", label: "Invoice" },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setPaymentKind(opt.id)}
                          className={cn(
                            "h-8 rounded-lg border text-xs font-medium transition-colors cursor-pointer",
                            paymentKind === opt.id
                              ? "border-primary bg-primary/10 text-primary"
                              : "border-border/70 bg-card text-muted-foreground hover:text-foreground"
                          )}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>

                    {paymentKind === "upi" && (
                      <Input
                        value={upiId}
                        onChange={(e) => setUpiId(e.target.value)}
                        placeholder="success@razorpay"
                        className="h-8 text-xs font-mono"
                      />
                    )}
                    {paymentKind === "card" && (
                      <Input
                        value={cardLast4}
                        maxLength={4}
                        onChange={(e) => setCardLast4(e.target.value)}
                        placeholder="Last 4 digits (e.g. 4242)"
                        className="h-8 text-xs font-mono"
                      />
                    )}
                    {paymentKind === "invoice" && (
                      <Input
                        value={companyBilling}
                        onChange={(e) => setCompanyBilling(e.target.value)}
                        placeholder="Corporate Invoice (Net-30)"
                        className="h-8 text-xs"
                      />
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Interactive Local Test Mode Simulator when keys aren't in .env yet */}
            {activeSandboxOrder && (
              <div className="rounded-xl border border-primary/40 bg-primary/5 p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                      <ShieldCheck className="w-3.5 h-3.5 text-primary" />
                      Razorpay Test Sandbox Sheet
                    </p>
                    <p className="text-[11px] font-mono text-muted-foreground mt-0.5">
                      Order: {activeSandboxOrder.razorpayOrderId} · ₹
                      {activeSandboxOrder.inrTotal.toLocaleString("en-IN")}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveSandboxOrder(null)}
                    className="text-muted-foreground hover:text-foreground"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <Button
                    type="button"
                    size="sm"
                    disabled={paying}
                    onClick={handleSandboxSuccess}
                    className="h-8 text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white"
                  >
                    Simulate Payment Captured
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={paying}
                    onClick={handleSandboxFail}
                    className="h-8 text-xs border-rose-500/40 text-rose-400 hover:bg-rose-500/10"
                  >
                    Simulate Network Drop / Fail
                  </Button>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-border/50">
                  <span className="text-[10px] text-muted-foreground uppercase tracking-wider font-medium">
                    Test Webhook Direct:
                  </span>
                  <button
                    type="button"
                    disabled={simulatingOrderId === activeSandboxOrder.internalOrderId}
                    onClick={() =>
                      handleSimulateWebhook(
                        activeSandboxOrder.internalOrderId,
                        "payment.captured"
                      )
                    }
                    className="text-[11px] font-medium px-2.5 py-1 rounded-md bg-secondary hover:bg-secondary/80 text-foreground cursor-pointer"
                  >
                    Webhook: payment.captured
                  </button>
                  <button
                    type="button"
                    disabled={simulatingOrderId === activeSandboxOrder.internalOrderId}
                    onClick={() =>
                      handleSimulateWebhook(
                        activeSandboxOrder.internalOrderId,
                        "payment.failed"
                      )
                    }
                    className="text-[11px] font-medium px-2.5 py-1 rounded-md bg-secondary hover:bg-secondary/80 text-rose-400 cursor-pointer"
                  >
                    Webhook: payment.failed
                  </button>
                </div>
              </div>
            )}

            {/* Payment Recovery Section */}
            {paymentCtx.recoverableOrders.length > 0 && (
              <div className="rounded-xl border border-amber-500/35 bg-amber-500/5 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-amber-500 flex items-center gap-1.5">
                    <RefreshCw className="w-3.5 h-3.5" />
                    Payment Recovery ({paymentCtx.recoverableOrders.length})
                  </span>
                  <span className="text-[10px] text-muted-foreground">
                    Interrupted / Failed Orders
                  </span>
                </div>

                <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                  {paymentCtx.recoverableOrders.map((order) => (
                    <div
                      key={order.id}
                      className="rounded-lg border border-border/70 bg-card/80 p-2.5 space-y-2 text-[11px]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-foreground capitalize">
                          {order.planId} ({order.billingCycle}) ·{" "}
                          <span className="font-mono text-muted-foreground">
                            ${order.usdTotal}
                          </span>
                        </span>
                        <span
                          className={cn(
                            "px-1.5 py-0.5 rounded text-[10px] font-mono uppercase",
                            order.status === "failed"
                              ? "bg-rose-500/15 text-rose-400"
                              : "bg-amber-500/15 text-amber-400"
                          )}
                        >
                          {order.status}
                        </span>
                      </div>
                      {order.lastError && (
                        <p className="text-muted-foreground leading-snug">
                          {order.lastError}
                        </p>
                      )}
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={recoveringOrderId === order.id}
                          onClick={() => handleRecoverOrder(order)}
                          className="h-6 px-2.5 text-[10px]"
                        >
                          {recoveringOrderId === order.id ? "Checking…" : "Recover Order"}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          disabled={simulatingOrderId === order.id}
                          onClick={() =>
                            handleSimulateWebhook(order.id, "payment.captured")
                          }
                          className="h-6 px-2.5 text-[10px]"
                        >
                          Webhook: Capture
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {!billingState.authenticated && (
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 text-amber-600 dark:text-amber-400 font-medium">
                  <Lock className="w-3.5 h-3.5 shrink-0" />
                  Sign in required to apply plan to your workspace wallet.
                </span>
                <Button
                  type="button"
                  size="sm"
                  onClick={handleGoogleSignIn}
                  className="h-7 rounded-full text-[11px]"
                >
                  Sign in with Google
                </Button>
              </div>
            )}

            {/* Collapsible Webhook & Test Env Setup Hint */}
            <div className="rounded-xl border border-border/60 bg-background/40 px-3 py-2">
              <button
                type="button"
                onClick={() => setShowWebhookGuide((v) => !v)}
                className="w-full flex items-center justify-between text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <Webhook className="w-3.5 h-3.5 text-primary" />
                  Test Mode Webhook &amp; Key Setup
                </span>
                <ChevronDown
                  className={cn(
                    "w-3.5 h-3.5 transition-transform",
                    showWebhookGuide && "rotate-180"
                  )}
                />
              </button>
              {showWebhookGuide && (
                <div className="mt-2 pt-2 border-t border-border/50 text-[11px] text-muted-foreground space-y-1 font-mono">
                  <p>Webhook URL: POST /api/webhooks/razorpay</p>
                  <p>Events: payment.captured, order.paid, payment.failed</p>
                  <p>
                    .env: RAZORPAY_KEY_ID=rzp_test_... · RAZORPAY_KEY_SECRET=... ·
                    RAZORPAY_WEBHOOK_SECRET=...
                  </p>
                </div>
              )}
            </div>

            {/* Footer Cancel + Pay now buttons */}
            <div className="flex items-center justify-end gap-2.5 pt-1">
              <Link
                href={`/plans?plan=${planSpec.id}&billing=${billing}`}
                className="inline-flex h-10 items-center justify-center rounded-full px-5 text-xs sm:text-sm font-medium text-muted-foreground hover:text-foreground transition-colors"
              >
                Cancel
              </Link>
              <button
                type="button"
                disabled={
                  paying ||
                  !billingState.authenticated ||
                  Boolean(paymentCtx.blockedReason)
                }
                onClick={handlePayNow}
                className="inline-flex h-10 items-center justify-center gap-1.5 rounded-full bg-foreground text-background px-6 text-xs sm:text-sm font-semibold hover:opacity-90 disabled:opacity-45 transition-opacity cursor-pointer"
              >
                {paying ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Processing…
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5" />
                    Pay now (Test)
                  </>
                )}
              </button>
            </div>
          </>
        )}
      </motion.div>
    </div>
  );
}

export default function PlanCheckoutPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-background flex items-center justify-center">
          <Loader2 className="w-6 h-6 animate-spin text-primary" />
        </div>
      }
    >
      <CheckoutPageContent />
    </Suspense>
  );
}
