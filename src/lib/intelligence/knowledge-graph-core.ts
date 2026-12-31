import { explainTableConfidence } from "./understanding-core";
import type {
  DatabaseUnderstanding,
  UnderstandingAmbiguity,
  UnderstandingColumn,
  UnderstandingMetric,
  UnderstandingRelationship,
  UnderstandingRule,
  UnderstandingTable,
} from "./understanding-types";

export type KnowledgeNodeKind =
  | "database"
  | "domain"
  | "table"
  | "metric"
  | "rule"
  | "term"
  | "ambiguity";

export type GraphViewMode = "overview" | "schema" | "intelligence" | "full";

export type DomainPalette = {
  key: string;
  hex: string;
  bgClass: string;
  borderClass: string;
  textClass: string;
  dotClass: string;
};

export const DOMAIN_PALETTES: DomainPalette[] = [
  {
    key: "emerald",
    hex: "#10b981",
    bgClass: "bg-emerald-500/12",
    borderClass: "border-emerald-500/35",
    textClass: "text-emerald-300",
    dotClass: "bg-emerald-400",
  },
  {
    key: "cyan",
    hex: "#06b6d4",
    bgClass: "bg-cyan-500/12",
    borderClass: "border-cyan-500/35",
    textClass: "text-cyan-300",
    dotClass: "bg-cyan-400",
  },
  {
    key: "violet",
    hex: "#8b5cf6",
    bgClass: "bg-violet-500/12",
    borderClass: "border-violet-500/35",
    textClass: "text-violet-300",
    dotClass: "bg-violet-400",
  },
  {
    key: "amber",
    hex: "#f59e0b",
    bgClass: "bg-amber-500/12",
    borderClass: "border-amber-500/35",
    textClass: "text-amber-300",
    dotClass: "bg-amber-400",
  },
  {
    key: "sky",
    hex: "#0ea5e9",
    bgClass: "bg-sky-500/12",
    borderClass: "border-sky-500/35",
    textClass: "text-sky-300",
    dotClass: "bg-sky-400",
  },
  {
    key: "rose",
    hex: "#f43f5e",
    bgClass: "bg-rose-500/12",
    borderClass: "border-rose-500/35",
    textClass: "text-rose-300",
    dotClass: "bg-rose-400",
  },
];

export function pickDomainPalette(domainIndex: number): DomainPalette {
  return DOMAIN_PALETTES[Math.abs(domainIndex) % DOMAIN_PALETTES.length];
}

export type KnowledgeGraphFilterOptions = {
  search?: string;
  viewMode?: GraphViewMode;
  showDomains?: boolean;
  showTables?: boolean;
  showMetrics?: boolean;
  showRules?: boolean;
  showTerms?: boolean;
  showAmbiguities?: boolean;
  showRelationships?: boolean;
  statusFilter?: "all" | "low_confidence" | "unverified" | "open_ambiguities";
};

export type KnowledgeNodeData = {
  id: string;
  kind: KnowledgeNodeKind;
  label: string;
  subtitle: string;
  domain?: string;
  domainColor?: DomainPalette;
  category?: string;
  confidence?: number;
  verified?: boolean;
  verifiedCount?: number;
  rowCount?: number | null;
  columnCount?: number;
  topColumns?: Array<{
    name: string;
    dataType: string;
    isPrimaryKey: boolean;
    isForeignKey: boolean;
    verified: boolean;
  }>;
  tableKey?: string;
  status?: string;
  source?: string;
  included?: boolean;
  lowConfidenceReasons?: string[];
  memberCount?: number;
  dimmed?: boolean;
  highlighted?: boolean;
  table?: UnderstandingTable;
  metric?: UnderstandingMetric;
  rule?: UnderstandingRule;
  ambiguity?: UnderstandingAmbiguity;
  term?: { id: string; term: string; definition: string; synonyms: string[] };
  overview?: DatabaseUnderstanding["overview"];
};

export type KnowledgeGraphNode = {
  id: string;
  type: "knowledgeNode";
  position: { x: number; y: number };
  data: KnowledgeNodeData;
};

export type KnowledgeEdgeKind =
  | "contains_domain"
  | "in_domain"
  | "relationship"
  | "measures"
  | "governs"
  | "clarifies"
  | "defines";

export type KnowledgeGraphEdge = {
  id: string;
  source: string;
  target: string;
  kind: KnowledgeEdgeKind;
  label?: string;
  color?: string;
  relationship?: UnderstandingRelationship;
  dimmed?: boolean;
};

export type KnowledgeGraphLayout = {
  nodes: KnowledgeGraphNode[];
  edges: KnowledgeGraphEdge[];
  domains: string[];
  domainPaletteMap: Record<string, DomainPalette>;
  verifiedPct: number;
  stats: {
    totalNodes: number;
    totalEdges: number;
    domains: number;
    tables: number;
    verifiedTables: number;
    relationships: number;
    metrics: number;
    rules: number;
    terms: number;
    openAmbiguities: number;
  };
};

