"use client";

import React, { useState } from "react";
import { Loader2, MessageSquare, Send, X } from "lucide-react";
import type { GraphAssistantProposal } from "@/src/lib/intelligence/kg-studio-types";
import { Button } from "@/src/components/ui/button";
import { Input } from "@/src/components/ui/input";

type Props = {
  open: boolean;
  contextLabel?: string;
  canEdit: boolean;
  onClose: () => void;
  onAsk: (question: string) => Promise<{ answer: string; proposals: GraphAssistantProposal[] } | null>;
  onAcceptProposal: (proposal: GraphAssistantProposal) => void;
};

/**
 * Calm, optional slide-over drawer ("Ask about this graph").
 * Stays hidden until explicitly opened; never silently alters the graph.
 */
export function ExplorerAskDrawer({
  open,
  contextLabel,
  canEdit,
  onClose,
  onAsk,
  onAcceptProposal,
}: Props) {
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<string | null>(null);
  const [proposals, setProposals] = useState<GraphAssistantProposal[]>([]);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());

  if (!open) return null;

  const submit = async (text?: string) => {
    const q = (text ?? input).trim();
    if (!q) return;
    setBusy(true);
    if (!text) setInput("");
    const res = await onAsk(q);
    setBusy(false);
    if (res) {
      setAnswer(res.answer);
      setProposals(res.proposals);
      setDismissed(new Set());
    }
  };

  const quickPrompts = contextLabel
    ? [
        `Explain ${contextLabel}`,
        "Find missing relationships",
        "Find isolated entities",
        "Explain this database structure",
      ]
    : [
        "Explain this database structure",
        "Find missing relationships",
        "Find isolated entities",
        "Identify duplicate entities",
      ];

  const visibleProposals = proposals.filter((p) => !dismissed.has(p.id));

  return (
    <aside className="w-[340px] shrink-0 h-full bg-sidebar border-l border-border flex flex-col z-20 max-lg:absolute max-lg:inset-y-0 max-lg:right-0 max-lg:w-[min(340px,100vw)] max-lg:shadow-2xl">
      <div className="px-4 py-2.5 border-b border-border flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <MessageSquare className="w-4 h-4 text-primary shrink-0" />
          <div className="min-w-0">
            <p className="text-xs font-semibold text-foreground truncate">Ask about this graph</p>
            {contextLabel && (
              <p className="text-[10.5px] text-muted-foreground truncate">Context: {contextLabel}</p>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary"
          aria-label="Close assistant"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-3 text-xs">
        <div className="flex flex-wrap gap-1.5">
          {quickPrompts.map((chip) => (
            <button
              key={chip}
              type="button"
              disabled={busy}
              onClick={() => submit(chip)}
              className="px-2.5 py-1 rounded-full border border-border bg-card hover:bg-secondary text-[11px] text-foreground/85 transition-colors text-left"
            >
              {chip}
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
          className="flex gap-1.5"
        >
          <Input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask a question…"
            className="h-8 text-xs bg-background"
            disabled={busy}
          />
          <Button type="submit" size="sm" disabled={busy || !input.trim()} className="h-8 px-2.5">
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
          </Button>
        </form>

        {answer && (
          <div className="rounded-lg border border-border bg-card p-3 leading-relaxed whitespace-pre-line text-foreground/90">
            {answer}
          </div>
        )}

        {visibleProposals.length > 0 && (
          <div className="space-y-2 pt-1">
            <p className="text-[11px] font-medium text-muted-foreground">Suggested changes</p>
            {visibleProposals.map((p) => (
              <div
                key={p.id}
                className="rounded-lg border border-border bg-card p-3 space-y-1.5 text-[11.5px]"
              >
                <p className="font-semibold text-foreground">{p.title}</p>
                <p className="text-muted-foreground">
                  <span className="line-through mr-1">{p.current}</span> →{" "}
                  <span className="text-foreground">{p.proposed}</span>
                </p>
                <p className="text-[11px] text-muted-foreground">{p.reason}</p>
                {canEdit && (
                  <div className="flex gap-1.5 pt-1">
                    <Button
                      type="button"
                      size="sm"
                      className="flex-1 h-7 text-[11px]"
                      onClick={() => {
                        onAcceptProposal(p);
                        setDismissed((prev) => new Set(prev).add(p.id));
                      }}
                    >
                      Accept
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="flex-1 h-7 text-[11px]"
                      onClick={() => setDismissed((prev) => new Set(prev).add(p.id))}
                    >
                      Dismiss
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
}
