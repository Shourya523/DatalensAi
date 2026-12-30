"use client";

import { use, useEffect, useState } from "react";
import DashboardLayout from "@/src/components/dashboard/DashboardLayout";
import { getIntegrationsStatusAction } from "@/src/actions/intelligence";
import { Button } from "@/src/components/ui/button";
import { InfoTip } from "@/src/components/ui/info-tip";
import { useNavLoadingHold } from "@/src/hooks/use-nav-loading-hold";
import {
  Check,
  CheckCircle2,
  Copy,
  Loader2,
  Plug,
  ShieldCheck,
  XCircle,
} from "lucide-react";

const MCP_TOOLS = [
  { name: "datalens_connect", desc: "Connect and save a PostgreSQL or MySQL URI locally in ~/.datalens" },
  { name: "datalens_connection_status", desc: "Inspect the active connection and list all saved connections" },
  { name: "datalens_get_schema", desc: "Scan all non-system schemas for tables, columns, keys, and row counts" },
  { name: "datalens_get_table_details", desc: "Inspect columns, types, and PK/FK constraints for any schema.table" },
  { name: "datalens_get_relationships", desc: "Retrieve foreign-key dependency edges across schemas" },
  { name: "datalens_run_query", desc: "Execute read-only SELECT / WITH / EXPLAIN queries on PostgreSQL or MySQL" },
  { name: "datalens_get_table_quality", desc: "Compute completeness, uniqueness, and numeric averages for a table" },
  { name: "datalens_get_data_quality", desc: "Check orphan records, duplicate PKs, null violations, and health score" },
  { name: "datalens_get_structural_analysis", desc: "Identify isolated tables, join depth, and hub tables" },
  { name: "datalens_get_dashboard_metrics", desc: "Summarize table count, relationships, and schema complexity" },
  { name: "datalens_generate_documentation", desc: "Generate rich AI Markdown documentation for tables & relationships" },
  { name: "datalens_get_documentation", desc: "Read stored Markdown documentation for one or all tables" },
  { name: "datalens_chat_with_schema", desc: "Ask natural-language questions about your schema and docs" },
  { name: "datalens_ask_ai_query", desc: "Convert plain English into read-only SQL with LIMIT 100" },
  { name: "datalens_analyze_query", desc: "Analyze SQL join depth, relationships, and performance impact" },
  { name: "datalens_import_excel_csv", desc: "Auto-convert Excel (.xlsx) to CSV, infer SQL DDL, and import rows into DB" },
];

const MCP_CONFIG_SNIPPET = `{
  "mcpServers": {
    "datalens": {
      "command": "node",
      "args": ["vscode-extension/mcp-server/dist/index.js"],
      "env": {
        "DATALENS_DATABASE_URL": "postgresql://USER:PASSWORD@HOST:5432/DATABASE"
      }
    }
  }
}`;

