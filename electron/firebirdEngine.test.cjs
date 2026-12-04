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
