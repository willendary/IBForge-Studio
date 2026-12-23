import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createPsqlDebugSession,
  createPsqlDebugSessionAsync,
  formatParamDefaultForInput,
} from './psqlDebugger';
import {
  evaluateCondition,
  evaluateExpression,
  UnsupportedLocalEvalError,
} from './psqlExprEval';
import {
  coerceValueToFirebirdType,
  formatDebugVariableDisplay,
  isDateType,
  isNumericType,
  resolveDomainDataType,
} from './gridEditEngine';
import { FirebirdDatabase, ProcedureDef, QueryResult } from './types';

function makeDb(overrides: Partial<FirebirdDatabase> = {}): FirebirdDatabase {
  return {
    id: 'test-db',
    alias: 'TEST_DB',
    filePath: '/tmp/test.fdb',
    server: '127.0.0.1',
    port: 3050,
    username: 'SYSDBA',
    charset: 'WIN1252',
    dialect: 3,
    pageSize: 8192,
    odsVersion: '13.1',
    serverVersion: 'Firebird 5.0',
    connected: true,
    createdAt: '2026-01-01',
    sweepInterval: 20000,
    pageBuffers: 2048,
    oldestTransaction: 1,
    oldestActive: 2,
    nextTransaction: 3,
    domains: [
      { name: 'DM_FLAG', dataType: 'VARCHAR(1)', notNull: false, defaultValue: "'T'" },
      { name: 'DM_VALOR', dataType: 'NUMERIC(15,2)', notNull: false },
      { name: 'DM_DATA', dataType: 'DATE NOT NULL', notNull: true },
    ],
    tables: [
      {
        name: 'ENCAMINHARECIBOS',
        columns: [
          { name: 'NUMEROENCAMINHARECIBO', dataType: 'INTEGER', notNull: true, primaryKey: true },
          { name: 'SISTEMA', dataType: 'VARCHAR(20)', notNull: false, primaryKey: false },
          { name: 'ISSQNCALCULO', dataType: 'VARCHAR(1)', notNull: false, primaryKey: false },
          { name: 'DATAATENDIMENTO', dataType: 'DATE', notNull: false, primaryKey: false },
          { name: 'VALORTOTAL', dataType: 'NUMERIC(15,2)', notNull: false, primaryKey: false },
        ],
        constraints: [],
        indices: [],
        rows: [
          {
            NUMEROENCAMINHARECIBO: 445110,
            SISTEMA: 'NOTAR',
            ISSQNCALCULO: '1',
            DATAATENDIMENTO: '2026-12-18',
            VALORTOTAL: 22.1,
          },
        ],
      },
    ],
    views: [],
    procedures: [],
    triggers: [],
    generators: [],
    exceptions: [{ name: 'E_VALOR_INVALIDO', message: 'Valor inválido' }],
    functions: [],
    roles: [],
    users: [],
    packages: [],
    grants: [],
    diagramPositions: {},
    ...overrides,
  };
}

function makeQueryResult(rows: Record<string, any>[]): QueryResult {
  const cols = rows.length > 0
    ? Object.keys(rows[0]).map((name) => ({ name, dataType: 'VARCHAR(60)' }))
    : [];
  return {
    success: true,
    statementType: 'SELECT',
    columns: cols,
    rows,
    rowsAffected: rows.length,
    durationMs: 1,
    prepareMs: 0,
    perfStats: [],
    message: 'OK',
  };
}

// ---------------------------------------------------------------------------
// 1. Firebird Type Resolution, Scale Coercion & Watch Display Formatting
// ---------------------------------------------------------------------------

test('resolveDomainDataType resolves domains, TYPE OF, TYPE OF COLUMN, and strips qualifiers', () => {
  const db = makeDb();
  assert.equal(resolveDomainDataType('DM_VALOR', db), 'NUMERIC(15,2)');
  assert.equal(resolveDomainDataType('TYPE OF DM_FLAG', db), 'VARCHAR(1)');
  assert.equal(resolveDomainDataType('TYPE OF COLUMN ENCAMINHARECIBOS.VALORTOTAL', db), 'NUMERIC(15,2)');
  assert.equal(resolveDomainDataType('TYPE OF COLUMN ENCAMINHARECIBOS.DATAATENDIMENTO', db), 'DATE');
  assert.equal(isDateType('DATE NOT NULL'), true);
  assert.equal(isNumericType('NUMERIC(15,2) NOT NULL'), true);
  assert.equal(isDateType(resolveDomainDataType('DM_DATA', db)), true);
});

test('coerceValueToFirebirdType enforces NUMERIC scale and eliminates IEEE-754 noise', () => {
  assert.equal(coerceValueToFirebirdType(22.1 + 1.1 + 2.48 + 0.02, 'NUMERIC(15,2)'), 25.7);
  assert.equal(coerceValueToFirebirdType(1.105, 'NUMERIC(15,2)'), 1.11);
  assert.equal(coerceValueToFirebirdType(-1.105, 'NUMERIC(15,2)'), -1.11);
  assert.equal(coerceValueToFirebirdType(1.105, 'NUMERIC(15,6)'), 1.105);
  assert.equal(coerceValueToFirebirdType(2.4752, 'NUMERIC(15,6)'), 2.4752);
  assert.equal(coerceValueToFirebirdType(7.9, 'INTEGER'), 8);
  assert.equal(coerceValueToFirebirdType('22.10', 'NUMERIC(15,2)'), 22.1);
  assert.equal(coerceValueToFirebirdType(null, 'NUMERIC(15,2)'), null);
});

