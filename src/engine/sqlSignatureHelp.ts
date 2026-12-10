import { FirebirdDatabase, FunctionDef, ProcParam, ProcedureDef } from './types';

export interface SignatureParam {
  name: string;
  dataType: string;
  defaultValue?: string;
  direction: 'IN' | 'OUT';
}

export interface SqlSignatureHelpResult {
  kind: 'PROCEDURE' | 'FUNCTION';
  name: string;
  inputParams: SignatureParam[];
  outputParams: SignatureParam[];
  returnType?: string;
  activeParamIndex: number;
  anchorOffset: number;
  syntaxStyle: 'PAREN' | 'SPACE_SEPARATED';
  description?: string;
}

/**
 * Masks single-quoted SQL strings, `--` line comments, and `/* ... *\/` block comments
 * with spaces while preserving exact character offsets and newlines.
 */
export function maskSqlStringsAndComments(sql: string): string {
  const out: string[] = new Array(sql.length);
  let i = 0;
  const n = sql.length;

  while (i < n) {
    const ch = sql[i];
    const next = i + 1 < n ? sql[i + 1] : '';

    // Single-line comment --
    if (ch === '-' && next === '-') {
      out[i] = ' ';
      out[i + 1] = ' ';
      i += 2;
      while (i < n && sql[i] !== '\n') {
        out[i] = ' ';
        i++;
      }
      continue;
    }

    // Block comment /* ... */
    if (ch === '/' && next === '*') {
      out[i] = ' ';
      out[i + 1] = ' ';
      i += 2;
      while (i < n) {
        if (sql[i] === '*' && i + 1 < n && sql[i + 1] === '/') {
          out[i] = ' ';
          out[i + 1] = ' ';
          i += 2;
          break;
        }
        out[i] = sql[i] === '\n' ? '\n' : ' ';
        i++;
      }
      continue;
    }

    // Single-quoted string literal '...'
    if (ch === "'") {
      out[i] = ' ';
      i++;
      while (i < n) {
        if (sql[i] === "'") {
          out[i] = ' ';
          i++;
          if (i < n && sql[i] === "'") {
            // Escaped quote ''
            out[i] = ' ';
            i++;
            continue;
          }
          break;
        }
        out[i] = sql[i] === '\n' ? '\n' : ' ';
        i++;
      }
      continue;
    }

    out[i] = ch;
    i++;
  }

  return out.join('');
}

function unquoteIdent(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    return trimmed.slice(1, -1).replace(/""/g, '"');
  }
  return trimmed;
}

function mapParams(params: ProcParam[], direction: 'IN' | 'OUT'): SignatureParam[] {
  return params
    .filter((p) => p.direction === direction)
    .map((p) => ({
      name: p.name,
      dataType: p.dataType,
      defaultValue: p.defaultValue,
      direction: p.direction,
    }));
}

function buildProcedureSignature(
  proc: ProcedureDef,
  activeParamIndex: number,
  anchorOffset: number,
  syntaxStyle: 'PAREN' | 'SPACE_SEPARATED'
): SqlSignatureHelpResult {
  return {
    kind: 'PROCEDURE',
    name: proc.name,
    inputParams: mapParams(proc.params, 'IN'),
    outputParams: mapParams(proc.params, 'OUT'),
    activeParamIndex,
    anchorOffset,
    syntaxStyle,
    description: proc.description,
  };
}

function buildFunctionSignature(
  fn: FunctionDef,
  activeParamIndex: number,
  anchorOffset: number
): SqlSignatureHelpResult {
  const inParams = fn.params
    .filter((p) => p.direction !== 'OUT')
    .map((p) => ({
      name: p.name,
      dataType: p.dataType,
      defaultValue: p.defaultValue,
      direction: 'IN' as const,
    }));
  return {
    kind: 'FUNCTION',
    name: fn.name,
    inputParams: inParams,
    outputParams: [],
    returnType: fn.returnType,
    activeParamIndex,
    anchorOffset,
    syntaxStyle: 'PAREN',
    description: fn.description,
  };
}

