import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifySqlOperation,
  computeSqlFingerprint,
  splitFirebirdStatements,
  verifyApprovedSqlExecution,
} from './aiSqlSafety';

test('classifies pure read-only SELECT and CTE queries as CATEGORY_1_READ', () => {
  const simple = classifySqlOperation('SELECT FIRST 50 ID, NOME FROM CLIENTES ORDER BY ID');
  assert.equal(simple.category, 'CATEGORY_1_READ');
  assert.equal(simple.requiresConfirmation, false);
  assert.equal(simple.requiresTypedObjectName, false);

  const cte = classifySqlOperation(`
    -- Consulta com comentário contendo DROP TABLE CLIENTES
    WITH RECURSIVE ARVORE AS (
      SELECT ID, PAI_ID FROM CATEGORIAS WHERE PAI_ID IS NULL
      UNION ALL
      SELECT c.ID, c.PAI_ID FROM CATEGORIAS c JOIN ARVORE a ON a.ID = c.PAI_ID
    )
    SELECT * FROM ARVORE WHERE NOME <> 'DELETE FROM CLIENTES'
  `);
  assert.equal(cte.category, 'CATEGORY_1_READ');
  assert.equal(cte.requiresConfirmation, false);
});

test('classifies INSERT, UPDATE with WHERE, DELETE with WHERE, CREATE/ALTER, and EXECUTE PROCEDURE as CATEGORY_2_MUTATE', () => {
  const ins = classifySqlOperation("INSERT INTO CLIENTES (ID, NOME) VALUES (1, 'Ana')");
  assert.equal(ins.category, 'CATEGORY_2_MUTATE');
  assert.equal(ins.requiresConfirmation, true);
  assert.equal(ins.requiresTypedObjectName, false);
  assert.equal(ins.targetObject, 'CLIENTES');

  const updWhere = classifySqlOperation("UPDATE CLIENTES SET ATIVO = 'S' WHERE ID = 42");
  assert.equal(updWhere.category, 'CATEGORY_2_MUTATE');
  assert.equal(updWhere.requiresTypedObjectName, false);

  const delWhere = classifySqlOperation('DELETE FROM PEDIDOS WHERE STATUS = \'CANCELADO\' AND ID = 99');
  assert.equal(delWhere.category, 'CATEGORY_2_MUTATE');
  assert.equal(delWhere.requiresTypedObjectName, false);

  const alterProc = classifySqlOperation(`
    CREATE OR ALTER PROCEDURE SP_TESTE (P_ID INTEGER)
    AS
    BEGIN
      UPDATE CLIENTES SET ATIVO = 'S' WHERE ID = :P_ID;
    END
  `);
  assert.equal(alterProc.category, 'CATEGORY_2_MUTATE');
  assert.equal(alterProc.targetObject, 'SP_TESTE');

  const execProc = classifySqlOperation('EXECUTE PROCEDURE SP_FECHAR_MES(2026, 12)');
  assert.equal(execProc.category, 'CATEGORY_2_MUTATE');
  assert.equal(execProc.targetObject, 'SP_FECHAR_MES');
});

