"use client";

import DashboardLayout from "../../../../components/dashboard/DashboardLayout";
import { ChatTab } from "../../../../components/dashboard/ChatTab";
import { useState, useEffect, use } from "react";
import { Loader2, Database, ChevronRight, Table2, Key, Link as LinkIcon } from "lucide-react";
import { InfoTip } from "../../../../components/ui/info-tip";
import { getConnectionMetadataAction } from "../../../../actions/db";
import { useNavLoadingHold } from "@/src/hooks/use-nav-loading-hold";

const ChatPage = ({ params }: { params: Promise<{ connectionId: string }> }) => {
  const { connectionId } = use(params);
  const [schema, setSchema] = useState<{
    tables: Array<{
      schema: string;
      name: string;
      rowCount: number | null;
      columns: Array<{
        name: string;
        dataType: string;
        isPrimaryKey: boolean;
        isForeignKey: boolean;
        references: { schema: string; table: string; column: string } | null;
      }>;
    }>;
  } | null>(null);
  const [schemaLoading, setSchemaLoading] = useState(false);
  const [expandedTable, setExpandedTable] = useState<string | null>(null);
  const [panelOpen, setPanelOpen] = useState(true);

  useNavLoadingHold(schemaLoading);

  useEffect(() => {
    const loadSchema = async () => {
      setSchemaLoading(true);
      try {
        const result = await getConnectionMetadataAction(connectionId);
        if (result.success && result.data?.snapshot) {
          setSchema({ tables: result.data.snapshot.tables });
        }
      } finally {
        setSchemaLoading(false);
      }
    };
    loadSchema();
    localStorage.setItem("last_connection_id", connectionId);
  }, [connectionId]);

  return (
    <DashboardLayout>
      <div className="flex flex-col lg:flex-row gap-4 min-h-[calc(100vh-8rem)]">
        {/* Left: Metadata-Only Schema Inspector */}
        <div data-tour="chat-schema-panel" className={`transition-all duration-300 shrink-0 ${panelOpen ? "lg:w-72" : "lg:w-10"}`}>
          <div className="flex flex-col h-full">
            <div className="flex items-center justify-between mb-3">
              <button
                onClick={() => setPanelOpen(!panelOpen)}
                className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-muted-foreground hover:text-foreground transition-colors"
              >
                <Database className="w-4 h-4 shrink-0" />
                {panelOpen && <span>Schema Metadata</span>}
                <ChevronRight
                  className={`w-3 h-3 shrink-0 transition-transform ${panelOpen ? "rotate-180" : ""}`}
                />
              </button>
              {panelOpen && (
                <InfoTip label="Expand tables to inspect columns, keys, and references. Use 'Add Table Context' in chat to pin tables to your prompt." />
              )}
            </div>

            {panelOpen && (
              <div className="flex-1 overflow-y-auto max-h-[640px] rounded-xl border border-border bg-card/50 p-3 space-y-1">
                {schemaLoading ? (
                  <div className="flex items-center gap-2 text-muted-foreground py-8 justify-center">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span className="text-xs">Loading metadata…</span>
                  </div>
                ) : schema && schema.tables.length > 0 ? (
                  <>
                    <p className="text-[10px] uppercase font-bold text-muted-foreground tracking-widest mb-2">
                      {schema.tables.length} tables / views
                    </p>
                    {schema.tables.map((t) => {
                      const tKey = `${t.schema}.${t.name}`;
                      const isExpanded = expandedTable === tKey;
                      const pks = t.columns.filter((c) => c.isPrimaryKey);
                      const fks = t.columns.filter((c) => c.isForeignKey && c.references);

                      return (
                        <div key={tKey}>
                          <button
                            type="button"
                            onClick={() => setExpandedTable(isExpanded ? null : tKey)}
                            className="w-full flex items-center justify-between px-2 py-1.5 rounded-lg hover:bg-muted/50 transition-colors text-left"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <Table2 className="w-3 h-3 text-primary shrink-0" />
                              <span className="text-xs font-mono font-medium truncate">{tKey}</span>
                            </div>
                            <span className="text-[10px] text-muted-foreground shrink-0 ml-1">
                              {t.rowCount != null ? t.rowCount.toLocaleString() : "—"}
                            </span>
                          </button>

                          {isExpanded && (
                            <div className="ml-4 mb-1 space-y-0.5 border-l border-border pl-2">
                              {pks.length > 0 && (
                                <div className="flex items-center gap-1 text-[10px] text-amber-500 font-mono">
                                  <Key className="w-2.5 h-2.5" />
                                  PK: {pks.map((p) => p.name).join(", ")}
                                </div>
                              )}
                              {fks.map((fk, i) => (
                                <div
                                  key={i}
                                  className="flex items-center gap-1 text-[10px] text-blue-400 font-mono truncate"
                                >
                                  <LinkIcon className="w-2.5 h-2.5 shrink-0" />
                                  {fk.name} → {fk.references?.table}
                                </div>
                              ))}
                              {t.columns.map((col) => (
                                <div
                                  key={col.name}
                                  className="text-[10px] text-muted-foreground font-mono truncate pl-1"
                                >
                                  {col.name}
                                  <span className="text-muted-foreground/50 ml-1">
                                    ({col.dataType})
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </>
                ) : (
                  <p className="text-xs text-muted-foreground text-center py-8">
                    Could not load schema metadata.
                  </p>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right: Streaming Zero-Row Privacy Chatting Agent */}
        <div data-tour="chat-workspace" className="flex-1 min-w-0">
          <ChatTab
            connectionId={connectionId}
            availableTables={schema?.tables.map((t) => `${t.schema}.${t.name}`)}
          />
        </div>
      </div>
    </DashboardLayout>
  );
};

export default ChatPage;
