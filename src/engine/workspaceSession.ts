import { FirebirdDatabase, QueryResult } from './types';
import type { ObjectCategory } from '../components/DatabaseExplorer';
import { SqlFileEncoding } from './sqlFileEncoding';
import { PersistedSqlSubTab, sanitizePersistedSubTabs } from './sqlSubTabs';

export type WorkspaceTabKind =
  | 'SQL'
  | 'TABLE'
  | 'OBJECT'
  | 'DESIGNER'
  | 'QUERY_BUILDER'
  | 'SCRIPT_EXEC'
  | 'IBEBLOCK'
  | 'COMPARER'
  | 'EXTRACT'
  | 'SERVICES'
  | 'SEARCH'
  | 'DBA_SUITE'
  | 'DATA_ENG';

export type PersistedWorkspaceTab =
  | {
      id: string;
      kind: 'SQL';
      title: string;
      dbId: string;
      sql: string;
      pinned?: boolean;
      filePath?: string;
      fileName?: string;
      encoding?: SqlFileEncoding;
      subTabs?: PersistedSqlSubTab[];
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
    }
  | { id: string; kind: 'DESIGNER'; title: string; dbId: string; pinned?: boolean }
  | { id: string; kind: 'QUERY_BUILDER'; title: string; dbId: string; pinned?: boolean }
  | { id: string; kind: 'SCRIPT_EXEC'; title: string; dbId: string; initialScript?: string; pinned?: boolean }
  | { id: string; kind: 'IBEBLOCK'; title: string; dbId: string; pinned?: boolean }
  | { id: string; kind: 'COMPARER'; title: string; initialMode: 'SCHEMA' | 'DATA'; pinned?: boolean }
  | { id: string; kind: 'EXTRACT'; title: string; dbId: string; pinned?: boolean }
  | { id: string; kind: 'SERVICES'; title: string; dbId: string; initialView: string; pinned?: boolean }
  | { id: string; kind: 'SEARCH'; title: string; dbId: string; pinned?: boolean }
  | { id: string; kind: 'DBA_SUITE'; title: string; dbId: string; initialSubTab: string; pinned?: boolean }
  | { id: string; kind: 'DATA_ENG'; title: string; dbId: string; initialSubTab: string; pinned?: boolean };

export interface DatabaseSessionSnapshot {
  tabs: PersistedWorkspaceTab[];
  activeTabId: string;
  savedAt: string;
}

export interface WorkspaceSessionStore {
  version: 2;
  /** Global/unattached tabs (e.g., COMPARER or SQL editors edited before connecting). */
  openTabs: PersistedWorkspaceTab[];
  activeTabId: string;
  /** Per-database saved desktop/tabs (IBExpert-style): automatically restored on connect! */
  perDbSessions: Record<string, DatabaseSessionSnapshot>;
  lastConnectedDbIds: string[];
}

export const WORKSPACE_SESSION_STORAGE_KEY = 'ibforge_workspace_session_v2';
export const LEGACY_SQL_TABS_STORAGE_KEY = 'ibforge_open_sql_tabs_v1';

const MAX_TABS_PER_DB = 30;
const MAX_GLOBAL_TABS = 30;

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function getTabDbId(tab: { kind: string; dbId?: string }): string | null {
  return 'dbId' in tab && typeof tab.dbId === 'string' && tab.dbId.trim() ? tab.dbId : null;
}

/** Semantic deduplication key so restoring a DB session never duplicates already-open tabs. */
export function getTabIdentityKey(tab: PersistedWorkspaceTab): string {
  switch (tab.kind) {
    case 'TABLE':
      return `TABLE:${tab.dbId}:${tab.tableName.toUpperCase()}`;
    case 'OBJECT':
      return `OBJECT:${tab.dbId}:${tab.category}:${tab.objectName.toUpperCase()}`;
    case 'SQL':
      return tab.filePath ? `SQL_FILE:${tab.dbId}:${tab.filePath.toLowerCase()}` : `ID:${tab.id}`;
    case 'COMPARER':
      return `COMPARER:${tab.id}`;
    default:
      return `${tab.kind}:${tab.dbId}:${tab.id}`;
  }
}

