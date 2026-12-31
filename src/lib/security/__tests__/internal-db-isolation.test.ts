import { describe, it } from "node:test";
import assert from "node:assert/strict";

process.env.DATABASE_URL = "postgresql://app_user:app_secret@ep-app-internal.aws.neon.tech/datalens_app?sslmode=require";
process.env.BETTER_AUTH_SECRET ||= "test-only-secret-not-for-prod";

describe("Internal Application & Payment Database Isolation", () => {
  it("blocks direct connections targeting the internal application/payment DATABASE_URL", async () => {
    const { assertAllowedDirectConnectionHost, isInternalAppDatabaseUri } = await import(
      "../network"
    );

    assert.equal(
      isInternalAppDatabaseUri(
        "postgres://other_user:other_pass@ep-app-internal.aws.neon.tech:5432/datalens_app"
      ),
      true
    );

    const blocked = assertAllowedDirectConnectionHost(
      "postgresql://app_user:app_secret@ep-app-internal.aws.neon.tech/datalens_app?sslmode=require",
      "Database"
    );
    assert.equal(blocked.allowed, false);

    // Different database name on another/separate database remains allowed
    const allowedSeparateDb = assertAllowedDirectConnectionHost(
      "postgresql://analyst:pass@ep-app-internal.aws.neon.tech/analytics_warehouse",
      "Database"
    );
    assert.equal(allowedSeparateDb.allowed, true);
  });

  it("never falls back to the internal application/payment DB in demo mode", async () => {
    const { getDemoFallbackUri } = await import("../connections");

    process.env.FALLBACK_DATABASE_URL =
      "postgresql://app_user:app_secret@ep-app-internal.aws.neon.tech/datalens_app?sslmode=require";
    assert.equal(getDemoFallbackUri(), "");

    process.env.FALLBACK_DATABASE_URL =
      "postgresql://demo_ro:demo_pass@ep-demo-store.aws.neon.tech/demo_ecommerce";
    assert.equal(
      getDemoFallbackUri(),
      "postgresql://demo_ro:demo_pass@ep-demo-store.aws.neon.tech/demo_ecommerce"
    );

    delete process.env.FALLBACK_DATABASE_URL;
    assert.equal(getDemoFallbackUri(), "");
  });
});
