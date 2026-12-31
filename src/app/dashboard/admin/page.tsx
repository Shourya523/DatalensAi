"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, Loader2, ShieldAlert, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import DashboardLayout from "@/src/components/dashboard/DashboardLayout";
import {
  adminAdjustCreditsAction,
  adminGetPlatformOverviewAction,
} from "@/src/actions/credits";
import { Button } from "@/src/components/ui/button";
import { Input } from "@/src/components/ui/input";

type AdminData = NonNullable<
  Awaited<ReturnType<typeof adminGetPlatformOverviewAction>>["data"]
>;

export default function GlobalAdminPage() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<AdminData | null>(null);

  const [adjUserId, setAdjUserId] = useState("");
  const [adjAmount, setAdjAmount] = useState("500");
  const [adjReason, setAdjReason] = useState("");
  const [adjBusy, setAdjBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await adminGetPlatformOverviewAction();
    if (!res.success || !res.data) {
      setError(res.error || "Admin access denied.");
    } else {
      setData(res.data);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjUserId || !adjReason.trim()) return;
    setAdjBusy(true);
    const res = await adminAdjustCreditsAction({
      targetUserId: adjUserId,
      amountCredits: Number(adjAmount),
      reason: adjReason,
    });
    setAdjBusy(false);
    if (!res.success) {
      toast.error(res.error || "Adjustment failed.");
      return;
    }
    setAdjReason("");
    toast.success(`Adjusted credits. New balance: ${res.balanceAfter}`);
    load();
  };

  return (
    <DashboardLayout>
      <div className="w-full space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-primary" />
              Global Administration
            </h1>
            <p className="text-xs text-muted-foreground mt-1">
              Internal platform console for AI Gateway routing, model costs, credit plans, wallet adjustments, and profitability.
            </p>
          </div>
          <Link href="/dashboard/benchmarks">
            <Button variant="outline" size="sm" className="h-8 text-xs gap-1.5">
              Open Benchmark Lab <ArrowRight className="w-3.5 h-3.5" />
            </Button>
          </Link>
        </div>

        {loading ? (
          <div className="py-20 flex justify-center">
            <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
          </div>
        ) : error || !data ? (
          <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-6 flex items-center gap-3 text-xs text-amber-700 dark:text-amber-300">
            <ShieldAlert className="w-5 h-5 shrink-0" />
            <span>{error || "Restricted to platform administrators."}</span>
          </div>
        ) : (
          <>
            {/* Economics Overview */}
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
              {[
                { label: "Gateway Mode", value: data.gatewayMode },
                { label: "30d AI Requests", value: data.summary.totalRequests30d.toLocaleString() },
                { label: "Provider Cost (30d)", value: `$${data.summary.totalProviderCostUsd.toFixed(4)}` },
                { label: "Implied Revenue", value: `$${data.summary.impliedRevenueUsd.toFixed(2)}` },
                { label: "Gross Margin", value: `${data.summary.grossMarginPct}%` },
              ].map((s) => (
                <div key={s.label} className="rounded-xl border border-border bg-card p-3.5">
                  <p className="text-[10.5px] text-muted-foreground">{s.label}</p>
                  <p className="text-lg font-semibold tabular-nums mt-1">{s.value}</p>
                </div>
              ))}
            </div>

            {/* Model Routing Catalog */}
            <div className="rounded-xl border border-border bg-card overflow-x-auto">
              <div className="px-4 py-3 border-b border-border flex items-center justify-between">
                <h2 className="text-sm font-semibold">Centralized Model Catalog &amp; Routing</h2>
              </div>
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-[11px] text-muted-foreground border-b border-border">
                    <th className="py-2 px-4 font-medium">Model</th>
                    <th className="py-2 px-3 font-medium">Provider</th>
                    <th className="py-2 px-3 font-medium">Tier</th>
                    <th className="py-2 px-3 font-medium text-right">In $/1M</th>
                    <th className="py-2 px-3 font-medium text-right">Out $/1M</th>
                    <th className="py-2 px-4 font-medium text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {data.models.map((m) => (
                    <tr key={m.id}>
                      <td className="py-2 px-4 font-mono">{m.id}</td>
                      <td className="py-2 px-3 capitalize text-muted-foreground">{m.provider}</td>
                      <td className="py-2 px-3 capitalize">{m.qualityTier}</td>
                      <td className="py-2 px-3 text-right font-mono">${m.inputCostPer1mUsd}</td>
                      <td className="py-2 px-3 text-right font-mono">${m.outputCostPer1mUsd}</td>
                      <td className="py-2 px-4 text-right text-primary">
                        {m.isEnabled ? "Enabled" : "Disabled"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Audited Credit Adjustment */}
            <div className="rounded-xl border border-border bg-card p-4 space-y-3">
              <h2 className="text-sm font-semibold">Audited Customer Credit Adjustment</h2>
              <form onSubmit={handleAdjust} className="grid grid-cols-1 md:grid-cols-4 gap-2">
                <select
                  value={adjUserId}
                  onChange={(e) => setAdjUserId(e.target.value)}
                  className="h-8 rounded-md border border-input bg-background px-2 text-xs"
                >
                  <option value="">Select user wallet…</option>
                  {data.wallets.map((w) => (
                    <option key={w.walletId} value={w.userId}>
                      {w.email || w.userId} ({w.balanceCredits} cr)
                    </option>
                  ))}
                </select>
                <Input
                  type="number"
                  value={adjAmount}
                  onChange={(e) => setAdjAmount(e.target.value)}
                  placeholder="Credits (+/-)"
                  className="h-8 text-xs"
                />
                <Input
                  value={adjReason}
                  onChange={(e) => setAdjReason(e.target.value)}
                  placeholder="Required audit reason…"
                  className="h-8 text-xs"
                />
                <Button type="submit" size="sm" disabled={adjBusy || !adjUserId || !adjReason.trim()} className="h-8 text-xs">
                  {adjBusy ? "Applying…" : "Apply Adjustment"}
                </Button>
              </form>
            </div>

            {/* Failed AI Requests */}
            <div className="rounded-xl border border-border bg-card p-4 space-y-2.5">
              <h2 className="text-sm font-semibold">Recent Failed / Refunded AI Requests</h2>
              {data.failedRequests.length === 0 ? (
                <p className="text-xs text-muted-foreground py-4 text-center">No failed AI requests recorded.</p>
              ) : (
                <div className="divide-y divide-border text-xs">
                  {data.failedRequests.map((f) => (
                    <div key={f.id} className="py-2 flex items-start justify-between gap-4">
                      <div className="min-w-0">
                        <p className="font-mono font-medium">{f.operationType}</p>
                        <p className="text-[11px] text-muted-foreground truncate">{f.errorMessage}</p>
                      </div>
                      <span className="text-[10.5px] text-muted-foreground whitespace-nowrap">
                        {new Date(f.createdAt).toLocaleString()}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </DashboardLayout>
  );
}
