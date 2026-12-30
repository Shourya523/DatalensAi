"use client";

import { use, useCallback, useEffect, useMemo, useRef, useState } from "react";
import DashboardLayout from "@/src/components/dashboard/DashboardLayout";
import {
  addDocCommentAction,
  getWorkspaceCollaborationAction,
  toggleDocCommentResolvedAction,
} from "@/src/actions/enterprise";
import {
  assignMemberDepartmentAction,
  assignMemberToStageAction,
  createDepartmentAction,
  deleteDepartmentAction,
  getRbacConfigAction,
  regenerateJoinSecretAction,
  removeRbacMemberAction,
  saveRbacStagesAction,
  updateDepartmentPermissionsAction,
  type ConnectionRoleDTO,
  type RbacStageInput,
} from "@/src/actions/rbac";
import { DEFAULT_RBAC_STAGES } from "@/src/lib/security/rbac";
import { DepartmentRbacBoard } from "@/src/components/dashboard/DepartmentRbacBoard";
import { RbacStageBuilder } from "@/src/components/dashboard/RbacStageBuilder";
import { CustomDashboardRbacManager } from "@/src/components/dashboard/CustomDashboardRbacManager";
import {
  addWorkspaceMemberToPoolAction,
  deleteCustomDashboardAction,
  getCustomDashboardRbacMatrixAction,
  updateCustomDashboardMembersAction,
  type CustomDashboardGroupMatrixItem,
  type CustomDashboardMemberSummary,
} from "@/src/actions/customDashboards";
import { authClient } from "@/src/components/landing/auth";
import { Button } from "@/src/components/ui/button";
import { Input } from "@/src/components/ui/input";
import { InfoTip } from "@/src/components/ui/info-tip";
import { useNavLoadingHold } from "@/src/hooks/use-nav-loading-hold";
import { cn } from "@/src/lib/utils";
import { toast } from "sonner";
import {
  Activity,
  Building2,
  Check,
  ChevronDown,
  Copy,
  Crown,
  KeyRound,
  Layers,
  LayoutGrid,
  Loader2,
  Lock,
  MessageSquare,
  RefreshCw,
  Save,
  Send,
  Shield,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
} from "lucide-react";

type TeamTab = "all_members" | "departments" | "rbac" | "custom_dashboards" | "comments" | "audit";

