import {
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from "d3";
import {
  DEFAULT_STUDIO_METADATA,
  type GraphAssistantProposal,
  type GraphLayoutAlgorithm,
  type GraphValidationIssue,
  type GraphValidationReport,
  type GraphVersionDiff,
  type StudioMetadata,
  type VisualizationConfig,
} from "./kg-studio-types";
import type { DatabaseUnderstanding, UnderstandingTable } from "./understanding-types";
import type { KnowledgeGraphEdge, KnowledgeGraphNode } from "./knowledge-graph-core";

export type StudioLayoutNode = KnowledgeGraphNode;
export type StudioLayoutEdge = KnowledgeGraphEdge;

interface SimNode extends SimulationNodeDatum {
  id: string;
  group: number;
  radius: number;
}

/**
 * Pure deterministic layout engine supporting all 5 requested algorithms:
 *  - force (real d3-force simulation, synchronous ticks → zero runtime jitter!)
 *  - hierarchical (tiered top-down ontology tree)
 *  - radial (concentric Knowledge Graph constellation)
 *  - circular (uniform ring sorted by type/domain)
 *  - grid (clean aligned matrix)
 */
export function applyStudioLayout(
  nodes: StudioLayoutNode[],
  edges: StudioLayoutEdge[],
  algorithm: GraphLayoutAlgorithm,
  viz: Partial<VisualizationConfig> = {}
): StudioLayoutNode[] {
  if (nodes.length === 0) return nodes;
  const spacing = viz.spacing ?? 1;
  const clusterSep = viz.clusterSeparation ?? 1;

  if (algorithm === "radial") {
    return nodes.map((n) => ({
      ...n,
      position: {
        x: Math.round(n.position.x * spacing),
        y: Math.round(n.position.y * spacing),
      },
    }));
  }

  if (algorithm === "circular") {
    const sorted = [...nodes].sort((a, b) => {
      const order: Record<string, number> = {
        database: 0,
        domain: 1,
        table: 2,
        metric: 3,
        rule: 4,
        term: 5,
        ambiguity: 6,
      };
      return (
        (order[a.data.kind] ?? 9) - (order[b.data.kind] ?? 9) ||
        (a.data.domain ?? "").localeCompare(b.data.domain ?? "") ||
        a.data.label.localeCompare(b.data.label)
      );
    });
    const r = Math.max(280, sorted.length * 36) * spacing;
    const pos = new Map<string, { x: number; y: number }>();
    sorted.forEach((n, idx) => {
      const angle = -Math.PI / 2 + (idx / Math.max(1, sorted.length)) * Math.PI * 2;
      pos.set(n.id, {
        x: Math.round(Math.cos(angle) * r),
        y: Math.round(Math.sin(angle) * r),
      });
    });
    return nodes.map((n) => ({ ...n, position: pos.get(n.id) ?? n.position }));
  }

  if (algorithm === "grid") {
    const cols = Math.max(3, Math.ceil(Math.sqrt(nodes.length)));
    const cellW = 195 * spacing;
    const cellH = 160 * spacing;
    const sorted = [...nodes].sort((a, b) => a.data.kind.localeCompare(b.data.kind));
    const pos = new Map<string, { x: number; y: number }>();
    sorted.forEach((n, idx) => {
      pos.set(n.id, {
        x: Math.round((idx % cols) * cellW),
        y: Math.round(Math.floor(idx / cols) * cellH),
      });
    });
    return nodes.map((n) => ({ ...n, position: pos.get(n.id) ?? n.position }));
  }

  if (algorithm === "hierarchical") {
    const tiers: Array<StudioLayoutNode[]> = [[], [], [], []];
    for (const n of nodes) {
      if (n.data.kind === "database") tiers[0].push(n);
      else if (n.data.kind === "domain") tiers[1].push(n);
      else if (n.data.kind === "table") tiers[2].push(n);
      else tiers[3].push(n);
    }
    const pos = new Map<string, { x: number; y: number }>();
    const rowGap = 230 * spacing;
    tiers.forEach((tier, tIdx) => {
      if (tier.length === 0) return;
      const colGap = (tIdx === 2 ? 190 : 180) * spacing;
      const totalW = (tier.length - 1) * colGap;
      tier.forEach((n, i) => {
        pos.set(n.id, {
          x: Math.round(i * colGap - totalW / 2),
          y: Math.round(tIdx * rowGap),
        });
      });
    });
    return nodes.map((n) => ({ ...n, position: pos.get(n.id) ?? n.position }));
  }

  // Default: Real synchronous d3-force layout (Neo4j Bloom–style natural graph clustering!)
  const nodeIds = new Set(nodes.map((n) => n.id));
  const domainList = Array.from(new Set(nodes.map((n) => n.data.domain ?? "General")));
  const domIdxMap = new Map(domainList.map((d, i) => [d, i]));

  const simNodes: SimNode[] = nodes.map((n, i) => {
    const baseR =
      n.data.kind === "database"
        ? 58
        : n.data.kind === "domain"
          ? 44
          : n.data.kind === "table"
            ? 42
            : 34;
    return {
      id: n.id,
      group: domIdxMap.get(n.data.domain ?? "General") ?? 0,
      radius: baseR * spacing,
      x: n.position.x || Math.cos(i * 1.1) * 180,
      y: n.position.y || Math.sin(i * 1.1) * 180,
      ...(n.data.kind === "database" ? { fx: 0, fy: 0 } : {}),
    };
  });

  const simLinks: Array<SimulationLinkDatum<SimNode>> = edges
    .filter((e) => nodeIds.has(e.source) && nodeIds.has(e.target))
    .map((e) => ({
      source: e.source,
      target: e.target,
      distance:
        (e.kind === "contains_domain"
          ? 180
          : e.kind === "in_domain"
            ? 145
            : e.kind === "relationship"
              ? 185
              : 155) * spacing,
    }));

  const sim = forceSimulation<SimNode>(simNodes)
    .force(
      "link",
      forceLink<SimNode, SimulationLinkDatum<SimNode>>(simLinks)
        .id((d) => d.id)
        .distance((l) => (l as { distance?: number }).distance ?? 160)
        .strength(0.42)
    )
    .force("charge", forceManyBody<SimNode>().strength(-620 * clusterSep))
    .force(
      "collide",
      forceCollide<SimNode>().radius((d) => d.radius + 32 * spacing).iterations(3)
    )
    .force("x", forceX<SimNode>(0).strength(0.035))
    .force("y", forceY<SimNode>(0).strength(0.035))
    .stop();

  const ticks = nodes.length > 60 ? 110 : 180;
  for (let i = 0; i < ticks; i++) sim.tick();

  const posMap = new Map<string, { x: number; y: number }>();
  for (const sn of simNodes) {
    posMap.set(sn.id, {
      x: Math.round(sn.x ?? 0),
      y: Math.round(sn.y ?? 0),
    });
  }

  return nodes.map((n) => ({
    ...n,
    position: posMap.get(n.id) ?? n.position,
  }));
}

/**
 * Validates draft knowledge graph integrity prior to global publishing.
 */
export function validateKnowledgeGraph(
  draft: DatabaseUnderstanding,
  studioMeta: StudioMetadata = DEFAULT_STUDIO_METADATA
): GraphValidationReport {
  const issues: GraphValidationIssue[] = [];
  const tableKeys = new Set(draft.tables.map((t) => t.key.toLowerCase()));
  const tableNames = new Map<string, string[]>();
  const connectedTables = new Set<string>();

  for (const t of draft.tables) {
    const k = t.name.toLowerCase();
    const list = tableNames.get(k) ?? [];
    list.push(t.key);
    tableNames.set(k, list);
  }

  // Duplicate short names
  let duplicateNames = 0;
  for (const [name, keys] of tableNames.entries()) {
    if (keys.length > 1) {
      duplicateNames++;
      issues.push({
        id: `dup-${name}`,
        severity: "warning",
        category: "duplicate",
        message: `Multiple entities share name "${name}": ${keys.join(", ")}.`,
        targetId: `table::${keys[0]}`,
      });
    }
  }

  // Broken references inside relationships
  let brokenReferences = 0;
  const activeAiRelationships = draft.relationships.filter((r) => {
    if (studioMeta.graphConfig.disabledRelIds.includes(r.id)) return false;
    const pol = studioMeta.aiConfig.relationshipPolicy;
    if (pol === "verified_only") return r.source === "verified_db" || r.verified;
    if (pol === "manually_approved") return r.verified;
    return true;
  }).length;

  for (const r of draft.relationships) {
    const srcOk = tableKeys.has(r.sourceTable.toLowerCase());
    const tgtOk = tableKeys.has(r.targetTable.toLowerCase());
    if (!srcOk || !tgtOk) {
      brokenReferences++;
      issues.push({
        id: `broken-rel-${r.id}`,
        severity: "error",
        category: "broken_ref",
        message: `Relationship ${r.sourceTable}.${r.sourceColumn} → ${r.targetTable}.${r.targetColumn} references a missing table.`,
        targetId: r.id,
      });
      continue;
    }
    connectedTables.add(r.sourceTable.toLowerCase());
    connectedTables.add(r.targetTable.toLowerCase());
  }

  // Orphaned tables
  let orphanedNodes = 0;
  for (const t of draft.tables) {
    const hasRel = connectedTables.has(t.key.toLowerCase());
    const hasMetric = draft.metrics.some((m) =>
      m.sourceTables.some((s) => s.toLowerCase() === t.key.toLowerCase())
    );
    const hasRule = draft.rules.some((r) =>
      r.relatedTables.some((s) => s.toLowerCase() === t.key.toLowerCase())
    );
    if (!hasRel && !hasMetric && !hasRule) {
      orphanedNodes++;
      issues.push({
        id: `orphan-${t.key}`,
        severity: "info",
        category: "orphan",
        message: `Entity "${t.name}" has no relationships, metrics, or rules yet.`,
        targetId: `table::${t.key}`,
      });
    }
  }

  // Excluded tables
  for (const ex of studioMeta.graphConfig.excludedTables) {
    issues.push({
      id: `excl-${ex}`,
      severity: "info",
      category: "excluded",
      message: `Table "${ex}" is excluded from AI graph reasoning.`,
      targetId: `table::${ex}`,
    });
  }

  const unverifiedCount =
    draft.tables.filter((t) => !t.verified).length +
    draft.relationships.filter((r) => !r.verified && r.source !== "verified_db").length +
    draft.metrics.filter((m) => m.included && !m.verified).length;

  if (unverifiedCount > 0) {
    issues.push({
      id: "unverified-summary",
      severity: "warning",
      category: "unverified",
      message: `${unverifiedCount} item(s) remain unverified.`,
    });
  }

  // Health score (0–100)
  const rawScore =
    100 -
    brokenReferences * 22 -
    duplicateNames * 6 -
    Math.min(20, orphanedNodes * 4) -
    Math.min(24, Math.round((unverifiedCount / Math.max(1, draft.tables.length + 2)) * 20));
  const healthScore = Math.max(0, Math.min(100, rawScore));

  return {
    valid: brokenReferences === 0,
    healthScore,
    issues,
    stats: {
      tables: draft.tables.length,
      entities: draft.tables.length + studioMeta.graphConfig.customEntities.length,
      relationships: draft.relationships.length,
      activeAiRelationships,
      orphanedNodes,
      duplicateNames,
      brokenReferences,
      unverifiedCount,
    },
    impactedServices: [
      { name: "Data Dictionary", detail: `${draft.tables.length} table descriptions & domains` },
      { name: "Hybrid RAG (pgvector)", detail: `Re-embeds entities, metrics & glossary context` },
      { name: "AI Schema Chat", detail: `${activeAiRelationships} active relationship path(s)` },
      { name: "Metric & Glossary Registry", detail: `${draft.metrics.filter((m) => m.included).length} metrics, ${draft.additionalContext.terminology.length} terms` },
      { name: "SQL & Dashboard Agents", detail: `Updated join rules, caveats & entity roles` },
      { name: "Neo4j Knowledge Graph", detail: `Synced best-effort for connected SQL sources` },
    ],
  };
}

/**
 * Compares two published graph snapshots for Version History diff view.
 */
export function diffGraphVersions(
  fromVer: { version: number; snapshot: DatabaseUnderstanding; studioMeta?: StudioMetadata },
  toVer: { version: number; snapshot: DatabaseUnderstanding; studioMeta?: StudioMetadata }
): GraphVersionDiff {
  const fromTables = new Map(fromVer.snapshot.tables.map((t) => [t.key, t]));
  const toTables = new Map(toVer.snapshot.tables.map((t) => [t.key, t]));

  const addedTables: string[] = [];
  const removedTables: string[] = [];
  const modifiedTables: string[] = [];

  for (const [k, t] of toTables.entries()) {
    const prev = fromTables.get(k);
    if (!prev) addedTables.push(k);
    else if (
      prev.purpose !== t.purpose ||
      prev.domain !== t.domain ||
      prev.notes !== t.notes ||
      prev.verified !== t.verified
    ) {
      modifiedTables.push(k);
    }
  }
  for (const k of fromTables.keys()) {
    if (!toTables.has(k)) removedTables.push(k);
  }

  const relKey = (r: DatabaseUnderstanding["relationships"][number]) =>
    `${r.sourceTable}.${r.sourceColumn}->${r.targetTable}.${r.targetColumn}`;
  const fromRels = new Set(fromVer.snapshot.relationships.map(relKey));
  const toRels = new Set(toVer.snapshot.relationships.map(relKey));

  const fromMetrics = new Set(fromVer.snapshot.metrics.map((m) => m.name));
  const toMetrics = new Set(toVer.snapshot.metrics.map((m) => m.name));
  const fromRules = new Set(fromVer.snapshot.rules.map((r) => r.title));
  const toRules = new Set(toVer.snapshot.rules.map((r) => r.title));
  const fromTerms = new Set(fromVer.snapshot.additionalContext.terminology.map((t) => t.term));
  const toTerms = new Set(toVer.snapshot.additionalContext.terminology.map((t) => t.term));

  return {
    fromVersion: fromVer.version,
    toVersion: toVer.version,
    addedTables,
    removedTables,
    modifiedTables,
    addedRelationships: Array.from(toRels).filter((r) => !fromRels.has(r)),
    removedRelationships: Array.from(fromRels).filter((r) => !toRels.has(r)),
    addedMetrics: Array.from(toMetrics).filter((x) => !fromMetrics.has(x)),
    removedMetrics: Array.from(fromMetrics).filter((x) => !toMetrics.has(x)),
    addedRules: Array.from(toRules).filter((x) => !fromRules.has(x)),
    removedRules: Array.from(fromRules).filter((x) => !toRules.has(x)),
    addedTerms: Array.from(toTerms).filter((x) => !fromTerms.has(x)),
    removedTerms: Array.from(fromTerms).filter((x) => !toTerms.has(x)),
    configChanged: JSON.stringify(fromVer.studioMeta ?? null) !== JSON.stringify(toVer.studioMeta ?? null),
  };
}

/**
 * Merges two logical table nodes into the primary target table (combining columns/notes & re-pointing relationships).
 */
export function mergeTablesInDraft(
  draft: DatabaseUnderstanding,
  sourceKey: string,
  targetKey: string
): DatabaseUnderstanding {
  if (sourceKey === targetKey) return draft;
  const src = draft.tables.find((t) => t.key === sourceKey);
  const tgt = draft.tables.find((t) => t.key === targetKey);
  if (!src || !tgt) return draft;

  const existingCols = new Set(tgt.columns.map((c) => c.name.toLowerCase()));
  const mergedCols = [
    ...tgt.columns,
    ...src.columns.filter((c) => !existingCols.has(c.name.toLowerCase())),
  ];

  const mergedNotes = [
    tgt.notes,
    `Merged entity "${src.name}": ${src.purpose}${src.notes ? ` (${src.notes})` : ""}`,
  ]
    .filter(Boolean)
    .join("\n");

  return {
    ...draft,
    tables: draft.tables
      .filter((t) => t.key !== sourceKey)
      .map((t) => (t.key === targetKey ? { ...t, columns: mergedCols, notes: mergedNotes } : t)),
    relationships: draft.relationships
      .map((r) => ({
        ...r,
        sourceTable: r.sourceTable === sourceKey ? targetKey : r.sourceTable,
        targetTable: r.targetTable === sourceKey ? targetKey : r.targetTable,
      }))
      .filter((r) => r.sourceTable !== r.targetTable),
    metrics: draft.metrics.map((m) => ({
      ...m,
      sourceTables: Array.from(
        new Set(m.sourceTables.map((s) => (s === sourceKey ? targetKey : s)))
      ),
    })),
    rules: draft.rules.map((r) => ({
      ...r,
      relatedTables: Array.from(
        new Set(r.relatedTables.map((s) => (s === sourceKey ? targetKey : s)))
      ),
    })),
  };
}

/**
 * Splits selected columns of an entity into a new logical concept table in the graph.
 */
export function splitTableInDraft(
  draft: DatabaseUnderstanding,
  sourceKey: string,
  newName: string,
  columnNames: string[]
): { draft: DatabaseUnderstanding; newTableKey: string } {
  const src = draft.tables.find((t) => t.key === sourceKey);
  const cleanName = newName.trim().toLowerCase().replace(/[^a-z0-9_]+/g, "_");
  if (!src || !cleanName || columnNames.length === 0) {
    return { draft, newTableKey: sourceKey };
  }
  const newKey = `${src.schema}.${cleanName}`;
  const moveSet = new Set(columnNames);
  const movedCols = src.columns.filter((c) => moveSet.has(c.name));
  const newTable: UnderstandingTable = {
    key: newKey,
    schema: src.schema,
    name: cleanName,
    domain: src.domain,
    category: src.category,
    purpose: `Logical entity split from ${src.name}.`,
    notes: "",
    rowCount: src.rowCount,
    confidence: 0.85,
    verified: false,
    evidence: [`Split from ${src.key}`],
    columns: movedCols,
  };
  return {
    newTableKey: newKey,
    draft: {
      ...draft,
      tables: [
        ...draft.tables.map((t) =>
          t.key === sourceKey
            ? { ...t, columns: t.columns.filter((c) => !moveSet.has(c.name) || c.isPrimaryKey) }
            : t
        ),
        newTable,
      ],
      relationships: [
        ...draft.relationships,
        {
          id: `rel-split-${crypto.randomUUID().slice(0, 8)}`,
          sourceTable: newKey,
          sourceColumn: src.columns.find((c) => c.isPrimaryKey)?.name ?? "id",
          targetTable: src.key,
          targetColumn: src.columns.find((c) => c.isPrimaryKey)?.name ?? "id",
          relationType: "one_to_one",
          meaning: `Split from ${src.name}`,
          source: "user_added",
          confidence: 1,
          verified: true,
        },
      ],
    },
  };
}

/**
 * Finds every reference to a table across relationships, metrics, rules, and questions.
 */
export function findNodeReferences(draft: DatabaseUnderstanding, tableKey: string) {
  const short = tableKey.split(".").pop()?.toLowerCase() ?? tableKey.toLowerCase();
  return {
    relationships: draft.relationships.filter(
      (r) => r.sourceTable === tableKey || r.targetTable === tableKey
    ),
    metrics: draft.metrics.filter((m) =>
      m.sourceTables.some((s) => s === tableKey || s.toLowerCase().endsWith(`.${short}`))
    ),
    rules: draft.rules.filter((r) =>
      r.relatedTables.some((s) => s === tableKey || s.toLowerCase().endsWith(`.${short}`))
    ),
    questions: draft.ambiguities.filter((a) => a.target.toLowerCase().includes(short)),
  };
}

/**
 * Deterministic metadata-only graph analysis powering the AI Graph Assistant
 * (works instantly even without an API key — zero raw rows ever read!).
 */
export function buildDeterministicGraphAnalysis(
  draft: DatabaseUnderstanding,
  question: string
): { answer: string; proposals: GraphAssistantProposal[] } {
  const q = question.toLowerCase();
  const proposals: GraphAssistantProposal[] = [];

  // Detect missing likely FK joins (`*_id` matching another table name)
  const existingRelPairs = new Set(
    draft.relationships.map(
      (r) => `${r.sourceTable.toLowerCase()}.${r.sourceColumn.toLowerCase()}->${r.targetTable.toLowerCase()}`
    )
  );
  const missingFks: Array<{ src: UnderstandingTable; col: string; tgt: UnderstandingTable; pk: string }> = [];
  for (const tbl of draft.tables) {
    for (const col of tbl.columns) {
      const m = col.name.match(/^([a-z0-9_]+)_(id|no|key|code)$/i);
      if (!m) continue;
      const stem = m[1].toLowerCase();
      const target = draft.tables.find(
        (t) =>
          t.key !== tbl.key &&
          (t.name.toLowerCase() === stem ||
            t.name.toLowerCase() === `${stem}s` ||
            t.name.toLowerCase().startsWith(`${stem}_`))
      );
      if (!target) continue;
      const pairKey = `${tbl.key.toLowerCase()}.${col.name.toLowerCase()}->${target.key.toLowerCase()}`;
      if (!existingRelPairs.has(pairKey)) {
        const pk = target.columns.find((c) => c.isPrimaryKey)?.name ?? "id";
        missingFks.push({ src: tbl, col: col.name, tgt: target, pk });
      }
    }
  }

  for (const mf of missingFks.slice(0, 4)) {
    proposals.push({
      id: `prop-rel-${mf.src.name}-${mf.col}-${mf.tgt.name}`,
      kind: "add_relationship",
      title: `Link ${mf.src.name}.${mf.col} → ${mf.tgt.name}.${mf.pk}`,
      current: "No relationship defined",
      proposed: `${mf.src.name}.${mf.col} → ${mf.tgt.name}.${mf.pk} (many_to_one)`,
      reason: `Column "${mf.col}" follows a foreign-key naming pattern matching "${mf.tgt.name}".`,
      impact: "Enables multi-table joins in AI Chat, RAG traversal, and SQL generation.",
      confidence: 0.78,
      payload: {
        sourceTable: mf.src.key,
        sourceColumn: mf.col,
        targetTable: mf.tgt.key,
        targetColumn: mf.pk,
        relationType: "many_to_one",
      },
    });
  }

  // Isolated tables
  const connected = new Set<string>();
  draft.relationships.forEach((r) => {
    connected.add(r.sourceTable);
    connected.add(r.targetTable);
  });
  const isolated = draft.tables.filter((t) => !connected.has(t.key));

  // Low-confidence / duplicate name scan
  const domains = Array.from(new Set(draft.tables.map((t) => t.domain || "General")));
  const openQs = draft.ambiguities.filter((a) => a.status === "open");

  if (q.includes("explain") || q.includes("overview") || q.includes("what is")) {
    return {
      answer: `${draft.overview.summary}\n\n• **Domains (${domains.length}):** ${domains.join(", ")}\n• **Entities:** ${draft.tables.length} tables, ${draft.relationships.length} relationships\n• **Business Layer:** ${draft.metrics.filter((m) => m.included).length} metrics, ${draft.rules.length} rules, ${draft.additionalContext.terminology.length} glossary terms\n• **Attention:** ${openQs.length} open question(s), ${isolated.length} isolated table(s), ${missingFks.length} potential missing link(s).`,
      proposals,
    };
  }

  if (q.includes("missing") || q.includes("link") || q.includes("relation")) {
    return {
      answer:
        missingFks.length > 0
          ? `Found **${missingFks.length}** potential missing relationship(s) based on column naming patterns. Review and accept any you want added as user-verified links.`
          : "No obvious missing foreign-key patterns detected. You can still drag between any two tables on the canvas to create custom relationships.",
      proposals,
    };
  }

  if (q.includes("isolated") || q.includes("orphan") || q.includes("disconnect")) {
    return {
      answer:
        isolated.length > 0
          ? `Found **${isolated.length}** isolated table(s) with zero relationships: ${isolated.map((t) => `\`${t.name}\``).join(", ")}.`
          : "Every table in your graph is connected by at least one relationship.",
      proposals,
    };
  }

  if (q.includes("duplicate") || q.includes("merge")) {
    const similar: string[] = [];
    for (let i = 0; i < draft.tables.length; i++) {
      for (let j = i + 1; j < draft.tables.length; j++) {
        const a = draft.tables[i].name.toLowerCase();
        const b = draft.tables[j].name.toLowerCase();
        if (a !== b && (a.startsWith(b) || b.startsWith(a))) {
          similar.push(`${draft.tables[i].name} ↔ ${draft.tables[j].name}`);
        }
      }
    }
    return {
      answer:
        similar.length > 0
          ? `Potentially overlapping entities: ${similar.slice(0, 6).join(", ")}. Use **Actions → Merge** in the right inspector only if they represent the same concept.`
          : "No obvious duplicate entity names detected.",
      proposals: [],
    };
  }

  if (q.includes("impact") || q.includes("remove") || q.includes("delete")) {
    const target = draft.tables.find((t) => q.includes(t.name.toLowerCase()));
    if (target) {
      const refs = findNodeReferences(draft, target.key);
      return {
        answer: `Removing or hiding \`${target.name}\` would impact **${refs.relationships.length}** relationship(s), **${refs.metrics.length}** metric(s), **${refs.rules.length}** business rule(s), and **${refs.questions.length}** clarification(s).`,
        proposals: [],
      };
    }
  }

  // Default helpful summary with matching entities
  const terms = q.split(/\s+/).filter((w) => w.length >= 3);
  const matched = draft.tables.filter((t) =>
    terms.some((w) => `${t.name} ${t.domain} ${t.purpose}`.toLowerCase().includes(w))
  );
  if (matched.length > 0) {
    return {
      answer: `Related entities: ${matched.map((t) => `\`${t.name}\` (${t.domain})`).join(", ")}.`,
      proposals,
    };
  }

  return {
    answer: `Your graph has **${draft.tables.length}** tables across **${domains.length}** domains, **${draft.relationships.length}** relationships, **${draft.metrics.length}** metrics, **${draft.rules.length}** rules, and **${openQs.length}** open questions.${missingFks.length > 0 ? ` Found **${missingFks.length}** potential missing link(s).` : ""}`,
    proposals,
  };
}
