import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMonSessionsSql,
  buildMonTransactionsSql,
  buildMonActiveStatementsSql,
  buildMonIoAndMemorySql,
  computeMonMetrics,
  formatIsolationMode,
  MonHealthSnapshot,
} from './monQueries';

describe('monQueries — Firebird MON$ queries & health metrics (#56/#57)', () => {
  it('adapts MON$ATTACHMENTS query between FB 2.5 and FB 3/4/5', () => {
    const fb25 = buildMonSessionsSql('2.5.9');
    const fb50 = buildMonSessionsSql('5.0.1');
    assert.ok(!fb25.includes('MON$AUTH_METHOD'));
    assert.ok(fb50.includes('MON$AUTH_METHOD'));
    assert.ok(fb50.includes('CURRENT_CONNECTION'));
    assert.ok(buildMonTransactionsSql().includes('MON$TRANSACTIONS'));
    assert.ok(buildMonActiveStatementsSql().includes('MON$STATEMENTS'));
    assert.ok(buildMonIoAndMemorySql().includes('MON$IO_STATS'));
    assert.equal(formatIsolationMode(2), 'READ COMMITTED REC_VERSION');
  });

  it('computes cache hit ratio, I/O rates, and critical alerts accurately', () => {
    const prev: MonHealthSnapshot = {
      timestamp: '2026-12-14T10:00:00Z',
      oldestTransaction: 1000,
      oldestActive: 22000,
      oldestSnapshot: 22000,
      nextTransaction: 25000,
      sweepInterval: 20000,
      pageBuffers: 2048,
      pageSize: 16384,
      forcedWrites: false,
      readOnly: false,
      backupState: 'NORMAL',
      pages: 5000,
      currentConnectionId: 42,
      pageReads: 100,
      pageWrites: 20,
      pageFetches: 10000,
      pageMarks: 50,
      memoryUsedBytes: 64 * 1024 * 1024,
      memoryAllocatedBytes: 128 * 1024 * 1024,
      activeSessions: 5,
      activeTransactions: 3,
      runningStatements: 1,
    };
    const curr: MonHealthSnapshot = {
      ...prev,
      pageReads: 150,
      pageWrites: 40,
      pageFetches: 12000,
    };
    const delta = computeMonMetrics(curr, prev, 5);
    assert.equal(delta.oitOatGap, 21000);
    assert.equal(delta.pageReadsPerSec, 10);
    assert.equal(delta.pageWritesPerSec, 4);
    assert.equal(delta.cacheHitRatio, 97.5);
    assert.equal(delta.memoryUsedMb, 64);
    assert.ok(delta.alerts.some((a) => a.severity === 'CRITICAL'));
    assert.ok(delta.alerts.some((a) => a.message.includes('Forced Writes')));
  });
});
