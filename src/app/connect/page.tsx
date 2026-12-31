"use client";

import { useEffect, useMemo, useState } from "react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Card } from "../../components/ui/card";
import { Badge } from "../../components/ui/badge";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cloud,
  Copy,
  Database,
  Eye,
  EyeOff,
  FileCode2,
  FileSpreadsheet,
  FolderOpen,
  KeyRound,
  Download,
  Laptop,
  Link2,
  Loader2,
  Lock,
  Network,
  RefreshCw,
  RotateCcw,
  Search,
  Server,
  ShieldCheck,
  Terminal,
  Trash2,
  Upload,
  User,
} from "lucide-react";
import { SiPostgresql, SiMysql, SiSnowflake } from "react-icons/si";
import { useRouter } from "next/navigation";
import { authClient } from "@/src/components/landing/auth";
import {
  checkExistingConnectionAction,
  connectAndInitializeDatabase,
  type ExistingConnectionSummary,
  type OnboardingStepStatus,
} from "@/src/actions/onboarding";
import type { UnderstandingSessionDTO } from "@/src/lib/intelligence/understanding-types";
import { AiUnderstandingPanel } from "@/src/components/connect/AiUnderstandingPanel";
import {
  OnboardingProgressCard,
  type OnboardingProgressState,
} from "@/src/components/connect/OnboardingProgressCard";
import { getUserConnections } from "@/src/actions/db";
import {
  importSpreadsheetAction,
  type SpreadsheetFilePayload,
} from "@/src/actions/excelImport";
import { joinConnectionBySecretAction } from "@/src/actions/rbac";
import {
  inferSpreadsheetSchema,
  parseSpreadsheetFile,
  type ParsedSheet,
} from "@/src/lib/connectors/excel-csv";
import type { SafeConnectionDTO } from "@/src/lib/security/connections";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/src/components/ui/dialog";
import { useOnboarding } from "@/src/components/onboarding/OnboardingProvider";
import {
  buildDatabaseUri,
  buildRedactedPreview,
  getDefaultPort,
  parseDatabaseUri,
  type SqlFormProvider,
  type SslModeOption,
} from "@/src/lib/security/uri-builder";
import { ActionTooltip, InfoTip } from "@/src/components/ui/info-tip";

type InputMode = "credentials" | "uri" | "bridge" | "schema" | "spreadsheet";

function detectEnvironmentClient(uriOrHost: string): "local" | "cloud" | null {
  const trimmed = uriOrHost.trim();
  if (!trimmed) return null;
  if (
    /localhost|127\.0\.0\.1|host\.docker\.internal|192\.168\.|10\.\d+\.|172\.(1[6-9]|2\d|3[0-1])\.|\.local\b/i.test(
      trimmed
    )
  ) {
    return "local";
  }
  return "cloud";
}

