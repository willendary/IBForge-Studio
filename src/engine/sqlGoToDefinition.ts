import { ObjectCategory } from '../components/DatabaseExplorer';
import { FirebirdDatabase } from './types';
import { maskSqlStringsAndComments } from './sqlSignatureHelp';

export interface SqlSymbolAtOffset {
  name: string;
  rawText: string;
  start: number;
  end: number;
  qualifier?: string;
  isQuoted: boolean;
}

export interface ResolvedSqlDefinition {
  category: ObjectCategory;
  name: string;
  label: string;
  start: number;
  end: number;
  detail?: string;
}

const SQL_KEYWORDS = new Set([
  'SELECT',
  'FROM',
  'WHERE',
  'AND',
  'OR',
  'NOT',
  'IN',
  'IS',
  'NULL',
  'AS',
  'ON',
  'JOIN',
  'INNER',
  'LEFT',
  'RIGHT',
  'FULL',
  'OUTER',
  'CROSS',
  'GROUP',
  'BY',
  'ORDER',
  'ASC',
  'DESC',
  'HAVING',
  'UNION',
  'ALL',
  'DISTINCT',
  'FIRST',
  'SKIP',
  'ROWS',
  'TO',
  'INSERT',
  'INTO',
  'VALUES',
  'UPDATE',
  'SET',
  'DELETE',
  'CREATE',
  'ALTER',
  'DROP',
  'RECREATE',
  'TABLE',
  'VIEW',
  'PROCEDURE',
  'FUNCTION',
  'TRIGGER',
  'GENERATOR',
  'SEQUENCE',
  'EXCEPTION',
  'DOMAIN',
  'PACKAGE',
  'INDEX',
  'CONSTRAINT',
  'PRIMARY',
  'FOREIGN',
  'KEY',
  'REFERENCES',
  'EXECUTE',
  'RETURNS',
  'RETURNING',
  'RETURNING_VALUES',
  'BEGIN',
  'END',
  'IF',
  'THEN',
  'ELSE',
  'WHILE',
  'DO',
  'FOR',
  'SUSPEND',
  'EXIT',
  'DECLARE',
  'VARIABLE',
  'COMMIT',
  'ROLLBACK',
  'WORK',
  'CASE',
  'WHEN',
  'CAST',
  'COALESCE',
  'COUNT',
  'SUM',
  'AVG',
  'MIN',
  'MAX',
  'LIKE',
  'CONTAINING',
  'STARTING',
  'WITH',
  'BETWEEN',
  'EXISTS',
  'TRUE',
  'FALSE',
  'CURRENT_DATE',
  'CURRENT_TIME',
  'CURRENT_TIMESTAMP',
  'INTEGER',
  'BIGINT',
  'SMALLINT',
  'VARCHAR',
  'CHAR',
  'NUMERIC',
  'DECIMAL',
  'DOUBLE',
  'PRECISION',
  'FLOAT',
  'DATE',
  'TIME',
  'TIMESTAMP',
  'BLOB',
  'BOOLEAN',
  'TERM',
]);

const IDENT_CHAR_RE = /[A-Za-z0-9_$]/;

function unquoteIdent(raw: string): string {
  if (raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2) {
    return raw.slice(1, -1).replace(/""/g, '"');
  }
  return raw;
}

/**
 * Extracts the SQL identifier under `offset`, returning `null` if the offset
 * lands inside a comment, string literal, host `:parameter`, number, or keyword.
 */
