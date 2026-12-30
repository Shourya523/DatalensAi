"use client";

import React, { useEffect, useRef, useState } from "react";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import Link from "next/link";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  DatabaseZap,
  ExternalLink,
  Loader2,
  Paperclip,
  Play,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Table2,
  Trash2,
  User,
  Wrench,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/src/components/ui/button";
import { Input } from "@/src/components/ui/input";
import { Badge } from "@/src/components/ui/badge";
import { Popover, PopoverContent, PopoverTrigger } from "@/src/components/ui/popover";
import { checkEmbeddingStatus, embedDocumentationData } from "@/src/actions/chat";
import { getConnectionMetadataAction } from "@/src/actions/db";
import { executeInlineChatSqlAction } from "@/src/actions/dashboardAgent";
import { useNavLoadingHold } from "@/src/hooks/use-nav-loading-hold";
import { ActionTooltip, InfoTip } from "@/src/components/ui/info-tip";

const STARTER_PROMPTS = [
  "Explain the overall database architecture and main tables.",
  "Which tables have no primary key or unindexed foreign keys?",
  "How are the core tables connected by foreign keys?",
  "Write a safe read-only SQL query summarizing recent activity.",
];

function formatToolName(raw: string): string {
  return raw
    .replace(/^tool-/, "")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function ToolActivityBadge({
  toolName,
  state,
  output,
}: {
  toolName: string;
  state: string;
  output?: unknown;
}) {
  const [expanded, setExpanded] = useState(false);
  const isDone = state === "output-available";
  const isError = state === "output-error";

  return (
    <div className="my-1.5 rounded-lg border border-border/70 bg-background/70 text-[11px] overflow-hidden">
      <button
        type="button"
        onClick={() => isDone && setExpanded((prev) => !prev)}
        className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 hover:bg-muted/40 transition-colors"
      >
        <div className="flex items-center gap-1.5 min-w-0">
          {isDone ? (
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
          ) : isError ? (
            <Wrench className="w-3.5 h-3.5 text-destructive shrink-0" />
          ) : (
            <Loader2 className="w-3.5 h-3.5 text-primary animate-spin shrink-0" />
          )}
          <span className="font-mono font-medium truncate">{formatToolName(toolName)}</span>
        </div>
        <div className="flex items-center gap-1 text-muted-foreground shrink-0">
          <span>{isDone ? "metadata read" : isError ? "error" : "running..."}</span>
          {isDone && (expanded ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />)}
        </div>
      </button>
      {expanded && output !== undefined && (
        <pre className="p-2.5 border-t border-border/50 text-[10px] font-mono overflow-x-auto max-h-48 text-muted-foreground bg-muted/20">
          {JSON.stringify(output, null, 2)}
        </pre>
      )}
    </div>
  );
}

/**
 * Replaces raw inline LaTeX arrows/operators emitted by LLMs (e.g. `$\rightarrow$`)
 * with crisp Unicode characters so chat messages never show literal dollar-backslash markup.
 */
function normalizeMarkdownForChat(raw: string): string {
  return raw
    .replace(/\$\s*\\rightarrow\s*\$/g, "→")
    .replace(/\$\s*\\to\s*\$/g, "→")
    .replace(/\$\s*\\leftarrow\s*\$/g, "←")
    .replace(/\$\s*\\leftrightarrow\s*\$/g, "↔")
    .replace(/\$\s*\\Rightarrow\s*\$/g, "⇒")
    .replace(/\$\s*\\Leftarrow\s*\$/g, "⇐")
    .replace(/\$\s*\\Leftrightarrow\s*\$/g, "⇔")
    .replace(/\$\s*\\ge(?:q)?\s*\$/g, "≥")
    .replace(/\$\s*\\le(?:q)?\s*\$/g, "≤")
    .replace(/\$\s*\\neq\s*\$/g, "≠")
    .replace(/\$\s*\\times\s*\$/g, "×")
    .replace(/\\rightarrow/g, "→")
    .replace(/\\leftarrow/g, "←")
    .replace(/\\leftrightarrow/g, "↔");
}

function CodeBlock({
  className,
  children,
  connectionId,
  isStreaming,
}: {
  className?: string;
  children?: React.ReactNode;
  connectionId: string;
  isStreaming?: boolean;
}) {
  const code = String(children ?? "").replace(/\n$/, "");
  const isFencedBlock = Boolean(className) || code.includes("\n");
  const isSql = isFencedBlock && (/language-sql/i.test(className ?? "") || /^\s*(SELECT|WITH)\b/i.test(code));
  const canAutoRun = isSql && /^\s*(SELECT|WITH)\b/i.test(code);

  const [execState, setExecState] = useState<{
    loading: boolean;
    ran: boolean;
    rows: Record<string, unknown>[];
    durationMs?: number;
    error?: string;
    offlineOnly?: boolean;
  }>({ loading: false, ran: false, rows: [] });
  const [showTable, setShowTable] = useState(true);
  const autoRanRef = useRef<string | null>(null);

  const runQuery = async (sqlToRun: string) => {
    setExecState((prev) => ({ ...prev, loading: true, error: undefined }));
    try {
      const res = await executeInlineChatSqlAction(connectionId, sqlToRun);
      setExecState({
        loading: false,
        ran: true,
        rows: res.rows ?? [],
        durationMs: res.durationMs,
        error: res.success ? undefined : res.error,
        offlineOnly: res.offlineOnly,
      });
      setShowTable(true);
    } catch (err: unknown) {
      setExecState({
        loading: false,
        ran: true,
        rows: [],
        error: err instanceof Error ? err.message : "Query execution failed.",
      });
    }
  };

  // Automatically execute read-only SQL directly DB -> browser once streaming finishes
  useEffect(() => {
    if (!canAutoRun || isStreaming) return;
    const trimmed = code.trim();
    if (!trimmed || autoRanRef.current === trimmed) return;
    autoRanRef.current = trimmed;
    runQuery(trimmed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canAutoRun, isStreaming, code, connectionId]);

  const handleCopy = () => {
    navigator.clipboard?.writeText(code);
    toast.success("Copied to clipboard");
  };

  if (!className) {
    return (
      <code className="px-1.5 py-[1px] rounded-md bg-secondary/80 border border-border/60 font-mono text-[12px] text-foreground/95 break-words">
        {children}
      </code>
    );
  }

  const cols = execState.rows.length > 0 ? Object.keys(execState.rows[0]) : [];

  return (
    <div className="my-3 rounded-xl border border-border/80 overflow-hidden bg-zinc-950 text-zinc-100">
      <div className="flex items-center justify-between gap-2 px-3 py-1.5 bg-zinc-900 border-b border-zinc-800 text-[10px] text-zinc-400">
        <span className="font-mono uppercase">{isSql ? "SQL (Read-Only)" : className.replace("language-", "")}</span>
        <div className="flex items-center gap-2.5">
          {canAutoRun && (
            <ActionTooltip label="Execute read-only SQL directly from DB to your browser (zero rows sent to AI)">
              <button
                type="button"
                disabled={execState.loading}
                onClick={() => runQuery(code.trim())}
                className="flex items-center gap-1 text-emerald-400 hover:text-emerald-300 disabled:opacity-50 transition-colors font-medium"
              >
                {execState.loading ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Play className="w-3 h-3" />
                )}
                {execState.ran ? "Re-run" : "Run"}
              </button>
            </ActionTooltip>
          )}
          <ActionTooltip label="Copy this code snippet to your clipboard">
            <button
              type="button"
              onClick={handleCopy}
              className="flex items-center gap-1 hover:text-white transition-colors"
            >
              <Copy className="w-3 h-3" /> Copy
            </button>
          </ActionTooltip>
          {isSql && (
            <ActionTooltip label="Open SQL Studio to inspect, edit, and chart results">
              <Link
                href={`/dashboard/visual-studio/${encodeURIComponent(connectionId)}`}
                className="flex items-center gap-1 text-zinc-300 hover:text-white transition-colors"
              >
                <ExternalLink className="w-3 h-3" /> Studio
              </Link>
            </ActionTooltip>
          )}
        </div>
      </div>
      <pre className="p-3 overflow-x-auto text-xs font-mono leading-relaxed">
        <code>{code}</code>
      </pre>

      {/* Live Inline Query Result Panel (DB -> Browser directly, ZERO rows sent to AI) */}
      {canAutoRun && (execState.loading || execState.ran) && (
        <div className="border-t border-zinc-800 bg-zinc-900/60">
          <div className="flex items-center justify-between gap-2 px-3 py-1.5 text-[10px]">
            <div className="flex items-center gap-2 min-w-0">
              {execState.loading ? (
                <span className="inline-flex items-center gap-1.5 text-zinc-400">
                  <Loader2 className="w-3 h-3 animate-spin text-emerald-400" />
                  Running query directly against database…
                </span>
              ) : execState.error ? (
                <span className="text-amber-400 truncate">
                  {execState.offlineOnly ? "Offline schema · " : "Query error: "}
                  {execState.error}
                </span>
              ) : (
                <>
                  <span className="inline-flex items-center gap-1 text-emerald-400 font-medium">
                    <ShieldCheck className="w-3 h-3" />
                    Direct Result
                  </span>
                  <span className="text-zinc-400 tabular-nums">
                    {execState.rows.length} row{execState.rows.length !== 1 ? "s" : ""}
                    {execState.durationMs !== undefined ? ` · ${execState.durationMs}ms` : ""}
                  </span>
                  <span className="hidden sm:inline text-zinc-500">
                    (never sent to AI)
                  </span>
                </>
              )}
            </div>
            {!execState.loading && !execState.error && execState.rows.length > 0 && (
              <button
                type="button"
                onClick={() => setShowTable((v) => !v)}
                className="text-zinc-400 hover:text-zinc-200 transition-colors shrink-0"
              >
                {showTable ? "Hide" : "Show"}
              </button>
            )}
          </div>

          {!execState.loading && !execState.error && showTable && execState.rows.length > 0 && (
            <div className="overflow-x-auto max-h-64 border-t border-zinc-800/80 bg-zinc-950/90">
              <table className="w-full text-left border-collapse text-[11.5px] font-mono">
                <thead className="sticky top-0 bg-zinc-900 border-b border-zinc-800">
                  <tr>
                    {cols.map((col) => (
                      <th
                        key={col}
                        className="px-3 py-2 text-[10px] font-semibold uppercase tracking-wider text-zinc-400 whitespace-nowrap"
                      >
                        {col}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/60">
                  {execState.rows.map((row, rIdx) => (
                    <tr key={rIdx} className="hover:bg-zinc-900/50 transition-colors">
                      {cols.map((col) => {
                        const val = row[col];
                        const display =
                          val === null || val === undefined
                            ? "NULL"
                            : typeof val === "object"
                              ? JSON.stringify(val)
                              : String(val);
                        return (
                          <td
                            key={col}
                            className={`px-3 py-1.5 whitespace-nowrap max-w-[260px] truncate tabular-nums ${
                              val === null || val === undefined ? "text-zinc-500 italic" : "text-zinc-100"
                            }`}
                            title={display}
                          >
                            {display}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {!execState.loading && !execState.error && execState.rows.length === 0 && (
            <p className="px-3 pb-2.5 text-[11px] text-zinc-400">
              Query succeeded and returned 0 rows.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export function ChatTab({
  connectionId,
  contextTables: controlledContextTables,
  onContextTablesChange,
  availableTables: providedAvailableTables,
}: {
  connectionId: string;
  contextTables?: string[];
  onContextTablesChange?: (tables: string[]) => void;
  availableTables?: string[];
}) {
  const STORAGE_KEY = `datalens_chat_agent_v2_${connectionId}`;
  const [input, setInput] = useState("");
  const [hasLoadedHistory, setHasLoadedHistory] = useState(false);
  const [internalContextTables, setInternalContextTables] = useState<string[]>([]);
  const [fetchedTables, setFetchedTables] = useState<string[]>([]);
  const [contextPickerOpen, setContextPickerOpen] = useState(false);
  const [contextSearch, setContextSearch] = useState("");
  const [indexStatus, setIndexStatus] = useState<{
    embedded: boolean;
    total: number;
    embeddedCount: number;
  }>({ embedded: false, total: 0, embeddedCount: 0 });
  const [isSyncingIndex, setIsSyncingIndex] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  const activeContextTables = controlledContextTables ?? internalContextTables;
  const setActiveContextTables = (next: string[]) => {
    if (onContextTablesChange) {
      onContextTablesChange(next);
    } else {
      setInternalContextTables(next);
    }
  };
  const toggleContextTable = (tbl: string) => {
    const next = activeContextTables.includes(tbl)
      ? activeContextTables.filter((t) => t !== tbl)
      : [...activeContextTables, tbl];
    setActiveContextTables(next);
  };

  const allAvailableTables = providedAvailableTables && providedAvailableTables.length > 0
    ? providedAvailableTables
    : fetchedTables;

  useEffect(() => {
    if (providedAvailableTables && providedAvailableTables.length > 0) return;
    getConnectionMetadataAction(connectionId).then((res) => {
      if (res.success && res.data?.snapshot) {
        setFetchedTables(res.data.snapshot.tables.map((t) => `${t.schema}.${t.name}`));
      }
    });
  }, [connectionId, providedAvailableTables]);

  const { messages, sendMessage, status, setMessages, stop } = useChat({
    transport: new DefaultChatTransport({
      api: "/api/chat-agent",
      body: { connectionId },
    }),
    onError: (err) => {
      toast.error(err.message || "Chat agent encountered an error.");
    },
  });

  const isBusy = status === "submitted" || status === "streaming";
  useNavLoadingHold(isSyncingIndex);

  // Check vector index status
  const refreshIndexStatus = async () => {
    const res = await checkEmbeddingStatus(connectionId);
    setIndexStatus(res);
  };

  useEffect(() => {
    refreshIndexStatus();
  }, [connectionId]);

  // Load persisted history per connection
  useEffect(() => {
    setHasLoadedHistory(false);
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          setMessages(parsed as UIMessage[]);
        }
      } else {
        setMessages([]);
      }
    } catch {
      setMessages([]);
    }
    setHasLoadedHistory(true);
  }, [STORAGE_KEY, setMessages]);

  // Persist chat history
  useEffect(() => {
    if (!hasLoadedHistory) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(messages.slice(-40)));
    } catch {
      // Ignore storage quota errors
    }
  }, [messages, hasLoadedHistory, STORAGE_KEY]);

  // Auto-scroll to latest message
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, isBusy]);

  const handleSend = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim();
    if (!text || isBusy) return;
    setInput("");
    await sendMessage(
      { text },
      {
        body: {
          connectionId,
          contextTables: activeContextTables,
        },
      }
    );
  };

  const handleSyncIndex = async () => {
    setIsSyncingIndex(true);
    try {
      const res = await embedDocumentationData(connectionId);
      if (res.success) {
        toast.success(res.message || "Knowledge index synced.");
        await refreshIndexStatus();
      } else {
        toast.error(res.error || "Failed to sync knowledge index.");
      }
    } finally {
      setIsSyncingIndex(false);
    }
  };

  const handleClear = () => {
    setMessages([]);
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
    toast.success("Chat history cleared.");
  };

  return (
    <div className="flex flex-col h-[680px] rounded-2xl border border-border bg-card shadow-sm overflow-hidden">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-border bg-muted/30">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-lg bg-primary/10 border border-primary/20">
            <Bot className="w-4 h-4 text-primary" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-bold tracking-tight">DataLens Chat Agent</h3>
              <Badge className="bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 text-[10px] font-semibold">
                <ShieldCheck className="w-3 h-3 mr-1" /> Zero-Row Privacy
              </Badge>
              <InfoTip
                side="bottom"
                label="This agent only calls metadata tools (tables, columns, keys, indexes, quality rules). Raw row data is never sent to the AI."
              />
            </div>
            <p className="text-[11px] text-muted-foreground">
              Hybrid RAG + Schema Tools + SQL Validator — never sees raw row values
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <ActionTooltip
            side="bottom"
            label="Embed schemas, tables, columns, relationships, glossary, and quality findings into Postgres pgvector for Hybrid RAG search"
          >
            <Button
              size="sm"
              variant="outline"
              onClick={handleSyncIndex}
              disabled={isSyncingIndex}
              className="h-7 text-[11px] gap-1.5"
            >
              {isSyncingIndex ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : indexStatus.embedded ? (
                <RefreshCw className="w-3 h-3 text-emerald-500" />
              ) : (
                <DatabaseZap className="w-3 h-3" />
              )}
              {indexStatus.embedded
                ? `Indexed (${indexStatus.embeddedCount}/${indexStatus.total})`
                : "Index Knowledge"}
            </Button>
          </ActionTooltip>
          {messages.length > 0 && (
            <ActionTooltip side="bottom" label="Clear conversation history for this database">
              <Button
                size="sm"
                variant="ghost"
                onClick={handleClear}
                className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive"
                aria-label="Clear chat history"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </Button>
            </ActionTooltip>
          )}
        </div>
      </div>

      {/* Messages */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-4 py-8">
            <div className="w-12 h-12 rounded-2xl bg-primary/10 border border-primary/20 flex items-center justify-center mb-4">
              <Sparkles className="w-6 h-6 text-primary" />
            </div>
            <h4 className="text-base font-bold mb-1">Ask anything about your database</h4>
            <p className="text-xs text-muted-foreground max-w-md mb-6">
              I can explore schemas, explain tables and columns with provenance, trace FK join paths, run deterministic quality audits, and validate read-only SQL — all without seeing a single raw row.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 w-full max-w-xl">
              {STARTER_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => handleSend(prompt)}
                  className="text-left text-xs p-3 rounded-xl border border-border bg-muted/20 hover:bg-primary/5 hover:border-primary/30 transition-all"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            const isUser = msg.role === "user";
            return (
              <div
                key={msg.id}
                className={`flex gap-3 ${isUser ? "justify-end" : "justify-start"}`}
              >
                {!isUser && (
                  <div className="w-7 h-7 rounded-full bg-primary/10 border border-primary/20 flex items-center justify-center shrink-0 mt-0.5">
                    <Bot className="w-3.5 h-3.5 text-primary" />
                  </div>
                )}

                <div
                  className={`rounded-2xl text-[13.5px] leading-relaxed ${
                    isUser
                      ? "max-w-[80%] bg-primary text-primary-foreground rounded-tr-sm px-4 py-2.5"
                      : "max-w-[94%] w-full bg-card/90 border border-border/70 text-foreground rounded-tl-sm px-5 py-4 shadow-sm"
                  }`}
                >
                  {msg.parts?.map((part, idx) => {
                    if (part.type === "text") {
                      if (!part.text) return null;
                      return isUser ? (
                        <p key={idx} className="whitespace-pre-wrap">
                          {part.text}
                        </p>
                      ) : (
                        <div key={idx} className="space-y-3 min-w-0">
                          <ReactMarkdown
                            remarkPlugins={[remarkGfm]}
                            components={{
                              h1: ({ children }) => (
                                <h1 className="text-base font-semibold tracking-tight text-foreground mt-4 first:mt-0 pb-1.5 border-b border-border/60">
                                  {children}
                                </h1>
                              ),
                              h2: ({ children }) => (
                                <h2 className="text-[15px] font-semibold tracking-tight text-foreground mt-4 first:mt-0 pb-1 border-b border-border/50">
                                  {children}
                                </h2>
                              ),
                              h3: ({ children }) => (
                                <h3 className="text-[13.5px] font-semibold text-foreground mt-3.5 first:mt-0">
                                  {children}
                                </h3>
                              ),
                              h4: ({ children }) => (
                                <h4 className="text-[13px] font-semibold text-foreground/90 mt-3 first:mt-0">
                                  {children}
                                </h4>
                              ),
                              p: ({ children }) => (
                                <p className="text-[13.5px] leading-[1.65] text-foreground/90 my-1.5 first:mt-0 last:mb-0">
                                  {children}
                                </p>
                              ),
                              ul: ({ children }) => (
                                <ul className="list-disc pl-5 space-y-1.5 my-2 text-[13.5px] leading-[1.6] text-foreground/90 marker:text-muted-foreground">
                                  {children}
                                </ul>
                              ),
                              ol: ({ children }) => (
                                <ol className="list-decimal pl-5 space-y-2.5 my-2.5 text-[13.5px] leading-[1.6] text-foreground/90 marker:text-muted-foreground marker:font-medium">
                                  {children}
                                </ol>
                              ),
                              li: ({ children }) => (
                                <li className="pl-0.5 space-y-1">{children}</li>
                              ),
                              strong: ({ children }) => (
                                <strong className="font-semibold text-foreground">{children}</strong>
                              ),
                              blockquote: ({ children }) => (
                                <blockquote className="border-l-2 border-primary/50 pl-3.5 py-1 my-2.5 bg-muted/30 rounded-r-lg text-muted-foreground italic text-[13px]">
                                  {children}
                                </blockquote>
                              ),
                              hr: () => (
                                <hr className="border-border/60 my-4" />
                              ),
                              a: ({ href, children }) => (
                                <a
                                  href={href}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="text-primary underline underline-offset-2 hover:opacity-80"
                                >
                                  {children}
                                </a>
                              ),
                              table: ({ children }) => (
                                <div className="my-3 w-full overflow-x-auto rounded-xl border border-border/70 bg-background/60">
                                  <table className="w-full text-left border-collapse text-xs">
                                    {children}
                                  </table>
                                </div>
                              ),
                              thead: ({ children }) => (
                                <thead className="bg-muted/70 border-b border-border/70">
                                  {children}
                                </thead>
                              ),
                              tbody: ({ children }) => (
                                <tbody className="divide-y divide-border/50">
                                  {children}
                                </tbody>
                              ),
                              tr: ({ children }) => (
                                <tr className="hover:bg-muted/30 transition-colors">
                                  {children}
                                </tr>
                              ),
                              th: ({ children }) => (
                                <th className="px-3.5 py-2.5 font-semibold text-foreground whitespace-nowrap text-[11px] uppercase tracking-wider">
                                  {children}
                                </th>
                              ),
                              td: ({ children }) => (
                                <td className="px-3.5 py-2.5 text-foreground/90 align-top whitespace-nowrap">
                                  {children}
                                </td>
                              ),
                              code: ({ className, children }) => (
                                <CodeBlock
                                  className={className}
                                  connectionId={connectionId}
                                  isStreaming={isBusy && msg.id === messages[messages.length - 1]?.id}
                                >
                                  {children}
                                </CodeBlock>
                              ),
                            }}
                          >
                            {normalizeMarkdownForChat(part.text)}
                          </ReactMarkdown>
                        </div>
                      );
                    }

                    // Render AI SDK v6 tool call parts (static `tool-*` or `dynamic-tool`)
                    if (part.type === "dynamic-tool" || part.type.startsWith("tool-")) {
                      const toolPart = part as {
                        type: string;
                        toolName?: string;
                        state: string;
                        output?: unknown;
                      };
                      const label = toolPart.toolName ?? toolPart.type;
                      return (
                        <ToolActivityBadge
                          key={idx}
                          toolName={label}
                          state={toolPart.state}
                          output={toolPart.output}
                        />
                      );
                    }

                    return null;
                  })}
                </div>

                {isUser && (
                  <div className="w-7 h-7 rounded-full bg-secondary border border-border flex items-center justify-center shrink-0 mt-0.5">
                    <User className="w-3.5 h-3.5 text-muted-foreground" />
                  </div>
                )}
              </div>
            );
          })
        )}

        {isBusy && messages[messages.length - 1]?.role === "user" && (
          <div className="flex gap-3 items-center text-xs text-muted-foreground">
            <div className="w-7 h-7 rounded-full bg-primary/10 border border-primary/20 flex items-center justify-center shrink-0">
              <Loader2 className="w-3.5 h-3.5 text-primary animate-spin" />
            </div>
            <span className="italic animate-pulse">Inspecting metadata...</span>
          </div>
        )}
      </div>

      {/* Context Bar + Input */}
      <div className="border-t border-border bg-muted/20">
        <div className="flex flex-wrap items-center gap-1.5 px-3 pt-2.5 pb-1">
          <Popover open={contextPickerOpen} onOpenChange={setContextPickerOpen}>
            <PopoverTrigger asChild>
              <button
                type="button"
                className="inline-flex items-center gap-1.5 h-6 px-2.5 rounded-full border border-border/80 bg-background hover:border-primary/40 hover:text-primary text-[11px] font-medium text-muted-foreground transition-colors"
              >
                <Paperclip className="w-3 h-3" />
                Add Table Context
                {activeContextTables.length > 0 && (
                  <span className="px-1.5 py-0 rounded-full bg-primary/15 text-primary text-[10px] tabular-nums">
                    {activeContextTables.length}
                  </span>
                )}
              </button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-72 p-2.5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-foreground">
                  Pin Tables as Context
                </span>
                {activeContextTables.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setActiveContextTables([])}
                    className="text-[10px] text-muted-foreground hover:text-foreground"
                  >
                    Clear all
                  </button>
                )}
              </div>
              <div className="relative">
                <Search className="w-3 h-3 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={contextSearch}
                  onChange={(e) => setContextSearch(e.target.value)}
                  placeholder="Filter tables…"
                  className="w-full h-7 pl-7 pr-2 rounded-md border border-border bg-background text-xs focus:outline-none focus:ring-1 focus:ring-ring"
                />
              </div>
              <div className="max-h-52 overflow-y-auto space-y-0.5">
                {allAvailableTables
                  .filter((t) =>
                    t.toLowerCase().includes(contextSearch.trim().toLowerCase())
                  )
                  .map((tbl) => {
                    const checked = activeContextTables.includes(tbl);
                    return (
                      <button
                        key={tbl}
                        type="button"
                        onClick={() => toggleContextTable(tbl)}
                        className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-md text-xs font-mono transition-colors ${
                          checked
                            ? "bg-primary/10 text-primary font-medium"
                            : "hover:bg-muted/60 text-foreground/85"
                        }`}
                      >
                        <span className="flex items-center gap-1.5 truncate">
                          <Table2 className="w-3 h-3 shrink-0 opacity-70" />
                          <span className="truncate">{tbl}</span>
                        </span>
                        {checked ? (
                          <Check className="w-3.5 h-3.5 text-primary shrink-0" />
                        ) : (
                          <Plus className="w-3.5 h-3.5 text-muted-foreground/60 shrink-0" />
                        )}
                      </button>
                    );
                  })}
                {allAvailableTables.length === 0 && (
                  <p className="text-[11px] text-muted-foreground text-center py-4">
                    No tables found.
                  </p>
                )}
              </div>
            </PopoverContent>
          </Popover>

          {activeContextTables.map((tbl) => (
            <span
              key={tbl}
              className="inline-flex items-center gap-1 h-6 pl-2 pr-1.5 rounded-full bg-primary/10 border border-primary/25 text-primary text-[11px] font-mono"
            >
              <Table2 className="w-2.5 h-2.5 shrink-0" />
              <span className="max-w-[160px] truncate">{tbl}</span>
              <button
                type="button"
                onClick={() => toggleContextTable(tbl)}
                className="p-0.5 rounded-full hover:bg-primary/20 transition-colors"
                aria-label={`Remove ${tbl} from context`}
              >
                <X className="w-2.5 h-2.5" />
              </button>
            </span>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSend();
          }}
          className="flex items-center gap-2 p-3 pt-2"
        >
          <Input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={isBusy}
            placeholder={
              activeContextTables.length > 0
                ? `Ask about ${activeContextTables.slice(0, 2).join(", ")}${activeContextTables.length > 2 ? ` +${activeContextTables.length - 2} more` : ""}…`
                : "Ask about tables, relationships, data quality, or request validated SQL..."
            }
            className="h-10 text-sm bg-background"
          />
          {isBusy ? (
            <ActionTooltip label="Stop generating the current response">
              <Button type="button" variant="outline" onClick={() => stop()} className="h-10 px-4 text-xs">
                Stop
              </Button>
            </ActionTooltip>
          ) : (
            <ActionTooltip label="Send message to the schema chat agent">
              <Button
                type="submit"
                disabled={!input.trim()}
                size="icon"
                className="h-10 w-10 shrink-0"
                aria-label="Send message"
              >
                <Send className="w-4 h-4" />
              </Button>
            </ActionTooltip>
          )}
        </form>
      </div>
    </div>
  );
}
