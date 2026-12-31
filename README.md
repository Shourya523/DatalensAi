# DataLens AI

![DataLens AI](public/landingpage.png)

**Zero-Row Privacy Database Intelligence Platform.**  
Connect any local or cloud SQL database (`PostgreSQL`, `MySQL`, `Snowflake`), review and enrich AI understanding before anything builds, configure your dashboard intent, design SQL visually on an interactive FK diagram, chat via Hybrid RAG with inline read-only SQL, and inspect lineage, quality, performance, and evaluations — **without ever sending raw database rows to an AI provider**.

---

## Visual Platform Architecture

```mermaid
flowchart LR
    subgraph Sources["1. Hybrid Sources (/connect)"]
        A1["Cloud SQL\n(Neon, RDS, Supabase, Snowflake)"]
        A2["Local SQL\n(Outbound HTTPS Bridge)"]
        A3["Schema-Only\n(.sql DDL Upload)"]
        A4["Spreadsheets\n(Excel / CSV Import)"]
    end

    subgraph Onboarding["2. Guided 4-Step Onboarding"]
        B1["Step 2: AI Understanding\n& Confidence Review"]
        B2["Step 3: Dashboard Intent\n& Dept-Wise RBAC"]
    end

    subgraph Core["3. Shared Intelligence Layer"]
        C1["Canonical Metadata\n& Data Dictionary"]
        C2["Semantic Domains,\nGlossary & Metric Registry"]
        C3["Neo4j Lineage Graph\n+ Schema Snapshots"]
        C4["pgvector Hybrid RAG\n(Vector + BM25 + RRF)"]
        C5["Local L1 LRU +\nBrowser Cache"]
    end

    subgraph Experience["4. Unified Workspace"]
        D1["BI Dashboard Studio\n(20 Widgets + Templates + Drill-Down)"]
        D2["Unified SQL Studio\n(Visual FK Canvas + SQL + AI + Charts)"]
        D3["Knowledge Graph Explorer\n(Graph · Schema · Relations + Focus Mode)"]
        D4["Streaming RAG Chat\n(Inline Read-Only SQL)"]
        D5["Quality, EXPLAIN, Changes,\nGuided Tours & MCP (16 Tools)"]
    end

    Sources --> B1 --> B2
    B1 --> Core
    B2 --> D1
    Core --> Experience
```

---

## Guided 4-Step Onboarding Flow

DataLens never blindly guesses what your business means or dumps a generic dashboard immediately after connecting. Both review stages share a unified **4-step progress rail** (`1. Connect → 2. Review & Enrich → 3. Dashboard Intent → 4. Generate`), matching **`A–G` pill tabs + sticky Live Review Summary**, and real-time **SSE streaming progress** via `/api/connect/scan-stream` and `/api/connect/generate-stream`.

```mermaid
flowchart TD
    Connect["1. Connect DB\n(Source-Scoped: Cloud / Local / Bridge / .sql / CSV & Excel)"] --> Scan["Metadata-Only Scan\n(Live Progress Bar · Zero Rows Read)"]
    Scan --> Stage1["2. Review & Enrich\n(/connect/review/[id] · A–G Tabs)"]
    Stage1 --> Edit["Edit Descriptions, Read Low-Confidence Reasons,\nAnswer Ambiguities & Add Business Context"]
    Edit --> Approve["Approve Understanding\n(Upserts Dictionary, Glossary, Metrics, Graph, pgvector RAG)"]
    Approve --> Stage2["3. Dashboard Intent\n(/connect/dashboard-intent/[id] · A–G Tabs)"]
    Stage2 --> Intent["Objectives · Tables & Joins · Audience & Dept RBAC\nVisualizations & Previews · Metrics · Dimensions · Time"]
    Intent --> Build["4. Generate Tailored Dashboard\n(Stage 1 + Stage 2 Combined)"]
    Build --> Workspace["Ready Workspace (/dashboard)"]
```

---

## Zero-Row Privacy Boundary

Raw database rows are **never** sent to Gemini, Groq, Mixedbread, or `pgvector`. This invariant is enforced server-side by `assertNoRowLevelData()`.

```mermaid
sequenceDiagram
    actor User as User Browser
    participant App as DataLens Server Actions
    participant DB as Connected SQL Database
    participant AI as Gemini / Groq / Mixedbread

    User->>App: Ask question / Build dashboard / Visual SQL
    App->>AI: Structural metadata ONLY (zero rows)
    AI-->>App: Descriptions, diagram plan, or read-only SQL blueprint
    App->>App: Comment/literal-aware read-only SQL check + snapshot + LIMIT + timeout
    App->>DB: Execute parameterized read-only query (pooled)
    DB-->>App: Rows (memory only — never stored or sent to AI)
    App-->>User: Live rows + local aggregate stats (cached in L1 LRU)
```

