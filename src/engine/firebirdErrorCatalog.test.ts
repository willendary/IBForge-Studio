import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { diagnoseFirebirdError } from './firebirdErrorCatalog';

describe('firebirdErrorCatalog — offline ISC/GDS diagnosis (#73)', () => {
  it('diagnoses token unknown (ISC 335544569 / -104)', () => {
    const diag = diagnoseFirebirdError(
      'Dynamic SQL Error, SQL error code = -104, Token unknown - line 3, column 4, into',
      '335544569'
    );
    assert.ok(diag);
    assert.equal(diag.category, 'SYNTAX');
    assert.ok(diag.suggestions.length >= 2);
  });

  it('diagnoses PK/UK violation, FK violation, and lock conflicts', () => {
    assert.equal(diagnoseFirebirdError('violation of PRIMARY or UNIQUE KEY', '335544665')?.category, 'CONSTRAINT');
    assert.equal(diagnoseFirebirdError('violation of FOREIGN KEY', '335544466')?.category, 'CONSTRAINT');
    assert.equal(diagnoseFirebirdError('lock conflict on no wait transaction', '335544345')?.category, 'LOCK');
    assert.equal(diagnoseFirebirdError('multiple rows in singleton select', '335544652')?.category, 'DATA');
  });

  it('returns null on empty input', () => {
    assert.equal(diagnoseFirebirdError(''), null);
  });
});
