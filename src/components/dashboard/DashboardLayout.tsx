"use client";

import Link, { useLinkStatus } from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutDashboard,
  Table2,
  BarChart3,
  GitBranch,
  MessageSquare,
  Database,
  PanelLeftClose,
  PanelLeftOpen,
  ChevronsUpDown,
  ChevronDown,
  Menu,
  X,
  Plus,
  LogOut,
  ShieldAlert,
  Gamepad2,
  BookOpen,
  FlaskConical,
  Gauge,
  GitCommitHorizontal,
  Layers,
  Loader2,
  Network,
  Pencil,
  Plug,
  Sigma,
  Users,
  Settings,
  Workflow,
  Sparkles,
  HelpCircle,
  Coins,
} from "lucide-react";
import { ThemeToggle } from "../theme-toggle";
import { useState, useEffect, createContext, useContext } from "react";
import { authClient } from "@/src/components/landing/auth";
import { getUserConnections } from "@/src/actions/db";
import {
  getSidebarCustomDashboardsAction,
  type SidebarCustomDashboardItem,
} from "@/src/actions/customDashboards";
import type { SafeConnectionDTO } from "@/src/lib/security/connections";
import {
  getFirstAllowedRoute,
  type SidebarFeatureKey,
} from "@/src/lib/security/rbac";
import { ActionTooltip } from "@/src/components/ui/info-tip";
import { Popover, PopoverContent, PopoverTrigger } from "@/src/components/ui/popover";
import { SourceSwitcher } from "./SourceSwitcher";
import { clearClientCacheScope, getClientCache, setClientCache } from "@/src/lib/cache/client-cache";
import { useOnboarding } from "@/src/components/onboarding/OnboardingProvider";
import { cn } from "@/src/lib/utils";

function NavLinkPendingHint({ compact }: { compact?: boolean }) {
  const { pending } = useLinkStatus();
  return (
    <Loader2
      aria-hidden="true"
      className={cn(
        "shrink-0 animate-spin text-emerald-400 transition-opacity duration-150",
        compact ? "w-3 h-3 absolute right-1 top-1" : "w-3 h-3 ml-auto",
        pending ? "opacity-100" : "opacity-0"
      )}
    />
  );
}

const DEMO_ID = "demo-neon-db";
const CONNECTIONS_CACHE_TTL_MS = 60_000;
const connectionsCache = new Map<string, { data: SafeConnectionDTO[]; fetchedAt: number }>();

const SCOPED_ROUTE_PREFIXES = [
  "/dashboard/tables/",
  "/dashboard/quality/",
  "/dashboard/lineage/",
  "/dashboard/playground/",
  "/dashboard/impact/",
  "/dashboard/studio/",
  "/dashboard/visual-studio/",
  "/dashboard/chat/",
  "/dashboard/knowledge-graph/",
  "/dashboard/intelligence/",
  "/dashboard/glossary/",
  "/dashboard/changes/",
  "/dashboard/integrations/",
  "/dashboard/performance/",
  "/dashboard/metrics/",
  "/dashboard/evaluations/",
  "/dashboard/team/",
  "/dashboard/settings/",
];

function extractConnectionIdFromPath(pathname: string): string | null {
  for (const prefix of SCOPED_ROUTE_PREFIXES) {
    if (pathname.startsWith(prefix)) {
      const rest = pathname.slice(prefix.length);
      const id = rest.split("/")[0];
      if (id) return decodeURIComponent(id);
    }
  }
  return null;
}

