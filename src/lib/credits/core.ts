import type { AiOperationType, AiQualityTier } from "@/src/lib/gateway/types";

export type PlanId = "free" | "starter" | "pro" | "business" | "enterprise";

export type CreditPlanDefinition = {
  id: PlanId;
  name: string;
  monthlyPriceUsd: number;
  monthlyCreditAllowance: number;
  hourlyRateLimit: number;
  dailyCreditCap: number;
  maxConcurrentAiOps: number;
  maxOperationCostCredits: number;
  databaseLimit: number;
  rolloverEnabled: boolean;
  creditExpiryDays: number;
  topUpEnabled: boolean;
  byokAllowed: boolean;
};

export const DEFAULT_CREDIT_PLANS: CreditPlanDefinition[] = [
  {
    id: "free",
    name: "Free",
    monthlyPriceUsd: 0,
    monthlyCreditAllowance: 1000,
    hourlyRateLimit: 30,
    dailyCreditCap: 250,
    maxConcurrentAiOps: 2,
    maxOperationCostCredits: 150,
    databaseLimit: 1,
    rolloverEnabled: false,
    creditExpiryDays: 30,
    topUpEnabled: true,
    byokAllowed: false,
  },
  {
    id: "starter",
    name: "Starter",
    monthlyPriceUsd: 15,
    monthlyCreditAllowance: 8_000,
    hourlyRateLimit: 100,
    dailyCreditCap: 2_000,
    maxConcurrentAiOps: 4,
    maxOperationCostCredits: 400,
    databaseLimit: 3,
    rolloverEnabled: false,
    creditExpiryDays: 30,
    topUpEnabled: true,
    byokAllowed: false,
  },
  {
    id: "pro",
    name: "Pro",
    monthlyPriceUsd: 39,
    monthlyCreditAllowance: 28_000,
    hourlyRateLimit: 250,
    dailyCreditCap: 6_500,
    maxConcurrentAiOps: 8,
    maxOperationCostCredits: 1_000,
    databaseLimit: 10,
    rolloverEnabled: true,
    creditExpiryDays: 60,
    topUpEnabled: true,
    byokAllowed: true,
  },
  {
    id: "business",
    name: "Business",
    monthlyPriceUsd: 119,
    monthlyCreditAllowance: 100_000,
    hourlyRateLimit: 700,
    dailyCreditCap: 22_000,
    maxConcurrentAiOps: 16,
    maxOperationCostCredits: 2_500,
    databaseLimit: 30,
    rolloverEnabled: true,
    creditExpiryDays: 90,
    topUpEnabled: true,
    byokAllowed: true,
  },
  {
    id: "enterprise",
    name: "Enterprise",
    monthlyPriceUsd: 349,
    monthlyCreditAllowance: 350_000,
    hourlyRateLimit: 2_500,
    dailyCreditCap: 100_000,
    maxConcurrentAiOps: 40,
    maxOperationCostCredits: 10_000,
    databaseLimit: 500,
    rolloverEnabled: true,
    creditExpiryDays: 365,
    topUpEnabled: true,
    byokAllowed: true,
  },
];

export type CreditTopUpPack = {
  id: string;
  label: string;
  priceUsd: number;
  credits: number;
  badge?: string;
};

export const CREDIT_TOPUP_PACKS: CreditTopUpPack[] = [
  { id: "pack-10", label: "Boost Pack", priceUsd: 10, credits: 7_500 },
  { id: "pack-25", label: "Growth Pack", priceUsd: 25, credits: 22_000, badge: "Best value" },
];

export type PricingRuleDefinition = {
  operationType: AiOperationType;
  displayName: string;
  isBillable: boolean;
  defaultTier: AiQualityTier;
  marginMultiplier: number;
  creditValueUsd: number;
  flatComputeFeeUsd: number;
  minCredits: number;
  maxCredits: number;
  estimatedAvgCredits: number;
};

export const FREE_OPERATIONS: ReadonlySet<AiOperationType> = new Set([
  "navigation",
  "schema_browsing",
  "graph_exploration",
  "manual_metadata_edit",
  "basic_sql_execution",
]);

