# Changelog

All notable changes to **DataLens AI** are documented in this file.

## [v2.6.0] — 2026-12-31

### Added
- **Centralized AI Gateway & LiteLLM Proxy Support** (`src/lib/gateway/*`, `litellm/config.yaml`):
  - Operation-specific tier routing (`fast | balanced | reasoning`), ordered fallback chains across **LiteLLM**, **Gemini**, **Groq**, **OpenAI**, and **Anthropic**, per-1M-token USD pricing table, and encrypted customer BYOK override support.
  - Enforces **zero-row privacy** (`assertNoRowLevelData`) before any external network call and calculates real token cost, latency, and credit consumption.
  - Live smoke-verified automatic fallback (`gemini-2.5-flash` returned `16` tokens, `$0.00000375` cost, `1240ms`).
- **Global Credit Engine & Authoritative PostgreSQL Ledger** (`src/lib/credits/*`, `src/actions/credits.ts`, `drizzle/0004_gateway_credits_benchmark.sql`):
  - Added and applied 13 additive tables to Neon Postgres: `subscription_plans` (5 seeded), `credit_wallets`, `subscription_allowances`, `billing_periods`, `credit_reservations`, `credit_transactions`, `credit_usage`, `credit_pricing_rules` (21 seeded: 5 free + 16 metered), `usage_limits`, `ai_model_configs` (7 seeded), `customer_byok_keys`, `benchmark_runs`, and `benchmark_results`.
  - Atomic conditional reservations preventing negative balances/double spending, settlement with unused-hold refund, full refund on provider errors, idempotent adjustments, and hourly/daily/concurrency/single-op rate limits.
  - Free-vs-paid classifier keeps navigation, schema browsing, graph exploration/saved views, manual edits, and basic fair-use SQL at **0 credits**.
- **Financially Validated 5-Tier Pricing** (`src/lib/credits/core.ts`, `CTASection.tsx`, live `subscription_plans`):
  - **Free** (`$0`, `1,000` cr, `1` DB), **Starter** (`$15/mo`, `8,000` cr, `3` DBs), **Pro** (`$39/mo`, `28,000` cr, `10` DBs, rollover + BYOK), **Business** (`$119/mo`, `100,000` cr, `30` DBs, dept RBAC + BYOK), **Enterprise** (`$349/mo`, `350,000` cr, `500` DBs, SLA + BYOK), plus top-up packs (`$10` / `7,500` cr and `$25` / `22,000` cr).
- **Database Benchmark Lab (Internal)** (`src/lib/benchmark/*`, `src/actions/benchmark.ts`, `/dashboard/benchmarks`):
  - Built-in **Chinook** schema & 10 verified multi-difficulty (`easy | medium | hard`) NL-to-SQL questions + licensing-compliant specs for **BIRD-SQL Mini-Dev**, **Spider 1.0**, and **Spider 2.0**.
  - Order/alias/float/null-safe result-set equivalence comparator, schema-linking scorer, 12-category failure classifier, and read-only SQL safety gate.
- **New Dashboards**:
  - `/dashboard/usage` (linked in sidebar **Usage & Credits**): balance, allowance bar, estimated remaining ops, usage by feature/model, Free vs Metered table, credit plans, encrypted BYOK key vault, and recent transactions.
  - `/dashboard/admin` & `/dashboard/benchmarks`: internal-only, strictly gated by `PLATFORM_ADMIN_EMAILS`.
- **Tests Added**: `gateway.test.ts` (4 tests), `credits.test.ts` (4 tests), `benchmark.test.ts` (4 tests).

### Changed & Fixed
- **Full-Width Responsive Dashboard Layouts**: removed narrow left-aligned `max-w-*` wrappers across `usage`, `admin`, `benchmarks`, `settings`, `team`, `impact`, `ExplorerListViews`, and `DashboardLayout` so pages fill the full workspace width cleanly on desktop and collapsed-sidebar views.

