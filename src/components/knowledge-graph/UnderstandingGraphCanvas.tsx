"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  BackgroundVariant,
  BaseEdge,
  Controls,
  EdgeLabelRenderer,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  getBezierPath,
  getSmoothStepPath,
  getStraightPath,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  ArrowLeft,
  Bookmark,
  BookOpen,
  Check,
  ChevronDown,
  Copy,
  Database,
  Download,
  Filter,
  Focus,
  GitBranch,
  HelpCircle,
  History,
  Layers,
  List,
  Loader2,
  Maximize2,
  Menu,
  MessageSquare,
  MoreHorizontal,
  Network,
  Plus,
  Redo2,
  RotateCcw,
  Save,
  Search,
  Settings2,
  Sigma,
  Table2,
  Tag,
  Trash2,
  Undo2,
  UploadCloud,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  addAmbiguityToUnderstanding,
  addMetricToUnderstanding,
  addRuleToUnderstanding,
  addTermToUnderstanding,
  buildUnderstandingGraphLayout,
  computeConnectedNeighborhood,
  parseKnowledgeNodeId,
  updateTableInUnderstanding,
  upsertRelationshipInUnderstanding,
  type KnowledgeEdgeKind,
  type KnowledgeNodeData,
} from "@/src/lib/intelligence/knowledge-graph-core";
import {
  buildExecutablePrompts,
  computeNeighborhoodWithinDepth,
  findShortestPath,
  searchGraphIndex,
  type ExecutableExplorationPrompt,
  type GraphSearchResult,
} from "@/src/lib/intelligence/kg-explorer-core";
import {
  applyStudioLayout,
  buildDeterministicGraphAnalysis,
  validateKnowledgeGraph,
} from "@/src/lib/intelligence/kg-studio-engine";
import {
  DEFAULT_STUDIO_METADATA,
  type GraphAssistantProposal,
  type GraphLayoutAlgorithm,
  type PublishedGraphVersion,
  type SavedGraphView,
  type StudioMetadata,
} from "@/src/lib/intelligence/kg-studio-types";
import type {
  DatabaseUnderstanding,
  UnderstandingRelationship,
  UnderstandingRevision,
} from "@/src/lib/intelligence/understanding-types";
import type { KnowledgeGraphSyncStep } from "@/src/actions/knowledgeGraph";
import { StudioInspector } from "./StudioInspector";
import { StudioPublishDialog } from "./StudioPublishDialog";
import { ExplorerRelationsView, ExplorerSchemaView } from "./ExplorerListViews";
import { ExplorerAskDrawer } from "./ExplorerAskDrawer";
import { useOnboarding } from "@/src/components/onboarding/OnboardingProvider";
import { Button } from "@/src/components/ui/button";
import { Input } from "@/src/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/src/components/ui/popover";
import { cn } from "@/src/lib/utils";

type ExplorerMode = "graph" | "schema" | "relations";

type FilterState = {
  origins: "all" | "verified_db" | "ai_inferred" | "user_added";
  verification: "all" | "verified" | "unverified";
  connectivity: "all" | "connected" | "isolated";
  schema: string;
  showConcepts: boolean; // metrics, rules, terms
};

const DEFAULT_FILTERS: FilterState = {
  origins: "all",
  verification: "all",
  connectivity: "all",
  schema: "all",
  showConcepts: false, // progressive disclosure: start calm with entities & relationships!
};

const KG_FIT_OPTIONS = { padding: 0.34, maxZoom: 0.82, minZoom: 0.14 } as const;
const HINT_STORAGE_KEY = "datalens:kg-explorer-hint-dismissed";

type GraphRuntimeContextValue = {
  canEdit: boolean;
  focusNodeId: string | null;
  selectedNodeId: string | null;
  selectedRelId: string | null;
  neighborNodeIds: Set<string>;
  neighborEdgeIds: Set<string>;
  pathNodeIds: Set<string>;
  pathEdgeIds: Set<string>;
  vizConfig: StudioMetadata["vizConfig"];
  disabledRelIds: Set<string>;
  nodeDisplayNames: Record<string, string>;
  relDisplayNames: Record<string, string>;
  focusSeedId: string | null;
};

const EMPTY_SET = new Set<string>();
const GraphRuntimeContext = React.createContext<GraphRuntimeContextValue>({
  canEdit: false,
  focusNodeId: null,
  selectedNodeId: null,
  selectedRelId: null,
  neighborNodeIds: EMPTY_SET,
  neighborEdgeIds: EMPTY_SET,
  pathNodeIds: EMPTY_SET,
  pathEdgeIds: EMPTY_SET,
  vizConfig: DEFAULT_STUDIO_METADATA.vizConfig,
  disabledRelIds: EMPTY_SET,
  nodeDisplayNames: {},
  relDisplayNames: {},
  focusSeedId: null,
});

type ExtendedNodeData = KnowledgeNodeData & {
  isCustomEntity?: boolean;
  degree?: number;
};

type FlowNode = Node<ExtendedNodeData, "knowledgeNode">;
type FlowEdge = Edge<{
  kind: KnowledgeEdgeKind;
  label?: string;
  color?: string;
  relationship?: UnderstandingRelationship;
  dimmed?: boolean;
}>;

const MARKER_DB = { type: MarkerType.ArrowClosed, width: 12, height: 12, color: "#10b981" };
const MARKER_AI = { type: MarkerType.ArrowClosed, width: 12, height: 12, color: "#d97706" };
const MARKER_USER = { type: MarkerType.ArrowClosed, width: 12, height: 12, color: "#0284c7" };
const MARKER_MUTED = { type: MarkerType.ArrowClosed, width: 11, height: 11, color: "#71717a" };

/**
 * Calm, restrained entity node (inspired by Neo4j Bloom / Linkurious / Obsidian):
 * Neutral surfaces + single emerald accent for active/verified entities.
 */
