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
  matchKind: 'none' | 'occurrence' | 'match' | 'active';
  isUnderline?: boolean;
  tokenIndex?: number;
}

export interface SelectionOccurrenceResult {
  query: string;
  matches: FindMatchRange[];
  wholeWord: boolean;
}

const WORD_CHAR_RE = /[A-Za-z0-9_$]/;
const HAS_ALNUM_RE = /[A-Za-z0-9_]/;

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
  const checkStartBoundary = isWordChar(needle[0]);
  const checkEndBoundary = isWordChar(needle[needle.length - 1]);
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
      if ((checkStartBoundary && isWordChar(beforeChar)) || (checkEndBoundary && isWordChar(afterChar))) {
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

/**
 * Finds all matching occurrences of the currently selected word/identifier in SQL/PSQL text.
 * - Ignores empty, whitespace-only, punctuation-only, or multi-line selections.
 * - Uses case-insensitive whole-word matching when the selection is bounded as a whole word/identifier
 *   (including single-char aliases like `c` or Firebird parameters like `:V_TOTAL`), and substring
 *   matching for deliberate partial-word selections of 2+ characters.
 * - Returns `null` when fewer than 2 occurrences exist in the document so lone words are not cluttered.
 */
export function findSelectionOccurrences(
  text: string,
  selectionStart: number,
  selectionEnd: number,
  options?: { maxMatches?: number; includeSelectedRange?: boolean }
): SelectionOccurrenceResult | null {
  if (!text || selectionEnd <= selectionStart) return null;
  const clampedStart = Math.max(0, Math.min(selectionStart, text.length));
  const clampedEnd = Math.max(clampedStart, Math.min(selectionEnd, text.length));
  if (clampedEnd <= clampedStart) return null;

  const raw = text.slice(clampedStart, clampedEnd);
  if (raw.includes('\n') || raw.includes('\r')) return null;

  const leadTrim = raw.length - raw.trimStart().length;
  const trailTrim = raw.length - raw.trimEnd().length;
  const trimmedStart = clampedStart + leadTrim;
  const trimmedEnd = clampedEnd - trailTrim;
  if (trimmedEnd <= trimmedStart) return null;

  const trimmed = text.slice(trimmedStart, trimmedEnd);
  if (trimmed.length === 0 || trimmed.length > 100) return null;
  if (!HAS_ALNUM_RE.test(trimmed)) return null;

  const startsWithWord = isWordChar(trimmed[0]);
  const endsWithWord = isWordChar(trimmed[trimmed.length - 1]);
  const beforeOk = !startsWithWord || !isWordChar(trimmedStart > 0 ? text[trimmedStart - 1] : undefined);
  const afterOk = !endsWithWord || !isWordChar(trimmedEnd < text.length ? text[trimmedEnd] : undefined);
  const isBoundedWholeWord = startsWithWord && endsWithWord && beforeOk && afterOk;

  // Avoid noisy highlights when dragging a single character inside a longer word
  if (trimmed.length === 1 && !isBoundedWholeWord) return null;

  const wholeWord = beforeOk && afterOk && (startsWithWord || endsWithWord);
  const allMatches = findAllTextMatches(text, trimmed, {
    caseSensitive: false,
    wholeWord,
    maxMatches: options?.maxMatches ?? 500,
  });

  if (allMatches.length < 2) return null;

  const includeSelected = options?.includeSelectedRange ?? false;
  const filtered = includeSelected
    ? allMatches
    : allMatches.filter((m) => !(m.start === trimmedStart && m.end === trimmedEnd));

  if (filtered.length === 0) return null;

  return {
    query: trimmed,
    matches: filtered,
    wholeWord,
  };
}

/**
 * Fallback occurrence finder when only the selected text string is known (e.g. cross-node DOM selection).
 */
export function findSelectionOccurrencesByText(
  text: string,
  selectedText: string,
  options?: { maxMatches?: number }
): SelectionOccurrenceResult | null {
  if (!text || !selectedText) return null;
  if (selectedText.includes('\n') || selectedText.includes('\r')) return null;
  const trimmed = selectedText.trim();
  if (trimmed.length === 0 || trimmed.length > 100) return null;
  if (!HAS_ALNUM_RE.test(trimmed)) return null;

  const startsWithWord = isWordChar(trimmed[0]);
  const endsWithWord = isWordChar(trimmed[trimmed.length - 1]);
  const wholeWord = startsWithWord || endsWithWord;
  if (trimmed.length === 1 && !(startsWithWord && endsWithWord)) return null;

  const allMatches = findAllTextMatches(text, trimmed, {
    caseSensitive: false,
    wholeWord,
    maxMatches: options?.maxMatches ?? 500,
  });

  if (allMatches.length < 2) return null;

  return {
    query: trimmed,
    matches: allMatches,
    wholeWord,
  };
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

function sliceLineRanges(
  ranges: FindMatchRange[],
  lineStartOffset: number,
  lineEndOffset: number,
  activeIndex = -1
): { start: number; end: number; isActive: boolean }[] {
  const result: { start: number; end: number; isActive: boolean }[] = [];
  if (ranges.length === 0) return result;

  let lo = 0;
  let hi = ranges.length - 1;
  let firstIdx = ranges.length;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (ranges[mid].end > lineStartOffset) {
      firstIdx = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }
  for (let i = firstIdx; i < ranges.length; i++) {
    const m = ranges[i];
    if (m.start >= lineEndOffset) break;
    result.push({
      start: Math.max(m.start, lineStartOffset),
      end: Math.min(m.end, lineEndOffset),
      isActive: i === activeIndex,
    });
  }
  return result;
}

/**
 * Splits a tokenized line into exact character-aligned segments annotated with
 * Find match status (`none`, `occurrence`, `match`, `active`), optional Ctrl+Hover underline range,
 * and original `tokenIndex` (so debugger hover tooltips keep working even inside split tokens).
 * Preserves exact character counts so the `<pre>` underlay stays pixel-aligned with `<textarea>`.
 */
export function segmentLineTokensWithMatches(
  lineTokens: SqlToken[],
  lineStartOffset: number,
  matches: FindMatchRange[],
  activeMatchIndex: number,
  underlineRange?: { start: number; end: number } | null,
  occurrenceMatches?: FindMatchRange[]
): HighlightedTokenSegment[] {
  if (lineTokens.length === 0) return [];

  let lineLen = 0;
  for (const tok of lineTokens) lineLen += tok.value.length;
  const lineEndOffset = lineStartOffset + lineLen;

  const lineMatches = sliceLineRanges(matches, lineStartOffset, lineEndOffset, activeMatchIndex);
  const lineOccurrences = occurrenceMatches
    ? sliceLineRanges(occurrenceMatches, lineStartOffset, lineEndOffset, -1)
    : [];

  const hasUnderline =
    Boolean(underlineRange) &&
    underlineRange!.end > lineStartOffset &&
    underlineRange!.start < lineEndOffset;

  if (lineMatches.length === 0 && lineOccurrences.length === 0 && !hasUnderline) {
    return lineTokens.map((tok, tokenIndex) => ({
      text: tok.value,
      tokenType: tok.type,
      matchKind: 'none',
      tokenIndex,
    }));
  }

  const segments: HighlightedTokenSegment[] = [];
  let cursor = lineStartOffset;

  for (let tokenIndex = 0; tokenIndex < lineTokens.length; tokenIndex++) {
    const tok = lineTokens[tokenIndex];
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
    for (const o of lineOccurrences) {
      if (o.end <= tokStart) continue;
      if (o.start >= tokEnd) break;
      cuts.add(Math.max(tokStart, o.start));
      cuts.add(Math.min(tokEnd, o.end));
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

      let matchKind: 'none' | 'occurrence' | 'match' | 'active' = 'none';
      for (const m of lineMatches) {
        if (segStart >= m.start && segEnd <= m.end) {
          matchKind = m.isActive ? 'active' : 'match';
          break;
        }
      }
      if (matchKind === 'none') {
        for (const o of lineOccurrences) {
          if (segStart >= o.start && segEnd <= o.end) {
            matchKind = 'occurrence';
            break;
          }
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
        tokenIndex,
      });
    }
  }

  return segments;
}
