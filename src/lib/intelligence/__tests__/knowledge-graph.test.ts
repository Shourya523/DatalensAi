import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  addAmbiguityToUnderstanding,
  addMetricToUnderstanding,
  addRuleToUnderstanding,
  addTermToUnderstanding,
  buildUnderstandingGraphLayout,
  computeUnderstandingDiffStats,
  deleteNodeFromUnderstanding,
  deleteRelationshipFromUnderstanding,
  parseKnowledgeNodeId,
  renameDomainInUnderstanding,
  setDomainVerifiedInUnderstanding,
  updateColumnInUnderstanding,
  updateTableInUnderstanding,
  upsertRelationshipInUnderstanding,
  DATABASE_NODE_ID,
} from "../knowledge-graph-core";
import type { DatabaseUnderstanding } from "../understanding-types";

function makeSampleDraft(): DatabaseUnderstanding {
  return {
    overview: {
      summary: "E-commerce order tracking database",
      businessDomain: "Sales",
      likelyUseCase: "Order analytics",
      confidence: 0.72,
      verified: false,
    },
    tables: [
      {
        key: "public.customers",
        schema: "public",
        name: "customers",
        domain: "Sales",
        category: "master",
        purpose: "Stores customer profiles",
        notes: "",
        rowCount: 1200,
        confidence: 0.85,
        verified: true,
        evidence: [],
        columns: [
          {
            name: "id",
            dataType: "uuid",
            nullable: false,
            isPrimaryKey: true,
            isForeignKey: false,
            businessMeaning: "Customer primary key",
            semanticType: "identifier",
            sensitivity: "none",
            customNotes: "",
            confidence: 1,
            verified: true,
          },
          {
            name: "email",
            dataType: "text",
            nullable: false,
            isPrimaryKey: false,
            isForeignKey: false,
            businessMeaning: "",
            semanticType: "email",
            sensitivity: "pii",
            customNotes: "",
            confidence: 0.6,
            verified: false,
          },
        ],
      },
      {
        key: "public.orders",
        schema: "public",
        name: "orders",
        domain: "Sales",
        category: "transactional",
        purpose: "Customer purchase orders",
        notes: "",
        rowCount: 5400,
        confidence: 0.65,
        verified: false,
        evidence: [],
        columns: [
          {
            name: "id",
            dataType: "uuid",
            nullable: false,
            isPrimaryKey: true,
            isForeignKey: false,
            businessMeaning: "Order ID",
            semanticType: "identifier",
            sensitivity: "none",
            customNotes: "",
            confidence: 1,
            verified: true,
          },
          {
            name: "customer_id",
            dataType: "uuid",
            nullable: false,
            isPrimaryKey: false,
            isForeignKey: true,
            businessMeaning: "Links to customers.id",
            semanticType: "identifier",
            sensitivity: "none",
            customNotes: "",
            confidence: 0.9,
            verified: false,
          },
        ],
      },
    ],
    relationships: [
      {
        id: "rel-1",
        sourceTable: "public.orders",
        sourceColumn: "customer_id",
        targetTable: "public.customers",
        targetColumn: "id",
        relationType: "many_to_one",
        meaning: "Each order belongs to one customer",
        source: "verified_db",
        confidence: 1,
        verified: false,
      },
    ],
    metrics: [
      {
        id: "metric-1",
        name: "Total Orders",
        definition: "Count of all orders",
        formulaSql: "SELECT COUNT(*) FROM public.orders",
        sourceTables: ["public.orders"],
        unit: "count",
        confidence: 0.85,
        verified: false,
        included: true,
      },
    ],
    rules: [
      {
        id: "rule-1",
        title: "Active orders",
        description: "Exclude cancelled orders",
        relatedTables: ["public.orders"],
        confidence: 0.7,
        verified: false,
      },
    ],
    ambiguities: [
      {
        id: "amb-1",
        target: "public.orders",
        question: "How are refunded orders flagged?",
        reason: "No status column inspected",
        answer: "",
        status: "open",
      },
    ],
    additionalContext: {
      organizationDescription: "",
      industry: "Retail",
      terminology: [
        {
          id: "term-1",
          term: "GMV",
          definition: "Gross Merchandise Value",
          synonyms: ["gross sales"],
        },
      ],
      abbreviations: "",
      calculationRules: "",
      operationalWorkflows: "",
      referenceMaterial: "",
    },
    approvedSections: [],
  };
}

