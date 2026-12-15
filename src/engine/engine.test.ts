import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialDatabases } from './seedData';
import { executeSql, executeScript, executeStoredProcedure, splitFirebirdScript } from './sqlEngine';
import { extractDatabaseMetadata, generateTableDDL, getTableDependencies } from './ddlGenerator';
import { compareDatabases, compareTableData, buildSyncScript } from './comparer';
import { IBEBLOCK_TEMPLATES, runIbeBlock } from './ibeblock';
import { createPsqlDebugSession, createPsqlDebugSessionAsync } from './psqlDebugger';
import { tokenizeSqlByLine } from './sqlHighlighter';
import {
  buildDropObjectDdl,
  formatFolderBreadcrumb,
  normalizeStoredFolders,
} from './databaseProfile';
import {
  buildAllGridDmlStatements,
  detectEditableGridTarget,
  formatTemporalDisplay,
  parseEditedCellInput,
  parseFirebirdTemporalInput,
  toFirebirdSqlLiteral,
} from './gridEditEngine';
import { resolveSqlToExecute, splitSqlStatementsWithRanges } from './sqlStatementSplitter';
import { extractQueryAliases, getSqlCompletions, isCursorInStringOrComment } from './sqlAutocomplete';
import { rowsToSqlInserts } from '../utils/exportUtils';

test('SELECT with LEFT JOIN, GROUP BY, aggregates, and ORDER BY works accurately', () => {
  const [prod] = createInitialDatabases();
  const res = executeSql(
    prod,
    `SELECT c.NOME, COUNT(p.ID) AS QTD, SUM(p.VALOR_TOTAL) AS TOTAL
       FROM CLIENTES c
       LEFT JOIN PEDIDOS p ON p.CLIENTE_ID = c.ID
      WHERE c.ATIVO = 'S'
      GROUP BY c.NOME
      ORDER BY TOTAL DESC`
  );
  assert.equal(res.success, true, res.error);
  assert.equal(res.rows.length, 5);
  assert.equal(res.rows[0].NOME, 'Distribuidora Horizonte S/A');
  assert.equal(res.rows[0].QTD, 2);
  assert.equal(res.rows[0].TOTAL, 65450);
  assert.ok(res.plan?.planText.includes('PLAN'));
});

test('Firebird-specific syntax: FIRST/SKIP, CONTAINING, RDB$RELATIONS, GEN_ID', () => {
  const [prod] = createInitialDatabases();

  const firstRes = executeSql(prod, `SELECT FIRST 2 SKIP 1 NOME FROM CLIENTES ORDER BY ID ASC`);
  assert.equal(firstRes.success, true, firstRes.error);
  assert.equal(firstRes.rows.length, 2);
  assert.equal(firstRes.rows[0].NOME, 'Distribuidora Horizonte S/A');

  const contRes = executeSql(prod, `SELECT ID, NOME FROM CLIENTES WHERE NOME CONTAINING 'araucária'`);
  assert.equal(contRes.success, true, contRes.error);
  assert.equal(contRes.rows.length, 1);
  assert.equal(contRes.rows[0].ID, 1);

  const sysRes = executeSql(prod, `SELECT RDB$RELATION_NAME FROM RDB$RELATIONS WHERE RDB$RELATION_TYPE = 0`);
  assert.equal(sysRes.success, true, sysRes.error);
  assert.equal(sysRes.rows.length, 6);

  const genRes = executeSql(prod, `SELECT GEN_ID(GEN_CLIENTES_ID, 0) AS ATUAL FROM RDB$DATABASE`);
  assert.equal(genRes.success, true, genRes.error);
  assert.equal(genRes.rows[0].ATUAL, 6);
});

test('INSERT fires BEFORE INSERT generator trigger and AFTER INSERT audit trigger', () => {
  const [prod] = createInitialDatabases();
  const insCliente = executeSql(
    prod,
    `INSERT INTO CLIENTES (NOME, CNPJ, CIDADE, UF, LIMITE_CREDITO) VALUES ('Nova Empresa Teste', '11.222.333/0001-44', 'Curitiba', 'PR', 30000)`
  );
  assert.equal(insCliente.success, true, insCliente.error);
  const db1 = insCliente.mutatedDatabase!;
  const clientes = db1.tables.find((t) => t.name === 'CLIENTES')!;
  assert.equal(clientes.rows.length, 7);
  assert.equal(clientes.rows[6].ID, 7); // Assigned by TRG_CLIENTES_BI

  const insPedido = executeSql(
    db1,
    `INSERT INTO PEDIDOS (CLIENTE_ID, DATA_PEDIDO, STATUS, VALOR_TOTAL, VENDEDOR) VALUES (7, '2026-04-01', 'ABERTO', 9500, 'Ana Paula Costa')`
  );
  assert.equal(insPedido.success, true, insPedido.error);
  const db2 = insPedido.mutatedDatabase!;
  const audit = db2.tables.find((t) => t.name === 'AUDITORIA_LOG')!;
  assert.equal(audit.rows.length, 6); // Audit row created by TRG_PEDIDOS_AUDIT_AIU
  assert.equal(audit.rows[5].TABELA, 'PEDIDOS');
});

test('DELETE enforces Foreign Key integrity and rejects referenced parent rows', () => {
  const [prod] = createInitialDatabases();
  const delRes = executeSql(prod, `DELETE FROM CLIENTES WHERE ID = 1`);
  assert.equal(delRes.success, false);
  assert.match(delRes.error || '', /integridade referencial/i);
});

