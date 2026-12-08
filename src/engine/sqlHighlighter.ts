export type SqlTokenType =
  | 'comment'
  | 'string'
  | 'quotedIdent'
  | 'number'
  | 'parameter'
  | 'keyword'
  | 'datatype'
  | 'builtin'
  | 'systemObject'
  | 'operator'
  | 'identifier'
  | 'whitespace';

export interface SqlToken {
  type: SqlTokenType;
  value: string;
}

const SQL_KEYWORDS = new Set<string>([
  // Core SQL / DML / Query clauses
  'SELECT', 'FROM', 'WHERE', 'JOIN', 'INNER', 'LEFT', 'RIGHT', 'FULL', 'OUTER', 'CROSS',
  'ON', 'USING', 'AS', 'AND', 'OR', 'NOT', 'IN', 'IS', 'NULL', 'TRUE', 'FALSE', 'UNKNOWN',
  'EXISTS', 'BETWEEN', 'LIKE', 'SIMILAR', 'CONTAINING', 'STARTING', 'WITH', 'DISTINCT',
  'ALL', 'ANY', 'SOME', 'UNION', 'ORDER', 'BY', 'GROUP', 'HAVING', 'ASC', 'DESC',
  'ASCENDING', 'DESCENDING', 'NULLS', 'FIRST', 'LAST', 'SKIP', 'ROWS', 'TO', 'FETCH',
  'NEXT', 'ONLY', 'OFFSET', 'INTO', 'VALUES', 'SET', 'INSERT', 'UPDATE', 'DELETE',
  'MERGE', 'MATCHING', 'MATCHED', 'RETURNING', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END',
  'RECURSIVE', 'WINDOW', 'OVER', 'PARTITION', 'RANGE', 'UNBOUNDED', 'PRECEDING',
  'FOLLOWING', 'CURRENT', 'ROW', 'PLAN', 'NATURAL', 'SORT', 'COLLATE', 'ESCAPE',
  // DDL / Metadata / Security / Transactions
  'CREATE', 'ALTER', 'DROP', 'RECREATE', 'REPLACE', 'TABLE', 'VIEW', 'PROCEDURE',
  'TRIGGER', 'FUNCTION', 'PACKAGE', 'BODY', 'INDEX', 'UNIQUE', 'CONSTRAINT', 'PRIMARY',
  'KEY', 'FOREIGN', 'REFERENCES', 'CHECK', 'DEFAULT', 'DOMAIN', 'GENERATOR', 'SEQUENCE',
  'EXCEPTION', 'ROLE', 'USER', 'GRANT', 'REVOKE', 'ADMIN', 'OPTION', 'PUBLIC',
  'COMMIT', 'ROLLBACK', 'SAVEPOINT', 'RELEASE', 'WORK', 'TRANSACTION', 'RETAIN',
  'READ', 'WRITE', 'COMMITTED', 'SNAPSHOT', 'ISOLATION', 'LEVEL', 'WAIT', 'NO',
  'ACTION', 'CASCADE', 'RESTRICT', 'ACTIVE', 'INACTIVE', 'BEFORE', 'AFTER', 'POSITION',
  'COMPUTED', 'GENERATED', 'ALWAYS', 'IDENTITY', 'RESTART', 'INCREMENT', 'START',
  'COMMENT', 'TERM', 'ADD', 'COLUMN', 'TYPE', 'OF', 'TEMPORARY', 'GLOBAL', 'PRESERVE',
  'EXTERNAL', 'FILE', 'ENTRY_POINT', 'MODULE_NAME', 'FREE_IT', 'RETURNS', 'DETERMINISTIC',
  // PSQL control flow & context variables
  'BEGIN', 'DECLARE', 'VARIABLE', 'CURSOR', 'OPEN', 'CLOSE', 'SUSPEND', 'EXIT', 'LEAVE',
  'BREAK', 'CONTINUE', 'FOR', 'DO', 'WHILE', 'IF', 'EXECUTE', 'STATEMENT', 'BLOCK',
  'DATA', 'SOURCE', 'AUTONOMOUS', 'POST_EVENT', 'IN', 'OUT', 'INOUT',
  'GDSCODE', 'SQLCODE', 'SQLSTATE', 'ROW_COUNT', 'INSERTING', 'UPDATING', 'DELETING',
  'CURRENT_USER', 'CURRENT_ROLE', 'CURRENT_DATE', 'CURRENT_TIME', 'CURRENT_TIMESTAMP',
  'CURRENT_TRANSACTION', 'CURRENT_CONNECTION', 'LOCALTIME', 'LOCALTIMESTAMP',
  'TODAY', 'NOW', 'YESTERDAY', 'TOMORROW', 'NEW', 'OLD', 'VALUE',
]);

