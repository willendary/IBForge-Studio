import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveTypeAheadTarget } from './explorerNavigation';

const names = ['AÇÃO', 'R1', 'RECIBOS', 'RECIBOSITENS', 'REGISTROS'];
const initial = { buffer: '', lastKeyAt: 0 };

test('salta pelo prefixo e percorre a lista circularmente ao repetir a letra', () => {
  let index = -1;
  let state = initial;
  for (const expected of [1, 2, 3, 4, 1]) {
    const at = state.lastKeyAt + 50;
    const result = resolveTypeAheadTarget(names, index, 'r', state, at);
    assert.equal(result.nextIndex, expected);
    assert.equal(result.nextBuffer, 'R');
    index = result.nextIndex;
    state = { buffer: result.nextBuffer, lastKeyAt: at };
  }
});

test('refina o prefixo a partir do objeto atual sem pular a primeira correspondência', () => {
  const result = resolveTypeAheadTarget(names, 1, 'e', { buffer: 'R', lastKeyAt: 10 }, 110);
  assert.equal(result.nextIndex, 2);
  const next = resolveTypeAheadTarget(names, 2, 'c', { buffer: result.nextBuffer, lastKeyAt: 110 }, 910);
  assert.deepEqual(next, { matched: true, nextIndex: 2, nextBuffer: 'REC' });
});

test('reinicia após 800 ms e ignora acentos e caixa', () => {
  const next = resolveTypeAheadTarget(names, 4, 'a', { buffer: 'RE', lastKeyAt: 10 }, 811);
  assert.equal(next.nextIndex, 0);
  assert.equal(next.nextBuffer, 'A');
  assert.equal(resolveTypeAheadTarget(names, 0, 'c', { buffer: 'A', lastKeyAt: 811 }, 830).matched, true);
});

test('preserva o foco sem correspondência, inclusive na lista vazia', () => {
  assert.deepEqual(resolveTypeAheadTarget(names, 2, 'z', initial, 100), {
    nextIndex: 2, nextBuffer: 'Z', matched: false,
  });
  assert.equal(resolveTypeAheadTarget([], -1, 'x', initial, 100).nextIndex, -1);
});