test('Stored Procedures execute both via EXECUTE PROCEDURE and selectable SELECT', () => {
  const [prod] = createInitialDatabases();
  const procRes = executeStoredProcedure(prod, 'SP_RESUMO_CLIENTE', { P_CLIENTE_ID: 2 });
  assert.equal(procRes.success, true, procRes.error);
  assert.equal(procRes.rows.length, 1);
  assert.equal(procRes.rows[0].O_NOME, 'Distribuidora Horizonte S/A');
  assert.equal(procRes.rows[0].O_QTD_PEDIDOS, 2);
  assert.equal(procRes.rows[0].O_TOTAL_COMPRAS, 65450);

  const selProc = executeSql(prod, `SELECT * FROM SP_TOP_VENDEDORES`);
  assert.equal(selProc.success, true, selProc.error);
  assert.equal(selProc.rows.length, 3);
});

test('Script Executive parses SET TERM ^ ; blocks and applies DDL + DML', () => {
  const [prod] = createInitialDatabases();
  const script = `
    CREATE SEQUENCE GEN_NOTAS_ID;
    CREATE TABLE NOTAS (
      ID INTEGER NOT NULL PRIMARY KEY,
      TITULO VARCHAR(100) NOT NULL
    );
    SET TERM ^ ;
    CREATE OR ALTER TRIGGER TRG_NOTAS_BI FOR NOTAS
    ACTIVE BEFORE INSERT POSITION 0
    AS
    BEGIN
      IF (NEW.ID IS NULL) THEN
        NEW.ID = GEN_ID(GEN_NOTAS_ID, 1);
    END^
    SET TERM ; ^
    INSERT INTO NOTAS (TITULO) VALUES ('Primeira nota');
    COMMIT WORK;
  `;
  const stmts = splitFirebirdScript(script);
  assert.equal(stmts.length, 5);

  const run = executeScript(prod, script);
  assert.equal(run.success, true);
  const notas = run.mutatedDatabase.tables.find((t) => t.name === 'NOTAS');
  assert.ok(notas);
  assert.equal(notas.rows.length, 1);
  assert.equal(notas.rows[0].ID, 1);
});

test('DDL extractor and Dependency Analyzer produce valid Firebird scripts', () => {
  const [prod] = createInitialDatabases();
  const ddl = generateTableDDL(prod.tables.find((t) => t.name === 'PEDIDOS')!, prod);
  assert.ok(ddl.includes('CREATE TABLE PEDIDOS'));
  assert.ok(ddl.includes('FOREIGN KEY (CLIENTE_ID) REFERENCES CLIENTES'));
  assert.ok(ddl.includes('TRG_PEDIDOS_BI'));

  const fullMeta = extractDatabaseMetadata(prod, {
    includeHeader: true,
    includeDomains: true,
    includeGenerators: true,
    includeExceptions: true,
    includeTables: true,
    includeViews: true,
    includeProcedures: true,
    includeTriggers: true,
    includeFunctions: true,
    includePackages: true,
    includeRoles: true,
    includeGrants: true,
    includeData: true,
  });
  assert.ok(fullMeta.includes('CREATE DOMAIN DM_VALOR'));
  assert.ok(fullMeta.includes('INSERT INTO CLIENTES'));
  assert.ok(fullMeta.includes('GRANT SELECT'));

  const deps = getTableDependencies(prod, 'CLIENTES');
  assert.ok(deps.dependedBy.some((d) => d.name === 'PEDIDOS'));
  assert.ok(deps.dependedBy.some((d) => d.name === 'VW_VENDAS_POR_CLIENTE'));
});

test('Database Structure Comparer and Table Data Comparer detect diffs and emit sync SQL', () => {
  const [prod, homolog] = createInitialDatabases();
  const diffs = compareDatabases(prod, homolog);
  assert.ok(diffs.length >= 6);
  assert.ok(diffs.some((d) => d.objectType === 'DOMAIN' && d.objectName === 'DM_OBS'));
  assert.ok(diffs.some((d) => d.objectType === 'TABLE' && d.objectName === 'PARAMETROS_SISTEMA'));
  assert.ok(diffs.some((d) => d.objectType === 'TRIGGER' && d.objectName === 'TRG_PEDIDOS_AUDIT_AIU'));

  const syncSql = buildSyncScript(diffs, prod.alias, homolog.alias);
  assert.ok(syncSql.includes('COMMIT WORK;'));

  const dataDiffs = compareTableData(prod, homolog, 'CLIENTES');
  assert.ok(dataDiffs.some((d) => d.status === 'INSERT' && d.pkKey === '6'));
  assert.ok(dataDiffs.some((d) => d.status === 'UPDATE' && d.pkKey === '2'));
  assert.ok(dataDiffs.some((d) => d.status === 'DELETE' && d.pkKey === '7'));
});

test('IBEBlock executes export-csv template and generates real CSV file', () => {
  const [prod] = createInitialDatabases();
  const res = runIbeBlock(prod, IBEBLOCK_TEMPLATES[0].code);
  assert.equal(res.success, true);
  assert.equal(res.exportedFiles.length, 1);
  assert.equal(res.exportedFiles[0].filename, 'clientes_ativos.csv');
  assert.ok(res.exportedFiles[0].content.includes('Metalúrgica Araucária Ltda'));
  assert.equal(res.variables.V_COUNT, 5);
});

