import {
  DebugFrame,
  DebugSession,
  FirebirdDatabase,
  ProcedureDef,
  QueryResult,
  RowRecord,
  SqlValue,
} from './types';
import {
  evaluateCondition,
  evaluateExpression,
  evaluateOfflineSelect,
  stripSqlComments,
} from './psqlExprEval';
import {
  coerceValueToFirebirdType,
  formatTemporalDisplay,
  isTemporalType,
  parseEditedCellInput,
  resolveDomainDataType,
  stripFirebirdTypeQualifiers,
  toFirebirdSqlLiteral,
} from './gridEditEngine';

export interface PsqlDebugOptions {
  /** Optional real Firebird query executor (used for read-only SELECT / FOR SELECT / EXECUTE STATEMENT SELECT during debugging). */
  runQuery?: (sql: string) => Promise<QueryResult>;
  /** Safety cap on total debug frames to protect against infinite WHILE loops. */
  maxSteps?: number;
  /** Maximum rows fetched per FOR SELECT cursor during debugging. */
  maxCursorRows?: number;
  /** Internal recursion guard for EXECUTE PROCEDURE sub-calls. */
  _depth?: number;
}

interface Token {
  type: 'WORD' | 'STRING' | 'SYMBOL';
  value: string;
  upper: string;
  line: number;
}

type PsqlNode =
  | { kind: 'BLOCK'; line: number; body: PsqlNode[] }
  | { kind: 'AUTONOMOUS'; line: number; body: PsqlNode }
  | { kind: 'WHEN_HANDLER'; line: number; clause: string; body: PsqlNode }
  | { kind: 'IF'; line: number; condition: string; thenBranch: PsqlNode; elseBranch?: PsqlNode }
  | { kind: 'WHILE'; line: number; label?: string; condition: string; body: PsqlNode }
  | {
      kind: 'FOR_SELECT';
      line: number;
      label?: string;
      selectSql: string;
      selectTokens: Token[];
      intoVars: string[];
      body: PsqlNode;
    }
  | {
      kind: 'FOR_EXEC_STMT';
      line: number;
      label?: string;
      sqlExpr: string;
      namedParams: { name: string; expr: string }[];
      intoVars: string[];
      body: PsqlNode;
      raw: string;
    }
  | { kind: 'SELECT_INTO'; line: number; selectSql: string; selectTokens: Token[]; intoVars: string[]; raw: string }
  | {
      kind: 'EXEC_STMT';
      line: number;
      sqlExpr: string;
      namedParams: { name: string; expr: string }[];
      intoVars: string[];
      raw: string;
    }
  | {
      kind: 'EXEC_PROC';
      line: number;
      procName: string;
      argExprs: string[];
      returningVars: string[];
      raw: string;
    }
  | { kind: 'SUSPEND'; line: number }
  | { kind: 'EXIT'; line: number }
  | { kind: 'LEAVE'; line: number; label?: string }
  | { kind: 'CONTINUE'; line: number; label?: string }
  | { kind: 'EXCEPTION'; line: number; name: string; customMessage?: string }
  | { kind: 'ASSIGN'; line: number; target: string; expr: string; raw: string }
  | { kind: 'DML'; line: number; raw: string }
  | { kind: 'STMT'; line: number; raw: string };

const KEYWORDS_SPACE_BEFORE_PAREN = new Set([
  'SELECT', 'FROM', 'WHERE', 'JOIN', 'ON', 'AND', 'OR', 'NOT', 'IN', 'EXISTS',
  'WHEN', 'THEN', 'ELSE', 'CASE', 'IF', 'WHILE', 'VALUES', 'SET', 'AS', 'INTO',
  'UNION', 'ALL', 'ANY', 'SOME', 'BETWEEN', 'HAVING', 'RETURN', 'RETURNING', 'RETURNING_VALUES',
  'STATEMENT', 'PROCEDURE',
]);

const SAFE_CAST_TYPE_RE =
  /^(?:VAR)?CHAR\s*\(\s*\d+\s*\)|^N?(?:VAR)?CHAR\s*\(\s*\d+\s*\)|^(?:SMALL|BIG)?INT(?:EGER|128)?$|^NUMERIC\s*\(\s*\d+(?:\s*,\s*\d+)?\s*\)$|^DECIMAL\s*\(\s*\d+(?:\s*,\s*\d+)?\s*\)$|^DOUBLE\s+PRECISION$|^FLOAT$|^REAL$|^DATE$|^TIME$|^TIMESTAMP$|^BOOLEAN$/i;

const DATE_PART_KEYWORDS = new Set([
  'YEAR', 'MONTH', 'DAY', 'WEEK', 'HOUR', 'MINUTE', 'SECOND', 'MILLISECOND', 'WEEKDAY', 'YEARDAY',
]);

const TRIM_SPEC_KEYWORDS = new Set(['LEADING', 'TRAILING', 'BOTH']);

/**
 * Formats a Firebird procedure parameter default value (`'T'`, `CURRENT_DATE`, `0`, `NULL`, etc.)
 * into a clean string for pre-populating UI parameter inputs (matching IBExpert behavior).
 */
export function formatParamDefaultForInput(
  defaultValue: string | undefined,
  dataType: string
): { value: string; isNull: boolean } {
  if (!defaultValue) return { value: '', isNull: false };
  const cleaned = defaultValue
    .trim()
    .replace(/^(?:DEFAULT\s+|=\s*)/i, '')
    .trim();
  if (!cleaned) return { value: '', isNull: false };
  if (/^NULL$/i.test(cleaned)) return { value: '', isNull: true };

  // Strip surrounding SQL quotes for string / temporal literals ('T' -> T, '' -> '')
  if (cleaned.length >= 2 && cleaned.startsWith("'") && cleaned.endsWith("'")) {
    const inner = cleaned.slice(1, -1).replace(/''/g, "'");
    if (isTemporalType(dataType)) {
      const parsed = parseEditedCellInput(inner, dataType);
      if (!parsed.error && parsed.value !== null) {
        return { value: formatTemporalDisplay(parsed.value, dataType), isNull: false };
      }
    }
    return { value: inner, isNull: false };
  }

  // Evaluate temporal defaults like CURRENT_DATE / TODAY / NOW / CURRENT_TIMESTAMP for display
  if (isTemporalType(dataType)) {
    const parsed = parseEditedCellInput(cleaned, dataType);
    if (!parsed.error && parsed.value !== null) {
      return { value: formatTemporalDisplay(parsed.value, dataType), isNull: false };
    }
  }

  return { value: cleaned, isNull: false };
}

/**
 * Tokenize PSQL source while accurately stripping single-line (--), multi-line (/* * /) comments
 * and preserving exact 1-based line numbers and string literals.
 */
function tokenizePsql(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  let line = 1;
  const n = source.length;

  while (i < n) {
    const ch = source[i];
    const next = source[i + 1];

    if (ch === '\n') {
      line++;
      i++;
      continue;
    }
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    // Line comment --
    if (ch === '-' && next === '-') {
      i += 2;
      while (i < n && source[i] !== '\n') i++;
      continue;
    }

    // Block comment /* ... */
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < n) {
        if (source[i] === '\n') line++;
        if (source[i] === '*' && source[i + 1] === '/') {
          i += 2;
          break;
        }
        i++;
      }
      continue;
    }

    // Single-quoted string literal
    if (ch === "'") {
      const startLine = line;
      let str = "'";
      i++;
      while (i < n) {
        if (source[i] === '\n') line++;
        if (source[i] === "'" && source[i + 1] === "'") {
          str += "''";
          i += 2;
          continue;
        }
        str += source[i];
        if (source[i] === "'") {
          i++;
          break;
        }
        i++;
      }
      tokens.push({ type: 'STRING', value: str, upper: str, line: startLine });
      continue;
    }

    // Double-quoted identifier
    if (ch === '"') {
      const startLine = line;
      let str = '"';
      i++;
      while (i < n) {
        if (source[i] === '\n') line++;
        str += source[i];
        if (source[i] === '"') {
          i++;
          break;
        }
        i++;
      }
      tokens.push({ type: 'WORD', value: str, upper: str.toUpperCase(), line: startLine });
      continue;
    }

    // Word / identifier / number
    if (/[A-Za-z0-9_$]/.test(ch)) {
      const startLine = line;
      let word = '';
      while (i < n && /[A-Za-z0-9_$.]/.test(source[i])) {
        if (source[i] === '.' && !/^\d+$/.test(word) && !/[A-Za-z0-9_$]/.test(source[i + 1] || '')) {
          break;
        }
        word += source[i];
        i++;
      }
      tokens.push({ type: 'WORD', value: word, upper: word.toUpperCase(), line: startLine });
      continue;
    }

    // Two-char operators
    const two = ch + (next || '');
    if (['||', '<>', '!=', '<=', '>=', ':='].includes(two)) {
      tokens.push({ type: 'SYMBOL', value: two, upper: two, line });
      i += 2;
      continue;
    }

    tokens.push({ type: 'SYMBOL', value: ch, upper: ch, line });
    i++;
  }

  return tokens;
}

function joinTokens(tokens: Token[]): string {
  let out = '';
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const prev = tokens[i - 1];
    if (!prev) {
      out += t.value;
      continue;
    }
    const noSpaceBefore =
      t.value === ',' ||
      t.value === ';' ||
      t.value === ')' ||
      t.value === '.' ||
      (t.value === '(' && prev.type === 'WORD' && !KEYWORDS_SPACE_BEFORE_PAREN.has(prev.upper));
    const noSpaceAfter = prev.value === '(' || prev.value === ':' || prev.value === '.';
    out += (noSpaceBefore || noSpaceAfter ? '' : ' ') + t.value;
  }
  return out.trim();
}

/**
 * Finds the top-level `BEGIN` token of the procedure body, skipping over Firebird 3.0+
 * local `DECLARE FUNCTION ... BEGIN ... END` / `DECLARE PROCEDURE ... BEGIN ... END` blocks.
 */
function findMainBeginIndex(tokens: Token[]): number {
  let i = 0;
  const n = tokens.length;

  while (i < n) {
    const t = tokens[i];
    if (t.type === 'WORD' && t.upper === 'DECLARE') {
      const next = tokens[i + 1];
      if (next && next.type === 'WORD' && (next.upper === 'FUNCTION' || next.upper === 'PROCEDURE')) {
        // Advance to this sub-routine's BEGIN and skip through its matching END
        i += 2;
        while (i < n && !(tokens[i].type === 'WORD' && tokens[i].upper === 'BEGIN')) {
          i++;
        }
        if (i < n && tokens[i].type === 'WORD' && tokens[i].upper === 'BEGIN') {
          let depth = 0;
          let caseDepth = 0;
          while (i < n) {
            const cur = tokens[i];
            if (cur.type === 'WORD' && cur.upper === 'BEGIN') {
              depth++;
            } else if (cur.type === 'WORD' && cur.upper === 'CASE') {
              caseDepth++;
            } else if (cur.type === 'WORD' && cur.upper === 'END') {
              if (caseDepth > 0) {
                caseDepth--;
              } else {
                depth--;
                if (depth <= 0) {
                  i++;
                  break;
                }
              }
            }
            i++;
          }
        }
        continue;
      }
      // Regular DECLARE [VARIABLE] / DECLARE CURSOR: advance past ';'
      let pDepth = 0;
      i++;
      while (i < n) {
        if (tokens[i].value === '(') pDepth++;
        else if (tokens[i].value === ')') pDepth = Math.max(0, pDepth - 1);
        else if (tokens[i].value === ';' && pDepth === 0) {
          i++;
          break;
        }
        i++;
      }
      continue;
    }

    if (t.type === 'WORD' && t.upper === 'BEGIN') {
      return i;
    }
    i++;
  }

  return tokens.findIndex((t) => t.type === 'WORD' && t.upper === 'BEGIN');
}

