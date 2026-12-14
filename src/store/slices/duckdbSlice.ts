import type { StateCreator } from "@/store/createStore";
import {
  builtInWasmConnection,
  closeAllSessions,
  openSession,
  requireLocalDuckSession,
  WASM_CONNECTION_ID,
} from "@/services/engine";
import type { DuckStoreState, DuckdbSlice, ConnectionProvider } from "../types";
import { localHandles, mergeConnections, toCurrentConnection } from "./connectionSlice";
import { getSetting } from "@/services/persistence/repositories/settingsRepository";
import { clampMaxResultRows, DEFAULT_MAX_RESULT_ROWS } from "./querySlice";
import { getDefaultTable, loadAppConfig } from "@/lib/appConfig";
import {
  loadLocalRangeReadsPreference,
  loadRangeReadsPreference,
} from "@/services/duckdb/rangeReads";
import { toast } from "svelte-sonner";

export const DEFAULT_DUCKDB_MEMORY_LIMIT_MB = 4096;
export const MIN_DUCKDB_MEMORY_LIMIT_MB = 256;
export const MAX_DUCKDB_MEMORY_LIMIT_MB = 16384;

const LOCAL_PREF_KEYS = {
  memory_limit_mb: "duck-ui-memory-limit-mb",
  max_result_rows: "duck-ui-max-result-rows",
} as const;

export type LocalDuckdbPrefKey = keyof typeof LOCAL_PREF_KEYS;

export function clampDuckdbMemoryLimitMb(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_DUCKDB_MEMORY_LIMIT_MB;
  return Math.max(
    MIN_DUCKDB_MEMORY_LIMIT_MB,
    Math.min(MAX_DUCKDB_MEMORY_LIMIT_MB, Math.floor(value))
  );
}

export function readLocalDuckdbPreference(key: LocalDuckdbPrefKey): number | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(LOCAL_PREF_KEYS[key]);
    if (!raw) return null;
    const parsed = Number(JSON.parse(raw));
    return Number.isFinite(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function writeLocalDuckdbPreference(key: LocalDuckdbPrefKey, value: number): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(LOCAL_PREF_KEYS[key], JSON.stringify(value));
  } catch {
    // Storage quota or privacy mode; ignore persistence failure.
  }
}