| Surface | What the AI Sees | Where Raw Rows Go |
|---------|------------------|-------------------|
| **Stage 1 & Data Dictionary** | Schemas, tables, views, columns, types, PK/FK, indexes, comments, estimated counts | Never fetched |
| **AI Dashboard & Visual SQL** | Metadata + approved glossary/rules (outputs validated SQL / diagram JSON) | Executed server-side → sent straight to browser |
| **Chat Inline SQL & Ask this Chart** | Chart SQL + table metadata + local TypeScript stats (`min`/`max`/`avg`/`sum`/`trend %`/`count`) | Stay in server memory / browser only |

---

## Per-User & Per-Connection Caching Architecture

Fast repeat loads with **zero external Redis setup** — strictly isolated by `(userId, connectionId)` (with optional `workspaceId` scoping via `dl:v2:w:<ws>:u:<user>:c:<conn>:...`) and automatically invalidated on changes using an O(1) version epoch.

```mermaid
flowchart LR
    UI["Browser UI"] --> BC["Browser localStorage Cache\n(Connections list · 120s TTL)"]
    UI --> SA["Server Action"]
    SA --> L1["Server Local LRU Cache\n(500 entries · O(1) epoch invalidation)"]
    L1 -->|Cache Hit| UI
    L1 -->|Cache Miss| DB["Pooled Read-Only SQL DB"]
    DB --> L1 --> UI
```

- **Dashboard widgets** (`executeDashboardWidgetsBatchAction`): cached per `(userId, connectionId, widgetId + SQL + filters)` for `180s` — only cache misses query the DB.
- **Dashboard list**: cached for `120s`, auto-invalidated on create/rebuild/delete.
- **SQL Studio context**: snapshot + Stage 1 summary cached for `300s` (saved queries remain live).
- **Connection Settings updates/deletes**: invalidate that connection's cache immediately in O(1).

---

## Core Capabilities

### 1. Hybrid Local, Cloud, Schema-Only & Spreadsheet Connections (`/connect`)
- **Source-scoped inputs**: `/connect` shows only the fields relevant to the selected source type.
- **Cloud SQL** (`Neon`, `Supabase`, `RDS`, `Snowflake`) with auto SSL detection.
- **Local SQL** (`localhost`, `127.0.0.1`, Docker, LAN) via **Host & Credentials** or **One-Command Outbound HTTPS Local Bridge** (zero port forwarding; passwords stay local).
- **Zero-Tunnel `.sql` Upload** (`ddl-parser.ts`) & **Hosted Multi-Table Excel / CSV Importer** (`excel-csv.ts`): multi-sheet `.xlsx`/`.csv` import with automatic PK & cross-file FK inference (`one_to_many` detection) and strict `ds_*` schema SQL isolation.
- **Streaming Scan Progress** (`/api/connect/scan-stream` + `OnboardingProgressCard`): real-time SSE step-by-step percentage & status updates while scanning metadata and generating workspace artifacts.
- **Duplicate detection popup** (`uriFingerprint` HMAC-SHA256): **Continue**, **Refresh**, or **Rescan**.
- **Optional BYO Neo4j** per connection (or auto-isolated graph namespace).

### 2. Unified SQL Studio (`/dashboard/visual-studio/[connectionId]`)
Merged the legacy Text-to-SQL Studio and Query Runner into one full-width, borderless IDE workspace (with a click-to-open main sidebar drawer):
- **Database Explorer (Left)**: schema-grouped, searchable tables/columns, PK/FK badges, row counts, drag-and-drop & double-click add.
- **Blueprint Query Canvas (Center-Top)**: crisp graph-paper grid, **`*(All Columns)`** checkboxes, unclipped `12px` draggable circle handles, position-aware smooth-step join lines, diamond FK vs manual join indicators, native zoom/minimap controls, and **Auto-Load**.
- **AI Diagram Builder**: describe a query in plain English → strict JSON schema contract builds tables, verified FK joins, `WHERE` filters, `GROUP BY`, `ORDER BY`, and `LIMIT` directly onto the canvas (zero raw rows).
- **Document Outline (Right)**: live searchable query tree (`Selection`, `Joins` as `src → tgt`, `From`, `Where`).
- **Bottom Tabbed Dock**: **`Selection` | `Joins` (with live FK re-verification & `+ Add Join` dropdowns) | `Where` (nested AND/OR groups) | `Group By` | `Having` | `Order By` | `SQL` (syntax-highlighted + honest SQL-Only Mode fallback) | `Results` (paginated + CSV export) | `Chart` (Bar / Line / Area via Recharts)**.
- **Undo/Redo** + **Save / Reopen Queries**. Legacy `/dashboard/studio` routes cleanly redirect here.