export const DOMAIN_NODE_PREFIX = "domain::";
export const TABLE_NODE_PREFIX = "table::";
export const METRIC_NODE_PREFIX = "metric::";
export const RULE_NODE_PREFIX = "rule::";
export const TERM_NODE_PREFIX = "term::";
export const AMBIGUITY_NODE_PREFIX = "ambiguity::";
export const DATABASE_NODE_ID = "database::root";

export function makeDomainNodeId(domain: string): string {
  return `${DOMAIN_NODE_PREFIX}${domain.trim() || "General"}`;
}

export function makeTableNodeId(tableKey: string): string {
  return `${TABLE_NODE_PREFIX}${tableKey}`;
}

export function makeMetricNodeId(id: string): string {
  return `${METRIC_NODE_PREFIX}${id}`;
}

export function makeRuleNodeId(id: string): string {
  return `${RULE_NODE_PREFIX}${id}`;
}

export function makeTermNodeId(id: string): string {
  return `${TERM_NODE_PREFIX}${id}`;
}

export function makeAmbiguityNodeId(id: string): string {
  return `${AMBIGUITY_NODE_PREFIX}${id}`;
}

export function parseKnowledgeNodeId(nodeId: string): {
  kind: KnowledgeNodeKind;
  rawId: string;
} | null {
  if (nodeId === DATABASE_NODE_ID) return { kind: "database", rawId: "root" };
  if (nodeId.startsWith(DOMAIN_NODE_PREFIX)) {
    return { kind: "domain", rawId: nodeId.slice(DOMAIN_NODE_PREFIX.length) };
  }
  if (nodeId.startsWith(TABLE_NODE_PREFIX)) {
    return { kind: "table", rawId: nodeId.slice(TABLE_NODE_PREFIX.length) };
  }
  if (nodeId.startsWith(METRIC_NODE_PREFIX)) {
    return { kind: "metric", rawId: nodeId.slice(METRIC_NODE_PREFIX.length) };
  }
  if (nodeId.startsWith(RULE_NODE_PREFIX)) {
    return { kind: "rule", rawId: nodeId.slice(RULE_NODE_PREFIX.length) };
  }
  if (nodeId.startsWith(TERM_NODE_PREFIX)) {
    return { kind: "term", rawId: nodeId.slice(TERM_NODE_PREFIX.length) };
  }
  if (nodeId.startsWith(AMBIGUITY_NODE_PREFIX)) {
    return { kind: "ambiguity", rawId: nodeId.slice(AMBIGUITY_NODE_PREFIX.length) };
  }
  return null;
}

function findMatchingTableKey(
  tables: UnderstandingTable[],
  ref: string
): string | null {
  const clean = ref.trim().toLowerCase();
  if (!clean) return null;
  const exact = tables.find((t) => t.key.toLowerCase() === clean);
  if (exact) return exact.key;
  const tablePart = clean.includes(".") ? clean.split(".").slice(0, 2).join(".") : clean;
  const byShort = tables.find(
    (t) =>
      t.key.toLowerCase() === tablePart ||
      t.name.toLowerCase() === clean ||
      t.name.toLowerCase() === clean.split(".")[0]
  );
  return byShort?.key ?? null;
}

function selectPreviewColumns(columns: UnderstandingColumn[]) {
  const pks = columns.filter((c) => c.isPrimaryKey);
  const fks = columns.filter((c) => !c.isPrimaryKey && c.isForeignKey);
  const rest = columns.filter((c) => !c.isPrimaryKey && !c.isForeignKey);
  return [...pks, ...fks, ...rest].slice(0, 4).map((c) => ({
    name: c.name,
    dataType: c.dataType,
    isPrimaryKey: c.isPrimaryKey,
    isForeignKey: c.isForeignKey,
    verified: c.verified,
  }));
}

/**
 * Pure ego-network calculator: returns the active node ID plus its 1-hop neighbors
 * and connecting edge IDs so hovering/selecting any node instantly clarifies the graph.
 */
export function computeConnectedNeighborhood(
  edges: Array<{ id: string; source: string; target: string }>,
  activeNodeId: string | null
): { nodeIds: Set<string>; edgeIds: Set<string> } {
  const nodeIds = new Set<string>();
  const edgeIds = new Set<string>();
  if (!activeNodeId) return { nodeIds, edgeIds };
  nodeIds.add(activeNodeId);
  for (const e of edges) {
    if (e.source === activeNodeId || e.target === activeNodeId) {
      edgeIds.add(e.id);
      nodeIds.add(e.source);
      nodeIds.add(e.target);
    }
  }
  return { nodeIds, edgeIds };
}

