import { DatabaseFolder, DbEnvironment, FirebirdDatabase, SshTunnelConfig } from './types';
import {
  clearDatabaseMetadata,
  createEmptyDatabaseProfile,
  isPlaceholderDatabase,
  normalizeStoredFolders,
} from './databaseProfile';

export interface ExportedDatabaseConnection {
  id: string;
  alias: string;
  folderId?: string;
  environment?: DbEnvironment;
  server: string;
  port: number;
  filePath: string;
  fbClientPath?: string;
  wireCrypt?: 'Required' | 'Enabled' | 'Disabled';
  sshTunnel?: SshTunnelConfig;
  charset: FirebirdDatabase['charset'];
  dialect: 1 | 3;
  pageSize: FirebirdDatabase['pageSize'];
  username: string;
  role?: string;
}

export interface ConnectionsExportBundle {
  format: 'ibforge-connections-v1';
  exportedAt: string;
  appVersion: string;
  note: string;
  folders: DatabaseFolder[];
  databases: ExportedDatabaseConnection[];
}

const VALID_CHARSETS = new Set<FirebirdDatabase['charset']>(['UTF8', 'WIN1252', 'ISO8859_1', 'NONE']);
const VALID_PAGE_SIZES = new Set<FirebirdDatabase['pageSize']>([4096, 8192, 16384, 32768]);
const VALID_ENVS = new Set<DbEnvironment>(['PRODUCAO', 'HOMOLOGACAO', 'DESENVOLVIMENTO']);

/**
 * Exports registered connections and folders to a shareable JSON bundle.
 * Never includes passwords, secrets, or cached schema metadata.
 */
export function exportConnectionsToJson(
  databases: FirebirdDatabase[],
  folders: DatabaseFolder[],
  appVersion: string
): string {
  const realDbs = databases.filter((db) => !isPlaceholderDatabase(db));
  const cleanFolders = normalizeStoredFolders(folders);
  const folderIds = new Set(cleanFolders.map((f) => f.id));

  const exportedDbs: ExportedDatabaseConnection[] = realDbs.map((db) => ({
    id: db.id,
    alias: db.alias,
    folderId: db.folderId && folderIds.has(db.folderId) ? db.folderId : undefined,
    environment: db.environment,
    server: db.server,
    port: db.port,
    filePath: db.filePath,
    fbClientPath: db.fbClientPath || undefined,
    wireCrypt: db.wireCrypt,
    sshTunnel: db.sshTunnel
      ? {
          enabled: Boolean(db.sshTunnel.enabled),
          host: db.sshTunnel.host || '',
          port: Number(db.sshTunnel.port) || 22,
          user: db.sshTunnel.user || '',
        }
      : undefined,
    charset: db.charset,
    dialect: db.dialect,
    pageSize: db.pageSize,
    username: db.username || 'SYSDBA',
    role: db.role || undefined,
  }));

  const bundle: ConnectionsExportBundle = {
    format: 'ibforge-connections-v1',
    exportedAt: new Date().toISOString(),
    appVersion,
    note: 'Senhas nunca são exportadas por segurança.',
    folders: cleanFolders,
    databases: exportedDbs,
  };

  return JSON.stringify(bundle, null, 2);
}

export type ParseConnectionsResult =
  | { ok: true; folders: DatabaseFolder[]; databases: FirebirdDatabase[] }
  | { ok: false; error: string };

export function parseConnectionsImportJson(jsonText: string): ParseConnectionsResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return { ok: false, error: 'Arquivo JSON inválido. Verifique a sintaxe do arquivo.' };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, error: 'Estrutura JSON inválida para importação de conexões.' };
  }

  const obj = parsed as Record<string, unknown>;
  const rawDbs = Array.isArray(obj.databases) ? obj.databases : null;
  if (!rawDbs) {
    return {
      ok: false,
      error: 'O arquivo JSON não contém uma lista válida de conexões ("databases").',
    };
  }

  const folders = normalizeStoredFolders(obj.folders);
  const folderIdSet = new Set(folders.map((f) => f.id));
  const databases: FirebirdDatabase[] = [];

  for (let idx = 0; idx < rawDbs.length; idx++) {
    const item = rawDbs[idx];
    if (!item || typeof item !== 'object') continue;
    const raw = item as Record<string, unknown>;
    const alias = typeof raw.alias === 'string' ? raw.alias.trim() : '';
    const filePath = typeof raw.filePath === 'string' ? raw.filePath.trim() : '';
    if (!alias && !filePath) continue;

    const base = createEmptyDatabaseProfile();
    const portNum = Number(raw.port);
    const charset =
      typeof raw.charset === 'string' && VALID_CHARSETS.has(raw.charset as FirebirdDatabase['charset'])
        ? (raw.charset as FirebirdDatabase['charset'])
        : 'UTF8';
    const pageSize =
      VALID_PAGE_SIZES.has(Number(raw.pageSize) as FirebirdDatabase['pageSize'])
        ? (Number(raw.pageSize) as FirebirdDatabase['pageSize'])
        : 8192;
    const dialect = Number(raw.dialect) === 1 ? 1 : 3;
    const env =
      typeof raw.environment === 'string' && VALID_ENVS.has(raw.environment as DbEnvironment)
        ? (raw.environment as DbEnvironment)
        : undefined;

    const rawFolderId = typeof raw.folderId === 'string' ? raw.folderId.trim() : undefined;

    databases.push(
      clearDatabaseMetadata({
        ...base,
        id:
          typeof raw.id === 'string' && raw.id.trim()
            ? raw.id.trim()
            : `db-imp-${Date.now()}-${idx}`,
        alias: alias || `Banco ${idx + 1}`,
        folderId: rawFolderId && folderIdSet.has(rawFolderId) ? rawFolderId : undefined,
        environment: env,
        server: typeof raw.server === 'string' && raw.server.trim() ? raw.server.trim() : 'localhost',
        port: Number.isFinite(portNum) && portNum > 0 && portNum <= 65535 ? Math.round(portNum) : 3050,
        filePath,
        fbClientPath:
          typeof raw.fbClientPath === 'string' && raw.fbClientPath.trim()
            ? raw.fbClientPath.trim()
            : undefined,
        wireCrypt:
          raw.wireCrypt === 'Required' || raw.wireCrypt === 'Enabled' || raw.wireCrypt === 'Disabled'
            ? raw.wireCrypt
            : undefined,
        charset,
        dialect,
        pageSize,
        username:
          typeof raw.username === 'string' && raw.username.trim()
            ? raw.username.trim().toUpperCase()
            : 'SYSDBA',
        role: typeof raw.role === 'string' && raw.role.trim() ? raw.role.trim() : undefined,
      })
    );
  }

  if (databases.length === 0 && folders.length === 0) {
    return {
      ok: false,
      error: 'Nenhuma conexão ou pasta válida encontrada no arquivo JSON.',
    };
  }

  return { ok: true, folders, databases };
}

