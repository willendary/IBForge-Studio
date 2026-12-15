import { DatabaseFolder, FirebirdDatabase } from './types';
import { clearDatabaseMetadata, createEmptyDatabaseProfile } from './databaseProfile';
import { mergeImportedConnections, MergeConnectionsOutcome } from './connectionsTransfer';

export type IbexpertCharset = FirebirdDatabase['charset'];
export type IbexpertPageSize = FirebirdDatabase['pageSize'];

export interface IbexpertRegistration {
  sourceId: string;
  alias: string;
  server: string;
  port: number;
  filePath: string;
  charset: IbexpertCharset;
  dialect: 1 | 3;
  pageSize: IbexpertPageSize;
  username: string;
  role?: string;
}

export interface IbexpertScanResult {
  ok: boolean;
  available: boolean;
  supported: boolean;
  configPath?: string | null;
  reason?: string;
  error?: string;
  databases: IbexpertRegistration[];
}

export interface IbexpertCredentialItem {
  sourceId: string;
  dbId: string;
}

export interface IbexpertAutoImportState {
  ok: boolean;
  done?: boolean;
  stateVersion?: number;
  completedAt?: string;
  sourcePath?: string;
  importedCount?: number;
  error?: string;
}

export interface DesktopIbexpertBridge {
  scan: () => Promise<IbexpertScanResult>;
  saveCredentials: (
    items: IbexpertCredentialItem[]
  ) => Promise<{ ok: boolean; saved?: number; failed?: number; error?: string }>;
  getAutoImportState: () => Promise<IbexpertAutoImportState>;
  setAutoImportState: (state: {
    done: boolean;
    sourcePath?: string;
    importedCount?: number;
  }) => Promise<{ ok: boolean; error?: string }>;
}

export interface IbexpertImportOutcome extends MergeConnectionsOutcome {
  folderId?: string;
  credentialItems: IbexpertCredentialItem[];
}

export const IBEXPERT_FOLDER_NAME = 'IBExpert';
export const IBEXPERT_FOLDER_ID = 'fld-ibexpert';

const VALID_CHARSETS = new Set<IbexpertCharset>(['UTF8', 'WIN1252', 'ISO8859_1', 'NONE']);
const VALID_PAGE_SIZES = new Set<IbexpertPageSize>([4096, 8192, 16384, 32768]);

function sanitizeIdPart(value: string): string {
  const clean = String(value || '')
    .trim()
    .replace(/[^A-Za-z0-9_-]/g, '-')
    .slice(0, 48);
  return clean || '0';
}

function basenameFromPath(filePath: string): string {
  const parts = filePath.split(/[\\/]/).filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : '';
}

function normalizeEntry(entry: IbexpertRegistration): IbexpertRegistration | null {
  const filePath = String(entry?.filePath || '').trim();
  if (!filePath) return null;

  const parsedPort = Number(entry.port);
  const port =
    Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535 ? parsedPort : 3050;
  const charset = VALID_CHARSETS.has(entry.charset) ? entry.charset : 'UTF8';
  const pageSizeNum = Number(entry.pageSize) as IbexpertPageSize;
  const pageSize = VALID_PAGE_SIZES.has(pageSizeNum) ? pageSizeNum : 8192;
  const alias =
    String(entry.alias || '').trim() || basenameFromPath(filePath) || 'Banco IBExpert';
  const username = (String(entry.username || '').trim() || 'SYSDBA').toUpperCase();
  const role = String(entry.role || '').trim() || undefined;

  return {
    sourceId: String(entry.sourceId || '').trim() || '0',
    alias,
    server: String(entry.server || '').trim() || 'localhost',
    port,
    filePath,
    charset,
    dialect: entry.dialect === 1 ? 1 : 3,
    pageSize,
    username,
    role,
  };
}

