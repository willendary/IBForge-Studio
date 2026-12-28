import { QueryResult } from './types';
import { SqlFileEncoding } from './sqlFileEncoding';

export interface PersistedSqlSubTab {
  id: string;
  sql: string;
  filePath?: string;
  fileName?: string;
  encoding?: SqlFileEncoding;
}

export interface SqlSubTab extends PersistedSqlSubTab {
  executedSql?: string;
  result?: QueryResult | null;
  savedSql?: string;
  rawBase64?: string;
  dirty?: boolean;
}

let subTabSeq = 0;

export function generateSubTabId(): string {
  subTabSeq += 1;
  return `sub-${Date.now().toString(36)}-${subTabSeq}-${Math.random().toString(36).slice(2, 6)}`;
}

export function createSqlSubTab(
  sql = '',
  extra?: Partial<Omit<SqlSubTab, 'id' | 'sql'>>
): SqlSubTab {
  return {
    id: generateSubTabId(),
    sql,
    result: null,
    ...extra,
  };
}

export function ensureSqlSubTabs(
  fallbackSql: string,
  existing?: SqlSubTab[],
  activeId?: string,
  fallbackMeta?: Partial<Omit<SqlSubTab, 'id' | 'sql'>>
): { subTabs: SqlSubTab[]; activeSubTabId: string; active: SqlSubTab } {
  if (!Array.isArray(existing) || existing.length === 0) {
    const initial: SqlSubTab = {
      id: 'sub-1',
      sql: fallbackSql,
      result: fallbackMeta?.result ?? null,
      executedSql: fallbackMeta?.executedSql,
      filePath: fallbackMeta?.filePath,
      fileName: fallbackMeta?.fileName,
      encoding: fallbackMeta?.encoding,
      savedSql: fallbackMeta?.savedSql,
      rawBase64: fallbackMeta?.rawBase64,
      dirty: fallbackMeta?.dirty,
    };
    return { subTabs: [initial], activeSubTabId: initial.id, active: initial };
  }
  const active = existing.find((s) => s.id === activeId) || existing[0];
  return { subTabs: existing, activeSubTabId: active.id, active };
}

export function addSqlSubTab(
  subTabs: SqlSubTab[],
  initialSql = ''
): { subTabs: SqlSubTab[]; activeSubTabId: string; created: SqlSubTab } {
  const created = createSqlSubTab(initialSql);
  return {
    subTabs: [...subTabs, created],
    activeSubTabId: created.id,
    created,
  };
}

export function closeSqlSubTab(
  subTabs: SqlSubTab[],
  activeSubTabId: string,
  targetId: string
): { subTabs: SqlSubTab[]; activeSubTabId: string } {
  if (subTabs.length <= 1) {
    const fresh: SqlSubTab = {
      id: subTabs[0]?.id || 'sub-1',
      sql: '',
      result: null,
      dirty: false,
    };
    return { subTabs: [fresh], activeSubTabId: fresh.id };
  }

  const idx = subTabs.findIndex((s) => s.id === targetId);
  if (idx < 0) return { subTabs, activeSubTabId };

  const next = subTabs.filter((s) => s.id !== targetId);
  if (activeSubTabId !== targetId) {
    return { subTabs: next, activeSubTabId };
  }
  const fallbackIdx = Math.min(idx, next.length - 1);
  return { subTabs: next, activeSubTabId: next[fallbackIdx].id };
}

export function patchSqlSubTab(
  subTabs: SqlSubTab[],
  targetId: string,
  patch: Partial<SqlSubTab>
): SqlSubTab[] {
  return subTabs.map((s) => (s.id === targetId ? { ...s, ...patch } : s));
}

export function sanitizePersistedSubTabs(raw: unknown): PersistedSqlSubTab[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: PersistedSqlSubTab[] = [];
  for (let i = 0; i < raw.length && i < 20; i++) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    if (typeof o.id !== 'string' || !o.id.trim() || typeof o.sql !== 'string') continue;
    out.push({
      id: o.id,
      sql: o.sql,
      filePath: typeof o.filePath === 'string' ? o.filePath : undefined,
      fileName: typeof o.fileName === 'string' ? o.fileName : undefined,
      encoding: o.encoding === 'WIN1252' ? 'WIN1252' : o.encoding === 'UTF-8' ? 'UTF-8' : undefined,
    });
  }
  return out.length > 0 ? out : undefined;
}
