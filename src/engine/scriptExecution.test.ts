import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createInitialScriptSteps,
  formatScriptExecutionReport,
  isExplicitCommitStatement,
  isExplicitRollbackStatement,
  summarizeScriptProgress,
} from './scriptExecution';

test('createInitialScriptSteps honors SET TERM and records line numbers', () => {
  const script = `CREATE SEQUENCE GEN_A;
SET TERM ^ ;
CREATE TRIGGER TRG_A FOR T1
ACTIVE BEFORE INSERT
AS
BEGIN
  NEW.ID = 1;
END^
SET TERM ; ^
COMMIT WORK;`;

  const steps = createInitialScriptSteps(script);
  assert.equal(steps.length, 3);
  assert.equal(steps[0].index, 1);
  assert.equal(steps[0].startLine, 1);
  assert.equal(steps[0].status, 'PENDING');
  assert.match(steps[1].sql, /CREATE TRIGGER TRG_A/);
  assert.equal(steps[2].sql, 'COMMIT WORK');
});

test('summarizeScriptProgress never invents percentage for empty script and tracks counts accurately', () => {
  const empty = summarizeScriptProgress([]);
  assert.equal(empty.percent, null);
  assert.equal(empty.total, 0);

  const steps = createInitialScriptSteps('SELECT 1 FROM RDB$DATABASE; SELECT 2 FROM RDB$DATABASE; SELECT 3 FROM RDB$DATABASE; SELECT 4 FROM RDB$DATABASE;');
  steps[0].status = 'SUCCESS';
  steps[0].durationMs = 12;
  steps[1].status = 'ERROR';
  steps[1].durationMs = 8;
  steps[2].status = 'SKIPPED';
  steps[3].status = 'RUNNING';

  const summary = summarizeScriptProgress(steps);
  assert.equal(summary.total, 4);
  assert.equal(summary.completed, 3);
  assert.equal(summary.succeeded, 1);
  assert.equal(summary.failed, 1);
  assert.equal(summary.skipped, 1);
  assert.equal(summary.runningIndex, 4);
  assert.equal(summary.percent, 75);
  assert.equal(summary.totalDurationMs, 20);
});

test('explicit COMMIT/ROLLBACK detection and execution report formatting', () => {
  assert.deepEqual(isExplicitCommitStatement('COMMIT WORK;'), { isCommit: true, retaining: false });
  assert.deepEqual(isExplicitCommitStatement('commit retaining'), { isCommit: true, retaining: true });
  assert.deepEqual(isExplicitRollbackStatement('ROLLBACK;'), { isRollback: true, retaining: false });
  assert.deepEqual(isExplicitRollbackStatement('SELECT 1 FROM RDB$DATABASE'), { isRollback: false, retaining: false });

  const steps = createInitialScriptSteps('INSERT INTO T1 VALUES (1);');
  steps[0].status = 'ERROR';
  steps[0].message = 'Primary key violation';
  steps[0].sqlState = '23000';
  steps[0].iscErrorCode = '335544665';
  steps[0].durationMs = 15;

  const report = formatScriptExecutionReport('ERP_HOM', steps, 'Transação explícita pendente');
  assert.match(report, /Banco: ERP_HOM/);
  assert.match(report, /SQLSTATE=23000/);
  assert.match(report, /ISC=335544665/);
});