### Known Follow-Up (Next Step)
- Existing legacy AI call sites (`src/lib/intelligence/ai.ts`, `src/app/api/chat-agent/route.ts`, `src/actions/chat.ts`, `src/actions/rag.ts`) remain functional and can now be incrementally migrated onto `invokeAiGateway()` + `reserveCredits()`/`settleCreditReservation()`.

### Verification
- `153/153` unit tests passing across `46` suites (`TEST_EXIT=0`)
- Live smoke check: `invokeAiGateway()` & Neon ledger tables verified
- `npx tsc --noEmit` → `TSC_EXIT=0`
- `npm run build` → **`24/24`** static pages built cleanly (`BUILD_EXIT=0`)

---

## [v2.5.0] — 2026-12-31

### Added
- **Human-Centered Interactive Knowledge Graph Explorer & Studio** (`/dashboard/knowledge-graph/[connectionId]`):
  - Redesigned full-screen, search-first graph explorer inspired by Neo4j Bloom, Kumu, Linkurious, and Obsidian — neutral theme-matched surfaces (`bg-background`, `bg-card`, `bg-sidebar`, `border-border`) with restrained emerald active/verified accents, supporting both dark and light modes.
  - **Progressive Exploration & Focus Mode** (`src/lib/intelligence/kg-explorer-core.ts`): opens calmly on tables and structural relationships (optional `Show metrics, rules & terms` toggle), comfortable default zoom (`padding: 0.34`, `maxZoom: 0.82`), depth-bounded local focus (`1 hop` / `2 hops` / `Exit focus`), and BFS shortest-path highlighting.
  - **Search-First Toolbar (`Ctrl+K`)**: ranked search across tables, columns, relationships, metrics, rules, and glossary terms, plus dynamic executable schema prompts grounded strictly in connected tables.
  - **Three Synchronized Views** (`src/components/knowledge-graph/ExplorerListViews.tsx`): switch seamlessly between **Graph**, **Schema** (expandable columns, PK/FK badges, descriptions), and **Relations** (filterable origins, plain-English meanings, cardinality, verify toggle).
  - **Contextual Editing & Global Publishing** (`StudioInspector.tsx`, `StudioPublishDialog.tsx`, `src/actions/knowledgeGraph.ts`): right inspector stays hidden until selection, supports 4 table tabs (`Overview | Properties | AI | Actions` incl. custom properties, duplicate, merge, split, hide, find refs, delete with impact warning) and relationship controls (display label, flip direction, cardinality `1:1|1:N|N:1|N:M`, importance, bidirectional, enable/disable for AI reasoning, evidence), separated **Draft vs Published** snapshots, validation health score, immutable version history, diff compare, and rollback — all with **zero DB migrations**.
  - **Optional Contextual Assistant** (`ExplorerAskDrawer.tsx`): slide-over drawer aware of the active selection, returning grounded, zero-row-safe `Accept / Dismiss` change proposals (`assertNoRowLevelData()`).
  - **5 Deterministic Layout Algorithms** (`kg-studio-engine.ts`): `force` (synchronous `d3-force`), `hierarchical`, `radial`, `circular`, and `grid`, plus saved views (`Visual only`) and JSON export.
- **Interactive Onboarding & Guided Product Tour System** (`src/lib/onboarding/*`, `src/components/onboarding/*`, `src/actions/onboardingTours.ts`):
  - **11 Page-Specific Tutorials** using stable `data-tour` selectors: `welcome-platform`, `dashboard`, `data-sources` (`/connect`), `knowledge-graph`, `ai-schema-chat`, `visual-sql-studio`, `data-dictionary`, `semantic-intelligence`, `data-quality`, `lineage`, and `settings`.
  - **SVG Spotlight & Smart Positioning** (`GuidedTourOverlay.tsx`, `positioning.ts`): smooth focus cutout, auto-scroll into view, async target retry, missing-element graceful fallback, non-clipping viewport edge clamping, keyboard shortcuts (`Escape`, `ArrowLeft`, `ArrowRight`), and `Don't show page tutorials automatically` preference.
  - **Welcome Dialog, Help & Learning Center & Contextual Help**: one-time Welcome modal on `/dashboard` (`Start Guided Tour` / `Explore on My Own`), persistent **Learn** button in sidebar (`x/11` completion progress) with `All | Recommended | Uncompleted | Completed` filters and non-destructive Replay, plus reusable `ContextualHelp` (`?`) popovers.
  - **Zero-Migration Durable Persistence**: stores independent per-user, per-page progress inside `audit_logs` (`userId`-scoped, `connectionId IS NULL`), synced across tabs via `localStorage` and server reconciliation.
