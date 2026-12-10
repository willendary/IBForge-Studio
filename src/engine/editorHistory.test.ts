import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearDocumentHistory,
  EditorHistoryStack,
  getOrCreateDocumentHistory,
} from './editorHistory';

test('EditorHistoryStack undoes and redoes discrete edits restoring selection', () => {
  const stack = new EditorHistoryStack('SELECT 1 FROM RDB$DATABASE', 26, 26);
  assert.equal(stack.canUndo(), false);
  assert.equal(stack.canRedo(), false);

  stack.push('SELECT 2 FROM RDB$DATABASE', 8, 8, { forceNewStep: true, now: 1000 });
  stack.push('SELECT 3 FROM RDB$DATABASE', 8, 8, { forceNewStep: true, now: 2000 });

  assert.equal(stack.canUndo(), true);
  const u1 = stack.undo();
  assert.deepEqual(u1, { value: 'SELECT 2 FROM RDB$DATABASE', selectionStart: 8, selectionEnd: 8 });

  const u2 = stack.undo();
  assert.deepEqual(u2, { value: 'SELECT 1 FROM RDB$DATABASE', selectionStart: 26, selectionEnd: 26 });
  assert.equal(stack.undo(), null);

  assert.equal(stack.canRedo(), true);
  const r1 = stack.redo();
  assert.deepEqual(r1, { value: 'SELECT 2 FROM RDB$DATABASE', selectionStart: 8, selectionEnd: 8 });
});

test('EditorHistoryStack coalesces fast contiguous typing without overwriting initial baseline', () => {
  const stack = new EditorHistoryStack('SELECT ', 7, 7, { coalesceMs: 450 });
  stack.push('SELECT c', 8, 8, { now: 1000 });
  stack.push('SELECT cl', 9, 9, { now: 1100 });
  stack.push('SELECT cli', 10, 10, { now: 1200 });

  assert.equal(stack.size(), 2);
  const undone = stack.undo();
  assert.equal(undone?.value, 'SELECT ');
  assert.equal(stack.redo()?.value, 'SELECT cli');
});

test('EditorHistoryStack splits steps after coalesce window or programmatic syncExternalValue', () => {
  const stack = new EditorHistoryStack('select * from clientes', 22, 22, { coalesceMs: 450 });
  stack.push('select * from clientes;', 23, 23, { now: 1000 });
  stack.syncExternalValue('SELECT *\nFROM clientes;', 23, 23, 1200);

  assert.equal(stack.size(), 3);
  assert.equal(stack.undo()?.value, 'select * from clientes;');
  assert.equal(stack.undo()?.value, 'select * from clientes');
});

test('EditorHistoryStack truncates redo branch on new edit and enforces maxSteps', () => {
  const stack = new EditorHistoryStack('v0', 2, 2, { maxSteps: 10 });
  for (let i = 1; i <= 15; i++) {
    stack.push(`v${i}`, 2, 2, { forceNewStep: true, now: i * 1000 });
  }
  assert.equal(stack.size(), 10);
  assert.equal(stack.current().value, 'v15');

  stack.undo();
  stack.undo();
  assert.equal(stack.current().value, 'v13');
  stack.push('v13-branched', 12, 12, { forceNewStep: true, now: 99999 });
  assert.equal(stack.canRedo(), false);
  assert.equal(stack.undo()?.value, 'v13');
});

test('getOrCreateDocumentHistory preserves separate undo stacks per document key', () => {
  clearDocumentHistory();
  const h1 = getOrCreateDocumentHistory('sql:tab-1', 'SELECT 1');
  const h2 = getOrCreateDocumentHistory('script:tab-2', 'CREATE TABLE A (ID INT);');

  h1.push('SELECT 100', 10, 10, { forceNewStep: true });
  h2.push('CREATE TABLE B (ID INT);', 24, 24, { forceNewStep: true });

  // Simulate switching back to tab-1
  const h1Again = getOrCreateDocumentHistory('sql:tab-1', 'SELECT 100');
  assert.equal(h1Again.undo()?.value, 'SELECT 1');
  assert.equal(h2.current().value, 'CREATE TABLE B (ID INT);');
  clearDocumentHistory();
});
