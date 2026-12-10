import test from 'node:test';
import assert from 'node:assert/strict';
import {
  base64ToBytes,
  bytesToBase64,
  decodeSqlBytes,
  encodeSqlText,
  extractFileNameFromPath,
} from './sqlFileEncoding';
import {
  exportConnectionsToJson,
  mergeImportedConnections,
  parseConnectionsImportJson,
} from './connectionsTransfer';
import {
  createSavedQuery,
  DEFAULT_QUERY_FOLDER,
  filterSavedQueries,
  filterSqlHistory,
  groupSavedQueriesByFolder,
  normalizeSavedQueries,
} from './savedQueries';
import {
  clampExplorerWidth,
  clampSqlEditorHeightPct,
  getTabsToCloseOthers,
  getTabsToCloseRight,
  MAX_EXPLORER_WIDTH,
  MIN_EXPLORER_WIDTH,
  reorderTabs,
  toggleTabPinned,
} from './workspaceLayout';
import { createEmptyDatabaseProfile } from './databaseProfile';
import { DatabaseFolder, FirebirdDatabase, SqlHistoryItem } from './types';

test('sqlFileEncoding: decodes UTF-8, strips BOM, and falls back to WIN1252 for ANSI accents/euro', () => {
  const utf8Sample = "SELECT 'Ação São Paulo — R$ 100,00' FROM RDB$DATABASE;";
  const utf8Bytes = encodeSqlText(utf8Sample, 'UTF-8');
  const decodedUtf8 = decodeSqlBytes(utf8Bytes, 'AUTO');
  assert.equal(decodedUtf8.encoding, 'UTF-8');
  assert.equal(decodedUtf8.text, utf8Sample);

  const withBom = new Uint8Array([0xef, 0xbb, 0xbf, ...utf8Bytes]);
  const decodedBom = decodeSqlBytes(withBom, 'AUTO');
  assert.equal(decodedBom.encoding, 'UTF-8');
  assert.equal(decodedBom.text, utf8Sample);

  const win1252Sample = "SELECT 'Ação € — Coração' FROM RDB$DATABASE;";
  const win1252Bytes = encodeSqlText(win1252Sample, 'WIN1252');
  // 0x80 is € in Windows-1252 (invalid standalone byte in UTF-8)
  assert.ok(win1252Bytes.includes(0x80));
  const autoWin = decodeSqlBytes(win1252Bytes, 'AUTO');
  assert.equal(autoWin.encoding, 'WIN1252');
  assert.equal(autoWin.text, win1252Sample);

  const b64 = bytesToBase64(win1252Bytes);
  const roundTrip = base64ToBytes(b64);
  assert.deepEqual(Array.from(roundTrip), Array.from(win1252Bytes));

  assert.equal(extractFileNameFromPath('C:\\Scripts\\relatorio_vendas.sql'), 'relatorio_vendas.sql');
  assert.equal(extractFileNameFromPath('/home/dba/backup.sql'), 'backup.sql');
});

test('connectionsTransfer: export strips passwords/metadata and merge deduplicates cleanly', () => {
  const folderRoot: DatabaseFolder = { id: 'f-root', name: 'Clientes', color: 'blue' };
  const folderChild: DatabaseFolder = {
    id: 'f-child',
    name: 'Produção',
    parentId: 'f-root',
    color: 'red',
  };
  const db1: FirebirdDatabase = {
    ...createEmptyDatabaseProfile(),
    id: 'db-1',
    alias: 'ERP_PROD',
    server: '192.168.1.10',
    port: 3050,
    filePath: 'C:\\Dados\\ERP.FDB',
    username: 'SYSDBA',
    environment: 'PRODUCAO',
    folderId: 'f-child',
    connected: true,
    tables: [{ name: 'CLIENTES', columns: [], indices: [], constraints: [], rows: [] }],
  };
  const placeholder = createEmptyDatabaseProfile();

  const exportedJson = exportConnectionsToJson([placeholder, db1], [folderRoot, folderChild], '1.10.0');
  assert.ok(!exportedJson.includes('masterkey'));
  assert.ok(!exportedJson.includes('password'));
  assert.ok(!exportedJson.includes('CLIENTES'));

  const parsed = parseConnectionsImportJson(exportedJson);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.databases.length, 1);
  assert.equal(parsed.folders.length, 2);

  // Import into an empty workspace
  const freshMerge = mergeImportedConnections([placeholder], [], parsed.databases, parsed.folders);
  assert.equal(freshMerge.addedFolders, 2);
  assert.equal(freshMerge.addedDbs, 1);
  assert.equal(freshMerge.skippedDbs, 0);
  const importedDb = freshMerge.databases.find((d) => d.alias === 'ERP_PROD');
  assert.ok(importedDb);
  assert.equal(importedDb!.environment, 'PRODUCAO');
  assert.ok(importedDb!.folderId);
  const importedChild = freshMerge.folders.find((f) => f.id === importedDb!.folderId);
  assert.equal(importedChild?.name, 'Produção');
  assert.ok(importedChild?.parentId);

  // Re-importing the exact same payload must skip duplicate DB & reuse folders
  const secondMerge = mergeImportedConnections(
    freshMerge.databases,
    freshMerge.folders,
    parsed.databases,
    parsed.folders
  );
  assert.equal(secondMerge.addedDbs, 0);
  assert.equal(secondMerge.skippedDbs, 1);
  assert.equal(secondMerge.addedFolders, 0);

  // Reject invalid JSON
  const bad = parseConnectionsImportJson('{not valid json');
  assert.equal(bad.ok, false);
});

