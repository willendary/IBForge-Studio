export interface SqlStatementRange {
  sql: string;
  /** Offset of the first character of the trimmed statement in the original text */
  start: number;
  /** Offset right after the last character of the trimmed statement (before terminator) */
  end: number;
  /** Offset right after the statement terminator (e.g. ';') in the original text */
  terminatorEnd: number;
  startLine: number;
  endLine: number;
}

export interface ResolvedExecutionTarget {
  sql: string;
  mode: 'SELECTION' | 'STATEMENT_AT_CURSOR' | 'FULL';
  statementIndex?: number;
  totalStatements: number;
  start?: number;
  end?: number;
}

function countLinesUpTo(text: string, offset: number): number {
  let line = 1;
  const limit = Math.min(offset, text.length);
  for (let i = 0; i < limit; i++) {
    if (text[i] === '\n') line++;
  }
  return line;
}

function stripLeadingCommentsAndSpaces(segment: string): { trimmed: string; leadingOffset: number; trailingTrim: number } {
  let i = 0;
  const len = segment.length;

  // Skip leading whitespace and comments so start offset points to actual SQL
  while (i < len) {
    if (/\s/.test(segment[i])) {
      i++;
      continue;
    }
    if (segment[i] === '-' && segment[i + 1] === '-') {
      i += 2;
      while (i < len && segment[i] !== '\n') i++;
      continue;
    }
    if (segment[i] === '/' && segment[i + 1] === '*') {
      i += 2;
      while (i < len && !(segment[i] === '*' && segment[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    break;
  }

  let end = len;
  while (end > i && /\s/.test(segment[end - 1])) end--;

  return {
    trimmed: segment.slice(i, end),
    leadingOffset: i,
    trailingTrim: len - end,
  };
}

/**
 * Splits a Firebird SQL/PSQL script into individual statement ranges while honoring:
 * - single-quoted strings ('...' with '' escapes)
 * - double-quoted identifiers ("..." with "" escapes)
 * - single-line (--) and multi-line (/* * /) comments
 * - SET TERM custom terminators
 * - nested BEGIN ... END and CASE ... END blocks (never splitting on internal PSQL semicolons)
 */
export function splitSqlStatementsWithRanges(source: string): SqlStatementRange[] {
  const ranges: SqlStatementRange[] = [];
  const len = source.length;
  let terminator = ';';
  let stmtStart = 0;
  let i = 0;
  let inSingle = false;
  let inDouble = false;
  let inLineComment = false;
  let inBlockComment = false;
  let beginDepth = 0;
  let caseDepth = 0;

  const pushRange = (rawStart: number, rawEnd: number, termEnd: number) => {
    const rawSlice = source.slice(rawStart, rawEnd);
    const { trimmed, leadingOffset, trailingTrim } = stripLeadingCommentsAndSpaces(rawSlice);
    if (!trimmed) return;
    const start = rawStart + leadingOffset;
    const end = rawEnd - trailingTrim;
    ranges.push({
      sql: trimmed,
      start,
      end,
      terminatorEnd: termEnd,
      startLine: countLinesUpTo(source, start),
      endLine: countLinesUpTo(source, end),
    });
  };

  while (i < len) {
    const ch = source[i];
    const next = source[i + 1];

    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      i++;
      continue;
    }

    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i += 2;
      } else {
        i++;
      }
      continue;
    }

    if (inSingle) {
      if (ch === "'") {
        if (next === "'") {
          i += 2;
          continue;
        }
        inSingle = false;
      }
      i++;
      continue;
    }

    if (inDouble) {
      if (ch === '"') {
        if (next === '"') {
          i += 2;
          continue;
        }
        inDouble = false;
      }
      i++;
      continue;
    }

    // Comments
    if (ch === '-' && next === '-') {
      inLineComment = true;
      i += 2;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i += 2;
      continue;
    }

    // Strings & quoted identifiers
    if (ch === "'") {
      inSingle = true;
      i++;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      i++;
      continue;
    }

    // SET TERM <newTerm> <oldTerm> or glued SET TERM <newTerm><oldTerm> at top level
    if (beginDepth === 0 && caseDepth === 0 && (ch === 'S' || ch === 's')) {
      const prevCh = i > 0 ? source[i - 1] : ' ';
      if (!/[A-Za-z0-9_$]/.test(prevCh)) {
        const rest = source.slice(i);
        const setTermMatch = rest.match(/^SET\s+TERM\s+(\S+)(?:[ \t]+(\S+))?/i);
        if (setTermMatch) {
          pushRange(stmtStart, i, i);
          let newTerm = setTermMatch[1];
          const secondToken = setTermMatch[2];
          let consumeLen = setTermMatch[0].length;

          if (secondToken === terminator) {
            // Standard form: SET TERM ^ ; or SET TERM ; ^
            consumeLen = setTermMatch[0].length;
          } else if (!secondToken && newTerm.length > terminator.length && newTerm.endsWith(terminator)) {
            // Glued form: SET TERM ^; (current terminator=';') or SET TERM ;^ (current terminator='^')
            newTerm = newTerm.slice(0, newTerm.length - terminator.length);
            consumeLen = setTermMatch[0].length;
          } else if (secondToken && secondToken.startsWith(terminator)) {
            // e.g. SET TERM ^ ;--comment
            const afterFirst = rest.indexOf(secondToken, setTermMatch[1].length + 4);
            consumeLen = afterFirst >= 0 ? afterFirst + terminator.length : setTermMatch[0].length;
          } else {
            // Fallback: consume up to end of line
            const rawLineEnd = rest.indexOf('\n');
            consumeLen = rawLineEnd >= 0 ? rawLineEnd + 1 : setTermMatch[0].length;
          }

          if (newTerm) {
            terminator = newTerm;
          }
          i += consumeLen;
          stmtStart = i;
          continue;
        }
      }
    }

    // Track PSQL BEGIN / CASE / END depth so internal ';' never splits a PSQL block
    if (/[A-Za-z_]/.test(ch)) {
      const prevCh = i > 0 ? source[i - 1] : ' ';
      if (!/[A-Za-z0-9_$]/.test(prevCh)) {
        let j = i + 1;
        while (j < len && /[A-Za-z0-9_$]/.test(source[j])) j++;
        const upper = source.slice(i, j).toUpperCase();
        if (upper === 'BEGIN') {
          beginDepth++;
        } else if (upper === 'CASE') {
          caseDepth++;
        } else if (upper === 'END') {
          if (caseDepth > 0) caseDepth--;
          else if (beginDepth > 0) beginDepth--;
        }
        i = j;
        continue;
      }
    }

    // Statement terminator at top level (when not inside BEGIN...END or CASE...END)
    const canSplitHere =
      terminator !== ';' || (beginDepth === 0 && caseDepth === 0);
    if (canSplitHere && source.startsWith(terminator, i)) {
      const termEnd = i + terminator.length;
      pushRange(stmtStart, i, termEnd);
      i = termEnd;
      stmtStart = i;
      continue;
    }

    i++;
  }

  if (stmtStart < len) {
    pushRange(stmtStart, len, len);
  }

  return ranges;
}

/**
 * Resolves the exact SQL statement to execute:
 * 1. If the user has a non-empty text selection (`selectionEnd > selectionStart`), executes ONLY the selection.
 * 2. Otherwise, if there are multiple statements in the editor, executes ONLY the statement under the cursor.
 * 3. Otherwise, executes the single statement in the editor.
 */
export function resolveSqlToExecute(
  source: string,
  selectionStart: number,
  selectionEnd: number
): ResolvedExecutionTarget {
  const spans = splitSqlStatementsWithRanges(source);
  const start = Math.max(0, Math.min(selectionStart, source.length));
  const end = Math.max(start, Math.min(selectionEnd, source.length));

  if (end > start) {
    const selectedRaw = source.slice(start, end);
    const { trimmed } = stripLeadingCommentsAndSpaces(selectedRaw);
    if (trimmed) {
      return {
        sql: trimmed,
        mode: 'SELECTION',
        totalStatements: spans.length,
        start,
        end,
      };
    }
  }

  if (spans.length === 0) {
    return { sql: source.trim(), mode: 'FULL', totalStatements: 0 };
  }

  if (spans.length === 1) {
    return {
      sql: spans[0].sql,
      mode: 'FULL',
      statementIndex: 0,
      totalStatements: 1,
      start: spans[0].start,
      end: spans[0].end,
    };
  }

  const cursor = start;
  const cursorLine = countLinesUpTo(source, cursor);

  // 1. Cursor directly inside a statement (including right up to its terminator)
  for (let idx = 0; idx < spans.length; idx++) {
    const sp = spans[idx];
    if (cursor >= sp.start && cursor <= sp.terminatorEnd) {
      return {
        sql: sp.sql,
        mode: 'STATEMENT_AT_CURSOR',
        statementIndex: idx,
        totalStatements: spans.length,
        start: sp.start,
        end: sp.end,
      };
    }
  }

  // 2. Cursor on the same line right after a statement's terminator (trailing spaces after ';')
  for (let idx = spans.length - 1; idx >= 0; idx--) {
    const sp = spans[idx];
    if (cursor > sp.terminatorEnd && sp.endLine === cursorLine) {
      return {
        sql: sp.sql,
        mode: 'STATEMENT_AT_CURSOR',
        statementIndex: idx,
        totalStatements: spans.length,
        start: sp.start,
        end: sp.end,
      };
    }
  }

  // 3. Cursor on a comment/blank line right before a statement -> pick the next statement
  for (let idx = 0; idx < spans.length; idx++) {
    const sp = spans[idx];
    if (sp.start >= cursor) {
      return {
        sql: sp.sql,
        mode: 'STATEMENT_AT_CURSOR',
        statementIndex: idx,
        totalStatements: spans.length,
        start: sp.start,
        end: sp.end,
      };
    }
  }

  // 4. Cursor at EOF after the last statement -> pick the last statement
  const lastIdx = spans.length - 1;
  return {
    sql: spans[lastIdx].sql,
    mode: 'STATEMENT_AT_CURSOR',
    statementIndex: lastIdx,
    totalStatements: spans.length,
    start: spans[lastIdx].start,
    end: spans[lastIdx].end,
  };
}