export const DEFAULT_PRICING_RULES: PricingRuleDefinition[] = [
  // Free operations (always 0 credits)
  { operationType: "navigation", displayName: "Dashboard & Navigation", isBillable: false, defaultTier: "fast", marginMultiplier: 1, creditValueUsd: 0.001, flatComputeFeeUsd: 0, minCredits: 0, maxCredits: 0, estimatedAvgCredits: 0 },
  { operationType: "schema_browsing", displayName: "Schema Browsing", isBillable: false, defaultTier: "fast", marginMultiplier: 1, creditValueUsd: 0.001, flatComputeFeeUsd: 0, minCredits: 0, maxCredits: 0, estimatedAvgCredits: 0 },
  { operationType: "graph_exploration", displayName: "Graph Exploration & Saved Views", isBillable: false, defaultTier: "fast", marginMultiplier: 1, creditValueUsd: 0.001, flatComputeFeeUsd: 0, minCredits: 0, maxCredits: 0, estimatedAvgCredits: 0 },
  { operationType: "manual_metadata_edit", displayName: "Manual Metadata Editing", isBillable: false, defaultTier: "fast", marginMultiplier: 1, creditValueUsd: 0.001, flatComputeFeeUsd: 0, minCredits: 0, maxCredits: 0, estimatedAvgCredits: 0 },
  { operationType: "basic_sql_execution", displayName: "Basic SQL Execution (Fair Use)", isBillable: false, defaultTier: "fast", marginMultiplier: 1, creditValueUsd: 0.001, flatComputeFeeUsd: 0, minCredits: 0, maxCredits: 0, estimatedAvgCredits: 0 },
  // Paid AI operations
  { operationType: "short_explanation", displayName: "Short AI Explanation", isBillable: true, defaultTier: "fast", marginMultiplier: 2.5, creditValueUsd: 0.001, flatComputeFeeUsd: 0, minCredits: 1, maxCredits: 25, estimatedAvgCredits: 2 },
  { operationType: "intent_classification", displayName: "Intent Classification", isBillable: true, defaultTier: "fast", marginMultiplier: 2.5, creditValueUsd: 0.001, flatComputeFeeUsd: 0, minCredits: 1, maxCredits: 15, estimatedAvgCredits: 1 },
  { operationType: "metadata_interpretation", displayName: "Metadata Interpretation", isBillable: true, defaultTier: "fast", marginMultiplier: 2.5, creditValueUsd: 0.001, flatComputeFeeUsd: 0, minCredits: 1, maxCredits: 60, estimatedAvgCredits: 4 },
  { operationType: "ai_schema_chat", displayName: "AI Schema Chat", isBillable: true, defaultTier: "balanced", marginMultiplier: 2.5, creditValueUsd: 0.001, flatComputeFeeUsd: 0, minCredits: 1, maxCredits: 150, estimatedAvgCredits: 8 },
  { operationType: "nl_to_sql", displayName: "Natural Language to SQL", isBillable: true, defaultTier: "balanced", marginMultiplier: 2.5, creditValueUsd: 0.001, flatComputeFeeUsd: 0, minCredits: 1, maxCredits: 120, estimatedAvgCredits: 6 },
  { operationType: "query_explanation", displayName: "AI Query Explanation", isBillable: true, defaultTier: "balanced", marginMultiplier: 2.5, creditValueUsd: 0.001, flatComputeFeeUsd: 0, minCredits: 1, maxCredits: 80, estimatedAvgCredits: 4 },
  { operationType: "relationship_inference", displayName: "AI Relationship Inference", isBillable: true, defaultTier: "balanced", marginMultiplier: 2.5, creditValueUsd: 0.001, flatComputeFeeUsd: 0, minCredits: 2, maxCredits: 200, estimatedAvgCredits: 12 },
  { operationType: "entity_resolution", displayName: "AI Entity Resolution", isBillable: true, defaultTier: "balanced", marginMultiplier: 2.5, creditValueUsd: 0.001, flatComputeFeeUsd: 0, minCredits: 2, maxCredits: 200, estimatedAvgCredits: 14 },
  { operationType: "query_optimization", displayName: "AI Query Optimization", isBillable: true, defaultTier: "balanced", marginMultiplier: 2.5, creditValueUsd: 0.001, flatComputeFeeUsd: 0, minCredits: 2, maxCredits: 120, estimatedAvgCredits: 8 },
  { operationType: "dashboard_generation", displayName: "AI Dashboard Generation", isBillable: true, defaultTier: "balanced", marginMultiplier: 2.5, creditValueUsd: 0.001, flatComputeFeeUsd: 0.002, minCredits: 5, maxCredits: 350, estimatedAvgCredits: 25 },
  { operationType: "database_analysis", displayName: "AI Database Analysis", isBillable: true, defaultTier: "reasoning", marginMultiplier: 2.8, creditValueUsd: 0.001, flatComputeFeeUsd: 0.005, minCredits: 10, maxCredits: 600, estimatedAvgCredits: 60 },
  { operationType: "graph_generation", displayName: "AI Graph Generation", isBillable: true, defaultTier: "reasoning", marginMultiplier: 2.8, creditValueUsd: 0.001, flatComputeFeeUsd: 0.004, minCredits: 10, maxCredits: 500, estimatedAvgCredits: 45 },
  { operationType: "multi_agent_workflow", displayName: "Multi-Agent Workflow", isBillable: true, defaultTier: "reasoning", marginMultiplier: 3.0, creditValueUsd: 0.001, flatComputeFeeUsd: 0.01, minCredits: 15, maxCredits: 1000, estimatedAvgCredits: 120 },
  { operationType: "ai_report", displayName: "AI-Generated Report", isBillable: true, defaultTier: "reasoning", marginMultiplier: 2.8, creditValueUsd: 0.001, flatComputeFeeUsd: 0.005, minCredits: 10, maxCredits: 600, estimatedAvgCredits: 55 },
  { operationType: "scheduled_insight", displayName: "Scheduled AI Insight", isBillable: true, defaultTier: "reasoning", marginMultiplier: 2.5, creditValueUsd: 0.001, flatComputeFeeUsd: 0.002, minCredits: 5, maxCredits: 300, estimatedAvgCredits: 20 },
  { operationType: "benchmark_eval", displayName: "Benchmark Evaluation", isBillable: true, defaultTier: "balanced", marginMultiplier: 1.0, creditValueUsd: 0.001, flatComputeFeeUsd: 0, minCredits: 0, maxCredits: 500, estimatedAvgCredits: 5 },
];