function dbSignature(db: FirebirdDatabase): string {
  return `${(db.server || '').trim().toLowerCase()}:${db.port || 3050}:${(db.filePath || '')
    .trim()
    .toLowerCase()}`;
}

export interface MergeConnectionsOutcome {
  databases: FirebirdDatabase[];
  folders: DatabaseFolder[];
  addedDatabases: FirebirdDatabase[];
  addedDbs: number;
  skippedDbs: number;
  addedFolders: number;
}

/**
 * Merges imported folders and database connections into the current workspace
 * without duplicating existing folders/aliases/endpoints or losing connected sessions.
 */
export function mergeImportedConnections(
  existingDbs: FirebirdDatabase[],
  existingFolders: DatabaseFolder[],
  importedDbs: FirebirdDatabase[],
  importedFolders: DatabaseFolder[]
): MergeConnectionsOutcome {
  const realExisting = existingDbs.filter((d) => !isPlaceholderDatabase(d));
  const mergedFolders = [...existingFolders];
  const folderIdMap = new Map<string, string>();
  let addedFolders = 0;

  // Topologically process imported folders (parents before children)
  const remaining = [...importedFolders];
  const processed = new Set<string>();
  let guard = remaining.length * 2 + 5;

  while (remaining.length > 0 && guard-- > 0) {
    const f = remaining.shift()!;
    if (f.parentId && importedFolders.some((x) => x.id === f.parentId) && !processed.has(f.parentId)) {
      remaining.push(f);
      continue;
    }
    const mappedParentId = f.parentId ? folderIdMap.get(f.parentId) ?? undefined : undefined;
    const existingMatch = mergedFolders.find(
      (ef) =>
        ef.name.toLowerCase() === f.name.toLowerCase() &&
        (ef.parentId || '') === (mappedParentId || '')
    );
    if (existingMatch) {
      folderIdMap.set(f.id, existingMatch.id);
    } else {
      const nextId = mergedFolders.some((ef) => ef.id === f.id)
        ? `fld-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
        : f.id;
      mergedFolders.push({
        id: nextId,
        name: f.name,
        parentId: mappedParentId,
        color: f.color || 'amber',
      });
      folderIdMap.set(f.id, nextId);
      addedFolders++;
    }
    processed.add(f.id);
  }

  const existingIds = new Set(realExisting.map((d) => d.id));
  const existingAliases = new Set(realExisting.map((d) => d.alias.trim().toLowerCase()));
  const existingSigs = new Set(realExisting.filter((d) => d.filePath).map(dbSignature));

  const mergedDbs = [...realExisting];
  const addedDatabases: FirebirdDatabase[] = [];
  let addedDbs = 0;
  let skippedDbs = 0;

  for (const imp of importedDbs) {
    const aliasKey = imp.alias.trim().toLowerCase();
    const sig = imp.filePath ? dbSignature(imp) : '';

    if ((sig && existingSigs.has(sig)) || existingAliases.has(aliasKey)) {
      skippedDbs++;
      continue;
    }

    const nextId = existingIds.has(imp.id)
      ? `db-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
      : imp.id;
    existingIds.add(nextId);
    existingAliases.add(aliasKey);
    if (sig) existingSigs.add(sig);

    const addedDb: FirebirdDatabase = {
      ...imp,
      id: nextId,
      folderId: imp.folderId ? folderIdMap.get(imp.folderId) : undefined,
      connected: false,
    };
    mergedDbs.push(addedDb);
    addedDatabases.push(addedDb);
    addedDbs++;
  }

  return {
    databases: mergedDbs.length > 0 ? mergedDbs : [createEmptyDatabaseProfile()],
    folders: normalizeStoredFolders(mergedFolders),
    addedDatabases,
    addedDbs,
    skippedDbs,
    addedFolders,
  };
}