### 3. Guided 4-Step Onboarding (Unified Step 2 & Step 3 UI)
- **Step 2 — AI Understanding & Enrichment** (`/connect/review/[connectionId]`): unified **`A–G` pill tabs + `2/3` editor / `1/3` sticky Live Review Summary** layout matching Step 3, editable overview/domains/table & column meanings/relationships/metrics/business rules/ambiguities/extra context, **deterministic low-confidence explanations** (`explainTableConfidence()`, `explainColumnConfidence()`) explaining *why* a table or column needs review, revision history, and explicit approval with idempotent glossary/metric upserts.
- **Step 3 — Dashboard Intent & Analytics Configuration** (`/connect/dashboard-intent/[connectionId]`): 7-section consultation (`A–G`: Objectives + AI Goal Interpreter, **Tables & Joins** combination builder, Audience & **Department-Wise RBAC**, Visualization types with live **detail-level hover previews**, Metrics & calculations, Dimensions & time range, Final layout/filters) synced into the dashboard generator.

### 4. Multi-Page BI Workspace & AI Dashboard Studio (`/dashboard` & `/dashboard/custom`)
- **20 Visualization & Widget Types**: `kpi`, `bar`, `hbar`, `stacked_bar`, `line`, `area`, `stacked_area`, `pie`, `donut` (centered total), `scatter`, `radar`, `composed`, `funnel`, `gauge`, `treemap`, `heatmap`, `waterfall`, `matrix` (**Pivot Matrix** with sticky headers/cols, subtotals, grand total, color scale & data bars), `table` (search, sort, col visibility, pagination, CSV export, conditional data bars), and `text` callout blocks.
- **Widget Configuration Drawer** (`WidgetConfigDrawer.tsx`): slide-over inspector with live preview, chart type switching, title/subtitle/span/format/decimals/palette/legend/grid/accent border/dataBars/colorScale/lock/textContent, and SQL editor.
- **Multi-Page Studio & Templates**: 6 schema-aware BI templates (`executive-overview`, `sales-revenue`, `financial-performance`, `hr-people`, `inventory-ops`, `customer-insights`), page search, Rename, Duplicate, Set Default, Undo/Redo, Bookmarks, Fullscreen, **`+ Text Block`**, and server-side plan entitlements (`DATALENS_DEFAULT_PLAN=free|premium`, default `premium` during beta).
- **Drag-and-Drop Editing & Custom Dashboard Groups** (`/dashboard/custom/*`): drag-and-drop section/chart reordering, drag-to-resize, Overview edit mode, custom dashboard groups with drag-and-drop RBAC member pool, SQL query pinning, and live auto-refresh.
- **Floating green AI Architect launcher** (`bottom-6 right-6`) with **`New Dashboard | Edit This Page`** toggle (live natural-language editing of the active page), `Zero-Row Privacy`, `Rebuild All`, `Refresh`, starter chips, and **`Tables & Combinations`** builder.
- **Interactive Analytics & Global Filters**: inline **`Y | Q | M | D`** temporal drill-down (PostgreSQL, MySQL, Snowflake), **Relative Date presets** (`7d | 30d | 90d | ytd | 12m | all`), **Global Filter Sync** (`Sync pages`), chart-click **cross-filtering**, depth-0 parameterized filters (`$1` / `?`) including **`numeric_range`** (`min`/`max`) and **`boolean`**, 3-part `schema.table.column` → real SQL `alias.column` resolution, runtime auto-binding, case-insensitive `search`, and `250ms` typing debounce.
- **Export Menu**: Print/PDF, zero-dependency multi-sheet **Excel Workbook (`.xls`)**, CSV, and JSON spec.
- **Per-chart "Ask this Chart" Q&A** (aggregate stats only).

### 5. Hybrid RAG Chat Agent (`/dashboard/chat/[connectionId]`)
- Streaming Vercel AI SDK v6 + **Gemini 2.5 Flash** over **PostgreSQL `pgvector`** (`1024`-dim HNSW + BM25 + Reciprocal Rank Fusion + 1-hop FK expansion).
- 11-intent routing + glossary synonym injection.
- **Custom Markdown & table rendering** (no raw LaTeX leaks) + **inline read-only SQL execution** directly inside chat responses (`DB → browser`, zero rows returned to the LLM).

### 6. Interactive Knowledge Graph Explorer & Studio (`/dashboard/knowledge-graph/[connectionId]`)
- **Search-First Progressive Exploration**: calm full-screen canvas inspired by Neo4j Bloom, Kumu, Linkurious, and Obsidian — neutral theme-matched surfaces (light & dark mode), comfortable default zoom (`padding: 0.34`, `maxZoom: 0.82`), **`Ctrl+K`** ranked search across tables/columns/relationships/metrics/rules/terms, and dynamic executable exploration prompts grounded strictly in your schema.
- **Three Synchronized Views**: switch seamlessly between **Graph**, **Schema** (expandable columns, PK/FK badges, descriptions), and **Relations** (filterable origins, plain-English meanings, cardinality, verify toggle).
- **Focus Mode & Shortest Path**: depth-bounded neighborhood exploration (`1 hop` / `2 hops` / `Exit focus`) and BFS shortest-path highlighting without mutating the underlying graph.
- **Contextual Editing, Versioning & Global Publishing**: hidden-by-default right inspector (`Overview | Properties | AI | Actions` incl. custom properties, duplicate, merge, split, hide, find refs, delete with impact warning), relationship controls (display label, flip direction, cardinality `1:1|1:N|N:1|N:M`, importance, bidirectional, AI reasoning toggle, evidence), **5 layout algorithms** (`force`, `hierarchical`, `radial`, `circular`, `grid`), separated **Draft vs Published** snapshots, health validation, immutable version history, diff compare, rollback, saved views, and optional zero-row-safe **Ask about this graph** drawer — zero DB migrations.