/**
 * Clean, collision-free, domain-columnar layout for the semantic Knowledge Graph.
 * Tables belonging to the same business domain stack neatly inside dedicated vertical lanes
 * with generous breathing room so edges stay legible and uncluttered even on large schemas.
 */
export function buildUnderstandingGraphLayout(
  understanding: DatabaseUnderstanding,
  connectionName: string,
  options: KnowledgeGraphFilterOptions = {}
): KnowledgeGraphLayout {
  const {
    search = "",
    viewMode = "full",
    statusFilter = "all",
  } = options;

  // View mode presets determine smart default visibility when explicit booleans are omitted
  const showDomains =
    options.showDomains ?? (viewMode === "overview" || viewMode === "full");
  const showTables = options.showTables ?? true;
  const showRelationships =
    options.showRelationships ?? (viewMode === "overview" || viewMode === "schema" || viewMode === "full");
  const showMetrics =
    options.showMetrics ?? (viewMode === "intelligence" || viewMode === "full");
  const showRules =
    options.showRules ?? (viewMode === "intelligence" || viewMode === "full");
  const showTerms =
    options.showTerms ?? (viewMode === "intelligence" || viewMode === "full");
  const showAmbiguities =
    options.showAmbiguities ?? (viewMode === "overview" || viewMode === "intelligence" || viewMode === "full");

  const q = search.trim().toLowerCase();
  const nodes: KnowledgeGraphNode[] = [];
  const edges: KnowledgeGraphEdge[] = [];

  // Group tables by domain
  const domainMap = new Map<string, UnderstandingTable[]>();
  for (const t of understanding.tables) {
    const dom = (t.domain || "General").trim() || "General";
    const list = domainMap.get(dom) ?? [];
    list.push(t);
    domainMap.set(dom, list);
  }
  const domains = Array.from(domainMap.keys()).sort((a, b) => {
    // Put largest domains near the center for visual balance
    return (domainMap.get(b)?.length ?? 0) - (domainMap.get(a)?.length ?? 0) || a.localeCompare(b);
  });

  const domainPaletteMap: Record<string, DomainPalette> = {};
  domains.forEach((d, idx) => {
    domainPaletteMap[d] = pickDomainPalette(idx);
  });

  const matchesSearch = (texts: Array<string | undefined>): boolean => {
    if (!q) return true;
    return texts.some((txt) => (txt ?? "").toLowerCase().includes(q));
  };

  // Verified stats across tables + overview + metrics + rules
  const verifiedTables = understanding.tables.filter((t) => t.verified).length;
  const totalCheckpoints = Math.max(
    1,
    understanding.tables.length +
      understanding.metrics.filter((m) => m.included).length +
      understanding.rules.length +
      understanding.ambiguities.length
  );
  const doneCheckpoints =
    verifiedTables +
    understanding.metrics.filter((m) => m.included && m.verified).length +
    understanding.rules.filter((r) => r.verified).length +
    understanding.ambiguities.filter((a) => a.status === "answered").length;
  const verifiedPct = Math.round((doneCheckpoints / totalCheckpoints) * 100);

  // Radial Constellation Layout:
  //   Center (0,0): Database Root orb
  //   Inner ring: Domain cluster orbs (each owns an angular wedge)
  //   Middle ring(s): Table orbs fanned cleanly inside their domain wedge
  //   Outer ring: Metrics, Rules, Terms & Questions anchored near their parent tables
  const CENTER_X = 0;
  const CENTER_Y = 0;

  const totalTables = understanding.tables.length;
  const domainRingR = domains.length <= 1 ? 190 : Math.max(220, 170 + domains.length * 18);
  const tableRingBaseR = showDomains
    ? Math.max(390, domainRingR + 170 + Math.min(180, totalTables * 9))
    : Math.max(230, 160 + totalTables * 18);
  const outerRingR = tableRingBaseR + 215;

  // Tier 0: Database Hub at center
  const showRoot = viewMode !== "schema";
  if (showRoot) {
    nodes.push({
      id: DATABASE_NODE_ID,
      type: "knowledgeNode",
      position: { x: CENTER_X - 36, y: CENTER_Y - 36 },
      data: {
        id: DATABASE_NODE_ID,
        kind: "database",
        label: connectionName || "Database",
        subtitle: understanding.overview.businessDomain || "General",
        domain: understanding.overview.businessDomain,
        confidence: understanding.overview.confidence,
        verified: understanding.overview.verified,
        verifiedCount: verifiedTables,
        memberCount: understanding.tables.length,
        columnCount: understanding.tables.reduce((acc, t) => acc + t.columns.length, 0),
        overview: understanding.overview,
        dimmed: q
          ? !matchesSearch([
              connectionName,
              understanding.overview.summary,
              understanding.overview.businessDomain,
              understanding.overview.likelyUseCase,
            ])
          : false,
      },
    });
  }

  // Build angular sectors per domain proportional to table count (minimum wedge for small domains)
  const sectorWeights = domains.map((d) => Math.max(1.2, (domainMap.get(d)?.length ?? 1)));
  const totalWeight = sectorWeights.reduce((a, b) => a + b, 0) || 1;
  const startAngleOffset = -Math.PI / 2;

  const tableAngles = new Map<string, number>();
  const visibleTableIds = new Set<string>();
  let angleCursor = startAngleOffset;

  domains.forEach((dom, dIdx) => {
    const members = domainMap.get(dom) ?? [];
    const pal = domainPaletteMap[dom] ?? pickDomainPalette(dIdx);
    const wedge = (sectorWeights[dIdx] / totalWeight) * Math.PI * 2;
    const midAngle = angleCursor + wedge / 2;
    const domId = makeDomainNodeId(dom);
    const domVerified = members.filter((m) => m.verified).length;
    const domDimmed = q ? !matchesSearch([dom, ...members.map((m) => m.name)]) : false;

    if (showDomains) {
      const dx = Math.cos(midAngle) * domainRingR;
      const dy = Math.sin(midAngle) * domainRingR;
      nodes.push({
        id: domId,
        type: "knowledgeNode",
        position: { x: Math.round(dx - 26), y: Math.round(dy - 26) },
        data: {
          id: domId,
          kind: "domain",
          label: dom,
          subtitle: `${members.length} tables`,
          domain: dom,
          domainColor: pal,
          confidence:
            members.length > 0
              ? members.reduce((s, m) => s + m.confidence, 0) / members.length
              : 0.7,
          verified: members.length > 0 && domVerified === members.length,
          verifiedCount: domVerified,
          memberCount: members.length,
          dimmed: domDimmed,
        },
      });
      if (showRoot) {
        edges.push({
          id: `edge::root->${domId}`,
          source: DATABASE_NODE_ID,
          target: domId,
          kind: "contains_domain",
          label: "contains",
          color: pal.hex,
          dimmed: domDimmed,
        });
      }
    }

    // Fan member tables cleanly inside this domain's wedge (stagger radii if crowded!)
    if (showTables) {
      const pad = members.length > 1 ? Math.min(0.14, wedge * 0.14) : 0;
      const usableWedge = Math.max(0.25, wedge - pad * 2);
      const step = members.length > 1 ? usableWedge / (members.length - 1) : 0;
      const startA = members.length > 1 ? angleCursor + pad : midAngle;

      members.forEach((tbl, tIdx) => {
        const angle = startA + tIdx * step;
        // Stagger odd/even tables slightly when dense so labels never touch
        const arcLen = usableWedge * tableRingBaseR;
        const needsStagger = members.length > 1 && arcLen / members.length < 135;
        const r = tableRingBaseR + (needsStagger ? (tIdx % 2 === 0 ? -42 : 48) : 0);

        const tx = Math.cos(angle) * r;
        const ty = Math.sin(angle) * r;
        const tblId = makeTableNodeId(tbl.key);
        tableAngles.set(tbl.key, angle);
        visibleTableIds.add(tblId);

        const lowReasons = explainTableConfidence(tbl, understanding.relationships);
        const searchMatch = matchesSearch([
          tbl.key,
          tbl.name,
          tbl.domain,
          tbl.category,
          tbl.purpose,
          tbl.notes,
          ...tbl.columns.map((c) => `${c.name} ${c.businessMeaning}`),
        ]);
        const statusMatch =
          statusFilter === "all"
            ? true
            : statusFilter === "low_confidence"
              ? !tbl.verified && tbl.confidence < 0.75
              : statusFilter === "unverified"
                ? !tbl.verified
                : understanding.ambiguities.some(
                    (a) =>
                      a.status === "open" &&
                      findMatchingTableKey(understanding.tables, a.target) === tbl.key
                  );

        nodes.push({
          id: tblId,
          type: "knowledgeNode",
          position: { x: Math.round(tx - 22), y: Math.round(ty - 22) },
          data: {
            id: tblId,
            kind: "table",
            label: tbl.name,
            subtitle: tbl.schema !== "public" ? `${tbl.schema} · ${tbl.category}` : tbl.category,
            domain: dom,
            domainColor: pal,
            category: tbl.category,
            confidence: tbl.confidence,
            verified: tbl.verified,
            rowCount: tbl.rowCount,
            columnCount: tbl.columns.length,
            topColumns: selectPreviewColumns(tbl.columns),
            tableKey: tbl.key,
            lowConfidenceReasons: lowReasons,
            table: tbl,
            dimmed: !searchMatch || !statusMatch,
          },
        });

        if (showDomains) {
          edges.push({
            id: `edge::${domId}->${tblId}`,
            source: domId,
            target: tblId,
            kind: "in_domain",
            label: "includes",
            color: pal.hex,
            dimmed: !searchMatch || !statusMatch,
          });
        } else if (showRoot) {
          edges.push({
            id: `edge::root->${tblId}`,
            source: DATABASE_NODE_ID,
            target: tblId,
            kind: "in_domain",
            label: "includes",
            color: pal.hex,
            dimmed: !searchMatch || !statusMatch,
          });
        }
      });
    }

    angleCursor += wedge;
  });

  // Table-to-table Relationship edges
  if (showTables && showRelationships) {
    understanding.relationships.forEach((rel) => {
      const srcKey = findMatchingTableKey(understanding.tables, rel.sourceTable);
      const tgtKey = findMatchingTableKey(understanding.tables, rel.targetTable);
      if (!srcKey || !tgtKey) return;
      const srcId = makeTableNodeId(srcKey);
      const tgtId = makeTableNodeId(tgtKey);
      if (!visibleTableIds.has(srcId) || !visibleTableIds.has(tgtId)) return;

      const relDimmed = Boolean(
        q &&
          !matchesSearch([
            rel.sourceTable,
            rel.sourceColumn,
            rel.targetTable,
            rel.targetColumn,
            rel.meaning,
          ])
      );

      edges.push({
        id: `edge::rel::${rel.id}`,
        source: srcId,
        target: tgtId,
        kind: "relationship",
        label: `${rel.sourceColumn} → ${rel.targetColumn}`,
        relationship: rel,
        dimmed: relDimmed,
      });
    });
  }

  // Gather outer-ring knowledge satellites anchored near the exact tables they connect to
  type SatelliteEntry = {
    node: KnowledgeGraphNode;
    edges: KnowledgeGraphEdge[];
    preferredAngle: number;
  };
  const satellites: SatelliteEntry[] = [];
  let fallbackIdx = 0;
  const pickAngle = (refs: string[]): number => {
    for (const ref of refs) {
      const key = findMatchingTableKey(understanding.tables, ref);
      if (key && tableAngles.has(key)) return tableAngles.get(key)!;
    }
    return startAngleOffset + ((fallbackIdx++ * 0.6180339887) % 1) * Math.PI * 2;
  };

  if (showMetrics) {
    understanding.metrics.forEach((m) => {
      const nodeId = makeMetricNodeId(m.id);
      const matchSearch = matchesSearch([m.name, m.definition, m.formulaSql, ...m.sourceTables]);
      const matchStatus =
        statusFilter === "all"
          ? true
          : statusFilter === "low_confidence"
            ? !m.verified && m.confidence < 0.75
            : statusFilter === "unverified"
              ? !m.verified
              : false;
      const mEdges: KnowledgeGraphEdge[] = [];
      m.sourceTables.forEach((ref) => {
        const key = findMatchingTableKey(understanding.tables, ref);
        if (key && visibleTableIds.has(makeTableNodeId(key))) {
          mEdges.push({
            id: `edge::metric::${m.id}->${key}`,
            source: makeTableNodeId(key),
            target: nodeId,
            kind: "measures",
            label: "measures",
            dimmed: !matchSearch || !matchStatus,
          });
        }
      });
      satellites.push({
        preferredAngle: pickAngle(m.sourceTables),
        edges: mEdges,
        node: {
          id: nodeId,
          type: "knowledgeNode",
          position: { x: 0, y: 0 },
          data: {
            id: nodeId,
            kind: "metric",
            label: m.name,
            subtitle: m.unit ? `${m.unit}` : "metric",
            confidence: m.confidence,
            verified: m.verified,
            included: m.included,
            metric: m,
            dimmed: !matchSearch || !matchStatus,
          },
        },
      });
    });
  }

  if (showRules) {
    understanding.rules.forEach((r) => {
      const nodeId = makeRuleNodeId(r.id);
      const matchSearch = matchesSearch([r.title, r.description, ...r.relatedTables]);
      const matchStatus =
        statusFilter === "all"
          ? true
          : statusFilter === "low_confidence"
            ? !r.verified && r.confidence < 0.75
            : statusFilter === "unverified"
              ? !r.verified
              : false;
      const rEdges: KnowledgeGraphEdge[] = [];
      r.relatedTables.forEach((ref) => {
        const key = findMatchingTableKey(understanding.tables, ref);
        if (key && visibleTableIds.has(makeTableNodeId(key))) {
          rEdges.push({
            id: `edge::rule::${r.id}->${key}`,
            source: makeTableNodeId(key),
            target: nodeId,
            kind: "governs",
            label: "governed by",
            dimmed: !matchSearch || !matchStatus,
          });
        }
      });
      // Cross-link Rules ↔ Metrics that operate on the same table(s) for true knowledge web
      if (showMetrics) {
        understanding.metrics.forEach((m) => {
          const sharesTable = r.relatedTables.some((rt) => m.sourceTables.includes(rt));
          if (sharesTable) {
            rEdges.push({
              id: `edge::rule-metric::${r.id}->${m.id}`,
              source: nodeId,
              target: makeMetricNodeId(m.id),
              kind: "governs",
              label: "applies to",
              dimmed: !matchSearch || !matchStatus,
            });
          }
        });
      }
      satellites.push({
        preferredAngle: pickAngle(r.relatedTables),
        edges: rEdges,
        node: {
          id: nodeId,
          type: "knowledgeNode",
          position: { x: 0, y: 0 },
          data: {
            id: nodeId,
            kind: "rule",
            label: r.title,
            subtitle: "rule",
            confidence: r.confidence,
            verified: r.verified,
            rule: r,
            dimmed: !matchSearch || !matchStatus,
          },
        },
      });
    });
  }

  if (showAmbiguities) {
    understanding.ambiguities.forEach((a) => {
      const nodeId = makeAmbiguityNodeId(a.id);
      const matchSearch = matchesSearch([a.target, a.question, a.reason, a.answer]);
      const matchStatus =
        statusFilter === "all"
          ? true
          : statusFilter === "open_ambiguities"
            ? a.status === "open"
            : statusFilter === "unverified"
              ? a.status !== "answered"
              : a.status === "open";
      const aEdges: KnowledgeGraphEdge[] = [];
      const key = findMatchingTableKey(understanding.tables, a.target);
      if (key && visibleTableIds.has(makeTableNodeId(key))) {
        aEdges.push({
          id: `edge::amb::${a.id}->${key}`,
          source: makeTableNodeId(key),
          target: nodeId,
          kind: "clarifies",
          label: "clarifies",
          dimmed: !matchSearch || !matchStatus,
        });
      }
      satellites.push({
        preferredAngle: pickAngle([a.target]),
        edges: aEdges,
        node: {
          id: nodeId,
          type: "knowledgeNode",
          position: { x: 0, y: 0 },
          data: {
            id: nodeId,
            kind: "ambiguity",
            label: a.target || "question",
            subtitle: a.status === "answered" ? "done" : a.status === "skipped" ? "skipped" : "open",
            status: a.status,
            verified: a.status === "answered",
            ambiguity: a,
            dimmed: !matchSearch || !matchStatus,
          },
        },
      });
    });
  }

  if (showTerms) {
    understanding.additionalContext.terminology.forEach((term, tIdx) => {
      const nodeId = makeTermNodeId(term.id);
      const matchSearch = matchesSearch([term.term, term.definition, ...term.synonyms]);
      const matchStatus = statusFilter === "all";
      const tEdges: KnowledgeGraphEdge[] = [];
      const keywords = [term.term, ...term.synonyms]
        .map((s) => s.trim().toLowerCase())
        .filter((s) => s.length >= 2);
      const matchedTables: string[] = [];
      for (const tbl of understanding.tables) {
        const hay = `${tbl.name} ${tbl.domain} ${tbl.purpose}`.toLowerCase();
        if (keywords.some((kw) => hay.includes(kw))) {
          const tid = makeTableNodeId(tbl.key);
          if (visibleTableIds.has(tid)) {
            matchedTables.push(tbl.key);
            tEdges.push({
              id: `edge::term-table::${term.id}->${tbl.key}`,
              source: nodeId,
              target: tid,
              kind: "defines",
              label: "defines",
              dimmed: !matchSearch || !matchStatus,
            });
          }
        }
      }
      if (tEdges.length === 0 && showRoot) {
        tEdges.push({
          id: `edge::term::${term.id}`,
          source: nodeId,
          target: DATABASE_NODE_ID,
          kind: "defines",
          label: "defines",
          dimmed: !matchSearch || !matchStatus,
        });
      }
      satellites.push({
        preferredAngle:
          matchedTables.length > 0
            ? pickAngle(matchedTables)
            : startAngleOffset +
              Math.PI +
              (tIdx - understanding.additionalContext.terminology.length / 2) * 0.24,
        edges: tEdges,
        node: {
          id: nodeId,
          type: "knowledgeNode",
          position: { x: 0, y: 0 },
          data: {
            id: nodeId,
            kind: "term",
            label: term.term,
            subtitle: "term",
            verified: true,
            term,
            dimmed: !matchSearch || !matchStatus,
          },
        },
      });
    });
  }

  // Sort satellites by preferred angle and push apart slightly so zero orbs overlap!
  if (satellites.length > 0) {
    satellites.sort((a, b) => a.preferredAngle - b.preferredAngle);
    const minAngGap = Math.max(0.18, (Math.PI * 2) / Math.max(satellites.length + 2, 10));
    const placedAngles: number[] = [];

    satellites.forEach((sat, idx) => {
      let a = sat.preferredAngle;
      if (idx > 0) {
        const prev = placedAngles[idx - 1];
        if (a - prev < minAngGap) {
          a = prev + minAngGap;
        }
      }
      placedAngles.push(a);
      const r = outerRingR + (idx % 2 === 0 ? 0 : 62);
      sat.node.position = {
        x: Math.round(Math.cos(a) * r - 18),
        y: Math.round(Math.sin(a) * r - 18),
      };
      nodes.push(sat.node);
      edges.push(...sat.edges);
    });
  }

  return {
    nodes,
    edges,
    domains,
    domainPaletteMap,
    verifiedPct,
    stats: {
      totalNodes: nodes.length,
      totalEdges: edges.length,
      domains: domains.length,
      tables: understanding.tables.length,
      verifiedTables,
      relationships: understanding.relationships.length,
      metrics: understanding.metrics.length,
      rules: understanding.rules.length,
      terms: understanding.additionalContext.terminology.length,
      openAmbiguities: understanding.ambiguities.filter((a) => a.status === "open").length,
    },
  };
}

