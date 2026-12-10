import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeLineStartOffsets,
  findAllTextMatches,
  segmentLineTokensWithMatches,
} from './findHighlight';
import { tokenizeSqlByLine } from './sqlHighlighter';

test('findAllTextMatches supports case-insensitive, case-sensitive, and whole-word modes', () => {
  const sql = 'SELECT ID, CLIENTE_ID FROM CLIENTES WHERE id = 1;';

  const ci = findAllTextMatches(sql, 'id');
  assert.equal(ci.length, 3); // ID, CLIENTE_ID, id

  const cs = findAllTextMatches(sql, 'ID', { caseSensitive: true });
  assert.equal(cs.length, 2); // ID, CLIENTE_ID

  const ww = findAllTextMatches(sql, 'id', { wholeWord: true });
  assert.equal(ww.length, 2); // ID and id (excludes CLIENTE_ID)
  assert.equal(sql.slice(ww[0].start, ww[0].end), 'ID');
  assert.equal(sql.slice(ww[1].start, ww[1].end), 'id');
});

test('segmentLineTokensWithMatches splits tokens cleanly and preserves exact text without drift', () => {
  const sql = 'SELECT CLIENTE_ID\nFROM CLIENTES\nWHERE CLIENTE_ID = 10;';
  const matches = findAllTextMatches(sql, 'CLIENTE');
  assert.equal(matches.length, 3);

  const offsets = computeLineStartOffsets(sql);
  const lines = tokenizeSqlByLine(sql);
  assert.deepEqual(offsets, [0, 18, 32]);

  // Active match = index 1 (on line 2: CLIENTES)
  const reconstructedLines: string[] = [];
  let activeCount = 0;
  let passiveCount = 0;

  for (let i = 0; i < lines.length; i++) {
    const segs = segmentLineTokensWithMatches(lines[i], offsets[i], matches, 1);
    reconstructedLines.push(segs.map((s) => s.text).join(''));
    for (const s of segs) {
      if (s.matchKind === 'active') activeCount++;
      if (s.matchKind === 'match') passiveCount++;
    }
  }

  assert.equal(reconstructedLines.join('\n'), sql);
  assert.equal(activeCount, 1);
  assert.equal(passiveCount, 2);
});

test('segmentLineTokensWithMatches marks Ctrl+Hover underline range accurately', () => {
  const sql = 'SELECT * FROM OBTERTOTAISRECIBO(1, 2);';
  const lines = tokenizeSqlByLine(sql);
  const start = sql.indexOf('OBTERTOTAISRECIBO');
  const end = start + 'OBTERTOTAISRECIBO'.length;

  const segs = segmentLineTokensWithMatches(lines[0], 0, [], 0, { start, end });
  const underlined = segs.filter((s) => s.isUnderline).map((s) => s.text).join('');
  assert.equal(underlined, 'OBTERTOTAISRECIBO');
  assert.equal(segs.map((s) => s.text).join(''), sql);
});