export function sanitizePersistedTab(raw: unknown): PersistedWorkspaceTab | null {
  if (!raw || typeof raw !== 'object') return null;
  const t = raw as Record<string, unknown>;
  if (typeof t.id !== 'string' || !t.id.trim() || typeof t.kind !== 'string') return null;
  const id = t.id;
  const title = typeof t.title === 'string' && t.title.trim() ? t.title : id;
  const pinned = Boolean(t.pinned);
  const dbId = typeof t.dbId === 'string' ? t.dbId : '';

  switch (t.kind) {
    case 'SQL': {
      if (typeof t.sql !== 'string') return null;
      const subTabs = sanitizePersistedSubTabs(t.subTabs);
      const activeSubTabId =
        subTabs && typeof t.activeSubTabId === 'string' && subTabs.some((s) => s.id === t.activeSubTabId)
          ? t.activeSubTabId
          : subTabs?.[0]?.id;
      return {
        id,
        kind: 'SQL',
        title,
        dbId,
        sql: t.sql,
        pinned,
        filePath: typeof t.filePath === 'string' ? t.filePath : undefined,
        fileName: typeof t.fileName === 'string' ? t.fileName : undefined,
        encoding: t.encoding === 'WIN1252' ? 'WIN1252' : 'UTF-8',
        ...(subTabs ? { subTabs, activeSubTabId } : {}),
      };
    }
    case 'TABLE':
      if (!dbId || typeof t.tableName !== 'string' || !t.tableName.trim()) return null;
      return { id, kind: 'TABLE', title, dbId, tableName: t.tableName, pinned };
    case 'OBJECT':
      if (!dbId || typeof t.category !== 'string' || typeof t.objectName !== 'string' || !t.objectName.trim()) {
        return null;
      }
      return {
        id,
        kind: 'OBJECT',
        title,
        dbId,
        category: t.category as ObjectCategory,
        objectName: t.objectName,
        pinned,
      };
    case 'DESIGNER':
      return dbId ? { id, kind: 'DESIGNER', title, dbId, pinned } : null;
    case 'QUERY_BUILDER':
      return dbId ? { id, kind: 'QUERY_BUILDER', title, dbId, pinned } : null;
    case 'SCRIPT_EXEC':
      return dbId
        ? {
            id,
            kind: 'SCRIPT_EXEC',
            title,
            dbId,
            initialScript: typeof t.initialScript === 'string' ? t.initialScript : undefined,
            pinned,
          }
        : null;
    case 'IBEBLOCK':
      return dbId ? { id, kind: 'IBEBLOCK', title, dbId, pinned } : null;
    case 'COMPARER':
      return {
        id,
        kind: 'COMPARER',
        title,
        initialMode: t.initialMode === 'DATA' ? 'DATA' : 'SCHEMA',
        pinned,
      };
    case 'EXTRACT':
      return dbId ? { id, kind: 'EXTRACT', title, dbId, pinned } : null;
    case 'SERVICES':
      return dbId
        ? {
            id,
            kind: 'SERVICES',
            title,
            dbId,
            initialView: typeof t.initialView === 'string' ? t.initialView : 'BACKUP',
            pinned,
          }
        : null;
    case 'SEARCH':
      return dbId ? { id, kind: 'SEARCH', title, dbId, pinned } : null;
    case 'DBA_SUITE':
      return dbId
        ? {
            id,
            kind: 'DBA_SUITE',
            title,
            dbId,
            initialSubTab: typeof t.initialSubTab === 'string' ? t.initialSubTab : 'HEALTH',
            pinned,
          }
        : null;
    case 'DATA_ENG':
      return dbId
        ? {
            id,
            kind: 'DATA_ENG',
            title,
            dbId,
            initialSubTab: typeof t.initialSubTab === 'string' ? t.initialSubTab : 'TEST_DATA',
            pinned,
          }
        : null;
    default:
      return null;
  }
}

export function serializeRuntimeTab(tab: {
  id: string;
  kind: string;
  title: string;
  pinned?: boolean;
  dbId?: string;
  sql?: string;
  filePath?: string;
  fileName?: string;
  encoding?: SqlFileEncoding;
  subTabs?: PersistedSqlSubTab[];
  activeSubTabId?: string;
  tableName?: string;
  category?: ObjectCategory;
  objectName?: string;
  initialScript?: string;
  initialMode?: 'SCHEMA' | 'DATA';
  initialView?: string;
  initialSubTab?: string;
  result?: QueryResult | null;
}): PersistedWorkspaceTab | null {
  return sanitizePersistedTab(tab);
}

export function createEmptySessionStore(): WorkspaceSessionStore {
  return {
    version: 2,
    openTabs: [],
    activeTabId: '',
    perDbSessions: {},
    lastConnectedDbIds: [],
  };
}

