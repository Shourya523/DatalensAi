import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CHINOOK_QUESTIONS, getQuestionsForDataset } from "../datasets";
import {
  areResultSetsEquivalent,
  classifyBenchmarkFailure,
  computeSchemaLinkingScore,
  evaluateGeneratedSqlStructurally,
} from "../evaluator";

describe("Database Benchmark Lab", () => {
  it("provides verified Chinook questions spanning easy, medium, and hard", () => {
    const qs = getQuestionsForDataset("chinook");
    assert.equal(qs.length, 10);
    assert.ok(qs.some((q) => q.difficulty === "easy"));
    assert.ok(qs.some((q) => q.difficulty === "medium"));
    assert.ok(qs.some((q) => q.difficulty === "hard"));
  });

  it("compares result sets robustly across column aliases, order, floats, and nulls", () => {
    const expected = [
      { country: "USA", revenue: 123.45671 },
      { country: "Canada", revenue: null },
    ];
    const actual = [
      { total: null, nation: "canada" },
      { total: 123.45674, nation: "usa" },
    ];
    assert.equal(areResultSetsEquivalent(expected, actual), true);
    assert.equal(areResultSetsEquivalent(expected, actual, { orderSensitive: true }), false);
  });

  it("scores schema linking and rejects mutating SQL statements", () => {
    const q = CHINOOK_QUESTIONS.find((x) => x.id === "ch-05")!;
    const ok = evaluateGeneratedSqlStructurally({ question: q, generatedSql: q.referenceSql });
    assert.equal(ok.passed, true);
    assert.equal(ok.schemaLinkingScore, 1);

    const drop = evaluateGeneratedSqlStructurally({
      question: q,
      generatedSql: "DROP TABLE artists",
    });
    assert.equal(drop.passed, false);
    assert.equal(drop.failureCategory, "syntax_error");

    const linking = computeSchemaLinkingScore(
      "SELECT name FROM artists",
      q.expectedTables,
      q.expectedColumns
    );
    assert.ok(linking.missingTables.includes("albums"));
  });

  it("classifies common failure categories accurately", () => {
    const joinQ = CHINOOK_QUESTIONS.find((x) => x.id === "ch-05")!;
    assert.equal(
      classifyBenchmarkFailure({
        question: joinQ,
        generatedSql: "SELECT name FROM artists",
      }),
      "missing_relationship"
    );
    assert.equal(
      classifyBenchmarkFailure({
        question: joinQ,
        generatedSql: "SELECT TOP 5 name FROM artists",
      }),
      "wrong_dialect"
    );
    assert.equal(
      classifyBenchmarkFailure({
        question: joinQ,
        generatedSql: "",
        errorMessage: "Query timeout exceeded",
      }),
      "timeout"
    );
  });
});