test('PSQL Debugger generates step-by-step execution frames with watch variables', () => {
  const [prod] = createInitialDatabases();
  const proc = prod.procedures.find((p) => p.name === 'SP_RESUMO_CLIENTE')!;
  const session = createPsqlDebugSession(prod, proc, { P_CLIENTE_ID: 2 });
  assert.equal(session.error, undefined);
  assert.ok(session.steps.length >= 6);
  const lastStep = session.steps[session.steps.length - 1];
  assert.equal(lastStep.variables.O_NOME, 'Distribuidora Horizonte S/A');
  assert.equal(lastStep.variables.O_LIMITE_DISPONIVEL, 74550);
  assert.equal(lastStep.outputRows.length, 1);
});

test('PSQL Debugger supports nested IF/ELSE, WHILE, comments, changedVars and live async runQuery', async () => {
  const [prod] = createInitialDatabases();
  const customProc = {
    name: 'SP_TESTE_DEBUG',
    params: [
      { name: 'P_LIMITE', direction: 'IN' as const, dataType: 'INTEGER' },
      { name: 'O_TOTAL', direction: 'OUT' as const, dataType: 'INTEGER' },
    ],
    body: `/* comentario
       multilinha */
DECLARE VARIABLE V_I INTEGER = 0;
BEGIN
  O_TOTAL = 0; -- zera acumulador
  WHILE (V_I < P_LIMITE) DO
  BEGIN
    V_I = V_I + 1;
    IF (V_I = 2) THEN
    BEGIN
      O_TOTAL = O_TOTAL + 10;
    END
    ELSE
    BEGIN
      O_TOTAL = O_TOTAL + 1;
    END
  END
  FOR SELECT ID, VALOR FROM RECIBOS INTO :V_I, :O_TOTAL DO
  BEGIN
    O_TOTAL = O_TOTAL + V_I;
    SUSPEND;
  END
END`,
  };

  const session = await createPsqlDebugSessionAsync(
    prod,
    customProc,
    { P_LIMITE: 3 },
    [],
    {
      runQuery: async () => ({
        success: true,
        statementType: 'SELECT',
        columns: [
          { name: 'ID', dataType: 'INTEGER' },
          { name: 'VALOR', dataType: 'INTEGER' },
        ],
        rows: [
          { ID: 5, VALOR: 100 },
          { ID: 7, VALOR: 200 },
        ],
        rowsAffected: 2,
        message: '2 registro(s)',
        durationMs: 1,
        prepareMs: 0,
        perfStats: [],
      }),
    }
  );

  assert.equal(session.error, undefined);
  assert.equal(session.usedRealDatabase, true);
  const lastStep = session.steps[session.steps.length - 1];
  assert.equal(lastStep.outputRows.length, 2);
  assert.equal(lastStep.outputRows[0].O_TOTAL, 105);
  assert.equal(lastStep.outputRows[1].O_TOTAL, 207);
  assert.ok(session.steps.some((s) => s.changedVars?.includes('O_TOTAL')));
});

test('SQL/PSQL highlighter classifies keywords, datatypes, builtins, params, comments, strings, numbers and preserves exact text', () => {
  const sample = [
    '-- consulta de teste',
    '/* comentario',
    '   multilinha */',
    "DECLARE VARIABLE V_NOME VARCHAR(60) = 'O''Brien';",
    'SELECT LEFT(r.NOME, 10), COALESCE(:P_ID, 0), 123.45',
    '  FROM RDB$RELATIONS r',
    '  LEFT JOIN MON$STATEMENTS m ON m.MON$ATTACHMENT_ID = :V_ATT',
    ' WHERE r.RDB$SYSTEM_FLAG = 0;',
  ].join('\n');

  const lines = tokenizeSqlByLine(sample);
  assert.equal(lines.length, 8);
  // Exact character fidelity is mandatory for overlay alignment
  const reconstructed = lines.map((line) => line.map((t) => t.value).join('')).join('\n');
  assert.equal(reconstructed, sample);

  assert.equal(lines[0][0].type, 'comment');
  assert.equal(lines[1][0].type, 'comment');
  assert.equal(lines[2][0].type, 'comment');

  const declLine = lines[3];
  assert.ok(declLine.some((t) => t.value === 'DECLARE' && t.type === 'keyword'));
  assert.ok(declLine.some((t) => t.value === 'VARCHAR' && t.type === 'datatype'));
  assert.ok(declLine.some((t) => t.value === "'O''Brien'" && t.type === 'string'));

  const selectLine = lines[4];
  assert.ok(selectLine.some((t) => t.value === 'SELECT' && t.type === 'keyword'));
  assert.ok(selectLine.some((t) => t.value === 'LEFT' && t.type === 'builtin'));
  assert.ok(selectLine.some((t) => t.value === 'COALESCE' && t.type === 'builtin'));
  assert.ok(selectLine.some((t) => t.value === ':P_ID' && t.type === 'parameter'));
  assert.ok(selectLine.some((t) => t.value === '123.45' && t.type === 'number'));

  const fromLine = lines[5];
  assert.ok(fromLine.some((t) => t.value === 'RDB$RELATIONS' && t.type === 'systemObject'));

  const joinLine = lines[6];
  assert.ok(joinLine.some((t) => t.value === 'LEFT' && t.type === 'keyword'));
  assert.ok(joinLine.some((t) => t.value === 'MON$STATEMENTS' && t.type === 'systemObject'));
  assert.ok(joinLine.some((t) => t.value === ':V_ATT' && t.type === 'parameter'));
});

