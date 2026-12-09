import { FirebirdDatabase } from './types';
import { splitSqlStatementsWithRanges } from './sqlStatementSplitter';

export type CompletionKind =
  | 'COLUMN'
  | 'TABLE'
  | 'VIEW'
  | 'PROCEDURE'
  | 'FUNCTION'
  | 'GENERATOR'
  | 'DOMAIN'
  | 'EXCEPTION'
  | 'VARIABLE'
  | 'KEYWORD';

export interface SqlCompletionItem {
  label: string;
  insertText: string;
  kind: CompletionKind;
  detail?: string;
  isPrimaryKey?: boolean;
  score: number;
}

export interface SqlCompletionResult {
  items: SqlCompletionItem[];
  replaceStart: number;
  replaceEnd: number;
  prefix: string;
  qualifier?: string;
  context: 'QUALIFIED' | 'TABLE' | 'PROCEDURE' | 'COLUMN' | 'GENERAL';
}

export interface SqlCompletionOptions {
  manual?: boolean;
  /** Optional extra variables/parameters (e.g. from PSQL procedure/trigger editor) */
  extraVariables?: { name: string; dataType?: string; kind?: string }[];
  /** Optional table name for NEW./OLD. resolution inside Trigger editor */
  triggerTableName?: string;
}

const CLAUSE_STOP_WORDS = new Set([
  'WHERE',
  'ON',
  'SET',
  'JOIN',
  'INNER',
  'LEFT',
  'RIGHT',
  'FULL',
  'CROSS',
  'OUTER',
  'ORDER',
  'GROUP',
  'HAVING',
  'UNION',
  'PLAN',
  'ROWS',
  'INTO',
  'VALUES',
  'SELECT',
  'FROM',
  'AND',
  'OR',
  'AS',
  'WITH',
  'RETURNING',
  'FOR',
  'FETCH',
  'USING',
  'OFFSET',
  'LIMIT',
  'WHEN',
  'THEN',
  'ELSE',
  'END',
  'BEGIN',
  'DO',
]);

const FIREBIRD_KEYWORDS = [
  'SELECT',
  'SELECT FIRST',
  'FROM',
  'WHERE',
  'AND',
  'OR',
  'NOT',
  'IN',
  'IS NULL',
  'IS NOT NULL',
  'EXISTS',
  'NOT EXISTS',
  'BETWEEN',
  'LIKE',
  'CONTAINING',
  'STARTING WITH',
  'SIMILAR TO',
  'ORDER BY',
  'GROUP BY',
  'HAVING',
  'DISTINCT',
  'INNER JOIN',
  'LEFT JOIN',
  'RIGHT JOIN',
  'FULL JOIN',
  'CROSS JOIN',
  'UNION',
  'UNION ALL',
  'ROWS',
  'FIRST',
  'SKIP',
  'INSERT INTO',
  'VALUES',
  'UPDATE',
  'SET',
  'DELETE FROM',
  'UPDATE OR INSERT INTO',
  'MERGE INTO',
  'RETURNING',
  'EXECUTE PROCEDURE',
  'EXECUTE BLOCK',
  'CASE',
  'WHEN',
  'THEN',
  'ELSE',
  'END',
  'AS',
  'ASC',
  'DESC',
  'NULLS FIRST',
  'NULLS LAST',
  'CREATE TABLE',
  'ALTER TABLE',
  'DROP TABLE',
  'CREATE OR ALTER PROCEDURE',
  'CREATE OR ALTER TRIGGER',
  'CREATE OR ALTER VIEW',
  'COMMIT',
  'ROLLBACK',
  'DECLARE VARIABLE',
  'BEGIN',
  'SUSPEND',
  'EXIT',
  'WHILE',
  'FOR SELECT',
  'IN AUTONOMOUS TRANSACTION DO',
  'WHEN ANY DO',
  'EXCEPTION',
  'POST_EVENT',
];

