import { SqlHistoryItem } from './types';

export interface SavedQueryItem {
  id: string;
  title: string;
  folder: string;
  sql: string;
  databaseAlias?: string;
  createdAt: string;
  updatedAt: string;
}

export const SAVED_QUERIES_STORAGE_KEY = 'ibforge_saved_queries_v1';
export const DEFAULT_QUERY_FOLDER = 'Geral';

export function normalizeSavedQueries(input: unknown): SavedQueryItem[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: SavedQueryItem[] = [];
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Partial<SavedQueryItem>;
    const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : '';
    const title = typeof item.title === 'string' ? item.title.trim() : '';
    const sql = typeof item.sql === 'string' ? item.sql : '';
    if (!id || !title || !sql.trim() || seen.has(id)) continue;
    seen.add(id);
    const now = new Date().toISOString();
    out.push({
      id,
      title,
      folder:
        typeof item.folder === 'string' && item.folder.trim()
          ? item.folder.trim()
          : DEFAULT_QUERY_FOLDER,
      sql,
      databaseAlias:
        typeof item.databaseAlias === 'string' && item.databaseAlias.trim()
          ? item.databaseAlias.trim()
          : undefined,
      createdAt: typeof item.createdAt === 'string' ? item.createdAt : now,
      updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : now,
    });
  }
  return out;
}

export function loadSavedQueries(): SavedQueryItem[] {
  try {
    const raw = localStorage.getItem(SAVED_QUERIES_STORAGE_KEY);
    if (!raw) return [];
    return normalizeSavedQueries(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function persistSavedQueries(items: SavedQueryItem[]): void {
  try {
    localStorage.setItem(SAVED_QUERIES_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // ignore quota errors
  }
}

export function filterSavedQueries(
  items: SavedQueryItem[],
  search: string,
  folder?: string
): SavedQueryItem[] {
  const q = search.trim().toLowerCase();
  const targetFolder = folder?.trim().toLowerCase();
  return items.filter((item) => {
    if (targetFolder && targetFolder !== '__all__' && item.folder.toLowerCase() !== targetFolder) {
      return false;
    }
    if (!q) return true;
    return (
      item.title.toLowerCase().includes(q) ||
      item.folder.toLowerCase().includes(q) ||
      item.sql.toLowerCase().includes(q) ||
      (item.databaseAlias || '').toLowerCase().includes(q)
    );
  });
}

export function groupSavedQueriesByFolder(
  items: SavedQueryItem[]
): { folder: string; items: SavedQueryItem[] }[] {
  const map = new Map<string, SavedQueryItem[]>();
  for (const item of items) {
    const folder = item.folder || DEFAULT_QUERY_FOLDER;
    const bucket = map.get(folder);
    if (bucket) bucket.push(item);
    else map.set(folder, [item]);
  }
  return Array.from(map.entries())
    .sort(([a], [b]) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
    .map(([folder, bucket]) => ({
      folder,
      items: bucket.sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' })),
    }));
}

export function createSavedQuery(params: {
  title: string;
  folder?: string;
  sql: string;
  databaseAlias?: string;
}): SavedQueryItem {
  const now = new Date().toISOString();
  return {
    id: `sq-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title: params.title.trim() || 'Consulta Favorita',
    folder: params.folder?.trim() || DEFAULT_QUERY_FOLDER,
    sql: params.sql,
    databaseAlias: params.databaseAlias?.trim() || undefined,
    createdAt: now,
    updatedAt: now,
  };
}

export interface SqlHistoryFilter {
  query?: string;
  search?: string;
  databaseAlias?: string;
  status?: 'ALL' | 'SUCCESS' | 'ERROR';
}

export function filterSqlHistory(
  history: SqlHistoryItem[],
  filter: SqlHistoryFilter
): SqlHistoryItem[] {
  const q = (filter.query ?? filter.search ?? '').trim().toLowerCase();
  const dbAlias = (filter.databaseAlias || '').trim();
  const status = filter.status || 'ALL';

  return history.filter((item) => {
    if (
      dbAlias &&
      dbAlias !== '__ALL__' &&
      dbAlias !== 'ALL' &&
      item.databaseAlias !== dbAlias
    ) {
      return false;
    }
    if (status === 'SUCCESS' && !item.success) return false;
    if (status === 'ERROR' && item.success) return false;
    if (!q) return true;
    return (
      item.sql.toLowerCase().includes(q) ||
      item.databaseAlias.toLowerCase().includes(q) ||
      (item.error || '').toLowerCase().includes(q) ||
      item.executedAt.toLowerCase().includes(q)
    );
  });
}
