import test from 'node:test';
import assert from 'node:assert/strict';
import { generateCrudForTables, generateCrudSql } from './crudGenerator';
import { TableDef } from './types';

function makeTable(overrides: Partial<TableDef> = {}): TableDef {
  return {
    name: 'CLIENTES',
    columns: [
      { name: 'ID', dataType: 'INTEGER', notNull: true, primaryKey: true },
      { name: 'NOME', dataType: 'VARCHAR(120)', notNull: true },
      { name: 'DATA_CAD', dataType: 'DATE', notNull: false, defaultValue: 'CURRENT_DATE' },
      { name: 'SALDO_CALC', dataType: 'NUMERIC(15,2)', notNull: false, computedBy: '(0)' },
      { name: 'OBS', dataType: 'BLOB SUB_TYPE TEXT', notNull: false },
    ],
    constraints: [{ name: 'PK_CLIENTES', type: 'PRIMARY KEY', columns: ['ID'] }],
    indices: [],
    rows: [],
    ...overrides,
  };
}

test('generateCrudSql SELECT uses explicit columns, FIRST limit, and ORDER BY PK', () => {
  const res = generateCrudSql(makeTable(), 'SELECT', { mode: 'PARAMS', limitRows: 50 });
  assert.match(res.sql, /SELECT FIRST 50/);
  assert.match(res.sql, /ID,/);
  assert.match(res.sql, /NOME,/);
  assert.match(res.sql, /FROM CLIENTES/);
  assert.match(res.sql, /ORDER BY ID;/);
  assert.equal(res.keyMode, 'PRIMARY_KEY');
  assert.equal(res.blockedUnsafeDml, false);
});

test('generateCrudSql INSERT omits COMPUTED BY and optional defaults by default', () => {
  const res = generateCrudSql(makeTable(), 'INSERT', {
    mode: 'LITERALS',
    includeOptionalDefaults: false,
  });
  assert.ok(!res.sql.includes('SALDO_CALC'), 'computed column must be omitted');
  assert.ok(!res.sql.includes('DATA_CAD'), 'optional default column omitted when flag is false');
  assert.ok(res.sql.includes('INSERT INTO CLIENTES'));
  assert.equal(res.omittedColumns.length, 2);

  const withDefaults = generateCrudSql(makeTable(), 'INSERT', {
    mode: 'LITERALS',
    includeOptionalDefaults: true,
  });
  assert.ok(withDefaults.sql.includes('DATA_CAD'));
  assert.ok(!withDefaults.sql.includes('SALDO_CALC'));
});

test('generateCrudSql UPDATE and DELETE use PK and block tables without safe key by default', () => {
  const withPk = generateCrudSql(makeTable(), 'UPDATE', { mode: 'PARAMS' });
  assert.match(withPk.sql, /UPDATE CLIENTES/);
  assert.match(withPk.sql, /NOME = :NOME/);
  assert.match(withPk.sql, /WHERE\n\s+ID = :ID;/);
  assert.equal(withPk.blockedUnsafeDml, false);

  const noKeyTable = makeTable({
    name: 'LOGS_RAW',
    columns: [
      { name: 'EVENTO', dataType: 'VARCHAR(60)', notNull: true },
      { name: 'ORDER', dataType: 'INTEGER', notNull: false },
    ],
    constraints: [],
    indices: [],
  });

  const blockedDel = generateCrudSql(noKeyTable, 'DELETE', { mode: 'PARAMS' });
  assert.equal(blockedDel.keyMode, 'NONE');
  assert.equal(blockedDel.blockedUnsafeDml, true);
  assert.match(blockedDel.sql, /BLOQUEADO POR SEGURANÇA/);
  assert.ok(!/^DELETE FROM/m.test(blockedDel.sql));

  const confirmedDel = generateCrudSql(noKeyTable, 'DELETE', {
    mode: 'PARAMS',
    allowUnsafeKeyless: true,
  });
  assert.equal(confirmedDel.blockedUnsafeDml, false);
  assert.match(confirmedDel.sql, /DELETE FROM LOGS_RAW\nWHERE\n\s+EVENTO = :EVENTO/);
});

test('generateCrudSql quotes reserved identifiers and supports UNIQUE fallback + multi-table', () => {
  const reservedTable = makeTable({
    name: 'ORDER',
    columns: [
      { name: 'SELECT', dataType: 'VARCHAR(40)', notNull: true },
      { name: 'VALOR', dataType: 'NUMERIC(15,2)', notNull: false },
    ],
    constraints: [{ name: 'UQ_ORDER_SELECT', type: 'UNIQUE', columns: ['SELECT'] }],
    indices: [],
  });

  const res = generateCrudSql(reservedTable, 'DELETE', { mode: 'PARAMS' });
  assert.equal(res.keyMode, 'UNIQUE_KEY');
  assert.match(res.sql, /DELETE FROM "ORDER"/);
  assert.match(res.sql, /"SELECT" = :SELECT;/);

  const multi = generateCrudForTables([makeTable(), reservedTable], 'SELECT', { mode: 'PARAMS' });
  assert.match(multi.sql, /CLIENTES/);
  assert.match(multi.sql, /"ORDER"/);
});