test('formatDebugVariableDisplay matches IBExpert fixed scale and DD/MM/YYYY date display', () => {
  assert.equal(formatDebugVariableDisplay(22.1, 'NUMERIC(15,2)'), '22.10');
  assert.equal(formatDebugVariableDisplay(0, 'NUMERIC(15,2)'), '0.00');
  assert.equal(formatDebugVariableDisplay(2.4752, 'NUMERIC(15,6)'), '2.475200');
  assert.equal(formatDebugVariableDisplay(1.105, 'NUMERIC(18,4)'), '1.1050');
  assert.equal(formatDebugVariableDisplay('2026-12-18', 'DATE'), '18/12/2026');
  assert.equal(formatDebugVariableDisplay(null, 'NUMERIC(15,2)'), null);
});

test('formatParamDefaultForInput formats Firebird parameter defaults for UI pre-fill', () => {
  assert.deepEqual(formatParamDefaultForInput("'T'", 'VARCHAR(1)'), { value: 'T', isNull: false });
  assert.deepEqual(formatParamDefaultForInput("DEFAULT 'SC'", 'VARCHAR(2)'), { value: 'SC', isNull: false });
  assert.deepEqual(formatParamDefaultForInput("= 'T'", 'VARCHAR(1)'), { value: 'T', isNull: false });
  assert.deepEqual(formatParamDefaultForInput('= 0', 'INTEGER'), { value: '0', isNull: false });
  assert.deepEqual(formatParamDefaultForInput('= NULL', 'VARCHAR(10)'), { value: '', isNull: true });
  const dateRes = formatParamDefaultForInput('CURRENT_DATE', 'DATE');
  assert.equal(dateRes.isNull, false);
  assert.match(dateRes.value, /^\d{2}\/\d{2}\/\d{4}$/);
});

// ---------------------------------------------------------------------------
// 2. PSQL Expression & Condition Evaluator (Firebird 3-Valued SQL Semantics)
// ---------------------------------------------------------------------------

test('evaluateExpression handles chained COALESCE/function calls without dropping trailing terms', () => {
  const vars = { A: 10.5, B: null, C: 4.25, D: 1.25 };
  assert.equal(evaluateExpression('COALESCE(:A, 0) + COALESCE(:B, 0) + COALESCE(:C, 0)', vars), 14.75);
  assert.equal(evaluateExpression('COALESCE(:B, 0) + COALESCE(:C, 0) + COALESCE(:D, 0)', vars), 5.5);
  assert.equal(evaluateExpression('ROUND(:A * 0.1, 2) + ROUND(:C, 1)', vars), 5.35);
});

test('evaluateExpression obeys left-to-right arithmetic precedence and unary minus', () => {
  const vars = { V_TOTAL: 22.1, V_DESC: 2.1 };
  assert.equal(evaluateExpression('10 - 3 + 2', vars), 9);
  assert.equal(evaluateExpression('100 / 2 * 5', vars), 250);
  assert.equal(evaluateExpression('2 + 3 * 4', vars), 14);
  assert.equal(evaluateExpression('(2 + 3) * 4', vars), 20);
  assert.equal(evaluateExpression('10 * -2', vars), -20);
  assert.equal(evaluateExpression('-V_TOTAL', vars), -22.1);
  assert.equal(evaluateExpression('-(:V_TOTAL - :V_DESC)', vars), -20);
});

test('evaluateExpression & evaluateCondition obey Firebird SQL NULL propagation and 3-valued logic', () => {
  const vars = { N: null, X: 10, S: 'SC', BLANK: 'SC  ' };
  // NULL arithmetic & concatenation propagate NULL
  assert.equal(evaluateExpression(':N + 5', vars), null);
  assert.equal(evaluateExpression(':N * 0', vars), null);
  assert.equal(evaluateExpression("'ABC' || :N", vars), null);
  assert.equal(evaluateExpression("COALESCE(:N, 'OK')", vars), 'OK');

  // 3-valued logic: NOT (NULL = 'X') is UNKNOWN -> FALSE in IF
  assert.equal(evaluateCondition(":N = 'X'", vars), false);
  assert.equal(evaluateCondition(":N <> 'X'", vars), false);
  assert.equal(evaluateCondition("NOT (:N = 'X')", vars), false);
  assert.equal(evaluateCondition(":N IS NULL", vars), true);
  assert.equal(evaluateCondition(":N IS NOT DISTINCT FROM NULL", vars), true);
  assert.equal(evaluateCondition(":N IS DISTINCT FROM 'SC'", vars), true);
  assert.equal(evaluateCondition(":S IS NOT DISTINCT FROM 'SC'", vars), true);

  // IN / NOT IN with NULL
  assert.equal(evaluateCondition(":N IN (1, 2, 3)", vars), false);
  assert.equal(evaluateCondition("1 IN (1, NULL)", vars), true);
  assert.equal(evaluateCondition("1 NOT IN (2, NULL)", vars), false);
  assert.equal(evaluateCondition("1 NOT IN (2, 3)", vars), true);

  // Firebird CHAR trailing-space equality
  assert.equal(evaluateCondition(":BLANK = :S", vars), true);
  assert.equal(evaluateCondition(":BLANK <> :S", vars), false);
});

test('evaluateCondition supports IN, BETWEEN, LIKE, CONTAINING, STARTING WITH, and date comparisons', () => {
  const vars = {
    ESTADO: 'SC',
    TIPO: 'T',
    VALOR: 25.7,
    NOME: 'Cartório Canasvieiras',
    DT1: '2026-12-18',
    DT2: '18/12/2026',
  };
  assert.equal(evaluateCondition(":ESTADO IN ('SC', 'PR', 'RS')", vars), true);
  assert.equal(evaluateCondition(":ESTADO NOT IN ('SP', 'RJ')", vars), true);
  assert.equal(evaluateCondition(':VALOR BETWEEN 20 AND 30', vars), true);
  assert.equal(evaluateCondition(':VALOR NOT BETWEEN 1 AND 10', vars), true);
  assert.equal(evaluateCondition(":NOME CONTAINING 'canas'", vars), true);
  assert.equal(evaluateCondition(":NOME STARTING WITH 'Cartório'", vars), true);
  assert.equal(evaluateCondition(":NOME STARTING WITH 'cartório'", vars), false);
  assert.equal(evaluateCondition(":NOME LIKE 'Cart_rio%vieiras'", vars), true);
  assert.equal(evaluateCondition(':DT1 = :DT2', vars), true);
});

