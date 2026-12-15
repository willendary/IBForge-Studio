import {
  DebugFrame,
  DebugSession,
  FirebirdDatabase,
  ProcedureDef,
  QueryResult,
  RowRecord,
  SqlValue,
} from './types';
import { evaluateCondition, evaluateExpression, evaluateOfflineSelect } from './psqlExprEval';
import {
  isTemporalType,
  parseEditedCellInput,
  resolveDomainDataType,
  toFirebirdSqlLiteral,
} from './gridEditEngine';

export interface PsqlDebugOptions {
  /** Optional real Firebird query executor (used for read-only SELECT / FOR SELECT during debugging). */
  runQuery?: (sql: string) => Promise<QueryResult>;
  /** Safety cap on total debug frames to protect against infinite WHILE loops. */
  maxSteps?: number;
  /** Maximum rows fetched per FOR SELECT cursor during debugging. */
  maxCursorRows?: number;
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
  | { kind: 'WHILE'; line: number; condition: string; body: PsqlNode }
  | { kind: 'FOR_SELECT'; line: number; selectSql: string; selectTokens: Token[]; intoVars: string[]; body: PsqlNode }
  | { kind: 'SELECT_INTO'; line: number; selectSql: string; selectTokens: Token[]; intoVars: string[]; raw: string }
  | { kind: 'SUSPEND'; line: number }
  | { kind: 'EXIT'; line: number }
  | { kind: 'LEAVE'; line: number }
  | { kind: 'EXCEPTION'; line: number; name: string; customMessage?: string }
  | { kind: 'ASSIGN'; line: number; target: string; expr: string; raw: string }
  | { kind: 'DML'; line: number; raw: string }
  | { kind: 'STMT'; line: number; raw: string };

const KEYWORDS_SPACE_BEFORE_PAREN = new Set([
  'SELECT', 'FROM', 'WHERE', 'JOIN', 'ON', 'AND', 'OR', 'NOT', 'IN', 'EXISTS',
  'WHEN', 'THEN', 'ELSE', 'CASE', 'IF', 'WHILE', 'VALUES', 'SET', 'AS', 'INTO',
  'UNION', 'ALL', 'ANY', 'SOME', 'BETWEEN', 'HAVING', 'RETURN', 'RETURNING',
]);

const SAFE_CAST_TYPE_RE =
  /^(?:VAR)?CHAR\s*\(\s*\d+\s*\)|^N?(?:VAR)?CHAR\s*\(\s*\d+\s*\)|^(?:SMALL|BIG)?INT(?:EGER|128)?$|^NUMERIC\s*\(\s*\d+(?:\s*,\s*\d+)?\s*\)$|^DECIMAL\s*\(\s*\d+(?:\s*,\s*\d+)?\s*\)$|^DOUBLE\s+PRECISION$|^FLOAT$|^REAL$|^DATE$|^TIME$|^TIMESTAMP$|^BOOLEAN$/i;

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
      if (i < limit && tokens[i].type === 'WORD' && tokens[i].upper === 'VARIABLE') {
        i++;
      }
      if (i < limit && tokens[i].type === 'WORD') {
        const name = tokens[i].upper.replace(/^"|"$/g, '');
        i++;
        const rest: Token[] = [];
        while (i < limit && tokens[i].value !== ';') {
          rest.push(tokens[i]);
          i++;
        }
        const eqIdx = rest.findIndex(
          (t) => t.value === '=' || (t.type === 'WORD' && t.upper === 'DEFAULT')
        );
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
 * cleanly using token depth awareness so subqueries and nested CASE...END expressions never confuse it.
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

  // Collect INTO target variables until end of statement or a top-level post-INTO SQL clause (e.g. FROM)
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

  const selectTokens = [...stmtTokens.slice(0, intoIdx), ...stmtTokens.slice(afterIntoIdx)];
  const selectSql = joinTokens(selectTokens);
  return { selectTokens, selectSql, intoVars };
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
  // Previous token must be able to terminate a SQL value expression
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
  // Locate top-level SELECT (skipping optional WITH CTEs)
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

  // Skip FIRST <n|(...)>, SKIP <n|(...)>, DISTINCT, ALL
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

  // Find top-level FROM and split projections on top-level commas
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

  // Bail out cleanly ONLY on real wildcards (`SELECT *` / `SELECT t.*`), never on multiplication `a * b` or `COUNT(*)`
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
    let text = joinTokens(condTokens).trim();
    // Strip outer wrapping parentheses if balanced
    if (text.startsWith('(') && text.endsWith(')')) {
      let depth = 0;
      let wrapsAll = true;
      for (let k = 0; k < text.length; k++) {
        if (text[k] === '(') depth++;
        else if (text[k] === ')') depth--;
        if (depth === 0 && k < text.length - 1) {
          wrapsAll = false;
          break;
        }
      }
      if (wrapsAll) text = text.slice(1, -1).trim();
    }
    return text;
  };

