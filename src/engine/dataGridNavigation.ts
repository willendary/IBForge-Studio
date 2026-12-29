import type { QueryResult } from './types';

export interface GridCoord {
  rowIdx: number;
  colIdx: number;
}

export interface GridNavigationInput {
  rowIdx: number;
  colIdx: number;
  rowCount: number;
  colCount: number;
  key: string;
  ctrlOrMeta?: boolean;
  shiftKey?: boolean;
  pageSize?: number;
}

export interface RectBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
  width?: number;
  height?: number;
}

export interface CellScrollAdjustmentInput {
  containerRect: RectBox;
  cellRect: RectBox;
  scrollLeft: number;
  scrollTop: number;
  stickyLeftWidth?: number;
  stickyTopHeight?: number;
  padding?: number;
}

export interface CellScrollAdjustmentResult {
  scrollLeft: number;
  scrollTop: number;
  changed: boolean;
}

export interface SqlResultViewPrefs {
  autoExpandOnSelect: boolean;
}

export const SQL_RESULT_VIEW_PREFS_KEY = 'ibforge_sql_result_view_prefs_v1';

const DEFAULT_PREFS: SqlResultViewPrefs = {
  autoExpandOnSelect: false,
};

/**
 * Pure keyboard cell navigation calculator for data grids (SQL Results, Table Data, Views).
 * Returns the next { rowIdx, colIdx } or null if the key is not a handled navigation key
 * or if the grid has no cells.
 */
export function computeNextGridPosition(input: GridNavigationInput): GridCoord | null {
  const {
    rowIdx,
    colIdx,
    rowCount,
    colCount,
    key,
    ctrlOrMeta = false,
    shiftKey = false,
    pageSize = 15,
  } = input;

  if (rowCount <= 0 || colCount <= 0) return null;

  const isNavKey =
    key === 'ArrowLeft' ||
    key === 'ArrowRight' ||
    key === 'ArrowUp' ||
    key === 'ArrowDown' ||
    key === 'Home' ||
    key === 'End' ||
    key === 'PageUp' ||
    key === 'PageDown' ||
    key === 'Tab';

  if (!isNavKey) return null;

  const clampRow = (r: number) => Math.max(0, Math.min(rowCount - 1, r));
  const clampCol = (c: number) => Math.max(0, Math.min(colCount - 1, c));

  // No cell selected yet: anchor smoothly on first movement.
  if (rowIdx < 0 || colIdx < 0) {
    if (key === 'End') {
      return {
        rowIdx: ctrlOrMeta ? rowCount - 1 : 0,
        colIdx: colCount - 1,
      };
    }
    if (key === 'ArrowRight' && colCount > 1) {
      return { rowIdx: 0, colIdx: 1 };
    }
    return { rowIdx: 0, colIdx: 0 };
  }

  const curRow = clampRow(rowIdx);
  const curCol = clampCol(colIdx);

  switch (key) {
    case 'ArrowLeft':
      return { rowIdx: curRow, colIdx: clampCol(curCol - 1) };
    case 'ArrowRight':
      return { rowIdx: curRow, colIdx: clampCol(curCol + 1) };
    case 'ArrowUp':
      return { rowIdx: clampRow(curRow - 1), colIdx: curCol };
    case 'ArrowDown':
      return { rowIdx: clampRow(curRow + 1), colIdx: curCol };
    case 'Home':
      return { rowIdx: ctrlOrMeta ? 0 : curRow, colIdx: 0 };
    case 'End':
      return { rowIdx: ctrlOrMeta ? rowCount - 1 : curRow, colIdx: colCount - 1 };
    case 'PageUp':
      return { rowIdx: clampRow(curRow - Math.max(1, pageSize)), colIdx: curCol };
    case 'PageDown':
      return { rowIdx: clampRow(curRow + Math.max(1, pageSize)), colIdx: curCol };
    case 'Tab': {
      if (shiftKey) {
        if (curCol > 0) return { rowIdx: curRow, colIdx: curCol - 1 };
        if (curRow > 0) return { rowIdx: curRow - 1, colIdx: colCount - 1 };
        return { rowIdx: 0, colIdx: 0 };
      }
      if (curCol < colCount - 1) return { rowIdx: curRow, colIdx: curCol + 1 };
      if (curRow < rowCount - 1) return { rowIdx: curRow + 1, colIdx: 0 };
      return { rowIdx: rowCount - 1, colIdx: colCount - 1 };
    }
    default:
      return null;
  }
}

