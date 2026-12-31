"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  animate,
  AnimatePresence,
  motion,
  useMotionTemplate,
  useMotionValue,
} from "framer-motion";
import { ArrowRight, Check } from "lucide-react";
import { cn } from "@/src/lib/utils";

type BillingCycle = "monthly" | "yearly";
type PlanId = "starter" | "pro" | "business" | "enterprise";

interface PlanSpec {
  id: PlanId;
  name: string;
  description: string;
  monthlyPrice: number;
  yearlyPrice: number;
  creditsLabel: string;
  features: string[];
  href: string;
}

const PLANS: PlanSpec[] = [
  {
    id: "starter",
    name: "Starter",
    description: "For solo builders exploring local, cloud, or uploaded schemas.",
    monthlyPrice: 15,
    yearlyPrice: 12,
    creditsLabel: "8,000 AI credits / mo",
    features: [
      "Up to 3 database connections",
      "Schema dictionary, lineage & explorer",
      "~1,300 NL-to-SQL runs or ~320 dashboards",
      "Zero-row privacy chat assistant",
      "Free navigation & basic SQL execution",
    ],
    href: "/connect",
  },
  {
    id: "pro",
    name: "Pro",
    description: "Best for analysts shipping dashboards, SQL Studio, and graphs weekly.",
    monthlyPrice: 39,
    yearlyPrice: 31,
    creditsLabel: "28,000 AI credits / mo",
    features: [
      "Everything in Starter (up to 10 DBs)",
      "60-day credit rollover & BYOK keys",
      "~4,600 NL-to-SQL runs or ~1,100 dashboards",
      "Knowledge Graph publishing & versions",
      "Multi-page BI Studio, EXPLAIN & priority support",
    ],
    href: "/connect",
  },
  {
    id: "business",
    name: "Business",
    description: "For data teams governing dashboards across departments.",
    monthlyPrice: 119,
    yearlyPrice: 95,
    creditsLabel: "100,000 AI credits / mo",
    features: [
      "Everything in Pro (up to 30 DBs)",
      "Department & table-level RBAC",
      "90-day credit rollover & shared budgets",
      "Full audit logs & custom dashboard groups",
      "BYOK routing across OpenAI, Claude & Gemini",
    ],
    href: "/connect",
  },
  {
    id: "enterprise",
    name: "Enterprise",
    description: "Dedicated scale, governance, SLAs, and custom model routing.",
    monthlyPrice: 349,
    yearlyPrice: 279,
    creditsLabel: "350,000 AI credits / mo",
    features: [
      "Up to 500 database connections",
      "365-day rollover & custom top-up rates",
      "LiteLLM private proxy & BYOK vaults",
      "Dedicated onboarding & SLA support",
      "Centralized invoicing & security reviews",
    ],
    href: "/connect",
  },
];

const SLOT_DIGITS = Array.from({ length: 30 }, (_, i) => i % 10);

function SlotDigit({
  digit,
  billing,
  digitIndex,
}: {
  digit: number;
  billing: BillingCycle;
  digitIndex: number;
}) {
  // Spin between wheel 0 (Monthly) and wheel 2 (Yearly) so every digit travels across 10-20 numbers like slots
  const targetRow = (billing === "monthly" ? 0 : 20) + digit;
  const blurPx = useMotionValue(0);
  const filter = useMotionTemplate`blur(${blurPx}px)`;
  const mountedRef = useRef(false);

  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      return;
    }
    const duration = 0.52 + digitIndex * 0.1;
    const controls = animate(blurPx, [0, 3.2, 2.4, 0], {
      duration,
      times: [0, 0.25, 0.65, 1],
      ease: "easeOut",
    });
    return () => controls.stop();
  }, [billing, digit, digitIndex, blurPx]);

  return (
    <span
      className="relative inline-block h-12 w-[0.64em] overflow-hidden align-middle"
      style={{
        maskImage:
          "linear-gradient(to bottom, transparent 0%, black 12%, black 88%, transparent 100%)",
        WebkitMaskImage:
          "linear-gradient(to bottom, transparent 0%, black 12%, black 88%, transparent 100%)",
      }}
    >
      <motion.span
        initial={false}
        animate={{ y: `${-(targetRow * 100) / SLOT_DIGITS.length}%` }}
        transition={{
          duration: 0.55 + digitIndex * 0.1,
          ease: [0.16, 1, 0.3, 1],
        }}
        style={{ filter }}
        className="absolute inset-x-0 top-0 flex flex-col will-change-transform"
      >
        {SLOT_DIGITS.map((n, idx) => (
          <span
            key={idx}
            className="flex h-12 shrink-0 items-center justify-center leading-none select-none"
          >
            {n}
          </span>
        ))}
      </motion.span>
    </span>
  );
}

