import {
  DesktopMetadataSnapshot,
  FirebirdConnectionInfo,
} from './desktopFirebird';
import { DatabaseFolder, DatabaseFolderColor, FirebirdDatabase } from './types';

export const EMPTY_DB_ID = 'db-empty';

export function compareObjectNames(a: string, b: string): number {
  return a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });
}

export function sortByObjectName<T>(items: T[], getName: (item: T) => string): T[] {
  return [...items].sort((a, b) => compareObjectNames(getName(a), getName(b)));
}

export function createEmptyDatabaseProfile(): FirebirdDatabase {
  return {
    id: EMPTY_DB_ID,
    alias: 'Sem conexão',
    server: 'localhost',
    port: 3050,
    filePath: '',
    charset: 'UTF8',
    dialect: 3,
    pageSize: 4096,
    odsVersion: '',
    serverVersion: '',
    username: 'SYSDBA',
    connected: false,
    createdAt: new Date().toISOString().slice(0, 19).replace('T', ' '),
    sweepInterval: 20000,
    pageBuffers: 2048,
    oldestTransaction: 1,
    oldestActive: 1,
    nextTransaction: 2,
    domains: [],
    tables: [],
    views: [],
    procedures: [],
    triggers: [],
    generators: [],
    exceptions: [],
    functions: [],
    packages: [],
    roles: [],
    users: [],
    grants: [],
    diagramPositions: {},
  };
}

export function isPlaceholderDatabase(db: FirebirdDatabase): boolean {
  return db.id === EMPTY_DB_ID;
}

export function normalizeStoredFolders(input: unknown): DatabaseFolder[] {
  if (!Array.isArray(input)) return [];
  const validColors = new Set<DatabaseFolderColor>(['amber', 'blue', 'emerald', 'red', 'violet', 'slate']);
  const seen = new Set<string>();
  const cleaned: DatabaseFolder[] = [];
  for (const item of input) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Partial<DatabaseFolder>;
    if (typeof raw.id !== 'string' || !raw.id.trim()) continue;
    if (typeof raw.name !== 'string' || !raw.name.trim()) continue;
    if (seen.has(raw.id)) continue;
    seen.add(raw.id);
    cleaned.push({
      id: raw.id.trim(),
      name: raw.name.trim(),
      parentId:
        typeof raw.parentId === 'string' && raw.parentId.trim() && raw.parentId !== raw.id
          ? raw.parentId.trim()
          : undefined,
      color: raw.color && validColors.has(raw.color) ? raw.color : 'amber',
    });
  }
  const byId = new Map(cleaned.map((f) => [f.id, f]));
  // Break any dangling parentIds or cycles safely
  return cleaned.map((folder) => {
    let parentId = folder.parentId;
    if (parentId && !byId.has(parentId)) {
      parentId = undefined;
    } else if (parentId) {
      const visited = new Set<string>([folder.id]);
      let cur: string | undefined = parentId;
      while (cur) {
        if (visited.has(cur)) {
          parentId = undefined;
          break;
        }
        visited.add(cur);
        cur = byId.get(cur)?.parentId;
      }
    }
    return { ...folder, parentId };
  });
}

export function formatFolderBreadcrumb(folderId: string | undefined, folders: DatabaseFolder[]): string {
  if (!folderId) return '';
  const byId = new Map(folders.map((f) => [f.id, f]));
  const parts: string[] = [];
  const visited = new Set<string>();
  let cur: string | undefined = folderId;
  while (cur && !visited.has(cur)) {
    visited.add(cur);
    const f = byId.get(cur);
    if (!f) break;
    parts.unshift(f.name);
    cur = f.parentId;
  }
  return parts.join(' / ');
}

export function normalizeStoredDatabases(input: unknown): FirebirdDatabase[] {
  if (!Array.isArray(input)) return [createEmptyDatabaseProfile()];
  const legacySeedIds = new Set(['db-prod', 'db-homolog']);
  const profiles = input
    .filter((item): item is FirebirdDatabase => Boolean(item) && typeof item === 'object' && typeof item.id === 'string')
    .filter((item) => item.id !== EMPTY_DB_ID && !legacySeedIds.has(item.id))
    .map((item) =>
      clearDatabaseMetadata({
        ...createEmptyDatabaseProfile(),
        ...item,
        connected: false,
      })
    );
  return profiles.length > 0 ? profiles : [createEmptyDatabaseProfile()];
}

export function clearDatabaseMetadata(profile: FirebirdDatabase): FirebirdDatabase {
  return {
    ...profile,
    connected: false,
    serverVersion: '',
    odsVersion: '',
    domains: [],
    tables: [],
    views: [],
    procedures: [],
    triggers: [],
    generators: [],
    exceptions: [],
    functions: [],
    packages: [],
    roles: [],
    users: [],
    grants: [],
  };
}

export function mergeMetadataIntoDatabase(
  profile: FirebirdDatabase,
  metadata: DesktopMetadataSnapshot,
  info?: FirebirdConnectionInfo
): FirebirdDatabase {
  const previousTables = new Map(profile.tables.map((table) => [table.name, table]));
  const tables = sortByObjectName(
    metadata.tables.map((table) => ({
      ...table,
      indices: sortByObjectName(table.indices, (idx) => idx.name),
      rows: previousTables.get(table.name)?.rows || [],
    })),
    (table) => table.name
  );
  return {
    ...profile,
    serverVersion: info?.serverVersion || metadata.serverVersion || profile.serverVersion,
    odsVersion: info?.odsVersion || metadata.odsVersion || profile.odsVersion,
    pageSize: (info?.pageSize || metadata.pageSize || profile.pageSize) as FirebirdDatabase['pageSize'],
    connected: true,
    domains: sortByObjectName(metadata.domains, (d) => d.name),
    tables,
    views: sortByObjectName(metadata.views, (v) => v.name),
    procedures: sortByObjectName(metadata.procedures, (p) => p.name),
    triggers: sortByObjectName(metadata.triggers, (t) => t.name),
    generators: sortByObjectName(metadata.generators, (g) => g.name),
    exceptions: sortByObjectName(metadata.exceptions, (e) => e.name),
    functions: sortByObjectName(metadata.functions, (f) => f.name),
    packages: sortByObjectName(metadata.packages, (p) => p.name),
    roles: sortByObjectName(metadata.roles, (r) => r.name),
    users: sortByObjectName(metadata.users, (u) => u.username),
    grants: metadata.grants,
  };
}

export function quoteSqlIdentifier(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}
