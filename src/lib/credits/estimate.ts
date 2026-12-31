/**
 * Pure, live client-side estimator for onboarding token & credit consumption.
 * Normal usage within standard limits is clearly labeled FREE / Included.
 */

export const NORMAL_FREE_ONBOARDING_TOKENS = 20_000;
export const NORMAL_FREE_ONBOARDING_CREDITS = 40;

export type OnboardingUsageEstimate = {
  estimatedTokens: number;
  estimatedCredits: number;
  exceedsNormalLimit: boolean;
  label: string;
  hint: string;
};

export function estimateStage1Usage(params: {
  tableCount: number;
  columnCount: number;
  relationshipCount: number;
  metricCount: number;
  ruleCount: number;
  extraContextChars?: number;
}): OnboardingUsageEstimate {
  const tokens =
    1_200 +
    params.tableCount * 220 +
    params.columnCount * 28 +
    params.relationshipCount * 65 +
    params.metricCount * 90 +
    params.ruleCount * 75 +
    Math.ceil((params.extraContextChars ?? 0) / 4);

  // Conservative blended cost (~$0.0005 / 1k tokens × 2.5 margin / $0.001 credit)
  const estimatedCredits = Math.max(1, Math.ceil((tokens / 1000) * 1.3));
  const exceeds =
    tokens > NORMAL_FREE_ONBOARDING_TOKENS || estimatedCredits > NORMAL_FREE_ONBOARDING_CREDITS;

  return {
    estimatedTokens: tokens,
    estimatedCredits,
    exceedsNormalLimit: exceeds,
    label: exceeds
      ? `~${(tokens / 1000).toFixed(1)}k tokens (~${estimatedCredits} credits)`
      : `Included free (~${(tokens / 1000).toFixed(1)}k tokens)`,
    hint: exceeds
      ? "Exceeds standard free onboarding allowance due to large schema size."
      : "Within normal free usage limits.",
  };
}

export function estimateStage2Usage(params: {
  chartCount: number;
  preferredTablesCount: number;
  tableCombinationsCount: number;
  includeSummaries: boolean;
  includeRecommendations: boolean;
  requirementsChars?: number;
  detailLevel: "executive" | "balanced" | "detailed" | string;
}): OnboardingUsageEstimate {
  const detailBonus =
    params.detailLevel === "detailed" ? 2_200 : params.detailLevel === "balanced" ? 1_200 : 600;

  const tokens =
    1_500 +
    detailBonus +
    params.chartCount * 420 +
    params.preferredTablesCount * 260 +
    params.tableCombinationsCount * 380 +
    (params.includeSummaries ? 900 : 0) +
    (params.includeRecommendations ? 1_100 : 0) +
    Math.ceil((params.requirementsChars ?? 0) / 4);

  const estimatedCredits = Math.max(1, Math.ceil((tokens / 1000) * 1.45));
  const exceeds =
    tokens > NORMAL_FREE_ONBOARDING_TOKENS || estimatedCredits > NORMAL_FREE_ONBOARDING_CREDITS;

  return {
    estimatedTokens: tokens,
    estimatedCredits,
    exceedsNormalLimit: exceeds,
    label: exceeds
      ? `~${(tokens / 1000).toFixed(1)}k tokens (~${estimatedCredits} credits)`
      : `Included free (~${(tokens / 1000).toFixed(1)}k tokens)`,
    hint: exceeds
      ? "Exceeds standard free onboarding limit — reduce chart count or combinations to lower usage."
      : "Within normal free usage limits.",
  };
}
