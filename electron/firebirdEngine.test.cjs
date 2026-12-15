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

test('buildOptions registers typeCast to decode DATE/TIME/TIMESTAMP without UTC timezone drift (#24)', () => {
  const opts = engine.buildOptions(
    { server: '127.0.0.1', port: 3050, filePath: 'C:\\db\\erp.fdb' },
    { username: 'SYSDBA', password: 'masterkey' }
  );
  assert.equal(typeof opts.typeCast, 'function');

  // Local wall-clock Dates (exactly as node-firebird's SQLVarDate/SQLVarTime/SQLVarTimeStamp decode)
  const localDate = new Date(2026, 11, 14, 0, 0, 0, 0);
  const localEveningTs = new Date(2026, 11, 14, 22, 30, 45, 250);
  const localTime = new Date(1970, 0, 1, 14, 35, 5, 0);
  const dstDate = new Date(2018, 10, 15, 0, 0, 0, 0);

  assert.equal(opts.typeCast({ typeName: 'DATE' }, () => localDate), '2026-12-14');
  assert.equal(opts.typeCast({ typeName: 'DATE' }, () => dstDate), '2018-11-15');
  assert.equal(opts.typeCast({ typeName: 'TIMESTAMP' }, () => localEveningTs), '2026-12-14 22:30:45.25');
  assert.equal(opts.typeCast({ typeName: 'TIME' }, () => localTime), '14:35:05');
  assert.equal(opts.typeCast({ typeName: 'DATE' }, () => null), null);
  assert.equal(opts.typeCast({ typeName: 'LONG' }, () => 42), 42);
});

test('buildQueryResult preserves exact column positions for duplicate aliases (asObject: false) and singleton EXEC_PROC', () => {
  const fields = [
    { alias: 'COALESCE', field: '', typeName: 'DOUBLE' },
    { alias: 'COALESCE', field: '', typeName: 'DOUBLE' },
    { alias: 'COALESCE', field: '', typeName: 'DOUBLE' },
    { alias: 'DATA_MOV', field: 'DATA_MOV', typeName: 'DATE' },
  ];
  const res = engine.buildQueryResult(
    'SELECT',
    {
      fields,
      rows: [[10.5, 20.25, 30.75, new Date(2026, 11, 14, 0, 0, 0, 0)]],
      affectedRows: 1,
    },
    process.hrtime.bigint()
  );
  assert.deepEqual(
    res.columns.map((c) => c.name),
    ['COALESCE', 'COALESCE_2', 'COALESCE_3', 'DATA_MOV']
  );
  assert.deepEqual(res.rows[0], {
    COALESCE: 10.5,
    COALESCE_2: 20.25,
    COALESCE_3: 30.75,
    DATA_MOV: '2026-12-14',
  });

  // Singleton positional row returned by EXECUTE PROCEDURE
  const procRes = engine.buildQueryResult(
    'EXEC_PROC',
    {
      fields: [
        { alias: 'TOTALFRJ', field: 'TOTALFRJ', typeName: 'DOUBLE' },
        { alias: 'DATA_CALC', field: 'DATA_CALC', typeName: 'DATE' },
      ],
      rows: [125.4, new Date(2026, 11, 14, 0, 0, 0, 0)],
      affectedRows: 1,
    },
    process.hrtime.bigint()
  );
  assert.equal(procRes.rows.length, 1);
  assert.deepEqual(procRes.rows[0], { TOTALFRJ: 125.4, DATA_CALC: '2026-12-14' });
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

test('splitFirebirdScript handles glued SET TERM ^; / ;^ and multi-char terminators', () => {
  const glued = `set term ^;
execute block as
  declare v_base integer;
begin
  select coalesce(max(id), 0) from t into :v_base;
  while (v_base < 2) do
  begin
    v_base = v_base + 1;
  end
end^
set term ;^
commit;`;
  const statements = engine.splitFirebirdScript(glued);
  assert.equal(statements.length, 2);
  assert.match(statements[0], /^execute block as/i);
  assert.match(statements[0], /into :v_base/i);
  assert.match(statements[0], /end$/i);
  assert.equal(statements[1], 'commit');

  const multiChar = `SET TERM !!;
CREATE PROCEDURE P_TEST AS
BEGIN
  EXIT;
END!!
SET TERM ;!!
SELECT 1 FROM RDB$DATABASE;`;
  const multiStatements = engine.splitFirebirdScript(multiChar);
  assert.equal(multiStatements.length, 2);
  assert.match(multiStatements[0], /^CREATE PROCEDURE P_TEST/);
  assert.match(multiStatements[1], /^SELECT 1/);
});

test('applyDefaultSelectLimit disables automatic limit when limit <= 0 or null', () => {
  const disabledZero = engine.applyDefaultSelectLimit('SELECT * FROM recibos;', 0);
  assert.equal(disabledZero.appliedLimit, null);
  assert.equal(disabledZero.sql, 'SELECT * FROM recibos');

  const disabledNull = engine.applyDefaultSelectLimit('SELECT * FROM recibos;', null);
  assert.equal(disabledNull.appliedLimit, null);
  assert.equal(disabledNull.sql, 'SELECT * FROM recibos');
});

test('parseBackupState decodes Firebird MON$BACKUP_STATE codes', () => {
  assert.equal(engine.parseBackupState(0), 'NORMAL');
  assert.equal(engine.parseBackupState(1), 'STALLED');
  assert.equal(engine.parseBackupState(2), 'MERGE');
});

test('resolveTransactionIsolation maps isolation levels to node-firebird TPB presets', () => {
  const rc = engine.resolveTransactionIsolation('READ COMMITTED', 'WAIT');
  const ro = engine.resolveTransactionIsolation('READ COMMITTED (RO)', 'WAIT');
  const snap = engine.resolveTransactionIsolation('SNAPSHOT', 'WAIT');
  const cons = engine.resolveTransactionIsolation('CONSISTENCY', 'NO WAIT');
  assert.ok(Array.isArray(rc) && rc.length > 0);
  assert.ok(Array.isArray(ro) && ro.length > 0);
  assert.ok(Array.isArray(snap) && snap.length > 0);
  assert.ok(Array.isArray(cons) && cons.length > 0);
  assert.notDeepEqual(rc, snap);
  assert.notDeepEqual(rc, cons);
  assert.notDeepEqual(snap, cons);
});

test('normalizeBlobPayload classifies NULL, text, and binary PNG buffers', () => {
  const nullBlob = engine.normalizeBlobPayload(null);
  assert.equal(nullBlob.ok, true);
  assert.equal(nullBlob.isNull, true);
  assert.equal(nullBlob.isBinary, false);
  assert.equal(nullBlob.byteLength, 0);

  const textBlob = engine.normalizeBlobPayload('SELECT 1 FROM RDB$DATABASE');
  assert.equal(textBlob.ok, true);
  assert.equal(textBlob.isNull, false);
  assert.equal(textBlob.isBinary, false);
  assert.match(textBlob.mimeType, /^text\/plain/);
  assert.equal(textBlob.text, 'SELECT 1 FROM RDB$DATABASE');

  const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
  const pngBlob = engine.normalizeBlobPayload(pngHeader);
  assert.equal(pngBlob.ok, true);
  assert.equal(pngBlob.isNull, false);
  assert.equal(pngBlob.isBinary, true);
  assert.equal(pngBlob.mimeType, 'image/png');
  assert.equal(pngBlob.byteLength, 10);
  assert.equal(pngBlob.base64, pngHeader.toString('base64'));
});
