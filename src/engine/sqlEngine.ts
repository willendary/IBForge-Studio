import {
  ColumnDef,
  ExecutionPlan,
  FirebirdDatabase,
  QueryResult,
  RowRecord,
  SqlValue,
  TableDef,
  TablePerfStat,
} from './types';

function cloneDb(db: FirebirdDatabase): FirebirdDatabase {
  return JSON.parse(JSON.stringify(db));
}

function nowTimestamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function nowDate(): string {
  return nowTimestamp().slice(0, 10);
}

/** Strip SQL comments (/* ... *\/ and -- ...) outside single-quoted literals */
export function stripSqlComments(sql: string): string {
  let out = '';
  let inSingle = false;
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (ch === "'" && !inSingle) {
      inSingle = true;
      out += ch;
      i++;
    } else if (ch === "'" && inSingle) {
      if (next === "'") {
        out += "''";
        i += 2;
      } else {
        inSingle = false;
        out += ch;
        i++;
      }
    } else if (!inSingle && ch === '-' && next === '-') {
      while (i < sql.length && sql[i] !== '\n') i++;
    } else if (!inSingle && ch === '/' && next === '*') {
      i += 2;
      while (i < sql.length - 1 && !(sql[i] === '*' && sql[i + 1] === '/')) i++;
      i += 2;
    } else {
      out += ch;
      i++;
    }
  }
  return out.trim();
}