export function isCreditChargedOperation(operationType: AiOperationType): boolean {
  if (FREE_OPERATIONS.has(operationType)) return false;
  const rule = DEFAULT_PRICING_RULES.find((r) => r.operationType === operationType);
  return rule ? rule.isBillable : true;
}

export function getPricingRule(operationType: AiOperationType): PricingRuleDefinition {
  return (
    DEFAULT_PRICING_RULES.find((r) => r.operationType === operationType) ??
    DEFAULT_PRICING_RULES[8]
  );
}

export function getPlanDefinition(planId: string): CreditPlanDefinition {
  return (
    DEFAULT_CREDIT_PLANS.find((p) => p.id === planId) ?? DEFAULT_CREDIT_PLANS[0]
  );
}

export function computeAvailableCredits(balance: number, reserved: number): number {
  return Math.max(0, balance - Math.max(0, reserved));
}

export function computeSettlementDelta(params: {
  estimatedCredits: number;
  actualCredits: number;
  currentBalance: number;
  currentReserved: number;
}): {
  nextBalance: number;
  nextReserved: number;
  refundedCredits: number;
  chargedCredits: number;
} {
  const est = Math.max(0, Math.round(params.estimatedCredits));
  const actual = Math.max(0, Math.round(params.actualCredits));
  // Never force negative balances during settlement — cap debit at available balance
  const chargedCredits = Math.min(params.currentBalance, actual);
  const refundedCredits = Math.max(0, est - chargedCredits);
  const nextBalance = Math.max(0, params.currentBalance - chargedCredits);
  const nextReserved = Math.max(0, params.currentReserved - est);
  return { nextBalance, nextReserved, refundedCredits, chargedCredits };
}

export function evaluateRateLimits(params: {
  plan: CreditPlanDefinition;
  hourlyRequestCount: number;
  dailyCreditsUsed: number;
  activeConcurrentOps: number;
  estimatedCredits: number;
}): { allowed: boolean; reason?: string } {
  if (params.hourlyRequestCount >= params.plan.hourlyRateLimit) {
    return {
      allowed: false,
      reason: `Hourly rate limit reached (${params.plan.hourlyRateLimit} requests/hour on ${params.plan.name}).`,
    };
  }
  if (params.dailyCreditsUsed + params.estimatedCredits > params.plan.dailyCreditCap) {
    return {
      allowed: false,
      reason: `Daily credit cap reached (${params.plan.dailyCreditCap.toLocaleString()} credits/day on ${params.plan.name}).`,
    };
  }
  if (params.activeConcurrentOps >= params.plan.maxConcurrentAiOps) {
    return {
      allowed: false,
      reason: `Too many concurrent AI operations (max ${params.plan.maxConcurrentAiOps} on ${params.plan.name}).`,
    };
  }
  if (params.estimatedCredits > params.plan.maxOperationCostCredits) {
    return {
      allowed: false,
      reason: `Estimated cost (${params.estimatedCredits} credits) exceeds single-operation limit (${params.plan.maxOperationCostCredits}).`,
    };
  }
  return { allowed: true };
}
