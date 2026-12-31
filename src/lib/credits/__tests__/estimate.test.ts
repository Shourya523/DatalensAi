import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { estimateStage1Usage, estimateStage2Usage } from "../estimate";

describe("Onboarding Token & Credit Estimates", () => {
  it("marks normal Stage 1 onboarding within limits as free", () => {
    const est = estimateStage1Usage({
      tableCount: 6,
      columnCount: 30,
      relationshipCount: 6,
      metricCount: 4,
      ruleCount: 3,
    });
    assert.equal(est.exceedsNormalLimit, false);
    assert.ok(est.label.toLowerCase().includes("free"));
  });

  it("flags oversized Stage 1 schemas as exceeding normal free limits", () => {
    const est = estimateStage1Usage({
      tableCount: 90,
      columnCount: 900,
      relationshipCount: 120,
      metricCount: 30,
      ruleCount: 25,
    });
    assert.equal(est.exceedsNormalLimit, true);
    assert.ok(est.label.includes("credits"));
  });

  it("keeps standard Stage 2 dashboard config free and warns on heavy configs", () => {
    const normal = estimateStage2Usage({
      chartCount: 8,
      preferredTablesCount: 3,
      tableCombinationsCount: 1,
      includeSummaries: true,
      includeRecommendations: true,
      detailLevel: "balanced",
    });
    assert.equal(normal.exceedsNormalLimit, false);

    const heavy = estimateStage2Usage({
      chartCount: 24,
      preferredTablesCount: 20,
      tableCombinationsCount: 12,
      includeSummaries: true,
      includeRecommendations: true,
      detailLevel: "detailed",
    });
    assert.equal(heavy.exceedsNormalLimit, true);
    assert.ok(heavy.label.includes("credits"));
  });
});
