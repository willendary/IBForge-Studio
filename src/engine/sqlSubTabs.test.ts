import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  addSqlSubTab,
  closeSqlSubTab,
  ensureSqlSubTabs,
  patchSqlSubTab,
} from './sqlSubTabs';
import { sanitizePersistedTab } from './workspaceSession';

describe('sqlSubTabs — IBExpert-style numbered SQL sub-tabs', () => {
  it('initializes at least 1 sub-tab from fallback SQL', () => {
    const res = ensureSqlSubTabs('SELECT 1 FROM RDB$DATABASE;');
    assert.equal(res.subTabs.length, 1);
    assert.equal(res.active.sql, 'SELECT 1 FROM RDB$DATABASE;');
    assert.equal(res.activeSubTabId, res.subTabs[0].id);
  });

  it('adds independent numbered sub-tabs and preserves each buffer on patch', () => {
    const init = ensureSqlSubTabs('SELECT * FROM CLIENTES;');
    const added2 = addSqlSubTab(init.subTabs, '');
    const patched2 = patchSqlSubTab(added2.subTabs, added2.activeSubTabId, {
      sql: 'SELECT * FROM PEDIDOS;',
      dirty: true,
    });
    const added3 = addSqlSubTab(patched2, 'SELECT * FROM ITENS;');

    assert.equal(added3.subTabs.length, 3);
    assert.equal(added3.subTabs[0].sql, 'SELECT * FROM CLIENTES;');
    assert.equal(added3.subTabs[1].sql, 'SELECT * FROM PEDIDOS;');
    assert.equal(added3.subTabs[1].dirty, true);
    assert.equal(added3.subTabs[2].sql, 'SELECT * FROM ITENS;');
  });

  it('closes sub-tabs sensibly and keeps at least one empty sub-tab', () => {
    const init = ensureSqlSubTabs('SQL 1');
    const with2 = addSqlSubTab(init.subTabs, 'SQL 2');
    const with3 = addSqlSubTab(with2.subTabs, 'SQL 3');

    // Close active (3) -> moves to 2
    const afterClose3 = closeSqlSubTab(with3.subTabs, with3.activeSubTabId, with3.subTabs[2].id);
    assert.equal(afterClose3.subTabs.length, 2);
    assert.equal(afterClose3.activeSubTabId, with3.subTabs[1].id);

    // Close inactive (1) -> stays on 2
    const afterClose1 = closeSqlSubTab(afterClose3.subTabs, afterClose3.activeSubTabId, afterClose3.subTabs[0].id);
    assert.equal(afterClose1.subTabs.length, 1);
    assert.equal(afterClose1.subTabs[0].sql, 'SQL 2');

    // Close last remaining -> resets to 1 clean empty sub-tab
    const afterCloseLast = closeSqlSubTab(afterClose1.subTabs, afterClose1.activeSubTabId, afterClose1.subTabs[0].id);
    assert.equal(afterCloseLast.subTabs.length, 1);
    assert.equal(afterCloseLast.subTabs[0].sql, '');
    assert.equal(afterCloseLast.subTabs[0].dirty, false);
  });

  it('persists and sanitizes subTabs and activeSubTabId in workspaceSession', () => {
    const sanitized = sanitizePersistedTab({
      id: 'tab-sql-1',
      kind: 'SQL',
      title: 'SQL Editor',
      dbId: 'db1',
      sql: 'SELECT 1;',
      subTabs: [
        { id: 's1', sql: 'SELECT 1;' },
        { id: 's2', sql: 'SELECT 2;', encoding: 'WIN1252' },
      ],
      activeSubTabId: 's2',
    });
    assert.ok(sanitized && sanitized.kind === 'SQL');
    assert.equal(sanitized.subTabs?.length, 2);
    assert.equal(sanitized.activeSubTabId, 's2');
    assert.equal(sanitized.subTabs?.[1].encoding, 'WIN1252');
  });
});
