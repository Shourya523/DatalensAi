import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyStudioLayout,
  buildDeterministicGraphAnalysis,
  diffGraphVersions,
  findNodeReferences,
  mergeTablesInDraft,
  splitTableInDraft,
  validateKnowledgeGraph,
} from "../kg-studio-engine";
import { DEFAULT_STUDIO_METADATA, type GraphLayoutAlgorithm } from "../kg-studio-types";
import { buildUnderstandingGraphLayout } from "../knowledge-graph-core";
import type { DatabaseUnderstanding } from "../understanding-types";

function makeSampleDraft(): DatabaseUnderstanding {
  return {
    overview: {
      summary: "B2B SaaS commerce schema tracking customers, orders, and standalone audit logs.",
      businessDomain: "E-Commerce",
      likelyUseCase: "Revenue & retention analytics",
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
        rowCount: 1200,
        confidence: 0.95,
        verified: true,
        evidence: ["PK id"],
        columns: [
          {
            name: "id",
            dataType: "uuid",
            nullable: false,
            isPrimaryKey: true,
            isForeignKey: false,
            businessMeaning: "Unique customer ID",
            semanticType: "identifier",
            sensitivity: "none",
            customNotes: "",
            confidence: 0.98,
            verified: true,
          },
          {
            name: "email",
            dataType: "text",
            nullable: false,
            isPrimaryKey: false,
            isForeignKey: false,
            businessMeaning: "Customer email",
            semanticType: "email",
            sensitivity: "pii",
            customNotes: "",
            confidence: 0.95,
            verified: true,
          },
        ],
      },
      {
        key: "public.orders",
        schema: "public",
        name: "orders",
        domain: "Sales",
        category: "transaction",
        purpose: "Customer purchase orders",
        notes: "",
        rowCount: 5400,
        confidence: 0.9,
        verified: true,
        evidence: ["FK customer_id"],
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
            confidence: 0.98,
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
            confidence: 0.92,
            verified: true,
          },
          {
            name: "amount_cents",
            dataType: "bigint",
            nullable: false,
            isPrimaryKey: false,
            isForeignKey: false,
            businessMeaning: "Order gross amount in cents",
            semanticType: "currency",
            sensitivity: "none",
            customNotes: "",
            confidence: 0.85,
            verified: false,
          },
          {
            name: "shipping_city",
            dataType: "text",
            nullable: true,
            isPrimaryKey: false,
            isForeignKey: false,
            businessMeaning: "Destination city",
            semanticType: "address",
            sensitivity: "none",
            customNotes: "",
            confidence: 0.8,
            verified: false,
          },
        ],
      },
      {
        key: "public.audit_events",
        schema: "public",
        name: "audit_events",
        domain: "Operations",
        category: "log",
        purpose: "System audit trail",
        notes: "",
        rowCount: 25000,
        confidence: 0.7,
        verified: false,
        evidence: [],
        columns: [
          {
            name: "id",
            dataType: "bigint",
            nullable: false,
            isPrimaryKey: true,
            isForeignKey: false,
            businessMeaning: "Log event ID",
            semanticType: "identifier",
            sensitivity: "none",
            customNotes: "",
            confidence: 0.9,
            verified: true,
          },
          {
            name: "order_id",
            dataType: "uuid",
            nullable: true,
            isPrimaryKey: false,
            isForeignKey: false,
            businessMeaning: "Possibly references orders",
            semanticType: "identifier",
            sensitivity: "none",
            customNotes: "",
            confidence: 0.65,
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
        verified: true,
      },
    ],
    metrics: [
      {
        id: "m-1",
        name: "Gross Revenue",
        definition: "Total order value",
        formulaSql: "SELECT SUM(amount_cents) / 100.0 AS value FROM public.orders",
        sourceTables: ["public.orders"],
        unit: "currency",
        confidence: 0.9,
        verified: true,
        included: true,
      },
    ],
    rules: [
      {
        id: "r-1",
        title: "Active Customer",
        description: "Customer with at least one order in the last 90 days.",
        relatedTables: ["public.customers", "public.orders"],
        confidence: 0.85,
        verified: true,
      },
    ],
    ambiguities: [],
    additionalContext: {
      organizationDescription: "Acme Commerce",
      industry: "Retail",
      abbreviations: "",
      calculationRules: "",
      operationalWorkflows: "",
      referenceMaterial: "",
      terminology: [
        {
          id: "t-1",
          term: "GMV",
          definition: "Gross Merchandise Value",
          synonyms: ["gross sales"],
        },
      ],
    },
    approvedSections: ["overview"],
  };
}

