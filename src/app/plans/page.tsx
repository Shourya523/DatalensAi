"use client";

import { Suspense, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  Code2,
  Database,
  Gauge,
  GitBranch,
  KeyRound,
  Layers,
  Loader2,
  Lock,
  Mail,
  MessageSquare,
  Send,
  ShieldCheck,
  Sparkles,
  User,
  Users,
  X,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import { getCurrentPlanBillingStateAction } from "@/src/actions/credits";
import { submitEnterpriseInquiryAction } from "@/src/actions/enterprise-sales";
import { useNavLoadingHold } from "@/src/hooks/use-nav-loading-hold";
import {
  getPlanTierRank,
  getShowcasePlanById,
  SHOWCASE_PLANS,
  type BillingInterval,
  type FeatureIconKey,
  type PlanGroup,
} from "@/src/lib/credits/plans-catalog";
import { Button } from "@/src/components/ui/button";
import { Input } from "@/src/components/ui/input";
import { cn } from "@/src/lib/utils";

type CompareViewMode = "recommended" | PlanGroup;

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

function EnterpriseContactSection({
  billing,
  userName,
  userEmail,
}: {
  billing: BillingInterval;
  userName: string | null;
  userEmail: string | null;
}) {
  const router = useRouter();
  const enterpriseSpec = SHOWCASE_PLANS.find((p) => p.id === "enterprise")!;

  const [fullName, setFullName] = useState(userName ?? "");
  const [email, setEmail] = useState(userEmail ?? "");
  const [companyEmail, setCompanyEmail] = useState("");
  const [enterpriseName, setEnterpriseName] = useState("");
  const [phoneOrRole, setPhoneOrRole] = useState("");
  const [teamSize, setTeamSize] = useState("25-100 seats");
  const [databaseScope, setDatabaseScope] = useState("PostgreSQL + Snowflake (20-100 DBs)");
  const [requirements, setRequirements] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const [submittedPopup, setSubmittedPopup] = useState<{
    inquiryId: string;
    enterpriseName: string;
    companyEmail: string;
  } | null>(null);

  useNavLoadingHold(submitting);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    const res = await submitEnterpriseInquiryAction({
      fullName: fullName || userName || "",
      email: email || userEmail || "",
      companyEmail,
      enterpriseName,
      teamSize,
      databaseScope,
      phoneOrRole,
      requirements,
      billingCycle: billing,
    });
    setSubmitting(false);

    if (!res.success || !res.inquiryId) {
      toast.error(res.error || "Please complete all required enterprise details.");
      return;
    }

    setSubmittedPopup({
      inquiryId: res.inquiryId,
      enterpriseName: enterpriseName.trim(),
      companyEmail: companyEmail.trim(),
    });
  };

  return (
    <>
      <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-5 gap-6 items-start">
        {/* Left Enterprise Benefits Summary */}
        <motion.div
          initial={{ opacity: 0, x: -12 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.28 }}
          className="lg:col-span-2 rounded-2xl border border-sky-500/35 bg-gradient-to-b from-sky-500/[0.08] via-card to-card p-7 space-y-5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-widest text-sky-400">
              Enterprise
            </span>
            <span className="text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-primary/10 text-primary">
              Custom SLA
            </span>
          </div>
          <div className="space-y-1.5">
            <h2 className="text-2xl font-bold tracking-tight">
              {enterpriseSpec.headline}
            </h2>
            <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
              {enterpriseSpec.description}
            </p>
          </div>
          <ul className="space-y-3 border-t border-border/60 pt-5">
            {enterpriseSpec.features.map((feat) => (
              <li
                key={feat.text}
                className="flex items-start gap-2.5 text-xs sm:text-[13px] text-foreground/90"
              >
                <FeatureIcon icon={feat.icon} colorClass={feat.colorClass} />
                <span>{feat.text}</span>
              </li>
            ))}
          </ul>
          <div className="pt-2 border-t border-border/60">
            <Link
              href={`/plans?plan=business&billing=${billing}`}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
            >
              Compare Business vs Enterprise
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </motion.div>

        {/* Right Enterprise Details Form */}
        <motion.form
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3 }}
          onSubmit={handleSubmit}
          className="lg:col-span-3 rounded-2xl border border-border/80 bg-card/90 p-7 sm:p-8 shadow-xl space-y-5"
        >
          <div className="space-y-1">
            <h2 className="text-xl font-bold tracking-tight">
              Tell us about your organization
            </h2>
            <p className="text-xs text-muted-foreground">
              Share your deployment requirements, security preferences, and team scale.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-foreground flex items-center gap-1.5">
                <User className="w-3.5 h-3.5 text-muted-foreground" />
                Full Name *
              </label>
              <Input
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder={userName || "e.g. Ansh Mahajan"}
                className="h-10 text-xs sm:text-sm"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-foreground flex items-center gap-1.5">
                <Building2 className="w-3.5 h-3.5 text-muted-foreground" />
                Enterprise Name *
              </label>
              <Input
                required
                value={enterpriseName}
                onChange={(e) => setEnterpriseName(e.target.value)}
                placeholder="e.g. Acme Analytics Corp"
                className="h-10 text-xs sm:text-sm"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-foreground flex items-center gap-1.5">
                <Mail className="w-3.5 h-3.5 text-muted-foreground" />
                Personal / Account Email *
              </label>
              <Input
                required
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={userEmail || "name@gmail.com"}
                className="h-10 text-xs sm:text-sm"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-foreground flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-sky-400" />
                Company / Work Email *
              </label>
              <Input
                required
                type="email"
                value={companyEmail}
                onChange={(e) => setCompanyEmail(e.target.value)}
                placeholder="you@company.com"
                className="h-10 text-xs sm:text-sm"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-foreground">
                Role &amp; Phone (Optional)
              </label>
              <Input
                value={phoneOrRole}
                onChange={(e) => setPhoneOrRole(e.target.value)}
                placeholder="VP Data · +91 98..."
                className="h-10 text-xs sm:text-sm"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-foreground">
                Team Size *
              </label>
              <select
                value={teamSize}
                onChange={(e) => setTeamSize(e.target.value)}
                className="w-full h-10 rounded-md border border-input bg-background px-3 text-xs sm:text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
              >
                <option value="10-25 seats">10–25 seats</option>
                <option value="25-100 seats">25–100 seats</option>
                <option value="100-500 seats">100–500 seats</option>
                <option value="500+ seats">500+ seats</option>
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-foreground">
              Database &amp; Security Scope *
            </label>
            <select
              value={databaseScope}
              onChange={(e) => setDatabaseScope(e.target.value)}
              className="w-full h-10 rounded-md border border-input bg-background px-3 text-xs sm:text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
            >
              <option value="PostgreSQL + Snowflake (20-100 DBs)">
                PostgreSQL + Snowflake (20–100 DBs)
              </option>
              <option value="Multi-Cloud + Table-Level RBAC">
                Multi-Cloud + Table-Level RBAC &amp; Audit Logs
              </option>
              <option value="Private VPC / Self-Hosted LiteLLM + SSO">
                Private VPC / Self-Hosted LiteLLM + SSO / SAML
              </option>
              <option value="High-Volume Enterprise (100+ DBs)">
                High-Volume Enterprise (100+ Databases &amp; Custom SLA)
              </option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-foreground">
              Important Requirements / Notes
            </label>
            <textarea
              rows={3}
              value={requirements}
              onChange={(e) => setRequirements(e.target.value)}
              placeholder="Compliance needs (SOC2/HIPAA), preferred deployment region, SSO provider, expected onboarding timeline…"
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-xs sm:text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring resize-none"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <span className="text-[11px] text-muted-foreground">
              Zero commitment · Custom invoice &amp; Razorpay Enterprise billing supported
            </span>
            <Button
              type="submit"
              disabled={submitting}
              className="rounded-full h-11 px-7 text-xs sm:text-sm font-semibold gap-2"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Submitting…
                </>
              ) : (
                <>
                  <Send className="w-4 h-4" />
                  Submit Enterprise Request
                </>
              )}
            </Button>
          </div>
        </motion.form>
      </div>

      {/* Animated Confirmation Popup */}
      <AnimatePresence>
        {submittedPopup && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-md p-4"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.84, y: 24 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 12 }}
              transition={{ type: "spring", stiffness: 360, damping: 24 }}
              className="relative w-full max-w-md rounded-3xl border border-emerald-500/35 bg-card p-8 text-center shadow-2xl space-y-5 overflow-hidden"
            >
              {/* Soft animated halo */}
              <motion.div
                initial={{ scale: 0.6, opacity: 0 }}
                animate={{ scale: [0.95, 1.12, 1], opacity: [0.25, 0.55, 0.35] }}
                transition={{ duration: 2.2, repeat: Infinity, ease: "easeInOut" }}
                className="pointer-events-none absolute -top-20 left-1/2 -translate-x-1/2 w-56 h-56 rounded-full bg-emerald-500/20 blur-3xl"
              />

              <motion.div
                initial={{ scale: 0, rotate: -25 }}
                animate={{ scale: 1, rotate: 0 }}
                transition={{
                  type: "spring",
                  stiffness: 420,
                  damping: 18,
                  delay: 0.1,
                }}
                className="relative mx-auto w-16 h-16 rounded-full bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center shadow-lg shadow-emerald-500/20"
              >
                <motion.div
                  initial={{ scale: 0 }}
                  animate={{ scale: 1 }}
                  transition={{ delay: 0.22, type: "spring", stiffness: 500, damping: 20 }}
                >
                  <CheckCircle2 className="w-8 h-8 text-emerald-500" />
                </motion.div>
              </motion.div>

              <motion.div
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.18 }}
                className="space-y-2"
              >
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-3 py-1 text-[11px] font-medium text-emerald-400">
                  <Sparkles className="w-3 h-3" />
                  Request Received
                </span>
                <h3 className="text-2xl font-bold tracking-tight text-foreground">
                  We will get back at you
                </h3>
                <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
                  Thank you for contacting DataLens Enterprise for{" "}
                  <strong className="text-foreground">
                    {submittedPopup.enterpriseName}
                  </strong>
                  . Our solutions engineering team will reach out to{" "}
                  <strong className="text-foreground">
                    {submittedPopup.companyEmail}
                  </strong>{" "}
                  shortly.
                </p>
                <p className="text-[11px] font-mono text-muted-foreground pt-1">
                  Reference: {submittedPopup.inquiryId.slice(0, 8).toUpperCase()}
                </p>
              </motion.div>

              <motion.div
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.26 }}
                className="flex flex-wrap items-center justify-center gap-2.5 pt-2"
              >
                <Button
                  type="button"
                  onClick={() => {
                    setSubmittedPopup(null);
                    router.push("/dashboard");
                  }}
                  className="rounded-full h-10 px-6 text-xs font-semibold"
                >
                  Go to Dashboard
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setSubmittedPopup(null);
                    router.push("/#plans");
                  }}
                  className="rounded-full h-10 px-5 text-xs"
                >
                  Back to Plans
                </Button>
              </motion.div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

function PlansPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const requestedPlan = getShowcasePlanById(searchParams.get("plan"));
  const initialBilling: BillingInterval =
    searchParams.get("billing") === "yearly" ? "yearly" : "monthly";

  const [manualView, setManualView] = useState<CompareViewMode | null>(null);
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

  const isEnterpriseFlow = requestedPlan?.id === "enterprise";

  // Never show plans strictly below the chosen or current tier
  const floorRank = Math.max(
    requestedPlan?.tierOrder ?? 1,
    hasPaidPlan ? currentRank : 1
  );

  const eligiblePlans = SHOWCASE_PLANS.filter((p) => p.tierOrder >= floorRank);
  const personalEligible = eligiblePlans.filter((p) => p.group === "personal");
  const businessEligible = eligiblePlans.filter((p) => p.group === "business");

  const activeMode: CompareViewMode =
    manualView ??
    (requestedPlan || hasPaidPlan
      ? "recommended"
      : searchParams.get("group") === "business"
        ? "business"
        : "recommended");

  const visiblePlans =
    activeMode === "personal" && personalEligible.length > 0
      ? personalEligible
      : activeMode === "business" && businessEligible.length > 0
        ? businessEligible
        : eligiblePlans.slice(0, 2);

  const tabOptions: { id: CompareViewMode; label: string }[] = [
    { id: "recommended", label: "Recommended" },
    ...(personalEligible.length > 0
      ? [{ id: "personal" as const, label: "Personal" }]
      : []),
    ...(businessEligible.length > 0
      ? [{ id: "business" as const, label: "Business" }]
      : []),
  ];

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col">
      {/* Top Bar */}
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
        {/* Heading */}
        <div className="text-center space-y-5 mb-10">
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight">
            {loading
              ? "Loading plans…"
              : isEnterpriseFlow
                ? "Contact DataLens Enterprise"
                : hasPaidPlan
                  ? "Upgrade your plan"
                  : requestedPlan
                    ? `Choose ${requestedPlan.name} or upgrade above`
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

          {!isEnterpriseFlow && (
            <div className="flex flex-wrap items-center justify-center gap-3">
              {/* Group Filter respecting selected tier floor */}
              <div className="relative inline-flex items-center rounded-full border border-border/80 bg-card p-1">
                {tabOptions.map((tab) => {
                  const active = activeMode === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setManualView(tab.id)}
                      className={cn(
                        "relative z-10 px-4 py-1.5 rounded-full text-xs font-medium transition-colors cursor-pointer",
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
                      {tab.label}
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
          )}
        </div>

        {/* Main Content: Enterprise Form vs Plan Comparison Cards */}
        {loading ? (
          <div className="w-full grid grid-cols-1 md:grid-cols-2 gap-6 max-w-4xl">
            {[0, 1].map((idx) => (
              <div
                key={idx}
                className="h-[520px] rounded-2xl border border-border/60 bg-card/40 animate-pulse p-7"
              />
            ))}
          </div>
        ) : isEnterpriseFlow ? (
          <EnterpriseContactSection
            key={billingState.userEmail ?? "anon"}
            billing={billing}
            userName={billingState.userName}
            userEmail={billingState.userEmail}
          />
        ) : (
          <AnimatePresence mode="wait">
            <motion.div
              key={`${activeMode}-${floorRank}`}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.2 }}
              className={cn(
                "w-full grid gap-6 items-stretch",
                visiblePlans.length === 1
                  ? "grid-cols-1 max-w-md"
                  : "grid-cols-1 md:grid-cols-2 max-w-4xl"
              )}
            >
              {visiblePlans.map((plan) => {
                const isCurrentPlan = hasPaidPlan && currentPlanId === plan.id;
                const nextHigherRank = Math.min(4, floorRank + 1);
                const isUpperUpgradeHighlight =
                  plan.tierOrder === nextHigherRank ||
                  (visiblePlans.length === 1 && !isCurrentPlan);
                const price = billing === "monthly" ? plan.monthlyPrice : plan.yearlyPrice;
                const isUpgrade =
                  (hasPaidPlan && plan.tierOrder > currentRank) ||
                  (!hasPaidPlan && requestedPlan && plan.tierOrder > requestedPlan.tierOrder);
                const ctaText = isCurrentPlan
                  ? "Your current plan"
                  : plan.isContactSales
                    ? "Contact Sales"
                    : isUpgrade
                      ? `Upgrade to ${plan.name}`
                      : hasPaidPlan
                        ? `Switch to ${plan.name}`
                        : `Choose ${plan.name}`;

                const targetHref = plan.isContactSales
                  ? `/plans?plan=enterprise&billing=${billing}`
                  : `/plans/checkout?plan=${plan.id}&billing=${billing}`;

                return (
                  <motion.div
                    key={plan.id}
                    whileHover={{ y: -4 }}
                    transition={{ type: "spring", stiffness: 360, damping: 26 }}
                    className={cn(
                      "rounded-2xl p-7 sm:p-8 flex flex-col justify-between border transition-all",
                      isUpperUpgradeHighlight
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
                            href={targetHref}
                            className={cn(
                              "inline-flex w-full h-11 items-center justify-center gap-2 rounded-full text-xs sm:text-sm font-semibold transition-all shadow-sm",
                              isUpperUpgradeHighlight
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
                          {plan.isContactSales
                            ? "/ month custom quote"
                            : `/ month (inclusive of tax${billing === "yearly" ? " · billed yearly" : ""})`}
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
