import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyDatabaseProfile, isPlaceholderDatabase } from './databaseProfile';
import {
  IBEXPERT_FOLDER_NAME,
  IbexpertRegistration,
  mapIbexpertRegistrationsToDatabases,
  mergeIbexpertConnections,
} from './ibexpertImport';

const sampleRegistrations: IbexpertRegistration[] = [
  {
    sourceId: '0',
    alias: 'Poa nono',
    server: '127.0.0.1',
    port: 3055,
    filePath: 'D:\\Dados\\sky\\FINANCEIRO.GDB',
    charset: 'NONE',
    dialect: 3,
    pageSize: 8192,
    username: 'SYSDBA',
  },
  {
    sourceId: '1',
    alias: 'Canasvieiras',
    server: '127.0.0.1',
    port: 3055,
    filePath: 'D:\\Dados\\sky\\Floripa\\FINANCEIRO.FDB',
    charset: 'WIN1252',
    dialect: 3,
    pageSize: 8192,
    username: 'SYSDBA',
    role: 'ADMIN',
  },
];

test('ibexpertImport: mapeia registros do IBExpert para FirebirdDatabase', () => {
  const mapped = mapIbexpertRegistrationsToDatabases(sampleRegistrations, 'fld-ibexpert');
  assert.equal(mapped.length, 2);
  assert.equal(mapped[0].id, 'db-ibexpert-0');
  assert.equal(mapped[0].alias, 'Poa nono');
  assert.equal(mapped[0].server, '127.0.0.1');
  assert.equal(mapped[0].port, 3055);
  assert.equal(mapped[0].filePath, 'D:\\Dados\\sky\\FINANCEIRO.GDB');
  assert.equal(mapped[0].charset, 'NONE');
  assert.equal(mapped[0].dialect, 3);
  assert.equal(mapped[0].pageSize, 8192);
  assert.equal(mapped[0].folderId, 'fld-ibexpert');
  assert.equal(mapped[0].connected, false);
  assert.equal(mapped[1].role, 'ADMIN');
  assert.equal(mapped[1].charset, 'WIN1252');

  // Valores inválidos caem em defaults seguros e entradas sem arquivo são ignoradas
  const sanitized = mapIbexpertRegistrationsToDatabases([
    {
      ...sampleRegistrations[0],
      sourceId: '9',
      alias: '',
      server: '',
      port: 70000,
      filePath: 'C:\\base\\arquivo.fdb',
      charset: 'INVALIDO' as IbexpertRegistration['charset'],
      pageSize: 123 as IbexpertRegistration['pageSize'],
      username: 'sysdba',
    },
    { ...sampleRegistrations[0], sourceId: '10', filePath: '   ' },
  ]);
  assert.equal(sanitized.length, 1);
  assert.equal(sanitized[0].alias, 'arquivo.fdb');
  assert.equal(sanitized[0].server, 'localhost');
  assert.equal(sanitized[0].port, 3050);
  assert.equal(sanitized[0].charset, 'UTF8');
  assert.equal(sanitized[0].pageSize, 8192);
  assert.equal(sanitized[0].username, 'SYSDBA');
});

test('ibexpertImport: merge cria pasta IBExpert, devolve credenciais e ignora duplicados', () => {
  const placeholder = createEmptyDatabaseProfile();
  const first = mergeIbexpertConnections([placeholder], [], sampleRegistrations);
  assert.equal(first.addedDbs, 2);
  assert.equal(first.skippedDbs, 0);
  assert.equal(first.addedFolders, 1);
  const folder = first.folders.find((f) => f.name === IBEXPERT_FOLDER_NAME);
  assert.ok(folder);
  assert.equal(folder!.color, 'blue');
  assert.ok(first.databases.every((db) => !isPlaceholderDatabase(db)));
  assert.ok(first.databases.every((db) => db.folderId === folder!.id));
  assert.deepEqual(first.credentialItems, [
    { sourceId: '0', dbId: 'db-ibexpert-0' },
    { sourceId: '1', dbId: 'db-ibexpert-1' },
  ]);

  // Segunda importação: tudo duplicado, sem duplicar pasta e sem credenciais novas
  const second = mergeIbexpertConnections(first.databases, first.folders, sampleRegistrations);
  assert.equal(second.addedDbs, 0);
  assert.equal(second.skippedDbs, 2);
  assert.equal(second.addedFolders, 0);
  assert.equal(second.credentialItems.length, 0);
  assert.equal(second.databases.length, 2);

  // Pasta existente é reaproveitada (inclusive com nome em outra caixa)
  const existingDb = mapIbexpertRegistrationsToDatabases([
    { ...sampleRegistrations[0], sourceId: '77', alias: 'Manual', filePath: 'C:\\manual.fdb' },
  ])[0];
  const customFolders = [{ id: 'fld-custom', name: 'ibexpert', color: 'amber' as const }];
  existingDb.folderId = 'fld-custom';
  const third = mergeIbexpertConnections([existingDb], customFolders, [
    { ...sampleRegistrations[1], sourceId: '1' },
  ]);
  assert.equal(third.addedDbs, 1);
  assert.equal(third.addedFolders, 0);
  assert.equal(third.folders.length, 1);
  assert.equal(third.databases.find((db) => db.alias === 'Canasvieiras')!.folderId, 'fld-custom');
  assert.deepEqual(third.credentialItems, [{ sourceId: '1', dbId: 'db-ibexpert-1' }]);

  // Entradas com mesmo endpoint no mesmo lote: segunda é ignorada
  const sameEndpoint = mergeIbexpertConnections(
    [placeholder],
    [],
    [sampleRegistrations[0], { ...sampleRegistrations[0], sourceId: '50', alias: 'Copia' }]
  );
  assert.equal(sameEndpoint.addedDbs, 1);
  assert.equal(sameEndpoint.skippedDbs, 1);
  assert.equal(sameEndpoint.credentialItems.length, 1);
});