### 7. Interactive Onboarding & Guided Product Tours
- **11 Page-Specific Tutorials**: automatic first-visit guided tours for `welcome-platform`, `dashboard`, `data-sources` (`/connect`), `knowledge-graph`, `ai-schema-chat`, `visual-sql-studio`, `data-dictionary`, `semantic-intelligence`, `data-quality`, `lineage`, and `settings` using stable `data-tour` selectors.
- **Spotlight Overlay & Smart Positioning**: smooth SVG cutout spotlight, auto-scroll into view, viewport edge clamping/flipping, missing-target fallback, keyboard shortcuts (`Escape`, `ArrowLeft`, `ArrowRight`), and `Don't show page tutorials automatically`.
- **Welcome Modal, Learning Center & Contextual Help**: one-time Welcome modal on `/dashboard`, persistent **Learn** button in the sidebar (`x/11` progress) with `All | Recommended | Uncompleted | Completed` filters and non-destructive Replay, plus reusable `?` **ContextualHelp** popovers.
- **Zero-Migration Per-User Persistence**: independent per-page completion state stored in `audit_logs` (`userId`-scoped, `connectionId IS NULL`), synced across tabs with `localStorage`.

### 8. Intelligence, Engineering & Governance Suite
- **Semantic Intelligence Center** (`/dashboard/intelligence/[connectionId]`): entity categories, domain grouping, review queue, coverage metrics.
- **Business Glossary** (`/dashboard/glossary/[connectionId]`) & **Metric Registry** (`/dashboard/metrics/[connectionId]`): synonyms, formulas, circular-dependency & blast-radius checks.
- **SQL Performance Center** (`/dashboard/performance/[connectionId]`): native PostgreSQL & MySQL `EXPLAIN` JSON plan analyzer + index trade-offs.
- **Lineage Explorer** (`/dashboard/lineage/[connectionId]`), **Schema Change Center** (`/dashboard/changes/[connectionId]`), **Playground**, **Impact Simulator**, and **Quality Audit**.
- **AI Evaluations** (`/dashboard/evaluations/[connectionId]`): deterministic Text-to-SQL & RAG evaluation suites.
- **Team, Workspace RBAC & Department Board** (`/dashboard/team/[connectionId]`): multi-user `workspaces` + `workspace_memberships` (`owner`, `admin`, `editor`, `analyst`, `viewer`), server-side `requireWorkspacePermission()` gating on SQL execution & mutations, **owner-only** connection deletion, **custom stage-based RBAC & join keys** (`connection_roles` + `RbacStageBuilder`, Member/Manager/Admin defaults), **drag-and-drop Department RBAC Board** (`DepartmentRbacBoard` with Accounting, Finance, Legal & custom department permissions), documentation comments & credential-scrubbed audit trail.
- **MCP & Integrations** (`/dashboard/integrations/[connectionId]`): live provider health + 16 read-only MCP tools for Cursor, VS Code & Antigravity.
- **Connection Settings** (`/dashboard/settings/[connectionId]`): rename, edit notes, Stage 1/2 quick links, redacted endpoint details, local demo fallback & stale connection recovery, and **Danger Zone** deletion requiring typed **`delete my connection`** confirmation (cascades FK + cleans non-FK tables; never touches the source SQL DB).
- **Persistent Dashboard Shell & Navigation Feedback**: shared `src/app/dashboard/layout.tsx` keeps the sidebar mounted across `/dashboard/*` (preserving scroll position, `localStorage`-backed collapsed state, and loaded connections), paired with a global emerald top progress bar (`NavigationProgress`), `useLinkStatus()` inline sidebar spinners, and instant `loading.tsx` skeletons.

---

## Routes

