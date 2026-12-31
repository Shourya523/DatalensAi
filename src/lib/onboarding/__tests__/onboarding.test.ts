import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { computeTooltipPosition } from "../positioning";
import {
  getTutorialById,
  resolveTutorialForPathname,
  TUTORIAL_REGISTRY,
} from "../tutorial-registry";

describe("Onboarding Tutorial Registry", () => {
  it("contains unique tutorial IDs and non-empty steps", () => {
    const ids = new Set<string>();
    for (const tut of TUTORIAL_REGISTRY) {
      assert.ok(!ids.has(tut.id), `Duplicate tutorial id: ${tut.id}`);
      ids.add(tut.id);
      assert.ok(tut.steps.length > 0, `${tut.id} must have at least one step`);
      assert.ok(tut.estimatedMinutes >= 1, `${tut.id} needs estimatedMinutes`);
    }
  });

  it("resolves exact route tutorials independently per page", () => {
    assert.equal(resolveTutorialForPathname("/dashboard")?.id, "dashboard");
    assert.equal(resolveTutorialForPathname("/connect")?.id, "data-sources");
    assert.equal(
      resolveTutorialForPathname("/dashboard/knowledge-graph/abc-123")?.id,
      "knowledge-graph"
    );
    assert.equal(
      resolveTutorialForPathname("/dashboard/chat/abc-123")?.id,
      "ai-schema-chat"
    );
    assert.equal(
      resolveTutorialForPathname("/dashboard/visual-studio/abc-123")?.id,
      "visual-sql-studio"
    );
    assert.equal(
      resolveTutorialForPathname("/dashboard/tables/abc-123")?.id,
      "data-dictionary"
    );
    assert.equal(
      resolveTutorialForPathname("/dashboard/intelligence/abc-123")?.id,
      "semantic-intelligence"
    );
    assert.equal(
      resolveTutorialForPathname("/dashboard/quality/abc-123")?.id,
      "data-quality"
    );
    assert.equal(
      resolveTutorialForPathname("/dashboard/lineage/abc-123")?.id,
      "lineage"
    );
    assert.equal(
      resolveTutorialForPathname("/dashboard/settings/abc-123")?.id,
      "settings"
    );
    assert.equal(resolveTutorialForPathname("/"), undefined);
  });

  it("uses stable data-tour selectors rather than brittle CSS classes", () => {
    for (const tut of TUTORIAL_REGISTRY) {
      for (const step of tut.steps) {
        if (!step.targetSelector) continue;
        assert.match(
          step.targetSelector,
          /^\[data-tour="[a-z0-9-]+"\]$/,
          `Selector must use data-tour attribute: ${step.targetSelector}`
        );
      }
    }
  });

  it("returns platform walkthrough by id", () => {
    const plat = getTutorialById("welcome-platform");
    assert.ok(plat);
    assert.equal(plat.autoStart, false);
  });
});

describe("Onboarding Tooltip Positioning", () => {
  it("centers tooltip when no target rect exists or placement is center", () => {
    const pos = computeTooltipPosition({
      targetRect: null,
      tooltipWidth: 340,
      tooltipHeight: 200,
      viewportWidth: 1280,
      viewportHeight: 720,
    });
    assert.equal(pos.placement, "center");
    assert.equal(pos.left, 470);
    assert.equal(pos.top, 260);
  });

  it("flips upward when bottom edge has insufficient space", () => {
    const pos = computeTooltipPosition({
      targetRect: { top: 640, left: 400, right: 600, bottom: 690, width: 200, height: 50 },
      tooltipWidth: 320,
      tooltipHeight: 200,
      viewportWidth: 1280,
      viewportHeight: 720,
      preferred: "bottom",
    });
    assert.equal(pos.placement, "top");
    assert.ok(pos.top >= 14);
    assert.ok(pos.top + 200 <= 640);
  });

  it("clamps coordinates inside narrow mobile viewports without clipping", () => {
    const pos = computeTooltipPosition({
      targetRect: { top: 80, left: 300, right: 360, bottom: 120, width: 60, height: 40 },
      tooltipWidth: 344,
      tooltipHeight: 220,
      viewportWidth: 375,
      viewportHeight: 667,
      preferred: "right",
    });
    assert.ok(pos.left >= 14);
    assert.ok(pos.left + 344 <= 375 - 14);
    assert.ok(pos.top >= 14);
    assert.ok(pos.top + 220 <= 667 - 14);
  });
});
