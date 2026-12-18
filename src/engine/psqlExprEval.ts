import { FirebirdDatabase, QueryResult, RowRecord, SqlValue } from './types';
import {
  cleanFloatNoise,
  coerceValueToFirebirdType,
  formatTemporalValue,
  getLocalFirebirdDate,
  getLocalFirebirdTime,
  getLocalFirebirdTimestamp,
  roundFirebirdHalfAwayFromZero,
} from './gridEditEngine';

export interface PsqlEvalOptions {
  /**
   * When true, any expression/function/subquery not natively supported by the local evaluator
   * throws `UnsupportedLocalEvalError` so the debugger can delegate evaluation to live Firebird.
   */
  strict?: boolean;
}

export class UnsupportedLocalEvalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsupportedLocalEvalError';
  }
}

/**
 * Pure SQL comment stripper & Firebird-accurate recursive-descent PSQL expression/condition evaluator
 * supporting 3-valued SQL NULL logic, operator precedence, CASE/IIF/DECODE, IN/BETWEEN/LIKE/
 * CONTAINING/STARTING WITH/IS DISTINCT FROM, CAST, EXTRACT, SUBSTRING, TRIM, DATEADD/DATEDIFF,
 * and strict delegation to live Firebird when unknown functions/UDFs/subqueries appear.
 */
export function stripSqlComments(sql: string): string {
  let out = '';
  let i = 0;
  let inSingle = false;
  let inDouble = false;
  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (inSingle) {
      out += ch;
      if (ch === "'" && next === "'") {
        out += next;
        i += 2;
        continue;
      }
      if (ch === "'") inSingle = false;
      i++;
      continue;
    }
    if (inDouble) {
      out += ch;
      if (ch === '"' && next === '"') {
        out += next;
        i += 2;
        continue;
      }
      if (ch === '"') inDouble = false;
      i++;
      continue;
    }
    if (ch === '-' && next === '-') {
      i += 2;
      while (i < sql.length && sql[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < sql.length && !(sql[i] === '*' && sql[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    out += ch;
    i++;
  }
  return out;
}

type ExprTokenKind = 'WORD' | 'NUMBER' | 'STRING' | 'OP' | 'LPAREN' | 'RPAREN' | 'COMMA' | 'COLON' | 'DOT' | 'EOF';

interface ExprToken {
  kind: ExprTokenKind;
  value: string;
  upper: string;
}

function tokenizeExpr(input: string): ExprToken[] {
  const clean = stripSqlComments(input);
  const tokens: ExprToken[] = [];
  let i = 0;
  const n = clean.length;

  while (i < n) {
    const ch = clean[i];
    const next = clean[i + 1];

    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    if (ch === "'") {
      let str = '';
      i++;
      while (i < n) {
        if (clean[i] === "'" && clean[i + 1] === "'") {
          str += "'";
          i += 2;
          continue;
        }
        if (clean[i] === "'") {
          i++;
          break;
        }
        str += clean[i];
        i++;
      }
      tokens.push({ kind: 'STRING', value: str, upper: str.toUpperCase() });
      continue;
    }

    if (ch === '"') {
      let ident = '';
      i++;
      while (i < n) {
        if (clean[i] === '"' && clean[i + 1] === '"') {
          ident += '"';
          i += 2;
          continue;
        }
        if (clean[i] === '"') {
          i++;
          break;
        }
        ident += clean[i];
        i++;
      }
      tokens.push({ kind: 'WORD', value: ident, upper: ident.toUpperCase() });
      continue;
    }

    if (/\d/.test(ch) || (ch === '.' && /\d/.test(next || ''))) {
      let num = '';
      let hasDot = false;
      while (i < n) {
        const c = clean[i];
        if (/\d/.test(c)) {
          num += c;
          i++;
        } else if (c === '.' && !hasDot) {
          hasDot = true;
          num += c;
          i++;
        } else {
          break;
        }
      }
      tokens.push({ kind: 'NUMBER', value: num, upper: num });
      continue;
    }

    if (/[A-Za-z_$]/.test(ch)) {
      let word = '';
      while (i < n && /[A-Za-z0-9_$]/.test(clean[i])) {
        word += clean[i];
        i++;
      }
      tokens.push({ kind: 'WORD', value: word, upper: word.toUpperCase() });
      continue;
    }

    const two = ch + (next || '');
    if (['||', '<>', '!=', '<=', '>='].includes(two)) {
      tokens.push({ kind: 'OP', value: two, upper: two });
      i += 2;
      continue;
    }

    if (ch === '(') {
      tokens.push({ kind: 'LPAREN', value: '(', upper: '(' });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ kind: 'RPAREN', value: ')', upper: ')' });
      i++;
      continue;
    }
    if (ch === ',') {
      tokens.push({ kind: 'COMMA', value: ',', upper: ',' });
      i++;
      continue;
    }
    if (ch === ':') {
      tokens.push({ kind: 'COLON', value: ':', upper: ':' });
      i++;
      continue;
    }
    if (ch === '.') {
      tokens.push({ kind: 'DOT', value: '.', upper: '.' });
      i++;
      continue;
    }
    if (['+', '-', '*', '/', '=', '<', '>'].includes(ch)) {
      tokens.push({ kind: 'OP', value: ch, upper: ch });
      i++;
      continue;
    }

    tokens.push({ kind: 'OP', value: ch, upper: ch });
    i++;
  }

  tokens.push({ kind: 'EOF', value: '', upper: '' });
  return tokens;
}

function lookupRowValue(row: RowRecord, identifier: string): SqlValue {
  if (identifier in row) return row[identifier];
  const upper = identifier.toUpperCase();
  if (upper in row) return row[upper];
  const bare = upper.includes('.') ? upper.split('.').pop()! : upper;
  for (const [k, v] of Object.entries(row)) {
    const ku = k.toUpperCase();
    if (ku === upper || ku === bare) return v;
  }
  return null;
}

function toNumericIfApplicable(v: SqlValue): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string') {
    const s = v.trim();
    if (/^-?\d+(?:\.\d+)?$/.test(s)) {
      const n = Number(s);
      return Number.isFinite(n) ? n : null;
    }
  }
  return null;
}