| Route | Purpose |
|-------|---------|
| `/` | Landing page (updated for full DataLens AI platform) |
| `/connect` | Hybrid cloud, local, Local Bridge, `.sql` upload & Excel/CSV onboarding |
| `/connect/review/[connectionId]` | Stage 1: AI Understanding & Enrichment review |
| `/connect/dashboard-intent/[connectionId]` | Stage 2: Dashboard Intent & Analytics configuration |
| `/dashboard` | Multi-Page BI Workspace & AI Dashboard Studio (default workspace) |
| `/dashboard/custom` | Custom Dashboard Groups builder & RBAC member pool |
| `/dashboard/custom/[dashboardId]` | Custom dashboard view with query pinning & auto-refresh |
| `/dashboard/visual-studio/[connectionId]` | Unified **SQL Studio** (Visual + SQL + AI + Results + Chart) |
| `/dashboard/studio/[connectionId]` | Redirects to `/dashboard/visual-studio/[connectionId]` |
| `/dashboard/chat/[connectionId]` | Streaming Zero-Row Privacy Chat Agent (with inline SQL) |
| `/dashboard/intelligence/[connectionId]` | Semantic Intelligence Center |
| `/dashboard/knowledge-graph/[connectionId]` | Interactive **Knowledge Graph Explorer & Studio** (Graph · Schema · Relations) |
| `/dashboard/tables/[id]` | Schema explorer & 3-column AI Data Dictionary |
| `/dashboard/tables/[id]/document` | Fullscreen Reference Manual portal |
| `/dashboard/glossary/[connectionId]` | Business Glossary |
| `/dashboard/metrics/[connectionId]` | Metric Registry & dependency scan |
| `/dashboard/performance/[connectionId]` | SQL EXPLAIN & Performance Center |
| `/dashboard/lineage/[connectionId]` | Interactive ER & lineage graph |
| `/dashboard/quality/[connectionId]` | Deterministic quality audit & health score |
| `/dashboard/changes/[connectionId]` | Schema Change Center (snapshots & diffs) |
| `/dashboard/playground/[connectionId]` | Schema simulation sandbox |
| `/dashboard/impact/[connectionId]` | Downstream impact simulator |
| `/dashboard/evaluations/[connectionId]` | AI Evaluation runs & history |
| `/dashboard/team/[connectionId]` | Workspace roles, comments & audit trail |
| `/dashboard/integrations/[connectionId]` | MCP & Integrations Center |
| `/dashboard/usage` | Customer **Usage & Credits**, plans, ledger & encrypted BYOK vault |
| `/dashboard/admin` | Internal Global Admin (models, pricing, wallet adjustments & margin) |
| `/dashboard/benchmarks` | Internal **Benchmark Lab** (Chinook, BIRD Mini-Dev, Spider 1.0/2.0) |
| `/dashboard/settings/[connectionId]` | Connection Settings & typed delete confirmation |
| `/api/chat-agent` | Streaming AI Chat Agent endpoint |
| `/api/connect/scan-stream` | Streaming SSE metadata scan progress |
| `/api/connect/generate-stream` | Streaming SSE workspace generation progress |
| `/api/bridge/{session,script,sync}` | Outbound HTTPS Local Bridge endpoints |
| `/api/auth/[...all]` | Better Auth handler |

---

## Tech Stack

| Layer | Technology |
|-------|------------|
| Framework | Next.js `16.5.3` (App Router + Turbopack), React `19.3.1`, TypeScript `5` |
| Styling | Tailwind CSS `v4`, Radix UI / shadcn/ui, Framer Motion, Albert Sans |
| Visual Studio, Charts & Graphs | `@xyflow/react` `12.12`, `react-resizable-panels` `4.28`, Recharts `2.15`, D3, Dagre, Neo4j Driver |
| Caching | Local bounded Server LRU (`500` entries, O(1) epoch invalidation) + Browser `localStorage` TTL |
| Data & ORM | Drizzle ORM, Neon Serverless PostgreSQL + `pgvector`, MySQL (`mysql2`), Snowflake SDK |
| AI & RAG | Vercel AI SDK `v6`, Gemini `2.5 Flash`, Mixedbread embeddings (`1024`-dim), Groq SDK |
| Auth & Security | Better Auth `1.7.32`, AES-256-GCM credential vault, HMAC-SHA256 URI fingerprinting |
| Testing | Node.js test runner via `tsx --test` |

---

## Getting Started

```bash
# 1. Install dependencies
npm install

# 2. Configure .env (see variables below)

# 3. Development
npm run dev

# 4. Production build & run
npm run build
npm start
```

### Environment Variables (`.env`)

```env
# App database (Neon Postgres with pgvector enabled)
DATABASE_URL=postgresql://user:password@host/db?sslmode=require

# Optional fallback URI for the built-in Demo eCommerce connection
FALLBACK_DATABASE_URL=postgresql://user:password@host/demo_db?sslmode=require

# Authentication
BETTER_AUTH_SECRET=your_random_secret
BETTER_AUTH_URL=http://localhost:3000
GOOGLE_CLIENT_ID=your_google_client_id
GOOGLE_CLIENT_SECRET=your_google_client_secret

# Credential vault (64-char hex key; required in production)
CREDENTIALS_ENCRYPTION_KEY=your_64_char_hex_key

# AI & Hybrid RAG
GEMINI_API_KEY=your_gemini_api_key
GEMINI_MODEL=gemini-2.5-flash
MIXEDBREAD_API_KEY=your_mixedbread_api_key
GROQ_API_KEY=your_groq_api_key

# Optional shared Neo4j instance (connections can also supply their own in /connect)
NEO4J_URI=neo4j+s://your-instance.databases.neo4j.io
NEO4J_USER=neo4j
NEO4J_PASSWORD=your_neo4j_password

# Optional SSRF override for self-hosted production/VPC deployments (default: false)
# Cloud metadata / link-local hosts are always blocked regardless of this setting.
ALLOW_PRIVATE_DB_HOSTS=false
```

