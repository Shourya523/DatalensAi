"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowLeftRight,
  ArrowRight,
  BookOpen,
  Check,
  Copy,
  Database,
  Eye,
  EyeOff,
  Folder,
  GitMerge,
  HelpCircle,
  Layers,
  Plus,
  Search,
  Sigma,
  Split,
  Star,
  Table2,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  deleteNodeFromUnderstanding,
  deleteRelationshipFromUnderstanding,
  parseKnowledgeNodeId,
  renameDomainInUnderstanding,
  setDomainVerifiedInUnderstanding,
  updateColumnInUnderstanding,
  updateTableInUnderstanding,
  upsertRelationshipInUnderstanding,
  type KnowledgeNodeKind,
} from "@/src/lib/intelligence/knowledge-graph-core";
import {
  findNodeReferences,
  mergeTablesInDraft,
  splitTableInDraft,
} from "@/src/lib/intelligence/kg-studio-engine";
import type {
  CustomEntityNode,
  CustomProperty,
  StudioMetadata,
} from "@/src/lib/intelligence/kg-studio-types";
import { explainColumnConfidence } from "@/src/lib/intelligence/understanding-core";
import type {
  DatabaseUnderstanding,
  UnderstandingRelationship,
} from "@/src/lib/intelligence/understanding-types";
import { Button } from "@/src/components/ui/button";
import { Input } from "@/src/components/ui/input";
import { Textarea } from "@/src/components/ui/textarea";
import { cn } from "@/src/lib/utils";

const NODE_META: Record<
  KnowledgeNodeKind | "custom",
  { label: string; color: string; icon: React.ComponentType<{ className?: string }> }
> = {
  database: { label: "Database", color: "#10b981", icon: Database },
  domain: { label: "Domain", color: "#14b8a6", icon: Folder },
  table: { label: "Table", color: "#10b981", icon: Table2 },
  custom: { label: "Entity", color: "#06b6d4", icon: Layers },
  metric: { label: "Metric", color: "#0ea5e9", icon: Sigma },
  rule: { label: "Rule", color: "#8b5cf6", icon: BookOpen },
  term: { label: "Term", color: "#f59e0b", icon: Tag },
  ambiguity: { label: "Question", color: "#f43f5e", icon: HelpCircle },
};

const SEMANTIC_TYPES = [
  "general",
  "identifier",
  "currency",
  "percentage",
  "quantity",
  "timestamp",
  "date",
  "status",
  "category",
  "email",
  "phone",
  "address",
  "person_name",
  "boolean_flag",
  "free_text",
];

type TableTab = "overview" | "properties" | "ai" | "actions";

type Props = {
  connectionName: string;
  draft: DatabaseUnderstanding;
  aiDraft: DatabaseUnderstanding;
  studioMeta: StudioMetadata;
  domains: string[];
  selectedNodeId: string | null;
  selectedRelId: string | null;
  lowConfReasonsByNode: Map<string, string[]>;
  canEdit: boolean;
  reviewQueueCount: number;
  onClose: () => void;
  onSelectNode: (nodeId: string) => void;
  onSelectRel: (relId: string) => void;
  onCommitDraft: (next: DatabaseUnderstanding, note?: string) => void;
  onChangeStudioMeta: (next: StudioMetadata) => void;
  onExpandNeighborhood: (nodeId: string) => void;
  onVerifyAndNext: () => void;
};

