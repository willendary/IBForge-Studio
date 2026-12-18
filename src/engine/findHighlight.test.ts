import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeLineStartOffsets,
  findAllTextMatches,
  findSelectionOccurrences,
  findSelectionOccurrencesByText,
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

test('findSelectionOccurrences highlights other identical whole-word matches (case-insensitive) including PSQL :var', () => {
  const psql = `DECLARE VARIABLE V_TOTAL NUMERIC(15,2);
BEGIN
  V_TOTAL = 0;
  SELECT SUM(VALOR) FROM ITENS INTO :v_total;
  V_TOTAL_GERAL = V_TOTAL + 1;
END`;

  const selStart = psql.indexOf('V_TOTAL');
  const selEnd = selStart + 'V_TOTAL'.length;
  const res = findSelectionOccurrences(psql, selStart, selEnd);
  assert.ok(res);
  assert.equal(res.query, 'V_TOTAL');
  assert.equal(res.wholeWord, true);
  // Matches: line 3 V_TOTAL, line 4 :v_total (v_total part), line 5 V_TOTAL (excludes selected line 1 & V_TOTAL_GERAL)
  assert.equal(res.matches.length, 3);
  assert.deepEqual(
    res.matches.map((m) => psql.slice(m.start, m.end)),
    ['V_TOTAL', 'v_total', 'V_TOTAL']
  );

  // Trailing space from browser double-click is trimmed cleanly
  const withTrailingSpace = findSelectionOccurrences(psql, selStart, selEnd + 1);
  assert.ok(withTrailingSpace);
  assert.equal(withTrailingSpace.query, 'V_TOTAL');
  assert.equal(withTrailingSpace.matches.length, 3);
});

test('findSelectionOccurrences ignores lone words, punctuation, multiline, and 1-char mid-word selections', () => {
  const sql = 'SELECT c.ID, c.NOME FROM CLIENTES c WHERE c.ID = 1;\n-- UNIQUE_TOKEN';

  // Lone word returns null
  const uStart = sql.indexOf('UNIQUE_TOKEN');
  assert.equal(findSelectionOccurrences(sql, uStart, uStart + 'UNIQUE_TOKEN'.length), null);

  // Multi-line selection returns null
  assert.equal(findSelectionOccurrences(sql, 0, sql.length), null);

  // Pure punctuation returns null
  const eqIdx = sql.indexOf('=');
  assert.equal(findSelectionOccurrences(sql, eqIdx, eqIdx + 1), null);

  // Single-char mid-word drag returns null
  const midC = sql.indexOf('CLIENTES');
  assert.equal(findSelectionOccurrences(sql, midC, midC + 1), null);

  // Single-char whole-word alias `c` highlights the other 3 `c` occurrences
  const aliasC = sql.indexOf('c.ID');
  const aliasRes = findSelectionOccurrences(sql, aliasC, aliasC + 1);
  assert.ok(aliasRes);
  assert.equal(aliasRes.wholeWord, true);
  assert.equal(aliasRes.matches.length, 3);
});

test('findSelectionOccurrencesByText fallback and find-vs-occurrence priority in segmentLineTokensWithMatches', () => {
  const sql = 'SELECT V_TOTAL, V_TOTAL + 1 FROM RDB$DATABASE;';
  const fallback = findSelectionOccurrencesByText(sql, 'V_TOTAL');
  assert.ok(fallback);
  assert.equal(fallback.matches.length, 2);

  const lines = tokenizeSqlByLine(sql);
  const findMatches = findAllTextMatches(sql, 'TOTAL');
  const segs = segmentLineTokensWithMatches(lines[0], 0, findMatches, 0, null, fallback.matches);

  // Exact text preserved and every segment carries its original tokenIndex
  assert.equal(segs.map((s) => s.text).join(''), sql);
  assert.ok(segs.every((s) => typeof s.tokenIndex === 'number'));

  // First `V_TOTAL`: `V_` is occurrence, `TOTAL` is active find match (Find takes precedence)
  assert.ok(segs.some((s) => s.text === 'V_' && s.matchKind === 'occurrence'));
  assert.ok(segs.some((s) => s.text === 'TOTAL' && s.matchKind === 'active'));
  assert.ok(segs.some((s) => s.text === 'TOTAL' && s.matchKind === 'match'));
});
