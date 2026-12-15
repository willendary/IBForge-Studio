import { FirebirdDatabase, QueryResult, RowRecord, SqlValue } from './types';
import {
  getLocalFirebirdDate,
  getLocalFirebirdTime,
  getLocalFirebirdTimestamp,
} from './gridEditEngine';

/**
 * Pure SQL comment stripper & lightweight PSQL expression/condition evaluator
 * extracted so IBEBlock and PSQL Debugger no longer import legacy simulated sqlEngine.ts (#67).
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

function lookupRowValue(row: RowRecord, identifier: string): SqlValue {
  if (identifier in row) return row[identifier];
  const upper = identifier.toUpperCase();
  const bare = upper.includes('.') ? upper.split('.').pop()! : upper;
  for (const [k, v] of Object.entries(row)) {
    const ku = k.toUpperCase();
    if (ku === upper || ku === bare) return v;
  }
  return null;
}

export function evaluateExpression(expr: string, row: RowRecord): SqlValue {
  const trimmed = expr.trim();
  if (!trimmed) return null;
  const upper = trimmed.toUpperCase();
  if (upper === 'NULL') return null;
  if (upper === 'TRUE') return true;
  if (upper === 'FALSE') return false;
  if (upper === 'CURRENT_DATE' || upper === 'TODAY') return getLocalFirebirdDate();
  if (upper === 'CURRENT_TIME') return getLocalFirebirdTime();
  if (upper === 'CURRENT_TIMESTAMP' || upper === 'NOW') {
    return getLocalFirebirdTimestamp();
  }
  if (/^'(?:''|[^'])*'$/.test(trimmed)) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
    return Number(trimmed);
  }

  // Strip outer parentheses
  if (trimmed.startsWith('(') && trimmed.endsWith(')')) {
    let depth = 0;
    let wrapsAll = true;
    for (let i = 0; i < trimmed.length - 1; i++) {
      if (trimmed[i] === '(') depth++;
      else if (trimmed[i] === ')') depth--;
      if (depth === 0) {
        wrapsAll = false;
        break;
      }
    }
    if (wrapsAll) return evaluateExpression(trimmed.slice(1, -1), row);
  }

  // String concatenation (||) outside quotes/parens
  const concatParts = splitTopLevel(trimmed, '||');
  if (concatParts.length > 1) {
    return concatParts
      .map((p) => {
        const v = evaluateExpression(p, row);
        return v === null || v === undefined ? '' : String(v);
      })
      .join('');
  }

  // Simple functions: COALESCE, UPPER, LOWER, TRIM, CHAR_LENGTH
  const fnMatch = trimmed.match(/^([A-Za-z_][A-Za-z0-9_$]*)\s*\(([\s\S]*)\)$/);
  if (fnMatch) {
    const fn = fnMatch[1].toUpperCase();
    const args = splitTopLevel(fnMatch[2], ',').map((a) => evaluateExpression(a, row));
    if (fn === 'COALESCE') return args.find((a) => a !== null && a !== undefined) ?? null;
    if (fn === 'UPPER') return args[0] === null ? null : String(args[0]).toUpperCase();
    if (fn === 'LOWER') return args[0] === null ? null : String(args[0]).toLowerCase();
    if (fn === 'TRIM') return args[0] === null ? null : String(args[0]).trim();
    if (fn === 'CHAR_LENGTH' || fn === 'STRLEN') return args[0] === null ? 0 : String(args[0]).length;
    if (fn === 'ROUND') {
      const n = Number(args[0] ?? 0);
      const dec = Number(args[1] ?? 0);
      return Number(n.toFixed(Math.max(0, dec)));
    }
    if (fn === 'ABS') return Math.abs(Number(args[0] ?? 0));
  }

  // Basic binary arithmetic (+, -, *, /)
  for (const op of ['+', '-', '*', '/'] as const) {
    const parts = splitTopLevel(trimmed, op);
    if (parts.length > 1) {
      let acc = Number(evaluateExpression(parts[0], row) ?? 0);
      for (let i = 1; i < parts.length; i++) {
        const rhs = Number(evaluateExpression(parts[i], row) ?? 0);
        if (op === '+') acc += rhs;
        else if (op === '-') acc -= rhs;
        else if (op === '*') acc *= rhs;
        else if (op === '/') acc = rhs === 0 ? 0 : acc / rhs;
      }
      return Number.isFinite(acc) ? acc : 0;
    }
  }

  // Variable or column reference (:VAR or VAR)
  const ident = trimmed.replace(/^:/, '').replace(/^"|"$/g, '');
  return lookupRowValue(row, ident);
}

export function evaluateCondition(condition: string, row: RowRecord): boolean {
  const trimmed = condition.trim();
  if (!trimmed) return false;

  // Strip outer parens
  if (trimmed.startsWith('(') && trimmed.endsWith(')')) {
    let depth = 0;
    let wrapsAll = true;
    for (let i = 0; i < trimmed.length - 1; i++) {
      if (trimmed[i] === '(') depth++;
      else if (trimmed[i] === ')') depth--;
      if (depth === 0) {
        wrapsAll = false;
        break;
      }
    }
    if (wrapsAll) return evaluateCondition(trimmed.slice(1, -1), row);
  }

  const orParts = splitTopLevelWord(trimmed, 'OR');
  if (orParts.length > 1) return orParts.some((p) => evaluateCondition(p, row));

  const andParts = splitTopLevelWord(trimmed, 'AND');
  if (andParts.length > 1) return andParts.every((p) => evaluateCondition(p, row));

  if (/^NOT\s+/i.test(trimmed)) {
    return !evaluateCondition(trimmed.replace(/^NOT\s+/i, ''), row);
  }

  const isNullMatch = trimmed.match(/^([\s\S]+?)\s+IS\s+(NOT\s+)?NULL$/i);
  if (isNullMatch) {
    const val = evaluateExpression(isNullMatch[1], row);
    return isNullMatch[2] ? val !== null && val !== undefined : val === null || val === undefined;
  }

  const cmpMatch = trimmed.match(/^([\s\S]+?)\s*(<>|!=|<=|>=|=|<|>)\s*([\s\S]+)$/);
  if (cmpMatch) {
    const left = evaluateExpression(cmpMatch[1], row);
    const op = cmpMatch[2];
    const right = evaluateExpression(cmpMatch[3], row);
    if (left === null || right === null) return false;
    const bothNum = typeof left === 'number' && typeof right === 'number';
    const l = bothNum ? left : String(left);
    const r = bothNum ? right : String(right);
    switch (op) {
      case '=':
        return l === r;
      case '<>':
      case '!=':
        return l !== r;
      case '<':
        return l < r;
      case '>':
        return l > r;
      case '<=':
        return l <= r;
      case '>=':
        return l >= r;
    }
  }

  const val = evaluateExpression(trimmed, row);
  return Boolean(val);
}

/**
 * Minimal read-only SELECT evaluator over in-memory metadata snapshots for offline tests
 * and disconnected PSQL debugging (never mutates database state; replaces legacy sqlEngine.ts).
 */