export const createDuckdbSlice: StateCreator<DuckStoreState, [], [], DuckdbSlice> = (set, get) => ({
  db: null,
  connection: null,
  isInitialized: false,
  isLoading: false,
  error: null,
  currentDatabase: "memory",

  initialize: async () => {
    console.info(`[DuckDB] crossOriginIsolated: ${self.crossOriginIsolated}`);
    // Load the build-time manifest first so kiosk UI flags are resolved before
    // the app renders (no flash of management panels on a locked-down deploy).
    await loadAppConfig();
    const initialConnections: ConnectionProvider[] = [];

    const {
      DUCK_UI_EXTERNAL_CONNECTION_NAME: externalConnectionName = "",
      DUCK_UI_EXTERNAL_HOST: externalHost = "",
      DUCK_UI_EXTERNAL_PORT: externalPort = "",
      DUCK_UI_EXTERNAL_USER: externalUser = "",
      DUCK_UI_EXTERNAL_PASS: externalPass = "",
      DUCK_UI_EXTERNAL_API_KEY: externalApiKey = "",
      DUCK_UI_EXTERNAL_DATABASE_NAME: externalDatabaseName = "",
    } = window.env || {};

    const wasmProvider: ConnectionProvider = {
      environment: "APP",
      id: WASM_CONNECTION_ID,
      name: "WASM",
      scope: "WASM",
    };

    initialConnections.push(wasmProvider);

    if (externalConnectionName && externalHost && externalPort) {
      initialConnections.push({
        environment: "ENV",
        id: externalConnectionName,
        name: externalConnectionName,
        scope: "External",
        host: externalHost,
        port: Number(externalPort),
        user: externalUser,
        password: externalPass,
        apiKey: externalApiKey,
        database: externalDatabaseName,
        authMode: externalApiKey ? "api_key" : externalUser ? "password" : "none",
      });
    }

    // The profile usually loads first and has already put its saved
    // connections here; keep them behind the built-in ones.
    set((state) => ({
      connectionList: {
        connections: mergeConnections(initialConnections, state.connectionList?.connections ?? []),
      },
    }));

    if (initialConnections.length === 0) {
      set({ isLoading: false, isInitialized: true });
      return;
    }

    // Before any engine runs a statement: each applies it on its first one.
    const bootProfileId = get().currentProfileId;
    if (bootProfileId) await loadRangeReadsPreference(bootProfileId);
    else loadLocalRangeReadsPreference();

    // The in-browser engine always boots, even when an external connection is
    // the one that ends up active: file import, deep links and parquet export
    // all need it, and it is what the app falls back to.
    const session = await openSession(builtInWasmConnection());
    const { connection } = requireLocalDuckSession(session).local;

    if (Array.isArray(get().tabs) && get().tabs.length === 0) {
      const defaultTable = getDefaultTable();
      if (defaultTable && typeof get().openTableTab === "function") {
        get().openTableTab(defaultTable.database, defaultTable.schema, defaultTable.table);
      }
    }

    set({
      ...localHandles(session),
      currentSession: session,
      currentConnection: toCurrentConnection(wasmProvider),
      isInitialized: true,
      currentDatabase: "memory",
    });

    // Engine tuning and extensions run on the shared connection. Each step is
    // best-effort: an offline browser still gets working basic SQL.
    const failedExtensions: string[] = [];

    try {
      await connection.query(`SET enable_http_metadata_cache=true`);
    } catch {
      console.warn("[DuckDB] Failed to set enable_http_metadata_cache");
    }

    const profileId = get().currentProfileId;

    try {
      let memoryLimitMb = DEFAULT_DUCKDB_MEMORY_LIMIT_MB;
      if (profileId) {
        const raw = await getSetting(profileId, "duckdb", "memory_limit_mb");
        if (raw) {
          const parsed = Number(JSON.parse(raw));
          if (
            Number.isFinite(parsed) &&
            parsed >= MIN_DUCKDB_MEMORY_LIMIT_MB &&
            parsed <= MAX_DUCKDB_MEMORY_LIMIT_MB
          ) {
            memoryLimitMb = Math.floor(parsed);
          }
        }
      } else {
        const localMemory = readLocalDuckdbPreference("memory_limit_mb");
        if (localMemory !== null) {
          memoryLimitMb = clampDuckdbMemoryLimitMb(localMemory);
        }
      }
      await connection.query(`SET memory_limit='${memoryLimitMb}MB'`);
    } catch {
      console.warn("[DuckDB] Failed to set memory_limit");
    }

    // Result-row ceiling is enforced in JS by the engine layer, not by DuckDB,
    // so it only has to reach the store.
    try {
      let maxResultRows = DEFAULT_MAX_RESULT_ROWS;
      if (profileId) {
        const raw = await getSetting(profileId, "duckdb", "max_result_rows");
        if (raw) {
          const parsed = Number(JSON.parse(raw));
          if (Number.isFinite(parsed)) maxResultRows = clampMaxResultRows(parsed);
        }
      } else {
        const localMaxRows = readLocalDuckdbPreference("max_result_rows");
        if (localMaxRows !== null) {
          maxResultRows = clampMaxResultRows(localMaxRows);
        }
      }
      set({ maxResultRows });
    } catch {
      console.warn("[DuckDB] Failed to read max_result_rows");
    }

    // No arrow here: Arrow IPC goes through the engine's own insert, and the
    // extension of that name provides no reader in DuckDB WASM.
    for (const ext of ["parquet", "ducklake"]) {
      try {
        await connection.query(`INSTALL ${ext}`);
        if (ext === "ducklake") {
          await connection.query(`LOAD ${ext}`);
        }
      } catch {
        console.warn(`[DuckDB] Failed to install ${ext} extension`);
        failedExtensions.push(ext);
      }
    }

    if (failedExtensions.length > 0) {
      toast.warning(
        `Some extensions failed to load (${failedExtensions.join(", ")}). You may be offline — basic SQL features still work.`
      );
    }

    // Before the catalog loads, so remote databases show up in it. A server
    // that is down marks its attachment failed and does not hold up the boot.
    try {
      await get().restoreQuackAttachments();
    } catch (error) {
      console.warn("[Quack] Failed to restore attachments:", error);
    }

    // An ENV-configured external server takes over as the active connection.
    // The WASM provider is always pushed first, so index 0 is never it.
    // Otherwise the connection that was active before the reload comes back,
    // when the profile still has it (a live session peer never does).
    const envConnection = initialConnections.find((c) => c.environment === "ENV");
    const savedId = get().savedConnectionId;
    const saved =
      !envConnection && savedId && savedId !== WASM_CONNECTION_ID
        ? get().connectionList.connections.find(
            (c) => c.id === savedId && c.environment !== "SESSION"
          )
        : undefined;
    if (envConnection) {
      await get().setCurrentConnection(envConnection.id);
    } else if (saved) {
      await get().setCurrentConnection(saved.id);
      if (get().currentConnection?.id !== saved.id) {
        // Reconnect failed (server down, file locked): the warning is shown
        // and the workspace stays on WASM, whose catalog still has to load.
        set({ currentDatabase: "memory" });
        await get().fetchDatabasesAndTablesInfo();
      }
    } else {
      await get().fetchDatabasesAndTablesInfo();
    }

    if (
      Array.isArray(get().tabs) &&
      get().tabs.length === 0 &&
      typeof get().createTab === "function"
    ) {
      get().createTab("sql", "", "Query 1");
    }
  },

  cleanup: async () => {
    try {
      await closeAllSessions();
    } finally {
      set({
        db: null,
        connection: null,
        currentSession: null,
        isInitialized: false,
        databases: [],
        currentDatabase: "memory",
        error: null,
        queryHistory: [],
        tabs: [],
        activeTabId: null,
        otherPaneTabId: null,
        currentConnection: null,
      });
    }
  },
});
