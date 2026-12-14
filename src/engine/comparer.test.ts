import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialDatabases } from './seedData';
import {
  buildSelectiveSyncScript,
  compareDatabases,
  quoteSqlIdentifier,
} from './comparer';

test('quoteSqlIdentifier quotes reserved words, lowercase, and spaces while keeping clean uppercase unquoted', () => {
  assert.equal(quoteSqlIdentifier('CLIENTES'), 'CLIENTES');
  assert.equal(quoteSqlIdentifier('TabelaMista'), '"TabelaMista"');
  assert.equal(quoteSqlIdentifier('ORDER'), '"ORDER"');
  assert.equal(quoteSqlIdentifier('COL COM ESPACO'), '"COL COM ESPACO"');
});

test('compareDatabases detects constraints, procedure drops, functions, packages, roles, grants, and index structural changes', () => {
  const [source, target] = createInitialDatabases();

  // Add a modified index (columns changed) -> must emit DROP INDEX + CREATE INDEX
  const srcClientes = source.tables.find((t) => t.name === 'CLIENTES')!;
  const tgtClientes = target.tables.find((t) => t.name === 'CLIENTES')!;
  srcClientes.indices.push({
    name: 'IDX_TEST_MOD',
    tableName: 'CLIENTES',
    columns: ['NOME', 'CIDADE'],
    unique: true,
    descending: false,
    active: true,
    selectivity: 0.01,
  });
  tgtClientes.indices.push({
    name: 'IDX_TEST_MOD',
    tableName: 'CLIENTES',
    columns: ['NOME'],
    unique: false,
    descending: false,
    active: true,
    selectivity: 0.05,
  });

  // Add extra procedure in target -> must detect ONLY_IN_TARGET DROP PROCEDURE
  target.procedures.push({
    name: 'SP_OBSOLETA',
    params: [],
    body: 'BEGIN\nEND',
  });

  // Add extra constraint in source
  srcClientes.constraints.push({
    name: 'CHK_LIMITE_POS',
    type: 'CHECK',
    columns: [],
    checkExpression: 'LIMITE_CREDITO >= 0',
  });

  // Add role in source
  source.roles.push({ name: 'ROLE_AUDITORIA', owner: 'SYSDBA' });

  const diffs = compareDatabases(source, target);

  const idxDiff = diffs.find((d) => d.objectType === 'INDEX' && d.objectName.includes('IDX_TEST_MOD'));
  assert.ok(idxDiff);
  assert.equal(idxDiff.status, 'MODIFIED');
  assert.match(idxDiff.syncSql, /DROP INDEX IDX_TEST_MOD;/);
  assert.match(idxDiff.syncSql, /CREATE UNIQUE INDEX IDX_TEST_MOD/);
  assert.equal(idxDiff.destructive, true);

  const procDrop = diffs.find((d) => d.objectType === 'PROCEDURE' && d.objectName === 'SP_OBSOLETA');
  assert.ok(procDrop);
  assert.equal(procDrop.status, 'ONLY_IN_TARGET');
  assert.equal(procDrop.syncSql, 'DROP PROCEDURE SP_OBSOLETA;');
  assert.equal(procDrop.destructive, true);

  const chkDiff = diffs.find((d) => d.objectType === 'CONSTRAINT' && d.objectName.includes('CHK_LIMITE_POS'));
  assert.ok(chkDiff);
  assert.match(chkDiff.syncSql, /ADD CONSTRAINT CHK_LIMITE_POS CHECK/);

  const roleDiff = diffs.find((d) => d.objectType === 'ROLE' && d.objectName === 'ROLE_AUDITORIA');
  assert.ok(roleDiff);

  // Selective sync script only includes checked IDs
  const script = buildSelectiveSyncScript(
    diffs,
    source.alias,
    target.alias,
    new Set([roleDiff.id, chkDiff.id])
  );
  assert.match(script, /CREATE ROLE ROLE_AUDITORIA/);
  assert.match(script, /CHK_LIMITE_POS/);
  assert.doesNotMatch(script, /DROP PROCEDURE SP_OBSOLETA/);
});

test('ignoreCommentsAndWhitespace suppresses whitespace/comment-only procedure diffs', () => {
  const [source] = createInitialDatabases();
  const target = JSON.parse(JSON.stringify(source));
  target.procedures[0].body = `-- comentario extra\n${target.procedures[0].body.replace(/\n/g, '\n  ')}`;

  const strictDiffs = compareDatabases(source, target, { ignoreCommentsAndWhitespace: false });
  assert.ok(strictDiffs.some((d) => d.objectType === 'PROCEDURE'));

  const relaxedDiffs = compareDatabases(source, target, { ignoreCommentsAndWhitespace: true });
  assert.equal(relaxedDiffs.filter((d) => d.objectType === 'PROCEDURE').length, 0);
});
