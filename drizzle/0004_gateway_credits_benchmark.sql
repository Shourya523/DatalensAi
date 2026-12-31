-- Additive Migration 0004: Centralized AI Gateway, Global Credit Ledger & Benchmark Lab
-- Strictly additive: does not alter or drop any existing DataLens table.

CREATE TABLE IF NOT EXISTS "subscription_plans" (
  "id" text PRIMARY KEY NOT NULL,
  "name" text NOT NULL,
  "monthly_price_usd" real DEFAULT 0 NOT NULL,
  "monthly_credit_allowance" integer DEFAULT 1000 NOT NULL,
  "hourly_rate_limit" integer DEFAULT 30 NOT NULL,
  "daily_credit_cap" integer DEFAULT 500 NOT NULL,
  "max_concurrent_ai_ops" integer DEFAULT 2 NOT NULL,
  "max_operation_cost_credits" integer DEFAULT 500 NOT NULL,
  "database_limit" integer DEFAULT 2 NOT NULL,
  "rollover_enabled" boolean DEFAULT false NOT NULL,
  "credit_expiry_days" integer DEFAULT 30 NOT NULL,
  "top_up_enabled" boolean DEFAULT true NOT NULL,
  "byok_allowed" boolean DEFAULT false NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "credit_wallets" (
  "id" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE cascade,
  "workspace_id" text REFERENCES "workspaces"("id") ON DELETE set null,
  "plan_id" text DEFAULT 'free' NOT NULL,
  "balance_credits" integer DEFAULT 1000 NOT NULL,
  "reserved_credits" integer DEFAULT 0 NOT NULL,
  "lifetime_granted_credits" integer DEFAULT 1000 NOT NULL,
  "lifetime_consumed_credits" integer DEFAULT 0 NOT NULL,
  "byok_enabled" boolean DEFAULT false NOT NULL,
  "version" integer DEFAULT 1 NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL,
  CONSTRAINT "unique_credit_wallet_user" UNIQUE("user_id")
);
CREATE INDEX IF NOT EXISTS "idx_credit_wallets_workspace" ON "credit_wallets" ("workspace_id");

CREATE TABLE IF NOT EXISTS "subscription_allowances" (
  "id" text PRIMARY KEY NOT NULL,
  "wallet_id" text NOT NULL REFERENCES "credit_wallets"("id") ON DELETE cascade,
  "plan_id" text NOT NULL REFERENCES "subscription_plans"("id"),
  "allowance_credits" integer NOT NULL,
  "granted_at" timestamp DEFAULT now() NOT NULL,
  "expires_at" timestamp,
  "status" text DEFAULT 'active' NOT NULL
);
CREATE INDEX IF NOT EXISTS "idx_sub_allowances_wallet" ON "subscription_allowances" ("wallet_id");

CREATE TABLE IF NOT EXISTS "billing_periods" (
  "id" text PRIMARY KEY NOT NULL,
  "wallet_id" text NOT NULL REFERENCES "credit_wallets"("id") ON DELETE cascade,
  "period_start" timestamp NOT NULL,
  "period_end" timestamp NOT NULL,
  "allowance_credits" integer DEFAULT 0 NOT NULL,
  "rollover_credits" integer DEFAULT 0 NOT NULL,
  "used_credits" integer DEFAULT 0 NOT NULL,
  "status" text DEFAULT 'open' NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "idx_billing_periods_wallet_start" ON "billing_periods" ("wallet_id", "period_start");

CREATE TABLE IF NOT EXISTS "credit_reservations" (
  "id" text PRIMARY KEY NOT NULL,
  "wallet_id" text NOT NULL REFERENCES "credit_wallets"("id") ON DELETE cascade,
  "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE cascade,
  "idempotency_key" text NOT NULL,
  "operation_type" text NOT NULL,
  "estimated_credits" integer NOT NULL,
  "actual_credits" integer,
  "status" text DEFAULT 'reserved' NOT NULL,
  "expires_at" timestamp NOT NULL,
  "settled_at" timestamp,
  "metadata" jsonb,
  "created_at" timestamp DEFAULT now() NOT NULL,
  CONSTRAINT "credit_reservations_idempotency_key_unique" UNIQUE("idempotency_key")
);
CREATE INDEX IF NOT EXISTS "idx_credit_res_wallet_status" ON "credit_reservations" ("wallet_id", "status");

CREATE TABLE IF NOT EXISTS "credit_transactions" (
  "id" text PRIMARY KEY NOT NULL,
  "wallet_id" text NOT NULL REFERENCES "credit_wallets"("id") ON DELETE cascade,
  "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE cascade,
  "reservation_id" text REFERENCES "credit_reservations"("id") ON DELETE set null,
  "idempotency_key" text NOT NULL,
  "type" text NOT NULL,
  "amount_credits" integer NOT NULL,
  "balance_after" integer NOT NULL,
  "operation_type" text,
  "reason" text NOT NULL,
  "actor_user_id" text,
  "metadata" jsonb,
  "created_at" timestamp DEFAULT now() NOT NULL,
  CONSTRAINT "credit_transactions_idempotency_key_unique" UNIQUE("idempotency_key")
);
CREATE INDEX IF NOT EXISTS "idx_credit_tx_wallet_created" ON "credit_transactions" ("wallet_id", "created_at");

CREATE TABLE IF NOT EXISTS "credit_usage" (
  "id" text PRIMARY KEY NOT NULL,
  "wallet_id" text REFERENCES "credit_wallets"("id") ON DELETE set null,
  "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE cascade,
  "connection_id" text,
  "reservation_id" text REFERENCES "credit_reservations"("id") ON DELETE set null,
  "operation_type" text NOT NULL,
  "provider" text NOT NULL,
  "model" text NOT NULL,
  "quality_tier" text DEFAULT 'balanced' NOT NULL,
  "input_tokens" integer DEFAULT 0 NOT NULL,
  "output_tokens" integer DEFAULT 0 NOT NULL,
  "embedding_tokens" integer DEFAULT 0 NOT NULL,
  "provider_cost_usd" real DEFAULT 0 NOT NULL,
  "margin_multiplier" real DEFAULT 2.5 NOT NULL,
  "credits_charged" integer DEFAULT 0 NOT NULL,
  "latency_ms" integer DEFAULT 0 NOT NULL,
  "fallback_used" boolean DEFAULT false NOT NULL,
  "byok_used" boolean DEFAULT false NOT NULL,
  "status" text DEFAULT 'success' NOT NULL,
  "error_message" text,
  "metadata" jsonb,
  "created_at" timestamp DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "idx_credit_usage_user_created" ON "credit_usage" ("user_id", "created_at");
CREATE INDEX IF NOT EXISTS "idx_credit_usage_op" ON "credit_usage" ("operation_type", "created_at");

CREATE TABLE IF NOT EXISTS "credit_pricing_rules" (
  "operation_type" text PRIMARY KEY NOT NULL,
  "display_name" text NOT NULL,
  "is_billable" boolean DEFAULT true NOT NULL,
  "default_tier" text DEFAULT 'balanced' NOT NULL,
  "margin_multiplier" real DEFAULT 2.5 NOT NULL,
  "credit_value_usd" real DEFAULT 0.001 NOT NULL,
  "flat_compute_fee_usd" real DEFAULT 0 NOT NULL,
  "min_credits" integer DEFAULT 1 NOT NULL,
  "max_credits" integer DEFAULT 500 NOT NULL,
  "estimated_avg_credits" integer DEFAULT 10 NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "usage_limits" (
  "id" text PRIMARY KEY NOT NULL,
  "scope_type" text NOT NULL,
  "scope_id" text NOT NULL,
  "window_kind" text NOT NULL,
  "window_key" text NOT NULL,
  "request_count" integer DEFAULT 0 NOT NULL,
  "credits_used" integer DEFAULT 0 NOT NULL,
  "active_concurrent" integer DEFAULT 0 NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL,
  CONSTRAINT "unique_usage_limit_bucket" UNIQUE("scope_type", "scope_id", "window_kind", "window_key")
);

CREATE TABLE IF NOT EXISTS "ai_model_configs" (
  "id" text PRIMARY KEY NOT NULL,
  "provider" text NOT NULL,
  "display_name" text NOT NULL,
  "quality_tier" text DEFAULT 'balanced' NOT NULL,
  "input_cost_per_1m_usd" real DEFAULT 0.15 NOT NULL,
  "output_cost_per_1m_usd" real DEFAULT 0.6 NOT NULL,
  "max_output_tokens" integer DEFAULT 8192 NOT NULL,
  "priority" integer DEFAULT 10 NOT NULL,
  "is_enabled" boolean DEFAULT true NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "customer_byok_keys" (
  "id" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE cascade,
  "provider" text NOT NULL,
  "encrypted_api_key" text NOT NULL,
  "key_hint" text NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL,
  CONSTRAINT "unique_byok_user_provider" UNIQUE("user_id", "provider")
);

CREATE TABLE IF NOT EXISTS "benchmark_runs" (
  "id" text PRIMARY KEY NOT NULL,
  "dataset" text NOT NULL,
  "architecture" text NOT NULL,
  "model" text NOT NULL,
  "pipeline_version" text DEFAULT 'v2.5.0' NOT NULL,
  "total_questions" integer DEFAULT 0 NOT NULL,
  "passed_questions" integer DEFAULT 0 NOT NULL,
  "failed_questions" integer DEFAULT 0 NOT NULL,
  "execution_accuracy" real DEFAULT 0 NOT NULL,
  "avg_latency_ms" integer DEFAULT 0 NOT NULL,
  "total_cost_usd" real DEFAULT 0 NOT NULL,
  "total_credits" integer DEFAULT 0 NOT NULL,
  "run_by" text REFERENCES "user"("id") ON DELETE set null,
  "config" jsonb,
  "created_at" timestamp DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "idx_benchmark_runs_dataset" ON "benchmark_runs" ("dataset", "created_at");

CREATE TABLE IF NOT EXISTS "benchmark_results" (
  "id" text PRIMARY KEY NOT NULL,
  "run_id" text NOT NULL REFERENCES "benchmark_runs"("id") ON DELETE cascade,
  "question_id" text NOT NULL,
  "database_id" text NOT NULL,
  "difficulty" text DEFAULT 'medium' NOT NULL,
  "question" text NOT NULL,
  "reference_sql" text NOT NULL,
  "generated_sql" text,
  "passed" boolean DEFAULT false NOT NULL,
  "schema_linking_score" real DEFAULT 0 NOT NULL,
  "failure_category" text,
  "latency_ms" integer DEFAULT 0 NOT NULL,
  "input_tokens" integer DEFAULT 0 NOT NULL,
  "output_tokens" integer DEFAULT 0 NOT NULL,
  "cost_usd" real DEFAULT 0 NOT NULL,
  "credits" integer DEFAULT 0 NOT NULL,
  "error_message" text,
  "created_at" timestamp DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "idx_benchmark_results_run" ON "benchmark_results" ("run_id");
