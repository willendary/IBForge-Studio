import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialDatabases } from './seedData';
import {
  LEGACY_SQL_TABS_STORAGE_KEY,
  loadWorkspaceSessionStore,
  mergeRestoredDatabaseTabs,
  PersistedWorkspaceTab,
  saveWorkspaceSessionStore,
  updateSessionStoreFromWorkspace,
  WORKSPACE_SESSION_STORAGE_KEY,
} from './workspaceSession';

function makeMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
  };
}

test('workspaceSession saves all tab kinds per database without wiping disconnected DB sessions (IBExpert-style)', () => {
  const storage = makeMemoryStorage();
  const initialStore = loadWorkspaceSessionStore(storage);

  const dbATabs: PersistedWorkspaceTab[] = [
    { id: 'sql-a1', kind: 'SQL', title: 'SQL 1', dbId: 'db-a', sql: 'SELECT * FROM CLIENTES;', pinned: true },
    { id: 'tbl-a1', kind: 'TABLE', title: 'CLIENTES', dbId: 'db-a', tableName: 'CLIENTES' },
    { id: 'obj-a1', kind: 'OBJECT', title: 'SP_RESUMO', dbId: 'db-a', category: 'PROCEDURE', objectName: 'SP_RESUMO' },
    { id: 'dba-a1', kind: 'DBA_SUITE', title: 'Saúde', dbId: 'db-a', initialSubTab: 'HEALTH' },
  ];

  // Save session while DB A is connected
  const afterA = updateSessionStoreFromWorkspace(initialStore, dbATabs, 'obj-a1', ['db-a']);
  saveWorkspaceSessionStore(afterA, storage);

  // Now simulate reopening app, connecting ONLY to DB B (DB A is still disconnected)
  const reloaded = loadWorkspaceSessionStore(storage);
  assert.equal(reloaded.perDbSessions['db-a'].tabs.length, 4);
  assert.equal(reloaded.perDbSessions['db-a'].activeTabId, 'obj-a1');

  const dbBTabs: PersistedWorkspaceTab[] = [
    { id: 'sql-b1', kind: 'SQL', title: 'SQL B', dbId: 'db-b', sql: 'SELECT 1 FROM RDB$DATABASE;' },
  ];
  const afterB = updateSessionStoreFromWorkspace(reloaded, dbBTabs, 'sql-b1', ['db-b']);
  saveWorkspaceSessionStore(afterB, storage);

  // DB A's saved session MUST remain intact!
  const finalReloaded = loadWorkspaceSessionStore(storage);
  assert.equal(finalReloaded.perDbSessions['db-a'].tabs.length, 4);
  assert.equal(finalReloaded.perDbSessions['db-a'].tabs[0].kind, 'SQL');
  assert.equal(finalReloaded.perDbSessions['db-a'].tabs[1].kind, 'TABLE');
  assert.equal(finalReloaded.perDbSessions['db-a'].tabs[2].kind, 'OBJECT');
  assert.equal(finalReloaded.perDbSessions['db-b'].tabs.length, 1);
  assert.ok(storage.getItem(WORKSPACE_SESSION_STORAGE_KEY));
});

test('mergeRestoredDatabaseTabs validates live metadata, replaces untouched starter tab, and deduplicates on reconnect', () => {
  const [prod] = createInitialDatabases();
  const starterSql = 'SELECT 1 FROM RDB$DATABASE;';
  const starterTabs: PersistedWorkspaceTab[] = [
    { id: 'tab-sql-1', kind: 'SQL', title: 'SQL Editor', dbId: prod.id, sql: starterSql },
  ];

  const validTable = prod.tables[0].name;
  const validProc = prod.procedures[0]?.name;

  const savedTabs: PersistedWorkspaceTab[] = [
    { id: 'sql-1', kind: 'SQL', title: 'Relatório', dbId: prod.id, sql: 'SELECT * FROM CLIENTES;' },
    { id: 'tbl-1', kind: 'TABLE', title: validTable, dbId: prod.id, tableName: validTable },
    { id: 'tbl-gone', kind: 'TABLE', title: 'TABELA_EXCLUIDA', dbId: prod.id, tableName: 'TABELA_EXCLUIDA' },
    ...(validProc
      ? [
          {
            id: 'proc-1',
            kind: 'OBJECT' as const,
            title: validProc,
            dbId: prod.id,
            category: 'PROCEDURE' as const,
            objectName: validProc,
          },
        ]
      : []),
  ];

  const merged = mergeRestoredDatabaseTabs(
    starterTabs,
    'tab-sql-1',
    prod,
    { tabs: savedTabs, activeTabId: 'tbl-1', savedAt: new Date().toISOString() },
    starterSql
  );

  // Starter tab replaced, dropped table skipped, valid tabs restored, activeTabId focused
  assert.equal(merged.tabs.some((t) => t.id === 'tab-sql-1'), false);
  assert.equal(merged.tabs.some((t) => t.id === 'tbl-gone'), false);
  assert.equal(merged.tabs.some((t) => t.id === 'sql-1'), true);
  assert.equal(merged.tabs.some((t) => t.id === 'tbl-1'), true);
  assert.equal(merged.activeTabId, 'tbl-1');
  assert.equal(merged.restoredCount, validProc ? 3 : 2);

  // Second merge (e.g. reconnect after network drop) must NOT duplicate already-open tabs
  const second = mergeRestoredDatabaseTabs(
    merged.tabs,
    merged.activeTabId,
    prod,
    { tabs: savedTabs, activeTabId: 'tbl-1', savedAt: new Date().toISOString() },
    starterSql
  );
  assert.equal(second.restoredCount, 0);
  assert.equal(second.tabs.length, merged.tabs.length);
});

test('loadWorkspaceSessionStore migrates legacy ibforge_open_sql_tabs_v1 cleanly', () => {
  const storage = makeMemoryStorage();
  storage.setItem(
    LEGACY_SQL_TABS_STORAGE_KEY,
    JSON.stringify({
      tabs: [{ id: 'legacy-1', title: 'Consulta Antiga', dbId: 'db-old', sql: 'SELECT 42 FROM RDB$DATABASE;' }],
      activeTabId: 'legacy-1',
    })
  );

  const migrated = loadWorkspaceSessionStore(storage);
  assert.equal(migrated.openTabs.length, 1);
  assert.equal(migrated.openTabs[0].kind, 'SQL');
  assert.equal(migrated.perDbSessions['db-old']?.tabs.length, 1);
  assert.equal(migrated.activeTabId, 'legacy-1');
});