/**
 * Rename a domain cluster — updates every table in that domain consistently.
 */
export function renameDomainInUnderstanding(
  draft: DatabaseUnderstanding,
  oldDomain: string,
  newDomain: string
): DatabaseUnderstanding {
  const clean = newDomain.trim();
  if (!clean || clean === oldDomain) return draft;
  return {
    ...draft,
    overview:
      draft.overview.businessDomain === oldDomain
        ? { ...draft.overview, businessDomain: clean }
        : draft.overview,
    tables: draft.tables.map((t) =>
      (t.domain || "General").trim() === oldDomain.trim()
        ? { ...t, domain: clean }
        : t
    ),
  };
}

export function setDomainVerifiedInUnderstanding(
  draft: DatabaseUnderstanding,
  domain: string,
  verified: boolean
): DatabaseUnderstanding {
  return {
    ...draft,
    tables: draft.tables.map((t) =>
      (t.domain || "General").trim() === domain.trim()
        ? { ...t, verified, confidence: verified ? 1 : Math.min(t.confidence, 0.72) }
        : t
    ),
  };
}

export function updateTableInUnderstanding(
  draft: DatabaseUnderstanding,
  tableKey: string,
  patch: Partial<Pick<UnderstandingTable, "purpose" | "domain" | "category" | "notes" | "verified" | "confidence">>
): DatabaseUnderstanding {
  return {
    ...draft,
    tables: draft.tables.map((t) =>
      t.key === tableKey
        ? {
            ...t,
            ...patch,
            confidence: patch.verified === true ? 1 : (patch.confidence ?? t.confidence),
          }
        : t
    ),
  };
}