describe("Knowledge Graph Studio Engine", () => {
  it("computes finite coordinates across all 5 layout algorithms", () => {
    const draft = makeSampleDraft();
    const base = buildUnderstandingGraphLayout(draft, "TestDB", { viewMode: "full" });
    const algorithms: GraphLayoutAlgorithm[] = [
      "force",
      "hierarchical",
      "radial",
      "circular",
      "grid",
    ];
    for (const alg of algorithms) {
      const laidOut = applyStudioLayout(base.nodes, base.edges, alg, { spacing: 1.1 });
      assert.equal(laidOut.length, base.nodes.length, `${alg} should preserve node count`);
      for (const node of laidOut) {
        assert.ok(Number.isFinite(node.position.x), `${alg} x finite for ${node.id}`);
        assert.ok(Number.isFinite(node.position.y), `${alg} y finite for ${node.id}`);
      }
    }
  });

  it("validates graph health and blocks broken relationship references", () => {
    const draft = makeSampleDraft();
    const okReport = validateKnowledgeGraph(draft, DEFAULT_STUDIO_METADATA);
    assert.equal(okReport.valid, true);
    assert.equal(okReport.stats.brokenReferences, 0);
    assert.equal(okReport.stats.orphanedNodes, 1); // audit_events
    assert.ok(okReport.impactedServices.length >= 4);

    const broken: DatabaseUnderstanding = {
      ...draft,
      relationships: [
        ...draft.relationships,
        {
          id: "rel-bad",
          sourceTable: "public.orders",
          sourceColumn: "ghost_id",
          targetTable: "public.deleted_table",
          targetColumn: "id",
          relationType: "many_to_one",
          meaning: "",
          source: "user_added",
          confidence: 1,
          verified: true,
        },
      ],
    };
    const badReport = validateKnowledgeGraph(broken, DEFAULT_STUDIO_METADATA);
    assert.equal(badReport.valid, false);
    assert.equal(badReport.stats.brokenReferences, 1);
    assert.ok(badReport.healthScore < okReport.healthScore);
  });

  it("diffs two published versions accurately", () => {
    const v1 = makeSampleDraft();
    const v2: DatabaseUnderstanding = {
      ...makeSampleDraft(),
      tables: makeSampleDraft().tables.map((t) =>
        t.key === "public.customers" ? { ...t, purpose: "Updated customer definition" } : t
      ),
      metrics: [
        ...makeSampleDraft().metrics,
        {
          id: "m-2",
          name: "Order Count",
          definition: "Total orders",
          formulaSql: "SELECT COUNT(*) FROM public.orders",
          sourceTables: ["public.orders"],
          unit: "number",
          confidence: 1,
          verified: true,
          included: true,
        },
      ],
    };
    const diff = diffGraphVersions(
      { version: 1, snapshot: v1, studioMeta: DEFAULT_STUDIO_METADATA },
      {
        version: 2,
        snapshot: v2,
        studioMeta: {
          ...DEFAULT_STUDIO_METADATA,
          aiConfig: { ...DEFAULT_STUDIO_METADATA.aiConfig, relationshipPolicy: "verified_only" },
        },
      }
    );
    assert.deepEqual(diff.modifiedTables, ["public.customers"]);
    assert.deepEqual(diff.addedMetrics, ["Order Count"]);
    assert.equal(diff.configChanged, true);
  });

  it("merges entities, splits columns, and finds references", () => {
    const draft = makeSampleDraft();
    const refs = findNodeReferences(draft, "public.orders");
    assert.equal(refs.relationships.length, 1);
    assert.equal(refs.metrics.length, 1);
    assert.equal(refs.rules.length, 1);

    const merged = mergeTablesInDraft(draft, "public.audit_events", "public.orders");
    assert.equal(merged.tables.length, 2);
    const ordersAfterMerge = merged.tables.find((t) => t.key === "public.orders")!;
    assert.ok(ordersAfterMerge.columns.some((c) => c.name === "order_id"));

    const split = splitTableInDraft(draft, "public.orders", "shipping_info", ["shipping_city"]);
    assert.equal(split.newTableKey, "public.shipping_info");
    assert.ok(split.draft.tables.some((t) => t.key === "public.shipping_info"));
    assert.ok(
      split.draft.relationships.some((r) => r.sourceTable === "public.shipping_info")
    );
  });

  it("detects missing FK proposals and isolated entities deterministically", () => {
    const draft = makeSampleDraft();
    const missing = buildDeterministicGraphAnalysis(draft, "Find missing relationships");
    assert.ok(missing.proposals.some((p) => p.kind === "add_relationship"));
    assert.ok(
      missing.proposals.some(
        (p) => p.payload.sourceTable === "public.audit_events" && p.payload.targetTable === "public.orders"
      )
    );

    const isolated = buildDeterministicGraphAnalysis(draft, "Find isolated entities");
    assert.ok(isolated.answer.includes("audit_events"));

    const overview = buildDeterministicGraphAnalysis(draft, "Explain this database");
    assert.ok(overview.answer.includes("Domains"));
  });
});
