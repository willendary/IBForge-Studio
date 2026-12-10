import { SqlToken } from './sqlHighlighter';

export interface FindMatchRange {
  start: number;
  end: number;
}

export interface FindMatchOptions {
  caseSensitive?: boolean;
  wholeWord?: boolean;
  maxMatches?: number;
}

export interface HighlightedTokenSegment {
  text: string;
  tokenType: SqlToken['type'];
  matchKind: 'none' | 'match' | 'active';
  isUnderline?: boolean;
}

const WORD_CHAR_RE = /[A-Za-z0-9_$]/;

function isWordChar(ch: string | undefined): boolean {
  return Boolean(ch && WORD_CHAR_RE.test(ch));
}

export function findAllTextMatches(
  text: string,
  query: string,
  options?: FindMatchOptions
): FindMatchRange[] {
  if (!query || !text) return [];
  const caseSensitive = Boolean(options?.caseSensitive);
  const wholeWord = Boolean(options?.wholeWord);
  const maxMatches = options?.maxMatches ?? 2000;

  const haystack = caseSensitive ? text : text.toLowerCase();
  const needle = caseSensitive ? query : query.toLowerCase();
  const matches: FindMatchRange[] = [];

  let pos = 0;
  while (pos <= haystack.length - needle.length) {
    const idx = haystack.indexOf(needle, pos);
    if (idx === -1) break;
    const end = idx + needle.length;

    let valid = true;
    if (wholeWord) {
      const beforeChar = idx > 0 ? text[idx - 1] : undefined;
      const afterChar = end < text.length ? text[end] : undefined;
      if (isWordChar(beforeChar) || isWordChar(afterChar)) {
        valid = false;
      }
    }

    if (valid) {
      matches.push({ start: idx, end });
      pos = end;
      if (matches.length >= maxMatches) break;
    } else {
      pos = idx + 1;
    }
  }

  return matches;
}

export function computeLineStartOffsets(text: string): number[] {
  const offsets: number[] = [0];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\n') {
      offsets.push(i + 1);
    }
  }
  return offsets;
}

/**
 * Splits a tokenized line into exact character-aligned segments annotated with
 * Find match status (`none`, `match`, `active`) and optional Ctrl+Hover underline range.
 * Preserves exact character counts so the `<pre>` underlay stays pixel-aligned with `<textarea>`.
 */
export function segmentLineTokensWithMatches(
  lineTokens: SqlToken[],
  lineStartOffset: number,
  matches: FindMatchRange[],
  activeMatchIndex: number,
  underlineRange?: { start: number; end: number } | null
): HighlightedTokenSegment[] {
  if (lineTokens.length === 0) return [];

  let lineLen = 0;
  for (const tok of lineTokens) lineLen += tok.value.length;
  const lineEndOffset = lineStartOffset + lineLen;

  // Filter matches overlapping this line via binary search for speed on large scripts
  const lineMatches: { start: number; end: number; isActive: boolean }[] = [];
  if (matches.length > 0) {
    let lo = 0;
    let hi = matches.length - 1;
    let firstIdx = matches.length;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (matches[mid].end > lineStartOffset) {
        firstIdx = mid;
        hi = mid - 1;
      } else {
        lo = mid + 1;
      }
    }
    for (let i = firstIdx; i < matches.length; i++) {
      const m = matches[i];
      if (m.start >= lineEndOffset) break;
      lineMatches.push({
        start: Math.max(m.start, lineStartOffset),
        end: Math.min(m.end, lineEndOffset),
        isActive: i === activeMatchIndex,
      });
    }
  }

  const hasUnderline =
    Boolean(underlineRange) &&
    underlineRange!.end > lineStartOffset &&
    underlineRange!.start < lineEndOffset;

  if (lineMatches.length === 0 && !hasUnderline) {
    return lineTokens.map((tok) => ({
      text: tok.value,
      tokenType: tok.type,
      matchKind: 'none',
    }));
  }

  const segments: HighlightedTokenSegment[] = [];
  let cursor = lineStartOffset;

  for (const tok of lineTokens) {
    const tokStart = cursor;
    const tokEnd = cursor + tok.value.length;
    cursor = tokEnd;

    if (tok.value.length === 0) continue;

    // Collect cut points inside [tokStart, tokEnd]
    const cuts = new Set<number>([tokStart, tokEnd]);
    for (const m of lineMatches) {
      if (m.end <= tokStart) continue;
      if (m.start >= tokEnd) break;
      cuts.add(Math.max(tokStart, m.start));
      cuts.add(Math.min(tokEnd, m.end));
    }
    if (hasUnderline && underlineRange) {
      if (underlineRange.end > tokStart && underlineRange.start < tokEnd) {
        cuts.add(Math.max(tokStart, underlineRange.start));
        cuts.add(Math.min(tokEnd, underlineRange.end));
      }
    }

    const sortedCuts = Array.from(cuts).sort((a, b) => a - b);

    for (let i = 0; i < sortedCuts.length - 1; i++) {
      const segStart = sortedCuts[i];
      const segEnd = sortedCuts[i + 1];
      if (segEnd <= segStart) continue;

      let matchKind: 'none' | 'match' | 'active' = 'none';
      for (const m of lineMatches) {
        if (segStart >= m.start && segEnd <= m.end) {
          matchKind = m.isActive ? 'active' : 'match';
          break;
        }
      }

      const isUnderline = Boolean(
        hasUnderline &&
          underlineRange &&
          segStart >= underlineRange.start &&
          segEnd <= underlineRange.end
      );

      segments.push({
        text: tok.value.slice(segStart - tokStart, segEnd - tokStart),
        tokenType: tok.type,
        matchKind,
        isUnderline: isUnderline || undefined,
      });
    }
  }

  return segments;
}