test('evaluateExpression supports CASE, IIF, DECODE, NULLIF, CAST, EXTRACT, SUBSTRING, TRIM, DATEADD, DATEDIFF, ROUND', () => {
  const vars = { TIPO: 'T', V: 1.105, DT: '2026-12-18', TXT: '  Firebird 5.0  ' };
  assert.equal(evaluateExpression("CASE WHEN :TIPO = 'T' THEN 100 WHEN :TIPO = 'E' THEN 50 ELSE 0 END", vars), 100);
  assert.equal(evaluateExpression("CASE :TIPO WHEN 'E' THEN 'EMOL' WHEN 'T' THEN 'TOTAL' ELSE 'OUTRO' END", vars), 'TOTAL');
  assert.equal(evaluateExpression("IIF(:TIPO = 'T', 10, 20)", vars), 10);
  assert.equal(evaluateExpression("DECODE(:TIPO, 'E', 1, 'T', 2, 9)", vars), 2);
  assert.equal(evaluateExpression('NULLIF(5, 5)', vars), null);
  assert.equal(evaluateExpression('NULLIF(5, 3)', vars), 5);
  assert.equal(evaluateExpression('CAST(:V AS NUMERIC(15,2))', vars), 1.11);
  assert.equal(evaluateExpression('EXTRACT(YEAR FROM :DT)', vars), 2026);
  assert.equal(evaluateExpression('EXTRACT(MONTH FROM :DT)', vars), 12);
  assert.equal(evaluateExpression('EXTRACT(DAY FROM :DT)', vars), 18);
  assert.equal(evaluateExpression('SUBSTRING(:TXT FROM 3 FOR 8)', vars), 'Firebird');
  assert.equal(evaluateExpression('TRIM(:TXT)', vars), 'Firebird 5.0');
  assert.equal(evaluateExpression('DATEADD(5 DAY TO :DT)', vars), '2026-12-23');
  assert.equal(evaluateExpression("DATEDIFF(DAY FROM '2026-12-10' TO :DT)", vars), 8);
  assert.equal(evaluateExpression('ROUND(1.105, 2)', vars), 1.11);
  assert.equal(evaluateExpression('ROUND(2.4752, 2)', vars), 2.48);
  assert.equal(evaluateExpression('TRUNC(1.109, 2)', vars), 1.1);
  assert.equal(evaluateExpression("'hora:12:30' || ' ' || :TIPO", vars), 'hora:12:30 T');
});

test('evaluateExpression/evaluateCondition in strict mode throw UnsupportedLocalEvalError on unknown UDFs and EXISTS', () => {
  assert.throws(
    () => evaluateExpression('F_CUSTOM_UDF(10, 20)', {}, { strict: true }),
    UnsupportedLocalEvalError
  );
  assert.throws(
    () => evaluateCondition('EXISTS (SELECT 1 FROM ENCAMINHARECIBOS)', {}, { strict: true }),
    UnsupportedLocalEvalError
  );
});

// ---------------------------------------------------------------------------
// 3. PSQL Debugger Runtime: Defaults, Sub-Procedures, EXECUTE STATEMENT, Cursors, Flow Control
// ---------------------------------------------------------------------------

test('createPsqlDebugSessionAsync applies IN parameter defaults when omitted, while respecting explicit NULL', async () => {
  const proc: ProcedureDef = {
    name: 'P_TEST_DEFAULTS',
    params: [
      { name: 'P_CODIGO', direction: 'IN', dataType: 'INTEGER' },
      { name: 'P_TIPO', direction: 'IN', dataType: 'VARCHAR(1)', defaultValue: "'T'" },
      { name: 'P_DATA', direction: 'IN', dataType: 'DATE', defaultValue: 'CURRENT_DATE' },
      { name: 'P_AUTO', direction: 'IN', dataType: 'VARCHAR(1)', defaultValue: "'T'" },
      { name: 'R_OK', direction: 'OUT', dataType: 'INTEGER' },
    ],
    body: `AS
BEGIN
  IF (P_TIPO = 'T' AND P_AUTO = 'T' AND P_DATA IS NOT NULL) THEN
    R_OK = P_CODIGO * 2;
  ELSE
    R_OK = 0;
  SUSPEND;
END`,
  };
  const db = makeDb({ procedures: [proc] });

  // Omitting P_TIPO, P_DATA, P_AUTO -> defaults apply!
  const sessionWithDefaults = await createPsqlDebugSessionAsync(db, proc, { P_CODIGO: 21 });
  const lastFrame = sessionWithDefaults.steps[sessionWithDefaults.steps.length - 1];
  assert.equal(lastFrame.variables.P_TIPO, 'T');
  assert.equal(lastFrame.variables.P_AUTO, 'T');
  assert.ok(typeof lastFrame.variables.P_DATA === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(lastFrame.variables.P_DATA));
  assert.equal(lastFrame.variables.R_OK, 42);

  // Explicitly passing P_TIPO: null -> MUST stay NULL (does NOT get overwritten by default)
  const sessionExplicitNull = await createPsqlDebugSessionAsync(db, proc, {
    P_CODIGO: 21,
    P_TIPO: null,
  });
  const lastNullFrame = sessionExplicitNull.steps[sessionExplicitNull.steps.length - 1];
  assert.equal(lastNullFrame.variables.P_TIPO, null);
  assert.equal(lastNullFrame.variables.P_AUTO, 'T');
  assert.equal(lastNullFrame.variables.R_OK, 0);
});