test('PSQL Debugger handles CASE..END inside SELECT INTO, typed NULLs, unaliased MAX(), IN AUTONOMOUS TRANSACTION, and WHEN ANY DO', async () => {
  const [prod] = createInitialDatabases();
  const executedSqls: string[] = [];
  const complexProc = {
    name: 'SP_CASE_AND_AUTONOMOUS',
    params: [
      { name: 'TIPO', dataType: 'VARCHAR(1)', direction: 'IN' as const },
      { name: 'O_A', dataType: 'NUMERIC(15,2)', direction: 'OUT' as const },
      { name: 'O_B', dataType: 'NUMERIC(15,2)', direction: 'OUT' as const },
      { name: 'O_FLAG', dataType: 'VARCHAR(1)', direction: 'OUT' as const },
    ],
    body: [
      "DECLARE VARIABLE V_TMP INTEGER = 0;",
      "BEGIN",
      "  SELECT",
      "    CASE :TIPO",
      "      WHEN 'T' THEN 10",
      "      ELSE 20",
      "    END AS VAL_A,",
      "    MAX(COALESCE(X.V1, 0)),",
      "    MAX(COALESCE(X.V2, 0))",
      "  FROM TABELA_TESTE X",
      "  INTO :V_TMP, :O_A, :O_B;",
      "  IF (V_TMP = 20) THEN",
      "  BEGIN",
      "    IN AUTONOMOUS TRANSACTION DO",
      "    BEGIN",
      "      UPDATE TABELA_TESTE SET V1 = :O_A;",
      "    END",
      "    O_FLAG = 'T';",
      "    WHEN ANY DO BEGIN END",
      "  END",
      "  SUSPEND;",
      "END",
    ].join('\n'),
  };

  const session = await createPsqlDebugSessionAsync(
    prod,
    complexProc,
    { TIPO: null },
    [],
    {
      runQuery: async (sql) => {
        executedSqls.push(sql);
        // Must cast typed NULL so Firebird accepts `CASE CAST(NULL AS VARCHAR(1))`
        assert.match(sql, /CAST\(NULL AS VARCHAR\(1\)\)/i);
        // Must give unique aliases to the two unaliased MAX(...) expressions
        assert.match(sql, /AS __DBG_COL_1/i);
        assert.match(sql, /AS __DBG_COL_2/i);
        return {
          success: true,
          statementType: 'SELECT',
          columns: [
            { name: 'VAL_A', dataType: 'INTEGER' },
            { name: '__DBG_COL_1', dataType: 'NUMERIC(15,2)' },
            { name: '__DBG_COL_2', dataType: 'NUMERIC(15,2)' },
          ],
          rows: [{ VAL_A: 20, __DBG_COL_1: 111.5, __DBG_COL_2: 222.75 }],
          rowsAffected: 1,
          message: '1 registro(s)',
          durationMs: 1,
          prepareMs: 0,
          perfStats: [],
        };
      },
    }
  );

  assert.equal(session.error, undefined);
  assert.equal(executedSqls.length, 1);
  // Must step well past the SELECT..CASE..END all the way through IN AUTONOMOUS TRANSACTION to SUSPEND
  assert.ok(session.steps.length >= 6);
  const lastStep = session.steps[session.steps.length - 1];
  assert.equal(lastStep.statement, 'SUSPEND');
  assert.equal(lastStep.outputRows.length, 1);
  assert.equal(lastStep.outputRows[0].O_A, 111.5);
  assert.equal(lastStep.outputRows[0].O_B, 222.75);
  assert.equal(lastStep.outputRows[0].O_FLAG, 'T');
});

test('Database folders normalize cycles/orphans and build hierarchical breadcrumbs', () => {
  const normalized = normalizeStoredFolders([
    { id: 'f1', name: 'Clientes', color: 'amber' },
    { id: 'f2', name: 'Sul', parentId: 'f1', color: 'blue' },
    { id: 'f3', name: 'Porto Alegre', parentId: 'f2' },
    { id: 'f-orphan', name: 'Orfã', parentId: 'inexistente' },
    { id: 'f-cyc-a', name: 'Ciclo A', parentId: 'f-cyc-b' },
    { id: 'f-cyc-b', name: 'Ciclo B', parentId: 'f-cyc-a' },
  ]);

  assert.equal(normalized.length, 6);
  assert.equal(formatFolderBreadcrumb('f3', normalized), 'Clientes / Sul / Porto Alegre');
  assert.equal(normalized.find((f) => f.id === 'f-orphan')?.parentId, undefined);
  assert.equal(normalized.find((f) => f.id === 'f-cyc-a')?.parentId, undefined);
});

