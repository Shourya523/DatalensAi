import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildExecutablePrompts,
  computeNeighborhoodWithinDepth,
  describeRelationshipPlainly,
  findShortestPath,
  formatCardinalityShort,
  formatRelationshipOrigin,
  searchGraphIndex,
} from "../kg-explorer-core";
import type { DatabaseUnderstanding } from "../understanding-types";

function makeDraft(): DatabaseUnderstanding {
  const baseCol = (name: string, opts: Partial<{ pk: boolean; fk: boolean; meaning: string }> = {}) => ({
    name,
    dataType: "uuid",
    nullable: !opts.pk,
    isPrimaryKey: Boolean(opts.pk),
    isForeignKey: Boolean(opts.fk),
    businessMeaning: opts.meaning ?? "",
    semanticType: "identifier",
    sensitivity: "none" as const,
    customNotes: "",
    confidence: 0.9,
    verified: true,
  });

  return {
    overview: {
      summary: "Commerce schema",
      businessDomain: "Sales",
      likelyUseCase: "Analytics",
      confidence: 0.9,
      verified: true,
    },
    tables: [
      {
        key: "public.customers",
        schema: "public",
        name: "customers",
        domain: "Sales",
        category: "master",
        purpose: "Customer accounts",
        notes: "",
        rowCount: 100,
        confidence: 0.9,
        verified: true,
        evidence: [],
        columns: [baseCol("id", { pk: true }), baseCol("email", { meaning: "Customer email" })],
      },
      {
        key: "public.orders",
        schema: "public",
        name: "orders",
        domain: "Sales",
        category: "transaction",
        purpose: "Purchase orders",
        notes: "",
        rowCount: 500,
        confidence: 0.9,
        verified: true,
        evidence: [],
        columns: [baseCol("id", { pk: true }), baseCol("customer_id", { fk: true })],
      },
      {
        key: "public.payments",
        schema: "public",
        name: "payments",
        domain: "Finance",
        category: "transaction",
        purpose: "Order payments",
        notes: "",
        rowCount: 480,
        confidence: 0.85,
        verified: false,
        evidence: [],
        columns: [baseCol("id", { pk: true }), baseCol("order_id", { fk: true })],
      },
      {
        key: "public.notes",
        schema: "public",
        name: "notes",
        domain: "Ops",
        category: "log",
        purpose: "Standalone notes",
        notes: "",
        rowCount: 10,
        confidence: 0.7,
        verified: false,
        evidence: [],
        columns: [baseCol("id", { pk: true })],
      },
    ],
    relationships: [
      {
        id: "r1",
        sourceTable: "public.orders",
        sourceColumn: "customer_id",
        targetTable: "public.customers",
        targetColumn: "id",
        relationType: "many_to_one",
        meaning: "",
        source: "verified_db",
        confidence: 1,
        verified: true,
      },
      {
        id: "r2",
        sourceTable: "public.payments",
        sourceColumn: "order_id",
        targetTable: "public.orders",
        targetColumn: "id",
        relationType: "many_to_one",
        meaning: "",
        source: "ai_inferred",
        confidence: 0.75,
        verified: false,
      },
    ],
    metrics: [
      {
        id: "m1",
        name: "Total Payments",
        definition: "Sum of completed payments",
        formulaSql: "SELECT COUNT(*) FROM public.payments",
        sourceTables: ["public.payments"],
        unit: "number",
        confidence: 0.9,
        verified: true,
        included: true,
      },
    ],
    rules: [],
    ambiguities: [],
    additionalContext: {
      organizationDescription: "",
      industry: "",
      terminology: [],
      abbreviations: "",
      calculationRules: "",
      operationalWorkflows: "",
      referenceMaterial: "",
    },
    approvedSections: [],
  };
}

describe("Knowledge Graph Explorer Core", () => {
  it("formats relationships in plain English with cardinality and origin", () => {
    const draft = makeDraft();
    assert.equal(describeRelationshipPlainly(draft.relationships[0]), "Customers has many Orders.");
    assert.equal(formatCardinalityShort("many_to_one"), "N:1");
    assert.equal(formatCardinalityShort("one_to_many"), "1:N");
    assert.equal(formatRelationshipOrigin("verified_db").label, "Foreign key");
    assert.equal(formatRelationshipOrigin("ai_inferred").label, "Inferred");
  });

  it("computes progressive neighborhood within depth 1 and 2", () => {
    const draft = makeDraft();
    const d1 = computeNeighborhoodWithinDepth(draft.relationships, "public.customers", 1);
    assert.deepEqual(Array.from(d1.tableKeys).sort(), ["public.customers", "public.orders"]);
    assert.deepEqual(Array.from(d1.relationshipIds), ["r1"]);

    const d2 = computeNeighborhoodWithinDepth(draft.relationships, "public.customers", 2);
    assert.deepEqual(Array.from(d2.tableKeys).sort(), [
      "public.customers",
      "public.orders",
      "public.payments",
    ]);
    assert.equal(d2.relationshipIds.size, 2);
  });

  it("finds shortest path between connected tables and returns null when disconnected", () => {
    const draft = makeDraft();
    const path = findShortestPath(draft.relationships, "public.customers", "public.payments");
    assert.ok(path);
    assert.deepEqual(path.tableKeys, ["public.customers", "public.orders", "public.payments"]);
    assert.deepEqual(path.relationshipIds, ["r1", "r2"]);

    assert.equal(findShortestPath(draft.relationships, "public.customers", "public.notes"), null);
  });

  it("searches tables, columns, relationships, and metrics with ranking", () => {
    const draft = makeDraft();
    const emailMatches = searchGraphIndex(draft, "email");
    assert.ok(emailMatches.some((m) => m.kind === "column" && m.title === "customers.email"));

    const orderMatches = searchGraphIndex(draft, "orders");
    assert.equal(orderMatches[0]?.kind, "table");
    assert.equal(orderMatches[0]?.title, "orders");
  });

  it("builds executable prompts grounded strictly in real tables", () => {
    const draft = makeDraft();
    const prompts = buildExecutablePrompts(draft);
    assert.ok(prompts.length >= 2);
    assert.ok(prompts.some((p) => p.label.includes("orders")));
    assert.ok(prompts.some((p) => p.action.kind === "filter_inferred"));
  });
});
