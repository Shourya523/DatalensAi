"use client";

import { Suspense, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Code2,
  Database,
  FileCheck2,
  Gauge,
  GitBranch,
  KeyRound,
  Layers,
  Loader2,
  Lock,
  MessageSquare,
  Network,
  ShieldCheck,
  Sparkles,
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

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const ENTERPRISE_DARK_INPUT =
  "w-full h-11 rounded-lg border border-white/15 bg-black/50 px-3.5 text-sm text-white placeholder:text-zinc-500 transition-colors focus:border-white/45 focus:outline-none focus:ring-1 focus:ring-white/25";

const ENTERPRISE_DARK_SELECT =
  "w-full h-11 rounded-lg border border-white/15 bg-[#0a0a0d] px-3.5 text-sm text-white transition-colors focus:border-white/45 focus:outline-none focus:ring-1 focus:ring-white/25";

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
  const initialParts = (userName ?? "").trim().split(/\s+/);

  const [step, setStep] = useState<1 | 2>(1);
  const [companyEmail, setCompanyEmail] = useState("");
  const [firstName, setFirstName] = useState(initialParts[0] ?? "");
  const [lastName, setLastName] = useState(initialParts.slice(1).join(" ") ?? "");
  const [email, setEmail] = useState(userEmail ?? "");
  const [phone, setPhone] = useState("");
  const [enterpriseName, setEnterpriseName] = useState("");
  const [teamSize, setTeamSize] = useState("");
  const [jobTitle, setJobTitle] = useState("");
  const [databaseScope, setDatabaseScope] = useState("");
  const [requirements, setRequirements] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const [submittedPopup, setSubmittedPopup] = useState<{
    inquiryId: string;
    enterpriseName: string;
    companyEmail: string;
  } | null>(null);

  useNavLoadingHold(submitting);

  const workEmailValid = EMAIL_RE.test(companyEmail.trim());

  const handleContinueStep = (e: FormEvent) => {
    e.preventDefault();
    if (!workEmailValid) {
      toast.error("Please enter a valid work / company email address.");
      return;
    }
    if (!email.trim()) {
      setEmail(companyEmail.trim());
    }
    setStep(2);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const combinedName = `${firstName.trim()} ${lastName.trim()}`.trim();
    if (!combinedName) {
      toast.error("Please enter your first and last name.");
      return;
    }
    if (!teamSize || !databaseScope) {
      toast.error("Please select your company size and primary area of interest.");
      return;
    }

    setSubmitting(true);
    const phoneOrRole = [jobTitle.trim(), phone.trim()].filter(Boolean).join(" · ");
    const res = await submitEnterpriseInquiryAction({
      fullName: combinedName,
      email: email.trim() || companyEmail.trim(),
      companyEmail: companyEmail.trim(),
      enterpriseName: enterpriseName.trim(),
      teamSize,
      databaseScope,
      phoneOrRole: phoneOrRole || undefined,
      requirements: requirements.trim() || undefined,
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
      <div className="w-full max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-start pt-4 pb-10">
        {/* Left Editorial Column inspired by reference screenshots */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35 }}
          className="lg:col-span-5 space-y-8 text-left"
        >
          <div className="space-y-4">
            <h1 className="text-4xl sm:text-5xl lg:text-[52px] font-semibold tracking-tight leading-[1.06] text-white">
              Contact our
              <br />
              sales team
            </h1>
            <p className="text-sm sm:text-[15px] text-zinc-400 leading-relaxed max-w-md">
              Get help evaluating and deploying DataLens AI intelligence,
              table-level RBAC, and multi-database governance across your organization.
            </p>
          </div>

          <div className="space-y-3.5 pt-2">
            <p className="text-xs font-medium text-zinc-400">Features</p>
            <ul className="space-y-3 text-xs sm:text-[13px] text-zinc-200">
              <li className="flex items-center gap-3">
                <FileCheck2 className="w-4 h-4 text-zinc-400 shrink-0" />
                <span>Enterprise-grade security and zero-row privacy</span>
              </li>
              <li className="flex items-center gap-3">
                <KeyRound className="w-4 h-4 text-zinc-400 shrink-0" />
                <span>SSO, provisioning, table-level RBAC, and admin controls</span>
              </li>
              <li className="flex items-center gap-3">
                <Users className="w-4 h-4 text-zinc-400 shrink-0" />
                <span>Company knowledge graph, glossary, and lineage access controls</span>
              </li>
              <li className="flex items-center gap-3">
                <Network className="w-4 h-4 text-zinc-400 shrink-0" />
                <span>Deployment support &amp; private VPC / LiteLLM routing</span>
              </li>
            </ul>
          </div>

          <div className="pt-2">
            <Link
              href={`/plans?plan=business&billing=${billing}`}
              className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-white transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Compare Business vs Enterprise
            </Link>
          </div>
        </motion.div>

        {/* Right 2-Step Dark Glass Form Card */}
        <div className="lg:col-span-7 w-full space-y-5">
          <div className="rounded-2xl border border-white/12 bg-[#08080b]/95 p-6 sm:p-8 shadow-[0_24px_80px_rgba(0,0,0,0.75)]">
            <AnimatePresence mode="wait">
              {step === 1 ? (
                <motion.form
                  key="enterprise-step-1"
                  initial={{ opacity: 0, x: -10 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -16 }}
                  transition={{ duration: 0.2 }}
                  onSubmit={handleContinueStep}
                  className="space-y-6"
                >
                  <div className="flex items-center justify-between gap-4">
                    <h2 className="text-lg sm:text-xl font-semibold text-white tracking-tight">
                      Get started
                    </h2>
                    <span className="text-xs font-mono text-zinc-400 tabular-nums">
                      1/2
                    </span>
                  </div>

                  <div className="space-y-2">
                    <label
                      htmlFor="enterprise-work-email"
                      className="block text-xs font-medium text-zinc-200"
                    >
                      Work email <span className="text-zinc-400">*</span>
                    </label>
                    <input
                      id="enterprise-work-email"
                      type="email"
                      required
                      value={companyEmail}
                      onChange={(e) => setCompanyEmail(e.target.value)}
                      placeholder="name@company.com"
                      className={ENTERPRISE_DARK_INPUT}
                    />
                  </div>

                  <div className="flex justify-end pt-1">
                    <button
                      type="submit"
                      className={cn(
                        "inline-flex h-10 items-center justify-center rounded-full px-6 text-xs font-semibold transition-all cursor-pointer",
                        workEmailValid
                          ? "bg-white text-zinc-950 hover:bg-zinc-200 shadow-sm"
                          : "bg-zinc-800/90 text-zinc-300 hover:bg-zinc-700"
                      )}
                    >
                      Continue
                    </button>
                  </div>
                </motion.form>
              ) : (
                <motion.form
                  key="enterprise-step-2"
                  initial={{ opacity: 0, x: 14 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 14 }}
                  transition={{ duration: 0.22 }}
                  onSubmit={handleSubmit}
                  className="space-y-5"
                >
                  <div className="flex items-center justify-between gap-4">
                    <div className="space-y-0.5">
                      <h2 className="text-lg sm:text-xl font-semibold text-white tracking-tight">
                        Let&apos;s get a few more details
                      </h2>
                      <p className="text-[11px] text-zinc-400">
                        Work email:{" "}
                        <span className="text-zinc-200 font-medium">{companyEmail}</span>
                      </p>
                    </div>
                    <span className="text-xs font-mono text-zinc-400 tabular-nums shrink-0">
                      2/2
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <label className="block text-xs font-medium text-zinc-200">
                        First name <span className="text-zinc-400">*</span>
                      </label>
                      <input
                        required
                        value={firstName}
                        onChange={(e) => setFirstName(e.target.value)}
                        placeholder="Ansh"
                        className={ENTERPRISE_DARK_INPUT}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-xs font-medium text-zinc-200">
                        Last name <span className="text-zinc-400">*</span>
                      </label>
                      <input
                        required
                        value={lastName}
                        onChange={(e) => setLastName(e.target.value)}
                        placeholder="Mahajan"
                        className={ENTERPRISE_DARK_INPUT}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-xs font-medium text-zinc-200">
                        Account / Personal email <span className="text-zinc-400">*</span>
                      </label>
                      <input
                        required
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder={userEmail || "name@gmail.com"}
                        className={ENTERPRISE_DARK_INPUT}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-xs font-medium text-zinc-200">
                        Phone number <span className="text-zinc-400">*</span>
                      </label>
                      <input
                        required
                        type="tel"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="+91 98765 43210"
                        className={ENTERPRISE_DARK_INPUT}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-xs font-medium text-zinc-200">
                        Company / Enterprise name <span className="text-zinc-400">*</span>
                      </label>
                      <input
                        required
                        value={enterpriseName}
                        onChange={(e) => setEnterpriseName(e.target.value)}
                        placeholder="Acme Analytics Corp"
                        className={ENTERPRISE_DARK_INPUT}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-xs font-medium text-zinc-200">
                        Company size <span className="text-zinc-400">*</span>
                      </label>
                      <select
                        required
                        value={teamSize}
                        onChange={(e) => setTeamSize(e.target.value)}
                        className={cn(
                          ENTERPRISE_DARK_SELECT,
                          !teamSize && "text-zinc-500"
                        )}
                      >
                        <option value="" disabled>
                          Please Select
                        </option>
                        <option value="10-50 employees">10–50 employees</option>
                        <option value="51-250 employees">51–250 employees</option>
                        <option value="251-1,000 employees">251–1,000 employees</option>
                        <option value="1,000+ employees">1,000+ employees</option>
                      </select>
                    </div>

                    <div className="space-y-1.5 sm:col-span-2">
                      <label className="block text-xs font-medium text-zinc-200">
                        Job title
                      </label>
                      <input
                        value={jobTitle}
                        onChange={(e) => setJobTitle(e.target.value)}
                        placeholder="Head of Data Engineering"
                        className={ENTERPRISE_DARK_INPUT}
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-zinc-200">
                      What are you interested in? <span className="text-zinc-400">*</span>
                    </label>
                    <select
                      required
                      value={databaseScope}
                      onChange={(e) => setDatabaseScope(e.target.value)}
                      className={cn(
                        ENTERPRISE_DARK_SELECT,
                        !databaseScope && "text-zinc-500"
                      )}
                    >
                      <option value="" disabled>
                        Select one from the dropdown options
                      </option>
                      <option value="Multi-Cloud Databases + Table-Level RBAC">
                        Multi-Cloud Databases + Table-Level RBAC &amp; Audit Logs
                      </option>
                      <option value="Private VPC / LiteLLM Proxy + SSO">
                        Private VPC Deployment / LiteLLM Proxy + SSO / SAML
                      </option>
                      <option value="Enterprise BI Studio + Unlimited Seats">
                        Enterprise BI Studio + Unlimited Seats &amp; Custom SLAs
                      </option>
                      <option value="High-Volume Governance (100+ DBs)">
                        High-Volume Data Governance (100+ PostgreSQL / Snowflake DBs)
                      </option>
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-zinc-200">
                      Can you share more about your business needs and challenges?
                    </label>
                    <textarea
                      rows={3}
                      value={requirements}
                      onChange={(e) => setRequirements(e.target.value)}
                      placeholder="Compliance requirements, number of databases, expected timeline…"
                      className="w-full rounded-lg border border-white/15 bg-black/50 px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-500 transition-colors focus:border-white/45 focus:outline-none focus:ring-1 focus:ring-white/25 resize-none"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-3 pt-2">
                    <button
                      type="button"
                      onClick={() => setStep(1)}
                      className="inline-flex h-10 items-center gap-1.5 rounded-full px-4 text-xs font-medium text-zinc-400 hover:text-white transition-colors cursor-pointer"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      Back
                    </button>

                    <button
                      type="submit"
                      disabled={submitting}
                      className="inline-flex h-10 items-center justify-center gap-2 rounded-full bg-white text-zinc-950 px-7 text-xs font-semibold hover:bg-zinc-200 disabled:opacity-50 transition-all cursor-pointer"
                    >
                      {submitting ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          Submitting…
                        </>
                      ) : (
                        "Submit"
                      )}
                    </button>
                  </div>
                </motion.form>
              )}
            </AnimatePresence>
          </div>

          <p className="text-center text-xs text-zinc-500">
            For self-serve plans, compare{" "}
            <Link
              href={`/plans?plan=business&billing=${billing}`}
              className="underline underline-offset-4 text-zinc-300 hover:text-white transition-colors"
            >
              Business vs Enterprise
            </Link>
            .
          </p>
        </div>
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
    <div
      className={cn(
        "min-h-screen flex flex-col relative overflow-x-hidden",
        isEnterpriseFlow
          ? "bg-[#050507] text-white"
          : "bg-background text-foreground"
      )}
    >
      {isEnterpriseFlow && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[440px] bg-[radial-gradient(ellipse_95%_65%_at_50%_-15%,rgba(128,118,158,0.34),rgba(42,46,66,0.18)_48%,transparent_82%)]"
        />
      )}

      {/* Top Bar */}
      <div
        className={cn(
          "w-full mx-auto px-6 pt-7 pb-4 flex items-center justify-between relative z-10",
          isEnterpriseFlow ? "max-w-6xl" : "max-w-5xl"
        )}
      >
        {isEnterpriseFlow ? (
          <Link
            href="/#plans"
            className="inline-flex items-center gap-2 text-sm font-medium text-white/90 hover:text-white transition-colors"
          >
            <span className="h-6 w-6 rounded-full border border-white/20 bg-white/10 inline-flex items-center justify-center">
              <Sparkles className="w-3.5 h-3.5 text-white" />
            </span>
            <span>DataLens Enterprise</span>
          </Link>
        ) : (
          <Link
            href="/#plans"
            className="text-xs font-mono uppercase tracking-widest text-muted-foreground hover:text-foreground transition-colors"
          >
            ← Back to Overview
          </Link>
        )}
        <button
          type="button"
          onClick={() => router.push("/#plans")}
          aria-label="Close plan selection"
          className={cn(
            "h-9 w-9 rounded-full flex items-center justify-center transition-colors cursor-pointer",
            isEnterpriseFlow
              ? "border border-white/15 bg-white/5 text-zinc-300 hover:text-white hover:bg-white/10"
              : "border border-border/70 bg-card/70 text-muted-foreground hover:text-foreground hover:bg-secondary"
          )}
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div
        className={cn(
          "w-full mx-auto px-6 pb-20 flex-1 flex flex-col items-center relative z-10",
          isEnterpriseFlow ? "max-w-6xl pt-4" : "max-w-5xl"
        )}
      >
        {/* Heading (hidden during Enterprise flow because Enterprise hero sits in left column) */}
        {!isEnterpriseFlow && (
          <div className="text-center space-y-5 mb-10">
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight">
              {loading
                ? "Loading plans…"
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
          </div>
        )}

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