- **Tests Added**:
  - `src/lib/intelligence/__tests__/knowledge-graph.test.ts` (5 tests)
  - `src/lib/intelligence/__tests__/kg-studio.test.ts` (5 tests)
  - `src/lib/intelligence/__tests__/kg-explorer.test.ts` (5 tests)
  - `src/lib/onboarding/__tests__/onboarding.test.ts` (7 tests)

### Included From Pending `main-a` Commits
- Interactive Starter/Pro/Enterprise pricing section with blurred slot-reel price animation (`19990e3`).
- Table-level RBAC enforcement across Chat, RAG, SQL Studio, BI Studio, Tables, Docs, Intelligence, Glossary, Metrics, Data Quality, Performance, Changes, Impact, and SQL execution + nav loading bars (`b7d5221`, `2e4e313`, `88b3f40`).

### Verification
- `22/22` unit tests passing across `5` suites (Knowledge Graph Explorer, Studio, Core, and Onboarding)
- `npx tsc --noEmit` → `TSC_EXIT=0`
- `npm run build` → **`21/21`** static pages generated cleanly

---

## [v2.4.0] — 2026-12-30

### Added
- **Multi-Page BI Workspace & Advanced Dashboard Studio** (`dashboardPages.ts`, `dashboard-templates.ts`, `bi-analytics.ts`):
  - Expanded visualization library from 9 to **20 widget types**: `kpi`, `bar`, `hbar`, `stacked_bar`, `line`, `area`, `stacked_area`, `pie`, `donut` (centered total), `scatter`, `radar`, `composed`, `funnel`, `gauge`, `treemap` (`<CustomTreemapCell />`), `heatmap`, `waterfall`, `matrix` (`PivotMatrixWidget` with sticky headers/cols, subtotals, grand total, color scale & data bars), `table` (search, sort, col visibility, pagination, CSV export, conditional data bars), and `text` callout blocks.
  - Added slide-over **`WidgetConfigDrawer`** (`z-[60]`/`z-[70]`) with live preview strip, title/subtitle/span/format/decimals/palette/legend/grid/accent border/dataBars/colorScale/lock/textContent/SQL editing.
  - Added **6 schema-aware BI templates** (`executive-overview`, `sales-revenue`, `financial-performance`, `hr-people`, `inventory-ops`, `customer-insights`), page search, Rename, Duplicate, Set Default, Undo/Redo, Bookmarks, Fullscreen, **`+ Text Block`**, and **`New Dashboard | Edit This Page`** live natural-language editing inside the floating **AI Architect** panel.
  - Added inline **`Y | Q | M | D`** temporal drill-down (PostgreSQL, MySQL, Snowflake), **Relative Date presets** (`7d | 30d | 90d | ytd | 12m | all`), **Global Filter Sync** (`Sync pages`), parameterized **`numeric_range`** (`min`/`max`) and **`boolean`** filters, and chart-click **cross-filtering** with active chip dismissal.
  - Added **Export Menu**: Print/PDF, zero-dependency multi-sheet **Excel Workbook (`.xls`)** (SpreadsheetML with XML escaping), CSV, and JSON spec.
  - Added server-side **Free / Premium entitlements** (`src/lib/security/entitlements.ts`, `DATALENS_DEFAULT_PLAN=free|premium`, defaults to `premium` during beta).
  - Zero database migrations required — all new workspace state persists inside `ai_dashboards.spec` JSONB.