---

## Verification & Tests

Run the unit tests, typecheck, and production build:

```bash
# Full unit test suite
npx tsx --test src/lib/intelligence/__tests__/*.test.ts src/lib/security/__tests__/*.test.ts src/lib/cache/__tests__/*.test.ts src/lib/onboarding/__tests__/*.test.ts

# Typecheck & production build
npx tsc --noEmit
npm run build
```

Latest verified results:
- **153/153** unit tests passing across **46 suites**
- `npx tsc --noEmit` → **`TSC_EXIT=0`**
- `npm run build` → **`24/24`** static pages generated cleanly

---

## Changelog / Release Updates

Full version history is also maintained in [CHANGELOG.md](CHANGELOG.md).

### `v2.6.0` — AI Gateway, Global Credit Ledger, Benchmark Lab & Profitable Pricing
- **Centralized AI Gateway & LiteLLM Proxy** (`src/lib/gateway/*`, `litellm/config.yaml`): tier-based routing (`fast | balanced | reasoning`), automatic fallback across LiteLLM/Gemini/Groq/OpenAI/Anthropic, zero-row privacy enforcement, and live cost/token metering.
- **Global Credit Ledger (Neon Migration `0004`)**: 13 additive tables created & seeded (`5` plans, `21` pricing rules, `7` model configs), atomic reservation/settlement/refund accounting, rate limits, encrypted BYOK vault, and Free-vs-Paid transparency (`0` credits for browsing, exploration & basic SQL).
- **Updated Pricing**: **Free (`$0`) · Starter (`$15`) · Pro (`$39`) · Business (`$119`) · Enterprise (`$349`)** + `$10`/`$25` top-up packs across code, live DB, `/dashboard/usage`, and landing page.
- **New Dashboards & Responsive Fixes**: added `/dashboard/usage`, internal `/dashboard/admin` & `/dashboard/benchmarks` (`PLATFORM_ADMIN_EMAILS`-gated), and widened dashboard page layouts to fill the full viewport cleanly.
- **Verification**: **`153/153`** unit tests passing (`46` suites), live Gateway/Neon smoke test passed, `TSC_EXIT=0`, **`24/24`** static pages built cleanly.

### `v2.5.0` — Interactive Knowledge Graph Explorer, Studio Engine & Guided Onboarding Tours
- **Human-Centered Knowledge Graph Explorer (`/dashboard/knowledge-graph/[connectionId]`)**: redesigned search-first workspace inspired by Neo4j Bloom, Kumu, Linkurious, and Obsidian — calm full-screen canvas with comfortable default framing, `Ctrl+K` ranked search with executable schema prompts, **Focus Mode (`1 hop` / `2 hops`)**, shortest-path discovery, and three synchronized views (**Graph**, **Schema**, **Relations**).
- **Contextual Editing, Versioning & Global Publishing**: hidden-by-default right inspector (`Overview | Properties | AI | Actions` with duplicate, merge, split, hide, and impact-warned remove), plain-English relationship controls, **5 layouts** (`force`, `hierarchical`, `radial`, `circular`, `grid`), separated **Draft vs Published** snapshots, validation health score, diff compare, rollback, saved views, and optional zero-row-safe **Ask about this graph** drawer — zero DB migrations.
- **Interactive Onboarding & Guided Product Tour System**: 11 page-specific tutorials with SVG spotlight cutouts, viewport-safe positioning, keyboard navigation, one-time Welcome modal, module-grouped **Help & Learning Center** (sidebar **Learn** button), reusable `?` **ContextualHelp** popovers, and durable per-user/per-page progress stored in `audit_logs` synced with `localStorage`.
- **Verification**: **`22/22`** Knowledge Graph & Onboarding unit tests passing (`TEST_EXIT=0`), `TSC_EXIT=0`, **`21/21`** static pages built cleanly.