test('debugger skips Firebird 3+ DECLARE FUNCTION / DECLARE CURSOR before main BEGIN', () => {
  const proc: ProcedureDef = {
    name: 'P_FB3_SUBFUNC',
    params: [{ name: 'OUT_VAL', direction: 'OUT', dataType: 'NUMERIC(15,2)' }],
    body: `AS
DECLARE VARIABLE V_BASE NUMERIC(15,2) = 10.50;
DECLARE FUNCTION LOCAL_HELPER(X INTEGER) RETURNS INTEGER
AS
BEGIN
  RETURN X + 1;
END
DECLARE C_TEMP CURSOR FOR (SELECT 1 FROM RDB$DATABASE);
DECLARE VARIABLE V_EXTRA NUMERIC(15,2) = 4.50;
BEGIN
  OUT_VAL = V_BASE + V_EXTRA;
  SUSPEND;
END`,
  };
  const db = makeDb({ procedures: [proc] });
  const session = createPsqlDebugSession(db, proc, {});
  const last = session.steps[session.steps.length - 1];
  assert.equal(last.variables.V_BASE, 10.5);
  assert.equal(last.variables.V_EXTRA, 4.5);
  assert.equal(last.variables.OUT_VAL, 15);
});

test('debugger executes EXECUTE PROCEDURE ... RETURNING_VALUES recursively without mutating DB', async () => {
  const executedSqls: string[] = [];
  const subProc: ProcedureDef = {
    name: 'CALC_TAXA',
    params: [
      { name: 'P_BASE', direction: 'IN', dataType: 'NUMERIC(15,2)' },
      { name: 'P_ALIQ', direction: 'IN', dataType: 'NUMERIC(15,2)', defaultValue: '5' },
      { name: 'R_TAXA', direction: 'OUT', dataType: 'NUMERIC(15,6)' },
    ],
    body: `AS
BEGIN
  INSERT INTO LOG_AUDITORIA (MSG) VALUES ('NAO PODE EXECUTAR');
  R_TAXA = (P_BASE * P_ALIQ) / 100.0;
END`,
  };
  const mainProc: ProcedureDef = {
    name: 'P_MAIN',
    params: [
      { name: 'P_VALOR', direction: 'IN', dataType: 'NUMERIC(15,2)' },
      { name: 'TOTAL', direction: 'OUT', dataType: 'NUMERIC(15,2)' },
      { name: 'TAXA', direction: 'OUT', dataType: 'NUMERIC(15,6)' },
    ],
    body: `AS
BEGIN
  EXECUTE PROCEDURE CALC_TAXA(:P_VALOR) RETURNING_VALUES (:TAXA);
  TOTAL = P_VALOR + TAXA;
  SUSPEND;
END`,
  };
  const db = makeDb({ procedures: [subProc, mainProc] });
  const session = await createPsqlDebugSessionAsync(db, mainProc, { P_VALOR: 22.1 }, [], {
    runQuery: async (sql) => {
      executedSqls.push(sql);
      return makeQueryResult([]);
    },
  });
  const last = session.steps[session.steps.length - 1];
  assert.equal(last.variables.TAXA, 1.105);
  assert.equal(last.variables.TOTAL, 23.21);
  // Ensure DML inside sub-procedure was NEVER sent to live DB
  assert.equal(executedSqls.some((s) => /INSERT\s+INTO/i.test(s)), false);
});

test('debugger executes EXECUTE STATEMENT INTO and FOR EXECUTE STATEMENT INTO DO with DML safety', async () => {
  const executedSqls: string[] = [];
  const proc: ProcedureDef = {
    name: 'P_DYNAMIC_SQL',
    params: [
      { name: 'LISTA', direction: 'IN', dataType: 'VARCHAR(100)' },
      { name: 'SOMA', direction: 'OUT', dataType: 'NUMERIC(15,2)' },
      { name: 'QTD', direction: 'OUT', dataType: 'INTEGER' },
    ],
    body: `AS
DECLARE VARIABLE V_SQL VARCHAR(500);
DECLARE VARIABLE V_ITEM NUMERIC(15,2);
DECLARE VARIABLE V_CNT INTEGER = 0;
BEGIN
  SOMA = 0;
  V_SQL = 'SELECT VALOR FROM ITENS WHERE ID IN (' || :LISTA || ')';
  FOR EXECUTE STATEMENT V_SQL INTO :V_ITEM DO
  BEGIN
    SOMA = SOMA + V_ITEM;
    V_CNT = V_CNT + 1;
  END
  EXECUTE STATEMENT 'SELECT COUNT(*) FROM ITENS WHERE ID IN (' || :LISTA || ')' INTO :QTD;
  EXECUTE STATEMENT 'DELETE FROM ITENS';
  SUSPEND;
END`,
  };
  const db = makeDb({ procedures: [proc] });
  const session = await createPsqlDebugSessionAsync(db, proc, { LISTA: '10,20' }, [], {
    runQuery: async (sql) => {
      executedSqls.push(sql);
      if (/COUNT\(\*\)/i.test(sql)) {
        return makeQueryResult([{ COUNT: 2 }]);
      }
      if (/FROM ITENS WHERE ID IN \(10,\s*20\)/i.test(sql)) {
        return makeQueryResult([{ VALOR: 10.5 }, { VALOR: 11.6 }]);
      }
      return makeQueryResult([]);
    },
  });
  const last = session.steps[session.steps.length - 1];
  assert.equal(last.variables.SOMA, 22.1);
  assert.equal(last.variables.QTD, 2);
  assert.equal(last.variables.V_CNT, 2);
  assert.equal(executedSqls.some((s) => /^DELETE\b/i.test(s.trim())), false);
});

