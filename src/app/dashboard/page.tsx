"use client";

import DashboardLayout from "../../components/dashboard/DashboardLayout";
import { AiDashboardWorkspace } from "../../components/dashboard/AiDashboardWorkspace";
import {
  Table2,
  RefreshCw,
  Database,
  Loader2,
  ArrowRight,
  BarChart3,
  GitBranch,
  CodeXml,
  ChevronRight,
  BookOpen,
  MessageSquare,
  FileDown,
  Network,
  Plus,
  LayoutDashboard,
  LayoutGrid,
  Layers,
  Pencil,
} from "lucide-react";
import { useEffect, useState } from "react";
import { authClient } from "@/src/components/landing/auth";
import { getDashboardStats } from "@/src/actions/db";
import { getSidebarCustomDashboardsAction } from "@/src/actions/customDashboards";
import Link from "next/link";
import { Button } from "@/src/components/ui/button";
import { ActionTooltip } from "@/src/components/ui/info-tip";
import { SourceSwitcher } from "../../components/dashboard/SourceSwitcher";
import { motion } from "framer-motion";
import { cn } from "@/src/lib/utils";

const DEMO_ID = "demo-neon-db";

const fadeUp = {
  initial: { opacity: 0, y: 12 },
  animate: { opacity: 1, y: 0 },
};

