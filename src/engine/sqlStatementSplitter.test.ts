import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { splitSqlStatementsWithRanges, resolveSqlToExecute } from './sqlStatementSplitter';

describe('sqlStatementSplitter — SET TERM & EXECUTE BLOCK', () => {
  it('handles glued SET TERM ^; and SET TERM ;^ around EXECUTE BLOCK with nested BEGIN/END', () => {
    const script = `set term ^;
execute block as
  declare v_valor numeric(15,2) = 222.80; -- ALTERE AQUI
  declare v_qtd integer = 2;
  declare v_base integer;
  declare v_i integer;
begin
  select coalesce(max(numeroencaminharecibo), 0)
    from encaminharecibos
   into :v_base;

  v_i = 0;
  while (v_i < v_qtd) do
  begin
    v_i = v_i + 1;
    insert into encaminharecibos (numeroencaminharecibo) values (:v_base + :v_i);
  end
end^
set term ;^
commit;`;

    const spans = splitSqlStatementsWithRanges(script);
    assert.equal(spans.length, 2, 'Should produce EXECUTE BLOCK and COMMIT');
    assert.ok(spans[0].sql.startsWith('execute block as'));
    assert.ok(spans[0].sql.endsWith('end'), 'Custom terminator ^ must not remain attached');
    assert.ok(!spans[0].sql.endsWith('^'));
    assert.equal(spans[1].sql.toLowerCase(), 'commit');
  });

  it('handles spaced SET TERM ^ ; and SET TERM ; ^ with CREATE OR ALTER TRIGGER', () => {
    const script = `SET TERM ^ ;
CREATE OR ALTER TRIGGER TRG_TESTE FOR CLIENTES BEFORE INSERT AS
BEGIN
  IF (NEW.ID IS NULL) THEN
    NEW.ID = GEN_ID(GEN_CLIENTES, 1);
END ^
SET TERM ; ^
SELECT * FROM CLIENTES;`;

    const spans = splitSqlStatementsWithRanges(script);
    assert.equal(spans.length, 2);
    assert.ok(spans[0].sql.startsWith('CREATE OR ALTER TRIGGER TRG_TESTE'));
    assert.ok(spans[0].sql.endsWith('END'));
    assert.equal(spans[1].sql, 'SELECT * FROM CLIENTES');
  });

  it('ignores semicolons and custom terminators inside strings and comments', () => {
    const script = `SET TERM !!;
EXECUTE BLOCK AS
DECLARE S VARCHAR(50);
BEGIN
  -- comment with !! and ;
  /* block comment with !! and ; */
  S = 'literal with !! and ; inside';
END!!
SET TERM ;!!
SELECT 'a;b' FROM RDB$DATABASE;`;

    const spans = splitSqlStatementsWithRanges(script);
    assert.equal(spans.length, 2);
    assert.ok(spans[0].sql.includes("'literal with !! and ; inside'"));
    assert.ok(spans[0].sql.endsWith('END'));
    assert.equal(spans[1].sql, "SELECT 'a;b' FROM RDB$DATABASE");
  });

  it('resolves cursor inside EXECUTE BLOCK and selection cleanly', () => {
    const script = `SELECT 1 FROM RDB$DATABASE;\nEXECUTE BLOCK AS\nBEGIN\n  INSERT INTO T VALUES (1);\nEND;\nSELECT 2 FROM RDB$DATABASE;`;
    const cursorInBlock = script.indexOf('INSERT INTO');
    const target = resolveSqlToExecute(script, cursorInBlock, cursorInBlock);
    assert.equal(target.mode, 'STATEMENT_AT_CURSOR');
    assert.equal(target.statementIndex, 1);
    assert.ok(target.sql.startsWith('EXECUTE BLOCK'));
    assert.ok(target.sql.endsWith('END'));
  });

  it('keeps EXECUTE BLOCK with DECLARE VARIABLE and INSERTs together without SET TERM (user regression)', () => {
    const script = `execute block
as
declare variable NumeroEncaminhaReciboentrada integer;
declare variable dataentrada date;
begin
  dataentrada = current_date;
  NumeroEncaminhaReciboentrada = gen_id(NUMERORECIBOENCAMINHA,1);
  INSERT INTO ENCAMINHARECIBOS (NUMEROENCAMINHARECIBO, DATACRIACAO)
  VALUES (:NumeroEncaminhaReciboentrada, :dataentrada);
  INSERT INTO ENCAMINHALANCAMENTOS (NUMEROENCAMINHARECIBO, NROLANCAMENTO)
  VALUES (:NumeroEncaminhaReciboentrada, 1);
end`;

    const spans = splitSqlStatementsWithRanges(script);
    assert.equal(spans.length, 1, 'EXECUTE BLOCK without SET TERM must stay 1 statement');
    assert.match(spans[0].sql, /^execute block/i);
    assert.match(spans[0].sql, /declare variable dataentrada date;/i);
    assert.match(spans[0].sql, /INSERT INTO ENCAMINHALANCAMENTOS/i);
    assert.match(spans[0].sql, /end$/i);
  });

  it('keeps EXECUTE BLOCK with Firebird 3+ local DECLARE FUNCTION intact and separates following SELECT', () => {
    const script = `EXECUTE BLOCK AS
DECLARE FUNCTION F_DOBRO(X INT) RETURNS INT AS
BEGIN
  RETURN X * 2;
END
DECLARE VARIABLE V_R INT;
BEGIN
  V_R = F_DOBRO(21);
END;
SELECT 1 FROM RDB$DATABASE;`;

    const spans = splitSqlStatementsWithRanges(script);
    assert.equal(spans.length, 2);
    assert.match(spans[0].sql, /DECLARE VARIABLE V_R INT;/);
    assert.match(spans[0].sql, /V_R = F_DOBRO\(21\);/);
    assert.equal(spans[1].sql, 'SELECT 1 FROM RDB$DATABASE');
  });

  it('keeps CREATE OR ALTER PROCEDURE with DECLARE VARIABLE together without SET TERM and does not affect DROP/ALTER TABLE', () => {
    const script = `CREATE OR ALTER PROCEDURE P_DEMO (A INT)
RETURNS (B INT)
AS
DECLARE VARIABLE V_TMP INT;
BEGIN
  V_TMP = A + 1;
  B = V_TMP;
  SUSPEND;
END;
DROP PROCEDURE P_OLD;
SELECT CAST(1 AS INT) FROM RDB$DATABASE;`;

    const spans = splitSqlStatementsWithRanges(script);
    assert.equal(spans.length, 3);
    assert.match(spans[0].sql, /^CREATE OR ALTER PROCEDURE P_DEMO/);
    assert.match(spans[0].sql, /DECLARE VARIABLE V_TMP INT;/);
    assert.equal(spans[1].sql, 'DROP PROCEDURE P_OLD');
    assert.equal(spans[2].sql, 'SELECT CAST(1 AS INT) FROM RDB$DATABASE');
  });
});