export function mapIbexpertRegistrationsToDatabases(
  registrations: IbexpertRegistration[],
  folderId?: string
): FirebirdDatabase[] {
  const createdAt = new Date().toISOString().slice(0, 19).replace('T', ' ');
  const usedIds = new Set<string>();
  const result: FirebirdDatabase[] = [];

  registrations.forEach((rawEntry, index) => {
    const entry = normalizeEntry(rawEntry);
    if (!entry) return;

    let id = `db-ibexpert-${sanitizeIdPart(entry.sourceId)}`;
    if (usedIds.has(id)) id = `${id}-${index}`;
    usedIds.add(id);

    result.push(
      clearDatabaseMetadata({
        ...createEmptyDatabaseProfile(),
        id,
        alias: entry.alias,
        folderId,
        server: entry.server,
        port: entry.port,
        filePath: entry.filePath,
        charset: entry.charset,
        dialect: entry.dialect,
        pageSize: entry.pageSize,
        username: entry.username,
        role: entry.role,
        createdAt,
      })
    );
  });

  return result;
}

function connectionSignature(db: FirebirdDatabase): string {
  return `${(db.alias || '').trim().toLowerCase()}|${(db.server || '').trim().toLowerCase()}:${
    Number(db.port) || 3050
  }|${(db.filePath || '').trim().toLowerCase()}`;
}

/**
 * Imports IBExpert registrations into the current workspace, grouping new
 * connections under the "IBExpert" folder. Duplicate endpoints/aliases are
 * skipped by the shared merge logic. Credentials are not handled here: the
 * returned credentialItems map each added connection to its IBExpert sourceId
 * so the Electron main process can persist passwords via safeStorage.
 */
export function mergeIbexpertConnections(
  existingDbs: FirebirdDatabase[],
  existingFolders: DatabaseFolder[],
  registrations: IbexpertRegistration[]
): IbexpertImportOutcome {
  const existingFolder = existingFolders.find(
    (f) => f.name.trim().toLowerCase() === IBEXPERT_FOLDER_NAME.toLowerCase()
  );
  let folderId = existingFolder?.id;
  let newFolder: DatabaseFolder | undefined;
  if (!folderId) {
    const takenIds = new Set(existingFolders.map((f) => f.id));
    let candidateId = IBEXPERT_FOLDER_ID;
    if (takenIds.has(candidateId)) candidateId = `${IBEXPERT_FOLDER_ID}-${Date.now().toString(36)}`;
    newFolder = { id: candidateId, name: IBEXPERT_FOLDER_NAME, color: 'blue' };
    folderId = newFolder.id;
  }

  const normalizedEntries = registrations
    .map((entry) => normalizeEntry(entry))
    .filter((entry): entry is IbexpertRegistration => Boolean(entry));
  const importedDbs = mapIbexpertRegistrationsToDatabases(normalizedEntries, folderId);

  const merged = mergeImportedConnections(
    existingDbs,
    existingFolders,
    importedDbs,
    existingFolder ? [existingFolder] : newFolder ? [newFolder] : []
  );

  const sourceById = new Map<string, string>();
  const sourceBySignature = new Map<string, string>();
  importedDbs.forEach((db, index) => {
    const sourceId = normalizedEntries[index]?.sourceId || '';
    sourceById.set(db.id, sourceId);
    sourceBySignature.set(connectionSignature(db), sourceId);
  });

  const credentialItems: IbexpertCredentialItem[] = [];
  for (const added of merged.addedDatabases) {
    const sourceId = sourceById.get(added.id) || sourceBySignature.get(connectionSignature(added));
    if (sourceId) credentialItems.push({ sourceId, dbId: added.id });
  }

  const finalFolderId =
    merged.folders.find((f) => f.id === folderId)?.id ||
    merged.folders.find((f) => f.name.trim().toLowerCase() === IBEXPERT_FOLDER_NAME.toLowerCase())
      ?.id ||
    folderId;

  return {
    ...merged,
    folderId: finalFolderId,
    credentialItems,
  };
}

export function getIbexpertBridge(): DesktopIbexpertBridge | null {
  if (typeof window === 'undefined') return null;
  return window.ibforgeDesktop?.ibexpert ?? null;
}
