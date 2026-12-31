import type {
  DatabaseUnderstanding,
  UnderstandingRelationship,
} from "./understanding-types";

export type SearchMatchKind = "table" | "column" | "relationship" | "metric" | "rule" | "term";

export type GraphSearchResult = {
  id: string;
  kind: SearchMatchKind;
  title: string;
  subtitle: string;
  tableKey?: string;
  relationshipId?: string;
  score: number;
};

export type ExecutableExplorationPrompt = {
  id: string;
  label: string;
  action:
    | { kind: "focus_table"; tableKey: string; depth: 1 | 2 }
    | { kind: "show_path"; fromKey: string; toKey: string }
    | { kind: "filter_inferred" }
    | { kind: "open_relations" };
};

/**
 * Formats a relationship into clear, human-readable English.
 * Example: orders.customer_id -> customers.id (many_to_one) => "Orders belong to one Customers"
 */
export function describeRelationshipPlainly(rel: UnderstandingRelationship): string {
  const src = (rel.sourceTable.split(".").pop() || rel.sourceTable).replace(/_/g, " ");
  const tgt = (rel.targetTable.split(".").pop() || rel.targetTable).replace(/_/g, " ");
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

  if (rel.meaning && rel.meaning.trim().length > 4) {
    return rel.meaning.trim();
  }

  switch (rel.relationType) {
    case "one_to_one":
      return `${cap(src)} maps one-to-one with ${cap(tgt)}.`;
    case "one_to_many":
      return `${cap(src)} has many ${cap(tgt)}.`;
    case "many_to_many":
      return `${cap(src)} and ${cap(tgt)} have a many-to-many connection.`;
    default:
      return `${cap(tgt)} has many ${cap(src)}.`;
  }
}

export function formatCardinalityShort(relationType: string): string {
  switch (relationType) {
    case "one_to_one":
      return "1:1";
    case "one_to_many":
      return "1:N";
    case "many_to_many":
      return "N:M";
    default:
      return "N:1";
  }
}

export function formatRelationshipOrigin(source: UnderstandingRelationship["source"]): {
  label: string;
  tone: "db" | "ai" | "user";
} {
  if (source === "verified_db") return { label: "Foreign key", tone: "db" };
  if (source === "ai_inferred") return { label: "Inferred", tone: "ai" };
  return { label: "Custom", tone: "user" };
}

/**
 * BFS neighborhood computation up to `depth` hops around `seedTableKey`.
 * Never mutates the underlying graph.
 */
export function computeNeighborhoodWithinDepth(
  relationships: UnderstandingRelationship[],
  seedTableKey: string,
  depth: number
): { tableKeys: Set<string>; relationshipIds: Set<string> } {
  const tableKeys = new Set<string>([seedTableKey]);
  const relationshipIds = new Set<string>();
  if (depth <= 0) return { tableKeys, relationshipIds };

  let frontier = new Set<string>([seedTableKey]);

  for (let hop = 0; hop < depth; hop++) {
    const nextFrontier = new Set<string>();
    for (const rel of relationships) {
      const hasSrc = frontier.has(rel.sourceTable);
      const hasTgt = frontier.has(rel.targetTable);
      if (!hasSrc && !hasTgt) continue;

      relationshipIds.add(rel.id);
      if (hasSrc && !tableKeys.has(rel.targetTable)) {
        tableKeys.add(rel.targetTable);
        nextFrontier.add(rel.targetTable);
      }
      if (hasTgt && !tableKeys.has(rel.sourceTable)) {
        tableKeys.add(rel.sourceTable);
        nextFrontier.add(rel.sourceTable);
      }
    }
    if (nextFrontier.size === 0) break;
    frontier = nextFrontier;
  }

  // Also include intra-neighborhood edges connecting already-visible tables
  for (const rel of relationships) {
    if (tableKeys.has(rel.sourceTable) && tableKeys.has(rel.targetTable)) {
      relationshipIds.add(rel.id);
    }
  }

  return { tableKeys, relationshipIds };
}

/**
 * Shortest undirected path between two tables using BFS.
 */
export function findShortestPath(
  relationships: UnderstandingRelationship[],
  fromKey: string,
  toKey: string
): { tableKeys: string[]; relationshipIds: string[] } | null {
  if (fromKey === toKey) return { tableKeys: [fromKey], relationshipIds: [] };

  const adj = new Map<string, Array<{ next: string; relId: string }>>();
  const pushEdge = (a: string, b: string, relId: string) => {
    const list = adj.get(a) ?? [];
    list.push({ next: b, relId });
    adj.set(a, list);
  };
  for (const r of relationships) {
    pushEdge(r.sourceTable, r.targetTable, r.id);
    pushEdge(r.targetTable, r.sourceTable, r.id);
  }

  const visited = new Set<string>([fromKey]);
  const queue: Array<{ key: string; path: string[]; rels: string[] }> = [
    { key: fromKey, path: [fromKey], rels: [] },
  ];

  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const edge of adj.get(cur.key) ?? []) {
      if (visited.has(edge.next)) continue;
      const nextPath = [...cur.path, edge.next];
      const nextRels = [...cur.rels, edge.relId];
      if (edge.next === toKey) {
        return { tableKeys: nextPath, relationshipIds: nextRels };
      }
      visited.add(edge.next);
      queue.push({ key: edge.next, path: nextPath, rels: nextRels });
    }
  }
  return null;
}