export function updateColumnInUnderstanding(
  draft: DatabaseUnderstanding,
  tableKey: string,
  columnName: string,
  patch: Partial<Pick<UnderstandingColumn, "businessMeaning" | "semanticType" | "sensitivity" | "customNotes" | "verified">>
): DatabaseUnderstanding {
  return {
    ...draft,
    tables: draft.tables.map((t) => {
      if (t.key !== tableKey) return t;
      return {
        ...t,
        columns: t.columns.map((c) =>
          c.name === columnName
            ? {
                ...c,
                ...patch,
                confidence: patch.verified === true ? 1 : c.confidence,
              }
            : c
        ),
      };
    }),
  };
}

export function upsertRelationshipInUnderstanding(
  draft: DatabaseUnderstanding,
  rel: UnderstandingRelationship
): DatabaseUnderstanding {
  const exists = draft.relationships.some((r) => r.id === rel.id);
  return {
    ...draft,
    relationships: exists
      ? draft.relationships.map((r) => (r.id === rel.id ? rel : r))
      : [...draft.relationships, rel],
  };
}

export function deleteRelationshipFromUnderstanding(
  draft: DatabaseUnderstanding,
  relId: string
): DatabaseUnderstanding {
  return {
    ...draft,
    relationships: draft.relationships.filter((r) => r.id !== relId),
  };
}