function extractCalleeBeforeOffset(
  masked: string,
  original: string,
  openParenOffset: number
): { calleeName: string; anchorOffset: number; contextPrefix: string } | null {
  let end = openParenOffset - 1;
  while (end >= 0 && /\s/.test(masked[end])) end--;
  if (end < 0) return null;

  let start = end;
  let rawIdent = '';

  if (original[end] === '"') {
    start = end - 1;
    while (start >= 0) {
      if (original[start] === '"') {
        if (start > 0 && original[start - 1] === '"') {
          start -= 2;
          continue;
        }
        break;
      }
      start--;
    }
    if (start < 0 || original[start] !== '"') return null;
    rawIdent = original.slice(start, end + 1);
  } else if (/[A-Za-z0-9_$]/.test(masked[end])) {
    while (start > 0 && /[A-Za-z0-9_$]/.test(masked[start - 1])) start--;
    rawIdent = original.slice(start, end + 1);
    if (/^\d+$/.test(rawIdent)) return null;
  } else {
    return null;
  }

  // Handle optional package prefix PKG.PROC
  let prefixEnd = start - 1;
  while (prefixEnd >= 0 && /\s/.test(masked[prefixEnd])) prefixEnd--;
  if (prefixEnd >= 0 && masked[prefixEnd] === '.') {
    let pkgEnd = prefixEnd - 1;
    while (pkgEnd >= 0 && /\s/.test(masked[pkgEnd])) pkgEnd--;
    if (pkgEnd >= 0 && /[A-Za-z0-9_$"]/.test(original[pkgEnd])) {
      let pkgStart = pkgEnd;
      while (pkgStart > 0 && /[A-Za-z0-9_$"]/.test(original[pkgStart - 1])) pkgStart--;
      prefixEnd = pkgStart - 1;
    }
  }

  const contextPrefix = masked.slice(Math.max(0, prefixEnd - 80), Math.max(0, prefixEnd + 1));
  return {
    calleeName: unquoteIdent(rawIdent),
    anchorOffset: start,
    contextPrefix,
  };
}

function prefersProcedureInContext(contextPrefix: string): boolean {
  return /\b(?:EXECUTE\s+PROCEDURE|FROM|JOIN)\s*$/i.test(contextPrefix);
}

/**
 * Resolves live Signature Help for Firebird Stored Procedures and Functions at `cursorPos`.
 * Supports:
 * - `EXECUTE PROCEDURE PROC_NAME(arg1, arg2)`
 * - `EXECUTE PROCEDURE PROC_NAME arg1, arg2` (space-separated Firebird syntax)
 * - `SELECT * FROM PROC_NAME(arg1, arg2)` / `JOIN PROC_NAME(arg1, arg2)`
 * - Nested calls `PROC_A(FN_B(x, y), z)` (innermost call wins)
 */
export function getSqlSignatureHelp(
  sql: string,
  cursorPos: number,
  db?: FirebirdDatabase | null
): SqlSignatureHelpResult | null {
  if (!db || !sql) return null;
  if (db.procedures.length === 0 && db.functions.length === 0) return null;

  const clampedPos = Math.max(0, Math.min(cursorPos, sql.length));
  const masked = maskSqlStringsAndComments(sql);

  const procMap = new Map<string, ProcedureDef>();
  for (const p of db.procedures) {
    procMap.set(p.name.toUpperCase(), p);
  }
  const fnMap = new Map<string, FunctionDef>();
  for (const f of db.functions) {
    fnMap.set(f.name.toUpperCase(), f);
  }

  // 1. Track enclosing open parenthesis frames up to cursorPos
  const frames: { openOffset: number; commaCount: number }[] = [];
  for (let i = 0; i < clampedPos; i++) {
    const ch = masked[i];
    if (ch === '(') {
      frames.push({ openOffset: i, commaCount: 0 });
    } else if (ch === ')') {
      if (frames.length > 0) frames.pop();
    } else if (ch === ',') {
      if (frames.length > 0) {
        frames[frames.length - 1].commaCount += 1;
      }
    } else if (ch === ';') {
      frames.length = 0;
    }
  }

  // Walk enclosing frames from innermost to outermost
  for (let fIdx = frames.length - 1; fIdx >= 0; fIdx--) {
    const frame = frames[fIdx];
    const callee = extractCalleeBeforeOffset(masked, sql, frame.openOffset);
    if (!callee) continue;

    const upperName = callee.calleeName.toUpperCase();
    const proc = procMap.get(upperName);
    const fn = fnMap.get(upperName);

    if (prefersProcedureInContext(callee.contextPrefix)) {
      if (proc) {
        return buildProcedureSignature(proc, frame.commaCount, callee.anchorOffset, 'PAREN');
      }
      if (fn) {
        return buildFunctionSignature(fn, frame.commaCount, callee.anchorOffset);
      }
    } else {
      if (fn) {
        return buildFunctionSignature(fn, frame.commaCount, callee.anchorOffset);
      }
      if (proc) {
        return buildProcedureSignature(proc, frame.commaCount, callee.anchorOffset, 'PAREN');
      }
    }
  }

  // 2. Space-separated Firebird syntax: `EXECUTE PROCEDURE PROC_NAME arg1, arg2`
  const stmtStart = masked.lastIndexOf(';', clampedPos - 1) + 1;
  const maskedSlice = masked.slice(stmtStart, clampedPos);
  const originalSlice = sql.slice(stmtStart, clampedPos);

  const execMatch = /\bEXECUTE\s+PROCEDURE\s+(?:"[^"]+"|[A-Za-z_][A-Za-z0-9_$]*)(?=\s|$)/i.exec(
    maskedSlice
  );
  if (execMatch) {
    const fullMatchStart = stmtStart + execMatch.index;
    const rawHeader = originalSlice.slice(execMatch.index, execMatch.index + execMatch[0].length);
    const nameMatch = /("[^"]+"|[A-Za-z_][A-Za-z0-9_$]*)$/.exec(rawHeader);
    if (nameMatch) {
      const procName = unquoteIdent(nameMatch[1]);
      const proc = procMap.get(procName.toUpperCase());
      if (proc) {
        const afterNameIdx = execMatch.index + execMatch[0].length;
        const tail = maskedSlice.slice(afterNameIdx);

        // Must have at least one whitespace character after the procedure name and not start with '('
        if (/^\s+/.test(tail) && !/^\s*\(/.test(tail)) {
          // Stop if cursor is already inside RETURNING_VALUES clause
          if (!/\bRETURNING_VALUES\b/i.test(tail)) {
            let depth = 0;
            let commas = 0;
            for (let i = 0; i < tail.length; i++) {
              const ch = tail[i];
              if (ch === '(') depth++;
              else if (ch === ')') depth = Math.max(0, depth - 1);
              else if (ch === ',' && depth === 0) commas++;
            }
            const nameOffset = fullMatchStart + rawHeader.length - nameMatch[1].length;
            return buildProcedureSignature(proc, commas, nameOffset, 'SPACE_SEPARATED');
          }
        }
      }
    }
  }

  return null;
}
