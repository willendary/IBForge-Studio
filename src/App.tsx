import React, { useCallback, useEffect, useRef, useState } from 'react';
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
  desktopQuery,
  desktopRollback,
  desktopRunScript,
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
} from './components/Modals';

type WorkspaceTab =
  | { id: string; kind: 'SQL'; title: string; dbId: string; sql: string; executedSql?: string; result: QueryResult | null }
  | { id: string; kind: 'TABLE'; title: string; dbId: string; tableName: string }
  | { id: string; kind: 'OBJECT'; title: string; dbId: string; category: ObjectCategory; objectName: string }
  | { id: string; kind: 'DESIGNER'; title: string; dbId: string }
  | { id: string; kind: 'QUERY_BUILDER'; title: string; dbId: string }
  | { id: string; kind: 'SCRIPT_EXEC'; title: string; dbId: string; initialScript?: string }
  | { id: string; kind: 'IBEBLOCK'; title: string; dbId: string }
  | { id: string; kind: 'COMPARER'; title: string; initialMode: 'SCHEMA' | 'DATA' }
  | { id: string; kind: 'EXTRACT'; title: string; dbId: string }
  | { id: string; kind: 'SERVICES'; title: string; dbId: string; initialView: ServiceSubView }
  | { id: string; kind: 'SEARCH'; title: string; dbId: string }
  | { id: string; kind: 'DBA_SUITE'; title: string; dbId: string; initialSubTab: DbaSubTab }
  | { id: string; kind: 'DATA_ENG'; title: string; dbId: string; initialSubTab: EngineeringSubTab };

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
const SQL_TABS_STORAGE_KEY = 'ibforge_open_sql_tabs_v1';

interface SavedSqlTab {
  id: string;
  title: string;
  dbId: string;
  sql: string;
}

