"use server";

import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/src/db";
import { aiDashboards } from "@/src/db/schema";
import {
  resolveAuthorizedConnection,
  requireWorkspacePermission,
} from "@/src/lib/security/connections";
import {
  checkDashboardPageQuota,
  getWorkspacePlanLimits,
} from "@/src/lib/security/entitlements";
import { validateReadOnlySql } from "@/src/lib/security/sql-safety";
import { getTableRbacPolicy } from "@/src/lib/security/tableRbac";
import { invalidateConnectionCache } from "@/src/lib/cache/cache";
import { loadSnapshotForAgent } from "@/src/lib/intelligence/chat-agent";
import {
  buildDashboardFromTemplate,
  recommendTemplatesForSnapshot,
  type DashboardTemplateMeta,
} from "@/src/lib/intelligence/dashboard-templates";
import { bindFiltersToWidgets } from "@/src/lib/intelligence/dashboard-stats";
import {
  applyTemporalDrillLevel,
  supportsTemporalDrill,
  type DrillLevel,
} from "@/src/lib/intelligence/bi-analytics";
import {
  executeWidgetQueryAction,
  type WidgetExecutionResult,
} from "@/src/actions/dashboardAgent";
import {
  ChartTypeSchema,
  DashboardFilterSchema,
  DashboardSpecSchema,
  DashboardThemeSchema,
  FilterValueEntrySchema,
  ValueFormatSchema,
  WidgetAppearanceSchema,
  type DashboardBookmark,
  type DashboardFilterSpec,
  type DashboardSpec,
  type FilterValueMap,
  type SavedDashboardDTO,
} from "@/src/lib/intelligence/dashboard-types";
import { formatSafeDatabaseError } from "@/src/lib/intelligence/privacy-guard";

