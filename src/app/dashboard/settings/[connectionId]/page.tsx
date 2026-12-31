"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Coins,
  Copy,
  Database,
  LayoutGrid,
  Loader2,
  Lock,
  LogOut,
  Mail,
  Monitor,
  Moon,
  Network,
  Save,
  ShieldCheck,
  Sparkles,
  Sun,
  Trash2,
  User,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import DashboardLayout from "@/src/components/dashboard/DashboardLayout";
import { authClient } from "@/src/components/landing/auth";
import { getUserConnections } from "@/src/actions/db";
import {
  deleteConnectionWithConfirmAction,
  getConnectionSettingsAction,
  getUserProfileSettingsAction,
  updateConnectionSettingsAction,
  updateUserProfileSettingsAction,
  type ConnectionSettingsDTO,
  type UserProfileSettingsDTO,
} from "@/src/actions/connectionSettings";
import { Button } from "@/src/components/ui/button";
import { Input } from "@/src/components/ui/input";
import { Label } from "@/src/components/ui/label";
import { Textarea } from "@/src/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/src/components/ui/dialog";
import { InfoTip } from "@/src/components/ui/info-tip";
import { CreditsBillingPanel } from "@/src/components/settings/CreditsBillingPanel";
import { useNavLoadingHold } from "@/src/hooks/use-nav-loading-hold";
import { cn } from "@/src/lib/utils";

type SettingsTab = "account" | "connection" | "billing";

const DEMO_ID = "demo-neon-db";

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    });
  } catch {
    return "—";
  }
}