export function getSqlSymbolAtOffset(sql: string, offset: number): SqlSymbolAtOffset | null {
  if (!sql || offset < 0 || offset >= sql.length) return null;

  const masked = maskSqlStringsAndComments(sql);
  // If masked replaced a non-whitespace char with whitespace, offset is inside a string/comment
  if (masked[offset] === ' ' && sql[offset] !== ' ') return null;

  let start = offset;
  let end = offset;
  let isQuoted = false;

  // Check if offset is inside a double-quoted identifier
  const lineStart = sql.lastIndexOf('\n', offset) + 1;
  let inQuote = false;
  let quoteStart = -1;
  for (let i = lineStart; i < sql.length && sql[i] !== '\n'; i++) {
    if (masked[i] === '"') {
      if (!inQuote) {
        inQuote = true;
        quoteStart = i;
      } else if (i + 1 < sql.length && masked[i + 1] === '"') {
        i++; // escaped ""
      } else {
        if (offset >= quoteStart && offset <= i) {
          start = quoteStart;
          end = i + 1;
          isQuoted = true;
          break;
        }
        inQuote = false;
        quoteStart = -1;
      }
    }
  }

  if (!isQuoted) {
    if (!IDENT_CHAR_RE.test(masked[offset])) return null;
    while (start > 0 && IDENT_CHAR_RE.test(masked[start - 1])) start--;
    while (end < sql.length && IDENT_CHAR_RE.test(masked[end])) end++;
  }

  const rawText = sql.slice(start, end);
  if (!rawText) return null;

  // Ignore host parameters like :CLIENTE_ID
  if (start > 0 && masked[start - 1] === ':') return null;

  const name = isQuoted ? unquoteIdent(rawText) : rawText;
  if (!name || /^\d+$/.test(name)) return null;
  if (!isQuoted && SQL_KEYWORDS.has(name.toUpperCase())) return null;

  // Check optional qualifier before `.` (e.g., `c.NOME` or `PKG_FIN.CALCULAR`)
  let qualifier: string | undefined;
  let dotIdx = start - 1;
  while (dotIdx >= 0 && /\s/.test(masked[dotIdx])) dotIdx--;
  if (dotIdx >= 0 && masked[dotIdx] === '.') {
    let qEnd = dotIdx - 1;
    while (qEnd >= 0 && /\s/.test(masked[qEnd])) qEnd--;
    if (qEnd >= 0 && (IDENT_CHAR_RE.test(masked[qEnd]) || masked[qEnd] === '"')) {
      let qStart = qEnd;
      if (masked[qEnd] === '"') {
        qStart = qEnd - 1;
        while (qStart > 0 && masked[qStart] !== '"') qStart--;
      } else {
        while (qStart > 0 && IDENT_CHAR_RE.test(masked[qStart - 1])) qStart--;
      }
      qualifier = unquoteIdent(sql.slice(qStart, qEnd + 1));
    }
  }

  return {
    name,
    rawText,
    start,
    end,
    qualifier,
    isQuoted,
  };
}