test('Editable SQL grid detects single-table PK, blocks JOIN/GROUP BY, parses pt-BR numbers/dates, and builds safe DML', () => {
  const [prod] = createInitialDatabases();
  const clientes = prod.tables.find((t) => t.name === 'CLIENTES')!;
  const cols = clientes.columns.map((c) => ({ name: c.name, dataType: c.dataType }));

  const target = detectEditableGridTarget('SELECT FIRST 50 * FROM CLIENTES c WHERE c.ATIVO = \'S\'', prod, cols);
  assert.ok(target);
  assert.equal(target.tableName, 'CLIENTES');
  assert.equal(target.keyMode, 'PRIMARY_KEY');
  assert.deepEqual(target.keyColumns, ['ID']);

  // JOIN and GROUP BY must remain read-only
  assert.equal(
    detectEditableGridTarget('SELECT c.ID FROM CLIENTES c LEFT JOIN PEDIDOS p ON p.CLIENTE_ID = c.ID', prod, [{ name: 'ID', dataType: 'INTEGER' }]),
    null
  );
  assert.equal(
    detectEditableGridTarget('SELECT UF, COUNT(*) FROM CLIENTES GROUP BY UF', prod, [{ name: 'UF', dataType: 'CHAR(2)' }]),
    null
  );

  // pt-BR numeric & date input parsing
  assert.deepEqual(parseEditedCellInput('1.234,56', 'NUMERIC(15,2)'), { value: 1234.56 });
  assert.deepEqual(parseEditedCellInput('18/01/2008', 'DATE'), { value: '2008-01-18' });
  assert.deepEqual(parseEditedCellInput('18/01/2008 14:30', 'TIMESTAMP'), { value: '2008-01-18 14:30:00' });
  assert.ok(parseEditedCellInput('abc', 'INTEGER').error);
  assert.equal(toFirebirdSqlLiteral("O'Brien", 'VARCHAR(60)'), "'O''Brien'");

  // Build UPDATE + INSERT + DELETE batch
  const stmts = buildAllGridDmlStatements(
    target,
    [
      { ID: 1, NOME: 'Antigo', UF: 'SP' },
      { ID: 2, NOME: 'Remover', UF: 'RS' },
    ],
    { 0: { NOME: "Novo 'Cliente'", UF: null } },
    [
      {
        tempId: 'n1',
        values: { NOME: 'Inserido', UF: 'SC', LIMITE_CREDITO: 5000.5 },
        touched: new Set(['NOME', 'UF', 'LIMITE_CREDITO']),
      },
    ],
    new Set([1])
  );

  assert.equal(stmts.length, 3);
  assert.equal(stmts[0].kind, 'DELETE');
  assert.equal(stmts[0].sql, 'DELETE FROM "CLIENTES" WHERE "ID" = 2;');
  assert.equal(stmts[1].kind, 'UPDATE');
  assert.equal(stmts[1].sql, 'UPDATE "CLIENTES" SET "NOME" = \'Novo \'\'Cliente\'\'\', "UF" = NULL WHERE "ID" = 1;');
  assert.equal(stmts[2].kind, 'INSERT');
  assert.equal(
    stmts[2].sql,
    'INSERT INTO "CLIENTES" ("NOME", "UF", "LIMITE_CREDITO") VALUES (\'Inserido\', \'SC\', 5000.5);'
  );
});

test('SQL statement splitter resolves explicit selection, cursor statement among multiple queries, and PSQL BEGIN..END blocks', () => {
  const multiSql = [
    '-- consulta 1',
    "SELECT * FROM RECIBOS WHERE TALAORECIBO = 'A;B';",
    '',
    'SELECT * FROM CLIENTES WHERE ID = 10;',
    '',
    'EXECUTE BLOCK RETURNS (X INTEGER) AS',
    'BEGIN',
    '  X = 1;',
    '  SUSPEND;',
    'END;',
  ].join('\n');

  const spans = splitSqlStatementsWithRanges(multiSql);
  assert.equal(spans.length, 3);
  assert.equal(spans[0].sql, "SELECT * FROM RECIBOS WHERE TALAORECIBO = 'A;B'");
  assert.equal(spans[1].sql, 'SELECT * FROM CLIENTES WHERE ID = 10');
  assert.match(spans[2].sql, /^EXECUTE BLOCK[\s\S]+SUSPEND;\nEND$/);

  // 1. Explicit selection executes ONLY the selected fragment (even a partial subquery)
  const subStart = multiSql.indexOf('SELECT * FROM CLIENTES');
  const subEnd = subStart + 'SELECT * FROM CLIENTES'.length;
  const selTarget = resolveSqlToExecute(multiSql, subStart, subEnd);
  assert.equal(selTarget.mode, 'SELECTION');
  assert.equal(selTarget.sql, 'SELECT * FROM CLIENTES');

  // 2. No selection, cursor inside 2nd query -> runs only 2nd query
  const cursorIn2 = multiSql.indexOf('WHERE ID = 10') + 3;
  const cur2Target = resolveSqlToExecute(multiSql, cursorIn2, cursorIn2);
  assert.equal(cur2Target.mode, 'STATEMENT_AT_CURSOR');
  assert.equal(cur2Target.statementIndex, 1);
  assert.equal(cur2Target.totalStatements, 3);
  assert.equal(cur2Target.sql, 'SELECT * FROM CLIENTES WHERE ID = 10');

  // 3. No selection, cursor inside EXECUTE BLOCK internal semicolon -> runs entire EXECUTE BLOCK
  const cursorInBlock = multiSql.indexOf('X = 1;') + 2;
  const blockTarget = resolveSqlToExecute(multiSql, cursorInBlock, cursorInBlock);
  assert.equal(blockTarget.mode, 'STATEMENT_AT_CURSOR');
  assert.equal(blockTarget.statementIndex, 2);
  assert.match(blockTarget.sql, /^EXECUTE BLOCK/);

  // 4. Cursor right after ';' of statement 1 -> runs statement 1
  const afterSemi1 = spans[0].terminatorEnd;
  const semi1Target = resolveSqlToExecute(multiSql, afterSemi1, afterSemi1);
  assert.equal(semi1Target.statementIndex, 0);
});

