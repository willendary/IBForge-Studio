import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSessionLostSummary,
  getReconnectDelayMs,
  isConnectionLostError,
  isWriteOrDmlStatement,
} from './sessionRecovery';

test('isConnectionLostError identifies network/socket/ISC errors without false positives on SQL errors', () => {
  assert.equal(isConnectionLostError('Error reading data from the connection.'), true);
  assert.equal(isConnectionLostError('Unable to complete network request to host "10.0.0.5"'), true);
  assert.equal(isConnectionLostError('read ECONNRESET'), true);
  assert.equal(isConnectionLostError('Falha', '335544726'), true);
  assert.equal(isConnectionLostError('Any error', undefined, '08006'), true);

  assert.equal(isConnectionLostError('Token unknown - line 1, column 8'), false);
  assert.equal(isConnectionLostError('violation of PRIMARY or UNIQUE KEY constraint'), false);
  assert.equal(isConnectionLostError('Table unknown CLIENTES_X'), false);
  assert.equal(isConnectionLostError(''), false);
});

test('isWriteOrDmlStatement separates read queries from DML/DDL', () => {
  assert.equal(isWriteOrDmlStatement('SELECT * FROM CLIENTES'), false);
  assert.equal(isWriteOrDmlStatement('/* header */ WITH c AS (SELECT 1 FROM RDB$DATABASE) SELECT * FROM c'), false);
  assert.equal(isWriteOrDmlStatement('-- comment\nUPDATE CLIENTES SET NOME = \'A\' WHERE ID = 1'), true);
  assert.equal(isWriteOrDmlStatement('INSERT INTO CLIENTES VALUES (1)'), true);
  assert.equal(isWriteOrDmlStatement('DELETE FROM CLIENTES WHERE ID = 1'), true);
  assert.equal(isWriteOrDmlStatement('ALTER TABLE CLIENTES ADD OBS VARCHAR(50)'), true);
});

test('getReconnectDelayMs applies capped exponential backoff', () => {
  assert.equal(getReconnectDelayMs(0), 1000);
  assert.equal(getReconnectDelayMs(1), 2000);
  assert.equal(getReconnectDelayMs(2), 4000);
  assert.equal(getReconnectDelayMs(3), 8000);
  assert.equal(getReconnectDelayMs(10), 8000);
});

test('buildSessionLostSummary warns about pending transactions and never retries DML silently', () => {
  const dmlWithPending = buildSessionLostSummary('ERP_PROD', 3, true);
  assert.equal(dmlWithPending.requireManualRerun, true);
  assert.match(dmlWithPending.detail, /3 operação/);
  assert.match(dmlWithPending.detail, /NÃO foi reexecutado automaticamente/);

  const readOnly = buildSessionLostSummary('ERP_HOM', 0, false);
  assert.equal(readOnly.requireManualRerun, false);
  assert.match(readOnly.title, /ERP_HOM/);
});
