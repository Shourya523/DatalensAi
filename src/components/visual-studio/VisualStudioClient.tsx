"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  BackgroundVariant,
  ConnectionLineType,
  ConnectionMode,
  MiniMap,
  useReactFlow,
  type Connection,
  type NodeChange,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { useTheme } from "next-themes";
import {
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  Bookmark,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Code2,
  Copy,
  Database,
  Download,
  Eye,
  FolderOpen,
  KeyRound,
  Layers,
  LayoutGrid,
  Link2,
  Loader2,
  Map as MapIcon,
  Maximize2,
  Minus,
  PanelLeft,
  Pin,
  Play,
  Plus,
  Redo2,
  Save,
  Search,
  Sparkles,
  Table2,
  Trash2,
  Undo2,
  Wand2,
  Workflow,
} from "lucide-react";
import { toast } from "sonner";
import {
  aiBuildVisualQueryAction,
  executeVisualQueryAction,
  getVisualStudioContextAction,
  type VisualStudioContext,
} from "@/src/actions/visualSql";
import {
  deleteSavedQuery,
  saveQuery,
  type SavedQuery,
} from "@/src/actions/savedQueries";
import {
  getSidebarCustomDashboardsAction,
  pinSavedQueryToCustomDashboardAction,
  type SidebarCustomDashboardItem,
} from "@/src/actions/customDashboards";
import type { ChartType } from "@/src/lib/intelligence/dashboard-types";
import { authClient } from "@/src/components/landing/auth";
import { useNavLoadingHold } from "@/src/hooks/use-nav-loading-hold";
import {
  areTypesCompatible,
  compileVisualQueryToSql,
  createEmptyVisualQueryState,
  findSchemaForeignKey,
  formatSqlBasic,
  generateTableAlias,
  tryParseSqlToVisual,
  type VisualQueryState,
  type VisualTableNode,
} from "@/src/lib/intelligence/visual-sql-core";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/src/components/ui/resizable";
import { Button } from "@/src/components/ui/button";
import { Input } from "@/src/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/src/components/ui/dialog";
import { useSidebarDrawer } from "@/src/components/dashboard/DashboardLayout";
import { InfoTip } from "@/src/components/ui/info-tip";
import { cn } from "@/src/lib/utils";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from "recharts";
import { TableNode, type VisualTableFlowNode } from "./TableNode";
import { JoinEdge, type VisualJoinFlowEdge } from "./JoinEdge";
import { QueryClauseEditor } from "./QueryConfigPanel";
import { DocumentOutlinePanel } from "./DocumentOutlinePanel";
import { SqlHighlightEditor } from "./SqlHighlightEditor";

const nodeTypes = { visualTable: TableNode };
const edgeTypes = { visualJoin: JoinEdge };

type StudioMode = "visual" | "sql" | "ai";
type BottomTab = "select" | "joins" | "where" | "group" | "having" | "order" | "sql" | "results" | "chart";
const PAGE_SIZE = 25;