- **Drag-and-Drop Dashboard Editing & Custom Dashboard Groups** (`EditableDashboardSections.tsx`, `src/actions/customDashboards.ts`, `/dashboard/custom/*`):
  - Drag-and-drop section/chart reordering, drag-to-resize, and Overview edit mode.
  - Custom Dashboard Groups builder with drag-and-drop RBAC member pool (no auto-assign), email remove button, SQL query pinning, chart layout editing, live auto-refresh, sidebar dropdown, and `Edit Custom` header state.
- **Editorial Landing Page Redesign** (`5ac99d0`):
  - Restructured below the original `HeroSection` with `ProofBar`, 4-tab interactive `ProductWorkbench`, `SemanticLayerSection`, `PrivacyBento`, `OnboardingTimeline`, `PerformanceAndChangesSection`, `McpAndCachingSection`, `AudienceIndex`, and `FaqSection`.
- **Tests Added**: `src/lib/intelligence/__tests__/bi-studio.test.ts` (5 tests) and `src/lib/intelligence/__tests__/bi-analytics.test.ts` (5 tests) covering all 20 widget types, templates, parameterized filters, entitlements, relative dates, drill-down SQL, pivot math, and Excel XML escaping.

### Changed & Fixed
- **Cleaned `/dashboard` Header & Drawer Layering**: moved desktop `SourceSwitcher` strictly to the persistent sidebar (`lg:hidden` in header), truncated long connection names cleanly, removed the trailing `Sparkles` icon, added compact `h-8` controls, and hid the floating **AI Architect** launcher while `WidgetConfigDrawer` or the template picker is open so **`Save Changes`** is never obscured.
- **SQL Studio & Custom Builder UX**: added Back button to SQL Studio, simplified custom dashboard headers, removed unused group description inputs, and held the loading bar until charts are ready.
- **Honest Security Copy**: updated landing page privacy copy to describe comment/literal-aware read-only SQL scanning (rather than "AST-validated").

### Verification
- `126/126` unit tests passing across `41` suites (`24` test files)
- `npx tsc --noEmit` → `TSC_EXIT=0`
- `npm run build` → **`21/21`** static pages generated cleanly

---

## [v2.3.0] — 2026-12-29

### Added
- **Floating Green AI Dashboard Architect** (`AiDashboardWorkspace.tsx`): moved the inline architect header card into a bottom-right emerald launcher button with spring-animated panel expansion, auto-focused prompt box, `Esc`/backdrop dismiss, active focus count badge, and embedded `Tables & Combinations` builder.
- **Global Navigation Progress & Instant Skeletons**: added `src/components/ui/navigation-progress.tsx` (top emerald progress bar + delayed `Loading page…` pill), `useLinkStatus()` inline pending spinners on sidebar links, and `src/app/dashboard/loading.tsx` + `src/app/connect/loading.tsx`.
- **Persistent Dashboard Layout** (`src/app/dashboard/layout.tsx`): keeps the sidebar mounted across `/dashboard/*` navigations (preserving scroll position, `localStorage`-backed `collapsed` state, and loaded connections) with `InsideDashboardShellContext` passthrough and automatic `drawerOnly`/`fullWidth` on Visual SQL Studio.
- **Drag-and-Drop Department RBAC Board** (`DepartmentRbacBoard.tsx`): added custom department permission board (Accounting, Finance, Legal, and core departments) inside `/dashboard/team/[connectionId]`.
- **SSE Onboarding Streaming Pipeline**: added `/api/connect/scan-stream`, `/api/connect/generate-stream`, `src/lib/intelligence/onboarding-stream.ts` (preserving `formatSafeDatabaseError()` and idempotent glossary/metric upserts), `OnboardingProgressCard.tsx`, and animated **detail-level hover previews** in Step 3 (`DashboardIntentPanel.tsx`).
- **Filter Engine Regression Tests**: added 3 tests in `src/lib/intelligence/__tests__/dashboard-agent.test.ts` covering 3-part alias resolution, runtime auto-binding, `WHERE ... OR ...` precedence, subquery `WHERE` isolation, and `search` `ILIKE`.