export default function DashboardOverview() {
  const { data: session, isPending: authLoading } = authClient.useSession();
  const [connections, setConnections] = useState<any[]>([]);
  const [documentedTables, setDocumentedTables] = useState(0);
  const [providerCount, setProviderCount] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [lastConnId, setLastConnId] = useState<string>("");
  const [connReady, setConnReady] = useState(false);
  const [activeTab, setActiveTab] = useState<"dashboard" | "overview">("dashboard");
  const [hasCustomDashboards, setHasCustomDashboards] = useState(false);

  useEffect(() => {
    try {
      const storedId = localStorage.getItem("last_connection_id");
      if (storedId) setLastConnId(storedId);
    } catch {
      // ignore storage errors
    } finally {
      setConnReady(true);
    }

    const handleConnectionChanged = (event: Event) => {
      const custom = event as CustomEvent<string>;
      if (custom.detail) setLastConnId(custom.detail);
    };
    window.addEventListener("datalens:connection-changed", handleConnectionChanged);
    return () => window.removeEventListener("datalens:connection-changed", handleConnectionChanged);
  }, []);

  useEffect(() => {
    async function loadStats() {
      if (authLoading) return;

      if (session?.user?.id) {
        const result = await getDashboardStats(session.user.id);
        if (result.success && result.data) {
          setConnections(result.data.connections);
          setDocumentedTables(result.data.documentedTables);
          setProviderCount(result.data.providerCount);
          const list = result.data.connections;
          let storedId: string | null = null;
          try {
            storedId = localStorage.getItem("last_connection_id");
          } catch {
            storedId = null;
          }
          const validStored = storedId ? list.some((c: any) => c.id === storedId) : false;
          if (!validStored && list.length > 0) {
            const preferred = list.find((c: any) => !c.needsReconnect) ?? list[0];
            setLastConnId(preferred.id);
            try {
              localStorage.setItem("last_connection_id", preferred.id);
            } catch {
              // ignore
            }
          } else if (!storedId && list.length === 0) {
            setLastConnId(DEMO_ID);
          }
        }
      } else {
        setLastConnId((prev) => prev || DEMO_ID);
      }
      setIsLoading(false);
    }
    loadStats();
  }, [session, authLoading]);

  useEffect(() => {
    if (!lastConnId) return;
    let cancelled = false;
    const checkCustom = () => {
      getSidebarCustomDashboardsAction(lastConnId).then((res) => {
        if (!cancelled) setHasCustomDashboards(Boolean(res.hasCustomDashboards));
      });
    };
    checkCustom();
    window.addEventListener("datalens:custom-dashboards-updated", checkCustom);
    return () => {
      cancelled = true;
      window.removeEventListener("datalens:custom-dashboards-updated", checkCustom);
    };
  }, [lastConnId]);

  const handleSelectSource = (newConnId: string) => {
    if (!newConnId) return;
    setLastConnId(newConnId);
    try {
      localStorage.setItem("last_connection_id", newConnId);
    } catch {
      // ignore
    }
    window.dispatchEvent(new CustomEvent("datalens:connection-changed", { detail: newConnId }));
  };

  const activeConnection = connections.find((c) => c.id === lastConnId) ?? null;
  const tablesHref = lastConnId ? `/dashboard/tables/${lastConnId}` : "/dashboard/tables";
  const documentHref = lastConnId ? `/dashboard/tables/${lastConnId}/document` : "/dashboard/tables";
  const firstName = session?.user?.name?.split(" ")[0] || "Explorer";

  const stats = [
    {
      label: "Active sources",
      value: isLoading ? "—" : connections.length,
      icon: Database,
      hint: connections.length > 0 ? "connected" : "none yet",
    },
    {
      label: "AI docs",
      value: isLoading ? "—" : documentedTables,
      icon: BookOpen,
      hint: documentedTables > 0 ? "tables documented" : "sync to generate",
    },
    {
      label: "Providers",
      value: isLoading ? "—" : providerCount,
      icon: Network,
      hint: providerCount > 0 ? "unique types" : "pg, mysql, neo4j…",
    },
    {
      label: "Exports",
      value: "4",
      icon: FileDown,
      hint: "pdf · md · json",
    },
  ];

  const quickActions = [
    {
      title: "Explore Schema",
      desc: "Tables, columns, and AI-generated docs",
      icon: Table2,
      href: tablesHref,
      accent: "group-hover:text-blue-400",
      glow: "group-hover:shadow-blue-500/10",
    },
    {
      title: "Quality Audit",
      desc: "Health scores and structural issues",
      icon: BarChart3,
      href: lastConnId ? `/dashboard/quality/${lastConnId}` : "/dashboard/quality",
      accent: "group-hover:text-amber-400",
      glow: "group-hover:shadow-amber-500/10",
    },
    {
      title: "Data Lineage",
      desc: "ER diagrams and relationship maps",
      icon: GitBranch,
      href: lastConnId ? `/dashboard/lineage/${lastConnId}` : "/dashboard/lineage",
      accent: "group-hover:text-purple-400",
      glow: "group-hover:shadow-purple-500/10",
    },
    {
      title: "Visual SQL Studio",
      desc: "Drag tables, link joins & run SQL",
      icon: CodeXml,
      href: lastConnId ? `/dashboard/visual-studio/${encodeURIComponent(lastConnId)}` : "/dashboard/visual-studio",
      accent: "group-hover:text-emerald-400",
      glow: "group-hover:shadow-emerald-500/10",
    },
    {
      title: "Reference Manual",
      desc: "Fullscreen portal with entity graphs",
      icon: BookOpen,
      href: documentHref,
      accent: "group-hover:text-cyan-400",
      glow: "group-hover:shadow-cyan-500/10",
    },
    {
      title: "AI Chat & Reports",
      desc: "Ask questions, get executive summaries",
      icon: MessageSquare,
      href: lastConnId ? `/dashboard/chat/${lastConnId}` : tablesHref,
      accent: "group-hover:text-violet-400",
      glow: "group-hover:shadow-violet-500/10",
    },
  ];

  return (
    <DashboardLayout>
      {/* Crisp single-row top header (SourceSwitcher stays in persistent sidebar on desktop) */}
      <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-4 pb-5 mb-6 border-b border-border/50">
        <div className="min-w-0 flex-1 space-y-1">
          <h1 className="text-2xl sm:text-[26px] font-bold tracking-tight text-foreground truncate">
            {activeTab === "dashboard"
              ? activeConnection?.name || "Intelligence Dashboard"
              : `Hey, ${firstName}`}
          </h1>
          <p className="text-xs sm:text-[13px] text-muted-foreground leading-snug max-w-2xl">
            {activeTab === "dashboard"
              ? "Auto-derived from your Data Dictionary with live filters and per-chart AI Q&A — zero row exposure."
              : connections.length > 0
                ? `${connections.length} database${connections.length !== 1 ? "s" : ""} connected — explore, audit, and document your schemas.`
                : "Connect a database to start documenting, auditing, and exploring your schema."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {/* Show source switcher in header only on smaller screens (sidebar handles desktop) */}
          <div className="lg:hidden">
            <SourceSwitcher
              variant="header"
              activeId={lastConnId}
              connections={connections}
              onSelect={handleSelectSource}
            />
          </div>

          {/* Segmented Control */}
          {(activeConnection?.isOwner ?? true) && (
            <div data-tour="dashboard-mode-toggle" className="inline-flex items-center rounded-full border border-border/70 bg-card/60 p-0.5">
              <ActionTooltip label="AI-built interactive charts, filters, and prompt builder for the active database">
                <button
                  type="button"
                  onClick={() => setActiveTab("dashboard")}
                  className={cn(
                    "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium whitespace-nowrap transition-all",
                    activeTab === "dashboard"
                      ? "bg-foreground text-background shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  <LayoutDashboard className="w-3.5 h-3.5 shrink-0" />
                  AI Dashboard
                </button>
              </ActionTooltip>
              <ActionTooltip label="Connected sources, workspace metrics, and quick navigation">
                <button
                  type="button"
                  onClick={() => setActiveTab("overview")}
                  className={cn(
                    "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium whitespace-nowrap transition-all",
                    activeTab === "overview"
                      ? "bg-foreground text-background shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  <Layers className="w-3.5 h-3.5 shrink-0" />
                  Workspace
                </button>
              </ActionTooltip>
            </div>
          )}

          {(activeConnection?.isOwner ?? true) && (
            <ActionTooltip
              label={
                hasCustomDashboards
                  ? "Edit your custom dashboard groups, tables, and RBAC members"
                  : "Group tables into custom dashboards (Labs, Inventory, Stock, etc.) with RBAC access"
              }
            >
              <Link
                href={`/dashboard/custom?connectionId=${encodeURIComponent(lastConnId || DEMO_ID)}`}
                data-tour="dashboard-custom-btn"
                className="shrink-0"
              >
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-1.5 rounded-full h-8 px-3.5 text-xs whitespace-nowrap border-primary/35 hover:border-primary/60 hover:bg-primary/10"
                >
                  {hasCustomDashboards ? (
                    <>
                      <Pencil className="w-3.5 h-3.5 text-primary shrink-0" />
                      Edit Custom
                    </>
                  ) : (
                    <>
                      <LayoutGrid className="w-3.5 h-3.5 text-primary shrink-0" />
                      Custom Dashboard
                    </>
                  )}
                </Button>
              </Link>
            </ActionTooltip>
          )}

          {(activeConnection?.isOwner ?? true) && (
            <ActionTooltip label="Attach a new local or cloud SQL database">
              <Link href="/connect" data-tour="dashboard-connect-btn" className="shrink-0">
                <Button size="sm" className="gap-1.5 rounded-full h-8 px-3.5 text-xs whitespace-nowrap">
                  <Plus className="w-3.5 h-3.5 shrink-0" />
                  Connect
                </Button>
              </Link>
            </ActionTooltip>
          )}
        </div>
      </div>

      {activeConnection?.needsReconnect && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-700 dark:text-amber-300">
          <span>
            Connection <strong>{activeConnection.name}</strong> was encrypted with a previous key and cannot be decrypted. Reconnect it once to restore live queries.
          </span>
          <Link href="/connect">
            <Button size="sm" variant="outline" className="h-7 rounded-lg text-xs">
              Reconnect Database
            </Button>
          </Link>
        </div>
      )}

      {activeTab === "dashboard" ? (
        !connReady || !lastConnId || (authLoading && !activeConnection) ? (
          <div className="py-20 flex justify-center">
            <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
          </div>
        ) : activeConnection?.needsReconnect ? null : (
          <div data-tour="dashboard-main">
            <AiDashboardWorkspace
              connectionId={lastConnId}
              connectionName={activeConnection?.name}
            />
          </div>
        )
      ) : (
        <>
          {/* Inline Workspace Stats */}
          <motion.div
            {...fadeUp}
            transition={{ duration: 0.4 }}
            className="relative mb-8 rounded-2xl border border-white/[0.06] overflow-hidden"
          >
            <div className="absolute inset-0 bg-gradient-to-br from-primary/[0.06] via-transparent to-transparent pointer-events-none" />
            <div className="relative px-6 py-6 sm:px-8">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-6 sm:gap-0 sm:divide-x sm:divide-white/[0.06]">
                {stats.map((s) => (
                  <div key={s.label} className="sm:px-6 first:sm:pl-0 last:sm:pr-0">
                    <div className="flex items-center gap-2 mb-1.5">
                      <s.icon className="w-3.5 h-3.5 text-primary/70" />
                      <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                        {s.label}
                      </span>
                    </div>
                    {isLoading && s.value === "—" ? (
                      <Loader2 className="w-5 h-5 animate-spin text-muted-foreground mt-1" />
                    ) : (
                      <p className="text-2xl sm:text-3xl font-bold tabular-nums tracking-tight">{s.value}</p>
                    )}
                    <p className="text-[11px] text-muted-foreground/70 mt-0.5">{s.hint}</p>
                  </div>
                ))}
              </div>
            </div>
          </motion.div>

          <div className="grid lg:grid-cols-5 gap-8 lg:gap-10">
            {/* Quick access */}
            <motion.div
              {...fadeUp}
              transition={{ duration: 0.45, delay: 0.05 }}
              className="lg:col-span-3"
            >
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-sm font-semibold text-foreground">Jump to</h2>
                <span className="text-[11px] text-muted-foreground">{quickActions.length} areas</span>
              </div>

              <div className="rounded-xl border border-white/[0.06] divide-y divide-white/[0.06] overflow-hidden bg-card/30">
                {quickActions.map((action, i) => (
                  <Link key={action.title} href={action.href}>
                    <motion.div
                      initial={{ opacity: 0, x: -8 }}
                      animate={{ opacity: 1, x: 0 }}
                      transition={{ delay: 0.04 * i }}
                      className={`group flex items-center gap-4 px-5 py-4 hover:bg-white/[0.03] transition-all cursor-pointer ${action.glow} hover:shadow-[inset_3px_0_0_0] hover:shadow-primary/60`}
                    >
                      <div className="w-9 h-9 rounded-lg bg-secondary/80 flex items-center justify-center shrink-0 group-hover:bg-secondary transition-colors">
                        <action.icon className={`w-4 h-4 text-muted-foreground transition-colors ${action.accent}`} />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="font-semibold text-sm">{action.title}</p>
                        <p className="text-xs text-muted-foreground truncate">{action.desc}</p>
                      </div>
                      <ArrowRight className="w-4 h-4 text-muted-foreground/40 group-hover:text-primary group-hover:translate-x-0.5 transition-all shrink-0" />
                    </motion.div>
                  </Link>
                ))}
              </div>
            </motion.div>

            {/* Connected sources */}
            <motion.div
              {...fadeUp}
              transition={{ duration: 0.45, delay: 0.1 }}
              className="lg:col-span-2"
            >
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-sm font-semibold text-foreground">Your sources</h2>
                {connections.length > 0 && (
                  <Link href="/dashboard/tables" className="text-[11px] text-primary hover:underline">
                    View all
                  </Link>
                )}
              </div>

              <div className="rounded-xl border border-white/[0.06] bg-card/30 overflow-hidden">
                {isLoading ? (
                  <div className="py-16 flex justify-center">
                    <Loader2 className="animate-spin text-muted-foreground w-5 h-5" />
                  </div>
                ) : connections.length > 0 ? (
                  <div className="divide-y divide-white/[0.06]">
                    {connections.slice(0, 6).map((conn) => (
                      <Link key={conn.id} href={`/dashboard/tables/${conn.id}`}>
                        <div className="group flex items-center gap-3 px-4 py-3.5 hover:bg-white/[0.03] transition-colors">
                          <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
                            <Database className="w-3.5 h-3.5 text-primary" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-medium truncate group-hover:text-primary transition-colors">
                              {conn.name}
                            </p>
                            <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-medium">
                              {conn.provider}
                            </p>
                          </div>
                          <ChevronRight className="w-4 h-4 text-muted-foreground/30 group-hover:text-primary transition-colors" />
                        </div>
                      </Link>
                    ))}
                  </div>
                ) : (
                  <div className="py-12 px-6 text-center">
                    <div className="w-12 h-12 rounded-2xl bg-secondary/60 flex items-center justify-center mx-auto mb-4">
                      <Database className="w-5 h-5 text-muted-foreground" />
                    </div>
                    <p className="text-sm text-muted-foreground mb-1">No databases yet</p>
                    <p className="text-xs text-muted-foreground/60 mb-5">
                      Paste a connection string to get started in under 30 seconds.
                    </p>
                    <Link href="/connect">
                      <Button size="sm" className="rounded-full gap-1.5">
                        <RefreshCw className="w-3.5 h-3.5" />
                        Connect now
                      </Button>
                    </Link>
                  </div>
                )}
              </div>

              {connections.length > 0 && documentedTables === 0 && !isLoading && (
                <p className="mt-4 text-xs text-muted-foreground leading-relaxed px-1">
                  <span className="text-amber-400/90 font-medium">Tip:</span> Open a schema and hit{" "}
                  <span className="font-mono text-[10px] bg-secondary px-1.5 py-0.5 rounded">SYNC AI</span>{" "}
                  to generate documentation and enable chat.
                </p>
              )}
            </motion.div>
          </div>
        </>
      )}
    </DashboardLayout>
  );
}