function formatCompactRows(n: number | null | undefined): string {
  if (n === null || n === undefined) return "";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

function VisualStudioInner({ connectionId }: { connectionId: string }) {
  const { screenToFlowPosition, fitView, setCenter, zoomIn, zoomOut } = useReactFlow();
  const { data: session } = authClient.useSession();
  const { resolvedTheme } = useTheme();
  const { drawerOnly, openDrawer } = useSidebarDrawer();
  const isDark = resolvedTheme !== "light";
  const [isDarkState] = [isDark];
  void isDarkState;
  const [chartType, setChartType] = useState<"bar" | "line" | "area">("bar");
  const [showMinimap, setShowMinimap] = useState(false);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [ctx, setCtx] = useState<VisualStudioContext | null>(null);

  const [mode, setMode] = useState<StudioMode>("visual");
  const [history, setHistory] = useState<VisualQueryState[]>([createEmptyVisualQueryState()]);
  const [histIdx, setHistIdx] = useState(0);
  const state = history[histIdx];

  const [sqlOnlyMode, setSqlOnlyMode] = useState(false);
  const [sqlOnlyReason, setSqlOnlyReason] = useState<string | null>(null);
  const [manualSql, setManualSql] = useState("");
  const [sqlDirtyFromManual, setSqlDirtyFromManual] = useState(false);

  const [bottomTab, setBottomTab] = useState<BottomTab>("joins");
  const [selectedJoinId, setSelectedJoinId] = useState<string | null>(null);
  const [explorerSearch, setExplorerSearch] = useState("");
  const [expandedExplorerTables, setExpandedExplorerTables] = useState<Set<string>>(new Set());

  const [aiPrompt, setAiPrompt] = useState("");
  const [aiLoading, setAiLoading] = useState(false);
  const [aiExplanation, setAiExplanation] = useState<string | null>(null);

  const [executing, setExecuting] = useState(false);
  const [execError, setExecError] = useState<string | null>(null);
  const [execTimeMs, setExecTimeMs] = useState<number | null>(null);
  const [appliedSql, setAppliedSql] = useState<string | null>(null);
  const [rows, setRows] = useState<Record<string, unknown>[]>([]);
  const [resultCols, setResultCols] = useState<string[]>([]);
  const [resultPage, setResultPage] = useState(0);
  const [copiedSql, setCopiedSql] = useState(false);

  const [savedQueries, setSavedQueries] = useState<SavedQuery[]>([]);
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [openDialogOpen, setOpenDialogOpen] = useState(false);
  const [saveTitle, setSaveTitle] = useState("");
  const [savingQuery, setSavingQuery] = useState(false);

  const [pinDialogOpen, setPinDialogOpen] = useState(false);
  const [pinDashboards, setPinDashboards] = useState<SidebarCustomDashboardItem[]>([]);
  const [loadingPinDashboards, setLoadingPinDashboards] = useState(false);
  const [pinTargetDashId, setPinTargetDashId] = useState("");
  const [pinTitle, setPinTitle] = useState("");
  const [pinSql, setPinSql] = useState("");
  const [pinType, setPinType] = useState<ChartType>("table");
  const [pinSpan, setPinSpan] = useState<1 | 2 | 3 | 4>(4);
  const [pinXKey, setPinXKey] = useState("");
  const [pinYKey, setPinYKey] = useState("");
  const [pinningQuery, setPinningQuery] = useState(false);

  const canvasWrapRef = useRef<HTMLDivElement>(null);

  useNavLoadingHold(loading || executing || aiLoading || savingQuery || pinningQuery);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(null);
    getVisualStudioContextAction(connectionId).then((res) => {
      if (!active) return;
      if (res.success && res.data) {
        setCtx(res.data);
        setSavedQueries(res.data.savedQueries);
      } else {
        setLoadError(res.error || "Failed to load schema metadata.");
      }
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [connectionId]);

  const pushState = useCallback(
    (updater: VisualQueryState | ((prev: VisualQueryState) => VisualQueryState), trackHistory = true) => {
      setHistory((prevHist) => {
        const current = prevHist[histIdx] ?? createEmptyVisualQueryState();
        const next = typeof updater === "function" ? updater(current) : updater;
        if (!trackHistory) {
          const copy = [...prevHist];
          copy[histIdx] = next;
          return copy;
        }
        const trimmed = prevHist.slice(0, histIdx + 1);
        const capped = [...trimmed, next].slice(-40);
        setHistIdx(capped.length - 1);
        return capped;
      });
      setSqlOnlyMode(false);
      setSqlOnlyReason(null);
      setSqlDirtyFromManual(false);
    },
    [histIdx]
  );

  const canUndo = histIdx > 0;
  const canRedo = histIdx < history.length - 1;
  const handleUndo = () => canUndo && setHistIdx((i) => Math.max(0, i - 1));
  const handleRedo = () => canRedo && setHistIdx((i) => Math.min(history.length - 1, i + 1));

  const compiled = useMemo(
    () => compileVisualQueryToSql(state, ctx?.dialect ?? "postgres"),
    [state, ctx?.dialect]
  );

  useEffect(() => {
    if (!sqlDirtyFromManual && !sqlOnlyMode) {
      setManualSql(compiled.previewSql);
    }
  }, [compiled.previewSql, sqlDirtyFromManual, sqlOnlyMode]);

  const addTableToCanvas = useCallback(
    (schema: string, name: string, position?: { x: number; y: number }) => {
      if (!ctx) return;
      const snapTbl = ctx.snapshot.tables.find((t) => t.schema === schema && t.name === name);
      if (!snapTbl) return;

      pushState((prev) => {
        const existingAliases = prev.tables.map((t) => t.alias);
        const alias = generateTableAlias(name, existingAliases);
        const idx = prev.tables.length;
        const pos = position ?? {
          x: 60 + (idx % 3) * 320,
          y: 50 + Math.floor(idx / 3) * 300,
        };
        const newNode: VisualTableNode = {
          id: `tbl-${schema}-${name}-${Date.now()}`,
          schema,
          name,
          alias,
          position: pos,
          collapsed: false,
        };

        const autoJoins = [...prev.joins];
        for (const existing of prev.tables) {
          for (const rel of ctx.snapshot.relationships) {
            const forward =
              rel.sourceSchema === existing.schema &&
              rel.sourceTable === existing.name &&
              rel.targetSchema === schema &&
              rel.targetTable === name;
            const reverse =
              rel.sourceSchema === schema &&
              rel.sourceTable === name &&
              rel.targetSchema === existing.schema &&
              rel.targetTable === existing.name;
            if (forward) {
              autoJoins.push({
                id: `join-auto-${Date.now()}-${autoJoins.length}`,
                sourceTableId: existing.id,
                sourceColumn: rel.sourceColumn,
                targetTableId: newNode.id,
                targetColumn: rel.targetColumn,
                joinType: "INNER",
                operator: "=",
                isVerifiedFk: true,
                constraintName: rel.constraintName ?? "fk_verified",
              });
            } else if (reverse) {
              autoJoins.push({
                id: `join-auto-${Date.now()}-${autoJoins.length}`,
                sourceTableId: newNode.id,
                sourceColumn: rel.sourceColumn,
                targetTableId: existing.id,
                targetColumn: rel.targetColumn,
                joinType: "INNER",
                operator: "=",
                isVerifiedFk: true,
                constraintName: rel.constraintName ?? "fk_verified",
              });
            }
          }
        }

        const addedFkCount = autoJoins.length - prev.joins.length;
        if (addedFkCount > 0) {
          toast.success(`Linked ${addedFkCount} verified FK join${addedFkCount > 1 ? "s" : ""} for ${name}.`);
        }

        return { ...prev, tables: [...prev.tables, newNode], joins: autoJoins };
      });
    },
    [ctx, pushState]
  );

  const handleAutoLoadSchema = () => {
    if (!ctx || ctx.snapshot.tables.length === 0) return;
    const subset = ctx.snapshot.tables.slice(0, 12);
    const tables: VisualQueryState["tables"] = [];
    const aliases: string[] = [];
    const idMap = new Map<string, string>();
    const cols = Math.min(3, Math.max(2, Math.ceil(Math.sqrt(subset.length))));

    subset.forEach((t, idx) => {
      const alias = generateTableAlias(t.name, aliases);
      aliases.push(alias);
      const id = `tbl-init-${idx}`;
      idMap.set(`${t.schema}.${t.name}`, id);
      tables.push({
        id,
        schema: t.schema,
        name: t.name,
        alias,
        position: {
          x: 60 + (idx % cols) * 330,
          y: 50 + Math.floor(idx / cols) * 290,
        },
        collapsed: false,
      });
    });

    const joins: VisualQueryState["joins"] = [];
    for (const rel of ctx.snapshot.relationships) {
      const srcId = idMap.get(`${rel.sourceSchema}.${rel.sourceTable}`);
      const tgtId = idMap.get(`${rel.targetSchema}.${rel.targetTable}`);
      if (!srcId || !tgtId || srcId === tgtId) continue;
      joins.push({
        id: `join-init-${joins.length}`,
        sourceTableId: srcId,
        sourceColumn: rel.sourceColumn,
        targetTableId: tgtId,
        targetColumn: rel.targetColumn,
        joinType: "INNER",
        operator: "=",
        isVerifiedFk: true,
        constraintName: rel.constraintName ?? "fk_verified",
      });
    }

    pushState({
      ...createEmptyVisualQueryState(),
      tables,
      joins,
    });
    setTimeout(() => fitView({ padding: 0.16, duration: 350 }), 90);
    toast.success(`Loaded ${tables.length} tables and ${joins.length} verified FK relationships.`);
  };

  const handleToggleCollapse = useCallback(
    (tableId: string) => {
      pushState(
        (p) => ({
          ...p,
          tables: p.tables.map((t) => (t.id === tableId ? { ...t, collapsed: !t.collapsed } : t)),
        }),
        false
      );
    },
    [pushState]
  );

  const handleToggleColumn = useCallback(
    (tableId: string, column: string) => {
      pushState((p) => {
        const exists = p.selects.find((s) => s.tableId === tableId && s.column === column);
        if (exists) {
          return { ...p, selects: p.selects.filter((s) => s.id !== exists.id) };
        }
        return {
          ...p,
          selects: [
            ...p.selects,
            { id: `sel-${Date.now()}-${column}`, tableId, column, alias: "", aggregation: "NONE" },
          ],
        };
      });
    },
    [pushState]
  );

  const handleSelectAll = useCallback(
    (tableId: string) => {
      if (!ctx) return;
      const tbl = state.tables.find((t) => t.id === tableId);
      const snapTbl = tbl
        ? ctx.snapshot.tables.find((x) => x.schema === tbl.schema && x.name === tbl.name)
        : null;
      if (!snapTbl) return;

      pushState((p) => {
        const currentForTbl = p.selects.filter((s) => s.tableId === tableId);
        if (currentForTbl.length === snapTbl.columns.length) {
          return { ...p, selects: p.selects.filter((s) => s.tableId !== tableId) };
        }
        const existingCols = new Set(currentForTbl.map((s) => s.column));
        const additions = snapTbl.columns
          .filter((c) => !existingCols.has(c.name))
          .map((c, idx) => ({
            id: `sel-${Date.now()}-${idx}-${c.name}`,
            tableId,
            column: c.name,
            alias: "",
            aggregation: "NONE" as const,
          }));
        return { ...p, selects: [...p.selects, ...additions] };
      });
    },
    [ctx, pushState, state.tables]
  );

  const handleRemoveTable = useCallback(
    (tableId: string) => {
      pushState((p) => ({
        ...p,
        tables: p.tables.filter((t) => t.id !== tableId),
        joins: p.joins.filter((j) => j.sourceTableId !== tableId && j.targetTableId !== tableId),
        selects: p.selects.filter((s) => s.tableId !== tableId),
        filters: p.filters.filter((f) => f.tableId !== tableId),
        groupBy: p.groupBy.filter((g) => g.tableId !== tableId),
        having: p.having.filter((h) => h.tableId !== tableId),
        orderBy: p.orderBy.filter((o) => o.tableId !== tableId),
      }));
    },
    [pushState]
  );

  const handleDeleteJoin = useCallback(
    (joinId: string) => {
      pushState((p) => ({ ...p, joins: p.joins.filter((j) => j.id !== joinId) }));
      if (selectedJoinId === joinId) setSelectedJoinId(null);
    },
    [pushState, selectedJoinId]
  );

  const handleSelectJoin = useCallback((joinId: string) => {
    setSelectedJoinId(joinId);
    setBottomTab("joins");
  }, []);

  const handleFocusTable = useCallback(
    (tableId: string) => {
      const t = state.tables.find((x) => x.id === tableId);
      if (t) setCenter(t.position.x + 120, t.position.y + 100, { zoom: 1, duration: 300 });
    },
    [state.tables, setCenter]
  );

  const flowNodes: VisualTableFlowNode[] = useMemo(() => {
    if (!ctx) return [];
    return state.tables.map((t) => {
      const snapTbl = ctx.snapshot.tables.find((x) => x.schema === t.schema && x.name === t.name);
      const selectedCols = new Set(state.selects.filter((s) => s.tableId === t.id).map((s) => s.column));
      const joinedCols = new Set<string>();
      for (const j of state.joins) {
        if (j.sourceTableId === t.id) joinedCols.add(j.sourceColumn);
        if (j.targetTableId === t.id) joinedCols.add(j.targetColumn);
      }
      return {
        id: t.id,
        type: "visualTable",
        position: t.position,
        data: {
          tableId: t.id,
          schema: t.schema,
          name: t.name,
          alias: t.alias,
          tableType: snapTbl?.type ?? "table",
          columns: snapTbl?.columns ?? [],
          selectedColumns: selectedCols,
          joinedColumns: joinedCols,
          collapsed: t.collapsed,
          onToggleCollapse: handleToggleCollapse,
          onToggleColumn: handleToggleColumn,
          onSelectAll: handleSelectAll,
          onRemoveTable: handleRemoveTable,
        },
      };
    });
  }, [ctx, state.tables, state.selects, state.joins, handleToggleCollapse, handleToggleColumn, handleSelectAll, handleRemoveTable]);

  const flowEdges: VisualJoinFlowEdge[] = useMemo(() => {
    const tblMap = new Map(state.tables.map((t) => [t.id, t]));
    return state.joins.map((j) => {
      const src = tblMap.get(j.sourceTableId);
      const tgt = tblMap.get(j.targetTableId);
      // Position-aware handles eliminate awkward U-turn loops around cards
      const srcIsRight = src && tgt ? src.position.x > tgt.position.x + 80 : false;
      const sourceHandle = srcIsRight ? `L:${j.sourceColumn}` : `R:${j.sourceColumn}`;
      const targetHandle = srcIsRight ? `R:${j.targetColumn}` : `L:${j.targetColumn}`;
      return {
        id: j.id,
        type: "visualJoin",
        source: j.sourceTableId,
        target: j.targetTableId,
        sourceHandle,
        targetHandle,
        selected: selectedJoinId === j.id,
        data: {
          joinId: j.id,
          joinType: j.joinType,
          operator: j.operator,
          sourceLabel: `${src?.alias ?? "a"}.${j.sourceColumn}`,
          targetLabel: `${tgt?.alias ?? "b"}.${j.targetColumn}`,
          isVerifiedFk: j.isVerifiedFk,
          constraintName: j.constraintName,
          onSelectJoin: handleSelectJoin,
          onDeleteJoin: handleDeleteJoin,
        },
      };
    });
  }, [state.tables, state.joins, selectedJoinId, handleSelectJoin, handleDeleteJoin]);

  const handleNodesChange = useCallback(
    (changes: NodeChange<VisualTableFlowNode>[]) => {
      const posUpdates = changes.filter(
        (c): c is Extract<NodeChange<VisualTableFlowNode>, { type: "position" }> =>
          c.type === "position" && Boolean(c.position)
      );
      if (posUpdates.length === 0) return;
      setHistory((prevHist) => {
        const current = prevHist[histIdx];
        if (!current) return prevHist;
        const nextTables = current.tables.map((t) => {
          const upd = posUpdates.find((u) => u.id === t.id);
          return upd && upd.position ? { ...t, position: upd.position } : t;
        });
        const copy = [...prevHist];
        copy[histIdx] = { ...current, tables: nextTables };
        return copy;
      });
    },
    [histIdx]
  );

  const handleConnect = useCallback(
    (conn: Connection) => {
      if (!ctx || !conn.source || !conn.target || !conn.sourceHandle || !conn.targetHandle) return;
      if (conn.source === conn.target) {
        toast.info("Drag between two different tables to create a join.");
        return;
      }
      const srcCol = conn.sourceHandle.replace(/^[LR]:/, "");
      const tgtCol = conn.targetHandle.replace(/^[LR]:/, "");
      const srcTbl = state.tables.find((t) => t.id === conn.source);
      const tgtTbl = state.tables.find((t) => t.id === conn.target);
      if (!srcTbl || !tgtTbl) return;

      const srcSnap = ctx.snapshot.tables.find((t) => t.schema === srcTbl.schema && t.name === srcTbl.name);
      const tgtSnap = ctx.snapshot.tables.find((t) => t.schema === tgtTbl.schema && t.name === tgtTbl.name);
      const srcColDef = srcSnap?.columns.find((c) => c.name === srcCol);
      const tgtColDef = tgtSnap?.columns.find((c) => c.name === tgtCol);

      if (srcColDef && tgtColDef) {
        const compat = areTypesCompatible(srcColDef.dataType, tgtColDef.dataType);
        if (!compat.compatible) toast.warning(compat.note || "Column types may differ.");
      }

      const fk = findSchemaForeignKey(ctx.snapshot, srcTbl.schema, srcTbl.name, srcCol, tgtTbl.schema, tgtTbl.name, tgtCol);
      const newJoinId = `join-${Date.now()}`;
      pushState((p) => ({
        ...p,
        joins: [
          ...p.joins,
          {
            id: newJoinId,
            sourceTableId: srcTbl.id,
            sourceColumn: srcCol,
            targetTableId: tgtTbl.id,
            targetColumn: tgtCol,
            joinType: "INNER",
            operator: "=",
            isVerifiedFk: fk.isVerifiedFk,
            constraintName: fk.constraintName,
          },
        ],
      }));
      setSelectedJoinId(newJoinId);
      setBottomTab("joins");
      toast.success(
        fk.isVerifiedFk
          ? `Connected verified FK: ${srcTbl.name}.${srcCol} = ${tgtTbl.name}.${tgtCol}`
          : `Created manual join: ${srcTbl.name}.${srcCol} = ${tgtTbl.name}.${tgtCol}`
      );
    },
    [ctx, state.tables, pushState]
  );

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const raw = e.dataTransfer.getData("application/datalens-table");
    if (!raw) return;
    try {
      const { schema, name } = JSON.parse(raw) as { schema: string; name: string };
      const pos = screenToFlowPosition({ x: e.clientX, y: e.clientY });
      addTableToCanvas(schema, name, { x: pos.x - 120, y: pos.y - 20 });
    } catch {
      // ignore
    }
  };

  const handleManualSqlChange = (nextSql: string) => {
    setManualSql(nextSql);
    setSqlDirtyFromManual(true);
    if (!nextSql.trim()) {
      setSqlOnlyMode(false);
      setSqlOnlyReason(null);
      return;
    }
    const parsed = tryParseSqlToVisual(nextSql, ctx?.snapshot ?? null);
    if (parsed.ok) {
      setSqlOnlyMode(false);
      setSqlOnlyReason(null);
    } else {
      setSqlOnlyMode(true);
      setSqlOnlyReason(parsed.reason);
    }
  };

  const handleSyncSqlToCanvas = () => {
    if (!manualSql.trim()) return;
    const parsed = tryParseSqlToVisual(manualSql, ctx?.snapshot ?? null);
    if (parsed.ok) {
      pushState(parsed.state);
      toast.success("Synced SQL back onto the diagram.");
      setTimeout(() => fitView({ padding: 0.2, duration: 300 }), 80);
    } else {
      setSqlOnlyMode(true);
      setSqlOnlyReason(parsed.reason);
      toast.warning(parsed.reason);
    }
  };

  const handleAiBuild = async () => {
    if (!aiPrompt.trim()) return;
    setAiLoading(true);
    setAiExplanation(null);
    const res = await aiBuildVisualQueryAction(connectionId, aiPrompt);
    setAiLoading(false);
    if (!res.success || !res.state) {
      toast.error(res.error || "AI could not build that query.");
      return;
    }
    pushState(res.state);
    setAiExplanation(res.explanation || "Query generated onto the diagram.");
    setMode("visual");
    setBottomTab("sql");
    setTimeout(() => fitView({ padding: 0.2, duration: 350 }), 100);
    toast.success("AI built your visual query.");
  };

  const handleRunQuery = async () => {
    if (!ctx) return;
    const useParameterized = !sqlOnlyMode && !sqlDirtyFromManual && compiled.sql;
    const sqlToRun = useParameterized ? compiled.sql : manualSql;
    const paramsToSend = useParameterized ? compiled.params : [];
    if (!sqlToRun.trim()) {
      toast.info("Drag a table onto the diagram or write a SELECT query first.");
      return;
    }
    setExecuting(true);
    setExecError(null);
    setBottomTab("results");
    const res = await executeVisualQueryAction(connectionId, sqlToRun, paramsToSend, {
      maxRows: state.limit ?? 200,
    });
    setExecuting(false);
    setExecTimeMs(res.executionTimeMs ?? null);
    if (!res.success) {
      setExecError(res.error || "Query failed.");
      setRows([]);
      setResultCols([]);
      return;
    }
    setRows(res.rows ?? []);
    setResultCols(res.columns ?? []);
    setAppliedSql(res.appliedSql ?? sqlToRun);
    setResultPage(0);
    toast.success(`Returned ${res.rowCount ?? 0} rows in ${res.executionTimeMs ?? 0}ms.`);
  };

  const handleCopySql = async () => {
    await navigator.clipboard.writeText(manualSql || compiled.previewSql);
    setCopiedSql(true);
    setTimeout(() => setCopiedSql(false), 1500);
  };

  const handleExportCsv = () => {
    if (rows.length === 0 || resultCols.length === 0) return;
    const escape = (v: unknown) => {
      const s = v === null || v === undefined ? "" : String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const csv = [resultCols.map(escape).join(","), ...rows.map((r) => resultCols.map((c) => escape(r[c])).join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `datalens-query-${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSaveQuery = async () => {
    if (!session?.user?.id) return toast.error("Sign in to save queries.");
    const title = saveTitle.trim();
    if (!title) return;
    setSavingQuery(true);
    const res = await saveQuery(session.user.id, {
      connectionId,
      title,
      sql: manualSql || compiled.previewSql,
      naturalLanguage: aiPrompt || undefined,
      tags: ["visual-studio"],
    });
    setSavingQuery(false);
    if (!res.success || !res.data) return toast.error(res.error || "Failed to save.");
    setSavedQueries((p) => [res.data!, ...p]);
    setSaveDialogOpen(false);
    setSaveTitle("");
    toast.success(`Saved "${title}".`);
  };

  const handleOpenSavedQuery = (sq: SavedQuery) => {
    const parsed = tryParseSqlToVisual(sq.sql, ctx?.snapshot ?? null);
    if (parsed.ok) {
      pushState(parsed.state);
      setTimeout(() => fitView({ padding: 0.2, duration: 300 }), 80);
    } else {
      setManualSql(sq.sql);
      setSqlOnlyMode(true);
      setSqlOnlyReason(parsed.reason);
      setSqlDirtyFromManual(true);
      setBottomTab("sql");
    }
    if (sq.naturalLanguage) setAiPrompt(sq.naturalLanguage);
    setOpenDialogOpen(false);
  };

  const handleDeleteSavedQuery = async (id: string) => {
    if (!session?.user?.id) return;
    await deleteSavedQuery(session.user.id, id);
    setSavedQueries((p) => p.filter((x) => x.id !== id));
  };

  const handleOpenPinDialog = async (preset?: { title: string; sql: string }) => {
    const activeSql = (preset?.sql ?? (manualSql || compiled.previewSql)).trim();
    if (!activeSql) {
      toast.error("Write or build a SQL query first before pinning.");
      return;
    }
    setPinSql(activeSql);
    setPinTitle(preset?.title || saveTitle.trim() || "Custom SQL Metric");
    if (resultCols.length >= 2) {
      setPinXKey(resultCols[0]);
      setPinYKey(resultCols[1]);
    } else if (resultCols.length === 1) {
      setPinXKey("");
      setPinYKey(resultCols[0]);
    } else {
      setPinXKey("");
      setPinYKey("");
    }
    setPinDialogOpen(true);
    setLoadingPinDashboards(true);
    const res = await getSidebarCustomDashboardsAction(connectionId);
    setLoadingPinDashboards(false);
    if (res.success && res.isOwner) {
      setPinDashboards(res.dashboards);
      if (res.dashboards[0]) {
        setPinTargetDashId((prev) =>
          prev && res.dashboards.some((d) => d.id === prev) ? prev : res.dashboards[0].id
        );
      }
    } else {
      setPinDashboards([]);
    }
  };

  const handleConfirmPinToDashboard = async () => {
    if (!pinTargetDashId) {
      toast.error("Select a custom dashboard group.");
      return;
    }
    setPinningQuery(true);
    const res = await pinSavedQueryToCustomDashboardAction({
      connectionId,
      dashboardId: pinTargetDashId,
      title: pinTitle.trim() || "Pinned SQL Widget",
      sql: pinSql,
      type: pinType,
      span: pinSpan,
      xKey: pinXKey.trim(),
      yKey: pinYKey.trim(),
    });
    setPinningQuery(false);
    if (!res.success) {
      toast.error(res.error || "Failed to pin query.");
      return;
    }
    const targetDash = pinDashboards.find((d) => d.id === pinTargetDashId);
    window.dispatchEvent(new CustomEvent("datalens:custom-dashboards-updated"));
    setPinDialogOpen(false);
    toast.success(
      `Pinned "${pinTitle.trim() || "Query"}" to ${targetDash?.groupName || targetDash?.title || "custom dashboard"}.`
    );
  };

  const handleAutoLayout = () => {
    const cols = Math.min(3, Math.max(2, Math.ceil(Math.sqrt(state.tables.length || 1))));
    pushState((p) => ({
      ...p,
      tables: p.tables.map((t, idx) => ({
        ...t,
        position: { x: 60 + (idx % cols) * 330, y: 50 + Math.floor(idx / cols) * 290 },
      })),
    }));
    setTimeout(() => fitView({ padding: 0.16, duration: 350 }), 80);
  };

  const schemasGrouped = useMemo(() => {
    if (!ctx) return [];
    const q = explorerSearch.trim().toLowerCase();
    const map = new Map<string, typeof ctx.snapshot.tables>();
    for (const t of ctx.snapshot.tables) {
      const match =
        !q ||
        t.name.toLowerCase().includes(q) ||
        t.schema.toLowerCase().includes(q) ||
        t.columns.some((c) => c.name.toLowerCase().includes(q));
      if (!match) continue;
      const list = map.get(t.schema) ?? [];
      list.push(t);
      map.set(t.schema, list);
    }
    return Array.from(map.entries()).map(([schema, tables]) => ({ schema, tables }));
  }, [ctx, explorerSearch]);

  const totalPages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const pagedRows = rows.slice(resultPage * PAGE_SIZE, (resultPage + 1) * PAGE_SIZE);

  if (loading) {
    return (
      <div className="h-[calc(100vh-3.25rem)] flex flex-col items-center justify-center gap-3 text-xs text-muted-foreground">
        <Loader2 className="w-6 h-6 animate-spin text-primary" />
        <span>Loading Visual SQL Studio…</span>
      </div>
    );
  }

  if (loadError || !ctx) {
    return (
      <div className="max-w-lg mx-auto py-24 text-center space-y-3">
        <AlertTriangle className="w-8 h-8 text-destructive mx-auto" />
        <p className="text-sm font-semibold text-destructive">{loadError || "Unavailable"}</p>
      </div>
    );
  }

  const bottomTabs: { id: BottomTab; label: string; count?: number }[] = [
    { id: "select", label: "Selection", count: state.selects.length || undefined },
    { id: "joins", label: "Joins", count: state.joins.length || undefined },
    { id: "where", label: "Where", count: state.filters.length || undefined },
    { id: "group", label: "Group By", count: state.groupBy.length || undefined },
    { id: "having", label: "Having", count: state.having.length || undefined },
    { id: "order", label: "Order By", count: state.orderBy.length || undefined },
    { id: "sql", label: "SQL" },
    { id: "results", label: "Results", count: rows.length || undefined },
    { id: "chart", label: "Chart" },
  ];

  return (
    <div className="flex flex-col gap-3">
      {/* Compact Full-Width Header with Click-to-Open Navigation Button */}
      <div data-tour="vs-toolbar" className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <Link
            href="/dashboard"
            className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-border/70 bg-secondary/60 hover:bg-secondary text-xs font-medium text-muted-foreground hover:text-foreground transition-colors shrink-0"
            title="Back to Dashboard"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back</span>
          </Link>
          {drawerOnly && (
            <Button
              type="button"
              variant="secondary"
              size="icon"
              onClick={openDrawer}
              title="Open navigation menu"
              aria-label="Open navigation menu"
              className="h-8 w-8 rounded-lg shrink-0"
            >
              <PanelLeft className="w-4 h-4" />
            </Button>
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-semibold tracking-tight text-foreground leading-none">SQL Studio</h1>
              <InfoTip label="Unified Visual + SQL + AI workspace. Drag tables, connect joins, ask AI to build diagrams, inspect rows, and chart results." />
              <span className="text-[9.5px] font-mono uppercase px-1.5 py-0.5 rounded-md bg-secondary text-muted-foreground">
                {ctx.dialect}
              </span>
              <span className="text-xs text-muted-foreground truncate hidden md:inline">
                · {ctx.connectionName}
              </span>
              {sqlOnlyMode && (
                <span
                  title={sqlOnlyReason || "Manual SQL"}
                  className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-300"
                >
                  <AlertTriangle className="w-3 h-3" /> SQL-Only
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex items-center rounded-lg bg-secondary/70 p-0.5 text-[11px]">
            {(
              [
                { id: "visual", label: "Visual", icon: Eye },
                { id: "sql", label: "SQL", icon: Code2 },
                { id: "ai", label: "AI", icon: Sparkles },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => {
                  setMode(m.id);
                  if (m.id === "sql") setBottomTab("sql");
                }}
                className={cn(
                  "flex items-center gap-1 px-2 py-1 rounded-md font-medium transition-colors",
                  mode === m.id
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <m.icon className="w-3 h-3" />
                {m.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-0.5">
            <Button size="icon" variant="ghost" onClick={handleUndo} disabled={!canUndo} title="Undo" className="h-8 w-8 text-muted-foreground hover:text-foreground">
              <Undo2 className="w-3.5 h-3.5" />
            </Button>
            <Button size="icon" variant="ghost" onClick={handleRedo} disabled={!canRedo} title="Redo" className="h-8 w-8 text-muted-foreground hover:text-foreground">
              <Redo2 className="w-3.5 h-3.5" />
            </Button>
            <Button size="icon" variant="ghost" onClick={() => setOpenDialogOpen(true)} title="Open Saved Query" className="h-8 w-8 text-muted-foreground hover:text-foreground">
              <FolderOpen className="w-3.5 h-3.5" />
            </Button>
            <Button size="icon" variant="ghost" onClick={() => setSaveDialogOpen(true)} title="Save Query" className="h-8 w-8 text-muted-foreground hover:text-foreground">
              <Save className="w-3.5 h-3.5" />
            </Button>
            <Button size="icon" variant="ghost" onClick={() => handleOpenPinDialog()} title="Pin to Custom Dashboard" className="h-8 w-8 text-muted-foreground hover:text-primary">
              <Pin className="w-3.5 h-3.5" />
            </Button>
          </div>

          <Button size="sm" variant="secondary" onClick={handleAutoLoadSchema} className="h-8 px-2.5 gap-1.5 rounded-lg text-xs">
            <LayoutGrid className="w-3.5 h-3.5 text-primary" />
            Auto-Load
          </Button>
          <Button size="sm" variant="ghost" onClick={handleAutoLayout} disabled={state.tables.length === 0} className="h-8 px-2 rounded-lg text-xs text-muted-foreground hover:text-foreground">
            Layout
          </Button>
          <Button size="icon" variant="ghost" onClick={() => fitView({ padding: 0.16, duration: 250 })} title="Fit View" className="h-8 w-8 text-muted-foreground hover:text-foreground">
            <Maximize2 className="w-3.5 h-3.5" />
          </Button>
          {state.tables.length > 0 && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => pushState(createEmptyVisualQueryState())}
              className="h-8 px-2 text-xs text-muted-foreground hover:text-destructive"
            >
              Clear
            </Button>
          )}
          <Button
            size="sm"
            onClick={handleRunQuery}
            disabled={executing || ctx.offlineOnly}
            title={ctx.offlineOnly ? "Schema-only connection" : "Execute read-only SQL"}
            className="h-8 px-3.5 gap-1.5 rounded-lg text-xs font-semibold"
          >
            {executing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3 h-3 fill-current" />}
            Execute
          </Button>
        </div>
      </div>

      {/* High-Visibility AI Diagram Command Bar */}
      <form
        data-tour="vs-ai-bar"
        onSubmit={(e) => {
          e.preventDefault();
          handleAiBuild();
        }}
        className="flex items-center gap-2 rounded-xl border border-primary/35 bg-background/95 dark:bg-zinc-900/90 px-2.5 py-1.5 shadow-sm focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/20 transition-all"
      >
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-primary/15 text-primary text-[10.5px] font-semibold uppercase tracking-wider shrink-0">
          <Sparkles className="w-3 h-3" />
          Ask AI
        </span>
        <input
          value={aiPrompt}
          onChange={(e) => setAiPrompt(e.target.value)}
          placeholder='Ask AI to build your diagram — e.g. "Show top 10 employees by highest salary with department name"'
          className="flex-1 h-8 px-1.5 bg-transparent text-xs sm:text-[13px] text-foreground placeholder:text-muted-foreground/85 outline-none"
        />
        <Button
          type="submit"
          size="sm"
          disabled={aiLoading || !aiPrompt.trim()}
          className="h-8 px-3.5 gap-1.5 rounded-lg text-xs font-semibold shrink-0 shadow-xs"
        >
          {aiLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wand2 className="w-3.5 h-3.5" />}
          Build Diagram
        </Button>
      </form>

      {aiExplanation && (
        <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-primary/10 text-xs text-foreground">
          <span className="truncate flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-primary shrink-0" />
            {aiExplanation}
          </span>
          <button type="button" onClick={() => setAiExplanation(null)} className="text-[11px] text-muted-foreground hover:text-foreground shrink-0">
            Dismiss
          </button>
        </div>
      )}

      {/* Full-Width Balanced 3-Column Workspace */}
      <div className="h-[calc(100vh-7.75rem)] min-h-[580px]">
        <ResizablePanelGroup orientation="horizontal">
          {/* LEFT: Database Explorer */}
          <ResizablePanel defaultSize="248px" minSize="195px" maxSize="360px">
            <aside className="flex flex-col h-full pr-3">
              <div className="flex items-center justify-between px-2 h-8 shrink-0">
                <span className="flex items-center gap-1.5 text-[11.5px] font-semibold truncate">
                  <Database className="w-3.5 h-3.5 text-primary shrink-0" />
                  Database Explorer
                </span>
                <span className="text-[10px] text-muted-foreground">{ctx.snapshot.tables.length}</span>
              </div>

              <div className="px-1 pb-2 shrink-0">
                <div className="relative">
                  <Search className="w-3 h-3 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    value={explorerSearch}
                    onChange={(e) => setExplorerSearch(e.target.value)}
                    placeholder="Filter tables or columns…"
                    className="w-full h-7 pl-7 pr-2 rounded-lg bg-secondary/50 text-[11px] text-foreground placeholder:text-muted-foreground outline-none focus:ring-1 focus:ring-primary/40"
                  />
                </div>
              </div>

              <div className="flex-1 overflow-y-auto no-scrollbar p-1.5 space-y-2 text-[11.5px]">
                {schemasGrouped.map(({ schema, tables }) => (
                  <div key={schema}>
                    <div className="flex items-center gap-1.5 px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      <Layers className="w-3 h-3 text-primary/70" />
                      {schema}
                    </div>
                    {tables.map((t) => {
                      const key = `${t.schema}.${t.name}`;
                      const expanded = expandedExplorerTables.has(key);
                      const isOnCanvas = state.tables.some((st) => st.schema === t.schema && st.name === t.name);
                      return (
                        <div key={key}>
                          <div
                            draggable
                            onDragStart={(e) => {
                              e.dataTransfer.setData(
                                "application/datalens-table",
                                JSON.stringify({ schema: t.schema, name: t.name })
                              );
                              e.dataTransfer.effectAllowed = "move";
                            }}
                            onDoubleClick={() => addTableToCanvas(t.schema, t.name)}
                            className={cn(
                              "group flex items-center gap-1.5 px-1.5 py-1 rounded-lg cursor-grab active:cursor-grabbing transition-colors",
                              isOnCanvas
                                ? "bg-primary/10 text-primary"
                                : "hover:bg-secondary/60 text-foreground/90"
                            )}
                          >
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setExpandedExplorerTables((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(key)) next.delete(key);
                                  else next.add(key);
                                  return next;
                                });
                              }}
                              className="text-muted-foreground hover:text-foreground shrink-0"
                            >
                              {expanded ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                            </button>
                            <Table2 className={cn("w-3.5 h-3.5 shrink-0", isOnCanvas ? "text-primary" : "text-muted-foreground")} />
                            <span className="flex-1 truncate text-[11.5px] font-medium">{t.name}</span>
                            <span className="text-[10px] font-mono text-muted-foreground group-hover:hidden shrink-0">
                              {t.rowCount ? formatCompactRows(t.rowCount) : `${t.columns.length}c`}
                            </span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                addTableToCanvas(t.schema, t.name);
                              }}
                              title={`Add ${t.name} to diagram`}
                              className="hidden group-hover:inline-flex p-0.5 rounded-md bg-primary/15 text-primary hover:bg-primary/25 shrink-0"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                          {expanded && (
                            <div className="pl-6 pr-2 py-0.5 space-y-0.5">
                              {t.columns.map((c) => (
                                <div key={c.name} className="flex items-center justify-between gap-1 text-[10.5px] text-muted-foreground py-[2px]">
                                  <span className="flex items-center gap-1 truncate">
                                    {c.isPrimaryKey && <KeyRound className="w-2.5 h-2.5 text-amber-500 dark:text-amber-400 shrink-0" />}
                                    {c.isForeignKey && !c.isPrimaryKey && <Link2 className="w-2.5 h-2.5 text-sky-500 dark:text-sky-400 shrink-0" />}
                                    <span className="truncate">{c.name}</span>
                                  </span>
                                  <span className="font-mono text-[9.5px] opacity-70 shrink-0">{c.dataType}</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>
            </aside>
          </ResizablePanel>

          <ResizableHandle className="bg-transparent hover:bg-primary/40 transition-colors w-[2px]" />

          {/* CENTER: Blueprint Canvas + Tabbed Clauses/SQL/Results */}
          <ResizablePanel minSize="360px">
            <ResizablePanelGroup orientation="vertical">
              <ResizablePanel defaultSize="64%" minSize="30%">
                <div
                  ref={canvasWrapRef}
                  onDragOver={handleDragOver}
                  onDrop={handleDrop}
                  className="relative w-full h-full rounded-xl overflow-hidden bg-background"
                >
                  {/* Minimal Canvas Status Overlay */}
                  <div className="absolute top-2.5 left-3 right-3 z-10 flex items-center justify-between pointer-events-none text-[10.5px]">
                    <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-card/85 backdrop-blur-md text-primary font-semibold">
                      SELECT
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-card/80 backdrop-blur-md text-muted-foreground hidden sm:inline">
                      {state.tables.length} tables · {state.joins.length} joins
                    </span>
                  </div>

                  {state.tables.length === 0 && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center z-[5] pointer-events-none">
                      <div className="pointer-events-auto max-w-sm rounded-2xl bg-card/90 backdrop-blur-xl p-6 space-y-3">
                        <Workflow className="w-7 h-7 text-primary mx-auto" />
                        <div className="space-y-1">
                          <h3 className="text-[13.5px] font-semibold text-foreground">Query Diagram Canvas</h3>
                          <p className="text-[11.5px] text-muted-foreground leading-relaxed">
                            Drag or double-click tables from <strong className="text-foreground">Database Explorer</strong> to build your query, or load your schema diagram instantly.
                          </p>
                        </div>
                        <Button size="sm" onClick={handleAutoLoadSchema} className="gap-1.5 rounded-lg text-[11.5px] font-semibold">
                          <LayoutGrid className="w-3.5 h-3.5" />
                          Load Schema Diagram
                        </Button>
                      </div>
                    </div>
                  )}

                  <div className="w-full h-full">
                    <ReactFlow
                      nodes={flowNodes}
                      edges={flowEdges}
                      nodeTypes={nodeTypes}
                      edgeTypes={edgeTypes}
                      onNodesChange={handleNodesChange}
                      onConnect={handleConnect}
                      connectionMode={ConnectionMode.Loose}
                      connectionLineType={ConnectionLineType.SmoothStep}
                      connectionLineStyle={{
                        stroke: "#10b981",
                        strokeWidth: 2.2,
                        strokeDasharray: "5 4",
                      }}
                      connectionRadius={28}
                      fitView
                      proOptions={{ hideAttribution: true }}
                      className="bg-background"
                    >
                      <Background
                        id="minor"
                        variant={BackgroundVariant.Lines}
                        gap={20}
                        lineWidth={0.5}
                        color={isDark ? "rgba(255,255,255,0.03)" : "rgba(0,0,0,0.035)"}
                      />
                      <Background
                        id="major"
                        variant={BackgroundVariant.Lines}
                        gap={100}
                        lineWidth={0.8}
                        color={isDark ? "rgba(255,255,255,0.065)" : "rgba(0,0,0,0.07)"}
                      />
                      {showMinimap && (
                        <MiniMap
                          pannable
                          zoomable
                          style={{ width: 132, height: 82, background: "hsl(var(--card) / 0.9)", borderRadius: 10 }}
                          nodeColor={isDark ? "hsl(145 72% 45% / 0.6)" : "hsl(145 72% 40% / 0.5)"}
                          maskColor={isDark ? "rgba(10,10,10,0.65)" : "rgba(255,255,255,0.65)"}
                        />
                      )}
                    </ReactFlow>

                    {/* Custom Theme-Native Floating Zoom & Minimap Controls */}
                    <div className="absolute bottom-3 left-3 z-10 flex items-center gap-0.5 rounded-lg bg-card/90 border border-border/70 backdrop-blur-md p-0.5 shadow-sm">
                      <button
                        type="button"
                        onClick={() => zoomIn({ duration: 150 })}
                        title="Zoom in"
                        className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary/80 transition-colors"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => zoomOut({ duration: 150 })}
                        title="Zoom out"
                        className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary/80 transition-colors"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => fitView({ padding: 0.16, duration: 220 })}
                        title="Fit diagram"
                        className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary/80 transition-colors"
                      >
                        <Maximize2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowMinimap((s) => !s)}
                        title={showMinimap ? "Hide minimap" : "Show minimap"}
                        className={cn(
                          "p-1.5 rounded-md transition-colors",
                          showMinimap
                            ? "text-primary bg-primary/10"
                            : "text-muted-foreground hover:text-foreground hover:bg-secondary/80"
                        )}
                      >
                        <MapIcon className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              </ResizablePanel>

              <ResizableHandle className="bg-transparent hover:bg-primary/40 transition-colors h-[4px]" />

              {/* Bottom Tabbed Clauses + SQL + Results */}
              <ResizablePanel defaultSize="36%" minSize="18%">
                <div className="flex flex-col h-full pt-2">
                  <div className="flex items-center justify-between gap-2 px-1 h-9 border-b border-border/50 shrink-0 overflow-x-auto no-scrollbar">
                    <div className="flex items-center gap-0.5">
                      {bottomTabs.map((tab) => {
                        const active = bottomTab === tab.id;
                        return (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={() => setBottomTab(tab.id)}
                            className={cn(
                              "flex items-center gap-1 px-2.5 h-8 rounded-t-lg text-[11px] font-medium whitespace-nowrap transition-colors border-b-2",
                              active
                                ? "bg-card text-primary border-primary"
                                : "text-muted-foreground border-transparent hover:text-foreground hover:bg-secondary/60"
                            )}
                          >
                            <span>{tab.label}</span>
                            {tab.count !== undefined && (
                              <span className="text-[9.5px] font-mono px-1 rounded bg-background text-muted-foreground border border-border/50">
                                {tab.count}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0 text-[10.5px]">
                      {bottomTab === "sql" && (
                        <>
                          {sqlDirtyFromManual && (
                            <button
                              type="button"
                              onClick={handleSyncSqlToCanvas}
                              className="px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-600 dark:text-amber-300 border border-amber-500/30 hover:bg-amber-500/25"
                            >
                              Sync to Diagram
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleManualSqlChange(formatSqlBasic(manualSql))}
                            className="px-2 py-0.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary"
                          >
                            Format
                          </button>
                          <button
                            type="button"
                            onClick={handleCopySql}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary"
                          >
                            {copiedSql ? <Check className="w-3 h-3 text-primary" /> : <Copy className="w-3 h-3" />}
                            {copiedSql ? "Copied" : "Copy"}
                          </button>
                        </>
                      )}
                      {bottomTab === "results" && (
                        <>
                          {execTimeMs !== null && !execError && (
                            <span className="font-mono text-muted-foreground">{rows.length} rows · {execTimeMs}ms</span>
                          )}
                          {rows.length > 0 && (
                            <button
                              type="button"
                              onClick={handleExportCsv}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary"
                            >
                              <Download className="w-3 h-3" /> CSV
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex-1 min-h-0 overflow-hidden">
                    {bottomTab === "sql" ? (
                      <div className="h-full flex flex-col p-2.5 gap-1.5">
                        {(sqlOnlyMode || compiled.warnings.length > 0) && (
                          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/10 border border-amber-500/30 text-[10.5px] text-amber-700 dark:text-amber-200 shrink-0">
                            <AlertTriangle className="w-3 h-3 shrink-0" />
                            <span>
                              {sqlOnlyMode ? `SQL-Only Mode: ${sqlOnlyReason}` : compiled.warnings.join(" · ")}
                            </span>
                          </div>
                        )}
                        <div className="flex-1 min-h-0">
                          <SqlHighlightEditor
                            value={manualSql}
                            onChange={handleManualSqlChange}
                            placeholder="-- Drag tables onto the diagram, ask AI above, or type a SELECT query…"
                          />
                        </div>
                        {appliedSql && !sqlDirtyFromManual && compiled.params.length > 0 && (
                          <div className="text-[10px] font-mono text-muted-foreground truncate">
                            Params: {compiled.params.map((p, i) => `${ctx.dialect === "mysql" ? "?" : `$${i + 1}`}=${JSON.stringify(p)}`).join(", ")}
                          </div>
                        )}
                      </div>
                    ) : bottomTab === "results" ? (
                      <div className="h-full flex flex-col">
                        {executing ? (
                          <div className="flex-1 flex items-center justify-center gap-2 text-xs text-muted-foreground">
                            <Loader2 className="w-4 h-4 animate-spin text-primary" />
                            Executing read-only query…
                          </div>
                        ) : execError ? (
                          <div className="m-3 rounded-xl border border-destructive/35 bg-destructive/10 p-3 text-xs font-mono text-destructive">
                            {execError}
                          </div>
                        ) : rows.length === 0 ? (
                          <div className="flex-1 flex flex-col items-center justify-center text-xs text-muted-foreground gap-0.5">
                            <p>Click <strong className="text-foreground">Execute</strong> to preview live rows from {ctx.connectionName}.</p>
                            <p className="text-[10.5px]">Zero raw rows are ever sent to AI.</p>
                          </div>
                        ) : (
                          <>
                            <div className="flex-1 overflow-auto no-scrollbar">
                              <table className="w-full border-collapse text-left text-[11px]">
                                <thead className="sticky top-0 bg-secondary border-b border-border/70">
                                  <tr>
                                    {resultCols.map((col) => (
                                      <th key={col} className="px-3 py-1.5 font-mono text-[10.5px] font-semibold text-foreground whitespace-nowrap border-r border-border/50">
                                        {col}
                                      </th>
                                    ))}
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-border/50">
                                  {pagedRows.map((row, rIdx) => (
                                    <tr key={rIdx} className="hover:bg-secondary/35">
                                      {resultCols.map((col) => {
                                        const val = row[col];
                                        return (
                                          <td key={col} className="px-3 py-1.5 font-mono text-[11px] text-foreground/85 whitespace-nowrap max-w-[260px] truncate border-r border-border/40">
                                            {val === null || val === undefined ? (
                                              <span className="text-muted-foreground italic">NULL</span>
                                            ) : typeof val === "object" ? (
                                              JSON.stringify(val)
                                            ) : (
                                              String(val)
                                            )}
                                          </td>
                                        );
                                      })}
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                            {totalPages > 1 && (
                              <div className="flex items-center justify-between px-3 py-1.5 border-t border-border/70 bg-secondary/40 text-[10.5px] text-muted-foreground shrink-0">
                                <span>Page {resultPage + 1} / {totalPages} ({rows.length} rows)</span>
                                <div className="flex gap-1">
                                  <button type="button" disabled={resultPage === 0} onClick={() => setResultPage((p) => Math.max(0, p - 1))} className="p-0.5 rounded hover:bg-secondary disabled:opacity-35">
                                    <ChevronLeft className="w-3.5 h-3.5" />
                                  </button>
                                  <button type="button" disabled={resultPage >= totalPages - 1} onClick={() => setResultPage((p) => Math.min(totalPages - 1, p + 1))} className="p-0.5 rounded hover:bg-secondary disabled:opacity-35">
                                    <ChevronRight className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    ) : bottomTab === "chart" ? (
                      <div className="h-full flex flex-col p-2.5 gap-2">
                        {rows.length === 0 || resultCols.length < 2 ? (
                          <div className="flex-1 flex flex-col items-center justify-center text-xs text-muted-foreground gap-1">
                            <BarChart3 className="w-6 h-6 text-primary/60 mb-1" />
                            <p>Run a query returning at least 1 label column and 1 numeric column to chart results.</p>
                          </div>
                        ) : (() => {
                          const numericCols = resultCols.filter((c) =>
                            rows.slice(0, 20).some((r) => typeof r[c] === "number" || (typeof r[c] === "string" && r[c] !== "" && !Number.isNaN(Number(r[c]))))
                          );
                          const xKey = resultCols.find((c) => !numericCols.includes(c)) ?? resultCols[0];
                          const yKey = numericCols.find((c) => c !== xKey) ?? resultCols[1];
                          const chartData = rows.slice(0, 50).map((r) => ({
                            ...r,
                            [yKey]: Number(r[yKey] ?? 0),
                          }));
                          return (
                            <>
                              <div className="flex items-center justify-between gap-2 text-[11px] shrink-0">
                                <span className="text-muted-foreground font-mono truncate">
                                  {yKey} by {xKey} ({chartData.length} pts)
                                </span>
                                <div className="flex items-center gap-0.5 rounded-lg bg-secondary/70 p-0.5">
                                  {(["bar", "line", "area"] as const).map((ct) => (
                                    <button
                                      key={ct}
                                      type="button"
                                      onClick={() => setChartType(ct)}
                                      className={cn(
                                        "px-2 py-0.5 rounded-md capitalize font-medium transition-colors",
                                        chartType === ct ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
                                      )}
                                    >
                                      {ct}
                                    </button>
                                  ))}
                                </div>
                              </div>
                              <div className="flex-1 min-h-0">
                                <ResponsiveContainer width="100%" height="100%">
                                  {chartType === "line" ? (
                                    <LineChart data={chartData}>
                                      <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                                      <XAxis dataKey={xKey} tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} />
                                      <YAxis tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} />
                                      <RechartsTooltip contentStyle={{ background: "hsl(var(--card))", borderColor: "hsl(var(--border))", fontSize: 11 }} />
                                      <Line type="monotone" dataKey={yKey} stroke="hsl(var(--primary))" strokeWidth={2} dot={false} />
                                    </LineChart>
                                  ) : chartType === "area" ? (
                                    <AreaChart data={chartData}>
                                      <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                                      <XAxis dataKey={xKey} tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} />
                                      <YAxis tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} />
                                      <RechartsTooltip contentStyle={{ background: "hsl(var(--card))", borderColor: "hsl(var(--border))", fontSize: 11 }} />
                                      <Area type="monotone" dataKey={yKey} stroke="hsl(var(--primary))" fill="hsl(var(--primary) / 0.18)" strokeWidth={2} />
                                    </AreaChart>
                                  ) : (
                                    <BarChart data={chartData}>
                                      <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                                      <XAxis dataKey={xKey} tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} />
                                      <YAxis tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} />
                                      <RechartsTooltip contentStyle={{ background: "hsl(var(--card))", borderColor: "hsl(var(--border))", fontSize: 11 }} />
                                      <Bar dataKey={yKey} fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} />
                                    </BarChart>
                                  )}
                                </ResponsiveContainer>
                              </div>
                            </>
                          );
                        })()}
                      </div>
                    ) : (
                      <QueryClauseEditor
                        section={bottomTab}
                        state={state}
                        snapshot={ctx.snapshot}
                        selectedJoinId={selectedJoinId}
                        onChange={pushState}
                      />
                    )}
                  </div>
                </div>
              </ResizablePanel>
            </ResizablePanelGroup>
          </ResizablePanel>

          <ResizableHandle className="bg-transparent hover:bg-primary/40 transition-colors w-[2px]" />

          {/* RIGHT: Document Outline */}
          <ResizablePanel defaultSize="234px" minSize="185px" maxSize="340px">
            <DocumentOutlinePanel
              state={state}
              onSelectTable={handleFocusTable}
              onSelectJoin={handleSelectJoin}
              onJumpToTab={(t) => setBottomTab(t as BottomTab)}
            />
          </ResizablePanel>
        </ResizablePanelGroup>
      </div>

      {/* Save Query Dialog */}
      <Dialog open={saveDialogOpen} onOpenChange={setSaveDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-sm">
              <Bookmark className="w-4 h-4 text-primary" /> Save Query
            </DialogTitle>
            <DialogDescription className="text-xs">
              Save this query to reopen it later in Visual SQL.
            </DialogDescription>
          </DialogHeader>
          <Input value={saveTitle} onChange={(e) => setSaveTitle(e.target.value)} placeholder="e.g. Top 10 Customers by Revenue" autoFocus />
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setSaveDialogOpen(false)}>Cancel</Button>
            <Button size="sm" onClick={handleSaveQuery} disabled={!saveTitle.trim() || savingQuery}>
              {savingQuery ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" /> : null} Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Open Saved Queries Dialog */}
      <Dialog open={openDialogOpen} onOpenChange={setOpenDialogOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-sm">
              <FolderOpen className="w-4 h-4 text-primary" /> Saved Queries
            </DialogTitle>
            <DialogDescription className="text-xs">
              Reopen any saved query onto the diagram or SQL editor.
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-72 overflow-y-auto space-y-1.5">
            {savedQueries.length === 0 ? (
              <p className="text-xs text-muted-foreground py-8 text-center">No saved queries yet.</p>
            ) : (
              savedQueries.map((sq) => (
                <div key={sq.id} className="flex items-center justify-between gap-2 rounded-lg border border-border/70 p-2.5 hover:bg-secondary/40">
                  <button type="button" onClick={() => handleOpenSavedQuery(sq)} className="flex-1 text-left min-w-0">
                    <p className="text-xs font-medium truncate">{sq.title}</p>
                    <p className="text-[10.5px] font-mono text-muted-foreground truncate mt-0.5">{sq.sql}</p>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOpenDialogOpen(false);
                      handleOpenPinDialog({ title: sq.title, sql: sq.sql });
                    }}
                    title="Pin to Custom Dashboard"
                    className="text-muted-foreground hover:text-primary p-1"
                  >
                    <Pin className="w-3.5 h-3.5" />
                  </button>
                  <button type="button" onClick={() => handleDeleteSavedQuery(sq.id)} className="text-muted-foreground hover:text-destructive p-1">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Pin Query to Custom Dashboard Dialog */}
      <Dialog open={pinDialogOpen} onOpenChange={setPinDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-sm">
              <Pin className="w-4 h-4 text-primary" /> Pin Query to Custom Dashboard
            </DialogTitle>
            <DialogDescription className="text-xs">
              Add this SQL query as a live chart or table widget inside any custom dashboard group.
            </DialogDescription>
          </DialogHeader>

          {loadingPinDashboards ? (
            <div className="py-8 flex items-center justify-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="w-4 h-4 animate-spin text-primary" />
              Loading custom dashboards…
            </div>
          ) : pinDashboards.length === 0 ? (
            <div className="py-6 text-center space-y-2.5">
              <p className="text-xs text-muted-foreground">
                No custom dashboards created for this connection yet.
              </p>
              <Link href={`/dashboard/custom?connectionId=${encodeURIComponent(connectionId)}`}>
                <Button size="sm" variant="outline" className="rounded-full text-xs">
                  Create Custom Dashboard First
                </Button>
              </Link>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="space-y-1">
                <label className="text-xs font-semibold">Custom Dashboard Group</label>
                <select
                  value={pinTargetDashId}
                  onChange={(e) => setPinTargetDashId(e.target.value)}
                  className="h-8 w-full rounded-lg border border-border bg-background px-2.5 text-xs"
                >
                  {pinDashboards.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.groupName || d.title}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold">Widget Title</label>
                <Input
                  value={pinTitle}
                  onChange={(e) => setPinTitle(e.target.value)}
                  placeholder="e.g. Top 10 Lab Requests"
                  className="h-8 text-xs"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="text-xs font-semibold">Visualization</label>
                  <select
                    value={pinType}
                    onChange={(e) => {
                      const t = e.target.value as ChartType;
                      setPinType(t);
                      setPinSpan(t === "kpi" ? 1 : t === "table" ? 4 : 2);
                    }}
                    className="h-8 w-full rounded-lg border border-border bg-background px-2.5 text-xs"
                  >
                    <option value="table">Table</option>
                    <option value="kpi">KPI Card</option>
                    <option value="bar">Bar Chart</option>
                    <option value="line">Line Chart</option>
                    <option value="area">Area Chart</option>
                    <option value="pie">Pie Chart</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-semibold">Card Span</label>
                  <select
                    value={pinSpan}
                    onChange={(e) => setPinSpan(Number(e.target.value) as 1 | 2 | 3 | 4)}
                    className="h-8 w-full rounded-lg border border-border bg-background px-2.5 text-xs"
                  >
                    <option value={1}>1x (1/4 width)</option>
                    <option value={2}>2x (Half width)</option>
                    <option value={3}>3x (3/4 width)</option>
                    <option value={4}>4x (Full width)</option>
                  </select>
                </div>
              </div>

              {pinType !== "table" && (
                <div className="grid grid-cols-2 gap-2.5">
                  {pinType !== "kpi" && (
                    <div className="space-y-1">
                      <label className="text-[11px] text-muted-foreground">X-Axis Column</label>
                      <Input
                        value={pinXKey}
                        onChange={(e) => setPinXKey(e.target.value)}
                        placeholder="Auto-detect"
                        className="h-8 text-xs font-mono"
                      />
                    </div>
                  )}
                  <div className={cn("space-y-1", pinType === "kpi" && "col-span-2")}>
                    <label className="text-[11px] text-muted-foreground">Y-Axis / Value Column</label>
                    <Input
                      value={pinYKey}
                      onChange={(e) => setPinYKey(e.target.value)}
                      placeholder="Auto-detect"
                      className="h-8 text-xs font-mono"
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setPinDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={handleConfirmPinToDashboard}
              disabled={pinningQuery || pinDashboards.length === 0 || !pinTargetDashId}
              className="gap-1.5"
            >
              {pinningQuery ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Pin className="w-3.5 h-3.5" />}
              Pin Widget
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function VisualStudioClient({ connectionId }: { connectionId: string }) {
  return (
    <ReactFlowProvider>
      <VisualStudioInner connectionId={connectionId} />
    </ReactFlowProvider>
  );
}