test('SQL autocomplete resolves aliases (r.), auto-suggests while typing, honors Ctrl+Space, and ignores strings/comments', () => {
  const [prod] = createInitialDatabases();

  // 1. Alias resolution after dot (SELECT * FROM CLIENTES c WHERE c.)
  const aliasSql = 'SELECT * FROM CLIENTES c LEFT JOIN PEDIDOS p ON p.CLIENTE_ID = c.ID WHERE c.';
  const aliasRes = getSqlCompletions(aliasSql, aliasSql.length, prod);
  assert.ok(aliasRes);
  assert.equal(aliasRes.context, 'QUALIFIED');
  assert.equal(aliasRes.qualifier, 'CLIENTES');
  assert.ok(aliasRes.items.some((i) => i.label === 'ID' && i.isPrimaryKey));
  assert.ok(aliasRes.items.some((i) => i.label === 'NOME'));
  assert.ok(!aliasRes.items.some((i) => i.label === 'VALOR_TOTAL')); // belongs to PEDIDOS, not CLIENTES

  // 2. Prefix filter after dot (p.val)
  const prefixDotSql = 'SELECT * FROM PEDIDOS p WHERE p.val';
  const prefixDotRes = getSqlCompletions(prefixDotSql, prefixDotSql.length, prod);
  assert.ok(prefixDotRes);
  assert.equal(prefixDotRes.items[0].label, 'VALOR_TOTAL');
  assert.equal(prefixDotRes.replaceStart, prefixDotSql.length - 3);

  // 3. Table context after FROM (both typing 1 char and manual Ctrl+Space with 0 chars)
  const fromEmptySql = 'SELECT * FROM ';
  assert.equal(getSqlCompletions(fromEmptySql, fromEmptySql.length, prod, { manual: false }), null);
  const fromManualRes = getSqlCompletions(fromEmptySql, fromEmptySql.length, prod, { manual: true });
  assert.ok(fromManualRes);
  assert.equal(fromManualRes.context, 'TABLE');
  assert.ok(fromManualRes.items.some((i) => i.label === 'CLIENTES' && i.kind === 'TABLE'));

  const fromTypingSql = 'SELECT * FROM cl';
  const fromTypingRes = getSqlCompletions(fromTypingSql, fromTypingSql.length, prod, { manual: false });
  assert.ok(fromTypingRes);
  assert.equal(fromTypingRes.items[0].label, 'CLIENTES');

  // 4. Multiple statements isolated: alias 'r' in statement 2 resolves PEDIDOS, not CLIENTES from statement 1
  const twoStmts = 'SELECT * FROM CLIENTES r;\nSELECT * FROM PEDIDOS r WHERE r.';
  const stmt2Res = getSqlCompletions(twoStmts, twoStmts.length, prod);
  assert.ok(stmt2Res);
  assert.equal(stmt2Res.qualifier, 'PEDIDOS');
  assert.ok(stmt2Res.items.some((i) => i.label === 'VALOR_TOTAL'));

  // 5. Never triggers inside strings or comments
  const inStr = "SELECT * FROM CLIENTES c WHERE c.NOME = 'c.";
  assert.equal(isCursorInStringOrComment(inStr, inStr.length), true);
  assert.equal(getSqlCompletions(inStr, inStr.length, prod, { manual: true }), null);

  const inComment = 'SELECT * FROM CLIENTES c -- c.';
  assert.equal(isCursorInStringOrComment(inComment, inComment.length), true);
  assert.equal(getSqlCompletions(inComment, inComment.length, prod, { manual: true }), null);

  // 6. PSQL variables via :prefix
  const psqlSql = 'BEGIN\n  V_TOTAL = :v_s';
  const psqlRes = getSqlCompletions(psqlSql, psqlSql.length, prod, {
    extraVariables: [{ name: 'V_SUBTOTAL', dataType: 'NUMERIC(15,2)', kind: 'VAR' }],
  });
  assert.ok(psqlRes);
  assert.equal(psqlRes.items[0].label, 'V_SUBTOTAL');
  assert.equal(psqlRes.items[0].kind, 'VARIABLE');

  // 7. Comma-join aliases
  const commaMap = extractQueryAliases('SELECT * FROM CLIENTES c, PEDIDOS AS p WHERE c.ID = p.CLIENTE_ID');
  assert.equal(commaMap.aliases.get('C'), 'CLIENTES');
  assert.equal(commaMap.aliases.get('P'), 'PEDIDOS');
});

test('buildDropObjectDdl generates safe Firebird DROP statements for all categories and protects system tables', () => {
  const [prod] = createInitialDatabases();
  prod.functions.push(
    { name: 'FN_PSQL_TEST', kind: 'PSQL', params: [], returnType: 'INTEGER' },
    { name: 'FN_UDF_TEST', kind: 'UDF', params: [], returnType: 'INTEGER' }
  );
  assert.equal(buildDropObjectDdl(prod, 'TABLE', 'RECIBOS'), 'DROP TABLE "RECIBOS";');
  assert.equal(buildDropObjectDdl(prod, 'VIEW', 'VW_ATIVOS'), 'DROP VIEW "VW_ATIVOS";');
  assert.equal(buildDropObjectDdl(prod, 'PROCEDURE', 'OBTERTOTAISRECIBO'), 'DROP PROCEDURE "OBTERTOTAISRECIBO";');
  assert.equal(buildDropObjectDdl(prod, 'TRIGGER', 'TRG_BI'), 'DROP TRIGGER "TRG_BI";');
  assert.equal(buildDropObjectDdl(prod, 'GENERATOR', 'GEN_ID_1'), 'DROP GENERATOR "GEN_ID_1";');
  assert.equal(buildDropObjectDdl(prod, 'DOMAIN', 'DM_VALOR'), 'DROP DOMAIN "DM_VALOR";');
  assert.equal(buildDropObjectDdl(prod, 'EXCEPTION', 'EX_ERRO'), 'DROP EXCEPTION "EX_ERRO";');
  assert.equal(buildDropObjectDdl(prod, 'FUNCTION', 'FN_PSQL_TEST'), 'DROP FUNCTION "FN_PSQL_TEST";');
  assert.equal(buildDropObjectDdl(prod, 'FUNCTION', 'FN_UDF_TEST'), 'DROP EXTERNAL FUNCTION "FN_UDF_TEST";');
  assert.equal(buildDropObjectDdl(prod, 'PACKAGE', 'PKG_FIN'), 'DROP PACKAGE "PKG_FIN";');
  assert.equal(buildDropObjectDdl(prod, 'ROLE', 'RDB_LEITOR'), 'DROP ROLE "RDB_LEITOR";');
  assert.equal(buildDropObjectDdl(prod, 'SYSTEM_TABLE', 'RDB$RELATIONS'), null);
});