describe("Knowledge Graph Core Engine", () => {
  it("builds tiered graph layout with all semantic node kinds and edges", () => {
    const draft = makeSampleDraft();
    const layout = buildUnderstandingGraphLayout(draft, "Commerce DB");

    assert.equal(layout.stats.domains, 1);
    assert.equal(layout.stats.tables, 2);
    assert.equal(layout.stats.relationships, 1);
    assert.equal(layout.stats.metrics, 1);
    assert.equal(layout.stats.rules, 1);
    assert.equal(layout.stats.terms, 1);
    assert.equal(layout.stats.openAmbiguities, 1);

    assert.ok(layout.nodes.some((n) => n.id === DATABASE_NODE_ID));
    assert.ok(layout.nodes.some((n) => n.id === "domain::Sales"));
    assert.ok(layout.nodes.some((n) => n.id === "table::public.orders"));
    assert.ok(layout.edges.some((e) => e.kind === "relationship" && e.label === "customer_id → id"));
    assert.ok(layout.edges.some((e) => e.kind === "measures"));
    assert.ok(layout.edges.some((e) => e.kind === "governs"));
    assert.ok(layout.edges.some((e) => e.kind === "clarifies"));
    assert.ok(layout.edges.some((e) => e.kind === "defines"));
  });

  it("dims non-matching nodes when searching or filtering by open ambiguities", () => {
    const draft = makeSampleDraft();
    const bySearch = buildUnderstandingGraphLayout(draft, "Commerce DB", { search: "profiles" });
    const custNode = bySearch.nodes.find((n) => n.id === "table::public.customers");
    const ordersNode = bySearch.nodes.find((n) => n.id === "table::public.orders");
    assert.equal(custNode?.data.dimmed, false);
    assert.equal(ordersNode?.data.dimmed, true);

    const byAmb = buildUnderstandingGraphLayout(draft, "Commerce DB", {
      statusFilter: "open_ambiguities",
    });
    const ordersAmb = byAmb.nodes.find((n) => n.id === "table::public.orders");
    const custAmb = byAmb.nodes.find((n) => n.id === "table::public.customers");
    assert.equal(ordersAmb?.data.dimmed, false);
    assert.equal(custAmb?.data.dimmed, true);
  });

  it("renames domains across all member tables and verifies in bulk", () => {
    const draft = makeSampleDraft();
    const renamed = renameDomainInUnderstanding(draft, "Sales", "Commerce");
    assert.equal(renamed.overview.businessDomain, "Commerce");
    assert.ok(renamed.tables.every((t) => t.domain === "Commerce"));

    const verified = setDomainVerifiedInUnderstanding(renamed, "Commerce", true);
    assert.ok(verified.tables.every((t) => t.verified && t.confidence === 1));
  });

  it("supports table, column, relationship CRUD and protects core DB tables from deletion", () => {
    const base = makeSampleDraft();
    let draft = updateTableInUnderstanding(base, "public.orders", {
      purpose: "All live e-commerce orders",
      verified: true,
    });
    draft = updateColumnInUnderstanding(draft, "public.customers", "email", {
      businessMeaning: "Verified customer login email",
      sensitivity: "pii",
      verified: true,
    });
    draft = upsertRelationshipInUnderstanding(draft, {
      id: "rel-user-1",
      sourceTable: "public.orders",
      sourceColumn: "id",
      targetTable: "public.customers",
      targetColumn: "id",
      relationType: "one_to_one",
      meaning: "Custom test link",
      source: "user_added",
      confidence: 1,
      verified: true,
    });

    assert.equal(draft.relationships.length, 2);
    draft = deleteRelationshipFromUnderstanding(draft, "rel-user-1");
    assert.equal(draft.relationships.length, 1);

    // Physical tables and root cannot be deleted
    const afterTableDelete = deleteNodeFromUnderstanding(draft, "table::public.orders");
    assert.equal(afterTableDelete.tables.length, 2);
    const afterRootDelete = deleteNodeFromUnderstanding(draft, DATABASE_NODE_ID);
    assert.equal(afterRootDelete.tables.length, 2);

    const diff = computeUnderstandingDiffStats(base, draft);
    assert.equal(diff.changedTables, 1);
    assert.equal(diff.changedColumns, 1);
    assert.ok(diff.totalEdits >= 2);
  });

  it("adds and deletes custom metric, rule, term, and ambiguity nodes cleanly", () => {
    const base = makeSampleDraft();
    const m = addMetricToUnderstanding(base, {
      name: "Net Revenue",
      definition: "Revenue minus refunds",
      formulaSql: "SELECT 1",
      sourceTables: ["public.orders"],
      unit: "currency",
      confidence: 1,
      verified: true,
      included: true,
    });
    const r = addRuleToUnderstanding(m.draft, {
      title: "Refund cutoff",
      description: "30-day window",
      relatedTables: ["public.orders"],
      confidence: 1,
      verified: true,
    });
    const t = addTermToUnderstanding(r.draft, {
      term: "AOV",
      definition: "Average Order Value",
      synonyms: ["avg basket"],
    });
    const a = addAmbiguityToUnderstanding(t.draft, {
      target: "public.customers",
      question: "Are test users excluded?",
      reason: "QA accounts may exist",
      answer: "",
      status: "open",
    });

    assert.equal(a.draft.metrics.length, 2);
    assert.equal(a.draft.rules.length, 2);
    assert.equal(a.draft.additionalContext.terminology.length, 2);
    assert.equal(a.draft.ambiguities.length, 2);

    assert.deepEqual(parseKnowledgeNodeId(m.nodeId), {
      kind: "metric",
      rawId: m.nodeId.slice("metric::".length),
    });

    let cleaned = deleteNodeFromUnderstanding(a.draft, m.nodeId);
    cleaned = deleteNodeFromUnderstanding(cleaned, r.nodeId);
    cleaned = deleteNodeFromUnderstanding(cleaned, t.nodeId);
    cleaned = deleteNodeFromUnderstanding(cleaned, a.nodeId);
    assert.equal(cleaned.metrics.length, 1);
    assert.equal(cleaned.rules.length, 1);
    assert.equal(cleaned.additionalContext.terminology.length, 1);
    assert.equal(cleaned.ambiguities.length, 1);
  });
});