const FIREBIRD_BUILTINS: { name: string; detail: string }[] = [
  { name: 'COALESCE', detail: 'COALESCE(v1, v2, ...)' },
  { name: 'IIF', detail: 'IIF(cond, true_val, false_val)' },
  { name: 'NULLIF', detail: 'NULLIF(v1, v2)' },
  { name: 'DECODE', detail: 'DECODE(expr, search, result, ...)' },
  { name: 'CAST', detail: 'CAST(expr AS type)' },
  { name: 'COUNT', detail: 'COUNT(* | expr)' },
  { name: 'SUM', detail: 'SUM(expr)' },
  { name: 'AVG', detail: 'AVG(expr)' },
  { name: 'MIN', detail: 'MIN(expr)' },
  { name: 'MAX', detail: 'MAX(expr)' },
  { name: 'LIST', detail: 'LIST(expr [, sep])' },
  { name: 'SUBSTRING', detail: 'SUBSTRING(str FROM pos FOR len)' },
  { name: 'TRIM', detail: 'TRIM(str)' },
  { name: 'UPPER', detail: 'UPPER(str)' },
  { name: 'LOWER', detail: 'LOWER(str)' },
  { name: 'CHAR_LENGTH', detail: 'CHAR_LENGTH(str)' },
  { name: 'POSITION', detail: 'POSITION(sub IN str)' },
  { name: 'REPLACE', detail: 'REPLACE(str, find, repl)' },
  { name: 'LEFT', detail: 'LEFT(str, len)' },
  { name: 'RIGHT', detail: 'RIGHT(str, len)' },
  { name: 'LPAD', detail: 'LPAD(str, len, pad)' },
  { name: 'RPAD', detail: 'RPAD(str, len, pad)' },
  { name: 'EXTRACT', detail: 'EXTRACT(YEAR|MONTH|DAY FROM dt)' },
  { name: 'DATEADD', detail: 'DATEADD(amount unit TO dt)' },
  { name: 'DATEDIFF', detail: 'DATEDIFF(unit FROM dt1 TO dt2)' },
  { name: 'GEN_ID', detail: 'GEN_ID(generator, step)' },
  { name: 'NEXT VALUE FOR', detail: 'NEXT VALUE FOR sequence' },
  { name: 'ROUND', detail: 'ROUND(num, scale)' },
  { name: 'TRUNC', detail: 'TRUNC(num, scale)' },
  { name: 'ABS', detail: 'ABS(num)' },
  { name: 'MOD', detail: 'MOD(a, b)' },
  { name: 'CURRENT_DATE', detail: 'DATE atual' },
  { name: 'CURRENT_TIME', detail: 'TIME atual' },
  { name: 'CURRENT_TIMESTAMP', detail: 'TIMESTAMP atual' },
  { name: 'CURRENT_USER', detail: 'Usuário conectado' },
  { name: 'CURRENT_TRANSACTION', detail: 'ID da transação atual' },
];

/**
 * Checks whether cursorPos falls inside a SQL single-quoted string or comment.
 */
export function isCursorInStringOrComment(sql: string, cursorPos: number): boolean {
  let inSingle = false;
  let inLineComment = false;
  let inBlockComment = false;
  const limit = Math.min(cursorPos, sql.length);

  for (let i = 0; i < limit; i++) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inSingle) {
      if (ch === "'") {
        if (next === "'") {
          i++;
        } else {
          inSingle = false;
        }
      }
      continue;
    }

    if (ch === "'") {
      inSingle = true;
    } else if (ch === '-' && next === '-') {
      inLineComment = true;
      i++;
    } else if (ch === '/' && next === '*') {
      inBlockComment = true;
      i++;
    }
  }

  return inSingle || inLineComment || inBlockComment;
}