const SQL_DATATYPES = new Set<string>([
  'INTEGER', 'INT', 'SMALLINT', 'BIGINT', 'INT128', 'NUMERIC', 'DECIMAL', 'DECFLOAT',
  'FLOAT', 'DOUBLE', 'PRECISION', 'REAL', 'CHAR', 'CHARACTER', 'VARYING', 'VARCHAR',
  'NCHAR', 'NVARCHAR', 'BLOB', 'SUB_TYPE', 'SEGMENT', 'SIZE', 'TEXT', 'BINARY',
  'VARBINARY', 'DATE', 'TIME', 'TIMESTAMP', 'BOOLEAN', 'CSTRING', 'QUAD', 'ZONE',
  'WITHOUT', 'TIMEZONE',
]);

const SQL_BUILTINS = new Set<string>([
  // Aggregates & Window
  'COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'LIST', 'ROW_NUMBER', 'RANK', 'DENSE_RANK',
  'FIRST_VALUE', 'LAST_VALUE', 'NTH_VALUE', 'LAG', 'LEAD', 'PERCENT_RANK', 'CUME_DIST',
  // Conditional & Conversion
  'COALESCE', 'IIF', 'DECODE', 'NULLIF', 'CAST', 'GEN_ID', 'NEXT', 'MINVALUE', 'MAXVALUE',
  // String functions
  'SUBSTRING', 'TRIM', 'UPPER', 'LOWER', 'CHAR_LENGTH', 'CHARACTER_LENGTH',
  'OCTET_LENGTH', 'BIT_LENGTH', 'OVERLAY', 'LPAD', 'RPAD', 'REVERSE', 'ASCII_VAL',
  'ASCII_CHAR', 'UNICODE_VAL', 'UNICODE_CHAR', 'BASE64_ENCODE', 'BASE64_DECODE',
  'HEX_ENCODE', 'HEX_DECODE', 'GEN_UUID', 'UUID_TO_CHAR', 'CHAR_TO_UUID', 'HASH',
  'CRYPT_HASH',
  // Date / Time
  'EXTRACT', 'DATEDIFF', 'DATEADD',
  // Math & Bitwise
  'ABS', 'ACOS', 'ACOSH', 'ASIN', 'ASINH', 'ATAN', 'ATAN2', 'ATANH', 'CEIL', 'CEILING',
  'COS', 'COSH', 'COT', 'EXP', 'FLOOR', 'LN', 'LOG', 'LOG10', 'MOD', 'PI', 'POWER',
  'RAND', 'ROUND', 'SIGN', 'SIN', 'SINH', 'SQRT', 'TAN', 'TANH', 'TRUNC',
  'BIN_AND', 'BIN_NOT', 'BIN_OR', 'BIN_SHL', 'BIN_SHR', 'BIN_XOR',
  // Firebird context functions
  'RDB$GET_CONTEXT', 'RDB$SET_CONTEXT', 'RDB$ROLE_IN_USE', 'RDB$RECORD_VERSION',
  'RDB$DB_KEY',
]);

