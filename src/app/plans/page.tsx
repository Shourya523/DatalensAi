"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowRight,
  Check,
  Code2,
  Database,
  Gauge,
  GitBranch,
  KeyRound,
  Layers,
  Loader2,
  Lock,
  MessageSquare,
  ShieldCheck,
  Sparkles,
  Users,
  X,
  Zap,
} from "lucide-react";
import { getCurrentPlanBillingStateAction } from "@/src/actions/credits";
import { useNavLoadingHold } from "@/src/hooks/use-nav-loading-hold";
import {
  getPlanTierRank,
  getShowcasePlanById,
  SHOWCASE_PLANS,
  type BillingInterval,
  type FeatureIconKey,
  type PlanGroup,
} from "@/src/lib/credits/plans-catalog";
import { cn } from "@/src/lib/utils";

function FeatureIcon({
  icon,
  colorClass,
}: {
  icon: FeatureIconKey;
  colorClass: string;
}) {
  const cls = cn("w-4 h-4 shrink-0 mt-0.5", colorClass);
  switch (icon) {
    case "sparkles":
      return <Sparkles className={cls} />;
    case "database":
      return <Database className={cls} />;
    case "chat":
      return <MessageSquare className={cls} />;
    case "lineage":
      return <GitBranch className={cls} />;
    case "code":
      return <Code2 className={cls} />;
    case "shield":
      return <ShieldCheck className={cls} />;
    case "gauge":
      return <Gauge className={cls} />;
    case "layers":
      return <Layers className={cls} />;
    case "users":
      return <Users className={cls} />;
    case "key":
      return <KeyRound className={cls} />;
    case "lock":
      return <Lock className={cls} />;
    case "zap":
      return <Zap className={cls} />;
    default:
      return <Check className={cls} />;
  }
}

function PlansPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const requestedPlan = getShowcasePlanById(searchParams.get("plan"));
  const initialGroup: PlanGroup =
    requestedPlan?.group ??
    (searchParams.get("group") === "business" ? "business" : "personal");
  const initialBilling: BillingInterval =
    searchParams.get("billing") === "yearly" ? "yearly" : "monthly";

  const [group, setGroup] = useState<PlanGroup>(initialGroup);
  const [billing, setBilling] = useState<BillingInterval>(initialBilling);
  const [loading, setLoading] = useState(true);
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

  useNavLoadingHold(loading);

  useEffect(() => {
    let active = true;
    getCurrentPlanBillingStateAction()
      .then((res) => {
        if (active) setBillingState(res);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const hasPaidPlan = billingState.hasPaidPlan;
  const currentPlanId = billingState.currentPlanId;
  const currentRank = getPlanTierRank(currentPlanId);

  const visiblePlans = SHOWCASE_PLANS.filter((p) => p.group === group);

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col">
      {/* Top Bar matching reference close button */}
      <div className="max-w-5xl w-full mx-auto px-6 pt-8 pb-4 flex items-center justify-between">
        <Link
          href="/#plans"
          className="text-xs font-mono uppercase tracking-widest text-muted-foreground hover:text-foreground transition-colors"
        >
          ← Back to Overview
        </Link>
        <button
          type="button"
          onClick={() => router.push("/#plans")}
          aria-label="Close plan selection"
          className="h-9 w-9 rounded-full border border-border/70 bg-card/70 flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="max-w-5xl w-full mx-auto px-6 pb-20 flex-1 flex flex-col items-center">
        {/* Heading + Personal / Business & Billing Toggles */}
        <div className="text-center space-y-5 mb-10">
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight">
            {loading
              ? "Loading plans…"
              : hasPaidPlan
                ? "Upgrade your plan"
                : requestedPlan
                  ? `Choose ${requestedPlan.name} or compare`
                  : "Choose your plan"}
          </h1>

          {billingState.authenticated && (
            <p className="text-xs text-muted-foreground">
              Signed in as{" "}
              <span className="font-medium text-foreground">
                {billingState.userEmail || billingState.userName}
              </span>{" "}
              · Current plan:{" "}
              <span className="font-semibold text-primary">
                {billingState.currentPlanName || "Free"}
              </span>{" "}
              ({billingState.availableCredits.toLocaleString()} credits available)
            </p>
          )}

          <div className="flex flex-wrap items-center justify-center gap-3">
            {/* Personal | Business Switcher (matches Reference Image 2) */}
            <div className="relative inline-flex items-center rounded-full border border-border/80 bg-card p-1">
              {(["personal", "business"] as const).map((tab) => {
                const active = group === tab;
                return (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setGroup(tab)}
                    className={cn(
                      "relative z-10 px-4 py-1.5 rounded-full text-xs font-medium capitalize transition-colors cursor-pointer",
                      active ? "text-foreground" : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {active && (
                      <motion.span
                        layoutId="plans-group-pill"
                        transition={{ type: "spring", stiffness: 450, damping: 32 }}
                        className="absolute inset-0 -z-10 rounded-full bg-secondary shadow-xs"
                      />
                    )}
                    {tab}
                  </button>
                );
              })}
            </div>

            {/* Monthly | Yearly Switcher */}
            <div className="relative inline-flex items-center rounded-full border border-border/80 bg-card p-1">
              {(["monthly", "yearly"] as const).map((cycle) => {
                const active = billing === cycle;
                return (
                  <button
                    key={cycle}
                    type="button"
                    onClick={() => setBilling(cycle)}
                    className={cn(
                      "relative z-10 px-3.5 py-1.5 rounded-full text-xs font-medium capitalize transition-colors cursor-pointer",
                      active ? "text-background" : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {active && (
                      <motion.span
                        layoutId="plans-cycle-pill"
                        transition={{ type: "spring", stiffness: 450, damping: 32 }}
                        className="absolute inset-0 -z-10 rounded-full bg-foreground shadow-xs"
                      />
                    )}
                    {cycle}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Comparison Cards */}
        {loading ? (
          <div className="w-full grid grid-cols-1 md:grid-cols-2 gap-6 max-w-4xl">
            {[0, 1].map((idx) => (
              <div
                key={idx}
                className="h-[520px] rounded-2xl border border-border/60 bg-card/40 animate-pulse p-7"
              />
            ))}
          </div>
        ) : (
          <AnimatePresence mode="wait">
            <motion.div
              key={group}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.2 }}
              className="w-full grid grid-cols-1 md:grid-cols-2 gap-6 max-w-4xl items-stretch"
            >
              {visiblePlans.map((plan) => {
                const isCurrentPlan = hasPaidPlan && currentPlanId === plan.id;
                const isRequestedHighlight =
                  (!hasPaidPlan && requestedPlan?.id === plan.id) ||
                  (!hasPaidPlan && !requestedPlan && plan.id === visiblePlans[1]?.id) ||
                  (hasPaidPlan && plan.tierOrder > currentRank);
                const price = billing === "monthly" ? plan.monthlyPrice : plan.yearlyPrice;
                const isUpgrade = hasPaidPlan && plan.tierOrder > currentRank;
                const ctaText = isCurrentPlan
                  ? "Your current plan"
                  : isUpgrade
                    ? `Upgrade to ${plan.name}`
                    : hasPaidPlan
                      ? `Switch to ${plan.name}`
                      : `Choose ${plan.name}`;

                return (
                  <motion.div
                    key={plan.id}
                    whileHover={{ y: -4 }}
                    transition={{ type: "spring", stiffness: 360, damping: 26 }}
                    className={cn(
                      "rounded-2xl p-7 sm:p-8 flex flex-col justify-between border transition-all",
                      isRequestedHighlight
                        ? "border-sky-500/45 bg-gradient-to-b from-sky-500/[0.09] via-card to-card shadow-xl shadow-sky-500/5"
                        : "border-border/80 bg-card/70"
                    )}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium text-foreground">{plan.name}</span>
                        <span className="text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-primary/10 text-primary tabular-nums">
                          {plan.creditsLabel}
                        </span>
                      </div>

                      <h2 className="mt-4 text-2xl font-bold tracking-tight text-foreground">
                        {plan.headline}
                      </h2>
                      <p className="mt-1.5 text-xs sm:text-sm text-muted-foreground leading-relaxed">
                        {plan.description}
                      </p>

                      {/* Primary Action Pill Button */}
                      <div className="mt-6">
                        {isCurrentPlan ? (
                          <button
                            type="button"
                            disabled
                            className="w-full h-11 rounded-full border border-border bg-secondary/40 text-xs sm:text-sm font-medium text-muted-foreground cursor-not-allowed"
                          >
                            Your current plan
                          </button>
                        ) : (
                          <Link
                            href={`/plans/checkout?plan=${plan.id}&billing=${billing}`}
                            className={cn(
                              "inline-flex w-full h-11 items-center justify-center gap-2 rounded-full text-xs sm:text-sm font-semibold transition-all shadow-sm",
                              isRequestedHighlight
                                ? "bg-sky-500 hover:bg-sky-400 text-white shadow-sky-500/20"
                                : "bg-foreground text-background hover:opacity-90"
                            )}
                          >
                            {isUpgrade && <Sparkles className="w-4 h-4" />}
                            <span>{ctaText}</span>
                            {!isUpgrade && <ArrowRight className="w-4 h-4" />}
                          </Link>
                        )}
                      </div>

                      {/* Price Display */}
                      <div className="mt-6 flex items-baseline gap-2">
                        <span className="text-3xl sm:text-4xl font-bold tracking-tight tabular-nums">
                          ${price}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          / month (inclusive of tax{billing === "yearly" ? " · billed yearly" : ""})
                        </span>
                      </div>

                      {/* Feature List with Colored Lucide Icons */}
                      <ul className="mt-6 space-y-3.5 border-t border-border/50 pt-6">
                        {plan.features.map((feat) => (
                          <li
                            key={feat.text}
                            className="flex items-start gap-3 text-xs sm:text-sm text-foreground/90"
                          >
                            <FeatureIcon icon={feat.icon} colorClass={feat.colorClass} />
                            <span>{feat.text}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </motion.div>
                );
              })}
            </motion.div>
          </AnimatePresence>
        )}
      </div>
    </div>
  );
}

export default function PlansPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-background flex items-center justify-center">
          <Loader2 className="w-6 h-6 animate-spin text-primary" />
        </div>
      }
    >
      <PlansPageContent />
    </Suspense>
  );
}
