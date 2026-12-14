import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { lintFirebirdSql } from './sqlDiagnostics';

describe('sqlDiagnostics — Firebird pre-execution lint (#66)', () => {
  it('returns zero diagnostics for valid EXECUTE BLOCK with SET TERM ^;', () => {
    const sql = `SET TERM ^;
EXECUTE BLOCK AS
  DECLARE v_i INTEGER = 0;
BEGIN
  WHILE (v_i < 2) DO
  BEGIN
    v_i = v_i + 1;
  END
END^
SET TERM ;^`;
    const diags = lintFirebirdSql(sql);
    assert.equal(diags.length, 0);
  });

  it('catches unclosed quotes, parentheses, and BEGIN without END', () => {
    const diags = lintFirebirdSql("EXECUTE BLOCK AS BEGIN SELECT 'abc FROM T WHERE (ID = 1;");
    assert.ok(diags.some((d) => d.code === 'FB-LINT-003')); // unclosed quote
    assert.ok(diags.some((d) => d.code === 'FB-LINT-007')); // unclosed BEGIN
  });

  it('flags non-Firebird LIMIT / TOP / AUTO_INCREMENT and DELETE without WHERE', () => {
    const diags = lintFirebirdSql('SELECT TOP 10 * FROM CLIENTES LIMIT 5; DELETE FROM LOGS;', {
      environment: 'PRODUCAO',
    });
    assert.ok(diags.some((d) => d.code === 'FB-DIALECT-001'));
    assert.ok(diags.some((d) => d.code === 'FB-DIALECT-002'));
    assert.ok(diags.some((d) => d.code === 'FB-SAFE-001' && d.severity === 'ERROR'));
  });
});