function loadSavedSqlTabs(fallbackDb: FirebirdDatabase): { tabs: WorkspaceTab[]; activeTabId: string } {
  try {
    const raw = localStorage.getItem(SQL_TABS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed?.tabs) && parsed.tabs.length > 0) {
        const restored: WorkspaceTab[] = parsed.tabs
          .filter((t: unknown): t is SavedSqlTab =>
            Boolean(t && typeof t === 'object' && typeof (t as SavedSqlTab).id === 'string' && typeof (t as SavedSqlTab).sql === 'string')
          )
          .slice(0, 20)
          .map((t: SavedSqlTab) => ({
            id: t.id,
            kind: 'SQL' as const,
            title: t.title || `SQL Editor (${fallbackDb.alias})`,
            dbId: t.dbId || fallbackDb.id,
            sql: t.sql,
            result: null,
          }));
        if (restored.length > 0) {
          const validActive = restored.some((t) => t.id === parsed.activeTabId)
            ? String(parsed.activeTabId)
            : restored[0].id;
          return { tabs: restored, activeTabId: validActive };
        }
      }
    }
  } catch {
    // ignore corrupted tab storage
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
    loadSavedSqlTabs(databases[0] || createEmptyDatabaseProfile())
  );
  const [tabs, setTabs] = useState<WorkspaceTab[]>(initialTabBundle.tabs);
  const [activeTabId, setActiveTabId] = useState<string>(initialTabBundle.activeTabId);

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
  const [showUpdateModal, setShowUpdateModal] = useState(false);
  const [showWhatsNew, setShowWhatsNew] = useState(false);
  const [showCommandPalette, setShowCommandPalette] = useState(false);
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
  const [blobModal, setBlobModal] = useState<{
    title: string;
    value: string;
    onSave?: (next: string) => void;
  } | null>(null);

  const hydratedRef = useRef(false);
  const latestWorkspacePayloadRef = useRef<string>('');
  const dirtyWorkspaceRef = useRef(false);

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

  // Persist open SQL tabs automatically so user work survives restarts
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const sqlTabs: SavedSqlTab[] = tabs
          .filter((t): t is Extract<WorkspaceTab, { kind: 'SQL' }> => t.kind === 'SQL')
          .slice(0, 20)
          .map((t) => ({ id: t.id, title: t.title, dbId: t.dbId, sql: t.sql }));
        localStorage.setItem(
          SQL_TABS_STORAGE_KEY,
          JSON.stringify({ tabs: sqlTabs, activeTabId })
        );
      } catch {
        // ignore storage quota errors
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [tabs, activeTabId]);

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
      });
  }, []);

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

  const closeTab = (tabId: string) => {
    setTabs((prev) => {
      const idx = prev.findIndex((t) => t.id === tabId);
      const next = prev.filter((t) => t.id !== tabId);
      if (activeTabId === tabId) {
        const fallback = next[Math.max(0, idx - 1)];
        setActiveTabId(fallback ? fallback.id : '');
      }
      return next;
    });
  };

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

  const refreshMetadata = useCallback(
    async (dbId: string, notifyOnSuccess = false): Promise<boolean> => {
      setRefreshingDbId(dbId);
      try {
        const response = await desktopLoadMetadata(dbId);
        if (response.ok && response.metadata) {
          applyMetadataSnapshot(dbId, response.metadata);
          if (notifyOnSuccess) {
            const dbAlias = databases.find((d) => d.id === dbId)?.alias || 'banco';
            setUpdateBannerMsg(`Metadados de ${dbAlias} atualizados com sucesso.`);
          }
          return true;
        }
        if (response.error) setUpdateBannerMsg(response.error);
        return false;
      } finally {
        setRefreshingDbId((cur) => (cur === dbId ? null : cur));
      }
    },
    [applyMetadataSnapshot, databases]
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
    async (profile: FirebirdDatabase, credentials: FirebirdCredentialsInput): Promise<boolean> => {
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
          setConnectError(response.error || 'Não foi possível conectar ao Firebird.');
          setConnectTarget(profile);
          return false;
        }
        const metadata = await desktopLoadMetadata(profile.id);
        if (!metadata.ok || !metadata.metadata) {
          await desktopDisconnect(profile.id);
          setConnectError(metadata.error || 'Conexão aberta, mas os metadados não puderam ser lidos.');
          setConnectTarget(profile);
          return false;
        }
        const baseProfile: FirebirdDatabase = {
          ...profile,
          username: credentials.username,
          role: credentials.role,
        };
        if (credentials.savePassword && credentials.password) {
          await saveDatabasePassword(profile.id, credentials.username, credentials.password, credentials.role);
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
        setTxMap((prev) => ({
          ...prev,
          [profile.id]: prev[profile.id] || {
            active: true,
            txId: 1,
            isolation: 'READ COMMITTED',
            autoCommit: false,
            pendingOps: 0,
          },
        }));
        setConnectTarget(null);
        setConnectError(null);
        return true;
      } finally {
        setConnectingDbId(null);
        setConnectBusy(false);
      }
    },
    []
  );

  const handleConnectSubmit = async (credentials: FirebirdCredentialsInput) => {
    if (!connectTarget) return;
    await connectProfile(connectTarget, credentials);
  };

  const handleToggleConnect = async (dbId: string) => {
    const db = databases.find((item) => item.id === dbId);
    if (!db) return;
    if (connectingDbId === dbId) return;
    if (db.connected) {
      await desktopDisconnect(dbId);
      setDatabases((prev) =>
        prev.map((item) => (item.id === dbId ? { ...item, connected: false } : item))
      );
      return;
    }
    if (!getDesktopFirebird()) {
      setUpdateBannerMsg(
        'O motor real Firebird está disponível apenas no aplicativo desktop (IBForge Studio .exe).'
      );
      return;
    }
    setConnectingDbId(dbId);
    let saved: Awaited<ReturnType<typeof getSavedDatabasePassword>> = null;
    try {
      saved = await getSavedDatabasePassword(db.id);
    } catch {
      saved = null;
    }
    if (saved && saved.password) {
      await connectProfile(db, {
        username: saved.username || db.username || 'SYSDBA',
        password: saved.password,
        role: saved.role ?? db.role,
        savePassword: true,
      });
      return;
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
    [databases, getTxState, pushTrace]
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
          ? await desktopQuery(dbId, sql, tx.autoCommit)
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
        prev.map((t) =>
          t.id === tabId && t.kind === 'SQL' ? { ...t, executedSql: sql, result: res } : t
        )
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
    [databases, getTxState, pushTrace, refreshMetadata]
  );

  const openNewSqlTab = useCallback(
    (dbId: string, initialSql = '', autoRun = false) => {
      const db = databases.find((d) => d.id === dbId) || activeDb;
      const count = tabs.filter((t) => t.kind === 'SQL').length + 1;
      const id = `tab-sql-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const firstTable = db.tables[0]?.name;
      openOrFocusTab({
        id,
        kind: 'SQL',
        title: `SQL #${count} (${db.alias})`,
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
      if (result.success) {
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
    [databases, getTxState, refreshMetadata]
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
        case 'check-updates':
          setShowUpdateModal(true);
          break;
        case 'whats-new':
          setShowWhatsNew(true);
          break;
        case 'command-palette':
          setShowCommandPalette(true);
          break;
        case 'dba-transactions':
        case 'dba-index-advisor':
        case 'dba-fragmentation':
        case 'dba-plan-compare':
        case 'dba-firebird-log':
        case 'dba-nbackup':
        case 'dba-profile': {
          const map: Record<string, DbaSubTab> = {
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
    [activeDb, openNewSqlTab, openOrFocusTab]
  );

  // Global IDE keyboard shortcuts (Ctrl+K / Ctrl+Shift+P -> Command Palette, F12 -> SQL Editor, Ctrl+Shift+M -> Extract Metadata, Ctrl+Shift+F -> Search)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'k') ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'p')
      ) {
        e.preventDefault();
        setShowCommandPalette((v) => !v);
      } else if (e.key === 'F12' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        handleToolAction('new-sql');
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        handleToolAction('extract-metadata');
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        handleToolAction('search-metadata');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleToolAction]);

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

  const activeTab = tabs.find((t) => t.id === activeTabId) || tabs[0];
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

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Desktop Menu Bar + Quick Tool Strip */}
      <MenuBar
        darkMode={darkMode}
        onToggleTheme={() => setDarkMode((d) => !d)}
        onAction={handleToolAction}
        activeDbAlias={activeDb.alias}
        activeEnvironment={activeDb.environment}
        currentVersion={appVersion}
        availableUpdateVersion={detectedRelease?.hasUpdate ? detectedRelease.latestVersion : undefined}
        updateDownloadState={updateDownload}
      />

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
        {/* Left Sidebar: Database Explorer */}
        <DatabaseExplorer
          databases={databases}
          folders={databaseFolders}
          activeDbId={activeDb.id}
          connectingDbId={connectingDbId}
          refreshingDbId={refreshingDbId}
          onSelectDb={setActiveDbId}
          onToggleConnect={(dbId) => {
            void handleToggleConnect(dbId);
          }}
          onRefreshMetadata={(dbId) => {
            void refreshMetadata(dbId, true);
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
            if (activeDbId === dbId) setActiveDbId(remaining[0]?.id || '');
          }}
          onCreateFolder={(name, parentId, color) => {
            handleCreateFolder(name, parentId, color);
          }}
          onRenameFolder={handleRenameFolder}
          onChangeFolderColor={handleChangeFolderColor}
          onDeleteFolder={handleDeleteFolder}
          onMoveDbToFolder={handleMoveDbToFolder}
        />

        {/* Center MDI Tabbed Workspace */}
        <main className="flex-1 min-w-0 h-full flex flex-col overflow-hidden bg-white dark:bg-slate-950">
          {/* MDI Tab Bar */}
          <div
            role="tablist"
            aria-label="Janelas abertas na área de trabalho"
            className="h-9 px-2 flex items-center gap-0.5 bg-slate-100 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 overflow-x-auto shrink-0"
          >
            {tabs.map((tab) => {
              const isSelected = activeTab?.id === tab.id;
              return (
                <div
                  key={tab.id}
                  className={`group flex items-center gap-1.5 pl-3 pr-1.5 h-full text-xs border-r border-slate-200 dark:border-slate-800 transition-colors shrink-0 ${
                    isSelected
                      ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-semibold border-t-2 border-t-blue-700 dark:border-t-blue-400'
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
                    <span aria-hidden="true">{tabIcon(tab.kind)}</span>
                    <span className="max-w-[190px] truncate">{tab.title}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => closeTab(tab.id)}
                    aria-label={`Fechar aba ${tab.title}`}
                    className="p-0.5 rounded text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-800"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              );
            })}
          </div>

          {/* Active Workspace Tab Body */}
          <div className="flex-1 min-h-0 overflow-hidden">
            {!activeTab ? (
              <div className="h-full flex flex-col items-center justify-center p-8 text-center space-y-3">
                <h1 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                  IBForge Studio — Área de Trabalho Firebird
                </h1>
                <p className="text-xs text-slate-500 max-w-md">
                  Selecione qualquer objeto no Database Explorer à esquerda ou abra uma ferramenta na barra superior (Editor SQL F12, Diagrama ER, Comparador, IBEBlock ou Serviços gbak/gstat).
                </p>
                <button
                  type="button"
                  onClick={() => openNewSqlTab(activeDb.id)}
                  className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded"
                >
                  Abrir Editor SQL (F12)
                </button>
              </div>
            ) : activeTab.kind === 'SQL' ? (
              (() => {
                const tabDb = databases.find((d) => d.id === activeTab.dbId) || activeDb;
                const tabTx = getTxState(tabDb.id);
                return (
                  <SqlEditorTab
                    db={tabDb}
                    sql={activeTab.sql}
                    executedSql={activeTab.executedSql}
                    onChangeSql={(nextSql) =>
                      setTabs((prev) =>
                        prev.map((t) =>
                          t.id === activeTab.id && t.kind === 'SQL' ? { ...t, sql: nextSql } : t
                        )
                      )
                    }
                    result={activeTab.result}
                    txState={tabTx}
                    history={sqlHistory}
                    isExecuting={Boolean(executingTabs[activeTab.id])}
                    onExecute={(s) => handleExecuteSqlInTab(activeTab.id, tabDb.id, s, false)}
                    onCancel={() => {
                      void desktopCancelQuery(tabDb.id);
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
                    onChangeIsolation={(iso: IsolationLevel) =>
                      setTxMap((prev) => ({
                        ...prev,
                        [tabDb.id]: { ...tabTx, isolation: iso },
                      }))
                    }
                    onOpenBlob={(title, value, onSave) => setBlobModal({ title, value, onSave })}
                  />
                );
              })()
            ) : activeTab.kind === 'TABLE' ? (
              (() => {
                const tabDb = databases.find((d) => d.id === activeTab.dbId) || activeDb;
                const tbl = tabDb.tables.find((t) => t.name === activeTab.tableName);
                if (!tbl) return <div className="p-6 text-xs text-slate-500">Tabela removida.</div>;
                return (
                  <TableEditorTab
                    db={tabDb}
                    table={tbl}
                    onUpdateDb={(fn, msg) => updateDatabase(tabDb.id, fn, msg, true)}
                    onOpenInSql={(sql) => openNewSqlTab(tabDb.id, sql, true)}
                    onOpenBlob={(title, value, onSave) => setBlobModal({ title, value, onSave })}
                    onRunSql={(sql) => runComponentSql(tabDb.id, sql)}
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
                    onUpdateDb={(fn, msg) => updateDatabase(tabDb.id, fn, msg, false)}
                    onOpenInSql={(sql) => openNewSqlTab(tabDb.id, sql, true)}
                    onRunSql={(sql) => runComponentSql(tabDb.id, sql)}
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
                    db={tabDb}
                    initialScript={activeTab.initialScript}
                    onRunScript={(script, stopOnError) =>
                      handleRunScript(tabDb.id, script, stopOnError)
                    }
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
                      const msg = `${task.taskType} executado em ${tabDb.alias} com sucesso.`;
                      setScheduledTasks((prev) =>
                        prev.map((t) =>
                          t.id === task.id
                            ? { ...t, lastRunAt: now, lastStatus: 'SUCESSO', lastLog: msg }
                            : t
                        )
                      );
                      pushTrace(tabDb.alias, activeTx.txId, 'SERVICE_OP', `SCHEDULER: ${task.name}`, 2.1, 0);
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
      </div>

      {/* Minimal Actionable Footer (Real active DB & transaction controls only) */}
      <footer className="h-7 px-3 bg-slate-50 dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-400 shrink-0">
        <div className="flex items-center gap-3 font-mono truncate">
          <span className="font-semibold text-slate-800 dark:text-slate-200">{activeDb.alias}</span>
          <span>[{activeDb.environment || 'DESENVOLVIMENTO'}]</span>
          <span>Dialect {activeDb.dialect} · {activeDb.charset} · ODS {activeDb.odsVersion}</span>
          <span className="hidden md:inline">Usuário: {activeDb.username}</span>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          {activeTx.pendingOps > 0 ? (
            <span className="text-amber-700 dark:text-amber-400 font-medium">
              {activeTx.pendingOps} alteração(ões) pendente(s) na transação #{activeTx.txId}
            </span>
          ) : (
            <span className="font-mono">Tx #{activeTx.txId} · {activeTx.autoCommit ? 'Auto-Commit' : 'Transação Explícita'}</span>
          )}
        </div>
      </footer>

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

      {showWhatsNew && !showWebSplash && (
        <WhatsNewModal currentVersion={appVersion} onClose={dismissWhatsNew} />
      )}

      {showWebSplash && (
        <SplashScreen version={appVersion} onComplete={() => setShowWebSplash(false)} />
      )}
    </div>
  );
}