### Fixed
- **Dashboard Global Filters (New & Saved Sessions)**:
  - Fixed `applyWidgetFilters()` silently dropping 3-part `schema.table.column` refs and failing on aliased `JOIN` tables via `extractFromTableAliases()`.
  - Added `bindFiltersToWidgets()` after AI dashboard generation and runtime `filterSpecs` auto-binding for already-saved dashboards.
  - Added top-level (depth-0, quote/comment-aware) SQL clause scanning so subqueries aren't polluted and `WHERE ... OR ...` precedence is preserved.
  - Switched `type === "search"` filters to case-insensitive substring matching (`ILIKE` / `LOWER LIKE`), validated column existence in `add_dashboard_filter`, and added `250ms` typing debounce.

### Verification
- `115/115` unit tests passing across `36` suites (`22` test files)
- `npx tsc --noEmit` → `TSC_EXIT=0`
- `npm run build` → **`20/20`** static pages generated cleanly

---

## [v2.2.0] — 2026-12-29

### Added
- **Confidence Explanations in Onboarding Step 2**: deterministic `explainTableConfidence()` and `explainColumnConfidence()` helpers in `src/lib/intelligence/understanding-core.ts` explain why a table or column has lower confidence directly inside `AiUnderstandingPanel.tsx`.
- **Department-Wise RBAC in Onboarding Step 3**: `DepartmentAccessRuleSchema`, `defaultAccessRuleForDepartment()`, and `syncDepartmentRbacWithAudience()` in `src/lib/intelligence/dashboard-intent.ts`, synced live with selected audiences in `DashboardIntentPanel.tsx`.
- **Custom Stage-Based RBAC & Join Keys**: added `drizzle/0003_rbac_stages_and_join_keys.sql`, `src/actions/rbac.ts`, `src/components/dashboard/RbacStageBuilder.tsx`, and `src/lib/security/rbac-schema.ts` for custom roles (`Member`, `Manager`, `Admin` defaults), sidebar feature permissions, and join secrets/codes, alongside a redesigned `/dashboard/team/[connectionId]`.
- **Hosted Multi-Table Excel / CSV Connector**: added `src/lib/connectors/excel-csv.ts` and enhanced `src/actions/excelImport.ts` with multi-sheet `.xlsx`/`.csv` import, PK & cross-file FK inference (`one_to_many` detection), and strict `ds_*` schema SQL isolation.
- **Live Scan & Generation Progress Polling**: added `/api/connect/progress` and `src/lib/intelligence/connect-progress.ts` to stream real-time step progress across `/connect`, Stage 1 approval, and Stage 2 generation.
- **Safe Database Error Formatting**: added `formatSafeDatabaseError()` in `src/lib/intelligence/privacy-guard.ts` to extract Postgres `cause.message` + SQLSTATE code, strip Drizzle `params:` payloads (such as 1024-dim embedding arrays), and redact secrets.
- **Dashboard Layout Previews**: live visual layout previews in `DashboardIntentPanel.tsx`.
- **Regression Tests**: added `src/lib/intelligence/__tests__/retrieval-hardening.test.ts` (7 tests covering duplicate glossary dedup, slug disambiguation, provenance priority, chunking, `params:` stripping, and credential redaction).

### Changed
- **Unified Onboarding Shell & 4-Step Rail**: fixed missing Step 3 in the walkthrough rail (`1. Connect → 2. Review & Enrich → 3. Dashboard Intent → 4. Generate`) and unified Step 2 (`AiUnderstandingPanel.tsx`) to match Step 3's `A–G` horizontal pill tabs + `2/3` editor / `1/3` sticky Live Review Summary layout.
- **Source-Scoped `/connect` Inputs**: scoped input fields strictly to the currently selected source type (`Cloud SQL`, `Local SQL`, `.sql` DDL, `Excel / CSV`).
- **Visual SQL Studio & Lineage**: refined Visual SQL Studio AI bar and Lineage Explorer connection loading.
- **Idempotent `pgvector` RAG Indexing**: lowered `KNOWLEDGE_INSERT_CHUNK_SIZE` from `50` to `10` for compact Neon HTTP payloads, switched `indexKnowledgeForConnection()` and `reindexTableKnowledge()` to `.onConflictDoUpdate()`, and added pre-insert 1024-dim vector validation.