export function deleteNodeFromUnderstanding(
  draft: DatabaseUnderstanding,
  nodeId: string
): DatabaseUnderstanding {
  const parsed = parseKnowledgeNodeId(nodeId);
  if (!parsed) return draft;
  switch (parsed.kind) {
    case "metric":
      return { ...draft, metrics: draft.metrics.filter((m) => m.id !== parsed.rawId) };
    case "rule":
      return { ...draft, rules: draft.rules.filter((r) => r.id !== parsed.rawId) };
    case "ambiguity":
      return {
        ...draft,
        ambiguities: draft.ambiguities.filter((a) => a.id !== parsed.rawId),
      };
    case "term":
      return {
        ...draft,
        additionalContext: {
          ...draft.additionalContext,
          terminology: draft.additionalContext.terminology.filter((t) => t.id !== parsed.rawId),
        },
      };
    default:
      return draft;
  }
}

export function addMetricToUnderstanding(
  draft: DatabaseUnderstanding,
  metric: Omit<UnderstandingMetric, "id"> & { id?: string }
): { draft: DatabaseUnderstanding; nodeId: string } {
  const id = metric.id || `metric-user-${crypto.randomUUID().slice(0, 8)}`;
  const entry: UnderstandingMetric = { ...metric, id };
  return {
    draft: { ...draft, metrics: [...draft.metrics, entry] },
    nodeId: makeMetricNodeId(id),
  };
}