test('classifies DROP, TRUNCATE, DELETE without WHERE, UPDATE without WHERE, and RECREATE TABLE as CATEGORY_3_DESTRUCTIVE', () => {
  const dropTbl = classifySqlOperation('DROP TABLE "NOTAS_FISCAIS";');
  assert.equal(dropTbl.category, 'CATEGORY_3_DESTRUCTIVE');
  assert.equal(dropTbl.requiresTypedObjectName, true);
  assert.equal(dropTbl.targetObject, 'NOTAS_FISCAIS');

  const dropProc = classifySqlOperation('DROP PROCEDURE SP_OBSOLETA;');
  assert.equal(dropProc.category, 'CATEGORY_3_DESTRUCTIVE');
  assert.equal(dropProc.targetObject, 'SP_OBSOLETA');

  const delAll = classifySqlOperation('DELETE FROM LOG_ACESSOS;');
  assert.equal(delAll.category, 'CATEGORY_3_DESTRUCTIVE');
  assert.equal(delAll.targetObject, 'LOG_ACESSOS');

  const delTautology = classifySqlOperation('DELETE FROM LOG_ACESSOS WHERE 1 = 1;');
  assert.equal(delTautology.category, 'CATEGORY_3_DESTRUCTIVE');
  assert.equal(delTautology.targetObject, 'LOG_ACESSOS');

  const updAll = classifySqlOperation('UPDATE PRODUTOS SET PRECO = 0');
  assert.equal(updAll.category, 'CATEGORY_3_DESTRUCTIVE');
  assert.equal(updAll.targetObject, 'PRODUTOS');

  const alterDrop = classifySqlOperation('ALTER TABLE CLIENTES DROP CPF;');
  assert.equal(alterDrop.category, 'CATEGORY_3_DESTRUCTIVE');
  assert.equal(alterDrop.targetObject, 'CLIENTES');

  const recreateTbl = classifySqlOperation('RECREATE TABLE TEMP_CALC (ID INTEGER);');
  assert.equal(recreateTbl.category, 'CATEGORY_3_DESTRUCTIVE');
  assert.equal(recreateTbl.targetObject, 'TEMP_CALC');
});

test('detects multi-statement smuggling and escalates to highest risk', () => {
  const smuggled = classifySqlOperation('SELECT * FROM CLIENTES; DROP TABLE CLIENTES;');
  assert.equal(smuggled.category, 'CATEGORY_3_DESTRUCTIVE');
  assert.equal(smuggled.isMultiStatement, true);
  assert.equal(smuggled.statementCount, 2);
  assert.equal(smuggled.targetObject, 'CLIENTES');

  const twoSelects = classifySqlOperation('SELECT 1 FROM RDB$DATABASE; SELECT 2 FROM RDB$DATABASE;');
  assert.equal(twoSelects.isMultiStatement, true);
  assert.equal(twoSelects.category, 'CATEGORY_2_MUTATE');
  assert.equal(twoSelects.requiresConfirmation, true);
});

test('splits Firebird SET TERM blocks cleanly without breaking on internal semicolons', () => {
  const script = `
    SET TERM ^ ;
    CREATE OR ALTER PROCEDURE SP_A
    AS
    DECLARE VARIABLE V_X INTEGER;
    BEGIN
      V_X = 1;
      V_X = V_X + 1;
    END^
    SET TERM ; ^
  `;
  const stmts = splitFirebirdStatements(script);
  assert.equal(stmts.length, 1);
  const cls = classifySqlOperation(script);
  assert.equal(cls.category, 'CATEGORY_2_MUTATE');
  assert.equal(cls.isMultiStatement, false);
  assert.equal(cls.targetObject, 'SP_A');
});

test('verifyApprovedSqlExecution blocks modified SQL and enforces exact typed object name for Category 3', () => {
  const originalSql = 'DROP TABLE CLIENTES;';
  const cls = classifySqlOperation(originalSql);

  // Modified SQL after approval -> BLOCKED
  const tampered = verifyApprovedSqlExecution({
    sqlToExecute: 'DROP TABLE PEDIDOS;',
    approvedFingerprint: cls.sqlFingerprint,
    classification: cls,
    typedConfirmation: 'CLIENTES',
  });
  assert.equal(tampered.ok, false);
  assert.match(tampered.error || '', /alterado após a aprovação/i);

  // Wrong typed confirmation -> BLOCKED
  const wrongName = verifyApprovedSqlExecution({
    sqlToExecute: originalSql,
    approvedFingerprint: cls.sqlFingerprint,
    classification: cls,
    typedConfirmation: 'CLIENTE',
  });
  assert.equal(wrongName.ok, false);

  // Exact typed confirmation (case-insensitive) -> ALLOWED
  const valid = verifyApprovedSqlExecution({
    sqlToExecute: originalSql,
    approvedFingerprint: cls.sqlFingerprint,
    classification: cls,
    typedConfirmation: 'clientes',
  });
  assert.equal(valid.ok, true);
  assert.equal(computeSqlFingerprint(originalSql), cls.sqlFingerprint);
});