export default function ConnectPage() {
  const router = useRouter();
  const { data: session } = authClient.useSession();
  const { openLearningCenter } = useOnboarding();

  const [connectActionMode, setConnectActionMode] = useState<"create" | "join">("create");
  const [joinSecretInput, setJoinSecretInput] = useState("");
  const [isJoining, setIsJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [joinSuccess, setJoinSuccess] = useState<{
    connectionId: string;
    connectionName: string;
    roleName: string | null;
    redirectPath: string;
  } | null>(null);

  const [selectedDB, setSelectedDB] = useState<SqlFormProvider>("postgresql");
  const [inputMode, setInputMode] = useState<InputMode>("credentials");
  const [connName, setConnName] = useState("");
  const [scanProgress, setScanProgress] = useState<OnboardingProgressState | null>(null);

  // Structured credentials fields (Host, Port, Database, Username, Password, SSL Mode)
  const [host, setHost] = useState("");
  const [port, setPort] = useState("5432");
  const [database, setDatabase] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [sslMode, setSslMode] = useState<SslModeOption>("auto");
  const [warehouse, setWarehouse] = useState("");
  const [sfSchema, setSfSchema] = useState("PUBLIC");

  // Advanced local & auth credential fields
  const [showAdvancedAuth, setShowAdvancedAuth] = useState(false);
  const [sfRole, setSfRole] = useState("");
  const [socketPath, setSocketPath] = useState("");
  const [charset, setCharset] = useState("");
  const [connectTimeoutSec, setConnectTimeoutSec] = useState("");
  const [allowPublicKeyRetrieval, setAllowPublicKeyRetrieval] = useState(false);
  const [extraParams, setExtraParams] = useState("");

  // Direct URI field
  const [connString, setConnString] = useState("");

  // Offline / Zero-Tunnel SQL Schema Upload field
  const [schemaSql, setSchemaSql] = useState("");
  const [schemaFileName, setSchemaFileName] = useState<string | null>(null);
  const [isDeployedHost, setIsDeployedHost] = useState(false);

  // Excel / CSV Auto-Import Connector state (supports multi-file / folder upload + 10-15+ Bulk Table Manager + Hosted Workspace)
  const [spreadsheetFiles, setSpreadsheetFiles] = useState<SpreadsheetFilePayload[]>([]);
  const [parsedSheets, setParsedSheets] = useState<ParsedSheet[]>([]);
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);
  const [selectedSheetKeys, setSelectedSheetKeys] = useState<string[]>([]);
  const [tableNameOverrides, setTableNameOverrides] = useState<Record<string, string>>({});
  const [tableFilterQuery, setTableFilterQuery] = useState("");
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [sheetTargetMode, setSheetTargetMode] = useState<
    "hosted_workspace" | "existing_db" | "schema_only"
  >("hosted_workspace");
  const [sheetTargetConnId, setSheetTargetConnId] = useState<string>("");
  const [sheetCustomUri, setSheetCustomUri] = useState<string>("");
  const [savedConnections, setSavedConnections] = useState<SafeConnectionDTO[]>([]);

  const effectiveIncludedSheets = useMemo(() => {
    const selectedSet = new Set(selectedSheetKeys);
    return parsedSheets
      .filter((s) => selectedSet.has(s.tableName))
      .map((s) => ({
        ...s,
        tableName: tableNameOverrides[s.tableName]?.trim() || s.tableName,
      }));
  }, [parsedSheets, selectedSheetKeys, tableNameOverrides]);

  const inferredSpreadsheetSchema = useMemo(
    () =>
      effectiveIncludedSheets.length > 0
        ? inferSpreadsheetSchema(effectiveIncludedSheets)
        : null,
    [effectiveIncludedSheets]
  );

  const filteredRosterSheets = useMemo(() => {
    const q = tableFilterQuery.trim().toLowerCase();
    if (!q) return parsedSheets.map((s, idx) => ({ sheet: s, idx }));
    return parsedSheets
      .map((s, idx) => ({ sheet: s, idx }))
      .filter(({ sheet }) => {
        const displayName = (tableNameOverrides[sheet.tableName] || sheet.tableName).toLowerCase();
        return (
          displayName.includes(q) ||
          sheet.sheetName.toLowerCase().includes(q) ||
          sheet.columns.some((c) => c.name.toLowerCase().includes(q))
        );
      });
  }, [parsedSheets, tableFilterQuery, tableNameOverrides]);

  const ingestSpreadsheetFiles = async (rawFiles: File[]) => {
    const validFiles = rawFiles.filter((f) => /\.(xlsx|csv|tsv)$/i.test(f.name));
    if (validFiles.length === 0) {
      setError("Please select .xlsx, .csv, or .tsv files.");
      return;
    }
    setError(null);
    if (!connName.trim()) {
      setConnName(
        validFiles.length === 1
          ? validFiles[0].name.replace(/\.(xlsx|csv|tsv)$/i, "")
          : `${validFiles[0].name.replace(/\.(xlsx|csv|tsv)$/i, "")} (+${validFiles.length - 1} tables)`
      );
    }
    try {
      const nextPayloads = [...spreadsheetFiles];
      const existingFileNames = new Set(nextPayloads.map((p) => p.fileName));
      const nextParsed = [...parsedSheets];
      const usedTableNames = new Set(nextParsed.map((s) => s.tableName));
      const newlyAddedKeys: string[] = [];

      for (const file of validFiles) {
        const buf = await file.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let binary = "";
        for (let i = 0; i < bytes.length; i++) {
          binary += String.fromCharCode(bytes[i]);
        }
        const b64 = btoa(binary);
        if (!existingFileNames.has(file.name)) {
          existingFileNames.add(file.name);
          nextPayloads.push({ fileName: file.name, fileBase64: b64 });
        }
        const sheets = await parseSpreadsheetFile(file.name, bytes);
        for (const s of sheets) {
          let candidate = s.tableName;
          let suffix = 2;
          while (usedTableNames.has(candidate)) {
            candidate = `${s.tableName}_${suffix++}`;
          }
          usedTableNames.add(candidate);
          nextParsed.push({ ...s, tableName: candidate });
          newlyAddedKeys.push(candidate);
        }
      }

      setSpreadsheetFiles(nextPayloads);
      setParsedSheets(nextParsed);
      setSelectedSheetKeys((prev) => Array.from(new Set([...prev, ...newlyAddedKeys])));
      if (nextParsed.length === 0) {
        setError("No non-empty sheets or rows found in the selected files.");
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to parse spreadsheet.");
    }
  };

  useEffect(() => {
    if (!session?.user?.id) return;
    getUserConnections(session.user.id).then((res) => {
      if (res.success && res.data) {
        const live = res.data.filter(
          (c) => c.provider === "postgresql" || c.provider === "postgres" || c.provider === "mysql"
        );
        setSavedConnections(live);
        if (live.length > 0 && !sheetTargetConnId) {
          setSheetTargetConnId(live[0].id);
        }
      }
    });
  }, [session?.user?.id, sheetTargetConnId]);

  // Outbound HTTPS Local Bridge state (password stays 100% on user's machine)
  const [bridgeLocalUri, setBridgeLocalUri] = useState("mysql://root:root@127.0.0.1:3306/dmrc_test");
  const [bridgeSessionId, setBridgeSessionId] = useState<string | null>(null);
  const [bridgeToken, setBridgeToken] = useState<string | null>(null);
  const [bridgeStatus, setBridgeStatus] = useState<"idle" | "creating" | "waiting" | "synced" | "expired">("idle");
  const [bridgeOrigin, setBridgeOrigin] = useState("");
  const [bridgeCopied, setBridgeCopied] = useState<"win" | "unix" | null>(null);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const h = window.location.hostname;
      setIsDeployedHost(h !== "localhost" && h !== "127.0.0.1" && !h.endsWith(".local"));
      setBridgeOrigin(window.location.origin);
    }
  }, []);

  // Poll bridge pairing session while waiting for the laptop agent to sync
  useEffect(() => {
    if (!bridgeSessionId || bridgeStatus !== "waiting") return;
    const timer = setInterval(async () => {
      try {
        const res = await fetch(`/api/bridge/session?sessionId=${encodeURIComponent(bridgeSessionId)}`);
        if (!res.ok) return;
        const data = await res.json();
        if (data.status === "synced" && data.connectionId) {
          setBridgeStatus("synced");
          clearInterval(timer);
          try {
            localStorage.setItem("last_connection_id", data.connectionId);
            window.dispatchEvent(new CustomEvent("datalens:connections-updated"));
          } catch {
            // ignore
          }
          router.push(`/connect/review/${encodeURIComponent(data.connectionId)}`);
        } else if (data.status === "expired") {
          setBridgeStatus("expired");
          clearInterval(timer);
        }
      } catch {
        // retry on next tick
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [bridgeSessionId, bridgeStatus, router]);

  const handleStartBridgeSession = async () => {
    if (!session?.user?.id) {
      setError("Please sign in first to generate a pairing command.");
      return;
    }
    setBridgeStatus("creating");
    setError(null);
    try {
      const res = await fetch("/api/bridge/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: connName.trim() || `${activeMeta.name} Local Bridge`,
          dialect: selectedDB === "postgresql" ? "postgres" : "mysql",
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.token) {
        setError(data.error || "Could not create bridge pairing session.");
        setBridgeStatus("idle");
        return;
      }
      setBridgeSessionId(data.sessionId);
      setBridgeToken(data.token);
      setBridgeStatus("waiting");
    } catch {
      setError("Failed to create bridge session.");
      setBridgeStatus("idle");
    }
  };

  // Options
  const [autoEnrichAi, setAutoEnrichAi] = useState(true);

  // Optional custom Neo4j Graph DB
  const [showCustomNeo4j, setShowCustomNeo4j] = useState(false);
  const [neo4jUri, setNeo4jUri] = useState("");
  const [neo4jUser, setNeo4jUser] = useState("");
  const [neo4jPassword, setNeo4jPassword] = useState("");
  const [showNeoPassword, setShowNeoPassword] = useState(false);
  const [neo4jDatabase, setNeo4jDatabase] = useState("");

  const [isConnecting, setIsConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [steps, setSteps] = useState<OnboardingStepStatus[]>([]);
  const [connectedId, setConnectedId] = useState<string | null>(null);

  // Already-scanned duplicate detection modal state
  const [existingMatch, setExistingMatch] = useState<ExistingConnectionSummary | null>(null);
  const [pendingUri, setPendingUri] = useState<string | null>(null);

  // Interactive AI Understanding & Enrichment stage state (appears before workspace generation)
  const [reviewSession, setReviewSession] = useState<UnderstandingSessionDTO | null>(null);

  const detectedEnv = useMemo(() => {
    const target = inputMode === "credentials" ? host : connString;
    return detectEnvironmentClient(target);
  }, [inputMode, host, connString]);

  const previewUri = useMemo(() => {
    if (inputMode !== "credentials") return "";
    if (!host && !database && !username) return "";
    return buildRedactedPreview({
      provider: selectedDB,
      host,
      port,
      database,
      username,
      password,
      sslMode,
      warehouse,
      schema: sfSchema,
      role: sfRole,
      socketPath,
      charset,
      connectTimeoutSec,
      allowPublicKeyRetrieval,
      extraParams,
    });
  }, [inputMode, selectedDB, host, port, database, username, password, sslMode, warehouse, sfSchema, sfRole, socketPath, charset, connectTimeoutSec, allowPublicKeyRetrieval, extraParams]);

  const databases: Array<{
    id: SqlFormProvider;
    name: string;
    hint: string;
    icon: typeof SiPostgresql;
    color: string;
    hostExample: string;
    userExample: string;
    dbExample: string;
    uriExample: string;
  }> = [
    {
      id: "postgresql",
      name: "PostgreSQL",
      hint: "Localhost, Docker, Neon, Supabase, RDS",
      icon: SiPostgresql,
      color: "text-[#336791]",
      hostExample: "localhost or ep-cool-sky.aws.neon.tech",
      userExample: "postgres",
      dbExample: "ecommerce_db",
      uriExample: "postgresql://postgres:your_password@localhost:5432/ecommerce_db",
    },
    {
      id: "mysql",
      name: "MySQL",
      hint: "Localhost, Docker, PlanetScale, RDS",
      icon: SiMysql,
      color: "text-[#00758F]",
      hostExample: "localhost or db.example.com",
      userExample: "root",
      dbExample: "shop_db",
      uriExample: "mysql://root:your_password@localhost:3306/shop_db",
    },
    {
      id: "snowflake",
      name: "Snowflake",
      hint: "Cloud Data Warehouse",
      icon: SiSnowflake,
      color: "text-[#29B5E8]",
      hostExample: "orgname-account.snowflakecomputing.com",
      userExample: "analytics_user",
      dbExample: "PROD_DW",
      uriExample: "snowflake://analytics_user:your_password@org-acct.snowflakecomputing.com/PROD_DW/PUBLIC?warehouse=COMPUTE_WH",
    },
  ];

  const activeMeta = databases.find((d) => d.id === selectedDB) ?? databases[0];

  const handleSelectDB = (provider: SqlFormProvider) => {
    setSelectedDB(provider);
    setPort(getDefaultPort(provider));
    if (inputMode === "spreadsheet" || (provider === "snowflake" && inputMode === "bridge")) {
      setInputMode("credentials");
    }
    setError(null);
  };

  const handleSwitchMode = (nextMode: InputMode) => {
    if (nextMode === inputMode) return;
    if (nextMode === "credentials" && connString.trim()) {
      const parsed = parseDatabaseUri(connString);
      if (parsed) {
        if (parsed.provider) setSelectedDB(parsed.provider);
        if (parsed.host) setHost(parsed.host);
        if (parsed.port) setPort(String(parsed.port));
        if (parsed.database) setDatabase(parsed.database);
        if (parsed.username) setUsername(parsed.username);
        if (parsed.password) setPassword(parsed.password);
        if (parsed.sslMode) setSslMode(parsed.sslMode);
        if (parsed.warehouse) setWarehouse(parsed.warehouse);
        if (parsed.schema) setSfSchema(parsed.schema);
      }
    } else if (nextMode === "uri" && host.trim() && database.trim() && username.trim()) {
      try {
        setConnString(
          buildDatabaseUri({
            provider: selectedDB,
            host,
            port,
            database,
            username,
            password,
            sslMode,
            warehouse,
            schema: sfSchema,
          })
        );
      } catch {
        // leave URI as-is
      }
    }
    setInputMode(nextMode);
    setError(null);
  };

  const canSubmit =
    Boolean(session?.user?.id) &&
    !isConnecting &&
    (inputMode === "spreadsheet"
      ? spreadsheetFiles.length > 0 &&
        effectiveIncludedSheets.length > 0 &&
        (sheetTargetMode === "hosted_workspace" ||
          sheetTargetMode === "schema_only" ||
          Boolean(sheetTargetConnId || sheetCustomUri.trim()))
      : inputMode === "schema"
        ? Boolean(schemaSql.trim())
        : inputMode === "uri"
          ? Boolean(connString.trim())
          : Boolean(host.trim() && database.trim() && username.trim()));

  const handleJoinExistingConnection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!session?.user?.id) {
      setJoinError("Please sign in first to join an existing connection.");
      return;
    }
    setIsJoining(true);
    setJoinError(null);
    setJoinSuccess(null);
    try {
      const res = await joinConnectionBySecretAction(joinSecretInput);
      if (!res.success) {
        setJoinError(res.error);
        setIsJoining(false);
        return;
      }
      try {
        localStorage.setItem("last_connection_id", res.connectionId);
        window.dispatchEvent(new CustomEvent("datalens:connections-updated"));
      } catch {
        // ignore
      }
      setJoinSuccess({
        connectionId: res.connectionId,
        connectionName: res.connectionName,
        roleName: res.roleName,
        redirectPath: res.redirectPath,
      });
      setIsJoining(false);
      router.push(res.redirectPath);
    } catch (err: unknown) {
      setJoinError(
        err instanceof Error ? err.message : "Failed to verify connection secret key."
      );
      setIsJoining(false);
    }
  };

  const streamScanForReview = async (payload: {
    name: string;
    uri?: string;
    ddl?: string;
    provider?: string;
    dialect?: "postgres" | "mysql" | "snowflake";
    customNeo4j?: {
      uri: string;
      user: string;
      password: string;
      database?: string;
    } | null;
  }): Promise<{
    success: boolean;
    session?: UnderstandingSessionDTO;
    error?: string;
  }> => {
    const startedAt = Date.now();
    setScanProgress({
      step: 1,
      totalSteps: 4,
      percent: 12,
      label: "Validating Connection",
      detail: "Starting metadata inspection stream…",
      elapsedSec: 0,
    });
    const elapsedTimer = setInterval(() => {
      const elapsedSec = Math.floor((Date.now() - startedAt) / 1000);
      setScanProgress((prev) => (prev ? { ...prev, elapsedSec } : prev));
    }, 1000);

    try {
      const response = await fetch("/api/connect/scan-stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!response.ok || !response.body) {
        let errText = "Failed to start schema scan.";
        try {
          const json = await response.json();
          if (json?.error) errText = json.error;
        } catch {
          // ignore
        }
        return { success: false, error: errText };
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let resultSession: UnderstandingSessionDTO | undefined;
      let streamError: string | undefined;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line) continue;
          try {
            const ev = JSON.parse(line);
            const elapsedSec = Math.floor((Date.now() - startedAt) / 1000);
            if (ev.type === "progress") {
              setScanProgress({
                step: ev.step,
                totalSteps: ev.totalSteps,
                percent: ev.percent,
                label: ev.label,
                detail: ev.detail,
                elapsedSec,
              });
            } else if (ev.type === "done" && ev.session) {
              resultSession = ev.session as UnderstandingSessionDTO;
            } else if (ev.type === "error") {
              streamError = ev.error || "Scan failed.";
            }
          } catch {
            // ignore malformed chunk
          }
        }
      }

      if (streamError || !resultSession) {
        return { success: false, error: streamError || "Scan did not complete." };
      }
      return { success: true, session: resultSession };
    } finally {
      clearInterval(elapsedTimer);
    }
  };

  const runConnectPipeline = async (
    finalUri: string,
    syncMode?: "refresh" | "rescan"
  ) => {
    setExistingMatch(null);
    setPendingUri(null);
    setIsConnecting(true);
    setError(null);
    setSteps([]);
    setConnectedId(null);

    try {
      const res = await connectAndInitializeDatabase({
        name:
          connName.trim() ||
          `${activeMeta.name} — ${database.trim() || detectedEnv || "Source"}`,
        uri: finalUri,
        provider: selectedDB,
        autoEnrichAi: syncMode === "rescan" ? true : autoEnrichAi,
        syncMode,
        customNeo4j:
          showCustomNeo4j && neo4jUri.trim()
            ? {
                uri: neo4jUri.trim(),
                user: neo4jUser.trim() || "neo4j",
                password: neo4jPassword,
                database: neo4jDatabase.trim() || undefined,
              }
            : null,
      });

      setSteps(res.steps);

      if (!res.success) {
        setError(res.error);
        setIsConnecting(false);
        return;
      }

      try {
        localStorage.setItem("last_connection_id", res.connectionId);
        window.dispatchEvent(new CustomEvent("datalens:connections-updated"));
      } catch {
        // ignore
      }
      setConnectedId(res.connectionId);
      setIsConnecting(false);

      const hasWarnings = res.steps.some((s) => s.status === "warning");
      if (!hasWarnings) {
        router.push(`/dashboard/tables/${encodeURIComponent(res.connectionId)}`);
      }
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : "A critical error occurred while connecting the database."
      );
      setIsConnecting(false);
    }
  };

  const handleConnect = async () => {
    if (!session?.user?.id) {
      setError("No active session found. Please sign in first.");
      return;
    }

    // Excel -> CSV auto-conversion & import flow
    if (inputMode === "spreadsheet") {
      if (spreadsheetFiles.length === 0) {
        setError("Please choose at least one .xlsx, .csv, or .tsv file to import.");
        return;
      }
      setIsConnecting(true);
      setError(null);
      setSteps([]);
      setConnectedId(null);
      setScanProgress({
        step: 1,
        totalSteps: 4,
        percent: 20,
        label: "Parsing CSV & Excel Sheets",
        detail: `Validating ${effectiveIncludedSheets.length} table(s) and inferring column types…`,
        elapsedSec: 0,
      });
      const startedAt = Date.now();
      const timer = setInterval(() => {
        const elapsedSec = Math.floor((Date.now() - startedAt) / 1000);
        const step = elapsedSec < 3 ? 1 : elapsedSec < 7 ? 2 : elapsedSec < 12 ? 3 : 4;
        const pct = Math.min(92, 20 + elapsedSec * 6);
        const stageInfo =
          step === 1
            ? { label: "Parsing CSV & Excel Sheets", detail: "Reading sheet columns and rows…" }
            : step === 2
              ? { label: "Creating Isolated Tables", detail: "Loading rows into isolated PostgreSQL schema…" }
              : step === 3
                ? { label: "Inferring PK/FK Lineage", detail: "Mapping primary keys and cross-table joins…" }
                : { label: "Building AI Docs & Vectors", detail: "Enriching schema dictionary & RAG index…" };
        setScanProgress({
          step,
          totalSteps: 4,
          percent: pct,
          label: stageInfo.label,
          detail: stageInfo.detail,
          elapsedSec,
        });
      }, 900);
      try {
        const res = await importSpreadsheetAction({
          files: spreadsheetFiles,
          includedTableNames: selectedSheetKeys,
          tableNameOverrides,
          targetMode: sheetTargetMode,
          targetConnectionId: sheetTargetConnId || undefined,
          customDbUri: sheetCustomUri.trim() || undefined,
          connectionName: connName.trim() || undefined,
          autoEnrichAi,
        });
        clearInterval(timer);
        if (!res.success) {
          setScanProgress(null);
          setError(res.error);
          setIsConnecting(false);
          return;
        }
        setScanProgress({
          step: 4,
          totalSteps: 4,
          percent: 100,
          label: "Import Complete",
          detail: "Opening workspace…",
          elapsedSec: Math.floor((Date.now() - startedAt) / 1000),
        });
        const resultSteps = res.steps ?? [];
        setSteps(resultSteps);
        try {
          localStorage.setItem("last_connection_id", res.connectionId);
          window.dispatchEvent(new CustomEvent("datalens:connections-updated"));
        } catch {
          // ignore
        }
        setConnectedId(res.connectionId);
        setIsConnecting(false);
        const hasWarnings = resultSteps.some((s) => s.status === "warning");
        if (!hasWarnings) {
          router.push(`/dashboard/tables/${encodeURIComponent(res.connectionId)}`);
        }
      } catch (err: unknown) {
        clearInterval(timer);
        setScanProgress(null);
        setError(err instanceof Error ? err.message : "Spreadsheet import failed.");
        setIsConnecting(false);
      }
      return;
    }

    // Zero-tunnel SQL Schema Upload flow -> enters AI Understanding review BEFORE building workspace
    if (inputMode === "schema") {
      setIsConnecting(true);
      setError(null);
      setSteps([]);
      setConnectedId(null);
      try {
        const res = await streamScanForReview({
          name:
            connName.trim() ||
            schemaFileName?.replace(/\.(sql|ddl|txt)$/i, "") ||
            `${activeMeta.name} Schema`,
          ddl: schemaSql,
          dialect:
            selectedDB === "postgresql"
              ? "postgres"
              : selectedDB === "mysql"
                ? "mysql"
                : "snowflake",
        });
        if (!res.success || !res.session) {
          setScanProgress(null);
          setError(res.error || "Failed to parse and analyze SQL schema.");
          setIsConnecting(false);
          return;
        }
        setIsConnecting(false);
        setReviewSession(res.session);
      } catch (err: unknown) {
        setScanProgress(null);
        setError(err instanceof Error ? err.message : "Failed to parse and save the SQL schema.");
        setIsConnecting(false);
      }
      return;
    }

    let finalUri = connString.trim();
    if (inputMode === "credentials") {
      try {
        finalUri = buildDatabaseUri({
          provider: selectedDB,
          host,
          port,
          database,
          username,
          password,
          sslMode,
          warehouse,
          schema: sfSchema,
          role: sfRole,
          socketPath,
          charset,
          connectTimeoutSec,
          allowPublicKeyRetrieval,
          extraParams,
        });
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : "Invalid connection details.");
        return;
      }
    }

    setIsConnecting(true);
    setError(null);
    setScanProgress({
      step: 1,
      totalSteps: 4,
      percent: 10,
      label: "Validating Connection",
      detail: "Checking existing connections and database reachability…",
      elapsedSec: 0,
    });

    try {
      const check = await checkExistingConnectionAction(finalUri);
      if (check.exists) {
        setScanProgress(null);
        setIsConnecting(false);
        setPendingUri(finalUri);
        setExistingMatch(check.connection);
        return;
      }
    } catch {
      // Proceed with scan if duplicate check fails unexpectedly
    }

    // New DB -> Stream Scan Progress & AI Understanding Draft live!
    try {
      const res = await streamScanForReview({
        name:
          connName.trim() ||
          `${activeMeta.name} — ${database.trim() || detectedEnv || "Source"}`,
        uri: finalUri,
        provider: selectedDB,
        customNeo4j:
          showCustomNeo4j && neo4jUri.trim()
            ? {
                uri: neo4jUri.trim(),
                user: neo4jUser.trim() || "neo4j",
                password: neo4jPassword,
                database: neo4jDatabase.trim() || undefined,
              }
            : null,
      });
      if (!res.success || !res.session) {
        setScanProgress(null);
        setError(res.error || "Could not scan database metadata.");
        setIsConnecting(false);
        return;
      }
      setIsConnecting(false);
      setReviewSession(res.session);
    } catch (err: unknown) {
      setScanProgress(null);
      setError(err instanceof Error ? err.message : "Failed to scan database metadata.");
      setIsConnecting(false);
    }
  };

  const handleContinueExisting = () => {
    if (!existingMatch) return;
    const id = existingMatch.id;
    try {
      localStorage.setItem("last_connection_id", id);
    } catch {
      // ignore
    }
    setExistingMatch(null);
    setPendingUri(null);
    router.push(`/dashboard`);
  };

  if (reviewSession) {
    return (
      <div className="max-w-7xl mx-auto py-8 px-4 sm:px-6 lg:px-8">
        <AiUnderstandingPanel
          session={reviewSession}
          onBack={() => setReviewSession(null)}
        />
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto py-12 px-6">
      <div className="text-center mb-8">
        <div className="flex items-center justify-center gap-2 mb-4">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-600 dark:text-emerald-400 text-xs font-semibold">
            <ShieldCheck className="w-3.5 h-3.5" /> Hybrid Local &amp; Cloud · Zero-Row Privacy
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={openLearningCenter}
            className="h-7 rounded-full text-xs px-3 gap-1"
          >
            Guide
          </Button>
        </div>
        <h1 className="text-3xl font-bold tracking-tight mb-2">
          {connectActionMode === "join"
            ? "Join Existing Connection"
            : "Connect Any Data Source"}
        </h1>
        <p className="text-muted-foreground max-w-xl mx-auto text-sm">
          {connectActionMode === "join"
            ? "Enter the Secret Key shared by your connection owner to unlock access for your assigned role."
            : "Connect PostgreSQL, MySQL, Snowflake, SQL dumps, or CSV/Excel multi-table datasets. Configure team RBAC anytime under Team in the sidebar."}
        </p>

        {/* Create New vs Join Existing Connection Mode Switch */}
        <div data-tour="connect-mode-toggle" className="inline-flex p-1 mt-5 rounded-xl bg-muted/70 border border-border gap-1">
          <button
            type="button"
            onClick={() => {
              setConnectActionMode("create");
              setJoinError(null);
            }}
            className={`px-4 py-2 rounded-lg text-xs font-semibold transition-all inline-flex items-center gap-1.5 ${
              connectActionMode === "create"
                ? "bg-background shadow-sm text-foreground"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Database className="w-3.5 h-3.5" /> Create New Connection
          </button>
          <button
            type="button"
            onClick={() => {
              setConnectActionMode("join");
              setError(null);
            }}
            className={`px-4 py-2 rounded-lg text-xs font-semibold transition-all inline-flex items-center gap-1.5 ${
              connectActionMode === "join"
                ? "bg-background shadow-sm text-foreground"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <KeyRound className="w-3.5 h-3.5" /> Join Existing Connection
          </button>
        </div>
      </div>

      {connectActionMode === "join" ? (
        <div className="max-w-xl mx-auto">
          <form
            onSubmit={handleJoinExistingConnection}
            className="rounded-2xl border border-border bg-card/70 p-6 space-y-5 shadow-sm"
          >
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-primary/10 text-primary shrink-0">
                <Lock className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-semibold">Enter Connection Secret Key</h2>
                <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
                  Your signed-in email ({" "}
                  <span className="font-mono font-medium text-foreground">
                    {session?.user?.email ?? "not signed in"}
                  </span>{" "}
                  ) is verified against the owner&apos;s stage roster to assign your role and sidebar features automatically.
                </p>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">
                Secret Key
              </label>
              <Input
                type="text"
                required
                placeholder="dl_join_..."
                value={joinSecretInput}
                onChange={(e) => setJoinSecretInput(e.target.value)}
                className="h-11 font-mono text-sm"
              />
            </div>

            {joinError && (
              <div className="p-3.5 text-xs bg-destructive/10 border border-destructive/25 text-destructive rounded-xl flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{joinError}</span>
              </div>
            )}

            {joinSuccess && (
              <div className="p-3.5 text-xs bg-emerald-500/10 border border-emerald-500/25 text-emerald-700 dark:text-emerald-300 rounded-xl flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold">
                    Joined {joinSuccess.connectionName}
                    {joinSuccess.roleName ? ` as ${joinSuccess.roleName}` : ""}
                  </p>
                  <p className="text-[11px] opacity-80 mt-0.5">
                    Redirecting to your permitted workspace…
                  </p>
                </div>
              </div>
            )}

            <Button
              type="submit"
              disabled={!session?.user?.id || !joinSecretInput.trim() || isJoining}
              className="w-full h-11 text-sm font-semibold"
            >
              {isJoining ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Verifying Secret Key…
                </>
              ) : (
                <>
                  Join Connection <ArrowRight className="ml-2 h-4 w-4" />
                </>
              )}
            </Button>

            {!session && (
              <p className="text-xs text-center text-destructive">
                Please sign in first so DataLens can match your email against the connection roster.
              </p>
            )}
          </form>
        </div>
      ) : (
        <>
      {/* Data Source Cards */}
      <div data-tour="connect-providers" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
        {databases.map((db) => {
          const Icon = db.icon;
          const isSelected = inputMode !== "spreadsheet" && selectedDB === db.id;

          return (
            <Card
              key={db.id}
              className={`relative p-5 cursor-pointer border-2 transition-all hover:shadow-md ${
                isSelected ? "border-primary bg-primary/5" : "border-border"
              }`}
              onClick={() => handleSelectDB(db.id)}
            >
              {isSelected && (
                <CheckCircle2 className="absolute top-3 right-3 w-5 h-5 text-primary" />
              )}
              <div className="flex flex-col items-center text-center gap-2">
                <Icon className={`w-10 h-10 ${db.color}`} />
                <span className="font-semibold text-base">{db.name}</span>
                <span className="text-[11px] text-muted-foreground">{db.hint}</span>
              </div>
            </Card>
          );
        })}

        <Card
          className={`relative p-5 cursor-pointer border-2 transition-all hover:shadow-md ${
            inputMode === "spreadsheet" ? "border-primary bg-primary/5" : "border-border"
          }`}
          onClick={() => {
            setInputMode("spreadsheet");
            setError(null);
          }}
        >
          {inputMode === "spreadsheet" && (
            <CheckCircle2 className="absolute top-3 right-3 w-5 h-5 text-primary" />
          )}
          <div className="flex flex-col items-center text-center gap-2">
            <FileSpreadsheet className="w-10 h-10 text-emerald-500" />
            <span className="font-semibold text-base">CSV / Excel</span>
            <span className="text-[11px] text-muted-foreground">
              Multi-file &amp; 10–15+ sheet workbooks
            </span>
          </div>
        </Card>
      </div>

      <div className="max-w-2xl mx-auto space-y-5">
        {/* Connection Name + Environment Badge */}
        <div data-tour="connect-name" className="space-y-2">
          <div className="flex items-center justify-between">
            <label className="flex items-center gap-2 text-sm font-medium">
              {inputMode === "spreadsheet" ? (
                <FileSpreadsheet className="w-4 h-4 text-emerald-500" />
              ) : (
                <Database className="w-4 h-4 text-muted-foreground" />
              )}
              {inputMode === "spreadsheet" ? "Workspace / Dataset Name" : "Connection Name"}
            </label>
            {inputMode !== "spreadsheet" && detectedEnv && (
              <Badge
                className={
                  detectedEnv === "local"
                    ? "bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30 text-[10px]"
                    : "bg-sky-500/15 text-sky-600 dark:text-sky-400 border border-sky-500/30 text-[10px]"
                }
              >
                {detectedEnv === "local" ? (
                  <>
                    <Laptop className="w-3 h-3 mr-1" /> Local DB (SSL auto-off)
                  </>
                ) : (
                  <>
                    <Cloud className="w-3 h-3 mr-1" /> Cloud DB (SSL auto-on)
                  </>
                )}
              </Badge>
            )}
          </div>
          <Input
            placeholder={
              inputMode === "spreadsheet"
                ? "e.g. Sales & Operations Spreadsheets"
                : `e.g. My Local ${activeMeta.name} DB`
            }
            value={connName}
            onChange={(e) => setConnName(e.target.value)}
            className="h-10"
          />
        </div>

        {/* Input Mode Switch (SQL sources only — scoped to PostgreSQL, MySQL, Snowflake) */}
        {inputMode !== "spreadsheet" && (
          <div
            className={`grid p-1 rounded-xl bg-muted/60 border border-border gap-1 ${
              selectedDB === "snowflake" ? "grid-cols-3" : "grid-cols-2 sm:grid-cols-4"
            }`}
          >
            <ActionTooltip label="Enter host, port, database, username, and password separately">
              <button
                type="button"
                onClick={() => handleSwitchMode("credentials")}
                className={`flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-semibold transition-all ${
                  inputMode === "credentials"
                    ? "bg-background shadow-sm text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <KeyRound className="w-3.5 h-3.5" /> Credentials
              </button>
            </ActionTooltip>
            <ActionTooltip
              label={
                selectedDB === "snowflake"
                  ? "Paste a full snowflake:// URI"
                  : selectedDB === "mysql"
                    ? "Paste a full mysql:// URI"
                    : "Paste a full postgresql:// URI"
              }
            >
              <button
                type="button"
                onClick={() => handleSwitchMode("uri")}
                className={`flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-semibold transition-all ${
                  inputMode === "uri"
                    ? "bg-background shadow-sm text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Link2 className="w-3.5 h-3.5" /> Paste URI
              </button>
            </ActionTooltip>
            {selectedDB !== "snowflake" && (
              <ActionTooltip label="Connect your live local 127.0.0.1 DB directly from your laptop — no .sql upload, no ngrok, and password stays local!">
                <button
                  type="button"
                  onClick={() => {
                    setInputMode("bridge");
                    setError(null);
                    if (selectedDB === "postgresql" && bridgeLocalUri.startsWith("mysql://")) {
                      setBridgeLocalUri("postgresql://postgres:password@127.0.0.1:5432/mydb");
                    } else if (selectedDB === "mysql" && bridgeLocalUri.startsWith("postgresql://")) {
                      setBridgeLocalUri("mysql://root:root@127.0.0.1:3306/mydb");
                    }
                  }}
                  className={`flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-semibold transition-all ${
                    inputMode === "bridge"
                      ? "bg-background shadow-sm text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <Terminal className="w-3.5 h-3.5" /> Local Bridge
                </button>
              </ActionTooltip>
            )}
            <ActionTooltip label={`Upload a ${activeMeta.name} .sql schema dump (zero network required)`}>
              <button
                type="button"
                onClick={() => {
                  setInputMode("schema");
                  setError(null);
                }}
                className={`flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-semibold transition-all ${
                  inputMode === "schema"
                    ? "bg-background shadow-sm text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <FileCode2 className="w-3.5 h-3.5" /> Upload .sql
              </button>
            </ActionTooltip>
          </div>
        )}

        {/* Helpful automatic callout when user enters localhost/127.0.0.1 on a cloud deployment */}
        {isDeployedHost && detectedEnv === "local" && inputMode !== "schema" && inputMode !== "bridge" && (
          <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-4 space-y-2.5 text-xs">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold text-foreground">
                  Connecting a local database on the deployed site?
                </p>
                <p className="text-muted-foreground leading-relaxed">
                  Cloud servers cannot reach <code className="font-mono text-[11px] bg-background/70 px-1 rounded">127.0.0.1</code> directly.
                  Use <strong>Local Bridge</strong> to connect live in one command — no <code className="font-mono text-[11px]">.sql</code> upload, no ngrok, and your DB password never leaves your machine.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 pl-6">
              <Button
                type="button"
                size="sm"
                className="h-7 text-xs rounded-lg gap-1.5"
                onClick={() => {
                  const candidate = inputMode === "uri" ? connString.trim() : "";
                  if (candidate) setBridgeLocalUri(candidate);
                  setInputMode("bridge");
                  setError(null);
                }}
              >
                <Terminal className="w-3 h-3" /> Use Local Bridge (1 Command)
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 text-xs rounded-lg gap-1.5"
                onClick={() => {
                  setInputMode("schema");
                  setError(null);
                }}
              >
                <Upload className="w-3 h-3" /> Or Upload .sql
              </Button>
            </div>
          </div>
        )}

        {/* Excel / CSV Bulk Multi-Table Connector */}
        {inputMode === "spreadsheet" ? (
          <div className="space-y-4 p-5 rounded-xl border bg-card/60">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="text-sm font-semibold inline-flex items-center gap-1.5">
                  CSV &amp; Excel Multi-Table Connector
                  <InfoTip label="Built for single files or 10–15+ table datasets: drag & drop files or an entire folder, filter/select/rename tables, review inferred PK/FK links, and run full SQL, Dashboard, Chat, Lineage, AI Docs & Quality." />
                </p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Drop 1 or 15+ <code className="font-mono">.xlsx</code>, <code className="font-mono">.csv</code>, or <code className="font-mono">.tsv</code> files (or pick an entire folder).
                </p>
              </div>
              {parsedSheets.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setSpreadsheetFiles([]);
                    setParsedSheets([]);
                    setSelectedSheetKeys([]);
                    setTableNameOverrides({});
                    setActiveSheetIdx(0);
                    setTableFilterQuery("");
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-border text-[11px] font-medium text-muted-foreground hover:text-destructive hover:border-destructive/40 transition-colors"
                >
                  <Trash2 className="w-3 h-3" /> Clear All
                </button>
              )}
            </div>

            {/* Drag & Drop + Multi-File + Folder Upload Zone */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDraggingFiles(true);
              }}
              onDragLeave={() => setIsDraggingFiles(false)}
              onDrop={async (e) => {
                e.preventDefault();
                setIsDraggingFiles(false);
                const dropped = Array.from(e.dataTransfer.files ?? []);
                if (dropped.length > 0) await ingestSpreadsheetFiles(dropped);
              }}
              className={`rounded-xl border-2 border-dashed p-5 text-center transition-colors ${
                isDraggingFiles
                  ? "border-primary bg-primary/10"
                  : "border-border/80 bg-background/50 hover:border-primary/50"
              }`}
            >
              <FileSpreadsheet className="w-8 h-8 text-emerald-500 mx-auto mb-2" />
              <p className="text-xs font-medium">
                Drag &amp; drop CSV or Excel workbooks here (supports 10–15+ files at once)
              </p>
              <p className="text-[11px] text-muted-foreground mt-0.5 mb-3">
                New drops append cleanly to your workspace table list below.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <label className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-background hover:bg-secondary text-xs font-medium transition-colors">
                  <Upload className="w-3.5 h-3.5" />
                  {spreadsheetFiles.length > 0 ? "Add More Files" : "Choose Files (.xlsx / .csv)"}
                  <input
                    type="file"
                    accept=".xlsx,.csv,.tsv"
                    multiple
                    className="hidden"
                    onChange={async (e) => {
                      const files = Array.from(e.target.files ?? []);
                      e.target.value = "";
                      if (files.length > 0) await ingestSpreadsheetFiles(files);
                    }}
                  />
                </label>

                <label className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-background hover:bg-secondary text-xs font-medium transition-colors">
                  <FolderOpen className="w-3.5 h-3.5" />
                  Upload Folder
                  <input
                    type="file"
                    multiple
                    webkitdirectory=""
                    className="hidden"
                    onChange={async (e) => {
                      const files = Array.from(e.target.files ?? []);
                      e.target.value = "";
                      if (files.length > 0) await ingestSpreadsheetFiles(files);
                    }}
                  />
                </label>
              </div>
            </div>

            {parsedSheets.length > 0 && (
              <div className="space-y-3 rounded-xl border border-border/70 bg-background/70 p-3.5">
                {/* Bulk Table Manager Header (handles 10-15+ tables cleanly) */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold">
                    Bulk Table Manager{" "}
                    <span className="font-normal text-muted-foreground">
                      ({selectedSheetKeys.length}/{parsedSheets.length} selected ·{" "}
                      {effectiveIncludedSheets.reduce((acc, s) => acc + s.rows.length, 0).toLocaleString()} total rows ·{" "}
                      {inferredSpreadsheetSchema?.relationships.length ?? 0} auto-linked FKs)
                    </span>
                  </div>
                  <div className="flex items-center gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setSelectedSheetKeys(parsedSheets.map((s) => s.tableName))}
                      className="text-primary hover:underline font-medium"
                    >
                      Select All
                    </button>
                    <span className="text-muted-foreground">·</span>
                    <button
                      type="button"
                      onClick={() => setSelectedSheetKeys([])}
                      className="text-muted-foreground hover:text-foreground font-medium"
                    >
                      Deselect All
                    </button>
                  </div>
                </div>

                {/* Search box when dealing with many tables */}
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <Input
                    value={tableFilterQuery}
                    onChange={(e) => setTableFilterQuery(e.target.value)}
                    placeholder="Filter tables or column names (helpful for 10–15+ tables)…"
                    className="h-8 pl-8 text-xs"
                  />
                </div>

                {/* Scrollable Bulk Table List */}
                <div className="max-h-64 overflow-y-auto rounded-lg border border-border/60 divide-y divide-border/50 bg-background">
                  {filteredRosterSheets.map(({ sheet, idx }) => {
                    const isChecked = selectedSheetKeys.includes(sheet.tableName);
                    const finalName = tableNameOverrides[sheet.tableName] ?? sheet.tableName;
                    const pkCol = inferredSpreadsheetSchema?.primaryKeys[finalName.trim() || sheet.tableName];
                    const fkCount =
                      inferredSpreadsheetSchema?.relationships.filter(
                        (r) => r.sourceTable === (finalName.trim() || sheet.tableName)
                      ).length ?? 0;

                    return (
                      <div
                        key={sheet.tableName}
                        className={`px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs ${
                          activeSheetIdx === idx ? "bg-primary/5" : "hover:bg-muted/30"
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={(e) => {
                              setSelectedSheetKeys((prev) =>
                                e.target.checked
                                  ? [...prev, sheet.tableName]
                                  : prev.filter((k) => k !== sheet.tableName)
                              );
                            }}
                          />
                          <input
                            type="text"
                            value={finalName}
                            onChange={(e) =>
                              setTableNameOverrides((prev) => ({
                                ...prev,
                                [sheet.tableName]: e.target.value,
                              }))
                            }
                            aria-label={`Table name for ${sheet.sheetName}`}
                            className="h-7 px-2 rounded border border-border/70 bg-background font-mono text-xs min-w-[140px] max-w-[220px] flex-1"
                          />
                          <span className="text-[10px] text-muted-foreground whitespace-nowrap">
                            {sheet.rows.length} rows · {sheet.columns.length} cols
                          </span>
                          {pkCol && (
                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20">
                              PK: {pkCol}
                            </span>
                          )}
                          {fkCount > 0 && (
                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20">
                              {fkCount} FK{fkCount > 1 ? "s" : ""}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => setActiveSheetIdx(idx)}
                            className={`px-2 py-1 rounded text-[11px] font-medium transition-colors ${
                              activeSheetIdx === idx
                                ? "bg-primary text-primary-foreground"
                                : "bg-secondary text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            Preview
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setParsedSheets((prev) => prev.filter((_, i) => i !== idx));
                              setSelectedSheetKeys((prev) =>
                                prev.filter((k) => k !== sheet.tableName)
                              );
                              setActiveSheetIdx(0);
                            }}
                            title="Remove table"
                            className="p-1 rounded text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Selected Table Schema + CSV Preview */}
                {parsedSheets[activeSheetIdx] && (
                  <div className="space-y-2 pt-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold font-mono text-foreground">
                        Preview:{" "}
                        {tableNameOverrides[parsedSheets[activeSheetIdx].tableName]?.trim() ||
                          parsedSheets[activeSheetIdx].tableName}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const sh = parsedSheets[activeSheetIdx];
                          const downloadName =
                            tableNameOverrides[sh.tableName]?.trim() || sh.tableName;
                          const blob = new Blob([sh.csv], { type: "text/csv;charset=utf-8" });
                          const url = URL.createObjectURL(blob);
                          const a = document.createElement("a");
                          a.href = url;
                          a.download = `${downloadName}.csv`;
                          a.click();
                          URL.revokeObjectURL(url);
                        }}
                        className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Download CSV
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {parsedSheets[activeSheetIdx].columns.map((c) => {
                        const effectiveName =
                          tableNameOverrides[parsedSheets[activeSheetIdx].tableName]?.trim() ||
                          parsedSheets[activeSheetIdx].tableName;
                        const isPk =
                          inferredSpreadsheetSchema?.primaryKeys[effectiveName] === c.name;
                        const fk = inferredSpreadsheetSchema?.relationships.find(
                          (r) => r.sourceTable === effectiveName && r.sourceColumn === c.name
                        );
                        return (
                          <span
                            key={c.name}
                            className="text-[10px] font-mono px-2 py-0.5 rounded bg-muted border border-border/60"
                          >
                            {isPk ? "PK " : fk ? "FK " : ""}
                            {c.name}: <span className="text-primary">{c.sqlType}</span>
                          </span>
                        );
                      })}
                    </div>
                    <pre className="max-h-36 overflow-auto rounded-lg border border-border/60 bg-muted/30 p-2.5 text-[11px] font-mono leading-relaxed">
                      {parsedSheets[activeSheetIdx].csv.split("\n").slice(0, 6).join("\n")}
                    </pre>
                  </div>
                )}

                {inferredSpreadsheetSchema &&
                  inferredSpreadsheetSchema.relationships.length > 0 && (
                    <div className="pt-2 border-t border-border/50 space-y-1">
                      <p className="text-[11px] font-semibold text-muted-foreground">
                        Auto-Detected Cross-Table Relationships (Lineage, ER Diagram &amp; AI Joins ·{" "}
                        {inferredSpreadsheetSchema.relationships.length})
                      </p>
                      <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                        {inferredSpreadsheetSchema.relationships.map((rel, i) => (
                          <span
                            key={i}
                            className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/25 text-emerald-700 dark:text-emerald-300"
                          >
                            {rel.sourceTable}.{rel.sourceColumn} -&gt; {rel.targetTable}.{rel.targetColumn}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
              </div>
            )}

            <div className="space-y-2.5 pt-1">
              <label className="text-xs font-medium text-muted-foreground block">
                Import Destination
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => setSheetTargetMode("hosted_workspace")}
                  className={`p-3 rounded-lg border text-left text-xs transition-all ${
                    sheetTargetMode === "hosted_workspace"
                      ? "border-primary bg-primary/5"
                      : "border-border hover:border-primary/40"
                  }`}
                >
                  <p className="font-semibold">DataLens Hosted SQL</p>
                  <p className="text-[11px] text-muted-foreground mt-0.5">
                    Full PostgreSQL sandbox — runs SQL, Dashboard, Chat, Lineage, AI Docs &amp; Quality.
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => setSheetTargetMode("existing_db")}
                  className={`p-3 rounded-lg border text-left text-xs transition-all ${
                    sheetTargetMode === "existing_db"
                      ? "border-primary bg-primary/5"
                      : "border-border hover:border-primary/40"
                  }`}
                >
                  <p className="font-semibold">External PostgreSQL / MySQL</p>
                  <p className="text-[11px] text-muted-foreground mt-0.5">
                    Auto-creates tables, inserts CSV rows, and scans your target DB.
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => setSheetTargetMode("schema_only")}
                  className={`p-3 rounded-lg border text-left text-xs transition-all ${
                    sheetTargetMode === "schema_only"
                      ? "border-primary bg-primary/5"
                      : "border-border hover:border-primary/40"
                  }`}
                >
                  <p className="font-semibold">Schema-Only Connection</p>
                  <p className="text-[11px] text-muted-foreground mt-0.5">
                    Registers inferred schema &amp; lineage in DataLens without row storage.
                  </p>
                </button>
              </div>

              {sheetTargetMode === "existing_db" && (
                <div className="space-y-2 pt-1">
                  {savedConnections.length > 0 && (
                    <select
                      value={sheetTargetConnId}
                      onChange={(e) => setSheetTargetConnId(e.target.value)}
                      className="w-full h-10 px-3 rounded-md border border-input bg-background text-xs"
                    >
                      <option value="">Select saved PostgreSQL / MySQL connection…</option>
                      {savedConnections.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} ({c.provider})
                        </option>
                      ))}
                    </select>
                  )}
                  <Input
                    placeholder="Or paste target postgresql:// or mysql:// URI directly…"
                    value={sheetCustomUri}
                    onChange={(e) => setSheetCustomUri(e.target.value)}
                    className="h-10 font-mono text-xs"
                  />
                </div>
              )}
            </div>
          </div>
        ) : /* Local Bridge Tab (live outbound HTTPS sync from user's laptop) */
        inputMode === "bridge" ? (
          <div className="space-y-4 p-5 rounded-xl border bg-card/60">
            <div>
              <p className="text-sm font-semibold">Live Local Bridge (No .sql Upload · No Ngrok)</p>
              <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
                Runs a lightweight script locally on your laptop, reads <strong>metadata only</strong> (zero raw rows), and pushes it securely over HTTPS. Your DB password stays 100% on your computer.
              </p>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">
                Your Local Database URI <span className="font-normal">(used only to pre-fill the command below — never sent to server)</span>
              </label>
              <Input
                value={bridgeLocalUri}
                onChange={(e) => setBridgeLocalUri(e.target.value)}
                placeholder="mysql://root:root@127.0.0.1:3306/dmrc_test"
                className="h-10 font-mono text-xs"
              />
            </div>

            {!bridgeToken ? (
              <Button
                type="button"
                className="w-full h-10 gap-2"
                disabled={!session?.user?.id || bridgeStatus === "creating"}
                onClick={handleStartBridgeSession}
              >
                {bridgeStatus === "creating" ? (
                  <><Loader2 className="w-4 h-4 animate-spin" /> Generating Pairing Token…</>
                ) : (
                  <><Terminal className="w-4 h-4" /> Generate 1-Line Bridge Command</>
                )}
              </Button>
            ) : (
              <div className="space-y-3">
                {/* Windows PowerShell */}
                <div className="rounded-lg border border-border/70 bg-background/80 p-3 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-muted-foreground">Windows (PowerShell)</span>
                    <button
                      type="button"
                      onClick={() => {
                        const cmd = `Invoke-WebRequest "${bridgeOrigin}/api/bridge/script" -OutFile "$env:TEMP\\datalens-bridge.mjs"; node "$env:TEMP\\datalens-bridge.mjs" --url "${bridgeOrigin}" --token "${bridgeToken}" --db "${bridgeLocalUri.trim()}"`;
                        navigator.clipboard.writeText(cmd);
                        setBridgeCopied("win");
                        setTimeout(() => setBridgeCopied(null), 1600);
                      }}
                      className="inline-flex items-center gap-1 text-primary hover:underline"
                    >
                      <Copy className="w-3 h-3" /> {bridgeCopied === "win" ? "Copied!" : "Copy"}
                    </button>
                  </div>
                  <pre className="text-[11px] font-mono overflow-x-auto whitespace-pre-wrap break-all text-foreground/90">
                    {`Invoke-WebRequest "${bridgeOrigin}/api/bridge/script" -OutFile "$env:TEMP\\datalens-bridge.mjs"; node "$env:TEMP\\datalens-bridge.mjs" --url "${bridgeOrigin}" --token "${bridgeToken}" --db "${bridgeLocalUri.trim()}"`}
                  </pre>
                </div>

                {/* macOS / Linux */}
                <div className="rounded-lg border border-border/70 bg-background/80 p-3 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-muted-foreground">macOS / Linux (Terminal)</span>
                    <button
                      type="button"
                      onClick={() => {
                        const cmd = `curl -sSL "${bridgeOrigin}/api/bridge/script" -o /tmp/datalens-bridge.mjs && node /tmp/datalens-bridge.mjs --url "${bridgeOrigin}" --token "${bridgeToken}" --db "${bridgeLocalUri.trim()}"`;
                        navigator.clipboard.writeText(cmd);
                        setBridgeCopied("unix");
                        setTimeout(() => setBridgeCopied(null), 1600);
                      }}
                      className="inline-flex items-center gap-1 text-primary hover:underline"
                    >
                      <Copy className="w-3 h-3" /> {bridgeCopied === "unix" ? "Copied!" : "Copy"}
                    </button>
                  </div>
                  <pre className="text-[11px] font-mono overflow-x-auto whitespace-pre-wrap break-all text-foreground/90">
                    {`curl -sSL "${bridgeOrigin}/api/bridge/script" -o /tmp/datalens-bridge.mjs && node /tmp/datalens-bridge.mjs --url "${bridgeOrigin}" --token "${bridgeToken}" --db "${bridgeLocalUri.trim()}"`}
                  </pre>
                </div>

                <div className="flex items-center justify-between rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-xs">
                  <span className="inline-flex items-center gap-2 text-emerald-600 dark:text-emerald-400 font-medium">
                    {bridgeStatus === "synced" ? (
                      <><CheckCircle2 className="w-4 h-4" /> Synced! Opening workspace…</>
                    ) : bridgeStatus === "expired" ? (
                      <><AlertTriangle className="w-4 h-4 text-amber-500" /> Pairing token expired — generate a new one.</>
                    ) : (
                      <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Waiting for command to run on your machine…</>
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={handleStartBridgeSession}
                    className="text-[11px] text-muted-foreground hover:text-foreground underline"
                  >
                    New token
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : inputMode === "schema" ? (
          <div className="space-y-4 p-5 rounded-xl border bg-card/60">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-sm font-semibold">Upload SQL Schema (No Password · No Tunnel)</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Export structure only — zero row data ever leaves your computer.
                </p>
              </div>
              <label className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-background hover:bg-secondary text-xs font-medium transition-colors">
                <Upload className="w-3.5 h-3.5" />
                {schemaFileName ? schemaFileName : "Choose .sql file"}
                <input
                  type="file"
                  accept=".sql,.ddl,.txt"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    setSchemaFileName(file.name);
                    setSchemaSql(await file.text());
                    if (!connName.trim()) {
                      setConnName(file.name.replace(/\.(sql|ddl|txt)$/i, ""));
                    }
                  }}
                />
              </label>
            </div>
            <textarea
              value={schemaSql}
              onChange={(e) => setSchemaSql(e.target.value)}
              rows={8}
              spellCheck={false}
              placeholder={
                selectedDB === "mysql"
                  ? "Paste mysqldump --no-data output or CREATE TABLE statements here..."
                  : "Paste pg_dump --schema-only output or CREATE TABLE statements here..."
              }
              className="w-full rounded-lg border border-border bg-background/90 p-3 font-mono text-xs leading-relaxed focus:outline-none focus:ring-1 focus:ring-ring"
            />
            <p className="text-[11px] font-mono text-muted-foreground bg-muted/50 rounded-lg px-3 py-2">
              {selectedDB === "mysql"
                ? `mysqldump --no-data -u root -p ${database || "dmrc_test"} > schema.sql`
                : `pg_dump --schema-only -d ${database || "mydb"} > schema.sql`}
            </p>
          </div>
        ) : inputMode === "credentials" ? (
          <div className="space-y-4 p-5 rounded-xl border bg-card/60">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2 space-y-1.5">
                <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                  <Server className="w-3.5 h-3.5" /> Host / Endpoint *
                </label>
                <Input
                  placeholder={activeMeta.hostExample}
                  value={host}
                  onChange={(e) => setHost(e.target.value)}
                  className="h-10 font-mono text-xs"
                />
              </div>

              {selectedDB !== "snowflake" ? (
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted-foreground block">
                    Port *
                  </label>
                  <Input
                    placeholder={getDefaultPort(selectedDB)}
                    value={port}
                    onChange={(e) => setPort(e.target.value)}
                    className="h-10 font-mono text-xs"
                  />
                </div>
              ) : (
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted-foreground block">
                    Warehouse
                  </label>
                  <Input
                    placeholder="e.g. COMPUTE_WH"
                    value={warehouse}
                    onChange={(e) => setWarehouse(e.target.value)}
                    className="h-10 font-mono text-xs"
                  />
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                  <Database className="w-3.5 h-3.5" /> Database Name *
                </label>
                <Input
                  placeholder={`e.g. ${activeMeta.dbExample}`}
                  value={database}
                  onChange={(e) => setDatabase(e.target.value)}
                  className="h-10 font-mono text-xs"
                />
              </div>

              {selectedDB !== "snowflake" ? (
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted-foreground inline-flex items-center gap-1.5">
                    SSL Mode
                    <InfoTip label="Auto disables SSL for localhost/LAN databases and enables encrypted TLS for cloud databases like Neon, Supabase, and RDS." />
                  </label>
                  <select
                    value={sslMode}
                    onChange={(e) => setSslMode(e.target.value as SslModeOption)}
                    className="w-full h-10 px-3 rounded-md border border-input bg-background text-xs focus:outline-none focus:ring-2 focus:ring-primary/30"
                  >
                    <option value="auto">Auto (Local: Off · Cloud: On)</option>
                    <option value="disable">Disable (Local / Dev)</option>
                    <option value="require">Require (Cloud / Neon / RDS)</option>
                    <option value="verify-full">Verify Full (Strict TLS)</option>
                  </select>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted-foreground block">
                    Schema
                  </label>
                  <Input
                    placeholder="e.g. PUBLIC"
                    value={sfSchema}
                    onChange={(e) => setSfSchema(e.target.value)}
                    className="h-10 font-mono text-xs"
                  />
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                  <User className="w-3.5 h-3.5" /> Username *
                </label>
                <Input
                  autoComplete="off"
                  placeholder={`e.g. ${activeMeta.userExample}`}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="h-10 font-mono text-xs"
                />
              </div>

              <div className="space-y-1.5">
                <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                  <Lock className="w-3.5 h-3.5" /> Password
                </label>
                <div className="relative">
                  <Input
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    placeholder="Password (leave blank if none)"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="h-10 font-mono text-xs pr-10"
                  />
                  <ActionTooltip label={showPassword ? "Hide password" : "Reveal password"}>
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                      aria-label={showPassword ? "Hide password" : "Show password"}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </ActionTooltip>
                </div>
              </div>
            </div>

            {/* Expandable Advanced Local & Auth Options */}
            <div className="border border-border/60 rounded-lg overflow-hidden bg-background/40">
              <button
                type="button"
                onClick={() => setShowAdvancedAuth((v) => !v)}
                className="w-full flex items-center justify-between px-3 py-2 text-left text-[11px] font-medium text-muted-foreground hover:text-foreground hover:bg-muted/30 transition-colors"
              >
                <span>Advanced auth &amp; local options (schema, socket, timeout, MySQL key retrieval)</span>
                {showAdvancedAuth ? (
                  <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                )}
              </button>

              {showAdvancedAuth && (
                <div className="p-3 pt-2 border-t border-border/50 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {selectedDB === "postgresql" && (
                      <div className="space-y-1">
                        <label className="text-[11px] text-muted-foreground">Default Schema (optional)</label>
                        <Input
                          placeholder="e.g. public"
                          value={sfSchema === "PUBLIC" ? "" : sfSchema}
                          onChange={(e) => setSfSchema(e.target.value)}
                          className="h-9 font-mono text-xs"
                        />
                      </div>
                    )}
                    {selectedDB === "snowflake" && (
                      <div className="space-y-1">
                        <label className="text-[11px] text-muted-foreground">Role (optional)</label>
                        <Input
                          placeholder="e.g. ANALYST_ROLE"
                          value={sfRole}
                          onChange={(e) => setSfRole(e.target.value)}
                          className="h-9 font-mono text-xs"
                        />
                      </div>
                    )}
                    {selectedDB !== "snowflake" && (
                      <div className="space-y-1">
                        <label className="text-[11px] text-muted-foreground">Unix Socket Path (optional)</label>
                        <Input
                          placeholder={
                            selectedDB === "mysql"
                              ? "/var/run/mysqld/mysqld.sock"
                              : "/tmp/.s.PGSQL.5432"
                          }
                          value={socketPath}
                          onChange={(e) => setSocketPath(e.target.value)}
                          className="h-9 font-mono text-xs"
                        />
                      </div>
                    )}
                    <div className="space-y-1">
                      <label className="text-[11px] text-muted-foreground">Charset / Encoding</label>
                      <Input
                        placeholder={selectedDB === "mysql" ? "utf8mb4" : "UTF8"}
                        value={charset}
                        onChange={(e) => setCharset(e.target.value)}
                        className="h-9 font-mono text-xs"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px] text-muted-foreground">Connect Timeout (sec)</label>
                      <Input
                        type="number"
                        min={1}
                        max={120}
                        placeholder="10"
                        value={connectTimeoutSec}
                        onChange={(e) => setConnectTimeoutSec(e.target.value)}
                        className="h-9 font-mono text-xs"
                      />
                    </div>
                  </div>

                  {selectedDB === "mysql" && (
                    <label className="flex items-center gap-2 text-[11px] text-muted-foreground cursor-pointer">
                      <input
                        type="checkbox"
                        checked={allowPublicKeyRetrieval}
                        onChange={(e) => setAllowPublicKeyRetrieval(e.target.checked)}
                      />
                      <span>
                        Allow public key retrieval (<code className="font-mono">caching_sha2_password</code> fix for local MySQL 8+)
                      </span>
                    </label>
                  )}

                  <div className="space-y-1">
                    <label className="text-[11px] text-muted-foreground">Extra URI Query Parameters (optional)</label>
                    <Input
                      placeholder="e.g. application_name=datalens&timezone=UTC"
                      value={extraParams}
                      onChange={(e) => setExtraParams(e.target.value)}
                      className="h-9 font-mono text-xs"
                    />
                  </div>
                </div>
              )}
            </div>

            {previewUri && (
              <div className="p-2.5 rounded-lg bg-muted/40 border border-border/60 text-[11px] font-mono text-muted-foreground break-all">
                <span className="uppercase text-[9px] font-bold tracking-wider mr-2 text-primary">
                  Preview:
                </span>
                {previewUri}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-2 p-5 rounded-xl border bg-card/60">
            <label className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
              <Link2 className="w-3.5 h-3.5" /> {activeMeta.name} Connection URI *
            </label>
            <Input
              placeholder={activeMeta.uriExample}
              value={connString}
              onChange={(e) => setConnString(e.target.value)}
              className="h-11 font-mono text-xs"
            />
            <p className="text-[11px] text-muted-foreground">
              Tip: If your password contains <code>@</code>, <code>#</code>, or <code>/</code>, switch to <strong>Host &amp; Credentials</strong> to auto-encode it safely.
            </p>
          </div>
        )}

        <p className="text-[11px] text-muted-foreground px-1">
          Encrypted at rest with AES-256-GCM. Passwords and row-level data are never exposed to the browser or AI providers.
        </p>

        {/* Optional Custom Neo4j Graph DB (SQL sources only) */}
        {inputMode !== "spreadsheet" && (
        <div className="border rounded-xl overflow-hidden bg-card/50">
          <button
            type="button"
            onClick={() => setShowCustomNeo4j((v) => !v)}
            className="w-full flex items-center justify-between px-4 py-3 text-left hover:bg-muted/30 transition-colors"
          >
            <div className="flex items-center gap-2">
              <Network className="w-4 h-4 text-primary shrink-0" />
              <div>
                <span className="text-xs font-semibold inline-flex items-center gap-1.5">
                  Custom Neo4j Graph Database (Optional)
                  <InfoTip label="Optional BYO-Graph: if left empty, DataLens automatically creates an isolated graph database or namespace for this connection." />
                </span>
                <p className="text-[11px] text-muted-foreground">
                  Leave blank — DataLens will automatically provision an isolated Neo4j graph for this database.
                </p>
              </div>
            </div>
            {showCustomNeo4j ? (
              <ChevronDown className="w-4 h-4 text-muted-foreground shrink-0" />
            ) : (
              <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
            )}
          </button>

          {showCustomNeo4j && (
            <div className="px-4 pb-4 pt-3 border-t space-y-3">
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">
                  Neo4j Connection URI
                </label>
                <Input
                  placeholder="e.g. neo4j+s://a1b2c3d4.databases.neo4j.io or bolt://localhost:7687"
                  value={neo4jUri}
                  onChange={(e) => setNeo4jUri(e.target.value)}
                  className="h-9 font-mono text-xs"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-muted-foreground">
                    Neo4j Username
                  </label>
                  <Input
                    autoComplete="off"
                    placeholder="e.g. neo4j"
                    value={neo4jUser}
                    onChange={(e) => setNeo4jUser(e.target.value)}
                    className="h-9 font-mono text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-muted-foreground">
                    Neo4j Password
                  </label>
                  <div className="relative">
                    <Input
                      type={showNeoPassword ? "text" : "password"}
                      autoComplete="new-password"
                      placeholder="e.g. neo4j_password"
                      value={neo4jPassword}
                      onChange={(e) => setNeo4jPassword(e.target.value)}
                      className="h-9 font-mono text-xs pr-9"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNeoPassword((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                      aria-label={showNeoPassword ? "Hide Neo4j password" : "Show Neo4j password"}
                    >
                      {showNeoPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-muted-foreground">
                    Database (Optional)
                  </label>
                  <Input
                    placeholder="e.g. neo4j"
                    value={neo4jDatabase}
                    onChange={(e) => setNeo4jDatabase(e.target.value)}
                    className="h-9 font-mono text-xs"
                  />
                </div>
              </div>
            </div>
          )}
        </div>
        )}

        {/* Automatic AI Enrichment Toggle */}
        <label className="flex items-start gap-3 p-3.5 rounded-xl border bg-muted/20 cursor-pointer">
          <input
            type="checkbox"
            checked={autoEnrichAi}
            onChange={(e) => setAutoEnrichAi(e.target.checked)}
            className="mt-1"
          />
          <div className="text-xs">
            <span className="font-semibold">
              Automatically build AI Data Dictionary &amp; Vector Index
            </span>
            <p className="text-muted-foreground mt-0.5">
              Runs metadata-only enrichment (zero raw row values sent to AI) and indexes everything for Hybrid RAG Chat &amp; Text-to-SQL immediately.
            </p>
          </div>
        </label>

        {error && (
          <div className="p-3 text-xs bg-destructive/10 border border-destructive/20 text-destructive rounded-lg flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {isConnecting && scanProgress && (
          <OnboardingProgressCard
            progress={scanProgress}
            stages={
              inputMode === "spreadsheet"
                ? ["Parse Sheets", "Create Tables", "PK/FK Lineage", "AI & Vectors"]
                : ["Validate", "Scan Schema", "Save Snapshot", "AI Analysis"]
            }
          />
        )}

        {steps.length > 0 && (
          <div className="border rounded-xl p-4 bg-card space-y-3">
            <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
              Initialization Summary
            </p>
            {steps.map((s) => (
              <div key={s.step} className="flex items-start gap-2 text-xs">
                {s.status === "ok" ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                ) : s.status === "warning" ? (
                  <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                ) : s.status === "error" ? (
                  <AlertTriangle className="w-4 h-4 text-destructive shrink-0 mt-0.5" />
                ) : (
                  <span className="w-4 h-4 shrink-0 text-center text-muted-foreground">—</span>
                )}
                <div>
                  <span className="font-semibold uppercase text-[10px] mr-1.5">{s.step}:</span>
                  <span className="text-muted-foreground">{s.detail}</span>
                </div>
              </div>
            ))}

            {connectedId && (
              <Button
                className="w-full mt-3"
                onClick={() =>
                  router.push(`/dashboard/tables/${encodeURIComponent(connectedId)}`)
                }
              >
                Open Connected Workspace <ArrowRight className="ml-2 w-4 h-4" />
              </Button>
            )}
          </div>
        )}

        {inputMode !== "bridge" && (
        <ActionTooltip
          label="Validates connection, scans metadata only (zero rows), stores encrypted credentials, builds graph & quality report, and optionally enriches AI docs."
        >
          <Button
            className="w-full h-12 text-base font-medium"
            disabled={!canSubmit}
            onClick={handleConnect}
          >
            {isConnecting ? (
              <>
                <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                {inputMode === "spreadsheet"
                  ? "Importing Tables & Building Intelligence..."
                  : "Scanning Metadata & Analyzing Structure..."}
              </>
            ) : (
              <>
                {inputMode === "spreadsheet"
                  ? "Import & Build Intelligence"
                  : "Scan & Review Understanding"}{" "}
                <ArrowRight className="ml-2 w-5 h-5" />
              </>
            )}
          </Button>
        </ActionTooltip>
        )}
        {!session && (
          <p className="text-xs text-center text-destructive">
            You must be signed in to save connections.
          </p>
        )}
      </div>
        </>
      )}

      {/* Already-Scanned Database Popup */}
      <Dialog
        open={Boolean(existingMatch)}
        onOpenChange={(open) => {
          if (!open) {
            setExistingMatch(null);
            setPendingUri(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <Database className="w-4 h-4 text-primary" />
              Database Already Scanned
            </DialogTitle>
            <DialogDescription className="text-xs leading-relaxed pt-1">
              This database is already connected in your account. Choose whether to continue to your existing workspace, run a quick metadata refresh, or perform a full rescan.
            </DialogDescription>
          </DialogHeader>

          {existingMatch && (
            <div className="rounded-xl border border-border/70 bg-muted/40 p-3.5 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-foreground truncate">
                  {existingMatch.name}
                </span>
                <span className="text-[10px] font-medium uppercase px-2 py-0.5 rounded-md bg-background border border-border/60 text-muted-foreground shrink-0">
                  {existingMatch.provider} · {existingMatch.environment}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground tabular-nums">
                <span>{existingMatch.tableCount} tables/views</span>
                <span>Snapshot v{existingMatch.latestScanVersion}</span>
                <span>
                  {existingMatch.lastScannedAt
                    ? `Scanned ${new Date(existingMatch.lastScannedAt).toLocaleDateString()}`
                    : "Previously connected"}
                </span>
              </div>
            </div>
          )}

          <div className="space-y-1.5 text-[11px] text-muted-foreground px-0.5">
            <p><span className="font-medium text-foreground">Continue</span> — open immediately using existing metadata and docs.</p>
            <p><span className="font-medium text-foreground">Refresh</span> — sync schema changes, graph, quality, and vector index (keeps existing AI docs).</p>
            <p><span className="font-medium text-foreground">Rescan</span> — full rescan including AI Data Dictionary regeneration (preserves approved edits).</p>
          </div>

          <DialogFooter className="flex-col sm:flex-row gap-2 pt-2">
            <ActionTooltip label="Quick sync: updates schema, graph, quality & index without regenerating AI docs">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="gap-1.5 rounded-lg"
                onClick={() => pendingUri && runConnectPipeline(pendingUri, "refresh")}
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Refresh
              </Button>
            </ActionTooltip>

            <ActionTooltip label="Full rescan: updates schema, graph, quality, AI docs & index">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="gap-1.5 rounded-lg"
                onClick={() => pendingUri && runConnectPipeline(pendingUri, "rescan")}
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Rescan
              </Button>
            </ActionTooltip>

            <ActionTooltip label="Jump directly to the existing workspace with zero waiting">
              <Button
                type="button"
                size="sm"
                className="gap-1.5 rounded-lg"
                onClick={handleContinueExisting}
              >
                Continue
                <ArrowRight className="w-3.5 h-3.5" />
              </Button>
            </ActionTooltip>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