export default function IntegrationsPage({
  params,
}: {
  params: Promise<{ connectionId: string }>;
}) {
  const { connectionId } = use(params);
  const decodedId = decodeURIComponent(connectionId);

  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);

  useNavLoadingHold(loading);
  const [status, setStatus] = useState<Awaited<ReturnType<typeof getIntegrationsStatusAction>>["data"]>(undefined);

  useEffect(() => {
    getIntegrationsStatusAction(decodedId).then((res) => {
      if (res.success) setStatus(res.data);
      setLoading(false);
    });
  }, [decodedId]);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(MCP_CONFIG_SNIPPET);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">MCP &amp; Integrations</h1>
            <InfoTip label="Model Context Protocol (MCP) lets Cursor, VS Code, or Claude Desktop inspect your database schema, run read-only SQL, generate docs, and import Excel/CSV directly." />
          </div>
          <p className="text-sm text-muted-foreground mt-0.5">
            Live provider status, Zero-Row Privacy boundaries, and Cursor / VS Code MCP setup. Zero credentials are ever exposed here.
          </p>
        </div>

        {loading ? (
          <div className="py-20 flex justify-center">
            <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <>
            {/* Provider Health */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {(status?.providers ?? []).map((p) => (
                <div
                  key={p.name}
                  className="rounded-xl border border-border/70 bg-card/60 p-4 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold">{p.name}</span>
                    {p.configured ? (
                      <span className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                        <CheckCircle2 className="w-3 h-3" /> Configured
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-md bg-secondary text-muted-foreground">
                        <XCircle className="w-3 h-3" /> Missing Env
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">{p.purpose}</p>
                  <p className="text-[11px] font-mono text-foreground/75">{p.notes}</p>
                </div>
              ))}
            </div>

            {/* MCP Setup Snippet */}
            <div className="rounded-xl border border-border/70 bg-card/60 p-5 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Plug className="w-4 h-4 text-muted-foreground" />
                  <h2 className="text-sm font-semibold">Cursor / VS Code MCP Configuration</h2>
                </div>
                <Button variant="outline" size="sm" onClick={handleCopy} className="h-8 gap-1.5 rounded-lg text-xs">
                  {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                  {copied ? "Copied" : "Copy JSON"}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                Build once with <code className="font-mono text-[11px] bg-secondary px-1.5 py-0.5 rounded">cd vscode-extension/mcp-server &amp;&amp; npm install &amp;&amp; npm run build</code>, then add this to <code className="font-mono text-[11px] bg-secondary px-1.5 py-0.5 rounded">.cursor/mcp.json</code> (replace placeholders locally).
              </p>
              <pre className="rounded-lg border border-border/60 bg-background/80 p-3.5 text-[11px] font-mono overflow-x-auto leading-relaxed">
                {MCP_CONFIG_SNIPPET}
              </pre>
            </div>

            {/* MCP Tool Catalog */}
            <div className="rounded-xl border border-border/70 bg-card/60 overflow-hidden">
              <div className="px-4 py-3 border-b border-border/60 flex items-center justify-between">
                <h2 className="text-sm font-semibold">MCP Tool Surface</h2>
                <span className="text-[11px] text-muted-foreground tabular-nums">
                  {MCP_TOOLS.length} tools
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:gap-px md:bg-border/40">
                {MCP_TOOLS.map((t) => (
                  <div key={t.name} className="bg-card px-4 py-3 space-y-0.5">
                    <p className="text-xs font-mono font-semibold text-foreground">{t.name}</p>
                    <p className="text-[11px] text-muted-foreground">{t.desc}</p>
                  </div>
                ))}
              </div>
            </div>

            {/* Zero-Row Privacy Disclosure Policy */}
            {status?.privacyPolicy && (
              <div className="rounded-xl border border-border/70 bg-card/60 p-5 space-y-3">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-500" />
                  <h2 className="text-sm font-semibold">External Provider Privacy Boundary</h2>
                </div>
                <p className="text-xs text-muted-foreground">
                  Enforced server-side by <code className="font-mono text-[11px] bg-secondary px-1 py-0.5 rounded">assertNoRowLevelData()</code>. Uses deterministic small-group suppression (not formal differential privacy).
                </p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  {Object.entries(status.privacyPolicy).map(([provider, rules]) => (
                    <div key={provider} className="rounded-lg border border-border/60 bg-background/60 p-3 space-y-2">
                      <p className="font-semibold uppercase text-[11px] tracking-wider">{provider}</p>
                      <div className="space-y-1">
                        <p className="text-[10px] font-medium text-emerald-600 dark:text-emerald-400">Permitted</p>
                        <ul className="list-disc list-inside text-[11px] text-muted-foreground space-y-0.5">
                          {rules.permitted.map((item, i) => (
                            <li key={i}>{item}</li>
                          ))}
                        </ul>
                      </div>
                      <div className="space-y-1">
                        <p className="text-[10px] font-medium text-rose-600 dark:text-rose-400">Prohibited</p>
                        <ul className="list-disc list-inside text-[11px] text-muted-foreground space-y-0.5">
                          {rules.prohibited.map((item, i) => (
                            <li key={i}>{item}</li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </DashboardLayout>
  );
}
