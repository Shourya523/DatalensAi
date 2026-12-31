import type { PlanId } from "./core";

export type PaidPlanId = Exclude<PlanId, "free">;
export type PlanGroup = "personal" | "business";
export type BillingInterval = "monthly" | "yearly";

export type FeatureIconKey =
  | "sparkles"
  | "database"
  | "chat"
  | "lineage"
  | "code"
  | "shield"
  | "gauge"
  | "layers"
  | "users"
  | "key"
  | "lock"
  | "zap"
  | "check";

export interface PlanFeatureItem {
  text: string;
  icon: FeatureIconKey;
  colorClass: string;
}

export interface ShowcasePlanSpec {
  id: PaidPlanId;
  tierOrder: number;
  group: PlanGroup;
  name: string;
  headline: string;
  description: string;
  monthlyPrice: number;
  yearlyPrice: number;
  creditsLabel: string;
  monthlyCreditAllowance: number;
  landingCtaLabel: string;
  isContactSales?: boolean;
  features: PlanFeatureItem[];
}

export const SHOWCASE_PLANS: ShowcasePlanSpec[] = [
  {
    id: "starter",
    tierOrder: 1,
    group: "personal",
    name: "Starter",
    headline: "Essential database intelligence",
    description: "For solo builders exploring local, cloud, or uploaded schemas.",
    monthlyPrice: 15,
    yearlyPrice: 12,
    creditsLabel: "8,000 AI credits / mo",
    monthlyCreditAllowance: 8_000,
    landingCtaLabel: "Get Starter",
    features: [
      { text: "Up to 3 database connections", icon: "database", colorClass: "text-emerald-400" },
      { text: "Schema dictionary, lineage & explorer", icon: "lineage", colorClass: "text-violet-400" },
      { text: "~1,300 NL-to-SQL runs or ~320 dashboards", icon: "code", colorClass: "text-cyan-400" },
      { text: "Zero-row privacy chat assistant", icon: "chat", colorClass: "text-sky-400" },
      { text: "Free navigation & basic SQL execution", icon: "zap", colorClass: "text-amber-400" },
      { text: "30-day credit cycle & data quality audit", icon: "check", colorClass: "text-emerald-400" },
    ],
  },
  {
    id: "pro",
    tierOrder: 2,
    group: "personal",
    name: "Pro",
    headline: "Advanced BI & SQL workspace",
    description: "Best for analysts shipping dashboards, SQL Studio, and graphs weekly.",
    monthlyPrice: 39,
    yearlyPrice: 31,
    creditsLabel: "28,000 AI credits / mo",
    monthlyCreditAllowance: 28_000,
    landingCtaLabel: "Get Pro",
    features: [
      { text: "Everything in Starter (up to 10 DBs)", icon: "sparkles", colorClass: "text-sky-400" },
      { text: "60-day credit rollover & BYOK keys", icon: "key", colorClass: "text-amber-400" },
      { text: "~4,600 NL-to-SQL runs or ~1,100 dashboards", icon: "zap", colorClass: "text-cyan-400" },
      { text: "Knowledge Graph publishing & versions", icon: "lineage", colorClass: "text-purple-400" },
      { text: "Multi-page BI Studio & drag-drop layout editor", icon: "layers", colorClass: "text-indigo-400" },
      { text: "SQL Performance EXPLAIN & priority support", icon: "gauge", colorClass: "text-emerald-400" },
    ],
  },
  {
    id: "business",
    tierOrder: 3,
    group: "business",
    name: "Business",
    headline: "Governed team analytics",
    description: "For data teams governing dashboards across departments.",
    monthlyPrice: 119,
    yearlyPrice: 95,
    creditsLabel: "100,000 AI credits / mo",
    monthlyCreditAllowance: 100_000,
    landingCtaLabel: "Get Business",
    features: [
      { text: "Everything in Pro (up to 30 DBs)", icon: "sparkles", colorClass: "text-sky-400" },
      { text: "Department & table-level RBAC enforcement", icon: "lock", colorClass: "text-rose-400" },
      { text: "90-day credit rollover & shared budgets", icon: "zap", colorClass: "text-amber-400" },
      { text: "Custom dashboard groups & member isolation", icon: "users", colorClass: "text-teal-400" },
      { text: "Full audit logs & schema change tracking", icon: "shield", colorClass: "text-emerald-400" },
      { text: "BYOK routing across OpenAI, Claude & Gemini", icon: "key", colorClass: "text-indigo-400" },
    ],
  },
  {
    id: "enterprise",
    tierOrder: 4,
    group: "business",
    name: "Enterprise",
    headline: "Frontier governance & SLAs",
    description: "Dedicated scale, governance, SLAs, and custom model routing.",
    monthlyPrice: 349,
    yearlyPrice: 279,
    creditsLabel: "350,000 AI credits / mo",
    monthlyCreditAllowance: 350_000,
    landingCtaLabel: "Contact Sales",
    isContactSales: true,
    features: [
      { text: "Up to 500 database connections", icon: "database", colorClass: "text-emerald-400" },
      { text: "365-day rollover & custom top-up rates", icon: "zap", colorClass: "text-amber-400" },
      { text: "LiteLLM private proxy & BYOK vaults", icon: "key", colorClass: "text-sky-400" },
      { text: "Dedicated onboarding & SLA support", icon: "shield", colorClass: "text-violet-400" },
      { text: "Centralized invoicing & security reviews", icon: "lock", colorClass: "text-rose-400" },
      { text: "Custom VPC deployment & SSO controls", icon: "users", colorClass: "text-teal-400" },
    ],
  },
];

export function getShowcasePlanById(raw: string | null | undefined): ShowcasePlanSpec | null {
  if (!raw) return null;
  const cleaned = raw.trim().toLowerCase();
  return SHOWCASE_PLANS.find((p) => p.id === cleaned) ?? null;
}

export function getPlanTierRank(planId: string | null | undefined): number {
  switch ((planId || "free").toLowerCase()) {
    case "starter":
      return 1;
    case "pro":
      return 2;
    case "business":
      return 3;
    case "enterprise":
      return 4;
    default:
      return 0;
  }
}