function toDTO(row: typeof aiDashboards.$inferSelect): SavedDashboardDTO {
  return {
    id: row.id,
    connectionId: row.connectionId,
    title: row.title,
    description: row.description,
    prompt: row.prompt,
    spec: row.spec as DashboardSpec,
    isDefault: row.isDefault,
    isCustomGroup: row.isCustomGroup,
    groupName: row.groupName,
    assignedTables: Array.isArray(row.assignedTables) ? row.assignedTables : [],
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function getDashboardTemplatesAction(connectionId: string): Promise<{
  success: boolean;
  templates: DashboardTemplateMeta[];
  limits?: ReturnType<typeof getWorkspacePlanLimits>;
  error?: string;
}> {
  try {
    const resolved = await resolveAuthorizedConnection(connectionId);
    if (!resolved) {
      return { success: false, templates: [], error: "Unauthorized or connection not found." };
    }
    const policy = await getTableRbacPolicy(resolved.id, undefined, resolved);
    const rawSnapshot = await loadSnapshotForAgent(resolved);
    const snapshot =
      rawSnapshot && policy.restricted
        ? {
            ...rawSnapshot,
            tables: rawSnapshot.tables.filter((t) => policy.canAccessTable(t.name, t.schema)),
            relationships: rawSnapshot.relationships.filter(
              (r) =>
                policy.canAccessTable(r.sourceTable, r.sourceSchema) &&
                policy.canAccessTable(r.targetTable, r.targetSchema)
            ),
          }
        : rawSnapshot;
    const templates = snapshot && snapshot.tables.length > 0 ? recommendTemplatesForSnapshot(snapshot) : [];
    return {
      success: true,
      templates,
      limits: getWorkspacePlanLimits(),
    };
  } catch (err) {
    return { success: false, templates: [], error: formatSafeDatabaseError(err) };
  }
}

export async function createDashboardFromTemplateAction(
  connectionId: string,
  templateId: string
): Promise<{ success: boolean; data?: SavedDashboardDTO; error?: string }> {
  try {
    const resolved = await requireWorkspacePermission(connectionId, "manage_dashboards");
    if (!resolved) {
      return { success: false, error: "Unauthorized to create dashboards." };
    }
    const limits = getWorkspacePlanLimits();
    if (!limits.allowTemplates) {
      return { success: false, error: "Dashboard templates require a Premium workspace plan." };
    }

    const existing = await db
      .select({ id: aiDashboards.id })
      .from(aiDashboards)
      .where(and(eq(aiDashboards.connectionId, resolved.id), eq(aiDashboards.isCustomGroup, false)));
    const quota = checkDashboardPageQuota(existing.length);
    if (!quota.allowed) {
      return { success: false, error: quota.reason };
    }

    const policy = await getTableRbacPolicy(resolved.id, undefined, resolved);
    const rawSnapshot = await loadSnapshotForAgent(resolved);
    const snapshot =
      rawSnapshot && policy.restricted
        ? {
            ...rawSnapshot,
            tables: rawSnapshot.tables.filter((t) => policy.canAccessTable(t.name, t.schema)),
            relationships: rawSnapshot.relationships.filter(
              (r) =>
                policy.canAccessTable(r.sourceTable, r.sourceSchema) &&
                policy.canAccessTable(r.targetTable, r.targetSchema)
            ),
          }
        : rawSnapshot;
    if (!snapshot || snapshot.tables.length === 0) {
      return { success: false, error: "No accessible schema metadata found for your workspace permissions." };
    }

    const spec = buildDashboardFromTemplate(snapshot, templateId);
    const now = new Date();
    const [inserted] = await db
      .insert(aiDashboards)
      .values({
        connectionId: resolved.id,
        userId: resolved.userId,
        title: spec.title,
        description: spec.description,
        prompt: `Template: ${templateId}`,
        spec,
        isDefault: existing.length === 0,
        isCustomGroup: false,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    await invalidateConnectionCache(resolved.userId, resolved.id);
    return { success: true, data: toDTO(inserted) };
  } catch (err) {
    return { success: false, error: formatSafeDatabaseError(err) };
  }
}

export async function duplicateDashboardPageAction(
  connectionId: string,
  dashboardId: string
): Promise<{ success: boolean; data?: SavedDashboardDTO; error?: string }> {
  try {
    const resolved = await requireWorkspacePermission(connectionId, "manage_dashboards");
    if (!resolved) {
      return { success: false, error: "Unauthorized to duplicate dashboard pages." };
    }
    const existingList = await db
      .select({ id: aiDashboards.id })
      .from(aiDashboards)
      .where(and(eq(aiDashboards.connectionId, resolved.id), eq(aiDashboards.isCustomGroup, false)));
    const quota = checkDashboardPageQuota(existingList.length);
    if (!quota.allowed) {
      return { success: false, error: quota.reason };
    }

    const [source] = await db
      .select()
      .from(aiDashboards)
      .where(and(eq(aiDashboards.id, dashboardId), eq(aiDashboards.connectionId, resolved.id)))
      .limit(1);
    if (!source) {
      return { success: false, error: "Dashboard page not found." };
    }

    const srcSpec = source.spec as DashboardSpec;
    const copyTitle = `${source.title} (Copy)`.slice(0, 80);
    const clonedSpec: DashboardSpec = {
      ...srcSpec,
      title: copyTitle,
      pageMeta: {
        ...srcSpec.pageMeta,
        hiddenFromNav: false,
        bookmarks: [],
      },
    };
    const now = new Date();
    const [inserted] = await db
      .insert(aiDashboards)
      .values({
        connectionId: resolved.id,
        userId: resolved.userId,
        title: copyTitle,
        description: source.description,
        prompt: source.prompt,
        spec: clonedSpec,
        isDefault: false,
        isCustomGroup: false,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    await invalidateConnectionCache(resolved.userId, resolved.id);
    return { success: true, data: toDTO(inserted) };
  } catch (err) {
    return { success: false, error: formatSafeDatabaseError(err) };
  }
}

const PageMetaPatchSchema = z.object({
  title: z.string().trim().min(1).max(80).optional(),
  description: z.string().trim().max(260).optional(),
  icon: z.string().trim().max(32).optional(),
  hiddenFromNav: z.boolean().optional(),
  theme: DashboardThemeSchema.optional(),
});

export async function renameDashboardPageAction(
  connectionId: string,
  dashboardId: string,
  patch: z.infer<typeof PageMetaPatchSchema>
): Promise<{ success: boolean; data?: SavedDashboardDTO; error?: string }> {
  try {
    const resolved = await requireWorkspacePermission(connectionId, "manage_dashboards");
    if (!resolved) {
      return { success: false, error: "Unauthorized to update dashboard page." };
    }
    const parsed = PageMetaPatchSchema.safeParse(patch);
    if (!parsed.success) {
      return { success: false, error: "Invalid page details." };
    }
    if (parsed.data.theme && !getWorkspacePlanLimits().allowCustomThemes) {
      return { success: false, error: "Custom themes require a Premium workspace plan." };
    }

    const [row] = await db
      .select()
      .from(aiDashboards)
      .where(and(eq(aiDashboards.id, dashboardId), eq(aiDashboards.connectionId, resolved.id)))
      .limit(1);
    if (!row) {
      return { success: false, error: "Dashboard page not found." };
    }

    const curSpec = row.spec as DashboardSpec;
    const nextTitle = parsed.data.title ?? row.title;
    const nextDesc = parsed.data.description ?? row.description ?? "";
    const nextSpec: DashboardSpec = {
      ...curSpec,
      title: nextTitle,
      description: nextDesc,
      pageMeta: {
        ...curSpec.pageMeta,
        ...(parsed.data.icon !== undefined ? { icon: parsed.data.icon } : {}),
        ...(parsed.data.hiddenFromNav !== undefined ? { hiddenFromNav: parsed.data.hiddenFromNav } : {}),
        ...(parsed.data.theme !== undefined ? { theme: parsed.data.theme } : {}),
      },
    };

    const [updated] = await db
      .update(aiDashboards)
      .set({
        title: nextTitle,
        description: nextDesc,
        spec: nextSpec,
        updatedAt: new Date(),
      })
      .where(eq(aiDashboards.id, row.id))
      .returning();

    await invalidateConnectionCache(resolved.userId, resolved.id);
    return { success: true, data: toDTO(updated) };
  } catch (err) {
    return { success: false, error: formatSafeDatabaseError(err) };
  }
}

export async function setDefaultDashboardPageAction(
  connectionId: string,
  dashboardId: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const resolved = await requireWorkspacePermission(connectionId, "manage_dashboards");
    if (!resolved) {
      return { success: false, error: "Unauthorized to change default page." };
    }
    const [target] = await db
      .select({ id: aiDashboards.id })
      .from(aiDashboards)
      .where(and(eq(aiDashboards.id, dashboardId), eq(aiDashboards.connectionId, resolved.id)))
      .limit(1);
    if (!target) {
      return { success: false, error: "Dashboard page not found." };
    }

    await db
      .update(aiDashboards)
      .set({ isDefault: false })
      .where(and(eq(aiDashboards.connectionId, resolved.id), eq(aiDashboards.isCustomGroup, false)));

    await db
      .update(aiDashboards)
      .set({ isDefault: true, updatedAt: new Date() })
      .where(eq(aiDashboards.id, dashboardId));

    await invalidateConnectionCache(resolved.userId, resolved.id);
    return { success: true };
  } catch (err) {
    return { success: false, error: formatSafeDatabaseError(err) };
  }
}

const WidgetConfigPatchSchema = z.object({
  type: ChartTypeSchema.optional(),
  title: z.string().trim().min(1).max(120).optional(),
  subtitle: z.string().trim().max(240).optional(),
  span: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).optional(),
  format: ValueFormatSchema.optional(),
  sql: z.string().trim().min(1).optional(),
  xKey: z.string().trim().optional(),
  yKey: z.string().trim().optional(),
  yKey2: z.string().trim().optional(),
  appearance: WidgetAppearanceSchema.optional(),
});

export async function updateWidgetConfigAction(
  connectionId: string,
  dashboardId: string,
  widgetId: string,
  patch: z.infer<typeof WidgetConfigPatchSchema>
): Promise<{ success: boolean; data?: SavedDashboardDTO; error?: string }> {
  try {
    const resolved = await requireWorkspacePermission(connectionId, "manage_dashboards");
    if (!resolved) {
      return { success: false, error: "Unauthorized to modify widgets." };
    }
    const parsed = WidgetConfigPatchSchema.safeParse(patch);
    if (!parsed.success) {
      return { success: false, error: "Invalid widget configuration." };
    }

    if (parsed.data.sql) {
      const check = validateReadOnlySql(parsed.data.sql, resolved.dialect);
      if (!check.valid) {
        return { success: false, error: `SQL rejected: ${check.reason}` };
      }
      parsed.data.sql = check.normalizedSql;
    }

    const [row] = await db
      .select()
      .from(aiDashboards)
      .where(and(eq(aiDashboards.id, dashboardId), eq(aiDashboards.connectionId, resolved.id)))
      .limit(1);
    if (!row) {
      return { success: false, error: "Dashboard not found." };
    }

    const curSpec = row.spec as DashboardSpec;
    const found = curSpec.widgets.some((w) => w.id === widgetId);
    if (!found) {
      return { success: false, error: "Widget not found." };
    }

    const nextWidgets = curSpec.widgets.map((w) => {
      if (w.id !== widgetId) return w;
      return {
        ...w,
        ...(parsed.data.type ? { type: parsed.data.type } : {}),
        ...(parsed.data.title ? { title: parsed.data.title } : {}),
        ...(parsed.data.subtitle !== undefined ? { subtitle: parsed.data.subtitle } : {}),
        ...(parsed.data.span ? { span: parsed.data.span } : {}),
        ...(parsed.data.format ? { format: parsed.data.format } : {}),
        ...(parsed.data.sql ? { sql: parsed.data.sql } : {}),
        ...(parsed.data.xKey !== undefined ? { xKey: parsed.data.xKey } : {}),
        ...(parsed.data.yKey !== undefined ? { yKey: parsed.data.yKey } : {}),
        ...(parsed.data.yKey2 !== undefined ? { yKey2: parsed.data.yKey2 || undefined } : {}),
        ...(parsed.data.appearance
          ? { appearance: { ...(w.appearance ?? {}), ...parsed.data.appearance } }
          : {}),
      };
    });

    const reboundWidgets = parsed.data.sql
      ? bindFiltersToWidgets(nextWidgets, curSpec.filters ?? [])
      : nextWidgets;

    const nextSpec = DashboardSpecSchema.parse({
      ...curSpec,
      widgets: reboundWidgets,
    });

    const [updated] = await db
      .update(aiDashboards)
      .set({ spec: nextSpec, updatedAt: new Date() })
      .where(eq(aiDashboards.id, row.id))
      .returning();

    await invalidateConnectionCache(resolved.userId, resolved.id);
    return { success: true, data: toDTO(updated) };
  } catch (err) {
    return { success: false, error: formatSafeDatabaseError(err) };
  }
}

const BookmarkInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  sectionFilter: z.enum(["all", "kpis", "trends", "breakdowns", "relationships", "snapshots"]).default("all"),
  filterValues: z.record(z.string(), FilterValueEntrySchema).default({}),
});

export async function saveDashboardBookmarkAction(
  connectionId: string,
  dashboardId: string,
  input: z.infer<typeof BookmarkInputSchema>
): Promise<{ success: boolean; data?: SavedDashboardDTO; error?: string }> {
  try {
    const resolved = await requireWorkspacePermission(connectionId, "manage_dashboards");
    if (!resolved) {
      return { success: false, error: "Unauthorized to save bookmarks." };
    }
    if (!getWorkspacePlanLimits().allowBookmarks) {
      return { success: false, error: "Bookmarks require a Premium workspace plan." };
    }
    const parsed = BookmarkInputSchema.safeParse(input);
    if (!parsed.success) {
      return { success: false, error: "Invalid bookmark name or filter state." };
    }

    const [row] = await db
      .select()
      .from(aiDashboards)
      .where(and(eq(aiDashboards.id, dashboardId), eq(aiDashboards.connectionId, resolved.id)))
      .limit(1);
    if (!row) return { success: false, error: "Dashboard not found." };

    const curSpec = row.spec as DashboardSpec;
    const prev = curSpec.pageMeta?.bookmarks ?? [];
    const bookmark: DashboardBookmark = {
      id: crypto.randomUUID(),
      name: parsed.data.name,
      sectionFilter: parsed.data.sectionFilter,
      filterValues: parsed.data.filterValues,
      createdAt: new Date().toISOString(),
    };
    const nextSpec: DashboardSpec = {
      ...curSpec,
      pageMeta: {
        ...curSpec.pageMeta,
        bookmarks: [bookmark, ...prev].slice(0, 20),
      },
    };

    const [updated] = await db
      .update(aiDashboards)
      .set({ spec: nextSpec, updatedAt: new Date() })
      .where(eq(aiDashboards.id, row.id))
      .returning();

    await invalidateConnectionCache(resolved.userId, resolved.id);
    return { success: true, data: toDTO(updated) };
  } catch (err) {
    return { success: false, error: formatSafeDatabaseError(err) };
  }
}

export async function deleteDashboardBookmarkAction(
  connectionId: string,
  dashboardId: string,
  bookmarkId: string
): Promise<{ success: boolean; data?: SavedDashboardDTO; error?: string }> {
  try {
    const resolved = await requireWorkspacePermission(connectionId, "manage_dashboards");
    if (!resolved) {
      return { success: false, error: "Unauthorized." };
    }
    const [row] = await db
      .select()
      .from(aiDashboards)
      .where(and(eq(aiDashboards.id, dashboardId), eq(aiDashboards.connectionId, resolved.id)))
      .limit(1);
    if (!row) return { success: false, error: "Dashboard not found." };

    const curSpec = row.spec as DashboardSpec;
    const nextSpec: DashboardSpec = {
      ...curSpec,
      pageMeta: {
        ...curSpec.pageMeta,
        bookmarks: (curSpec.pageMeta?.bookmarks ?? []).filter((b) => b.id !== bookmarkId),
      },
    };
    const [updated] = await db
      .update(aiDashboards)
      .set({ spec: nextSpec, updatedAt: new Date() })
      .where(eq(aiDashboards.id, row.id))
      .returning();

    await invalidateConnectionCache(resolved.userId, resolved.id);
    return { success: true, data: toDTO(updated) };
  } catch (err) {
    return { success: false, error: formatSafeDatabaseError(err) };
  }
}

export async function addPageFilterAction(
  connectionId: string,
  dashboardId: string,
  filter: DashboardFilterSpec
): Promise<{ success: boolean; data?: SavedDashboardDTO; error?: string }> {
  try {
    const resolved = await requireWorkspacePermission(connectionId, "manage_dashboards");
    if (!resolved) {
      return { success: false, error: "Unauthorized." };
    }
    const parsed = DashboardFilterSchema.safeParse(filter);
    if (!parsed.success) {
      return { success: false, error: "Invalid filter specification." };
    }

    const [row] = await db
      .select()
      .from(aiDashboards)
      .where(and(eq(aiDashboards.id, dashboardId), eq(aiDashboards.connectionId, resolved.id)))
      .limit(1);
    if (!row) return { success: false, error: "Dashboard not found." };

    const curSpec = row.spec as DashboardSpec;
    const nextFilters = [
      ...(curSpec.filters ?? []).filter((f) => f.id !== parsed.data.id),
      parsed.data,
    ].slice(0, 14);
    const nextWidgets = bindFiltersToWidgets(curSpec.widgets, nextFilters);
    const nextSpec: DashboardSpec = {
      ...curSpec,
      filters: nextFilters,
      widgets: nextWidgets,
    };

    const [updated] = await db
      .update(aiDashboards)
      .set({ spec: nextSpec, updatedAt: new Date() })
      .where(eq(aiDashboards.id, row.id))
      .returning();

    await invalidateConnectionCache(resolved.userId, resolved.id);
    return { success: true, data: toDTO(updated) };
  } catch (err) {
    return { success: false, error: formatSafeDatabaseError(err) };
  }
}

/**
 * Executes a temporal drill-down (Year → Quarter → Month → Day) on a single widget
 * by safely rewriting its DATE_TRUNC / DATE_FORMAT grain and running read-only.
 */
export async function drillWidgetQueryAction(
  connectionId: string,
  widget: DashboardSpec["widgets"][number],
  level: DrillLevel,
  filterValues: FilterValueMap,
  filterSpecs?: DashboardFilterSpec[]
): Promise<WidgetExecutionResult> {
  try {
    const resolved = await resolveAuthorizedConnection(connectionId);
    if (!resolved) {
      return { success: false, rows: [], error: "Unauthorized or connection not found." };
    }
    if (!supportsTemporalDrill(widget.sql)) {
      return executeWidgetQueryAction(connectionId, widget, filterValues, filterSpecs);
    }
    const rewrittenSql = applyTemporalDrillLevel(widget.sql, level, resolved.dialect);
    return executeWidgetQueryAction(
      connectionId,
      { ...widget, sql: rewrittenSql },
      filterValues,
      filterSpecs
    );
  } catch (err) {
    return { success: false, rows: [], error: formatSafeDatabaseError(err) };
  }
}

/**
 * Adds a Text / Markdown Callout block directly onto an existing dashboard page.
 */
export async function addTextBlockAction(
  connectionId: string,
  dashboardId: string,
  title: string,
  textContent: string
): Promise<{ success: boolean; data?: SavedDashboardDTO; error?: string }> {
  try {
    const resolved = await requireWorkspacePermission(connectionId, "manage_dashboards");
    if (!resolved) return { success: false, error: "Unauthorized." };

    const [row] = await db
      .select()
      .from(aiDashboards)
      .where(and(eq(aiDashboards.id, dashboardId), eq(aiDashboards.connectionId, resolved.id)))
      .limit(1);
    if (!row) return { success: false, error: "Dashboard not found." };

    const curSpec = row.spec as DashboardSpec;
    const textWidget: DashboardSpec["widgets"][number] = {
      id: `text-${crypto.randomUUID().slice(0, 8)}`,
      type: "text",
      section: "kpis",
      title: title.trim() || "Executive Note",
      subtitle: "",
      span: 4,
      sql: "SELECT 1 AS value",
      xKey: "",
      yKey: "value",
      format: "number",
      reasoning: "Custom commentary block",
      sourceTables: [],
      filterColumns: [],
      appearance: {
        accentBorder: true,
        textContent:
          textContent.trim() ||
          "Add context, definitions, or key takeaways for this page.",
      },
    };
    const nextSpec: DashboardSpec = {
      ...curSpec,
      widgets: [textWidget, ...curSpec.widgets],
    };

    const [updated] = await db
      .update(aiDashboards)
      .set({ spec: nextSpec, updatedAt: new Date() })
      .where(eq(aiDashboards.id, row.id))
      .returning();

    await invalidateConnectionCache(resolved.userId, resolved.id);
    return { success: true, data: toDTO(updated) };
  } catch (err) {
    return { success: false, error: formatSafeDatabaseError(err) };
  }
}

/**
 * Natural-language live editor for the CURRENT dashboard page (mutates chart types,
 * palettes, titles, visibility, or adds a note/summary without regenerating the whole page).
 * Zero raw rows ever leave the database.
 */
export async function editDashboardPagePromptAction(
  connectionId: string,
  dashboardId: string,
  instruction: string
): Promise<{ success: boolean; data?: SavedDashboardDTO; summary?: string; error?: string }> {
  try {
    const resolved = await requireWorkspacePermission(connectionId, "manage_dashboards");
    if (!resolved) return { success: false, error: "Unauthorized." };

    const cleanInstr = instruction.trim();
    if (!cleanInstr) return { success: false, error: "Please enter an edit instruction." };

    const [row] = await db
      .select()
      .from(aiDashboards)
      .where(and(eq(aiDashboards.id, dashboardId), eq(aiDashboards.connectionId, resolved.id)))
      .limit(1);
    if (!row) return { success: false, error: "Dashboard not found." };

    const curSpec = row.spec as DashboardSpec;
    const lower = cleanInstr.toLowerCase();
    let widgets = [...curSpec.widgets];
    const changes: string[] = [];

    if (/\bcompact\b/.test(lower)) {
      widgets = widgets.map((w) =>
        w.type === "kpi" || w.type === "gauge"
          ? { ...w, span: 1 }
          : w.type === "table" || w.type === "matrix"
            ? { ...w, span: 4 }
            : { ...w, span: 2 }
      );
      changes.push("Adjusted grid spans to compact layout");
    }

    const paletteMatch = lower.match(/\b(emerald|ocean|violet|amber|mono)\b/);
    if (paletteMatch && /\b(palette|color|colour|theme|style|make|turn|switch|change)\b/.test(lower)) {
      const palette = paletteMatch[1] as "emerald" | "ocean" | "violet" | "amber" | "mono";
      widgets = widgets.map((w) => ({
        ...w,
        appearance: { ...(w.appearance ?? {}), palette },
      }));
      changes.push(`Applied ${palette} color palette`);
    }

    const chartMap: Array<[RegExp, DashboardSpec["widgets"][number]["type"], string]> = [
      [/stacked\s+bar/, "stacked_bar", "stacked bar"],
      [/stacked\s+area/, "stacked_area", "stacked area"],
      [/horizontal\s+bar|\bh-?bar\b/, "hbar", "horizontal bar"],
      [/waterfall/, "waterfall", "waterfall"],
      [/treemap/, "treemap", "treemap"],
      [/heatmap/, "heatmap", "heatmap"],
      [/\bmatrix\b|\bpivot\b/, "matrix", "pivot matrix"],
      [/\bfunnel\b/, "funnel", "funnel"],
      [/\bgauge\b/, "gauge", "gauge"],
      [/\bdonut\b/, "donut", "donut"],
      [/\bpie\b/, "pie", "pie"],
      [/\bline\b/, "line", "line"],
      [/\barea\b/, "area", "area"],
      [/\bbar\b/, "bar", "bar"],
      [/\btable\b/, "table", "table"],
    ];
    for (const [regex, nextType, label] of chartMap) {
      if (regex.test(lower) && /\b(change|turn|convert|switch|make|into|to|show as)\b/.test(lower)) {
        const stop = new Set([
          "change", "turn", "convert", "switch", "make", "this", "chart", "into", "to", "a", "the", "as",
          "bar", "line", "area", "pie", "donut", "stacked", "horizontal", "table", "matrix", "pivot",
          "funnel", "gauge", "treemap", "heatmap", "waterfall",
        ]);
        const keywords = lower.split(/[^a-z0-9]+/).filter((t) => t.length > 2 && !stop.has(t));
        let targetIdx = widgets.findIndex(
          (w) => keywords.length > 0 && keywords.some((kw) => w.title.toLowerCase().includes(kw))
        );
        if (targetIdx === -1) {
          targetIdx = widgets.findIndex((w) => w.type !== "kpi" && w.type !== "text");
        }
        if (targetIdx !== -1) {
          widgets[targetIdx] = { ...widgets[targetIdx], type: nextType };
          changes.push(`Converted "${widgets[targetIdx].title}" to ${label}`);
        }
        break;
      }
    }

    if (/\bdata\s*bars?\b/.test(lower)) {
      widgets = widgets.map((w) =>
        w.type === "table" || w.type === "matrix"
          ? { ...w, appearance: { ...(w.appearance ?? {}), dataBars: true } }
          : w
      );
      changes.push("Enabled inline data bars on tables/matrices");
    }

    if (/\b(add|insert)\s+(a\s+)?(note|text|summary|callout|comment)\b/.test(lower)) {
      const textBody = cleanInstr.replace(/^.*?(?:saying|:|about|for)\s*/i, "").trim() || cleanInstr;
      widgets = [
        {
          id: `text-${crypto.randomUUID().slice(0, 8)}`,
          type: "text",
          section: "kpis",
          title: "Page Note",
          subtitle: "",
          span: 4,
          sql: "SELECT 1 AS value",
          xKey: "",
          yKey: "value",
          format: "number",
          reasoning: "Added via AI page editor",
          sourceTables: [],
          filterColumns: [],
          appearance: { accentBorder: true, textContent: textBody },
        },
        ...widgets,
      ];
      changes.push("Added a text callout block");
    }

    if (/\bhide\s+grid|\bno\s+grid/.test(lower)) {
      widgets = widgets.map((w) => ({ ...w, appearance: { ...(w.appearance ?? {}), showGrid: false } }));
      changes.push("Hidden gridlines");
    } else if (/\bshow\s+grid/.test(lower)) {
      widgets = widgets.map((w) => ({ ...w, appearance: { ...(w.appearance ?? {}), showGrid: true } }));
      changes.push("Shown gridlines");
    }

    if (changes.length === 0) {
      return {
        success: false,
        error:
          'Try commands like: "make this page compact", "switch palette to emerald", "turn salary chart into waterfall", "enable data bars", or "add a note saying Q4 targets".',
      };
    }

    const nextSpec = DashboardSpecSchema.parse({ ...curSpec, widgets });
    const [updated] = await db
      .update(aiDashboards)
      .set({ spec: nextSpec, updatedAt: new Date() })
      .where(eq(aiDashboards.id, row.id))
      .returning();

    await invalidateConnectionCache(resolved.userId, resolved.id);
    return {
      success: true,
      data: toDTO(updated),
      summary: changes.join(" · "),
    };
  } catch (err) {
    return { success: false, error: formatSafeDatabaseError(err) };
  }
}
