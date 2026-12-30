"use client";

import { use, useCallback, useEffect, useMemo, useState } from "react";
import DashboardLayout from "@/src/components/dashboard/DashboardLayout";
import {
  deleteGlossaryTermAction,
  listGlossaryTermsAction,
  upsertGlossaryTermAction,
  type GlossaryTermDTO,
} from "@/src/actions/intelligence";
import { Button } from "@/src/components/ui/button";
import { Input } from "@/src/components/ui/input";
import { InfoTip } from "@/src/components/ui/info-tip";
import { useNavLoadingHold } from "@/src/hooks/use-nav-loading-hold";
import {
  BookOpen,
  CheckCircle2,
  Edit3,
  Loader2,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";

export default function BusinessGlossaryPage({
  params,
}: {
  params: Promise<{ connectionId: string }>;
}) {
  const { connectionId } = use(params);
  const decodedId = decodeURIComponent(connectionId);

  const [terms, setTerms] = useState<GlossaryTermDTO[]>([]);
  const [isDemo, setIsDemo] = useState(false);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [term, setTerm] = useState("");
  const [definition, setDefinition] = useState("");
  const [synonyms, setSynonyms] = useState("");
  const [relatedTables, setRelatedTables] = useState("");
  const [mappedColumns, setMappedColumns] = useState("");
  const [formula, setFormula] = useState("");
  const [owner, setOwner] = useState("");
  const [status, setStatus] = useState<"approved" | "draft">("approved");

  useNavLoadingHold(loading || saving);

  const load = useCallback(async () => {
    setLoading(true);
    const res = await listGlossaryTermsAction(decodedId);
    if (res.success) {
      setTerms(res.data);
      setIsDemo(Boolean(res.isDemo));
    }
    setLoading(false);
  }, [decodedId]);

  useEffect(() => {
    load();
  }, [load]);

  const resetForm = () => {
    setEditingId(null);
    setTerm("");
    setDefinition("");
    setSynonyms("");
    setRelatedTables("");
    setMappedColumns("");
    setFormula("");
    setOwner("");
    setStatus("approved");
    setShowForm(false);
  };

  const handleEdit = (t: GlossaryTermDTO) => {
    setEditingId(t.id);
    setTerm(t.term);
    setDefinition(t.definition);
    setSynonyms(t.synonyms.join(", "));
    setRelatedTables(t.relatedTables.join(", "));
    setMappedColumns(t.mappedColumns.join(", "));
    setFormula(t.formula ?? "");
    setOwner(t.owner ?? "");
    setStatus(t.status === "draft" ? "draft" : "approved");
    setShowForm(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!term.trim() || !definition.trim()) return;
    setSaving(true);
    const res = await upsertGlossaryTermAction({
      id: editingId ?? undefined,
      connectionId: decodedId,
      term,
      definition,
      synonyms: synonyms.split(",").map((s) => s.trim()).filter(Boolean),
      relatedTables: relatedTables.split(",").map((s) => s.trim()).filter(Boolean),
      mappedColumns: mappedColumns.split(",").map((s) => s.trim()).filter(Boolean),
      formula: formula.trim() || null,
      owner: owner.trim() || null,
      status,
    });
    setSaving(false);

    if (!res.success) {
      toast.error(res.error || "Could not save term.");
      return;
    }
    toast.success(editingId ? "Updated glossary term." : "Added glossary term.");
    resetForm();
    load();
  };

  const handleDelete = async (id: string) => {
    const res = await deleteGlossaryTermAction(decodedId, id);
    if (res.success) {
      toast.success("Deleted glossary term.");
      setTerms((prev) => prev.filter((t) => t.id !== id));
    } else {
      toast.error(res.error || "Failed to delete term.");
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return terms;
    return terms.filter(
      (t) =>
        t.term.toLowerCase().includes(q) ||
        t.definition.toLowerCase().includes(q) ||
        t.synonyms.some((s) => s.toLowerCase().includes(q)) ||
        t.relatedTables.some((r) => r.toLowerCase().includes(q))
    );
  }, [terms, search]);

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-2xl font-semibold tracking-tight">Business Glossary</h1>
              <InfoTip label="Approved terms, synonyms, and metric formulas are indexed into pgvector and resolved automatically by AI Chat, Text-to-SQL, and the Dashboard Architect." />
            </div>
            <p className="text-sm text-muted-foreground mt-0.5">
              Define shared business metrics so &ldquo;Revenue&rdquo;, &ldquo;Net Sales&rdquo;, and &ldquo;Active User&rdquo; always mean the exact right SQL expression.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search terms, synonyms…"
                className="h-9 w-52 pl-8 text-xs"
              />
            </div>
            <Button
              size="sm"
              className="h-9 gap-1.5 rounded-lg"
              onClick={() => {
                resetForm();
                setShowForm(true);
              }}
              disabled={isDemo}
            >
              <Plus className="w-3.5 h-3.5" />
              Add Term
            </Button>
          </div>
        </div>

        {isDemo && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-600 dark:text-amber-400">
            The built-in demo connection is read-only. Connect your own database on <span className="font-mono">/connect</span> to create and persist custom glossary terms and metrics.
          </div>
        )}

        {showForm && (
          <form
            onSubmit={handleSubmit}
            className="rounded-xl border border-border/80 bg-card/70 p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">
                {editingId ? "Edit Business Term" : "New Business Term"}
              </h2>
              <button type="button" onClick={resetForm} className="text-muted-foreground hover:text-foreground">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">Term *</label>
                <Input
                  value={term}
                  onChange={(e) => setTerm(e.target.value)}
                  placeholder="e.g. Monthly Revenue"
                  className="h-9 text-xs"
                  required
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">Synonyms (comma-separated)</label>
                <Input
                  value={synonyms}
                  onChange={(e) => setSynonyms(e.target.value)}
                  placeholder="e.g. MRR, Gross Sales, Turnover"
                  className="h-9 text-xs"
                />
              </div>
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-muted-foreground">Definition *</label>
              <textarea
                value={definition}
                onChange={(e) => setDefinition(e.target.value)}
                placeholder="Total recognized order value for completed orders within a calendar month."
                rows={2}
                required
                className="w-full rounded-lg border border-border bg-background p-2.5 text-xs focus:outline-none focus:ring-1 focus:ring-ring"
              />
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">Related Tables</label>
                <Input
                  value={relatedTables}
                  onChange={(e) => setRelatedTables(e.target.value)}
                  placeholder="e.g. orders, payments"
                  className="h-9 text-xs font-mono"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">Mapped Columns</label>
                <Input
                  value={mappedColumns}
                  onChange={(e) => setMappedColumns(e.target.value)}
                  placeholder="e.g. orders.total_amount"
                  className="h-9 text-xs font-mono"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">Owner</label>
                <Input
                  value={owner}
                  onChange={(e) => setOwner(e.target.value)}
                  placeholder="e.g. Finance Team"
                  className="h-9 text-xs"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="md:col-span-2 space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">SQL Metric Formula (optional)</label>
                <Input
                  value={formula}
                  onChange={(e) => setFormula(e.target.value)}
                  placeholder="e.g. SUM(orders.total_amount) WHERE orders.status = 'paid'"
                  className="h-9 text-xs font-mono"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">Status</label>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value === "draft" ? "draft" : "approved")}
                  className="w-full h-9 rounded-lg border border-border bg-background px-2.5 text-xs"
                >
                  <option value="approved">Approved</option>
                  <option value="draft">Draft</option>
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={resetForm}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={saving} className="gap-1.5">
                {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {editingId ? "Update Term" : "Save Term"}
              </Button>
            </div>
          </form>
        )}

        {loading ? (
          <div className="py-20 flex justify-center">
            <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
          </div>
        ) : filtered.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border/70 py-16 text-center space-y-2">
            <BookOpen className="w-7 h-7 text-muted-foreground/40 mx-auto" />
            <p className="text-sm font-medium">No business terms defined yet</p>
            <p className="text-xs text-muted-foreground max-w-sm mx-auto">
              Add definitions like Revenue, Active User, or Churn to ground AI answers and SQL generation in your organization&apos;s exact logic.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filtered.map((t) => (
              <div
                key={t.id}
                className="rounded-xl border border-border/70 bg-card/60 p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-semibold">{t.term}</h3>
                      <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-secondary text-muted-foreground">
                        {t.status === "approved" && <CheckCircle2 className="w-2.5 h-2.5 text-emerald-500" />}
                        {t.status}
                      </span>
                    </div>
                    {t.owner && (
                      <p className="text-[11px] text-muted-foreground mt-0.5">Owner: {t.owner}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleEdit(t)}
                      className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary/70"
                      aria-label={`Edit ${t.term}`}
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(t.id)}
                      className="p-1.5 rounded-md text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                      aria-label={`Delete ${t.term}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <p className="text-xs text-foreground/85 leading-relaxed">{t.definition}</p>
                {t.formula && (
                  <pre className="rounded-lg border border-border/60 bg-background/70 px-3 py-2 text-[11px] font-mono overflow-x-auto">
                    {t.formula}
                  </pre>
                )}
                <div className="flex flex-wrap gap-1.5 text-[10px]">
                  {t.synonyms.map((s) => (
                    <span key={s} className="px-2 py-0.5 rounded-md bg-secondary text-muted-foreground">
                      ≈ {s}
                    </span>
                  ))}
                  {t.relatedTables.map((r) => (
                    <span key={r} className="px-2 py-0.5 rounded-md border border-border/60 font-mono">
                      {r}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
