import { FirebirdDatabase } from './types';
import { isPlaceholderDatabase } from './databaseProfile';

export const STARTUP_PREFS_STORAGE_KEY = 'ibforge_startup_prefs_v1';

export interface StartupPrefs {
  autoConnectLastDb: boolean;
  lastConnectedDbId: string | null;
  enableHealthCheck: boolean;
}

export const DEFAULT_STARTUP_PREFS: StartupPrefs = {
  autoConnectLastDb: false,
  lastConnectedDbId: null,
  enableHealthCheck: true,
};

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function normalizeStartupPrefs(raw: unknown): StartupPrefs {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_STARTUP_PREFS };
  }
  const obj = raw as Record<string, unknown>;
  const autoConnectLastDb = obj.autoConnectLastDb === true;
  const lastConnectedDbId =
    typeof obj.lastConnectedDbId === 'string' && obj.lastConnectedDbId.trim().length > 0
      ? obj.lastConnectedDbId.trim()
      : null;
  const enableHealthCheck = obj.enableHealthCheck !== false;

  return {
    autoConnectLastDb,
    lastConnectedDbId,
    enableHealthCheck,
  };
}

export function loadStartupPrefs(storage?: StorageLike | null): StartupPrefs {
  const target = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!target) return { ...DEFAULT_STARTUP_PREFS };
  try {
    const raw = target.getItem(STARTUP_PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_STARTUP_PREFS };
    return normalizeStartupPrefs(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_STARTUP_PREFS };
  }
}

export function saveStartupPrefs(prefs: StartupPrefs, storage?: StorageLike | null): void {
  const target = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!target) return;
  try {
    const normalized = normalizeStartupPrefs(prefs);
    target.setItem(STARTUP_PREFS_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // ignore storage quota / private mode errors
  }
}

/**
 * Resolves which database (if any) should be automatically connected on app startup.
 * Returns null when disabled, when no valid non-placeholder DB matches, or when already connected.
 */
export function resolveAutoConnectTarget(
  prefs: StartupPrefs,
  databases: FirebirdDatabase[]
): FirebirdDatabase | null {
  if (!prefs.autoConnectLastDb || !prefs.lastConnectedDbId) {
    return null;
  }
  const match = databases.find((db) => db.id === prefs.lastConnectedDbId);
  if (!match || isPlaceholderDatabase(match) || match.connected) {
    return null;
  }
  return match;
}

/**
 * Clears lastConnectedDbId if the referenced database no longer exists in the workspace.
 */
export function sanitizeLastConnectedDb(
  prefs: StartupPrefs,
  databases: FirebirdDatabase[]
): StartupPrefs {
  if (!prefs.lastConnectedDbId) return prefs;
  const exists = databases.some(
    (db) => db.id === prefs.lastConnectedDbId && !isPlaceholderDatabase(db)
  );
  if (exists) return prefs;
  return {
    ...prefs,
    lastConnectedDbId: null,
  };
}
