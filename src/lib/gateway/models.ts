import type {
  AiOperationType,
  AiProvider,
  AiQualityTier,
  CostEstimate,
  ModelRouteConfig,
} from "./types";

/**
 * Centralized Model Catalog & Pricing Registry (USD per 1M tokens).
 * Admin overrides from `ai_model_configs` can supersede defaults dynamically.
 */
export const DEFAULT_MODEL_CATALOG: ModelRouteConfig[] = [
  {
    id: "gemini-2.5-flash-lite",
    provider: "gemini",
    displayName: "Gemini 2.5 Flash Lite",
    qualityTier: "fast",
    litellmAlias: "datalens-fast",
    inputCostPer1mUsd: 0.075,
    outputCostPer1mUsd: 0.3,
    maxOutputTokens: 4096,
    priority: 1,
    isEnabled: true,
  },
  {
    id: "llama-3.1-8b-instant",
    provider: "groq",
    displayName: "Groq Llama 3.1 8B Instant",
    qualityTier: "fast",
    litellmAlias: "datalens-fast",
    inputCostPer1mUsd: 0.05,
    outputCostPer1mUsd: 0.08,
    maxOutputTokens: 4096,
    priority: 2,
    isEnabled: true,
  },
  {
    id: "gemini-2.5-flash",
    provider: "gemini",
    displayName: "Gemini 2.5 Flash",
    qualityTier: "balanced",
    litellmAlias: "datalens-balanced",
    inputCostPer1mUsd: 0.15,
    outputCostPer1mUsd: 0.6,
    maxOutputTokens: 8192,
    priority: 1,
    isEnabled: true,
  },
  {
    id: "gpt-4o-mini",
    provider: "openai",
    displayName: "OpenAI GPT-4o Mini",
    qualityTier: "balanced",
    litellmAlias: "datalens-balanced",
    inputCostPer1mUsd: 0.15,
    outputCostPer1mUsd: 0.6,
    maxOutputTokens: 8192,
    priority: 2,
    isEnabled: true,
  },
  {
    id: "gemini-2.5-pro",
    provider: "gemini",
    displayName: "Gemini 2.5 Pro",
    qualityTier: "reasoning",
    litellmAlias: "datalens-reasoning",
    inputCostPer1mUsd: 1.25,
    outputCostPer1mUsd: 5.0,
    maxOutputTokens: 16384,
    priority: 1,
    isEnabled: true,
  },
  {
    id: "claude-3-7-sonnet-20250219",
    provider: "anthropic",
    displayName: "Claude 3.7 Sonnet",
    qualityTier: "reasoning",
    litellmAlias: "datalens-reasoning",
    inputCostPer1mUsd: 3.0,
    outputCostPer1mUsd: 15.0,
    maxOutputTokens: 16384,
    priority: 2,
    isEnabled: true,
  },
  {
    id: "gpt-4o",
    provider: "openai",
    displayName: "OpenAI GPT-4o",
    qualityTier: "reasoning",
    litellmAlias: "datalens-reasoning",
    inputCostPer1mUsd: 2.5,
    outputCostPer1mUsd: 10.0,
    maxOutputTokens: 16384,
    priority: 3,
    isEnabled: true,
  },
];

/**
 * Intelligent operation-specific routing matrix.
 * Simple tasks route to inexpensive fast models; complex tasks route to reasoning models.
 */
export const OPERATION_ROUTING_TIER: Record<AiOperationType, AiQualityTier> = {
  navigation: "fast",
  schema_browsing: "fast",
  graph_exploration: "fast",
  manual_metadata_edit: "fast",
  basic_sql_execution: "fast",
  short_explanation: "fast",
  intent_classification: "fast",
  metadata_interpretation: "fast",
  ai_schema_chat: "balanced",
  nl_to_sql: "balanced",
  query_explanation: "balanced",
  relationship_inference: "balanced",
  entity_resolution: "balanced",
  query_optimization: "balanced",
  dashboard_generation: "balanced",
  benchmark_eval: "balanced",
  database_analysis: "reasoning",
  graph_generation: "reasoning",
  multi_agent_workflow: "reasoning",
  ai_report: "reasoning",
  scheduled_insight: "reasoning",
};

export function resolveQualityTier(
  operationType: AiOperationType,
  override?: AiQualityTier
): AiQualityTier {
  return override ?? OPERATION_ROUTING_TIER[operationType] ?? "balanced";
}

export function getModelConfig(
  modelId: string,
  catalog: ModelRouteConfig[] = DEFAULT_MODEL_CATALOG
): ModelRouteConfig | undefined {
  return catalog.find((m) => m.id === modelId);
}

