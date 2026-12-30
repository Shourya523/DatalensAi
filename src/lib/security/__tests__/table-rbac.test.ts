import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { SchemaColumnLike } from "../tableRbac";

process.env.DATABASE_URL ||= "postgresql://unused:unused@127.0.0.1:1/unused";
process.env.BETTER_AUTH_SECRET ||= "test-only-secret-not-for-prod";
process.env.GEMINI_API_KEY ||= "test-only-unused";
process.env.GROQ_API_KEY ||= "test-only-unused";

describe("Table-Level RBAC Engine", () => {
  const sampleSchema: SchemaColumnLike[] = [
    { table_schema: "public", table_name: "lab_tests", column_name: "id", data_type: "uuid", is_primary_key: true },
    { table_schema: "public", table_name: "lab_tests", column_name: "patient_id", data_type: "uuid", is_foreign_key: true },
    { table_schema: "public", table_name: "lab_tests", column_name: "result_value", data_type: "numeric" },
    { table_schema: "public", table_name: "patients", column_name: "id", data_type: "uuid", is_primary_key: true },
    { table_schema: "public", table_name: "patients", column_name: "ssn", data_type: "text" },
    { table_schema: "public", table_name: "inventory_stock", column_name: "id", data_type: "uuid", is_primary_key: true },
    { table_schema: "public", table_name: "inventory_stock", column_name: "sku", data_type: "text" },
  ];

  const sampleRelations = [
    {
      source_table: "lab_tests",
      source_column: "patient_id",
      target_table: "patients",
      target_column: "id",
      relation_type: "one_to_many",
    },
    {
      source_table: "inventory_stock",
      source_column: "lab_id",
      target_table: "unrelated_vendors",
      target_column: "id",
      relation_type: "one_to_many",
    },
  ];

  it("matches schema-qualified and bare table names cleanly", async () => {
    const { buildTableRbacPolicy } = await import("../tableRbac");
    const policy = buildTableRbacPolicy({
      connectionId: "conn-1",
      restricted: true,
      isOwner: false,
      allowedTables: ["public.lab_tests", "stocks"],
    });

    assert.equal(policy.canAccessTable("lab_tests", "public"), true);
    assert.equal(policy.canAccessTable("lab_tests"), true);
    assert.equal(policy.canAccessTable("lab_tests", "audit"), false);
    assert.equal(policy.canAccessTable("stocks", "public"), true);
    assert.equal(policy.canAccessTable("inventory_stock", "public"), false);
  });

  it("filters strictly for playground/workspace and includes blurred related tables for lineage", async () => {
    const { buildTableRbacPolicy, filterSchemaAndRelationsByPolicy } = await import("../tableRbac");
    const policy = buildTableRbacPolicy({
      connectionId: "conn-1",
      restricted: true,
      isOwner: false,
      allowedTables: ["lab_tests"],
    });

    const strict = filterSchemaAndRelationsByPolicy(sampleSchema, sampleRelations, policy, "strict");
    assert.deepEqual(strict.accessibleTables, ["lab_tests"]);
    assert.equal(strict.relations.length, 0);
    assert.equal(strict.schema.every((c) => c.table_name === "lab_tests"), true);

    const lineage = filterSchemaAndRelationsByPolicy(sampleSchema, sampleRelations, policy, "lineage");
    assert.deepEqual(lineage.accessibleTables, ["lab_tests"]);
    assert.deepEqual(lineage.restrictedTables, ["patients"]);
    assert.equal(lineage.relations.length, 1);
    assert.equal(lineage.relations[0].target_table, "patients");

    // Non-FK columns on restricted related tables (like patients.ssn) must be masked server-side
    const patientCols = lineage.schema.filter((c) => c.table_name === "patients");
    assert.equal(patientCols.every((c) => c.is_restricted_table === true), true);
    assert.equal(patientCols.some((c) => c.column_name === "ssn"), false);
    assert.equal(patientCols.some((c) => c.column_name === "id"), true); // Join column retained
    assert.equal(lineage.schema.some((c) => c.table_name === "inventory_stock"), false);
  });

  it("validates SQL table references, CTEs, EXTRACT functions, and system catalogs", async () => {
    const { buildTableRbacPolicy, validateSqlTableAccess } = await import("../tableRbac");
    const policy = buildTableRbacPolicy({
      connectionId: "conn-1",
      restricted: true,
      isOwner: false,
      allowedTables: ["lab_tests"],
    });

    const okQuery = `
      WITH monthly AS (
        SELECT EXTRACT(YEAR FROM tested_at) AS yr, COUNT(*) AS cnt
        FROM public.lab_tests
        GROUP BY 1
      )
      SELECT * FROM monthly
    `;
    assert.deepEqual(validateSqlTableAccess(okQuery, policy), {
      allowed: true,
      blockedTables: [],
    });

    const blockedJoin = "SELECT * FROM lab_tests l JOIN inventory_stock i ON i.id = l.id";
    const joinCheck = validateSqlTableAccess(blockedJoin, policy);
    assert.equal(joinCheck.allowed, false);
    assert.deepEqual(joinCheck.blockedTables, ["inventory_stock"]);

    const blockedCommaJoin = "SELECT * FROM lab_tests, patients WHERE lab_tests.patient_id = patients.id";
    assert.equal(validateSqlTableAccess(blockedCommaJoin, policy).allowed, false);

    const blockedCatalog = "SELECT table_name FROM information_schema.tables";
    assert.equal(validateSqlTableAccess(blockedCatalog, policy).allowed, false);
  });
});