### Fixed
- **Fixed `knowledge_embeddings` Unique Constraint Failures (`23505`)**: `approveAndGenerateWorkspaceAction()` now upserts `glossary_terms` (by normalized `term`) and `metrics` (by normalized `name`) instead of duplicating rows on re-approval; `buildKnowledgeDocuments()` deduplicates colliding IDs via `deduplicateKnowledgeDocuments()` and disambiguates distinct glossary terms sharing a slug.
- **Prevented Raw Embedding Vector Leaks in UI Error Cards**: replaced raw `err.message` surfacing in `understanding.ts`, `rag.ts`, and `chat.ts` with `formatSafeDatabaseError()`, and added `min-w-0 break-words` to generation step details in `AiUnderstandingPanel.tsx`.
- **Settings Recovery**: fixed local demo fallback and stale connection auto-recovery in `/dashboard/settings` and `/dashboard/settings/[connectionId]`.

### Verification
- `111/111` unit tests passing across `36` suites (`22` test files)
- `npx tsc --noEmit` → `TSC_EXIT=0`
- `npm run build` → `19/19` static pages generated cleanly

---

## [v2.1.0] — 2026-12-28

### Added
- **Data Focus & Table Combination Builder** (`TableCombinationBuilder.tsx`): priority tables, preferred columns/features, custom focus tags, quick-add verified FKs, and custom `INNER`/`LEFT`/`RIGHT` joins mapped to preferred chart/table types in Stage 2 onboarding and `/dashboard`.
- **Workspace RBAC** (`workspaces` + `workspace_memberships`): additive migration `drizzle/0003_phase2_workspaces.sql`, idempotent backfill `scripts/backfill-workspaces.ts`, `owner | admin | editor | analyst | viewer` roles, server-side `requireWorkspacePermission()` gating, owner-only connection deletion, and re-enabled team invites.
- **Workspace-Scoped Caching**: optional `workspaceId` namespace isolation (`dl:v2:w:<ws>:...`) inside the bounded local LRU cache.

### Security & Reliability
- Closed unauthenticated `resolveAuthorizedConnection()` fallback and moved 6 legacy raw-URI helpers out of `"use server"` (`src/lib/db/raw-introspection.ts`).
- Moved `NEXT_PUBLIC_FALLBACK_URI` to server-only `FALLBACK_DATABASE_URL`.
- Added SSRF/metadata host blocking (`assertAllowedDirectConnectionHost()`), recursive `assertNoRowLevelData()`, MySQL `#` comment & read-only hardening, Snowflake bind parameters, and credential redaction.
- Eliminated `/dashboard` demo-fallback race condition, added single transient retry on `auth.api.getSession()`, and preserved metadata access with a **Reconnect** banner when encryption keys mismatch.

---

## [v2.0.0] — 2026-12-28

### Added
- **Stage 1 Onboarding** (`/connect/review/[connectionId]`): editable AI database understanding, domain/rule/ambiguity review, revision history, and explicit user approval.
- **Stage 2 Onboarding** (`/connect/dashboard-intent/[connectionId]`): guided analytics intent consultation with AI goal interpreter and live blueprint summary.
- **Unified SQL Studio** (`/dashboard/visual-studio/[connectionId]`): drag-and-drop FK diagram canvas, `12px` handles, diamond join edges, Document Outline, AI Diagram Builder, nested `WHERE` groups, SQL-Only Mode, CSV export, inline Recharts chart tab, and click-to-open sidebar drawer.
- **Per-Connection Settings** (`/dashboard/settings/[connectionId]`): rename/notes, redacted details, Stage 1/2 quick links, and Danger Zone deletion requiring typed `delete my connection`.
- **Local Caching**: bounded per-user, per-connection Server LRU (`500` entries, O(1) epoch invalidation) + browser `localStorage` TTL cache.
- **Updated Landing Page** and removed redundant routes (`/test-db`, `/dashboard/compliance`, `/dashboard/query`, `StudioClient.tsx`, unused `PricingSection.tsx`).