test('savedQueries: normalize, group by folder, filter favorites and SQL history', () => {
  const q1 = createSavedQuery({
    title: 'Clientes Ativos',
    folder: 'Comercial',
    sql: 'SELECT * FROM CLIENTES WHERE ATIVO = 1;',
  });
  const q2 = createSavedQuery({
    title: 'Pedidos em Aberto',
    folder: '',
    sql: 'SELECT * FROM PEDIDOS WHERE STATUS = \'ABERTO\';',
  });
  assert.equal(q2.folder, DEFAULT_QUERY_FOLDER);

  const normalized = normalizeSavedQueries([q1, q2, { invalid: true }]);
  assert.equal(normalized.length, 2);

  const grouped = groupSavedQueriesByFolder(normalized);
  assert.equal(grouped.length, 2);
  assert.equal(grouped[0].folder, 'Comercial');
  assert.equal(grouped[1].folder, DEFAULT_QUERY_FOLDER);

  const filteredFavs = filterSavedQueries(normalized, 'pedidos');
  assert.equal(filteredFavs.length, 1);
  assert.equal(filteredFavs[0].title, 'Pedidos em Aberto');

  const history: SqlHistoryItem[] = [
    {
      id: 'h1',
      sql: 'SELECT * FROM CLIENTES;',
      executedAt: '10:00:00',
      durationMs: 12,
      rowsAffected: 50,
      success: true,
      databaseAlias: 'ERP_PROD',
    },
    {
      id: 'h2',
      sql: 'UPDATE PEDIDOS SET TOTAL = 0;',
      executedAt: '10:05:00',
      durationMs: 4,
      rowsAffected: 0,
      success: false,
      databaseAlias: 'ERP_HOM',
    },
  ];
  assert.equal(filterSqlHistory(history, { search: 'clientes' }).length, 1);
  assert.equal(filterSqlHistory(history, { status: 'ERROR' }).length, 1);
  assert.equal(filterSqlHistory(history, { databaseAlias: 'ERP_PROD', status: 'SUCCESS' }).length, 1);
  assert.equal(filterSqlHistory(history, { databaseAlias: 'ERP_PROD', status: 'ERROR' }).length, 0);
});

test('workspaceLayout: clamp splitters, pin tabs, reorder tabs, close others & close right', () => {
  assert.equal(clampExplorerWidth(50), MIN_EXPLORER_WIDTH);
  assert.equal(clampExplorerWidth(900), MAX_EXPLORER_WIDTH);
  assert.equal(clampExplorerWidth(320), 320);

  assert.equal(clampSqlEditorHeightPct(5), 20);
  assert.equal(clampSqlEditorHeightPct(95), 78);
  assert.equal(clampSqlEditorHeightPct(45.6), 46);

  const tabs = [
    { id: 't1', pinned: false },
    { id: 't2', pinned: false },
    { id: 't3', pinned: false },
    { id: 't4', pinned: false },
  ];

  // Pinning t3 moves it to the pinned block at the left
  const afterPin = toggleTabPinned(tabs, 't3');
  assert.deepEqual(
    afterPin.map((t) => `${t.id}:${t.pinned ? 'P' : 'U'}`),
    ['t3:P', 't1:U', 't2:U', 't4:U']
  );

  // Dragging t4 before t1 keeps pinned t3 anchored on the left
  const afterReorder = reorderTabs(afterPin, 't4', 't1');
  assert.deepEqual(
    afterReorder.map((t) => t.id),
    ['t3', 't4', 't1', 't2']
  );

  // Close others from t1 preserves pinned t3 and t1
  const closeOthers = getTabsToCloseOthers(afterReorder, 't1').map((t) => t.id);
  assert.deepEqual(closeOthers, ['t4', 't2']);

  // Close right from t4 closes t1 and t2 (t3 is left & pinned)
  const closeRight = getTabsToCloseRight(afterReorder, 't4').map((t) => t.id);
  assert.deepEqual(closeRight, ['t1', 't2']);
});
