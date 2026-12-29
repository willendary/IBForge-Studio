import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeCellScrollAdjustment,
  computeNextGridPosition,
  formatCompactSqlPreview,
  loadSqlResultViewPrefs,
  saveSqlResultViewPrefs,
  shouldAutoExpandSqlResult,
} from './dataGridNavigation';
import type { QueryResult } from './types';

test('computeNextGridPosition handles Arrow keys with boundary clamping', () => {
  assert.deepEqual(
    computeNextGridPosition({ rowIdx: 1, colIdx: 2, rowCount: 5, colCount: 6, key: 'ArrowRight' }),
    { rowIdx: 1, colIdx: 3 }
  );
  assert.deepEqual(
    computeNextGridPosition({ rowIdx: 1, colIdx: 5, rowCount: 5, colCount: 6, key: 'ArrowRight' }),
    { rowIdx: 1, colIdx: 5 }
  );
  assert.deepEqual(
    computeNextGridPosition({ rowIdx: 1, colIdx: 0, rowCount: 5, colCount: 6, key: 'ArrowLeft' }),
    { rowIdx: 1, colIdx: 0 }
  );
  assert.deepEqual(
    computeNextGridPosition({ rowIdx: 0, colIdx: 2, rowCount: 5, colCount: 6, key: 'ArrowUp' }),
    { rowIdx: 0, colIdx: 2 }
  );
  assert.deepEqual(
    computeNextGridPosition({ rowIdx: 4, colIdx: 2, rowCount: 5, colCount: 6, key: 'ArrowDown' }),
    { rowIdx: 4, colIdx: 2 }
  );
});

test('computeNextGridPosition anchors smoothly when no cell is selected yet', () => {
  assert.deepEqual(
    computeNextGridPosition({ rowIdx: -1, colIdx: -1, rowCount: 5, colCount: 6, key: 'ArrowRight' }),
    { rowIdx: 0, colIdx: 1 }
  );
  assert.deepEqual(
    computeNextGridPosition({ rowIdx: -1, colIdx: -1, rowCount: 5, colCount: 1, key: 'ArrowRight' }),
    { rowIdx: 0, colIdx: 0 }
  );
  assert.deepEqual(
    computeNextGridPosition({ rowIdx: -1, colIdx: -1, rowCount: 5, colCount: 6, key: 'ArrowDown' }),
    { rowIdx: 0, colIdx: 0 }
  );
  assert.deepEqual(
    computeNextGridPosition({ rowIdx: -1, colIdx: -1, rowCount: 5, colCount: 6, key: 'End' }),
    { rowIdx: 0, colIdx: 5 }
  );
});

test('computeNextGridPosition supports Home, End, Ctrl+Home/End, PageUp/PageDown and Tab wrapping', () => {
  assert.deepEqual(
    computeNextGridPosition({ rowIdx: 2, colIdx: 4, rowCount: 20, colCount: 8, key: 'Home' }),
    { rowIdx: 2, colIdx: 0 }
  );
  assert.deepEqual(
    computeNextGridPosition({ rowIdx: 2, colIdx: 4, rowCount: 20, colCount: 8, key: 'Home', ctrlOrMeta: true }),
    { rowIdx: 0, colIdx: 0 }
  );
  assert.deepEqual(
    computeNextGridPosition({ rowIdx: 2, colIdx: 1, rowCount: 20, colCount: 8, key: 'End', ctrlOrMeta: true }),
    { rowIdx: 19, colIdx: 7 }
  );
  assert.deepEqual(
    computeNextGridPosition({ rowIdx: 2, colIdx: 1, rowCount: 20, colCount: 8, key: 'PageDown', pageSize: 10 }),
    { rowIdx: 12, colIdx: 1 }
  );
  assert.deepEqual(
    computeNextGridPosition({ rowIdx: 0, colIdx: 7, rowCount: 5, colCount: 8, key: 'Tab' }),
    { rowIdx: 1, colIdx: 0 }
  );
  assert.deepEqual(
    computeNextGridPosition({ rowIdx: 1, colIdx: 0, rowCount: 5, colCount: 8, key: 'Tab', shiftKey: true }),
    { rowIdx: 0, colIdx: 7 }
  );
  assert.equal(
    computeNextGridPosition({ rowIdx: 0, colIdx: 0, rowCount: 0, colCount: 8, key: 'ArrowRight' }),
    null
  );
  assert.equal(
    computeNextGridPosition({ rowIdx: 0, colIdx: 0, rowCount: 5, colCount: 8, key: 'a' }),
    null
  );
});

