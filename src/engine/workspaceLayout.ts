export interface WorkspaceLayoutPrefs {
  explorerWidth: number;
  sqlEditorHeightPct: number;
  aiPanelWidth?: number;
  aiPanelOpen?: boolean;
}

export const LAYOUT_PREFS_STORAGE_KEY = 'ibforge_layout_prefs_v1';

export const DEFAULT_EXPLORER_WIDTH = 264;
export const MIN_EXPLORER_WIDTH = 190;
export const MAX_EXPLORER_WIDTH = 540;

export const DEFAULT_AI_PANEL_WIDTH = 400;
export const MIN_AI_PANEL_WIDTH = 310;
export const MAX_AI_PANEL_WIDTH = 680;

export const DEFAULT_SQL_EDITOR_HEIGHT_PCT = 44;
export const MIN_SQL_EDITOR_HEIGHT_PCT = 20;
export const MAX_SQL_EDITOR_HEIGHT_PCT = 78;

export function clampExplorerWidth(width: number): number {
  if (!Number.isFinite(width)) return DEFAULT_EXPLORER_WIDTH;
  return Math.round(Math.max(MIN_EXPLORER_WIDTH, Math.min(MAX_EXPLORER_WIDTH, width)));
}

export function clampAiPanelWidth(width: number): number {
  if (!Number.isFinite(width)) return DEFAULT_AI_PANEL_WIDTH;
  return Math.round(Math.max(MIN_AI_PANEL_WIDTH, Math.min(MAX_AI_PANEL_WIDTH, width)));
}

export function clampSqlEditorHeightPct(pct: number): number {
  if (!Number.isFinite(pct)) return DEFAULT_SQL_EDITOR_HEIGHT_PCT;
  return Math.round(Math.max(MIN_SQL_EDITOR_HEIGHT_PCT, Math.min(MAX_SQL_EDITOR_HEIGHT_PCT, pct)));
}

export function loadWorkspaceLayoutPrefs(): WorkspaceLayoutPrefs {
  try {
    const raw = localStorage.getItem(LAYOUT_PREFS_STORAGE_KEY);
    if (!raw) {
      return {
        explorerWidth: DEFAULT_EXPLORER_WIDTH,
        sqlEditorHeightPct: DEFAULT_SQL_EDITOR_HEIGHT_PCT,
        aiPanelWidth: DEFAULT_AI_PANEL_WIDTH,
        aiPanelOpen: false,
      };
    }
    const parsed = JSON.parse(raw) as Partial<WorkspaceLayoutPrefs>;
    return {
      explorerWidth: clampExplorerWidth(Number(parsed.explorerWidth ?? DEFAULT_EXPLORER_WIDTH)),
      sqlEditorHeightPct: clampSqlEditorHeightPct(
        Number(parsed.sqlEditorHeightPct ?? DEFAULT_SQL_EDITOR_HEIGHT_PCT)
      ),
      aiPanelWidth: clampAiPanelWidth(Number(parsed.aiPanelWidth ?? DEFAULT_AI_PANEL_WIDTH)),
      aiPanelOpen: Boolean(parsed.aiPanelOpen),
    };
  } catch {
    return {
      explorerWidth: DEFAULT_EXPLORER_WIDTH,
      sqlEditorHeightPct: DEFAULT_SQL_EDITOR_HEIGHT_PCT,
      aiPanelWidth: DEFAULT_AI_PANEL_WIDTH,
      aiPanelOpen: false,
    };
  }
}

export function saveWorkspaceLayoutPrefs(prefs: WorkspaceLayoutPrefs): void {
  try {
    localStorage.setItem(
      LAYOUT_PREFS_STORAGE_KEY,
      JSON.stringify({
        explorerWidth: clampExplorerWidth(prefs.explorerWidth),
        sqlEditorHeightPct: clampSqlEditorHeightPct(prefs.sqlEditorHeightPct),
        aiPanelWidth: clampAiPanelWidth(prefs.aiPanelWidth ?? DEFAULT_AI_PANEL_WIDTH),
        aiPanelOpen: Boolean(prefs.aiPanelOpen),
      })
    );
  } catch {
    // ignore storage errors
  }
}

export interface PinnableTab {
  id: string;
  pinned?: boolean;
}

/**
 * Reorders tabs via Drag & Drop while keeping pinned tabs grouped on the left.
 */
export function reorderTabs<T extends PinnableTab>(
  tabs: T[],
  draggedId: string,
  targetId: string
): T[] {
  if (draggedId === targetId) return tabs;
  const fromIdx = tabs.findIndex((t) => t.id === draggedId);
  const toIdx = tabs.findIndex((t) => t.id === targetId);
  if (fromIdx === -1 || toIdx === -1) return tabs;

  const next = [...tabs];
  const [moved] = next.splice(fromIdx, 1);
  next.splice(toIdx, 0, moved);

  // Keep pinned tabs strictly before unpinned tabs
  const pinned = next.filter((t) => t.pinned);
  const unpinned = next.filter((t) => !t.pinned);
  return [...pinned, ...unpinned];
}

export function toggleTabPinned<T extends PinnableTab>(tabs: T[], tabId: string): T[] {
  const updated = tabs.map((t) => (t.id === tabId ? { ...t, pinned: !t.pinned } : t));
  const pinned = updated.filter((t) => t.pinned);
  const unpinned = updated.filter((t) => !t.pinned);
  return [...pinned, ...unpinned];
}

export function getTabsToCloseOthers<T extends PinnableTab>(tabs: T[], keepTabId: string): T[] {
  return tabs.filter((t) => t.id !== keepTabId && !t.pinned);
}

export function getTabsToCloseRight<T extends PinnableTab>(tabs: T[], pivotTabId: string): T[] {
  const idx = tabs.findIndex((t) => t.id === pivotTabId);
  if (idx === -1) return [];
  return tabs.slice(idx + 1).filter((t) => !t.pinned);
}