function stripCommentsAndStrings(sql: string): string {
  let out = '';
  let inSingle = false;
  let inLineComment = false;
  let inBlockComment = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (inLineComment) {
      if (ch === '\n') {
        inLineComment = false;
        out += '\n';
      } else {
        out += ' ';
      }
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        out += '  ';
        i++;
      } else {
        out += ch === '\n' ? '\n' : ' ';
      }
      continue;
    }
    if (inSingle) {
      if (ch === "'") {
        if (next === "'") {
          out += '  ';
          i++;
        } else {
          inSingle = false;
          out += ' ';
        }
      } else {
        out += ch === '\n' ? '\n' : ' ';
      }
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      out += ' ';
    } else if (ch === '-' && next === '-') {
      inLineComment = true;
      out += '  ';
      i++;
    } else if (ch === '/' && next === '*') {
      inBlockComment = true;
      out += '  ';
      i++;
    } else {
      out += ch;
    }
  }
  return out;
}

export interface QueryAliasMap {
  /** UPPERCASE alias -> UPPERCASE table/view/procedure name */
  aliases: Map<string, string>;
  /** All referenced table/view/procedure names in UPPERCASE (order of appearance) */
  tables: string[];
}

function unquoteIdent(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    return trimmed.slice(1, -1).replace(/""/g, '"');
  }
  return trimmed;
}

/**
 * Extracts table/view/procedure references and aliases from a SQL statement.
 * Supports FROM/JOIN/UPDATE/INTO, optional AS, quoted identifiers, procedure args, and comma-joins.
 */
export function extractQueryAliases(statementSql: string): QueryAliasMap {
  const cleaned = stripCommentsAndStrings(statementSql);
  const aliases = new Map<string, string>();
  const tables: string[] = [];
  const seenTables = new Set<string>();

  const registerRef = (rawTable: string, rawAlias?: string) => {
    const tbl = unquoteIdent(rawTable).toUpperCase();
    if (!tbl || CLAUSE_STOP_WORDS.has(tbl)) return;
    if (!seenTables.has(tbl)) {
      seenTables.add(tbl);
      tables.push(tbl);
    }
    if (rawAlias) {
      const al = unquoteIdent(rawAlias).toUpperCase();
      if (al && !CLAUSE_STOP_WORDS.has(al)) {
        aliases.set(al, tbl);
      }
    }
  };

  // Match FROM / JOIN / UPDATE / INTO / DELETE FROM followed by table name, optional (args), optional [AS] alias
  const clauseRegex =
    /\b(?:FROM|JOIN|UPDATE|INTO)\s+((?:"[^"]+"|[A-Za-z_][A-Za-z0-9_$]*))(?:\s*\([^)]*\))?(?:\s+(?:AS\s+)?((?:"[^"]+"|[A-Za-z_][A-Za-z0-9_$]*)))?/gi;
  let match: RegExpExecArray | null;
  while ((match = clauseRegex.exec(cleaned)) !== null) {
    const tableName = match[1];
    const maybeAlias = match[2];
    registerRef(tableName, maybeAlias);

    // Handle comma-separated tables in FROM clause: FROM RECIBOS r, CLIENTES c
    if (/^FROM\b/i.test(match[0])) {
      let restIdx = clauseRegex.lastIndex;
      while (restIdx < cleaned.length) {
        const commaMatch = /^\s*,\s*((?:"[^"]+"|[A-Za-z_][A-Za-z0-9_$]*))(?:\s*\([^)]*\))?(?:\s+(?:AS\s+)?((?:"[^"]+"|[A-Za-z_][A-Za-z0-9_$]*)))?/i.exec(
          cleaned.slice(restIdx)
        );
        if (!commaMatch) break;
        registerRef(commaMatch[1], commaMatch[2]);
        restIdx += commaMatch[0].length;
      }
    }
  }

  return { aliases, tables };
}

function getActiveStatementText(sql: string, cursorPos: number): string {
  const statements = splitSqlStatementsWithRanges(sql);
  if (statements.length === 0) return sql;
  for (const stmt of statements) {
    if (cursorPos >= stmt.start && cursorPos <= stmt.terminatorEnd) {
      return stmt.sql;
    }
  }
  // If cursor is in whitespace right after a statement, pick the closest preceding statement
  for (let i = statements.length - 1; i >= 0; i--) {
    if (cursorPos >= statements[i].start) {
      return statements[i].sql;
    }
  }
  return statements[0].sql;
}