/**
 * Builds an ordered fallback chain for a given tier, placing any preferred model first.
 */
export function buildRoutingChain(params: {
  tier: AiQualityTier;
  preferredModel?: string;
  availableProviders?: Set<AiProvider>;
  catalog?: ModelRouteConfig[];
}): ModelRouteConfig[] {
  const catalog = (params.catalog ?? DEFAULT_MODEL_CATALOG).filter((m) => m.isEnabled);
  const tierOrder: AiQualityTier[] =
    params.tier === "fast"
      ? ["fast", "balanced"]
      : params.tier === "reasoning"
        ? ["reasoning", "balanced"]
        : ["balanced", "fast", "reasoning"];

  const chain: ModelRouteConfig[] = [];
  const seen = new Set<string>();
  const push = (m: ModelRouteConfig) => {
    if (seen.has(m.id)) return;
    if (params.availableProviders && !params.availableProviders.has(m.provider)) return;
    seen.add(m.id);
    chain.push(m);
  };

  if (params.preferredModel) {
    const pref = catalog.find((m) => m.id === params.preferredModel);
    if (pref) push(pref);
  }

  for (const t of tierOrder) {
    const tierModels = catalog
      .filter((m) => m.qualityTier === t)
      .sort((a, b) => a.priority - b.priority);
    tierModels.forEach(push);
  }

  return chain;
}

export function estimateTokensFromText(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

export function calculateProviderCostUsd(params: {
  model: string;
  inputTokens: number;
  outputTokens: number;
  embeddingTokens?: number;
  catalog?: ModelRouteConfig[];
}): number {
  const cfg = getModelConfig(params.model, params.catalog);
  const inRate = cfg?.inputCostPer1mUsd ?? 0.15;
  const outRate = cfg?.outputCostPer1mUsd ?? 0.6;
  const embRate = 0.02; // $0.02 / 1M embedding tokens baseline
  const cost =
    (Math.max(0, params.inputTokens) * inRate +
      Math.max(0, params.outputTokens) * outRate +
      Math.max(0, params.embeddingTokens ?? 0) * embRate) /
    1_000_000;
  return Number(cost.toFixed(8));
}

/**
 * Conceptual formula:
 *   Credits consumed = ceil((providerCostUsd + flatComputeFeeUsd) * marginMultiplier / creditValueUsd)
 */
export function calculateCreditsFromCost(params: {
  providerCostUsd: number;
  flatComputeFeeUsd?: number;
  marginMultiplier?: number;
  creditValueUsd?: number;
  minCredits?: number;
  maxCredits?: number;
}): number {
  const margin = params.marginMultiplier ?? 2.5;
  const creditValue = Math.max(0.00001, params.creditValueUsd ?? 0.001);
  const baseUsd = Math.max(0, params.providerCostUsd) + Math.max(0, params.flatComputeFeeUsd ?? 0);
  const raw = Math.ceil((baseUsd * margin) / creditValue);
  const min = params.minCredits ?? 1;
  const max = params.maxCredits ?? 10000;
  return Math.max(min, Math.min(max, raw));
}

export function estimateOperationCost(params: {
  operationType: AiOperationType;
  promptText?: string;
  expectedOutputTokens?: number;
  qualityTier?: AiQualityTier;
  preferredModel?: string;
  marginMultiplier?: number;
  creditValueUsd?: number;
}): CostEstimate {
  const tier = resolveQualityTier(params.operationType, params.qualityTier);
  const chain = buildRoutingChain({ tier, preferredModel: params.preferredModel });
  const selected = chain[0] ?? DEFAULT_MODEL_CATALOG[2];
  const estimatedInputTokens = params.promptText
    ? estimateTokensFromText(params.promptText)
    : tier === "reasoning"
      ? 2400
      : tier === "balanced"
        ? 1200
        : 400;
  const estimatedOutputTokens =
    params.expectedOutputTokens ??
    (tier === "reasoning" ? 1200 : tier === "balanced" ? 600 : 250);

  const estimatedProviderCostUsd = calculateProviderCostUsd({
    model: selected.id,
    inputTokens: estimatedInputTokens,
    outputTokens: estimatedOutputTokens,
  });

  const estimatedCredits = calculateCreditsFromCost({
    providerCostUsd: estimatedProviderCostUsd,
    marginMultiplier: params.marginMultiplier,
    creditValueUsd: params.creditValueUsd,
  });

  return {
    operationType: params.operationType,
    qualityTier: tier,
    selectedModel: selected.id,
    estimatedInputTokens,
    estimatedOutputTokens,
    estimatedProviderCostUsd,
    estimatedCredits,
  };
}