### `v2.4.0` — Multi-Page BI Studio, 20 Widget Types, Drill-Down, Pivot Matrix, Custom Groups & Editorial Landing
- **Expanded BI Dashboard Studio to 20 Widget Types**: added `hbar`, `stacked_bar`, `stacked_area`, `donut` (centered total), `funnel`, `gauge`, `treemap` (`<CustomTreemapCell />`), `heatmap`, `waterfall`, `matrix` (`PivotMatrixWidget` with subtotals, grand total, color scale & data bars), upgraded `table` (search, sort, col visibility, pagination, CSV export, data bars), and `text` callout blocks — persisted in `ai_dashboards.spec` JSONB with zero DB migrations.
- **Added `WidgetConfigDrawer`, Templates, Bookmarks & AI Page Editing**: slide-over inspector with live preview, 6 schema-aware BI templates, page search/Rename/Duplicate/Set Default, Undo/Redo, Bookmarks, Fullscreen, **`+ Text Block`**, **`New Dashboard | Edit This Page`** live natural-language editing, Excel (`.xls`) / CSV / JSON / Print export, and server-side plan entitlements (`DATALENS_DEFAULT_PLAN`).
- **Added Interactive Power BI Analytics**: inline **`Y | Q | M | D`** temporal drill-down (Postgres/MySQL/Snowflake), **Relative Date presets**, **Global Filter Sync**, parameterized `numeric_range` & `boolean` filters, and chart-click **cross-filtering**.
- **Added Drag-and-Drop Dashboard Editing & Custom Dashboard Groups**: section/chart reordering, drag-to-resize, Overview edit mode, custom dashboard groups (`/dashboard/custom/*`) with drag-and-drop RBAC member pool, SQL query pinning, and live auto-refresh.
- **Restructured Landing Page & Polished Header/Drawer UI**: editorial sections below the original hero (`ProductWorkbench`, `SemanticLayerSection`, `PrivacyBento`, `OnboardingTimeline`, `FaqSection`, etc.) with honest read-only SQL wording; cleaned `/dashboard` header (no trailing `Sparkles` icon, truncated name) and fixed `WidgetConfigDrawer` z-index so **`Save Changes`** is always visible.
- **Verification**: **`126/126`** unit tests passing across **`41` suites**, **`21/21`** static pages generated cleanly.

### `v2.3.0` — Floating AI Architect, Persistent Sidebar, Navigation Progress, Filter Engine Fix & Department RBAC Board
- **Added Floating Green AI Dashboard Architect**: moved the inline top card on `/dashboard` into a glowing emerald floating launcher (`bottom-6 right-6`) with smooth spring-animated expansion, auto-focused prompt box, `Esc`/backdrop dismiss, active focus badge, and embedded **`Tables & Combinations`** builder.
- **Fixed Dashboard Global Filters (New & Saved Sessions)**: built a depth-0, quote/comment-aware SQL clause scanner (`findTopLevelClauses`) and `extractFromTableAliases()`, added `bindFiltersToWidgets()` after AI generation, resolved 3-part `schema.table.column` refs to real SQL aliases, auto-bound missing `filterColumns` at runtime via `filterSpecs`, preserved `WHERE ... OR ...` precedence, switched `search` filters to case-insensitive `ILIKE` / `LOWER LIKE`, validated filter columns in `add_dashboard_filter`, and added `250ms` typing debounce.
- **Added Persistent Dashboard Shell & Navigation Feedback**: moved `<DashboardLayout>` into shared `src/app/dashboard/layout.tsx` (no sidebar remount, scroll reset, or `"demo-neon-db"` flash; `collapsed` persisted in `localStorage`), added global emerald `NavigationProgress` bar + delayed `"Loading page…"` pill, native `useLinkStatus()` inline sidebar spinners, and instant `loading.tsx` skeletons under `/dashboard` and `/connect`.
- **Added Drag-and-Drop Department RBAC Board**: added `DepartmentRbacBoard.tsx` on `/dashboard/team/[connectionId]` with customizable permissions across Accounting, Finance, Legal, and core departments.
- **Upgraded Onboarding Streaming Pipeline**: replaced polling with SSE streaming routes (`/api/connect/scan-stream`, `/api/connect/generate-stream`), `onboarding-stream.ts` (preserving `formatSafeDatabaseError()` + glossary/metric upserts), `OnboardingProgressCard`, and animated **detail-level hover previews** in Step 3 (`DashboardIntentPanel.tsx`).
- **Verification**: **`115/115`** unit tests passing across **`36` suites** (`22` test files).