test('rowsToSqlInserts and toFirebirdSqlLiteral emit Firebird-valid DATE/TIME/TIMESTAMP literals without ISO T/Z (#24)', () => {
  assert.equal(toFirebirdSqlLiteral('2027-01-01', 'DATE'), "DATE '2027-01-01'");
  assert.equal(toFirebirdSqlLiteral('2027-01-01T03:00:00.000Z', 'DATE'), "DATE '2027-01-01'");
  assert.equal(toFirebirdSqlLiteral('14:35:00.0000', 'TIME'), "TIME '14:35:00'");
  assert.equal(toFirebirdSqlLiteral('14:35:00.2500', 'TIME'), "TIME '14:35:00.25'");
  assert.equal(
    toFirebirdSqlLiteral('2026-12-09T19:20:00.000Z', 'TIMESTAMP'),
    "TIMESTAMP '2026-12-09 19:20:00'"
  );
  // VARCHAR holding ISO-like text must NOT be converted into a DATE/TIMESTAMP literal
  assert.equal(
    toFirebirdSqlLiteral('2026-12-09T19:20:00.000Z', 'VARCHAR(40)'),
    "'2026-12-09T19:20:00.000Z'"
  );

  const sql = rowsToSqlInserts(
    'TRIBUTOSESTADUAIS',
    ['ID', 'VIGENCIA_INICIO', 'HORA_ENVIO', 'ATUALIZADO_EM', 'OBS'],
    [
      {
        ID: 10,
        VIGENCIA_INICIO: '2027-01-01T03:00:00.000Z',
        HORA_ENVIO: '08:15:30.0000',
        ATUALIZADO_EM: '2026-12-09 19:20:00.5000',
        OBS: 'Teste OK',
      },
    ],
    {
      ID: 'INTEGER',
      VIGENCIA_INICIO: 'DATE',
      HORA_ENVIO: 'TIME',
      ATUALIZADO_EM: 'TIMESTAMP',
      OBS: 'VARCHAR(100)',
    }
  );
  assert.equal(
    sql,
    "INSERT INTO TRIBUTOSESTADUAIS (ID, VIGENCIA_INICIO, HORA_ENVIO, ATUALIZADO_EM, OBS) VALUES (10, DATE '2027-01-01', TIME '08:15:30', TIMESTAMP '2026-12-09 19:20:00.5', 'Teste OK');"
  );
  assert.equal(sql.includes('T03:00:00.000Z'), false);
});

test('IBExpert temporal parsing, validation, display and Firebird SQL literal emission', () => {
  const fixedNow = new Date(2026, 11, 15, 9, 30, 5); // 2026-12-15 09:30:05 local

  // Accepts DD/MM/YYYY, DD.MM.YYYY (Firebird/IBExpert dot), YYYY-MM-DD, 1-digit day/month
  assert.deepEqual(parseFirebirdTemporalInput('05/12/2026', 'DATE', fixedNow), { value: '2026-12-05' });
  assert.deepEqual(parseFirebirdTemporalInput('15.12.2026', 'DATE', fixedNow), { value: '2026-12-15' });
  assert.deepEqual(parseFirebirdTemporalInput('5/12/2026', 'DATE', fixedNow), { value: '2026-12-05' });
  assert.deepEqual(parseFirebirdTemporalInput('2026-12-15', 'DATE', fixedNow), { value: '2026-12-15' });
  assert.deepEqual(parseFirebirdTemporalInput('15.12.2026 22:30:45', 'TIMESTAMP', fixedNow), {
    value: '2026-12-15 22:30:45',
  });
  assert.deepEqual(parseFirebirdTemporalInput('9:05', 'TIME', fixedNow), { value: '09:05:00' });

  // Firebird temporal keywords (local time, never UTC)
  assert.deepEqual(parseFirebirdTemporalInput('TODAY', 'DATE', fixedNow), { value: '2026-12-15' });
  assert.deepEqual(parseFirebirdTemporalInput('YESTERDAY', 'DATE', fixedNow), { value: '2026-12-14' });
  assert.deepEqual(parseFirebirdTemporalInput('TOMORROW', 'DATE', fixedNow), { value: '2026-12-16' });
  assert.deepEqual(parseFirebirdTemporalInput('NOW', 'TIMESTAMP', fixedNow), { value: '2026-12-15 09:30:05' });
  assert.deepEqual(parseFirebirdTemporalInput('CURRENT_TIME', 'TIME', fixedNow), { value: '09:30:05' });

  // Calendar & clock validation rejects impossible dates/times
  assert.ok(parseFirebirdTemporalInput('31/02/2026', 'DATE', fixedNow).error);
  assert.ok(parseFirebirdTemporalInput('29/02/2025', 'DATE', fixedNow).error);
  assert.deepEqual(parseFirebirdTemporalInput('29/02/2024', 'DATE', fixedNow), { value: '2024-02-29' });
  assert.ok(parseFirebirdTemporalInput('25:10:00', 'TIME', fixedNow).error);

  // Never sends raw '05/12/2026' (which Firebird parses as MM/DD/YYYY = May 12)
  assert.equal(toFirebirdSqlLiteral('05/12/2026', 'DATE'), "DATE '2026-12-05'");
  assert.equal(toFirebirdSqlLiteral('15.12.2026', 'DATE'), "DATE '2026-12-15'");
  assert.equal(toFirebirdSqlLiteral('15/12/2026 22:30', 'TIMESTAMP'), "TIMESTAMP '2026-12-15 22:30:00'");

  // IBExpert PT-BR display format
  assert.equal(formatTemporalDisplay('2026-12-14', 'DATE'), '14/12/2026');
  assert.equal(formatTemporalDisplay('2026-12-14 22:30:00', 'TIMESTAMP'), '14/12/2026 22:30:00');
  assert.equal(formatTemporalDisplay('14:35:00', 'TIME'), '14:35:00');
});