const TOKEN_CLASS_MAP: Record<SqlTokenType, string> = {
  comment: 'text-slate-400 dark:text-slate-500 italic',
  string: 'text-emerald-700 dark:text-emerald-400',
  quotedIdent: 'text-amber-800 dark:text-amber-300',
  number: 'text-orange-600 dark:text-orange-400',
  parameter: 'text-rose-600 dark:text-rose-400 font-medium',
  keyword: 'text-blue-700 dark:text-sky-400 font-semibold',
  datatype: 'text-teal-700 dark:text-teal-300 font-medium',
  builtin: 'text-violet-700 dark:text-violet-400 font-medium',
  systemObject: 'text-indigo-700 dark:text-indigo-300',
  operator: 'text-slate-500 dark:text-slate-400',
  identifier: 'text-slate-900 dark:text-slate-100',
  whitespace: '',
};

export function getSqlTokenClass(type: SqlTokenType): string {
  return TOKEN_CLASS_MAP[type];
}

function isIdentStart(ch: string): boolean {
  return /[A-Za-z_$]/.test(ch);
}

function isIdentPart(ch: string): boolean {
  return /[A-Za-z0-9_$]/.test(ch);
}

function isDigit(ch: string): boolean {
  return ch >= '0' && ch <= '9';
}

function pushTokenAcrossLines(lines: SqlToken[][], type: SqlTokenType, text: string): void {
  const parts = text.split('\n');
  for (let p = 0; p < parts.length; p++) {
    if (p > 0) lines.push([]);
    if (parts[p].length > 0) {
      lines[lines.length - 1].push({ type, value: parts[p] });
    }
  }
}

/**
 * Tokenizes Firebird SQL / PSQL text into per-line token arrays while preserving
 * multi-line block comments (/* ... *\/) and multi-line single-quoted strings.
 */