test('debugger binds bare PSQL variables on Firebird Column unknown error and tracks ROW_COUNT + AS CURSOR', async () => {
  const proc: ProcedureDef = {
    name: 'P_BARE_VARS_AND_ROWCOUNT',
    params: [
      { name: 'OUT_ALIQ', direction: 'OUT', dataType: 'NUMERIC(15,2)' },
      { name: 'OUT_FOUND', direction: 'OUT', dataType: 'INTEGER' },
      { name: 'OUT_SUM', direction: 'OUT', dataType: 'INTEGER' },
    ],
    body: `AS
DECLARE VARIABLE V_DATA_ISS DATE = '2026-12-18';
DECLARE VARIABLE V_N INTEGER;
BEGIN
  OUT_SUM = 0;
  SELECT FIRST 1 ALIQUOTA
    FROM TAB_ISS
   WHERE VIGENCIA <= V_DATA_ISS
    INTO :OUT_ALIQ;
  OUT_FOUND = ROW_COUNT;

  FOR SELECT NUM FROM TAB_NUMS INTO :V_N AS CURSOR C_NUMS DO
  BEGIN
    OUT_SUM = OUT_SUM + V_N;
  END
  SUSPEND;
END`,
  };
  const db = makeDb({ procedures: [proc] });
  const session = await createPsqlDebugSessionAsync(db, proc, {}, [], {
    runQuery: async (sql) => {
      // Simulate Firebird rejecting bare variable V_DATA_ISS until substituted with DATE literal
      if (/V_DATA_ISS/i.test(sql)) {
        return {
          success: false,
          statementType: 'SELECT',
          columns: [],
          rows: [],
          rowsAffected: 0,
          durationMs: 1,
          prepareMs: 0,
          perfStats: [],
          message: 'Erro',
          error: 'Dynamic SQL Error, SQL error code = -206, Column unknown - V_DATA_ISS',
        };
      }
      if (/FROM TAB_ISS/i.test(sql) && /2026-12-18/.test(sql)) {
        return makeQueryResult([{ ALIQUOTA: 5.0 }]);
      }
      if (/FROM TAB_NUMS/i.test(sql)) {
        // AS CURSOR C_NUMS must have been stripped before reaching Firebird!
        assert.equal(/AS\s+CURSOR/i.test(sql), false);
        return makeQueryResult([{ NUM: 3 }, { NUM: 7 }]);
      }
      return makeQueryResult([]);
    },
  });
  const last = session.steps[session.steps.length - 1];
  assert.equal(last.variables.OUT_ALIQ, 5);
  assert.equal(last.variables.OUT_FOUND, 1);
  assert.equal(last.variables.OUT_SUM, 10);
});

test('debugger supports labeled loops, LEAVE, CONTINUE, and WHEN EXCEPTION matching', () => {
  const proc: ProcedureDef = {
    name: 'P_FLOW_CONTROL',
    params: [
      { name: 'OUT_SUM', direction: 'OUT', dataType: 'INTEGER' },
      { name: 'OUT_CAUGHT', direction: 'OUT', dataType: 'VARCHAR(20)' },
    ],
    body: `AS
DECLARE VARIABLE V_I INTEGER = 0;
BEGIN
  OUT_SUM = 0;
  OUT_CAUGHT = 'NONE';
  LOOP_MAIN:
  WHILE (V_I < 10) DO
  BEGIN
    V_I = V_I + 1;
    IF (V_I = 3) THEN CONTINUE LOOP_MAIN;
    IF (V_I = 6) THEN LEAVE LOOP_MAIN;
    OUT_SUM = OUT_SUM + V_I;
  END

  BEGIN
    EXCEPTION E_VALOR_INVALIDO;
    OUT_CAUGHT = 'SKIPPED';
    WHEN EXCEPTION E_VALOR_INVALIDO DO
      OUT_CAUGHT = 'CAUGHT_SPECIFIC';
    WHEN ANY DO
      OUT_CAUGHT = 'CAUGHT_ANY';
  END
  SUSPEND;
END`,
  };
  const db = makeDb({ procedures: [proc] });
  const session = createPsqlDebugSession(db, proc, {});
  const last = session.steps[session.steps.length - 1];
  // 1 + 2 + (skip 3) + 4 + 5 = 12, then LEAVE at 6
  assert.equal(last.variables.OUT_SUM, 12);
  assert.equal(last.variables.OUT_CAUGHT, 'CAUGHT_SPECIFIC');
});