function scoreMatch(candidate: string, prefixUpper: string, baseBoost: number): number | null {
  const upper = candidate.toUpperCase();
  if (!prefixUpper) return baseBoost;
  if (upper === prefixUpper) return baseBoost + 90;
  if (upper.startsWith(prefixUpper)) return baseBoost + 65 - Math.min(20, upper.length - prefixUpper.length);
  const idx = upper.indexOf(prefixUpper);
  if (idx > 0) return baseBoost + 30 - Math.min(20, idx);
  return null;
}

function detectUnqualifiedContext(
  beforeTokenSql: string
): 'TABLE' | 'PROCEDURE' | 'COLUMN' | 'GENERAL' {
  const cleaned = stripCommentsAndStrings(beforeTokenSql).trimEnd();
  if (!cleaned) return 'GENERAL';

  if (/\bEXECUTE\s+PROCEDURE\s*$/i.test(cleaned)) {
    return 'PROCEDURE';
  }
  if (
    /\b(?:FROM|JOIN|UPDATE|INTO|TABLE|DELETE\s+FROM)\s*$/i.test(cleaned) ||
    /\b(?:INNER|LEFT|RIGHT|FULL|CROSS|OUTER)\s+JOIN\s*$/i.test(cleaned)
  ) {
    return 'TABLE';
  }
  if (
    /\b(?:SELECT|DISTINCT|WHERE|ON|AND|OR|HAVING|SET|CASE|WHEN|THEN|ELSE|ORDER\s+BY|GROUP\s+BY)\s*$/i.test(
      cleaned
    ) ||
    /[,=(<>!+\-*/|]\s*$/.test(cleaned)
  ) {
    return 'COLUMN';
  }
  return 'GENERAL';
}

function lookupObjectColumns(
  db: FirebirdDatabase,
  targetUpper: string
): { name: string; detail: string; isPrimaryKey?: boolean }[] {
  const table = db.tables.find((t) => t.name.toUpperCase() === targetUpper);
  if (table) {
    const pkCols = new Set(
      table.constraints
        .filter((c) => c.type === 'PRIMARY KEY')
        .flatMap((c) => c.columns.map((col) => col.toUpperCase()))
    );
    return table.columns.map((col) => {
      const isPk = Boolean(col.primaryKey) || pkCols.has(col.name.toUpperCase());
      return {
        name: col.name,
        detail: isPk ? `${col.dataType} · PK` : col.dataType,
        isPrimaryKey: isPk,
      };
    });
  }

  const view = db.views.find((v) => v.name.toUpperCase() === targetUpper);
  if (view) {
    return view.columns.map((col) => ({
      name: col,
      detail: `VIEW ${view.name}`,
    }));
  }

  const proc = db.procedures.find((p) => p.name.toUpperCase() === targetUpper);
  if (proc) {
    const outParams = proc.params.filter((p) => p.direction === 'OUT');
    const source = outParams.length > 0 ? outParams : proc.params;
    return source.map((p) => ({
      name: p.name,
      detail: `${p.direction} ${p.dataType}`,
    }));
  }

  return [];
}

/**
 * Computes context-aware Firebird SQL/PSQL autocomplete suggestions at cursorPos.
 * Returns null if popup should not be open (e.g. inside string/comment or auto-trigger without enough prefix).
 */
export function getSqlCompletions(
  sql: string,
  cursorPos: number,
  db: FirebirdDatabase | null | undefined,
  options: SqlCompletionOptions = {}
): SqlCompletionResult | null {
  const manual = Boolean(options.manual);
  if (isCursorInStringOrComment(sql, cursorPos)) {
    return null;
  }

  const beforeCursor = sql.slice(0, cursorPos);
  const activeStatement = getActiveStatementText(sql, cursorPos);
  const { aliases, tables: referencedTables } = extractQueryAliases(activeStatement);

  // 1. Check qualified access: <aliasOrTable>.<prefix> (e.g., "r." or "r.tot" or "NEW.id")
  const qualifiedMatch = /((?:"[^"]+"|[A-Za-z_][A-Za-z0-9_$]*))\s*\.\s*([A-Za-z0-9_$]*)$/.exec(
    beforeCursor
  );
  if (qualifiedMatch && db) {
    const rawQual = qualifiedMatch[1];
    const prefix = qualifiedMatch[2] || '';
    const prefixUpper = prefix.toUpperCase();
    const qualUpper = unquoteIdent(rawQual).toUpperCase();
    const replaceStart = cursorPos - prefix.length;

    let resolvedTarget = aliases.get(qualUpper) || qualUpper;
    if ((qualUpper === 'NEW' || qualUpper === 'OLD') && options.triggerTableName) {
      resolvedTarget = options.triggerTableName.toUpperCase();
    }

    const cols = lookupObjectColumns(db, resolvedTarget);
    if (cols.length > 0) {
      const items: SqlCompletionItem[] = [];
      for (const col of cols) {
        const s = scoreMatch(col.name, prefixUpper, col.isPrimaryKey ? 130 : 120);
        if (s === null) continue;
        items.push({
          label: col.name,
          insertText: col.name,
          kind: 'COLUMN',
          detail: col.detail,
          isPrimaryKey: col.isPrimaryKey,
          score: s,
        });
      }
      items.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label));
      if (items.length > 0) {
        // If auto-triggered and user finished typing the exact unique column name, dismiss automatically
        if (
          !manual &&
          prefixUpper &&
          items.length === 1 &&
          items[0].label.toUpperCase() === prefixUpper
        ) {
          return null;
        }
        return {
          items: items.slice(0, 40),
          replaceStart,
          replaceEnd: cursorPos,
          prefix,
          qualifier: resolvedTarget,
          context: 'QUALIFIED',
        };
      }
    }
    return null;
  }

  // 2. Unqualified token right before cursor (also handles :PARAM in PSQL)
  const wordMatch = /(:?)([A-Za-z_][A-Za-z0-9_$]*)$/.exec(beforeCursor);
  const colonPrefix = wordMatch ? wordMatch[1] : '';
  const prefix = wordMatch ? wordMatch[2] : '';
  const prefixUpper = prefix.toUpperCase();
  const replaceStart = cursorPos - prefix.length;
  const beforeWord = beforeCursor.slice(0, cursorPos - (wordMatch ? wordMatch[0].length : 0));
  const context = detectUnqualifiedContext(beforeWord);

  // Auto-trigger gating: avoid popping up uninvited when user hasn't typed enough
  if (!manual) {
    if (colonPrefix === ':') {
      // Typing :param in PSQL -> trigger immediately at 1+ char if extraVariables exist
      if (prefix.length < 1 || !options.extraVariables?.length) return null;
    } else if (context === 'TABLE' || context === 'PROCEDURE') {
      if (prefix.length < 1) return null;
    } else {
      if (prefix.length < 2) return null;
    }
  }

  const items: SqlCompletionItem[] = [];
  const dedupe = new Set<string>();
  const addItem = (
    label: string,
    kind: CompletionKind,
    baseBoost: number,
    detail?: string,
    isPrimaryKey?: boolean
  ) => {
    const key = `${kind}:${label.toUpperCase()}`;
    if (dedupe.has(key)) return;
    const score = scoreMatch(label, prefixUpper, baseBoost);
    if (score === null) return;
    dedupe.add(key);
    items.push({
      label,
      insertText: label,
      kind,
      detail,
      isPrimaryKey,
      score,
    });
  };

  // Extra PSQL variables/parameters (highest priority when typing :var or inside procedure body)
  if (options.extraVariables && options.extraVariables.length > 0) {
    const varBoost = colonPrefix === ':' ? 160 : context === 'COLUMN' ? 115 : 95;
    for (const v of options.extraVariables) {
      addItem(
        v.name,
        'VARIABLE',
        varBoost,
        [v.kind, v.dataType].filter(Boolean).join(' ') || 'Variável PSQL'
      );
    }
  }

  if (colonPrefix === ':') {
    items.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label));
    return items.length > 0
      ? {
          items: items.slice(0, 40),
          replaceStart,
          replaceEnd: cursorPos,
          prefix,
          context: 'GENERAL',
        }
      : null;
  }

  if (db) {
    // Columns from tables/views referenced in the current statement
    if (context === 'COLUMN' || context === 'GENERAL') {
      const colBoost = context === 'COLUMN' ? 125 : 85;
      for (const refTbl of referencedTables) {
        const cols = lookupObjectColumns(db, refTbl);
        for (const col of cols) {
          addItem(
            col.name,
            'COLUMN',
            col.isPrimaryKey ? colBoost + 5 : colBoost,
            `${refTbl} · ${col.detail}`,
            col.isPrimaryKey
          );
        }
      }
      // Also suggest table aliases themselves in COLUMN context (so typing `r` shows alias -> table)
      for (const [alias, tbl] of aliases.entries()) {
        addItem(alias, 'TABLE', context === 'COLUMN' ? 118 : 75, `Alias de ${tbl}`);
      }
    }

    // Tables & Views
    const tableBoost = context === 'TABLE' ? 140 : context === 'COLUMN' ? 55 : 80;
    const viewBoost = context === 'TABLE' ? 132 : context === 'COLUMN' ? 50 : 74;
    if (context !== 'PROCEDURE') {
      for (const t of db.tables) {
        addItem(t.name, 'TABLE', tableBoost, `Tabela (${t.columns.length} cols)`);
      }
      for (const v of db.views) {
        addItem(v.name, 'VIEW', viewBoost, 'View');
      }
    }

    // Procedures
    const procBoost = context === 'PROCEDURE' ? 145 : context === 'TABLE' ? 115 : 65;
    for (const p of db.procedures) {
      const outCount = p.params.filter((pr) => pr.direction === 'OUT').length;
      if (context === 'TABLE' && outCount === 0) continue;
      addItem(
        p.name,
        'PROCEDURE',
        procBoost,
        outCount > 0 ? `Procedure (${outCount} OUT)` : 'Procedure'
      );
    }

    // Generators, Functions, Domains, Exceptions in GENERAL / COLUMN context
    if (context === 'GENERAL' || context === 'COLUMN') {
      for (const g of db.generators) {
        addItem(g.name, 'GENERATOR', 60, 'Generator / Sequence');
      }
      for (const fn of db.functions) {
        addItem(fn.name, 'FUNCTION', 72, `Função ${fn.kind} → ${fn.returnType}`);
      }
      if (context === 'GENERAL') {
        for (const d of db.domains) {
          addItem(d.name, 'DOMAIN', 48, d.dataType);
        }
        for (const ex of db.exceptions) {
          addItem(ex.name, 'EXCEPTION', 45, 'Exception');
        }
      }
    }
  }

  // Firebird built-in functions
  if (context === 'COLUMN' || context === 'GENERAL') {
    const fnBoost = context === 'COLUMN' ? 92 : 68;
    for (const fn of FIREBIRD_BUILTINS) {
      addItem(fn.name, 'FUNCTION', fnBoost, fn.detail);
    }
  }

  // SQL / PSQL Keywords
  if (context !== 'TABLE' && context !== 'PROCEDURE') {
    const kwBoost = context === 'GENERAL' ? 90 : 58;
    for (const kw of FIREBIRD_KEYWORDS) {
      addItem(kw, 'KEYWORD', kwBoost, 'Firebird SQL');
    }
  }

  items.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label));
  if (items.length === 0) return null;

  // On auto-trigger, avoid nagging when the user finished typing an exact keyword/table with no other matches
  if (
    !manual &&
    prefixUpper &&
    items.length === 1 &&
    items[0].label.toUpperCase() === prefixUpper
  ) {
    return null;
  }

  return {
    items: items.slice(0, 40),
    replaceStart,
    replaceEnd: cursorPos,
    prefix,
    context,
  };
}
