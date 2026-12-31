"use client";

import { use, useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import {
  applyKnowledgeGraphGloballyAction,
  askKnowledgeGraphAssistantAction,
  getKnowledgeGraphAction,
  rollbackKnowledgeGraphVersionAction,
  saveKnowledgeGraphDraftAction,
  type KnowledgeGraphSyncStep,
} from "@/src/actions/knowledgeGraph";
import {
  DEFAULT_STUDIO_METADATA,
  type PublishedGraphVersion,
  type StudioMetadata,
} from "@/src/lib/intelligence/kg-studio-types";
import type {
  DatabaseUnderstanding,
  UnderstandingRevision,
  UnderstandingSessionDTO,
} from "@/src/lib/intelligence/understanding-types";
import { UnderstandingGraphCanvas } from "@/src/components/knowledge-graph/UnderstandingGraphCanvas";
import { useSidebarDrawer } from "@/src/components/dashboard/DashboardLayout";
import { useNavLoadingHold } from "@/src/hooks/use-nav-loading-hold";

export default function KnowledgeGraphPage({
  params,
}: {
  params: Promise<{ connectionId: string }>;
}) {
  const { connectionId } = use(params);
  const decodedId = decodeURIComponent(connectionId);
  const { openDrawer } = useSidebarDrawer();

  const [session, setSession] = useState<UnderstandingSessionDTO | null>(null);
  const [draft, setDraft] = useState<DatabaseUnderstanding | null>(null);
  const [studioMeta, setStudioMeta] = useState<StudioMetadata>(DEFAULT_STUDIO_METADATA);
  const [publishedVersion, setPublishedVersion] = useState(0);
  const [publishedAt, setPublishedAt] = useState<string | null>(null);
  const [versions, setVersions] = useState<PublishedGraphVersion[]>([]);
  const [revisions, setRevisions] = useState<UnderstandingRevision[]>([]);
  const [canEdit, setCanEdit] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [syncSteps, setSyncSteps] = useState<KnowledgeGraphSyncStep[] | null>(null);

  useNavLoadingHold(loading);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await getKnowledgeGraphAction(decodedId);
    if (!res.success || !res.data) {
      setError(res.error || "Unable to load knowledge graph.");
      setLoading(false);
      return;
    }
    setSession(res.data.session);
    setDraft(res.data.session.userDraft);
    setStudioMeta(res.data.studioMeta ?? DEFAULT_STUDIO_METADATA);
    setPublishedVersion(res.data.publishedVersion ?? 0);
    setPublishedAt(res.data.publishedAt ?? null);
    setVersions(res.data.versions ?? []);
    setRevisions(res.data.session.revisions ?? []);
    setCanEdit(res.data.canEdit);
    setLoading(false);
  }, [decodedId]);

  useEffect(() => {
    load();
  }, [load]);

  const handleSaveDraft = async (
    nextDraft: DatabaseUnderstanding,
    nextMeta: StudioMetadata
  ) => {
    if (!session || !canEdit) return;
    setSaving(true);
    const res = await saveKnowledgeGraphDraftAction(
      session.connectionId,
      nextDraft,
      nextMeta,
      "Saved draft from Knowledge Graph Studio"
    );
    setSaving(false);
    if (!res.success) {
      toast.error(res.error || "Failed to save draft.");
      return;
    }
    if (res.revisions) setRevisions(res.revisions);
    toast.success("Draft saved");
  };

  const handlePublish = async (
    note: string,
    nextDraft: DatabaseUnderstanding,
    nextMeta: StudioMetadata
  ) => {
    if (!session || !canEdit) return;
    setPublishing(true);
    const res = await applyKnowledgeGraphGloballyAction(
      session.connectionId,
      nextDraft,
      note || undefined,
      nextMeta
    );
    setPublishing(false);

    if (!res.success) {
      toast.error(res.error || "Failed to publish knowledge graph.");
      return;
    }
    if (res.revisions) setRevisions(res.revisions);
    if (res.syncSteps) setSyncSteps(res.syncSteps);
    if (typeof res.publishedVersion === "number") setPublishedVersion(res.publishedVersion);
    if (res.updatedAt) setPublishedAt(res.updatedAt);
    if (res.versions) setVersions(res.versions);
    toast.success(`Published v${res.publishedVersion ?? publishedVersion + 1} globally`);
    try {
      window.dispatchEvent(
        new CustomEvent("datalens:knowledge-graph-updated", { detail: session.connectionId })
      );
    } catch {
      // ignore
    }
  };

  const handleRollback = async (version: number, publishImmediately: boolean) => {
    if (!session || !canEdit) return;
    setPublishing(true);
    const res = await rollbackKnowledgeGraphVersionAction(
      session.connectionId,
      version,
      publishImmediately
    );
    setPublishing(false);
    if (!res.success || !res.snapshot) {
      toast.error(res.error || "Rollback failed.");
      return;
    }
    setDraft(res.snapshot);
    if (res.studioMeta) setStudioMeta(res.studioMeta);
    if (res.versions) setVersions(res.versions);
    if (typeof res.publishedVersion === "number") setPublishedVersion(res.publishedVersion);
    if (res.syncSteps) setSyncSteps(res.syncSteps);
    toast.success(
      publishImmediately
        ? `Restored v${version} as live v${res.publishedVersion}`
        : `Loaded v${version} into draft`
    );
  };

  const handleAskAssistant = async (question: string, currentDraft: DatabaseUnderstanding) => {
    if (!session) return null;
    const res = await askKnowledgeGraphAssistantAction(
      session.connectionId,
      currentDraft,
      question
    );
    if (!res.success || !res.data) {
      toast.error(res.error || "Assistant request failed.");
      return null;
    }
    return res.data;
  };

  const handleResetToAi = () => {
    if (!session) return;
    setDraft(session.aiDraft);
    toast.info("Restored original AI draft");
  };

  if (loading && !draft) {
    return (
      <div className="w-full h-screen bg-background flex flex-col items-center justify-center gap-3 text-xs text-muted-foreground">
        <Loader2 className="w-5 h-5 animate-spin text-primary" />
        <span>Loading Knowledge Graph Studio…</span>
      </div>
    );
  }

  if (error || !session || !draft) {
    return (
      <div className="w-full h-screen bg-background flex flex-col items-center justify-center gap-4 px-6 text-center">
        <p className="text-sm font-medium text-destructive">{error || "Unable to load graph."}</p>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={openDrawer}
            className="px-3.5 py-1.5 rounded-lg border border-border text-xs text-foreground hover:bg-secondary"
          >
            Open Menu
          </button>
          <button
            type="button"
            onClick={load}
            className="px-3.5 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs hover:opacity-90"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  return (
    <UnderstandingGraphCanvas
      mode="workspace"
      connectionId={session.connectionId}
      connectionName={session.connectionName}
      draft={draft}
      aiDraft={session.aiDraft}
      studioMeta={studioMeta}
      publishedVersion={publishedVersion}
      publishedAt={publishedAt}
      versions={versions}
      revisions={revisions}
      canEdit={canEdit}
      saving={saving}
      publishing={publishing}
      syncSteps={syncSteps}
      onChangeDraft={(next) => setDraft(next)}
      onChangeStudioMeta={(next) => setStudioMeta(next)}
      onSaveDraft={handleSaveDraft}
      onPublish={handlePublish}
      onRollback={handleRollback}
      onAskAssistant={handleAskAssistant}
      onResetToAi={handleResetToAi}
      onOpenSidebar={openDrawer}
    />
  );
}
