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
  dialect?: number;
  sweepInterval?: number;
  pageBuffers?: number;
  oldestTransaction?: number;
  oldestActive?: number;
  oldestSnapshot?: number;
  nextTransaction?: number;
  forcedWrites?: boolean;
  readOnly?: boolean;
  backupState?: 'NORMAL' | 'STALLED' | 'MERGE';
  pages?: number;
  currentConnectionId?: number;
}

export interface DesktopQueryOptions {
  selectLimit?: number;
  maxRows?: number;
  queryTimeoutMs?: number;
  sessionId?: string;
  isolation?: string;
  waitMode?: 'WAIT' | 'NO WAIT';
  prepareOnly?: boolean;
  collectMetrics?: boolean;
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
  result?: QueryResult;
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
  dialect?: number;
  sweepInterval?: number;
  pageBuffers?: number;
  oldestTransaction?: number;
  oldestActive?: number;
  oldestSnapshot?: number;
  nextTransaction?: number;
  forcedWrites?: boolean;
  readOnly?: boolean;
  backupState?: 'NORMAL' | 'STALLED' | 'MERGE';
  pages?: number;
  currentConnectionId?: number;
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

export interface DesktopDependenciesResponse {
  ok: boolean;
  dependsOn?: { objectName: string; objectType: string; fieldName?: string }[];
  usedBy?: { objectName: string; objectType: string; fieldName?: string }[];
  error?: string;
}

export interface DesktopBlobReadResponse {
  ok: boolean;
  isNull?: boolean;
  isBinary?: boolean;
  mimeType?: string;
  byteLength?: number;
  base64?: string;
  text?: string;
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
  query: (
    dbId: string,
    sql: string,
    autoCommit: boolean,
    options?: DesktopQueryOptions
  ) => Promise<DesktopQueryResponse>;
  executeScript: (
    dbId: string,
    sql: string,
    stopOnError: boolean,
    autoCommit: boolean,
    options?: DesktopQueryOptions
  ) => Promise<DesktopScriptResponse>;
  loadMetadata: (dbId: string) => Promise<DesktopMetadataResponse>;
  loadMetadataCategory?: (
    dbId: string,
    category: string
  ) => Promise<{ ok: boolean; category?: string; data?: Record<string, unknown>; error?: string }>;
  loadDependencies?: (dbId: string, objectName: string) => Promise<DesktopDependenciesResponse>;
  refreshStats?: (dbId: string) => Promise<{ ok: boolean; info?: FirebirdConnectionInfo; error?: string }>;
  readBlob?: (
    dbId: string,
    payload: { tableName: string; columnName: string; whereSql: string }
  ) => Promise<DesktopBlobReadResponse>;
  setTransactionOptions?: (
    dbId: string,
    options: { isolation?: string; waitMode?: 'WAIT' | 'NO WAIT'; sessionId?: string }
  ) => Promise<{ ok: boolean; error?: string }>;
  commit: (dbId: string, retaining?: boolean, sessionId?: string) => Promise<{ ok: boolean; error?: string }>;
  rollback: (dbId: string, retaining?: boolean, sessionId?: string) => Promise<{ ok: boolean; error?: string }>;
  cancel?: (dbId: string, sessionId?: string) => Promise<{ ok: boolean; cancelled?: boolean; error?: string }>;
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
  autoCommit: boolean,
  options?: DesktopQueryOptions
): Promise<QueryResult> {
  const bridge = getDesktopFirebird();
  if (!bridge) return desktopUnavailableResult(sql);
  try {
    const response = await bridge.query(dbId, sql, autoCommit, options);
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

export async function desktopLoadMetadataCategory(
  dbId: string,
  category: string
): Promise<{ ok: boolean; category?: string; data?: Record<string, unknown>; error?: string }> {
  const bridge = getDesktopFirebird();
  if (!bridge?.loadMetadataCategory) {
    return { ok: false, error: 'Refresh seletivo disponível apenas no aplicativo desktop.' };
  }
  return bridge.loadMetadataCategory(dbId, category);
}

export async function desktopLoadDependencies(
  dbId: string,
  objectName: string
): Promise<DesktopDependenciesResponse> {
  const bridge = getDesktopFirebird();
  if (!bridge?.loadDependencies) {
    return { ok: false, error: 'Consulta RDB$DEPENDENCIES disponível apenas no aplicativo desktop.' };
  }
  return bridge.loadDependencies(dbId, objectName);
}

export async function desktopRefreshStats(
  dbId: string
): Promise<{ ok: boolean; info?: FirebirdConnectionInfo; error?: string }> {
  const bridge = getDesktopFirebird();
  if (!bridge?.refreshStats) {
    return { ok: false, error: 'MON$DATABASE disponível apenas no aplicativo desktop.' };
  }
  return bridge.refreshStats(dbId);
}

export async function desktopReadBlob(
  dbId: string,
  payload: { tableName: string; columnName: string; whereSql: string }
): Promise<DesktopBlobReadResponse> {
  const bridge = getDesktopFirebird();
  if (!bridge?.readBlob) {
    return { ok: false, error: 'Leitura binária de BLOB disponível apenas no aplicativo desktop.' };
  }
  return bridge.readBlob(dbId, payload);
}

export async function desktopSetTransactionOptions(
  dbId: string,
  options: { isolation?: string; waitMode?: 'WAIT' | 'NO WAIT'; sessionId?: string }
): Promise<{ ok: boolean; error?: string }> {
  const bridge = getDesktopFirebird();
  if (!bridge?.setTransactionOptions) return { ok: true };
  return bridge.setTransactionOptions(dbId, options);
}

export async function desktopRunScript(
  dbId: string,
  sql: string,
  stopOnError: boolean,
  autoCommit: boolean,
  options?: DesktopQueryOptions
): Promise<DesktopScriptResponse> {
  const bridge = getDesktopFirebird();
  if (!bridge) {
    return { ok: false, success: false, steps: [], error: 'Motor real disponível apenas no aplicativo desktop.' };
  }
  return bridge.executeScript(dbId, sql, stopOnError, autoCommit, options);
}

export async function desktopCommit(dbId: string, retaining = false, sessionId?: string): Promise<void> {
  const bridge = getDesktopFirebird();
  if (!bridge) return;
  await bridge.commit(dbId, retaining, sessionId);
}

export async function desktopRollback(dbId: string, retaining = false, sessionId?: string): Promise<void> {
  const bridge = getDesktopFirebird();
  if (!bridge) return;
  await bridge.rollback(dbId, retaining, sessionId);
}

export async function desktopCancelQuery(dbId: string, sessionId?: string): Promise<boolean> {
  const bridge = getDesktopFirebird();
  if (!bridge || !bridge.cancel) return false;
  try {
    const res = await bridge.cancel(dbId, sessionId);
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