export function loadWorkspaceSessionStore(storage?: StorageLike | null): WorkspaceSessionStore {
  const target = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!target) return createEmptySessionStore();

  try {
    const raw = target.getItem(WORKSPACE_SESSION_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        const openTabs = Array.isArray(parsed.openTabs)
          ? parsed.openTabs
              .map(sanitizePersistedTab)
              .filter((t: PersistedWorkspaceTab | null): t is PersistedWorkspaceTab => t !== null)
              .slice(0, MAX_GLOBAL_TABS)
          : [];
        const perDbSessions: Record<string, DatabaseSessionSnapshot> = {};
        if (parsed.perDbSessions && typeof parsed.perDbSessions === 'object') {
          for (const [dbId, entry] of Object.entries(parsed.perDbSessions as Record<string, unknown>)) {
            if (!dbId || !entry || typeof entry !== 'object') continue;
            const e = entry as Record<string, unknown>;
            const tabs = Array.isArray(e.tabs)
              ? e.tabs
                  .map(sanitizePersistedTab)
                  .filter((t: PersistedWorkspaceTab | null): t is PersistedWorkspaceTab => t !== null)
                  .slice(0, MAX_TABS_PER_DB)
              : [];
            perDbSessions[dbId] = {
              tabs,
              activeTabId: typeof e.activeTabId === 'string' ? e.activeTabId : tabs[0]?.id || '',
              savedAt: typeof e.savedAt === 'string' ? e.savedAt : new Date().toISOString(),
            };
          }
        }
        const lastConnectedDbIds = Array.isArray(parsed.lastConnectedDbIds)
          ? parsed.lastConnectedDbIds.filter((x: unknown): x is string => typeof x === 'string' && x.trim().length > 0)
          : [];
        return {
          version: 2,
          openTabs,
          activeTabId: typeof parsed.activeTabId === 'string' ? parsed.activeTabId : openTabs[0]?.id || '',
          perDbSessions,
          lastConnectedDbIds,
        };
      }
    }
  } catch {
    // fallback to legacy migration below
  }

  // Migrate legacy ibforge_open_sql_tabs_v1 cleanly so existing users never lose open SQL tabs
  try {
    const legacyRaw = target.getItem(LEGACY_SQL_TABS_STORAGE_KEY);
    if (legacyRaw) {
      const parsed = JSON.parse(legacyRaw);
      if (Array.isArray(parsed?.tabs)) {
        const migrated = parsed.tabs
          .map((t: Record<string, unknown>) => sanitizePersistedTab({ ...t, kind: 'SQL' }))
          .filter((t: PersistedWorkspaceTab | null): t is PersistedWorkspaceTab => t !== null)
          .slice(0, MAX_GLOBAL_TABS);
        const perDbSessions: Record<string, DatabaseSessionSnapshot> = {};
        const nowIso = new Date().toISOString();
        for (const tab of migrated) {
          const dbId = getTabDbId(tab);
          if (!dbId) continue;
          if (!perDbSessions[dbId]) {
            perDbSessions[dbId] = { tabs: [], activeTabId: tab.id, savedAt: nowIso };
          }
          perDbSessions[dbId].tabs.push(tab);
        }
        return {
          version: 2,
          openTabs: migrated,
          activeTabId: typeof parsed.activeTabId === 'string' ? parsed.activeTabId : migrated[0]?.id || '',
          perDbSessions,
          lastConnectedDbIds: [],
        };
      }
    }
  } catch {
    // ignore corrupted legacy storage
  }

  return createEmptySessionStore();
}

export function saveWorkspaceSessionStore(store: WorkspaceSessionStore, storage?: StorageLike | null): void {
  const target = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!target) return;
  try {
    target.setItem(WORKSPACE_SESSION_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // ignore storage quota errors
  }
}

/**
 * Captures the current workspace state into the session store.
 * Preserves saved per-database sessions for databases that are NOT currently connected
 * (so opening DB A never wipes the saved tabs of DB B).
 */
export function updateSessionStoreFromWorkspace(
  prevStore: WorkspaceSessionStore,
  runtimeTabs: PersistedWorkspaceTab[],
  activeTabId: string,
  connectedDbIds: string[]
): WorkspaceSessionStore {
  const nowIso = new Date().toISOString();
  const nextPerDb: Record<string, DatabaseSessionSnapshot> = { ...prevStore.perDbSessions };

  // Group current tabs by dbId
  const tabsByDb = new Map<string, PersistedWorkspaceTab[]>();
  for (const t of runtimeTabs) {
    const dbId = getTabDbId(t);
    if (!dbId) continue;
    const list = tabsByDb.get(dbId) || [];
    list.push(t);
    tabsByDb.set(dbId, list);
  }

  // Update per-DB snapshot for every connected database (even if empty, so closing all tabs is remembered)
  // and for any database that currently has tabs open.
  const dbsToUpdate = new Set<string>([...connectedDbIds, ...tabsByDb.keys()]);
  for (const dbId of dbsToUpdate) {
    const dbTabs = (tabsByDb.get(dbId) || []).slice(0, MAX_TABS_PER_DB);
    const dbActive = dbTabs.some((t) => t.id === activeTabId)
      ? activeTabId
      : prevStore.perDbSessions[dbId]?.activeTabId &&
          dbTabs.some((t) => t.id === prevStore.perDbSessions[dbId].activeTabId)
        ? prevStore.perDbSessions[dbId].activeTabId
        : dbTabs[0]?.id || '';
    nextPerDb[dbId] = {
      tabs: dbTabs,
      activeTabId: dbActive,
      savedAt: nowIso,
    };
  }

  return {
    version: 2,
    openTabs: runtimeTabs.slice(0, MAX_GLOBAL_TABS),
    activeTabId,
    perDbSessions: nextPerDb,
    lastConnectedDbIds: Array.from(new Set(connectedDbIds)),
  };
}

