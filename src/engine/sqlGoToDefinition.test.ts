import test from 'node:test';
import assert from 'node:assert/strict';
import { getSqlSymbolAtOffset, resolveSqlDefinition } from './sqlGoToDefinition';
import { createEmptyDatabaseProfile } from './databaseProfile';
import { FirebirdDatabase } from './types';

function makeDb(): FirebirdDatabase {
  const db = createEmptyDatabaseProfile();
  db.id = 'db-nav';
  db.alias = 'ERP_NAV';
  db.procedures = [
    {
      name: 'OBTERTOTAISRECIBO',
      params: [{ name: 'P_ID', dataType: 'INTEGER', direction: 'IN' }],
      body: 'BEGIN END',
    },
  ];
  db.tables = [
    {
      name: 'CLIENTES',
      columns: [{ name: 'ID', dataType: 'INTEGER', notNull: true }],
      constraints: [],
      indices: [],
      rows: [],
    },
  ];
  db.views = [{ name: 'VW_CLIENTES_ATIVOS', sql: 'SELECT * FROM CLIENTES', columns: ['ID'] }];
  db.packages = [{ name: 'PKG_FINANCEIRO', header: '', body: '' }];
  db.generators = [{ name: 'GEN_CLIENTES_ID', value: 100, increment: 1 }];
  return db;
}

test('resolveSqlDefinition navigates to procedures, tables, views, generators, and packages', () => {
  const db = makeDb();

  const sql1 = 'SELECT * FROM OBTERTOTAISRECIBO(1);';
  const d1 = resolveSqlDefinition(sql1, sql1.indexOf('OBTERTOTAISRECIBO') + 4, db);
  assert.ok(d1);
  assert.equal(d1.category, 'PROCEDURE');
  assert.equal(d1.name, 'OBTERTOTAISRECIBO');

  const sql2 = 'SELECT c.ID FROM CLIENTES c JOIN VW_CLIENTES_ATIVOS v ON v.ID = c.ID;';
  const d2 = resolveSqlDefinition(sql2, sql2.indexOf('CLIENTES') + 2, db);
  assert.equal(d2?.category, 'TABLE');
  assert.equal(d2?.name, 'CLIENTES');

  const d3 = resolveSqlDefinition(sql2, sql2.indexOf('VW_CLIENTES_ATIVOS') + 3, db);
  assert.equal(d3?.category, 'VIEW');
  assert.equal(d3?.name, 'VW_CLIENTES_ATIVOS');

  const sql3 = 'SELECT GEN_ID(GEN_CLIENTES_ID, 1) FROM RDB$DATABASE;';
  const d4 = resolveSqlDefinition(sql3, sql3.indexOf('GEN_CLIENTES_ID') + 5, db);
  assert.equal(d4?.category, 'GENERATOR');
  assert.equal(d4?.name, 'GEN_CLIENTES_ID');

  const sql4 = 'EXECUTE PROCEDURE PKG_FINANCEIRO.CALCULAR(1);';
  const d5 = resolveSqlDefinition(sql4, sql4.indexOf('CALCULAR') + 2, db);
  assert.equal(d5?.category, 'PACKAGE');
  assert.equal(d5?.name, 'PKG_FINANCEIRO');
});

test('getSqlSymbolAtOffset and resolveSqlDefinition ignore strings, comments, keywords, parameters, and table-qualified columns', () => {
  const db = makeDb();

  const sql = `
    -- OBTERTOTAISRECIBO em comentario
    SELECT c.CLIENTES, :CLIENTES, 'OBTERTOTAISRECIBO'
    FROM CLIENTES c;
  `;

  assert.equal(resolveSqlDefinition(sql, sql.indexOf('em comentario') - 5, db), null);
  assert.equal(resolveSqlDefinition(sql, sql.indexOf('c.CLIENTES') + 4, db), null);
  assert.equal(getSqlSymbolAtOffset(sql, sql.indexOf(':CLIENTES') + 3), null);
  assert.equal(resolveSqlDefinition(sql, sql.indexOf("'OBTERTOTAISRECIBO'") + 5, db), null);
  assert.equal(getSqlSymbolAtOffset(sql, sql.indexOf('SELECT') + 2), null);
});