function extractDeclaredVariables(
  tokens: Token[],
  beginTokenIdx: number
): { name: string; dataType?: string; defaultExpr?: string }[] {
  const result: { name: string; dataType?: string; defaultExpr?: string }[] = [];
  let i = 0;
  const limit = beginTokenIdx >= 0 ? beginTokenIdx : tokens.length;

  while (i < limit) {
    if (tokens[i].type === 'WORD' && tokens[i].upper === 'DECLARE') {
      i++;
      const next = tokens[i];
      if (!next || next.type !== 'WORD') {
        i++;
        continue;
      }
      // Skip Firebird 3+ sub-functions / sub-procedures completely
      if (next.upper === 'FUNCTION' || next.upper === 'PROCEDURE') {
        let depth = 0;
        let caseDepth = 0;
        let sawBegin = false;
        while (i < limit) {
          const cur = tokens[i];
          if (cur.type === 'WORD' && cur.upper === 'BEGIN') {
            sawBegin = true;
            depth++;
          } else if (cur.type === 'WORD' && cur.upper === 'CASE') {
            caseDepth++;
          } else if (cur.type === 'WORD' && cur.upper === 'END') {
            if (caseDepth > 0) caseDepth--;
            else if (sawBegin) {
              depth--;
              if (depth <= 0) {
                i++;
                break;
              }
            }
          }
          i++;
        }
        continue;
      }

      if (next.upper === 'VARIABLE') {
        i++;
      }
      if (i < limit && tokens[i].type === 'WORD') {
        const name = tokens[i].upper.replace(/^"|"$/g, '');
        // Skip `DECLARE c_cur CURSOR FOR (...)`
        if (tokens[i + 1]?.type === 'WORD' && tokens[i + 1].upper === 'CURSOR') {
          let pDepth = 0;
          while (i < limit) {
            if (tokens[i].value === '(') pDepth++;
            else if (tokens[i].value === ')') pDepth = Math.max(0, pDepth - 1);
            else if (tokens[i].value === ';' && pDepth === 0) break;
            i++;
          }
          i++;
          continue;
        }

        i++;
        const rest: Token[] = [];
        let pDepth = 0;
        while (i < limit) {
          if (tokens[i].value === '(') pDepth++;
          else if (tokens[i].value === ')') pDepth = Math.max(0, pDepth - 1);
          else if (tokens[i].value === ';' && pDepth === 0) break;
          rest.push(tokens[i]);
          i++;
        }
        let eqIdx = -1;
        let restDepth = 0;
        for (let k = 0; k < rest.length; k++) {
          if (rest[k].value === '(') restDepth++;
          else if (rest[k].value === ')') restDepth = Math.max(0, restDepth - 1);
          else if (
            restDepth === 0 &&
            (rest[k].value === '=' || (rest[k].type === 'WORD' && rest[k].upper === 'DEFAULT'))
          ) {
            eqIdx = k;
            break;
          }
        }
        const typeTokens = eqIdx >= 0 ? rest.slice(0, eqIdx) : rest;
        const dataType = typeTokens.length > 0 ? joinTokens(typeTokens) : undefined;
        const defaultExpr = eqIdx >= 0 ? joinTokens(rest.slice(eqIdx + 1)) : undefined;
        result.push({ name, dataType, defaultExpr });
      }
    }
    i++;
  }
  return result;
}

const POST_INTO_CLAUSES = new Set([
  'FROM', 'WHERE', 'GROUP', 'HAVING', 'ORDER', 'PLAN', 'ROWS', 'FETCH', 'UNION', 'AS', 'FOR',
]);

/**
 * Splits a top-level `SELECT ... INTO :v1, :v2` (or `SELECT ... INTO :v1 FROM ...` or `WITH ... SELECT ... INTO ...`)
 * cleanly using token depth awareness and strips PSQL-only `AS CURSOR <name>` clauses.
 */
function splitSelectIntoTokens(
  stmtTokens: Token[]
): { selectTokens: Token[]; selectSql: string; intoVars: string[] } | null {
  if (stmtTokens.length === 0) return null;
  const firstUpper = stmtTokens[0].type === 'WORD' ? stmtTokens[0].upper : '';
  if (firstUpper !== 'SELECT' && firstUpper !== 'WITH') return null;

  let parenDepth = 0;
  let caseDepth = 0;
  let intoIdx = -1;

  for (let i = 0; i < stmtTokens.length; i++) {
    const t = stmtTokens[i];
    if (t.value === '(') parenDepth++;
    else if (t.value === ')') parenDepth = Math.max(0, parenDepth - 1);
    else if (t.type === 'WORD' && t.upper === 'CASE') caseDepth++;
    else if (t.type === 'WORD' && t.upper === 'END' && caseDepth > 0) caseDepth--;
    else if (parenDepth === 0 && caseDepth === 0 && t.type === 'WORD' && t.upper === 'INTO') {
      intoIdx = i;
      break;
    }
  }

  if (intoIdx < 0) return null;

  // Collect INTO target variables until end of statement or a top-level post-INTO SQL clause (e.g. FROM, AS CURSOR)
  let afterIntoIdx = stmtTokens.length;
  for (let i = intoIdx + 1; i < stmtTokens.length; i++) {
    const t = stmtTokens[i];
    if (t.type === 'WORD' && POST_INTO_CLAUSES.has(t.upper)) {
      afterIntoIdx = i;
      break;
    }
  }

  const varTokens = stmtTokens.slice(intoIdx + 1, afterIntoIdx);
  const intoVars = joinTokens(varTokens)
    .split(',')
    .map((v) => v.trim().replace(/^:/, '').replace(/^"|"$/g, '').toUpperCase())
    .filter(Boolean);

  if (intoVars.length === 0) return null;

  // Strip PSQL-only `AS CURSOR <cursorName>` suffix if present after INTO
  let trailingTokens = stmtTokens.slice(afterIntoIdx);
  if (
    trailingTokens.length >= 2 &&
    trailingTokens[0].type === 'WORD' &&
    trailingTokens[0].upper === 'AS' &&
    trailingTokens[1].type === 'WORD' &&
    trailingTokens[1].upper === 'CURSOR'
  ) {
    trailingTokens = trailingTokens.slice(3);
  }

  const selectTokens = [...stmtTokens.slice(0, intoIdx), ...trailingTokens];
  const selectSql = joinTokens(selectTokens);
  return { selectTokens, selectSql, intoVars };
}

function splitTokensByTopLevelComma(tokens: Token[]): Token[][] {
  const parts: Token[][] = [];
  let current: Token[] = [];
  let paren = 0;
  let caseDepth = 0;
  for (const t of tokens) {
    if (t.value === '(') paren++;
    else if (t.value === ')') paren = Math.max(0, paren - 1);
    else if (t.type === 'WORD' && t.upper === 'CASE') caseDepth++;
    else if (t.type === 'WORD' && t.upper === 'END' && caseDepth > 0) caseDepth--;
    else if (paren === 0 && caseDepth === 0 && t.value === ',') {
      parts.push(current);
      current = [];
      continue;
    }
    current.push(t);
  }
  if (current.length > 0) parts.push(current);
  return parts;
}

/**
 * Parses `EXECUTE PROCEDURE <name> [(args)] [RETURNING_VALUES [:v1, :v2] | (:v1, :v2)]`.
 */
function parseExecuteProcedureTokens(
  stmtTokens: Token[]
): { procName: string; argExprs: string[]; returningVars: string[] } | null {
  if (
    stmtTokens.length < 3 ||
    stmtTokens[0].type !== 'WORD' ||
    stmtTokens[0].upper !== 'EXECUTE' ||
    stmtTokens[1].type !== 'WORD' ||
    stmtTokens[1].upper !== 'PROCEDURE'
  ) {
    return null;
  }

  let idx = 2;
  if (stmtTokens[idx]?.type !== 'WORD') return null;
  const procName = stmtTokens[idx].value.replace(/^"|"$/g, '').toUpperCase();
  idx++;

  // Locate optional top-level RETURNING_VALUES
  let retIdx = -1;
  let depth = 0;
  for (let i = idx; i < stmtTokens.length; i++) {
    if (stmtTokens[i].value === '(') depth++;
    else if (stmtTokens[i].value === ')') depth = Math.max(0, depth - 1);
    else if (depth === 0 && stmtTokens[i].type === 'WORD' && stmtTokens[i].upper === 'RETURNING_VALUES') {
      retIdx = i;
      break;
    }
  }

  let argTokens = stmtTokens.slice(idx, retIdx >= 0 ? retIdx : stmtTokens.length);
  // Strip outer parens around argument list if balanced
  if (argTokens.length >= 2 && argTokens[0].value === '(' && argTokens[argTokens.length - 1].value === ')') {
    let d = 0;
    let wraps = true;
    for (let k = 0; k < argTokens.length; k++) {
      if (argTokens[k].value === '(') d++;
      else if (argTokens[k].value === ')') d--;
      if (d === 0 && k < argTokens.length - 1) {
        wraps = false;
        break;
      }
    }
    if (wraps) argTokens = argTokens.slice(1, -1);
  }

  const argExprs =
    argTokens.length > 0
      ? splitTokensByTopLevelComma(argTokens)
          .map((part) => joinTokens(part))
          .filter(Boolean)
      : [];

  let returningVars: string[] = [];
  if (retIdx >= 0) {
    let retTokens = stmtTokens.slice(retIdx + 1);
    if (retTokens.length >= 2 && retTokens[0].value === '(' && retTokens[retTokens.length - 1].value === ')') {
      retTokens = retTokens.slice(1, -1);
    }
    returningVars = joinTokens(retTokens)
      .split(',')
      .map((v) => v.trim().replace(/^:/, '').replace(/^"|"$/g, '').toUpperCase())
      .filter(Boolean);
  }

  return { procName, argExprs, returningVars };
}

/**
 * Parses `[FOR] EXECUTE STATEMENT <sqlExpr> [(namedParams)] [WITH ...] [INTO :v1, :v2]`
 */
function parseExecuteStatementTokens(
  stmtTokens: Token[]
): { sqlExpr: string; namedParams: { name: string; expr: string }[]; intoVars: string[] } | null {
  if (
    stmtTokens.length < 3 ||
    stmtTokens[0].type !== 'WORD' ||
    stmtTokens[0].upper !== 'EXECUTE' ||
    stmtTokens[1].type !== 'WORD' ||
    stmtTokens[1].upper !== 'STATEMENT'
  ) {
    return null;
  }

  let bodyTokens = stmtTokens.slice(2);
  let intoVars: string[] = [];

  // Find top-level INTO
  let intoIdx = -1;
  let depth = 0;
  let caseDepth = 0;
  for (let i = 0; i < bodyTokens.length; i++) {
    const t = bodyTokens[i];
    if (t.value === '(') depth++;
    else if (t.value === ')') depth = Math.max(0, depth - 1);
    else if (t.type === 'WORD' && t.upper === 'CASE') caseDepth++;
    else if (t.type === 'WORD' && t.upper === 'END' && caseDepth > 0) caseDepth--;
    else if (depth === 0 && caseDepth === 0 && t.type === 'WORD' && t.upper === 'INTO') {
      intoIdx = i;
      break;
    }
  }

  if (intoIdx >= 0) {
    let varEnd = bodyTokens.length;
    for (let i = intoIdx + 1; i < bodyTokens.length; i++) {
      if (bodyTokens[i].type === 'WORD' && bodyTokens[i].upper === 'AS') {
        varEnd = i;
        break;
      }
    }
    intoVars = joinTokens(bodyTokens.slice(intoIdx + 1, varEnd))
      .split(',')
      .map((v) => v.trim().replace(/^:/, '').replace(/^"|"$/g, '').toUpperCase())
      .filter(Boolean);
    bodyTokens = bodyTokens.slice(0, intoIdx);
  }

  // Strip optional Firebird 2.5+ trailing clauses: ON EXTERNAL ..., WITH AUTONOMOUS/COMMON/CALLER..., AS USER...
  let clauseCut = bodyTokens.length;
  depth = 0;
  caseDepth = 0;
  for (let i = 0; i < bodyTokens.length; i++) {
    const t = bodyTokens[i];
    if (t.value === '(') depth++;
    else if (t.value === ')') depth = Math.max(0, depth - 1);
    else if (t.type === 'WORD' && t.upper === 'CASE') caseDepth++;
    else if (t.type === 'WORD' && t.upper === 'END' && caseDepth > 0) caseDepth--;
    else if (depth === 0 && caseDepth === 0 && t.type === 'WORD') {
      if (
        (t.upper === 'ON' && bodyTokens[i + 1]?.upper === 'EXTERNAL') ||
        (t.upper === 'WITH' &&
          ['AUTONOMOUS', 'COMMON', 'CALLER'].includes(bodyTokens[i + 1]?.upper || '')) ||
        (t.upper === 'AS' && bodyTokens[i + 1]?.upper === 'USER')
      ) {
        clauseCut = i;
        break;
      }
    }
  }
  bodyTokens = bodyTokens.slice(0, clauseCut);

  // Check for Firebird 2.5+ parameterized form: EXECUTE STATEMENT (<sqlExpr>) (<p1> := <e1>, ...)
  const namedParams: { name: string; expr: string }[] = [];
  if (bodyTokens.length >= 4 && bodyTokens[0].value === '(') {
    let firstClose = -1;
    let d = 0;
    for (let i = 0; i < bodyTokens.length; i++) {
      if (bodyTokens[i].value === '(') d++;
      else if (bodyTokens[i].value === ')') {
        d--;
        if (d === 0) {
          firstClose = i;
          break;
        }
      }
    }
    if (
      firstClose > 0 &&
      firstClose < bodyTokens.length - 1 &&
      bodyTokens[firstClose + 1]?.value === '(' &&
      bodyTokens[bodyTokens.length - 1]?.value === ')'
    ) {
      const sqlExprTokens = bodyTokens.slice(1, firstClose);
      const paramListTokens = bodyTokens.slice(firstClose + 2, -1);
      for (const part of splitTokensByTopLevelComma(paramListTokens)) {
        const assignIdx = part.findIndex((tok) => tok.value === ':=');
        if (assignIdx > 0) {
          const pname = joinTokens(part.slice(0, assignIdx))
            .replace(/^"|"$/g, '')
            .replace(/^:/, '')
            .toUpperCase();
          const pexpr = joinTokens(part.slice(assignIdx + 1));
          if (pname && pexpr) namedParams.push({ name: pname, expr: pexpr });
        }
      }
      return { sqlExpr: joinTokens(sqlExprTokens), namedParams, intoVars };
    }
  }

  return { sqlExpr: joinTokens(bodyTokens), namedParams, intoVars };
}