/** Split a Firebird script respecting SET TERM ^ ; directives and string literals */
export function splitFirebirdScript(script: string): string[] {
  const statements: string[] = [];
  let term = ';';
  let current = '';
  let inSingle = false;
  let inLineComment = false;
  let inBlockComment = false;

  let i = 0;
  while (i < script.length) {
    const ch = script[i];
    const next = script[i + 1];

    if (inLineComment) {
      if (ch === '\n') {
        inLineComment = false;
        current += '\n';
      }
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

    if (!inSingle && ch === '-' && next === '-') {
      inLineComment = true;
      i += 2;
      continue;
    }

    if (!inSingle && ch === '/' && next === '*') {
      inBlockComment = true;
      i += 2;
      continue;
    }

    if (ch === "'") {
      if (inSingle && next === "'") {
        current += "''";
        i += 2;
        continue;
      }
      inSingle = !inSingle;
      current += ch;
      i++;
      continue;
    }

    if (!inSingle && script.slice(i, i + term.length) === term) {
      const trimmed = current.trim();
      if (trimmed.length > 0) {
        const setTermMatch = trimmed.match(/^SET\s+TERM\s+(\S+)$/i);
        if (setTermMatch) {
          term = setTermMatch[1];
        } else {
          statements.push(trimmed);
        }
      }
      current = '';
      i += term.length;
      continue;
    }

    current += ch;
    i++;
  }

  const tail = current.trim();
  if (tail.length > 0 && !/^SET\s+TERM\s+\S+$/i.test(tail)) {
    statements.push(tail);
  }
  return statements;
}

/** Split comma-separated list respecting nested parentheses and string literals */
function splitTopLevelCommas(input: string): string[] {
  const parts: string[] = [];
  let cur = '';
  let depth = 0;
  let inSingle = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === "'") {
      if (inSingle && input[i + 1] === "'") {
        cur += "''";
        i++;
        continue;
      }
      inSingle = !inSingle;
      cur += ch;
    } else if (!inSingle && ch === '(') {
      depth++;
      cur += ch;
    } else if (!inSingle && ch === ')') {
      depth--;
      cur += ch;
    } else if (!inSingle && depth === 0 && ch === ',') {
      parts.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

function getSystemTableRows(db: FirebirdDatabase, sysName: string): RowRecord[] | null {
  const upper = sysName.toUpperCase();
  if (upper === 'RDB$DATABASE') {
    return [
      {
        RDB$DESCRIPTION: db.alias,
        RDB$RELATION_ID: 128,
        RDB$CHARACTER_SET_NAME: db.charset,
        RDB$SQL_DIALECT: db.dialect,
      },
    ];
  }
  if (upper === 'RDB$RELATIONS') {
    return [
      ...db.tables.map((t, idx) => ({
        RDB$RELATION_NAME: t.name,
        RDB$RELATION_ID: 128 + idx,
        RDB$SYSTEM_FLAG: 0,
        RDB$RELATION_TYPE: 0,
        RDB$OWNER_NAME: db.username,
        RDB$DESCRIPTION: t.description ?? null,
      })),
      ...db.views.map((v, idx) => ({
        RDB$RELATION_NAME: v.name,
        RDB$RELATION_ID: 200 + idx,
        RDB$SYSTEM_FLAG: 0,
        RDB$RELATION_TYPE: 1,
        RDB$OWNER_NAME: db.username,
        RDB$DESCRIPTION: v.description ?? null,
      })),
    ];
  }
  if (upper === 'RDB$FIELDS') {
    return db.domains.map((d) => ({
      RDB$FIELD_NAME: d.name,
      RDB$FIELD_TYPE_DESC: d.dataType,
      RDB$NULL_FLAG: d.notNull ? 1 : 0,
      RDB$DEFAULT_SOURCE: d.defaultValue ?? null,
      RDB$VALIDATION_SOURCE: d.checkConstraint ?? null,
      RDB$DESCRIPTION: d.description ?? null,
    }));
  }
  if (upper === 'RDB$INDICES') {
    return db.tables.flatMap((t) =>
      t.indices.map((idx) => ({
        RDB$INDEX_NAME: idx.name,
        RDB$RELATION_NAME: t.name,
        RDB$UNIQUE_FLAG: idx.unique ? 1 : 0,
        RDB$INDEX_INACTIVE: idx.active ? 0 : 1,
        RDB$STATISTICS: idx.selectivity,
      }))
    );
  }
  if (upper === 'RDB$GENERATORS') {
    return db.generators.map((g, i) => ({
      RDB$GENERATOR_NAME: g.name,
      RDB$GENERATOR_ID: i + 1,
      RDB$CURRENT_VALUE: g.value,
      RDB$GENERATOR_INCREMENT: g.increment,
      RDB$SYSTEM_FLAG: 0,
    }));
  }
  if (upper === 'RDB$PROCEDURES') {
    return db.procedures.map((p, i) => ({
      RDB$PROCEDURE_NAME: p.name,
      RDB$PROCEDURE_ID: i + 1,
      RDB$PROCEDURE_INPUTS: p.params.filter((x) => x.direction === 'IN').length,
      RDB$PROCEDURE_OUTPUTS: p.params.filter((x) => x.direction === 'OUT').length,
      RDB$OWNER_NAME: db.username,
      RDB$DESCRIPTION: p.description ?? null,
    }));
  }
  if (upper === 'RDB$TRIGGERS') {
    return db.triggers.map((t) => ({
      RDB$TRIGGER_NAME: t.name,
      RDB$RELATION_NAME: t.tableName ?? null,
      RDB$TRIGGER_SEQUENCE: t.position,
      RDB$TRIGGER_INACTIVE: t.active ? 0 : 1,
      RDB$TIMING: `${t.timing} ${t.events.join(' OR ')}`,
      RDB$SYSTEM_FLAG: 0,
    }));
  }
  if (upper === 'RDB$EXCEPTIONS') {
    return db.exceptions.map((e, i) => ({
      RDB$EXCEPTION_NAME: e.name,
      RDB$EXCEPTION_NUMBER: i + 1,
      RDB$MESSAGE: e.message,
    }));
  }
  if (upper === 'MON$ATTACHMENTS') {
    return [
      {
        MON$ATTACHMENT_ID: 412,
        MON$SERVER_PID: 8824,
        MON$STATE: 1,
        MON$ATTACHMENT_NAME: db.filePath,
        MON$USER: db.username,
        MON$ROLE: db.role || 'NONE',
        MON$REMOTE_ADDRESS: '127.0.0.1:51420',
        MON$REMOTE_PROCESS: 'IBForgeStudio.exe',
        MON$TIMESTAMP: nowTimestamp(),
      },
      {
        MON$ATTACHMENT_ID: 415,
        MON$SERVER_PID: 8824,
        MON$STATE: 0,
        MON$ATTACHMENT_NAME: db.filePath,
        MON$USER: 'APP_VENDAS',
        MON$ROLE: 'ROLE_VENDAS',
        MON$REMOTE_ADDRESS: '10.0.14.22:49210',
        MON$REMOTE_PROCESS: 'ERPComercial.exe',
        MON$TIMESTAMP: db.createdAt,
      },
    ];
  }
  if (upper === 'MON$TRANSACTIONS') {
    return [
      {
        MON$TRANSACTION_ID: db.nextTransaction,
        MON$ATTACHMENT_ID: 412,
        MON$STATE: 1,
        MON$TIMESTAMP: nowTimestamp(),
        MON$ISOLATION_MODE: 2,
        MON$READ_ONLY: 0,
        MON$AUTO_COMMIT: 0,
      },
    ];
  }
  if (upper === 'MON$STATEMENTS') {
    return [
      {
        MON$STATEMENT_ID: 901,
        MON$ATTACHMENT_ID: 412,
        MON$TRANSACTION_ID: db.nextTransaction,
        MON$STATE: 1,
        MON$SQL_TEXT: 'SELECT * FROM MON$STATEMENTS',
      },
    ];
  }
  return null;
}

/** Evaluate a scalar SQL expression against a row context */
export function evaluateExpression(
  exprRaw: string,
  row: RowRecord,
  db: FirebirdDatabase,
  params?: Record<string, SqlValue>
): SqlValue {
  const expr = exprRaw.trim();
  if (!expr) return null;

  // Unwrap balanced outer parentheses
  if (expr.startsWith('(') && expr.endsWith(')')) {
    let depth = 0;
    let wrapsWhole = true;
    for (let i = 0; i < expr.length; i++) {
      if (expr[i] === '(') depth++;
      else if (expr[i] === ')') {
        depth--;
        if (depth === 0 && i < expr.length - 1) {
          wrapsWhole = false;
          break;
        }
      }
    }
    if (wrapsWhole) return evaluateExpression(expr.slice(1, -1), row, db, params);
  }

  const upper = expr.toUpperCase();
  if (upper === 'NULL') return null;
  if (upper === 'TRUE') return true;
  if (upper === 'FALSE') return false;
  if (upper === 'CURRENT_TIMESTAMP' || upper === 'NOW') return nowTimestamp();
  if (upper === 'CURRENT_DATE') return nowDate();
  if (upper === 'CURRENT_USER' || upper === 'USER') return db.username;

  // Single-quoted string literal
  if (expr.startsWith("'") && expr.endsWith("'") && !expr.slice(1, -1).includes("'")) {
    return expr.slice(1, -1);
  }
  if (expr.startsWith("'") && expr.endsWith("'")) {
    // Verify it is a single string literal (not 'a' || 'b')
    let singleLiteral = true;
    for (let i = 1; i < expr.length - 1; i++) {
      if (expr[i] === "'") {
        if (expr[i + 1] === "'") {
          i++;
        } else {
          singleLiteral = false;
          break;
        }
      }
    }
    if (singleLiteral) return expr.slice(1, -1).replace(/''/g, "'");
  }

  // Numeric literal
  if (/^-?\d+(\.\d+)?$/.test(expr)) {
    return Number(expr);
  }

  // Parameter :NAME
  if (expr.startsWith(':') && params) {
    const pName = expr.slice(1).toUpperCase();
    if (pName in params) return params[pName];
  }

  // String concatenation ||
  const concatParts = splitByTopLevelOperator(expr, '||');
  if (concatParts.length > 1) {
    return concatParts.map((p) => {
      const v = evaluateExpression(p, row, db, params);
      return v === null || v === undefined ? '' : String(v);
    }).join('');
  }

  // Arithmetic + / - (right-to-left scan outside parens/strings)
  const addSplit = splitBinaryArithmetic(expr, ['+', '-']);
  if (addSplit) {
    const left = Number(evaluateExpression(addSplit.left, row, db, params) ?? 0);
    const right = Number(evaluateExpression(addSplit.right, row, db, params) ?? 0);
    return addSplit.op === '+' ? Number((left + right).toFixed(4)) : Number((left - right).toFixed(4));
  }

  // Arithmetic * / /
  const mulSplit = splitBinaryArithmetic(expr, ['*', '/']);
  if (mulSplit) {
    const left = Number(evaluateExpression(mulSplit.left, row, db, params) ?? 0);
    const right = Number(evaluateExpression(mulSplit.right, row, db, params) ?? 0);
    if (mulSplit.op === '*') return Number((left * right).toFixed(4));
    return right === 0 ? null : Number((left / right).toFixed(4));
  }

  // Function calls
  const fnMatch = expr.match(/^([A-Z0-9_$]+)\s*\(([\s\S]*)\)$/i);
  if (fnMatch) {
    const fnName = fnMatch[1].toUpperCase();
    const argsRaw = fnMatch[2];
    if (fnName === 'CAST') {
      const asMatch = argsRaw.match(/^([\s\S]+)\s+AS\s+([A-Z0-9_(),\s]+)$/i);
      if (asMatch) {
        const val = evaluateExpression(asMatch[1], row, db, params);
        const targetType = asMatch[2].toUpperCase();
        if (val === null) return null;
        if (targetType.includes('INT') || targetType.includes('NUM') || targetType.includes('DEC') || targetType.includes('DOUBLE')) {
          return Number(val);
        }
        return String(val);
      }
    }
    if (fnName === 'EXTRACT') {
      const exMatch = argsRaw.match(/^(YEAR|MONTH|DAY)\s+FROM\s+([\s\S]+)$/i);
      if (exMatch) {
        const part = exMatch[1].toUpperCase();
        const val = String(evaluateExpression(exMatch[2], row, db, params) ?? '');
        const dMatch = val.match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (dMatch) {
          if (part === 'YEAR') return Number(dMatch[1]);
          if (part === 'MONTH') return Number(dMatch[2]);
          if (part === 'DAY') return Number(dMatch[3]);
        }
      }
      return null;
    }

    const args = splitTopLevelCommas(argsRaw);
    if (fnName === 'GEN_ID') {
      const genName = args[0]?.trim().toUpperCase();
      const inc = Number(evaluateExpression(args[1] || '0', row, db, params) ?? 0);
      const gen = db.generators.find((g) => g.name.toUpperCase() === genName);
      if (!gen) throw new Error(`Generator '${genName}' não encontrado.`);
      gen.value += inc;
      return gen.value;
    }
    if (fnName === 'COALESCE') {
      for (const a of args) {
        const v = evaluateExpression(a, row, db, params);
        if (v !== null && v !== undefined) return v;
      }
      return null;
    }
    if (fnName === 'UPPER') {
      const v = evaluateExpression(args[0], row, db, params);
      return v === null ? null : String(v).toUpperCase();
    }
    if (fnName === 'LOWER') {
      const v = evaluateExpression(args[0], row, db, params);
      return v === null ? null : String(v).toLowerCase();
    }
    if (fnName === 'TRIM') {
      const v = evaluateExpression(args[0], row, db, params);
      return v === null ? null : String(v).trim();
    }
    if (fnName === 'CHAR_LENGTH' || fnName === 'STRLEN') {
      const v = evaluateExpression(args[0], row, db, params);
      return v === null ? null : String(v).length;
    }
    if (fnName === 'ROUND') {
      const v = Number(evaluateExpression(args[0], row, db, params) ?? 0);
      const dec = args[1] ? Number(evaluateExpression(args[1], row, db, params) ?? 0) : 0;
      return Number(v.toFixed(dec));
    }
    if (fnName === 'ABS') {
      const v = Number(evaluateExpression(args[0], row, db, params) ?? 0);
      return Math.abs(v);
    }
    if (fnName === 'IIF') {
      const cond = evaluateCondition(args[0], row, db, params);
      return evaluateExpression(cond ? args[1] : args[2], row, db, params);
    }
  }

  // Case expression
  if (/^CASE\b/i.test(expr) && /\bEND$/i.test(expr)) {
    const inner = expr.replace(/^CASE\s+/i, '').replace(/\s+END$/i, '');
    const whenRegex = /WHEN\s+([\s\S]+?)\s+THEN\s+([\s\S]+?)(?=\s+WHEN\s+|\s+ELSE\s+|$)/gi;
    let m: RegExpExecArray | null;
    while ((m = whenRegex.exec(inner)) !== null) {
      if (evaluateCondition(m[1], row, db, params)) {
        return evaluateExpression(m[2], row, db, params);
      }
    }
    const elseMatch = inner.match(/\bELSE\s+([\s\S]+)$/i);
    if (elseMatch) return evaluateExpression(elseMatch[1], row, db, params);
    return null;
  }

  // Column lookup (qualified alias.col or unqualified col)
  return resolveColumnValue(expr, row, params);
}

function resolveColumnValue(
  identifier: string,
  row: RowRecord,
  params?: Record<string, SqlValue>
): SqlValue {
  const clean = identifier.replace(/"/g, '').trim();
  const upper = clean.toUpperCase();

  // Direct exact key
  if (clean in row) return row[clean];
  // Case-insensitive exact key
  for (const k of Object.keys(row)) {
    if (k.toUpperCase() === upper) return row[k];
  }
  // If unqualified, search suffix ".COL"
  if (!upper.includes('.')) {
    for (const k of Object.keys(row)) {
      const dotIdx = k.lastIndexOf('.');
      if (dotIdx >= 0 && k.slice(dotIdx + 1).toUpperCase() === upper) {
        return row[k];
      }
    }
    if (params && upper in params) return params[upper];
  } else {
    const colPart = upper.split('.').pop()!;
    for (const k of Object.keys(row)) {
      if (k.toUpperCase() === colPart) return row[k];
    }
  }
  return null;
}

function splitByTopLevelOperator(expr: string, op: string): string[] {
  const res: string[] = [];
  let cur = '';
  let depth = 0;
  let inSingle = false;
  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (ch === "'") {
      inSingle = !inSingle;
      cur += ch;
    } else if (!inSingle && ch === '(') {
      depth++;
      cur += ch;
    } else if (!inSingle && ch === ')') {
      depth--;
      cur += ch;
    } else if (!inSingle && depth === 0 && expr.slice(i, i + op.length) === op) {
      res.push(cur.trim());
      cur = '';
      i += op.length - 1;
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) res.push(cur.trim());
  return res;
}

function splitBinaryArithmetic(
  expr: string,
  ops: string[]
): { left: string; op: string; right: string } | null {
  let depth = 0;
  let inSingle = false;
  for (let i = expr.length - 1; i >= 0; i--) {
    const ch = expr[i];
    if (ch === "'") {
      inSingle = !inSingle;
    } else if (!inSingle && ch === ')') {
      depth++;
    } else if (!inSingle && ch === '(') {
      depth--;
    } else if (!inSingle && depth === 0 && ops.includes(ch)) {
      const left = expr.slice(0, i).trim();
      const right = expr.slice(i + 1).trim();
      if (left.length > 0 && right.length > 0 && !/[+\-*/(,=<>]$/.test(left)) {
        return { left, op: ch, right };
      }
    }
  }
  return null;
}

function splitTopLevelKeyword(expr: string, keyword: 'AND' | 'OR'): string[] {
  const parts: string[] = [];
  let cur = '';
  let depth = 0;
  let inSingle = false;
  let betweenGuard = 0;
  const upper = expr.toUpperCase();
  const kwLen = keyword.length;

  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (ch === "'") {
      inSingle = !inSingle;
      cur += ch;
      continue;
    }
    if (!inSingle && ch === '(') depth++;
    if (!inSingle && ch === ')') depth--;

    if (!inSingle && depth === 0 && keyword === 'AND') {
      if (upper.slice(i, i + 7) === 'BETWEEN' && (i === 0 || /\s/.test(expr[i - 1])) && /\s/.test(expr[i + 7] || '')) {
        betweenGuard++;
      }
    }

    if (
      !inSingle &&
      depth === 0 &&
      upper.slice(i, i + kwLen) === keyword &&
      (i === 0 || /[\s)]/.test(expr[i - 1])) &&
      (i + kwLen >= expr.length || /[\s(]/.test(expr[i + kwLen]))
    ) {
      if (keyword === 'AND' && betweenGuard > 0) {
        betweenGuard--;
        cur += ch;
        continue;
      }
      parts.push(cur.trim());
      cur = '';
      i += kwLen - 1;
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

export function evaluateCondition(
  condRaw: string,
  row: RowRecord,
  db: FirebirdDatabase,
  params?: Record<string, SqlValue>
): boolean {
  const cond = condRaw.trim();
  if (!cond) return true;

  // Unwrap balanced outer parentheses
  if (cond.startsWith('(') && cond.endsWith(')')) {
    let depth = 0;
    let wrapsWhole = true;
    for (let i = 0; i < cond.length; i++) {
      if (cond[i] === '(') depth++;
      else if (cond[i] === ')') {
        depth--;
        if (depth === 0 && i < cond.length - 1) {
          wrapsWhole = false;
          break;
        }
      }
    }
    if (wrapsWhole) return evaluateCondition(cond.slice(1, -1), row, db, params);
  }

  const orParts = splitTopLevelKeyword(cond, 'OR');
  if (orParts.length > 1) {
    return orParts.some((p) => evaluateCondition(p, row, db, params));
  }

  const andParts = splitTopLevelKeyword(cond, 'AND');
  if (andParts.length > 1) {
    return andParts.every((p) => evaluateCondition(p, row, db, params));
  }

  if (/^NOT\s+/i.test(cond)) {
    return !evaluateCondition(cond.replace(/^NOT\s+/i, ''), row, db, params);
  }

  const isNotNull = cond.match(/^([\s\S]+?)\s+IS\s+NOT\s+NULL$/i);
  if (isNotNull) {
    const v = evaluateExpression(isNotNull[1], row, db, params);
    return v !== null && v !== undefined;
  }

  const isNull = cond.match(/^([\s\S]+?)\s+IS\s+NULL$/i);
  if (isNull) {
    const v = evaluateExpression(isNull[1], row, db, params);
    return v === null || v === undefined;
  }

  const betweenMatch = cond.match(/^([\s\S]+?)\s+BETWEEN\s+([\s\S]+?)\s+AND\s+([\s\S]+)$/i);
  if (betweenMatch) {
    const v = evaluateExpression(betweenMatch[1], row, db, params);
    const lo = evaluateExpression(betweenMatch[2], row, db, params);
    const hi = evaluateExpression(betweenMatch[3], row, db, params);
    if (v === null || lo === null || hi === null) return false;
    return v >= lo && v <= hi;
  }

  const inMatch = cond.match(/^([\s\S]+?)\s+(NOT\s+)?IN\s*\(([\s\S]+)\)$/i);
  if (inMatch) {
    const val = evaluateExpression(inMatch[1], row, db, params);
    const negated = Boolean(inMatch[2]);
    const listVals = splitTopLevelCommas(inMatch[3]).map((x) => evaluateExpression(x, row, db, params));
    const found = listVals.some((x) => x == val);
    return negated ? !found : found;
  }

  const containingMatch = cond.match(/^([\s\S]+?)\s+(NOT\s+)?CONTAINING\s+([\s\S]+)$/i);
  if (containingMatch) {
    const left = String(evaluateExpression(containingMatch[1], row, db, params) ?? '').toLowerCase();
    const right = String(evaluateExpression(containingMatch[3], row, db, params) ?? '').toLowerCase();
    const ok = left.includes(right);
    return containingMatch[2] ? !ok : ok;
  }

  const startingMatch = cond.match(/^([\s\S]+?)\s+STARTING\s+WITH\s+([\s\S]+)$/i);
  if (startingMatch) {
    const left = String(evaluateExpression(startingMatch[1], row, db, params) ?? '');
    const right = String(evaluateExpression(startingMatch[2], row, db, params) ?? '');
    return left.startsWith(right);
  }

  const likeMatch = cond.match(/^([\s\S]+?)\s+(NOT\s+)?LIKE\s+([\s\S]+)$/i);
  if (likeMatch) {
    const left = String(evaluateExpression(likeMatch[1], row, db, params) ?? '');
    const pattern = String(evaluateExpression(likeMatch[3], row, db, params) ?? '');
    const regexStr = '^' + pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.') + '$';
    const ok = new RegExp(regexStr, 'i').test(left);
    return likeMatch[2] ? !ok : ok;
  }

  const cmpMatch = cond.match(/^([\s\S]+?)\s*(<>|!=|<=|>=|=|<|>)\s*([\s\S]+)$/);
  if (cmpMatch) {
    const left = evaluateExpression(cmpMatch[1], row, db, params);
    const op = cmpMatch[2];
    const right = evaluateExpression(cmpMatch[3], row, db, params);
    if (left === null || right === null) return false;
    const lNum = typeof left === 'number' ? left : Number(left);
    const rNum = typeof right === 'number' ? right : Number(right);
    const bothNumeric = !Number.isNaN(lNum) && !Number.isNaN(rNum) && left !== '' && right !== '';
    const a = bothNumeric ? lNum : String(left);
    const b = bothNumeric ? rNum : String(right);
    switch (op) {
      case '=':
        return a === b;
      case '<>':
      case '!=':
        return a !== b;
      case '<':
        return a < b;
      case '>':
        return a > b;
      case '<=':
        return a <= b;
      case '>=':
        return a >= b;
    }
  }

  return Boolean(evaluateExpression(cond, row, db, params));
}

function getSourceRows(
  db: FirebirdDatabase,
  sourceName: string
): { rows: RowRecord[]; columns: string[]; isTable: boolean; tableDef?: TableDef } {
  const upper = sourceName.toUpperCase();

  // Check selectable stored procedure call e.g. SP_RESUMO_CLIENTE(2) or SP_TOP_VENDEDORES
  const procCallMatch = sourceName.match(/^([A-Z0-9_$]+)(?:\s*\(([\s\S]*)\))?$/i);
  if (procCallMatch) {
    const pName = procCallMatch[1].toUpperCase();
    const proc = db.procedures.find((p) => p.name.toUpperCase() === pName);
    if (proc) {
      const argStr = procCallMatch[2] || '';
      const argVals = argStr.trim()
        ? splitTopLevelCommas(argStr).map((a) => evaluateExpression(a, {}, db))
        : [];
      const inParams = proc.params.filter((p) => p.direction === 'IN');
      const paramMap: Record<string, SqlValue> = {};
      inParams.forEach((p, idx) => {
        paramMap[p.name.toUpperCase()] = argVals[idx] ?? (p.defaultValue ? evaluateExpression(p.defaultValue, {}, db) : null);
      });
      const res = executeStoredProcedure(db, proc.name, paramMap);
      if (!res.success) throw new Error(res.error || 'Erro ao executar procedure.');
      return {
        rows: res.rows,
        columns: res.columns.map((c) => c.name),
        isTable: false,
      };
    }
  }

  const sysRows = getSystemTableRows(db, upper);
  if (sysRows) {
    const cols = sysRows.length > 0 ? Object.keys(sysRows[0]) : [];
    return { rows: sysRows, columns: cols, isTable: false };
  }

  const table = db.tables.find((t) => t.name.toUpperCase() === upper);
  if (table) {
    return {
      rows: table.rows.map((r) => ({ ...r })),
      columns: table.columns.map((c) => c.name),
      isTable: true,
      tableDef: table,
    };
  }

  const view = db.views.find((v) => v.name.toUpperCase() === upper);
  if (view) {
    const vRes = executeSql(db, view.sql);
    if (!vRes.success) throw new Error(vRes.error || `Erro na view ${view.name}`);
    return {
      rows: vRes.rows,
      columns: vRes.columns.map((c) => c.name),
      isTable: false,
    };
  }

  throw new Error(`Tabela ou objeto '${sourceName}' desconhecido (SQL error code = -204).`);
}

function prefixRow(row: RowRecord, alias: string): RowRecord {
  const out: RowRecord = {};
  for (const [k, v] of Object.entries(row)) {
    out[`${alias}.${k}`] = v;
    if (!(k in out)) out[k] = v;
  }
  return out;
}

function isAggregateExpr(expr: string): boolean {
  return /\b(COUNT|SUM|AVG|MIN|MAX)\s*\(/i.test(expr);
}

function evaluateAggregate(
  exprRaw: string,
  groupRows: RowRecord[],
  db: FirebirdDatabase,
  params?: Record<string, SqlValue>
): SqlValue {
  const expr = exprRaw.trim();

  // Support COALESCE(SUM(X), 0)
  const coalesceAgg = expr.match(/^COALESCE\s*\(([\s\S]+),\s*([\s\S]+)\)$/i);
  if (coalesceAgg && isAggregateExpr(coalesceAgg[1])) {
    const v = evaluateAggregate(coalesceAgg[1], groupRows, db, params);
    return v !== null && v !== undefined ? v : evaluateExpression(coalesceAgg[2], groupRows[0] || {}, db, params);
  }

  const m = expr.match(/^(COUNT|SUM|AVG|MIN|MAX)\s*\(([\s\S]*)\)$/i);
  if (!m) {
    return groupRows.length > 0 ? evaluateExpression(expr, groupRows[0], db, params) : null;
  }
  const fn = m[1].toUpperCase();
  const inner = m[2].trim();

  if (fn === 'COUNT') {
    if (inner === '*') return groupRows.length;
    const distinct = /^DISTINCT\s+/i.test(inner);
    const colExpr = inner.replace(/^DISTINCT\s+/i, '');
    const vals = groupRows
      .map((r) => evaluateExpression(colExpr, r, db, params))
      .filter((v) => v !== null && v !== undefined);
    return distinct ? new Set(vals.map(String)).size : vals.length;
  }

  const vals = groupRows
    .map((r) => evaluateExpression(inner, r, db, params))
    .filter((v) => v !== null && v !== undefined);

  if (vals.length === 0) return null;

  if (fn === 'SUM') {
    const total = vals.reduce<number>((acc, v) => acc + Number(v), 0);
    return Number(total.toFixed(2));
  }
  if (fn === 'AVG') {
    const total = vals.reduce<number>((acc, v) => acc + Number(v), 0);
    return Number((total / vals.length).toFixed(2));
  }
  if (fn === 'MIN') {
    return vals.reduce((min, v) => (v < min ? v : min), vals[0]);
  }
  if (fn === 'MAX') {
    return vals.reduce((max, v) => (v > max ? v : max), vals[0]);
  }
  return null;
}

function buildExecutionPlan(
  tablesInvolved: { name: string; alias: string; tableDef?: TableDef }[],
  whereClause: string,
  orderClause: string,
  hasGroupBy: boolean
): { plan: ExecutionPlan; perfStats: TablePerfStat[] } {
  const naturalScans: string[] = [];
  const indexedScans: { table: string; index: string }[] = [];
  const planParts: string[] = [];
  const hints: string[] = [];
  const perfStats: TablePerfStat[] = [];

  for (const t of tablesInvolved) {
    const rowCount = t.tableDef ? t.tableDef.rows.length : 1;
    const matchedIdx = t.tableDef?.indices.find(
      (idx) =>
        idx.active &&
        idx.columns.some((col) => new RegExp(`\\b${col}\\b`, 'i').test(whereClause))
    );

    if (matchedIdx) {
      indexedScans.push({ table: t.name, index: matchedIdx.name });
      planParts.push(`${t.alias.toUpperCase()} INDEX (${matchedIdx.name})`);
      perfStats.push({
        tableName: t.name,
        indexedReads: Math.max(1, Math.ceil(rowCount * 0.35)),
        nonIndexedReads: 0,
        inserts: 0,
        updates: 0,
        deletes: 0,
      });
    } else {
      naturalScans.push(t.name);
      planParts.push(`${t.alias.toUpperCase()} NATURAL`);
      perfStats.push({
        tableName: t.name,
        indexedReads: 0,
        nonIndexedReads: rowCount,
        inserts: 0,
        updates: 0,
        deletes: 0,
      });
      if (whereClause && t.tableDef) {
        hints.push(`Tabela ${t.name} executou leitura NATURAL. Considere criar um índice para as colunas filtradas no WHERE.`);
      }
    }
  }

  let planText =
    planParts.length > 1
      ? `PLAN JOIN (${planParts.join(', ')})`
      : `PLAN (${planParts[0] || 'RDB$DATABASE NATURAL'})`;
  if (hasGroupBy || orderClause) {
    planText = `PLAN SORT (${planText.replace(/^PLAN\s+/, '')})`;
  }

  if (hints.length === 0) {
    hints.push('Plano otimizado: utilização adequada de índices sem gargalos aparentes.');
  }

  const estimatedCost = Number(
    (
      naturalScans.length * 12.4 +
      indexedScans.length * 1.8 +
      (orderClause ? 2.5 : 0) +
      (hasGroupBy ? 3.2 : 0)
    ).toFixed(2)
  );

  return {
    plan: { planText, naturalScans, indexedScans, estimatedCost, hints },
    perfStats,
  };
}

function executeSelect(
  db: FirebirdDatabase,
  sql: string,
  params?: Record<string, SqlValue>
): QueryResult {
  const t0 = performance.now();

  // Extract FIRST n / SKIP m / DISTINCT
  let body = sql.replace(/^SELECT\s+/i, '').trim();
  let firstLimit: number | null = null;
  let skipOffset = 0;
  let distinct = false;

  const firstMatch = body.match(/^FIRST\s+(\d+)\s+/i);
  if (firstMatch) {
    firstLimit = Number(firstMatch[1]);
    body = body.slice(firstMatch[0].length);
  }
  const skipMatch = body.match(/^SKIP\s+(\d+)\s+/i);
  if (skipMatch) {
    skipOffset = Number(skipMatch[1]);
    body = body.slice(skipMatch[0].length);
  }
  if (/^DISTINCT\s+/i.test(body)) {
    distinct = true;
    body = body.replace(/^DISTINCT\s+/i, '');
  }

  // Locate top-level FROM
  const fromIdx = findTopLevelKeyword(body, 'FROM');
  if (fromIdx === -1) {
    // Allow SELECT GEN_ID(...) or SELECT 1+1 without FROM (Firebird uses FROM RDB$DATABASE, support both)
    const selectCols = splitTopLevelCommas(body);
    const outRow: RowRecord = {};
    const cols: { name: string; dataType: string }[] = [];
    selectCols.forEach((colExpr, idx) => {
      const { expr, alias } = parseSelectColumn(colExpr, idx);
      const val = evaluateExpression(expr, {}, db, params);
      outRow[alias] = val;
      cols.push({ name: alias, dataType: inferType(val) });
    });
    const dur = Number(Math.max(0.4, performance.now() - t0).toFixed(2));
    return {
      success: true,
      statementType: 'SELECT',
      columns: cols,
      rows: [outRow],
      rowsAffected: 1,
      message: '1 registro retornado.',
      durationMs: dur,
      prepareMs: 0.3,
      plan: {
        planText: 'PLAN (RDB$DATABASE NATURAL)',
        naturalScans: ['RDB$DATABASE'],
        indexedScans: [],
        estimatedCost: 0.5,
        hints: ['Expressão escalar avaliada diretamente.'],
      },
      perfStats: [],
    };
  }

  const selectPart = body.slice(0, fromIdx).trim();
  let rest = body.slice(fromIdx + 4).trim();

  // Extract trailing clauses: ROWS, ORDER BY, HAVING, GROUP BY, WHERE
  let rowsClause = '';
  let orderClause = '';
  let havingClause = '';
  let groupClause = '';
  let whereClause = '';

  const rowsIdx = findTopLevelKeyword(rest, 'ROWS');
  if (rowsIdx !== -1) {
    rowsClause = rest.slice(rowsIdx + 4).trim();
    rest = rest.slice(0, rowsIdx).trim();
  }
  const orderIdx = findTopLevelKeyword(rest, 'ORDER BY');
  if (orderIdx !== -1) {
    orderClause = rest.slice(orderIdx + 8).trim();
    rest = rest.slice(0, orderIdx).trim();
  }
  const havingIdx = findTopLevelKeyword(rest, 'HAVING');
  if (havingIdx !== -1) {
    havingClause = rest.slice(havingIdx + 6).trim();
    rest = rest.slice(0, havingIdx).trim();
  }
  const groupIdx = findTopLevelKeyword(rest, 'GROUP BY');
  if (groupIdx !== -1) {
    groupClause = rest.slice(groupIdx + 8).trim();
    rest = rest.slice(0, groupIdx).trim();
  }
  const whereIdx = findTopLevelKeyword(rest, 'WHERE');
  if (whereIdx !== -1) {
    whereClause = rest.slice(whereIdx + 5).trim();
    rest = rest.slice(0, whereIdx).trim();
  }

  // Parse FROM + JOINs
  const joinRegex = /\b(INNER\s+JOIN|LEFT\s+(?:OUTER\s+)?JOIN|RIGHT\s+(?:OUTER\s+)?JOIN|FULL\s+(?:OUTER\s+)?JOIN|CROSS\s+JOIN|JOIN)\b/gi;
  const joinTokens: { type: string; index: number; length: number }[] = [];
  let jm: RegExpExecArray | null;
  while ((jm = joinRegex.exec(rest)) !== null) {
    joinTokens.push({ type: jm[1].toUpperCase(), index: jm.index, length: jm[0].length });
  }

  const baseFromRaw = joinTokens.length > 0 ? rest.slice(0, joinTokens[0].index).trim() : rest.trim();
  const baseTableRef = parseTableRef(baseFromRaw);
  const baseSrc = getSourceRows(db, baseTableRef.source);
  const tablesInvolved: { name: string; alias: string; tableDef?: TableDef }[] = [
    { name: baseTableRef.name, alias: baseTableRef.alias, tableDef: baseSrc.tableDef },
  ];

  let combinedRows: RowRecord[] = baseSrc.rows.map((r) => prefixRow(r, baseTableRef.alias));

  for (let ji = 0; ji < joinTokens.length; ji++) {
    const start = joinTokens[ji].index + joinTokens[ji].length;
    const end = ji + 1 < joinTokens.length ? joinTokens[ji + 1].index : rest.length;
    const segment = rest.slice(start, end).trim();
    const joinType = joinTokens[ji].type;

    const onIdx = findTopLevelKeyword(segment, 'ON');
    const targetRaw = onIdx !== -1 ? segment.slice(0, onIdx).trim() : segment;
    const onCondition = onIdx !== -1 ? segment.slice(onIdx + 2).trim() : '';

    const rightRef = parseTableRef(targetRaw);
    const rightSrc = getSourceRows(db, rightRef.source);
    tablesInvolved.push({ name: rightRef.name, alias: rightRef.alias, tableDef: rightSrc.tableDef });

    const nextRows: RowRecord[] = [];
    const nullRight: RowRecord = {};
    for (const c of rightSrc.columns) {
      nullRight[`${rightRef.alias}.${c}`] = null;
    }

    if (joinType.startsWith('RIGHT')) {
      for (const rr of rightSrc.rows) {
        const prefixedR = prefixRow(rr, rightRef.alias);
        let matched = false;
        for (const lr of combinedRows) {
          const merged = { ...lr, ...prefixedR };
          if (!onCondition || evaluateCondition(onCondition, merged, db, params)) {
            nextRows.push(merged);
            matched = true;
          }
        }
        if (!matched) {
          nextRows.push({ ...prefixedR });
        }
      }
    } else {
      for (const lr of combinedRows) {
        let matched = false;
        for (const rr of rightSrc.rows) {
          const prefixedR = prefixRow(rr, rightRef.alias);
          const merged = { ...lr, ...prefixedR };
          if (!onCondition || evaluateCondition(onCondition, merged, db, params)) {
            nextRows.push(merged);
            matched = true;
          }
        }
        if (!matched && (joinType.startsWith('LEFT') || joinType.startsWith('FULL'))) {
          nextRows.push({ ...lr, ...nullRight });
        }
      }
    }

    combinedRows = nextRows;
  }

  // Filter WHERE
  if (whereClause) {
    combinedRows = combinedRows.filter((r) => evaluateCondition(whereClause, r, db, params));
  }

  // Parse SELECT list
  const rawSelectItems = splitTopLevelCommas(selectPart);
  const hasAgg = rawSelectItems.some((item) => isAggregateExpr(item)) || Boolean(groupClause);

  let projectedRows: RowRecord[] = [];
  let outputColumns: { name: string; dataType: string }[] = [];

  if (hasAgg) {
    const groupExprs = groupClause ? splitTopLevelCommas(groupClause) : [];
    const groups = new Map<string, RowRecord[]>();

    if (groupExprs.length === 0) {
      groups.set('__ALL__', combinedRows);
    } else {
      for (const r of combinedRows) {
        const key = groupExprs.map((ge) => String(evaluateExpression(ge, r, db, params) ?? '__NULL__')).join('||');
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key)!.push(r);
      }
    }

    const colSpecs = rawSelectItems.map((item, idx) => parseSelectColumn(item, idx));
    for (const [, gRows] of groups.entries()) {
      const outRow: RowRecord = {};
      for (const spec of colSpecs) {
        outRow[spec.alias] = isAggregateExpr(spec.expr)
          ? evaluateAggregate(spec.expr, gRows, db, params)
          : gRows.length > 0
            ? evaluateExpression(spec.expr, gRows[0], db, params)
            : null;
      }
      if (!havingClause || evaluateCondition(havingClause, outRow, db, params)) {
        projectedRows.push(outRow);
      }
    }
    outputColumns = colSpecs.map((spec) => ({
      name: spec.alias,
      dataType: inferType(projectedRows[0]?.[spec.alias] ?? null),
    }));
  } else {
    // Expand * or alias.*
    const expandedSpecs: { expr: string; alias: string }[] = [];
    for (let i = 0; i < rawSelectItems.length; i++) {
      const item = rawSelectItems[i].trim();
      if (item === '*') {
        for (const t of tablesInvolved) {
          const srcCols = t.tableDef
            ? t.tableDef.columns.map((c) => c.name)
            : Object.keys(combinedRows[0] || {})
                .filter((k) => k.startsWith(`${t.alias}.`))
                .map((k) => k.slice(t.alias.length + 1));
          for (const col of srcCols) {
            expandedSpecs.push({ expr: `${t.alias}.${col}`, alias: col });
          }
        }
      } else if (/^[A-Z0-9_$]+\.\*$/i.test(item)) {
        const al = item.split('.')[0];
        const t = tablesInvolved.find((x) => x.alias.toUpperCase() === al.toUpperCase());
        const srcCols = t?.tableDef ? t.tableDef.columns.map((c) => c.name) : [];
        for (const col of srcCols) {
          expandedSpecs.push({ expr: `${al}.${col}`, alias: col });
        }
      } else {
        expandedSpecs.push(parseSelectColumn(item, i));
      }
    }

    // Deduplicate alias names
    const seen = new Map<string, number>();
    const uniqueSpecs = expandedSpecs.map((s) => {
      const count = seen.get(s.alias) || 0;
      seen.set(s.alias, count + 1);
      return count === 0 ? s : { ...s, alias: `${s.alias}_${count}` };
    });

    projectedRows = combinedRows.map((r) => {
      const out: RowRecord = {};
      for (const spec of uniqueSpecs) {
        out[spec.alias] = evaluateExpression(spec.expr, r, db, params);
      }
      return out;
    });

    outputColumns = uniqueSpecs.map((spec) => ({
      name: spec.alias,
      dataType: inferColumnDataType(spec.expr, tablesInvolved, projectedRows[0]?.[spec.alias] ?? null),
    }));
  }

  // DISTINCT
  if (distinct) {
    const uniq = new Set<string>();
    projectedRows = projectedRows.filter((r) => {
      const sig = JSON.stringify(r);
      if (uniq.has(sig)) return false;
      uniq.add(sig);
      return true;
    });
  }

  // ORDER BY
  if (orderClause) {
    const orderItems = splitTopLevelCommas(orderClause).map((part) => {
      const desc = /\s+DESC$/i.test(part);
      const colExpr = part.replace(/\s+(ASC|DESC)$/i, '').trim();
      return { colExpr, desc };
    });
    projectedRows.sort((a, b) => {
      for (const oi of orderItems) {
        let va: SqlValue;
        let vb: SqlValue;
        if (/^\d+$/.test(oi.colExpr)) {
          const idx = Number(oi.colExpr) - 1;
          const colName = outputColumns[idx]?.name;
          va = colName ? a[colName] : null;
          vb = colName ? b[colName] : null;
        } else {
          va = resolveColumnValue(oi.colExpr, a) ?? evaluateExpression(oi.colExpr, a, db, params);
          vb = resolveColumnValue(oi.colExpr, b) ?? evaluateExpression(oi.colExpr, b, db, params);
        }
        if (va === vb) continue;
        if (va === null || va === undefined) return oi.desc ? 1 : -1;
        if (vb === null || vb === undefined) return oi.desc ? -1 : 1;
        const cmp = va < vb ? -1 : 1;
        return oi.desc ? -cmp : cmp;
      }
      return 0;
    });
  }

  // ROWS a TO b (Firebird pagination syntax)
  if (rowsClause) {
    const toMatch = rowsClause.match(/^(\d+)\s+TO\s+(\d+)$/i);
    if (toMatch) {
      const start = Math.max(0, Number(toMatch[1]) - 1);
      const end = Number(toMatch[2]);
      projectedRows = projectedRows.slice(start, end);
    } else if (/^\d+$/.test(rowsClause)) {
      projectedRows = projectedRows.slice(0, Number(rowsClause));
    }
  } else {
    if (skipOffset > 0) projectedRows = projectedRows.slice(skipOffset);
    if (firstLimit !== null) projectedRows = projectedRows.slice(0, firstLimit);
  }

  const { plan, perfStats } = buildExecutionPlan(tablesInvolved, whereClause, orderClause, Boolean(groupClause));
  const durationMs = Number(Math.max(0.6, performance.now() - t0).toFixed(2));

  return {
    success: true,
    statementType: 'SELECT',
    columns: outputColumns,
    rows: projectedRows,
    rowsAffected: projectedRows.length,
    message: `${projectedRows.length} registro(s) retornado(s).`,
    durationMs,
    prepareMs: Number((durationMs * 0.25).toFixed(2)),
    plan,
    perfStats,
  };
}

function parseTableRef(raw: string): { source: string; name: string; alias: string } {
  const procMatch = raw.match(/^([A-Z0-9_$]+\s*\([\s\S]*\))(?:\s+(?:AS\s+)?([A-Z0-9_$]+))?$/i);
  if (procMatch) {
    const source = procMatch[1].trim();
    const name = source.split('(')[0].trim().toUpperCase();
    const alias = (procMatch[2] || name).toUpperCase();
    return { source, name, alias };
  }
  const parts = raw.trim().split(/\s+/);
  const name = parts[0].replace(/"/g, '').toUpperCase();
  let alias = name;
  if (parts.length === 2) alias = parts[1].replace(/"/g, '').toUpperCase();
  else if (parts.length >= 3 && parts[1].toUpperCase() === 'AS') alias = parts[2].replace(/"/g, '').toUpperCase();
  return { source: name, name, alias };
}

function parseSelectColumn(raw: string, index: number): { expr: string; alias: string } {
  const asMatch = raw.match(/^([\s\S]+?)\s+AS\s+"?([A-Z0-9_$]+)"?$/i);
  if (asMatch) {
    return { expr: asMatch[1].trim(), alias: asMatch[2].toUpperCase() };
  }
  // Implicit alias: "c.NOME CLIENTE"
  const implicit = raw.match(/^([A-Z0-9_$.]+)\s+"?([A-Z0-9_$]+)"?$/i);
  if (implicit && !['ASC', 'DESC', 'END'].includes(implicit[2].toUpperCase())) {
    return { expr: implicit[1].trim(), alias: implicit[2].toUpperCase() };
  }
  const simpleCol = raw.trim().match(/^(?:[A-Z0-9_$]+\.)?"?([A-Z0-9_$]+)"?$/i);
  if (simpleCol) {
    return { expr: raw.trim(), alias: simpleCol[1].toUpperCase() };
  }
  return { expr: raw.trim(), alias: `COL_${index + 1}` };
}

function inferType(val: SqlValue): string {
  if (typeof val === 'number') return Number.isInteger(val) ? 'INTEGER' : 'NUMERIC(15,2)';
  if (typeof val === 'boolean') return 'BOOLEAN';
  if (typeof val === 'string') return 'VARCHAR';
  return 'VARCHAR';
}

function inferColumnDataType(
  expr: string,
  tables: { name: string; alias: string; tableDef?: TableDef }[],
  sampleVal: SqlValue
): string {
  const parts = expr.split('.');
  const colName = parts[parts.length - 1].replace(/"/g, '').toUpperCase();
  for (const t of tables) {
    const c = t.tableDef?.columns.find((col) => col.name.toUpperCase() === colName);
    if (c) return c.dataType;
  }
  return inferType(sampleVal);
}

function findTopLevelKeyword(sql: string, keyword: string): number {
  const upper = sql.toUpperCase();
  const len = keyword.length;
  let depth = 0;
  let inSingle = false;

  for (let i = 0; i <= sql.length - len; i++) {
    const ch = sql[i];
    if (ch === "'") {
      if (inSingle && sql[i + 1] === "'") {
        i++;
        continue;
      }
      inSingle = !inSingle;
      continue;
    }
    if (!inSingle && ch === '(') depth++;
    if (!inSingle && ch === ')') depth--;

    if (!inSingle && depth === 0 && upper.slice(i, i + len) === keyword) {
      const before = i === 0 || /[\s)]/.test(sql[i - 1]);
      const after = i + len === sql.length || /[\s(]/.test(sql[i + len]);
      if (before && after) return i;
    }
  }
  return -1;
}

/** Fire table BEFORE/AFTER triggers (handles GEN_ID auto-increment and audit inserts) */
function fireTriggers(
  db: FirebirdDatabase,
  tableName: string,
  timing: 'BEFORE' | 'AFTER',
  event: 'INSERT' | 'UPDATE' | 'DELETE',
  newRow: RowRecord
) {
  const matching = db.triggers
    .filter(
      (t) =>
        t.active &&
        t.tableName?.toUpperCase() === tableName.toUpperCase() &&
        t.timing === timing &&
        t.events.includes(event)
    )
    .sort((a, b) => a.position - b.position);

  for (const trg of matching) {
    // Handle NEW.COL = GEN_ID(GEN_NAME, 1)
    const genAssigns = trg.body.matchAll(/NEW\.([A-Z0-9_$]+)\s*=\s*GEN_ID\s*\(\s*([A-Z0-9_$]+)\s*,\s*(\d+)\s*\)/gi);
    for (const m of genAssigns) {
      const col = m[1].toUpperCase();
      const genName = m[2].toUpperCase();
      const inc = Number(m[3]);
      if (newRow[col] === null || newRow[col] === undefined) {
        const gen = db.generators.find((g) => g.name.toUpperCase() === genName);
        if (gen) {
          gen.value += inc;
          newRow[col] = gen.value;
        }
      }
    }

    // Handle NEW.COL = CURRENT_TIMESTAMP
    const tsAssigns = trg.body.matchAll(/NEW\.([A-Z0-9_$]+)\s*=\s*CURRENT_TIMESTAMP/gi);
    for (const m of tsAssigns) {
      const col = m[1].toUpperCase();
      if (newRow[col] === null || newRow[col] === undefined) {
        newRow[col] = nowTimestamp();
      }
    }

    // Handle AFTER INSERT/UPDATE audit log insert
    if (timing === 'AFTER' && /INSERT\s+INTO\s+AUDITORIA_LOG/i.test(trg.body)) {
      const auditTable = db.tables.find((t) => t.name === 'AUDITORIA_LOG');
      const auditGen = db.generators.find((g) => g.name === 'GEN_AUDITORIA_ID');
      if (auditTable) {
        const nextId = auditGen ? ++auditGen.value : auditTable.rows.length + 1;
        const pkVal = newRow.ID ?? Object.values(newRow)[0] ?? '?';
        auditTable.rows.push({
          ID: nextId,
          TABELA: tableName.toUpperCase(),
          OPERACAO: event,
          CHAVE_REGISTRO: String(pkVal),
          USUARIO: db.username,
          DATA_EVENTO: nowTimestamp(),
          DETALHES: `Disparado pela trigger ${trg.name}`,
        });
      }
    }
  }
}

/** Execute a Firebird Stored Procedure (both PSQL SELECT/UPDATE/SUSPEND and FOR SELECT) */
export function executeStoredProcedure(
  dbInput: FirebirdDatabase,
  procName: string,
  inputParams: Record<string, SqlValue>
): QueryResult {
  const t0 = performance.now();
  const db = cloneDb(dbInput);
  const proc = db.procedures.find((p) => p.name.toUpperCase() === procName.toUpperCase());
  if (!proc) {
    return {
      success: false,
      statementType: 'EXEC_PROC',
      columns: [],
      rows: [],
      rowsAffected: 0,
      message: '',
      error: `Procedure '${procName}' não encontrada.`,
      iscErrorCode: '335544569',
      sqlState: '42000',
      durationMs: 0.5,
      prepareMs: 0.2,
      perfStats: [],
    };
  }

  const vars: Record<string, SqlValue> = {};
  for (const p of proc.params) {
    const up = p.name.toUpperCase();
    if (p.direction === 'IN') {
      vars[up] =
        up in inputParams
          ? inputParams[up]
          : p.defaultValue
            ? evaluateExpression(p.defaultValue, {}, db)
            : null;
    } else {
      vars[up] = null;
    }
  }

  const outParams = proc.params.filter((p) => p.direction === 'OUT');
  const outputRows: RowRecord[] = [];
  let mutated = false;

  try {
    const body = stripSqlComments(proc.body);

    // Check FOR SELECT ... INTO ... DO BEGIN SUSPEND; END pattern
    const forSelectMatch = body.match(/FOR\s+(SELECT[\s\S]+?)\s+INTO\s+([\s\S]+?)\s+DO\s+BEGIN([\s\S]+?)END/i);
    if (forSelectMatch) {
      const selSql = forSelectMatch[1].trim();
      const intoVars = splitTopLevelCommas(forSelectMatch[2]).map((v) => v.trim().replace(/^:/, '').toUpperCase());
      const res = executeSelect(db, selSql, vars);
      if (!res.success) throw new Error(res.error);
      for (const r of res.rows) {
        const vals = Object.values(r);
        intoVars.forEach((vn, idx) => {
          vars[vn] = vals[idx] ?? null;
        });
        const outRow: RowRecord = {};
        for (const op of outParams) outRow[op.name] = vars[op.name.toUpperCase()] ?? null;
        outputRows.push(outRow);
      }
    } else {
      // Execute sequential PSQL statements inside BEGIN ... END
      const beginIdx = body.toUpperCase().indexOf('BEGIN');
      const endIdx = body.toUpperCase().lastIndexOf('END');
      const inner = beginIdx >= 0 && endIdx > beginIdx ? body.slice(beginIdx + 5, endIdx) : body;
      const stmts = inner
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean);

      for (const st of stmts) {
        // IF (...) THEN EXCEPTION ...
        const ifExc = st.match(/^IF\s*\(([\s\S]+)\)\s*THEN\s+EXCEPTION\s+([A-Z0-9_$]+)/i);
        if (ifExc) {
          if (evaluateCondition(ifExc[1], vars, db, vars)) {
            const exc = db.exceptions.find((e) => e.name.toUpperCase() === ifExc[2].toUpperCase());
            throw new Error(`Exception ${ifExc[2]}: ${exc ? exc.message : 'Exceção disparada na procedure.'}`);
          }
          continue;
        }

        // SELECT ... INTO :v1, :v2
        const selInto = st.match(/^(SELECT[\s\S]+?)\s+INTO\s+([\s\S]+)$/i);
        if (selInto) {
          const res = executeSelect(db, selInto[1].trim(), vars);
          if (!res.success) throw new Error(res.error);
          const intoVars = splitTopLevelCommas(selInto[2]).map((v) => v.trim().replace(/^:/, '').toUpperCase());
          const firstRow = res.rows[0];
          intoVars.forEach((vn, idx) => {
            vars[vn] = firstRow ? Object.values(firstRow)[idx] ?? null : null;
          });
          continue;
        }

        // UPDATE / INSERT / DELETE inside PSQL
        if (/^(UPDATE|INSERT|DELETE)\b/i.test(st)) {
          const resolvedSql = st.replace(/:([A-Z0-9_$]+)/gi, (_, vn: string) => {
            const val = vars[vn.toUpperCase()];
            if (val === null || val === undefined) return 'NULL';
            return typeof val === 'number' ? String(val) : `'${String(val).replace(/'/g, "''")}'`;
          });
          const dmlRes = executeSql(db, resolvedSql);
          if (!dmlRes.success) throw new Error(dmlRes.error);
          if (dmlRes.mutatedDatabase) {
            Object.assign(db, dmlRes.mutatedDatabase);
            mutated = true;
          }
          continue;
        }

        // SUSPEND
        if (/^SUSPEND$/i.test(st)) {
          const outRow: RowRecord = {};
          for (const op of outParams) outRow[op.name] = vars[op.name.toUpperCase()] ?? null;
          outputRows.push(outRow);
          continue;
        }

        // Assignment VAR = EXPR
        const assignMatch = st.match(/^([A-Z0-9_$]+)\s*=\s*([\s\S]+)$/i);
        if (assignMatch) {
          vars[assignMatch[1].toUpperCase()] = evaluateExpression(assignMatch[2], vars, db, vars);
        }
      }
    }

    if (outputRows.length === 0 && outParams.length > 0) {
      const outRow: RowRecord = {};
      for (const op of outParams) outRow[op.name] = vars[op.name.toUpperCase()] ?? null;
      outputRows.push(outRow);
    }

    const dur = Number(Math.max(0.8, performance.now() - t0).toFixed(2));
    return {
      success: true,
      statementType: 'EXEC_PROC',
      columns: outParams.map((p) => ({ name: p.name, dataType: p.dataType })),
      rows: outputRows,
      rowsAffected: outputRows.length,
      message: `Procedure ${proc.name} executada com sucesso (${outputRows.length} linha(s) de retorno).`,
      durationMs: dur,
      prepareMs: 0.3,
      perfStats: [],
      mutatedDatabase: mutated ? db : undefined,
    };
  } catch (err) {
    return {
      success: false,
      statementType: 'EXEC_PROC',
      columns: [],
      rows: [],
      rowsAffected: 0,
      message: '',
      error: err instanceof Error ? err.message : String(err),
      iscErrorCode: '335544517',
      sqlState: 'HY000',
      durationMs: Number(Math.max(0.5, performance.now() - t0).toFixed(2)),
      prepareMs: 0.2,
      perfStats: [],
    };
  }
}

/** Main SQL statement executor supporting SELECT, DML, DDL, and Firebird commands */
export function executeSql(dbInput: FirebirdDatabase, rawSql: string): QueryResult {
  const t0 = performance.now();
  const cleanSql = stripSqlComments(rawSql).replace(/;+\s*$/, '').trim();
  if (!cleanSql) {
    return {
      success: false,
      statementType: 'SELECT',
      columns: [],
      rows: [],
      rowsAffected: 0,
      message: '',
      error: 'Comando SQL vazio.',
      durationMs: 0,
      prepareMs: 0,
      perfStats: [],
    };
  }

  try {
    // SELECT
    if (/^SELECT\b/i.test(cleanSql)) {
      return executeSelect(dbInput, cleanSql);
    }

    // Transaction directives
    if (/^(COMMIT|ROLLBACK|SET\s+TRANSACTION)(\s+WORK|\s+RETAINING)?$/i.test(cleanSql)) {
      return {
        success: true,
        statementType: 'TRANSACTION',
        columns: [],
        rows: [],
        rowsAffected: 0,
        message: `Comando de transação executado: ${cleanSql.toUpperCase()}.`,
        durationMs: 0.3,
        prepareMs: 0.1,
        perfStats: [],
      };
    }

    // EXECUTE PROCEDURE
    const execProcMatch = cleanSql.match(/^EXECUTE\s+PROCEDURE\s+([A-Z0-9_$]+)(?:\s*\(([\s\S]*)\))?$/i);
    if (execProcMatch) {
      const procName = execProcMatch[1].toUpperCase();
      const proc = dbInput.procedures.find((p) => p.name.toUpperCase() === procName);
      if (!proc) throw new Error(`Procedure '${procName}' não encontrada.`);
      const argVals = execProcMatch[2]?.trim()
        ? splitTopLevelCommas(execProcMatch[2]).map((a) => evaluateExpression(a, {}, dbInput))
        : [];
      const inParams = proc.params.filter((p) => p.direction === 'IN');
      const map: Record<string, SqlValue> = {};
      inParams.forEach((p, idx) => {
        if (idx < argVals.length) map[p.name.toUpperCase()] = argVals[idx];
      });
      return executeStoredProcedure(dbInput, procName, map);
    }

    const db = cloneDb(dbInput);
    db.nextTransaction += 1;

    // INSERT INTO
    const insertMatch = cleanSql.match(
      /^INSERT\s+INTO\s+"?([A-Z0-9_$]+)"?\s*(?:\(([^)]+)\))?\s+VALUES\s*\(([\s\S]+)\)$/i
    );
    if (insertMatch) {
      const tableName = insertMatch[1].toUpperCase();
      const table = db.tables.find((t) => t.name.toUpperCase() === tableName);
      if (!table) throw new Error(`Tabela '${tableName}' não encontrada.`);

      const targetCols = insertMatch[2]
        ? splitTopLevelCommas(insertMatch[2]).map((c) => c.replace(/"/g, '').trim().toUpperCase())
        : table.columns.map((c) => c.name);
      const rawVals = splitTopLevelCommas(insertMatch[3]);
      if (targetCols.length !== rawVals.length) {
        throw new Error(`Número de colunas (${targetCols.length}) difere do número de valores (${rawVals.length}).`);
      }

      const newRow: RowRecord = {};
      for (const col of table.columns) {
        newRow[col.name] = col.defaultValue ? evaluateExpression(col.defaultValue, {}, db) : null;
      }
      targetCols.forEach((cName, idx) => {
        const colDef = table.columns.find((c) => c.name.toUpperCase() === cName);
        if (!colDef) throw new Error(`Coluna '${cName}' não existe na tabela '${tableName}'.`);
        newRow[colDef.name] = evaluateExpression(rawVals[idx], newRow, db);
      });

      fireTriggers(db, table.name, 'BEFORE', 'INSERT', newRow);

      // Validate NOT NULL & PK uniqueness
      for (const col of table.columns) {
        if (col.notNull && (newRow[col.name] === null || newRow[col.name] === undefined)) {
          throw new Error(`Violação NOT NULL na coluna '${col.name}' da tabela '${table.name}'.`);
        }
      }
      const pkCon = table.constraints.find((c) => c.type === 'PRIMARY KEY');
      if (pkCon) {
        const dup = table.rows.some((r) => pkCon.columns.every((c) => r[c] === newRow[c]));
        if (dup) throw new Error(`Violação de chave primária '${pkCon.name}' na tabela '${table.name}'.`);
      }

      table.rows.push(newRow);
      fireTriggers(db, table.name, 'AFTER', 'INSERT', newRow);

      return {
        success: true,
        statementType: 'INSERT',
        columns: [],
        rows: [],
        rowsAffected: 1,
        message: `1 registro inserido em ${table.name}.`,
        durationMs: Number(Math.max(0.7, performance.now() - t0).toFixed(2)),
        prepareMs: 0.2,
        perfStats: [{ tableName: table.name, indexedReads: 0, nonIndexedReads: 0, inserts: 1, updates: 0, deletes: 0 }],
        mutatedDatabase: db,
      };
    }

    // UPDATE
    const updateMatch = cleanSql.match(/^UPDATE\s+"?([A-Z0-9_$]+)"?\s+SET\s+([\s\S]+?)(?:\s+WHERE\s+([\s\S]+))?$/i);
    if (updateMatch) {
      const tableName = updateMatch[1].toUpperCase();
      const table = db.tables.find((t) => t.name.toUpperCase() === tableName);
      if (!table) throw new Error(`Tabela '${tableName}' não encontrada.`);

      const assignments = splitTopLevelCommas(updateMatch[2]).map((a) => {
        const eqIdx = a.indexOf('=');
        if (eqIdx === -1) throw new Error(`Atribuição inválida em UPDATE: ${a}`);
        return { col: a.slice(0, eqIdx).replace(/"/g, '').trim().toUpperCase(), expr: a.slice(eqIdx + 1).trim() };
      });
      const whereClause = updateMatch[3]?.trim() || '';

      let count = 0;
      for (const row of table.rows) {
        if (!whereClause || evaluateCondition(whereClause, row, db)) {
          for (const asg of assignments) {
            const colDef = table.columns.find((c) => c.name.toUpperCase() === asg.col);
            if (!colDef) throw new Error(`Coluna '${asg.col}' não existe em '${table.name}'.`);
            row[colDef.name] = evaluateExpression(asg.expr, row, db);
          }
          fireTriggers(db, table.name, 'AFTER', 'UPDATE', row);
          count++;
        }
      }

      return {
        success: true,
        statementType: 'UPDATE',
        columns: [],
        rows: [],
        rowsAffected: count,
        message: `${count} registro(s) atualizado(s) em ${table.name}.`,
        durationMs: Number(Math.max(0.8, performance.now() - t0).toFixed(2)),
        prepareMs: 0.25,
        perfStats: [
          { tableName: table.name, indexedReads: whereClause ? count : 0, nonIndexedReads: whereClause ? 0 : table.rows.length, inserts: 0, updates: count, deletes: 0 },
        ],
        mutatedDatabase: db,
      };
    }

    // DELETE
    const deleteMatch = cleanSql.match(/^DELETE\s+FROM\s+"?([A-Z0-9_$]+)"?(?:\s+WHERE\s+([\s\S]+))?$/i);
    if (deleteMatch) {
      const tableName = deleteMatch[1].toUpperCase();
      const table = db.tables.find((t) => t.name.toUpperCase() === tableName);
      if (!table) throw new Error(`Tabela '${tableName}' não encontrada.`);
      const whereClause = deleteMatch[2]?.trim() || '';

      const before = table.rows.length;
      const kept: RowRecord[] = [];
      for (const row of table.rows) {
        if (whereClause && !evaluateCondition(whereClause, row, db)) {
          kept.push(row);
        } else {
          // Check FK references
          for (const other of db.tables) {
            for (const fk of other.constraints) {
              if (fk.type === 'FOREIGN KEY' && fk.refTable === table.name && fk.onDelete !== 'CASCADE') {
                const refCol = fk.refColumns?.[0] || 'ID';
                const fkCol = fk.columns[0];
                if (other.rows.some((or) => or[fkCol] === row[refCol])) {
                  throw new Error(
                    `Violação de integridade referencial (${fk.name}): registro referenciado em ${other.name}.`
                  );
                }
              }
            }
          }
        }
      }
      const deleted = before - kept.length;
      table.rows = kept;

      return {
        success: true,
        statementType: 'DELETE',
        columns: [],
        rows: [],
        rowsAffected: deleted,
        message: `${deleted} registro(s) excluído(s) de ${table.name}.`,
        durationMs: Number(Math.max(0.6, performance.now() - t0).toFixed(2)),
        prepareMs: 0.2,
        perfStats: [{ tableName: table.name, indexedReads: deleted, nonIndexedReads: 0, inserts: 0, updates: 0, deletes: deleted }],
        mutatedDatabase: db,
      };
    }

    // DDL Statements
    return executeDdl(db, cleanSql, t0);
  } catch (err) {
    return {
      success: false,
      statementType: 'SELECT',
      columns: [],
      rows: [],
      rowsAffected: 0,
      message: '',
      error: err instanceof Error ? err.message : String(err),
      iscErrorCode: '335544569',
      sqlState: '42000',
      durationMs: Number(Math.max(0.3, performance.now() - t0).toFixed(2)),
      prepareMs: 0.2,
      perfStats: [],
    };
  }
}

function executeDdl(db: FirebirdDatabase, sql: string, t0: number): QueryResult {
  const ok = (message: string): QueryResult => ({
    success: true,
    statementType: 'DDL',
    columns: [],
    rows: [],
    rowsAffected: 0,
    message,
    durationMs: Number(Math.max(0.5, performance.now() - t0).toFixed(2)),
    prepareMs: 0.2,
    perfStats: [],
    mutatedDatabase: db,
  });

  // CREATE DOMAIN
  const createDomain = sql.match(/^CREATE\s+DOMAIN\s+([A-Z0-9_$]+)\s+AS\s+([A-Z0-9_(),\s]+?)(?:\s+DEFAULT\s+([^;\s]+))?(?:\s+(NOT\s+NULL))?(?:\s+CHECK\s*\(([\s\S]+)\))?$/i);
  if (createDomain) {
    const name = createDomain[1].toUpperCase();
    if (db.domains.some((d) => d.name === name)) throw new Error(`Domínio '${name}' já existe.`);
    db.domains.push({
      name,
      dataType: createDomain[2].trim().toUpperCase(),
      defaultValue: createDomain[3]?.trim(),
      notNull: Boolean(createDomain[4]),
      checkConstraint: createDomain[5]?.trim(),
    });
    return ok(`Domínio ${name} criado com sucesso.`);
  }

  // DROP DOMAIN
  const dropDomain = sql.match(/^DROP\s+DOMAIN\s+([A-Z0-9_$]+)$/i);
  if (dropDomain) {
    const name = dropDomain[1].toUpperCase();
    db.domains = db.domains.filter((d) => d.name !== name);
    return ok(`Domínio ${name} excluído.`);
  }

  // CREATE GENERATOR / SEQUENCE
  const createGen = sql.match(/^CREATE\s+(?:GENERATOR|SEQUENCE)\s+([A-Z0-9_$]+)$/i);
  if (createGen) {
    const name = createGen[1].toUpperCase();
    if (db.generators.some((g) => g.name === name)) throw new Error(`Generator '${name}' já existe.`);
    db.generators.push({ name, value: 0, increment: 1 });
    return ok(`Sequence/Generator ${name} criado.`);
  }

  // SET GENERATOR / ALTER SEQUENCE
  const setGen = sql.match(/^(?:SET\s+GENERATOR|ALTER\s+SEQUENCE)\s+([A-Z0-9_$]+)\s+(?:TO|RESTART\s+WITH)\s+(-?\d+)$/i);
  if (setGen) {
    const name = setGen[1].toUpperCase();
    const g = db.generators.find((x) => x.name === name);
    if (!g) throw new Error(`Generator '${name}' não encontrado.`);
    g.value = Number(setGen[2]);
    return ok(`Generator ${name} ajustado para ${g.value}.`);
  }

  // DROP GENERATOR / SEQUENCE
  const dropGen = sql.match(/^DROP\s+(?:GENERATOR|SEQUENCE)\s+([A-Z0-9_$]+)$/i);
  if (dropGen) {
    const name = dropGen[1].toUpperCase();
    db.generators = db.generators.filter((g) => g.name !== name);
    return ok(`Generator ${name} excluído.`);
  }

  // CREATE TABLE
  const createTable = sql.match(/^CREATE\s+TABLE\s+"?([A-Z0-9_$]+)"?\s*\(([\s\S]+)\)$/i);
  if (createTable) {
    const name = createTable[1].toUpperCase();
    if (db.tables.some((t) => t.name === name)) throw new Error(`Tabela '${name}' já existe.`);
    const defs = splitTopLevelCommas(createTable[2]);
    const columns: ColumnDef[] = [];
    const constraints: TableDef['constraints'] = [];
    const indices: TableDef['indices'] = [];

    for (const d of defs) {
      const pkInline = d.match(/^(?:CONSTRAINT\s+([A-Z0-9_$]+)\s+)?PRIMARY\s+KEY\s*\(([^)]+)\)$/i);
      if (pkInline) {
        const pkName = (pkInline[1] || `PK_${name}`).toUpperCase();
        const cols = pkInline[2].split(',').map((x) => x.trim().toUpperCase());
        constraints.push({ name: pkName, type: 'PRIMARY KEY', columns: cols });
        indices.push({ name: pkName, tableName: name, columns: cols, unique: true, descending: false, active: true, selectivity: 0.5 });
        cols.forEach((cn) => {
          const found = columns.find((c) => c.name === cn);
          if (found) found.primaryKey = true;
        });
        continue;
      }
      const colMatch = d.match(/^"?([A-Z0-9_$]+)"?\s+([A-Z0-9_$]+(?:\s*\([^)]+\))?(?:\s+SUB_TYPE\s+\w+)?)(.*)$/i);
      if (colMatch) {
        const colName = colMatch[1].toUpperCase();
        const typeOrDomain = colMatch[2].trim().toUpperCase();
        const extra = colMatch[3] || '';
        const domain = db.domains.find((dom) => dom.name === typeOrDomain);
        const isPk = /\bPRIMARY\s+KEY\b/i.test(extra);
        const notNull = /\bNOT\s+NULL\b/i.test(extra) || isPk || Boolean(domain?.notNull);
        const defMatch = extra.match(/\bDEFAULT\s+('(?:''|[^'])*'|\S+)/i);
        columns.push({
          name: colName,
          domain: domain ? domain.name : undefined,
          dataType: domain ? domain.dataType : typeOrDomain,
          notNull,
          primaryKey: isPk,
          defaultValue: defMatch ? defMatch[1] : domain?.defaultValue,
        });
        if (isPk) {
          constraints.push({ name: `PK_${name}`, type: 'PRIMARY KEY', columns: [colName] });
          indices.push({ name: `PK_${name}`, tableName: name, columns: [colName], unique: true, descending: false, active: true, selectivity: 1 });
        }
      }
    }

    db.tables.push({ name, columns, constraints, indices, rows: [] });
    db.diagramPositions[name] = { x: 80 + (db.tables.length % 3) * 320, y: 80 + Math.floor(db.tables.length / 3) * 280 };
    return ok(`Tabela ${name} criada com ${columns.length} coluna(s).`);
  }

  // ALTER TABLE ADD column / DROP column / ADD CONSTRAINT
  const alterTableAddCol = sql.match(/^ALTER\s+TABLE\s+([A-Z0-9_$]+)\s+ADD\s+(?!CONSTRAINT\b)([A-Z0-9_$]+)\s+([A-Z0-9_(),\s]+?)(?:\s+DEFAULT\s+('(?:''|[^'])*'|\S+))?(?:\s+(NOT\s+NULL))?$/i);
  if (alterTableAddCol) {
    const tName = alterTableAddCol[1].toUpperCase();
    const table = db.tables.find((t) => t.name === tName);
    if (!table) throw new Error(`Tabela '${tName}' não encontrada.`);
    const colName = alterTableAddCol[2].toUpperCase();
    const typeOrDomain = alterTableAddCol[3].trim().toUpperCase();
    const domain = db.domains.find((d) => d.name === typeOrDomain);
    table.columns.push({
      name: colName,
      domain: domain?.name,
      dataType: domain ? domain.dataType : typeOrDomain,
      notNull: Boolean(alterTableAddCol[5]) || Boolean(domain?.notNull),
      defaultValue: alterTableAddCol[4] || domain?.defaultValue,
    });
    return ok(`Coluna ${colName} adicionada à tabela ${tName}.`);
  }

  const alterTableDropCol = sql.match(/^ALTER\s+TABLE\s+([A-Z0-9_$]+)\s+DROP\s+(?:COLUMN\s+)?([A-Z0-9_$]+)$/i);
  if (alterTableDropCol) {
    const tName = alterTableDropCol[1].toUpperCase();
    const colName = alterTableDropCol[2].toUpperCase();
    const table = db.tables.find((t) => t.name === tName);
    if (!table) throw new Error(`Tabela '${tName}' não encontrada.`);
    table.columns = table.columns.filter((c) => c.name !== colName);
    return ok(`Coluna ${colName} removida da tabela ${tName}.`);
  }

  const alterTableAddCon = sql.match(/^ALTER\s+TABLE\s+([A-Z0-9_$]+)\s+ADD\s+CONSTRAINT\s+([A-Z0-9_$]+)\s+(PRIMARY\s+KEY|UNIQUE|FOREIGN\s+KEY)\s*\(([^)]+)\)(?:\s+REFERENCES\s+([A-Z0-9_$]+)\s*\(([^)]+)\))?/i);
  if (alterTableAddCon) {
    const tName = alterTableAddCon[1].toUpperCase();
    const table = db.tables.find((t) => t.name === tName);
    if (!table) throw new Error(`Tabela '${tName}' não encontrada.`);
    const cName = alterTableAddCon[2].toUpperCase();
    const cType = alterTableAddCon[3].toUpperCase().replace(/\s+/, ' ') as 'PRIMARY KEY' | 'UNIQUE' | 'FOREIGN KEY';
    const cols = alterTableAddCon[4].split(',').map((x) => x.trim().toUpperCase());
    table.constraints.push({
      name: cName,
      type: cType,
      columns: cols,
      refTable: alterTableAddCon[5]?.toUpperCase(),
      refColumns: alterTableAddCon[6]?.split(',').map((x) => x.trim().toUpperCase()),
    });
    return ok(`Constraint ${cName} (${cType}) adicionada em ${tName}.`);
  }

  // DROP TABLE
  const dropTable = sql.match(/^DROP\s+TABLE\s+([A-Z0-9_$]+)$/i);
  if (dropTable) {
    const name = dropTable[1].toUpperCase();
    db.tables = db.tables.filter((t) => t.name !== name);
    delete db.diagramPositions[name];
    return ok(`Tabela ${name} excluída.`);
  }

  // CREATE INDEX
  const createIdx = sql.match(/^CREATE\s+(UNIQUE\s+)?(DESCENDING\s+|ASCENDING\s+)?INDEX\s+([A-Z0-9_$]+)\s+ON\s+([A-Z0-9_$]+)\s*\(([^)]+)\)$/i);
  if (createIdx) {
    const idxName = createIdx[3].toUpperCase();
    const tName = createIdx[4].toUpperCase();
    const table = db.tables.find((t) => t.name === tName);
    if (!table) throw new Error(`Tabela '${tName}' não encontrada.`);
    const cols = createIdx[5].split(',').map((x) => x.trim().toUpperCase());
    table.indices.push({
      name: idxName,
      tableName: tName,
      columns: cols,
      unique: Boolean(createIdx[1]),
      descending: Boolean(createIdx[2] && /DESC/i.test(createIdx[2])),
      active: true,
      selectivity: Number((1 / Math.max(1, table.rows.length)).toFixed(4)),
    });
    return ok(`Índice ${idxName} criado na tabela ${tName}.`);
  }

  // ALTER INDEX ACTIVE/INACTIVE
  const alterIdx = sql.match(/^ALTER\s+INDEX\s+([A-Z0-9_$]+)\s+(ACTIVE|INACTIVE)$/i);
  if (alterIdx) {
    const idxName = alterIdx[1].toUpperCase();
    const active = alterIdx[2].toUpperCase() === 'ACTIVE';
    for (const t of db.tables) {
      const idx = t.indices.find((i) => i.name === idxName);
      if (idx) {
        idx.active = active;
        return ok(`Índice ${idxName} definido como ${active ? 'ACTIVE' : 'INACTIVE'}.`);
      }
    }
    throw new Error(`Índice '${idxName}' não encontrado.`);
  }

  // DROP INDEX
  const dropIdx = sql.match(/^DROP\s+INDEX\s+([A-Z0-9_$]+)$/i);
  if (dropIdx) {
    const idxName = dropIdx[1].toUpperCase();
    for (const t of db.tables) t.indices = t.indices.filter((i) => i.name !== idxName);
    return ok(`Índice ${idxName} excluído.`);
  }

  // CREATE OR ALTER VIEW
  const createView = sql.match(/^CREATE\s+(?:OR\s+ALTER\s+)?VIEW\s+([A-Z0-9_$]+)(?:\s*\(([^)]+)\))?\s+AS\s+([\s\S]+)$/i);
  if (createView) {
    const name = createView[1].toUpperCase();
    const cols = createView[2] ? createView[2].split(',').map((c) => c.trim().toUpperCase()) : [];
    const viewSql = createView[3].trim();
    const existing = db.views.findIndex((v) => v.name === name);
    if (existing >= 0) db.views[existing] = { ...db.views[existing], columns: cols, sql: viewSql };
    else db.views.push({ name, columns: cols, sql: viewSql });
    return ok(`View ${name} compilada com sucesso.`);
  }

  // DROP VIEW
  const dropView = sql.match(/^DROP\s+VIEW\s+([A-Z0-9_$]+)$/i);
  if (dropView) {
    const name = dropView[1].toUpperCase();
    db.views = db.views.filter((v) => v.name !== name);
    return ok(`View ${name} excluída.`);
  }

  // CREATE EXCEPTION
  const createExc = sql.match(/^CREATE\s+(?:OR\s+ALTER\s+)?EXCEPTION\s+([A-Z0-9_$]+)\s+'((?:''|[^'])*)'$/i);
  if (createExc) {
    const name = createExc[1].toUpperCase();
    const message = createExc[2].replace(/''/g, "'");
    const idx = db.exceptions.findIndex((e) => e.name === name);
    if (idx >= 0) db.exceptions[idx].message = message;
    else db.exceptions.push({ name, message });
    return ok(`Exception ${name} criada/atualizada.`);
  }

  // CREATE OR ALTER TRIGGER
  const createTrg = sql.match(
    /^CREATE\s+(?:OR\s+ALTER\s+)?TRIGGER\s+([A-Z0-9_$]+)(?:\s+FOR\s+([A-Z0-9_$]+))?\s+(ACTIVE|INACTIVE)\s+(BEFORE|AFTER|ON)\s+([A-Z\s]+?)\s+POSITION\s+(\d+)\s+AS\s+([\s\S]+)$/i
  );
  if (createTrg) {
    const name = createTrg[1].toUpperCase();
    const tableName = createTrg[2]?.toUpperCase();
    const active = createTrg[3].toUpperCase() === 'ACTIVE';
    const timing = createTrg[4].toUpperCase() as 'BEFORE' | 'AFTER' | 'ON';
    const events = createTrg[5].split(/\s+OR\s+/i).map((e) => e.trim().toUpperCase());
    const position = Number(createTrg[6]);
    const body = createTrg[7].trim();
    const existing = db.triggers.findIndex((t) => t.name === name);
    const def = { name, tableName, active, timing, events, position, body };
    if (existing >= 0) db.triggers[existing] = { ...db.triggers[existing], ...def };
    else db.triggers.push(def);
    return ok(`Trigger ${name} compilada com sucesso.`);
  }

  // CREATE ROLE
  const createRole = sql.match(/^CREATE\s+ROLE\s+([A-Z0-9_$]+)$/i);
  if (createRole) {
    const name = createRole[1].toUpperCase();
    if (!db.roles.some((r) => r.name === name)) {
      db.roles.push({ name, owner: db.username });
    }
    return ok(`Role ${name} criada.`);
  }

  // GRANT
  const grantMatch = sql.match(/^GRANT\s+([\s\S]+?)\s+ON\s+(PROCEDURE\s+)?([A-Z0-9_$]+)\s+TO\s+([A-Z0-9_$]+)(\s+WITH\s+GRANT\s+OPTION)?$/i);
  if (grantMatch) {
    const privs = grantMatch[1]
      .split(',')
      .map((p) => p.trim().toUpperCase()) as ('SELECT' | 'INSERT' | 'UPDATE' | 'DELETE' | 'REFERENCES' | 'EXECUTE' | 'USAGE')[];
    const isProc = Boolean(grantMatch[2]);
    const objName = grantMatch[3].toUpperCase();
    const grantee = grantMatch[4].toUpperCase();
    const withGrantOption = Boolean(grantMatch[5]);
    const existing = db.grants.find((g) => g.objectName === objName && g.grantee === grantee);
    if (existing) {
      existing.privileges = Array.from(new Set([...existing.privileges, ...privs]));
      existing.withGrantOption = existing.withGrantOption || withGrantOption;
    } else {
      db.grants.push({
        id: `g-${Date.now()}`,
        objectType: isProc ? 'PROCEDURE' : 'TABLE',
        objectName: objName,
        grantee,
        privileges: privs,
        withGrantOption,
      });
    }
    return ok(`Permissão GRANT (${privs.join(', ')}) concedida em ${objName} para ${grantee}.`);
  }

  // COMMENT ON
  const commentMatch = sql.match(/^COMMENT\s+ON\s+(TABLE|VIEW|DOMAIN|SEQUENCE|EXCEPTION)\s+([A-Z0-9_$]+)\s+IS\s+'((?:''|[^'])*)'$/i);
  if (commentMatch) {
    const kind = commentMatch[1].toUpperCase();
    const name = commentMatch[2].toUpperCase();
    const text = commentMatch[3].replace(/''/g, "'");
    if (kind === 'TABLE') {
      const t = db.tables.find((x) => x.name === name);
      if (t) t.description = text;
    } else if (kind === 'DOMAIN') {
      const d = db.domains.find((x) => x.name === name);
      if (d) d.description = text;
    }
    return ok(`Comentário atualizado em ${kind} ${name}.`);
  }

  throw new Error(`Sintaxe SQL não reconhecida ou não suportada: "${sql.slice(0, 80)}..."`);
}

/** Execute a multi-statement Firebird Script (Script Executive) */
export function executeScript(
  dbInput: FirebirdDatabase,
  scriptText: string,
  stopOnError = true
): {
  success: boolean;
  steps: { index: number; sql: string; success: boolean; message: string; durationMs: number }[];
  mutatedDatabase: FirebirdDatabase;
} {
  const statements = splitFirebirdScript(scriptText);
  let currentDb = cloneDb(dbInput);
  const steps: { index: number; sql: string; success: boolean; message: string; durationMs: number }[] = [];
  let allOk = true;

  for (let i = 0; i < statements.length; i++) {
    const stmt = statements[i];
    const res = executeSql(currentDb, stmt);
    steps.push({
      index: i + 1,
      sql: stmt,
      success: res.success,
      message: res.success ? res.message : res.error || 'Erro desconhecido',
      durationMs: res.durationMs,
    });
    if (res.success && res.mutatedDatabase) {
      currentDb = res.mutatedDatabase;
    } else if (!res.success) {
      allOk = false;
      if (stopOnError) break;
    }
  }

  return { success: allOk, steps, mutatedDatabase: currentDb };
}
