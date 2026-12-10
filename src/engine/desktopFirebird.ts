import { FirebirdDatabase, QueryResult } from './types';

export interface FirebirdCredentials {
  username: string;
  password: string;
  role?: string;
  createIfMissing?: boolean;
}

export interface FirebirdConnectionInfo {
  serverVersion: string;
  odsVersion: string;
  pageSize: number;
  databaseName: string;
  username: string;
}

export interface DesktopQueryResponse extends Partial<QueryResult> {
  ok?: boolean;
  error?: string;
  sqlState?: string;
  iscErrorCode?: string;
}

export interface DesktopConnectResponse {
  ok: boolean;
  info?: FirebirdConnectionInfo;
  error?: string;
  sqlState?: string;
  iscErrorCode?: string;
}

export interface DesktopScriptStep {
  index: number;
  sql: string;
  success: boolean;
  message: string;
  durationMs: number;
}

export interface DesktopScriptResponse {
  ok?: boolean;
  success?: boolean;
  steps?: DesktopScriptStep[];
  error?: string;
}

export interface DesktopMetadataSnapshot {
  serverVersion: string;
  odsVersion: string;
  pageSize: number;
  databaseName: string;
  domains: FirebirdDatabase['domains'];
  tables: FirebirdDatabase['tables'];
  views: FirebirdDatabase['views'];
  procedures: FirebirdDatabase['procedures'];
  triggers: FirebirdDatabase['triggers'];
  generators: FirebirdDatabase['generators'];
  exceptions: FirebirdDatabase['exceptions'];
  functions: FirebirdDatabase['functions'];
  packages: FirebirdDatabase['packages'];
  roles: FirebirdDatabase['roles'];
  users: FirebirdDatabase['users'];
  grants: FirebirdDatabase['grants'];
}

export interface DesktopMetadataResponse {
  ok: boolean;
  metadata?: DesktopMetadataSnapshot;
  error?: string;
}

export interface DesktopFirebirdBridge {
  connect: (
    dbId: string,
    profile: FirebirdDatabase,
    credentials: FirebirdCredentials
  ) => Promise<DesktopConnectResponse>;
  testConnection?: (
    profile: FirebirdDatabase,
    credentials: FirebirdCredentials
  ) => Promise<DesktopConnectResponse>;
  disconnect: (dbId: string) => Promise<{ ok: boolean; error?: string }>;
  query: (dbId: string, sql: string, autoCommit: boolean) => Promise<DesktopQueryResponse>;
  executeScript: (
    dbId: string,
    sql: string,
    stopOnError: boolean,
    autoCommit: boolean
  ) => Promise<DesktopScriptResponse>;
  loadMetadata: (dbId: string) => Promise<DesktopMetadataResponse>;
  commit: (dbId: string) => Promise<{ ok: boolean; error?: string }>;
  rollback: (dbId: string) => Promise<{ ok: boolean; error?: string }>;
  cancel?: (dbId: string) => Promise<{ ok: boolean; cancelled?: boolean; error?: string }>;
}

export function getDesktopFirebird(): DesktopFirebirdBridge | null {
  if (typeof window === 'undefined') return null;
  return window.ibforgeDesktop?.firebird ?? null;
}

export function isRealEngineAvailable(): boolean {
  return getDesktopFirebird() !== null;
}

export function desktopUnavailableResult(sql: string): QueryResult {
  return {
    success: false,
    statementType: sql.trim().toUpperCase().startsWith('SELECT') ? 'SELECT' : 'DDL',
    columns: [],
    rows: [],
    rowsAffected: 0,
    message: '',
    error:
      'O motor real Firebird está disponível apenas no aplicativo desktop (IBForge Studio .exe). Execute o aplicativo instalado para conectar ao banco.',
    durationMs: 0,
    prepareMs: 0,
    perfStats: [],
  };
}

export function emptyQueryResult(error: string): QueryResult {
  return {
    success: false,
    statementType: 'SELECT',
    columns: [],
    rows: [],
    rowsAffected: 0,
    message: '',
    error,
    durationMs: 0,
    prepareMs: 0,
    perfStats: [],
  };
}

export async function desktopQuery(
  dbId: string,
  sql: string,
  autoCommit: boolean
): Promise<QueryResult> {
  const bridge = getDesktopFirebird();
  if (!bridge) return desktopUnavailableResult(sql);
  try {
    const response = await bridge.query(dbId, sql, autoCommit);
    if (response && typeof response.statementType === 'string') {
      return response as QueryResult;
    }
    return {
      ...emptyQueryResult(response.error || 'Falha ao executar o comando no Firebird.'),
      sqlState: response.sqlState,
      iscErrorCode: response.iscErrorCode,
    };
  } catch (err) {
    return emptyQueryResult(err instanceof Error ? err.message : String(err));
  }
}