### `v2.2.0` — Unified Onboarding UX, Hosted Multi-Table Spreadsheets, Stage RBAC & RAG Hardening
- **Unified Step 2 & Step 3 Onboarding UI**: added the missing Step 3 to the walkthrough rail (`1. Connect → 2. Review & Enrich → 3. Dashboard Intent → 4. Generate`), matched Step 2 (`AiUnderstandingPanel.tsx`) to Step 3's `A–G` horizontal pill tabs + `2/3` editor / `1/3` sticky Live Review Summary layout, and added **live dashboard layout previews** in Step 3.
- **Explained Low-Confidence Interpretations**: added deterministic `explainTableConfidence()` and `explainColumnConfidence()` badges/messages on tables and columns in Step 2 so users immediately see *why* confidence is low.
- **Added Department-Wise Access & Custom Stage-Based RBAC**: synced **Department-Wise RBAC** rules with selected audiences in Step 3 (`DashboardIntentPanel.tsx`), added custom `connection_roles` stages & join keys (`drizzle/0003_rbac_stages_and_join_keys.sql`, `RbacStageBuilder`), and overhauled `/dashboard/team/[connectionId]`.
- **Upgraded Connectors & Live Progress**: scoped `/connect` inputs strictly to the selected source type, added **live scan & generation progress bars** (`/api/connect/progress` + `connect-progress.ts`), and added the **hosted multi-table Excel / CSV connector** with automatic PK/FK inference and strict `ds_*` SQL schema isolation.
- **Hardened `pgvector` RAG Indexing & Error Safety**: fixed `knowledge_embeddings` duplicate-key failures (`unique_knowledge_conn_doc`) by upserting `glossary_terms` / `metrics` in Stage 1 approval, adding `deduplicateKnowledgeDocuments()` (highest-provenance wins + slug collision disambiguation), validating 1024-dim vectors, chunking inserts into `10`-row idempotent `onConflictDoUpdate` batches, and adding `formatSafeDatabaseError()` so giant Drizzle `params:` embedding arrays and credentials never leak to UI error messages.
- **Fixed Settings, Lineage & Visual Studio UX**: handled local demo fallback and stale connection auto-recovery in `/dashboard/settings`, fixed Lineage Explorer connection loading, and refined the Visual SQL Studio AI bar.
- **Added Regression Tests**: added `retrieval-hardening.test.ts` (+7 tests), `excel-csv.test.ts`, and `dashboard-intent.test.ts` RBAC checks (`96 → 111` passing tests, `31 → 36` suites, `19/19` static pages).

### `v2.1.0` — Workspace RBAC, Security Hardening & Table Combination Builder
- **Added Data Focus & Table Combination Builder**: star priority tables, pick preferred columns/features, add custom focus tags, quick-add verified FKs, and compose custom `INNER`/`LEFT`/`RIGHT` joins mapped to preferred chart/table types in both Stage 2 onboarding (`/connect/dashboard-intent/[connectionId]`) and `/dashboard` AI Dashboard Architect.
- **Migrated to Workspace RBAC** (`workspaces` + `workspace_memberships`): additive migration (`drizzle/0003_phase2_workspaces.sql`), idempotent backfill script (`scripts/backfill-workspaces.ts`), `owner | admin | editor | analyst | viewer` roles, server-side `requireWorkspacePermission()` gating on SQL execution & mutations, **owner-only** connection deletion, and re-enabled Team invites on `/dashboard/team/[connectionId]`. Legacy `workspace_members` rows are never auto-converted.
- **Added Workspace-Scoped Caching**: optional `workspaceId` namespace isolation (`dl:v2:w:<ws>:...`) inside the bounded local LRU cache while preserving backwards compatibility with `dl:v1:` keys.
- **Hardened Security & Zero-Row Privacy**: closed unauthenticated `resolveAuthorizedConnection()` fallback, moved 6 legacy raw-URI helpers out of `"use server"` (`src/lib/db/raw-introspection.ts`), moved `NEXT_PUBLIC_FALLBACK_URI` to server-only `FALLBACK_DATABASE_URL`, added SSRF/metadata host blocking (`assertAllowedDirectConnectionHost()`), recursive `assertNoRowLevelData()`, MySQL `#` comment & read-only hardening, Snowflake bind params, and credential redaction.
- **Improved Resilience & Key-Mismatch Handling**: eliminated `/dashboard` demo-fallback race condition, added single transient retry on `auth.api.getSession()`, and kept metadata pages accessible (with a clear **Reconnect** banner) when a connection's credentials were encrypted with a different key.

### `v2.0.0` — Two-Stage Onboarding, Unified SQL Studio & Local Caching
- **Added Stage 1** (`/connect/review/[connectionId]`): editable AI database understanding, domain/rule/ambiguity review, revision history, and explicit user approval before workspace generation.
- **Added Stage 2** (`/connect/dashboard-intent/[connectionId]`): 6-section analytics intent consultation with AI goal interpreter and live blueprint summary feeding the AI Dashboard Architect.
- **Added Unified SQL Studio** (`/dashboard/visual-studio/[connectionId]`): drag-and-drop FK diagram canvas, unclipped `12px` handles, position-aware diamond join edges, Document Outline, AI Diagram Builder, nested `WHERE` groups, SQL-Only Mode, paginated CSV results, inline **Bar/Line/Area Chart** tab, and click-to-open sidebar drawer.
- **Added Per-Connection Settings** (`/dashboard/settings/[connectionId]`): rename/notes, redacted details, Stage 1/2 quick links, and Danger Zone deletion requiring typed `delete my connection`.
- **Added Local Caching**: bounded per-user, per-connection Server LRU (`500` entries, O(1) epoch invalidation) + browser `localStorage` TTL cache (zero external Redis required).
- **Updated Landing Page** across all 8 sections to reflect the full DataLens AI platform.
- **Cleaned Up Redundant Routes**: removed `/test-db`, `/dashboard/compliance`, `/dashboard/query`, `StudioClient.tsx`, and unused `PricingSection.tsx`; redirected legacy `/dashboard/studio` URLs to `/dashboard/visual-studio`.

---

## License

MIT License
