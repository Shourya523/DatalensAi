import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computeAvailableCredits,
  computeSettlementDelta,
  evaluateRateLimits,
  getPlanDefinition,
  isCreditChargedOperation,
} from "../core";

describe("Global Credit Engine", () => {
  it("keeps ordinary navigation, exploration, and basic SQL completely free", () => {
    assert.equal(isCreditChargedOperation("navigation"), false);
    assert.equal(isCreditChargedOperation("schema_browsing"), false);
    assert.equal(isCreditChargedOperation("graph_exploration"), false);
    assert.equal(isCreditChargedOperation("manual_metadata_edit"), false);
    assert.equal(isCreditChargedOperation("basic_sql_execution"), false);

    assert.equal(isCreditChargedOperation("ai_schema_chat"), true);
    assert.equal(isCreditChargedOperation("nl_to_sql"), true);
    assert.equal(isCreditChargedOperation("multi_agent_workflow"), true);
    assert.equal(isCreditChargedOperation("graph_generation"), true);
  });

  it("computes available credits safely without negative values", () => {
    assert.equal(computeAvailableCredits(1000, 250), 750);
    assert.equal(computeAvailableCredits(100, 150), 0);
  });

  it("settles reservations accurately and refunds unused holds without going negative", () => {
    const under = computeSettlementDelta({
      estimatedCredits: 100,
      actualCredits: 42,
      currentBalance: 500,
      currentReserved: 100,
    });
    assert.equal(under.chargedCredits, 42);
    assert.equal(under.refundedCredits, 58);
    assert.equal(under.nextBalance, 458);
    assert.equal(under.nextReserved, 0);

    // Over-budget guard: never forces balance below zero
    const over = computeSettlementDelta({
      estimatedCredits: 50,
      actualCredits: 900,
      currentBalance: 120,
      currentReserved: 50,
    });
    assert.equal(over.chargedCredits, 120);
    assert.equal(over.nextBalance, 0);
    assert.equal(over.nextReserved, 0);
  });

  it("enforces hourly, daily, concurrency, and max single-op rate limits", () => {
    const free = getPlanDefinition("free");
    assert.equal(
      evaluateRateLimits({
        plan: free,
        hourlyRequestCount: 0,
        dailyCreditsUsed: 0,
        activeConcurrentOps: 0,
        estimatedCredits: 10,
      }).allowed,
      true
    );
    assert.equal(
      evaluateRateLimits({
        plan: free,
        hourlyRequestCount: free.hourlyRateLimit,
        dailyCreditsUsed: 0,
        activeConcurrentOps: 0,
        estimatedCredits: 10,
      }).allowed,
      false
    );
    assert.equal(
      evaluateRateLimits({
        plan: free,
        hourlyRequestCount: 0,
        dailyCreditsUsed: free.dailyCreditCap,
        activeConcurrentOps: 0,
        estimatedCredits: 10,
      }).allowed,
      false
    );
    assert.equal(
      evaluateRateLimits({
        plan: free,
        hourlyRequestCount: 0,
        dailyCreditsUsed: 0,
        activeConcurrentOps: free.maxConcurrentAiOps,
        estimatedCredits: 10,
      }).allowed,
      false
    );
    assert.equal(
      evaluateRateLimits({
        plan: free,
        hourlyRequestCount: 0,
        dailyCreditsUsed: 0,
        activeConcurrentOps: 0,
        estimatedCredits: free.maxOperationCostCredits + 50,
      }).allowed,
      false
    );
  });
});