function normalizeDateForCompare(v: SqlValue): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  if (/^\d{1,2}[/.]\d{1,2}[/.]\d{4}$/.test(s)) {
    const f = formatTemporalValue(s, 'DATE');
    if (/^\d{4}-\d{2}-\d{2}$/.test(f)) return f;
  }
  return null;
}

function parseDateToUtcDays(v: SqlValue): number | null {
  const iso = normalizeDateForCompare(v);
  if (!iso) return null;
  const [y, m, d] = iso.split('-').map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

function utcDaysToIsoDate(days: number): string {
  const dt = new Date(days * 86_400_000);
  const y = String(dt.getUTCFullYear()).padStart(4, '0');
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function compareNonNullValues(left: SqlValue, right: SqlValue): number {
  if (typeof left === 'boolean' && typeof right === 'boolean') {
    return left === right ? 0 : left ? 1 : -1;
  }
  // If either side is a number and both parse cleanly as numbers, compare numerically
  if (typeof left === 'number' || typeof right === 'number') {
    const ln = toNumericIfApplicable(left);
    const rn = toNumericIfApplicable(right);
    if (ln !== null && rn !== null) {
      const diff = cleanFloatNoise(ln - rn);
      return diff === 0 ? 0 : diff < 0 ? -1 : 1;
    }
  }
  // Canonical date comparison (handles '18/12/2026' vs '2026-12-18')
  const ld = normalizeDateForCompare(left);
  const rd = normalizeDateForCompare(right);
  if (ld && rd) {
    return ld === rd ? 0 : ld < rd ? -1 : 1;
  }
  // Firebird CHAR/VARCHAR equality ignores trailing spaces
  const ls = String(left).replace(/\s+$/, '');
  const rs = String(right).replace(/\s+$/, '');
  return ls === rs ? 0 : ls < rs ? -1 : 1;
}

function sqlLikeMatch(text: string, pattern: string, escapeChar?: string): boolean {
  let regexStr = '^';
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (escapeChar && ch === escapeChar && i + 1 < pattern.length) {
      const next = pattern[++i];
      regexStr += next.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      continue;
    }
    if (ch === '%') regexStr += '[\\s\\S]*';
    else if (ch === '_') regexStr += '[\\s\\S]';
    else regexStr += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  regexStr += '$';
  return new RegExp(regexStr).test(text);
}

function addDatePart(part: string, amount: number, baseVal: SqlValue): SqlValue {
  const iso = normalizeDateForCompare(baseVal);
  if (!iso) return null;
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const up = part.toUpperCase();
  if (up === 'DAY') dt.setUTCDate(dt.getUTCDate() + Math.trunc(amount));
  else if (up === 'WEEK') dt.setUTCDate(dt.getUTCDate() + Math.trunc(amount) * 7);
  else if (up === 'MONTH') dt.setUTCMonth(dt.getUTCMonth() + Math.trunc(amount));
  else if (up === 'YEAR') dt.setUTCFullYear(dt.getUTCFullYear() + Math.trunc(amount));
  else return null;
  const ry = String(dt.getUTCFullYear()).padStart(4, '0');
  const rm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const rd = String(dt.getUTCDate()).padStart(2, '0');
  return `${ry}-${rm}-${rd}`;
}

function diffDatePart(part: string, v1: SqlValue, v2: SqlValue): SqlValue {
  const d1 = parseDateToUtcDays(v1);
  const d2 = parseDateToUtcDays(v2);
  if (d1 === null || d2 === null) return null;
  const up = part.toUpperCase();
  if (up === 'DAY') return d2 - d1;
  if (up === 'WEEK') return Math.trunc((d2 - d1) / 7);
  const iso1 = normalizeDateForCompare(v1)!;
  const iso2 = normalizeDateForCompare(v2)!;
  const [y1, m1] = iso1.split('-').map(Number);
  const [y2, m2] = iso2.split('-').map(Number);
  if (up === 'MONTH') return (y2 - y1) * 12 + (m2 - m1);
  if (up === 'YEAR') return y2 - y1;
  return null;
}

class PsqlExprParser {
  private tokens: ExprToken[];
  private pos = 0;
  private row: RowRecord;
  private strict: boolean;

  constructor(expr: string, row: RowRecord, options?: PsqlEvalOptions) {
    this.tokens = tokenizeExpr(expr);
    this.row = row;
    this.strict = Boolean(options?.strict);
  }

  private peek(offset = 0): ExprToken {
    return this.tokens[this.pos + offset] ?? this.tokens[this.tokens.length - 1];
  }

  private consume(): ExprToken {
    const t = this.peek();
    if (this.pos < this.tokens.length - 1) this.pos++;
    return t;
  }

  private matchWord(word: string): boolean {
    const t = this.peek();
    if (t.kind === 'WORD' && t.upper === word) {
      this.consume();
      return true;
    }
    return false;
  }

  private isWord(word: string, offset = 0): boolean {
    const t = this.peek(offset);
    return t.kind === 'WORD' && t.upper === word;
  }

  private failOrNull(message: string): null {
    if (this.strict) throw new UnsupportedLocalEvalError(message);
    return null;
  }

  public parseTopLevel(): SqlValue {
    if (this.peek().kind === 'EOF') return null;
    const val = this.parseOr();
    if (this.peek().kind !== 'EOF' && this.strict) {
      throw new UnsupportedLocalEvalError(`Token inesperado "${this.peek().value}" na expressão.`);
    }
    return val;
  }

  private toTriBool(v: SqlValue): boolean | null {
    if (v === null || v === undefined) return null;
    if (typeof v === 'boolean') return v;
    if (typeof v === 'number') return v !== 0;
    return Boolean(v);
  }

  // 1. OR (SQL 3-valued logic)
  private parseOr(): SqlValue {
    let left = this.parseAnd();
    while (this.matchWord('OR')) {
      const right = this.parseAnd();
      const lb = this.toTriBool(left);
      const rb = this.toTriBool(right);
      if (lb === true || rb === true) left = true;
      else if (lb === false && rb === false) left = false;
      else left = null;
    }
    return left;
  }

  // 2. AND (SQL 3-valued logic)
  private parseAnd(): SqlValue {
    let left = this.parseNot();
    while (this.matchWord('AND')) {
      const right = this.parseNot();
      const lb = this.toTriBool(left);
      const rb = this.toTriBool(right);
      if (lb === false || rb === false) left = false;
      else if (lb === true && rb === true) left = true;
      else left = null;
    }
    return left;
  }

  // 3. NOT (SQL 3-valued logic: NOT UNKNOWN = UNKNOWN)
  private parseNot(): SqlValue {
    if (this.matchWord('NOT')) {
      const val = this.parseNot();
      const b = this.toTriBool(val);
      return b === null ? null : !b;
    }
    return this.parseComparison();
  }

  // 4. Comparisons & SQL Predicates
  private parseComparison(): SqlValue {
    const left = this.parseConcat();

    // IS [NOT] NULL / TRUE / FALSE / UNKNOWN / DISTINCT FROM
    if (this.matchWord('IS')) {
      const negated = this.matchWord('NOT');
      if (this.matchWord('NULL')) {
        const isNull = left === null || left === undefined;
        return negated ? !isNull : isNull;
      }
      if (this.matchWord('TRUE')) {
        const isTrue = left === true;
        return negated ? !isTrue : isTrue;
      }
      if (this.matchWord('FALSE')) {
        const isFalse = left === false;
        return negated ? !isFalse : isFalse;
      }
      if (this.matchWord('UNKNOWN')) {
        const isUnk = left === null || left === undefined;
        return negated ? !isUnk : isUnk;
      }
      if (this.matchWord('DISTINCT')) {
        this.matchWord('FROM');
        const right = this.parseConcat();
        let distinct: boolean;
        if ((left === null || left === undefined) && (right === null || right === undefined)) {
          distinct = false;
        } else if (left === null || left === undefined || right === null || right === undefined) {
          distinct = true;
        } else {
          distinct = compareNonNullValues(left, right) !== 0;
        }
        return negated ? !distinct : distinct;
      }
      return this.failOrNull('Cláusula IS não suportada localmente.');
    }

    // [NOT] IN / BETWEEN / LIKE / CONTAINING / STARTING [WITH] / SIMILAR TO
    const predNot =
      this.isWord('NOT') &&
      (this.isWord('IN', 1) ||
        this.isWord('BETWEEN', 1) ||
        this.isWord('LIKE', 1) ||
        this.isWord('CONTAINING', 1) ||
        this.isWord('STARTING', 1) ||
        this.isWord('SIMILAR', 1));
    if (predNot) this.consume();

    if (this.matchWord('IN')) {
      if (this.peek().kind !== 'LPAREN') {
        return this.failOrNull('Esperado "(" após IN.');
      }
      this.consume(); // (
      if (this.isWord('SELECT') || this.isWord('WITH')) {
        return this.failOrNull('Subquery IN (SELECT ...) requer execução no Firebird.');
      }
      const items: SqlValue[] = [];
      if (this.peek().kind !== 'RPAREN') {
        items.push(this.parseOr());
        while (this.peek().kind === 'COMMA') {
          this.consume();
          items.push(this.parseOr());
        }
      }
      if (this.peek().kind === 'RPAREN') this.consume();

      if (left === null || left === undefined) return null;
      let sawNull = false;
      for (const item of items) {
        if (item === null || item === undefined) {
          sawNull = true;
          continue;
        }
        if (compareNonNullValues(left, item) === 0) {
          return predNot ? false : true;
        }
      }
      if (sawNull) return null;
      return predNot ? true : false;
    }

    if (this.matchWord('BETWEEN')) {
      const low = this.parseConcat();
      this.matchWord('AND');
      const high = this.parseConcat();
      if (left === null || low === null || high === null) return null;
      const inRange = compareNonNullValues(left, low) >= 0 && compareNonNullValues(left, high) <= 0;
      return predNot ? !inRange : inRange;
    }

    if (this.matchWord('LIKE')) {
      const pattern = this.parseConcat();
      let esc: string | undefined;
      if (this.matchWord('ESCAPE')) {
        const escVal = this.parseConcat();
        if (escVal !== null && escVal !== undefined) esc = String(escVal)[0];
      }
      if (left === null || pattern === null) return null;
      const matched = sqlLikeMatch(String(left), String(pattern), esc);
      return predNot ? !matched : matched;
    }

    if (this.matchWord('CONTAINING')) {
      const sub = this.parseConcat();
      if (left === null || sub === null) return null;
      const matched = String(left).toUpperCase().includes(String(sub).toUpperCase());
      return predNot ? !matched : matched;
    }

    if (this.matchWord('STARTING')) {
      this.matchWord('WITH');
      const prefix = this.parseConcat();
      if (left === null || prefix === null) return null;
      const matched = String(left).startsWith(String(prefix));
      return predNot ? !matched : matched;
    }

    if (this.matchWord('SIMILAR')) {
      this.matchWord('TO');
      this.parseConcat();
      return this.failOrNull('SIMILAR TO requer execução no Firebird.');
    }

    const t = this.peek();
    if (t.kind === 'OP' && ['=', '<>', '!=', '<', '>', '<=', '>='].includes(t.value)) {
      const op = this.consume().value;
      const right = this.parseConcat();
      if (left === null || left === undefined || right === null || right === undefined) {
        return null;
      }
      const cmp = compareNonNullValues(left, right);
      switch (op) {
        case '=':
          return cmp === 0;
        case '<>':
        case '!=':
          return cmp !== 0;
        case '<':
          return cmp < 0;
        case '>':
          return cmp > 0;
        case '<=':
          return cmp <= 0;
        case '>=':
          return cmp >= 0;
      }
    }

    return left;
  }

  // 5. Concatenation || (Firebird: ANY NULL yields NULL)
  private parseConcat(): SqlValue {
    let left = this.parseAdditive();
    while (this.peek().kind === 'OP' && this.peek().value === '||') {
      this.consume();
      const right = this.parseAdditive();
      if (left === null || left === undefined || right === null || right === undefined) {
        left = null;
      } else {
        left = String(left) + String(right);
      }
    }
    return left;
  }

  // 6. Additive + / - (left-to-right, Firebird NULL propagation + Date arithmetic)
  private parseAdditive(): SqlValue {
    let left = this.parseMultiplicative();
    while (this.peek().kind === 'OP' && (this.peek().value === '+' || this.peek().value === '-')) {
      const op = this.consume().value;
      const right = this.parseMultiplicative();
      if (left === null || left === undefined || right === null || right === undefined) {
        left = null;
        continue;
      }
      // Date +/- integer days or Date - Date
      const lDateDays = parseDateToUtcDays(left);
      const rDateDays = parseDateToUtcDays(right);
      if (lDateDays !== null && rDateDays !== null && op === '-') {
        left = lDateDays - rDateDays;
        continue;
      }
      if (lDateDays !== null && typeof toNumericIfApplicable(right) === 'number') {
        const delta = Math.trunc(toNumericIfApplicable(right)!);
        left = utcDaysToIsoDate(op === '+' ? lDateDays + delta : lDateDays - delta);
        continue;
      }
      const ln = toNumericIfApplicable(left);
      const rn = toNumericIfApplicable(right);
      if (ln === null || rn === null) {
        left = this.failOrNull(`Operação aritmética inválida (${left} ${op} ${right}).`);
        continue;
      }
      left = cleanFloatNoise(op === '+' ? ln + rn : ln - rn);
    }
    return left;
  }

  // 7. Multiplicative * / (left-to-right, Firebird NULL propagation)
  private parseMultiplicative(): SqlValue {
    let left = this.parseUnary();
    while (this.peek().kind === 'OP' && (this.peek().value === '*' || this.peek().value === '/')) {
      const op = this.consume().value;
      const right = this.parseUnary();
      if (left === null || left === undefined || right === null || right === undefined) {
        left = null;
        continue;
      }
      const ln = toNumericIfApplicable(left);
      const rn = toNumericIfApplicable(right);
      if (ln === null || rn === null) {
        left = this.failOrNull(`Operação aritmética inválida (${left} ${op} ${right}).`);
        continue;
      }
      if (op === '*') {
        left = cleanFloatNoise(ln * rn);
      } else {
        if (rn === 0) {
          if (this.strict) throw new UnsupportedLocalEvalError('Divisão por zero.');
          left = 0;
        } else {
          left = cleanFloatNoise(ln / rn);
        }
      }
    }
    return left;
  }

  // 8. Unary + / -
  private parseUnary(): SqlValue {
    const t = this.peek();
    if (t.kind === 'OP' && t.value === '+') {
      this.consume();
      const val = this.parseUnary();
      if (val === null || val === undefined) return null;
      const n = toNumericIfApplicable(val);
      return n !== null ? n : val;
    }
    if (t.kind === 'OP' && t.value === '-') {
      this.consume();
      const val = this.parseUnary();
      if (val === null || val === undefined) return null;
      const n = toNumericIfApplicable(val);
      if (n === null) return this.failOrNull(`Operador unário "-" inválido para "${val}".`);
      return cleanFloatNoise(-n);
    }
    return this.parsePrimary();
  }

  // 9. Primary expressions
  private parsePrimary(): SqlValue {
    const t = this.peek();

    if (t.kind === 'NUMBER') {
      this.consume();
      return Number(t.value);
    }

    if (t.kind === 'STRING') {
      this.consume();
      return t.value;
    }

    if (t.kind === 'LPAREN') {
      this.consume(); // (
      if (this.isWord('SELECT') || this.isWord('WITH')) {
        return this.failOrNull('Subquery escalar requer execução no Firebird.');
      }
      const val = this.parseOr();
      if (this.peek().kind === 'RPAREN') this.consume();
      return val;
    }

    // :VARNAME
    if (t.kind === 'COLON') {
      this.consume();
      if (this.peek().kind === 'WORD') {
        let name = this.consume().value;
        while (this.peek().kind === 'DOT' && this.peek(1).kind === 'WORD') {
          this.consume();
          name += '.' + this.consume().value;
        }
        return lookupRowValue(this.row, name);
      }
      return null;
    }

    if (t.kind === 'WORD') {
      const upper = t.upper;

      // Typed temporal literals: DATE 'YYYY-MM-DD', TIME 'HH:MM:SS', TIMESTAMP '...'
      if ((upper === 'DATE' || upper === 'TIME' || upper === 'TIMESTAMP') && this.peek(1).kind === 'STRING') {
        this.consume();
        const lit = this.consume().value;
        return formatTemporalValue(lit, upper);
      }

      if (upper === 'NULL') {
        this.consume();
        return null;
      }
      if (upper === 'TRUE') {
        this.consume();
        return true;
      }
      if (upper === 'FALSE') {
        this.consume();
        return false;
      }
      if (upper === 'UNKNOWN') {
        this.consume();
        return null;
      }
      if (upper === 'CURRENT_DATE' || upper === 'TODAY') {
        this.consume();
        return getLocalFirebirdDate(0);
      }
      if (upper === 'YESTERDAY') {
        this.consume();
        return getLocalFirebirdDate(-1);
      }
      if (upper === 'TOMORROW') {
        this.consume();
        return getLocalFirebirdDate(1);
      }
      if (upper === 'CURRENT_TIME' || upper === 'LOCALTIME') {
        this.consume();
        return getLocalFirebirdTime();
      }
      if (upper === 'CURRENT_TIMESTAMP' || upper === 'LOCALTIMESTAMP' || upper === 'NOW') {
        this.consume();
        return getLocalFirebirdTimestamp();
      }
      if (upper === 'CASE') {
        return this.parseCaseExpr();
      }
      if (upper === 'EXISTS') {
        return this.failOrNull('EXISTS(...) requer execução no Firebird.');
      }
      if (upper === 'NEXT' && this.isWord('VALUE', 1) && this.isWord('FOR', 2)) {
        return this.failOrNull('NEXT VALUE FOR requer execução no Firebird.');
      }

      // Function call: WORD(...)
      if (this.peek(1).kind === 'LPAREN') {
        return this.parseFunctionCall();
      }

      // Identifier (possibly qualified: TABLE.COL or NEW.COL)
      let name = this.consume().value;
      while (this.peek().kind === 'DOT' && this.peek(1).kind === 'WORD') {
        this.consume();
        name += '.' + this.consume().value;
      }
      return lookupRowValue(this.row, name);
    }

    return this.failOrNull(`Expressão inesperada perto de "${t.value}".`);
  }

  private parseCaseExpr(): SqlValue {
    this.consume(); // CASE
    const hasSubject = !this.isWord('WHEN');
    const subject = hasSubject ? this.parseOr() : null;
    let matched = false;
    let result: SqlValue = null;

    while (this.matchWord('WHEN')) {
      const condOrVal = this.parseOr();
      this.matchWord('THEN');
      const thenVal = this.parseOr();
      if (!matched) {
        if (hasSubject) {
          if (subject !== null && condOrVal !== null && compareNonNullValues(subject, condOrVal) === 0) {
            matched = true;
            result = thenVal;
          }
        } else if (this.toTriBool(condOrVal) === true) {
          matched = true;
          result = thenVal;
        }
      }
    }

    if (this.matchWord('ELSE')) {
      const elseVal = this.parseOr();
      if (!matched) result = elseVal;
    }
    this.matchWord('END');
    return result;
  }

  private parseFunctionCall(): SqlValue {
    const fnName = this.consume().upper;
    this.consume(); // (

    // CAST(expr AS type[(p[,s])])
    if (fnName === 'CAST') {
      const inner = this.parseOr();
      this.matchWord('AS');
      let typeStr = '';
      let typeParen = 0;
      while (this.peek().kind !== 'EOF') {
        const cur = this.peek();
        if (cur.kind === 'RPAREN' && typeParen === 0) break;
        if (cur.kind === 'LPAREN') typeParen++;
        else if (cur.kind === 'RPAREN') typeParen--;
        typeStr += (typeStr && cur.kind !== 'LPAREN' && cur.kind !== 'RPAREN' && cur.kind !== 'COMMA' ? ' ' : '') + cur.value;
        this.consume();
      }
      if (this.peek().kind === 'RPAREN') this.consume();
      if (inner === null || inner === undefined) return null;
      const upType = typeStr.trim().toUpperCase();
      if (/^(?:VAR)?CHAR\b|CSTRING|BLOB/i.test(upType)) {
        return String(inner);
      }
      return coerceValueToFirebirdType(inner, upType);
    }

    // EXTRACT(part FROM expr)
    if (fnName === 'EXTRACT') {
      const part = this.consume().upper;
      this.matchWord('FROM');
      const val = this.parseOr();
      if (this.peek().kind === 'RPAREN') this.consume();
      if (val === null || val === undefined) return null;
      const iso = formatTemporalValue(val, 'TIMESTAMP');
      const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}):(\d{2}))?/);
      if (!m) return this.failOrNull(`EXTRACT(${part}) falhou para "${val}".`);
      const y = Number(m[1]);
      const mo = Number(m[2]);
      const d = Number(m[3]);
      const hh = Number(m[4] || 0);
      const mm = Number(m[5] || 0);
      const ss = Number(m[6] || 0);
      switch (part) {
        case 'YEAR': return y;
        case 'MONTH': return mo;
        case 'DAY': return d;
        case 'HOUR': return hh;
        case 'MINUTE': return mm;
        case 'SECOND': return ss;
        case 'WEEKDAY': return new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
        default: return this.failOrNull(`EXTRACT(${part}) requer execução no Firebird.`);
      }
    }

    // SUBSTRING(str FROM start [FOR len])
    if (fnName === 'SUBSTRING') {
      const strVal = this.parseOr();
      if (this.matchWord('FROM')) {
        const startVal = this.parseOr();
        let lenVal: SqlValue = null;
        let hasLen = false;
        if (this.matchWord('FOR')) {
          hasLen = true;
          lenVal = this.parseOr();
        }
        if (this.peek().kind === 'RPAREN') this.consume();
        if (strVal === null || startVal === null || (hasLen && lenVal === null)) return null;
        const s = String(strVal);
        const startIdx = Math.max(0, Math.trunc(Number(startVal)) - 1);
        if (!hasLen) return s.slice(startIdx);
        const len = Math.max(0, Math.trunc(Number(lenVal)));
        return s.slice(startIdx, startIdx + len);
      }
      // Fallback comma form if used
      const extraArgs: SqlValue[] = [strVal];
      while (this.peek().kind === 'COMMA') {
        this.consume();
        extraArgs.push(this.parseOr());
      }
      if (this.peek().kind === 'RPAREN') this.consume();
      if (extraArgs[0] === null || extraArgs[1] === null) return null;
      const s = String(extraArgs[0]);
      const startIdx = Math.max(0, Math.trunc(Number(extraArgs[1])) - 1);
      return extraArgs[2] !== undefined && extraArgs[2] !== null
        ? s.slice(startIdx, startIdx + Math.max(0, Math.trunc(Number(extraArgs[2]))))
        : s.slice(startIdx);
    }

    // TRIM([LEADING|TRAILING|BOTH] [chars] FROM expr) or TRIM(expr)
    if (fnName === 'TRIM') {
      let mode: 'BOTH' | 'LEADING' | 'TRAILING' = 'BOTH';
      let hasSpec = false;
      if (this.isWord('LEADING') || this.isWord('TRAILING') || this.isWord('BOTH')) {
        mode = this.consume().upper as 'BOTH' | 'LEADING' | 'TRAILING';
        hasSpec = true;
      }
      let trimChar = ' ';
      let target: SqlValue;
      if (this.matchWord('FROM')) {
        target = this.parseOr();
      } else {
        const first = this.parseOr();
        if (this.matchWord('FROM')) {
          trimChar = first === null ? '' : String(first);
          target = this.parseOr();
        } else if (hasSpec) {
          target = first;
        } else {
          target = first;
        }
      }
      if (this.peek().kind === 'RPAREN') this.consume();
      if (target === null || target === undefined) return null;
      const str = String(target);
      if (trimChar === ' ') {
        if (mode === 'LEADING') return str.replace(/^\s+/, '');
        if (mode === 'TRAILING') return str.replace(/\s+$/, '');
        return str.trim();
      }
      if (!trimChar) return str;
      const esc = trimChar.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (mode === 'LEADING') return str.replace(new RegExp(`^(?:${esc})+`), '');
      if (mode === 'TRAILING') return str.replace(new RegExp(`(?:${esc})+$`), '');
      return str.replace(new RegExp(`^(?:${esc})+|(?:${esc})+$`, 'g'), '');
    }

    // POSITION(sub IN str) or POSITION(sub, str [, start])
    if (fnName === 'POSITION') {
      const sub = this.parseOr();
      let str: SqlValue = null;
      let startPos = 1;
      if (this.matchWord('IN')) {
        str = this.parseOr();
      } else {
        if (this.peek().kind === 'COMMA') {
          this.consume();
          str = this.parseOr();
        }
        if (this.peek().kind === 'COMMA') {
          this.consume();
          const sp = this.parseOr();
          if (sp !== null) startPos = Math.max(1, Math.trunc(Number(sp)));
        }
      }
      if (this.peek().kind === 'RPAREN') this.consume();
      if (sub === null || str === null) return null;
      const idx = String(str).indexOf(String(sub), startPos - 1);
      return idx >= 0 ? idx + 1 : 0;
    }

    // DATEADD(amount part TO date) or DATEADD(part, amount, date)
    if (fnName === 'DATEADD') {
      let part = '';
      let amountVal: SqlValue;
      let dateVal: SqlValue;
      const firstIsPart =
        this.peek().kind === 'WORD' &&
        ['YEAR', 'MONTH', 'DAY', 'WEEK', 'HOUR', 'MINUTE', 'SECOND', 'MILLISECOND'].includes(this.peek().upper) &&
        this.peek(1).kind === 'COMMA';
      if (firstIsPart) {
        part = this.consume().upper;
        this.consume(); // ,
        amountVal = this.parseOr();
        if (this.peek().kind === 'COMMA') this.consume();
        dateVal = this.parseOr();
      } else {
        amountVal = this.parseOr();
        part = this.consume().upper;
        this.matchWord('TO');
        dateVal = this.parseOr();
      }
      if (this.peek().kind === 'RPAREN') this.consume();
      if (amountVal === null || dateVal === null) return null;
      const res = addDatePart(part, Number(amountVal), dateVal);
      if (res === null) return this.failOrNull(`DATEADD(${part}) requer execução no Firebird.`);
      return res;
    }

    // DATEDIFF(part FROM d1 TO d2) or DATEDIFF(part, d1, d2)
    if (fnName === 'DATEDIFF') {
      const part = this.consume().upper;
      let d1: SqlValue;
      let d2: SqlValue;
      if (this.matchWord('FROM')) {
        d1 = this.parseOr();
        this.matchWord('TO');
        d2 = this.parseOr();
      } else {
        if (this.peek().kind === 'COMMA') this.consume();
        d1 = this.parseOr();
        if (this.peek().kind === 'COMMA') this.consume();
        d2 = this.parseOr();
      }
      if (this.peek().kind === 'RPAREN') this.consume();
      if (d1 === null || d2 === null) return null;
      const res = diffDatePart(part, d1, d2);
      if (res === null) return this.failOrNull(`DATEDIFF(${part}) requer execução no Firebird.`);
      return res;
    }

    // Standard comma-separated argument functions
    const args: SqlValue[] = [];
    if (this.peek().kind !== 'RPAREN') {
      args.push(this.parseOr());
      while (this.peek().kind === 'COMMA') {
        this.consume();
        args.push(this.parseOr());
      }
    }
    if (this.peek().kind === 'RPAREN') this.consume();

    switch (fnName) {
      case 'COALESCE':
        return args.find((a) => a !== null && a !== undefined) ?? null;
      case 'IIF': {
        const cond = this.toTriBool(args[0] ?? null);
        return cond === true ? (args[1] ?? null) : (args[2] ?? null);
      }
      case 'NULLIF': {
        const a = args[0] ?? null;
        const b = args[1] ?? null;
        if (a === null) return null;
        if (b !== null && compareNonNullValues(a, b) === 0) return null;
        return a;
      }
      case 'DECODE': {
        if (args.length < 3) return null;
        const target = args[0];
        const hasDefault = args.length % 2 === 0;
        const pairEnd = hasDefault ? args.length - 1 : args.length;
        for (let i = 1; i < pairEnd; i += 2) {
          const search = args[i];
          const res = args[i + 1];
          const eq =
            (target === null && search === null) ||
            (target !== null && search !== null && compareNonNullValues(target, search) === 0);
          if (eq) return res ?? null;
        }
        return hasDefault ? (args[args.length - 1] ?? null) : null;
      }
      case 'UPPER':
        return args[0] === null || args[0] === undefined ? null : String(args[0]).toUpperCase();
      case 'LOWER':
        return args[0] === null || args[0] === undefined ? null : String(args[0]).toLowerCase();
      case 'LTRIM':
        return args[0] === null || args[0] === undefined ? null : String(args[0]).replace(/^\s+/, '');
      case 'RTRIM':
        return args[0] === null || args[0] === undefined ? null : String(args[0]).replace(/\s+$/, '');
      case 'CHAR_LENGTH':
      case 'CHARACTER_LENGTH':
      case 'OCTET_LENGTH':
      case 'STRLEN':
        return args[0] === null || args[0] === undefined ? null : String(args[0]).length;
      case 'LEFT': {
        if (args[0] === null || args[1] === null) return null;
        return String(args[0]).slice(0, Math.max(0, Math.trunc(Number(args[1]))));
      }
      case 'RIGHT': {
        if (args[0] === null || args[1] === null) return null;
        const s = String(args[0]);
        const len = Math.max(0, Math.trunc(Number(args[1])));
        return len === 0 ? '' : s.slice(-len);
      }
      case 'LPAD': {
        if (args[0] === null || args[1] === null) return null;
        const s = String(args[0]);
        const len = Math.max(0, Math.trunc(Number(args[1])));
        const pad = args[2] !== undefined && args[2] !== null ? String(args[2]) : ' ';
        if (s.length >= len) return s.slice(0, len);
        return s.padStart(len, pad || ' ');
      }
      case 'RPAD': {
        if (args[0] === null || args[1] === null) return null;
        const s = String(args[0]);
        const len = Math.max(0, Math.trunc(Number(args[1])));
        const pad = args[2] !== undefined && args[2] !== null ? String(args[2]) : ' ';
        if (s.length >= len) return s.slice(0, len);
        return s.padEnd(len, pad || ' ');
      }
      case 'REPLACE': {
        if (args[0] === null || args[1] === null || args[2] === null) return null;
        const needle = String(args[1]);
        if (!needle) return String(args[0]);
        return String(args[0]).split(needle).join(String(args[2]));
      }
      case 'REVERSE':
        return args[0] === null || args[0] === undefined ? null : String(args[0]).split('').reverse().join('');
      case 'ROUND': {
        if (args[0] === null || args[0] === undefined) return null;
        const n = toNumericIfApplicable(args[0]);
        const dec = args[1] !== undefined && args[1] !== null ? Math.trunc(Number(args[1])) : 0;
        if (n === null) return null;
        if (dec < 0) {
          const factor = Math.pow(10, -dec);
          return roundFirebirdHalfAwayFromZero(n / factor, 0) * factor;
        }
        return roundFirebirdHalfAwayFromZero(n, dec);
      }
      case 'TRUNC': {
        if (args[0] === null || args[0] === undefined) return null;
        const n = toNumericIfApplicable(args[0]);
        const dec = args[1] !== undefined && args[1] !== null ? Math.trunc(Number(args[1])) : 0;
        if (n === null) return null;
        const factor = Math.pow(10, dec);
        return cleanFloatNoise(Math.trunc(cleanFloatNoise(n * factor)) / factor);
      }
      case 'ABS': {
        if (args[0] === null || args[0] === undefined) return null;
        const n = toNumericIfApplicable(args[0]);
        return n === null ? null : Math.abs(n);
      }
      case 'FLOOR': {
        if (args[0] === null || args[0] === undefined) return null;
        const n = toNumericIfApplicable(args[0]);
        return n === null ? null : Math.floor(n);
      }
      case 'CEIL':
      case 'CEILING': {
        if (args[0] === null || args[0] === undefined) return null;
        const n = toNumericIfApplicable(args[0]);
        return n === null ? null : Math.ceil(n);
      }
      case 'SIGN': {
        if (args[0] === null || args[0] === undefined) return null;
        const n = toNumericIfApplicable(args[0]);
        return n === null ? null : n > 0 ? 1 : n < 0 ? -1 : 0;
      }
      case 'MOD': {
        if (args[0] === null || args[1] === null) return null;
        const a = toNumericIfApplicable(args[0]);
        const b = toNumericIfApplicable(args[1]);
        if (a === null || b === null || b === 0) return null;
        return cleanFloatNoise(a % b);
      }
      case 'POWER': {
        if (args[0] === null || args[1] === null) return null;
        const a = toNumericIfApplicable(args[0]);
        const b = toNumericIfApplicable(args[1]);
        return a === null || b === null ? null : cleanFloatNoise(Math.pow(a, b));
      }
      case 'SQRT': {
        if (args[0] === null || args[0] === undefined) return null;
        const n = toNumericIfApplicable(args[0]);
        return n === null || n < 0 ? null : cleanFloatNoise(Math.sqrt(n));
      }
      case 'MAXVALUE': {
        if (args.some((a) => a === null || a === undefined)) return null;
        let best = args[0];
        for (let i = 1; i < args.length; i++) {
          if (compareNonNullValues(args[i], best) > 0) best = args[i];
        }
        return best;
      }
      case 'MINVALUE': {
        if (args.some((a) => a === null || a === undefined)) return null;
        let best = args[0];
        for (let i = 1; i < args.length; i++) {
          if (compareNonNullValues(args[i], best) < 0) best = args[i];
        }
        return best;
      }
      default:
        return this.failOrNull(`Função "${fnName}" requer execução no Firebird.`);
    }
  }
}