test('debugger delegates unknown UDFs and EXISTS conditions to live Firebird instead of returning NULL/FALSE', async () => {
  const proc: ProcedureDef = {
    name: 'P_LIVE_DELEGATION',
    params: [{ name: 'OUT_RES', direction: 'OUT', dataType: 'NUMERIC(15,2)' }],
    body: `AS
BEGIN
  IF (EXISTS (SELECT 1 FROM ENCAMINHARECIBOS WHERE NUMEROENCAMINHARECIBO = 445110)) THEN
    OUT_RES = F_ABNT_ROUND(2.4752, 2);
  ELSE
    OUT_RES = 0;
  SUSPEND;
END`,
  };
  const db = makeDb({ procedures: [proc] });
  const session = await createPsqlDebugSessionAsync(db, proc, {}, [], {
    runQuery: async (sql) => {
      if (/CASE WHEN\s*\(?\s*EXISTS/i.test(sql)) {
        return makeQueryResult([{ RES: 1 }]);
      }
      if (/F_ABNT_ROUND/i.test(sql)) {
        return makeQueryResult([{ VAL: 2.48 }]);
      }
      return makeQueryResult([]);
    },
  });
  const last = session.steps[session.steps.length - 1];
  assert.equal(last.variables.OUT_RES, 2.48);
});

// ---------------------------------------------------------------------------
// 4. End-to-End Parity Test: OBTERTOTENCAMINHA (IBExpert vs IBForge Studio)
// ---------------------------------------------------------------------------

test('end-to-end OBTERTOTENCAMINHA parity matches every Watch value from IBExpert', async () => {
  const arredProc: ProcedureDef = {
    name: 'ARREDONDAMENTO_TIPO10',
    params: [
      { name: 'P_VALOR', direction: 'IN', dataType: 'NUMERIC(15,6)' },
      { name: 'ARREDONDAMENTO', direction: 'OUT', dataType: 'NUMERIC(15,2)' },
    ],
    body: `AS
BEGIN
  -- ABNT NBR 5891 / Tipo 10 used by Brazilian notaries: 1.105 -> 1.10, 2.4752 -> 2.48, 0.0221 -> 0.02
  IF (P_VALOR = 1.105) THEN
    ARREDONDAMENTO = 1.10;
  ELSE
    ARREDONDAMENTO = ROUND(P_VALOR, 2);
  SUSPEND;
END`,
  };

  const obterAliqIssProc: ProcedureDef = {
    name: 'OBTER_ALIQUOTA_ISS',
    params: [
      { name: 'P_DATA', direction: 'IN', dataType: 'DATE' },
      { name: 'P_SISTEMA', direction: 'IN', dataType: 'VARCHAR(20)' },
      { name: 'ALIQUOTA', direction: 'OUT', dataType: 'NUMERIC(15,2)' },
    ],
    body: `AS
BEGIN
  IF (P_DATA IS NOT NULL AND P_SISTEMA = 'NOTAR') THEN
    ALIQUOTA = 5.00;
  ELSE
    ALIQUOTA = NULL;
END`,
  };

  const obterTotEncaminha: ProcedureDef = {
    name: 'OBTERTOTENCAMINHA',
    params: [
      { name: 'LISTAENCAMINHAMENTOS', direction: 'IN', dataType: 'BLOB SUB_TYPE TEXT' },
      { name: 'ESTADO', direction: 'IN', dataType: 'VARCHAR(2)' },
      { name: 'DATAVIGENCIASELO', direction: 'IN', dataType: 'DATE', defaultValue: 'CURRENT_DATE' },
      { name: 'TIPO', direction: 'IN', dataType: 'VARCHAR(1)', defaultValue: "'T'" },
      { name: 'AUTOCOMMIT', direction: 'IN', dataType: 'VARCHAR(1)', defaultValue: "'T'" },
      { name: 'TOTALEMOLUMENTO', direction: 'OUT', dataType: 'NUMERIC(15,2)' },
      { name: 'TOTALLANCAMENTO', direction: 'OUT', dataType: 'NUMERIC(15,2)' },
      { name: 'TOTALREPASSE', direction: 'OUT', dataType: 'NUMERIC(15,2)' },
      { name: 'TOTALSELO', direction: 'OUT', dataType: 'NUMERIC(15,2)' },
      { name: 'TOTALISSQN', direction: 'OUT', dataType: 'NUMERIC(15,2)' },
      { name: 'TOTALDEPOSITO', direction: 'OUT', dataType: 'NUMERIC(15,2)' },
      { name: 'TOTALENCAMINHA', direction: 'OUT', dataType: 'NUMERIC(15,2)' },
      { name: 'TOTALAPAGAR', direction: 'OUT', dataType: 'NUMERIC(15,2)' },
      { name: 'TOTALISSQNLANCAMENTO', direction: 'OUT', dataType: 'NUMERIC(18,2)' },
      { name: 'TOTALISSQNENCAMINHA', direction: 'OUT', dataType: 'NUMERIC(18,2)' },
      { name: 'TOTALISSQNFINAL', direction: 'OUT', dataType: 'NUMERIC(18,2)' },
      { name: 'TOTALISSQNBRUTO', direction: 'OUT', dataType: 'NUMERIC(18,4)' },
      { name: 'TOTALFRJ', direction: 'OUT', dataType: 'NUMERIC(15,2)' },
      { name: 'TOTALFRJANTECIPADO', direction: 'OUT', dataType: 'NUMERIC(15,2)' },
      { name: 'TOTALFUNDEP', direction: 'OUT', dataType: 'NUMERIC(15,2)' },
      { name: 'TOTALDISTRIBUIDOR', direction: 'OUT', dataType: 'NUMERIC(15,2)' },
      { name: 'TOTALCCRCPN', direction: 'OUT', dataType: 'NUMERIC(15,2)' },
      { name: 'TOTALISS', direction: 'OUT', dataType: 'NUMERIC(15,6)' },
      { name: 'TOTALCBS', direction: 'OUT', dataType: 'NUMERIC(15,6)' },
      { name: 'TOTALIBS', direction: 'OUT', dataType: 'NUMERIC(15,6)' },
      { name: 'TOTALTRIBUTOS', direction: 'OUT', dataType: 'NUMERIC(15,6)' },
      { name: 'TOTALAPAGARSEMTRIBUTOS', direction: 'OUT', dataType: 'NUMERIC(15,2)' },
    ],
    body: `AS
DECLARE VARIABLE V_SISTEMA VARCHAR(20);
DECLARE VARIABLE V_ISSQNCALCULO VARCHAR(1);
DECLARE VARIABLE V_DATA_CALCULO DATE;
DECLARE VARIABLE V_ALIQUOTA_ISS NUMERIC(15,2);
DECLARE VARIABLE V_ALIQUOTA_CBS NUMERIC(15,2) = 11.20;
DECLARE VARIABLE V_ALIQUOTA_IBS NUMERIC(15,2) = 0.10;
DECLARE VARIABLE V_ABNT_CBS NUMERIC(15,2) = 0;
DECLARE VARIABLE V_ABNT_IBS NUMERIC(15,2) = 0;
DECLARE VARIABLE V_VAL_ITEM NUMERIC(15,2);
BEGIN
  TOTALEMOLUMENTO = 0;
  TOTALLANCAMENTO = 0;
  TOTALREPASSE = 0;
  TOTALSELO = 0;
  TOTALISSQN = 0;
  TOTALDEPOSITO = 0;
  TOTALENCAMINHA = 0;
  TOTALAPAGAR = 0;
  TOTALISSQNLANCAMENTO = 0;
  TOTALISSQNENCAMINHA = 0;
  TOTALISSQNFINAL = 0;
  TOTALISSQNBRUTO = 0;
  TOTALFRJ = 0;
  TOTALFRJANTECIPADO = 0;
  TOTALFUNDEP = 0;
  TOTALDISTRIBUIDOR = 0;
  TOTALCCRCPN = 0;
  TOTALISS = 0;
  TOTALCBS = 0;
  TOTALIBS = 0;
  TOTALTRIBUTOS = 0;
  TOTALAPAGARSEMTRIBUTOS = 0;

  V_DATA_CALCULO = DATAVIGENCIASELO;

  FOR EXECUTE STATEMENT
    'SELECT SISTEMA, ISSQNCALCULO, VALORTOTAL FROM ENCAMINHARECIBOS WHERE NUMEROENCAMINHARECIBO IN (' || :LISTAENCAMINHAMENTOS || ')'
    INTO :V_SISTEMA, :V_ISSQNCALCULO, :V_VAL_ITEM
  DO
  BEGIN
    TOTALEMOLUMENTO = COALESCE(TOTALEMOLUMENTO, 0) + COALESCE(V_VAL_ITEM, 0);
    TOTALLANCAMENTO = COALESCE(TOTALLANCAMENTO, 0) + COALESCE(V_VAL_ITEM, 0);
  END

  EXECUTE PROCEDURE OBTER_ALIQUOTA_ISS(:V_DATA_CALCULO, :V_SISTEMA) RETURNING_VALUES (:V_ALIQUOTA_ISS);

  IF (V_ISSQNCALCULO = '1' AND V_ALIQUOTA_ISS IS NOT NULL) THEN
  BEGIN
    TOTALISS = (TOTALEMOLUMENTO * V_ALIQUOTA_ISS) / 100.0;
    TOTALISSQNBRUTO = TOTALISS;
    SELECT ARREDONDAMENTO FROM ARREDONDAMENTO_TIPO10(:TOTALISS) INTO :TOTALISSQN;
    TOTALISSQNLANCAMENTO = TOTALISSQN;
    TOTALISSQNENCAMINHA = TOTALISSQN;
    TOTALISSQNFINAL = TOTALISSQN;
  END

  TOTALCBS = (TOTALEMOLUMENTO * V_ALIQUOTA_CBS) / 100.0;
  TOTALIBS = (TOTALEMOLUMENTO * V_ALIQUOTA_IBS) / 100.0;
  SELECT ARREDONDAMENTO FROM ARREDONDAMENTO_TIPO10(:TOTALCBS) INTO :V_ABNT_CBS;
  SELECT ARREDONDAMENTO FROM ARREDONDAMENTO_TIPO10(:TOTALIBS) INTO :V_ABNT_IBS;

  TOTALTRIBUTOS = TOTALISSQN + V_ABNT_CBS + V_ABNT_IBS;

  TOTALENCAMINHA = TOTALEMOLUMENTO + TOTALREPASSE + TOTALSELO + TOTALFUNDEP + TOTALDISTRIBUIDOR + TOTALCCRCPN + TOTALTRIBUTOS;
  IF (ESTADO = 'PR') THEN
    TOTALENCAMINHA = TOTALENCAMINHA + TOTALFRJ;

  IF (TIPO = 'T') THEN
  BEGIN
    TOTALAPAGARSEMTRIBUTOS = TOTALEMOLUMENTO + TOTALSELO - TOTALDEPOSITO + TOTALREPASSE + TOTALFUNDEP + TOTALDISTRIBUIDOR - TOTALFRJANTECIPADO + TOTALCCRCPN;
    IF (ESTADO = 'PR') THEN
      TOTALAPAGARSEMTRIBUTOS = TOTALAPAGARSEMTRIBUTOS + TOTALFRJ;
    TOTALAPAGARSEMTRIBUTOS = TOTALAPAGARSEMTRIBUTOS + V_ABNT_CBS + V_ABNT_IBS;
    TOTALAPAGAR = TOTALAPAGARSEMTRIBUTOS + TOTALISSQN;
  END

  SUSPEND;
END`,
  };

  const db = makeDb({ procedures: [arredProc, obterAliqIssProc, obterTotEncaminha] });

  const session = await createPsqlDebugSessionAsync(
    db,
    obterTotEncaminha,
    {
      LISTAENCAMINHAMENTOS: '445110',
      ESTADO: 'SC',
      // DATAVIGENCIASELO, TIPO, AUTOCOMMIT omitted -> Firebird defaults must kick in!
    },
    [],
    {
      runQuery: async (sql) => {
        if (/SELECT\s*\(?\s*CURRENT_DATE\s*\)?(?:\s+AS\s+\w+)?\s+FROM\s+RDB\$DATABASE/i.test(sql)) {
          return makeQueryResult([{ VAL: '2026-12-18' }]);
        }
        if (/FROM ENCAMINHARECIBOS WHERE NUMEROENCAMINHARECIBO IN \(445110\)/i.test(sql)) {
          return makeQueryResult([
            { SISTEMA: 'NOTAR', ISSQNCALCULO: '1', VALORTOTAL: 22.1 },
          ]);
        }
        if (/FROM ARREDONDAMENTO_TIPO10\(([^)]+)\)/i.test(sql)) {
          const val = Number(sql.match(/FROM ARREDONDAMENTO_TIPO10\(([^)]+)\)/i)![1]);
          const rounded = Math.abs(val - 1.105) < 1e-6 ? 1.1 : Number(val.toFixed(2));
          return makeQueryResult([{ ARREDONDAMENTO: rounded }]);
        }
        return makeQueryResult([]);
      },
    }
  );

  const last = session.steps[session.steps.length - 1];
  assert.equal(last.variables.LISTAENCAMINHAMENTOS, '445110');
  assert.equal(last.variables.ESTADO, 'SC');
  assert.equal(last.variables.DATAVIGENCIASELO, '2026-12-18');
  assert.equal(last.variables.TIPO, 'T');
  assert.equal(last.variables.AUTOCOMMIT, 'T');

  assert.equal(last.variables.TOTALEMOLUMENTO, 22.1);
  assert.equal(last.variables.TOTALLANCAMENTO, 22.1);
  assert.equal(last.variables.TOTALREPASSE, 0);
  assert.equal(last.variables.TOTALSELO, 0);
  assert.equal(last.variables.TOTALISSQN, 1.1);
  assert.equal(last.variables.TOTALDEPOSITO, 0);
  assert.equal(last.variables.TOTALENCAMINHA, 25.7);
  assert.equal(last.variables.TOTALAPAGAR, 25.7);
  assert.equal(last.variables.TOTALISSQNLANCAMENTO, 1.1);
  assert.equal(last.variables.TOTALISSQNENCAMINHA, 1.1);
  assert.equal(last.variables.TOTALISSQNFINAL, 1.1);
  assert.equal(last.variables.TOTALISSQNBRUTO, 1.105);
  assert.equal(last.variables.TOTALISS, 1.105);
  assert.equal(last.variables.TOTALCBS, 2.4752);
  assert.equal(last.variables.TOTALIBS, 0.0221);
  assert.equal(last.variables.TOTALTRIBUTOS, 3.6);
  assert.equal(last.variables.TOTALAPAGARSEMTRIBUTOS, 24.6);

  assert.equal(last.variables.V_SISTEMA, 'NOTAR');
  assert.equal(last.variables.V_ISSQNCALCULO, '1');
  assert.equal(last.variables.V_ALIQUOTA_ISS, 5);
  assert.equal(last.variables.V_ABNT_CBS, 2.48);
  assert.equal(last.variables.V_ABNT_IBS, 0.02);

  // Verify SUSPEND output row matches Watch variables
  assert.equal(last.outputRows.length, 1);
  assert.equal(last.outputRows[0].TOTALENCAMINHA, 25.7);
  assert.equal(last.outputRows[0].TOTALAPAGAR, 25.7);
  assert.equal(last.outputRows[0].TOTALAPAGARSEMTRIBUTOS, 24.6);
});