export async function desktopConnect(
  dbId: string,
  profile: FirebirdDatabase,
  credentials: FirebirdCredentials
): Promise<DesktopConnectResponse> {
  const bridge = getDesktopFirebird();
  if (!bridge) {
    return {
      ok: false,
      error:
        'O motor real Firebird está disponível apenas no aplicativo desktop (IBForge Studio .exe).',
    };
  }
  return bridge.connect(dbId, profile, credentials);
}

export async function desktopDisconnect(dbId: string): Promise<void> {
  const bridge = getDesktopFirebird();
  if (!bridge) return;
  await bridge.disconnect(dbId);
}

export async function desktopLoadMetadata(
  dbId: string
): Promise<DesktopMetadataResponse> {
  const bridge = getDesktopFirebird();
  if (!bridge) {
    return {
      ok: false,
      error: 'Motor real Firebird disponível apenas no aplicativo desktop.',
    };
  }
  return bridge.loadMetadata(dbId);
}

export async function desktopRunScript(
  dbId: string,
  sql: string,
  stopOnError: boolean,
  autoCommit: boolean
): Promise<DesktopScriptResponse> {
  const bridge = getDesktopFirebird();
  if (!bridge) {
    return { ok: false, success: false, steps: [], error: 'Motor real disponível apenas no aplicativo desktop.' };
  }
  return bridge.executeScript(dbId, sql, stopOnError, autoCommit);
}

export async function desktopCommit(dbId: string): Promise<void> {
  const bridge = getDesktopFirebird();
  if (!bridge) return;
  await bridge.commit(dbId);
}

export async function desktopRollback(dbId: string): Promise<void> {
  const bridge = getDesktopFirebird();
  if (!bridge) return;
  await bridge.rollback(dbId);
}

export async function desktopCancelQuery(dbId: string): Promise<boolean> {
  const bridge = getDesktopFirebird();
  if (!bridge || !bridge.cancel) return false;
  try {
    const res = await bridge.cancel(dbId);
    return Boolean(res?.ok);
  } catch {
    return false;
  }
}

export async function pickDatabaseFile(defaultPath?: string): Promise<string | null> {
  const dlg = typeof window !== 'undefined' ? window.ibforgeDesktop?.dialog : undefined;
  if (!dlg) return null;
  try {
    const res = await dlg.pickDatabaseFile(defaultPath);
    if (res?.ok && !res.canceled && res.filePath) return res.filePath;
    return null;
  } catch {
    return null;
  }
}

export async function saveDatabasePassword(
  dbId: string,
  username: string,
  password: string,
  role?: string
): Promise<{ ok: boolean; error?: string }> {
  const cred = typeof window !== 'undefined' ? window.ibforgeDesktop?.credentials : undefined;
  if (!cred || !password) return { ok: false };
  try {
    const res = await cred.save(dbId, username, password, role);
    return { ok: Boolean(res?.ok), error: res?.error };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export interface SavedDatabasePassword {
  credentials: FirebirdCredentials | null;
  discardedLegacy: boolean;
}

export async function getSavedDatabasePassword(dbId: string): Promise<SavedDatabasePassword> {
  const cred = typeof window !== 'undefined' ? window.ibforgeDesktop?.credentials : undefined;
  if (!cred) return { credentials: null, discardedLegacy: false };
  try {
    const res = await cred.get(dbId);
    if (res?.ok && res.hasPassword && res.password) {
      return {
        credentials: {
          username: res.username || 'SYSDBA',
          password: res.password,
          role: res.role,
        },
        discardedLegacy: false,
      };
    }
    return { credentials: null, discardedLegacy: Boolean(res?.discardedLegacy) };
  } catch {
    return { credentials: null, discardedLegacy: false };
  }
}

export async function desktopTestConnection(
  profile: FirebirdDatabase,
  credentials: FirebirdCredentials
): Promise<DesktopConnectResponse> {
  const bridge = getDesktopFirebird();
  if (!bridge?.testConnection) {
    return {
      ok: false,
      error: 'O teste real de conexão Firebird está disponível apenas no aplicativo desktop (.exe).',
    };
  }
  try {
    return await bridge.testConnection(profile, credentials);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function revealDatabaseInExplorer(
  targetPath: string
): Promise<{ ok: boolean; error?: string }> {
  const dlg = typeof window !== 'undefined' ? window.ibforgeDesktop?.dialog : undefined;
  if (!dlg?.revealInExplorer) {
    return { ok: false, error: 'Disponível apenas no aplicativo desktop Windows.' };
  }
  try {
    return await dlg.revealInExplorer(targetPath);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function deleteSavedDatabasePassword(dbId: string): Promise<void> {
  const cred = typeof window !== 'undefined' ? window.ibforgeDesktop?.credentials : undefined;
  if (!cred) return;
  try {
    await cred.remove(dbId);
  } catch {
    // ignore
  }
}