  const parseStatement = (): PsqlNode | null => {
    while (peek()?.value === ';') consume();
    const first = peek();
    if (!first) return null;

    if (first.type === 'WORD' && first.upper === 'END') {
      return null;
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
          // Optional semicolon after END (except before ELSE)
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
      consume(); // IN
      consume(); // AUTONOMOUS
      consume(); // TRANSACTION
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
      return { kind: 'WHILE', line, condition, body };
    }

    // FOR SELECT ... INTO ... DO <stmt>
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
      const split = splitSelectIntoTokens(headerTokens);
      const body = parseStatement() || { kind: 'BLOCK', line, body: [] };
      if (split) {
        return {
          kind: 'FOR_SELECT',
          line,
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
    if (/^LEAVE$/i.test(raw)) return { kind: 'LEAVE', line };

    const excMatch = raw.match(/^EXCEPTION\s+([A-Z0-9_$"]+)(?:\s+('(?:''|[^'])*'))?$/i);
    if (excMatch) {
      return {
        kind: 'EXCEPTION',
        line,
        name: excMatch[1].replace(/^"|"$/g, ''),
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

    if (/^(INSERT|UPDATE|DELETE|MERGE|EXECUTE)\b/i.test(raw)) {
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
  if (val === null || val === undefined) {
    if (dataType) {
      const cleanType = dataType.replace(/\s+/g, ' ').trim();
      if (SAFE_CAST_TYPE_RE.test(cleanType)) {
        return `CAST(NULL AS ${cleanType})`;
      }
    }
    return 'NULL';
  }
  return toFirebirdSqlLiteral(val, dataType || '');
}

function bindPsqlVariablesInSql(
  sql: string,
  vars: Record<string, SqlValue>,
  varTypes: Record<string, string> = {}
): string {
  // Replace :VARNAME outside single-quoted string literals
  let out = '';
  let i = 0;
  let inStr = false;
  while (i < sql.length) {
    const ch = sql[i];
    if (ch === "'") {
      out += ch;
      if (inStr && sql[i + 1] === "'") {
        out += "'";
        i += 2;
        continue;
      }
      inStr = !inStr;
      i++;
      continue;
    }
    if (!inStr && ch === ':' && /[A-Za-z_]/.test(sql[i + 1] || '')) {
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
 * Replaces both `:VAR` and bare PSQL variable names (outside string literals and subqueries)
 * with SQL literals so Firebird can evaluate complex PSQL conditions/expressions via RDB$DATABASE.
 */
function bindPsqlExprForLiveFirebird(
  expr: string,
  vars: Record<string, SqlValue>,
  varTypes: Record<string, string>
): string {
  const tokens = tokenizePsql(expr);
  const outTokens: Token[] = [];
  let subqueryDepth = 0;
  let parenDepth = 0;
  const subqueryParenStack: number[] = [];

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
      outTokens.push(t);
      continue;
    }
    if (t.value === ')') {
      if (subqueryParenStack.length > 0 && subqueryParenStack[subqueryParenStack.length - 1] === parenDepth) {
        subqueryParenStack.pop();
        subqueryDepth = Math.max(0, subqueryDepth - 1);
      }
      parenDepth = Math.max(0, parenDepth - 1);
      outTokens.push(t);
      continue;
    }

    // :VAR always binds anywhere (including inside EXISTS (SELECT ... WHERE x = :VAR))
    if (t.value === ':' && next && next.type === 'WORD') {
      const vn = next.upper.replace(/^"|"$/g, '');
      const lit = sqlLiteralForDebug(vn in vars ? vars[vn] : null, varTypes[vn]);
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
      if (vn in vars) {
        const lit = sqlLiteralForDebug(vars[vn], varTypes[vn]);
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
  const stripped = clean.replace(/'(?:''|[^'])*'/g, "''");
  if (/\b(FIRST\s+\d+|SKIP\s+\d+|ROWS\s+\d+|FETCH\s+(FIRST|NEXT))\b/i.test(stripped)) {
    return clean;
  }
  return `${clean}\nROWS 1 TO ${maxRows}`;
}

function evalPsqlExpr(expr: string, vars: Record<string, SqlValue>, _db: FirebirdDatabase): SqlValue {
  const cleaned = expr.trim().replace(/:([A-Za-z_][A-Za-z0-9_$]*)/g, '$1');
  try {
    return evaluateExpression(cleaned, vars);
  } catch {
    return null;
  }
}

function evalPsqlCond(cond: string, vars: Record<string, SqlValue>, _db: FirebirdDatabase): boolean {
  const cleaned = cond.trim().replace(/:([A-Za-z_][A-Za-z0-9_$]*)/g, '$1');
  try {
    return evaluateCondition(cleaned, vars);
  } catch {
    return false;
  }
}

function needsLiveFirebirdEval(text: string, varTypes: Record<string, string> = {}): boolean {
  const stripped = text.replace(/'(?:''|[^'])*'/g, "''");
  if (
    /\b(EXISTS|SELECT|CASE|CAST|IIF|DECODE|NULLIF|EXTRACT|DATEDIFF|DATEADD|SUBSTRING|ROUND|TRUNC|LPAD|RPAD|IS\s+(?:NOT\s+)?DISTINCT|SIMILAR\s+TO|CURRENT_DATE|CURRENT_TIME|CURRENT_TIMESTAMP|TODAY|NOW|YESTERDAY|TOMORROW)\b/i.test(
      stripped
    )
  ) {
    return true;
  }
  // Route expressions referencing temporal (DATE/TIME/TIMESTAMP) variables to Firebird
  // so date arithmetic (DATA + 30, D1 - D2) and date comparisons match Firebird semantics.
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
  db: FirebirdDatabase,
  runQuery?: (sql: string) => Promise<QueryResult>
): Promise<boolean> {
  const useLive = Boolean(runQuery) && needsLiveFirebirdEval(cond, varTypes);
  if (!useLive) {
    const cleaned = cond.trim().replace(/:([A-Za-z_][A-Za-z0-9_$]*)/g, '$1');
    try {
      return evaluateCondition(cleaned, vars);
    } catch {
      // Fall through to live Firebird evaluation if available
    }
  }
  if (runQuery) {
    try {
      const bound = bindPsqlExprForLiveFirebird(cond, vars, varTypes);
      const res = await runQuery(`SELECT CASE WHEN (${bound}) THEN 1 ELSE 0 END AS RES FROM RDB$DATABASE`);
      if (res.success && res.rows.length > 0) {
        const firstVal = Object.values(res.rows[0])[0];
        return Number(firstVal) === 1;
      }
    } catch {
      // Fallback to local evaluation below
    }
  }
  return evalPsqlCond(cond, vars, db);
}

async function evalPsqlExprAsync(
  expr: string,
  vars: Record<string, SqlValue>,
  varTypes: Record<string, string>,
  db: FirebirdDatabase,
  runQuery?: (sql: string) => Promise<QueryResult>
): Promise<SqlValue> {
  const useLive = Boolean(runQuery) && needsLiveFirebirdEval(expr, varTypes);
  if (!useLive) {
    const cleaned = expr.trim().replace(/:([A-Za-z_][A-Za-z0-9_$]*)/g, '$1');
    try {
      const localVal = evaluateExpression(cleaned, vars);
      if (localVal !== undefined) return localVal;
    } catch {
      // Fall through to live Firebird evaluation if available
    }
  }
  if (runQuery) {
    try {
      const bound = bindPsqlExprForLiveFirebird(expr, vars, varTypes);
      const res = await runQuery(`SELECT (${bound}) AS VAL FROM RDB$DATABASE`);
      if (res.success && res.rows.length > 0) {
        return (Object.values(res.rows[0])[0] as SqlValue) ?? null;
      }
    } catch {
      // Fallback to local evaluation below
    }
  }
  return evalPsqlExpr(expr, vars, db);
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

function prepareInitialState(
  dbInput: FirebirdDatabase,
  proc: ProcedureDef,
  inputParams: Record<string, SqlValue>
) {
  const db: FirebirdDatabase = JSON.parse(JSON.stringify(dbInput));
  const lines = proc.body.split('\n');
  const tokens = tokenizePsql(proc.body);
  const beginIdx = tokens.findIndex((t) => t.type === 'WORD' && t.upper === 'BEGIN');
  const beginLine = beginIdx >= 0 ? tokens[beginIdx].line : 1;

  const vars: Record<string, SqlValue> = {};
  const varTypes: Record<string, string> = {};
  const outParams = proc.params.filter((p) => p.direction === 'OUT');

  for (const p of proc.params) {
    const up = p.name.toUpperCase();
    const resolvedType = resolveDomainDataType(p.dataType, db);
    if (resolvedType) varTypes[up] = resolvedType;
    if (p.direction === 'IN') {
      const rawVal =
        up in inputParams
          ? inputParams[up]
          : p.name in inputParams
            ? inputParams[p.name]
            : p.defaultValue
              ? evalPsqlExpr(p.defaultValue, {}, db)
              : null;
      if (typeof rawVal === 'string' && resolvedType && isTemporalType(resolvedType)) {
        const parsed = parseEditedCellInput(rawVal, resolvedType);
        vars[up] = parsed.error ? rawVal : parsed.value;
      } else {
        vars[up] = rawVal;
      }
    } else {
      vars[up] = null;
    }
  }

  for (const decl of extractDeclaredVariables(tokens, beginIdx)) {
    const resolvedDeclType = resolveDomainDataType(decl.dataType, db);
    if (resolvedDeclType && !(decl.name in varTypes)) {
      varTypes[decl.name] = resolvedDeclType;
    }
    if (!(decl.name in vars)) {
      vars[decl.name] = decl.defaultExpr ? evalPsqlExpr(decl.defaultExpr, vars, db) : null;
    }
  }

  const parsed = parsePsqlBody(tokens, beginIdx >= 0 ? beginIdx : 0);

  return { db, lines, vars, varTypes, outParams, beginLine, parsed };
}

/**
 * Asynchronous PSQL step-by-step debugger.
 * When `options.runQuery` is provided (connected real Firebird database), `SELECT ... INTO`,
 * `FOR SELECT ... INTO`, and `IF (EXISTS (SELECT ...))` execute LIVE read-only queries against
 * Firebird while keeping DML (INSERT/UPDATE/DELETE) safely simulated so debugging never corrupts data.
 */
export async function createPsqlDebugSessionAsync(
  dbInput: FirebirdDatabase,
  proc: ProcedureDef,
  inputParams: Record<string, SqlValue>,
  initialBreakpoints: number[] = [],
  options: PsqlDebugOptions = {}
): Promise<DebugSession> {
  const maxSteps = options.maxSteps ?? 400;
  const maxCursorRows = options.maxCursorRows ?? 100;
  const { db, lines, vars, varTypes, outParams, beginLine, parsed } = prepareInitialState(
    dbInput,
    proc,
    inputParams
  );

  const steps: DebugFrame[] = [];
  const outputRows: RowRecord[] = [];
  let error: string | undefined;
  let exited = false;
  let leaveLoop = false;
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

  const runSelectQuery = async (
    rawSelectSql: string,
    selectTokens: Token[],
    capRows: number
  ): Promise<{ res: QueryResult; aliasKeys: string[] | null }> => {
    const aliased = options.runQuery ? ensureUniqueSelectAliases(selectTokens) : { sql: rawSelectSql, aliasKeys: null };
    const bound = bindPsqlVariablesInSql(aliased.sql, vars, varTypes);
    if (options.runQuery) {
      const capped = capCursorSql(bound, capRows);
      const res = await options.runQuery(capped);
      if (res.success) return { res, aliasKeys: aliased.aliasKeys };
      // Retry without auto-cap if syntax clashed with ROWS
      if (capped !== bound && /token unknown|syntax|ROWS/i.test(res.error || '')) {
        const retryUncapped = await options.runQuery(bound);
        if (retryUncapped.success) return { res: retryUncapped, aliasKeys: aliased.aliasKeys };
      }
      // Retry with original un-aliased SQL if alias rewriting conflicted
      if (aliased.sql !== rawSelectSql) {
        const origBound = bindPsqlVariablesInSql(rawSelectSql, vars, varTypes);
        const origCapped = capCursorSql(origBound, capRows);
        const retryOrig = await options.runQuery(origCapped);
        if (retryOrig.success) return { res: retryOrig, aliasKeys: null };
        if (origCapped !== origBound && /token unknown|syntax|ROWS/i.test(retryOrig.error || '')) {
          const retryOrigUncapped = await options.runQuery(origBound);
          return { res: retryOrigUncapped, aliasKeys: null };
        }
        return { res: retryOrig, aliasKeys: null };
      }
      return { res, aliasKeys: aliased.aliasKeys };
    }
    const fallbackBound = bindPsqlVariablesInSql(rawSelectSql, vars, varTypes);
    return { res: evaluateOfflineSelect(db, fallbackBound), aliasKeys: null };
  };

  pushFrame(
    beginLine,
    `Entrada em ${proc.name}`,
    options.runQuery
      ? `Depuração iniciada para ${proc.name} (SELECTs ao vivo no Firebird; DML simulado com segurança).`
      : `Depuração iniciada para ${proc.name} com parâmetros de entrada.`
  );

  const execNode = async (node: PsqlNode): Promise<void> => {
    if (exited || leaveLoop) return;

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
            if (exited || leaveLoop) break;
            await execNode(child);
          }
        } catch (blockErr) {
          const anyHandler = whenHandlers.find((h) => /\bANY\b/i.test(h.clause)) || whenHandlers[0];
          if (anyHandler) {
            const msg = blockErr instanceof Error ? blockErr.message : String(blockErr);
            pushFrame(
              anyHandler.line,
              `WHEN ${anyHandler.clause} DO`,
              `Exceção capturada pelo bloco WHEN ${anyHandler.clause}: ${msg}`
            );
            await execNode(anyHandler.body);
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

      case 'WHEN_HANDLER': {
        return;
      }

      case 'IF': {
        const cond = await evalPsqlCondAsync(node.condition, vars, varTypes, db, options.runQuery);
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
        while (!exited && !leaveLoop) {
          const cond = await evalPsqlCondAsync(node.condition, vars, varTypes, db, options.runQuery);
          iter++;
          pushFrame(
            node.line,
            `WHILE (${node.condition.slice(0, 68)}) [iter #${iter}]`,
            `Condição WHILE avaliada como ${cond ? 'TRUE' : 'FALSE (encerrando laço)'}.`
          );
          if (!cond) break;
          await execNode(node.body);
          if (leaveLoop) {
            leaveLoop = false;
            break;
          }
        }
        return;
      }

      case 'FOR_SELECT': {
        const { res, aliasKeys } = await runSelectQuery(node.selectSql, node.selectTokens, maxCursorRows);
        if (!res.success) {
          const errMsg = res.error || 'Erro ao executar FOR SELECT.';
          pushFrame(node.line, 'FOR SELECT (erro)', `Erro no FOR SELECT: ${errMsg}`);
          throw new Error(errMsg);
        }
        if (res.rows.length === 0) {
          pushFrame(
            node.line,
            'FOR SELECT (0 linhas)',
            'Cursor FOR SELECT não retornou registros; corpo do laço não executado.'
          );
          return;
        }
        for (let rIdx = 0; rIdx < res.rows.length; rIdx++) {
          if (exited) break;
          const vals = extractRowValuesByPosition(res.rows[rIdx], aliasKeys, res.columns);
          node.intoVars.forEach((vn, idx) => {
            vars[vn] = vals[idx] ?? null;
          });
          pushFrame(
            node.line,
            `FOR SELECT (iteração ${rIdx + 1}/${res.rows.length})`,
            `Cursor retornou linha ${rIdx + 1}: ${node.intoVars.map((v) => `${v}=${vars[v]}`).join(', ')}`
          );
          await execNode(node.body);
          if (leaveLoop) {
            leaveLoop = false;
            break;
          }
        }
        return;
      }

      case 'SELECT_INTO': {
        const { res, aliasKeys } = await runSelectQuery(node.selectSql, node.selectTokens, 1);
        if (!res.success) {
          const errMsg = res.error || 'Erro ao executar SELECT INTO.';
          pushFrame(node.line, node.raw.slice(0, 84), `Erro no SELECT INTO: ${errMsg}`);
          throw new Error(errMsg);
        }
        const firstRow = res.rows[0];
        if (firstRow) {
          const vals = extractRowValuesByPosition(firstRow, aliasKeys, res.columns);
          node.intoVars.forEach((vn, idx) => {
            vars[vn] = vals[idx] ?? null;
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
        pushFrame(node.line, 'LEAVE', 'LEAVE interrompeu o laço atual.');
        leaveLoop = true;
        return;
      }

      case 'EXCEPTION': {
        const exc = db.exceptions.find((e) => e.name.toUpperCase() === node.name.toUpperCase());
        const msg = node.customMessage || (exc ? exc.message : 'Exceção PSQL disparada');
        pushFrame(node.line, `EXCEPTION ${node.name}`, `Exceção disparada: ${node.name} (${msg}).`);
        throw new Error(`Exception ${node.name}: ${msg}`);
      }

      case 'ASSIGN': {
        vars[node.target] = await evalPsqlExprAsync(
          node.expr,
          vars,
          varTypes,
          db,
          options.runQuery
        );
        pushFrame(node.line, node.raw.slice(0, 84), `Variável ${node.target} = ${vars[node.target]}`);
        return;
      }

      case 'DML': {
        const bound = bindPsqlVariablesInSql(node.raw, vars, varTypes);
        // Never mutate real Firebird tables during step-by-step debugging
        const isExecProc = /^EXECUTE\s+PROCEDURE\b/i.test(node.raw);
        pushFrame(
          node.line,
          node.raw.slice(0, 84),
          isExecProc
            ? `EXECUTE PROCEDURE ignorado em modo depuração somente leitura (variáveis de retorno não alteradas): ${bound.slice(0, 120)}`
            : `DML ignorado com segurança durante depuração (somente leitura): ${bound.slice(0, 120)}`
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
  initialBreakpoints: number[] = []
): DebugSession {
  const maxSteps = 400;
  const { db, lines, vars, varTypes, outParams, beginLine, parsed } = prepareInitialState(
    dbInput,
    proc,
    inputParams
  );

  const steps: DebugFrame[] = [];
  const outputRows: RowRecord[] = [];
  let error: string | undefined;
  let exited = false;
  let leaveLoop = false;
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

  pushFrame(
    beginLine,
    `Entrada em ${proc.name}`,
    `Depuração iniciada para ${proc.name} com parâmetros de entrada.`
  );

  const execNodeSync = (node: PsqlNode): void => {
    if (exited || leaveLoop) return;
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
            if (exited || leaveLoop) break;
            execNodeSync(child);
          }
        } catch (blockErr) {
          const anyHandler = whenHandlers.find((h) => /\bANY\b/i.test(h.clause)) || whenHandlers[0];
          if (anyHandler) {
            const msg = blockErr instanceof Error ? blockErr.message : String(blockErr);
            pushFrame(anyHandler.line, `WHEN ${anyHandler.clause} DO`, `Exceção capturada: ${msg}`);
            execNodeSync(anyHandler.body);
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
        const cond = evalPsqlCond(node.condition, vars, db);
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
        while (!exited && !leaveLoop) {
          const cond = evalPsqlCond(node.condition, vars, db);
          iter++;
          pushFrame(node.line, `WHILE (${node.condition.slice(0, 68)}) [iter #${iter}]`, `WHILE = ${cond}`);
          if (!cond) break;
          execNodeSync(node.body);
          if (leaveLoop) {
            leaveLoop = false;
            break;
          }
        }
        return;
      }
      case 'FOR_SELECT': {
        const res = evaluateOfflineSelect(db, bindPsqlVariablesInSql(node.selectSql, vars, varTypes));
        if (!res.success) throw new Error(res.error);
        for (let rIdx = 0; rIdx < res.rows.length; rIdx++) {
          if (exited) break;
          const vals = extractRowValuesByPosition(res.rows[rIdx], null, res.columns);
          node.intoVars.forEach((vn, idx) => {
            vars[vn] = vals[idx] ?? null;
          });
          pushFrame(
            node.line,
            `FOR SELECT (iteração ${rIdx + 1}/${res.rows.length})`,
            `Cursor retornou linha ${rIdx + 1}: ${node.intoVars.map((v) => `${v}=${vars[v]}`).join(', ')}`
          );
          execNodeSync(node.body);
          if (leaveLoop) {
            leaveLoop = false;
            break;
          }
        }
        return;
      }
      case 'SELECT_INTO': {
        const res = evaluateOfflineSelect(db, bindPsqlVariablesInSql(node.selectSql, vars, varTypes));
        if (!res.success) throw new Error(res.error);
        const firstRow = res.rows[0];
        if (firstRow) {
          const vals = extractRowValuesByPosition(firstRow, null, res.columns);
          node.intoVars.forEach((vn, idx) => {
            vars[vn] = vals[idx] ?? null;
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
        pushFrame(node.line, 'LEAVE', 'LEAVE interrompeu o laço atual.');
        leaveLoop = true;
        return;
      case 'EXCEPTION': {
        const exc = db.exceptions.find((e) => e.name.toUpperCase() === node.name.toUpperCase());
        const msg = node.customMessage || (exc ? exc.message : 'Exceção PSQL');
        pushFrame(node.line, `EXCEPTION ${node.name}`, `Exceção disparada: ${node.name}.`);
        throw new Error(`Exception ${node.name}: ${msg}`);
      }
      case 'ASSIGN':
        vars[node.target] = evalPsqlExpr(node.expr, vars, db);
        pushFrame(node.line, node.raw.slice(0, 84), `Variável ${node.target} = ${vars[node.target]}`);
        return;
      case 'DML': {
        const bound = bindPsqlVariablesInSql(node.raw, vars, varTypes);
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