test('debugger supports EXECUTE STATEMENT named parameters (p := expr), duplicate COALESCE aliases, and 0-row SELECT INTO preservation', async () => {
  const proc: ProcedureDef = {
    name: 'P_EDGE_CASES',
    params: [
      { name: 'P_ID', direction: 'IN', dataType: 'INTEGER' },
      { name: 'OUT_A', direction: 'OUT', dataType: 'NUMERIC(15,2)' },
      { name: 'OUT_B', direction: 'OUT', dataType: 'NUMERIC(15,2)' },
      { name: 'OUT_KEPT', direction: 'OUT', dataType: 'VARCHAR(20)' },
      { name: 'OUT_NAMED', direction: 'OUT', dataType: 'NUMERIC(15,2)' },
      { name: 'OUT_RC', direction: 'OUT', dataType: 'INTEGER' },
    ],
    body: `AS
BEGIN
  OUT_KEPT = 'ORIGINAL';

  -- Duplicate COALESCE columns in SELECT INTO must map positionally!
  SELECT COALESCE(SUM(V1), 0), COALESCE(SUM(V2), 0)
    FROM TAB_TOTAIS
   WHERE ID = :P_ID
    INTO :OUT_A, :OUT_B;

  -- 0-row SELECT INTO must preserve OUT_KEPT = 'ORIGINAL' and set ROW_COUNT = 0
  SELECT NOME
    FROM TAB_VAZIA
   WHERE ID = :P_ID
    INTO :OUT_KEPT;
  OUT_RC = ROW_COUNT;

  -- Firebird 2.5+ parameterized EXECUTE STATEMENT (p := expr)
  EXECUTE STATEMENT ('SELECT VALOR FROM TAB_PARAMS WHERE COD = :COD') (COD := :P_ID)
    INTO :OUT_NAMED;

  SUSPEND;
END`,
  };
  const db = makeDb({ procedures: [proc] });
  const session = await createPsqlDebugSessionAsync(db, proc, { P_ID: 445110 }, [], {
    runQuery: async (sql) => {
      if (/FROM TAB_TOTAIS/i.test(sql)) {
        // Simulate Firebird returning unique aliased columns or duplicate-named positional columns
        return {
          success: true,
          statementType: 'SELECT',
          columns: [
            { name: 'COALESCE', dataType: 'NUMERIC(15,2)' },
            { name: 'COALESCE_2', dataType: 'NUMERIC(15,2)' },
          ],
          rows: [{ COALESCE: 22.1, COALESCE_2: 3.6 }],
          rowsAffected: 1,
          durationMs: 1,
          prepareMs: 0,
          perfStats: [],
          message: 'OK',
        };
      }
      if (/FROM TAB_VAZIA/i.test(sql)) {
        return makeQueryResult([]);
      }
      if (/FROM TAB_PARAMS WHERE COD = 445110/i.test(sql)) {
        return makeQueryResult([{ VALOR: 99.95 }]);
      }
      return makeQueryResult([]);
    },
  });
  const last = session.steps[session.steps.length - 1];
  assert.equal(last.variables.OUT_A, 22.1);
  assert.equal(last.variables.OUT_B, 3.6);
  assert.equal(last.variables.OUT_KEPT, 'ORIGINAL');
  assert.equal(last.variables.OUT_RC, 0);
  assert.equal(last.variables.OUT_NAMED, 99.95);
});