function SlotPrice({ value, billing }: { value: number; billing: BillingCycle }) {
  const digits = String(value).split("");

  return (
    <span
      aria-label={`$${value}`}
      className="inline-flex items-center text-4xl font-bold tracking-tight text-foreground tabular-nums leading-none"
    >
      <span className="inline-flex h-12 items-center mr-0.5">$</span>
      {digits.map((ch, idx) => (
        <SlotDigit
          key={idx}
          digit={Number(ch)}
          billing={billing}
          digitIndex={idx}
        />
      ))}
    </span>
  );
}

export default function CTASection() {
  const [billing, setBilling] = useState<BillingCycle>("monthly");
  const [selectedPlan, setSelectedPlan] = useState<PlanId>("pro");

  return (
    <section id="plans" className="py-24 sm:py-28">
      <div className="mx-auto max-w-7xl px-6 space-y-20">
        {/* Heading + Monthly / Yearly Animated Pill Toggle */}
        <div className="space-y-6 text-center">
          <h2 className="text-4xl sm:text-5xl font-bold tracking-tight leading-[1.08] text-foreground">
            Simple, profitable
            <br />
            usage-based pricing
          </h2>
          <p className="text-sm text-muted-foreground max-w-xl mx-auto">
            Start free with <strong className="text-foreground">1,000 monthly credits</strong>.
            Navigation, schema browsing, graph exploration, and basic SQL are always <strong className="text-foreground">0 credits</strong>.
          </p>

          <div className="flex justify-center">
            <div
              role="group"
              aria-label="Billing interval"
              className="relative inline-flex items-center rounded-full border border-border/80 bg-card/90 p-1 shadow-xs"
            >
              {(["monthly", "yearly"] as const).map((cycle) => {
                const isActive = billing === cycle;
                return (
                  <button
                    key={cycle}
                    type="button"
                    onClick={() => setBilling(cycle)}
                    aria-pressed={isActive}
                    className={cn(
                      "relative z-10 rounded-full px-5 py-2 text-xs sm:text-sm font-medium transition-colors duration-200 cursor-pointer",
                      isActive
                        ? "text-background"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {isActive && (
                      <motion.span
                        layoutId="landing-billing-pill"
                        transition={{ type: "spring", stiffness: 450, damping: 34 }}
                        className="absolute inset-0 -z-10 rounded-full bg-foreground shadow-sm"
                      />
                    )}
                    <span className="capitalize">{cycle}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* 4 Paid Pricing Cards — Selected plan smoothly elevates & grows larger */}
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-5 items-stretch pt-4 pb-2">
          {PLANS.map((plan, idx) => {
            const isSelected = selectedPlan === plan.id;
            const activePrice = billing === "monthly" ? plan.monthlyPrice : plan.yearlyPrice;

            return (
              <motion.div
                key={plan.id}
                layout
                role="button"
                tabIndex={0}
                aria-pressed={isSelected}
                onClick={() => setSelectedPlan(plan.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setSelectedPlan(plan.id);
                  }
                }}
                initial={{ opacity: 0, y: 18, scale: isSelected ? 1.03 : 1 }}
                whileInView={{ opacity: 1, y: 0 }}
                animate={{
                  scale: isSelected ? 1.03 : 1,
                }}
                viewport={{ once: true, amount: 0.2 }}
                transition={{
                  layout: { type: "spring", stiffness: 320, damping: 28 },
                  scale: { type: "spring", stiffness: 340, damping: 26 },
                  opacity: { duration: 0.35, delay: idx * 0.06 },
                  y: { duration: 0.35, delay: idx * 0.06 },
                }}
                whileHover={{
                  y: -6,
                  scale: isSelected ? 1.045 : 1.015,
                  transition: { type: "spring", stiffness: 360, damping: 24 },
                }}
                whileTap={{ scale: isSelected ? 1.01 : 0.99 }}
                className={cn(
                  "group relative rounded-2xl flex flex-col justify-between text-left cursor-pointer transition-[padding,min-height,background-color,border-color,box-shadow] duration-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                  isSelected
                    ? "p-8 md:py-11 min-h-[470px] bg-muted/55 dark:bg-card/90 border-[1.5px] border-foreground shadow-xl shadow-black/5 dark:shadow-black/30 z-10"
                    : "p-7 min-h-[415px] bg-background/95 dark:bg-card/40 border border-border/80 hover:border-foreground/45 hover:shadow-lg hover:shadow-black/5"
                )}
              >
                <div>
                  <h3 className="text-base font-semibold tracking-tight text-foreground">
                    {plan.name}
                  </h3>
                  <p className="mt-2 text-xs sm:text-[13px] text-muted-foreground leading-relaxed min-h-[38px]">
                    {plan.description}
                  </p>
                  <p className="mt-2 inline-flex items-center rounded-full bg-primary/10 px-2.5 py-0.5 text-[11px] font-medium text-primary tabular-nums">
                    {plan.creditsLabel}
                  </p>

                  {/* Slot-Reel Blurred Price Switch */}
                  <div className="mt-6 flex items-center gap-1.5">
                    <SlotPrice value={activePrice} billing={billing} />
                    <span className="text-xs text-muted-foreground pt-2">/month</span>
                    <AnimatePresence initial={false}>
                      {billing === "yearly" && (
                        <motion.span
                          key="billed-yearly"
                          initial={{ opacity: 0, scale: 0.9, y: 4 }}
                          animate={{ opacity: 1, scale: 1, y: 0 }}
                          exit={{ opacity: 0, scale: 0.9, y: -4 }}
                          transition={{ duration: 0.2 }}
                          className="ml-1 mt-2 text-[10px] font-medium px-2 py-0.5 rounded-full bg-primary/10 text-primary"
                        >
                          billed yearly
                        </motion.span>
                      )}
                    </AnimatePresence>
                  </div>

                  {/* Feature List with Filled Check Circles */}
                  <ul className="mt-6 space-y-3">
                    {plan.features.map((feat) => (
                      <li
                        key={feat}
                        className="flex items-start gap-2.5 text-xs sm:text-[13px] text-foreground/85"
                      >
                        <span
                          className={cn(
                            "mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full transition-colors duration-200",
                            isSelected
                              ? "bg-foreground text-background"
                              : "bg-foreground/85 text-background group-hover:bg-foreground"
                          )}
                        >
                          <Check className="w-2.5 h-2.5 stroke-[3]" />
                        </span>
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* Pill CTA Button */}
                <div className="mt-8 pt-2">
                  <Link
                    href={plan.href}
                    onClick={(e) => e.stopPropagation()}
                    className={cn(
                      "inline-flex w-full h-11 items-center justify-center gap-2 rounded-full text-xs sm:text-sm font-medium transition-all duration-200",
                      isSelected
                        ? "bg-foreground text-background hover:opacity-90 shadow-sm"
                        : "border border-border bg-background text-foreground hover:border-foreground/50 hover:bg-muted/50"
                    )}
                  >
                    <span>Get Started</span>
                    <ArrowRight className="w-3.5 h-3.5 transition-transform duration-200 group-hover:translate-x-1" />
                  </Link>
                </div>
              </motion.div>
            );
          })}
        </div>

        {/* Free tier & Credit Top-Up Strip */}
        <div className="rounded-2xl border border-border/80 bg-card/60 px-6 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4 text-xs sm:text-[13px]">
          <div className="space-y-0.5">
            <p className="font-semibold text-foreground">
              Free Plan — $0/mo · 1,000 credits · 1 database
            </p>
            <p className="text-muted-foreground">
              Need extra credits without upgrading? Top up anytime: <strong className="text-foreground">$10</strong> for 7,500 credits or <strong className="text-foreground">$25</strong> for 22,000 credits.
            </p>
          </div>
          <Link
            href="/connect"
            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-full border border-border bg-background px-5 text-xs font-medium text-foreground hover:border-foreground/50 shrink-0"
          >
            Start Free
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        {/* Editorial Closing CTA */}
        <div className="border-t border-border pt-14 flex flex-col lg:flex-row lg:items-end justify-between gap-8">
          <div className="space-y-4 max-w-2xl">
            <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-primary">
              Start in under 2 minutes
            </p>
            <h2 className="font-serif text-4xl sm:text-6xl tracking-tight leading-[1.0] text-foreground">
              Connect a database.
              <span className="block text-primary">See it for yourself.</span>
            </h2>
          </div>

          <div className="flex flex-col sm:flex-row gap-3 font-sans text-xs font-semibold tracking-wider uppercase shrink-0">
            <Link
              href="/connect"
              className="inline-flex h-12 items-center justify-center gap-2 bg-primary px-8 text-primary-foreground border border-primary hover:bg-foreground hover:text-background hover:border-foreground transition-colors"
            >
              Connect Database
              <ArrowRight className="w-4 h-4" />
            </Link>
            <Link
              href="/dashboard/visual-studio"
              className="inline-flex h-12 items-center justify-center px-7 border border-foreground text-foreground hover:bg-foreground hover:text-background transition-colors"
            >
              Try SQL Studio
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
