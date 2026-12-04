import {
  DesktopMetadataSnapshot,
  FirebirdConnectionInfo,
} from './desktopFirebird';
import { FirebirdDatabase } from './types';

export const EMPTY_DB_ID = 'db-empty';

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
  const tables = metadata.tables.map((table) => ({
    ...table,
    rows: previousTables.get(table.name)?.rows || [],
  }));
  return {
    ...profile,
    serverVersion: info?.serverVersion || metadata.serverVersion || profile.serverVersion,
    odsVersion: info?.odsVersion || metadata.odsVersion || profile.odsVersion,
    pageSize: (info?.pageSize || metadata.pageSize || profile.pageSize) as FirebirdDatabase['pageSize'],
    connected: true,
    domains: metadata.domains,
    tables,
    views: metadata.views,
    procedures: metadata.procedures,
    triggers: metadata.triggers,
    generators: metadata.generators,
    exceptions: metadata.exceptions,
    functions: metadata.functions,
    packages: metadata.packages,
    roles: metadata.roles,
    users: metadata.users,
    grants: metadata.grants,
  };
}

export function quoteSqlIdentifier(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}