export function StudioInspector({
  connectionName,
  draft,
  aiDraft,
  studioMeta,
  domains,
  selectedNodeId,
  selectedRelId,
  lowConfReasonsByNode,
  canEdit,
  reviewQueueCount,
  onClose,
  onSelectNode,
  onSelectRel,
  onCommitDraft,
  onChangeStudioMeta,
  onExpandNeighborhood,
  onVerifyAndNext,
}: Props) {
  const [tableTab, setTableTab] = useState<TableTab>("overview");
  const [colSearch, setColSearch] = useState("");
  const [showOriginal, setShowOriginal] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [domainRenameInput, setDomainRenameInput] = useState("");

  // Custom property form
  const [newPropName, setNewPropName] = useState("");
  const [newPropType, setNewPropType] = useState("text");

  // Merge / Split state
  const [mergeTargetKey, setMergeTargetKey] = useState("");
  const [splitName, setSplitName] = useState("");
  const [splitCols, setSplitCols] = useState<string[]>([]);
  const [showRefs, setShowRefs] = useState(false);

  const isCustomEntity = Boolean(selectedNodeId?.startsWith("custom::"));
  const customEntityId = isCustomEntity ? selectedNodeId!.slice("custom::".length) : null;
  const customEntity = useMemo<CustomEntityNode | null>(
    () =>
      customEntityId
        ? studioMeta.graphConfig.customEntities.find((e) => e.id === customEntityId) ?? null
        : null,
    [customEntityId, studioMeta.graphConfig.customEntities]
  );

  const parsedSelection = !isCustomEntity && selectedNodeId ? parseKnowledgeNodeId(selectedNodeId) : null;
  const selectedRel: UnderstandingRelationship | null = selectedRelId
    ? draft.relationships.find((r) => r.id === selectedRelId) ?? null
    : null;

  useEffect(() => {
    if (parsedSelection?.kind === "domain") {
      setDomainRenameInput(parsedSelection.rawId);
    }
    setColSearch("");
    setShowOriginal(false);
    setConfirmDeleteId(null);
    setMergeTargetKey("");
    setSplitName("");
    setSplitCols([]);
    setShowRefs(false);
    setNewPropName("");
  }, [selectedNodeId, selectedRelId]); // eslint-disable-line react-hooks/exhaustive-deps

  const { graphConfig } = studioMeta;
  const setGraphCfg = (patch: Partial<StudioMetadata["graphConfig"]>) =>
    onChangeStudioMeta({ ...studioMeta, graphConfig: { ...graphConfig, ...patch } });

  const toggleTableInArray = (arr: string[], key: string) =>
    arr.includes(key) ? arr.filter((x) => x !== key) : [...arr, key];

  const headerKind: KnowledgeNodeKind | "custom" = selectedRel
    ? "table"
    : isCustomEntity
      ? "custom"
      : parsedSelection?.kind ?? "database";

  const headerTitle = selectedRel
    ? `${selectedRel.sourceTable.split(".").pop()} → ${selectedRel.targetTable.split(".").pop()}`
    : isCustomEntity
      ? customEntity?.displayName || customEntity?.name || "Entity"
      : parsedSelection?.kind === "database"
        ? connectionName
        : parsedSelection?.kind === "table"
          ? graphConfig.nodeDisplayNames[parsedSelection.rawId] ||
            parsedSelection.rawId.split(".").pop()
          : parsedSelection?.rawId ?? "";

  const headerSubtitle = selectedRel
    ? "Relationship"
    : NODE_META[headerKind].label;

  return (
    <aside className="w-[368px] shrink-0 h-full bg-sidebar border-l border-border flex flex-col z-10 max-lg:absolute max-lg:inset-y-0 max-lg:right-0 max-lg:w-[min(368px,100vw)] max-lg:shadow-2xl">
      {/* Header */}
      <div className="px-4 py-2.5 border-b border-border flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0 flex items-center gap-2">
          <span
            className="w-2 h-2 rounded-full shrink-0"
            style={{ backgroundColor: selectedRel ? "#10b981" : NODE_META[headerKind].color }}
          />
          <div className="min-w-0">
            <p className="text-[10px] text-muted-foreground leading-tight">{headerSubtitle}</p>
            <p className="text-[13px] font-semibold font-mono text-foreground truncate leading-tight">
              {headerTitle}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary"
          aria-label="Close inspector"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Table 4-Tab Bar */}
      {parsedSelection?.kind === "table" && (
        <div className="grid grid-cols-4 border-b border-border px-1 text-[11px] shrink-0">
          {(
            [
              { k: "overview" as const, label: "Overview" },
              { k: "properties" as const, label: "Properties" },
              { k: "ai" as const, label: "AI" },
              { k: "actions" as const, label: "Actions" },
            ]
          ).map((tab) => (
            <button
              key={tab.k}
              type="button"
              onClick={() => setTableTab(tab.k)}
              className={cn(
                "py-2 border-b-2 font-medium transition-colors text-center",
                tableTab === tab.k
                  ? "border-primary text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>
      )}

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4 text-[12px]">
        {!canEdit && (
          <p className="text-[11px] text-muted-foreground border border-border bg-secondary/60 rounded-md px-2.5 py-2">
            Read-only access
          </p>
        )}

        {/* ── DATABASE OVERVIEW ── */}
        {parsedSelection?.kind === "database" && (
          <div className="space-y-3">
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className="text-[11px] text-muted-foreground">Summary</label>
                {draft.overview.summary !== aiDraft.overview.summary && canEdit && (
                  <button
                    type="button"
                    onClick={() =>
                      onCommitDraft({
                        ...draft,
                        overview: { ...draft.overview, summary: aiDraft.overview.summary },
                      })
                    }
                    className="text-[10.5px] text-primary hover:underline"
                  >
                    Revert to AI
                  </button>
                )}
              </div>
              <Textarea
                disabled={!canEdit}
                value={draft.overview.summary}
                onChange={(e) =>
                  onCommitDraft({
                    ...draft,
                    overview: { ...draft.overview, summary: e.target.value },
                  })
                }
                className="text-[12px] min-h-[84px] bg-background border-border"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <label className="text-[11px] text-muted-foreground">Business domain</label>
                <Input
                  disabled={!canEdit}
                  value={draft.overview.businessDomain}
                  onChange={(e) =>
                    onCommitDraft({
                      ...draft,
                      overview: { ...draft.overview, businessDomain: e.target.value },
                    })
                  }
                  className="h-8 text-xs bg-background"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-muted-foreground">Industry</label>
                <Input
                  disabled={!canEdit}
                  value={draft.additionalContext.industry}
                  onChange={(e) =>
                    onCommitDraft({
                      ...draft,
                      additionalContext: { ...draft.additionalContext, industry: e.target.value },
                    })
                  }
                  className="h-8 text-xs bg-background"
                />
              </div>
            </div>
            <div className="space-y-1">
              <label className="text-[11px] text-muted-foreground">Organization context</label>
              <Textarea
                disabled={!canEdit}
                value={draft.additionalContext.organizationDescription}
                onChange={(e) =>
                  onCommitDraft({
                    ...draft,
                    additionalContext: {
                      ...draft.additionalContext,
                      organizationDescription: e.target.value,
                    },
                  })
                }
                className="text-xs min-h-[72px] bg-background"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] text-muted-foreground">Calculation rules</label>
              <Textarea
                disabled={!canEdit}
                value={draft.additionalContext.calculationRules}
                onChange={(e) =>
                  onCommitDraft({
                    ...draft,
                    additionalContext: {
                      ...draft.additionalContext,
                      calculationRules: e.target.value,
                    },
                  })
                }
                className="text-xs min-h-[60px] bg-background"
              />
            </div>
          </div>
        )}

        {/* ── DOMAIN ── */}
        {parsedSelection?.kind === "domain" && (() => {
          const domainName = parsedSelection.rawId;
          const members = draft.tables.filter(
            (t) => (t.domain || "General").trim() === domainName.trim()
          );
          const allVerified = members.length > 0 && members.every((m) => m.verified);
          return (
            <div className="space-y-3">
              <div className="space-y-1">
                <label className="text-[11px] text-muted-foreground">Domain name</label>
                <div className="flex gap-1.5">
                  <Input
                    disabled={!canEdit}
                    value={domainRenameInput}
                    onChange={(e) => setDomainRenameInput(e.target.value)}
                    className="h-8 text-xs bg-background"
                  />
                  {canEdit && (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      className="h-8 text-[11.5px] px-3"
                      disabled={!domainRenameInput.trim() || domainRenameInput.trim() === domainName}
                      onClick={() => {
                        const nextName = domainRenameInput.trim();
                        onCommitDraft(
                          renameDomainInUnderstanding(draft, domainName, nextName),
                          `Renamed domain "${domainName}" → "${nextName}"`
                        );
                        onSelectNode(`domain::${nextName}`);
                      }}
                    >
                      Rename
                    </Button>
                  )}
                </div>
              </div>
              {canEdit && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="w-full h-8 text-[11.5px]"
                  onClick={() =>
                    onCommitDraft(
                      setDomainVerifiedInUnderstanding(draft, domainName, !allVerified),
                      `${!allVerified ? "Verified" : "Unverified"} ${domainName}`
                    )
                  }
                >
                  {allVerified ? "Unverify all tables" : `Verify all ${members.length} tables`}
                </Button>
              )}
              <div className="space-y-1 pt-2 border-t border-border">
                <p className="text-[11px] text-muted-foreground">Entities ({members.length})</p>
                {members.map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => onSelectNode(`table::${t.key}`)}
                    className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md hover:bg-secondary text-left"
                  >
                    <span className="truncate font-mono text-[11.5px]">
                      {graphConfig.nodeDisplayNames[t.key] || t.name}
                    </span>
                    {t.verified && <Check className="w-3 h-3 text-primary shrink-0" />}
                  </button>
                ))}
              </div>
            </div>
          );
        })()}

        {/* ── CUSTOM ENTITY ── */}
        {isCustomEntity && customEntity && (() => {
          const updateCustom = (patch: Partial<CustomEntityNode>) => {
            setGraphCfg({
              customEntities: graphConfig.customEntities.map((e) =>
                e.id === customEntity.id ? { ...e, ...patch } : e
              ),
            });
          };
          return (
            <div className="space-y-3">
              <div className="space-y-1">
                <label className="text-[11px] text-muted-foreground">Name</label>
                <Input
                  disabled={!canEdit}
                  value={customEntity.name}
                  onChange={(e) => updateCustom({ name: e.target.value })}
                  className="h-8 text-xs font-mono bg-background"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-muted-foreground">Display label</label>
                <Input
                  disabled={!canEdit}
                  value={customEntity.displayName}
                  onChange={(e) => updateCustom({ displayName: e.target.value })}
                  placeholder={customEntity.name}
                  className="h-8 text-xs bg-background"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="text-[11px] text-muted-foreground">Entity type</label>
                  <select
                    disabled={!canEdit}
                    value={customEntity.kind}
                    onChange={(e) =>
                      updateCustom({ kind: e.target.value as CustomEntityNode["kind"] })
                    }
                    className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs"
                  >
                    <option value="entity">Entity</option>
                    <option value="concept">Concept</option>
                    <option value="system">External System</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-muted-foreground">Domain</label>
                  <Input
                    disabled={!canEdit}
                    value={customEntity.domain}
                    onChange={(e) => updateCustom({ domain: e.target.value })}
                    className="h-8 text-xs bg-background"
                  />
                </div>
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-muted-foreground">Source table (optional)</label>
                <select
                  disabled={!canEdit}
                  value={customEntity.sourceTable}
                  onChange={(e) => updateCustom({ sourceTable: e.target.value })}
                  className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs"
                >
                  <option value="">None (logical concept)</option>
                  {draft.tables.map((t) => (
                    <option key={t.key} value={t.key}>
                      {t.key}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-muted-foreground">Description</label>
                <Textarea
                  disabled={!canEdit}
                  value={customEntity.description}
                  onChange={(e) => updateCustom({ description: e.target.value })}
                  className="text-xs min-h-[76px] bg-background"
                />
              </div>
              <div className="space-y-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-muted-foreground">Importance</span>
                  <span className="font-mono">{customEntity.importance}/5</span>
                </div>
                <input
                  type="range"
                  disabled={!canEdit}
                  min={1}
                  max={5}
                  value={customEntity.importance}
                  onChange={(e) => updateCustom({ importance: Number(e.target.value) })}
                  className="w-full accent-primary"
                />
              </div>
              <label className="flex items-center gap-2 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!canEdit}
                  checked={customEntity.verified}
                  onChange={(e) => updateCustom({ verified: e.target.checked })}
                  className="accent-primary"
                />
                Verified
              </label>
              {canEdit &&
                (confirmDeleteId === selectedNodeId ? (
                  <div className="flex gap-1.5 pt-2">
                    <Button
                      type="button"
                      variant="destructive"
                      size="sm"
                      className="flex-1 h-7 text-[11.5px]"
                      onClick={() => {
                        setGraphCfg({
                          customEntities: graphConfig.customEntities.filter(
                            (e) => e.id !== customEntity.id
                          ),
                        });
                        onClose();
                      }}
                    >
                      Confirm delete
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 text-[11.5px]"
                      onClick={() => setConfirmDeleteId(null)}
                    >
                      Cancel
                    </Button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(selectedNodeId!)}
                    className="w-full h-7 rounded-md text-[11.5px] text-muted-foreground hover:text-destructive hover:bg-secondary flex items-center justify-center gap-1.5"
                  >
                    <Trash2 className="w-3 h-3" /> Delete entity
                  </button>
                ))}
            </div>
          );
        })()}

        {/* ── TABLE (4 tabs: Overview | Properties | AI | Actions) ── */}
        {parsedSelection?.kind === "table" && (() => {
          const tbl = draft.tables.find((t) => t.key === parsedSelection.rawId);
          const origTbl = aiDraft.tables.find((t) => t.key === parsedSelection.rawId);
          if (!tbl) return null;

          const lowReasons = lowConfReasonsByNode.get(selectedNodeId!) ?? [];
          const refs = findNodeReferences(draft, tbl.key);
          const isExcluded = graphConfig.excludedTables.includes(tbl.key);
          const isPrimary = graphConfig.primaryEntities.includes(tbl.key);
          const isHidden = graphConfig.hiddenNodeIds.includes(selectedNodeId!);
          const importance = graphConfig.nodeImportance[tbl.key] ?? 3;
          const displayName = graphConfig.nodeDisplayNames[tbl.key] ?? "";
          const role = graphConfig.nodeRoles[tbl.key] ?? "";
          const customProps = graphConfig.customProperties[tbl.key] ?? [];
          const hiddenProps = new Set(graphConfig.hiddenProperties[tbl.key] ?? []);
          const importantProps = new Set(graphConfig.importantProperties[tbl.key] ?? []);

          if (tableTab === "overview") {
            return (
              <div className="space-y-3">
                {/* Compact stats strip */}
                <div className="grid grid-cols-3 gap-1.5 text-center">
                  <div className="rounded-md border border-border bg-card py-1.5">
                    <p className="text-[10px] text-muted-foreground">Links</p>
                    <p className="text-xs font-semibold tabular-nums">{refs.relationships.length}</p>
                  </div>
                  <div className="rounded-md border border-border bg-card py-1.5">
                    <p className="text-[10px] text-muted-foreground">Confidence</p>
                    <p className="text-xs font-semibold tabular-nums">
                      {tbl.verified ? "100%" : `${Math.round(tbl.confidence * 100)}%`}
                    </p>
                  </div>
                  <div className="rounded-md border border-border bg-card py-1.5">
                    <p className="text-[10px] text-muted-foreground">Source</p>
                    <p className="text-xs font-semibold">{tbl.verified ? "Verified" : "AI"}</p>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] text-muted-foreground">Display name</label>
                  <Input
                    disabled={!canEdit}
                    value={displayName}
                    placeholder={tbl.name}
                    onChange={(e) =>
                      setGraphCfg({
                        nodeDisplayNames: { ...graphConfig.nodeDisplayNames, [tbl.key]: e.target.value },
                      })
                    }
                    className="h-8 text-xs bg-background"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <label className="text-[11px] text-muted-foreground">Domain</label>
                    <Input
                      disabled={!canEdit}
                      list="kg-domain-options"
                      value={tbl.domain}
                      onChange={(e) =>
                        onCommitDraft(
                          updateTableInUnderstanding(draft, tbl.key, { domain: e.target.value })
                        )
                      }
                      className="h-8 text-xs bg-background"
                    />
                    <datalist id="kg-domain-options">
                      {domains.map((d) => (
                        <option key={d} value={d} />
                      ))}
                    </datalist>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] text-muted-foreground">Type</label>
                    <Input
                      disabled={!canEdit}
                      value={tbl.category}
                      onChange={(e) =>
                        onCommitDraft(
                          updateTableInUnderstanding(draft, tbl.key, { category: e.target.value })
                        )
                      }
                      className="h-8 text-xs bg-background"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <label className="text-[11px] text-muted-foreground">Description</label>
                    {origTbl && origTbl.purpose !== tbl.purpose && (
                      <button
                        type="button"
                        onClick={() => setShowOriginal((v) => !v)}
                        className="text-[10.5px] text-primary hover:underline"
                      >
                        {showOriginal ? "Hide original" : "Original AI"}
                      </button>
                    )}
                  </div>
                  <Textarea
                    disabled={!canEdit}
                    value={tbl.purpose}
                    onChange={(e) =>
                      onCommitDraft(
                        updateTableInUnderstanding(draft, tbl.key, { purpose: e.target.value })
                      )
                    }
                    className="text-xs min-h-[84px] bg-background"
                  />
                  {showOriginal && origTbl && (
                    <div className="rounded-md border border-border bg-secondary/50 p-2.5 text-[11px] space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="text-muted-foreground">Original AI draft</span>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() =>
                              onCommitDraft(
                                updateTableInUnderstanding(draft, tbl.key, {
                                  purpose: origTbl.purpose,
                                })
                              )
                            }
                            className="text-primary hover:underline"
                          >
                            Revert
                          </button>
                        )}
                      </div>
                      <p className="text-foreground/80 leading-snug">{origTbl.purpose}</p>
                    </div>
                  )}
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] text-muted-foreground">Notes</label>
                  <Textarea
                    disabled={!canEdit}
                    value={tbl.notes}
                    onChange={(e) =>
                      onCommitDraft(
                        updateTableInUnderstanding(draft, tbl.key, { notes: e.target.value })
                      )
                    }
                    placeholder="Additional context…"
                    className="text-xs min-h-[58px] bg-background"
                  />
                </div>

                <p className="text-[10.5px] font-mono text-muted-foreground">
                  Source table: {tbl.key}
                  {typeof tbl.rowCount === "number" ? ` · ~${tbl.rowCount.toLocaleString()} rows` : ""}
                </p>

                {lowReasons.length > 0 && !tbl.verified && (
                  <div className="rounded-md border border-amber-500/35 bg-amber-500/10 p-2.5 space-y-1 text-[11px]">
                    <p className="font-medium text-amber-600 dark:text-amber-300">
                      Low confidence ({Math.round(tbl.confidence * 100)}%)
                    </p>
                    <ul className="list-disc pl-4 space-y-0.5 text-amber-700 dark:text-amber-200/85">
                      {lowReasons.map((r, i) => (
                        <li key={i}>{r}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <label className="flex items-center gap-2 text-xs text-foreground cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    disabled={!canEdit}
                    checked={tbl.verified}
                    onChange={(e) =>
                      onCommitDraft(
                        updateTableInUnderstanding(draft, tbl.key, { verified: e.target.checked }),
                        `${e.target.checked ? "Verified" : "Unverified"} ${tbl.key}`
                      )
                    }
                    className="accent-primary"
                  />
                  Verified
                </label>
              </div>
            );
          }

          if (tableTab === "properties") {
            const filteredCols = tbl.columns.filter(
              (c) =>
                !colSearch.trim() ||
                c.name.toLowerCase().includes(colSearch.trim().toLowerCase()) ||
                c.businessMeaning.toLowerCase().includes(colSearch.trim().toLowerCase())
            );
            const unverifiedCols = tbl.columns.filter((c) => !c.verified).length;

            const toggleHiddenProp = (name: string) => {
              const next = hiddenProps.has(name)
                ? Array.from(hiddenProps).filter((x) => x !== name)
                : [...Array.from(hiddenProps), name];
              setGraphCfg({
                hiddenProperties: { ...graphConfig.hiddenProperties, [tbl.key]: next },
              });
            };
            const toggleImportantProp = (name: string) => {
              const next = importantProps.has(name)
                ? Array.from(importantProps).filter((x) => x !== name)
                : [...Array.from(importantProps), name];
              setGraphCfg({
                importantProperties: { ...graphConfig.importantProperties, [tbl.key]: next },
              });
            };

            return (
              <div className="space-y-3">
                <div className="flex items-center gap-1.5">
                  <div className="relative flex-1">
                    <Search className="w-3 h-3 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <Input
                      value={colSearch}
                      onChange={(e) => setColSearch(e.target.value)}
                      placeholder="Filter properties…"
                      className="h-7 pl-7 text-[11.5px] bg-background"
                    />
                  </div>
                  {canEdit && unverifiedCols > 0 && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 px-2 text-[11px] shrink-0"
                      onClick={() =>
                        onCommitDraft(
                          {
                            ...draft,
                            tables: draft.tables.map((t) =>
                              t.key === tbl.key
                                ? {
                                    ...t,
                                    columns: t.columns.map((c) => ({
                                      ...c,
                                      verified: true,
                                      confidence: 1,
                                    })),
                                  }
                                : t
                            ),
                          },
                          `Verified columns in ${tbl.name}`
                        )
                      }
                    >
                      Verify all
                    </Button>
                  )}
                </div>

                {/* Schema columns */}
                <div className="divide-y divide-border border border-border rounded-md overflow-hidden">
                  {filteredCols.map((col) => {
                    const colReasons = explainColumnConfidence(col);
                    const isImp = importantProps.has(col.name);
                    const isHid = hiddenProps.has(col.name);
                    return (
                      <div
                        key={col.name}
                        className={cn("p-2.5 bg-card space-y-1.5", isHid && "opacity-55")}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0 flex items-center gap-1.5 font-mono text-[11.5px]">
                            <span className="font-semibold truncate">{col.name}</span>
                            {col.isPrimaryKey && (
                              <span className="text-[9px] text-amber-500 border border-amber-500/40 px-1 rounded">
                                PK
                              </span>
                            )}
                            {col.isForeignKey && (
                              <span className="text-[9px] text-primary border border-primary/40 px-1 rounded">
                                FK
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {canEdit && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => toggleImportantProp(col.name)}
                                  title="Mark important"
                                  className={cn(
                                    "p-0.5 rounded hover:bg-secondary",
                                    isImp ? "text-amber-500" : "text-muted-foreground"
                                  )}
                                >
                                  <Star className={cn("w-3 h-3", isImp && "fill-amber-500")} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => toggleHiddenProp(col.name)}
                                  title={isHid ? "Show in minimal view" : "Hide in minimal view"}
                                  className="p-0.5 rounded text-muted-foreground hover:text-foreground hover:bg-secondary"
                                >
                                  {isHid ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                                </button>
                              </>
                            )}
                            <label className="inline-flex items-center gap-1 text-[10px] text-muted-foreground cursor-pointer ml-1">
                              <input
                                type="checkbox"
                                disabled={!canEdit}
                                checked={col.verified}
                                onChange={(e) =>
                                  onCommitDraft(
                                    updateColumnInUnderstanding(draft, tbl.key, col.name, {
                                      verified: e.target.checked,
                                    })
                                  )
                                }
                                className="accent-primary"
                              />
                              OK
                            </label>
                          </div>
                        </div>
                        <p className="text-[10px] font-mono text-muted-foreground">{col.dataType}</p>
                        <Input
                          disabled={!canEdit}
                          value={col.businessMeaning}
                          placeholder="Meaning…"
                          onChange={(e) =>
                            onCommitDraft(
                              updateColumnInUnderstanding(draft, tbl.key, col.name, {
                                businessMeaning: e.target.value,
                              })
                            )
                          }
                          className="h-7 text-[11.5px] bg-background"
                        />
                        <div className="grid grid-cols-2 gap-1.5">
                          <select
                            disabled={!canEdit}
                            value={col.semanticType}
                            onChange={(e) =>
                              onCommitDraft(
                                updateColumnInUnderstanding(draft, tbl.key, col.name, {
                                  semanticType: e.target.value,
                                })
                              )
                            }
                            className="h-6 rounded border border-input bg-background text-[10.5px] px-1.5"
                          >
                            {SEMANTIC_TYPES.map((st) => (
                              <option key={st} value={st}>
                                {st.replace(/_/g, " ")}
                              </option>
                            ))}
                          </select>
                          <select
                            disabled={!canEdit}
                            value={col.sensitivity}
                            onChange={(e) =>
                              onCommitDraft(
                                updateColumnInUnderstanding(draft, tbl.key, col.name, {
                                  sensitivity: e.target.value as
                                    | "none"
                                    | "internal"
                                    | "pii"
                                    | "sensitive",
                                })
                              )
                            }
                            className="h-6 rounded border border-input bg-background text-[10.5px] px-1.5"
                          >
                            <option value="none">Public</option>
                            <option value="internal">Internal</option>
                            <option value="pii">PII</option>
                            <option value="sensitive">Sensitive</option>
                          </select>
                        </div>
                        {colReasons.length > 0 && !col.verified && (
                          <p className="text-[10px] text-amber-600 dark:text-amber-300 leading-snug">
                            {colReasons[0]}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Custom Properties */}
                <div className="space-y-2 pt-2 border-t border-border">
                  <p className="text-[11px] font-semibold">Custom properties</p>
                  {customProps.map((prop) => (
                    <div
                      key={prop.id}
                      className="rounded-md border border-border bg-card p-2 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <Input
                          disabled={!canEdit}
                          value={prop.name}
                          onChange={(e) =>
                            setGraphCfg({
                              customProperties: {
                                ...graphConfig.customProperties,
                                [tbl.key]: customProps.map((p) =>
                                  p.id === prop.id ? { ...p, name: e.target.value } : p
                                ),
                              },
                            })
                          }
                          className="h-6 text-[11px] font-mono bg-background flex-1"
                        />
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() =>
                              setGraphCfg({
                                customProperties: {
                                  ...graphConfig.customProperties,
                                  [tbl.key]: customProps.filter((p) => p.id !== prop.id),
                                },
                              })
                            }
                            className="text-muted-foreground hover:text-destructive p-0.5"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                      <Input
                        disabled={!canEdit}
                        value={prop.description}
                        placeholder="Description…"
                        onChange={(e) =>
                          setGraphCfg({
                            customProperties: {
                              ...graphConfig.customProperties,
                              [tbl.key]: customProps.map((p) =>
                                p.id === prop.id ? { ...p, description: e.target.value } : p
                              ),
                            },
                          })
                        }
                        className="h-6 text-[11px] bg-background"
                      />
                    </div>
                  ))}
                  {canEdit && (
                    <div className="flex gap-1">
                      <Input
                        value={newPropName}
                        onChange={(e) => setNewPropName(e.target.value)}
                        placeholder="Add property…"
                        className="h-7 text-[11.5px] bg-background flex-1"
                      />
                      <select
                        value={newPropType}
                        onChange={(e) => setNewPropType(e.target.value)}
                        className="h-7 rounded border border-input bg-background text-[10.5px] px-1.5"
                      >
                        <option value="text">text</option>
                        <option value="number">number</option>
                        <option value="date">date</option>
                        <option value="boolean">bool</option>
                      </select>
                      <Button
                        type="button"
                        size="sm"
                        disabled={!newPropName.trim()}
                        className="h-7 px-2"
                        onClick={() => {
                          const prop: CustomProperty = {
                            id: `prop-${crypto.randomUUID().slice(0, 8)}`,
                            name: newPropName.trim(),
                            displayLabel: newPropName.trim(),
                            dataType: newPropType,
                            description: "",
                            important: false,
                            hiddenInMinimal: false,
                          };
                          setGraphCfg({
                            customProperties: {
                              ...graphConfig.customProperties,
                              [tbl.key]: [...customProps, prop],
                            },
                          });
                          setNewPropName("");
                        }}
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  )}
                </div>
              </div>
            );
          }

          if (tableTab === "ai") {
            return (
              <div className="space-y-3.5">
                <div className="rounded-md border border-border bg-card p-3 space-y-1.5 text-[11.5px]">
                  <p className="font-semibold text-foreground">What AI understands</p>
                  <p className="text-muted-foreground leading-relaxed">{tbl.purpose}</p>
                  <p className="text-[10.5px] text-muted-foreground pt-1">
                    Connected to {refs.relationships.length} relation(s), {refs.metrics.length}{" "}
                    metric(s), and {refs.rules.length} rule(s) for retrieval and SQL planning.
                  </p>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] text-muted-foreground">Role in database</label>
                  <Input
                    disabled={!canEdit}
                    value={role}
                    placeholder="e.g. Primary fact table, dimension, audit log"
                    onChange={(e) =>
                      setGraphCfg({
                        nodeRoles: { ...graphConfig.nodeRoles, [tbl.key]: e.target.value },
                      })
                    }
                    className="h-8 text-xs bg-background"
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-muted-foreground">Importance weighting</span>
                    <span className="font-mono">{importance}/5</span>
                  </div>
                  <input
                    type="range"
                    disabled={!canEdit}
                    min={1}
                    max={5}
                    value={importance}
                    onChange={(e) =>
                      setGraphCfg({
                        nodeImportance: {
                          ...graphConfig.nodeImportance,
                          [tbl.key]: Number(e.target.value),
                        },
                      })
                    }
                    className="w-full accent-primary"
                  />
                </div>

                <label className="flex items-center justify-between gap-2 text-xs cursor-pointer rounded-md border border-border bg-card px-3 py-2">
                  <span>Primary entity</span>
                  <input
                    type="checkbox"
                    disabled={!canEdit}
                    checked={isPrimary}
                    onChange={() =>
                      setGraphCfg({
                        primaryEntities: toggleTableInArray(graphConfig.primaryEntities, tbl.key),
                      })
                    }
                    className="accent-primary"
                  />
                </label>

                <label className="flex items-center justify-between gap-2 text-xs cursor-pointer rounded-md border border-border bg-card px-3 py-2">
                  <div>
                    <p className="font-medium">Include in AI reasoning</p>
                    <p className="text-[10px] text-muted-foreground">Affects Chat, RAG &amp; SQL</p>
                  </div>
                  <input
                    type="checkbox"
                    disabled={!canEdit}
                    checked={!isExcluded}
                    onChange={() =>
                      setGraphCfg({
                        excludedTables: toggleTableInArray(graphConfig.excludedTables, tbl.key),
                      })
                    }
                    className="accent-primary"
                  />
                </label>

                {origTbl && (origTbl.purpose !== tbl.purpose || origTbl.domain !== tbl.domain) && (
                  <div className="rounded-md border border-border bg-secondary/40 p-2.5 space-y-1 text-[11px]">
                    <div className="flex items-center justify-between">
                      <span className="font-medium">Edited vs original AI</span>
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() =>
                            onCommitDraft(
                              updateTableInUnderstanding(draft, tbl.key, {
                                purpose: origTbl.purpose,
                                domain: origTbl.domain,
                              }),
                              `Reverted ${tbl.name} to AI draft`
                            )
                          }
                          className="text-primary hover:underline"
                        >
                          Revert
                        </button>
                      )}
                    </div>
                    <p className="text-muted-foreground line-through">{origTbl.purpose}</p>
                  </div>
                )}
              </div>
            );
          }

          // Actions tab
          return (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 text-[11px] gap-1.5"
                  onClick={() => onExpandNeighborhood(selectedNodeId!)}
                >
                  <ArrowRight className="w-3 h-3" />
                  Expand links
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 text-[11px] gap-1.5"
                  onClick={() => setShowRefs((v) => !v)}
                >
                  <Search className="w-3 h-3" />
                  Find refs ({refs.relationships.length + refs.metrics.length + refs.rules.length})
                </Button>
                {canEdit && (
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 text-[11px] gap-1.5"
                      onClick={() => {
                        const copy: CustomEntityNode = {
                          id: crypto.randomUUID().slice(0, 8),
                          name: `${tbl.name}_copy`,
                          displayName: `${displayName || tbl.name} (copy)`,
                          kind: "entity",
                          domain: tbl.domain,
                          description: tbl.purpose,
                          sourceTable: tbl.key,
                          importance,
                          confidence: 1,
                          verified: false,
                          properties: [],
                        };
                        setGraphCfg({
                          customEntities: [...graphConfig.customEntities, copy],
                        });
                        onSelectNode(`custom::${copy.id}`);
                        toast.success("Duplicated entity");
                      }}
                    >
                      <Copy className="w-3 h-3" />
                      Duplicate
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 text-[11px] gap-1.5"
                      onClick={() => {
                        const next = isHidden
                          ? graphConfig.hiddenNodeIds.filter((id) => id !== selectedNodeId)
                          : [...graphConfig.hiddenNodeIds, selectedNodeId!];
                        setGraphCfg({ hiddenNodeIds: next });
                        toast.info(isHidden ? "Entity visible" : "Hidden from canvas");
                      }}
                    >
                      {isHidden ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                      {isHidden ? "Unhide" : "Hide"}
                    </Button>
                  </>
                )}
              </div>

              {showRefs && (
                <div className="rounded-md border border-border bg-card p-2.5 space-y-2 text-[11px]">
                  <p className="font-semibold">References</p>
                  {refs.relationships.length === 0 &&
                    refs.metrics.length === 0 &&
                    refs.rules.length === 0 && (
                      <p className="text-muted-foreground">No incoming references.</p>
                    )}
                  {refs.relationships.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => onSelectRel(r.id)}
                      className="w-full text-left truncate font-mono text-muted-foreground hover:text-foreground"
                    >
                      ↔ {r.sourceTable.split(".").pop()}.{r.sourceColumn} →{" "}
                      {r.targetTable.split(".").pop()}.{r.targetColumn}
                    </button>
                  ))}
                  {refs.metrics.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => onSelectNode(`metric::${m.id}`)}
                      className="w-full text-left truncate text-sky-500 hover:underline"
                    >
                      ∑ {m.name}
                    </button>
                  ))}
                  {refs.rules.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => onSelectNode(`rule::${r.id}`)}
                      className="w-full text-left truncate text-violet-500 hover:underline"
                    >
                      § {r.title}
                    </button>
                  ))}
                </div>
              )}

              {/* Merge with another table */}
              {canEdit && draft.tables.length > 1 && (
                <div className="rounded-md border border-border bg-card p-3 space-y-2">
                  <p className="text-[11px] font-semibold flex items-center gap-1.5">
                    <GitMerge className="w-3.5 h-3.5 text-primary" />
                    Merge into another entity
                  </p>
                  <select
                    value={mergeTargetKey}
                    onChange={(e) => setMergeTargetKey(e.target.value)}
                    className="w-full h-8 rounded border border-input bg-background px-2 text-xs"
                  >
                    <option value="">Choose target…</option>
                    {draft.tables
                      .filter((t) => t.key !== tbl.key)
                      .map((t) => (
                        <option key={t.key} value={t.key}>
                          {t.key}
                        </option>
                      ))}
                  </select>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={!mergeTargetKey}
                    className="w-full h-7 text-[11px]"
                    onClick={() => {
                      const next = mergeTablesInDraft(draft, tbl.key, mergeTargetKey);
                      onCommitDraft(next, `Merged ${tbl.name} into ${mergeTargetKey}`);
                      onSelectNode(`table::${mergeTargetKey}`);
                      toast.success("Entities merged");
                    }}
                  >
                    Merge &amp; re-link
                  </Button>
                </div>
              )}

              {/* Split entity */}
              {canEdit && tbl.columns.length > 1 && (
                <div className="rounded-md border border-border bg-card p-3 space-y-2">
                  <p className="text-[11px] font-semibold flex items-center gap-1.5">
                    <Split className="w-3.5 h-3.5 text-primary" />
                    Split columns into entity
                  </p>
                  <Input
                    value={splitName}
                    onChange={(e) => setSplitName(e.target.value)}
                    placeholder="New entity name…"
                    className="h-7 text-xs bg-background"
                  />
                  <div className="max-h-28 overflow-y-auto space-y-1">
                    {tbl.columns.map((c) => (
                      <label
                        key={c.name}
                        className="flex items-center gap-2 text-[11px] font-mono cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={splitCols.includes(c.name)}
                          onChange={() =>
                            setSplitCols((prev) =>
                              prev.includes(c.name)
                                ? prev.filter((x) => x !== c.name)
                                : [...prev, c.name]
                            )
                          }
                          className="accent-primary"
                        />
                        {c.name}
                      </label>
                    ))}
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={!splitName.trim() || splitCols.length === 0}
                    className="w-full h-7 text-[11px]"
                    onClick={() => {
                      const res = splitTableInDraft(draft, tbl.key, splitName, splitCols);
                      onCommitDraft(res.draft, `Split ${splitName} from ${tbl.name}`);
                      onSelectNode(`table::${res.newTableKey}`);
                      setSplitName("");
                      setSplitCols([]);
                      toast.success("Created split entity");
                    }}
                  >
                    Split selected ({splitCols.length})
                  </Button>
                </div>
              )}

              {/* Delete from graph with impact warning */}
              {canEdit && (
                <div className="pt-2 border-t border-border">
                  {confirmDeleteId === selectedNodeId ? (
                    <div className="rounded-md border border-destructive/40 bg-destructive/10 p-2.5 space-y-2 text-[11px]">
                      <p className="text-destructive font-medium">
                        Impacts {refs.relationships.length} relation(s), {refs.metrics.length}{" "}
                        metric(s), {refs.rules.length} rule(s).
                      </p>
                      <div className="flex gap-1.5">
                        <Button
                          type="button"
                          variant="destructive"
                          size="sm"
                          className="flex-1 h-7 text-[11px]"
                          onClick={() => {
                            onCommitDraft(
                              deleteNodeFromUnderstanding(draft, selectedNodeId!),
                              `Removed entity ${tbl.name}`
                            );
                            onClose();
                          }}
                        >
                          Confirm remove
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 text-[11px]"
                          onClick={() => setConfirmDeleteId(null)}
                        >
                          Cancel
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(selectedNodeId!)}
                      className="w-full h-8 rounded-md text-[11.5px] text-muted-foreground hover:text-destructive hover:bg-secondary flex items-center justify-center gap-1.5"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Remove from graph
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })()}

        {/* ── RELATIONSHIP INSPECTOR ── */}
        {selectedRel && (() => {
          const srcCols = draft.tables.find((t) => t.key === selectedRel.sourceTable)?.columns ?? [];
          const tgtCols = draft.tables.find((t) => t.key === selectedRel.targetTable)?.columns ?? [];
          const relDisabled = graphConfig.disabledRelIds.includes(selectedRel.id);
          const relDisplay = graphConfig.relDisplayNames[selectedRel.id] ?? "";
          const relImp = graphConfig.relImportance[selectedRel.id] ?? 3;
          const relBidi = Boolean(graphConfig.relBidirectional[selectedRel.id]);
          const relEvidence = graphConfig.relEvidence[selectedRel.id] ?? "";
          const patchRel = (patch: Partial<UnderstandingRelationship>) =>
            onCommitDraft(upsertRelationshipInUnderstanding(draft, { ...selectedRel, ...patch }));

          return (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-[11px]">
                <span className="px-2 py-0.5 rounded bg-secondary text-foreground font-medium">
                  {selectedRel.source === "verified_db"
                    ? "Foreign key"
                    : selectedRel.source === "ai_inferred"
                      ? "AI inferred"
                      : "Manual"}
                </span>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() =>
                      patchRel({
                        sourceTable: selectedRel.targetTable,
                        sourceColumn: selectedRel.targetColumn,
                        targetTable: selectedRel.sourceTable,
                        targetColumn: selectedRel.sourceColumn,
                      })
                    }
                    className="inline-flex items-center gap-1 text-primary hover:underline"
                  >
                    <ArrowLeftRight className="w-3 h-3" />
                    Flip direction
                  </button>
                )}
              </div>

              <div className="space-y-1">
                <label className="text-[11px] text-muted-foreground">Display label</label>
                <Input
                  disabled={!canEdit}
                  value={relDisplay}
                  placeholder={selectedRel.relationType.replace(/_/g, " ")}
                  onChange={(e) =>
                    setGraphCfg({
                      relDisplayNames: {
                        ...graphConfig.relDisplayNames,
                        [selectedRel.id]: e.target.value,
                      },
                    })
                  }
                  className="h-8 text-xs bg-background"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="text-[11px] text-muted-foreground">Source table</label>
                  <select
                    disabled={!canEdit}
                    value={selectedRel.sourceTable}
                    onChange={(e) => {
                      const nt = draft.tables.find((t) => t.key === e.target.value);
                      patchRel({
                        sourceTable: e.target.value,
                        sourceColumn: nt?.columns[0]?.name ?? selectedRel.sourceColumn,
                      });
                    }}
                    className="w-full h-8 rounded border border-input bg-background text-[11px] px-2"
                  >
                    {draft.tables.map((t) => (
                      <option key={t.key} value={t.key}>
                        {t.key}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-muted-foreground">Source column</label>
                  <select
                    disabled={!canEdit}
                    value={selectedRel.sourceColumn}
                    onChange={(e) => patchRel({ sourceColumn: e.target.value })}
                    className="w-full h-8 rounded border border-input bg-background text-[11px] font-mono px-2"
                  >
                    {srcCols.map((c) => (
                      <option key={c.name} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-muted-foreground">Target table</label>
                  <select
                    disabled={!canEdit}
                    value={selectedRel.targetTable}
                    onChange={(e) => {
                      const nt = draft.tables.find((t) => t.key === e.target.value);
                      patchRel({
                        targetTable: e.target.value,
                        targetColumn:
                          nt?.columns.find((c) => c.isPrimaryKey)?.name ??
                          nt?.columns[0]?.name ??
                          selectedRel.targetColumn,
                      });
                    }}
                    className="w-full h-8 rounded border border-input bg-background text-[11px] px-2"
                  >
                    {draft.tables.map((t) => (
                      <option key={t.key} value={t.key}>
                        {t.key}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-muted-foreground">Target column</label>
                  <select
                    disabled={!canEdit}
                    value={selectedRel.targetColumn}
                    onChange={(e) => patchRel({ targetColumn: e.target.value })}
                    className="w-full h-8 rounded border border-input bg-background text-[11px] font-mono px-2"
                  >
                    {tgtCols.map((c) => (
                      <option key={c.name} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] text-muted-foreground">Cardinality</label>
                <div className="grid grid-cols-4 gap-1">
                  {(
                    [
                      { k: "one_to_one", label: "1:1" },
                      { k: "one_to_many", label: "1:N" },
                      { k: "many_to_one", label: "N:1" },
                      { k: "many_to_many", label: "N:M" },
                    ] as const
                  ).map((c) => (
                    <button
                      key={c.k}
                      type="button"
                      disabled={!canEdit}
                      onClick={() => patchRel({ relationType: c.k })}
                      className={cn(
                        "h-7 rounded border font-mono text-[11px]",
                        selectedRel.relationType === c.k
                          ? "border-primary/50 bg-primary/10 text-foreground"
                          : "border-border text-muted-foreground"
                      )}
                    >
                      {c.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-muted-foreground">Importance</span>
                  <span className="font-mono">{relImp}/5</span>
                </div>
                <input
                  type="range"
                  disabled={!canEdit}
                  min={1}
                  max={5}
                  value={relImp}
                  onChange={(e) =>
                    setGraphCfg({
                      relImportance: {
                        ...graphConfig.relImportance,
                        [selectedRel.id]: Number(e.target.value),
                      },
                    })
                  }
                  className="w-full accent-primary"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[11px] text-muted-foreground">Description</label>
                <Textarea
                  disabled={!canEdit}
                  value={selectedRel.meaning}
                  onChange={(e) => patchRel({ meaning: e.target.value })}
                  className="text-xs min-h-[60px] bg-background"
                />
              </div>

              {(selectedRel.source === "ai_inferred" || relEvidence) && (
                <div className="space-y-1">
                  <label className="text-[11px] text-muted-foreground">Reasoning / evidence</label>
                  <Textarea
                    disabled={!canEdit}
                    value={relEvidence}
                    placeholder="Why does this relationship exist?"
                    onChange={(e) =>
                      setGraphCfg({
                        relEvidence: {
                          ...graphConfig.relEvidence,
                          [selectedRel.id]: e.target.value,
                        },
                      })
                    }
                    className="text-xs min-h-[50px] bg-background"
                  />
                </div>
              )}

              <div className="space-y-1.5 pt-1">
                <label className="flex items-center justify-between text-xs cursor-pointer rounded border border-border bg-card px-2.5 py-2">
                  <span>Use in AI reasoning</span>
                  <input
                    type="checkbox"
                    disabled={!canEdit}
                    checked={!relDisabled}
                    onChange={() =>
                      setGraphCfg({
                        disabledRelIds: relDisabled
                          ? graphConfig.disabledRelIds.filter((id) => id !== selectedRel.id)
                          : [...graphConfig.disabledRelIds, selectedRel.id],
                      })
                    }
                    className="accent-primary"
                  />
                </label>
                <label className="flex items-center justify-between text-xs cursor-pointer px-1">
                  <span>Bidirectional</span>
                  <input
                    type="checkbox"
                    disabled={!canEdit}
                    checked={relBidi}
                    onChange={(e) =>
                      setGraphCfg({
                        relBidirectional: {
                          ...graphConfig.relBidirectional,
                          [selectedRel.id]: e.target.checked,
                        },
                      })
                    }
                    className="accent-primary"
                  />
                </label>
                <label className="flex items-center justify-between text-xs cursor-pointer px-1">
                  <span>Verified</span>
                  <input
                    type="checkbox"
                    disabled={!canEdit}
                    checked={selectedRel.verified}
                    onChange={(e) => patchRel({ verified: e.target.checked })}
                    className="accent-primary"
                  />
                </label>
              </div>

              {canEdit &&
                (confirmDeleteId === selectedRel.id ? (
                  <div className="flex gap-1.5 pt-2">
                    <Button
                      type="button"
                      variant="destructive"
                      size="sm"
                      className="flex-1 h-7 text-[11px]"
                      onClick={() => {
                        onCommitDraft(
                          deleteRelationshipFromUnderstanding(draft, selectedRel.id),
                          `Removed ${selectedRel.sourceTable}.${selectedRel.sourceColumn} → ${selectedRel.targetTable}.${selectedRel.targetColumn}`
                        );
                        onClose();
                      }}
                    >
                      Confirm delete
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 text-[11px]"
                      onClick={() => setConfirmDeleteId(null)}
                    >
                      Cancel
                    </Button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(selectedRel.id)}
                    className="w-full h-8 rounded-md text-[11.5px] text-muted-foreground hover:text-destructive hover:bg-secondary flex items-center justify-center gap-1.5"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Delete relationship
                  </button>
                ))}
            </div>
          );
        })()}

        {/* ── METRIC ── */}
        {parsedSelection?.kind === "metric" && (() => {
          const metric = draft.metrics.find((m) => m.id === parsedSelection.rawId);
          if (!metric) return null;
          const updateMetric = (patch: Partial<typeof metric>) =>
            onCommitDraft({
              ...draft,
              metrics: draft.metrics.map((m) => (m.id === metric.id ? { ...m, ...patch } : m)),
            });
          return (
            <div className="space-y-3">
              <div className="space-y-1">
                <label className="text-[11px] text-muted-foreground">Name</label>
                <Input disabled={!canEdit} value={metric.name} onChange={(e) => updateMetric({ name: e.target.value })} className="h-8 text-xs bg-background" />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-muted-foreground">Definition</label>
                <Textarea disabled={!canEdit} value={metric.definition} onChange={(e) => updateMetric({ definition: e.target.value })} className="text-xs min-h-[68px] bg-background" />
              </div>
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] text-muted-foreground">SQL Formula</label>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(metric.formulaSql);
                      toast.success("Copied");
                    }}
                    className="inline-flex items-center gap-1 text-[10.5px] text-primary hover:underline"
                  >
                    <Copy className="w-2.5 h-2.5" /> Copy
                  </button>
                </div>
                <Textarea disabled={!canEdit} value={metric.formulaSql} onChange={(e) => updateMetric({ formulaSql: e.target.value })} className="text-[11px] font-mono min-h-[68px] bg-background" />
              </div>
              <div className="space-y-1.5">
                <p className="text-[11px] text-muted-foreground">Source tables</p>
                <div className="flex flex-wrap gap-1">
                  {draft.tables.map((t) => {
                    const linked = metric.sourceTables.includes(t.key);
                    return (
                      <button
                        key={t.key}
                        type="button"
                        disabled={!canEdit}
                        onClick={() => updateMetric({ sourceTables: toggleTableInArray(metric.sourceTables, t.key) })}
                        className={cn(
                          "px-2 py-0.5 rounded border text-[11px] font-mono",
                          linked
                            ? "bg-sky-500/15 border-sky-500/40 text-sky-600 dark:text-sky-300"
                            : "border-border text-muted-foreground hover:text-foreground"
                        )}
                      >
                        {t.name}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="flex items-center justify-between pt-1">
                <label className="flex items-center gap-2 text-xs cursor-pointer">
                  <input type="checkbox" disabled={!canEdit} checked={metric.included} onChange={(e) => updateMetric({ included: e.target.checked })} className="accent-primary" />
                  Active
                </label>
                <label className="flex items-center gap-2 text-xs cursor-pointer">
                  <input type="checkbox" disabled={!canEdit} checked={metric.verified} onChange={(e) => updateMetric({ verified: e.target.checked, confidence: e.target.checked ? 1 : metric.confidence })} className="accent-primary" />
                  Verified
                </label>
              </div>
              {canEdit &&
                (confirmDeleteId === selectedNodeId ? (
                  <div className="flex gap-1.5">
                    <Button type="button" variant="destructive" size="sm" className="flex-1 h-7 text-[11px]" onClick={() => { onCommitDraft(deleteNodeFromUnderstanding(draft, selectedNodeId!), `Deleted "${metric.name}"`); onClose(); }}>
                      Confirm delete
                    </Button>
                    <Button type="button" variant="ghost" size="sm" className="h-7 text-[11px]" onClick={() => setConfirmDeleteId(null)}>
                      Cancel
                    </Button>
                  </div>
                ) : (
                  <button type="button" onClick={() => setConfirmDeleteId(selectedNodeId!)} className="w-full h-7 rounded-md text-[11.5px] text-muted-foreground hover:text-destructive hover:bg-secondary flex items-center justify-center gap-1.5">
                    <Trash2 className="w-3 h-3" /> Delete
                  </button>
                ))}
            </div>
          );
        })()}

        {/* ── RULE ── */}
        {parsedSelection?.kind === "rule" && (() => {
          const rule = draft.rules.find((r) => r.id === parsedSelection.rawId);
          if (!rule) return null;
          const updateRule = (patch: Partial<typeof rule>) =>
            onCommitDraft({
              ...draft,
              rules: draft.rules.map((r) => (r.id === rule.id ? { ...r, ...patch } : r)),
            });
          return (
            <div className="space-y-3">
              <div className="space-y-1">
                <label className="text-[11px] text-muted-foreground">Title</label>
                <Input disabled={!canEdit} value={rule.title} onChange={(e) => updateRule({ title: e.target.value })} className="h-8 text-xs bg-background" />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-muted-foreground">Description</label>
                <Textarea disabled={!canEdit} value={rule.description} onChange={(e) => updateRule({ description: e.target.value })} className="text-xs min-h-[88px] bg-background" />
              </div>
              <div className="space-y-1.5">
                <p className="text-[11px] text-muted-foreground">Related tables</p>
                <div className="flex flex-wrap gap-1">
                  {draft.tables.map((t) => {
                    const linked = rule.relatedTables.includes(t.key);
                    return (
                      <button
                        key={t.key}
                        type="button"
                        disabled={!canEdit}
                        onClick={() => updateRule({ relatedTables: toggleTableInArray(rule.relatedTables, t.key) })}
                        className={cn(
                          "px-2 py-0.5 rounded border text-[11px] font-mono",
                          linked
                            ? "bg-violet-500/15 border-violet-500/40 text-violet-600 dark:text-violet-300"
                            : "border-border text-muted-foreground hover:text-foreground"
                        )}
                      >
                        {t.name}
                      </button>
                    );
                  })}
                </div>
              </div>
              <label className="flex items-center gap-2 text-xs cursor-pointer">
                <input type="checkbox" disabled={!canEdit} checked={rule.verified} onChange={(e) => updateRule({ verified: e.target.checked, confidence: e.target.checked ? 1 : rule.confidence })} className="accent-primary" />
                Verified
              </label>
              {canEdit &&
                (confirmDeleteId === selectedNodeId ? (
                  <div className="flex gap-1.5">
                    <Button type="button" variant="destructive" size="sm" className="flex-1 h-7 text-[11px]" onClick={() => { onCommitDraft(deleteNodeFromUnderstanding(draft, selectedNodeId!), `Deleted "${rule.title}"`); onClose(); }}>
                      Confirm delete
                    </Button>
                    <Button type="button" variant="ghost" size="sm" className="h-7 text-[11px]" onClick={() => setConfirmDeleteId(null)}>
                      Cancel
                    </Button>
                  </div>
                ) : (
                  <button type="button" onClick={() => setConfirmDeleteId(selectedNodeId!)} className="w-full h-7 rounded-md text-[11.5px] text-muted-foreground hover:text-destructive hover:bg-secondary flex items-center justify-center gap-1.5">
                    <Trash2 className="w-3 h-3" /> Delete
                  </button>
                ))}
            </div>
          );
        })()}

        {/* ── TERM ── */}
        {parsedSelection?.kind === "term" && (() => {
          const term = draft.additionalContext.terminology.find((t) => t.id === parsedSelection.rawId);
          if (!term) return null;
          const updateTerm = (patch: Partial<typeof term>) =>
            onCommitDraft({
              ...draft,
              additionalContext: {
                ...draft.additionalContext,
                terminology: draft.additionalContext.terminology.map((t) =>
                  t.id === term.id ? { ...t, ...patch } : t
                ),
              },
            });
          return (
            <div className="space-y-3">
              <div className="space-y-1">
                <label className="text-[11px] text-muted-foreground">Term</label>
                <Input disabled={!canEdit} value={term.term} onChange={(e) => updateTerm({ term: e.target.value })} className="h-8 text-xs bg-background" />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-muted-foreground">Definition</label>
                <Textarea disabled={!canEdit} value={term.definition} onChange={(e) => updateTerm({ definition: e.target.value })} className="text-xs min-h-[84px] bg-background" />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-muted-foreground">Synonyms</label>
                <Input
                  disabled={!canEdit}
                  value={term.synonyms.join(", ")}
                  onChange={(e) =>
                    updateTerm({
                      synonyms: e.target.value
                        .split(",")
                        .map((s) => s.trim())
                        .filter(Boolean),
                    })
                  }
                  placeholder="Comma-separated"
                  className="h-8 text-xs bg-background"
                />
              </div>
              {canEdit &&
                (confirmDeleteId === selectedNodeId ? (
                  <div className="flex gap-1.5">
                    <Button type="button" variant="destructive" size="sm" className="flex-1 h-7 text-[11px]" onClick={() => { onCommitDraft(deleteNodeFromUnderstanding(draft, selectedNodeId!), `Deleted "${term.term}"`); onClose(); }}>
                      Confirm delete
                    </Button>
                    <Button type="button" variant="ghost" size="sm" className="h-7 text-[11px]" onClick={() => setConfirmDeleteId(null)}>
                      Cancel
                    </Button>
                  </div>
                ) : (
                  <button type="button" onClick={() => setConfirmDeleteId(selectedNodeId!)} className="w-full h-7 rounded-md text-[11.5px] text-muted-foreground hover:text-destructive hover:bg-secondary flex items-center justify-center gap-1.5">
                    <Trash2 className="w-3 h-3" /> Delete
                  </button>
                ))}
            </div>
          );
        })()}

        {/* ── AMBIGUITY / QUESTION ── */}
        {parsedSelection?.kind === "ambiguity" && (() => {
          const amb = draft.ambiguities.find((a) => a.id === parsedSelection.rawId);
          if (!amb) return null;
          const updateAmb = (patch: Partial<typeof amb>) =>
            onCommitDraft({
              ...draft,
              ambiguities: draft.ambiguities.map((a) => (a.id === amb.id ? { ...a, ...patch } : a)),
            });
          return (
            <div className="space-y-3">
              <div className="space-y-1">
                <label className="text-[11px] text-muted-foreground">Target</label>
                <Input disabled={!canEdit} value={amb.target} onChange={(e) => updateAmb({ target: e.target.value })} className="h-8 text-xs font-mono bg-background" />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-muted-foreground">Question</label>
                <Textarea disabled={!canEdit} value={amb.question} onChange={(e) => updateAmb({ question: e.target.value })} className="text-xs min-h-[68px] bg-background" />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-muted-foreground">Answer</label>
                <Textarea
                  disabled={!canEdit}
                  value={amb.answer}
                  onChange={(e) =>
                    updateAmb({
                      answer: e.target.value,
                      status: e.target.value.trim() ? "answered" : amb.status,
                    })
                  }
                  className="text-xs min-h-[84px] bg-background"
                />
              </div>
              <div className="grid grid-cols-3 gap-1">
                {(["open", "answered", "skipped"] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    disabled={!canEdit}
                    onClick={() => updateAmb({ status: st })}
                    className={cn(
                      "h-7 rounded border text-[11px] font-medium capitalize",
                      amb.status === st
                        ? "bg-secondary border-primary/50 text-foreground"
                        : "border-border text-muted-foreground"
                    )}
                  >
                    {st}
                  </button>
                ))}
              </div>
              {canEdit &&
                (confirmDeleteId === selectedNodeId ? (
                  <div className="flex gap-1.5">
                    <Button type="button" variant="destructive" size="sm" className="flex-1 h-7 text-[11px]" onClick={() => { onCommitDraft(deleteNodeFromUnderstanding(draft, selectedNodeId!), `Removed question for ${amb.target}`); onClose(); }}>
                      Confirm delete
                    </Button>
                    <Button type="button" variant="ghost" size="sm" className="h-7 text-[11px]" onClick={() => setConfirmDeleteId(null)}>
                      Cancel
                    </Button>
                  </div>
                ) : (
                  <button type="button" onClick={() => setConfirmDeleteId(selectedNodeId!)} className="w-full h-7 rounded-md text-[11.5px] text-muted-foreground hover:text-destructive hover:bg-secondary flex items-center justify-center gap-1.5">
                    <Trash2 className="w-3 h-3" /> Delete
                  </button>
                ))}
            </div>
          );
        })()}
      </div>

      {/* Footer Verify & Next */}
      {canEdit &&
        parsedSelection &&
        ["table", "metric", "rule", "ambiguity"].includes(parsedSelection.kind) && (
          <div className="px-4 py-2.5 border-t border-border bg-sidebar flex items-center justify-between gap-2 shrink-0">
            <span className="text-[11px] text-muted-foreground tabular-nums">
              {reviewQueueCount > 0 ? `${reviewQueueCount} unreviewed` : "All verified"}
            </span>
            <Button
              type="button"
              size="sm"
              onClick={onVerifyAndNext}
              className="h-7 px-3 text-[11.5px] gap-1 font-semibold"
            >
              {parsedSelection.kind === "ambiguity" ? "Done & next" : "Verify & next"}
              <ArrowRight className="w-3 h-3" />
            </Button>
          </div>
        )}
    </aside>
  );
}