/**
 * Fast, ranked search across tables, columns, relationships, metrics, rules, and terms.
 */
export function searchGraphIndex(
  draft: DatabaseUnderstanding,
  rawQuery: string,
  limit = 14
): GraphSearchResult[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return [];
  const results: GraphSearchResult[] = [];

  for (const t of draft.tables) {
    const nameL = t.name.toLowerCase();
    const keyL = t.key.toLowerCase();
    const domL = (t.domain || "").toLowerCase();
    const purposeL = (t.purpose || "").toLowerCase();

    if (nameL === q) {
      results.push({ id: `table::${t.key}`, kind: "table", title: t.name, subtitle: `${t.domain} · ${t.columns.length} columns`, tableKey: t.key, score: 100 });
    } else if (nameL.includes(q) || keyL.includes(q)) {
      results.push({ id: `table::${t.key}`, kind: "table", title: t.name, subtitle: `${t.domain} · ${t.columns.length} columns`, tableKey: t.key, score: 85 });
    } else if (domL.includes(q) || purposeL.includes(q)) {
      results.push({ id: `table::${t.key}`, kind: "table", title: t.name, subtitle: `${t.domain} · ${t.purpose.slice(0, 48)}`, tableKey: t.key, score: 55 });
    }

    for (const c of t.columns) {
      if (c.name.toLowerCase().includes(q) || c.businessMeaning.toLowerCase().includes(q)) {
        results.push({
          id: `col::${t.key}.${c.name}`,
          kind: "column",
          title: `${t.name}.${c.name}`,
          subtitle: `${c.dataType}${c.isPrimaryKey ? " · PK" : c.isForeignKey ? " · FK" : ""}`,
          tableKey: t.key,
          score: c.name.toLowerCase() === q ? 90 : 65,
        });
      }
    }
  }

  for (const r of draft.relationships) {
    const text = `${r.sourceTable} ${r.sourceColumn} ${r.targetTable} ${r.targetColumn} ${r.meaning}`.toLowerCase();
    if (text.includes(q)) {
      results.push({
        id: `rel::${r.id}`,
        kind: "relationship",
        title: `${r.sourceTable.split(".").pop()} → ${r.targetTable.split(".").pop()}`,
        subtitle: describeRelationshipPlainly(r),
        relationshipId: r.id,
        score: 60,
      });
    }
  }

  for (const m of draft.metrics) {
    if (`${m.name} ${m.definition}`.toLowerCase().includes(q)) {
      results.push({
        id: `metric::${m.id}`,
        kind: "metric",
        title: m.name,
        subtitle: "Metric",
        tableKey: m.sourceTables[0],
        score: 50,
      });
    }
  }

  for (const rule of draft.rules) {
    if (`${rule.title} ${rule.description}`.toLowerCase().includes(q)) {
      results.push({
        id: `rule::${rule.id}`,
        kind: "rule",
        title: rule.title,
        subtitle: "Business rule",
        tableKey: rule.relatedTables[0],
        score: 48,
      });
    }
  }

  for (const term of draft.additionalContext.terminology) {
    if (`${term.term} ${term.definition}`.toLowerCase().includes(q)) {
      results.push({
        id: `term::${term.id}`,
        kind: "term",
        title: term.term,
        subtitle: "Glossary term",
        score: 45,
      });
    }
  }

  return results.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title)).slice(0, limit);
}

/**
 * Generates real, executable quick-exploration prompts grounded strictly in the actual schema.
 * Never invents fictional table names.
 */
export function buildExecutablePrompts(draft: DatabaseUnderstanding): ExecutableExplorationPrompt[] {
  const prompts: ExecutableExplorationPrompt[] = [];
  if (draft.tables.length === 0) return prompts;

  // Most connected table
  const degree = new Map<string, number>();
  for (const r of draft.relationships) {
    degree.set(r.sourceTable, (degree.get(r.sourceTable) ?? 0) + 1);
    degree.set(r.targetTable, (degree.get(r.targetTable) ?? 0) + 1);
  }
  const byDeg = [...draft.tables].sort((a, b) => (degree.get(b.key) ?? 0) - (degree.get(a.key) ?? 0));
  const hub = byDeg[0];
  if (hub) {
    prompts.push({
      id: "hub-focus",
      label: `Focus on ${hub.name}`,
      action: { kind: "focus_table", tableKey: hub.key, depth: 1 },
    });
  }

  if (byDeg.length >= 2) {
    const second = byDeg[1];
    prompts.push({
      id: "path-top",
      label: `Connect ${hub.name} & ${second.name}`,
      action: { kind: "show_path", fromKey: hub.key, toKey: second.key },
    });
  }

  const inferredCount = draft.relationships.filter((r) => r.source === "ai_inferred").length;
  if (inferredCount > 0) {
    prompts.push({
      id: "inferred",
      label: `Review ${inferredCount} inferred link${inferredCount === 1 ? "" : "s"}`,
      action: { kind: "filter_inferred" },
    });
  } else if (draft.relationships.length > 0) {
    prompts.push({
      id: "all-rels",
      label: `Browse ${draft.relationships.length} relationship${draft.relationships.length === 1 ? "" : "s"}`,
      action: { kind: "open_relations" },
    });
  }

  return prompts.slice(0, 3);
}