/**
 * Checks whether a persisted TABLE or OBJECT tab still exists in the freshly loaded
 * Firebird database metadata, preventing broken tabs after objects are dropped.
 */
export function isTabValidForDatabase(tab: PersistedWorkspaceTab, db: FirebirdDatabase): boolean {
  if (tab.kind === 'TABLE') {
    const target = tab.tableName.toUpperCase();
    return db.tables.some((t) => t.name.toUpperCase() === target);
  }
  if (tab.kind === 'OBJECT') {
    const target = tab.objectName.toUpperCase();
    switch (tab.category) {
      case 'PROCEDURE':
        return db.procedures.some((o) => o.name.toUpperCase() === target);
      case 'VIEW':
        return db.views.some((o) => o.name.toUpperCase() === target);
      case 'TRIGGER':
        return db.triggers.some((o) => o.name.toUpperCase() === target);
      case 'DOMAIN':
        return db.domains.some((o) => o.name.toUpperCase() === target);
      case 'GENERATOR':
        return db.generators.some((o) => o.name.toUpperCase() === target);
      case 'EXCEPTION':
        return db.exceptions.some((o) => o.name.toUpperCase() === target);
      case 'FUNCTION':
        return db.functions.some((o) => o.name.toUpperCase() === target);
      case 'PACKAGE':
        return db.packages.some((o) => o.name.toUpperCase() === target);
      case 'ROLE':
        return db.roles.some((o) => o.name.toUpperCase() === target);
      default:
        return true;
    }
  }
  return true;
}

/**
 * Merges a database's saved session tabs into the currently open workspace tabs when
 * connecting (IBExpert-style restore):
 * - Validates TABLE/OBJECT tabs against the live database metadata
 * - Deduplicates against already-open tabs (safe on reconnects)
 * - Drops an untouched default starter SQL tab when real saved tabs are restored
 */
export function mergeRestoredDatabaseTabs(
  currentTabs: PersistedWorkspaceTab[],
  currentActiveTabId: string,
  db: FirebirdDatabase,
  snapshot: DatabaseSessionSnapshot | undefined,
  defaultStarterSql?: string
): {
  tabs: PersistedWorkspaceTab[];
  activeTabId: string;
  restoredCount: number;
} {
  if (!snapshot || snapshot.tabs.length === 0) {
    return { tabs: currentTabs, activeTabId: currentActiveTabId, restoredCount: 0 };
  }

  const validSaved = snapshot.tabs.filter((t) => isTabValidForDatabase(t, db));
  if (validSaved.length === 0) {
    return { tabs: currentTabs, activeTabId: currentActiveTabId, restoredCount: 0 };
  }

  // If the only open tab is the untouched starter SQL tab, replace it cleanly with restored tabs
  const baseTabs =
    currentTabs.length === 1 &&
    currentTabs[0].kind === 'SQL' &&
    currentTabs[0].id === 'tab-sql-1' &&
    !currentTabs[0].filePath &&
    !currentTabs[0].pinned &&
    (defaultStarterSql === undefined || currentTabs[0].sql.trim() === defaultStarterSql.trim())
      ? []
      : [...currentTabs];

  const existingKeys = new Set(baseTabs.map(getTabIdentityKey));
  const existingIds = new Set(baseTabs.map((t) => t.id));
  const added: PersistedWorkspaceTab[] = [];

  for (const tab of validSaved) {
    const key = getTabIdentityKey(tab);
    if (existingKeys.has(key) || existingIds.has(tab.id)) continue;
    existingKeys.add(key);
    existingIds.add(tab.id);
    added.push(tab);
  }

  const merged = [...baseTabs, ...added].slice(0, MAX_GLOBAL_TABS);
  const preferredActive =
    snapshot.activeTabId && merged.some((t) => t.id === snapshot.activeTabId)
      ? snapshot.activeTabId
      : added[0]?.id || (merged.some((t) => t.id === currentActiveTabId) ? currentActiveTabId : merged[0]?.id || '');

  return {
    tabs: merged,
    activeTabId: preferredActive,
    restoredCount: added.length,
  };
}
