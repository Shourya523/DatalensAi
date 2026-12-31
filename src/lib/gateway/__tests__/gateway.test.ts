import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildRoutingChain,
  calculateCreditsFromCost,
  calculateProviderCostUsd,
  estimateOperationCost,
  resolveQualityTier,
} from "../models";
import { invokeAiGateway } from "../gateway";

describe("Centralized AI Gateway Routing & Pricing", () => {
  it("routes simple ops to fast, SQL/chat to balanced, and multi-agent to reasoning", () => {
    assert.equal(resolveQualityTier("intent_classification"), "fast");
    assert.equal(resolveQualityTier("short_explanation"), "fast");
    assert.equal(resolveQualityTier("nl_to_sql"), "balanced");
    assert.equal(resolveQualityTier("ai_schema_chat"), "balanced");
    assert.equal(resolveQualityTier("multi_agent_workflow"), "reasoning");
    assert.equal(resolveQualityTier("database_analysis"), "reasoning");
  });

  it("builds ordered fallback chain respecting preferred model and tier hierarchy", () => {
    const chain = buildRoutingChain({
      tier: "reasoning",
      preferredModel: "claude-3-7-sonnet-20250219",
    });
    assert.equal(chain[0]?.id, "claude-3-7-sonnet-20250219");
    assert.ok(chain.length >= 3);
    assert.ok(chain.some((m) => m.qualityTier === "balanced"));
  });

  it("computes accurate USD cost and rounded credit consumption", () => {
    const cost = calculateProviderCostUsd({
      model: "gemini-2.5-flash",
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
    });
    assert.equal(cost, 0.75); // $0.15 + $0.60

    const credits = calculateCreditsFromCost({
      providerCostUsd: 0.01,
      marginMultiplier: 2.5,
      creditValueUsd: 0.001,
    });
    assert.equal(credits, 25);

    const est = estimateOperationCost({ operationType: "nl_to_sql" });
    assert.ok(est.estimatedCredits >= 1);
    assert.equal(est.qualityTier, "balanced");
  });

  it("enforces zero-row privacy BEFORE attempting any provider network call", async () => {
    await assert.rejects(
      () =>
        invokeAiGateway({
          operationType: "nl_to_sql",
          systemInstruction: "test",
          prompt: "test",
          privacyCheckedPayload: {
            table: "customers",
            sampleRows: [{ email: "secret@example.com" }],
          },
        }),
      /Privacy Policy Violation/i
    );
  });
});