const NON_COLUMN_SINGLE_WORDS = new Set([
  'NULL',
  'TRUE',
  'FALSE',
  'UNKNOWN',
  'CURRENT_DATE',
  'CURRENT_TIME',
  'CURRENT_TIMESTAMP',
  'CURRENT_USER',
  'CURRENT_ROLE',
  'CURRENT_CONNECTION',
  'CURRENT_TRANSACTION',
  'LOCALTIME',
  'LOCALTIMESTAMP',
  'USER',
  'TODAY',
  'NOW',
  'YESTERDAY',
  'TOMORROW',
]);

const NON_ALIAS_TRAILING_WORDS = new Set([
  'END',
  'NULL',
  'TRUE',
  'FALSE',
  'UNKNOWN',
  'AND',
  'OR',
  'NOT',
  'IS',
  'IN',
  'LIKE',
  'CONTAINING',
  'STARTING',
  'WITH',
  'BETWEEN',
  'CASE',
  'WHEN',
  'THEN',
  'ELSE',
  'FROM',
  'AS',
  'DESC',
  'ASC',
  'NULLS',
  'FIRST',
  'LAST',
  'DISTINCT',
  'ALL',
  'COLLATE',
  'CURRENT_DATE',
  'CURRENT_TIME',
  'CURRENT_TIMESTAMP',
  'CURRENT_USER',
  'CURRENT_ROLE',
]);

const PREV_FORBIDS_IMPLICIT_ALIAS = new Set([
  'AS',
  'AND',
  'OR',
  'NOT',
  'IS',
  'IN',
  'LIKE',
  'CONTAINING',
  'STARTING',
  'WITH',
  'FROM',
  'BETWEEN',
  'WHEN',
  'THEN',
  'ELSE',
  'CASE',
  'CAST',
  'COLLATE',
  'DISTINCT',
  'ALL',
  'FIRST',
  'SKIP',
  'UNION',
  'OVER',
  'BY',
  'ORDER',
  'GROUP',
  'HAVING',
  'WHERE',
  'ON',
  'JOIN',
  'SET',
  'INTO',
  'TO',
  'FOR',
  'OF',
  'CHARACTER',
  'VARYING',
  'PRECISION',
  'DOUBLE',
  'SUB_TYPE',
  'SEGMENT',
  'SIZE',
  'ESCAPE',
  'SIMILAR',
]);

function isWildcardProjection(proj: Token[]): boolean {
  if (proj.length === 1 && (proj[0].value === '*' || proj[0].value.endsWith('.*'))) {
    return true;
  }
  if (proj.length >= 2 && proj[proj.length - 1].value === '*' && proj[proj.length - 2].value === '.') {
    let depth = 0;
    for (let i = 0; i < proj.length - 2; i++) {
      if (proj[i].value === '(') depth++;
      else if (proj[i].value === ')') depth = Math.max(0, depth - 1);
    }
    if (depth === 0) return true;
  }
  return false;
}

function isBareColumnReference(proj: Token[]): string | null {
  if (proj.length !== 1) return null;
  const tok = proj[0];
  if (tok.type !== 'WORD') return null;
  if (/^\d/.test(tok.value)) return null;
  if (NON_COLUMN_SINGLE_WORDS.has(tok.upper)) return null;
  const dotParts = tok.value.split('.');
  const colPart = dotParts[dotParts.length - 1];
  if (!colPart || /^\d/.test(colPart)) return null;
  return colPart.replace(/^"|"$/g, '').toUpperCase();
}

function detectImplicitTrailingAlias(proj: Token[]): string | null {
  if (proj.length < 2) return null;
  const last = proj[proj.length - 1];
  const prev = proj[proj.length - 2];
  if (last.type !== 'WORD') return null;
  if (/^\d/.test(last.value) || last.value.includes('.')) return null;
  if (!last.value.startsWith('"') && NON_ALIAS_TRAILING_WORDS.has(last.upper)) return null;
  if (prev.type === 'SYMBOL' && prev.value !== ')') return null;
  if (prev.type === 'WORD' && PREV_FORBIDS_IMPLICIT_ALIAS.has(prev.upper)) return null;
  return last.value.replace(/^"|"$/g, '').toUpperCase();
}

/**
 * Ensures every projection in a top-level SELECT list has a unique column alias so that
 * row objects never collapse duplicate unaliased expressions (e.g. multiple `COALESCE(...)`
 * or `SUM(...)` calls) or shift values into the wrong INTO variable.
 */
function ensureUniqueSelectAliases(selectTokens: Token[]): { sql: string; aliasKeys: string[] | null } {
  let parenDepth = 0;
  let caseDepth = 0;
  let selectIdx = -1;
  for (let i = 0; i < selectTokens.length; i++) {
    const t = selectTokens[i];
    if (t.value === '(') parenDepth++;
    else if (t.value === ')') parenDepth = Math.max(0, parenDepth - 1);
    else if (t.type === 'WORD' && t.upper === 'CASE') caseDepth++;
    else if (t.type === 'WORD' && t.upper === 'END' && caseDepth > 0) caseDepth--;
    else if (parenDepth === 0 && caseDepth === 0 && t.type === 'WORD' && t.upper === 'SELECT') {
      selectIdx = i;
      break;
    }
  }
  if (selectIdx < 0) return { sql: joinTokens(selectTokens), aliasKeys: null };

  let projStart = selectIdx + 1;
  while (projStart < selectTokens.length) {
    const t = selectTokens[projStart];
    if (t.type === 'WORD' && (t.upper === 'DISTINCT' || t.upper === 'ALL')) {
      projStart++;
      continue;
    }
    if (t.type === 'WORD' && (t.upper === 'FIRST' || t.upper === 'SKIP')) {
      projStart++;
      if (projStart < selectTokens.length && selectTokens[projStart].value === '(') {
        let d = 1;
        projStart++;
        while (projStart < selectTokens.length && d > 0) {
          if (selectTokens[projStart].value === '(') d++;
          else if (selectTokens[projStart].value === ')') d--;
          projStart++;
        }
      } else if (projStart < selectTokens.length) {
        if (selectTokens[projStart].value === ':') projStart += 2;
        else projStart++;
      }
      continue;
    }
    break;
  }

  let fromIdx = -1;
  const projections: Token[][] = [];
  let current: Token[] = [];
  parenDepth = 0;
  caseDepth = 0;

  for (let i = projStart; i < selectTokens.length; i++) {
    const t = selectTokens[i];
    if (t.value === '(') parenDepth++;
    else if (t.value === ')') parenDepth = Math.max(0, parenDepth - 1);
    else if (t.type === 'WORD' && t.upper === 'CASE') caseDepth++;
    else if (t.type === 'WORD' && t.upper === 'END' && caseDepth > 0) caseDepth--;
    else if (parenDepth === 0 && caseDepth === 0 && t.type === 'WORD' && t.upper === 'FROM') {
      fromIdx = i;
      break;
    } else if (parenDepth === 0 && caseDepth === 0 && t.value === ',') {
      projections.push(current);
      current = [];
      continue;
    }
    current.push(t);
  }
  if (current.length > 0) projections.push(current);
  if (fromIdx < 0 || projections.length === 0) {
    return { sql: joinTokens(selectTokens), aliasKeys: null };
  }

  for (const proj of projections) {
    if (isWildcardProjection(proj)) {
      return { sql: joinTokens(selectTokens), aliasKeys: null };
    }
  }

  const seenAliases = new Set<string>();
  const aliasKeys: string[] = [];
  const rewrittenProjections: string[] = [];

  for (let pIdx = 0; pIdx < projections.length; pIdx++) {
    const proj = projections[pIdx];
    const last = proj[proj.length - 1];
    const prev = proj[proj.length - 2];

    let existingAlias: string | null = null;
    let stripTrailingTokens = 0;

    if (prev && prev.type === 'WORD' && prev.upper === 'AS' && last?.type === 'WORD') {
      existingAlias = last.value.replace(/^"|"$/g, '').toUpperCase();
      stripTrailingTokens = 2;
    } else {
      const bareCol = isBareColumnReference(proj);
      if (bareCol) {
        existingAlias = bareCol;
      } else {
        const implicitAlias = detectImplicitTrailingAlias(proj);
        if (implicitAlias) {
          existingAlias = implicitAlias;
          stripTrailingTokens = 1;
        }
      }
    }

    if (existingAlias && !seenAliases.has(existingAlias)) {
      seenAliases.add(existingAlias);
      aliasKeys.push(existingAlias);
      rewrittenProjections.push(joinTokens(proj));
    } else {
      const dbgAlias = `__DBG_COL_${pIdx}`;
      seenAliases.add(dbgAlias);
      aliasKeys.push(dbgAlias);
      const exprTokens = stripTrailingTokens > 0 ? proj.slice(0, -stripTrailingTokens) : proj;
      rewrittenProjections.push(`${joinTokens(exprTokens)} AS ${dbgAlias}`);
    }
  }

  const prefix = joinTokens(selectTokens.slice(0, projStart));
  const suffix = joinTokens(selectTokens.slice(fromIdx));
  return {
    sql: `${prefix} ${rewrittenProjections.join(', ')} ${suffix}`.trim(),
    aliasKeys,
  };
}

function stripOuterBalancedParens(text: string): string {
  let out = text.trim();
  while (out.startsWith('(') && out.endsWith(')')) {
    let depth = 0;
    let inSingle = false;
    let wrapsAll = true;
    for (let k = 0; k < out.length; k++) {
      const ch = out[k];
      if (inSingle) {
        if (ch === "'" && out[k + 1] === "'") {
          k++;
          continue;
        }
        if (ch === "'") inSingle = false;
        continue;
      }
      if (ch === "'") {
        inSingle = true;
        continue;
      }
      if (ch === '(') depth++;
      else if (ch === ')') depth--;
      if (depth === 0 && k < out.length - 1) {
        wrapsAll = false;
        break;
      }
    }
    if (!wrapsAll) break;
    out = out.slice(1, -1).trim();
  }
  return out;
}

