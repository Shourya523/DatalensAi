"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Check,
  Coins,
  KeyRound,
  Loader2,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import DashboardLayout from "@/src/components/dashboard/DashboardLayout";
import {
  deleteByokKeyAction,
  getUsageDashboardAction,
  listPlansAction,
  saveByokKeyAction,
} from "@/src/actions/credits";
import type { AiProvider } from "@/src/lib/gateway/types";
import { Button } from "@/src/components/ui/button";
import { Input } from "@/src/components/ui/input";
import { cn } from "@/src/lib/utils";

type UsagePayload = NonNullable<
  Awaited<ReturnType<typeof getUsageDashboardAction>>["data"]
>;

export default function UsageCreditsPage() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<UsagePayload | null>(null);
  const [plans, setPlans] = useState<
    Array<{
      id: string;
      name: string;
      monthlyPriceUsd: number;
      monthlyCreditAllowance: number;
      hourlyRateLimit: number;
      databaseLimit: number;
      byokAllowed: boolean;
    }>
  >([]);

  // BYOK form
  const [byokProvider, setByokProvider] = useState<AiProvider>("openai");
  const [byokKey, setByokKey] = useState("");
  const [savingKey, setSavingKey] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [usageRes, planRes] = await Promise.all([
      getUsageDashboardAction(),
      listPlansAction(),
    ]);
    if (planRes.success && planRes.plans) setPlans(planRes.plans);
    if (!usageRes.success || !usageRes.data) {
      setError(usageRes.error || "Unable to load usage data.");
    } else {
      setData(usageRes.data);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleSaveByok = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!byokKey.trim()) return;
    setSavingKey(true);
    const res = await saveByokKeyAction({ provider: byokProvider, apiKey: byokKey });
    setSavingKey(false);
    if (!res.success) {
      toast.error(res.error || "Could not save key.");
      return;
    }
    setByokKey("");
    toast.success(`Encrypted key saved (${res.keyHint}).`);
    load();
  };

  const pctUsed =
    data && data.wallet.monthlyAllowance > 0
      ? Math.min(
          100,
          Math.round(
            ((data.wallet.monthlyAllowance - data.wallet.availableCredits) /
              data.wallet.monthlyAllowance) *
              100
          )
        )
      : 0;

  return (
    <DashboardLayout>
      <div className="w-full space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight flex items-center gap-2">
              <Coins className="w-5 h-5 text-primary" />
              Usage &amp; Credits
            </h1>
            <p className="text-xs text-muted-foreground mt-1">
              Transparent consumption ledger. Navigation, schema browsing, graph exploration, and basic SQL remain free (0 credits).
            </p>
          </div>
          {data && (
            <span className="inline-flex items-center gap-1.5 text-xs px-3 py-1 rounded-full border border-primary/30 bg-primary/10 text-primary font-medium">
              {data.wallet.planName} Plan
            </span>
          )}
        </div>

        {loading ? (
          <div className="py-20 flex justify-center">
            <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
          </div>
        ) : error || !data ? (
          <div className="rounded-xl border border-border bg-card p-8 text-center text-xs text-muted-foreground">
            {error || "Sign in to view your credit wallet."}
          </div>
        ) : (
          <>
            {/* Top Summary Cards */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              {[
                {
                  label: "Available Credits",
                  value: data.wallet.availableCredits.toLocaleString(),
                  hint: `${data.wallet.reservedCredits.toLocaleString()} reserved`,
                },
                {
                  label: "Monthly Allowance",
                  value: data.wallet.monthlyAllowance.toLocaleString(),
                  hint: data.wallet.resetDate
                    ? `Resets ${new Date(data.wallet.resetDate).toLocaleDateString()}`
                    : "Rolling cycle",
                },
                {
                  label: "Lifetime Consumed",
                  value: data.wallet.lifetimeConsumedCredits.toLocaleString(),
                  hint: "Audited ledger total",
                },
                {
                  label: "Est. Remaining Ops",
                  value: `~${data.estimatedRemaining.nlToSql.toLocaleString()}`,
                  hint: `SQL gens or ~${data.estimatedRemaining.dashboards} dashboards`,
                },
              ].map((card) => (
                <div key={card.label} className="rounded-xl border border-border bg-card p-4">
                  <p className="text-[11px] text-muted-foreground">{card.label}</p>
                  <p className="text-2xl font-semibold tabular-nums mt-1">{card.value}</p>
                  <p className="text-[10.5px] text-muted-foreground mt-0.5">{card.hint}</p>
                </div>
              ))}
            </div>

            {/* Allowance bar */}
            <div className="rounded-xl border border-border bg-card p-4 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium">Monthly Credit Consumption</span>
                <span className="tabular-nums text-muted-foreground">{Math.max(0, pctUsed)}% used</span>
              </div>
              <div className="h-2 rounded-full bg-secondary overflow-hidden">
                <div
                  className="h-full rounded-full bg-primary transition-all"
                  style={{ width: `${Math.max(2, pctUsed)}%` }}
                />
              </div>
            </div>

            {/* Usage by Feature & Model */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="rounded-xl border border-border bg-card p-4 space-y-3">
                <h2 className="text-sm font-semibold">Usage by Feature (30d)</h2>
                {data.usageByFeature.length === 0 ? (
                  <p className="text-xs text-muted-foreground py-6 text-center">No billable usage recorded yet.</p>
                ) : (
                  <div className="divide-y divide-border text-xs">
                    {data.usageByFeature.map((f) => (
                      <div key={f.operationType} className="py-2 flex items-center justify-between gap-2">
                        <span className="font-mono text-foreground">{f.operationType}</span>
                        <span className="text-muted-foreground tabular-nums">
                          {f.count} calls · <strong className="text-foreground">{f.credits.toLocaleString()}</strong> cr
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-border bg-card p-4 space-y-3">
                <h2 className="text-sm font-semibold">Usage by Model (30d)</h2>
                {data.usageByModel.length === 0 ? (
                  <p className="text-xs text-muted-foreground py-6 text-center">No model calls recorded yet.</p>
                ) : (
                  <div className="divide-y divide-border text-xs">
                    {data.usageByModel.map((m) => (
                      <div key={m.model} className="py-2 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-mono font-medium truncate">{m.model}</p>
                          <p className="text-[10.5px] text-muted-foreground">{m.provider} · {m.tokens.toLocaleString()} tokens</p>
                        </div>
                        <span className="tabular-nums font-medium">{m.credits.toLocaleString()} cr</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Free vs Paid Transparency */}
            <div className="rounded-xl border border-border bg-card p-4 space-y-3">
              <h2 className="text-sm font-semibold">Free vs Metered Operations</h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div className="rounded-lg border border-border bg-background/60 p-3 space-y-1.5">
                  <p className="font-semibold text-primary flex items-center gap-1.5">
                    <Check className="w-3.5 h-3.5" /> Always Free (0 Credits)
                  </p>
                  <ul className="space-y-1 text-muted-foreground">
                    <li>Dashboard navigation &amp; schema browsing</li>
                    <li>Knowledge Graph exploration, filtering &amp; saved views</li>
                    <li>Manual metadata editing &amp; query history</li>
                    <li>Basic SQL editor &amp; fair-use read-only execution</li>
                  </ul>
                </div>
                <div className="rounded-lg border border-border bg-background/60 p-3 space-y-1.5">
                  <p className="font-semibold text-foreground">Metered AI &amp; Compute Operations</p>
                  <ul className="space-y-1 text-muted-foreground">
                    <li>AI Schema Chat &amp; Natural-Language-to-SQL</li>
                    <li>AI Dashboard &amp; Knowledge Graph generation</li>
                    <li>Relationship inference &amp; entity resolution</li>
                    <li>Multi-agent workflows, reports &amp; optimization</li>
                  </ul>
                </div>
              </div>
            </div>

            {/* Plans */}
            <div className="space-y-2.5">
              <h2 className="text-sm font-semibold">Credit Plans</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                {plans.map((p) => {
                  const active = p.id === data.wallet.planId;
                  return (
                    <div
                      key={p.id}
                      className={cn(
                        "rounded-xl border p-3.5 space-y-1.5 bg-card",
                        active ? "border-primary/60 ring-1 ring-primary/25" : "border-border"
                      )}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold">{p.name}</span>
                        {active && (
                          <span className="text-[9.5px] px-1.5 py-0.5 rounded bg-primary/15 text-primary font-medium">
                            Active
                          </span>
                        )}
                      </div>
                      <p className="text-lg font-semibold tabular-nums">
                        ${p.monthlyPriceUsd}
                        <span className="text-[11px] font-normal text-muted-foreground">/mo</span>
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        {p.monthlyCreditAllowance.toLocaleString()} credits/mo
                      </p>
                      <p className="text-[10.5px] text-muted-foreground">
                        {p.hourlyRateLimit}/hr · {p.databaseLimit} DBs{p.byokAllowed ? " · BYOK" : ""}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* BYOK Encrypted Keys */}
            <div className="rounded-xl border border-border bg-card p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold flex items-center gap-1.5">
                    <KeyRound className="w-4 h-4 text-primary" />
                    Bring Your Own Model Key (BYOK)
                  </h2>
                  <p className="text-[11px] text-muted-foreground">
                    Keys are encrypted at rest with AES-256-GCM and never returned to the browser.
                  </p>
                </div>
                <span className="text-[10.5px] inline-flex items-center gap-1 text-primary">
                  <ShieldCheck className="w-3.5 h-3.5" /> Vault encrypted
                </span>
              </div>

              <form onSubmit={handleSaveByok} className="flex flex-wrap gap-2">
                <select
                  value={byokProvider}
                  onChange={(e) => setByokProvider(e.target.value as AiProvider)}
                  className="h-8 rounded-md border border-input bg-background px-2 text-xs"
                >
                  <option value="openai">OpenAI</option>
                  <option value="anthropic">Anthropic</option>
                  <option value="gemini">Google Gemini</option>
                  <option value="groq">Groq</option>
                  <option value="litellm">LiteLLM Proxy</option>
                </select>
                <Input
                  type="password"
                  value={byokKey}
                  onChange={(e) => setByokKey(e.target.value)}
                  placeholder="sk-… / AIza…"
                  className="h-8 text-xs flex-1 min-w-[200px]"
                />
                <Button type="submit" size="sm" disabled={savingKey || byokKey.trim().length < 10} className="h-8 text-xs">
                  {savingKey ? "Encrypting…" : "Save Key"}
                </Button>
              </form>

              {data.byokKeys.length > 0 && (
                <div className="divide-y divide-border text-xs">
                  {data.byokKeys.map((k) => (
                    <div key={k.id} className="py-2 flex items-center justify-between">
                      <span className="font-mono">
                        {k.provider} · {k.keyHint}
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          await deleteByokKeyAction(k.provider);
                          toast.info(`Removed ${k.provider} key`);
                          load();
                        }}
                        className="text-muted-foreground hover:text-destructive p-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Recent Transactions */}
            <div className="rounded-xl border border-border bg-card overflow-x-auto">
              <div className="px-4 py-3 border-b border-border">
                <h2 className="text-sm font-semibold">Recent Credit Transactions</h2>
              </div>
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-[11px] text-muted-foreground border-b border-border">
                    <th className="py-2 px-4 font-medium">Type</th>
                    <th className="py-2 px-3 font-medium">Description</th>
                    <th className="py-2 px-3 font-medium text-right">Amount</th>
                    <th className="py-2 px-3 font-medium text-right">Balance</th>
                    <th className="py-2 px-4 font-medium text-right">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {data.transactions.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-muted-foreground">
                        No transactions yet.
                      </td>
                    </tr>
                  ) : (
                    data.transactions.map((tx) => (
                      <tr key={tx.id}>
                        <td className="py-2 px-4 capitalize text-muted-foreground">{tx.type}</td>
                        <td className="py-2 px-3 text-foreground">{tx.reason}</td>
                        <td
                          className={cn(
                            "py-2 px-3 text-right font-mono tabular-nums",
                            tx.amountCredits >= 0 ? "text-primary" : "text-foreground"
                          )}
                        >
                          {tx.amountCredits >= 0 ? "+" : ""}
                          {tx.amountCredits.toLocaleString()}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-muted-foreground">
                          {tx.balanceAfter.toLocaleString()}
                        </td>
                        <td className="py-2 px-4 text-right text-muted-foreground whitespace-nowrap">
                          {new Date(tx.createdAt).toLocaleDateString()}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </DashboardLayout>
  );
}