export function evaluateExpression(
  expr: string,
  row: RowRecord,
  options?: PsqlEvalOptions
): SqlValue {
  const trimmed = expr.trim();
  if (!trimmed) return null;
  const parser = new PsqlExprParser(trimmed, row, options);
  return parser.parseTopLevel();
}

export function evaluateCondition(
  condition: string,
  row: RowRecord,
  options?: PsqlEvalOptions
): boolean {
  const trimmed = condition.trim();
  if (!trimmed) return false;
  const parser = new PsqlExprParser(trimmed, row, options);
  const res = parser.parseTopLevel();
  return res === true;
}

/**
 * Minimal read-only SELECT evaluator over in-memory metadata snapshots for offline tests
 * and disconnected PSQL debugging (never mutates database state; replaces legacy sqlEngine.ts).
 */
export function evaluateOfflineSelect(db: FirebirdDatabase, rawSql: string): QueryResult {
  const clean = stripSqlComments(rawSql).trim().replace(/;\s*$/, '');
  const m = clean.match(
    /^SELECT\s+(?:FIRST\s+\d+\s+)?(?:SKIP\s+\d+\s+)?([\s\S]+?)\s+FROM\s+([A-Z0-9_$"]+)(?:\s+(?:AS\s+)?(?!(?:WHERE|ORDER|GROUP|ROWS)\b)([A-Z0-9_$]+))?(?:\s+WHERE\s+([\s\S]+?))?(?:\s+ORDER\s+BY\s+([\s\S]+?))?(?:\s+ROWS\s+\d+(?:\s+TO\s+\d+)?)?$/i
  );
  if (!m) {
    return {
      success: false,
      statementType: 'SELECT',
      columns: [],
      rows: [],
      rowsAffected: 0,
      message: 'Conecte-se a um banco Firebird real para executar consultas complexas.',
      error: 'Consulta offline não suportada sem conexão Firebird ativa.',
      durationMs: 0,
      prepareMs: 0,
      perfStats: [],
    };
  }

  const [, selectList, rawTable, , whereClause, orderByClause] = m;
  const tableName = rawTable.replace(/^"|"$/g, '').toUpperCase();

  let sourceRows: RowRecord[] = [];
  if (tableName === 'RDB$DATABASE') {
    sourceRows = [{ RDB$RELATION_ID: 1 }];
  } else if (tableName === 'RDB$INDICES') {
    sourceRows = db.tables.flatMap((t) =>
      t.indices.map((idx) => ({ RDB$INDEX_NAME: idx.name, RDB$RELATION_NAME: t.name }))
    );
  } else {
    const tbl = db.tables.find((t) => t.name.toUpperCase() === tableName);
    if (!tbl) {
      return {
        success: false,
        statementType: 'SELECT',
        columns: [],
        rows: [],
        rowsAffected: 0,
        message: `Tabela ${tableName} não encontrada nos metadados locais.`,
        error: `Tabela ${tableName} não encontrada.`,
        durationMs: 0,
        prepareMs: 0,
        perfStats: [],
      };
    }
    sourceRows = tbl.rows;
  }

  const filtered = whereClause
    ? sourceRows.filter((r) => evaluateCondition(whereClause, r))
    : [...sourceRows];

  const projections = splitTopLevel(selectList, ',');
  const hasAgg = projections.some((p) => /\b(COUNT|SUM|MIN|MAX|AVG)\s*\(/i.test(p));

  let outRows: RowRecord[] = [];
  if (hasAgg) {
    const aggRow: RowRecord = {};
    projections.forEach((proj, idx) => {
      const aliasMatch = proj.match(/^([\s\S]+?)\s+AS\s+([A-Z0-9_$"]+)$/i);
      const expr = (aliasMatch ? aliasMatch[1] : proj).trim();
      const key = (aliasMatch ? aliasMatch[2].replace(/^"|"$/g, '') : `COL_${idx}`).toUpperCase();
      aggRow[key] = evaluateAggregateExpr(expr, filtered);
    });
    outRows = [aggRow];
  } else {
    if (orderByClause) {
      const [rawCol, dir] = orderByClause.trim().split(/\s+/);
      const desc = /^DESC$/i.test(dir || '');
      filtered.sort((a, b) => {
        const av = evaluateExpression(rawCol, a);
        const bv = evaluateExpression(rawCol, b);
        if (av === bv) return 0;
        if (av === null) return 1;
        if (bv === null) return -1;
        return (av < bv ? -1 : 1) * (desc ? -1 : 1);
      });
    }
    outRows = filtered.map((row) => {
      if (projections.length === 1 && projections[0].trim() === '*') return { ...row };
      const out: RowRecord = {};
      projections.forEach((proj, idx) => {
        const aliasMatch = proj.match(/^([\s\S]+?)\s+AS\s+([A-Z0-9_$"]+)$/i);
        const expr = (aliasMatch ? aliasMatch[1] : proj).trim();
        const key = aliasMatch
          ? aliasMatch[2].replace(/^"|"$/g, '').toUpperCase()
          : expr.includes('.')
            ? expr.split('.').pop()!.replace(/^"|"$/g, '').toUpperCase()
            : /^[A-Z0-9_$"]+$/i.test(expr)
              ? expr.replace(/^"|"$/g, '').toUpperCase()
              : `COL_${idx}`;
        out[key] = evaluateExpression(expr, row);
      });
      return out;
    });
  }

  const cols = outRows[0]
    ? Object.keys(outRows[0]).map((name) => ({ name, dataType: 'VARCHAR' }))
    : [];

  return {
    success: true,
    statementType: 'SELECT',
    columns: cols,
    rows: outRows,
    rowsAffected: outRows.length,
    message: `${outRows.length} registro(s)`,
    durationMs: 1,
    prepareMs: 0,
    perfStats: [],
  };
}

function evaluateAggregateExpr(expr: string, rows: RowRecord[]): SqlValue {
  const trimmed = expr.trim();
  const coalMatch = trimmed.match(/^COALESCE\s*\(([\s\S]+)\)$/i);
  if (coalMatch) {
    const args = splitTopLevel(coalMatch[1], ',');
    for (const arg of args) {
      const v = evaluateAggregateExpr(arg, rows);
      if (v !== null && v !== undefined) return v;
    }
    return null;
  }
  const aggMatch = trimmed.match(/^(COUNT|SUM|MIN|MAX|AVG)\s*\(([\s\S]+)\)$/i);
  if (aggMatch) {
    const fn = aggMatch[1].toUpperCase();
    const inner = aggMatch[2].trim();
    if (fn === 'COUNT') {
      if (inner === '*') return rows.length;
      return rows.filter((r) => evaluateExpression(inner, r) !== null).length;
    }
    const vals = rows
      .map((r) => evaluateExpression(inner, r))
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    if (vals.length === 0) return null;
    if (fn === 'SUM') return cleanFloatNoise(vals.reduce((a, b) => a + b, 0));
    if (fn === 'AVG') return cleanFloatNoise(vals.reduce((a, b) => a + b, 0) / vals.length);
    if (fn === 'MIN') return Math.min(...vals);
    if (fn === 'MAX') return Math.max(...vals);
  }
  return evaluateExpression(trimmed, rows[0] || {});
}

function splitTopLevel(input: string, sep: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let inSingle = false;
  let start = 0;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inSingle) {
      if (ch === "'" && input[i + 1] === "'") {
        i++;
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
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (depth === 0 && input.startsWith(sep, i)) {
      if (sep === '-' && i === start) continue;
      parts.push(input.slice(start, i).trim());
      i += sep.length - 1;
      start = i + 1;
    }
  }
  parts.push(input.slice(start).trim());
  return parts.filter((p) => p.length > 0);
}