function parsePsqlBody(tokens: Token[], startIdx: number): { nodes: PsqlNode[]; executableLines: number[] } {
  let pos = startIdx;
  const executableLines: number[] = [];

  const peek = (offset = 0) => tokens[pos + offset];
  const consume = () => tokens[pos++];

  const collectUntilSemicolon = (): Token[] => {
    const collected: Token[] = [];
    let parenDepth = 0;
    let caseDepth = 0;
    while (pos < tokens.length) {
      const t = peek();
      if (!t) break;
      if (t.value === '(') {
        parenDepth++;
      } else if (t.value === ')') {
        parenDepth = Math.max(0, parenDepth - 1);
      } else if (t.type === 'WORD' && t.upper === 'CASE') {
        caseDepth++;
      } else if (t.type === 'WORD' && t.upper === 'END') {
        if (caseDepth > 0) {
          caseDepth--;
        } else if (parenDepth === 0) {
          break;
        }
      } else if (t.value === ';' && parenDepth === 0 && caseDepth === 0) {
        consume();
        break;
      }
      collected.push(consume());
    }
    return collected;
  };

  const collectBalancedCondition = (stopKeyword: string): string => {
    const condTokens: Token[] = [];
    let parenDepth = 0;
    let caseDepth = 0;
    while (pos < tokens.length) {
      const t = peek();
      if (!t) break;
      if (t.value === '(') {
        parenDepth++;
      } else if (t.value === ')') {
        parenDepth = Math.max(0, parenDepth - 1);
      } else if (t.type === 'WORD' && t.upper === 'CASE') {
        caseDepth++;
      } else if (t.type === 'WORD' && t.upper === 'END' && caseDepth > 0) {
        caseDepth--;
      } else if (parenDepth === 0 && caseDepth === 0 && t.type === 'WORD' && t.upper === stopKeyword) {
        consume();
        break;
      }
      condTokens.push(consume());
    }
    return stripOuterBalancedParens(joinTokens(condTokens));
  };

  const parseStatement = (pendingLabel?: string): PsqlNode | null => {
    while (peek()?.value === ';') consume();
    const first = peek();
    if (!first) return null;

    if (first.type === 'WORD' && first.upper === 'END') {
      return null;
    }

    // Optional loop label: `MY_LOOP: WHILE (...) DO` or `MY_LOOP: FOR ... DO`
    if (
      !pendingLabel &&
      first.type === 'WORD' &&
      peek(1)?.value === ':' &&
      peek(2)?.type === 'WORD' &&
      (peek(2)!.upper === 'WHILE' || peek(2)!.upper === 'FOR')
    ) {
      const lbl = first.upper.replace(/^"|"$/g, '');
      consume(); // label
      consume(); // :
      return parseStatement(lbl);
    }

    // BEGIN ... END block
    if (first.type === 'WORD' && first.upper === 'BEGIN') {
      const line = first.line;
      consume();
      const body: PsqlNode[] = [];
      while (pos < tokens.length) {
        while (peek()?.value === ';') consume();
        const cur = peek();
        if (!cur) break;
        if (cur.type === 'WORD' && cur.upper === 'END') {
          consume();
          if (peek()?.value === ';') consume();
          break;
        }
        const stmt = parseStatement();
        if (stmt) body.push(stmt);
        else consume();
      }
      return { kind: 'BLOCK', line, body };
    }

    // IN AUTONOMOUS TRANSACTION DO <stmt>
    if (
      first.type === 'WORD' &&
      first.upper === 'IN' &&
      peek(1)?.type === 'WORD' &&
      peek(1)?.upper === 'AUTONOMOUS' &&
      peek(2)?.type === 'WORD' &&
      peek(2)?.upper === 'TRANSACTION'
    ) {
      const line = first.line;
      consume();
      consume();
      consume();
      if (peek()?.type === 'WORD' && peek()?.upper === 'DO') consume();
      const body = parseStatement() || { kind: 'BLOCK', line, body: [] };
      return { kind: 'AUTONOMOUS', line, body };
    }

    // WHEN ANY / WHEN SQLCODE ... / WHEN GDSCODE ... / WHEN EXCEPTION ... DO <stmt>
    if (first.type === 'WORD' && first.upper === 'WHEN') {
      const line = first.line;
      consume();
      const clause = collectBalancedCondition('DO');
      const body = parseStatement() || { kind: 'BLOCK', line, body: [] };
      return { kind: 'WHEN_HANDLER', line, clause, body };
    }

    // IF (...) THEN <stmt> [ELSE <stmt>]
    if (first.type === 'WORD' && first.upper === 'IF') {
      const line = first.line;
      consume();
      executableLines.push(line);
      const condition = collectBalancedCondition('THEN');
      const thenBranch = parseStatement() || { kind: 'BLOCK', line, body: [] };
      let elseBranch: PsqlNode | undefined;
      if (peek()?.type === 'WORD' && peek()?.upper === 'ELSE') {
        consume();
        elseBranch = parseStatement() || undefined;
      }
      return { kind: 'IF', line, condition, thenBranch, elseBranch };
    }

    // WHILE (...) DO <stmt>
    if (first.type === 'WORD' && first.upper === 'WHILE') {
      const line = first.line;
      consume();
      executableLines.push(line);
      const condition = collectBalancedCondition('DO');
      const body = parseStatement() || { kind: 'BLOCK', line, body: [] };
      return { kind: 'WHILE', line, label: pendingLabel, condition, body };
    }

    // FOR SELECT ... INTO ... DO <stmt> OR FOR EXECUTE STATEMENT ... INTO ... DO <stmt>
    if (first.type === 'WORD' && first.upper === 'FOR') {
      const line = first.line;
      consume();
      executableLines.push(line);
      const headerTokens: Token[] = [];
      let parenDepth = 0;
      let caseDepth = 0;
      while (pos < tokens.length) {
        const t = peek();
        if (!t) break;
        if (t.value === '(') parenDepth++;
        else if (t.value === ')') parenDepth = Math.max(0, parenDepth - 1);
        else if (t.type === 'WORD' && t.upper === 'CASE') caseDepth++;
        else if (t.type === 'WORD' && t.upper === 'END' && caseDepth > 0) caseDepth--;
        else if (parenDepth === 0 && caseDepth === 0 && t.type === 'WORD' && t.upper === 'DO') {
          consume();
          break;
        }
        headerTokens.push(consume());
      }

      const execStmt = parseExecuteStatementTokens(headerTokens);
      const body = parseStatement() || { kind: 'BLOCK', line, body: [] };
      if (execStmt) {
        return {
          kind: 'FOR_EXEC_STMT',
          line,
          label: pendingLabel,
          sqlExpr: execStmt.sqlExpr,
          namedParams: execStmt.namedParams,
          intoVars: execStmt.intoVars,
          body,
          raw: `FOR ${joinTokens(headerTokens)}`,
        };
      }

      const split = splitSelectIntoTokens(headerTokens);
      if (split) {
        return {
          kind: 'FOR_SELECT',
          line,
          label: pendingLabel,
          selectSql: split.selectSql,
          selectTokens: split.selectTokens,
          intoVars: split.intoVars,
          body,
        };
      }
      return { kind: 'STMT', line, raw: `FOR ${joinTokens(headerTokens)}` };
    }

    // Simple semicolon-terminated statement
    const line = first.line;
    const stmtTokens = collectUntilSemicolon();
    if (stmtTokens.length === 0) return null;
    const raw = joinTokens(stmtTokens).trim();
    if (!raw) return null;
    executableLines.push(line);

    if (/^SUSPEND$/i.test(raw)) return { kind: 'SUSPEND', line };
    if (/^EXIT$/i.test(raw)) return { kind: 'EXIT', line };

    const leaveMatch = raw.match(/^LEAVE(?:\s+([A-Z0-9_$"]+))?$/i);
    if (leaveMatch) {
      return { kind: 'LEAVE', line, label: leaveMatch[1]?.replace(/^"|"$/g, '').toUpperCase() };
    }

    const contMatch = raw.match(/^CONTINUE(?:\s+([A-Z0-9_$"]+))?$/i);
    if (contMatch) {
      return { kind: 'CONTINUE', line, label: contMatch[1]?.replace(/^"|"$/g, '').toUpperCase() };
    }

    const excMatch = raw.match(/^EXCEPTION(?:\s+([A-Z0-9_$"]+)(?:\s+('(?:''|[^'])*'))?)?$/i);
    if (excMatch) {
      return {
        kind: 'EXCEPTION',
        line,
        name: excMatch[1] ? excMatch[1].replace(/^"|"$/g, '') : 'RE_RAISE',
        customMessage: excMatch[2] ? excMatch[2].slice(1, -1).replace(/''/g, "'") : undefined,
      };
    }

    const selInto = splitSelectIntoTokens(stmtTokens);
    if (selInto) {
      return {
        kind: 'SELECT_INTO',
        line,
        selectSql: selInto.selectSql,
        selectTokens: selInto.selectTokens,
        intoVars: selInto.intoVars,
        raw,
      };
    }

    const execProc = parseExecuteProcedureTokens(stmtTokens);
    if (execProc) {
      return {
        kind: 'EXEC_PROC',
        line,
        procName: execProc.procName,
        argExprs: execProc.argExprs,
        returningVars: execProc.returningVars,
        raw,
      };
    }

    const execStmt = parseExecuteStatementTokens(stmtTokens);
    if (execStmt) {
      return {
        kind: 'EXEC_STMT',
        line,
        sqlExpr: execStmt.sqlExpr,
        namedParams: execStmt.namedParams,
        intoVars: execStmt.intoVars,
        raw,
      };
    }

    if (/^(INSERT|UPDATE|DELETE|MERGE|EXECUTE|POST_EVENT)\b/i.test(raw)) {
      return { kind: 'DML', line, raw };
    }

    const assignMatch = raw.match(/^:?([A-Z0-9_$."]+)\s*(?::=|=)\s*([\s\S]+)$/i);
    if (assignMatch) {
      return {
        kind: 'ASSIGN',
        line,
        target: assignMatch[1].replace(/^"|"$/g, '').toUpperCase(),
        expr: assignMatch[2].trim(),
        raw,
      };
    }

    return { kind: 'STMT', line, raw };
  };

  const nodes: PsqlNode[] = [];
  if (peek()?.type === 'WORD' && peek()?.upper === 'BEGIN') {
    const root = parseStatement();
    if (root) nodes.push(root);
  } else {
    while (pos < tokens.length) {
      const stmt = parseStatement();
      if (stmt) nodes.push(stmt);
      else break;
    }
  }

  return { nodes, executableLines: Array.from(new Set(executableLines)) };
}

function sqlLiteralForDebug(val: SqlValue, dataType?: string): string {
  const cleanType = stripFirebirdTypeQualifiers(dataType);
  if (val === null || val === undefined) {
    if (cleanType && SAFE_CAST_TYPE_RE.test(cleanType)) {
      return `CAST(NULL AS ${cleanType})`;
    }
    return 'NULL';
  }
  return toFirebirdSqlLiteral(val, cleanType);
}

function bindPsqlVariablesInSql(
  sql: string,
  vars: Record<string, SqlValue>,
  varTypes: Record<string, string> = {}
): string {
  // Replace :VARNAME outside single-quoted string literals and double-quoted identifiers
  let out = '';
  let i = 0;
  let inSingle = false;
  let inDouble = false;
  while (i < sql.length) {
    const ch = sql[i];
    if (!inDouble && ch === "'") {
      out += ch;
      if (inSingle && sql[i + 1] === "'") {
        out += "'";
        i += 2;
        continue;
      }
      inSingle = !inSingle;
      i++;
      continue;
    }
    if (!inSingle && ch === '"') {
      out += ch;
      if (inDouble && sql[i + 1] === '"') {
        out += '"';
        i += 2;
        continue;
      }
      inDouble = !inDouble;
      i++;
      continue;
    }
    if (!inSingle && !inDouble && ch === ':' && /[A-Za-z_]/.test(sql[i + 1] || '')) {
      let j = i + 1;
      while (j < sql.length && /[A-Za-z0-9_$]/.test(sql[j])) j++;
      const varName = sql.slice(i + 1, j).toUpperCase();
      if (varName in vars) {
        out += sqlLiteralForDebug(vars[varName], varTypes[varName]);
      } else {
        out += sqlLiteralForDebug(null, varTypes[varName]);
      }
      i = j;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

/**
 * Replaces a specific bare identifier (outside single/double quotes, not preceded by `.`,
 * and not followed by `(`) with its Firebird SQL literal. Used when Firebird reports
 * `Column unknown - <VAR>` for a PSQL variable written without a leading `:`.
 */
function bindSpecificBareVariableInSql(
  sql: string,
  varNameUpper: string,
  val: SqlValue,
  dataType?: string
): string {
  const lit = sqlLiteralForDebug(val, dataType);
  let out = '';
  let i = 0;
  let inSingle = false;
  let inDouble = false;
  const n = sql.length;

  while (i < n) {
    const ch = sql[i];
    if (!inDouble && ch === "'") {
      out += ch;
      if (inSingle && sql[i + 1] === "'") {
        out += "'";
        i += 2;
        continue;
      }
      inSingle = !inSingle;
      i++;
      continue;
    }
    if (!inSingle && ch === '"') {
      out += ch;
      if (inDouble && sql[i + 1] === '"') {
        out += '"';
        i += 2;
        continue;
      }
      inDouble = !inDouble;
      i++;
      continue;
    }
    if (!inSingle && !inDouble && /[A-Za-z_]/.test(ch)) {
      const prevChar = i > 0 ? sql[i - 1] : '';
      let j = i;
      while (j < n && /[A-Za-z0-9_$]/.test(sql[j])) j++;
      const ident = sql.slice(i, j);
      // Skip whitespace to check if followed by '(' (function/procedure call)
      let k = j;
      while (k < n && /\s/.test(sql[k])) k++;
      const isCall = sql[k] === '(';
      if (prevChar !== '.' && !isCall && ident.toUpperCase() === varNameUpper) {
        out += lit;
      } else {
        out += ident;
      }
      i = j;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function extractColumnUnknownName(errorMsg?: string): string | null {
  if (!errorMsg) return null;
  const m = errorMsg.match(/Column\s+unknown\s*[-–:]?\s*(?:"([^"]+)"|([A-Za-z_][A-Za-z0-9_$]*))/i);
  if (!m) return null;
  return (m[1] || m[2] || '').trim().toUpperCase() || null;
}

/**
 * Replaces both `:VAR` and bare PSQL variable names (outside string literals, subqueries,
 * CAST target types, and EXTRACT/DATEADD/DATEDIFF/TRIM keywords) with SQL literals so Firebird
 * can evaluate complex PSQL conditions/expressions via RDB$DATABASE.
 */
function bindPsqlExprForLiveFirebird(
  expr: string,
  vars: Record<string, SqlValue>,
  varTypes: Record<string, string>,
  contextVars: Record<string, SqlValue> = {}
): string {
  const allVars: Record<string, SqlValue> = { ...contextVars, ...vars };
  const tokens = tokenizePsql(expr);
  const outTokens: Token[] = [];
  let subqueryDepth = 0;
  let parenDepth = 0;
  const subqueryParenStack: number[] = [];
  const fnStack: { name: string; depth: number; sawAs?: boolean; sawFrom?: boolean }[] = [];

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const prev = tokens[i - 1];
    const next = tokens[i + 1];

    if (t.value === '(') {
      parenDepth++;
      if (next && next.type === 'WORD' && (next.upper === 'SELECT' || next.upper === 'WITH')) {
        subqueryDepth++;
        subqueryParenStack.push(parenDepth);
      }
      if (prev && prev.type === 'WORD') {
        fnStack.push({ name: prev.upper, depth: parenDepth });
      }
      outTokens.push(t);
      continue;
    }
    if (t.value === ')') {
      if (subqueryParenStack.length > 0 && subqueryParenStack[subqueryParenStack.length - 1] === parenDepth) {
        subqueryParenStack.pop();
        subqueryDepth = Math.max(0, subqueryDepth - 1);
      }
      if (fnStack.length > 0 && fnStack[fnStack.length - 1].depth === parenDepth) {
        fnStack.pop();
      }
      parenDepth = Math.max(0, parenDepth - 1);
      outTokens.push(t);
      continue;
    }

    const activeFn = fnStack[fnStack.length - 1];
    if (activeFn && activeFn.depth === parenDepth && t.type === 'WORD') {
      if (activeFn.name === 'CAST' && t.upper === 'AS') {
        activeFn.sawAs = true;
        outTokens.push(t);
        continue;
      }
      if (activeFn.name === 'CAST' && activeFn.sawAs) {
        // Never substitute inside CAST(... AS <TYPE>)
        outTokens.push(t);
        continue;
      }
      if (
        (activeFn.name === 'EXTRACT' || activeFn.name === 'DATEADD' || activeFn.name === 'DATEDIFF') &&
        DATE_PART_KEYWORDS.has(t.upper)
      ) {
        outTokens.push(t);
        continue;
      }
      if (activeFn.name === 'TRIM' && !activeFn.sawFrom && TRIM_SPEC_KEYWORDS.has(t.upper)) {
        outTokens.push(t);
        continue;
      }
      if (t.upper === 'FROM') {
        activeFn.sawFrom = true;
      }
    }

    // :VAR always binds anywhere (including inside EXISTS (SELECT ... WHERE x = :VAR))
    if (t.value === ':' && next && next.type === 'WORD') {
      const vn = next.upper.replace(/^"|"$/g, '');
      const lit = sqlLiteralForDebug(vn in allVars ? allVars[vn] : null, varTypes[vn]);
      outTokens.push({ type: 'WORD', value: lit, upper: lit, line: t.line });
      i++;
      continue;
    }

    // Bare variable name outside subqueries (not preceded by '.' and not a function call followed by '(')
    if (
      subqueryDepth === 0 &&
      t.type === 'WORD' &&
      !t.value.includes('.') &&
      prev?.value !== '.' &&
      next?.value !== '('
    ) {
      const vn = t.upper.replace(/^"|"$/g, '');
      if (vn in allVars) {
        const lit = sqlLiteralForDebug(allVars[vn], varTypes[vn]);
        outTokens.push({ type: 'WORD', value: lit, upper: lit, line: t.line });
        continue;
      }
    }

    outTokens.push(t);
  }

  return joinTokens(outTokens);
}

function capCursorSql(sql: string, maxRows: number): string {
  const clean = sql.trim().replace(/;\s*$/, '');
  const stripped = stripSqlComments(clean).replace(/'(?:''|[^'])*'/g, "''");
  if (/\b(FIRST\s*[\d(:]|SKIP\s*[\d(:]|ROWS\s+\d+|FETCH\s+(?:FIRST|NEXT)|FOR\s+UPDATE|WITH\s+LOCK)\b/i.test(stripped)) {
    return clean;
  }
  return `${clean}\nROWS 1 TO ${maxRows}`;
}

function isReadOnlySelectSql(sql: string): boolean {
  const clean = stripSqlComments(sql).trim();
  return /^(?:SELECT|WITH)\b/i.test(clean);
}

function evalPsqlExpr(
  expr: string,
  vars: Record<string, SqlValue>,
  contextVars: Record<string, SqlValue> = {}
): SqlValue {
  try {
    return evaluateExpression(expr.trim(), { ...contextVars, ...vars });
  } catch {
    return null;
  }
}

function evalPsqlCond(
  cond: string,
  vars: Record<string, SqlValue>,
  contextVars: Record<string, SqlValue> = {}
): boolean {
  try {
    return evaluateCondition(cond.trim(), { ...contextVars, ...vars });
  } catch {
    return false;
  }
}

function needsLiveFirebirdEval(text: string, varTypes: Record<string, string> = {}): boolean {
  const stripped = stripSqlComments(text).replace(/'(?:''|[^'])*'/g, "''");
  if (
    /\b(EXISTS|SELECT|SIMILAR\s+TO|GEN_ID|NEXT\s+VALUE\s+FOR|RDB\$GET_CONTEXT|RDB\$SET_CONTEXT|CURRENT_DATE|CURRENT_TIME|CURRENT_TIMESTAMP|TODAY|NOW|YESTERDAY|TOMORROW)\b/i.test(
      stripped
    )
  ) {
    return true;
  }
  // Route expressions referencing temporal (DATE/TIME/TIMESTAMP) variables to Firebird
  // so date arithmetic (DATA + 30, D1 - D2) and server-side date comparisons match Firebird semantics.
  for (const [vn, dt] of Object.entries(varTypes)) {
    if (dt && isTemporalType(dt)) {
      const rx = new RegExp(`(?::|\\b)${vn.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
      if (rx.test(stripped)) return true;
    }
  }
  return false;
}

async function evalPsqlCondAsync(
  cond: string,
  vars: Record<string, SqlValue>,
  varTypes: Record<string, string>,
  contextVars: Record<string, SqlValue>,
  runQuery?: (sql: string) => Promise<QueryResult>
): Promise<boolean> {
  const allVars = { ...contextVars, ...vars };
  const useLive = Boolean(runQuery) && needsLiveFirebirdEval(cond, varTypes);
  if (!useLive) {
    try {
      return evaluateCondition(cond.trim(), allVars, { strict: Boolean(runQuery) });
    } catch {
      // Fall through to live Firebird evaluation if available
    }
  }
  if (runQuery) {
    try {
      let bound = bindPsqlExprForLiveFirebird(cond, vars, varTypes, contextVars);
      let res = await runQuery(`SELECT CASE WHEN (${bound}) THEN 1 ELSE 0 END AS RES FROM RDB$DATABASE`);
      // Retry binding bare PSQL variables inside subqueries if Firebird reports Column unknown
      for (let attempt = 0; !res.success && attempt < 6; attempt++) {
        const missing = extractColumnUnknownName(res.error);
        if (!missing || !(missing in allVars)) break;
        const nextBound = bindSpecificBareVariableInSql(bound, missing, allVars[missing], varTypes[missing]);
        if (nextBound === bound) break;
        bound = nextBound;
        res = await runQuery(`SELECT CASE WHEN (${bound}) THEN 1 ELSE 0 END AS RES FROM RDB$DATABASE`);
      }
      if (res.success && res.rows.length > 0) {
        const firstVal = Object.values(res.rows[0])[0];
        return Number(firstVal) === 1;
      }
    } catch {
      // Fallback to local evaluation below
    }
  }
  return evalPsqlCond(cond, vars, contextVars);
}

async function evalPsqlExprAsync(
  expr: string,
  vars: Record<string, SqlValue>,
  varTypes: Record<string, string>,
  contextVars: Record<string, SqlValue>,
  runQuery?: (sql: string) => Promise<QueryResult>
): Promise<SqlValue> {
  const allVars = { ...contextVars, ...vars };
  const useLive = Boolean(runQuery) && needsLiveFirebirdEval(expr, varTypes);
  if (!useLive) {
    try {
      return evaluateExpression(expr.trim(), allVars, { strict: Boolean(runQuery) });
    } catch {
      // Fall through to live Firebird evaluation if available
    }
  }
  if (runQuery) {
    try {
      let bound = bindPsqlExprForLiveFirebird(expr, vars, varTypes, contextVars);
      let res = await runQuery(`SELECT (${bound}) AS VAL FROM RDB$DATABASE`);
      for (let attempt = 0; !res.success && attempt < 6; attempt++) {
        const missing = extractColumnUnknownName(res.error);
        if (!missing || !(missing in allVars)) break;
        const nextBound = bindSpecificBareVariableInSql(bound, missing, allVars[missing], varTypes[missing]);
        if (nextBound === bound) break;
        bound = nextBound;
        res = await runQuery(`SELECT (${bound}) AS VAL FROM RDB$DATABASE`);
      }
      if (res.success && res.rows.length > 0) {
        return (Object.values(res.rows[0])[0] as SqlValue) ?? null;
      }
    } catch {
      // Fallback to local evaluation below
    }
  }
  return evalPsqlExpr(expr, vars, contextVars);
}

function extractRowValuesByPosition(
  row: RowRecord | undefined,
  aliasKeys: string[] | null,
  columns?: QueryResult['columns']
): SqlValue[] {
  if (!row) return [];
  if (aliasKeys && aliasKeys.length > 0) {
    const rowByUpper = new Map<string, SqlValue>();
    for (const [k, v] of Object.entries(row)) {
      rowByUpper.set(k.toUpperCase(), v);
    }
    if (aliasKeys.every((k) => rowByUpper.has(k))) {
      return aliasKeys.map((k) => rowByUpper.get(k) ?? null);
    }
  }
  if (columns && columns.length > 0) {
    return columns.map((c) => (c.name in row ? row[c.name] : null));
  }
  return Object.values(row);
}

function diffVars(prev: Record<string, SqlValue>, next: Record<string, SqlValue>): string[] {
  const changed: string[] = [];
  for (const key of Object.keys(next)) {
    if (prev[key] !== next[key]) changed.push(key);
  }
  return changed;
}

function matchWhenHandler(
  handlers: Extract<PsqlNode, { kind: 'WHEN_HANDLER' }>[],
  thrownExceptionName?: string
): Extract<PsqlNode, { kind: 'WHEN_HANDLER' }> | undefined {
  if (handlers.length === 0) return undefined;
  if (thrownExceptionName) {
    const exact = handlers.find((h) => {
      const m = h.clause.match(/\bEXCEPTION\s+([A-Z0-9_$"]+)/i);
      return m && m[1].replace(/^"|"$/g, '').toUpperCase() === thrownExceptionName.toUpperCase();
    });
    if (exact) return exact;
  }
  const anyHandler = handlers.find((h) => /\bANY\b/i.test(h.clause));
  if (anyHandler) return anyHandler;
  if (!thrownExceptionName) {
    return handlers.find((h) => /\b(SQLCODE|GDSCODE)\b/i.test(h.clause));
  }
  return undefined;
}

function prepareInitialStateSync(
  dbInput: FirebirdDatabase,
  proc: ProcedureDef,
  inputParams: Record<string, SqlValue>
) {
  const db: FirebirdDatabase = JSON.parse(JSON.stringify(dbInput));
  const lines = proc.body.split('\n');
  const tokens = tokenizePsql(proc.body);
  const beginIdx = findMainBeginIndex(tokens);
  const beginLine = beginIdx >= 0 ? tokens[beginIdx].line : 1;

  const vars: Record<string, SqlValue> = {};
  const varTypes: Record<string, string> = {};
  const outParams = proc.params.filter((p) => p.direction === 'OUT');
  const deferredParamDefaults: { name: string; expr: string; dataType: string }[] = [];
  const deferredDeclDefaults: { name: string; expr: string; dataType: string }[] = [];

  // Normalize inputParams keys for case-insensitive lookup while preserving explicit `null` vs omitted `undefined`
  const inputByUpper = new Map<string, SqlValue>();
  for (const [k, v] of Object.entries(inputParams)) {
    if (v !== undefined) {
      inputByUpper.set(k.toUpperCase(), v);
    }
  }

  for (const p of proc.params) {
    const up = p.name.toUpperCase();
    const resolvedType = resolveDomainDataType(p.dataType, db);
    if (resolvedType) varTypes[up] = resolvedType;
    if (p.direction === 'IN') {
      if (inputByUpper.has(up)) {
        const rawVal = inputByUpper.get(up) ?? null;
        if (typeof rawVal === 'string' && resolvedType && isTemporalType(resolvedType)) {
          const parsed = parseEditedCellInput(rawVal, resolvedType);
          vars[up] = parsed.error ? rawVal : parsed.value;
        } else {
          vars[up] = coerceValueToFirebirdType(rawVal, resolvedType);
        }
      } else if (p.defaultValue) {
        const cleanDef = p.defaultValue.trim().replace(/^(?:DEFAULT\s+|=\s*)/i, '').trim();
        vars[up] = coerceValueToFirebirdType(evalPsqlExpr(cleanDef, {}), resolvedType);
        deferredParamDefaults.push({ name: up, expr: cleanDef, dataType: resolvedType });
      } else {
        vars[up] = null;
      }
    } else {
      vars[up] = null;
    }
  }

  const declared = extractDeclaredVariables(tokens, beginIdx);
  for (const decl of declared) {
    const resolvedDeclType = resolveDomainDataType(decl.dataType, db);
    if (resolvedDeclType && !(decl.name in varTypes)) {
      varTypes[decl.name] = resolvedDeclType;
    }
    if (!(decl.name in vars)) {
      if (decl.defaultExpr) {
        vars[decl.name] = coerceValueToFirebirdType(
          evalPsqlExpr(decl.defaultExpr, vars),
          resolvedDeclType
        );
        deferredDeclDefaults.push({
          name: decl.name,
          expr: decl.defaultExpr,
          dataType: resolvedDeclType,
        });
      } else {
        vars[decl.name] = null;
      }
    }
  }

  const parsed = parsePsqlBody(tokens, beginIdx >= 0 ? beginIdx : 0);

  return {
    db,
    lines,
    vars,
    varTypes,
    outParams,
    beginLine,
    parsed,
    deferredParamDefaults,
    deferredDeclDefaults,
  };
}

/**
 * Asynchronous PSQL step-by-step debugger.
 * When `options.runQuery` is provided (connected real Firebird database), `SELECT ... INTO`,
 * `FOR SELECT ... INTO`, `EXECUTE STATEMENT (SELECT ...)`, and `IF (EXISTS (SELECT ...))`
 * execute LIVE read-only queries against Firebird, `EXECUTE PROCEDURE ... RETURNING_VALUES`
 * recursively interprets sub-procedures safely, and DML (INSERT/UPDATE/DELETE) stays safely
 * simulated so debugging never corrupts production data.
 */
export async function createPsqlDebugSessionAsync(
  dbInput: FirebirdDatabase,
  proc: ProcedureDef,
  inputParams: Record<string, SqlValue>,
  initialBreakpoints: number[] = [],
  options: PsqlDebugOptions = {}
): Promise<DebugSession> {
  const maxSteps = options.maxSteps ?? 2500;
  const maxCursorRows = options.maxCursorRows ?? 250;
  const depth = options._depth ?? 0;

  const {
    db,
    lines,
    vars,
    varTypes,
    outParams,
    beginLine,
    parsed,
    deferredParamDefaults,
    deferredDeclDefaults,
  } = prepareInitialStateSync(dbInput, proc, inputParams);

  const contextVars: Record<string, SqlValue> = {
    ROW_COUNT: 0,
    SQLCODE: 0,
    GDSCODE: 0,
    CURRENT_USER: db.username || 'SYSDBA',
    CURRENT_ROLE: db.role || 'NONE',
  };

  // Re-evaluate default expressions asynchronously against live Firebird when connected
  if (options.runQuery) {
    for (const def of deferredParamDefaults) {
      if (needsLiveFirebirdEval(def.expr, varTypes)) {
        const val = await evalPsqlExprAsync(def.expr, {}, varTypes, contextVars, options.runQuery);
        vars[def.name] = coerceValueToFirebirdType(val, def.dataType);
      }
    }
    for (const def of deferredDeclDefaults) {
      if (needsLiveFirebirdEval(def.expr, varTypes)) {
        const val = await evalPsqlExprAsync(def.expr, vars, varTypes, contextVars, options.runQuery);
        vars[def.name] = coerceValueToFirebirdType(val, def.dataType);
      }
    }
  }

  const steps: DebugFrame[] = [];
  const outputRows: RowRecord[] = [];
  let error: string | undefined;
  let exited = false;
  let leaveTarget: string | null = null; // '' = innermost loop, '<LABEL>' = labeled loop
  let continueTarget: string | null = null;
  let prevVars: Record<string, SqlValue> = { ...vars };

  const pushFrame = (lineNumber: number, statement: string, log: string) => {
    if (steps.length >= maxSteps) {
      throw new Error(
        `Limite de ${maxSteps} passos atingido no depurador (possível loop longo ou infinito).`
      );
    }
    const snapshot = { ...vars };
    const changedVars = steps.length === 0 ? [] : diffVars(prevVars, snapshot);
    prevVars = snapshot;
    steps.push({
      lineNumber,
      statement,
      variables: snapshot,
      changedVars,
      outputRows: [...outputRows],
      log,
    });
  };

  const executeLiveWithBareVarFallback = async (
    initialSql: string,
    capRows: number
  ): Promise<QueryResult> => {
    const allVars = { ...contextVars, ...vars };
    let currentSql = initialSql;

    const tryRun = async (sqlToRun: string): Promise<QueryResult> => {
      const capped = capCursorSql(sqlToRun, capRows);
      const res = await options.runQuery!(capped);
      if (res.success) return res;
      if (capped !== sqlToRun) {
        const uncapped = await options.runQuery!(sqlToRun);
        if (uncapped.success) return uncapped;
        return uncapped;
      }
      return res;
    };

    let res = await tryRun(currentSql);
    // If Firebird reports `Column unknown - <VAR>` for a PSQL variable written without `:`, bind it and retry
    for (let attempt = 0; !res.success && attempt < 12; attempt++) {
      const missing = extractColumnUnknownName(res.error);
      if (!missing || !(missing in allVars)) break;
      const nextSql = bindSpecificBareVariableInSql(currentSql, missing, allVars[missing], varTypes[missing]);
      if (nextSql === currentSql) break;
      currentSql = nextSql;
      res = await tryRun(currentSql);
    }
    return res;
  };

  const runSelectQuery = async (
    rawSelectSql: string,
    selectTokens: Token[],
    capRows: number
  ): Promise<{ res: QueryResult; aliasKeys: string[] | null }> => {
    const allVars = { ...contextVars, ...vars };
    const aliased = options.runQuery
      ? ensureUniqueSelectAliases(selectTokens)
      : { sql: rawSelectSql, aliasKeys: null };
    const bound = bindPsqlVariablesInSql(aliased.sql, allVars, varTypes);

    if (options.runQuery) {
      const res = await executeLiveWithBareVarFallback(bound, capRows);
      if (res.success) return { res, aliasKeys: aliased.aliasKeys };

      // Retry with original un-aliased SQL if alias rewriting conflicted
      if (aliased.sql !== rawSelectSql) {
        const origBound = bindPsqlVariablesInSql(rawSelectSql, allVars, varTypes);
        const retryOrig = await executeLiveWithBareVarFallback(origBound, capRows);
        return { res: retryOrig, aliasKeys: null };
      }
      return { res, aliasKeys: aliased.aliasKeys };
    }

    const fallbackBound = bindPsqlVariablesInSql(rawSelectSql, allVars, varTypes);
    return { res: evaluateOfflineSelect(db, fallbackBound), aliasKeys: null };
  };

  pushFrame(
    beginLine,
    `Entrada em ${proc.name}`,
    options.runQuery
      ? `Depuração iniciada para ${proc.name} (SELECTs ao vivo no Firebird; DML simulado com segurança).`
      : `Depuração iniciada para ${proc.name} com parâmetros de entrada.`
  );

  const assignVar = (varName: string, rawValue: SqlValue) => {
    vars[varName] = coerceValueToFirebirdType(rawValue, varTypes[varName]);
  };

  const evaluateDynamicSql = async (
    sqlExpr: string,
    namedParams: { name: string; expr: string }[]
  ): Promise<string | null> => {
    const evaled = await evalPsqlExprAsync(sqlExpr, vars, varTypes, contextVars, options.runQuery);
    if (evaled === null || evaled === undefined) return null;
    let dynSql = String(evaled).trim();
    if (namedParams.length > 0) {
      const dynParamVals: Record<string, SqlValue> = {};
      for (const np of namedParams) {
        dynParamVals[np.name] = await evalPsqlExprAsync(np.expr, vars, varTypes, contextVars, options.runQuery);
      }
      dynSql = bindPsqlVariablesInSql(dynSql, dynParamVals, {});
    }
    return dynSql;
  };

  const execNode = async (node: PsqlNode): Promise<void> => {
    if (exited || leaveTarget !== null || continueTarget !== null) return;

    switch (node.kind) {
      case 'BLOCK': {
        const statements: PsqlNode[] = [];
        const whenHandlers: Extract<PsqlNode, { kind: 'WHEN_HANDLER' }>[] = [];
        for (const child of node.body) {
          if (child.kind === 'WHEN_HANDLER') whenHandlers.push(child);
          else statements.push(child);
        }
        try {
          for (const child of statements) {
            if (exited || leaveTarget !== null || continueTarget !== null) break;
            await execNode(child);
          }
        } catch (blockErr) {
          const excName =
            blockErr instanceof Error && blockErr.message.startsWith('Exception ')
              ? blockErr.message.slice('Exception '.length).split(':')[0].trim()
              : undefined;
          const handler = matchWhenHandler(whenHandlers, excName);
          if (handler) {
            const msg = blockErr instanceof Error ? blockErr.message : String(blockErr);
            contextVars.SQLCODE = -1;
            pushFrame(
              handler.line,
              `WHEN ${handler.clause} DO`,
              `Exceção capturada pelo bloco WHEN ${handler.clause}: ${msg}`
            );
            await execNode(handler.body);
            contextVars.SQLCODE = 0;
          } else {
            throw blockErr;
          }
        }
        return;
      }

      case 'AUTONOMOUS': {
        pushFrame(
          node.line,
          'IN AUTONOMOUS TRANSACTION DO',
          'Entrando em bloco IN AUTONOMOUS TRANSACTION (DML mantido simulado com segurança).'
        );
        await execNode(node.body);
        return;
      }

      case 'WHEN_HANDLER':
        return;

      case 'IF': {
        const cond = await evalPsqlCondAsync(node.condition, vars, varTypes, contextVars, options.runQuery);
        pushFrame(
          node.line,
          `IF (${node.condition.slice(0, 72)})`,
          `Condição IF avaliada como ${cond ? 'TRUE (entrando no THEN)' : node.elseBranch ? 'FALSE (entrando no ELSE)' : 'FALSE (bloco ignorado)'}.`
        );
        if (cond) {
          await execNode(node.thenBranch);
        } else if (node.elseBranch) {
          await execNode(node.elseBranch);
        }
        return;
      }

      case 'WHILE': {
        let iter = 0;
        while (!exited) {
          const cond = await evalPsqlCondAsync(node.condition, vars, varTypes, contextVars, options.runQuery);
          iter++;
          pushFrame(
            node.line,
            `WHILE (${node.condition.slice(0, 68)}) [iter #${iter}]`,
            `Condição WHILE avaliada como ${cond ? 'TRUE' : 'FALSE (encerrando laço)'}.`
          );
          if (!cond) break;
          await execNode(node.body);
          if (continueTarget !== null) {
            if (continueTarget === '' || continueTarget === node.label) {
              continueTarget = null;
              continue;
            }
            break;
          }
          if (leaveTarget !== null) {
            if (leaveTarget === '' || leaveTarget === node.label) {
              leaveTarget = null;
            }
            break;
          }
        }
        return;
      }

      case 'FOR_SELECT': {
        const { res, aliasKeys } = await runSelectQuery(node.selectSql, node.selectTokens, maxCursorRows);
        if (!res.success) {
          const errMsg = res.error || 'Erro ao executar FOR SELECT.';
          contextVars.ROW_COUNT = 0;
          pushFrame(node.line, 'FOR SELECT (erro)', `Erro no FOR SELECT: ${errMsg}`);
          throw new Error(errMsg);
        }
        if (res.rows.length === 0) {
          contextVars.ROW_COUNT = 0;
          pushFrame(
            node.line,
            'FOR SELECT (0 linhas)',
            'Cursor FOR SELECT não retornou registros; corpo do laço não executado.'
          );
          return;
        }
        for (let rIdx = 0; rIdx < res.rows.length; rIdx++) {
          if (exited) break;
          contextVars.ROW_COUNT = 1;
          const vals = extractRowValuesByPosition(res.rows[rIdx], aliasKeys, res.columns);
          node.intoVars.forEach((vn, idx) => {
            assignVar(vn, vals[idx] ?? null);
          });
          pushFrame(
            node.line,
            `FOR SELECT (iteração ${rIdx + 1}/${res.rows.length})`,
            `Cursor retornou linha ${rIdx + 1}: ${node.intoVars.map((v) => `${v}=${vars[v]}`).join(', ')}`
          );
          await execNode(node.body);
          if (continueTarget !== null) {
            if (continueTarget === '' || continueTarget === node.label) {
              continueTarget = null;
              continue;
            }
            break;
          }
          if (leaveTarget !== null) {
            if (leaveTarget === '' || leaveTarget === node.label) {
              leaveTarget = null;
            }
            break;
          }
        }
        return;
      }

      case 'FOR_EXEC_STMT': {
        const dynSql = await evaluateDynamicSql(node.sqlExpr, node.namedParams);
        if (!dynSql || !isReadOnlySelectSql(dynSql)) {
          contextVars.ROW_COUNT = 0;
          pushFrame(
            node.line,
            node.raw.slice(0, 84),
            `FOR EXECUTE STATEMENT ignorado (SQL vazio ou não somente-leitura): ${(dynSql || '').slice(0, 120)}`
          );
          return;
        }
        const dynTokens = tokenizePsql(dynSql);
        const { res, aliasKeys } = await runSelectQuery(dynSql, dynTokens, maxCursorRows);
        if (!res.success) {
          const errMsg = res.error || 'Erro ao executar FOR EXECUTE STATEMENT.';
          contextVars.ROW_COUNT = 0;
          pushFrame(node.line, 'FOR EXECUTE STATEMENT (erro)', `Erro: ${errMsg} | SQL: ${dynSql.slice(0, 140)}`);
          throw new Error(errMsg);
        }
        if (res.rows.length === 0) {
          contextVars.ROW_COUNT = 0;
          pushFrame(
            node.line,
            'FOR EXECUTE STATEMENT (0 linhas)',
            `Cursor dinâmico não retornou registros. SQL: ${dynSql.slice(0, 140)}`
          );
          return;
        }
        for (let rIdx = 0; rIdx < res.rows.length; rIdx++) {
          if (exited) break;
          contextVars.ROW_COUNT = 1;
          const vals = extractRowValuesByPosition(res.rows[rIdx], aliasKeys, res.columns);
          node.intoVars.forEach((vn, idx) => {
            assignVar(vn, vals[idx] ?? null);
          });
          pushFrame(
            node.line,
            `FOR EXECUTE STATEMENT (iteração ${rIdx + 1}/${res.rows.length})`,
            `Cursor dinâmico linha ${rIdx + 1}: ${node.intoVars.map((v) => `${v}=${vars[v]}`).join(', ')}`
          );
          await execNode(node.body);
          if (continueTarget !== null) {
            if (continueTarget === '' || continueTarget === node.label) {
              continueTarget = null;
              continue;
            }
            break;
          }
          if (leaveTarget !== null) {
            if (leaveTarget === '' || leaveTarget === node.label) {
              leaveTarget = null;
            }
            break;
          }
        }
        return;
      }

      case 'SELECT_INTO': {
        const { res, aliasKeys } = await runSelectQuery(node.selectSql, node.selectTokens, 1);
        if (!res.success) {
          const errMsg = res.error || 'Erro ao executar SELECT INTO.';
          contextVars.ROW_COUNT = 0;
          pushFrame(node.line, node.raw.slice(0, 84), `Erro no SELECT INTO: ${errMsg}`);
          throw new Error(errMsg);
        }
        const firstRow = res.rows[0];
        contextVars.ROW_COUNT = firstRow ? 1 : 0;
        if (firstRow) {
          const vals = extractRowValuesByPosition(firstRow, aliasKeys, res.columns);
          node.intoVars.forEach((vn, idx) => {
            assignVar(vn, vals[idx] ?? null);
          });
        }
        // Per Firebird PSQL semantics, when SELECT ... INTO returns 0 rows, target variables keep their previous values.
        pushFrame(
          node.line,
          node.raw.slice(0, 84),
          firstRow
            ? `SELECT INTO atribuído: ${node.intoVars.map((v) => `${v}=${vars[v]}`).join(', ')}`
            : `SELECT INTO não retornou linhas (${node.intoVars.join(', ')} mantidas inalteradas).`
        );
        return;
      }

      case 'EXEC_STMT': {
        const dynSql = await evaluateDynamicSql(node.sqlExpr, node.namedParams);
        if (!dynSql) {
          contextVars.ROW_COUNT = 0;
          pushFrame(node.line, node.raw.slice(0, 84), 'EXECUTE STATEMENT com SQL nulo/vazio ignorado.');
          return;
        }
        if (!isReadOnlySelectSql(dynSql)) {
          pushFrame(
            node.line,
            node.raw.slice(0, 84),
            `EXECUTE STATEMENT (DML/DDL) simulado com segurança: ${dynSql.slice(0, 120)}`
          );
          return;
        }
        const dynTokens = tokenizePsql(dynSql);
        const { res, aliasKeys } = await runSelectQuery(dynSql, dynTokens, 1);
        if (!res.success) {
          const errMsg = res.error || 'Erro ao executar EXECUTE STATEMENT.';
          contextVars.ROW_COUNT = 0;
          pushFrame(node.line, node.raw.slice(0, 84), `Erro no EXECUTE STATEMENT: ${errMsg}`);
          throw new Error(errMsg);
        }
        const firstRow = res.rows[0];
        contextVars.ROW_COUNT = firstRow ? 1 : 0;
        if (firstRow && node.intoVars.length > 0) {
          const vals = extractRowValuesByPosition(firstRow, aliasKeys, res.columns);
          node.intoVars.forEach((vn, idx) => {
            assignVar(vn, vals[idx] ?? null);
          });
        }
        pushFrame(
          node.line,
          node.raw.slice(0, 84),
          firstRow
            ? `EXECUTE STATEMENT atribuído: ${node.intoVars.map((v) => `${v}=${vars[v]}`).join(', ')}`
            : `EXECUTE STATEMENT não retornou linhas (${node.intoVars.join(', ')} mantidas).`
        );
        return;
      }

      case 'EXEC_PROC': {
        const targetProc = dbInput.procedures.find(
          (p) => p.name.toUpperCase() === node.procName.toUpperCase()
        );
        if (!targetProc) {
          pushFrame(
            node.line,
            node.raw.slice(0, 84),
            `EXECUTE PROCEDURE ${node.procName}: procedure não encontrada nos metadados locais (variáveis de retorno mantidas).`
          );
          return;
        }
        if (depth >= 10) {
          throw new Error(`Profundidade máxima de chamadas recursivas (10) atingida em ${node.procName}.`);
        }

        const subInParams = targetProc.params.filter((p) => p.direction === 'IN');
        const subOutParams = targetProc.params.filter((p) => p.direction === 'OUT');
        const subInputMap: Record<string, SqlValue> = {};
        for (let aIdx = 0; aIdx < node.argExprs.length && aIdx < subInParams.length; aIdx++) {
          subInputMap[subInParams[aIdx].name.toUpperCase()] = await evalPsqlExprAsync(
            node.argExprs[aIdx],
            vars,
            varTypes,
            contextVars,
            options.runQuery
          );
        }

        const subSession = await createPsqlDebugSessionAsync(
          dbInput,
          targetProc,
          subInputMap,
          [],
          {
            runQuery: options.runQuery,
            maxSteps,
            maxCursorRows,
            _depth: depth + 1,
          }
        );

        if (subSession.error) {
          pushFrame(
            node.line,
            node.raw.slice(0, 84),
            `Erro em EXECUTE PROCEDURE ${targetProc.name}: ${subSession.error}`
          );
          throw new Error(subSession.error);
        }

        const lastFrame = subSession.steps[subSession.steps.length - 1];
        const lastRow = lastFrame?.outputRows[lastFrame.outputRows.length - 1];
        if (node.returningVars.length > 0 && lastFrame) {
          node.returningVars.forEach((rv, idx) => {
            const outParam = subOutParams[idx];
            if (!outParam) return;
            const outKey = outParam.name.toUpperCase();
            const val = lastRow
              ? (lastRow[outParam.name] ?? lastRow[outKey] ?? lastFrame.variables[outKey] ?? null)
              : (lastFrame.variables[outKey] ?? null);
            assignVar(rv, val);
          });
        }

        pushFrame(
          node.line,
          node.raw.slice(0, 84),
          node.returningVars.length > 0
            ? `EXECUTE PROCEDURE ${targetProc.name} retornou: ${node.returningVars.map((v) => `${v}=${vars[v]}`).join(', ')}`
            : `EXECUTE PROCEDURE ${targetProc.name} executada em modo seguro (${subSession.steps.length} passos).`
        );
        return;
      }

      case 'SUSPEND': {
        const outRow: RowRecord = {};
        for (const op of outParams) {
          outRow[op.name] = vars[op.name.toUpperCase()] ?? null;
        }
        outputRows.push(outRow);
        pushFrame(
          node.line,
          'SUSPEND',
          `SUSPEND emitiu registro de saída #${outputRows.length}.`
        );
        return;
      }

      case 'EXIT': {
        pushFrame(node.line, 'EXIT', 'EXIT encerrou a execução da procedure.');
        exited = true;
        return;
      }

      case 'LEAVE': {
        pushFrame(
          node.line,
          node.label ? `LEAVE ${node.label}` : 'LEAVE',
          node.label ? `LEAVE interrompeu o laço ${node.label}.` : 'LEAVE interrompeu o laço atual.'
        );
        leaveTarget = node.label || '';
        return;
      }

      case 'CONTINUE': {
        pushFrame(
          node.line,
          node.label ? `CONTINUE ${node.label}` : 'CONTINUE',
          node.label ? `CONTINUE avançou o laço ${node.label}.` : 'CONTINUE avançou para a próxima iteração.'
        );
        continueTarget = node.label || '';
        return;
      }

      case 'EXCEPTION': {
        const exc = db.exceptions.find((e) => e.name.toUpperCase() === node.name.toUpperCase());
        const msg = node.customMessage || (exc ? exc.message : 'Exceção PSQL disparada');
        pushFrame(node.line, `EXCEPTION ${node.name}`, `Exceção disparada: ${node.name} (${msg}).`);
        throw new Error(`Exception ${node.name}: ${msg}`);
      }

      case 'ASSIGN': {
        const evaluated = await evalPsqlExprAsync(
          node.expr,
          vars,
          varTypes,
          contextVars,
          options.runQuery
        );
        assignVar(node.target, evaluated);
        pushFrame(node.line, node.raw.slice(0, 84), `Variável ${node.target} = ${vars[node.target]}`);
        return;
      }

      case 'DML': {
        const bound = bindPsqlVariablesInSql(node.raw, { ...contextVars, ...vars }, varTypes);
        pushFrame(
          node.line,
          node.raw.slice(0, 84),
          `DML ignorado com segurança durante depuração (somente leitura): ${bound.slice(0, 120)}`
        );
        return;
      }

      case 'STMT': {
        pushFrame(node.line, node.raw.slice(0, 84), `Instrução PSQL: ${node.raw.slice(0, 100)}`);
        return;
      }
    }
  };

  try {
    for (const node of parsed.nodes) {
      if (exited) break;
      await execNode(node);
    }
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }

  return {
    procedureName: proc.name,
    lines,
    executableLines: parsed.executableLines,
    breakpoints: initialBreakpoints,
    currentStepIndex: 0,
    steps,
    finished: steps.length <= 1,
    error,
    usedRealDatabase: Boolean(options.runQuery),
  };
}

/**
 * Synchronous in-memory wrapper kept for offline tests and quick local simulation.
 */
export function createPsqlDebugSession(
  dbInput: FirebirdDatabase,
  proc: ProcedureDef,
  inputParams: Record<string, SqlValue>,
  initialBreakpoints: number[] = [],
  depth = 0
): DebugSession {
  const maxSteps = 2500;
  const { db, lines, vars, varTypes, outParams, beginLine, parsed } = prepareInitialStateSync(
    dbInput,
    proc,
    inputParams
  );

  const contextVars: Record<string, SqlValue> = {
    ROW_COUNT: 0,
    SQLCODE: 0,
    GDSCODE: 0,
    CURRENT_USER: db.username || 'SYSDBA',
    CURRENT_ROLE: db.role || 'NONE',
  };

  const steps: DebugFrame[] = [];
  const outputRows: RowRecord[] = [];
  let error: string | undefined;
  let exited = false;
  let leaveTarget: string | null = null;
  let continueTarget: string | null = null;
  let prevVars: Record<string, SqlValue> = { ...vars };

  const pushFrame = (lineNumber: number, statement: string, log: string) => {
    if (steps.length >= maxSteps) {
      throw new Error(`Limite de ${maxSteps} passos atingido no depurador.`);
    }
    const snapshot = { ...vars };
    const changedVars = steps.length === 0 ? [] : diffVars(prevVars, snapshot);
    prevVars = snapshot;
    steps.push({
      lineNumber,
      statement,
      variables: snapshot,
      changedVars,
      outputRows: [...outputRows],
      log,
    });
  };

  const assignVar = (varName: string, rawValue: SqlValue) => {
    vars[varName] = coerceValueToFirebirdType(rawValue, varTypes[varName]);
  };

  const evaluateDynamicSqlSync = (
    sqlExpr: string,
    namedParams: { name: string; expr: string }[]
  ): string | null => {
    const evaled = evalPsqlExpr(sqlExpr, vars, contextVars);
    if (evaled === null || evaled === undefined) return null;
    let dynSql = String(evaled).trim();
    if (namedParams.length > 0) {
      const dynParamVals: Record<string, SqlValue> = {};
      for (const np of namedParams) {
        dynParamVals[np.name] = evalPsqlExpr(np.expr, vars, contextVars);
      }
      dynSql = bindPsqlVariablesInSql(dynSql, dynParamVals, {});
    }
    return dynSql;
  };

  pushFrame(
    beginLine,
    `Entrada em ${proc.name}`,
    `Depuração iniciada para ${proc.name} com parâmetros de entrada.`
  );

  const execNodeSync = (node: PsqlNode): void => {
    if (exited || leaveTarget !== null || continueTarget !== null) return;
    switch (node.kind) {
      case 'BLOCK': {
        const statements: PsqlNode[] = [];
        const whenHandlers: Extract<PsqlNode, { kind: 'WHEN_HANDLER' }>[] = [];
        for (const child of node.body) {
          if (child.kind === 'WHEN_HANDLER') whenHandlers.push(child);
          else statements.push(child);
        }
        try {
          for (const child of statements) {
            if (exited || leaveTarget !== null || continueTarget !== null) break;
            execNodeSync(child);
          }
        } catch (blockErr) {
          const excName =
            blockErr instanceof Error && blockErr.message.startsWith('Exception ')
              ? blockErr.message.slice('Exception '.length).split(':')[0].trim()
              : undefined;
          const handler = matchWhenHandler(whenHandlers, excName);
          if (handler) {
            const msg = blockErr instanceof Error ? blockErr.message : String(blockErr);
            contextVars.SQLCODE = -1;
            pushFrame(handler.line, `WHEN ${handler.clause} DO`, `Exceção capturada: ${msg}`);
            execNodeSync(handler.body);
            contextVars.SQLCODE = 0;
          } else {
            throw blockErr;
          }
        }
        return;
      }
      case 'AUTONOMOUS':
        pushFrame(node.line, 'IN AUTONOMOUS TRANSACTION DO', 'Bloco IN AUTONOMOUS TRANSACTION.');
        execNodeSync(node.body);
        return;
      case 'WHEN_HANDLER':
        return;
      case 'IF': {
        const cond = evalPsqlCond(node.condition, vars, contextVars);
        pushFrame(
          node.line,
          `IF (${node.condition.slice(0, 72)})`,
          `Condição IF avaliada como ${cond ? 'TRUE' : 'FALSE'}.`
        );
        if (cond) execNodeSync(node.thenBranch);
        else if (node.elseBranch) execNodeSync(node.elseBranch);
        return;
      }
      case 'WHILE': {
        let iter = 0;
        while (!exited) {
          const cond = evalPsqlCond(node.condition, vars, contextVars);
          iter++;
          pushFrame(node.line, `WHILE (${node.condition.slice(0, 68)}) [iter #${iter}]`, `WHILE = ${cond}`);
          if (!cond) break;
          execNodeSync(node.body);
          if (continueTarget !== null) {
            if (continueTarget === '' || continueTarget === node.label) {
              continueTarget = null;
              continue;
            }
            break;
          }
          if (leaveTarget !== null) {
            if (leaveTarget === '' || leaveTarget === node.label) {
              leaveTarget = null;
            }
            break;
          }
        }
        return;
      }
      case 'FOR_SELECT': {
        const res = evaluateOfflineSelect(
          db,
          bindPsqlVariablesInSql(node.selectSql, { ...contextVars, ...vars }, varTypes)
        );
        if (!res.success) throw new Error(res.error);
        if (res.rows.length === 0) {
          contextVars.ROW_COUNT = 0;
          return;
        }
        for (let rIdx = 0; rIdx < res.rows.length; rIdx++) {
          if (exited) break;
          contextVars.ROW_COUNT = 1;
          const vals = extractRowValuesByPosition(res.rows[rIdx], null, res.columns);
          node.intoVars.forEach((vn, idx) => {
            assignVar(vn, vals[idx] ?? null);
          });
          pushFrame(
            node.line,
            `FOR SELECT (iteração ${rIdx + 1}/${res.rows.length})`,
            `Cursor retornou linha ${rIdx + 1}: ${node.intoVars.map((v) => `${v}=${vars[v]}`).join(', ')}`
          );
          execNodeSync(node.body);
          if (continueTarget !== null) {
            if (continueTarget === '' || continueTarget === node.label) {
              continueTarget = null;
              continue;
            }
            break;
          }
          if (leaveTarget !== null) {
            if (leaveTarget === '' || leaveTarget === node.label) {
              leaveTarget = null;
            }
            break;
          }
        }
        return;
      }
      case 'FOR_EXEC_STMT': {
        const dynSql = evaluateDynamicSqlSync(node.sqlExpr, node.namedParams);
        if (!dynSql || !isReadOnlySelectSql(dynSql)) {
          contextVars.ROW_COUNT = 0;
          return;
        }
        const res = evaluateOfflineSelect(db, dynSql);
        if (!res.success) throw new Error(res.error);
        if (res.rows.length === 0) {
          contextVars.ROW_COUNT = 0;
          return;
        }
        for (let rIdx = 0; rIdx < res.rows.length; rIdx++) {
          if (exited) break;
          contextVars.ROW_COUNT = 1;
          const vals = extractRowValuesByPosition(res.rows[rIdx], null, res.columns);
          node.intoVars.forEach((vn, idx) => {
            assignVar(vn, vals[idx] ?? null);
          });
          pushFrame(
            node.line,
            `FOR EXECUTE STATEMENT (iteração ${rIdx + 1}/${res.rows.length})`,
            `Cursor dinâmico linha ${rIdx + 1}: ${node.intoVars.map((v) => `${v}=${vars[v]}`).join(', ')}`
          );
          execNodeSync(node.body);
          if (continueTarget !== null) {
            if (continueTarget === '' || continueTarget === node.label) {
              continueTarget = null;
              continue;
            }
            break;
          }
          if (leaveTarget !== null) {
            if (leaveTarget === '' || leaveTarget === node.label) {
              leaveTarget = null;
            }
            break;
          }
        }
        return;
      }
      case 'SELECT_INTO': {
        const res = evaluateOfflineSelect(
          db,
          bindPsqlVariablesInSql(node.selectSql, { ...contextVars, ...vars }, varTypes)
        );
        if (!res.success) throw new Error(res.error);
        const firstRow = res.rows[0];
        contextVars.ROW_COUNT = firstRow ? 1 : 0;
        if (firstRow) {
          const vals = extractRowValuesByPosition(firstRow, null, res.columns);
          node.intoVars.forEach((vn, idx) => {
            assignVar(vn, vals[idx] ?? null);
          });
        }
        pushFrame(
          node.line,
          node.raw.slice(0, 84),
          firstRow
            ? `SELECT INTO atribuído: ${node.intoVars.map((v) => `${v}=${vars[v]}`).join(', ')}`
            : `SELECT INTO não retornou linhas (${node.intoVars.join(', ')} mantidas inalteradas).`
        );
        return;
      }
      case 'EXEC_STMT': {
        const dynSql = evaluateDynamicSqlSync(node.sqlExpr, node.namedParams);
        if (!dynSql || !isReadOnlySelectSql(dynSql)) {
          pushFrame(node.line, node.raw.slice(0, 84), `EXECUTE STATEMENT simulado: ${(dynSql || '').slice(0, 120)}`);
          return;
        }
        const res = evaluateOfflineSelect(db, dynSql);
        if (!res.success) throw new Error(res.error);
        const firstRow = res.rows[0];
        contextVars.ROW_COUNT = firstRow ? 1 : 0;
        if (firstRow && node.intoVars.length > 0) {
          const vals = extractRowValuesByPosition(firstRow, null, res.columns);
          node.intoVars.forEach((vn, idx) => {
            assignVar(vn, vals[idx] ?? null);
          });
        }
        pushFrame(
          node.line,
          node.raw.slice(0, 84),
          firstRow
            ? `EXECUTE STATEMENT atribuído: ${node.intoVars.map((v) => `${v}=${vars[v]}`).join(', ')}`
            : `EXECUTE STATEMENT não retornou linhas.`
        );
        return;
      }
      case 'EXEC_PROC': {
        const targetProc = dbInput.procedures.find(
          (p) => p.name.toUpperCase() === node.procName.toUpperCase()
        );
        if (!targetProc || depth >= 10) {
          pushFrame(node.line, node.raw.slice(0, 84), `EXECUTE PROCEDURE ${node.procName} ignorado.`);
          return;
        }
        const subInParams = targetProc.params.filter((p) => p.direction === 'IN');
        const subOutParams = targetProc.params.filter((p) => p.direction === 'OUT');
        const subInputMap: Record<string, SqlValue> = {};
        for (let aIdx = 0; aIdx < node.argExprs.length && aIdx < subInParams.length; aIdx++) {
          subInputMap[subInParams[aIdx].name.toUpperCase()] = evalPsqlExpr(
            node.argExprs[aIdx],
            vars,
            contextVars
          );
        }
        const subSession = createPsqlDebugSession(dbInput, targetProc, subInputMap, [], depth + 1);
        if (subSession.error) throw new Error(subSession.error);
        const lastFrame = subSession.steps[subSession.steps.length - 1];
        const lastRow = lastFrame?.outputRows[lastFrame.outputRows.length - 1];
        if (node.returningVars.length > 0 && lastFrame) {
          node.returningVars.forEach((rv, idx) => {
            const outParam = subOutParams[idx];
            if (!outParam) return;
            const outKey = outParam.name.toUpperCase();
            const val = lastRow
              ? (lastRow[outParam.name] ?? lastRow[outKey] ?? lastFrame.variables[outKey] ?? null)
              : (lastFrame.variables[outKey] ?? null);
            assignVar(rv, val);
          });
        }
        pushFrame(
          node.line,
          node.raw.slice(0, 84),
          `EXECUTE PROCEDURE ${targetProc.name} concluída.`
        );
        return;
      }
      case 'SUSPEND': {
        const outRow: RowRecord = {};
        for (const op of outParams) outRow[op.name] = vars[op.name.toUpperCase()] ?? null;
        outputRows.push(outRow);
        pushFrame(node.line, 'SUSPEND', `SUSPEND emitiu registro de saída #${outputRows.length}.`);
        return;
      }
      case 'EXIT':
        pushFrame(node.line, 'EXIT', 'EXIT encerrou a execução da procedure.');
        exited = true;
        return;
      case 'LEAVE':
        pushFrame(node.line, node.label ? `LEAVE ${node.label}` : 'LEAVE', 'LEAVE interrompeu o laço atual.');
        leaveTarget = node.label || '';
        return;
      case 'CONTINUE':
        pushFrame(node.line, node.label ? `CONTINUE ${node.label}` : 'CONTINUE', 'CONTINUE avançou o laço.');
        continueTarget = node.label || '';
        return;
      case 'EXCEPTION': {
        const exc = db.exceptions.find((e) => e.name.toUpperCase() === node.name.toUpperCase());
        const msg = node.customMessage || (exc ? exc.message : 'Exceção PSQL');
        pushFrame(node.line, `EXCEPTION ${node.name}`, `Exceção disparada: ${node.name}.`);
        throw new Error(`Exception ${node.name}: ${msg}`);
      }
      case 'ASSIGN':
        assignVar(node.target, evalPsqlExpr(node.expr, vars, contextVars));
        pushFrame(node.line, node.raw.slice(0, 84), `Variável ${node.target} = ${vars[node.target]}`);
        return;
      case 'DML': {
        const bound = bindPsqlVariablesInSql(node.raw, { ...contextVars, ...vars }, varTypes);
        pushFrame(node.line, node.raw.slice(0, 84), `DML ignorado com segurança durante depuração: ${bound.slice(0, 120)}`);
        return;
      }
      case 'STMT':
        pushFrame(node.line, node.raw.slice(0, 84), `Instrução PSQL: ${node.raw.slice(0, 100)}`);
        return;
    }
  };

  try {
    for (const node of parsed.nodes) {
      if (exited) break;
      execNodeSync(node);
    }
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }

  return {
    procedureName: proc.name,
    lines,
    executableLines: parsed.executableLines,
    breakpoints: initialBreakpoints,
    currentStepIndex: 0,
    steps,
    finished: steps.length <= 1,
    error,
  };
}