export function evaluateOfflineSelect(db: FirebirdDatabase, rawSql: string): QueryResult {
  const clean = stripSqlComments(rawSql).trim().replace(/;\s*$/, '');
  const m = clean.match(
    /^SELECT\s+([\s\S]+?)\s+FROM\s+([A-Z0-9_$"]+)(?:\s+(?:AS\s+)?([A-Z0-9_$]+))?(?:\s+WHERE\s+([\s\S]+?))?(?:\s+ORDER\s+BY\s+([\s\S]+?))?$/i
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
    if (fn === 'SUM') return vals.reduce((a, b) => a + b, 0);
    if (fn === 'AVG') return vals.reduce((a, b) => a + b, 0) / vals.length;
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

function splitTopLevelWord(input: string, keyword: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let inSingle = false;
  let start = 0;
  const kwUpper = keyword.toUpperCase();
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
    else if (depth === 0) {
      const prev = i > 0 ? input[i - 1] : ' ';
      const next = input[i + kwUpper.length] || ' ';
      if (
        !/[A-Za-z0-9_$]/.test(prev) &&
        !/[A-Za-z0-9_$]/.test(next) &&
        input.slice(i, i + kwUpper.length).toUpperCase() === kwUpper
      ) {
        parts.push(input.slice(start, i).trim());
        i += kwUpper.length - 1;
        start = i + 1;
      }
    }
  }
  parts.push(input.slice(start).trim());
  return parts.filter((p) => p.length > 0);
}

