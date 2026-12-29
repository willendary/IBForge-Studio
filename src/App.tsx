import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  Terminal,
  Table2,
  Network,
  GitCompare,
  FileCode2,
  Blocks,
  Download,
  HardDrive,
  Search,
  LayoutGrid,
  Cpu,
  Activity,
  BookOpen,
  RotateCw,
  Pin,
  PinOff,
  FolderOpen,
  Save,
  AlertTriangle,
  RotateCcw,
  Minimize2,
  Code2,
  Database,
  HeartPulse,
} from 'lucide-react';
import {
  DatabaseFolder,
  DatabaseFolderColor,
  FirebirdDatabase,
  IsolationLevel,
  MetadataVersionEntry,
  QueryResult,
  ScheduledTask,
  SqlHistoryItem,
  TraceEvent,
  TransactionState,
} from './engine/types';
import {
  deleteSavedDatabasePassword,
  desktopCancelQuery,
  desktopCommit,
  desktopConnect,
  desktopDisconnect,
  desktopLoadMetadata,
  desktopLoadMetadataCategory,
  desktopQuery,
  desktopRefreshStats,
  desktopRollback,
  desktopRunScript,
  desktopSetTransactionOptions,
  emptyQueryResult,
  getDesktopFirebird,
  getSavedDatabasePassword,
  revealDatabaseInExplorer,
  saveDatabasePassword,
} from './engine/desktopFirebird';
import {
  buildDropObjectDdl,
  clearDatabaseMetadata,
  createEmptyDatabaseProfile,
  describeRdbDependentType,
  getObjectCategoryLabel,
  isPlaceholderDatabase,
  mergeMetadataIntoDatabase,
  normalizeStoredDatabases,
  normalizeStoredFolders,
  quoteSqlIdentifier,
} from './engine/databaseProfile';
import {
  APP_VERSION,
  EMPTY_UPDATE_DOWNLOAD_STATE,
  ReleaseInfo,
  UpdateDownloadState,
  UpdaterConfig,
  compareSemver,
  isValidGithubRepo,
  loadUpdaterConfig,
  parseGitHubRelease,
} from './engine/autoUpdater';
import { MenuBar, IdeToolAction } from './components/MenuBar';
import { DatabaseExplorer, ObjectCategory } from './components/DatabaseExplorer';
import { GridApplyOutcome, SqlEditorTab } from './components/SqlEditorTab';
import { GridDmlStatement } from './engine/gridEditEngine';
import { TableEditorTab } from './components/TableEditorTab';
import { ObjectEditorTab } from './components/ObjectEditorTab';
import { AiChatPanel } from './components/AiChatPanel';
import { ActiveEditorContext, ActiveWorkspaceContext } from './engine/aiDbContext';
import {
  generateProcedureDDL,
  generateTriggerDDL,
  generateViewDDL,
} from './engine/ddlGenerator';
import { DatabaseDesignerTab } from './components/DatabaseDesignerTab';
import { QueryBuilderTab } from './components/QueryBuilderTab';
import { ScriptExecutiveTab } from './components/ScriptExecutiveTab';
import { IbeBlockTab } from './components/IbeBlockTab';
import { DatabaseComparerTab } from './components/DatabaseComparerTab';
import { ExtractMetadataTab } from './components/ExtractMetadataTab';
import { ServicesTab, ServiceSubView } from './components/ServicesTab';
import { MetadataSearchTab } from './components/MetadataSearchTab';
import { DbaSuiteTab, DbaSubTab } from './components/DbaSuiteTab';
import { DataEngineeringTab, EngineeringSubTab } from './components/DataEngineeringTab';
import { UpdateModal } from './components/UpdateModal';
import { SplashScreen } from './components/SplashScreen';
import { WhatsNewModal } from './components/WhatsNewModal';
import { CommandPaletteModal } from './components/CommandPaletteModal';
import { AccessibleDialog } from './components/AccessibleDialog';
import { CrudGeneratorModal } from './components/CrudGeneratorModal';
import {
  buildSessionLostSummary,
  getReconnectDelayMs,
  isConnectionLostError,
  isWriteOrDmlStatement,
  SessionHealthEntry,
} from './engine/sessionRecovery';
import {
  extractFirebirdMajorVersion,
  trackTelemetryEvent,
} from './engine/telemetry';
import { WHATS_NEW_STORAGE_KEY } from './data/changelog';
import {
  BlobViewerModal,
  ConfirmDropObjectModal,
  ConnectDbModal,
  CreateObjectModal,
  DesktopInfoModal,
  DropDependencyItem,
  FirebirdCredentialsInput,
  PrivacyTelemetryModal,
  RegisterDbModal,
  SystemPreferencesModal,
} from './components/Modals';
import {
  AiAssistantModal,
  KeybindingsModal,
  LogsDiagnosticsModal,
} from './components/SystemToolsModals';
import {
  loadStartupPrefs,
  resolveAutoConnectTarget,
  sanitizeLastConnectedDb,
  saveStartupPrefs,
  StartupPrefs,
} from './engine/startupPrefs';
import { SavedQueriesPanel } from './components/SavedQueriesPanel';
import { ExecutionHistoryPanel } from './components/ExecutionHistoryPanel';
import { SnippetsModal } from './components/SnippetsModal';
import { CelebrationBurst, SpotlightCard } from './components/VisualEffects';
import {
  loadVisualPrefs,
  resolveEffectiveFxLevel,
  saveVisualPrefs,
  VisualPrefs,
} from './engine/visualPrefs';
import {
  loadCustomSnippets,
  saveCustomSnippets,
  SqlSnippet,
} from './engine/snippets';
import { base64ToBytes, decodeSqlBytes, SqlFileEncoding } from './engine/sqlFileEncoding';
import { openLocalSqlFile, readDroppedSqlFile, saveLocalSqlFile } from './engine/desktopFiles';
import {
  exportConnectionsToJson,
  mergeImportedConnections,
  parseConnectionsImportJson,
} from './engine/connectionsTransfer';
import {
  getIbexpertBridge,
  mergeIbexpertConnections,
} from './engine/ibexpertImport';
import {
  createSavedQuery,
  loadSavedQueries,
  persistSavedQueries,
  SavedQueryItem,
} from './engine/savedQueries';
import {
  clampAiPanelWidth,
  clampExplorerWidth,
  DEFAULT_AI_PANEL_WIDTH,
  DEFAULT_EXPLORER_WIDTH,
  getTabsToCloseOthers,
  getTabsToCloseRight,
  loadWorkspaceLayoutPrefs,
  reorderTabs,
  saveWorkspaceLayoutPrefs,
  toggleTabPinned,
  WorkspaceLayoutPrefs,
} from './engine/workspaceLayout';
import { downloadTextFile } from './utils/exportUtils';
import {
  getTabDbId,
  loadWorkspaceSessionStore,
  mergeRestoredDatabaseTabs,
  PersistedWorkspaceTab,
  saveWorkspaceSessionStore,
  serializeRuntimeTab,
  updateSessionStoreFromWorkspace,
  WorkspaceSessionStore,
} from './engine/workspaceSession';
import {
  addSqlSubTab,
  closeSqlSubTab,
  ensureSqlSubTabs,
  patchSqlSubTab,
  SqlSubTab,
} from './engine/sqlSubTabs';

type WorkspaceTab =
  | {
      id: string;
      kind: 'SQL';
      title: string;
      dbId: string;
      sql: string;
      executedSql?: string;
      result: QueryResult | null;
      pinned?: boolean;
      filePath?: string;
      fileName?: string;
      encoding?: SqlFileEncoding;
      savedSql?: string;
      rawBase64?: string;
      dirty?: boolean;
      subTabs?: SqlSubTab[];
      activeSubTabId?: string;
    }
  | { id: string; kind: 'TABLE'; title: string; dbId: string; tableName: string; pinned?: boolean }
  | {
      id: string;
      kind: 'OBJECT';
      title: string;
      dbId: string;
      category: ObjectCategory;
      objectName: string;
      pinned?: boolean;
      draftSource?: string;
      dirty?: boolean;
    }
  | { id: string; kind: 'DESIGNER'; title: string; dbId: string; pinned?: boolean }
  | { id: string; kind: 'QUERY_BUILDER'; title: string; dbId: string; pinned?: boolean }
  | { id: string; kind: 'SCRIPT_EXEC'; title: string; dbId: string; initialScript?: string; pinned?: boolean }
  | { id: string; kind: 'IBEBLOCK'; title: string; dbId: string; pinned?: boolean }
  | { id: string; kind: 'COMPARER'; title: string; initialMode: 'SCHEMA' | 'DATA'; pinned?: boolean }
  | { id: string; kind: 'EXTRACT'; title: string; dbId: string; pinned?: boolean }
  | { id: string; kind: 'SERVICES'; title: string; dbId: string; initialView: ServiceSubView; pinned?: boolean }
  | { id: string; kind: 'SEARCH'; title: string; dbId: string; pinned?: boolean }
  | { id: string; kind: 'DBA_SUITE'; title: string; dbId: string; initialSubTab: DbaSubTab; pinned?: boolean }
  | { id: string; kind: 'DATA_ENG'; title: string; dbId: string; initialSubTab: EngineeringSubTab; pinned?: boolean };

const INITIAL_SQL = `SELECT
  c.ID,
  c.NOME,
  c.CIDADE,
  c.UF,
  COUNT(p.ID) AS QTD_PEDIDOS,
  COALESCE(SUM(p.VALOR_TOTAL), 0) AS TOTAL_COMPRAS
FROM CLIENTES c
LEFT JOIN PEDIDOS p ON p.CLIENTE_ID = c.ID
WHERE c.ATIVO = 'S'
GROUP BY c.ID, c.NOME, c.CIDADE, c.UF
ORDER BY TOTAL_COMPRAS DESC;`;

const STORAGE_KEY = 'ibforge_studio_workspace_v1';

function hydratePersistedTab(t: PersistedWorkspaceTab): WorkspaceTab {
  switch (t.kind) {
    case 'SQL': {
      const hydratedSubs: SqlSubTab[] | undefined = t.subTabs?.length
        ? t.subTabs.map((s) => ({
            ...s,
            result: null,
            savedSql: s.filePath || s.fileName ? s.sql : undefined,
            dirty: false,
          }))
        : undefined;
      const ensured = ensureSqlSubTabs(t.sql, hydratedSubs, t.activeSubTabId, {
        filePath: t.filePath,
        fileName: t.fileName,
        encoding: t.encoding === 'WIN1252' ? 'WIN1252' : 'UTF-8',
        savedSql: t.filePath || t.fileName ? t.sql : undefined,
        dirty: false,
      });
      return {
        id: t.id,
        kind: 'SQL',
        title: t.title,
        dbId: t.dbId,
        sql: ensured.active.sql,
        result: null,
        pinned: Boolean(t.pinned),
        filePath: ensured.active.filePath,
        fileName: ensured.active.fileName,
        encoding: ensured.active.encoding === 'WIN1252' ? 'WIN1252' : 'UTF-8',
        savedSql: ensured.active.savedSql,
        dirty: false,
        subTabs: ensured.subTabs,
        activeSubTabId: ensured.activeSubTabId,
      };
    }
    case 'TABLE':
      return { id: t.id, kind: 'TABLE', title: t.title, dbId: t.dbId, tableName: t.tableName, pinned: Boolean(t.pinned) };
    case 'OBJECT':
      return {
        id: t.id,
        kind: 'OBJECT',
        title: t.title,
        dbId: t.dbId,
        category: t.category,
        objectName: t.objectName,
        pinned: Boolean(t.pinned),
      };
    case 'SERVICES':
      return {
        id: t.id,
        kind: 'SERVICES',
        title: t.title,
        dbId: t.dbId,
        initialView: t.initialView as ServiceSubView,
        pinned: Boolean(t.pinned),
      };
    case 'DBA_SUITE':
      return {
        id: t.id,
        kind: 'DBA_SUITE',
        title: t.title,
        dbId: t.dbId,
        initialSubTab: t.initialSubTab as DbaSubTab,
        pinned: Boolean(t.pinned),
      };
    case 'DATA_ENG':
      return {
        id: t.id,
        kind: 'DATA_ENG',
        title: t.title,
        dbId: t.dbId,
        initialSubTab: t.initialSubTab as EngineeringSubTab,
        pinned: Boolean(t.pinned),
      };
    case 'SCRIPT_EXEC':
      return {
        id: t.id,
        kind: 'SCRIPT_EXEC',
        title: t.title,
        dbId: t.dbId,
        initialScript: t.initialScript,
        pinned: Boolean(t.pinned),
      };
    case 'COMPARER':
      return {
        id: t.id,
        kind: 'COMPARER',
        title: t.title,
        initialMode: t.initialMode,
        pinned: Boolean(t.pinned),
      };
    default:
      return { ...(t as Exclude<WorkspaceTab, { kind: 'SQL' | 'TABLE' | 'OBJECT' | 'SERVICES' | 'DBA_SUITE' | 'DATA_ENG' | 'SCRIPT_EXEC' | 'COMPARER' }>) };
  }
}

function loadInitialWorkspaceBundle(
  fallbackDb: FirebirdDatabase,
  storedDbs: FirebirdDatabase[]
): { tabs: WorkspaceTab[]; activeTabId: string; sessionStore: WorkspaceSessionStore } {
  const sessionStore = loadWorkspaceSessionStore();
  const connectedSet = new Set(sessionStore.lastConnectedDbIds);
  const savedDbIds = new Set(
    Object.entries(sessionStore.perDbSessions)
      .filter(([, snap]) => snap.tabs.length > 0)
      .map(([dbId]) => dbId)
  );
  const knownDbIds = new Set(storedDbs.filter((d) => !isPlaceholderDatabase(d)).map((d) => d.id));

  // Keep standalone/unattached tabs (e.g. COMPARER or offline SQL drafts not belonging to a
  // previously-connected DB session that will reopen automatically upon connect — IBExpert style).
  const immediateTabs = sessionStore.openTabs
    .filter((t) => {
      if (t.kind === 'TABLE' || t.kind === 'OBJECT') return false;
      const tDb = getTabDbId(t);
      if (tDb && connectedSet.has(tDb) && knownDbIds.has(tDb)) return false;
      return true;
    })
    .map(hydratePersistedTab);

  if (immediateTabs.length > 0) {
    const validActive = immediateTabs.some((t) => t.id === sessionStore.activeTabId)
      ? sessionStore.activeTabId
      : immediateTabs[0].id;
    return { tabs: immediateTabs, activeTabId: validActive, sessionStore };
  }

  // If there are saved per-database sessions ready to reopen on connect, start on the clean
  // welcome screen so connecting restores them immediately without a stale starter SQL tab.
  const hasRestorableDbSession = Array.from(savedDbIds).some((id) => knownDbIds.has(id));
  if (hasRestorableDbSession) {
    return { tabs: [], activeTabId: '', sessionStore };
  }

  return {
    tabs: [
      {
        id: 'tab-sql-1',
        kind: 'SQL',
        title: `SQL Editor (${fallbackDb.alias})`,
        dbId: fallbackDb.id,
        sql: INITIAL_SQL,
        result: null,
      },
    ],
    activeTabId: 'tab-sql-1',
    sessionStore,
  };
}

function nowClock(): string {
  return new Date().toTimeString().slice(0, 8);
}

