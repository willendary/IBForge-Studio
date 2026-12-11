import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialDatabases } from './seedData';
import { buildFirebirdQuerySql, detectJoinBetweenTables } from './queryBuilder';

test('detectJoinBetweenTables automatically resolves FK links between tables', () => {
  const db = createInitialDatabases()[0];
  const join = detectJoinBetweenTables(db, ['CLIENTES'], 'PEDIDOS', 'LEFT JOIN');
  assert.equal(join.autoDetected, true);
  assert.equal(join.table, 'PEDIDOS');
  assert.equal(join.leftColumn, 'PEDIDOS.CLIENTE_ID');
  assert.equal(join.rightColumn, 'CLIENTES.ID');
});

test('buildFirebirdQuerySql supports DISTINCT, FIRST/SKIP, custom JOINs, AND/OR, IN, BETWEEN, IS NOT NULL', () => {
  const sql = buildFirebirdQuerySql({
    baseTable: 'CLIENTES',
    joins: [
      {
        id: 'j1',
        table: 'PEDIDOS',
        joinType: 'INNER JOIN',
        leftColumn: 'PEDIDOS.CLIENTE_ID',
        rightColumn: 'CLIENTES.ID',
      },
    ],
    selectColumns: [
      { column: 'CLIENTES.NOME', aggregate: 'NONE' },
      { column: 'PEDIDOS.VALOR_TOTAL', aggregate: 'NONE', alias: 'TOTAL' },
    ],
    distinct: true,
    filters: [
      { id: 'f1', combinator: 'AND', column: 'CLIENTES.UF', operator: 'IN', value: "'SP', 'RJ'" },
      { id: 'f2', combinator: 'OR', column: 'PEDIDOS.VALOR_TOTAL', operator: 'BETWEEN', value: '100', valueEnd: '5000' },
      { id: 'f3', combinator: 'AND', column: 'CLIENTES.EMAIL', operator: 'IS NOT NULL', value: '' },
    ],
    havingClause: '',
    orderBy: [
      { id: 'o1', column: 'PEDIDOS.VALOR_TOTAL', direction: 'DESC' },
      { id: 'o2', column: 'CLIENTES.NOME', direction: 'ASC' },
    ],
    firstLimit: '50',
    skipOffset: '10',
  });

  assert.match(sql, /^SELECT FIRST 50 SKIP 10 DISTINCT/);
  assert.match(sql, /INNER JOIN PEDIDOS ON PEDIDOS\.CLIENTE_ID = CLIENTES\.ID/);
  assert.match(sql, /WHERE CLIENTES\.UF IN \('SP', 'RJ'\)/);
  assert.match(sql, /OR PEDIDOS\.VALOR_TOTAL BETWEEN 100 AND 5000/);
  assert.match(sql, /AND CLIENTES\.EMAIL IS NOT NULL/);
  assert.match(sql, /ORDER BY PEDIDOS\.VALOR_TOTAL DESC, CLIENTES\.NOME ASC;/);
});

test('buildFirebirdQuerySql generates GROUP BY and HAVING when aggregates are used', () => {
  const sql = buildFirebirdQuerySql({
    baseTable: 'CLIENTES',
    joins: [
      {
        id: 'j1',
        table: 'PEDIDOS',
        joinType: 'LEFT JOIN',
        leftColumn: 'PEDIDOS.CLIENTE_ID',
        rightColumn: 'CLIENTES.ID',
      },
    ],
    selectColumns: [
      { column: 'CLIENTES.UF', aggregate: 'NONE' },
      { column: 'PEDIDOS.VALOR_TOTAL', aggregate: 'SUM', alias: 'SOMA_PEDIDOS' },
      { column: 'PEDIDOS.ID', aggregate: 'COUNT', alias: 'QTD' },
    ],
    distinct: false,
    filters: [],
    havingClause: 'SUM(PEDIDOS.VALOR_TOTAL) > 1000',
    orderBy: [{ id: 'o1', column: 'SOMA_PEDIDOS', direction: 'DESC' }],
    firstLimit: '',
    skipOffset: '',
  });

  assert.match(sql, /SUM\(PEDIDOS\.VALOR_TOTAL\) AS SOMA_PEDIDOS/);
  assert.match(sql, /COUNT\(PEDIDOS\.ID\) AS QTD/);
  assert.match(sql, /GROUP BY CLIENTES\.UF/);
  assert.match(sql, /HAVING SUM\(PEDIDOS\.VALOR_TOTAL\) > 1000/);
});