function getInitials(name?: string | null, email?: string | null): string {
  const src = (name || email || "U").trim();
  const parts = src.split(/[\s@._-]+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return src.slice(0, 2).toUpperCase();
}

function StageDesignationDropdown({
  stages,
  valueRoleId,
  currentLabel,
  disabled,
  onSelect,
}: {
  stages: ConnectionRoleDTO[];
  valueRoleId: string | null;
  currentLabel: string;
  disabled?: boolean;
  onSelect: (stageId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [open]);

  const activeStage = stages.find((s) => s.id === valueRoleId) ?? stages.find((s) => s.name === currentLabel);
  const displayLabel = activeStage?.name ?? currentLabel ?? "Select Stage";

  if (stages.length === 0) {
    return (
      <span className="inline-flex h-8 items-center rounded-lg border border-border/70 bg-secondary/40 px-2.5 text-xs text-muted-foreground">
        Save RBAC stages first
      </span>
    );
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        className={cn(
          "inline-flex items-center justify-between gap-2 h-8 min-w-[148px] px-3 rounded-lg border text-xs font-medium transition-all",
          "border-border/80 bg-background hover:bg-secondary/60 text-foreground shadow-xs",
          open && "border-primary/50 ring-2 ring-primary/15",
          disabled && "opacity-60 cursor-not-allowed"
        )}
      >
        <span className="inline-flex items-center gap-1.5 truncate">
          <span className="w-1.5 h-1.5 rounded-full bg-primary shrink-0" />
          <span className="truncate">{displayLabel}</span>
        </span>
        <ChevronDown className={cn("w-3.5 h-3.5 text-muted-foreground transition-transform shrink-0", open && "rotate-180")} />
      </button>

      {open && (
        <div className="absolute right-0 mt-1.5 w-56 rounded-xl border border-border bg-popover p-1 shadow-xl z-50 animate-in fade-in-0 zoom-in-95 duration-100">
          <div className="px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground border-b border-border/50 mb-1">
            Assign Designation
          </div>
          {stages.map((st) => {
            const isSelected = st.id === activeStage?.id;
            return (
              <button
                key={st.id}
                type="button"
                onClick={() => {
                  setOpen(false);
                  if (st.id !== valueRoleId) {
                    onSelect(st.id);
                  }
                }}
                className={cn(
                  "w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left text-xs transition-colors",
                  isSelected
                    ? "bg-primary/12 text-foreground font-semibold"
                    : "text-foreground/90 hover:bg-secondary/70"
                )}
              >
                <div className="min-w-0">
                  <p className="truncate">{st.name}</p>
                  <p className="text-[10px] text-muted-foreground">
                    {st.allowedFeatures.length} sidebar feature{st.allowedFeatures.length !== 1 ? "s" : ""}
                  </p>
                </div>
                {isSelected && <Check className="w-3.5 h-3.5 text-primary shrink-0" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function TeamCollaborationPage({
  params,
}: {
  params: Promise<{ connectionId: string }>;
}) {
  const { connectionId } = use(params);
  const decodedId = decodeURIComponent(connectionId);
  const { data: session } = authClient.useSession();

  const [tab, setTab] = useState<TeamTab>("comments");
  const hasInitializedTab = useRef(false);
  const [loading, setLoading] = useState(true);

  useNavLoadingHold(loading);
  const [data, setData] = useState<
    Awaited<ReturnType<typeof getWorkspaceCollaborationAction>>["data"]
  >(undefined);
  const [rbacConfig, setRbacConfig] = useState<
    Awaited<ReturnType<typeof getRbacConfigAction>>["data"]
  >(undefined);
  const [customDashboards, setCustomDashboards] = useState<CustomDashboardGroupMatrixItem[]>([]);
  const [customDashMembers, setCustomDashMembers] = useState<CustomDashboardMemberSummary[]>([]);

  const [rbacEnabled, setRbacEnabled] = useState(false);
  const [rbacStages, setRbacStages] = useState<RbacStageInput[]>(() =>
    DEFAULT_RBAC_STAGES.map((s) => ({ ...s, emails: [] }))
  );
  const [savingRbac, setSavingRbac] = useState(false);
  const [regeneratingSecret, setRegeneratingSecret] = useState(false);
  const [secretCopied, setSecretCopied] = useState(false);

  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteStageId, setInviteStageId] = useState("");
  const [addingMember, setAddingMember] = useState(false);

  const [commentTable, setCommentTable] = useState("");
  const [commentCol, setCommentCol] = useState("");
  const [commentBody, setCommentBody] = useState("");
  const [postingComment, setPostingComment] = useState(false);
  const [discussionFilter, setDiscussionFilter] = useState<"all" | "open" | "resolved">("all");

  const load = useCallback(async () => {
    setLoading(true);
    const [res, rbacRes, customMatrixRes] = await Promise.all([
      getWorkspaceCollaborationAction(decodedId),
      getRbacConfigAction(decodedId),
      getCustomDashboardRbacMatrixAction(decodedId),
    ]);
    if (res.success) setData(res.data);
    if (customMatrixRes.success && customMatrixRes.data) {
      setCustomDashboards(customMatrixRes.data.dashboards);
      setCustomDashMembers(customMatrixRes.data.members);
    } else {
      setCustomDashboards([]);
      setCustomDashMembers([]);
    }
    if (rbacRes.success && rbacRes.data) {
      const cfg = rbacRes.data;
      setRbacConfig(cfg);
      setRbacEnabled(cfg.rbacEnabled);

      const requestedTab =
        typeof window !== "undefined"
          ? new URLSearchParams(window.location.search).get("tab")
          : null;

      if (!hasInitializedTab.current) {
        hasInitializedTab.current = true;
        if (
          cfg.isOwner &&
          requestedTab === "custom_dashboards" &&
          customMatrixRes.success &&
          (customMatrixRes.data?.dashboards.length ?? 0) > 0
        ) {
          setTab("custom_dashboards");
        } else {
          setTab(cfg.isOwner ? "all_members" : "comments");
        }
      } else if (
        !cfg.isOwner &&
        (tab === "all_members" || tab === "departments" || tab === "rbac" || tab === "custom_dashboards")
      ) {
        setTab("comments");
      }

      if (cfg.stages.length > 0) {
        const mapped: RbacStageInput[] = cfg.stages.map((st) => ({
          id: st.id,
          name: st.name,
          allowedFeatures: st.allowedFeatures,
          emails: cfg.members
            .filter((m) => m.roleId === st.id || (!m.roleId && m.roleName === st.name))
            .map((m) => m.email),
        }));
        setRbacStages(mapped);
        setInviteStageId((prev) =>
          prev && cfg.stages.some((s) => s.id === prev) ? prev : cfg.stages[0].id
        );
      } else {
        setRbacStages(DEFAULT_RBAC_STAGES.map((s) => ({ ...s, emails: [] })));
        setInviteStageId("");
      }
    }
    setLoading(false);
  }, [decodedId, tab]);

  useEffect(() => {
    hasInitializedTab.current = false;
  }, [decodedId]);

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [decodedId]);

  const isOwner = Boolean(rbacConfig?.isOwner);

  const handleSaveRbac = async () => {
    setSavingRbac(true);
    const res = await saveRbacStagesAction(decodedId, rbacEnabled, rbacStages);
    setSavingRbac(false);
    if (!res.success) {
      toast.error(res.error || "Failed to save RBAC settings.");
      return;
    }
    window.dispatchEvent(new CustomEvent("datalens:connections-updated"));
    toast.success(
      rbacEnabled
        ? "RBAC stages & permissions saved. Member access updated immediately."
        : "RBAC disabled for this connection."
    );
    await load();
  };

  const handleRegenerateSecret = async () => {
    setRegeneratingSecret(true);
    const res = await regenerateJoinSecretAction(decodedId);
    setRegeneratingSecret(false);
    if (!res.success) {
      toast.error(res.error || "Failed to rotate Secret Key.");
      return;
    }
    toast.success("New Connection Secret Key generated.");
    await load();
  };

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner) return;
    if (!inviteStageId) {
      toast.error("Please enable and save RBAC stages first so members have a stage designation.");
      return;
    }
    setAddingMember(true);
    const res = await assignMemberToStageAction(decodedId, inviteEmail, inviteStageId);
    setAddingMember(false);
    if (!res.success) {
      toast.error(res.error || "Failed to add member.");
      return;
    }
    setInviteEmail("");
    window.dispatchEvent(new CustomEvent("datalens:connections-updated"));
    toast.success("Member added with selected stage designation.");
    await load();
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    setPostingComment(true);
    const res = await addDocCommentAction({
      connectionId: decodedId,
      targetTable: commentTable,
      targetColumn: commentCol || undefined,
      authorEmail: session?.user?.email || "team@datalens.local",
      body: commentBody,
    });
    setPostingComment(false);
    if (!res.success) {
      toast.error(res.error || "Could not post comment.");
      return;
    }
    setCommentBody("");
    toast.success("Discussion message posted.");
    await load();
  };

  const totalTeamCount = (rbacConfig?.owner ? 1 : 0) + (rbacConfig?.members.length ?? 0);

  const visibleTabs = useMemo(() => {
    const items: Array<{ id: TeamTab; label: string; count: number; icon: typeof Users }> = [];
    if (isOwner) {
      items.push(
        {
          id: "all_members",
          label: "All Team Members",
          count: totalTeamCount,
          icon: Users,
        },
        {
          id: "departments",
          label: "Departments",
          count: rbacConfig?.departments.length ?? 0,
          icon: Building2,
        },
        {
          id: "rbac",
          label: "RBAC & Stages",
          count: rbacConfig?.stages.length ?? 0,
          icon: ShieldCheck,
        }
      );
      if (customDashboards.length > 0) {
        items.push({
          id: "custom_dashboards",
          label: "Custom Dashboards",
          count: customDashboards.length,
          icon: LayoutGrid,
        });
      }
    }
    items.push(
      {
        id: "comments",
        label: "Doc Discussions",
        count: data?.comments.length ?? 0,
        icon: MessageSquare,
      },
      {
        id: "audit",
        label: "Audit Log",
        count: data?.audits.length ?? 0,
        icon: Activity,
      }
    );
    return items;
  }, [isOwner, totalTeamCount, rbacConfig?.stages.length, rbacConfig?.departments.length, customDashboards.length, data?.comments.length, data?.audits.length]);

  const filteredComments = useMemo(() => {
    const list = data?.comments ?? [];
    if (discussionFilter === "open") return list.filter((c) => !c.resolved);
    if (discussionFilter === "resolved") return list.filter((c) => c.resolved);
    return list;
  }, [data?.comments, discussionFilter]);

  return (
    <DashboardLayout>
      <div className="max-w-5xl space-y-6">
        {/* Elevated Workspace Team Header */}
        <div className="rounded-2xl border border-border/70 bg-gradient-to-br from-card via-card/90 to-primary/[0.04] p-5 sm:p-6 shadow-xs space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-2xl font-semibold tracking-tight">Team &amp; Governance</h1>
                <InfoTip label="Collaborate via schema Doc Discussions. Connection owners manage team members, stage designations, Secret Keys, and sidebar RBAC permissions." />
                {isOwner ? (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                    <Crown className="w-3 h-3" /> Owner Access
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/10 px-2.5 py-0.5 text-[11px] font-semibold text-primary capitalize">
                    <Shield className="w-3 h-3" /> {data?.currentUserRole || "Member"}
                  </span>
                )}
              </div>
              <p className="text-sm text-muted-foreground mt-1">
                {isOwner
                  ? "Manage all team members, custom stage designations, Secret Key sharing, and schema discussions."
                  : "Collaborate in Doc Discussions and inspect activity history for this connection."}
              </p>
            </div>

            {data?.workspaceName && (
              <div className="rounded-xl border border-border/60 bg-background/70 px-3 py-2 text-right">
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Workspace</p>
                <p className="text-xs font-semibold text-foreground">{data.workspaceName}</p>
              </div>
            )}
          </div>

          {/* Summary Stat Pills */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
            {[
              {
                label: isOwner ? "Team Members" : "Your Designation",
                value: isOwner ? totalTeamCount : (data?.currentUserRole || "Member"),
                icon: Users,
              },
              {
                label: "RBAC Status",
                value: rbacConfig?.rbacEnabled ? `${rbacConfig.stages.length} Stages` : "Standard",
                icon: ShieldCheck,
              },
              {
                label: "Doc Discussions",
                value: data?.comments.length ?? 0,
                icon: MessageSquare,
              },
              {
                label: "Audit Events",
                value: data?.audits.length ?? 0,
                icon: Activity,
              },
            ].map((stat) => {
              const Icon = stat.icon;
              return (
                <div
                  key={stat.label}
                  className="rounded-xl border border-border/60 bg-background/60 px-3.5 py-2.5 flex items-center gap-3"
                >
                  <div className="p-2 rounded-lg bg-primary/10 text-primary shrink-0">
                    <Icon className="w-3.5 h-3.5" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[10px] uppercase tracking-wider text-muted-foreground truncate">
                      {stat.label}
                    </p>
                    <p className="text-sm font-semibold capitalize truncate">{stat.value}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex flex-wrap items-center gap-1.5 border-b border-border/60 pb-2.5">
          {visibleTabs.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={cn(
                  "inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium transition-all",
                  active
                    ? "bg-primary text-primary-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground hover:bg-secondary/60"
                )}
              >
                <Icon className="w-3.5 h-3.5" />
                {item.label}
                <span
                  className={cn(
                    "text-[10px] px-1.5 py-0.5 rounded-md tabular-nums",
                    active ? "bg-primary-foreground/20 text-primary-foreground" : "bg-secondary text-muted-foreground"
                  )}
                >
                  {item.count}
                </span>
              </button>
            );
          })}
        </div>

        {loading ? (
          <div className="py-20 flex flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="w-5 h-5 animate-spin text-primary" />
            <span>Loading team workspace…</span>
          </div>
        ) : tab === "all_members" && isOwner ? (
          <div className="space-y-5">
            {/* Quick Secret Key Strip */}
            {rbacConfig?.rbacEnabled && rbacConfig.joinSecret && (
              <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/[0.06] p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5 min-w-0">
                  <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                    <KeyRound className="w-3.5 h-3.5 shrink-0" />
                    Shareable Secret Key for Team Members
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    Members use this key under <strong>Join Existing Connection</strong> to unlock their assigned stage.
                  </p>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <code className="rounded-lg border border-emerald-500/25 bg-background px-3 py-1.5 text-xs font-mono select-all">
                    {rbacConfig.joinSecret}
                  </code>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-8 gap-1.5 text-xs"
                    onClick={() => {
                      navigator.clipboard.writeText(rbacConfig.joinSecret!);
                      setSecretCopied(true);
                      toast.success("Secret Key copied.");
                      setTimeout(() => setSecretCopied(false), 1800);
                    }}
                  >
                    <Copy className="w-3.5 h-3.5" />
                    {secretCopied ? "Copied" : "Copy"}
                  </Button>
                </div>
              </div>
            )}

            {/* Owner-Only Add Member Bar (strictly shows custom owner stages ONLY) */}
            <form
              onSubmit={handleAddMember}
              className="rounded-2xl border border-border/70 bg-card/70 p-4 flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5"
            >
              <Input
                type="email"
                required
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="Add teammate email (e.g. alex@company.com)"
                className="h-9 text-xs flex-1"
              />
              {rbacConfig?.stages && rbacConfig.stages.length > 0 ? (
                <StageDesignationDropdown
                  stages={rbacConfig.stages}
                  valueRoleId={inviteStageId}
                  currentLabel={
                    rbacConfig.stages.find((s) => s.id === inviteStageId)?.name ??
                    rbacConfig.stages[0].name
                  }
                  disabled={addingMember}
                  onSelect={(nextId) => setInviteStageId(nextId)}
                />
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-9 text-xs gap-1.5"
                  onClick={() => setTab("rbac")}
                >
                  <Layers className="w-3.5 h-3.5 text-primary" />
                  Configure RBAC Stages First
                </Button>
              )}
              <Button
                type="submit"
                size="sm"
                disabled={addingMember || !rbacConfig?.stages?.length}
                className="h-9 gap-1.5 rounded-lg shrink-0 px-4"
              >
                {addingMember ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <UserPlus className="w-3.5 h-3.5" />
                )}
                Add Member
              </Button>
            </form>

            {/* All Team Members Roster (Owner + Invited/Joined Members with Designations) */}
            <div className="rounded-2xl border border-border/70 bg-card/70 divide-y divide-border/50 overflow-visible">
              {/* Connection Owner Row */}
              {rbacConfig?.owner && (
                <div className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-3 bg-primary/[0.03] rounded-t-2xl">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 flex items-center justify-center text-xs font-bold shrink-0">
                      {getInitials(rbacConfig.owner.name, rbacConfig.owner.email)}
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-semibold flex items-center gap-1.5 truncate">
                        <span>{rbacConfig.owner.name || rbacConfig.owner.email}</span>
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                          <Crown className="w-2.5 h-2.5" /> Owner
                        </span>
                      </p>
                      <p className="text-[11px] text-muted-foreground truncate">
                        {rbacConfig.owner.email}
                      </p>
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border/60 bg-background/80 text-[11px] font-medium text-muted-foreground">
                    Full Administrative Access
                  </span>
                </div>
              )}

              {(rbacConfig?.members ?? []).length === 0 ? (
                <div className="py-12 text-center space-y-2">
                  <Users className="w-7 h-7 text-muted-foreground/50 mx-auto" />
                  <p className="text-xs text-muted-foreground">
                    No team members added yet. Add member emails above or under{" "}
                    <button
                      type="button"
                      onClick={() => setTab("rbac")}
                      className="text-primary font-medium hover:underline"
                    >
                      RBAC &amp; Stages
                    </button>
                    .
                  </p>
                </div>
              ) : (
                rbacConfig!.members.map((m) => (
                  <div
                    key={m.id}
                    className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-3 hover:bg-muted/20 transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-full bg-primary/10 text-primary border border-primary/20 flex items-center justify-center text-xs font-bold shrink-0">
                        {getInitials(m.name, m.email)}
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold">
                          <span className="truncate">{m.name || m.email}</span>
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-primary/12 text-primary text-[10px] font-semibold">
                            {m.roleName}
                          </span>
                          {m.department && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-secondary text-foreground/85 text-[10px] font-medium">
                              <Building2 className="w-2.5 h-2.5 text-primary" />
                              {m.department}
                            </span>
                          )}
                          <span
                            className={cn(
                              "inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium",
                              m.joined
                                ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                                : "bg-amber-500/12 text-amber-700 dark:text-amber-300"
                            )}
                          >
                            {m.joined ? (
                              <>
                                <UserCheck className="w-2.5 h-2.5" /> Active
                              </>
                            ) : (
                              <>
                                <Lock className="w-2.5 h-2.5" /> Awaiting Secret Key
                              </>
                            )}
                          </span>
                        </div>
                        <p className="text-[11px] text-muted-foreground truncate mt-0.5">
                          {m.email} · Added {new Date(m.createdAt).toLocaleDateString()}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <StageDesignationDropdown
                        stages={rbacConfig?.stages ?? []}
                        valueRoleId={m.roleId}
                        currentLabel={m.roleName}
                        onSelect={async (nextRoleId) => {
                          const res = await assignMemberToStageAction(decodedId, m.email, nextRoleId);
                          if (!res.success) {
                            toast.error(res.error || "Failed to update member designation.");
                            return;
                          }
                          window.dispatchEvent(new CustomEvent("datalens:connections-updated"));
                          toast.success("Member designation updated.");
                          await load();
                        }}
                      />

                      <button
                        type="button"
                        title="Remove member"
                        onClick={async () => {
                          const res = await removeRbacMemberAction(decodedId, m.id);
                          if (!res.success) {
                            toast.error(res.error || "Failed to remove member.");
                            return;
                          }
                          window.dispatchEvent(new CustomEvent("datalens:connections-updated"));
                          toast.success("Member removed.");
                          await load();
                        }}
                        className="p-2 rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        ) : tab === "departments" && isOwner ? (
          <DepartmentRbacBoard
            departments={rbacConfig?.departments ?? []}
            members={rbacConfig?.members ?? []}
            stages={rbacConfig?.stages ?? []}
            owner={rbacConfig?.owner ?? null}
            onAssignDepartment={async (memberId, departmentName) => {
              setRbacConfig((prev) =>
                prev
                  ? {
                      ...prev,
                      members: prev.members.map((m) =>
                        m.id === memberId ? { ...m, department: departmentName } : m
                      ),
                    }
                  : prev
              );
              const res = await assignMemberDepartmentAction(decodedId, memberId, departmentName);
              if (!res.success) {
                toast.error(res.error || "Failed to update department.");
                await load();
                return;
              }
              window.dispatchEvent(new CustomEvent("datalens:connections-updated"));
              toast.success(
                departmentName
                  ? `Moved member to ${departmentName}.`
                  : "Removed department assignment."
              );
              await load();
            }}
            onCreateDepartment={async (name) => {
              const res = await createDepartmentAction(decodedId, name);
              if (!res.success) {
                toast.error(res.error || "Failed to add department.");
                return false;
              }
              toast.success(`Created department "${name}".`);
              await load();
              return true;
            }}
            onDeleteDepartment={async (departmentId) => {
              const res = await deleteDepartmentAction(decodedId, departmentId);
              if (!res.success) {
                toast.error(res.error || "Failed to remove department.");
                return;
              }
              window.dispatchEvent(new CustomEvent("datalens:connections-updated"));
              toast.success("Department removed.");
              await load();
            }}
            onUpdateDepartmentPermissions={async (departmentId, allowedFeatures) => {
              const res = await updateDepartmentPermissionsAction(
                decodedId,
                departmentId,
                allowedFeatures
              );
              if (!res.success) {
                toast.error(res.error || "Failed to update department permissions.");
                return;
              }
              window.dispatchEvent(new CustomEvent("datalens:connections-updated"));
              await load();
            }}
            onAssignStage={async (email, roleId) => {
              const res = await assignMemberToStageAction(decodedId, email, roleId);
              if (!res.success) {
                toast.error(res.error || "Failed to update designation.");
                return;
              }
              window.dispatchEvent(new CustomEvent("datalens:connections-updated"));
              toast.success("Member designation updated.");
              await load();
            }}
            onGoToAllMembers={() => setTab("all_members")}
          />
        ) : tab === "rbac" && isOwner ? (
          <div className="space-y-5">
            <div className="rounded-2xl border border-border/70 bg-card/70 p-5 sm:p-6 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-primary" />
                    Stage-Based Role-Based Access Control (RBAC)
                  </h2>
                  <p className="text-xs text-muted-foreground mt-0.5 max-w-2xl">
                    Define custom member stages (e.g. Member, Manager, Admin), select which sidebar features each stage sees, and add member emails. Updates apply live without breaking joined member connections.
                  </p>
                </div>
                <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-border bg-background text-xs font-semibold cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={rbacEnabled}
                    onChange={(e) => setRbacEnabled(e.target.checked)}
                  />
                  Enable RBAC
                </label>
              </div>

              {rbacEnabled && rbacConfig?.joinSecret && (
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                      <KeyRound className="w-3.5 h-3.5" /> Connection Secret Key
                    </span>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 text-[11px] gap-1"
                        onClick={() => {
                          if (rbacConfig.joinSecret) {
                            navigator.clipboard.writeText(rbacConfig.joinSecret);
                            toast.success("Secret Key copied.");
                          }
                        }}
                      >
                        <Copy className="w-3 h-3" /> Copy Key
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 text-[11px] gap-1"
                        disabled={regeneratingSecret}
                        onClick={handleRegenerateSecret}
                      >
                        <RefreshCw className={cn("w-3 h-3", regeneratingSecret && "animate-spin")} />
                        Rotate Key
                      </Button>
                    </div>
                  </div>
                  <code className="block w-full rounded-lg border border-emerald-500/20 bg-background px-3 py-2 text-xs font-mono break-all select-all">
                    {rbacConfig.joinSecret}
                  </code>
                </div>
              )}

              {rbacEnabled && (
                <RbacStageBuilder
                  stages={rbacStages}
                  onChange={setRbacStages}
                  disabled={savingRbac}
                />
              )}

              <div className="flex items-center justify-between gap-3 pt-2 border-t border-border/50">
                <p className="text-[11px] text-muted-foreground">
                  Joined teammates automatically keep their active connection when permissions change.
                </p>
                <Button
                  type="button"
                  size="sm"
                  onClick={handleSaveRbac}
                  disabled={savingRbac}
                  className="h-9 px-4 gap-1.5 rounded-lg"
                >
                  {savingRbac ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  Save RBAC Settings
                </Button>
              </div>
            </div>

            {customDashboards.length > 0 && (
              <CustomDashboardRbacManager
                connectionId={decodedId}
                dashboards={customDashboards}
                members={customDashMembers}
                onUpdateMembers={async (dashboardId, memberIds) => {
                  const res = await updateCustomDashboardMembersAction(
                    decodedId,
                    dashboardId,
                    memberIds
                  );
                  if (!res.success) {
                    toast.error(res.error || "Failed to update custom dashboard members.");
                    return;
                  }
                  window.dispatchEvent(new CustomEvent("datalens:connections-updated"));
                  window.dispatchEvent(new CustomEvent("datalens:custom-dashboards-updated"));
                  toast.success("Custom dashboard members updated.");
                  await load();
                }}
                onAddMemberToPool={async (email) => {
                  const res = await addWorkspaceMemberToPoolAction(decodedId, email);
                  if (!res.success) {
                    toast.error(res.error || "Failed to add member.");
                    return false;
                  }
                  window.dispatchEvent(new CustomEvent("datalens:connections-updated"));
                  toast.success(
                    res.alreadyExists
                      ? `${email} is already in the team list.`
                      : `Added ${email} to the team list. Drag them onto any custom dashboard group.`
                  );
                  await load();
                  return true;
                }}
                onDeleteDashboard={async (dashboardId) => {
                  const res = await deleteCustomDashboardAction(decodedId, dashboardId);
                  if (!res.success) {
                    toast.error(res.error || "Failed to delete custom dashboard.");
                    return;
                  }
                  window.dispatchEvent(new CustomEvent("datalens:custom-dashboards-updated"));
                  toast.success("Custom dashboard deleted.");
                  await load();
                }}
              />
            )}
          </div>
        ) : tab === "custom_dashboards" && isOwner ? (
          <CustomDashboardRbacManager
            connectionId={decodedId}
            dashboards={customDashboards}
            members={customDashMembers}
            onUpdateMembers={async (dashboardId, memberIds) => {
              const res = await updateCustomDashboardMembersAction(
                decodedId,
                dashboardId,
                memberIds
              );
              if (!res.success) {
                toast.error(res.error || "Failed to update custom dashboard members.");
                return;
              }
              window.dispatchEvent(new CustomEvent("datalens:connections-updated"));
              window.dispatchEvent(new CustomEvent("datalens:custom-dashboards-updated"));
              toast.success("Custom dashboard members updated.");
              await load();
            }}
            onAddMemberToPool={async (email) => {
              const res = await addWorkspaceMemberToPoolAction(decodedId, email);
              if (!res.success) {
                toast.error(res.error || "Failed to add member.");
                return false;
              }
              window.dispatchEvent(new CustomEvent("datalens:connections-updated"));
              toast.success(
                res.alreadyExists
                  ? `${email} is already in the team list.`
                  : `Added ${email} to the team list. Drag them onto any custom dashboard group.`
              );
              await load();
              return true;
            }}
            onDeleteDashboard={async (dashboardId) => {
              const res = await deleteCustomDashboardAction(decodedId, dashboardId);
              if (!res.success) {
                toast.error(res.error || "Failed to delete custom dashboard.");
                return;
              }
              window.dispatchEvent(new CustomEvent("datalens:custom-dashboards-updated"));
              toast.success("Custom dashboard deleted.");
              await load();
            }}
          />
        ) : tab === "comments" ? (
          <div className="space-y-4">
            <form
              onSubmit={handleAddComment}
              className="rounded-2xl border border-border/70 bg-card/70 p-4 sm:p-5 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold flex items-center gap-1.5">
                  <MessageSquare className="w-3.5 h-3.5 text-primary" />
                  Start a Schema Discussion
                </p>
                <span className="text-[11px] text-muted-foreground">
                  Posting as <span className="font-mono text-foreground">{session?.user?.email || "team"}</span>
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <Input
                  required
                  value={commentTable}
                  onChange={(e) => setCommentTable(e.target.value)}
                  placeholder="Table name (e.g. orders)"
                  className="h-9 text-xs font-mono"
                />
                <Input
                  value={commentCol}
                  onChange={(e) => setCommentCol(e.target.value)}
                  placeholder="Optional column (e.g. status)"
                  className="h-9 text-xs font-mono"
                />
              </div>
              <textarea
                required
                value={commentBody}
                onChange={(e) => setCommentBody(e.target.value)}
                rows={2}
                placeholder="Share a note, ask a question about a metric, or flag a data discrepancy…"
                className="w-full rounded-xl border border-border bg-background p-3 text-xs outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary/50"
              />
              <div className="flex justify-end">
                <Button type="submit" size="sm" disabled={postingComment} className="h-8 gap-1.5 rounded-lg px-4">
                  {postingComment ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                  Post Message
                </Button>
              </div>
            </form>

            {/* Discussion Filter Pills */}
            <div className="flex items-center gap-1.5">
              {(
                [
                  ["all", "All"],
                  ["open", "Open"],
                  ["resolved", "Resolved"],
                ] as const
              ).map(([fId, fLabel]) => (
                <button
                  key={fId}
                  type="button"
                  onClick={() => setDiscussionFilter(fId)}
                  className={cn(
                    "px-3 py-1 rounded-full text-[11px] font-medium border transition-colors",
                    discussionFilter === fId
                      ? "bg-primary/12 border-primary/35 text-foreground"
                      : "border-border/60 text-muted-foreground hover:text-foreground"
                  )}
                >
                  {fLabel}
                </button>
              ))}
            </div>

            <div className="space-y-2.5">
              {filteredComments.length === 0 ? (
                <div className="rounded-2xl border border-border/70 bg-card/60 py-14 text-center space-y-1.5">
                  <MessageSquare className="w-6 h-6 text-muted-foreground/50 mx-auto" />
                  <p className="text-xs text-muted-foreground">No schema discussions in this view yet.</p>
                </div>
              ) : (
                filteredComments.map((c) => (
                  <div
                    key={c.id}
                    className={cn(
                      "rounded-2xl border p-4 flex items-start justify-between gap-3 text-xs transition-colors",
                      c.resolved
                        ? "border-border/50 bg-card/40 opacity-80"
                        : "border-border/70 bg-card/75"
                    )}
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="w-8 h-8 rounded-full bg-primary/10 text-primary flex items-center justify-center text-[11px] font-bold shrink-0">
                        {getInitials(null, c.authorEmail)}
                      </div>
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-foreground">{c.authorEmail}</span>
                          <span className="font-mono text-[10.5px] px-2 py-0.5 rounded bg-secondary text-foreground">
                            {c.targetTable}
                            {c.targetColumn ? `.${c.targetColumn}` : ""}
                          </span>
                          <span className="text-[10px] text-muted-foreground">
                            {new Date(c.createdAt).toLocaleString()}
                          </span>
                        </div>
                        <p className={cn("text-xs text-foreground/90 leading-relaxed", c.resolved && "line-through text-muted-foreground")}>
                          {c.body}
                        </p>
                      </div>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-7 gap-1 text-[11px] rounded-lg shrink-0"
                      onClick={async () => {
                        await toggleDocCommentResolvedAction(decodedId, c.id, !c.resolved);
                        await load();
                      }}
                    >
                      <Check className="w-3 h-3" />
                      {c.resolved ? "Reopen" : "Resolve"}
                    </Button>
                  </div>
                ))
              )}
            </div>
          </div>
        ) : (
          <div className="rounded-2xl border border-border/70 bg-card/70 divide-y divide-border/50">
            {(data?.audits ?? []).length === 0 ? (
              <p className="py-12 text-center text-xs text-muted-foreground">No audit events recorded yet for this connection.</p>
            ) : (
              data!.audits.map((a) => (
                <div key={a.id} className="px-4 py-3 flex items-center justify-between gap-3 text-xs">
                  <div>
                    <p className="font-mono font-medium">{a.action}</p>
                    <p className="text-[10px] text-muted-foreground mt-0.5">
                      {new Date(a.createdAt).toLocaleString()}
                      {a.details ? ` · ${JSON.stringify(a.details)}` : ""}
                    </p>
                  </div>
                  <span className="text-[10px] uppercase px-2 py-0.5 rounded-md bg-secondary text-muted-foreground font-medium">
                    {a.status}
                  </span>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