/**
 * Pure bounding-box calculation to keep a selected table cell comfortably visible
 * inside a scrollable container while respecting sticky header/column regions.
 */
export function computeCellScrollAdjustment(
  input: CellScrollAdjustmentInput
): CellScrollAdjustmentResult {
  const {
    containerRect,
    cellRect,
    scrollLeft,
    scrollTop,
    stickyLeftWidth = 0,
    stickyTopHeight = 0,
    padding = 12,
  } = input;

  let nextScrollLeft = scrollLeft;
  let nextScrollTop = scrollTop;

  const visibleLeft = containerRect.left + Math.max(0, stickyLeftWidth) + padding;
  const visibleRight = containerRect.right - padding;
  const visibleTop = containerRect.top + Math.max(0, stickyTopHeight) + padding;
  const visibleBottom = containerRect.bottom - padding;

  const cellWidth = cellRect.width ?? Math.max(0, cellRect.right - cellRect.left);
  const availableWidth = Math.max(1, visibleRight - visibleLeft);

  if (cellWidth >= availableWidth) {
    // Cell wider than the visible viewport: align its left edge cleanly inside the view.
    const deltaLeft = cellRect.left - visibleLeft;
    if (Math.abs(deltaLeft) > 1) {
      nextScrollLeft = Math.max(0, scrollLeft + deltaLeft);
    }
  } else if (cellRect.left < visibleLeft) {
    nextScrollLeft = Math.max(0, scrollLeft - (visibleLeft - cellRect.left));
  } else if (cellRect.right > visibleRight) {
    nextScrollLeft = Math.max(0, scrollLeft + (cellRect.right - visibleRight));
  }

  const cellHeight = cellRect.height ?? Math.max(0, cellRect.bottom - cellRect.top);
  const availableHeight = Math.max(1, visibleBottom - visibleTop);

  if (cellHeight >= availableHeight) {
    const deltaTop = cellRect.top - visibleTop;
    if (Math.abs(deltaTop) > 1) {
      nextScrollTop = Math.max(0, scrollTop + deltaTop);
    }
  } else if (cellRect.top < visibleTop) {
    nextScrollTop = Math.max(0, scrollTop - (visibleTop - cellRect.top));
  } else if (cellRect.bottom > visibleBottom) {
    nextScrollTop = Math.max(0, scrollTop + (cellRect.bottom - visibleBottom));
  }

  const roundedLeft = Math.round(nextScrollLeft);
  const roundedTop = Math.round(nextScrollTop);
  const changed =
    Math.abs(roundedLeft - Math.round(scrollLeft)) >= 1 ||
    Math.abs(roundedTop - Math.round(scrollTop)) >= 1;

  return {
    scrollLeft: roundedLeft,
    scrollTop: roundedTop,
    changed,
  };
}

/**
 * DOM adapter that ensures `cellEl` is scrolled cleanly into view inside `container`.
 * Uses direct scrollLeft/scrollTop updates so rapid keyboard arrow holds never lag.
 */
