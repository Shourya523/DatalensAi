"use client";

import { useState, useEffect, use, useRef } from "react";
import { useRouter } from "next/navigation";
import DashboardLayout from "../../../../components/dashboard/DashboardLayout";
import { getConnectionTableQualityAction, getUserConnections, getConnectionMetadataAction } from "../../../../actions/db";
import { authClient } from "@/src/components/landing/auth";
import { useNavLoadingHold } from "@/src/hooks/use-nav-loading-hold";
import { Card } from "../../../../components/ui/card";
import { Button } from "../../../../components/ui/button";
import { Loader2, Lock, AlertTriangle, CheckCircle2, BarChart3, Sparkles, Database, ShieldCheck } from "lucide-react";
import { InfoTip } from "../../../../components/ui/info-tip";

export default function QualityDynamicPage({ params }: { params: Promise<{ connectionId: string }> }) {
  const { connectionId } = use(params);
  const router = useRouter();
  const { data: session, isPending: authLoading } = authClient.useSession();
  const sessionUserId = session?.user?.id ?? null;

  const [connections, setConnections] = useState<any[]>([]);
  const [tables, setTables] = useState<any[]>([]);
  const [selectedTable, setSelectedTable] = useState<string>("");
  const [rbacRestricted, setRbacRestricted] = useState(false);

  const [isFetchingConns, setIsFetchingConns] = useState(false);
  const [isFetchingTables, setIsFetchingTables] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [qualityData, setQualityData] = useState<any>(null);
  const [auditError, setAuditError] = useState<string | null>(null);

  const loadedConnsUserRef = useRef<string | null | undefined>(undefined);
  const loadedSchemaKeyRef = useRef<string | null>(null);

  const DEMO_ID = "demo-neon-db";

  useNavLoadingHold(authLoading || isFetchingConns || isFetchingTables || isAnalyzing);

  // Fetch connections once per user session ID (do not refetch on browser tab focus)
  useEffect(() => {
    if (authLoading) return;
    if (loadedConnsUserRef.current === sessionUserId) return;
    loadedConnsUserRef.current = sessionUserId;

    const fetchConns = async () => {
      setIsFetchingConns(true);
      try {
        let userConns: any[] = [];
        if (sessionUserId) {
          const res = await getUserConnections(sessionUserId);
          if (res.success) userConns = res.data || [];
        }
        const demoConn = { id: DEMO_ID, name: "Demo eCommerce Database (Neon)", isDemo: true };
        setConnections([demoConn, ...userConns.filter(c => c.id !== DEMO_ID)]);
      } finally {
        setIsFetchingConns(false);
      }
    };
    fetchConns();
  }, [authLoading, sessionUserId]);

  // Fetch tables only when connectionId or authenticated user actually changes (survives browser tab switching)
  useEffect(() => {
    if (!connectionId || authLoading) return;
    const targetKey = `${connectionId}::${sessionUserId ?? "anon"}`;
    if (loadedSchemaKeyRef.current === targetKey) return;
    loadedSchemaKeyRef.current = targetKey;

    let cancelled = false;
    const fetchTables = async () => {
      setQualityData(null);
      setAuditError(null);
      setTables([]);
      setSelectedTable("");
      setIsFetchingTables(true);

      try {
        const res = await getConnectionMetadataAction(connectionId);
        if (cancelled) return;

        if (res.success && res.data?.schema) {
          const schemaArray = res.data.schema;
          const uniqueTableNames = Array.from(
            new Set(schemaArray.map((s: any) => s.table_name || s.TABLE_NAME))
          ).filter(Boolean);

          const mappedTables = uniqueTableNames.map(name => ({
            name: name as string,
            columns: schemaArray.filter((s: any) =>
              (s.table_name || s.TABLE_NAME) === name
            )
          }));

          setRbacRestricted(Boolean((res.data as any).rbacRestricted));
          setTables(mappedTables);
        }
      } catch (err) {
        console.error("Error in fetchTables:", err);
      } finally {
        if (!cancelled) setIsFetchingTables(false);
      }
    };

    fetchTables();
    return () => {
      cancelled = true;
    };
  }, [connectionId, authLoading, sessionUserId]);

  const handleConnectionChange = (newConnId: string) => {
    if (!newConnId) return;
    router.push(`/dashboard/quality/${encodeURIComponent(newConnId)}`);
  };

  const runAudit = async () => {
    const tableObj = tables.find(t => t.name === selectedTable);
    if (!connectionId || !tableObj) return;

    setAuditError(null);
    setIsAnalyzing(true);
    try {
      const res = await getConnectionTableQualityAction(connectionId, selectedTable, tableObj.columns);
      if (res.success) {
        setQualityData(res.data);
      } else {
        setAuditError(res.error || "Quality audit failed.");
      }
    } catch (err) {
      console.error("Audit failed:", err);
      setAuditError("Quality audit failed.");
    } finally {
      setIsAnalyzing(false);
    }
  };

  return (
    <DashboardLayout>
      <div data-tour="quality-workspace" className="mb-8">
        <div className="flex items-center gap-2 mb-1">
          <h1 className="text-2xl font-bold">Data Quality Audit</h1>
          {rbacRestricted && (
            <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30">
              <ShieldCheck className="w-3 h-3" />
              RBAC Scoped
            </span>
          )}
          <InfoTip label="Profiles a selected table directly in your database to compute non-null completeness, distinct uniqueness, and numeric averages." />
        </div>
        <p className="text-sm text-muted-foreground">Analyze completeness, uniqueness, and statistical health.</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-8 items-end">
        {/* Connection Selection */}
        <div className="space-y-1.5">
          <label className="text-[10px] uppercase font-bold text-muted-foreground tracking-widest ml-1">Database Source</label>
          <select
            className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm transition-all focus:ring-2 focus:ring-primary outline-none"
            value={connectionId}
            onChange={(e) => handleConnectionChange(e.target.value)}
          >
            <option value="">Select Connection</option>
            {connections.map(c => (
              <option key={c.id} value={c.id}>
                {c.isDemo ? "✨ " : ""}{c.name}
              </option>
            ))}
          </select>
        </div>

        {/* Table Selection with Inline Loader */}
        <div className="space-y-1.5 relative">
          <label className="text-[10px] uppercase font-bold text-muted-foreground tracking-widest ml-1">Schema Table</label>
          <div className="relative">
            <select
              className={`flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm transition-all outline-none ${isFetchingTables ? 'opacity-50 cursor-not-allowed' : 'opacity-100'}`}
              disabled={!tables.length || isFetchingTables}
              value={selectedTable}
              onChange={(e) => setSelectedTable(e.target.value)}
            >
              <option value="">{isFetchingTables ? "Loading schema..." : "Select Table"}</option>
              {tables.map(t => <option key={t.name} value={t.name}>{t.name}</option>)}
            </select>
            {isFetchingTables && (
              <div className="absolute right-8 top-1/2 -translate-y-1/2">
                <Loader2 className="w-4 h-4 animate-spin text-primary" />
              </div>
            )}
          </div>
        </div>

        {/* Audit Button */}
        <Button 
          onClick={runAudit} 
          className="h-10 shadow-lg shadow-primary/10 transition-all hover:scale-[1.02]"
          disabled={!selectedTable || isAnalyzing || isFetchingTables}
        >
          {isAnalyzing ? (
            <Loader2 className="animate-spin mr-2 w-4 h-4" />
          ) : (
            <Sparkles className="mr-2 w-4 h-4" />
          )}
          {isAnalyzing ? "Analyzing Rows..." : "Run Quality Audit"}
        </Button>
      </div>

      {auditError && (
        <div className="mb-6 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-xs text-destructive flex items-center gap-2">
          <Lock className="w-4 h-4 shrink-0" />
          {auditError}
        </div>
      )}

      {!isFetchingTables && rbacRestricted && tables.length === 0 && (
        <Card className="p-8 text-center space-y-2 border-dashed mb-6">
          <Lock className="w-8 h-8 text-amber-500/70 mx-auto" />
          <p className="text-sm font-semibold">No RBAC tables assigned</p>
          <p className="text-xs text-muted-foreground max-w-md mx-auto">
            Your workspace account does not have access to any custom dashboard tables in this database.
          </p>
        </Card>
      )}

      {/* Loading Placeholder for Results */}
      {!qualityData && isAnalyzing && (
        <div className="flex flex-col items-center justify-center py-20 border-2 border-dashed rounded-3xl bg-muted/5 animate-pulse">
          <BarChart3 className="w-10 h-10 text-muted-foreground/20 mb-4" />
          <p className="text-sm text-muted-foreground">Running statistical analysis on <span className="font-mono font-bold text-primary">{selectedTable}</span>...</p>
        </div>
      )}

      {qualityData && (
        <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-700 ease-out">
          {/* Header Card */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <Card className="p-4 bg-primary/5 border-primary/20 relative overflow-hidden flex items-center gap-4">
              <div className="bg-primary/10 p-2 rounded-lg">
                <Database className="w-5 h-5 text-primary" />
              </div>
              <div>
                <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">Total Records</p>
                <p className="text-2xl font-black">{qualityData.totalRows.toLocaleString()}</p>
              </div>
              {connectionId === DEMO_ID && (
                <Sparkles className="absolute -right-2 -top-2 w-12 h-12 text-primary/10 rotate-12" />
              )}
            </Card>
          </div>

          {/* Metric Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {qualityData.metrics.map((m: any, index: number) => (
              <Card 
                key={m.column} 
                className="p-5 space-y-4 hover:border-primary/40 transition-all hover:shadow-xl hover:shadow-primary/5 group border-muted shadow-sm"
                style={{ animationDelay: `${index * 50}ms` }}
              >
                <div className="flex justify-between items-start">
                  <div>
                    <h3 className="font-bold text-sm font-mono group-hover:text-primary transition-colors">{m.column}</h3>
                    <p className="text-[10px] text-muted-foreground uppercase tracking-wider font-semibold">{m.type}</p>
                  </div>
                  {m.completeness === 100 ? (
                    <div className="bg-green-500/10 p-1 rounded-full">
                      <CheckCircle2 className="w-3.5 h-3.5 text-green-500" />
                    </div>
                  ) : (
                    <div className="bg-amber-500/10 p-1 rounded-full">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  <div className="flex justify-between text-[11px] font-bold">
                    <span className="text-muted-foreground uppercase tracking-tighter inline-flex items-center gap-1">
                      Completeness
                      <InfoTip label="Percentage of rows in this column that are non-NULL. 100% means zero missing values." />
                    </span>
                    <span className={m.completeness > 90 ? 'text-green-500' : 'text-amber-500'}>
                      {m.completeness.toFixed(1)}%
                    </span>
                  </div>
                  <div className="h-2 w-full bg-secondary rounded-full overflow-hidden">
                    <div
                      className={`h-full transition-all duration-1000 ease-out ${m.completeness > 90 ? 'bg-green-500' : 'bg-amber-500'}`}
                      style={{ width: `${m.completeness}%` }}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4 pt-3 border-t border-border/40">
                  <div>
                    <p className="text-[9px] text-muted-foreground uppercase font-bold tracking-tight inline-flex items-center gap-1">
                      Uniqueness
                      <InfoTip label="Percentage of distinct values relative to total rows (COUNT(DISTINCT col) / COUNT(*)). 100% indicates every value is unique." />
                    </p>
                    <p className="text-sm font-black">{m.uniqueness.toFixed(1)}%</p>
                  </div>
                  {m.avg !== null && (
                    <div>
                      <p className="text-[9px] text-muted-foreground uppercase font-bold tracking-tight inline-flex items-center gap-1">
                        Mean Value
                        <InfoTip label="Arithmetic average (AVG) across all non-NULL values in this numeric column." />
                      </p>
                      <p className="text-sm font-black text-primary">{Number(m.avg).toLocaleString()}</p>
                    </div>
                  )}
                </div>
              </Card>
            ))}
          </div>
        </div>
      )}
    </DashboardLayout>
  );
}