test('computeCellScrollAdjustment scrolls right when cell overflows container right edge', () => {
  const adj = computeCellScrollAdjustment({
    containerRect: { left: 100, right: 600, top: 100, bottom: 400 },
    cellRect: { left: 560, right: 720, top: 160, bottom: 190 },
    scrollLeft: 0,
    scrollTop: 0,
    stickyTopHeight: 36,
    padding: 12,
  });
  assert.equal(adj.changed, true);
  // visibleRight = 588; cellRect.right = 720 -> delta = +132
  assert.equal(adj.scrollLeft, 132);
  assert.equal(adj.scrollTop, 0);
});

test('computeCellScrollAdjustment scrolls left respecting sticky left column width', () => {
  const adj = computeCellScrollAdjustment({
    containerRect: { left: 100, right: 600, top: 100, bottom: 400 },
    cellRect: { left: 110, right: 210, top: 160, bottom: 190 },
    scrollLeft: 250,
    scrollTop: 0,
    stickyLeftWidth: 48,
    stickyTopHeight: 36,
    padding: 12,
  });
  assert.equal(adj.changed, true);
  // visibleLeft = 100 + 48 + 12 = 160; cellRect.left = 110 -> delta = -50 -> 200
  assert.equal(adj.scrollLeft, 200);
});

test('computeCellScrollAdjustment scrolls vertically past sticky thead and no-ops when visible', () => {
  const hiddenUnderHeader = computeCellScrollAdjustment({
    containerRect: { left: 0, right: 800, top: 100, bottom: 500 },
    cellRect: { left: 100, right: 220, top: 115, bottom: 145 },
    scrollLeft: 0,
    scrollTop: 90,
    stickyTopHeight: 40,
    padding: 8,
  });
  assert.equal(hiddenUnderHeader.changed, true);
  // visibleTop = 148; cellRect.top = 115 -> delta = -33 -> 57
  assert.equal(hiddenUnderHeader.scrollTop, 57);

  const alreadyVisible = computeCellScrollAdjustment({
    containerRect: { left: 0, right: 800, top: 100, bottom: 500 },
    cellRect: { left: 100, right: 220, top: 200, bottom: 230 },
    scrollLeft: 40,
    scrollTop: 20,
    stickyTopHeight: 40,
    padding: 8,
  });
  assert.equal(alreadyVisible.changed, false);
  assert.equal(alreadyVisible.scrollLeft, 40);
  assert.equal(alreadyVisible.scrollTop, 20);
});

test('shouldAutoExpandSqlResult only expands on successful SELECT with columns when enabled', () => {
  const selectRes: QueryResult = {
    success: true,
    statementType: 'SELECT',
    columns: [{ name: 'ID', dataType: 'INTEGER' }],
    rows: [{ ID: 1 }],
    rowsAffected: 1,
    durationMs: 2,
    prepareMs: 1,
    perfStats: [],
    message: 'OK',
  };
  const updateRes: QueryResult = { ...selectRes, statementType: 'UPDATE', columns: [], rows: [] };
  const errRes: QueryResult = { ...selectRes, success: false };

  assert.equal(shouldAutoExpandSqlResult(selectRes, true), true);
  assert.equal(shouldAutoExpandSqlResult(selectRes, false), false);
  assert.equal(shouldAutoExpandSqlResult(updateRes, true), false);
  assert.equal(shouldAutoExpandSqlResult(errRes, true), false);
  assert.equal(shouldAutoExpandSqlResult(null, true), false);
});

test('formatCompactSqlPreview strips comments/newlines and truncates neatly', () => {
  const sql = `-- busca clientes\nSELECT  ID,\n  NOME\nFROM CLIENTES /* ativos */ WHERE ATIVO = 'S';`;
  assert.equal(formatCompactSqlPreview(sql, 100), "SELECT ID, NOME FROM CLIENTES WHERE ATIVO = 'S';");
  assert.equal(formatCompactSqlPreview(sql, 20), 'SELECT ID, NOME FRO…');
});

test('loadSqlResultViewPrefs and saveSqlResultViewPrefs round-trip cleanly', () => {
  const mem = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => {
      mem.set(k, v);
    },
  };
  assert.deepEqual(loadSqlResultViewPrefs(mockStorage), { autoExpandOnSelect: false });
  saveSqlResultViewPrefs({ autoExpandOnSelect: true }, mockStorage);
  assert.deepEqual(loadSqlResultViewPrefs(mockStorage), { autoExpandOnSelect: true });
});