export function scrollCellIntoContainerView(
  container: HTMLElement | null,
  cellEl: HTMLElement | null,
  opts?: {
    stickyLeftWidth?: number;
    stickyTopHeight?: number;
    padding?: number;
    snapToStartEdge?: boolean;
    snapToEndEdge?: boolean;
  }
): boolean {
  if (!container || !cellEl) return false;

  if (opts?.snapToStartEdge) {
    const prev = container.scrollLeft;
    container.scrollLeft = 0;
    if (prev !== 0) {
      // Still verify vertical visibility below
    }
  }

  const thead = container.querySelector('thead');
  const stickyTopHeight =
    opts?.stickyTopHeight !== undefined
      ? opts.stickyTopHeight
      : thead
        ? thead.getBoundingClientRect().height
        : 0;

  const adjustment = computeCellScrollAdjustment({
    containerRect: container.getBoundingClientRect(),
    cellRect: cellEl.getBoundingClientRect(),
    scrollLeft: container.scrollLeft,
    scrollTop: container.scrollTop,
    stickyLeftWidth: opts?.stickyLeftWidth ?? 0,
    stickyTopHeight,
    padding: opts?.padding ?? 12,
  });

  let updated = false;
  if (opts?.snapToStartEdge && container.scrollLeft > 0) {
    container.scrollLeft = 0;
    updated = true;
  } else if (opts?.snapToEndEdge) {
    const maxScrollLeft = Math.max(0, container.scrollWidth - container.clientWidth);
    if (adjustment.scrollLeft < maxScrollLeft && cellEl.getBoundingClientRect().right >= container.getBoundingClientRect().right - 24) {
      container.scrollLeft = maxScrollLeft;
      updated = true;
    } else if (adjustment.changed) {
      container.scrollLeft = adjustment.scrollLeft;
      updated = true;
    }
  } else if (adjustment.changed) {
    container.scrollLeft = adjustment.scrollLeft;
    updated = true;
  }

  if (Math.abs(adjustment.scrollTop - container.scrollTop) >= 1) {
    container.scrollTop = adjustment.scrollTop;
    updated = true;
  }

  return updated;
}

/**
 * Fallback keyboard horizontal/vertical scroll helper for read-only data containers
 * (e.g., View Data, Query Builder preview, or empty grids with wide column headers).
 */
export function handleSimpleGridScrollKeyDown(
  e: { key: string; preventDefault: () => void; target: EventTarget | null },
  container: HTMLElement | null,
  stepPx = 160
): boolean {
  if (!container) return false;
  const tag = (e.target as HTMLElement | null)?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return false;

  if (e.key === 'ArrowRight') {
    e.preventDefault();
    container.scrollLeft = Math.min(
      Math.max(0, container.scrollWidth - container.clientWidth),
      container.scrollLeft + stepPx
    );
    return true;
  }
  if (e.key === 'ArrowLeft') {
    e.preventDefault();
    container.scrollLeft = Math.max(0, container.scrollLeft - stepPx);
    return true;
  }
  if (e.key === 'Home') {
    e.preventDefault();
    container.scrollLeft = 0;
    return true;
  }
  if (e.key === 'End') {
    e.preventDefault();
    container.scrollLeft = Math.max(0, container.scrollWidth - container.clientWidth);
    return true;
  }
  return false;
}

/**
 * Determines whether a fresh SQL execution result should automatically switch the SQL Editor
 * into the clean IBExpert-style full-screen Results view.
 */
export function shouldAutoExpandSqlResult(
  result: QueryResult | null,
  autoExpandEnabled: boolean
): boolean {
  if (!autoExpandEnabled || !result || !result.success) return false;
  return result.statementType === 'SELECT' && result.columns.length > 0;
}

/**
 * Formats an executed SQL string into a clean, single-line summary for the full-screen results bar.
 */
export function formatCompactSqlPreview(sql: string, maxLen = 110): string {
  const cleaned = (sql || '')
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 'Consulta SQL';
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, Math.max(10, maxLen - 1)).trimEnd()}…`;
}

export function loadSqlResultViewPrefs(storage?: Pick<Storage, 'getItem'> | null): SqlResultViewPrefs {
  try {
    const store = storage !== undefined ? storage : typeof window !== 'undefined' ? window.localStorage : null;
    if (!store) return { ...DEFAULT_PREFS };
    const raw = store.getItem(SQL_RESULT_VIEW_PREFS_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(raw) as Partial<SqlResultViewPrefs>;
    return {
      autoExpandOnSelect: Boolean(parsed.autoExpandOnSelect),
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function saveSqlResultViewPrefs(
  prefs: SqlResultViewPrefs,
  storage?: Pick<Storage, 'setItem'> | null
): void {
  try {
    const store = storage !== undefined ? storage : typeof window !== 'undefined' ? window.localStorage : null;
    if (!store) return;
    store.setItem(
      SQL_RESULT_VIEW_PREFS_KEY,
      JSON.stringify({ autoExpandOnSelect: Boolean(prefs.autoExpandOnSelect) })
    );
  } catch {
    // Ignore quota or storage access errors
  }
}
