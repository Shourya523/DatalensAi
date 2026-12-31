export type AiProvider =
  | "litellm"
  | "gemini"
  | "groq"
  | "openai"
  | "anthropic"
  | "compatible";

export type AiQualityTier = "fast" | "balanced" | "reasoning";

export type AiOperationType =
  // Free operations (always 0 credits)
  | "navigation"
  | "schema_browsing"
  | "graph_exploration"
  | "manual_metadata_edit"
  | "basic_sql_execution"
  // Billable AI operations
  | "short_explanation"
  | "intent_classification"
  | "metadata_interpretation"
  | "ai_schema_chat"
  | "nl_to_sql"
  | "query_explanation"
  | "database_analysis"
  | "graph_generation"
  | "relationship_inference"
  | "entity_resolution"
  | "multi_agent_workflow"
  | "ai_report"
  | "scheduled_insight"
  | "query_optimization"
  | "dashboard_generation"
  | "benchmark_eval";

export type ModelRouteConfig = {
  id: string;
  provider: AiProvider;
  displayName: string;
  qualityTier: AiQualityTier;
  litellmAlias: string;
  inputCostPer1mUsd: number;
  outputCostPer1mUsd: number;
  maxOutputTokens: number;
  priority: number;
  isEnabled: boolean;
};

export type GatewayRequest = {
  operationType: AiOperationType;
  systemInstruction: string;
  prompt: string;
  preferredModel?: string;
  qualityTier?: AiQualityTier;
  maxOutputTokens?: number;
  temperature?: number;
  timeoutMs?: number;
  maxRetries?: number;
  allowFallback?: boolean;
  /** Encrypted or server-side resolved BYOK credential (never sent to client!). */
  byok?: {
    provider: AiProvider;
    apiKey: string;
  };
  /** Optional raw metadata payload scanned by assertNoRowLevelData(). */
  privacyCheckedPayload?: Record<string, unknown>;
};

export type GatewayUsage = {
  inputTokens: number;
  outputTokens: number;
  embeddingTokens: number;
  providerCostUsd: number;
};

export type GatewayResponse = {
  text: string;
  provider: AiProvider;
  model: string;
  qualityTier: AiQualityTier;
  latencyMs: number;
  fallbackUsed: boolean;
  byokUsed: boolean;
  usage: GatewayUsage;
};

export type CostEstimate = {
  operationType: AiOperationType;
  qualityTier: AiQualityTier;
  selectedModel: string;
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  estimatedProviderCostUsd: number;
  estimatedCredits: number;
};
