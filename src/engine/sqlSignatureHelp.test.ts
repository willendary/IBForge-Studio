import test from 'node:test';
import assert from 'node:assert/strict';
import { getSqlSignatureHelp } from './sqlSignatureHelp';
import { FirebirdDatabase } from './types';
import { createEmptyDatabaseProfile } from './databaseProfile';

function makeDbWithProcedures(): FirebirdDatabase {
  const db = createEmptyDatabaseProfile();
  db.id = 'test-db';
  db.alias = 'ERP_TEST';
  db.procedures = [
    {
      name: 'OBTERTOTAISRECIBO',
      params: [
        { name: 'P_RECIBO_ID', dataType: 'INTEGER', direction: 'IN' },
        { name: 'P_DATA_BASE', dataType: 'DATE', direction: 'IN', defaultValue: 'CURRENT_DATE' },
        { name: 'P_INCLUIR_CANCELADOS', dataType: 'CHAR(1)', direction: 'IN', defaultValue: "'N'" },
        { name: 'TOTAL_BRUTO', dataType: 'NUMERIC(15,2)', direction: 'OUT' },
        { name: 'TOTAL_LIQUIDO', dataType: 'NUMERIC(15,2)', direction: 'OUT' },
      ],
      body: 'BEGIN SUSPEND; END',
    },
    {
      name: 'SP_SEM_PARAMS',
      params: [],
      body: 'BEGIN END',
    },
  ];
  db.functions = [
    {
      name: 'FN_CALC_DESCONTO',
      kind: 'PSQL',
      params: [
        { name: 'VALOR', dataType: 'NUMERIC(15,2)', direction: 'IN' },
        { name: 'PERC', dataType: 'NUMERIC(5,2)', direction: 'IN' },
      ],
      returnType: 'NUMERIC(15,2)',
    },
  ];
  return db;
}

test('getSqlSignatureHelp detects EXECUTE PROCEDURE with parentheses and tracks active parameter index', () => {
  const db = makeDbWithProcedures();

  const s1 = 'EXECUTE PROCEDURE OBTERTOTAISRECIBO(';
  const r1 = getSqlSignatureHelp(s1, s1.length, db);
  assert.ok(r1);
  assert.equal(r1.kind, 'PROCEDURE');
  assert.equal(r1.name, 'OBTERTOTAISRECIBO');
  assert.equal(r1.activeParamIndex, 0);
  assert.equal(r1.inputParams.length, 3);
  assert.equal(r1.outputParams.length, 2);

  const s2 = "EXECUTE PROCEDURE OBTERTOTAISRECIBO(123, DATE '2026-12-09', ";
  const r2 = getSqlSignatureHelp(s2, s2.length, db);
  assert.ok(r2);
  assert.equal(r2.activeParamIndex, 2);
  assert.equal(r2.inputParams[2].name, 'P_INCLUIR_CANCELADOS');
  assert.equal(r2.inputParams[2].defaultValue, "'N'");
});

test('getSqlSignatureHelp detects SELECT FROM selectable procedure and ignores commas inside strings', () => {
  const db = makeDbWithProcedures();
  const sql = "SELECT * FROM OBTERTOTAISRECIBO(10, 'A,B,C', ";
  const res = getSqlSignatureHelp(sql, sql.length, db);
  assert.ok(res);
  assert.equal(res.name, 'OBTERTOTAISRECIBO');
  assert.equal(res.activeParamIndex, 2);
});

test('getSqlSignatureHelp supports space-separated Firebird EXECUTE PROCEDURE syntax', () => {
  const db = makeDbWithProcedures();
  const sql = "EXECUTE PROCEDURE OBTERTOTAISRECIBO 42, DATE '2026-12-10'";
  const res = getSqlSignatureHelp(sql, sql.length, db);
  assert.ok(res);
  assert.equal(res.syntaxStyle, 'SPACE_SEPARATED');
  assert.equal(res.activeParamIndex, 1);
  assert.equal(res.inputParams[1].name, 'P_DATA_BASE');
});

test('getSqlSignatureHelp resolves innermost nested function call', () => {
  const db = makeDbWithProcedures();
  const sql = 'SELECT * FROM OBTERTOTAISRECIBO(FN_CALC_DESCONTO(100, 15';
  const res = getSqlSignatureHelp(sql, sql.length, db);
  assert.ok(res);
  assert.equal(res.kind, 'FUNCTION');
  assert.equal(res.name, 'FN_CALC_DESCONTO');
  assert.equal(res.returnType, 'NUMERIC(15,2)');
  assert.equal(res.activeParamIndex, 1);
});

test('getSqlSignatureHelp returns null outside call parentheses', () => {
  const db = makeDbWithProcedures();
  const sql = 'SELECT * FROM OBTERTOTAISRECIBO(1, CURRENT_DATE) WHERE 1 = 1';
  const res = getSqlSignatureHelp(sql, sql.length, db);
  assert.equal(res, null);
});
