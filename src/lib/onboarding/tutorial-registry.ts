import type { TutorialDefinition } from "./types";

/**
 * Central DataLens AI Onboarding & Guided Tour Registry.
 * Every target selector maps to a real, stable `data-tour="..."` attribute in the app.
 */
export const TUTORIAL_REGISTRY: TutorialDefinition[] = [
  {
    id: "welcome-platform",
    pageId: "platform",
    module: "Platform Basics",
    title: "Platform Walkthrough",
    description: "A quick tour of navigation, database switching, and core DataLens modules.",
    estimatedMinutes: 1,
    recommended: true,
    autoStart: false,
    matchesPath: () => false,
    steps: [
      {
        id: "plat-welcome",
        title: "Welcome to DataLens AI",
        description:
          "DataLens helps you understand, document, visualize, and query your databases without exposing raw rows to external AI providers.",
        example: "Start by connecting a database, reviewing what AI understands, and exploring your dashboard.",
        placement: "center",
      },
      {
        id: "plat-sidebar",
        targetSelector: '[data-tour="sidebar-nav"]',
        title: "Workspace Navigation",
        description:
          "Every module is grouped by workflow: Dashboards & SQL Studio, Intelligence (Knowledge Graph, Dictionary, Glossary), Engineering, and Governance.",
        example: "Use the sidebar collapse button anytime to give canvases more horizontal space.",
        placement: "right",
        fallbackToCenter: true,
      },
      {
        id: "plat-switcher",
        targetSelector: '[data-tour="source-switcher"]',
        title: "Active Database Switcher",
        description:
          "Switch between any connected SQL database or the demo workspace. All pages automatically update to the active source.",
        placement: "right",
        fallbackToCenter: true,
      },
      {
        id: "plat-connect",
        targetSelector: '[data-tour="nav-connect-db"]',
        title: "Connect a Data Source",
        description:
          "Attach PostgreSQL, MySQL, Snowflake, a Local Bridge, SQL DDL uploads, or CSV/Excel workbooks in seconds.",
        placement: "right",
        fallbackToCenter: true,
      },
      {
        id: "plat-learn",
        targetSelector: '[data-tour="help-learn-btn"]',
        title: "Help & Learning Center",
        description:
          "Click Learn anytime to replay the current page tutorial, browse all guides, or toggle automatic tutorials.",
        placement: "right",
        fallbackToCenter: true,
      },
    ],
  },
  {
    id: "dashboard",
    pageId: "dashboard",
    module: "Workspace",
    title: "Intelligence Dashboard",
    description: "Explore AI-generated KPIs, interactive charts, custom pages, and workspace stats.",
    estimatedMinutes: 2,
    recommended: true,
    autoStart: true,
    matchesPath: (pathname) => pathname === "/dashboard",
    steps: [
      {
        id: "dash-intro",
        title: "Your Analytics Command Center",
        description:
          "Dashboards are generated directly from your database schema and approved business context — SQL runs server-side with zero row exposure to AI.",
        placement: "center",
      },
      {
        id: "dash-mode",
        targetSelector: '[data-tour="dashboard-mode-toggle"]',
        title: "AI Dashboard vs Workspace Overview",
        description:
          "Switch between live interactive charts & filters and your Workspace Overview showing connected sources, documented tables, and quick links.",
        example: "Use Workspace Overview to check connection health across all your databases.",
        placement: "bottom",
        fallbackToCenter: true,
      },
      {
        id: "dash-custom",
        targetSelector: '[data-tour="dashboard-custom-btn"]',
        title: "Custom Dashboards",
        description:
          "Group specific tables into dedicated dashboards (like Sales, Inventory, or HR) with department-level access control.",
        placement: "bottom",
        fallbackToCenter: true,
      },
      {
        id: "dash-connect",
        targetSelector: '[data-tour="dashboard-connect-btn"]',
        title: "Add New Database",
        description:
          "Connect another cloud or local database anytime without leaving your workspace.",
        placement: "bottom",
        fallbackToCenter: true,
      },
      {
        id: "dash-main",
        targetSelector: '[data-tour="dashboard-main"]',
        title: "Interactive Charts & Filters",
        description:
          "Ask the AI architect to build or modify visualizations, apply global filters, click charts to cross-filter, and export reports to CSV, Excel, or PDF.",
        example: "Try asking: “Show monthly totals broken down by department.”",
        placement: "top",
        fallbackToCenter: true,
      },
      {
        id: "dash-nav",
        targetSelector: '[data-tour="sidebar-nav"]',
        title: "Explore Other Modules",
        description:
          "Jump straight to AI Schema Chat, Visual SQL Studio, Knowledge Graph, Data Dictionary, or Quality Audits from the sidebar.",
        placement: "right",
        fallbackToCenter: true,
      },
    ],
  },
  {
    id: "data-sources",
    pageId: "connect",
    module: "Workspace",
    title: "Data Sources & Connection",
    description: "Connect SQL databases, Local Bridge, DDL uploads, or CSV/Excel workbooks.",
    estimatedMinutes: 2,
    recommended: true,
    autoStart: true,
    matchesPath: (pathname) => pathname === "/connect",
    steps: [
      {
        id: "src-intro",
        title: "Connect Your Data Safely",
        description:
          "Credentials are encrypted with AES-256-GCM at rest. Connecting scans metadata first and lets you review AI understanding before generating dashboards.",
        placement: "center",
      },
      {
        id: "src-mode",
        targetSelector: '[data-tour="connect-mode-toggle"]',
        title: "Create or Join a Connection",
        description:
          "Create a brand-new connection as the owner, or join a teammate's existing connection using a shared secret key.",
        placement: "bottom",
        fallbackToCenter: true,
      },
      {
        id: "src-providers",
        targetSelector: '[data-tour="connect-providers"]',
        title: "Supported Providers",
        description:
          "Choose PostgreSQL, MySQL, Snowflake, or upload multi-sheet CSV/Excel workbooks to automatically infer tables and relationships.",
        example: "Tip: Use Local Bridge inside the form if your database runs privately on localhost.",
        placement: "bottom",
        fallbackToCenter: true,
      },
      {
        id: "src-name",
        targetSelector: '[data-tour="connect-name"]',
        title: "Name & Environment Detection",
        description:
          "Give the connection a recognizable label. DataLens automatically detects local vs cloud hosts and configures SSL defaults.",
        placement: "bottom",
        fallbackToCenter: true,
      },
    ],
  },
  {
    id: "knowledge-graph",
    pageId: "knowledge-graph",
    module: "Intelligence",
    title: "Knowledge Graph Studio",
    description: "Inspect, edit, organize, and globally publish the AI's semantic graph of your database.",
    estimatedMinutes: 3,
    recommended: true,
    autoStart: true,
    matchesPath: (pathname) => pathname.startsWith("/dashboard/knowledge-graph/"),
    steps: [
      {
        id: "kg-intro",
        title: "Inside Your Knowledge Graph",
        description:
          "DataLens maps tables, domains, relationships, metrics, business rules, and glossary terms into an editable graph that powers AI Chat, RAG, and SQL generation.",
        placement: "center",
      },
      {
        id: "kg-canvas",
        targetSelector: '[data-tour="kg-canvas"]',
        title: "Interactive Graph Canvas",
        description:
          "Pan, zoom, drag nodes to organize clusters, and hover any node to highlight its direct neighborhood. Drag between two tables to create a new relationship.",
        placement: "center",
        allowInteract: true,
        fallbackToCenter: true,
      },
      {
        id: "kg-header-search",
        targetSelector: '[data-tour="kg-header"]',
        title: "Search, Switch Views & Filter",
        description:
          "Use Ctrl+K to search tables, columns, or relationships. Switch between Graph, Schema, and Relations views, apply filters, or save custom perspectives.",
        example: "Click the Settings icon to change layout, edge style, or open version history.",
        placement: "bottom",
        fallbackToCenter: true,
      },
      {
        id: "kg-legend",
        targetSelector: '[data-tour="kg-layout-bar"]',
        title: "Relationship Types & Fit",
        description:
          "Solid emerald links are database foreign keys, dashed amber links are inferred, and blue links are custom. Click any edge to read its plain-English meaning.",
        placement: "top",
        fallbackToCenter: true,
      },
      {
        id: "kg-draft",
        targetSelector: '[data-tour="kg-save-draft"]',
        title: "Save Draft Safely",
        description:
          "Draft edits are stored separately from your live production graph so you can experiment freely without affecting teammates or AI chat.",
        placement: "bottom",
        fallbackToCenter: true,
      },
      {
        id: "kg-publish",
        targetSelector: '[data-tour="kg-publish"]',
        title: "Publish Globally",
        description:
          "When ready, Publish validates references, calculates a health score, shows impacted services, and propagates updates across Dictionary, RAG, Chat, and SQL Studio.",
        placement: "bottom",
        fallbackToCenter: true,
      },
      {
        id: "kg-versions",
        targetSelector: '[data-tour="kg-versions"]',
        title: "Version History & Rollback",
        description:
          "Every publish saves an immutable snapshot. Compare any two versions side-by-side or roll back anytime.",
        placement: "bottom",
        fallbackToCenter: true,
      },
    ],
  },
  {
    id: "ai-schema-chat",
    pageId: "chat",
    module: "Workspace",
    title: "AI Schema Chat",
    description: "Ask plain-English questions using metadata, business rules, and safe read-only SQL.",
    estimatedMinutes: 2,
    recommended: true,
    autoStart: true,
    matchesPath: (pathname) => pathname.startsWith("/dashboard/chat/"),
    steps: [
      {
        id: "chat-intro",
        title: "Zero-Row Privacy AI Chat",
        description:
          "Ask questions in plain English. The AI reads only structural metadata, approved definitions, and your Knowledge Graph — never raw database rows.",
        placement: "center",
      },
      {
        id: "chat-schema",
        targetSelector: '[data-tour="chat-schema-panel"]',
        title: "Schema Metadata Inspector",
        description:
          "Expand tables to inspect primary keys, foreign keys, and column types while drafting questions.",
        example: "Check column names or FK paths before asking complex multi-table questions.",
        placement: "right",
        fallbackToCenter: true,
      },
      {
        id: "chat-workspace",
        targetSelector: '[data-tour="chat-workspace"]',
        title: "Ask, Inspect SQL & Run Safely",
        description:
          "Pick a starter prompt or type your own. When the assistant drafts SQL, inspect it and click Run to execute read-only queries server-side directly into your browser.",
        placement: "left",
        fallbackToCenter: true,
      },
    ],
  },
  {
    id: "visual-sql-studio",
    pageId: "visual-studio",
    module: "Workspace",
    title: "Visual SQL Studio",
    description: "Drag tables onto a canvas, link joins visually, or ask AI to build SQL diagrams.",
    estimatedMinutes: 2,
    autoStart: true,
    matchesPath: (pathname) =>
      pathname.startsWith("/dashboard/visual-studio/") || pathname === "/dashboard/visual-studio",
    steps: [
      {
        id: "vs-intro",
        title: "Build Queries Visually or With AI",
        description:
          "Drag database tables onto the canvas, connect columns to create JOINs, inspect generated SQL, and execute safe read-only queries.",
        placement: "center",
      },
      {
        id: "vs-toolbar",
        targetSelector: '[data-tour="vs-toolbar"]',
        title: "Modes, Layout & Execute",
        description:
          "Toggle Visual, SQL Editor, and AI modes, save or reopen queries, auto-arrange the diagram, and run read-only queries with row limits.",
        placement: "bottom",
        fallbackToCenter: true,
      },
      {
        id: "vs-ai-bar",
        targetSelector: '[data-tour="vs-ai-bar"]',
        title: "AI Diagram Builder",
        description:
          "Describe what you want in plain English and let AI place real tables, wire joins, and generate SQL for you to review.",
        example: "Try: “Show top 10 customers by total spending.”",
        placement: "bottom",
        fallbackToCenter: true,
      },
    ],
  },
  {
    id: "data-dictionary",
    pageId: "tables",
    module: "Intelligence",
    title: "Data Dictionary & Tables",
    description: "Browse tables, row counts, column documentation, and sync schema + AI docs.",
    estimatedMinutes: 2,
    autoStart: true,
    matchesPath: (pathname) => /^\/dashboard\/tables\/[^/]+$/.test(pathname),
    steps: [
      {
        id: "tbl-intro",
        title: "Table Catalog & AI Documentation",
        description:
          "Inspect every table and view discovered in your connected database, browse column details, and keep AI documentation synchronized.",
        placement: "center",
      },
      {
        id: "tbl-root",
        targetSelector: '[data-tour="tables-workspace"]',
        title: "Tables, Docs & Sync",
        description:
          "Use Sync to refresh schema metadata and AI descriptions, switch to Documentation for the compiled reference, or click any table to inspect columns and quality.",
        placement: "top",
        fallbackToCenter: true,
      },
    ],
  },
  {
    id: "semantic-intelligence",
    pageId: "intelligence",
    module: "Intelligence",
    title: "Semantic Intelligence",
    description: "Organize business domains, review AI-inferred descriptions, and monitor doc coverage.",
    estimatedMinutes: 2,
    autoStart: true,
    matchesPath: (pathname) => pathname.startsWith("/dashboard/intelligence/"),
    steps: [
      {
        id: "sem-intro",
        title: "Business Meaning Layer",
        description:
          "Group tables into business domains, approve or edit AI descriptions in the Review Queue, and check documentation coverage across your schema.",
        placement: "center",
      },
      {
        id: "sem-root",
        targetSelector: '[data-tour="intelligence-workspace"]',
        title: "Review & Link to Knowledge Graph",
        description:
          "Every approval you make here feeds directly into the Knowledge Graph, AI Schema Chat, and Dashboard Architect.",
        placement: "top",
        fallbackToCenter: true,
      },
    ],
  },
  {
    id: "data-quality",
    pageId: "quality",
    module: "Engineering",
    title: "Data Quality Audit",
    description: "Audit tables for nulls, duplicates, structural risks, and health scores.",
    estimatedMinutes: 1,
    autoStart: true,
    matchesPath: (pathname) => pathname.startsWith("/dashboard/quality/"),
    steps: [
      {
        id: "qual-intro",
        title: "Automated Quality Audits",
        description:
          "Select any table to inspect completeness, uniqueness, key integrity, and overall health score.",
        placement: "center",
      },
      {
        id: "qual-root",
        targetSelector: '[data-tour="quality-workspace"]',
        title: "Select a Table & Run Audit",
        description:
          "Pick a table from the dropdown and run an audit to surface structural issues and recommended fixes.",
        placement: "top",
        fallbackToCenter: true,
      },
    ],
  },
  {
    id: "lineage",
    pageId: "lineage",
    module: "Engineering",
    title: "Data Lineage & ER Map",
    description: "Visualize table- and column-level foreign-key dependencies across your schema.",
    estimatedMinutes: 1,
    autoStart: true,
    matchesPath: (pathname) => pathname.startsWith("/dashboard/lineage/"),
    steps: [
      {
        id: "lin-intro",
        title: "Trace Schema Dependencies",
        description:
          "Inspect how tables and columns connect via foreign keys before making schema changes or writing multi-table joins.",
        placement: "center",
      },
      {
        id: "lin-root",
        targetSelector: '[data-tour="lineage-workspace"]',
        title: "Interactive Lineage Map",
        description:
          "Switch between table-level and column-level views, search entities, and drag nodes to trace upstream and downstream links.",
        placement: "top",
        fallbackToCenter: true,
      },
    ],
  },
  {
    id: "settings",
    pageId: "settings",
    module: "Governance",
    title: "Workspace & Connection Settings",
    description: "Manage profile details, theme preferences, connection metadata, and safe deletion.",
    estimatedMinutes: 1,
    autoStart: true,
    matchesPath: (pathname) => pathname.startsWith("/dashboard/settings/"),
    steps: [
      {
        id: "set-intro",
        title: "Manage Account & Connections",
        description:
          "Update your profile, switch light/dark theme, edit connection descriptions, or safely delete a connection with typed confirmation.",
        placement: "center",
      },
      {
        id: "set-root",
        targetSelector: '[data-tour="settings-workspace"]',
        title: "Connection Controls",
        description:
          "Only the connection owner can delete a connection. All edits update immediately across your workspace.",
        placement: "top",
        fallbackToCenter: true,
      },
    ],
  },
];

export function getTutorialById(id: string): TutorialDefinition | undefined {
  return TUTORIAL_REGISTRY.find((t) => t.id === id);
}

export function resolveTutorialForPathname(pathname: string): TutorialDefinition | undefined {
  return TUTORIAL_REGISTRY.find((t) => t.matchesPath(pathname));
}