function getContextPriority(maskedBeforeSymbol: string): ObjectCategory[] {
  const tail = maskedBeforeSymbol.slice(-90);

  if (/\b(?:EXECUTE\s+PROCEDURE|PROCEDURE)\s*$/i.test(tail)) {
    return ['PROCEDURE', 'FUNCTION', 'PACKAGE', 'TABLE', 'VIEW', 'TRIGGER', 'GENERATOR', 'EXCEPTION', 'DOMAIN'];
  }
  if (/\b(?:FROM|JOIN|INTO|UPDATE|TABLE)\s*$/i.test(tail)) {
    return ['TABLE', 'VIEW', 'PROCEDURE', 'FUNCTION', 'PACKAGE', 'TRIGGER', 'GENERATOR', 'EXCEPTION', 'DOMAIN'];
  }
  if (/\bVIEW\s*$/i.test(tail)) {
    return ['VIEW', 'TABLE', 'PROCEDURE', 'FUNCTION', 'TRIGGER', 'PACKAGE', 'GENERATOR', 'EXCEPTION', 'DOMAIN'];
  }
  if (/\bTRIGGER\s*$/i.test(tail)) {
    return ['TRIGGER', 'TABLE', 'PROCEDURE', 'VIEW', 'FUNCTION', 'PACKAGE', 'GENERATOR', 'EXCEPTION', 'DOMAIN'];
  }
  if (/\b(?:GENERATOR|SEQUENCE|GEN_ID\s*\()\s*$/i.test(tail)) {
    return ['GENERATOR', 'PROCEDURE', 'TABLE', 'VIEW', 'FUNCTION', 'TRIGGER', 'PACKAGE', 'EXCEPTION', 'DOMAIN'];
  }
  if (/\bEXCEPTION\s*$/i.test(tail)) {
    return ['EXCEPTION', 'PROCEDURE', 'TABLE', 'VIEW', 'FUNCTION', 'TRIGGER', 'PACKAGE', 'GENERATOR', 'DOMAIN'];
  }
  if (/\bFUNCTION\s*$/i.test(tail)) {
    return ['FUNCTION', 'PROCEDURE', 'PACKAGE', 'TABLE', 'VIEW', 'TRIGGER', 'GENERATOR', 'EXCEPTION', 'DOMAIN'];
  }
  if (/\bPACKAGE\s*$/i.test(tail)) {
    return ['PACKAGE', 'PROCEDURE', 'FUNCTION', 'TABLE', 'VIEW', 'TRIGGER', 'GENERATOR', 'EXCEPTION', 'DOMAIN'];
  }
  if (/\bDOMAIN\s*$/i.test(tail)) {
    return ['DOMAIN', 'TABLE', 'PROCEDURE', 'VIEW', 'FUNCTION', 'TRIGGER', 'PACKAGE', 'GENERATOR', 'EXCEPTION'];
  }

  return [
    'PROCEDURE',
    'TABLE',
    'VIEW',
    'FUNCTION',
    'TRIGGER',
    'PACKAGE',
    'GENERATOR',
    'EXCEPTION',
    'DOMAIN',
  ];
}

function lookupCategory(
  category: ObjectCategory,
  upperName: string,
  db: FirebirdDatabase,
  start: number,
  end: number
): ResolvedSqlDefinition | null {
  switch (category) {
    case 'PROCEDURE': {
      const p = db.procedures.find((item) => item.name.toUpperCase() === upperName);
      if (!p) return null;
      const inCount = p.params.filter((x) => x.direction === 'IN').length;
      const outCount = p.params.filter((x) => x.direction === 'OUT').length;
      return {
        category: 'PROCEDURE',
        name: p.name,
        label: 'Procedure',
        start,
        end,
        detail: `${inCount} IN${outCount > 0 ? ` · ${outCount} OUT` : ''}`,
      };
    }
    case 'TABLE': {
      const t = db.tables.find((item) => item.name.toUpperCase() === upperName);
      if (!t) return null;
      return {
        category: 'TABLE',
        name: t.name,
        label: 'Tabela',
        start,
        end,
        detail: `${t.columns.length} colunas`,
      };
    }
    case 'VIEW': {
      const v = db.views.find((item) => item.name.toUpperCase() === upperName);
      if (!v) return null;
      return {
        category: 'VIEW',
        name: v.name,
        label: 'View',
        start,
        end,
        detail: v.columns.length > 0 ? `${v.columns.length} colunas` : undefined,
      };
    }
    case 'FUNCTION': {
      const f = db.functions.find((item) => item.name.toUpperCase() === upperName);
      if (!f) return null;
      return {
        category: 'FUNCTION',
        name: f.name,
        label: 'Função',
        start,
        end,
        detail: `→ ${f.returnType}`,
      };
    }
    case 'TRIGGER': {
      const tr = db.triggers.find((item) => item.name.toUpperCase() === upperName);
      if (!tr) return null;
      return {
        category: 'TRIGGER',
        name: tr.name,
        label: 'Trigger',
        start,
        end,
        detail: tr.tableName ? `FOR ${tr.tableName}` : `${tr.timing} ${tr.events.join('/')}`,
      };
    }
    case 'PACKAGE': {
      const pkg = db.packages.find((item) => item.name.toUpperCase() === upperName);
      if (!pkg) return null;
      return {
        category: 'PACKAGE',
        name: pkg.name,
        label: 'Package',
        start,
        end,
      };
    }
    case 'GENERATOR': {
      const g = db.generators.find((item) => item.name.toUpperCase() === upperName);
      if (!g) return null;
      return {
        category: 'GENERATOR',
        name: g.name,
        label: 'Generator',
        start,
        end,
        detail: `valor atual: ${g.value}`,
      };
    }
    case 'EXCEPTION': {
      const ex = db.exceptions.find((item) => item.name.toUpperCase() === upperName);
      if (!ex) return null;
      return {
        category: 'EXCEPTION',
        name: ex.name,
        label: 'Exception',
        start,
        end,
      };
    }
    case 'DOMAIN': {
      const d = db.domains.find((item) => item.name.toUpperCase() === upperName);
      if (!d) return null;
      return {
        category: 'DOMAIN',
        name: d.name,
        label: 'Domínio',
        start,
        end,
        detail: d.dataType,
      };
    }
    default:
      return null;
  }
}

/**
 * Resolves the Firebird database object referenced at `offset` in `sql`.
 * Uses SQL context keywords to disambiguate names and ignores qualified table columns (`alias.col`)
 * unless the qualifier is a known Package.
 */
export function resolveSqlDefinition(
  sql: string,
  offset: number,
  db?: FirebirdDatabase | null
): ResolvedSqlDefinition | null {
  if (!db || !sql) return null;
  const symbol = getSqlSymbolAtOffset(sql, offset);
  if (!symbol) return null;

  const upperName = symbol.name.toUpperCase();

  // If qualified (`A.B`), only allow resolving when `A` is a known Package
  if (symbol.qualifier) {
    const pkg = db.packages.find(
      (p) => p.name.toUpperCase() === symbol.qualifier!.toUpperCase()
    );
    if (!pkg) return null;
    return {
      category: 'PACKAGE',
      name: pkg.name,
      label: 'Package',
      start: symbol.start,
      end: symbol.end,
      detail: `${pkg.name}.${symbol.name}`,
    };
  }

  const maskedBefore = maskSqlStringsAndComments(sql.slice(0, symbol.start));
  const priorityOrder = getContextPriority(maskedBefore);

  for (const cat of priorityOrder) {
    const hit = lookupCategory(cat, upperName, db, symbol.start, symbol.end);
    if (hit) return hit;
  }

  return null;
}