export default function ConnectionSettingsPage({
  params,
}: {
  params: Promise<{ connectionId: string }>;
}) {
  const { connectionId } = use(params);
  const decodedId = decodeURIComponent(connectionId);
  const router = useRouter();
  const { data: session } = authClient.useSession();
  const { theme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<ConnectionSettingsDTO | null>(null);

  useNavLoadingHold(loading);

  // User profile & account settings state
  const [profile, setProfile] = useState<UserProfileSettingsDTO | null>(null);
  const [profileName, setProfileName] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);
  const [copiedUserId, setCopiedUserId] = useState(false);

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);

  const [deleteOpen, setDeleteOpen] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [activeTab, setActiveTab] = useState<SettingsTab>("connection");

  useEffect(() => {
    setMounted(true);
    try {
      const q = new URLSearchParams(window.location.search).get("tab");
      if (q === "account" || q === "connection" || q === "billing") {
        setActiveTab(q);
      }
    } catch {
      // ignore
    }
  }, []);

  const switchTab = (next: SettingsTab) => {
    setActiveTab(next);
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", next);
      window.history.replaceState(null, "", url.toString());
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    Promise.all([
      getConnectionSettingsAction(decodedId),
      getUserProfileSettingsAction(),
    ]).then(async ([connRes, userRes]) => {
      if (!active) return;
      if (userRes.success && userRes.data) {
        setProfile(userRes.data);
        setProfileName(userRes.data.name);
      } else if (session?.user) {
        setProfile({
          id: session.user.id,
          name: session.user.name || "",
          email: session.user.email || "",
          emailVerified: Boolean(session.user.emailVerified),
          image: session.user.image ?? null,
          createdAt: null,
        });
        setProfileName(session.user.name || "");
      }

      if (connRes.success && connRes.data) {
        setData(connRes.data);
        setName(connRes.data.name);
        setDescription(connRes.data.description ?? "");
        setLoading(false);
        return;
      }

      // Auto-recover if URL/localStorage pointed to a stale or deleted connection ID
      const effectiveUserId = userRes.data?.id || session?.user?.id;
      if (effectiveUserId) {
        try {
          const listRes = await getUserConnections(effectiveUserId);
          if (active && listRes.success && listRes.data && listRes.data.length > 0) {
            const firstId = listRes.data[0].id;
            if (firstId !== decodedId) {
              try {
                localStorage.setItem("last_connection_id", firstId);
              } catch {
                // ignore
              }
              router.replace(`/dashboard/settings/${encodeURIComponent(firstId)}`);
              return;
            }
          }
        } catch {
          // ignore
        }
      }

      if (active) {
        setError(connRes.error || "Could not load connection settings.");
        setLoading(false);
      }
    });
    return () => {
      active = false;
    };
  }, [decodedId, router, session?.user]);

  const isProfileDirty =
    profile !== null && profileName.trim().length > 0 && profileName.trim() !== profile.name;

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profileName.trim()) return;
    setSavingProfile(true);
    const res = await updateUserProfileSettingsAction({ name: profileName });
    setSavingProfile(false);
    if (!res.success) {
      toast.error(res.error || "Failed to update profile.");
      return;
    }
    setProfile((prev) => (prev ? { ...prev, name: res.name || profileName.trim() } : prev));
    toast.success("Account profile updated.");
  };

  const isDirty =
    data !== null &&
    (name.trim() !== data.name || (description.trim() || "") !== (data.description ?? ""));

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data || data.isDemo) return;
    setSaving(true);
    const res = await updateConnectionSettingsAction(data.id, { name, description });
    setSaving(false);
    if (!res.success) {
      toast.error(res.error || "Failed to update connection.");
      return;
    }
    setData((prev) =>
      prev
        ? {
            ...prev,
            name: name.trim(),
            description: description.trim() || null,
            updatedAt: new Date().toISOString(),
          }
        : prev
    );
    window.dispatchEvent(new CustomEvent("datalens:connections-updated"));
    toast.success("Connection settings saved.");
  };

  const expectedConfirmPhrase = data?.name.trim() || "";
  const confirmMatches =
    Boolean(expectedConfirmPhrase) && confirmText.trim() === expectedConfirmPhrase;

  const handleDelete = async () => {
    if (!data || data.isDemo || !confirmMatches) return;
    setDeleting(true);
    const res = await deleteConnectionWithConfirmAction(data.id, confirmText);
    setDeleting(false);
    if (!res.success) {
      toast.error(res.error || "Failed to delete connection.");
      return;
    }

    try {
      const current = localStorage.getItem("last_connection_id");
      if (current === data.id) {
        localStorage.setItem("last_connection_id", DEMO_ID);
      }
    } catch {
      // ignore storage errors
    }

    setDeleteOpen(false);
    setConfirmText("");
    window.dispatchEvent(new CustomEvent("datalens:connections-updated"));
    toast.success(`Deleted "${data.name}" from DataLens.`);
    router.push("/dashboard");
  };

  return (
    <DashboardLayout>
      <div data-tour="settings-workspace" className="w-full space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
              <InfoTip label="Manage your account profile, workspace appearance, connection metadata, onboarding stages, or permanently delete a connection." />
            </div>
            <p className="text-sm text-muted-foreground mt-0.5">
              {data
                ? `Account profile, workspace preferences, and lifecycle controls for "${data.name}".`
                : "Manage your profile, preferences, and connection lifecycle."}
            </p>
          </div>
          {data && (
            <div className="flex flex-wrap items-center gap-2">
              {data.roleName && (
                <span className="inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/10 px-2.5 py-1 text-[11px] font-semibold text-primary">
                  <ShieldCheck className="w-3 h-3" />
                  Role: {data.roleName}
                </span>
              )}
              <span className="inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-secondary/60 px-2.5 py-1 text-[11px] font-medium uppercase tracking-wide text-foreground">
                <Database className="w-3 h-3 text-primary" />
                {data.provider}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-secondary/60 px-2.5 py-1 text-[11px] font-medium capitalize text-muted-foreground">
                {data.environment}
              </span>
            </div>
          )}
        </div>

        {/* Unified Settings Tabs: Account · Connection · Credits & Billing */}
        <div className="flex flex-wrap items-center gap-1.5 border-b border-border/60 pb-2.5">
          {(
            [
              { id: "account" as const, label: "Account & Profile", icon: User },
              { id: "connection" as const, label: "Connection", icon: Database },
              { id: "billing" as const, label: "Credits & Billing", icon: Coins },
            ]
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => switchTab(t.id)}
              className={cn(
                "inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors",
                activeTab === t.id
                  ? "bg-secondary text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground hover:bg-secondary/50"
              )}
            >
              <t.icon className={cn("w-3.5 h-3.5", activeTab === t.id && "text-primary")} />
              {t.label}
            </button>
          ))}
        </div>

        {/* TAB 3: Credits & Billing */}
        {activeTab === "billing" && <CreditsBillingPanel />}

        {/* TAB 1: User Account & Profile Card */}
        {activeTab === "account" && profile && (
          <div className="rounded-2xl border border-border/70 bg-card/70 p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border/50">
              <div>
                <h2 className="text-sm font-semibold flex items-center gap-1.5">
                  <User className="w-4 h-4 text-primary" />
                  Account &amp; Profile
                </h2>
                <p className="text-xs text-muted-foreground">
                  Personal identity details used across RBAC member stages, audit logs, and comments.
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 gap-1.5 text-xs rounded-lg"
                onClick={async () => {
                  await authClient.signOut();
                  router.push("/");
                }}
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </Button>
            </div>

            <form onSubmit={handleSaveProfile} className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="profile-name" className="text-xs">
                  Full Name
                </Label>
                <div className="flex gap-2">
                  <Input
                    id="profile-name"
                    value={profileName}
                    onChange={(e) => setProfileName(e.target.value)}
                    disabled={savingProfile}
                    maxLength={80}
                    placeholder="Your display name"
                  />
                  <Button
                    type="submit"
                    size="sm"
                    disabled={!isProfileDirty || savingProfile}
                    className="gap-1.5 shrink-0"
                  >
                    {savingProfile ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Save className="w-3.5 h-3.5" />
                    )}
                    Save
                  </Button>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs">Email Address</Label>
                <div className="h-9 px-3 rounded-md border border-border/70 bg-secondary/30 flex items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-mono truncate">
                    <Mail className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                    {profile.email}
                  </span>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0 ${
                      profile.emailVerified
                        ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                        : "bg-secondary text-muted-foreground"
                    }`}
                  >
                    {profile.emailVerified ? "Verified" : "Standard"}
                  </span>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs">User ID</Label>
                <div className="h-9 px-3 rounded-md border border-border/70 bg-secondary/30 flex items-center justify-between gap-2 text-xs">
                  <span className="font-mono text-[11px] truncate text-muted-foreground">
                    {profile.id}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(profile.id);
                      setCopiedUserId(true);
                      setTimeout(() => setCopiedUserId(false), 1800);
                    }}
                    className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline shrink-0"
                  >
                    <Copy className="w-3 h-3" />
                    {copiedUserId ? "Copied" : "Copy"}
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs">Appearance Theme</Label>
                <div className="grid grid-cols-3 gap-1.5 h-9">
                  {[
                    { id: "light", label: "Light", icon: Sun },
                    { id: "dark", label: "Dark", icon: Moon },
                    { id: "system", label: "System", icon: Monitor },
                  ].map((opt) => {
                    const Icon = opt.icon;
                    const active = mounted && theme === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setTheme(opt.id)}
                        className={`inline-flex items-center justify-center gap-1.5 rounded-md border text-xs font-medium transition-colors ${
                          active
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-border/70 bg-background hover:bg-secondary/50 text-muted-foreground"
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </form>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border/50 text-[11px] text-muted-foreground">
              <span>Account created: {formatDate(profile.createdAt)}</span>
              <span>Zero-Row Privacy Mode: Always enforced for LLM &amp; RAG queries</span>
            </div>
          </div>
        )}

        {activeTab === "connection" && (loading ? (
          <div className="py-24 flex flex-col items-center justify-center gap-2.5 text-xs text-muted-foreground">
            <Loader2 className="w-5 h-5 animate-spin text-primary" />
            <span>Loading connection settings…</span>
          </div>
        ) : error || !data ? (
          <div className="rounded-xl border border-border/70 bg-card/70 p-6 text-sm space-y-3">
            <p className="font-medium text-foreground">{error || "No active connection selected."}</p>
            <p className="text-xs text-muted-foreground">
              The selected connection may have been removed or belongs to another workspace. Switch sources from the sidebar or connect a new data source.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => router.push("/connect")}>
                Connect a Data Source
              </Button>
              <Button variant="outline" size="sm" onClick={() => router.push("/dashboard")}>
                Return to Dashboard
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-5">
            {/* General Settings Card */}
            <form
              onSubmit={handleSave}
              className="rounded-2xl border border-border/70 bg-card/70 p-6 space-y-4"
            >
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-border/50">
                <div>
                  <h2 className="text-sm font-semibold">General</h2>
                  <p className="text-xs text-muted-foreground">
                    Display name and workspace notes used across DataLens.
                  </p>
                </div>
                {data.isDemo && (
                  <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground rounded-md bg-secondary px-2 py-1">
                    <Lock className="w-3 h-3" /> Read-only Demo
                  </span>
                )}
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="conn-name" className="text-xs">
                    Connection Name
                  </Label>
                  <Input
                    id="conn-name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    disabled={data.isDemo || saving}
                    maxLength={100}
                    placeholder="e.g. Production Analytics DB"
                    className="max-w-md"
                  />
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="conn-desc" className="text-xs">
                    Description
                  </Label>
                  <Textarea
                    id="conn-desc"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    disabled={data.isDemo || saving}
                    maxLength={500}
                    rows={3}
                    placeholder="Optional context about what this database stores or who owns it…"
                    className="resize-none"
                  />
                </div>
              </div>

              {!data.isDemo && (
                <div className="flex items-center justify-end pt-1">
                  <Button
                    type="submit"
                    size="sm"
                    disabled={!isDirty || !name.trim() || saving}
                    className="gap-1.5 rounded-lg"
                  >
                    {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                    Save Changes
                  </Button>
                </div>
              )}
            </form>

            {/* Connection Details Card */}
            <div className="rounded-2xl border border-border/70 bg-card/70 p-6 space-y-4">
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-border/50">
                <div>
                  <h2 className="text-sm font-semibold">Connection Details</h2>
                  <p className="text-xs text-muted-foreground">
                    Credentials stay encrypted at rest with AES-256-GCM and are never sent to the browser.
                  </p>
                </div>
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-primary">
                  <ShieldCheck className="w-3.5 h-3.5" /> Zero-Row Privacy
                </span>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 text-xs">
                <div className="rounded-xl border border-border/60 bg-secondary/30 p-3 space-y-1">
                  <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Redacted Endpoint</p>
                  <p className="font-mono text-[11.5px] break-all text-foreground">{data.redactedUri}</p>
                </div>
                <div className="rounded-xl border border-border/60 bg-secondary/30 p-3 space-y-1">
                  <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Connection ID</p>
                  <p className="font-mono text-[11.5px] break-all text-foreground">{data.id}</p>
                </div>
                <div className="rounded-xl border border-border/60 bg-secondary/30 p-3 space-y-1">
                  <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Neo4j Graph</p>
                  <p className="font-medium text-foreground">
                    {data.hasCustomNeo4j ? "Custom Neo4j instance" : "Auto-isolated graph"}
                  </p>
                </div>
                <div className="rounded-xl border border-border/60 bg-secondary/30 p-3 space-y-1">
                  <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Schema Version</p>
                  <p className="font-medium text-foreground">
                    {data.latestScanVersion > 0 ? `v${data.latestScanVersion}` : "Not scanned yet"}
                    {data.lastScannedAt ? ` · ${formatDate(data.lastScannedAt)}` : ""}
                  </p>
                </div>
              </div>

              {!data.isDemo && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
                  {[
                    { label: "Tables", value: data.counts.tables },
                    { label: "Dashboards", value: data.counts.dashboards },
                    { label: "Metrics", value: data.counts.metrics },
                    { label: "Saved Queries", value: data.counts.savedQueries },
                  ].map((stat) => (
                    <div
                      key={stat.label}
                      className="rounded-xl border border-border/50 bg-background/50 px-3 py-2.5 text-center"
                    >
                      <p className="text-lg font-semibold tabular-nums">{stat.value}</p>
                      <p className="text-[11px] text-muted-foreground">{stat.label}</p>
                    </div>
                  ))}
                </div>
              )}

              {!data.isDemo && (
                <div className="flex flex-wrap gap-2 pt-2 border-t border-border/50">
                  <Link
                    href={`/dashboard/knowledge-graph/${encodeURIComponent(data.id)}`}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/20 px-3 py-1.5 text-xs font-medium text-emerald-400 transition-colors"
                  >
                    <Network className="w-3.5 h-3.5" />
                    Knowledge Graph
                    <ArrowRight className="w-3 h-3" />
                  </Link>
                  <Link
                    href={`/connect/review/${encodeURIComponent(data.id)}`}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border/70 bg-secondary/50 hover:bg-secondary px-3 py-1.5 text-xs font-medium transition-colors"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-primary" />
                    Stage 1: AI Understanding
                    {data.understandingStatus === "approved" && (
                      <Check className="w-3 h-3 text-primary" />
                    )}
                    <ArrowRight className="w-3 h-3 text-muted-foreground" />
                  </Link>
                  <Link
                    href={`/connect/dashboard-intent/${encodeURIComponent(data.id)}`}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border/70 bg-secondary/50 hover:bg-secondary px-3 py-1.5 text-xs font-medium transition-colors"
                  >
                    <LayoutGrid className="w-3.5 h-3.5 text-primary" />
                    Stage 2: Dashboard Config
                    <ArrowRight className="w-3 h-3 text-muted-foreground" />
                  </Link>
                  <Link
                    href={`/dashboard/team/${encodeURIComponent(data.id)}`}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border/70 bg-secondary/50 hover:bg-secondary px-3 py-1.5 text-xs font-medium transition-colors"
                  >
                    <Users className="w-3.5 h-3.5 text-primary" />
                    Team, RBAC &amp; Secret Key
                    <ArrowRight className="w-3 h-3 text-muted-foreground" />
                  </Link>
                </div>
              )}

              <div className="flex flex-wrap gap-x-6 gap-y-1 text-[11px] text-muted-foreground pt-1">
                <span>Created: {formatDate(data.createdAt)}</span>
                <span>Last updated: {formatDate(data.updatedAt)}</span>
              </div>
            </div>

            {/* Danger Zone */}
            <div className="rounded-2xl border border-destructive/35 bg-destructive/[0.04] p-6 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1 max-w-xl">
                  <div className="flex items-center gap-2 text-destructive">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <h2 className="text-sm font-semibold">Danger Zone</h2>
                  </div>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    Permanently delete <strong className="text-foreground">{data.name}</strong> and all
                    DataLens artifacts associated with it (Data Dictionary, Stage 1 understanding, Stage 2
                    dashboard preferences, AI dashboards, RAG embeddings, saved queries, metrics, RBAC stages, and team
                    settings). For external SQL databases, your source database is{" "}
                    <strong className="text-foreground">never</strong> dropped.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  disabled={data.isDemo || !data.isOwner}
                  onClick={() => {
                    setConfirmText("");
                    setDeleteOpen(true);
                  }}
                  className="gap-1.5 rounded-lg shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete Connection
                </Button>
              </div>
              {data.isDemo && (
                <p className="text-[11px] text-muted-foreground">
                  The built-in demo database cannot be deleted.
                </p>
              )}
              {!data.isDemo && !data.isOwner && (
                <p className="text-[11px] text-muted-foreground">
                  Only the connection owner can delete this connection.
                </p>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* GitHub-Style Confirmation Dialog */}
      <Dialog
        open={deleteOpen}
        onOpenChange={(open) => {
          if (deleting) return;
          setDeleteOpen(open);
          if (!open) setConfirmText("");
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <AlertTriangle className="w-4 h-4" />
              Delete Connection
            </DialogTitle>
            <DialogDescription className="text-xs leading-relaxed pt-1">
              This action <strong>cannot</strong> be undone. This will permanently delete{" "}
              <strong className="text-foreground">{data?.name}</strong> and remove all associated DataLens
              metadata, dictionaries, AI dashboards, embeddings, metrics, RBAC stages, and saved queries.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2 py-2">
            <Label htmlFor="delete-confirm-input" className="text-xs text-muted-foreground">
              To confirm, type{" "}
              <span className="font-mono font-semibold text-foreground select-all">
                {expectedConfirmPhrase}
              </span>{" "}
              in the box below:
            </Label>
            <Input
              id="delete-confirm-input"
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder={expectedConfirmPhrase}
              autoComplete="off"
              spellCheck={false}
              disabled={deleting}
              onKeyDown={(e) => {
                if (e.key === "Enter" && confirmMatches && !deleting) {
                  e.preventDefault();
                  handleDelete();
                }
              }}
            />
          </div>

          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={deleting}
              onClick={() => {
                setDeleteOpen(false);
                setConfirmText("");
              }}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={!confirmMatches || deleting}
              onClick={handleDelete}
              className="gap-1.5"
            >
              {deleting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Deleting…
                </>
              ) : (
                <>
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete Connection
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </DashboardLayout>
  );
}