test('PSQL debugger never shifts INTO variables on multiplication, COUNT(*), literals, implicit aliases, or 0-row SELECT INTO', async () => {
  const [prod] = createInitialDatabases();
  const capturedQueries: string[] = [];

  const proc = {
    name: 'SP_CALC_FRJ',
    params: [
      { name: 'P_DATA', dataType: 'DATE', direction: 'IN' as const },
      { name: 'TOTALFRJ', dataType: 'NUMERIC(15,2)', direction: 'OUT' as const },
      { name: 'DATA_MOV', dataType: 'DATE', direction: 'OUT' as const },
    ],
    body: [
      'DECLARE VARIABLE V_MULT NUMERIC(15,2);',
      'DECLARE VARIABLE V_BASE NUMERIC(15,2);',
      'DECLARE VARIABLE V_CNT INTEGER;',
      'DECLARE VARIABLE V_ZERO INTEGER;',
      'BEGIN',
      '  SELECT COALESCE(VALOR * ALIQUOTA, 0), COALESCE(BASE, 0), COUNT(*), 0, COALESCE(FRJ, 0) TOTALFRJ, DATA_EMISSAO',
      '  FROM TAB_MOV',
      '  WHERE DATA_EMISSAO = :P_DATA',
      '  INTO :V_MULT, :V_BASE, :V_CNT, :V_ZERO, :TOTALFRJ, :DATA_MOV;',
      '  SELECT 999 FROM TAB_VAZIA WHERE 1 = 0 INTO :TOTALFRJ;',
      '  SUSPEND;',
      'END',
    ].join('\n'),
  };

  const session = await createPsqlDebugSessionAsync(
    prod,
    proc,
    { P_DATA: '05/12/2026' },
    [],
    {
      runQuery: async (sql) => {
        capturedQueries.push(sql);
        if (/FROM\s+TAB_VAZIA/i.test(sql)) {
          return {
            success: true,
            statementType: 'SELECT',
            columns: [{ name: '__DBG_COL_0', dataType: 'INTEGER' }],
            rows: [],
            rowsAffected: 0,
            message: '0 registro(s)',
            durationMs: 1,
            prepareMs: 0,
            perfStats: [],
          };
        }
        // Assert unique aliasing was NOT aborted by `*` or `COUNT(*)` or implicit alias `TOTALFRJ` or literal `0`
        assert.match(sql, /AS __DBG_COL_0/);
        assert.match(sql, /AS __DBG_COL_1/);
        assert.match(sql, /AS __DBG_COL_2/);
        assert.match(sql, /AS __DBG_COL_3/);
        assert.doesNotMatch(sql, /TOTALFRJ\s+AS\s+__DBG_COL/);
        // Assert DD/MM/YYYY input parameter was bound as unambiguous Firebird DATE literal
        assert.match(sql, /DATE '2026-12-05'/);

        return {
          success: true,
          statementType: 'SELECT',
          columns: [
            { name: '__DBG_COL_0', dataType: 'NUMERIC(15,2)' },
            { name: '__DBG_COL_1', dataType: 'NUMERIC(15,2)' },
            { name: '__DBG_COL_2', dataType: 'INTEGER' },
            { name: '__DBG_COL_3', dataType: 'INTEGER' },
            { name: 'TOTALFRJ', dataType: 'NUMERIC(15,2)' },
            { name: 'DATA_EMISSAO', dataType: 'DATE' },
          ],
          rows: [
            {
              __DBG_COL_0: 50.25,
              __DBG_COL_1: 1000,
              __DBG_COL_2: 3,
              __DBG_COL_3: 0,
              TOTALFRJ: 125.5,
              DATA_EMISSAO: '2026-12-05',
            },
          ],
          rowsAffected: 1,
          message: '1 registro(s)',
          durationMs: 1,
          prepareMs: 0,
          perfStats: [],
        };
      },
    }
  );

  assert.equal(session.error, undefined);
  assert.ok(capturedQueries.length >= 2);
  const lastFrame = session.steps[session.steps.length - 1];
  // TOTALFRJ must keep its exact numeric value 125.5 (never shifted to DATA_EMISSAO and never wiped by 0-row SELECT INTO)
  assert.equal(lastFrame.variables.TOTALFRJ, 125.5);
  assert.equal(lastFrame.variables.DATA_MOV, '2026-12-05');
  assert.equal(lastFrame.variables.V_MULT, 50.25);
  assert.equal(lastFrame.variables.V_ZERO, 0);
  assert.equal(lastFrame.outputRows.length, 1);
  assert.equal(lastFrame.outputRows[0].TOTALFRJ, 125.5);
  assert.equal(lastFrame.outputRows[0].DATA_MOV, '2026-12-05');
});