export function tokenizeSqlByLine(source: string): SqlToken[][] {
  const lines: SqlToken[][] = [[]];
  const len = source.length;
  let i = 0;

  while (i < len) {
    const ch = source[i];
    const next = i + 1 < len ? source[i + 1] : '';

    // Newline (handle \r\n and \n)
    if (ch === '\r') {
      if (next === '\n') i += 2;
      else i += 1;
      lines.push([]);
      continue;
    }
    if (ch === '\n') {
      i += 1;
      lines.push([]);
      continue;
    }

    // Horizontal whitespace
    if (ch === ' ' || ch === '\t') {
      const start = i;
      while (i < len && (source[i] === ' ' || source[i] === '\t')) i++;
      lines[lines.length - 1].push({ type: 'whitespace', value: source.slice(start, i) });
      continue;
    }

    // Single-line comment: -- ...
    if (ch === '-' && next === '-') {
      const start = i;
      i += 2;
      while (i < len && source[i] !== '\n' && source[i] !== '\r') i++;
      lines[lines.length - 1].push({ type: 'comment', value: source.slice(start, i) });
      continue;
    }

    // Multi-line block comment: /* ... */
    if (ch === '/' && next === '*') {
      const start = i;
      i += 2;
      while (i < len) {
        if (source[i] === '*' && i + 1 < len && source[i + 1] === '/') {
          i += 2;
          break;
        }
        i++;
      }
      pushTokenAcrossLines(lines, 'comment', source.slice(start, i).replace(/\r\n?/g, '\n'));
      continue;
    }

    // Single-quoted string literal: '...' (with '' escape)
    if (ch === "'") {
      const start = i;
      i += 1;
      while (i < len) {
        if (source[i] === "'") {
          if (i + 1 < len && source[i + 1] === "'") {
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i++;
      }
      pushTokenAcrossLines(lines, 'string', source.slice(start, i).replace(/\r\n?/g, '\n'));
      continue;
    }

    // Double-quoted Dialect 3 identifier: "..." (with "" escape)
    if (ch === '"') {
      const start = i;
      i += 1;
      while (i < len) {
        if (source[i] === '"') {
          if (i + 1 < len && source[i + 1] === '"') {
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i++;
      }
      pushTokenAcrossLines(lines, 'quotedIdent', source.slice(start, i).replace(/\r\n?/g, '\n'));
      continue;
    }

    // PSQL bind parameter / variable reference: :VAR_NAME
    if (ch === ':' && next && isIdentStart(next)) {
      const start = i;
      i += 2;
      while (i < len && isIdentPart(source[i])) i++;
      lines[lines.length - 1].push({ type: 'parameter', value: source.slice(start, i) });
      continue;
    }

    // Positional parameter ?
    if (ch === '?') {
      lines[lines.length - 1].push({ type: 'parameter', value: '?' });
      i += 1;
      continue;
    }

    // Numeric literal (int, float, scientific, hex 0x...)
    if (isDigit(ch) || (ch === '.' && next && isDigit(next))) {
      const start = i;
      if (ch === '0' && (next === 'x' || next === 'X')) {
        i += 2;
        while (i < len && /[0-9A-Fa-f]/.test(source[i])) i++;
      } else {
        while (i < len && isDigit(source[i])) i++;
        if (i < len && source[i] === '.' && i + 1 < len && isDigit(source[i + 1])) {
          i++;
          while (i < len && isDigit(source[i])) i++;
        }
        if (i < len && (source[i] === 'e' || source[i] === 'E')) {
          const expStart = i;
          i++;
          if (i < len && (source[i] === '+' || source[i] === '-')) i++;
          if (i < len && isDigit(source[i])) {
            while (i < len && isDigit(source[i])) i++;
          } else {
            i = expStart;
          }
        }
      }
      lines[lines.length - 1].push({ type: 'number', value: source.slice(start, i) });
      continue;
    }

    // Identifiers, keywords, data types, builtins, Firebird system objects
    if (isIdentStart(ch)) {
      const start = i;
      i += 1;
      while (i < len && isIdentPart(source[i])) i++;
      const word = source.slice(start, i);
      const upper = word.toUpperCase();

      // Peek ahead for '(' to disambiguate functions like LEFT(...), RIGHT(...), REPLACE(...), POSITION(...)
      let look = i;
      while (look < len && (source[look] === ' ' || source[look] === '\t')) look++;
      const followedByParen = look < len && source[look] === '(';

      let type: SqlTokenType = 'identifier';
      if (upper.startsWith('RDB$') || upper.startsWith('MON$') || upper.startsWith('SEC$')) {
        type = SQL_BUILTINS.has(upper) ? 'builtin' : 'systemObject';
      } else if (followedByParen && (SQL_BUILTINS.has(upper) || upper === 'LEFT' || upper === 'RIGHT' || upper === 'REPLACE' || upper === 'POSITION' || upper === 'TRIM')) {
        type = 'builtin';
      } else if (SQL_KEYWORDS.has(upper)) {
        type = 'keyword';
      } else if (SQL_DATATYPES.has(upper)) {
        type = 'datatype';
      } else if (SQL_BUILTINS.has(upper)) {
        type = 'builtin';
      }

      lines[lines.length - 1].push({ type, value: word });
      continue;
    }

    // Multi-char operators: <>, !=, <=, >=, ||, :=, ::
    if (
      (ch === '<' && (next === '>' || next === '=')) ||
      (ch === '>' && next === '=') ||
      (ch === '!' && next === '=') ||
      (ch === '|' && next === '|') ||
      (ch === ':' && (next === '=' || next === ':'))
    ) {
      lines[lines.length - 1].push({ type: 'operator', value: ch + next });
      i += 2;
      continue;
    }

    // Single-char operators & punctuation
    lines[lines.length - 1].push({ type: 'operator', value: ch });
    i += 1;
  }

  return lines;
}