export function addRuleToUnderstanding(
  draft: DatabaseUnderstanding,
  rule: Omit<UnderstandingRule, "id"> & { id?: string }
): { draft: DatabaseUnderstanding; nodeId: string } {
  const id = rule.id || `rule-user-${crypto.randomUUID().slice(0, 8)}`;
  const entry: UnderstandingRule = { ...rule, id };
  return {
    draft: { ...draft, rules: [...draft.rules, entry] },
    nodeId: makeRuleNodeId(id),
  };
}

export function addTermToUnderstanding(
  draft: DatabaseUnderstanding,
  term: { term: string; definition: string; synonyms?: string[]; id?: string }
): { draft: DatabaseUnderstanding; nodeId: string } {
  const id = term.id || `term-user-${crypto.randomUUID().slice(0, 8)}`;
  return {
    draft: {
      ...draft,
      additionalContext: {
        ...draft.additionalContext,
        terminology: [
          ...draft.additionalContext.terminology,
          {
            id,
            term: term.term,
            definition: term.definition,
            synonyms: term.synonyms ?? [],
          },
        ],
      },
    },
    nodeId: makeTermNodeId(id),
  };
}

export function addAmbiguityToUnderstanding(
  draft: DatabaseUnderstanding,
  amb: Omit<UnderstandingAmbiguity, "id"> & { id?: string }
): { draft: DatabaseUnderstanding; nodeId: string } {
  const id = amb.id || `amb-user-${crypto.randomUUID().slice(0, 8)}`;
  return {
    draft: { ...draft, ambiguities: [...draft.ambiguities, { ...amb, id }] },
    nodeId: makeAmbiguityNodeId(id),
  };
}