function getInitials(name?: string | null, email?: string | null): string {
  const source = name?.trim() || email?.trim() || "U";
  const parts = source.split(/[\s@._-]+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return source.slice(0, 2).toUpperCase();
}

const SIDEBAR_COLLAPSED_STORAGE_KEY = "datalens:sidebar-collapsed";

const InsideDashboardShellContext = createContext<boolean>(false);

const SidebarDrawerContext = createContext<{
  drawerOnly: boolean;
  openDrawer: () => void;
}>({ drawerOnly: false, openDrawer: () => {} });

export function useSidebarDrawer() {
  return useContext(SidebarDrawerContext);
}

const DashboardLayout = ({
  children,
  drawerOnly = false,
  fullWidth = false,
  persistentRoot = false,
}: {
  children: React.ReactNode;
  drawerOnly?: boolean;
  fullWidth?: boolean;
  persistentRoot?: boolean;
}) => {
  const alreadyInsideShell = useContext(InsideDashboardShellContext);
  if (alreadyInsideShell) {
    return <>{children}</>;
  }
  return (
    <DashboardLayoutShell
      drawerOnly={drawerOnly}
      fullWidth={fullWidth}
      persistentRoot={persistentRoot}
    >
      {children}
    </DashboardLayoutShell>
  );
};

const DashboardLayoutShell = ({
  children,
  drawerOnly: propDrawerOnly = false,
  fullWidth: propFullWidth = false,
  persistentRoot = false,
}: {
  children: React.ReactNode;
  drawerOnly?: boolean;
  fullWidth?: boolean;
  persistentRoot?: boolean;
}) => {
  const [collapsed, setCollapsed] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [lastConnId, setLastConnId] = useState<string>(DEMO_ID);
  const [connections, setConnections] = useState<SafeConnectionDTO[]>([]);
  const [customDashboards, setCustomDashboards] = useState<SidebarCustomDashboardItem[]>([]);
  const [hasCustomDashboards, setHasCustomDashboards] = useState(false);
  const [dashboardMenuOpen, setDashboardMenuOpen] = useState(true);
  const pathname = usePathname();
  const router = useRouter();
  const { data: session } = authClient.useSession();
  const { openLearningCenter, completedCount, totalCount } = useOnboarding();

  const isDocumentPortal =
    persistentRoot && /^\/dashboard\/tables\/[^/]+\/document(?:\/|$)/.test(pathname);
  const isVisualStudioCanvas =
    persistentRoot && /^\/dashboard\/visual-studio\/[^/]+/.test(pathname);
  const isKnowledgeGraphCanvas =
    persistentRoot && /^\/dashboard\/knowledge-graph\/[^/]+/.test(pathname);
  const drawerOnly = propDrawerOnly || isVisualStudioCanvas || isKnowledgeGraphCanvas;
  const fullWidth = propFullWidth || isVisualStudioCanvas || isKnowledgeGraphCanvas;

  // Hydrate persisted sidebar collapsed state once on mount
  useEffect(() => {
    try {
      const saved = localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY);
      if (saved === "1") setCollapsed(true);
    } catch {
      // ignore storage errors
    }
  }, []);

  const toggleCollapsed = (next: boolean) => {
    setCollapsed(next);
    try {
      localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, next ? "1" : "0");
    } catch {
      // ignore storage errors
    }
  };

  useEffect(() => {
    setIsMobileMenuOpen(false);
    const urlConnId = extractConnectionIdFromPath(pathname);
    if (urlConnId) {
      setLastConnId(urlConnId);
      try {
        localStorage.setItem("last_connection_id", urlConnId);
      } catch {
        // ignore storage errors
      }
      return;
    }

    try {
      const storedId = localStorage.getItem("last_connection_id");
      if (storedId) setLastConnId(storedId);
    } catch {
      // ignore storage errors
    }
  }, [pathname]);

  useEffect(() => {
    const userId = session?.user?.id;
    if (!userId) {
      setConnections([]);
      return;
    }

    let cancelled = false;
    const load = (force = false) => {
      if (!force) {
        const cached = connectionsCache.get(userId);
        if (cached && Date.now() - cached.fetchedAt < 5_000) {
          setConnections(cached.data);
          return;
        }
        const persisted = getClientCache<SafeConnectionDTO[]>(userId, "connections", "list");
        if (persisted && persisted.length > 0) {
          setConnections(persisted);
        }
      } else {
        clearClientCacheScope(userId, "connections");
      }
      getUserConnections(userId).then((res) => {
        if (cancelled) return;
        if (res.success && res.data) {
          connectionsCache.set(userId, { data: res.data, fetchedAt: Date.now() });
          setClientCache(userId, "connections", "list", res.data, 60);
          setConnections(res.data);
        }
      });
    };

    load(false);
    const onRefresh = () => load(true);
    const onFocus = () => load(true);
    window.addEventListener("datalens:connections-updated", onRefresh);
    window.addEventListener("focus", onFocus);
    return () => {
      cancelled = true;
      window.removeEventListener("datalens:connections-updated", onRefresh);
      window.removeEventListener("focus", onFocus);
    };
  }, [session?.user?.id]);

  useEffect(() => {
    if (!lastConnId) return;
    let cancelled = false;
    const loadCustomDashboards = () => {
      getSidebarCustomDashboardsAction(lastConnId).then((res) => {
        if (cancelled) return;
        setCustomDashboards(res.dashboards ?? []);
        setHasCustomDashboards(Boolean(res.hasCustomDashboards));
      });
    };

    loadCustomDashboards();
    const onCustomRefresh = () => loadCustomDashboards();
    const onConnChanged = (event: Event) => {
      const custom = event as CustomEvent<string>;
      if (custom.detail) {
        getSidebarCustomDashboardsAction(custom.detail).then((res) => {
          if (cancelled) return;
          setCustomDashboards(res.dashboards ?? []);
          setHasCustomDashboards(Boolean(res.hasCustomDashboards));
        });
      }
    };

    window.addEventListener("datalens:custom-dashboards-updated", onCustomRefresh);
    window.addEventListener("datalens:connections-updated", onCustomRefresh);
    window.addEventListener("datalens:connection-changed", onConnChanged);
    return () => {
      cancelled = true;
      window.removeEventListener("datalens:custom-dashboards-updated", onCustomRefresh);
      window.removeEventListener("datalens:connections-updated", onCustomRefresh);
      window.removeEventListener("datalens:connection-changed", onConnChanged);
    };
  }, [lastConnId, pathname, session?.user?.id]);

  const handleSwitchDatabase = (newConnId: string) => {
    if (!newConnId) return;
    setLastConnId(newConnId);
    try {
      localStorage.setItem("last_connection_id", newConnId);
    } catch {
      // ignore
    }

    if (pathname === "/dashboard") {
      window.dispatchEvent(new CustomEvent("datalens:connection-changed", { detail: newConnId }));
      return;
    }

    for (const prefix of SCOPED_ROUTE_PREFIXES) {
      if (pathname.startsWith(prefix)) {
        window.dispatchEvent(new Event("datalens:nav-start"));
        router.push(`${prefix}${encodeURIComponent(newConnId)}`);
        return;
      }
    }
    window.dispatchEvent(new Event("datalens:nav-start"));
    router.push(`/dashboard/tables/${encodeURIComponent(newConnId)}`);
  };

  const handleLogout = async () => {
    await authClient.signOut({
      fetchOptions: {
        onSuccess: () => {
          router.push("/");
        },
      },
    });
  };

  const activeConnection = connections.find((c) => c.id === lastConnId) ?? null;
  const isRbacRestricted = Boolean(
    activeConnection && !activeConnection.isOwner && activeConnection.rbacEnabled
  );
  const allowedFeatureSet = isRbacRestricted
    ? new Set<string>(activeConnection?.allowedFeatures ?? [])
    : null;

  const rawNavGroups: Array<{
    label: string;
    items: Array<{
      featureKey?: SidebarFeatureKey;
      label: string;
      desc: string;
      icon: typeof LayoutDashboard;
      path: string;
      base: string;
      exact?: boolean;
    }>;
  }> = [
    {
      label: "Workspace",
      items: [
        {
          featureKey: "dashboard",
          label: "Dashboard",
          desc: "Auto-built charts, filters, prompt builder, and per-chart Q&A",
          icon: LayoutDashboard,
          path: "/dashboard",
          base: "/dashboard",
          exact: true,
        },
        {
          featureKey: "chat",
          label: "Chat",
          desc: "Ask questions about your schema in Zero-Row Privacy Mode",
          icon: MessageSquare,
          path: `/dashboard/chat/${encodeURIComponent(lastConnId)}`,
          base: "/dashboard/chat",
        },
        {
          featureKey: "studio",
          label: "SQL Studio",
          desc: "Unified Visual SQL, AI diagram builder, SQL editor, results & charts",
          icon: Workflow,
          path: `/dashboard/visual-studio/${encodeURIComponent(lastConnId)}`,
          base: "/dashboard/visual-studio",
        },
      ],
    },
    {
      label: "Intelligence",
      items: [
        {
          featureKey: "intelligence",
          label: "Knowledge Graph",
          desc: "Schema map, definitions & relations",
          icon: Network,
          path: `/dashboard/knowledge-graph/${encodeURIComponent(lastConnId)}`,
          base: "/dashboard/knowledge-graph",
        },
        {
          featureKey: "intelligence",
          label: "Semantics",
          desc: "Business domains, entity classifications, review queue & coverage",
          icon: Layers,
          path: `/dashboard/intelligence/${encodeURIComponent(lastConnId)}`,
          base: "/dashboard/intelligence",
        },
        {
          featureKey: "tables",
          label: "Tables",
          desc: "Tables, columns, indexes, and Data Dictionary",
          icon: Table2,
          path: `/dashboard/tables/${encodeURIComponent(lastConnId)}`,
          base: "/dashboard/tables",
        },
        {
          featureKey: "glossary",
          label: "Glossary",
          desc: "Business terms, synonyms, and definitions",
          icon: BookOpen,
          path: `/dashboard/glossary/${encodeURIComponent(lastConnId)}`,
          base: "/dashboard/glossary",
        },
        {
          featureKey: "metrics",
          label: "Metrics",
          desc: "Reusable Metric Registry, dependencies & impact scan",
          icon: Sigma,
          path: `/dashboard/metrics/${encodeURIComponent(lastConnId)}`,
          base: "/dashboard/metrics",
        },
      ],
    },
    {
      label: "Engineering",
      items: [
        {
          featureKey: "performance",
          label: "Performance",
          desc: "EXPLAIN plan analyzer, bottlenecks & index suggestions",
          icon: Gauge,
          path: `/dashboard/performance/${encodeURIComponent(lastConnId)}`,
          base: "/dashboard/performance",
        },
        {
          featureKey: "lineage",
          label: "Lineage",
          desc: "Entity-relationship diagram and column lineage",
          icon: GitBranch,
          path: `/dashboard/lineage/${encodeURIComponent(lastConnId)}`,
          base: "/dashboard/lineage",
        },
        {
          featureKey: "quality",
          label: "Quality",
          desc: "Deterministic structural health audit",
          icon: BarChart3,
          path: `/dashboard/quality/${encodeURIComponent(lastConnId)}`,
          base: "/dashboard/quality",
        },
        {
          featureKey: "changes",
          label: "Changes",
          desc: "Versioned schema snapshots and structural diffs",
          icon: GitCommitHorizontal,
          path: `/dashboard/changes/${encodeURIComponent(lastConnId)}`,
          base: "/dashboard/changes",
        },
        {
          featureKey: "playground",
          label: "Playground",
          desc: "Simulate schema changes and new links",
          icon: Gamepad2,
          path: `/dashboard/playground/${encodeURIComponent(lastConnId)}`,
          base: "/dashboard/playground",
        },
        {
          featureKey: "impact",
          label: "Impact",
          desc: "Preview downstream blast radius",
          icon: ShieldAlert,
          path: `/dashboard/impact/${encodeURIComponent(lastConnId)}`,
          base: "/dashboard/impact",
        },
      ],
    },
    {
      label: "Governance",
      items: [
        {
          featureKey: "evaluations",
          label: "Evaluations",
          desc: "Real AI evaluation runs & regression history",
          icon: FlaskConical,
          path: `/dashboard/evaluations/${encodeURIComponent(lastConnId)}`,
          base: "/dashboard/evaluations",
        },
        {
          label: "Team",
          desc: "Team members, RBAC permissions, and doc discussions",
          icon: Users,
          path: `/dashboard/team/${encodeURIComponent(lastConnId)}`,
          base: "/dashboard/team",
        },
        {
          featureKey: "integrations",
          label: "MCP",
          desc: "MCP server config, provider status, and privacy policy",
          icon: Plug,
          path: `/dashboard/integrations/${encodeURIComponent(lastConnId)}`,
          base: "/dashboard/integrations",
        },
        {
          label: "Usage & Credits",
          desc: "Credit balance, usage by feature/model, plans & BYOK keys",
          icon: Coins,
          path: "/dashboard/usage",
          base: "/dashboard/usage",
        },
        {
          label: "Settings",
          desc: "User profile, account details, connection settings, and delete connection",
          icon: Settings,
          path: `/dashboard/settings/${encodeURIComponent(lastConnId)}`,
          base: "/dashboard/settings",
        },
      ],
    },
  ];

  const navGroups = allowedFeatureSet
    ? rawNavGroups
        .map((g) => ({
          ...g,
          items: g.items.filter((i) => !i.featureKey || allowedFeatureSet.has(i.featureKey)),
        }))
        .filter((g) => g.items.length > 0)
    : rawNavGroups;

  const currentNavItem = rawNavGroups
    .flatMap((g) => g.items)
    .find((item) =>
      item.exact
        ? pathname === item.base || (item.base === "/dashboard" && pathname.startsWith("/dashboard/custom"))
        : pathname.startsWith(item.base)
    );
  const isRouteBlocked = Boolean(
    allowedFeatureSet &&
      currentNavItem?.featureKey &&
      !allowedFeatureSet.has(currentNavItem.featureKey)
  );
  const fallbackAllowedRoute = activeConnection
    ? getFirstAllowedRoute(activeConnection.id, activeConnection.allowedFeatures)
    : "/dashboard";

  const showLabels = !collapsed || isMobileMenuOpen;
  const userInitials = getInitials(session?.user?.name, session?.user?.email);
  const dbSubtitle = activeConnection
    ? `${activeConnection.provider} · ${activeConnection.environment}`
    : "postgres · demo";

  if (isDocumentPortal) {
    return (
      <InsideDashboardShellContext.Provider value={true}>
        {children}
      </InsideDashboardShellContext.Provider>
    );
  }

  return (
    <InsideDashboardShellContext.Provider value={true}>
    <SidebarDrawerContext.Provider value={{ drawerOnly, openDrawer: () => setIsMobileMenuOpen(true) }}>
      <div className="flex min-h-screen bg-background text-foreground">
        {/* Backdrop */}
        <div
          className={cn(
            "fixed inset-0 z-40 bg-background/60 backdrop-blur-[2px] transition-opacity duration-200",
            drawerOnly ? "" : "lg:hidden",
            isMobileMenuOpen ? "opacity-100" : "opacity-0 pointer-events-none"
          )}
          onClick={() => setIsMobileMenuOpen(false)}
        />

        {/* Compact Rounded Floating Sidebar */}
        <aside
          className={cn(
            "fixed inset-y-2.5 left-2.5 z-50 flex flex-col rounded-2xl border border-border/70 bg-sidebar shadow-[0_4px_24px_-12px_rgba(0,0,0,0.1)] dark:shadow-[0_8px_32px_-12px_rgba(0,0,0,0.5)] transition-[width,transform] duration-200 ease-out shrink-0",
            drawerOnly
              ? isMobileMenuOpen
                ? "translate-x-0 w-[224px]"
                : "-translate-x-[calc(100%+1rem)] w-[224px]"
              : cn(
                  "lg:sticky lg:top-2.5 lg:my-2.5 lg:ml-2.5 lg:h-[calc(100vh-1.25rem)] lg:translate-x-0",
                  isMobileMenuOpen ? "translate-x-0 w-[224px]" : "-translate-x-[calc(100%+1rem)] w-[224px]",
                  collapsed ? "lg:w-[56px]" : "lg:w-[212px]"
                )
          )}
        >
        {/* Brand Row */}
        <div
          className={cn(
            "flex items-center h-12 shrink-0",
            showLabels ? "justify-between px-3" : "justify-center px-2"
          )}
        >
          {showLabels ? (
            <Link href="/" className="flex items-center gap-2 select-none min-w-0">
              <span className="w-6 h-6 rounded-md bg-foreground text-background flex items-center justify-center shrink-0">
                <Database className="w-3.5 h-3.5 stroke-[2]" />
              </span>
              <span className="text-[13.5px] font-semibold tracking-tight text-foreground truncate">
                DataLens
              </span>
            </Link>
          ) : (
            <ActionTooltip side="right" label="Expand sidebar">
              <button
                type="button"
                onClick={() => toggleCollapsed(false)}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary/70 transition-colors"
                aria-label="Expand sidebar"
              >
                <PanelLeftOpen className="w-4 h-4" />
              </button>
            </ActionTooltip>
          )}

          {showLabels && (
            <>
              <ActionTooltip side="right" label="Collapse sidebar">
                <button
                  type="button"
                  onClick={() => toggleCollapsed(true)}
                  className={cn(
                    "w-6 h-6 rounded-md items-center justify-center text-muted-foreground/70 hover:text-foreground hover:bg-secondary/70 transition-colors",
                    drawerOnly ? "hidden" : "hidden lg:flex"
                  )}
                  aria-label="Collapse sidebar"
                >
                  <PanelLeftClose className="w-3.5 h-3.5" />
                </button>
              </ActionTooltip>
              <button
                type="button"
                className={cn(
                  "p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary/70",
                  drawerOnly ? "flex" : "lg:hidden"
                )}
                onClick={() => setIsMobileMenuOpen(false)}
                aria-label="Close navigation menu"
              >
                <X className="w-4 h-4" />
              </button>
            </>
          )}
        </div>

        {/* Compact Database Switcher */}
        {showLabels ? (
          <div className="px-2.5 pb-2.5 shrink-0" data-tour="source-switcher">
            <SourceSwitcher
              variant="sidebar"
              activeId={lastConnId}
              connections={connections}
              onSelect={handleSwitchDatabase}
            />
          </div>
        ) : (
          <div className="px-2 pb-2 flex justify-center shrink-0">
            <SourceSwitcher
              variant="sidebar"
              collapsed
              activeId={lastConnId}
              connections={connections}
              onSelect={handleSwitchDatabase}
            />
          </div>
        )}

        {/* Navigation */}
        <nav
          data-tour="sidebar-nav"
          className={cn(
            "flex-1 py-1 overflow-y-auto overflow-x-hidden no-scrollbar",
            showLabels ? "px-2 space-y-3" : "px-1.5 space-y-1.5"
          )}
        >
          {navGroups.map((group) => (
            <div key={group.label} className={showLabels ? "space-y-0.5" : "space-y-0.5 flex flex-col items-center"}>
              {showLabels ? (
                <p className="px-2.5 pb-0.5 text-[10px] font-medium text-muted-foreground/60 select-none">
                  {group.label}
                </p>
              ) : (
                <div className="w-6 my-1 h-px bg-border/50" />
              )}
              {group.items.map((item) => {
                if (item.featureKey === "dashboard") {
                  const isDashboardGroupActive =
                    pathname === "/dashboard" || pathname.startsWith("/dashboard/custom");
                  const isOwnerUser = activeConnection ? activeConnection.isOwner : true;
                  const showOverviewLink = isOwnerUser || !hasCustomDashboards;
                  const subDotColors = [
                    "bg-emerald-500",
                    "bg-blue-500",
                    "bg-violet-500",
                    "bg-amber-500",
                    "bg-cyan-500",
                    "bg-rose-500",
                  ];

                  if (!showLabels) {
                    return (
                      <Popover key={item.label}>
                        <PopoverTrigger asChild>
                          <button
                            type="button"
                            className={cn(
                              "relative flex items-center justify-center w-9 h-8 rounded-lg transition-colors",
                              isDashboardGroupActive
                                ? "bg-secondary text-foreground font-medium"
                                : "text-muted-foreground hover:text-foreground hover:bg-secondary/50"
                            )}
                            aria-label="Dashboards"
                          >
                            <item.icon className="w-[15px] h-[15px]" />
                            {customDashboards.length > 0 && (
                              <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-primary" />
                            )}
                          </button>
                        </PopoverTrigger>
                        <PopoverContent
                          side="right"
                          align="start"
                          sideOffset={8}
                          className="w-56 p-1.5 rounded-xl border border-border/80 bg-popover/95 backdrop-blur-xl shadow-xl"
                        >
                          <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                            Dashboards
                          </div>
                          <div className="space-y-0.5">
                            {showOverviewLink && (
                              <Link
                                href="/dashboard"
                                className={cn(
                                  "flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs transition-colors",
                                  pathname === "/dashboard"
                                    ? "bg-secondary text-foreground font-medium"
                                    : "text-muted-foreground hover:text-foreground hover:bg-secondary/60"
                                )}
                              >
                                <Sparkles className="w-3.5 h-3.5 text-primary" />
                                <span>Overview</span>
                              </Link>
                            )}
                            {customDashboards.map((cd, cdIdx) => {
                              const href = `/dashboard/custom/${encodeURIComponent(cd.id)}`;
                              const active = pathname === href;
                              return (
                                <Link
                                  key={cd.id}
                                  href={href}
                                  className={cn(
                                    "flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs transition-colors",
                                    active
                                      ? "bg-primary/12 text-foreground font-medium"
                                      : "text-muted-foreground hover:text-foreground hover:bg-secondary/60"
                                  )}
                                >
                                  <span className="flex items-center gap-2 min-w-0">
                                    <span
                                      className={cn(
                                        "w-1.5 h-1.5 rounded-full shrink-0",
                                        subDotColors[cdIdx % subDotColors.length]
                                      )}
                                    />
                                    <span className="truncate">{cd.groupName || cd.title}</span>
                                  </span>
                                  <span className="text-[10px] text-muted-foreground tabular-nums">
                                    {cd.assignedTables.length}
                                  </span>
                                </Link>
                              );
                            })}
                            {isOwnerUser && (
                              <Link
                                href={`/dashboard/custom?connectionId=${encodeURIComponent(lastConnId)}`}
                                className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs text-primary hover:bg-primary/10 transition-colors mt-1 border-t border-border/50 pt-1.5"
                              >
                                {hasCustomDashboards ? (
                                  <>
                                    <Pencil className="w-3.5 h-3.5" />
                                    <span>Edit Custom Dashboard</span>
                                  </>
                                ) : (
                                  <>
                                    <Plus className="w-3.5 h-3.5" />
                                    <span>Create Custom</span>
                                  </>
                                )}
                              </Link>
                            )}
                          </div>
                        </PopoverContent>
                      </Popover>
                    );
                  }

                  return (
                    <div key={item.label} className="space-y-0.5">
                      <button
                        type="button"
                        onClick={() => setDashboardMenuOpen((open) => !open)}
                        aria-expanded={dashboardMenuOpen}
                        className={cn(
                          "w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-[12.5px] transition-all",
                          isDashboardGroupActive || dashboardMenuOpen
                            ? "bg-secondary/85 text-foreground font-medium shadow-2xs"
                            : "text-muted-foreground hover:text-foreground hover:bg-secondary/50"
                        )}
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          <item.icon
                            className={cn(
                              "w-[15px] h-[15px] shrink-0",
                              isDashboardGroupActive ? "text-foreground" : "text-muted-foreground/80"
                            )}
                          />
                          <span className="truncate">{item.label}</span>
                        </span>
                        <span className="flex items-center gap-1.5 shrink-0">
                          {customDashboards.length > 0 && (
                            <span className="px-1.5 py-0.2 rounded-full bg-background/80 border border-border/60 text-[10px] font-medium text-muted-foreground tabular-nums">
                              {customDashboards.length}
                            </span>
                          )}
                          <ChevronDown
                            className={cn(
                              "w-3.5 h-3.5 text-muted-foreground/80 transition-transform duration-200",
                              dashboardMenuOpen && "rotate-180"
                            )}
                          />
                        </span>
                      </button>

                      {dashboardMenuOpen && (
                        <div className="ml-3.5 pl-2.5 border-l border-border/60 space-y-0.5 py-0.5 animate-in fade-in-0 slide-in-from-top-1 duration-150">
                          {showOverviewLink && (
                            <Link
                              href="/dashboard"
                              className={cn(
                                "flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-[12px] transition-colors",
                                pathname === "/dashboard"
                                  ? "bg-primary/12 text-foreground font-medium"
                                  : "text-muted-foreground hover:text-foreground hover:bg-secondary/50"
                              )}
                            >
                              <span className="flex items-center gap-2 min-w-0">
                                <span
                                  className={cn(
                                    "w-1.5 h-1.5 rounded-full shrink-0",
                                    pathname === "/dashboard"
                                      ? "bg-primary"
                                      : "bg-muted-foreground/40"
                                  )}
                                />
                                <span className="truncate">Overview</span>
                              </span>
                            </Link>
                          )}

                          {customDashboards.map((cd, cdIdx) => {
                            const href = `/dashboard/custom/${encodeURIComponent(cd.id)}`;
                            const active = pathname === href;
                            const dotClass = subDotColors[cdIdx % subDotColors.length];
                            return (
                              <Link
                                key={cd.id}
                                href={href}
                                className={cn(
                                  "group flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-[12px] transition-colors",
                                  active
                                    ? "bg-primary/12 text-foreground font-medium"
                                    : "text-muted-foreground hover:text-foreground hover:bg-secondary/50"
                                )}
                              >
                                <span className="flex items-center gap-2 min-w-0">
                                  <span
                                    className={cn(
                                      "w-1.5 h-1.5 rounded-full shrink-0 transition-transform group-hover:scale-125",
                                      dotClass
                                    )}
                                  />
                                  <span className="truncate">{cd.groupName || cd.title}</span>
                                </span>
                                <span className="text-[10px] text-muted-foreground/75 tabular-nums shrink-0">
                                  {cd.assignedTables.length}
                                </span>
                              </Link>
                            );
                          })}

                          {!isOwnerUser && hasCustomDashboards && customDashboards.length === 0 && (
                            <p className="px-2.5 py-1 text-[11px] text-muted-foreground/70">
                              No group assigned
                            </p>
                          )}

                          {isOwnerUser && (
                            <Link
                              href={`/dashboard/custom?connectionId=${encodeURIComponent(lastConnId)}`}
                              className={cn(
                                "flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11.5px] font-medium transition-colors",
                                pathname === "/dashboard/custom"
                                  ? "bg-primary/15 text-primary"
                                  : "text-primary/85 hover:text-primary hover:bg-primary/10"
                              )}
                            >
                              {hasCustomDashboards ? (
                                <>
                                  <Pencil className="w-3 h-3 shrink-0" />
                                  <span className="truncate">Edit Custom Dashboard</span>
                                </>
                              ) : (
                                <>
                                  <Plus className="w-3 h-3 shrink-0" />
                                  <span className="truncate">Create Custom</span>
                                </>
                              )}
                            </Link>
                          )}
                        </div>
                      )}
                    </div>
                  );
                }

                const isActive = item.exact
                  ? pathname === item.base
                  : pathname.startsWith(item.base);

                return (
                  <ActionTooltip key={item.label} label={item.desc} side="right">
                    <Link
                      href={item.path}
                      className={cn(
                        "relative flex items-center gap-2.5 rounded-lg text-[12.5px] transition-colors",
                        showLabels ? "px-2.5 py-1.5" : "justify-center w-9 h-8",
                        isActive
                          ? "bg-secondary text-foreground font-medium"
                          : "text-muted-foreground hover:text-foreground hover:bg-secondary/50"
                      )}
                    >
                      <item.icon
                        className={cn(
                          "w-[15px] h-[15px] shrink-0",
                          isActive ? "text-foreground" : "text-muted-foreground/80"
                        )}
                      />
                      {showLabels && <span className="truncate">{item.label}</span>}
                      <NavLinkPendingHint compact={!showLabels} />
                    </Link>
                  </ActionTooltip>
                );
              })}
            </div>
          ))}
        </nav>

        {/* Bottom Dock */}
        <div className="px-2 py-2 border-t border-border/50 space-y-1.5 shrink-0">
          <ActionTooltip
            side="right"
            label="Replay current page tutorial & browse guides"
          >
            <button
              type="button"
              data-tour="help-learn-btn"
              onClick={openLearningCenter}
              className={cn(
                "flex items-center gap-2 rounded-lg text-[12px] font-medium text-muted-foreground hover:text-foreground hover:bg-secondary/60 transition-colors",
                showLabels ? "px-2.5 h-8 w-full justify-between" : "justify-center w-9 h-8 mx-auto"
              )}
            >
              <span className="flex items-center gap-2">
                <HelpCircle className="w-[15px] h-[15px] shrink-0 text-primary" />
                {showLabels && <span>Learn</span>}
              </span>
              {showLabels && (
                <span className="text-[10px] tabular-nums text-muted-foreground/80">
                  {completedCount}/{totalCount}
                </span>
              )}
            </button>
          </ActionTooltip>

          <ActionTooltip
            side="right"
            label="Connect a local or cloud SQL database"
          >
            <Link
              href="/connect"
              data-tour="nav-connect-db"
              className={cn(
                "flex items-center gap-2 rounded-lg text-[12px] font-medium text-muted-foreground hover:text-foreground hover:bg-secondary/60 transition-colors",
                showLabels ? "px-2.5 h-8 w-full" : "justify-center w-9 h-8 mx-auto"
              )}
            >
              <Plus className="w-[15px] h-[15px] shrink-0" />
              {showLabels && <span>Connect DB</span>}
            </Link>
          </ActionTooltip>

          {showLabels ? (
            <div className="flex items-center gap-2 px-2 py-1 rounded-lg">
              <div className="w-6 h-6 rounded-md bg-secondary border border-border/70 flex items-center justify-center text-[10px] font-semibold text-foreground shrink-0">
                {userInitials}
              </div>
              <span className="flex-1 min-w-0 text-[12px] font-medium text-foreground truncate">
                {session?.user?.name || "Workspace"}
              </span>
              <ThemeToggle />
              <ActionTooltip side="top" label="Sign out">
                <button
                  type="button"
                  onClick={handleLogout}
                  className="p-1 rounded-md text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors"
                  aria-label="Sign out"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              </ActionTooltip>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-1 pt-0.5">
              <ThemeToggle />
              <ActionTooltip side="right" label="Sign out">
                <button
                  type="button"
                  onClick={handleLogout}
                  className="w-9 h-8 rounded-lg flex items-center justify-center text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors"
                  aria-label="Sign out"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              </ActionTooltip>
            </div>
          )}
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0">
        {!drawerOnly && (
          <header className="flex lg:hidden items-center justify-between h-12 mx-2.5 mt-2.5 px-3 rounded-xl border border-border/70 bg-sidebar sticky top-2.5 z-30">
            <Link href="/" className="flex items-center gap-2">
              <span className="w-6 h-6 rounded-md bg-foreground text-background flex items-center justify-center">
                <Database className="w-3.5 h-3.5" />
              </span>
              <span className="font-semibold text-sm tracking-tight">DataLens</span>
            </Link>
            <div className="flex items-center gap-1">
              <ThemeToggle />
              <button
                onClick={() => setIsMobileMenuOpen(true)}
                className="p-1.5 rounded-lg hover:bg-secondary transition-colors"
                aria-label="Open navigation menu"
              >
                <Menu className="w-4 h-4" />
              </button>
            </div>
          </header>
        )}

        <main className="flex-1 overflow-x-hidden">
          <div
            className={cn(
              "mx-auto w-full",
              isKnowledgeGraphCanvas
                ? "p-0 m-0 max-w-none"
                : fullWidth
                  ? "px-3.5 py-3 sm:px-5 sm:py-3.5"
                  : "w-full p-4 sm:p-6 lg:px-7 lg:py-6"
            )}
          >
            {activeConnection?.needsReconnect && pathname !== "/dashboard" && !isRouteBlocked && (
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-700 dark:text-amber-300">
                <span>
                  <strong>{activeConnection.name}</strong> was encrypted with a different key — metadata pages remain available, but reconnect it once to restore live SQL queries.
                </span>
                <Link
                  href="/connect"
                  className="inline-flex h-7 items-center rounded-lg border border-amber-500/40 px-2.5 text-xs font-medium hover:bg-amber-500/15 transition-colors"
                >
                  Reconnect
                </Link>
              </div>
            )}
            {isRouteBlocked ? (
              <div className="max-w-lg mx-auto my-20 rounded-2xl border border-border/70 bg-card/70 p-8 text-center space-y-4">
                <div className="w-11 h-11 rounded-2xl bg-amber-500/10 border border-amber-500/25 flex items-center justify-center mx-auto">
                  <ShieldAlert className="w-5 h-5 text-amber-500" />
                </div>
                <div className="space-y-1.5">
                  <h2 className="text-lg font-semibold tracking-tight">Access Restricted</h2>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    Your current stage (<strong>{activeConnection?.roleName || "Member"}</strong>) on{" "}
                    <strong>{activeConnection?.name}</strong> does not include access to{" "}
                    <strong>{currentNavItem?.label}</strong>. Ask the connection owner to update your stage permissions.
                  </p>
                </div>
                <Link
                  href={fallbackAllowedRoute}
                  className="inline-flex items-center justify-center h-9 px-4 rounded-lg bg-primary text-primary-foreground text-xs font-medium hover:opacity-90 transition-opacity"
                >
                  Go to Allowed Workspace
                </Link>
              </div>
            ) : (
              children
            )}
          </div>
        </main>
      </div>
    </div>
    </SidebarDrawerContext.Provider>
    </InsideDashboardShellContext.Provider>
  );
};

export default DashboardLayout;