function ExplorerEntityNode({ data, selected }: NodeProps<FlowNode>) {
  const ctx = React.useContext(GraphRuntimeContext);
  const isSelected = Boolean(selected) || ctx.selectedNodeId === data.id;
  const isFocusSeed = ctx.focusSeedId === data.id;
  const inPath = ctx.pathNodeIds.size > 0 && ctx.pathNodeIds.has(data.id);
  const inHover = !ctx.focusNodeId || ctx.neighborNodeIds.has(data.id);
  const isDimmed =
    (ctx.pathNodeIds.size > 0 && !inPath) ||
    (Boolean(ctx.focusNodeId) && !inHover);

  const label = (data.tableKey && ctx.nodeDisplayNames[data.tableKey]) || data.label;
  const isConcept = data.kind === "metric" || data.kind === "rule" || data.kind === "term";
  const handleCls = "!w-2 !h-2 !opacity-0 !left-1/2 !top-1/2 !-translate-x-1/2 !-translate-y-1/2 !border-0";

  if (isConcept) {
    const Icon = data.kind === "metric" ? Sigma : data.kind === "rule" ? BookOpen : Tag;
    return (
      <div
        className={cn(
          "relative flex items-center gap-1.5 px-2.5 py-1.5 rounded-full border bg-card text-foreground shadow-xs select-none cursor-pointer transition-opacity duration-150",
          isSelected || inPath
            ? "border-primary ring-2 ring-primary/20"
            : "border-border hover:border-foreground/35",
          isDimmed && "opacity-20"
        )}
      >
        <Handle type="target" position={Position.Top} id="top" className={handleCls} />
        <Handle type="source" position={Position.Bottom} id="bottom" className={handleCls} />
        <Icon className="w-3 h-3 text-muted-foreground shrink-0" />
        <span className="text-[11px] font-medium max-w-[140px] truncate">{label}</span>
      </div>
    );
  }

  const showMeta = ctx.vizConfig.detailLevel !== "minimal";

  return (
    <div
      className={cn(
        "group relative min-w-[142px] max-w-[190px] rounded-xl border bg-card px-3 py-2.5 shadow-xs select-none cursor-pointer transition-all duration-150",
        isSelected || isFocusSeed || inPath
          ? "border-primary ring-2 ring-primary/20 bg-card"
          : "border-border hover:border-foreground/35",
        isDimmed && "opacity-20"
      )}
    >
      <Handle type="target" position={Position.Top} id="top" className={handleCls} />
      <Handle type="source" position={Position.Bottom} id="bottom" className={handleCls} />
      {ctx.canEdit && !data.isCustomEntity && (
        <Handle
          type="source"
          position={Position.Right}
          id="right"
          title="Drag to connect to another table"
          className="!w-2.5 !h-2.5 !bg-primary !border-2 !border-background opacity-0 group-hover:opacity-100 transition-opacity !-right-1.5"
        />
      )}

      <div className="flex items-center gap-2">
        <span
          className={cn(
            "w-6 h-6 rounded-md flex items-center justify-center shrink-0 border",
            isSelected || isFocusSeed
              ? "bg-primary/12 border-primary/35 text-primary"
              : "bg-secondary/70 border-border/70 text-muted-foreground"
          )}
        >
          {data.isCustomEntity ? (
            <Layers className="w-3.5 h-3.5" />
          ) : (
            <Table2 className="w-3.5 h-3.5" />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[12px] font-semibold text-foreground truncate leading-tight">
            {label}
          </p>
          {showMeta && (
            <p className="text-[10px] text-muted-foreground truncate leading-tight mt-0.5 tabular-nums">
              {data.isCustomEntity
                ? data.domain || "Entity"
                : `${data.columnCount ?? 0} cols · ${data.degree ?? 0} links`}
            </p>
          )}
        </div>
        {data.verified && (
          <span
            className="w-1.5 h-1.5 rounded-full bg-primary shrink-0"
            title="Verified"
          />
        )}
      </div>
    </div>
  );
}

function ExplorerRelationEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
}: EdgeProps<FlowEdge>) {
  const ctx = React.useContext(GraphRuntimeContext);
  const rel = data?.relationship;
  const kind = data?.kind ?? "relationship";
  const isRel = kind === "relationship";
  const isDisabled = Boolean(rel && ctx.disabledRelIds.has(rel.id));
  const selected = Boolean(rel && rel.id === ctx.selectedRelId);
  const inPath = ctx.pathEdgeIds.size > 0 && ctx.pathEdgeIds.has(id);
  const inFocus = !ctx.focusNodeId || ctx.neighborEdgeIds.has(id);
  const active = selected || inPath || Boolean(ctx.focusNodeId && inFocus);
  const dimmed =
    (ctx.pathEdgeIds.size > 0 && !inPath) ||
    (Boolean(ctx.focusNodeId) && !inFocus && !selected);

  const [edgePath, labelX, labelY] =
    ctx.vizConfig.edgeStyle === "step"
      ? getSmoothStepPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition })
      : ctx.vizConfig.edgeStyle === "straight"
        ? getStraightPath({ sourceX, sourceY, targetX, targetY })
        : getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition });

  const stroke = selected || inPath
    ? "#10b981"
    : isDisabled
      ? "#71717a"
      : isRel
        ? rel?.source === "ai_inferred"
          ? "#d97706"
          : rel?.source === "user_added"
            ? "#0284c7"
            : active
              ? "#10b981"
              : "#71717a"
        : "#52525b";

  const dash =
    isDisabled || (isRel && rel?.source === "ai_inferred")
      ? "5 4"
      : !isRel
        ? "3 4"
        : undefined;

  const customLabel = rel ? ctx.relDisplayNames[rel.id] : undefined;
  const edgeLabel = customLabel || data?.label;
  const showLabel =
    Boolean(edgeLabel) &&
    !dimmed &&
    (ctx.vizConfig.showEdgeLabels === "always" ||
      (ctx.vizConfig.showEdgeLabels === "hover" && active));

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        style={{
          stroke,
          strokeWidth: selected || inPath ? 2.2 : active ? 1.8 : 1.35,
          strokeDasharray: dash,
          opacity: dimmed ? 0.1 : isDisabled ? 0.35 : active ? 1 : 0.65,
          cursor: isRel ? "pointer" : "default",
        }}
      />
      {showLabel && (
        <EdgeLabelRenderer>
          <div
            style={{
              position: "absolute",
              transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
              pointerEvents: isRel ? "all" : "none",
            }}
            className={cn(
              "px-1.5 py-0.5 rounded-md border text-[9.5px] font-medium shadow-xs",
              selected || inPath
                ? "bg-card border-primary text-primary"
                : "bg-card/95 border-border text-muted-foreground"
            )}
          >
            {edgeLabel}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

const NODE_TYPES = { knowledgeNode: ExplorerEntityNode };
const EDGE_TYPES = { knowledgeEdge: ExplorerRelationEdge };

type InnerProps = {
  connectionId?: string;
  connectionName: string;
  draft: DatabaseUnderstanding;
  aiDraft: DatabaseUnderstanding;
  studioMeta?: StudioMetadata;
  publishedVersion?: number;
  publishedAt?: string | null;
  versions?: PublishedGraphVersion[];
  revisions?: UnderstandingRevision[];
  mode: "onboarding" | "workspace";
  embedded?: boolean;
  canEdit?: boolean;
  saving?: boolean;
  publishing?: boolean;
  syncSteps?: KnowledgeGraphSyncStep[] | null;
  onChangeDraft: (next: DatabaseUnderstanding, revisionNote?: string) => void;
  onChangeStudioMeta?: (next: StudioMetadata) => void;
  onSaveDraft?: (draft: DatabaseUnderstanding, studioMeta: StudioMetadata) => Promise<void> | void;
  onPublish?: (
    note: string,
    draft: DatabaseUnderstanding,
    studioMeta: StudioMetadata
  ) => Promise<void> | void;
  onRollback?: (version: number, publishImmediately: boolean) => Promise<void> | void;
  onAskAssistant?: (
    question: string,
    draft: DatabaseUnderstanding
  ) => Promise<{ answer: string; proposals: GraphAssistantProposal[] } | null>;
  onApplyGlobally?: (note?: string) => Promise<void> | void;
  onResetToAi?: () => void;
  onOpenSidebar?: () => void;
  onExitGraph?: () => void;
  onApproveOnboarding?: () => void;
};

function UnderstandingGraphInner({
  connectionId,
  connectionName,
  draft,
  aiDraft,
  studioMeta: externalStudioMeta,
  publishedVersion = 0,
  versions = [],
  revisions = [],
  mode,
  embedded = false,
  canEdit = true,
  saving = false,
  publishing = false,
  syncSteps = null,
  onChangeDraft,
  onChangeStudioMeta,
  onSaveDraft,
  onPublish,
  onRollback,
  onAskAssistant,
  onApplyGlobally,
  onResetToAi,
  onOpenSidebar,
  onExitGraph,
  onApproveOnboarding,
}: InnerProps) {
  const { fitView, setCenter, getNode } = useReactFlow();
  const { openLearningCenter } = useOnboarding();
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [internalMeta, setInternalMeta] = useState<StudioMetadata>(
    externalStudioMeta ?? {
      ...DEFAULT_STUDIO_METADATA,
      vizConfig: {
        ...DEFAULT_STUDIO_METADATA.vizConfig,
        layout: "force",
        edgeStyle: "curved",
        showEdgeLabels: "hover",
        showMinimap: false,
      },
    }
  );
  const studioMeta = externalStudioMeta ?? internalMeta;
  const setStudioMeta = useCallback(
    (next: StudioMetadata) => {
      if (onChangeStudioMeta) onChangeStudioMeta(next);
      else setInternalMeta(next);
    },
    [onChangeStudioMeta]
  );

  // Core exploration state
  const [explorerMode, setExplorerMode] = useState<ExplorerMode>("graph");
  const [filters, setFilters] = useState<FilterState>(DEFAULT_FILTERS);
  const [search, setSearch] = useState("");
  const [searchFocused, setSearchFocused] = useState(false);

  // Local Focus Mode (depth-bounded neighborhood without altering the graph!)
  const [focusSeedKey, setFocusSeedKey] = useState<string | null>(null);
  const [focusDepth, setFocusDepth] = useState<1 | 2>(1);
  const [activePath, setActivePath] = useState<{ tableKeys: string[]; relationshipIds: string[] } | null>(null);

  // Contextual UI (all closed by default for maximum canvas breathing room!)
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedRelId, setSelectedRelId] = useState<string | null>(null);
  const [askOpen, setAskOpen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [viewsOpen, setViewsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [showAdvancedSettings, setShowAdvancedSettings] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [publishInitialTab, setPublishInitialTab] = useState<"publish" | "versions">("publish");
  const [newViewName, setNewViewName] = useState("");
  const [hintDismissed, setHintDismissed] = useState(true);

  const baselineRef = useRef<string>(JSON.stringify({ draft, studioMeta }));
  const [isDirty, setIsDirty] = useState(false);
  const [past, setPast] = useState<DatabaseUnderstanding[]>([]);
  const [future, setFuture] = useState<DatabaseUnderstanding[]>([]);

  const { vizConfig, graphConfig } = studioMeta;
  const [nodes, setNodes, onNodesChange] = useNodesState<FlowNode>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<FlowEdge>([]);

  useEffect(() => {
    try {
      setHintDismissed(localStorage.getItem(HINT_STORAGE_KEY) === "1");
    } catch {
      setHintDismissed(true);
    }
  }, []);

  const dismissHint = () => {
    setHintDismissed(true);
    try {
      localStorage.setItem(HINT_STORAGE_KEY, "1");
    } catch {
      // ignore
    }
  };

  const schemas = useMemo(
    () => Array.from(new Set(draft.tables.map((t) => t.schema))).sort(),
    [draft.tables]
  );

  const searchResults = useMemo(
    () => searchGraphIndex(draft, search, 12),
    [draft, search]
  );

  const executablePrompts = useMemo(
    () => buildExecutablePrompts(draft),
    [draft]
  );

  const validation = useMemo(
    () => validateKnowledgeGraph(draft, studioMeta),
    [draft, studioMeta]
  );

  const activeFilterCount = useMemo(() => {
    let c = 0;
    if (filters.origins !== "all") c++;
    if (filters.verification !== "all") c++;
    if (filters.connectivity !== "all") c++;
    if (filters.schema !== "all") c++;
    if (filters.showConcepts) c++;
    return c;
  }, [filters]);

  // Compute degree map from all relationships
  const degreeMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of draft.relationships) {
      map.set(r.sourceTable, (map.get(r.sourceTable) ?? 0) + 1);
      map.set(r.targetTable, (map.get(r.targetTable) ?? 0) + 1);
    }
    return map;
  }, [draft.relationships]);

  // Compute progressive graph model (starts calm: tables & structural relationships only!)
  const computed = useMemo(() => {
    const hiddenSet = new Set(graphConfig.hiddenNodeIds);

    // Focus neighborhood (if user entered Focus Mode)
    const focusScope = focusSeedKey
      ? computeNeighborhoodWithinDepth(draft.relationships, focusSeedKey, focusDepth)
      : null;

    const base = buildUnderstandingGraphLayout(draft, connectionName, {
      viewMode: "full",
      showDomains: false,
      showTables: true,
      showRelationships: true,
      showMetrics: filters.showConcepts,
      showRules: filters.showConcepts,
      showTerms: filters.showConcepts,
      showAmbiguities: false,
    });

    const filteredNodes = base.nodes.filter((n) => {
      if (n.data.kind === "database" || n.data.kind === "domain") return false;
      if (hiddenSet.has(n.id)) return false;

      if (n.data.kind === "table" && n.data.tableKey) {
        if (focusScope && !focusScope.tableKeys.has(n.data.tableKey)) return false;
        if (filters.schema !== "all" && n.data.table?.schema !== filters.schema) return false;
        if (filters.verification === "verified" && !n.data.verified) return false;
        if (filters.verification === "unverified" && n.data.verified) return false;
        const deg = degreeMap.get(n.data.tableKey) ?? 0;
        if (filters.connectivity === "connected" && deg === 0) return false;
        if (filters.connectivity === "isolated" && deg > 0) return false;
      } else if (focusScope) {
        // Hide unrelated concepts in focus mode
        return false;
      }
      return true;
    });

    // Include custom entities when not in strict focus mode
    const customNodes: FlowNode[] = focusScope
      ? []
      : graphConfig.customEntities
          .filter((ce) => !hiddenSet.has(`custom::${ce.id}`))
          .map((ce, i) => ({
            id: `custom::${ce.id}`,
            type: "knowledgeNode",
            position: { x: 240 + i * 200, y: 200 },
            data: {
              id: `custom::${ce.id}`,
              kind: "table",
              isCustomEntity: true,
              label: ce.displayName || ce.name,
              subtitle: ce.kind,
              domain: ce.domain,
              confidence: ce.confidence,
              verified: ce.verified,
            },
          }));

    const allNodes = [...filteredNodes, ...customNodes];
    const visibleIds = new Set(allNodes.map((n) => n.id));

    const filteredEdges = base.edges.filter((e) => {
      if (!visibleIds.has(e.source) || !visibleIds.has(e.target)) return false;
      if (e.kind === "relationship" && e.relationship) {
        if (filters.origins !== "all" && e.relationship.source !== filters.origins) return false;
        if (focusScope && !focusScope.relationshipIds.has(e.relationship.id)) return false;
      }
      return true;
    });

    const laidOut = applyStudioLayout(
      allNodes as Parameters<typeof applyStudioLayout>[0],
      filteredEdges as Parameters<typeof applyStudioLayout>[1],
      vizConfig.layout,
      { ...vizConfig, spacing: Math.max(1.15, vizConfig.spacing) }
    ) as FlowNode[];

    const finalNodes: FlowNode[] = laidOut.map((n) => ({
      ...n,
      data: {
        ...n.data,
        degree: n.data.tableKey ? degreeMap.get(n.data.tableKey) ?? 0 : 0,
      },
    }));

    return {
      nodes: finalNodes,
      edges: filteredEdges,
      domains: base.domains,
      lowConfReasonsByNode: new Map(
        base.nodes.map((n) => [n.id, n.data.lowConfidenceReasons ?? []])
      ),
    };
  }, [
    draft,
    connectionName,
    graphConfig.hiddenNodeIds,
    graphConfig.customEntities,
    focusSeedKey,
    focusDepth,
    filters,
    degreeMap,
    vizConfig,
  ]);

  // Sync into React Flow cleanly
  useEffect(() => {
    const disabledSet = new Set(graphConfig.disabledRelIds);
    setNodes(computed.nodes);
    setEdges(
      computed.edges.map((e) => {
        const rel = "relationship" in e ? e.relationship : undefined;
        const kind = e.kind ?? "relationship";
        const isDisabled = Boolean(rel && disabledSet.has(rel.id));
        const markerEnd =
          kind === "relationship"
            ? isDisabled
              ? MARKER_MUTED
              : rel?.source === "ai_inferred"
                ? MARKER_AI
                : rel?.source === "user_added"
                  ? MARKER_USER
                  : MARKER_DB
            : undefined;
        return {
          id: e.id,
          source: e.source,
          target: e.target,
          type: "knowledgeEdge",
          markerEnd,
          data: {
            kind,
            label: typeof e.label === "string" ? e.label : undefined,
            color: e.color,
            relationship: rel,
            dimmed: e.dimmed,
          },
        };
      })
    );
  }, [computed, graphConfig.disabledRelIds, setNodes, setEdges]);

  // Comfortable fit whenever switching mode, layout, or focus scope
  useEffect(() => {
    if (explorerMode !== "graph" || computed.nodes.length === 0) return;
    const t = setTimeout(() => fitView({ ...KG_FIT_OPTIONS, duration: 240 }), 120);
    return () => clearTimeout(t);
  }, [explorerMode, vizConfig.layout, focusSeedKey, focusDepth, filters.showConcepts, computed.nodes.length, fitView]);

  useEffect(() => {
    setIsDirty(JSON.stringify({ draft, studioMeta }) !== baselineRef.current);
  }, [draft, studioMeta]);

  useEffect(() => {
    if (syncSteps && syncSteps.length > 0) {
      baselineRef.current = JSON.stringify({ draft, studioMeta });
      setIsDirty(false);
    }
  }, [syncSteps]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === "Escape") {
        setSearchFocused(false);
        setSelectedNodeId(null);
        setSelectedRelId(null);
        setActivePath(null);
      } else if (!inInput && e.key.toLowerCase() === "f") {
        e.preventDefault();
        fitView({ ...KG_FIT_OPTIONS, duration: 240 });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [fitView]);

  const commitDraftChange = useCallback(
    (next: DatabaseUnderstanding, note?: string) => {
      setPast((p) => [...p.slice(-24), draft]);
      setFuture([]);
      onChangeDraft(next, note);
    },
    [draft, onChangeDraft]
  );

  const handleUndo = () => {
    if (past.length === 0) return;
    const prev = past[past.length - 1];
    setPast((p) => p.slice(0, -1));
    setFuture((f) => [draft, ...f.slice(0, 24)]);
    onChangeDraft(prev, "Undo");
  };

  const handleRedo = () => {
    if (future.length === 0) return;
    const next = future[0];
    setFuture((f) => f.slice(1));
    setPast((p) => [...p.slice(-24), draft]);
    onChangeDraft(next, "Redo");
  };

  const navigateToTable = useCallback(
    (tableKey: string, opts?: { focus?: boolean; depth?: 1 | 2 }) => {
      const nodeId = `table::${tableKey}`;
      setExplorerMode("graph");
      setActivePath(null);
      setSelectedRelId(null);
      setSelectedNodeId(nodeId);
      setAskOpen(false);
      if (opts?.focus) {
        setFocusSeedKey(tableKey);
        setFocusDepth(opts.depth ?? 1);
      }
      setTimeout(() => {
        const node = getNode(nodeId);
        if (node) {
          setCenter(node.position.x + 75, node.position.y + 24, { zoom: 0.88, duration: 300 });
        }
      }, 150);
    },
    [getNode, setCenter]
  );

  const navigateToRelationship = useCallback(
    (relId: string) => {
      setExplorerMode("graph");
      setActivePath(null);
      setSelectedNodeId(null);
      setSelectedRelId(relId);
      setAskOpen(false);
    },
    []
  );

  const handleSearchPick = (item: GraphSearchResult) => {
    setSearch(item.title);
    setSearchFocused(false);
    if (item.relationshipId) {
      navigateToRelationship(item.relationshipId);
    } else if (item.tableKey) {
      navigateToTable(item.tableKey);
    } else if (item.kind === "metric" || item.kind === "rule" || item.kind === "term") {
      setFilters((f) => ({ ...f, showConcepts: true }));
      setExplorerMode("graph");
      setSelectedRelId(null);
      setSelectedNodeId(item.id);
    }
  };

  const handleRunPrompt = (p: ExecutableExplorationPrompt) => {
    setSearchFocused(false);
    if (p.action.kind === "focus_table") {
      navigateToTable(p.action.tableKey, { focus: true, depth: p.action.depth });
    } else if (p.action.kind === "show_path") {
      setExplorerMode("graph");
      setFocusSeedKey(null);
      const found = findShortestPath(draft.relationships, p.action.fromKey, p.action.toKey);
      if (!found) {
        toast.info("No direct path found between those tables yet.");
        return;
      }
      const pathEdgeIds = new Set<string>();
      for (const e of computed.edges) {
        if (e.relationship && found.relationshipIds.includes(e.relationship.id)) {
          pathEdgeIds.add(e.id);
        }
      }
      setActivePath({
        tableKeys: found.tableKeys.map((k) => `table::${k}`),
        relationshipIds: Array.from(pathEdgeIds),
      });
      toast.success(`Showing path (${found.tableKeys.length} tables)`);
    } else if (p.action.kind === "filter_inferred") {
      setExplorerMode("relations");
      setFilters((f) => ({ ...f, origins: "ai_inferred" }));
    } else {
      setExplorerMode("relations");
    }
  };

  const handleConnect = useCallback(
    (conn: Connection) => {
      if (!canEdit || !conn.source || !conn.target) return;
      const srcParsed = parseKnowledgeNodeId(conn.source);
      const tgtParsed = parseKnowledgeNodeId(conn.target);
      if (srcParsed?.kind !== "table" || tgtParsed?.kind !== "table") return;
      if (srcParsed.rawId === tgtParsed.rawId) return;

      const srcTable = draft.tables.find((t) => t.key === srcParsed.rawId);
      const tgtTable = draft.tables.find((t) => t.key === tgtParsed.rawId);
      const newRel: UnderstandingRelationship = {
        id: `rel-user-${crypto.randomUUID().slice(0, 8)}`,
        sourceTable: srcParsed.rawId,
        sourceColumn:
          srcTable?.columns.find((c) => c.isForeignKey)?.name ?? srcTable?.columns[0]?.name ?? "id",
        targetTable: tgtParsed.rawId,
        targetColumn:
          tgtTable?.columns.find((c) => c.isPrimaryKey)?.name ?? tgtTable?.columns[0]?.name ?? "id",
        relationType: "many_to_one",
        meaning: "",
        source: "user_added",
        confidence: 1,
        verified: true,
      };
      commitDraftChange(
        upsertRelationshipInUnderstanding(draft, newRel),
        `Added ${newRel.sourceTable}.${newRel.sourceColumn} → ${newRel.targetTable}.${newRel.targetColumn}`
      );
      setSelectedNodeId(null);
      setSelectedRelId(newRel.id);
    },
    [canEdit, draft, commitDraftChange]
  );

  const handleAsk = async (question: string) => {
    if (onAskAssistant) return onAskAssistant(question, draft);
    return buildDeterministicGraphAnalysis(draft, question);
  };

  const handleAcceptProposal = (proposal: GraphAssistantProposal) => {
    if (!canEdit) return;
    const p = proposal.payload;
    if (
      proposal.kind === "add_relationship" &&
      typeof p.sourceTable === "string" &&
      typeof p.targetTable === "string"
    ) {
      const newRel: UnderstandingRelationship = {
        id: `rel-ai-${crypto.randomUUID().slice(0, 8)}`,
        sourceTable: p.sourceTable,
        sourceColumn: String(p.sourceColumn || "id"),
        targetTable: p.targetTable,
        targetColumn: String(p.targetColumn || "id"),
        relationType: String(p.relationType || "many_to_one"),
        meaning: proposal.reason,
        source: "user_added",
        confidence: proposal.confidence,
        verified: true,
      };
      commitDraftChange(upsertRelationshipInUnderstanding(draft, newRel), proposal.title);
      toast.success("Added relationship to draft");
    } else if (proposal.kind === "update_description" && typeof p.sourceTable === "string") {
      commitDraftChange(
        updateTableInUnderstanding(draft, p.sourceTable, {
          purpose: String(p.description || proposal.proposed),
        }),
        proposal.title
      );
      toast.success("Updated description in draft");
    } else if (proposal.kind === "add_rule") {
      const res = addRuleToUnderstanding(draft, {
        title: proposal.title,
        description: String(p.description || proposal.proposed),
        relatedTables: typeof p.sourceTable === "string" ? [p.sourceTable] : [],
        confidence: proposal.confidence,
        verified: true,
      });
      commitDraftChange(res.draft, proposal.title);
      toast.success("Added rule to draft");
    } else if (proposal.kind === "add_metric") {
      const res = addMetricToUnderstanding(draft, {
        name: proposal.title,
        definition: String(p.description || proposal.proposed),
        formulaSql: String(p.formulaSql || "SELECT COUNT(*) AS value"),
        sourceTables: typeof p.sourceTable === "string" ? [p.sourceTable] : [],
        unit: "number",
        confidence: proposal.confidence,
        verified: true,
        included: true,
      });
      commitDraftChange(res.draft, proposal.title);
      toast.success("Added metric to draft");
    }
  };

  const handleSaveView = () => {
    const clean = newViewName.trim();
    if (!clean) return;
    const view: SavedGraphView = {
      id: `view-${crypto.randomUUID().slice(0, 8)}`,
      name: clean,
      vizConfig: { ...vizConfig },
      entityTypes: filters.showConcepts ? [] : ["table"],
      verifiedFilter: filters.verification,
      provenanceFilter: filters.origins,
      minConfidence: 0,
      createdAt: new Date().toISOString(),
    };
    setStudioMeta({ ...studioMeta, savedViews: [...studioMeta.savedViews, view] });
    setNewViewName("");
    toast.success(`Saved view "${clean}"`);
  };

  const handleLoadView = (view: SavedGraphView) => {
    setStudioMeta({ ...studioMeta, vizConfig: { ...view.vizConfig } });
    setFilters((prev) => ({
      ...prev,
      verification: view.verifiedFilter,
      origins: view.provenanceFilter,
      showConcepts: view.entityTypes.length === 0,
    }));
    setViewsOpen(false);
    toast.info(`Switched to "${view.name}"`);
  };

  const handleSaveDraftClick = async () => {
    if (!canEdit) return;
    if (onSaveDraft) {
      await onSaveDraft(draft, studioMeta);
      baselineRef.current = JSON.stringify({ draft, studioMeta });
      setIsDirty(false);
    } else if (onApplyGlobally) {
      await onApplyGlobally("Saved draft");
    }
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify({ draft, studioMeta }, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(connectionName || "database").toLowerCase().replace(/[^a-z0-9]+/g, "-")}-graph.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const focusNodeId = hoveredNodeId ?? selectedNodeId;
  const neighborhood = useMemo(
    () =>
      computeConnectedNeighborhood(
        computed.edges as Parameters<typeof computeConnectedNeighborhood>[0],
        focusNodeId
      ),
    [computed.edges, focusNodeId]
  );

  const selectedTableKey =
    selectedNodeId?.startsWith("table::") ? selectedNodeId.slice("table::".length) : null;
  const selectedTableLabel = selectedTableKey
    ? draft.tables.find((t) => t.key === selectedTableKey)?.name ?? selectedTableKey
    : undefined;

  const runtimeCtx = useMemo<GraphRuntimeContextValue>(
    () => ({
      canEdit,
      focusNodeId,
      selectedNodeId,
      selectedRelId,
      neighborNodeIds: neighborhood.nodeIds,
      neighborEdgeIds: neighborhood.edgeIds,
      pathNodeIds: activePath ? new Set(activePath.tableKeys) : EMPTY_SET,
      pathEdgeIds: activePath ? new Set(activePath.relationshipIds) : EMPTY_SET,
      vizConfig,
      disabledRelIds: new Set(graphConfig.disabledRelIds),
      nodeDisplayNames: graphConfig.nodeDisplayNames,
      relDisplayNames: graphConfig.relDisplayNames,
      focusSeedId: focusSeedKey ? `table::${focusSeedKey}` : null,
    }),
    [
      canEdit,
      focusNodeId,
      selectedNodeId,
      selectedRelId,
      neighborhood,
      activePath,
      vizConfig,
      graphConfig.disabledRelIds,
      graphConfig.nodeDisplayNames,
      graphConfig.relDisplayNames,
      focusSeedKey,
    ]
  );

  const reviewQueueIds = useMemo(() => {
    const ids: string[] = [];
    draft.tables.forEach((t) => {
      if (!t.verified) ids.push(`table::${t.key}`);
    });
    return ids;
  }, [draft.tables]);

  return (
    <GraphRuntimeContext.Provider value={runtimeCtx}>
      <div
        className={cn(
          "w-full flex flex-col bg-background text-foreground overflow-hidden",
          embedded ? "h-full" : "h-[100dvh]"
        )}
      >
        {/* Minimal, calm top toolbar */}
        <header
          data-tour="kg-header"
          className="h-12 shrink-0 bg-sidebar/95 backdrop-blur border-b border-border px-3 flex items-center justify-between gap-2.5 z-30"
        >
          {/* Left: Nav + Title + Status */}
          <div className="flex items-center gap-2 min-w-0 shrink-0">
            {mode === "workspace" && onOpenSidebar ? (
              <button
                type="button"
                onClick={onOpenSidebar}
                className="w-7 h-7 rounded-md flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary"
                aria-label="Open menu"
              >
                <Menu className="w-4 h-4" />
              </button>
            ) : onExitGraph ? (
              <button
                type="button"
                onClick={onExitGraph}
                className="inline-flex items-center gap-1 h-7 px-2 rounded-md text-xs text-muted-foreground hover:text-foreground hover:bg-secondary"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Back</span>
              </button>
            ) : null}

            <span className="text-[13px] font-semibold text-foreground whitespace-nowrap">
              Knowledge Graph
            </span>
            <span className="text-[11px] text-muted-foreground hidden lg:inline truncate max-w-[140px]">
              {connectionName}
            </span>
            {mode === "workspace" && (
              <span
                className={cn(
                  "hidden sm:inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full border",
                  isDirty
                    ? "border-amber-500/35 bg-amber-500/10 text-amber-600 dark:text-amber-400"
                    : "border-border bg-card text-muted-foreground"
                )}
              >
                {publishing ? "Publishing…" : isDirty ? "Unsaved" : publishedVersion > 0 ? `v${publishedVersion}` : "Draft"}
              </span>
            )}
          </div>

          {/* Center: Search-first bar with real suggestions */}
          <div className="relative flex-1 max-w-md min-w-[140px]">
            <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              value={search}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setTimeout(() => setSearchFocused(false), 180)}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search tables, columns, relationships… (Ctrl+K)"
              className="w-full h-8 pl-8 pr-7 rounded-lg bg-background border border-border text-xs placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >
                <X className="w-3 h-3" />
              </button>
            )}

            {searchFocused && (
              <div className="absolute left-0 right-0 top-9 rounded-xl border border-border bg-popover shadow-xl overflow-hidden z-50 text-xs">
                {search.trim() ? (
                  searchResults.length === 0 ? (
                    <p className="px-3 py-4 text-center text-muted-foreground">No matches found.</p>
                  ) : (
                    <div className="max-h-72 overflow-y-auto divide-y divide-border/50">
                      {searchResults.map((res) => (
                        <button
                          key={res.id}
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            handleSearchPick(res);
                          }}
                          className="w-full px-3 py-2 flex items-center justify-between gap-2 hover:bg-secondary text-left"
                        >
                          <div className="min-w-0">
                            <p className="font-medium text-foreground truncate">{res.title}</p>
                            <p className="text-[10.5px] text-muted-foreground truncate">
                              {res.subtitle}
                            </p>
                          </div>
                          <span className="text-[10px] capitalize text-muted-foreground shrink-0">
                            {res.kind}
                          </span>
                        </button>
                      ))}
                    </div>
                  )
                ) : (
                  <div className="p-2.5 space-y-1.5">
                    <p className="px-1.5 text-[10.5px] font-medium text-muted-foreground">
                      Try exploring
                    </p>
                    {executablePrompts.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          handleRunPrompt(p);
                        }}
                        className="w-full px-2.5 py-1.5 rounded-lg hover:bg-secondary text-left text-foreground/90 flex items-center justify-between gap-2"
                      >
                        <span>{p.label}</span>
                        <span className="text-[10px] text-muted-foreground">Explore</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Right: View switch + Filters + Saved Views + Actions */}
          <div className="flex items-center gap-1.5 shrink-0">
            <div className="hidden md:flex items-center rounded-lg border border-border bg-background p-0.5 text-[11px]">
              {(
                [
                  { k: "graph", label: "Graph", icon: Network },
                  { k: "schema", label: "Schema", icon: List },
                  { k: "relations", label: "Relations", icon: GitBranch },
                ] as const
              ).map((m) => (
                <button
                  key={m.k}
                  type="button"
                  onClick={() => setExplorerMode(m.k)}
                  className={cn(
                    "inline-flex items-center gap-1 px-2 py-1 rounded-md font-medium transition-colors",
                    explorerMode === m.k
                      ? "bg-secondary text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  <m.icon className="w-3 h-3" />
                  <span>{m.label}</span>
                </button>
              ))}
            </div>

            {/* Filters Popover */}
            <Popover open={filterOpen} onOpenChange={setFilterOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  className={cn(
                    "relative inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border text-xs transition-colors",
                    activeFilterCount > 0
                      ? "border-primary/40 bg-primary/10 text-foreground"
                      : "border-border bg-background text-muted-foreground hover:text-foreground"
                  )}
                >
                  <Filter className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Filter</span>
                  {activeFilterCount > 0 && (
                    <span className="text-[10px] font-semibold text-primary tabular-nums">
                      {activeFilterCount}
                    </span>
                  )}
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-64 p-3 space-y-3 text-xs rounded-xl">
                <div className="flex items-center justify-between">
                  <span className="font-semibold">Filters</span>
                  {activeFilterCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setFilters(DEFAULT_FILTERS)}
                      className="text-[11px] text-primary hover:underline"
                    >
                      Clear all
                    </button>
                  )}
                </div>

                {schemas.length > 1 && (
                  <div className="space-y-1">
                    <label className="text-[11px] text-muted-foreground">Schema</label>
                    <select
                      value={filters.schema}
                      onChange={(e) => setFilters({ ...filters, schema: e.target.value })}
                      className="w-full h-7 rounded border border-input bg-background px-2 text-xs"
                    >
                      <option value="all">All schemas</option>
                      {schemas.map((s) => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="space-y-1">
                  <label className="text-[11px] text-muted-foreground">Relationship source</label>
                  <select
                    value={filters.origins}
                    onChange={(e) => setFilters({ ...filters, origins: e.target.value as FilterState["origins"] })}
                    className="w-full h-7 rounded border border-input bg-background px-2 text-xs"
                  >
                    <option value="all">All sources</option>
                    <option value="verified_db">Foreign keys</option>
                    <option value="ai_inferred">Inferred</option>
                    <option value="user_added">Custom</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] text-muted-foreground">Status</label>
                  <div className="grid grid-cols-3 gap-1">
                    {(["all", "verified", "unverified"] as const).map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => setFilters({ ...filters, verification: st })}
                        className={cn(
                          "h-7 rounded border text-[10.5px] capitalize",
                          filters.verification === st
                            ? "bg-secondary border-primary/40 text-foreground"
                            : "border-border text-muted-foreground"
                        )}
                      >
                        {st}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] text-muted-foreground">Connectivity</label>
                  <div className="grid grid-cols-3 gap-1">
                    {(["all", "connected", "isolated"] as const).map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setFilters({ ...filters, connectivity: c })}
                        className={cn(
                          "h-7 rounded border text-[10.5px] capitalize",
                          filters.connectivity === c
                            ? "bg-secondary border-primary/40 text-foreground"
                            : "border-border text-muted-foreground"
                        )}
                      >
                        {c}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="flex items-center justify-between pt-2 border-t border-border cursor-pointer">
                  <span>Show metrics, rules &amp; terms</span>
                  <input
                    type="checkbox"
                    checked={filters.showConcepts}
                    onChange={(e) => setFilters({ ...filters, showConcepts: e.target.checked })}
                    className="accent-primary"
                  />
                </label>
              </PopoverContent>
            </Popover>

            {/* Saved Views Popover */}
            <Popover open={viewsOpen} onOpenChange={setViewsOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  title="Saved views"
                  className="inline-flex items-center gap-1 h-8 px-2 rounded-lg border border-border bg-background text-muted-foreground hover:text-foreground text-xs"
                >
                  <Bookmark className="w-3.5 h-3.5" />
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-64 p-3 space-y-2.5 text-xs rounded-xl">
                <p className="font-semibold">Saved views</p>
                <div className="flex gap-1">
                  <Input
                    value={newViewName}
                    onChange={(e) => setNewViewName(e.target.value)}
                    placeholder="Save current view…"
                    className="h-7 text-xs"
                  />
                  <Button
                    type="button"
                    size="sm"
                    disabled={!newViewName.trim()}
                    onClick={handleSaveView}
                    className="h-7 px-2.5 text-[11px]"
                  >
                    Save
                  </Button>
                </div>
                <div className="space-y-1 max-h-48 overflow-y-auto">
                  {studioMeta.savedViews.length === 0 ? (
                    <p className="text-[11px] text-muted-foreground py-2">
                      No saved views yet.
                    </p>
                  ) : (
                    studioMeta.savedViews.map((v) => (
                      <div
                        key={v.id}
                        className="flex items-center justify-between gap-1 rounded-md border border-border px-2 py-1.5"
                      >
                        <button
                          type="button"
                          onClick={() => handleLoadView(v)}
                          className="truncate flex-1 text-left hover:text-primary"
                        >
                          {v.name}
                        </button>
                        <button
                          type="button"
                          title="Duplicate"
                          onClick={() =>
                            setStudioMeta({
                              ...studioMeta,
                              savedViews: [
                                ...studioMeta.savedViews,
                                { ...v, id: `view-${crypto.randomUUID().slice(0, 8)}`, name: `${v.name} copy` },
                              ],
                            })
                          }
                          className="p-0.5 text-muted-foreground hover:text-foreground"
                        >
                          <Copy className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          title="Delete"
                          onClick={() =>
                            setStudioMeta({
                              ...studioMeta,
                              savedViews: studioMeta.savedViews.filter((x) => x.id !== v.id),
                            })
                          }
                          className="p-0.5 text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </PopoverContent>
            </Popover>

            {/* Optional Contextual Ask Button */}
            <button
              type="button"
              onClick={() => {
                setSelectedNodeId(null);
                setSelectedRelId(null);
                setAskOpen((v) => !v);
              }}
              title="Ask about this graph"
              className={cn(
                "inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border text-xs transition-colors",
                askOpen
                  ? "border-primary/40 bg-primary/10 text-foreground"
                  : "border-border bg-background text-muted-foreground hover:text-foreground"
              )}
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">Ask</span>
            </button>

            {/* Settings & Secondary Actions Menu */}
            <Popover open={settingsOpen} onOpenChange={setSettingsOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  title="Settings & actions"
                  className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-border bg-background text-muted-foreground hover:text-foreground"
                >
                  <Settings2 className="w-3.5 h-3.5" />
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-72 p-3 space-y-3 text-xs rounded-xl">
                <p className="font-semibold">Display settings</p>

                <div className="space-y-1">
                  <label className="text-[11px] text-muted-foreground">Layout</label>
                  <div className="grid grid-cols-3 gap-1">
                    {(["force", "hierarchical", "radial", "circular", "grid"] as GraphLayoutAlgorithm[]).map((alg) => (
                      <button
                        key={alg}
                        type="button"
                        onClick={() =>
                          setStudioMeta({ ...studioMeta, vizConfig: { ...vizConfig, layout: alg } })
                        }
                        className={cn(
                          "h-7 rounded border text-[10.5px] capitalize",
                          vizConfig.layout === alg
                            ? "bg-secondary border-primary/40 text-foreground"
                            : "border-border text-muted-foreground"
                        )}
                      >
                        {alg === "hierarchical" ? "Tree" : alg}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] text-muted-foreground">Relationship labels</label>
                  <div className="grid grid-cols-3 gap-1">
                    {(["hover", "always", "never"] as const).map((el) => (
                      <button
                        key={el}
                        type="button"
                        onClick={() =>
                          setStudioMeta({ ...studioMeta, vizConfig: { ...vizConfig, showEdgeLabels: el } })
                        }
                        className={cn(
                          "h-7 rounded border text-[10.5px] capitalize",
                          vizConfig.showEdgeLabels === el
                            ? "bg-secondary border-primary/40 text-foreground"
                            : "border-border text-muted-foreground"
                        )}
                      >
                        {el}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="flex items-center justify-between cursor-pointer">
                  <span>Show minimap</span>
                  <input
                    type="checkbox"
                    checked={vizConfig.showMinimap}
                    onChange={(e) =>
                      setStudioMeta({ ...studioMeta, vizConfig: { ...vizConfig, showMinimap: e.target.checked } })
                    }
                    className="accent-primary"
                  />
                </label>

                {/* Progressive disclosure: Advanced Settings hidden until clicked */}
                <button
                  type="button"
                  onClick={() => setShowAdvancedSettings((v) => !v)}
                  className="w-full flex items-center justify-between pt-2 border-t border-border text-[11px] font-medium text-muted-foreground hover:text-foreground"
                >
                  <span>Advanced settings</span>
                  <ChevronDown className={cn("w-3.5 h-3.5 transition-transform", showAdvancedSettings && "rotate-180")} />
                </button>

                {showAdvancedSettings && (
                  <div className="space-y-2.5 pt-1 text-[11px]">
                    <div className="space-y-1">
                      <label className="text-muted-foreground">Edge style</label>
                      <div className="grid grid-cols-3 gap-1">
                        {(["curved", "straight", "step"] as const).map((es) => (
                          <button
                            key={es}
                            type="button"
                            onClick={() =>
                              setStudioMeta({ ...studioMeta, vizConfig: { ...vizConfig, edgeStyle: es } })
                            }
                            className={cn(
                              "h-6 rounded border capitalize",
                              vizConfig.edgeStyle === es ? "bg-secondary border-primary/40 text-foreground" : "border-border text-muted-foreground"
                            )}
                          >
                            {es}
                          </button>
                        ))}
                      </div>
                    </div>

                    {canEdit && (
                      <div className="space-y-1">
                        <label className="text-muted-foreground">AI relationship policy</label>
                        <select
                          value={studioMeta.aiConfig.relationshipPolicy}
                          onChange={(e) =>
                            setStudioMeta({
                              ...studioMeta,
                              aiConfig: {
                                ...studioMeta.aiConfig,
                                relationshipPolicy: e.target.value as StudioMetadata["aiConfig"]["relationshipPolicy"],
                              },
                            })
                          }
                          className="w-full h-7 rounded border border-input bg-background px-2 text-[11px]"
                        >
                          <option value="verified_only">Verified only</option>
                          <option value="verified_and_inferred">Verified + inferred</option>
                          <option value="manually_approved">Manually approved only</option>
                        </select>
                      </div>
                    )}
                  </div>
                )}

                {/* Secondary actions */}
                <div className="pt-2 border-t border-border space-y-1">
                  {canEdit && (
                    <div className="flex gap-1">
                      <Button variant="outline" size="sm" disabled={past.length === 0} onClick={handleUndo} className="flex-1 h-7 text-[11px] gap-1">
                        <Undo2 className="w-3 h-3" /> Undo
                      </Button>
                      <Button variant="outline" size="sm" disabled={future.length === 0} onClick={handleRedo} className="flex-1 h-7 text-[11px] gap-1">
                        <Redo2 className="w-3 h-3" /> Redo
                      </Button>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setSettingsOpen(false);
                      handleExportJson();
                    }}
                    className="w-full flex items-center gap-2 px-2 py-1.5 rounded hover:bg-secondary text-left"
                  >
                    <Download className="w-3.5 h-3.5 text-muted-foreground" /> Export JSON
                  </button>
                  {mode === "workspace" && (
                    <button
                      type="button"
                      data-tour="kg-versions"
                      onClick={() => {
                        setSettingsOpen(false);
                        setPublishInitialTab("versions");
                        setPublishOpen(true);
                      }}
                      className="w-full flex items-center gap-2 px-2 py-1.5 rounded hover:bg-secondary text-left"
                    >
                      <History className="w-3.5 h-3.5 text-muted-foreground" /> Version history ({versions.length})
                    </button>
                  )}
                  {canEdit && onResetToAi && (
                    <button
                      type="button"
                      onClick={() => {
                        onResetToAi();
                        setSettingsOpen(false);
                      }}
                      className="w-full flex items-center gap-2 px-2 py-1.5 rounded hover:bg-secondary text-left"
                    >
                      <RotateCcw className="w-3.5 h-3.5 text-muted-foreground" /> Reset to original AI draft
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setSettingsOpen(false);
                      openLearningCenter();
                    }}
                    className="w-full flex items-center gap-2 px-2 py-1.5 rounded hover:bg-secondary text-left"
                  >
                    <HelpCircle className="w-3.5 h-3.5 text-primary" /> Help &amp; guide
                  </button>
                </div>
              </PopoverContent>
            </Popover>

            {mode === "workspace" && canEdit && (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  data-tour="kg-save-draft"
                  disabled={saving || publishing}
                  onClick={handleSaveDraftClick}
                  className="h-8 px-2.5 text-xs hidden sm:inline-flex gap-1"
                >
                  {saving ? <Loader2 className="w-3 h-3 animate-spin" /> : <Save className="w-3 h-3" />}
                  Save
                </Button>
                <Button
                  type="button"
                  size="sm"
                  data-tour="kg-publish"
                  disabled={publishing}
                  onClick={() => {
                    setPublishInitialTab("publish");
                    setPublishOpen(true);
                  }}
                  className="h-8 px-3 text-xs font-semibold gap-1"
                >
                  {publishing ? <Loader2 className="w-3 h-3 animate-spin" /> : <UploadCloud className="w-3.5 h-3.5" />}
                  Publish
                </Button>
              </>
            )}

            {mode === "onboarding" && onApproveOnboarding && (
              <Button type="button" size="sm" onClick={onApproveOnboarding} className="h-8 px-3 text-xs font-semibold">
                Approve
              </Button>
            )}
          </div>
        </header>

        {/* Main Content Area */}
        <div className="flex-1 flex min-h-0 relative">
          {explorerMode === "schema" ? (
            <div className="flex-1 min-w-0 bg-background">
              <ExplorerSchemaView
                draft={draft}
                searchQuery={search}
                onSelectTableInGraph={(k) => navigateToTable(k)}
                onSelectRelInGraph={(id) => navigateToRelationship(id)}
              />
            </div>
          ) : explorerMode === "relations" ? (
            <div className="flex-1 min-w-0 bg-background">
              <ExplorerRelationsView
                draft={draft}
                searchQuery={search}
                canEdit={canEdit}
                onSelectRelInGraph={(id) => navigateToRelationship(id)}
                onToggleVerify={(relId, verified) => {
                  const target = draft.relationships.find((r) => r.id === relId);
                  if (!target) return;
                  commitDraftChange(
                    upsertRelationshipInUnderstanding(draft, { ...target, verified }),
                    `${verified ? "Verified" : "Unverified"} relationship`
                  );
                }}
              />
            </div>
          ) : (
            <div data-tour="kg-canvas" className="flex-1 min-w-0 h-full relative bg-background">
              <ReactFlow
                nodes={nodes}
                edges={edges}
                nodeTypes={NODE_TYPES}
                edgeTypes={EDGE_TYPES}
                onNodesChange={onNodesChange}
                onEdgesChange={onEdgesChange}
                onNodeClick={(_, node) => {
                  setAskOpen(false);
                  setSelectedRelId(null);
                  setSelectedNodeId(node.id);
                }}
                onNodeMouseEnter={(_, node) => setHoveredNodeId(node.id)}
                onNodeMouseLeave={() => setHoveredNodeId(null)}
                onEdgeClick={(_, edge) => {
                  if (edge.data?.relationship) {
                    setAskOpen(false);
                    setSelectedNodeId(null);
                    setSelectedRelId(edge.data.relationship.id);
                  }
                }}
                onPaneClick={() => {
                  setSelectedNodeId(null);
                  setSelectedRelId(null);
                  setActivePath(null);
                }}
                onConnect={handleConnect}
                fitView
                fitViewOptions={KG_FIT_OPTIONS}
                minZoom={0.14}
                maxZoom={1.9}
                proOptions={{ hideAttribution: true }}
                nodesConnectable={canEdit}
                nodesDraggable
                multiSelectionKeyCode={["Shift", "Meta", "Control"]}
                className="bg-background"
              >
                <Background
                  variant={BackgroundVariant.Dots}
                  gap={26}
                  size={1}
                  color="hsl(var(--border))"
                />
                <Controls
                  position="bottom-left"
                  showInteractive={false}
                  className="!m-3 !bg-card !border !border-border !rounded-lg !shadow-xs [&>button]:!bg-transparent [&>button]:!border-border [&>button]:!fill-muted-foreground [&>button:hover]:!bg-secondary [&>button:hover]:!fill-foreground"
                />
                {vizConfig.showMinimap && (
                  <MiniMap
                    position="bottom-right"
                    pannable
                    zoomable
                    nodeColor={() => "hsl(var(--primary))"}
                    maskColor="rgba(0,0,0,0.16)"
                    className="!m-3 !bg-card !border !border-border !rounded-lg max-lg:!hidden"
                  />
                )}
              </ReactFlow>

              {/* Top-left Focus Mode / Depth Pill (only visible when focusing!) */}
              {(focusSeedKey || activePath) && (
                <div className="absolute top-3 left-3 z-20 inline-flex items-center gap-2 rounded-full border border-border bg-card/95 backdrop-blur px-3 py-1.5 text-xs shadow-sm">
                  <Focus className="w-3.5 h-3.5 text-primary" />
                  {focusSeedKey ? (
                    <>
                      <span className="font-medium text-foreground">
                        {draft.tables.find((t) => t.key === focusSeedKey)?.name ?? focusSeedKey}
                      </span>
                      <div className="inline-flex rounded-md border border-border overflow-hidden text-[10.5px]">
                        {([1, 2] as const).map((d) => (
                          <button
                            key={d}
                            type="button"
                            onClick={() => setFocusDepth(d)}
                            className={cn(
                              "px-2 py-0.5",
                              focusDepth === d
                                ? "bg-primary text-primary-foreground font-medium"
                                : "text-muted-foreground hover:text-foreground"
                            )}
                          >
                            {d} hop{d > 1 ? "s" : ""}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => setFocusSeedKey(null)}
                        className="text-[11px] text-muted-foreground hover:text-foreground ml-1"
                      >
                        Exit focus
                      </button>
                    </>
                  ) : (
                    <>
                      <span className="font-medium text-foreground">
                        Path ({activePath?.tableKeys.length ?? 0} tables)
                      </span>
                      <button
                        type="button"
                        onClick={() => setActivePath(null)}
                        className="text-[11px] text-muted-foreground hover:text-foreground"
                      >
                        Clear
                      </button>
                    </>
                  )}
                </div>
              )}

              {/* Quick Contextual Focus Action when a table is selected (before entering focus) */}
              {selectedTableKey && !focusSeedKey && (
                <div className="absolute top-3 left-3 z-20 inline-flex items-center gap-1.5 rounded-full border border-border bg-card/95 backdrop-blur px-2.5 py-1 text-xs shadow-sm">
                  <button
                    type="button"
                    onClick={() => {
                      setFocusSeedKey(selectedTableKey);
                      setFocusDepth(1);
                    }}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full hover:bg-secondary text-foreground font-medium"
                  >
                    <Focus className="w-3 h-3 text-primary" />
                    Focus on {selectedTableLabel}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedNodeId(null);
                      setAskOpen(true);
                    }}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full hover:bg-secondary text-muted-foreground hover:text-foreground"
                  >
                    <MessageSquare className="w-3 h-3" />
                    Ask
                  </button>
                </div>
              )}

              {/* Subtle bottom legend / dismissible hint */}
              <div
                data-tour="kg-layout-bar"
                className="pointer-events-none absolute bottom-3 inset-x-3 flex justify-center z-10"
              >
                {!hintDismissed ? (
                  <div className="pointer-events-auto inline-flex items-center gap-3 rounded-full border border-border bg-card/95 backdrop-blur px-3.5 py-1.5 text-[11px] text-muted-foreground shadow-sm">
                    <span>Click any table to inspect · Use Focus for local view · Ctrl+K to search</span>
                    <button
                      type="button"
                      onClick={dismissHint}
                      className="text-foreground hover:underline font-medium"
                    >
                      Got it
                    </button>
                  </div>
                ) : (
                  <div className="pointer-events-auto inline-flex items-center gap-3 rounded-full border border-border bg-card/90 backdrop-blur px-3 py-1 text-[10.5px] text-muted-foreground shadow-xs">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-3 h-0.5 bg-emerald-500 rounded" /> Foreign key
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-3 h-0.5 border-b border-dashed border-amber-500" /> Inferred
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-3 h-0.5 bg-sky-500 rounded" /> Custom
                    </span>
                    <span className="h-3 w-px bg-border" />
                    <button
                      type="button"
                      onClick={() => fitView({ ...KG_FIT_OPTIONS, duration: 260 })}
                      className="inline-flex items-center gap-1 hover:text-foreground"
                      title="Fit view (F)"
                    >
                      <Maximize2 className="w-3 h-3" /> Fit
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Contextual Right Inspector (ONLY visible when a node/edge is selected!) */}
          {(selectedNodeId || selectedRelId) && !askOpen && (
            <StudioInspector
              connectionName={connectionName}
              draft={draft}
              aiDraft={aiDraft}
              studioMeta={studioMeta}
              domains={computed.domains}
              selectedNodeId={selectedNodeId}
              selectedRelId={selectedRelId}
              lowConfReasonsByNode={computed.lowConfReasonsByNode}
              canEdit={canEdit}
              reviewQueueCount={reviewQueueIds.length}
              onClose={() => {
                setSelectedNodeId(null);
                setSelectedRelId(null);
              }}
              onSelectNode={(id) => {
                if (id.startsWith("table::")) navigateToTable(id.slice("table::".length));
                else setSelectedNodeId(id);
              }}
              onSelectRel={(relId) => navigateToRelationship(relId)}
              onCommitDraft={commitDraftChange}
              onChangeStudioMeta={setStudioMeta}
              onExpandNeighborhood={(nodeId) => {
                if (nodeId.startsWith("table::")) {
                  setFocusSeedKey(nodeId.slice("table::".length));
                  setFocusDepth(1);
                }
              }}
              onVerifyAndNext={() => {
                if (!canEdit || !selectedNodeId?.startsWith("table::")) return;
                const key = selectedNodeId.slice("table::".length);
                commitDraftChange(
                  updateTableInUnderstanding(draft, key, { verified: true }),
                  `Verified ${key}`
                );
                const nextUnv = draft.tables.find((t) => !t.verified && t.key !== key);
                if (nextUnv) navigateToTable(nextUnv.key);
                else toast.success("All tables verified");
              }}
            />
          )}

          {/* Optional Contextual Ask Drawer (hidden by default) */}
          <ExplorerAskDrawer
            open={askOpen}
            contextLabel={selectedTableLabel}
            canEdit={canEdit}
            onClose={() => setAskOpen(false)}
            onAsk={handleAsk}
            onAcceptProposal={handleAcceptProposal}
          />
        </div>

        {/* Validation, Diff, Rollback & Global Publish Dialog */}
        <StudioPublishDialog
          open={publishOpen}
          onOpenChange={setPublishOpen}
          initialTab={publishInitialTab}
          draft={draft}
          studioMeta={studioMeta}
          publishedVersion={publishedVersion}
          versions={versions}
          publishing={publishing}
          onConfirmPublish={async (note) => {
            if (onPublish) await onPublish(note, draft, studioMeta);
            else if (onApplyGlobally) await onApplyGlobally(note);
            baselineRef.current = JSON.stringify({ draft, studioMeta });
            setIsDirty(false);
            setPublishOpen(false);
          }}
          onRollback={async (version, publishImmediately) => {
            if (onRollback) {
              await onRollback(version, publishImmediately);
              if (publishImmediately) setPublishOpen(false);
            }
          }}
        />
      </div>
    </GraphRuntimeContext.Provider>
  );
}

export function UnderstandingGraphCanvas(props: InnerProps) {
  return (
    <ReactFlowProvider>
      <UnderstandingGraphInner {...props} />
    </ReactFlowProvider>
  );
}