export function computeUnderstandingDiffStats(
  aiDraft: DatabaseUnderstanding,
  userDraft: DatabaseUnderstanding
): {
  changedTables: number;
  changedColumns: number;
  changedRelationships: number;
  changedMetrics: number;
  changedRules: number;
  changedTerms: number;
  answeredAmbiguities: number;
  totalEdits: number;
} {
  const aiTableMap = new Map(aiDraft.tables.map((t) => [t.key, t]));
  let changedTables = 0;
  let changedColumns = 0;
  for (const t of userDraft.tables) {
    const orig = aiTableMap.get(t.key);
    if (!orig) {
      changedTables++;
      continue;
    }
    if (
      t.purpose !== orig.purpose ||
      t.domain !== orig.domain ||
      t.category !== orig.category ||
      t.notes !== orig.notes ||
      t.verified !== orig.verified
    ) {
      changedTables++;
    }
    const origCols = new Map(orig.columns.map((c) => [c.name, c]));
    for (const c of t.columns) {
      const oc = origCols.get(c.name);
      if (
        !oc ||
        c.businessMeaning !== oc.businessMeaning ||
        c.semanticType !== oc.semanticType ||
        c.sensitivity !== oc.sensitivity ||
        c.customNotes !== oc.customNotes ||
        c.verified !== oc.verified
      ) {
        changedColumns++;
      }
    }
  }

  const changedRelationships =
    JSON.stringify(aiDraft.relationships) !== JSON.stringify(userDraft.relationships)
      ? Math.max(1, Math.abs(userDraft.relationships.length - aiDraft.relationships.length) || 1)
      : 0;
  const changedMetrics =
    JSON.stringify(aiDraft.metrics) !== JSON.stringify(userDraft.metrics)
      ? Math.max(1, Math.abs(userDraft.metrics.length - aiDraft.metrics.length) || 1)
      : 0;
  const changedRules =
    JSON.stringify(aiDraft.rules) !== JSON.stringify(userDraft.rules)
      ? Math.max(1, Math.abs(userDraft.rules.length - aiDraft.rules.length) || 1)
      : 0;
  const changedTerms = userDraft.additionalContext.terminology.length;
  const answeredAmbiguities = userDraft.ambiguities.filter((a) => a.status === "answered").length;

  return {
    changedTables,
    changedColumns,
    changedRelationships,
    changedMetrics,
    changedRules,
    changedTerms,
    answeredAmbiguities,
    totalEdits:
      changedTables +
      changedColumns +
      changedRelationships +
      changedMetrics +
      changedRules +
      changedTerms +
      answeredAmbiguities,
  };
}