export default function App() {
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('ibforge_theme_v1') === 'dark';
    } catch {
      return false;
    }
  });
  const [databases, setDatabases] = useState<FirebirdDatabase[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        return normalizeStoredDatabases(parsed.databases);
      }
    } catch {
      // perfil vazio: o banco real deve ser registrado pelo usuário
    }
    return [createEmptyDatabaseProfile()];
  });

  const [databaseFolders, setDatabaseFolders] = useState<DatabaseFolder[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        return normalizeStoredFolders(parsed.databaseFolders);
      }
    } catch {
      // ignore
    }
    return [];
  });

  const [activeDbId, setActiveDbId] = useState<string>(() => databases[0]?.id || '');

  const [initialTabBundle] = useState(() =>
    loadInitialWorkspaceBundle(databases[0] || createEmptyDatabaseProfile(), databases)
  );
  const [tabs, setTabs] = useState<WorkspaceTab[]>(initialTabBundle.tabs);
  const [activeTabId, setActiveTabId] = useState<string>(initialTabBundle.activeTabId);
  const [sessionStore, setSessionStore] = useState<WorkspaceSessionStore>(initialTabBundle.sessionStore);
  const sessionStoreRef = useRef<WorkspaceSessionStore>(initialTabBundle.sessionStore);
  const tabsRef = useRef<WorkspaceTab[]>(initialTabBundle.tabs);
  const activeTabIdRef = useRef<string>(initialTabBundle.activeTabId);

  const [sqlHistory, setSqlHistory] = useState<SqlHistoryItem[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed.sqlHistory)) return parsed.sqlHistory;
      }
    } catch {
      // ignore
    }
    return [];
  });

  const [traceEvents, setTraceEvents] = useState<TraceEvent[]>([]);

  const [txMap, setTxMap] = useState<Record<string, TransactionState>>({});

  // Modals & Auto-Updater state
  const [showRegisterDb, setShowRegisterDb] = useState(false);
  const [registerDbFolderId, setRegisterDbFolderId] = useState<string | undefined>(undefined);
  const [editingDb, setEditingDb] = useState<FirebirdDatabase | null>(null);
  const [connectTarget, setConnectTarget] = useState<FirebirdDatabase | null>(null);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [connectBusy, setConnectBusy] = useState(false);
  const [connectingDbId, setConnectingDbId] = useState<string | null>(null);
  const [refreshingDbId, setRefreshingDbId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{
    dbId: string;
    category: ObjectCategory;
    objectName: string;
    ddl: string;
  } | null>(null);
  const [dropDeps, setDropDeps] = useState<DropDependencyItem[]>([]);
  const [dropLoadingDeps, setDropLoadingDeps] = useState(false);
  const [dropBusy, setDropBusy] = useState(false);
  const [dropError, setDropError] = useState<string | null>(null);
  const [showDesktopInfo, setShowDesktopInfo] = useState(false);
  const [showPrivacyTelemetry, setShowPrivacyTelemetry] = useState(false);
  const [showSystemPreferences, setShowSystemPreferences] = useState(false);
  const [showUpdateModal, setShowUpdateModal] = useState(false);
  const [showWhatsNew, setShowWhatsNew] = useState(false);
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [startupPrefs, setStartupPrefs] = useState<StartupPrefs>(() => loadStartupPrefs());
  const [workspaceHydrated, setWorkspaceHydrated] = useState(false);
  const [executingTabs, setExecutingTabs] = useState<Record<string, boolean>>({});
  const [showWebSplash, setShowWebSplash] = useState(() => {
    if (typeof window === 'undefined') return false;
    const forceSplash = new URLSearchParams(window.location.search).get('splash') === '1';
    if (forceSplash) return true;
    // In Electron desktop, the native frameless splash window handles startup animation.
    return !window.ibforgeDesktop;
  });
  const [appVersion, setAppVersion] = useState(APP_VERSION);
  const [updaterConfig, setUpdaterConfig] = useState<UpdaterConfig>(() => loadUpdaterConfig());
  const [detectedRelease, setDetectedRelease] = useState<ReleaseInfo | null>(null);
  const [updateDownload, setUpdateDownload] = useState<UpdateDownloadState>(EMPTY_UPDATE_DOWNLOAD_STATE);
  const showUpdateModalRef = useRef(false);
  const prevUpdateStatusRef = useRef<UpdateDownloadState['status']>('IDLE');
  const [systemClosedScreen, setSystemClosedScreen] = useState(false);
  const [updateBannerMsg, setUpdateBannerMsg] = useState<string | null>(null);

  const [metadataVersions, setMetadataVersions] = useState<MetadataVersionEntry[]>([]);

  const [scheduledTasks, setScheduledTasks] = useState<ScheduledTask[]>([]);

  const [createObjModal, setCreateObjModal] = useState<{ dbId: string; category: ObjectCategory } | null>(null);
  const [crudGeneratorTarget, setCrudGeneratorTarget] = useState<{ dbId: string; tableName: string } | null>(null);
  const [sessionHealthMap, setSessionHealthMap] = useState<Record<string, SessionHealthEntry>>({});
  const [blobModal, setBlobModal] = useState<{
    title: string;
    value: string;
    onSave?: (next: string) => void;
  } | null>(null);

  const hydratedRef = useRef(false);
  const autoConnectAttemptedRef = useRef(false);
  const startupPrefsRef = useRef(startupPrefs);
  startupPrefsRef.current = startupPrefs;
  const databasesRef = useRef(databases);
  databasesRef.current = databases;
  const databaseFoldersRef = useRef(databaseFolders);
  databaseFoldersRef.current = databaseFolders;
  const ibexpertAutoImportAttemptedRef = useRef(false);
  const txMapRef = useRef(txMap);
  txMapRef.current = txMap;
  const sessionHealthRef = useRef(sessionHealthMap);
  sessionHealthRef.current = sessionHealthMap;
  const latestWorkspacePayloadRef = useRef<string>('');
  const dirtyWorkspaceRef = useRef(false);

  useEffect(() => {
    saveStartupPrefs(startupPrefs);
  }, [startupPrefs]);

  // Show "What's New" once whenever a newer version is opened
  useEffect(() => {
    try {
      const lastSeen = localStorage.getItem(WHATS_NEW_STORAGE_KEY);
      if (!lastSeen || compareSemver(lastSeen, appVersion) < 0) {
        setShowWhatsNew(true);
      }
    } catch {
      // ignore storage errors
    }
  }, [appVersion]);

  const dismissWhatsNew = useCallback(() => {
    setShowWhatsNew(false);
    try {
      localStorage.setItem(WHATS_NEW_STORAGE_KEY, appVersion);
    } catch {
      // ignore
    }
  }, [appVersion]);

  // Workspace layout preferences (#9), Saved Queries (#54), Advanced Tabs (#5), Local .SQL files (#17)
  const [layoutPrefs, setLayoutPrefs] = useState<WorkspaceLayoutPrefs>(() => loadWorkspaceLayoutPrefs());
  const [isResizingExplorer, setIsResizingExplorer] = useState(false);
  const [isResizingAiPanel, setIsResizingAiPanel] = useState(false);
  const [queuedAiPrompt, setQueuedAiPrompt] = useState<{ id: string; text: string } | null>(null);
  const [aiConfigRevision, setAiConfigRevision] = useState(0);
  const [savedQueries, setSavedQueries] = useState<SavedQueryItem[]>(() => loadSavedQueries());
  const [sidebarView, setSidebarView] = useState<'EXPLORER' | 'FAVORITES' | 'HISTORY'>('EXPLORER');
  const [visualPrefs, setVisualPrefs] = useState<VisualPrefs>(() => loadVisualPrefs());
  const [zenMode, setZenMode] = useState(false);
  const [customSnippets, setCustomSnippets] = useState<SqlSnippet[]>(() => loadCustomSnippets());
  const [showSnippetsModal, setShowSnippetsModal] = useState(false);
  const [showLogsModal, setShowLogsModal] = useState(false);
  const [showKeybindingsModal, setShowKeybindingsModal] = useState(false);
  const [showAiModal, setShowAiModal] = useState(false);
  const [sqlSelectLimit, setSqlSelectLimit] = useState<number>(500);
  const [celebration, setCelebration] = useState<{ key: number; label: string }>({ key: 0, label: '' });
  const [closedTabsStack, setClosedTabsStack] = useState<WorkspaceTab[]>([]);
  const [draggedTabId, setDraggedTabId] = useState<string | null>(null);
  const [dragOverTabId, setDragOverTabId] = useState<string | null>(null);
  const [tabContextMenu, setTabContextMenu] = useState<{ tabId: string; x: number; y: number } | null>(null);
  const [pendingCloseTabId, setPendingCloseTabId] = useState<string | null>(null);
  const [isFileDragging, setIsFileDragging] = useState(false);
  const fileDragCounterRef = useRef(0);
  const importConnInputRef = useRef<HTMLInputElement | null>(null);

  const triggerCelebration = useCallback(
    (label: string) => {
      if (!visualPrefs.showCelebrations || visualPrefs.effectsLevel === 'OFF') return;
      setCelebration({ key: Date.now(), label });
    },
    [visualPrefs.showCelebrations, visualPrefs.effectsLevel]
  );

  useEffect(() => {
    saveVisualPrefs(visualPrefs);
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.accent = visualPrefs.accentTheme;
      const reducedMotion =
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      document.documentElement.dataset.fx = resolveEffectiveFxLevel(
        visualPrefs,
        reducedMotion
      ).toLowerCase();
    }
  }, [visualPrefs]);

  useEffect(() => {
    saveCustomSnippets(customSnippets);
  }, [customSnippets]);

  useEffect(() => {
    saveWorkspaceLayoutPrefs(layoutPrefs);
  }, [layoutPrefs]);

  useEffect(() => {
    persistSavedQueries(savedQueries);
  }, [savedQueries]);

  useEffect(() => {
    if (!tabContextMenu) return;
    const close = () => setTabContextMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [tabContextMenu]);

  useEffect(() => {
    tabsRef.current = tabs;
  }, [tabs]);

  useEffect(() => {
    activeTabIdRef.current = activeTabId;
  }, [activeTabId]);

  useEffect(() => {
    sessionStoreRef.current = sessionStore;
  }, [sessionStore]);

  const flushSessionStoreNow = useCallback(() => {
    const serializedTabs = tabsRef.current
      .map((t) => serializeRuntimeTab(t))
      .filter((t): t is PersistedWorkspaceTab => t !== null);
    const connectedIds = databasesRef.current
      .filter((d) => d.connected && !isPlaceholderDatabase(d))
      .map((d) => d.id);
    const nextStore = updateSessionStoreFromWorkspace(
      sessionStoreRef.current,
      serializedTabs,
      activeTabIdRef.current,
      connectedIds
    );
    sessionStoreRef.current = nextStore;
    saveWorkspaceSessionStore(nextStore);
    return nextStore;
  }, []);

  // Persist ALL open workspace tabs + per-database desktop sessions (IBExpert-style)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const nextStore = flushSessionStoreNow();
      setSessionStore(nextStore);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [tabs, activeTabId, databases, flushSessionStoreNow]);

  // Synchronous flush on window close so no open tab or unsaved SQL edit is ever lost
  useEffect(() => {
    const onUnload = () => {
      flushSessionStoreNow();
    };
    window.addEventListener('beforeunload', onUnload);
    window.addEventListener('pagehide', onUnload);
    return () => {
      window.removeEventListener('beforeunload', onUnload);
      window.removeEventListener('pagehide', onUnload);
    };
  }, [flushSessionStoreNow]);

  // Sync theme class on <html> and persist preference across restarts
  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    try {
      localStorage.setItem('ibforge_theme_v1', darkMode ? 'dark' : 'light');
    } catch {
      // ignore storage errors
    }
  }, [darkMode]);

  useEffect(() => {
    showUpdateModalRef.current = showUpdateModal;
  }, [showUpdateModal]);

  // Keep updater download progress subscribed at App level so closing UpdateModal never loses progress
  useEffect(() => {
    if (!window.ibforgeDesktop?.updater) return;
    const unsub = window.ibforgeDesktop.updater.onDownloadProgress((p) => {
      setUpdateDownload((prev) => {
        const nextStatus = p.status || (p.percent >= 100 && p.filePath ? 'READY' : 'DOWNLOADING');
        const nextVersion = p.version || prev.version;
        if (
          prevUpdateStatusRef.current === 'DOWNLOADING' &&
          nextStatus === 'READY' &&
          !showUpdateModalRef.current
        ) {
          setUpdateBannerMsg(
            `Atualização v${nextVersion || ''} baixada em segundo plano! Clique em "Reiniciar p/ v${nextVersion || ''}" no topo quando quiser instalar.`
          );
        }
        prevUpdateStatusRef.current = nextStatus;
        return {
          status: nextStatus,
          version: nextVersion,
          fileName: p.fileName || prev.fileName,
          filePath: p.filePath || prev.filePath,
          percent: p.percent,
          transferredBytes: p.transferredBytes,
          totalBytes: p.totalBytes || prev.totalBytes,
          error: p.error || '',
        };
      });
    });
    return unsub;
  }, []);

  // Sync with Electron disk cache / in-flight download whenever a release is detected
  useEffect(() => {
    const updater = window.ibforgeDesktop?.updater;
    if (!updater?.getDownloadState || !detectedRelease?.hasUpdate) return;
    let cancelled = false;
    const fileName = detectedRelease.assetName || `IBForge-Studio-${detectedRelease.latestVersion}-Setup.exe`;
    void updater
      .getDownloadState({
        fileName,
        version: detectedRelease.latestVersion,
        expectedSize: detectedRelease.assetSizeBytes,
      })
      .then((state) => {
        if (cancelled || !state) return;
        if (state.status !== 'IDLE') {
          prevUpdateStatusRef.current = state.status;
          setUpdateDownload(state);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [detectedRelease]);

  const handleStartUpdateDownload = useCallback(async (release: ReleaseInfo) => {
    const fileName = release.assetName || `IBForge-Studio-${release.latestVersion}-Setup.exe`;
    const totalSize = release.assetSizeBytes || 68_420_000;

    if (window.ibforgeDesktop?.updater && release.assetDownloadUrl) {
      setUpdateDownload((prev) => {
        if (prev.status === 'READY' && prev.fileName === fileName && prev.filePath) {
          return prev;
        }
        if (prev.status === 'DOWNLOADING' && prev.fileName === fileName) {
          return prev;
        }
        prevUpdateStatusRef.current = 'DOWNLOADING';
        return {
          status: 'DOWNLOADING',
          version: release.latestVersion,
          fileName,
          filePath: '',
          percent: Math.max(prev.fileName === fileName ? prev.percent : 0, 1),
          transferredBytes: prev.fileName === fileName ? prev.transferredBytes : 0,
          totalBytes: totalSize,
          error: '',
        };
      });

      const res = await window.ibforgeDesktop.updater.downloadUpdate(
        release.assetDownloadUrl,
        fileName,
        release.latestVersion,
        release.assetSizeBytes
      );
      if (!res.ok || !res.filePath) {
        prevUpdateStatusRef.current = 'ERROR';
        setUpdateDownload((prev) => ({
          ...prev,
          status: 'ERROR',
          error: res.error || 'Falha ao baixar o executável da nova versão.',
        }));
        return;
      }
      prevUpdateStatusRef.current = 'READY';
      setUpdateDownload({
        status: 'READY',
        version: release.latestVersion,
        fileName,
        filePath: res.filePath,
        percent: 100,
        transferredBytes: totalSize,
        totalBytes: totalSize,
        error: '',
      });
      if (!showUpdateModalRef.current && !res.alreadyDownloaded) {
        setUpdateBannerMsg(
          `Atualização v${release.latestVersion} baixada em segundo plano! Clique em "Reiniciar p/ v${release.latestVersion}" no topo quando quiser instalar.`
        );
      }
      return;
    }

    // Progressive download for Web Preview mode (persists even if modal is closed)
    prevUpdateStatusRef.current = 'DOWNLOADING';
    setUpdateDownload({
      status: 'DOWNLOADING',
      version: release.latestVersion,
      fileName,
      filePath: '',
      percent: 10,
      transferredBytes: Math.round(totalSize * 0.1),
      totalBytes: totalSize,
      error: '',
    });
    let pct = 10;
    const timer = window.setInterval(() => {
      pct = Math.min(100, pct + 18);
      if (pct >= 100) {
        window.clearInterval(timer);
        prevUpdateStatusRef.current = 'READY';
        setUpdateDownload({
          status: 'READY',
          version: release.latestVersion,
          fileName,
          filePath: '',
          percent: 100,
          transferredBytes: totalSize,
          totalBytes: totalSize,
          error: '',
        });
        if (!showUpdateModalRef.current) {
          setUpdateBannerMsg(
            `Atualização v${release.latestVersion} pronta! Clique em "Reiniciar p/ v${release.latestVersion}" para aplicar.`
          );
        }
      } else {
        setUpdateDownload((prev) => ({
          ...prev,
          status: 'DOWNLOADING',
          percent: pct,
          transferredBytes: Math.round((totalSize * pct) / 100),
          totalBytes: totalSize,
        }));
      }
    }, 180);
  }, []);

  const handleInstallUpdate = useCallback(
    async (mode: 'restart' | 'quit'): Promise<string | null> => {
      if (window.ibforgeDesktop?.updater) {
        if (updateDownload.filePath) {
          if (detectedRelease?.latestVersion) {
            trackTelemetryEvent('update_installed', {
              target_version: detectedRelease.latestVersion,
            });
          }
          const res = await window.ibforgeDesktop.updater.installAndRestart(updateDownload.filePath, mode);
          if (!res.ok) {
            return res.error || 'Não foi possível iniciar o instalador automaticamente.';
          }
          return null;
        }
        if (mode === 'quit') {
          await window.ibforgeDesktop.updater.quitApp();
          return null;
        }
      }
      if (mode === 'quit') {
        setSystemClosedScreen(true);
        setShowUpdateModal(false);
        return null;
      }
      if (detectedRelease) {
        setAppVersion(detectedRelease.latestVersion);
        setDetectedRelease(null);
        setUpdateDownload(EMPTY_UPDATE_DOWNLOAD_STATE);
        setUpdateBannerMsg(`IBForge Studio atualizado e reiniciado na versão v${detectedRelease.latestVersion} com sucesso!`);
        setShowUpdateModal(false);
      }
      return null;
    },
    [detectedRelease, updateDownload.filePath]
  );

  // Auto-check for updates on startup + silently every 30 minutes while open
  useEffect(() => {
    let active = true;
    const CHECK_INTERVAL_MS = 30 * 60 * 1000;

    const runUpdateCheck = async (openModalIfFound: boolean) => {
      let currentVer = APP_VERSION;
      if (window.ibforgeDesktop?.updater) {
        try {
          currentVer = await window.ibforgeDesktop.updater.getVersion();
          if (active) setAppVersion(currentVer);
        } catch {
          // fallback to APP_VERSION
        }
      }
      if (!updaterConfig.autoCheckOnStart || !isValidGithubRepo(updaterConfig.githubRepo)) return;
      try {
        let rawRelease: Record<string, unknown> | undefined;
        if (window.ibforgeDesktop?.updater) {
          const res = await window.ibforgeDesktop.updater.checkForUpdates(updaterConfig.githubRepo);
          if (res.ok && res.release) rawRelease = res.release;
        } else {
          const res = await fetch(`/api/check-update?repo=${encodeURIComponent(updaterConfig.githubRepo)}`);
          const data = await res.json();
          if (res.ok && data.ok && data.release) rawRelease = data.release;
        }
        if (rawRelease && active) {
          const parsed = parseGitHubRelease(rawRelease, currentVer);
          if (parsed.hasUpdate) {
            setDetectedRelease(parsed);
            if (openModalIfFound) {
              setShowUpdateModal(true);
            }
          }
        }
      } catch {
        // silent background check
      }
    };

    void runUpdateCheck(true);
    const intervalId = window.setInterval(() => {
      void runUpdateCheck(false);
    }, CHECK_INTERVAL_MS);

    return () => {
      active = false;
      window.clearInterval(intervalId);
    };
  }, [updaterConfig.autoCheckOnStart, updaterConfig.githubRepo]);

  // Load persisted workspace from local backend if available
  useEffect(() => {
    fetch('/api/workspace')
      .then((r) => (r.status === 204 ? null : r.ok ? r.json() : null))
      .then((data) => {
        if (data && Array.isArray(data.databases)) {
          const normalized = normalizeStoredDatabases(data.databases);
          setDatabases(normalized);
          setActiveDbId((current) =>
            normalized.some((db) => db.id === current) ? current : normalized[0]?.id || ''
          );
          if (Array.isArray(data.databaseFolders)) {
            setDatabaseFolders(normalizeStoredFolders(data.databaseFolders));
          }
          if (Array.isArray(data.sqlHistory)) setSqlHistory(data.sqlHistory);
        }
      })
      .catch(() => {
        // Offline / localStorage fallback works seamlessly
      })
      .finally(() => {
        hydratedRef.current = true;
        setWorkspaceHydrated(true);
      });
  }, []);

  // Importação automática das conexões cadastradas no IBExpert (uma única vez, no primeiro uso)
  useEffect(() => {
    if (!workspaceHydrated || ibexpertAutoImportAttemptedRef.current) return;
    ibexpertAutoImportAttemptedRef.current = true;
    const bridge = getIbexpertBridge();
    if (!bridge) return;

    void (async () => {
      try {
        const state = await bridge.getAutoImportState();
        if (state?.ok && state.done && state.stateVersion === 3) return;

        const markDone = (sourcePath?: string, importedCount = 0) =>
          bridge
            .setAutoImportState({ done: true, sourcePath: sourcePath || '', importedCount })
            .catch(() => undefined);

        const currentDbs = databasesRef.current;
        const hadRealConnection = currentDbs.some((db) => !isPlaceholderDatabase(db));

        const scan = await bridge.scan();
        if (!scan?.ok) return;
        if (
          !scan.supported &&
          typeof scan.reason === 'string' &&
          scan.reason.startsWith('Não foi possível ler') &&
          /\.stg$/i.test(scan.configPath || '')
        ) {
          // Arquivo STG bloqueado/corrompido: tenta de novo no próximo início
          return;
        }
        if (!scan.available) {
          await markDone(scan.configPath || '');
          return;
        }
        if (!scan.supported) {
          await markDone(scan.configPath || '');
          setUpdateBannerMsg(
            scan.reason ||
              'IBExpert detectado, mas a configuração dele não é suportada para importação.'
          );
          return;
        }
        if (!scan.databases || scan.databases.length === 0) {
          await markDone(scan.configPath || '');
          return;
        }

        const outcome = mergeIbexpertConnections(
          currentDbs,
          databaseFoldersRef.current,
          scan.databases
        );
        if (outcome.addedDbs === 0) {
          await markDone(scan.configPath || '');
          setUpdateBannerMsg(
            `IBExpert: ${outcome.skippedDbs} conexão(ões) encontrada(s), todas já cadastrada(s) no IBForge.`
          );
          return;
        }

        setDatabaseFolders(outcome.folders);
        setDatabases(outcome.databases);
        if (!hadRealConnection) {
          const firstReal = outcome.databases.find((db) => !isPlaceholderDatabase(db));
          if (firstReal) setActiveDbId(firstReal.id);
        }

        if (outcome.credentialItems.length > 0) {
          await bridge.saveCredentials(outcome.credentialItems);
        }
        await markDone(scan.configPath || '', outcome.addedDbs);
        setUpdateBannerMsg(
          `Importação automática do IBExpert: ${outcome.addedDbs} conexão(ões) adicionada(s)${
            outcome.skippedDbs > 0 ? ` (${outcome.skippedDbs} duplicada(s) ignorada(s))` : ''
          }.`
        );
      } catch {
        // Falha ao ler o IBExpert nunca deve impedir a inicialização do IBForge
      }
    })();
  }, [workspaceHydrated]);

  // Persist changes to localStorage and local backend (lean payload without transient schema cache)
  useEffect(() => {
    const persistedDatabases = databases
      .filter((db) => !isPlaceholderDatabase(db))
      .map((db) => clearDatabaseMetadata(db));
    const payload = {
      databases: persistedDatabases,
      databaseFolders,
      sqlHistory: sqlHistory.slice(0, 60),
    };
    const serialized = JSON.stringify(payload);
    latestWorkspacePayloadRef.current = serialized;
    try {
      localStorage.setItem(STORAGE_KEY, serialized);
    } catch {
      // quota ignore
    }
    if (!hydratedRef.current) return;
    dirtyWorkspaceRef.current = true;
    const timer = window.setTimeout(() => {
      if (latestWorkspacePayloadRef.current === serialized) {
        dirtyWorkspaceRef.current = false;
      }
      fetch('/api/workspace', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: serialized,
      }).catch(() => {
        // ignore network errors in offline mode
      });
    }, 150);
    return () => window.clearTimeout(timer);
  }, [databases, databaseFolders, sqlHistory]);

  // Flush any pending workspace save immediately if the user closes the window right after editing
  useEffect(() => {
    const flushWorkspace = () => {
      if (!hydratedRef.current || !dirtyWorkspaceRef.current || !latestWorkspacePayloadRef.current) return;
      dirtyWorkspaceRef.current = false;
      fetch('/api/workspace', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: latestWorkspacePayloadRef.current,
        keepalive: true,
      }).catch(() => {
        // ignore errors during unload
      });
    };
    window.addEventListener('beforeunload', flushWorkspace);
    window.addEventListener('pagehide', flushWorkspace);
    return () => {
      window.removeEventListener('beforeunload', flushWorkspace);
      window.removeEventListener('pagehide', flushWorkspace);
    };
  }, []);

  const handleCreateFolder = useCallback(
    (name: string, parentId?: string, color: DatabaseFolderColor = 'amber'): DatabaseFolder => {
      const created: DatabaseFolder = {
        id: `folder-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: name.trim(),
        parentId: parentId || undefined,
        color,
      };
      setDatabaseFolders((prev) => [...prev, created]);
      return created;
    },
    []
  );

  const handleRenameFolder = useCallback((folderId: string, name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    setDatabaseFolders((prev) =>
      prev.map((f) => (f.id === folderId ? { ...f, name: trimmed } : f))
    );
  }, []);

  const handleChangeFolderColor = useCallback((folderId: string, color: DatabaseFolderColor) => {
    setDatabaseFolders((prev) =>
      prev.map((f) => (f.id === folderId ? { ...f, color } : f))
    );
  }, []);

  const handleDeleteFolder = useCallback(
    (folderId: string) => {
      const target = databaseFolders.find((f) => f.id === folderId);
      if (!target) return;
      const fallbackParent = target.parentId;
      setDatabaseFolders((prev) =>
        prev
          .filter((f) => f.id !== folderId)
          .map((f) => (f.parentId === folderId ? { ...f, parentId: fallbackParent } : f))
      );
      setDatabases((prev) =>
        prev.map((db) => (db.folderId === folderId ? { ...db, folderId: fallbackParent } : db))
      );
    },
    [databaseFolders]
  );

  const handleMoveDbToFolder = useCallback((dbId: string, folderId?: string) => {
    setDatabases((prev) =>
      prev.map((db) => (db.id === dbId ? { ...db, folderId: folderId || undefined } : db))
    );
  }, []);

  // Keep the workspace renderable after the user removes the last saved connection.
  const activeDb = databases.find((d) => d.id === activeDbId) || databases[0] || createEmptyDatabaseProfile();
  const activeTab = tabs.find((t) => t.id === activeTabId) || tabs[0];

  const getTxState = (dbId: string): TransactionState => {
    return (
      txMap[dbId] || {
        active: true,
        txId: 1001,
        isolation: 'READ COMMITTED',
        autoCommit: false,
        pendingOps: 0,
      }
    );
  };

  const pushTrace = useCallback(
    (
      dbAlias: string,
      txId: number,
      eventType: TraceEvent['eventType'],
      sql: string,
      durationMs = 0.5,
      rowsAffected = 0
    ) => {
      setTraceEvents((prev) => [
        {
          id: `tr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          timestamp: nowClock(),
          databaseAlias: dbAlias,
          user: 'SYSDBA',
          txId,
          eventType,
          sql: sql.replace(/\s+/g, ' ').trim(),
          durationMs,
          rowsAffected,
        },
        ...prev.slice(0, 149),
      ]);
    },
    []
  );

  const openOrFocusTab = useCallback((tab: WorkspaceTab) => {
    setTabs((prev) => {
      const existing = prev.find((t) => t.id === tab.id);
      if (existing) return prev;
      return [...prev, tab];
    });
    setActiveTabId(tab.id);
  }, []);

  const forceCloseTab = useCallback(
    (tabId: string) => {
      setTabs((prev) => {
        const idx = prev.findIndex((t) => t.id === tabId);
        if (idx === -1) return prev;
        const closing = prev[idx];
        setClosedTabsStack((stack) => [closing, ...stack.filter((s) => s.id !== closing.id)].slice(0, 15));
        const next = prev.filter((t) => t.id !== tabId);
        if (activeTabId === tabId) {
          const fallback = next[Math.max(0, idx - 1)];
          setActiveTabId(fallback ? fallback.id : '');
        }
        return next;
      });
    },
    [activeTabId]
  );

  const closeTab = useCallback(
    (tabId: string) => {
      const target = tabs.find((t) => t.id === tabId);
      if (!target) return;
      if (target.kind === 'SQL' && target.dirty) {
        setPendingCloseTabId(tabId);
        return;
      }
      forceCloseTab(tabId);
    },
    [tabs, forceCloseTab]
  );

  const handleReopenClosedTab = useCallback(() => {
    setClosedTabsStack((stack) => {
      if (stack.length === 0) return stack;
      const [latest, ...rest] = stack;
      setTabs((prev) => {
        if (prev.some((t) => t.id === latest.id)) return prev;
        return [...prev, latest];
      });
      setActiveTabId(latest.id);
      return rest;
    });
  }, []);

  const handleTogglePinTab = useCallback((tabId: string) => {
    setTabs((prev) => toggleTabPinned(prev, tabId));
  }, []);

  const handleReorderTabs = useCallback((draggedId: string, targetId: string) => {
    setTabs((prev) => reorderTabs(prev, draggedId, targetId));
  }, []);

  const handleCloseOtherTabs = useCallback(
    (keepTabId: string) => {
      const candidateTabs = getTabsToCloseOthers(tabs, keepTabId);
      const dirtySkipped = candidateTabs.filter((t) => t.kind === 'SQL' && t.dirty);
      const safeIds = new Set(
        candidateTabs.filter((t) => !(t.kind === 'SQL' && t.dirty)).map((t) => t.id)
      );
      if (safeIds.size === 0) {
        if (dirtySkipped.length > 0) {
          setUpdateBannerMsg(`${dirtySkipped.length} aba(s) com alterações não salvas foram mantidas abertas.`);
        }
        return;
      }
      const removed = tabs.filter((t) => safeIds.has(t.id));
      setClosedTabsStack((stack) => [...removed.reverse(), ...stack].slice(0, 15));
      setTabs((prev) => prev.filter((t) => !safeIds.has(t.id)));
      setActiveTabId(keepTabId);
      if (dirtySkipped.length > 0) {
        setUpdateBannerMsg(`${dirtySkipped.length} aba(s) com alterações não salvas foram preservadas.`);
      }
    },
    [tabs]
  );

  const handleCloseTabsRight = useCallback(
    (pivotTabId: string) => {
      const candidateTabs = getTabsToCloseRight(tabs, pivotTabId);
      const dirtySkipped = candidateTabs.filter((t) => t.kind === 'SQL' && t.dirty);
      const safeIds = new Set(
        candidateTabs.filter((t) => !(t.kind === 'SQL' && t.dirty)).map((t) => t.id)
      );
      if (safeIds.size === 0) {
        if (dirtySkipped.length > 0) {
          setUpdateBannerMsg(`${dirtySkipped.length} aba(s) à direita com alterações não salvas foram mantidas.`);
        }
        return;
      }
      const removed = tabs.filter((t) => safeIds.has(t.id));
      setClosedTabsStack((stack) => [...removed.reverse(), ...stack].slice(0, 15));
      setTabs((prev) => {
        const next = prev.filter((t) => !safeIds.has(t.id));
        if (safeIds.has(activeTabId)) {
          setActiveTabId(pivotTabId);
        }
        return next;
      });
      if (dirtySkipped.length > 0) {
        setUpdateBannerMsg(`${dirtySkipped.length} aba(s) com alterações não salvas foram preservadas.`);
      }
    },
    [tabs, activeTabId]
  );

  // Resizable Database Explorer vertical splitter (#9)
  const handleExplorerSplitterMouseDown = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    setIsResizingExplorer(true);
    const onMouseMove = (moveEvent: MouseEvent) => {
      const nextWidth = clampExplorerWidth(moveEvent.clientX);
      setLayoutPrefs((prev) => ({ ...prev, explorerWidth: nextWidth }));
    };
    const onMouseUp = () => {
      setIsResizingExplorer(false);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  }, []);

  // Resizable AI Chat Panel vertical splitter (right side)
  const handleAiSplitterMouseDown = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    setIsResizingAiPanel(true);
    const onMouseMove = (moveEvent: MouseEvent) => {
      const nextWidth = clampAiPanelWidth(window.innerWidth - moveEvent.clientX);
      setLayoutPrefs((prev) => ({ ...prev, aiPanelWidth: nextWidth }));
    };
    const onMouseUp = () => {
      setIsResizingAiPanel(false);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  }, []);

  // Mutate a database with transaction snapshot awareness
  const updateDatabase = useCallback(
    (
      dbId: string,
      updater: (db: FirebirdDatabase) => FirebirdDatabase,
      traceMsg: string,
      respectTransaction = false
    ) => {
      const current = databases.find((d) => d.id === dbId);
      if (!current) return;
      const tx = getTxState(dbId);

      if (respectTransaction && !tx.autoCommit) {
        setTxMap((prev) => {
          const curTx = prev[dbId] || tx;
          return {
            ...prev,
            [dbId]: {
              ...curTx,
              pendingOps: curTx.pendingOps + 1,
              snapshot: curTx.snapshot || JSON.parse(JSON.stringify(current)),
            },
          };
        });
      }

      setDatabases((prev) => prev.map((d) => (d.id === dbId ? updater(d) : d)));
      pushTrace(current.alias, tx.txId, 'DDL_CHANGE', traceMsg, 1.1, 1);
      setMetadataVersions((prev) => [
        {
          id: `ver-${Date.now()}`,
          databaseId: current.id,
          databaseAlias: current.alias,
          objectType: 'METADADO',
          objectName: traceMsg.split(' ').slice(0, 3).join(' '),
          author: current.username,
          timestamp: new Date().toLocaleString('pt-BR').slice(0, 16),
          comment: traceMsg.slice(0, 80),
          ddl: traceMsg,
        },
        ...prev.slice(0, 49),
      ]);
    },
    [databases, txMap, pushTrace]
  );

  const applyMetadataSnapshot = useCallback(
    (
      dbId: string,
      metadata: Parameters<typeof mergeMetadataIntoDatabase>[1],
      info?: Parameters<typeof mergeMetadataIntoDatabase>[2]
    ) => {
      setDatabases((prev) =>
        prev.map((db) => (db.id === dbId ? mergeMetadataIntoDatabase(db, metadata, info) : db))
      );
    },
    []
  );

  const markSessionDegraded = useCallback(
    (
      dbId: string,
      errorText?: string | null,
      iscErrorCode?: string | null,
      sqlState?: string | null,
      sql?: string
    ): boolean => {
      if (!isConnectionLostError(errorText, iscErrorCode, sqlState)) return false;
      const currentTx = txMapRef.current[dbId];
      setSessionHealthMap((prev) => ({
        ...prev,
        [dbId]: {
          status: 'DEGRADED',
          reason: errorText || 'Sessão interrompida com o servidor Firebird.',
          pendingOpsLost: currentTx?.pendingOps ?? prev[dbId]?.pendingOpsLost ?? 0,
          wasDml: sql ? isWriteOrDmlStatement(sql) : Boolean(prev[dbId]?.wasDml),
          lastCheckedAt: Date.now(),
        },
      }));
      setUpdateBannerMsg((prev) =>
        prev && /^(Conectado automaticamente|Conexão restaurada|Metadados de )/i.test(prev)
          ? null
          : prev
      );
      return true;
    },
    []
  );

  const clearSessionHealth = useCallback((dbId: string) => {
    setSessionHealthMap((prev) => {
      if (!prev[dbId]) return prev;
      const next = { ...prev };
      delete next[dbId];
      return next;
    });
  }, []);

  const refreshMetadata = useCallback(
    async (dbId: string, notifyOnSuccess = false): Promise<boolean> => {
      setRefreshingDbId(dbId);
      try {
        const response = await desktopLoadMetadata(dbId);
        if (response.ok && response.metadata) {
          applyMetadataSnapshot(dbId, response.metadata);
          clearSessionHealth(dbId);
          if (notifyOnSuccess) {
            const dbAlias = databases.find((d) => d.id === dbId)?.alias || 'banco';
            setUpdateBannerMsg(`Metadados de ${dbAlias} atualizados com sucesso.`);
          }
          return true;
        }
        if (response.error) {
          markSessionDegraded(dbId, response.error);
          setUpdateBannerMsg(response.error);
        }
        return false;
      } finally {
        setRefreshingDbId((cur) => (cur === dbId ? null : cur));
      }
    },
    [applyMetadataSnapshot, clearSessionHealth, databases, markSessionDegraded]
  );

  const refreshDatabaseStats = useCallback(async (dbId: string): Promise<void> => {
    const res = await desktopRefreshStats(dbId);
    if (res.ok && res.info) {
      const info = res.info;
      setDatabases((prev) =>
        prev.map((d) =>
          d.id === dbId
            ? {
                ...d,
                serverVersion: info.serverVersion || d.serverVersion,
                odsVersion: info.odsVersion || d.odsVersion,
                pageSize:
                  info.pageSize === 4096 ||
                  info.pageSize === 8192 ||
                  info.pageSize === 16384 ||
                  info.pageSize === 32768
                    ? info.pageSize
                    : d.pageSize,
                dialect: info.dialect === 1 ? 1 : info.dialect === 3 ? 3 : d.dialect,
                sweepInterval: info.sweepInterval ?? d.sweepInterval,
                pageBuffers: info.pageBuffers ?? d.pageBuffers,
                oldestTransaction: info.oldestTransaction ?? d.oldestTransaction,
                oldestActive: info.oldestActive ?? d.oldestActive,
                oldestSnapshot: info.oldestSnapshot ?? d.oldestSnapshot,
                nextTransaction: info.nextTransaction ?? d.nextTransaction,
                forcedWrites: info.forcedWrites ?? d.forcedWrites,
                readOnly: info.readOnly ?? d.readOnly,
                nbackupState:
                  info.backupState === 'STALLED' || info.backupState === 'MERGE' || info.backupState === 'NORMAL'
                    ? info.backupState
                    : d.nbackupState,
                pages: info.pages ?? d.pages,
                currentConnectionId: info.currentConnectionId ?? d.currentConnectionId,
              }
            : d
        )
      );
    }
  }, []);

  const refreshMetadataCategory = useCallback(
    async (dbId: string, category: ObjectCategory): Promise<void> => {
      const res = await desktopLoadMetadataCategory(dbId, category);
      if (res.ok && res.data) {
        const patch = res.data as Partial<FirebirdDatabase>;
        setDatabases((prev) =>
          prev.map((d) => (d.id === dbId ? { ...d, ...patch } : d))
        );
        return;
      }
      await refreshMetadata(dbId, false);
    },
    [refreshMetadata]
  );

  const handleDuplicateDb = useCallback(
    (dbId: string) => {
      const source = databases.find((d) => d.id === dbId);
      if (!source || isPlaceholderDatabase(source)) return;
      const baseAlias = source.alias.replace(/\s*\(C[ÓO]PIA(?:\s+\d+)?\)$/i, '');
      let candidate = `${baseAlias} (CÓPIA)`;
      let n = 2;
      while (databases.some((d) => d.alias.toUpperCase() === candidate.toUpperCase())) {
        candidate = `${baseAlias} (CÓPIA ${n++})`;
      }
      const cloned: FirebirdDatabase = {
        ...clearDatabaseMetadata(source),
        id: `db-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        alias: candidate,
        createdAt: new Date().toISOString().slice(0, 19).replace('T', ' '),
      };
      setDatabases((prev) => [...prev.filter((d) => !isPlaceholderDatabase(d)), cloned]);
      setActiveDbId(cloned.id);
      setUpdateBannerMsg(`Conexão duplicada como "${cloned.alias}".`);
      trackTelemetryEvent('feature_used', { feature: 'duplicate_db' });
    },
    [databases]
  );

  const handleRevealDbFolder = useCallback(
    async (dbId: string) => {
      const target = databases.find((d) => d.id === dbId);
      if (!target || !target.filePath) return;
      const res = await revealDatabaseInExplorer(target.filePath);
      if (!res.ok && res.error) {
        setUpdateBannerMsg(res.error);
      }
    },
    [databases]
  );

  const handleRequestDropObject = useCallback(
    async (dbId: string, category: ObjectCategory, objectName: string) => {
      const db = databases.find((d) => d.id === dbId);
      if (!db || !db.connected) {
        setUpdateBannerMsg('Conecte-se ao banco antes de excluir objetos.');
        return;
      }
      const ddl = buildDropObjectDdl(db, category, objectName);
      if (!ddl) return;
      setDropTarget({ dbId, category, objectName, ddl });
      setDropDeps([]);
      setDropError(null);
      setDropBusy(false);
      setDropLoadingDeps(true);
      try {
        const escaped = objectName.replace(/'/g, "''").toUpperCase();
        const depSql = `SELECT FIRST 25 DISTINCT TRIM(RDB$DEPENDENT_NAME) AS DEP_NAME, RDB$DEPENDENT_TYPE AS DEP_TYPE FROM RDB$DEPENDENCIES WHERE UPPER(TRIM(RDB$DEPENDED_ON_NAME)) = '${escaped}' AND UPPER(TRIM(RDB$DEPENDENT_NAME)) <> '${escaped}'`;
        const res = await desktopQuery(dbId, depSql, true);
        if (res.success && Array.isArray(res.rows)) {
          const seen = new Set<string>();
          const parsed: DropDependencyItem[] = [];
          for (const row of res.rows) {
            const name = String(row.DEP_NAME ?? row.dep_name ?? '').trim();
            if (!name) continue;
            const type = describeRdbDependentType(row.DEP_TYPE ?? row.dep_type);
            const key = `${type}:${name}`;
            if (seen.has(key)) continue;
            seen.add(key);
            parsed.push({ name, type });
          }
          setDropDeps(parsed);
        }
      } catch {
        // Non-blocking dependency check
      } finally {
        setDropLoadingDeps(false);
      }
    },
    [databases]
  );

  const handleConfirmDropObject = useCallback(async () => {
    if (!dropTarget || dropBusy) return;
    const { dbId, category, objectName, ddl } = dropTarget;
    const db = databases.find((d) => d.id === dbId);
    if (!db || !db.connected) {
      setDropError('Banco desconectado. Reconecte e tente novamente.');
      return;
    }
    setDropBusy(true);
    setDropError(null);
    const tx = getTxState(dbId);
    try {
      const res = await desktopQuery(dbId, ddl, false);
      setSqlHistory((prev) => [
        {
          id: `h-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          databaseAlias: db.alias,
          sql: ddl,
          executedAt: nowClock(),
          durationMs: res.durationMs,
          rowsAffected: res.rowsAffected,
          success: res.success,
          error: res.error,
        },
        ...prev.slice(0, 59),
      ]);
      pushTrace(
        db.alias,
        tx.txId,
        res.success ? 'STATEMENT_EXECUTE' : 'ERROR',
        ddl,
        res.durationMs,
        res.rowsAffected
      );
      if (!res.success) {
        setDropError(res.error || 'O Firebird rejeitou o comando DROP.');
        return;
      }
      await desktopCommit(dbId);
      pushTrace(db.alias, tx.txId, 'TRANSACTION_COMMIT', `COMMIT WORK (${ddl})`);
      // Close any open tabs referencing the dropped object and keep activeTabId valid
      const targetUpper = objectName.toUpperCase();
      setTabs((prev) => {
        const remaining = prev.filter((t) => {
          if (t.kind === 'TABLE' && t.dbId === dbId && t.tableName.toUpperCase() === targetUpper) {
            return false;
          }
          if (
            t.kind === 'OBJECT' &&
            t.dbId === dbId &&
            t.category === category &&
            t.objectName.toUpperCase() === targetUpper
          ) {
            return false;
          }
          return true;
        });
        if (remaining.length === 0) return prev;
        setActiveTabId((cur) => (remaining.some((t) => t.id === cur) ? cur : remaining[0].id));
        return remaining;
      });
      setDropTarget(null);
      trackTelemetryEvent('feature_used', { feature: 'drop_object' });
      await refreshMetadata(dbId, false);
      setUpdateBannerMsg(
        `${getObjectCategoryLabel(category)} "${objectName}" excluído(a) com sucesso de ${db.alias}.`
      );
    } catch (err) {
      setDropError(err instanceof Error ? err.message : String(err));
    } finally {
      setDropBusy(false);
    }
  }, [dropTarget, dropBusy, databases, getTxState, pushTrace, refreshMetadata]);

  const connectProfile = useCallback(
    async (
      profile: FirebirdDatabase,
      credentials: FirebirdCredentialsInput,
      options?: { suppressModalOnFailure?: boolean }
    ): Promise<boolean> => {
      setConnectingDbId(profile.id);
      setConnectBusy(true);
      setConnectError(null);
      try {
        const response = await desktopConnect(
          profile.id,
          { ...profile, username: credentials.username, role: credentials.role },
          credentials
        );
        if (!response.ok) {
          const errMsg = response.error || 'Não foi possível conectar ao Firebird.';
          setConnectError(errMsg);
          if (!options?.suppressModalOnFailure) {
            setConnectTarget(profile);
          }
          return false;
        }
        const metadata = await desktopLoadMetadata(profile.id);
        if (!metadata.ok || !metadata.metadata) {
          await desktopDisconnect(profile.id);
          const errMsg = metadata.error || 'Conexão aberta, mas os metadados não puderam ser lidos.';
          setConnectError(errMsg);
          if (!options?.suppressModalOnFailure) {
            setConnectTarget(profile);
          }
          return false;
        }
        const baseProfile: FirebirdDatabase = {
          ...profile,
          username: credentials.username,
          role: credentials.role,
        };
        if (credentials.savePassword && credentials.password) {
          const savedPassword = await saveDatabasePassword(
            profile.id,
            credentials.username,
            credentials.password,
            credentials.role
          );
          if (!savedPassword.ok) {
            setUpdateBannerMsg(
              savedPassword.error ||
                'Senha não foi salva: armazenamento seguro indisponível neste computador. A conexão continua válida nesta sessão.'
            );
          }
        } else if (credentials.savePassword === false) {
          await deleteSavedDatabasePassword(profile.id);
        }
        const merged = mergeMetadataIntoDatabase(baseProfile, metadata.metadata, response.info);
        trackTelemetryEvent('database_connected', {
          firebird_major: extractFirebirdMajorVersion(response.info?.serverVersion),
        });
        setDatabases((prev) => {
          const hadProfile = prev.some((db) => db.id === profile.id);
          const withoutPlaceholder = prev.filter((db) => !isPlaceholderDatabase(db));
          return hadProfile
            ? withoutPlaceholder.map((db) => (db.id === profile.id ? merged : db))
            : [...withoutPlaceholder, merged];
        });
        setActiveDbId(profile.id);
        const wasDegraded = Boolean(sessionHealthRef.current[profile.id]);
        setTxMap((prev) => {
          const existing = prev[profile.id];
          if (!existing) {
            return {
              ...prev,
              [profile.id]: {
                active: true,
                txId: 1,
                isolation: 'READ COMMITTED',
                autoCommit: false,
                pendingOps: 0,
              },
            };
          }
          if (wasDegraded) {
            return {
              ...prev,
              [profile.id]: {
                ...existing,
                active: true,
                txId: existing.txId + 1,
                pendingOps: 0,
                snapshot: undefined,
              },
            };
          }
          return prev;
        });
        clearSessionHealth(profile.id);
        setConnectTarget(null);
        setConnectError(null);
        setStartupPrefs((prev) =>
          prev.lastConnectedDbId === profile.id
            ? prev
            : { ...prev, lastConnectedDbId: profile.id }
        );

        // IBExpert-style session restore: reopen all saved tabs for this database
        const savedSnapshot = sessionStoreRef.current.perDbSessions[profile.id];
        if (savedSnapshot && savedSnapshot.tabs.length > 0) {
          const currentPersisted = tabsRef.current
            .map((t) => serializeRuntimeTab(t))
            .filter((t): t is PersistedWorkspaceTab => t !== null);
          const mergedRestore = mergeRestoredDatabaseTabs(
            currentPersisted,
            activeTabIdRef.current,
            merged,
            savedSnapshot,
            INITIAL_SQL
          );
          if (mergedRestore.restoredCount > 0) {
            const existingById = new Map(tabsRef.current.map((t) => [t.id, t]));
            const hydratedTabs = mergedRestore.tabs.map((pt) => existingById.get(pt.id) || hydratePersistedTab(pt));
            tabsRef.current = hydratedTabs;
            activeTabIdRef.current = mergedRestore.activeTabId;
            setTabs(hydratedTabs);
            setActiveTabId(mergedRestore.activeTabId);
            setUpdateBannerMsg(
              `Sessão de "${merged.alias}" restaurada (${mergedRestore.restoredCount} aba(s) reaberta(s)).`
            );
          }
        }
        return true;
      } finally {
        setConnectingDbId(null);
        setConnectBusy(false);
      }
    },
    [clearSessionHealth]
  );

  // Safe 1-click reconnect for degraded Firebird sessions (#48) — never retries DML automatically
  const handleReconnectDb = useCallback(
    async (dbId: string) => {
      const db = databasesRef.current.find((item) => item.id === dbId);
      if (!db) return;
      if (!getDesktopFirebird()) {
        setUpdateBannerMsg(
          'O motor real Firebird está disponível apenas no aplicativo desktop (IBForge Studio .exe).'
        );
        return;
      }
      setSessionHealthMap((prev) => ({
        ...prev,
        [dbId]: {
          ...(prev[dbId] || { status: 'RECONNECTING' }),
          status: 'RECONNECTING',
          lastCheckedAt: Date.now(),
        },
      }));
      try {
        await desktopDisconnect(dbId);
      } catch {
        // ignore stale socket disconnect failure
      }

      let saved: Awaited<ReturnType<typeof getSavedDatabasePassword>> = {
        credentials: null,
        discardedLegacy: false,
      };
      try {
        saved = await getSavedDatabasePassword(db.id);
      } catch {
        saved = { credentials: null, discardedLegacy: false };
      }

      if (saved.credentials && saved.credentials.password) {
        const creds: FirebirdCredentialsInput = {
          username: saved.credentials.username || db.username || 'SYSDBA',
          password: saved.credentials.password,
          role: saved.credentials.role ?? db.role,
          savePassword: true,
        };
        let ok = await connectProfile(db, creds, { suppressModalOnFailure: true });
        if (!ok) {
          await new Promise((r) => setTimeout(r, getReconnectDelayMs(0)));
          ok = await connectProfile(db, creds, { suppressModalOnFailure: true });
        }
        if (ok) {
          setUpdateBannerMsg(
            `Conexão restaurada com "${db.alias}". Revise e execute novamente se necessário.`
          );
        } else {
          setSessionHealthMap((prev) => ({
            ...prev,
            [dbId]: {
              ...(prev[dbId] || { status: 'DEGRADED' }),
              status: 'DEGRADED',
              lastCheckedAt: Date.now(),
            },
          }));
          setUpdateBannerMsg(
            `Não foi possível reconectar a "${db.alias}". Verifique o servidor Firebird e tente novamente.`
          );
        }
        return;
      }

      setSessionHealthMap((prev) => ({
        ...prev,
        [dbId]: {
          ...(prev[dbId] || { status: 'DEGRADED' }),
          status: 'DEGRADED',
          lastCheckedAt: Date.now(),
        },
      }));
      setConnectError(null);
      setConnectTarget(db);
    },
    [connectProfile]
  );

  // Optional periodic Firebird session health check (SELECT 1 FROM RDB$DATABASE) (#48)
  useEffect(() => {
    if (!startupPrefs.enableHealthCheck) return;
    if (!getDesktopFirebird()) return;

    const timer = window.setInterval(() => {
      const currentDbs = databasesRef.current.filter((d) => d.connected && !isPlaceholderDatabase(d));
      for (const db of currentDbs) {
        const health = sessionHealthRef.current[db.id];
        if (health?.status === 'DEGRADED' || health?.status === 'RECONNECTING') continue;
        // Never interfere with active explicit transactions
        const pending = txMapRef.current[db.id]?.pendingOps ?? 0;
        if (pending > 0) continue;

        void desktopQuery(db.id, 'SELECT 1 FROM RDB$DATABASE', true).then((res) => {
          if (!res.success) {
            markSessionDegraded(db.id, res.error, res.iscErrorCode, res.sqlState, 'SELECT 1 FROM RDB$DATABASE');
          }
        });
      }
    }, 60_000);

    return () => window.clearInterval(timer);
  }, [startupPrefs.enableHealthCheck, markSessionDegraded]);

  // Automatically connect to the last connected database once on app startup when enabled
  useEffect(() => {
    if (!workspaceHydrated || autoConnectAttemptedRef.current) return;
    autoConnectAttemptedRef.current = true;

    const target = resolveAutoConnectTarget(startupPrefsRef.current, databasesRef.current);
    if (!target || !getDesktopFirebird()) return;

    setConnectingDbId(target.id);
    void (async () => {
      let saved: Awaited<ReturnType<typeof getSavedDatabasePassword>> = {
        credentials: null,
        discardedLegacy: false,
      };
      try {
        saved = await getSavedDatabasePassword(target.id);
      } catch {
        saved = { credentials: null, discardedLegacy: false };
      }
      if (saved.credentials && saved.credentials.password) {
        const ok = await connectProfile(target, {
          username: saved.credentials.username || target.username || 'SYSDBA',
          password: saved.credentials.password,
          role: saved.credentials.role ?? target.role,
          savePassword: true,
        });
        if (ok) {
          setUpdateBannerMsg(`Conectado automaticamente em "${target.alias}".`);
        }
        return;
      }
      setConnectingDbId(null);
      setConnectError(null);
      setConnectTarget(target);
      setUpdateBannerMsg(
        saved.discardedLegacy
          ? `A senha antiga de "${target.alias}" foi descartada. Informe a senha para concluir a conexão automática.`
          : `"${target.alias}" selecionado na inicialização — informe a senha para conectar.`
      );
    })();
  }, [workspaceHydrated, connectProfile]);

  const handleConnectSubmit = async (credentials: FirebirdCredentialsInput) => {
    if (!connectTarget) return;
    await connectProfile(connectTarget, credentials);
  };

  const handleToggleConnect = async (dbId: string) => {
    const db = databases.find((item) => item.id === dbId);
    if (!db) return;
    if (connectingDbId === dbId) return;
    if (db.connected) {
      // Save this database's open tabs into its per-DB session BEFORE disconnecting (IBExpert-style)
      const savedStore = flushSessionStoreNow();
      setSessionStore(savedStore);

      await desktopDisconnect(dbId);
      clearSessionHealth(dbId);
      setDatabases((prev) =>
        prev.map((item) => (item.id === dbId ? { ...item, connected: false } : item))
      );

      // Close tabs belonging to the disconnected database; they will reopen automatically on next connect
      const remaining = tabsRef.current.filter((t) => getTabDbId(t) !== dbId);
      const nextActive = remaining.some((t) => t.id === activeTabIdRef.current)
        ? activeTabIdRef.current
        : remaining[0]?.id || '';
      tabsRef.current = remaining;
      activeTabIdRef.current = nextActive;
      setTabs(remaining);
      setActiveTabId(nextActive);
      return;
    }
    if (!getDesktopFirebird()) {
      setUpdateBannerMsg(
        'O motor real Firebird está disponível apenas no aplicativo desktop (IBForge Studio .exe).'
      );
      return;
    }
    setConnectingDbId(dbId);
    let saved: Awaited<ReturnType<typeof getSavedDatabasePassword>> = {
      credentials: null,
      discardedLegacy: false,
    };
    try {
      saved = await getSavedDatabasePassword(db.id);
    } catch {
      saved = { credentials: null, discardedLegacy: false };
    }
    if (saved.credentials && saved.credentials.password) {
      await connectProfile(db, {
        username: saved.credentials.username || db.username || 'SYSDBA',
        password: saved.credentials.password,
        role: saved.credentials.role ?? db.role,
        savePassword: true,
      });
      return;
    }
    if (saved.discardedLegacy) {
      setUpdateBannerMsg(
        'A senha salva em formato antigo e inseguro foi descartada. Informe a senha novamente: ela será salva com a criptografia do Windows.'
      );
    }
    setConnectingDbId(null);
    setConnectError(null);
    setConnectTarget(db);
  };

  const handleCommit = async (dbId: string, retaining = false) => {
    const db = databases.find((d) => d.id === dbId);
    const tx = getTxState(dbId);
    await desktopCommit(dbId);
    setTxMap((prev) => ({
      ...prev,
      [dbId]: {
        ...tx,
        txId: retaining ? tx.txId : tx.txId + 1,
        pendingOps: 0,
        snapshot: undefined,
      },
    }));
    if (db) {
      pushTrace(
        db.alias,
        tx.txId,
        'TRANSACTION_COMMIT',
        retaining ? 'COMMIT RETAINING' : `COMMIT WORK (${tx.pendingOps} operação(ões) confirmada(s))`
      );
    }
  };

  const handleRollback = async (dbId: string, retaining = false) => {
    const db = databases.find((d) => d.id === dbId);
    const tx = getTxState(dbId);
    await desktopRollback(dbId);
    setTxMap((prev) => ({
      ...prev,
      [dbId]: {
        ...tx,
        txId: retaining ? tx.txId : tx.txId + 1,
        pendingOps: 0,
        snapshot: undefined,
      },
    }));
    if (db) {
      pushTrace(
        db.alias,
        tx.txId,
        'TRANSACTION_ROLLBACK',
        `ROLLBACK WORK (${tx.pendingOps} alteração(ões) desfeita(s))`
      );
    }
  };

  const handleApplyGridChanges = useCallback(
    async (
      tabId: string,
      dbId: string,
      selectSql: string,
      statements: GridDmlStatement[],
      commitAfter: boolean
    ): Promise<GridApplyOutcome> => {
      const db = databases.find((d) => d.id === dbId);
      if (!db || !db.connected) {
        return { ok: false, appliedCount: 0, committed: false, error: 'Banco desconectado.' };
      }
      const tx = getTxState(dbId);
      let appliedCount = 0;

      for (const stmt of statements) {
        // Execute inside explicit transaction so multi-row edits can be committed or rolled back together
        const res = await desktopQuery(dbId, stmt.sql, false);
        setSqlHistory((prev) => [
          {
            id: `h-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
            databaseAlias: db.alias,
            sql: stmt.sql,
            executedAt: nowClock(),
            durationMs: res.durationMs,
            rowsAffected: res.rowsAffected,
            success: res.success,
            error: res.error,
          },
          ...prev.slice(0, 59),
        ]);
        pushTrace(
          db.alias,
          tx.txId,
          res.success ? 'STATEMENT_EXECUTE' : 'ERROR',
          stmt.sql,
          res.durationMs,
          res.rowsAffected
        );
        if (!res.success) {
          markSessionDegraded(dbId, res.error, res.iscErrorCode, res.sqlState, stmt.sql);
          if (appliedCount > 0) {
            setTxMap((prev) => {
              const current = prev[dbId] || tx;
              return { ...prev, [dbId]: { ...current, pendingOps: current.pendingOps + appliedCount } };
            });
          }
          return {
            ok: false,
            appliedCount,
            committed: false,
            error: res.error || 'Erro ao aplicar alteração no Firebird.',
            failedSql: stmt.sql,
          };
        }
        appliedCount++;
      }

      const shouldCommit = commitAfter || tx.autoCommit;
      if (shouldCommit) {
        await desktopCommit(dbId);
        setTxMap((prev) => {
          const current = prev[dbId] || tx;
          return {
            ...prev,
            [dbId]: { ...current, txId: current.txId + 1, pendingOps: 0, snapshot: undefined },
          };
        });
        pushTrace(
          db.alias,
          tx.txId,
          'TRANSACTION_COMMIT',
          `COMMIT WORK (${appliedCount} alteração(ões) pela grade)`
        );
      } else {
        setTxMap((prev) => {
          const current = prev[dbId] || tx;
          return {
            ...prev,
            [dbId]: { ...current, pendingOps: current.pendingOps + appliedCount },
          };
        });
      }

      // Reload the SELECT grid within the active transaction so triggers/defaults reflect immediately
      const refreshed = await desktopQuery(dbId, selectSql, shouldCommit ? tx.autoCommit : false);
      if (refreshed.success) {
        setTabs((prev) =>
          prev.map((t) =>
            t.id === tabId && t.kind === 'SQL'
              ? { ...t, executedSql: selectSql, result: refreshed }
              : t
          )
        );
      }

      trackTelemetryEvent('feature_used', {
        feature: 'grid_inline_edit',
        committed: shouldCommit,
      });

      return { ok: true, appliedCount, committed: shouldCommit };
    },
    [databases, getTxState, markSessionDegraded, pushTrace]
  );

  const handleApplyTableGridDml = useCallback(
    async (
      dbId: string,
      statements: GridDmlStatement[],
      commitAfter: boolean
    ): Promise<GridApplyOutcome> => {
      const db = databases.find((d) => d.id === dbId);
      if (!db || !db.connected) {
        return { ok: false, appliedCount: 0, committed: false, error: 'Banco desconectado.' };
      }
      const tx = getTxState(dbId);
      let appliedCount = 0;

      for (const stmt of statements) {
        const res = await desktopQuery(dbId, stmt.sql, false);
        setSqlHistory((prev) => [
          {
            id: `h-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
            databaseAlias: db.alias,
            sql: stmt.sql,
            executedAt: nowClock(),
            durationMs: res.durationMs,
            rowsAffected: res.rowsAffected,
            success: res.success,
            error: res.error,
          },
          ...prev.slice(0, 59),
        ]);
        pushTrace(
          db.alias,
          tx.txId,
          res.success ? 'STATEMENT_EXECUTE' : 'ERROR',
          stmt.sql,
          res.durationMs,
          res.rowsAffected
        );
        if (!res.success) {
          markSessionDegraded(dbId, res.error, res.iscErrorCode, res.sqlState, stmt.sql);
          if (appliedCount > 0) {
            setTxMap((prev) => {
              const current = prev[dbId] || tx;
              return { ...prev, [dbId]: { ...current, pendingOps: current.pendingOps + appliedCount } };
            });
          }
          return {
            ok: false,
            appliedCount,
            committed: false,
            error: res.error || 'Erro ao aplicar alteração no Firebird.',
            failedSql: stmt.sql,
          };
        }
        appliedCount++;
      }

      const shouldCommit = commitAfter || tx.autoCommit;
      if (shouldCommit) {
        await desktopCommit(dbId);
        setTxMap((prev) => {
          const current = prev[dbId] || tx;
          return {
            ...prev,
            [dbId]: { ...current, txId: current.txId + 1, pendingOps: 0, snapshot: undefined },
          };
        });
        pushTrace(
          db.alias,
          tx.txId,
          'TRANSACTION_COMMIT',
          `COMMIT WORK (${appliedCount} alteração(ões) no Editor de Tabela)`
        );
      } else {
        setTxMap((prev) => {
          const current = prev[dbId] || tx;
          return {
            ...prev,
            [dbId]: { ...current, pendingOps: current.pendingOps + appliedCount },
          };
        });
      }

      return { ok: true, appliedCount, committed: shouldCommit };
    },
    [databases, getTxState, markSessionDegraded, pushTrace]
  );

  const handleExecuteSqlInTab = useCallback(
    async (tabId: string, dbId: string, sql: string, prepareOnly = false) => {
      const db = databases.find((d) => d.id === dbId);
      if (!db) return;
      const tx = getTxState(dbId);
      setExecutingTabs((prev) => ({ ...prev, [tabId]: true }));
      let res: QueryResult;
      try {
        res = db.connected
          ? await desktopQuery(dbId, sql, tx.autoCommit, {
              selectLimit: sqlSelectLimit,
              sessionId: tabId,
              isolation: tx.isolation,
              waitMode: tx.waitMode,
              prepareOnly,
              collectMetrics: true,
            })
          : emptyQueryResult(
              'Conexão não está aberta. Use o botão Conectar no Database Explorer antes de executar comandos.'
            );
      } finally {
        setExecutingTabs((prev) => {
          const next = { ...prev };
          delete next[tabId];
          return next;
        });
      }

      setTabs((prev) =>
        prev.map((t) => {
          if (t.id !== tabId || t.kind !== 'SQL') return t;
          const ensured = ensureSqlSubTabs(t.sql, t.subTabs, t.activeSubTabId, {
            executedSql: t.executedSql,
            result: t.result,
            filePath: t.filePath,
            fileName: t.fileName,
            encoding: t.encoding,
            savedSql: t.savedSql,
            rawBase64: t.rawBase64,
            dirty: t.dirty,
          });
          const nextSubs = patchSqlSubTab(ensured.subTabs, ensured.activeSubTabId, {
            executedSql: sql,
            result: res,
          });
          return {
            ...t,
            executedSql: sql,
            result: res,
            subTabs: nextSubs,
            activeSubTabId: ensured.activeSubTabId,
          };
        })
      );

      if (!prepareOnly) {
        if (db.connected) {
          trackTelemetryEvent('sql_executed', {
            statement_type: res.statementType,
            success: res.success,
          });
        }
        setSqlHistory((prev) => [
          {
            id: `h-${Date.now()}`,
            databaseAlias: db.alias,
            sql,
            executedAt: nowClock(),
            durationMs: res.durationMs,
            rowsAffected: res.rowsAffected,
            success: res.success,
            error: res.error,
          },
          ...prev.slice(0, 59),
        ]);

        pushTrace(
          db.alias,
          tx.txId,
          res.success ? 'STATEMENT_EXECUTE' : 'ERROR',
          sql,
          res.durationMs,
          res.rowsAffected
        );

        if (db.connected && !res.success) {
          markSessionDegraded(dbId, res.error, res.iscErrorCode, res.sqlState, sql);
        }
        if (res.success && res.statementType === 'DDL') {
          await refreshMetadata(dbId);
        }
        if (res.success && !tx.autoCommit && res.statementType !== 'SELECT') {
          setTxMap((prev) => {
            const current = prev[dbId] || tx;
            return {
              ...prev,
              [dbId]: { ...current, pendingOps: current.pendingOps + 1 },
            };
          });
        }
      }
    },
    [databases, getTxState, markSessionDegraded, pushTrace, refreshMetadata]
  );

  const openNewSqlTab = useCallback(
    (dbId: string, initialSql = '', autoRun = false, customTitle?: string) => {
      const db = databases.find((d) => d.id === dbId) || activeDb;
      const count = tabs.filter((t) => t.kind === 'SQL').length + 1;
      const id = `tab-sql-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const firstTable = db.tables[0]?.name;
      openOrFocusTab({
        id,
        kind: 'SQL',
        title: customTitle?.trim() || `SQL #${count} (${db.alias})`,
        dbId: db.id,
        sql:
          initialSql ||
          `SELECT FIRST 50 * FROM ${firstTable ? quoteSqlIdentifier(firstTable) : 'RDB$DATABASE'};`,
        result: null,
      });
      if (autoRun && initialSql) {
        void handleExecuteSqlInTab(id, db.id, initialSql, false);
      }
    },
    [databases, activeDb, tabs, openOrFocusTab, handleExecuteSqlInTab]
  );

  const handleOpenObject = useCallback(
    (dbId: string, category: ObjectCategory, objectName: string) => {
      setActiveDbId(dbId);
      if (category === 'TABLE') {
        const db = databases.find((d) => d.id === dbId);
        if (db?.connected) {
          void desktopQuery(
            dbId,
            `SELECT FIRST 500 * FROM ${quoteSqlIdentifier(objectName)}`,
            true
          ).then((result) => {
            if (result.success) {
              setDatabases((prev) =>
                prev.map((item) =>
                  item.id === dbId
                    ? {
                        ...item,
                        tables: item.tables.map((table) =>
                          table.name === objectName ? { ...table, rows: result.rows } : table
                        ),
                      }
                    : item
                )
              );
            } else if (result.error) {
              setUpdateBannerMsg(result.error);
            }
          });
        }
        openOrFocusTab({
          id: `tbl-${dbId}-${objectName}`,
          kind: 'TABLE',
          title: objectName,
          dbId,
          tableName: objectName,
        });
      } else {
        openOrFocusTab({
          id: `obj-${dbId}-${category}-${objectName}`,
          kind: 'OBJECT',
          title: objectName,
          dbId,
          category,
          objectName,
        });
      }
    },
    [databases, openOrFocusTab]
  );

  const handleRunScript = useCallback(
    async (dbId: string, script: string, stopOnError: boolean) => {
      const db = databases.find((d) => d.id === dbId);
      if (!db?.connected) {
        return {
          success: false,
          steps: [
            {
              index: 1,
              sql: script,
              success: false,
              message:
                'Conexão não está aberta. Use o botão Conectar no Database Explorer antes de executar scripts.',
              durationMs: 0,
            },
          ],
        };
      }
      const tx = getTxState(dbId);
      const response = await desktopRunScript(dbId, script, stopOnError, tx.autoCommit);
      if (!response.ok && response.error) {
        return {
          success: false,
          steps: [
            {
              index: 1,
              sql: script,
              success: false,
              message: response.error,
              durationMs: 0,
            },
          ],
        };
      }
      if (response.steps?.some((step) => step.success)) {
        await refreshMetadata(dbId);
        if (!tx.autoCommit) {
          setTxMap((prev) => {
            const current = prev[dbId] || tx;
            return {
              ...prev,
              [dbId]: { ...current, pendingOps: current.pendingOps + (response.steps?.length || 0) },
            };
          });
        }
      }
      return {
        success: Boolean(response.success),
        steps: response.steps || [],
      };
    },
    [databases, getTxState, refreshMetadata]
  );

  const runComponentSql = useCallback(
    async (dbId: string, sql: string) => {
      const db = databases.find((item) => item.id === dbId);
      if (!db?.connected) {
        return emptyQueryResult(
          'Conexão não está aberta. Use o botão Conectar no Database Explorer antes de executar comandos.'
        );
      }
      const tx = getTxState(dbId);
      const result = await desktopQuery(dbId, sql, tx.autoCommit);
      if (!result.success) {
        markSessionDegraded(dbId, result.error, result.iscErrorCode, result.sqlState, sql);
      } else {
        if (result.statementType === 'DDL') await refreshMetadata(dbId);
        if (!tx.autoCommit && result.statementType !== 'SELECT') {
          setTxMap((prev) => {
            const current = prev[dbId] || tx;
            return { ...prev, [dbId]: { ...current, pendingOps: current.pendingOps + 1 } };
          });
        }
      }
      return result;
    },
    [databases, getTxState, markSessionDegraded, refreshMetadata]
  );

  const executeAiSql = useCallback(
    async (
      dbId: string,
      sql: string,
      options?: { prepareOnly?: boolean; readOnly?: boolean; commitAfter?: boolean }
    ) => {
      const db = databases.find((item) => item.id === dbId);
      if (!db?.connected) {
        return emptyQueryResult(
          'Conexão não está aberta. Conecte o banco no Database Explorer antes de executar consultas via IA.'
        );
      }
      const tx = getTxState(dbId);
      const result = await desktopQuery(dbId, sql, tx.autoCommit, {
        prepareOnly: options?.prepareOnly,
      });
      if (!result.success) {
        markSessionDegraded(dbId, result.error, result.iscErrorCode, result.sqlState, sql);
        return result;
      }

      if (result.statementType === 'DDL') await refreshMetadata(dbId);

      const isWrite = result.statementType !== 'SELECT' && !options?.prepareOnly;
      if (isWrite && !tx.autoCommit && !options?.commitAfter) {
        setTxMap((prev) => {
          const current = prev[dbId] || tx;
          return { ...prev, [dbId]: { ...current, pendingOps: current.pendingOps + 1 } };
        });
        return { ...result, txPending: true, txId: tx.txId, txCommitted: false };
      }

      if (isWrite && options?.commitAfter && !tx.autoCommit) {
        // Explicit commitAfter requested on proposal card while connection is in explicit tx mode
        await desktopCommit(dbId);
        setTxMap((prev) => {
          const current = prev[dbId] || tx;
          return {
            ...prev,
            [dbId]: {
              ...current,
              txId: current.txId + 1,
              pendingOps: 0,
              snapshot: undefined,
            },
          };
        });
        pushTrace(db.alias, tx.txId, 'TRANSACTION_COMMIT', 'COMMIT WORK (Assistente IA — confirmação automática)');
        return { ...result, txPending: false, txId: tx.txId, txCommitted: true };
      }

      return { ...result, txPending: false, txId: tx.txId, txCommitted: isWrite && tx.autoCommit };
    },
    [databases, getTxState, markSessionDegraded, pushTrace, refreshMetadata]
  );

  const runScriptStatement = useCallback(
    async (dbId: string, sql: string): Promise<QueryResult> => {
      const db = databases.find((item) => item.id === dbId);
      if (!db?.connected) {
        return emptyQueryResult(
          'Conexão não está aberta. Use o botão Conectar no Database Explorer antes de executar scripts.'
        );
      }
      const tx = getTxState(dbId);
      const result = await desktopQuery(dbId, sql, tx.autoCommit);
      pushTrace(
        db.alias,
        tx.txId,
        result.success ? 'STATEMENT_EXECUTE' : 'ERROR',
        sql,
        result.durationMs,
        result.rowsAffected
      );
      if (!result.success) {
        markSessionDegraded(dbId, result.error, result.iscErrorCode, result.sqlState, sql);
      } else if (!tx.autoCommit && result.statementType !== 'SELECT') {
        setTxMap((prev) => {
          const current = prev[dbId] || tx;
          return { ...prev, [dbId]: { ...current, pendingOps: current.pendingOps + 1 } };
        });
      }
      return result;
    },
    [databases, getTxState, markSessionDegraded, pushTrace]
  );

  // Local .SQL File I/O (#17)
  const openLocalSqlIntoTab = useCallback(
    (payload: {
      filePath?: string;
      fileName: string;
      content: string;
      encoding: SqlFileEncoding;
      rawBase64?: string;
    }) => {
      if (payload.filePath) {
        const existing = tabs.find(
          (t) => t.kind === 'SQL' && t.filePath === payload.filePath
        );
        if (existing) {
          setActiveTabId(existing.id);
          return;
        }
      }
      const id = `tab-sql-file-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      openOrFocusTab({
        id,
        kind: 'SQL',
        title: payload.fileName,
        dbId: activeDb.id,
        sql: payload.content,
        result: null,
        filePath: payload.filePath,
        fileName: payload.fileName,
        encoding: payload.encoding,
        savedSql: payload.content,
        rawBase64: payload.rawBase64,
        dirty: false,
      });
    },
    [tabs, activeDb.id, openOrFocusTab]
  );

  const handleOpenSqlFile = useCallback(async () => {
    const res = await openLocalSqlFile();
    if (res.canceled) return;
    if (!res.ok) {
      setUpdateBannerMsg(res.error || 'Não foi possível abrir o arquivo .SQL.');
      return;
    }
    openLocalSqlIntoTab({
      filePath: res.filePath,
      fileName: res.fileName || 'script.sql',
      content: res.content || '',
      encoding: res.encoding || 'UTF-8',
      rawBase64: res.rawBase64,
    });
    setUpdateBannerMsg(
      `Arquivo "${res.fileName || 'script.sql'}" aberto (${res.encoding || 'UTF-8'}).`
    );
  }, [openLocalSqlIntoTab]);

  const handleSaveSqlTab = useCallback(
    async (tabId: string, forceSaveAs = false): Promise<boolean> => {
      const target = tabs.find((t) => t.id === tabId);
      if (!target || target.kind !== 'SQL') return false;
      const encoding: SqlFileEncoding = target.encoding || 'UTF-8';
      const suggested =
        target.fileName ||
        `${target.title.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || 'consulta'}.sql`;
      const res = await saveLocalSqlFile({
        content: target.sql,
        encoding,
        filePath: forceSaveAs ? undefined : target.filePath,
        suggestedName: suggested.toLowerCase().endsWith('.sql') ? suggested : `${suggested}.sql`,
      });
      if (res.canceled) return false;
      if (!res.ok) {
        setUpdateBannerMsg(res.error || 'Não foi possível salvar o arquivo .SQL.');
        return false;
      }
      const nextName = res.fileName || target.fileName || suggested;
      const nextPath = res.filePath || target.filePath;
      setTabs((prev) =>
        prev.map((t) =>
          t.id === tabId && t.kind === 'SQL'
            ? {
                ...t,
                title: nextName,
                fileName: nextName,
                filePath: nextPath,
                savedSql: t.sql,
                rawBase64: undefined,
                dirty: false,
              }
            : t
        )
      );
      setUpdateBannerMsg(`Arquivo "${nextName}" salvo (${encoding}).`);
      return true;
    },
    [tabs]
  );

  const handleChangeSqlTabEncoding = useCallback((tabId: string, nextEncoding: SqlFileEncoding) => {
    setTabs((prev) =>
      prev.map((t) => {
        if (t.id !== tabId || t.kind !== 'SQL') return t;
        if (t.rawBase64 && !t.dirty) {
          try {
            const bytes = base64ToBytes(t.rawBase64);
            const redecoded = decodeSqlBytes(bytes, nextEncoding);
            return {
              ...t,
              encoding: nextEncoding,
              sql: redecoded.text,
              savedSql: redecoded.text,
              dirty: false,
            };
          } catch {
            return { ...t, encoding: nextEncoding };
          }
        }
        return { ...t, encoding: nextEncoding };
      })
    );
  }, []);

  // Export & Import Connections JSON (#52b)
  const handleExportConnections = useCallback(() => {
    const json = exportConnectionsToJson(databases, databaseFolders, appVersion);
    downloadTextFile('ibforge_conexoes.json', json, 'application/json;charset=utf-8');
    setUpdateBannerMsg('Conexões e pastas exportadas para "ibforge_conexoes.json" (sem senhas).');
  }, [databases, databaseFolders, appVersion]);

  const handleImportConnectionsFile = useCallback(
    async (file: File) => {
      try {
        const text = await file.text();
        const parsed = parseConnectionsImportJson(text);
        if (!parsed.ok) {
          setUpdateBannerMsg(parsed.error || 'Arquivo JSON de conexões inválido.');
          return;
        }
        const merged = mergeImportedConnections(
          databases,
          databaseFolders,
          parsed.databases,
          parsed.folders
        );
        setDatabaseFolders(merged.folders);
        setDatabases(merged.databases);
        if (merged.addedDbs > 0 && isPlaceholderDatabase(activeDb)) {
          const firstReal = merged.databases.find((d) => !isPlaceholderDatabase(d));
          if (firstReal) setActiveDbId(firstReal.id);
        }
        setUpdateBannerMsg(
          `Importação concluída: ${merged.addedDbs} conexão(ões) e ${merged.addedFolders} pasta(s) adicionada(s)${
            merged.skippedDbs > 0 ? ` (${merged.skippedDbs} duplicada(s) ignorada(s))` : ''
          }.`
        );
      } catch (err) {
        setUpdateBannerMsg(
          `Erro ao importar conexões: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    },
    [databases, databaseFolders, activeDb]
  );

  const handleImportFromIbexpert = useCallback(async () => {
    const bridge = getIbexpertBridge();
    if (!bridge) {
      setUpdateBannerMsg(
        'A importação do IBExpert está disponível apenas no aplicativo desktop (.exe).'
      );
      return;
    }
    try {
      const scan = await bridge.scan();
      if (!scan?.ok) {
        setUpdateBannerMsg(scan?.error || 'Não foi possível ler a configuração do IBExpert.');
        return;
      }
      if (!scan.available) {
        setUpdateBannerMsg(scan.reason || 'IBExpert não encontrado nesta estação.');
        return;
      }
      if (!scan.supported) {
        setUpdateBannerMsg(scan.reason || 'Configuração do IBExpert não suportada.');
        return;
      }
      if (!scan.databases || scan.databases.length === 0) {
        setUpdateBannerMsg('Nenhum banco cadastrado encontrado no IBExpert.');
        return;
      }

      const currentDbs = databasesRef.current;
      const outcome = mergeIbexpertConnections(
        currentDbs,
        databaseFoldersRef.current,
        scan.databases
      );
      if (outcome.addedDbs === 0) {
        setUpdateBannerMsg(
          `IBExpert: nenhuma conexão nova (${outcome.skippedDbs} já cadastrada(s) ou duplicada(s)).`
        );
        return;
      }

      setDatabaseFolders(outcome.folders);
      setDatabases(outcome.databases);
      setActiveDbId((current) => {
        const currentDb = currentDbs.find((db) => db.id === current);
        if (current && currentDb && !isPlaceholderDatabase(currentDb)) return current;
        return outcome.databases.find((db) => !isPlaceholderDatabase(db))?.id || current;
      });

      let credentialNote = '';
      if (outcome.credentialItems.length > 0) {
        const credResult = await bridge.saveCredentials(outcome.credentialItems);
        if (credResult?.ok && credResult.saved) {
          credentialNote = ' (senhas salvas com criptografia)';
        } else if (credResult?.failed) {
          credentialNote = ' (senhas não puderam ser salvas)';
        }
      }
      setUpdateBannerMsg(
        `Importação do IBExpert: ${outcome.addedDbs} conexão(ões) adicionada(s)${
          outcome.skippedDbs > 0 ? `, ${outcome.skippedDbs} ignorada(s)` : ''
        }${credentialNote}.`
      );
    } catch (err) {
      setUpdateBannerMsg(
        `Erro ao importar do IBExpert: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }, []);

  // Saved Queries (#54)
  const handleSaveFavoriteQuery = useCallback((title: string, folder: string, sql: string) => {
    const item = createSavedQuery({ title, folder, sql });
    setSavedQueries((prev) => [item, ...prev]);
    setUpdateBannerMsg(`Consulta "${item.title}" salva na pasta "${item.folder}".`);
  }, []);

  const handleDeleteFavoriteQuery = useCallback((id: string) => {
    setSavedQueries((prev) => prev.filter((q) => q.id !== id));
  }, []);

  const handleOpenFavoriteQuery = useCallback(
    (item: SavedQueryItem, autoRun = false) => {
      openNewSqlTab(activeDb.id, item.sql, Boolean(autoRun));
    },
    [activeDb.id, openNewSqlTab]
  );

  const handleToolAction = useCallback(
    (action: IdeToolAction) => {
      if (action !== 'privacy-telemetry') {
        trackTelemetryEvent('feature_used', { feature: action });
      }
      const db = activeDb;
      switch (action) {
        case 'new-sql':
          openNewSqlTab(db.id);
          break;
        case 'open-sql-file':
          void handleOpenSqlFile();
          break;
        case 'save-sql-file':
          if (activeTab?.kind === 'SQL') {
            void handleSaveSqlTab(activeTab.id, false);
          } else {
            setUpdateBannerMsg('Abra ou selecione uma aba SQL para salvar em arquivo .SQL.');
          }
          break;
        case 'save-sql-file-as':
          if (activeTab?.kind === 'SQL') {
            void handleSaveSqlTab(activeTab.id, true);
          } else {
            setUpdateBannerMsg('Abra ou selecione uma aba SQL para salvar como arquivo .SQL.');
          }
          break;
        case 'export-connections':
          handleExportConnections();
          break;
        case 'import-connections':
          importConnInputRef.current?.click();
          break;
        case 'import-ibexpert':
          void handleImportFromIbexpert();
          break;
        case 'query-builder':
          openOrFocusTab({
            id: `qb-${db.id}`,
            kind: 'QUERY_BUILDER',
            title: `Query Builder (${db.alias})`,
            dbId: db.id,
          });
          break;
        case 'script-executive':
          openOrFocusTab({
            id: `script-${db.id}`,
            kind: 'SCRIPT_EXEC',
            title: `Script Executive (${db.alias})`,
            dbId: db.id,
          });
          break;
        case 'er-designer':
          openOrFocusTab({
            id: `er-${db.id}`,
            kind: 'DESIGNER',
            title: `Diagrama ER (${db.alias})`,
            dbId: db.id,
          });
          break;
        case 'db-comparer':
          openOrFocusTab({
            id: 'comparer-schema',
            kind: 'COMPARER',
            title: 'Comparar Bancos',
            initialMode: 'SCHEMA',
          });
          break;
        case 'data-comparer':
          openOrFocusTab({
            id: 'comparer-data',
            kind: 'COMPARER',
            title: 'Comparar Dados',
            initialMode: 'DATA',
          });
          break;
        case 'extract-metadata':
          openOrFocusTab({
            id: `extract-${db.id}`,
            kind: 'EXTRACT',
            title: `Extrair Metadados (${db.alias})`,
            dbId: db.id,
          });
          break;
        case 'ibeblock':
          openOrFocusTab({
            id: `ibeblock-${db.id}`,
            kind: 'IBEBLOCK',
            title: `IBEBlock (${db.alias})`,
            dbId: db.id,
          });
          break;
        case 'backup-restore':
          openOrFocusTab({
            id: `svc-backup-${db.id}`,
            kind: 'SERVICES',
            title: 'Backup & Restore (gbak)',
            dbId: db.id,
            initialView: 'BACKUP',
          });
          break;
        case 'db-statistics':
          openOrFocusTab({
            id: `svc-stats-${db.id}`,
            kind: 'SERVICES',
            title: 'Estatísticas (gstat)',
            dbId: db.id,
            initialView: 'STATS',
          });
          break;
        case 'validation-sweep':
          openOrFocusTab({
            id: `svc-gfix-${db.id}`,
            kind: 'SERVICES',
            title: 'Validação & Sweep (gfix)',
            dbId: db.id,
            initialView: 'GFIX',
          });
          break;
        case 'grant-manager':
          openOrFocusTab({
            id: `svc-grants-${db.id}`,
            kind: 'SERVICES',
            title: 'Usuários & Grants',
            dbId: db.id,
            initialView: 'GRANTS',
          });
          break;
        case 'data-pump':
          openOrFocusTab({
            id: `svc-pump-${db.id}`,
            kind: 'SERVICES',
            title: 'Data Pump & Export',
            dbId: db.id,
            initialView: 'PUMP',
          });
          break;
        case 'trace-monitor':
          openOrFocusTab({
            id: `svc-trace-${db.id}`,
            kind: 'SERVICES',
            title: 'Monitor SQL & Trace',
            dbId: db.id,
            initialView: 'TRACE',
          });
          break;
        case 'search-metadata':
          openOrFocusTab({
            id: `search-${db.id}`,
            kind: 'SEARCH',
            title: `Pesquisar (${db.alias})`,
            dbId: db.id,
          });
          break;
        case 'register-db':
          setShowRegisterDb(true);
          break;
        case 'create-table':
          setCreateObjModal({ dbId: db.id, category: 'TABLE' });
          break;
        case 'desktop-export':
          setShowDesktopInfo(true);
          break;
        case 'privacy-telemetry':
          setShowPrivacyTelemetry(true);
          break;
        case 'system-preferences':
          setShowSystemPreferences(true);
          break;
        case 'check-updates':
          setShowUpdateModal(true);
          break;
        case 'whats-new':
          setShowWhatsNew(true);
          break;
        case 'command-palette':
          setShowCommandPalette(true);
          break;
        case 'snippets-manager':
          setShowSnippetsModal(true);
          break;
        case 'logs-diagnostics':
          setShowLogsModal(true);
          break;
        case 'keybindings-config':
          setShowKeybindingsModal(true);
          break;
        case 'ai-assistant-config':
          setShowAiModal(true);
          break;
        case 'toggle-ai-panel':
          setLayoutPrefs((prev) => ({ ...prev, aiPanelOpen: !prev.aiPanelOpen }));
          break;
        case 'toggle-zen-mode':
          setZenMode((z) => !z);
          break;
        case 'dba-health':
        case 'dba-transactions':
        case 'dba-index-advisor':
        case 'dba-fragmentation':
        case 'dba-plan-compare':
        case 'dba-firebird-log':
        case 'dba-nbackup':
        case 'dba-profile': {
          const map: Record<string, DbaSubTab> = {
            'dba-health': 'HEALTH',
            'dba-transactions': 'TRANSACTIONS',
            'dba-index-advisor': 'INDEX_ADVISOR',
            'dba-fragmentation': 'FRAGMENTATION',
            'dba-plan-compare': 'PLAN_COMPARE',
            'dba-firebird-log': 'FIREBIRD_LOG',
            'dba-nbackup': 'NBACKUP_REPL',
            'dba-profile': 'CONN_PROFILE',
          };
          const sub = map[action];
          openOrFocusTab({
            id: `dba-${db.id}-${sub}`,
            kind: 'DBA_SUITE',
            title: `Central DBA (${db.alias})`,
            dbId: db.id,
            initialSubTab: sub,
          });
          break;
        }
        case 'eng-test-data':
        case 'eng-global-data':
        case 'eng-version-history':
        case 'eng-refactor':
        case 'eng-docs-git':
        case 'eng-scheduler': {
          const map: Record<string, EngineeringSubTab> = {
            'eng-test-data': 'TEST_DATA',
            'eng-global-data': 'GLOBAL_DATA',
            'eng-version-history': 'VERSION_HISTORY',
            'eng-refactor': 'REFACTOR',
            'eng-docs-git': 'DOCS_GIT',
            'eng-scheduler': 'SCHEDULER',
          };
          const sub = map[action];
          openOrFocusTab({
            id: `eng-${db.id}-${sub}`,
            kind: 'DATA_ENG',
            title: `Engenharia (${db.alias})`,
            dbId: db.id,
            initialSubTab: sub,
          });
          break;
        }
      }
    },
    [
      activeDb,
      activeTab,
      openNewSqlTab,
      openOrFocusTab,
      handleOpenSqlFile,
      handleSaveSqlTab,
      handleExportConnections,
      handleImportFromIbexpert,
    ]
  );

  // Listen for OS double-clicked .SQL / .FDB / .GDB files from Electron single-instance IPC (#13)
  useEffect(() => {
    const filesBridge = window.ibforgeDesktop?.files;
    if (!filesBridge) return;

    const handleExternalFile = (ev: {
      kind: 'SQL' | 'DATABASE';
      filePath: string;
      fileName: string;
      base64?: string;
    }) => {
      if (ev.kind === 'SQL' && ev.base64) {
        const decoded = decodeSqlBytes(base64ToBytes(ev.base64), 'AUTO');
        const id = `tab-sql-ext-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        openOrFocusTab({
          id,
          kind: 'SQL',
          title: ev.fileName,
          dbId: activeDb.id,
          sql: decoded.text,
          savedSql: decoded.text,
          filePath: ev.filePath,
          fileName: ev.fileName,
          encoding: decoded.encoding,
          dirty: false,
          result: null,
        });
        setUpdateBannerMsg(`Arquivo "${ev.fileName}" aberto via associação do sistema (${decoded.encoding}).`);
      } else if (ev.kind === 'DATABASE') {
        const normalizedPath = ev.filePath.toLowerCase();
        const matched = databasesRef.current.find(
          (d) => d.filePath && d.filePath.toLowerCase() === normalizedPath
        );
        if (matched) {
          setActiveDbId(matched.id);
          setUpdateBannerMsg(`Conexão "${matched.alias}" selecionada para ${ev.fileName}.`);
          if (!matched.connected) {
            setConnectTarget(matched);
          }
        } else {
          setEditingDb(null);
          setShowRegisterDb(true);
          setUpdateBannerMsg(`Arquivo Firebird recebido: ${ev.filePath} — registre a conexão para conectar.`);
        }
      }
    };

    const unsubscribe = filesBridge.onOpenExternalFile?.(handleExternalFile);
    if (filesBridge.getPendingExternalFiles) {
      void filesBridge.getPendingExternalFiles().then((pending) => {
        pending.forEach(handleExternalFile);
      });
    }

    return () => {
      unsubscribe?.();
    };
  }, [activeDb.id, openOrFocusTab]);

  // Global IDE keyboard shortcuts (Command Palette, F12, Extract, Search, Ctrl+O/S/Shift+S, Ctrl+W, Ctrl+Shift+T, Ctrl+Shift+Z)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if ((mod && !e.shiftKey && key === 'k') || (mod && e.shiftKey && key === 'p')) {
        e.preventDefault();
        setShowCommandPalette((v) => !v);
      } else if (e.key === 'F12' && !mod) {
        e.preventDefault();
        handleToolAction('new-sql');
      } else if (mod && e.shiftKey && key === 'm') {
        e.preventDefault();
        handleToolAction('extract-metadata');
      } else if (mod && e.shiftKey && key === 'f') {
        e.preventDefault();
        handleToolAction('search-metadata');
      } else if (mod && e.shiftKey && !e.altKey && key === 'z') {
        e.preventDefault();
        setZenMode((z) => !z);
      } else if (mod && e.shiftKey && !e.altKey && key === 'i') {
        e.preventDefault();
        setLayoutPrefs((prev) => ({ ...prev, aiPanelOpen: !prev.aiPanelOpen }));
      } else if (mod && !e.shiftKey && !e.altKey && key === 'o') {
        e.preventDefault();
        void handleOpenSqlFile();
      } else if (mod && !e.shiftKey && !e.altKey && key === 's') {
        if (activeTab?.kind === 'SQL') {
          e.preventDefault();
          void handleSaveSqlTab(activeTab.id, false);
        }
      } else if (mod && e.shiftKey && !e.altKey && key === 's') {
        if (activeTab?.kind === 'SQL') {
          e.preventDefault();
          void handleSaveSqlTab(activeTab.id, true);
        }
      } else if (mod && !e.shiftKey && !e.altKey && key === 'w') {
        if (activeTab && !activeTab.pinned) {
          e.preventDefault();
          closeTab(activeTab.id);
        }
      } else if (mod && e.shiftKey && !e.altKey && key === 't') {
        e.preventDefault();
        handleReopenClosedTab();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    handleToolAction,
    handleOpenSqlFile,
    handleSaveSqlTab,
    activeTab,
    closeTab,
    handleReopenClosedTab,
  ]);

  const handleCreateObjectSubmit = async (
    dbId: string,
    category: ObjectCategory,
    name: string,
    extra?: string
  ) => {
    const db = databases.find((item) => item.id === dbId);
    if (!db?.connected) {
      setUpdateBannerMsg('Conecte o banco antes de criar objetos.');
      return;
    }

    const firstTable = db.tables[0]?.name;
    const complexTemplates: Partial<Record<ObjectCategory, string>> = {
      VIEW: `CREATE VIEW ${name} AS\nSELECT * FROM ${firstTable ? quoteSqlIdentifier(firstTable) : 'RDB$DATABASE'};`,
      PROCEDURE: `CREATE OR ALTER PROCEDURE ${name}\nAS\nBEGIN\n  /* Implemente a procedure e use SUSPEND para retornar linhas. */\nEND`,
      TRIGGER: `CREATE OR ALTER TRIGGER ${name} FOR ${firstTable ? quoteSqlIdentifier(firstTable) : 'SUA_TABELA'}\nACTIVE BEFORE INSERT POSITION 0\nAS\nBEGIN\n  /* Implemente a trigger. */\nEND`,
      FUNCTION: `CREATE OR ALTER FUNCTION ${name}\nRETURNS INTEGER\nAS\nBEGIN\n  RETURN 0;\nEND`,
      PACKAGE: `CREATE OR ALTER PACKAGE ${name}\nAS\nBEGIN\n  FUNCTION PING RETURNS INTEGER;\nEND`,
    };
    const template = complexTemplates[category];
    if (template) {
      openNewSqlTab(dbId, template, false);
      return;
    }

    const escapedExtra = (extra || '').replace(/'/g, "''");
    const ddlByCategory: Partial<Record<ObjectCategory, string>> = {
      TABLE: `CREATE TABLE ${name} (\n  ID INTEGER NOT NULL PRIMARY KEY,\n  DESCRICAO VARCHAR(120)\n)`,
      DOMAIN: `CREATE DOMAIN ${name} AS ${extra || 'VARCHAR(100)'}`,
      GENERATOR: `CREATE SEQUENCE ${name}`,
      EXCEPTION: `CREATE EXCEPTION ${name} '${escapedExtra || 'Erro de validação.'}'`,
      ROLE: `CREATE ROLE ${name}`,
    };
    const ddl = ddlByCategory[category];
    if (!ddl) return;

    const tx = getTxState(dbId);
    const result = await desktopQuery(dbId, ddl, tx.autoCommit);
    if (!result.success) {
      setUpdateBannerMsg(result.error || `Falha ao criar ${category} ${name}.`);
      return;
    }
    pushTrace(db.alias, tx.txId, 'DDL_CHANGE', ddl, result.durationMs, result.rowsAffected);
    if (!tx.autoCommit) {
      setTxMap((prev) => ({
        ...prev,
        [dbId]: {
          ...(prev[dbId] || tx),
          pendingOps: (prev[dbId] || tx).pendingOps + 1,
        },
      }));
    }
    await refreshMetadata(dbId);
    handleOpenObject(dbId, category, name);
  };

  const activeTx = getTxState(activeDb.id);

  const tabIcon = (kind: WorkspaceTab['kind']) => {
    switch (kind) {
      case 'SQL':
        return <Terminal className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400" />;
      case 'TABLE':
        return <Table2 className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400" />;
      case 'DESIGNER':
        return <Network className="w-3.5 h-3.5 text-slate-500" />;
      case 'COMPARER':
        return <GitCompare className="w-3.5 h-3.5 text-slate-500" />;
      case 'SCRIPT_EXEC':
        return <FileCode2 className="w-3.5 h-3.5 text-slate-500" />;
      case 'IBEBLOCK':
        return <Blocks className="w-3.5 h-3.5 text-slate-500" />;
      case 'EXTRACT':
        return <Download className="w-3.5 h-3.5 text-slate-500" />;
      case 'SERVICES':
        return <HardDrive className="w-3.5 h-3.5 text-slate-500" />;
      case 'SEARCH':
        return <Search className="w-3.5 h-3.5 text-slate-500" />;
      case 'QUERY_BUILDER':
        return <LayoutGrid className="w-3.5 h-3.5 text-slate-500" />;
      case 'DBA_SUITE':
        return <Activity className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400" />;
      case 'DATA_ENG':
        return <BookOpen className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400" />;
      default:
        return <Cpu className="w-3.5 h-3.5 text-slate-500" />;
    }
  };

  const aiWorkspaceContext: ActiveWorkspaceContext = useMemo(() => {
    const validActiveDb = activeDb && !isPlaceholderDatabase(activeDb) ? activeDb : null;
    let activeEditor: ActiveEditorContext | null = null;
    if (activeTab) {
      if (activeTab.kind === 'SQL') {
        activeEditor = {
          tabId: activeTab.id,
          kind: 'SQL',
          title: activeTab.title,
          dbId: activeTab.dbId,
          code: activeTab.sql,
        };
      } else if (activeTab.kind === 'OBJECT') {
        const tabDb = databases.find((d) => d.id === activeTab.dbId) || validActiveDb;
        let code = activeTab.draftSource;
        if (!code && tabDb) {
          if (activeTab.category === 'PROCEDURE') {
            const p = tabDb.procedures.find((x) => x.name === activeTab.objectName);
            if (p) code = generateProcedureDDL(p, true).replace(/\^\s*$/, '').trim();
          } else if (activeTab.category === 'TRIGGER') {
            const tr = tabDb.triggers.find((x) => x.name === activeTab.objectName);
            if (tr) code = generateTriggerDDL(tr, true).replace(/\^\s*$/, '').trim();
          } else if (activeTab.category === 'VIEW') {
            const v = tabDb.views.find((x) => x.name === activeTab.objectName);
            if (v) code = generateViewDDL(v).trim();
          }
        }
        activeEditor = {
          tabId: activeTab.id,
          kind: 'OBJECT',
          title: activeTab.title,
          dbId: activeTab.dbId,
          objectCategory: activeTab.category,
          objectName: activeTab.objectName,
          code,
        };
      } else if (activeTab.kind === 'TABLE') {
        activeEditor = {
          tabId: activeTab.id,
          kind: 'TABLE',
          title: activeTab.title,
          dbId: activeTab.dbId,
          tableName: activeTab.tableName,
        };
      } else {
        activeEditor = {
          tabId: activeTab.id,
          kind: activeTab.kind,
          title: activeTab.title,
          dbId: 'dbId' in activeTab ? activeTab.dbId : undefined,
        };
      }
    }
    return {
      databases,
      activeDb: validActiveDb,
      activeEditor,
    };
  }, [activeDb, activeTab, databases]);

  if (systemClosedScreen) {
    return (
      <div className="h-screen w-screen flex flex-col items-center justify-center bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 p-6 text-center space-y-4">
        <div className="font-display text-lg font-bold">IBForge Studio encerrado para aplicação da atualização</div>
        <p className="text-xs text-slate-500 max-w-md">
          A sessão foi encerrada com segurança e todas as alterações de banco foram preservadas. Clique abaixo para reabrir com a versão mais recente.
        </p>
        <button
          type="button"
          onClick={() => {
            if (detectedRelease?.latestVersion) {
              setAppVersion(detectedRelease.latestVersion);
              setDetectedRelease(null);
            }
            setSystemClosedScreen(false);
          }}
          className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded flex items-center gap-1.5"
        >
          <RotateCw className="w-3.5 h-3.5" /> Reabrir IBForge Studio
        </button>
      </div>
    );
  }

  const existingFavoriteFolders = Array.from(
    new Set(savedQueries.map((q) => q.folder).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b, 'pt-BR'));

  const handleWindowDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    if (!Array.from(e.dataTransfer.types || []).includes('Files')) return;
    e.preventDefault();
    fileDragCounterRef.current += 1;
    setIsFileDragging(true);
  };

  const handleWindowDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!Array.from(e.dataTransfer.types || []).includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleWindowDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (!Array.from(e.dataTransfer.types || []).includes('Files')) return;
    fileDragCounterRef.current = Math.max(0, fileDragCounterRef.current - 1);
    if (fileDragCounterRef.current === 0) setIsFileDragging(false);
  };

  const handleWindowDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    fileDragCounterRef.current = 0;
    setIsFileDragging(false);
    const files = Array.from(e.dataTransfer.files || []);
    if (files.length === 0) return;
    const sqlFiles = files.filter((f) => /\.(sql|txt)$/i.test(f.name));
    if (sqlFiles.length === 0) return;
    e.preventDefault();
    for (const file of sqlFiles) {
      const res = await readDroppedSqlFile(file);
      if (res.ok) {
        openLocalSqlIntoTab({
          filePath: res.filePath,
          fileName: res.fileName || file.name,
          content: res.content || '',
          encoding: res.encoding || 'UTF-8',
          rawBase64: res.rawBase64,
        });
      } else if (res.error) {
        setUpdateBannerMsg(res.error);
      }
    }
  };

  return (
    <div
      onDragEnter={handleWindowDragEnter}
      onDragOver={handleWindowDragOver}
      onDragLeave={handleWindowDragLeave}
      onDrop={(e) => void handleWindowDrop(e)}
      className="relative h-screen w-screen flex flex-col overflow-hidden bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
    >
      {/* Hidden JSON file picker for Import Connections (#52b) */}
      <input
        ref={importConnInputRef}
        type="file"
        accept=".json,application/json"
        className="sr-only"
        aria-label="Selecionar arquivo JSON de conexões"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleImportConnectionsFile(file);
          e.target.value = '';
        }}
      />

      {/* Drag & Drop .SQL Overlay (#17) */}
      {isFileDragging && (
        <div
          aria-live="polite"
          className="fixed inset-0 z-50 bg-blue-950/60 backdrop-blur-[2px] flex items-center justify-center pointer-events-none"
        >
          <div className="px-8 py-6 rounded-xl border-2 border-dashed border-blue-400 bg-white dark:bg-slate-900 shadow-2xl text-center space-y-2">
            <FolderOpen className="w-10 h-10 text-blue-600 dark:text-blue-400 mx-auto" />
            <div className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
              Solte arquivos .SQL para abrir no Editor
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Detecção automática de encoding UTF-8 e Windows-1252 (ANSI)
            </p>
          </div>
        </div>
      )}
      {/* Tasteful Celebration Spark Burst */}
      <CelebrationBurst
        burstKey={celebration.key}
        label={celebration.label}
        enabled={visualPrefs.showCelebrations && visualPrefs.effectsLevel !== 'OFF'}
      />

      {/* Desktop Menu Bar + Quick Tool Strip (Hidden in Zen Mode) */}
      {!zenMode && (
        <MenuBar
          darkMode={darkMode}
          onToggleTheme={() => setDarkMode((d) => !d)}
          onAction={handleToolAction}
          activeDbAlias={activeDb.alias}
          activeEnvironment={activeDb.environment}
          currentVersion={appVersion}
          availableUpdateVersion={detectedRelease?.hasUpdate ? detectedRelease.latestVersion : undefined}
          updateDownloadState={updateDownload}
          showEnvironmentGlow={visualPrefs.showEnvironmentGlow}
          zenMode={zenMode}
          aiPanelOpen={Boolean(layoutPrefs.aiPanelOpen)}
        />
      )}

      {/* Session Recovery Banner (#48) */}
      {Object.entries(sessionHealthMap)
        .filter(([, entry]) => entry.status === 'DEGRADED' || entry.status === 'RECONNECTING')
        .map(([dbId, entry]) => {
          const targetDb = databases.find((d) => d.id === dbId);
          if (!targetDb) return null;
          const summary = buildSessionLostSummary(
            targetDb.alias,
            entry.pendingOpsLost || 0,
            Boolean(entry.wasDml)
          );
          const isReconnecting = entry.status === 'RECONNECTING';
          return (
            <div
              key={dbId}
              role="alert"
              data-testid="session-recovery-banner"
              className="px-4 py-2 bg-amber-50 dark:bg-amber-950/60 border-b border-amber-300 dark:border-amber-800 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-950 dark:text-amber-100 shrink-0"
            >
              <div className="flex items-start gap-2 min-w-0 flex-1">
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="min-w-0">
                  <span className="font-semibold">{summary.title}</span>{' '}
                  <span className="text-amber-900/90 dark:text-amber-200/90">{summary.detail}</span>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  data-testid="session-recovery-reconnect-btn"
                  disabled={isReconnecting}
                  onClick={() => void handleReconnectDb(dbId)}
                  className="px-3 py-1 font-semibold text-white bg-amber-700 hover:bg-amber-800 disabled:opacity-60 rounded flex items-center gap-1.5"
                >
                  <RotateCw className={`w-3.5 h-3.5 ${isReconnecting ? 'animate-spin' : ''}`} aria-hidden="true" />
                  {isReconnecting ? 'Reconectando...' : 'Reconectar agora'}
                </button>
                <button
                  type="button"
                  onClick={() => clearSessionHealth(dbId)}
                  className="text-amber-800 dark:text-amber-300 underline"
                >
                  Dispensar
                </button>
              </div>
            </div>
          );
        })}

      {updateBannerMsg && (
        <div className="px-4 py-1.5 bg-emerald-50 dark:bg-emerald-950/60 border-b border-emerald-200 dark:border-emerald-800 flex items-center justify-between text-xs text-emerald-900 dark:text-emerald-200 shrink-0">
          <span className="font-medium">{updateBannerMsg}</span>
          <button type="button" onClick={() => setUpdateBannerMsg(null)} className="text-emerald-700 dark:text-emerald-300 underline">
            Dispensar
          </button>
        </div>
      )}

      {/* Main Split Workspace */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left Sidebar: Database Explorer (Hidden in Zen Mode) */}
        {!zenMode && (
          <>
            <DatabaseExplorer
              databases={databases}
              folders={databaseFolders}
              activeDbId={activeDb.id}
              connectingDbId={connectingDbId}
              refreshingDbId={refreshingDbId}
              sessionHealthMap={sessionHealthMap}
              onReconnectDb={(dbId) => {
                void handleReconnectDb(dbId);
              }}
              onSelectDb={setActiveDbId}
              onToggleConnect={(dbId) => {
                void handleToggleConnect(dbId);
              }}
              onRefreshMetadata={(dbId) => {
                void refreshMetadata(dbId, true);
              }}
              onRefreshCategory={(dbId, category) => {
                void refreshMetadataCategory(dbId, category);
              }}
              onDuplicateDb={handleDuplicateDb}
              onRevealDbFolder={(dbId) => {
                void handleRevealDbFolder(dbId);
              }}
              onDropObject={(dbId, category, objectName) => {
                void handleRequestDropObject(dbId, category, objectName);
              }}
              onOpenObject={handleOpenObject}
              onOpenSystemQuery={(dbId, sysTable) =>
                openNewSqlTab(dbId, `SELECT * FROM ${sysTable};`, true)
              }
              onRunQuickSql={(dbId, sql, autoRun) => openNewSqlTab(dbId, sql, Boolean(autoRun))}
              onOpenCrudGenerator={(dbId, tableName) => setCrudGeneratorTarget({ dbId, tableName })}
              onNotify={(msg) => setUpdateBannerMsg(msg)}
              onCreateObject={(dbId, category) => setCreateObjModal({ dbId, category })}
              onRegisterDb={(folderId) => {
                setEditingDb(null);
                setRegisterDbFolderId(folderId);
                setShowRegisterDb(true);
              }}
              onEditDb={(dbId) => {
                const db = databases.find((item) => item.id === dbId);
                if (db) {
                  setEditingDb(db);
                  setRegisterDbFolderId(db.folderId);
                  setShowRegisterDb(true);
                }
              }}
              onDeleteDb={(dbId) => {
                const target = databases.find((item) => item.id === dbId);
                if (!target || !window.confirm(`Remover a conexão "${target.alias}" do IBForge? O arquivo do banco não será apagado.`)) return;
                void desktopDisconnect(dbId);
                const remaining = databases.filter((item) => item.id !== dbId);
                setDatabases(remaining);
                setTabs((prev) => {
                  const next = prev.filter((tab) => !('dbId' in tab) || tab.dbId !== dbId);
                  if (next.length > 0) return next;
                  const emptyTab: WorkspaceTab = {
                    id: 'tab-sql-empty',
                    kind: 'SQL',
                    title: 'SQL Editor',
                    dbId: '',
                    sql: '',
                    result: null,
                  };
                  setActiveTabId(emptyTab.id);
                  return [emptyTab];
                });
                setTxMap((prev) => { const next = { ...prev }; delete next[dbId]; return next; });
                clearSessionHealth(dbId);
                setStartupPrefs((prev) => sanitizeLastConnectedDb(prev, remaining));
                if (activeDbId === dbId) setActiveDbId(remaining[0]?.id || '');
              }}
              onCreateFolder={(name, parentId, color) => {
                handleCreateFolder(name, parentId, color);
              }}
              onRenameFolder={handleRenameFolder}
              onChangeFolderColor={handleChangeFolderColor}
              onDeleteFolder={handleDeleteFolder}
              onMoveDbToFolder={handleMoveDbToFolder}
              width={layoutPrefs.explorerWidth}
              onExportConnections={handleExportConnections}
              onImportConnections={() => importConnInputRef.current?.click()}
              onImportIbexpert={
                typeof window !== 'undefined' && window.ibforgeDesktop?.ibexpert
                  ? () => void handleImportFromIbexpert()
                  : undefined
              }
              savedQueriesCount={savedQueries.length}
              historyCount={sqlHistory.length}
              activeSidebarView={sidebarView}
              onChangeSidebarView={setSidebarView}
              favoritesContent={
                <SavedQueriesPanel
                  queries={savedQueries}
                  onOpenQuery={handleOpenFavoriteQuery}
                  onCreateQuery={handleSaveFavoriteQuery}
                  onDeleteQuery={handleDeleteFavoriteQuery}
                  onNotify={(msg) => setUpdateBannerMsg(msg)}
                />
              }
              historyContent={
                <ExecutionHistoryPanel
                  history={sqlHistory}
                  onOpenSql={(sql, autoRun) => openNewSqlTab(activeDb.id, sql, Boolean(autoRun))}
                  onSaveFavorite={handleSaveFavoriteQuery}
                  onNotify={(msg) => setUpdateBannerMsg(msg)}
                />
              }
            />

            {/* Resizable Vertical Splitter between Explorer and Main Workspace (#9) */}
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Redimensionar largura do painel lateral"
              data-testid="explorer-splitter"
              onMouseDown={handleExplorerSplitterMouseDown}
              onDoubleClick={() =>
                setLayoutPrefs((prev) => ({ ...prev, explorerWidth: DEFAULT_EXPLORER_WIDTH }))
              }
              title="Arraste para redimensionar o Database Explorer (duplo clique restaura padrão)"
              className={`w-1.5 shrink-0 cursor-col-resize transition-colors select-none ${
                isResizingExplorer
                  ? 'bg-blue-600/60'
                  : 'bg-transparent hover:bg-blue-500/35'
              }`}
            />
          </>
        )}

        {/* Center MDI Tabbed Workspace */}
        <main className="flex-1 min-w-0 h-full flex flex-col overflow-hidden bg-white dark:bg-slate-950">
          {/* MDI Tab Bar (#5 Drag & Drop, Pin, Context Menu, #7 Env Badges, #17 Dirty dot) */}
          <div
            role="tablist"
            aria-label="Janelas abertas na área de trabalho"
            className="h-9 px-2 flex items-center gap-0.5 bg-slate-100 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 overflow-x-auto shrink-0"
          >
            {tabs.map((tab) => {
              const isSelected = activeTab?.id === tab.id;
              const tabDb = 'dbId' in tab ? databases.find((d) => d.id === tab.dbId) : undefined;
              const env = tabDb && !isPlaceholderDatabase(tabDb) ? tabDb.environment : undefined;
              const envShort =
                env === 'PRODUCAO'
                  ? 'PROD'
                  : env === 'HOMOLOGACAO'
                    ? 'HOM'
                    : env === 'DESENVOLVIMENTO'
                      ? 'DEV'
                      : '';
              const envBadgeCls =
                env === 'PRODUCAO'
                  ? 'bg-red-100 text-red-700 dark:bg-red-950/80 dark:text-red-300 border-red-300/70 dark:border-red-800'
                  : env === 'HOMOLOGACAO'
                    ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/80 dark:text-amber-300 border-amber-300/70 dark:border-amber-800'
                    : env === 'DESENVOLVIMENTO'
                      ? 'bg-blue-100 text-blue-700 dark:bg-blue-950/80 dark:text-blue-300 border-blue-300/70 dark:border-blue-800'
                      : '';
              const isDirtyTab = (tab.kind === 'SQL' || tab.kind === 'OBJECT') && Boolean(tab.dirty);
              const isDropTarget = dragOverTabId === tab.id && draggedTabId && draggedTabId !== tab.id;
              return (
                <div
                  key={tab.id}
                  draggable
                  data-tab-id={tab.id}
                  onDragStart={(e) => {
                    setDraggedTabId(tab.id);
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/x-ibforge-tab', tab.id);
                  }}
                  onDragOver={(e) => {
                    if (!draggedTabId) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    if (dragOverTabId !== tab.id) setDragOverTabId(tab.id);
                  }}
                  onDragLeave={() => {
                    if (dragOverTabId === tab.id) setDragOverTabId(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const sourceId = e.dataTransfer.getData('text/x-ibforge-tab') || draggedTabId;
                    if (sourceId && sourceId !== tab.id) {
                      handleReorderTabs(sourceId, tab.id);
                    }
                    setDraggedTabId(null);
                    setDragOverTabId(null);
                  }}
                  onDragEnd={() => {
                    setDraggedTabId(null);
                    setDragOverTabId(null);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    const x = Math.min(e.clientX, window.innerWidth - 220);
                    const y = Math.min(e.clientY, window.innerHeight - 190);
                    setTabContextMenu({ tabId: tab.id, x, y });
                  }}
                  className={`group flex items-center gap-1.5 pl-2.5 pr-1.5 h-full text-xs border-r border-slate-200 dark:border-slate-800 transition-colors shrink-0 ${
                    isDropTarget ? 'border-l-2 border-l-blue-600 bg-blue-50/70 dark:bg-blue-950/50' : ''
                  } ${
                    isSelected
                      ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-semibold border-t-2 ibf-accent-tab-active'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    onClick={() => setActiveTabId(tab.id)}
                    className="flex items-center gap-1.5 whitespace-nowrap"
                  >
                    {tab.pinned && (
                      <Pin
                        className="w-3 h-3 text-blue-600 dark:text-blue-400 shrink-0"
                        aria-label="Aba fixada"
                      />
                    )}
                    <span aria-hidden="true">{tabIcon(tab.kind)}</span>
                    <span className="max-w-[170px] truncate">{tab.title}</span>
                    {isDirtyTab && (
                      <span
                        data-testid="tab-dirty-dot"
                        title="Alterações não salvas"
                        aria-label="Alterações não salvas"
                        className="w-2 h-2 rounded-full bg-amber-500 shrink-0"
                      />
                    )}
                    {envShort && (
                      <span
                        data-testid={`tab-env-${envShort}`}
                        title={`Ambiente: ${env}`}
                        className={`px-1 py-0 text-[9px] font-mono font-bold leading-4 rounded border ${envBadgeCls}`}
                      >
                        {envShort}
                      </span>
                    )}
                  </button>
                  {tab.pinned ? (
                    <button
                      type="button"
                      onClick={() => handleTogglePinTab(tab.id)}
                      aria-label={`Desafixar aba ${tab.title}`}
                      title="Desafixar aba"
                      className="p-0.5 rounded text-blue-500 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-800"
                    >
                      <PinOff className="w-3 h-3" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => closeTab(tab.id)}
                      aria-label={`Fechar aba ${tab.title}`}
                      className="p-0.5 rounded text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-800"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {/* Active Workspace Tab Body */}
          <div className="flex-1 min-h-0 overflow-hidden">
            {!activeTab ? (
              <div className="h-full flex flex-col items-center justify-center p-8 text-center space-y-5 overflow-auto">
                <div className="space-y-1.5">
                  <h1 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                    IBForge Studio — Área de Trabalho Firebird
                  </h1>
                  <p className="text-xs text-slate-500 dark:text-slate-400 max-w-lg mx-auto">
                    Selecione qualquer objeto no Database Explorer à esquerda ou escolha um atalho abaixo para começar imediatamente.
                  </p>
                </div>

                {(() => {
                  const restorableDbs = databases.filter(
                    (d) =>
                      !isPlaceholderDatabase(d) &&
                      !d.connected &&
                      (sessionStore.perDbSessions[d.id]?.tabs.length ?? 0) > 0
                  );
                  if (restorableDbs.length === 0) return null;
                  return (
                    <div className="max-w-2xl w-full p-3 rounded-lg border border-blue-200 dark:border-blue-900/70 bg-blue-50/70 dark:bg-blue-950/30 text-left space-y-2">
                      <div className="text-[11px] font-semibold text-blue-900 dark:text-blue-200 flex items-center gap-1.5">
                        <Database className="w-3.5 h-3.5" />
                        Sessões salvas — conecte para reabrir todas as abas exatamente como estavam:
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {restorableDbs.map((d) => {
                          const count = sessionStore.perDbSessions[d.id]?.tabs.length ?? 0;
                          return (
                            <button
                              key={d.id}
                              type="button"
                              disabled={connectingDbId === d.id}
                              onClick={() => void handleToggleConnect(d.id)}
                              className="px-3 py-1.5 text-xs font-medium rounded-md bg-white dark:bg-slate-900 border border-blue-200 dark:border-blue-800 hover:border-blue-500 text-slate-800 dark:text-slate-100 inline-flex items-center gap-2 transition-colors disabled:opacity-50"
                            >
                              <span className="font-semibold text-blue-700 dark:text-blue-400">{d.alias}</span>
                              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                {count} aba{count > 1 ? 's' : ''} salva{count > 1 ? 's' : ''}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 max-w-3xl w-full text-left">
                  {[
                    {
                      title: 'Editor SQL',
                      desc: 'Consultas com autocompletar, plano e grade editável',
                      shortcut: 'F12',
                      icon: <Terminal className="w-4 h-4 text-blue-600 dark:text-blue-400" />,
                      onClick: () => openNewSqlTab(activeDb.id),
                    },
                    {
                      title: 'Query Builder',
                      desc: 'JOINs visuais, filtros AND/OR, agregações e GROUP BY',
                      shortcut: 'Visual',
                      icon: <LayoutGrid className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />,
                      onClick: () => handleToolAction('query-builder'),
                    },
                    {
                      title: 'Saúde Firebird',
                      desc: 'Gap OIT/OAT, Sweep, latência ao vivo e diagnóstico',
                      shortcut: 'DBA',
                      icon: <HeartPulse className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />,
                      onClick: () => handleToolAction('dba-health'),
                    },
                    {
                      title: 'Diagrama ER',
                      desc: 'Relações FK animadas, busca e inspetor de tabelas',
                      shortcut: 'ERD',
                      icon: <Network className="w-4 h-4 text-sky-600 dark:text-sky-400" />,
                      onClick: () => handleToolAction('er-designer'),
                    },
                  ].map((card) => (
                    <SpotlightCard
                      key={card.title}
                      onClick={card.onClick}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          card.onClick();
                        }
                      }}
                      className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/70 hover:border-blue-400 dark:hover:border-blue-600 cursor-pointer transition-colors space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        {card.icon}
                        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-400">
                          {card.shortcut}
                        </span>
                      </div>
                      <div className="font-display font-semibold text-xs text-slate-900 dark:text-slate-100">
                        {card.title}
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                        {card.desc}
                      </p>
                    </SpotlightCard>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openNewSqlTab(activeDb.id)}
                    className="px-4 py-2 text-xs font-semibold text-white ibf-accent-btn rounded"
                  >
                    Abrir Editor SQL (F12)
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowSnippetsModal(true)}
                    className="px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded flex items-center gap-1.5"
                  >
                    <Code2 className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" /> Snippets SQL
                  </button>
                  {closedTabsStack.length > 0 && (
                    <button
                      type="button"
                      onClick={handleReopenClosedTab}
                      className="px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded flex items-center gap-1.5"
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> Reabrir Última Aba (Ctrl+Shift+T)
                    </button>
                  )}
                </div>
              </div>
            ) : activeTab.kind === 'SQL' ? (
              (() => {
                const tabDb = databases.find((d) => d.id === activeTab.dbId) || activeDb;
                const tabTx = getTxState(tabDb.id);
                return (
                  <SqlEditorTab
                    tabId={activeTab.id}
                    db={tabDb}
                    sql={activeTab.sql}
                    executedSql={activeTab.executedSql}
                    onChangeSql={(nextSql) =>
                      setTabs((prev) =>
                        prev.map((t) => {
                          if (t.id !== activeTab.id || t.kind !== 'SQL') return t;
                          const ensured = ensureSqlSubTabs(t.sql, t.subTabs, t.activeSubTabId, {
                            executedSql: t.executedSql,
                            result: t.result,
                            filePath: t.filePath,
                            fileName: t.fileName,
                            encoding: t.encoding,
                            savedSql: t.savedSql,
                            rawBase64: t.rawBase64,
                            dirty: t.dirty,
                          });
                          const hasFile = Boolean(ensured.active.filePath || ensured.active.fileName);
                          const isDirty = hasFile
                            ? nextSql !== (ensured.active.savedSql ?? '')
                            : ensured.active.dirty;
                          const nextSubs = patchSqlSubTab(ensured.subTabs, ensured.activeSubTabId, {
                            sql: nextSql,
                            dirty: isDirty,
                          });
                          return {
                            ...t,
                            sql: nextSql,
                            dirty: isDirty,
                            subTabs: nextSubs,
                            activeSubTabId: ensured.activeSubTabId,
                          };
                        })
                      )
                    }
                    result={activeTab.result}
                    subTabs={ensureSqlSubTabs(activeTab.sql, activeTab.subTabs, activeTab.activeSubTabId, {
                      executedSql: activeTab.executedSql,
                      result: activeTab.result,
                      filePath: activeTab.filePath,
                      fileName: activeTab.fileName,
                      encoding: activeTab.encoding,
                      savedSql: activeTab.savedSql,
                      rawBase64: activeTab.rawBase64,
                      dirty: activeTab.dirty,
                    }).subTabs}
                    activeSubTabId={ensureSqlSubTabs(activeTab.sql, activeTab.subTabs, activeTab.activeSubTabId).activeSubTabId}
                    onSelectSubTab={(subId) =>
                      setTabs((prev) =>
                        prev.map((t) => {
                          if (t.id !== activeTab.id || t.kind !== 'SQL') return t;
                          const ensured = ensureSqlSubTabs(t.sql, t.subTabs, t.activeSubTabId, {
                            executedSql: t.executedSql,
                            result: t.result,
                            filePath: t.filePath,
                            fileName: t.fileName,
                            encoding: t.encoding,
                            savedSql: t.savedSql,
                            rawBase64: t.rawBase64,
                            dirty: t.dirty,
                          });
                          const target = ensured.subTabs.find((s) => s.id === subId);
                          if (!target) return t;
                          return {
                            ...t,
                            sql: target.sql,
                            executedSql: target.executedSql,
                            result: target.result ?? null,
                            filePath: target.filePath,
                            fileName: target.fileName,
                            encoding: target.encoding,
                            savedSql: target.savedSql,
                            rawBase64: target.rawBase64,
                            dirty: target.dirty,
                            subTabs: ensured.subTabs,
                            activeSubTabId: target.id,
                          };
                        })
                      )
                    }
                    onAddSubTab={() =>
                      setTabs((prev) =>
                        prev.map((t) => {
                          if (t.id !== activeTab.id || t.kind !== 'SQL') return t;
                          const ensured = ensureSqlSubTabs(t.sql, t.subTabs, t.activeSubTabId, {
                            executedSql: t.executedSql,
                            result: t.result,
                            filePath: t.filePath,
                            fileName: t.fileName,
                            encoding: t.encoding,
                            savedSql: t.savedSql,
                            rawBase64: t.rawBase64,
                            dirty: t.dirty,
                          });
                          const added = addSqlSubTab(ensured.subTabs, '');
                          return {
                            ...t,
                            sql: added.created.sql,
                            executedSql: undefined,
                            result: null,
                            filePath: undefined,
                            fileName: undefined,
                            savedSql: undefined,
                            rawBase64: undefined,
                            dirty: false,
                            subTabs: added.subTabs,
                            activeSubTabId: added.activeSubTabId,
                          };
                        })
                      )
                    }
                    onCloseSubTab={(subId) =>
                      setTabs((prev) =>
                        prev.map((t) => {
                          if (t.id !== activeTab.id || t.kind !== 'SQL') return t;
                          const ensured = ensureSqlSubTabs(t.sql, t.subTabs, t.activeSubTabId, {
                            executedSql: t.executedSql,
                            result: t.result,
                            filePath: t.filePath,
                            fileName: t.fileName,
                            encoding: t.encoding,
                            savedSql: t.savedSql,
                            rawBase64: t.rawBase64,
                            dirty: t.dirty,
                          });
                          const closed = closeSqlSubTab(ensured.subTabs, ensured.activeSubTabId, subId);
                          const nextActive = closed.subTabs.find((s) => s.id === closed.activeSubTabId) || closed.subTabs[0];
                          return {
                            ...t,
                            sql: nextActive.sql,
                            executedSql: nextActive.executedSql,
                            result: nextActive.result ?? null,
                            filePath: nextActive.filePath,
                            fileName: nextActive.fileName,
                            encoding: nextActive.encoding,
                            savedSql: nextActive.savedSql,
                            rawBase64: nextActive.rawBase64,
                            dirty: nextActive.dirty,
                            subTabs: closed.subTabs,
                            activeSubTabId: closed.activeSubTabId,
                          };
                        })
                      )
                    }
                    txState={tabTx}
                    history={sqlHistory}
                    isExecuting={Boolean(executingTabs[activeTab.id])}
                    onExecute={(s) => handleExecuteSqlInTab(activeTab.id, tabDb.id, s, false)}
                    onExecuteAll={async (statements) => {
                      const out: QueryResult[] = [];
                      for (const stmt of statements) {
                        const r = tabDb.connected
                          ? await desktopQuery(tabDb.id, stmt, tabTx.autoCommit, {
                              selectLimit: sqlSelectLimit,
                              sessionId: activeTab.id,
                              isolation: tabTx.isolation,
                              waitMode: tabTx.waitMode,
                              collectMetrics: true,
                            })
                          : emptyQueryResult(
                              'Conexão não está aberta. Conecte-se ao banco antes de executar.'
                            );
                        out.push(r);
                        if (!r.success) break;
                      }
                      if (out.length > 0) {
                        setTabs((prev) =>
                          prev.map((t) =>
                            t.id === activeTab.id && t.kind === 'SQL'
                              ? { ...t, executedSql: statements[0], result: out[0] }
                              : t
                          )
                        );
                      }
                      return out;
                    }}
                    onCancel={() => {
                      void desktopCancelQuery(tabDb.id, activeTab.id);
                    }}
                    onPrepareOnly={(s) => handleExecuteSqlInTab(activeTab.id, tabDb.id, s, true)}
                    onApplyGridChanges={(selectSql, statements, commitAfter) =>
                      handleApplyGridChanges(activeTab.id, tabDb.id, selectSql, statements, commitAfter)
                    }
                    onCommit={(ret) => handleCommit(tabDb.id, ret)}
                    onRollback={(ret) => handleRollback(tabDb.id, ret)}
                    onToggleAutoCommit={() =>
                      setTxMap((prev) => ({
                        ...prev,
                        [tabDb.id]: { ...tabTx, autoCommit: !tabTx.autoCommit },
                      }))
                    }
                    onChangeIsolation={(iso: IsolationLevel) => {
                      setTxMap((prev) => ({
                        ...prev,
                        [tabDb.id]: { ...tabTx, isolation: iso },
                      }));
                      void desktopSetTransactionOptions(tabDb.id, {
                        isolation: iso,
                        waitMode: tabTx.waitMode,
                        sessionId: activeTab.id,
                      });
                    }}
                    onChangeTxOptions={(opts) => {
                      setTxMap((prev) => ({
                        ...prev,
                        [tabDb.id]: {
                          ...tabTx,
                          ...(opts.isolation ? { isolation: opts.isolation } : {}),
                          ...(opts.waitMode ? { waitMode: opts.waitMode } : {}),
                        },
                      }));
                      void desktopSetTransactionOptions(tabDb.id, {
                        isolation: opts.isolation || tabTx.isolation,
                        waitMode: opts.waitMode || tabTx.waitMode,
                        sessionId: activeTab.id,
                      });
                    }}
                    selectLimit={sqlSelectLimit}
                    onChangeSelectLimit={setSqlSelectLimit}
                    onOpenBlob={(title, value, onSave) => setBlobModal({ title, value, onSave })}
                    onNavigateToDefinition={(def) => handleOpenObject(tabDb.id, def.category, def.name)}
                    filePath={activeTab.filePath}
                    fileName={activeTab.fileName}
                    encoding={activeTab.encoding || 'UTF-8'}
                    dirty={Boolean(activeTab.dirty)}
                    onOpenSqlFile={() => void handleOpenSqlFile()}
                    onSaveSqlFile={() => void handleSaveSqlTab(activeTab.id, false)}
                    onSaveSqlFileAs={() => void handleSaveSqlTab(activeTab.id, true)}
                    onChangeEncoding={(enc) => handleChangeSqlTabEncoding(activeTab.id, enc)}
                    onSaveFavorite={handleSaveFavoriteQuery}
                    existingFavoriteFolders={existingFavoriteFolders}
                    onOpenSqlInNewTab={(snippet) => openNewSqlTab(tabDb.id, snippet, false)}
                    editorHeightPct={layoutPrefs.sqlEditorHeightPct}
                    onChangeEditorHeightPct={(pct) =>
                      setLayoutPrefs((prev) => ({ ...prev, sqlEditorHeightPct: pct }))
                    }
                    onOpenSnippets={() => setShowSnippetsModal(true)}
                    onOpenAiSettings={() => setShowAiModal(true)}
                    onCelebrate={triggerCelebration}
                  />
                );
              })()
            ) : activeTab.kind === 'TABLE' ? (
              (() => {
                const tabDb = databases.find((d) => d.id === activeTab.dbId) || activeDb;
                const tbl = tabDb.tables.find((t) => t.name === activeTab.tableName);
                if (!tbl) {
                  return (
                    <div className="p-6 text-xs text-slate-500 space-y-2">
                      <div>
                        {!tabDb.connected
                          ? `Conecte-se ao banco "${tabDb.alias}" para carregar a tabela ${activeTab.tableName}.`
                          : `Tabela ${activeTab.tableName} não encontrada em "${tabDb.alias}".`}
                      </div>
                      {!tabDb.connected && (
                        <button
                          type="button"
                          onClick={() => void handleToggleConnect(tabDb.id)}
                          className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded"
                        >
                          Conectar a {tabDb.alias}
                        </button>
                      )}
                    </div>
                  );
                }
                return (
                  <TableEditorTab
                    db={tabDb}
                    table={tbl}
                    tx={getTxState(tabDb.id)}
                    onUpdateDb={(fn, msg) => updateDatabase(tabDb.id, fn, msg, true)}
                    onOpenInSql={(sql, autoRun) => openNewSqlTab(tabDb.id, sql, autoRun ?? true)}
                    onOpenCrudGenerator={(tableName) =>
                      setCrudGeneratorTarget({ dbId: tabDb.id, tableName })
                    }
                    onOpenBlob={(title, value, onSave) => setBlobModal({ title, value, onSave })}
                    onRunSql={(sql) => runComponentSql(tabDb.id, sql)}
                    onApplyGridDml={(statements, commitAfter) =>
                      handleApplyTableGridDml(tabDb.id, statements, commitAfter)
                    }
                    onCommit={(ret) => handleCommit(tabDb.id, ret)}
                    onRollback={(ret) => handleRollback(tabDb.id, ret)}
                  />
                );
              })()
            ) : activeTab.kind === 'OBJECT' ? (
              (() => {
                const tabDb = databases.find((d) => d.id === activeTab.dbId) || activeDb;
                return (
                  <ObjectEditorTab
                    key={`${tabDb.id}-${activeTab.category}-${activeTab.objectName}`}
                    db={tabDb}
                    category={activeTab.category}
                    objectName={activeTab.objectName}
                    draftSource={activeTab.draftSource}
                    onDraftChange={(nextSrc, isDirty) => {
                      const targetId = activeTab.id;
                      setTabs((prev) =>
                        prev.map((t) =>
                          t.id === targetId && t.kind === 'OBJECT'
                            ? { ...t, draftSource: nextSrc, dirty: isDirty }
                            : t
                        )
                      );
                    }}
                    onAskAiAboutCode={(prompt) => {
                      setLayoutPrefs((prev) => ({ ...prev, aiPanelOpen: true }));
                      setQueuedAiPrompt({ id: `ask_${Date.now()}`, text: prompt });
                    }}
                    onUpdateDb={(fn, msg) => updateDatabase(tabDb.id, fn, msg, false)}
                    onOpenInSql={(sql) => openNewSqlTab(tabDb.id, sql, true)}
                    onRunSql={(sql) => runComponentSql(tabDb.id, sql)}
                    onNavigateToDefinition={(def) => handleOpenObject(tabDb.id, def.category, def.name)}
                  />
                );
              })()
            ) : activeTab.kind === 'DESIGNER' ? (
              (() => {
                const tabDb = databases.find((d) => d.id === activeTab.dbId) || activeDb;
                return (
                  <DatabaseDesignerTab
                    db={tabDb}
                    onUpdatePositions={(positions) =>
                      setDatabases((prev) =>
                        prev.map((d) => (d.id === tabDb.id ? { ...d, diagramPositions: positions } : d))
                      )
                    }
                    onOpenTable={(tName) => handleOpenObject(tabDb.id, 'TABLE', tName)}
                    onOpenCrudGenerator={(tName) => setCrudGeneratorTarget({ dbId: tabDb.id, tableName: tName })}
                    onRunQuickSql={(sql) => openNewSqlTab(tabDb.id, sql, true)}
                  />
                );
              })()
            ) : activeTab.kind === 'QUERY_BUILDER' ? (
              (() => {
                const tabDb = databases.find((d) => d.id === activeTab.dbId) || activeDb;
                return (
                  <QueryBuilderTab
                    db={tabDb}
                    onOpenInSql={(sql) => openNewSqlTab(tabDb.id, sql, true)}
                    onExecuteQuery={(sql) => runComponentSql(tabDb.id, sql)}
                  />
                );
              })()
            ) : activeTab.kind === 'SCRIPT_EXEC' ? (
              (() => {
                const tabDb = databases.find((d) => d.id === activeTab.dbId) || activeDb;
                return (
                  <ScriptExecutiveTab
                    key={`${activeTab.id}-${activeTab.initialScript?.length || 0}`}
                    tabId={activeTab.id}
                    db={tabDb}
                    tx={getTxState(tabDb.id)}
                    initialScript={activeTab.initialScript}
                    onExecuteStatement={(sql) => runScriptStatement(tabDb.id, sql)}
                    onCommit={(ret) => handleCommit(tabDb.id, ret)}
                    onRollback={(ret) => handleRollback(tabDb.id, ret)}
                    onCancelCurrent={async () => {
                      await desktopCancelQuery(tabDb.id);
                    }}
                    onAfterScriptComplete={async () => {
                      await refreshMetadata(tabDb.id);
                    }}
                    onNavigateToDefinition={(def) => handleOpenObject(tabDb.id, def.category, def.name)}
                    onCelebrate={triggerCelebration}
                  />
                );
              })()
            ) : activeTab.kind === 'IBEBLOCK' ? (
              (() => {
                const tabDb = databases.find((d) => d.id === activeTab.dbId) || activeDb;
                return (
                  <IbeBlockTab
                    db={tabDb}
                    onApplyDb={(nextDb, msg) =>
                      updateDatabase(tabDb.id, () => nextDb, msg, false)
                    }
                    onRunSql={(sql) => runComponentSql(tabDb.id, sql)}
                  />
                );
              })()
            ) : activeTab.kind === 'COMPARER' ? (
              <DatabaseComparerTab
                databases={databases}
                initialMode={activeTab.initialMode}
                onRunScript={(dbId, script, stopOnError) =>
                  handleRunScript(dbId, script, stopOnError)
                }
                onRunSql={(dbId, sql) => runComponentSql(dbId, sql)}
                onRefreshMetadata={async (dbId) => {
                  await refreshMetadata(dbId, true);
                }}
                onSendToScriptExecutive={(dbId, script) => {
                  const targetDb = databases.find((d) => d.id === dbId) || activeDb;
                  const id = `script-sync-${Date.now()}`;
                  openOrFocusTab({
                    id,
                    kind: 'SCRIPT_EXEC',
                    title: `Sync (${targetDb.alias})`,
                    dbId: targetDb.id,
                    initialScript: script,
                  });
                }}
              />
            ) : activeTab.kind === 'EXTRACT' ? (
              (() => {
                const tabDb = databases.find((d) => d.id === activeTab.dbId) || activeDb;
                return (
                  <ExtractMetadataTab
                    db={tabDb}
                    onSendToScriptExecutive={(script) =>
                      openOrFocusTab({
                        id: `script-extract-${Date.now()}`,
                        kind: 'SCRIPT_EXEC',
                        title: `DDL (${tabDb.alias})`,
                        dbId: tabDb.id,
                        initialScript: script,
                      })
                    }
                  />
                );
              })()
            ) : activeTab.kind === 'SERVICES' ? (
              (() => {
                const tabDb = databases.find((d) => d.id === activeTab.dbId) || activeDb;
                return (
                  <ServicesTab
                    key={activeTab.id}
                    databases={databases}
                    activeDb={tabDb}
                    initialView={activeTab.initialView}
                    traceEvents={traceEvents}
                    onClearTrace={() => setTraceEvents([])}
                    onUpdateDb={(dbId, fn, msg) => updateDatabase(dbId, fn, msg, false)}
                    onRestoreDatabase={(restoredDb) => {
                      setDatabases((prev) => [...prev, restoredDb]);
                      setActiveDbId(restoredDb.id);
                    }}
                    onRunSql={(dbId, sql) => runComponentSql(dbId, sql)}
                    onRefreshMetadata={async (dbId) => {
                      await refreshMetadata(dbId, true);
                    }}
                  />
                );
              })()
            ) : activeTab.kind === 'DBA_SUITE' ? (
              (() => {
                const tabDb = databases.find((d) => d.id === activeTab.dbId) || activeDb;
                return (
                  <DbaSuiteTab
                    key={activeTab.id}
                    db={tabDb}
                    history={sqlHistory}
                    initialSubTab={activeTab.initialSubTab}
                    onUpdateDb={(fn, msg) => updateDatabase(tabDb.id, fn, msg, false)}
                    onExecuteQuery={(sql) => runComponentSql(tabDb.id, sql)}
                    onOpenSql={(sql, autoRun) => openNewSqlTab(tabDb.id, sql, Boolean(autoRun))}
                    onRefreshStats={() => refreshDatabaseStats(tabDb.id)}
                    onCelebrate={triggerCelebration}
                  />
                );
              })()
            ) : activeTab.kind === 'DATA_ENG' ? (
              (() => {
                const tabDb = databases.find((d) => d.id === activeTab.dbId) || activeDb;
                return (
                  <DataEngineeringTab
                    key={activeTab.id}
                    db={tabDb}
                    versions={metadataVersions}
                    tasks={scheduledTasks}
                    initialSubTab={activeTab.initialSubTab}
                    onUpdateDb={(fn, msg) => updateDatabase(tabDb.id, fn, msg, false)}
                    onOpenTable={(tName) => handleOpenObject(tabDb.id, 'TABLE', tName)}
                    onRunSql={(sql) => runComponentSql(tabDb.id, sql)}
                    onSendToScript={(script) =>
                      openOrFocusTab({
                        id: `script-ref-${Date.now()}`,
                        kind: 'SCRIPT_EXEC',
                        title: `Migração (${tabDb.alias})`,
                        dbId: tabDb.id,
                        initialScript: script,
                      })
                    }
                    onUpdateTasks={setScheduledTasks}
                    onRunTask={(task) => {
                      const now = new Date().toLocaleTimeString('pt-BR');
                      const msg = `${task.taskType}: comando oficial Firebird CLI copiado para o Agendador de Tarefas / cron.`;
                      setScheduledTasks((prev) =>
                        prev.map((t) =>
                          t.id === task.id
                            ? { ...t, lastRunAt: now, lastStatus: 'SUCESSO', lastLog: msg }
                            : t
                        )
                      );
                      pushTrace(
                        tabDb.alias,
                        activeTx.txId,
                        'SERVICE_OP',
                        `CLI copiado: ${task.name}`,
                        0.5,
                        0
                      );
                    }}
                  />
                );
              })()
            ) : (
              (() => {
                const tabDb = databases.find((d) => d.id === activeTab.dbId) || activeDb;
                return (
                  <MetadataSearchTab
                    db={tabDb}
                    onJumpToObject={(cat, name) => handleOpenObject(tabDb.id, cat, name)}
                  />
                );
              })()
            )}
          </div>
        </main>

        {/* Right Docked Resizable AI Assistant Panel */}
        {!zenMode && layoutPrefs.aiPanelOpen && (
          <>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Redimensionar largura do painel do Assistente IA"
              data-testid="ai-panel-splitter"
              onMouseDown={handleAiSplitterMouseDown}
              onDoubleClick={() =>
                setLayoutPrefs((prev) => ({ ...prev, aiPanelWidth: DEFAULT_AI_PANEL_WIDTH }))
              }
              title="Arraste para redimensionar o Assistente IA (duplo clique restaura padrão)"
              className={`w-1.5 shrink-0 cursor-col-resize transition-colors select-none ${
                isResizingAiPanel
                  ? 'bg-blue-600/60'
                  : 'bg-transparent hover:bg-blue-500/35'
              }`}
            />
            <div
              style={{ width: layoutPrefs.aiPanelWidth ?? DEFAULT_AI_PANEL_WIDTH }}
              className="shrink-0 h-full overflow-hidden"
            >
              <AiChatPanel
                context={aiWorkspaceContext}
                executeSql={executeAiSql}
                txState={activeTx}
                onCommit={(dbId) => handleCommit(dbId, false)}
                onRollback={(dbId) => handleRollback(dbId, false)}
                onApplySqlToEditor={(sql, target, title) => {
                  if ((target === 'active' || target === 'replace') && activeTab?.kind === 'SQL') {
                    setTabs((prev) =>
                      prev.map((t) => {
                        if (t.id !== activeTab.id || t.kind !== 'SQL') return t;
                        const nextSql =
                          target === 'replace'
                            ? sql
                            : t.sql.trim()
                              ? `${t.sql.trimEnd()}\n\n${sql}`
                              : sql;
                        const ensured = ensureSqlSubTabs(t.sql, t.subTabs, t.activeSubTabId, {
                          executedSql: t.executedSql,
                          result: t.result,
                        });
                        return {
                          ...t,
                          sql: nextSql,
                          dirty: true,
                          subTabs: patchSqlSubTab(ensured.subTabs, ensured.activeSubTabId, {
                            sql: nextSql,
                            dirty: true,
                          }),
                          activeSubTabId: ensured.activeSubTabId,
                        };
                      })
                    );
                  } else {
                    openNewSqlTab(activeDb.id, sql, false, title);
                  }
                }}
                onRefreshMetadata={(dbId) => {
                  void refreshMetadata(dbId, false);
                }}
                onOpenSettings={() => setShowAiModal(true)}
                onClose={() => setLayoutPrefs((prev) => ({ ...prev, aiPanelOpen: false }))}
                queuedPrompt={queuedAiPrompt}
                onConsumeQueuedPrompt={() => setQueuedAiPrompt(null)}
                configRevision={aiConfigRevision}
              />
            </div>
          </>
        )}
      </div>

      {/* Minimal Actionable Footer (Hidden in Zen Mode) */}
      {!zenMode ? (
        <footer className="h-7 px-3 bg-slate-50 dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-400 shrink-0">
          <div className="flex items-center gap-3 font-mono truncate">
            <span className="font-semibold text-slate-800 dark:text-slate-200">{activeDb.alias}</span>
            <span>[{activeDb.environment || 'DESENVOLVIMENTO'}]</span>
            <span>Dialect {activeDb.dialect} · {activeDb.charset} · ODS {activeDb.odsVersion}</span>
            <span className="hidden md:inline">Usuário: {activeDb.username}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {activeTx.pendingOps > 0 ? (
              <div className="flex items-center gap-2" data-testid="footer-pending-tx">
                <span className="text-amber-700 dark:text-amber-400 font-medium">
                  {activeTx.pendingOps} alteração(ões) pendente(s) na transação #{activeTx.txId}
                </span>
                <button
                  type="button"
                  data-testid="footer-rollback-btn"
                  onClick={() => void handleRollback(activeDb.id, false)}
                  className="px-1.5 py-0.5 rounded border border-red-300 dark:border-red-800 bg-white dark:bg-slate-950 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/60 font-semibold text-[10px] leading-none transition-colors"
                >
                  ROLLBACK
                </button>
                <button
                  type="button"
                  data-testid="footer-commit-btn"
                  onClick={() => void handleCommit(activeDb.id, false)}
                  className="px-1.5 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-[10px] leading-none transition-colors"
                >
                  COMMIT
                </button>
              </div>
            ) : (
              <span className="font-mono">Tx #{activeTx.txId} · {activeTx.autoCommit ? 'Auto-Commit' : 'Transação Explícita'}</span>
            )}
          </div>
        </footer>
      ) : (
        <button
          type="button"
          data-testid="zen-exit-btn"
          onClick={() => setZenMode(false)}
          className="fixed bottom-4 right-4 z-50 px-3 py-1.5 rounded-lg ibf-glass-panel ibf-modal-enter border border-slate-300/80 dark:border-slate-700/80 shadow-xl text-xs font-semibold text-slate-800 dark:text-slate-100 hover:border-blue-500 flex items-center gap-1.5 transition-colors"
        >
          <Minimize2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
          Sair do Modo Zen
          <kbd className="ml-1 px-1 py-0.5 text-[10px] font-mono bg-slate-200/80 dark:bg-slate-800 rounded text-slate-600 dark:text-slate-300">
            Ctrl+Shift+Z
          </kbd>
        </button>
      )}

      {/* Modals */}
      {showRegisterDb && (
        <RegisterDbModal
          initialDb={editingDb || undefined}
          folders={databaseFolders}
          defaultFolderId={registerDbFolderId}
          onCreateFolder={(name) => handleCreateFolder(name)}
          onClose={() => {
            setShowRegisterDb(false);
            setEditingDb(null);
            setRegisterDbFolderId(undefined);
          }}
          onCreate={(savedDb, credentials) => {
            const wasEditing = editingDb;
            if (wasEditing) {
              const connectionChanged =
                wasEditing.server !== savedDb.server ||
                wasEditing.port !== savedDb.port ||
                wasEditing.filePath !== savedDb.filePath ||
                wasEditing.charset !== savedDb.charset ||
                wasEditing.username !== savedDb.username ||
                wasEditing.role !== savedDb.role ||
                Boolean(credentials.password);
              if (connectionChanged) {
                void desktopDisconnect(wasEditing.id);
                const cleared = clearDatabaseMetadata(savedDb);
                setDatabases((prev) =>
                  prev.map((db) => (db.id === wasEditing.id ? cleared : db))
                );
                setShowRegisterDb(false);
                setEditingDb(null);
                setRegisterDbFolderId(undefined);
                if (credentials.password) void connectProfile(cleared, credentials);
              } else {
                setDatabases((prev) =>
                  prev.map((db) =>
                    db.id === wasEditing.id
                      ? {
                          ...db,
                          alias: savedDb.alias,
                          folderId: savedDb.folderId,
                          environment: savedDb.environment,
                        }
                      : db
                  )
                );
                setShowRegisterDb(false);
                setEditingDb(null);
                setRegisterDbFolderId(undefined);
              }
              return;
            }
            setDatabases((prev) => [
              ...prev.filter((db) => !isPlaceholderDatabase(db)),
              savedDb,
            ]);
            setActiveDbId(savedDb.id);
            setShowRegisterDb(false);
            setEditingDb(null);
            setRegisterDbFolderId(undefined);
            if (credentials.password) {
              void connectProfile(savedDb, credentials);
            } else {
              setConnectTarget(savedDb);
            }
          }}
        />
      )}

      {connectTarget && (
        <ConnectDbModal
          db={connectTarget}
          busy={connectBusy}
          error={connectError}
          onClose={() => {
            if (!connectBusy) {
              setConnectTarget(null);
              setConnectError(null);
            }
          }}
          onConnect={(credentials) => {
            void handleConnectSubmit(credentials);
          }}
        />
      )}

      {createObjModal && (
        <CreateObjectModal
          category={createObjModal.category}
          db={databases.find((d) => d.id === createObjModal.dbId) || activeDb}
          onClose={() => setCreateObjModal(null)}
          onSubmit={(name, extra) =>
            handleCreateObjectSubmit(createObjModal.dbId, createObjModal.category, name, extra)
          }
        />
      )}

      {blobModal && (
        <BlobViewerModal
          title={blobModal.title}
          initialValue={blobModal.value}
          onSave={blobModal.onSave}
          onClose={() => setBlobModal(null)}
        />
      )}

      {showDesktopInfo && <DesktopInfoModal onClose={() => setShowDesktopInfo(false)} />}
      {showPrivacyTelemetry && (
        <PrivacyTelemetryModal onClose={() => setShowPrivacyTelemetry(false)} />
      )}
      {showSystemPreferences && (
        <SystemPreferencesModal
          prefs={startupPrefs}
          databases={databases}
          onChangePrefs={setStartupPrefs}
          visualPrefs={visualPrefs}
          onChangeVisualPrefs={setVisualPrefs}
          onClose={() => setShowSystemPreferences(false)}
        />
      )}

      {showLogsModal && (
        <LogsDiagnosticsModal appVersion={appVersion} onClose={() => setShowLogsModal(false)} />
      )}
      {showKeybindingsModal && (
        <KeybindingsModal onClose={() => setShowKeybindingsModal(false)} />
      )}
      {showAiModal && (
        <AiAssistantModal
          onClose={() => setShowAiModal(false)}
          onConfigSaved={() => setAiConfigRevision((r) => r + 1)}
        />
      )}

      {showSnippetsModal && (
        <SnippetsModal
          customSnippets={customSnippets}
          onSaveCustomSnippets={setCustomSnippets}
          onInsertSql={(snippetSql) => {
            if (activeTab?.kind === 'SQL') {
              setTabs((prev) =>
                prev.map((t) => {
                  if (t.id !== activeTab.id || t.kind !== 'SQL') return t;
                  const nextSql = t.sql.trim() ? `${t.sql.trimEnd()}\n\n${snippetSql}` : snippetSql;
                  return { ...t, sql: nextSql, dirty: Boolean(t.filePath || t.fileName) ? true : t.dirty };
                })
              );
            } else {
              openNewSqlTab(activeDb.id, snippetSql, false);
            }
          }}
          onOpenInNewTab={(snippetSql) => openNewSqlTab(activeDb.id, snippetSql, false)}
          onClose={() => setShowSnippetsModal(false)}
        />
      )}

      {crudGeneratorTarget && (() => {
        const targetDb = databases.find((d) => d.id === crudGeneratorTarget.dbId);
        if (!targetDb) return null;
        return (
          <CrudGeneratorModal
            db={targetDb}
            initialTableName={crudGeneratorTarget.tableName}
            onOpenInSql={(sql, autoRun) => openNewSqlTab(targetDb.id, sql, Boolean(autoRun))}
            onClose={() => setCrudGeneratorTarget(null)}
          />
        );
      })()}
      {dropTarget && (() => {
        const targetDb = databases.find((d) => d.id === dropTarget.dbId);
        if (!targetDb) return null;
        return (
          <ConfirmDropObjectModal
            db={targetDb}
            category={dropTarget.category}
            objectName={dropTarget.objectName}
            ddl={dropTarget.ddl}
            dependencies={dropDeps}
            loadingDependencies={dropLoadingDeps}
            busy={dropBusy}
            error={dropError}
            onOpenInSql={(sql) => openNewSqlTab(dropTarget.dbId, sql, false)}
            onConfirm={() => {
              void handleConfirmDropObject();
            }}
            onClose={() => {
              if (!dropBusy) {
                setDropTarget(null);
                setDropError(null);
              }
            }}
          />
        );
      })()}

      {showUpdateModal && (
        <UpdateModal
          currentVersion={appVersion}
          config={updaterConfig}
          release={detectedRelease}
          downloadState={updateDownload}
          onChangeConfig={setUpdaterConfig}
          onReleaseDetected={setDetectedRelease}
          onStartDownload={handleStartUpdateDownload}
          onInstallUpdate={handleInstallUpdate}
          onClose={() => setShowUpdateModal(false)}
        />
      )}

      {showCommandPalette && (
        <CommandPaletteModal
          databases={databases}
          activeDb={activeDb}
          darkMode={darkMode}
          onClose={() => setShowCommandPalette(false)}
          onSelectDb={setActiveDbId}
          onToggleConnect={(dbId) => {
            void handleToggleConnect(dbId);
          }}
          onOpenObject={handleOpenObject}
          onRunQuickSql={(dbId, sql, autoRun) => openNewSqlTab(dbId, sql, Boolean(autoRun))}
          onAction={handleToolAction}
          onToggleTheme={() => setDarkMode((d) => !d)}
        />
      )}

      {/* Tab Bar Right-Click Context Menu (#5) */}
      {tabContextMenu && (() => {
        const ctxTab = tabs.find((t) => t.id === tabContextMenu.tabId);
        if (!ctxTab) return null;
        const canCloseOthers = getTabsToCloseOthers(tabs, ctxTab.id).length > 0;
        const canCloseRight = getTabsToCloseRight(tabs, ctxTab.id).length > 0;
        return (
          <div
            role="menu"
            aria-label="Opções da aba"
            style={{ left: tabContextMenu.x, top: tabContextMenu.y }}
            onClick={(e) => e.stopPropagation()}
            className="fixed z-50 w-60 py-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md shadow-xl text-xs"
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                handleTogglePinTab(ctxTab.id);
                setTabContextMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left text-slate-800 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-blue-950/60 flex items-center gap-2"
            >
              {ctxTab.pinned ? (
                <PinOff className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              ) : (
                <Pin className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              )}
              {ctxTab.pinned ? 'Desafixar aba' : 'Fixar aba'}
            </button>
            <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
            <button
              type="button"
              role="menuitem"
              disabled={!canCloseOthers}
              onClick={() => {
                handleCloseOtherTabs(ctxTab.id);
                setTabContextMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left text-slate-800 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-blue-950/60 disabled:opacity-40 flex items-center justify-between"
            >
              <span>Fechar outras abas</span>
            </button>
            <button
              type="button"
              role="menuitem"
              disabled={!canCloseRight}
              onClick={() => {
                handleCloseTabsRight(ctxTab.id);
                setTabContextMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left text-slate-800 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-blue-950/60 disabled:opacity-40 flex items-center justify-between"
            >
              <span>Fechar abas à direita</span>
            </button>
            <button
              type="button"
              role="menuitem"
              disabled={closedTabsStack.length === 0}
              onClick={() => {
                handleReopenClosedTab();
                setTabContextMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left text-slate-800 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-blue-950/60 disabled:opacity-40 flex items-center justify-between"
            >
              <span>Reabrir última fechada</span>
              <span className="font-mono text-[10px] text-slate-400">Ctrl+Shift+T</span>
            </button>
            <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
            <button
              type="button"
              role="menuitem"
              disabled={Boolean(ctxTab.pinned)}
              onClick={() => {
                closeTab(ctxTab.id);
                setTabContextMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 disabled:opacity-40 flex items-center justify-between"
            >
              <span>Fechar aba</span>
              <span className="font-mono text-[10px] text-slate-400">Ctrl+W</span>
            </button>
          </div>
        );
      })()}

      {/* Unsaved .SQL File Close Confirmation Modal (#17 & #47) */}
      {pendingCloseTabId && (() => {
        const pendingTab = tabs.find((t) => t.id === pendingCloseTabId);
        if (!pendingTab) return null;
        return (
          <AccessibleDialog
            ariaLabelledBy="dirty-close-title"
            onClose={() => setPendingCloseTabId(null)}
            overlayClassName="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[1px] flex items-center justify-center p-4"
          >
            <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-2xl p-5 space-y-4">
              <div className="flex items-start gap-3">
                <div className="p-2 rounded-full bg-amber-100 dark:bg-amber-950/70 text-amber-700 dark:text-amber-400 shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div className="space-y-1">
                  <h2 id="dirty-close-title" className="font-display font-bold text-sm text-slate-900 dark:text-slate-100">
                    Alterações não salvas em "{pendingTab.title}"
                  </h2>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    O arquivo SQL foi modificado. Deseja salvar antes de fechar esta aba?
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setPendingCloseTabId(null)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const id = pendingCloseTabId;
                    setPendingCloseTabId(null);
                    forceCloseTab(id);
                  }}
                  className="px-3 py-1.5 text-xs font-semibold text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 hover:bg-red-100 dark:hover:bg-red-900/60 rounded"
                >
                  Descartar alterações
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const id = pendingCloseTabId;
                    const saved = await handleSaveSqlTab(id, false);
                    if (saved) {
                      setPendingCloseTabId(null);
                      forceCloseTab(id);
                    }
                  }}
                  className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded flex items-center gap-1.5"
                >
                  <Save className="w-3.5 h-3.5" /> Salvar e fechar
                </button>
              </div>
            </div>
          </AccessibleDialog>
        );
      })()}

      {showWhatsNew && !showWebSplash && !showUpdateModal && (
        <WhatsNewModal currentVersion={appVersion} onClose={dismissWhatsNew} />
      )}

      {showWebSplash && (
        <SplashScreen version={appVersion} onComplete={() => setShowWebSplash(false)} />
      )}
    </div>
  );
}
