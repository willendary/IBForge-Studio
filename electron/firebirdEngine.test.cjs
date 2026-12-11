'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const engine = require('./firebirdEngine.cjs');

test('splitFirebirdScript separates statements and honors SET TERM', () => {
  const script = `
    CREATE SEQUENCE GEN_X;
    SET TERM ^ ;
    CREATE TRIGGER TRG_X FOR T
    ACTIVE BEFORE INSERT POSITION 0
    AS
    BEGIN
      NEW.ID = NEXT VALUE FOR GEN_X;
    END^
    SET TERM ; ^
    INSERT INTO T (ID) VALUES (1);
  `;
  const statements = engine.splitFirebirdScript(script);
  assert.equal(statements.length, 3);
  assert.match(statements[0], /CREATE SEQUENCE GEN_X/);
  assert.match(statements[1], /CREATE TRIGGER/);
  assert.match(statements[1], /END$/);
  assert.match(statements[2], /INSERT INTO T/);
});

test('splitFirebirdScript ignores semicolons inside strings and comments', () => {
  const statements = engine.splitFirebirdScript(
    "SELECT 'a;b' FROM RDB$DATABASE;\n-- comment ;\nSELECT 2 FROM RDB$DATABASE;"
  );
  assert.equal(statements.length, 2);
  assert.match(statements[0], /'a;b'/);
});

test('typeNameFromField maps Firebird field metadata to SQL types', () => {
  assert.equal(
    engine.typeNameFromField({
      RDB$FIELD_TYPE: 37,
      RDB$CHARACTER_LENGTH: 120,
      RDB$FIELD_LENGTH: 480,
    }),
    'VARCHAR(120)'
  );
  assert.equal(
    engine.typeNameFromField({
      RDB$FIELD_TYPE: 8,
      RDB$FIELD_PRECISION: 9,
      RDB$FIELD_SCALE: -2,
    }),
    'NUMERIC(9,2)'
  );
  assert.equal(engine.typeNameFromField({ RDB$FIELD_TYPE: 35 }), 'TIMESTAMP');
  assert.equal(
    engine.typeNameFromField({ RDB$FIELD_TYPE: 261, RDB$FIELD_SUB_TYPE: 1 }),
    'BLOB SUB_TYPE TEXT'
  );
});

test('sqlLiteral escapes quotes and NULL', () => {
  assert.equal(engine.sqlLiteral("O'Brien"), "'O''Brien'");
  assert.equal(engine.sqlLiteral(null), 'NULL');
  assert.equal(engine.sqlLiteral(false), 'FALSE');
});

test('quoteIdentifier doubles quotes', () => {
  assert.equal(engine.quoteIdentifier('MINHA"TABELA'), '"MINHA""TABELA"');
});

test('normalizeRows produces IPC structuredClone-safe rows for binary BLOB functions and buffers', () => {
  const blobReaderFn = (cb) => cb(null, null);
  const bigBuf = Buffer.alloc(16384, 0x41);
  const rows = engine.normalizeRows([
    {
      ID: 1,
      BINARY_BLOB: blobReaderFn,
      LARGE_BUF: bigBuf,
      SMALL_BUF: Buffer.from('ok'),
      CREATED_AT: new Date('2026-01-01T00:00:00.000Z'),
      BIG: 1234567890123456789n,
      SYM: Symbol('x'),
    },
  ]);

  const cloned = structuredClone(rows);
  assert.equal(cloned[0].ID, 1);
  assert.equal(cloned[0].BINARY_BLOB, '[BLOB]');
  assert.equal(cloned[0].LARGE_BUF, '[BLOB 16384 bytes]');
  assert.equal(cloned[0].SMALL_BUF, Buffer.from('ok').toString('base64'));
  assert.equal(cloned[0].CREATED_AT, '2026-01-01T00:00:00.000Z');
  assert.equal(cloned[0].BIG, '1234567890123456789');
  assert.equal(cloned[0].SYM, 'Symbol(x)');
});

test('applyDefaultSelectLimit appends ROWS 1 TO N+1 only to unbounded SELECTs', () => {
  const simple = engine.applyDefaultSelectLimit('SELECT * FROM recibos;', 500);
  assert.equal(simple.appliedLimit, 500);
  assert.equal(simple.sql, 'SELECT * FROM recibos\nROWS 1 TO 501');

  const withFirst = engine.applyDefaultSelectLimit('SELECT FIRST 50 * FROM recibos;', 500);
  assert.equal(withFirst.appliedLimit, null);
  assert.equal(withFirst.sql, 'SELECT FIRST 50 * FROM recibos');

  const withRows = engine.applyDefaultSelectLimit('SELECT * FROM recibos ROWS 1 TO 100', 500);
  assert.equal(withRows.appliedLimit, null);

  const dml = engine.applyDefaultSelectLimit("UPDATE recibos SET status = 'A' WHERE id = 1;", 500);
  assert.equal(dml.appliedLimit, null);
});

test('sortByName orders Firebird metadata alphabetically (case-insensitive and natural numeric)', () => {
  const unsorted = [
    { name: 'RECIBOS' },
    { name: 'caixas' },
    { name: 'ATENDIMENTOS_10' },
    { name: 'ATENDIMENTOS_2' },
    { name: 'CLIENTES' },
  ];
  const sorted = engine.sortByName(unsorted);
  assert.deepEqual(
    sorted.map((item) => item.name),
    ['ATENDIMENTOS_2', 'ATENDIMENTOS_10', 'caixas', 'CLIENTES', 'RECIBOS']
  );
  // Original array must remain untouched
  assert.equal(unsorted[0].name, 'RECIBOS');
});

test('buildOptions enables dateStrings to prevent local/UTC timezone drift on DATE columns (#24)', () => {
  const opts = engine.buildOptions(
    { server: '127.0.0.1', port: 3050, filePath: 'C:\\db\\erp.fdb' },
    { username: 'SYSDBA', password: 'masterkey' }
  );
  assert.equal(opts.dateStrings, true);
});

test('splitFirebirdScript keeps EXECUTE BLOCK together without SET TERM', () => {
  const script = `EXECUTE BLOCK AS
DECLARE V_BASE INTEGER;
DECLARE V_NUM INTEGER;
BEGIN
  SELECT COALESCE(MAX(NUMERO), 0) FROM ENCAMINHARECIBOS INTO :V_BASE;
  WHILE (V_BASE > 0) DO
  BEGIN
    V_BASE = CASE WHEN V_BASE > 10 THEN V_BASE - 10 ELSE V_BASE - 1 END;
  END
END`;
  const statements = engine.splitFirebirdScript(script);
  assert.equal(statements.length, 1);
  assert.match(statements[0], /INTO :V_BASE/);
  assert.match(statements[0], /END$/);
});

test('splitFirebirdScript still separates statements after an EXECUTE BLOCK', () => {
  const script = `EXECUTE BLOCK AS
DECLARE V_X INTEGER;
BEGIN
  V_X = 1;
END;
SELECT 1 FROM RDB$DATABASE;
COMMIT;`;
  const statements = engine.splitFirebirdScript(script);
  assert.equal(statements.length, 3);
  assert.match(statements[0], /^EXECUTE BLOCK/);
  assert.match(statements[1], /^SELECT 1/);
  assert.equal(statements[2], 'COMMIT');
});


