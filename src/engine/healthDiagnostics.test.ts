import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialDatabases } from './seedData';
import { evaluateConnectionHealth } from './healthDiagnostics';

test('evaluateConnectionHealth reports HEALTHY for tight OIT/OAT gap and low latency', () => {
  const db = {
    ...createInitialDatabases()[0],
    connected: true,
    oldestTransaction: 14800,
    oldestActive: 14820,
    nextTransaction: 14850,
    sweepInterval: 20000,
  };
  const report = evaluateConnectionHealth(db, [], [
    { timestamp: '10:00:01', ms: 12, ok: true },
    { timestamp: '10:00:02', ms: 16, ok: true },
  ]);

  assert.equal(report.severity, 'HEALTHY');
  assert.equal(report.oitOatGap, 20);
  assert.equal(report.nextOatGap, 30);
  assert.equal(report.avgLatencyMs, 14);
});

test('evaluateConnectionHealth flags CRITICAL when OIT-OAT gap exceeds sweepInterval', () => {
  const db = {
    ...createInitialDatabases()[0],
    connected: true,
    oldestTransaction: 1000,
    oldestActive: 25000,
    nextTransaction: 26000,
    sweepInterval: 20000,
  };
  const report = evaluateConnectionHealth(db, []);
  assert.equal(report.severity, 'CRITICAL');
  assert.equal(report.sweepProgressPct, 100);
  assert.ok(report.recommendations.some((r) => r.actionKind === 'SWEEP'));
});

test('evaluateConnectionHealth extracts slowest queries and flags high latency', () => {
  const db = { ...createInitialDatabases()[0], connected: true };
  const report = evaluateConnectionHealth(
    db,
    [
      {
        id: 'h1',
        databaseAlias: db.alias,
        sql: 'SELECT * FROM PEDIDOS;',
        executedAt: '10:00',
        durationMs: 420,
        rowsAffected: 500,
        success: true,
      },
      {
        id: 'h2',
        databaseAlias: db.alias,
        sql: 'SELECT 1 FROM RDB$DATABASE;',
        executedAt: '10:01',
        durationMs: 4,
        rowsAffected: 1,
        success: true,
      },
    ],
    [{ timestamp: '10:01:00', ms: 260, ok: true }]
  );

  assert.equal(report.severity, 'WARNING');
  assert.equal(report.slowQueries.length, 1);
  assert.equal(report.slowQueries[0].id, 'h1');
  assert.ok(report.recommendations.some((r) => r.id === 'rec-latency-high'));
});
