import {
  DebugFrame,
  DebugSession,
  FirebirdDatabase,
  ProcedureDef,
  QueryResult,
  RowRecord,
  SqlValue,
} from './types';
import { evaluateCondition, evaluateExpression, executeSql } from './sqlEngine';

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
  | { kind: 'IF'; line: number; condition: string; thenBranch: PsqlNode; elseBranch?: PsqlNode }
  | { kind: 'WHILE'; line: number; condition: string; body: PsqlNode }
  | { kind: 'FOR_SELECT'; line: number; selectSql: string; intoVars: string[]; body: PsqlNode }
  | { kind: 'SELECT_INTO'; line: number; selectSql: string; intoVars: string[]; raw: string }
  | { kind: 'SUSPEND'; line: number }
  | { kind: 'EXIT'; line: number }
  | { kind: 'LEAVE'; line: number }
  | { kind: 'EXCEPTION'; line: number; name: string; customMessage?: string }
  | { kind: 'ASSIGN'; line: number; target: string; expr: string; raw: string }
  | { kind: 'DML'; line: number; raw: string }
  | { kind: 'STMT'; line: number; raw: string };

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
        // Don't consume trailing dot unless numeric decimal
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
    const noSpaceBefore = t.value === ',' || t.value === ';' || t.value === ')' || t.value === '.';
    const noSpaceAfter = prev.value === '(' || prev.value === ':' || prev.value === '.';
    out += (noSpaceBefore || noSpaceAfter ? '' : ' ') + t.value;
  }
  return out.trim();
}

function extractDeclaredVariables(tokens: Token[], beginTokenIdx: number): { name: string; defaultExpr?: string }[] {
  const result: { name: string; defaultExpr?: string }[] = [];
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
        // Collect until ';' and check for '= <defaultExpr>' or 'DEFAULT <defaultExpr>'
        const rest: Token[] = [];
        while (i < limit && tokens[i].value !== ';') {
          rest.push(tokens[i]);
          i++;
        }
        const eqIdx = rest.findIndex(
          (t) => t.value === '=' || (t.type === 'WORD' && t.upper === 'DEFAULT')
        );
        const defaultExpr = eqIdx >= 0 ? joinTokens(rest.slice(eqIdx + 1)) : undefined;
        result.push({ name, defaultExpr });
      }
    }
    i++;
  }
  return result;
}

function parsePsqlBody(tokens: Token[], startIdx: number): { nodes: PsqlNode[]; executableLines: number[] } {
  let pos = startIdx;
  const executableLines: number[] = [];

  const peek = (offset = 0) => tokens[pos + offset];
  const consume = () => tokens[pos++];

  const collectUntilSemicolon = (): Token[] => {
    const collected: Token[] = [];
    let parenDepth = 0;
    while (pos < tokens.length) {
      const t = peek();
      if (!t) break;
      if (t.value === '(') parenDepth++;
      else if (t.value === ')') parenDepth = Math.max(0, parenDepth - 1);
      else if (t.value === ';' && parenDepth === 0) {
        consume();
        break;
      } else if (t.type === 'WORD' && t.upper === 'END' && parenDepth === 0) {
        break;
      }
      collected.push(consume());
    }
    return collected;
  };

  const collectBalancedCondition = (stopKeyword: string): string => {
    const condTokens: Token[] = [];
    let parenDepth = 0;
    while (pos < tokens.length) {
      const t = peek();
      if (!t) break;
      if (t.value === '(') parenDepth++;
      else if (t.value === ')') parenDepth = Math.max(0, parenDepth - 1);
      else if (parenDepth === 0 && t.type === 'WORD' && t.upper === stopKeyword) {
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
      while (pos < tokens.length) {
        const t = peek();
        if (!t) break;
        if (t.value === '(') parenDepth++;
        else if (t.value === ')') parenDepth = Math.max(0, parenDepth - 1);
        else if (parenDepth === 0 && t.type === 'WORD' && t.upper === 'DO') {
          consume();
          break;
        }
        headerTokens.push(consume());
      }
      const headerText = joinTokens(headerTokens);
      const intoMatch = headerText.match(/^(SELECT[\s\S]+?)\s+INTO\s+([\s\S]+)$/i);
      const body = parseStatement() || { kind: 'BLOCK', line, body: [] };
      if (intoMatch) {
        const intoVars = intoMatch[2]
          .split(',')
          .map((v) => v.trim().replace(/^:/, '').replace(/^"|"$/g, '').toUpperCase())
          .filter(Boolean);
        return {
          kind: 'FOR_SELECT',
          line,
          selectSql: intoMatch[1].trim(),
          intoVars,
          body,
        };
      }
      return { kind: 'STMT', line, raw: `FOR ${headerText}` };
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

    const selIntoMatch = raw.match(/^(SELECT[\s\S]+?)\s+INTO\s+([\s\S]+)$/i);
    if (selIntoMatch) {
      const intoVars = selIntoMatch[2]
        .split(',')
        .map((v) => v.trim().replace(/^:/, '').replace(/^"|"$/g, '').toUpperCase())
        .filter(Boolean);
      return {
        kind: 'SELECT_INTO',
        line,
        selectSql: selIntoMatch[1].trim(),
        intoVars,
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

function sqlLiteralForDebug(val: SqlValue): string {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'number') return Number.isFinite(val) ? String(val) : 'NULL';
  if (typeof val === 'boolean') return val ? 'TRUE' : 'FALSE';
  return `'${String(val).replace(/'/g, "''")}'`;
}

function bindPsqlVariablesInSql(sql: string, vars: Record<string, SqlValue>): string {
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
        out += sqlLiteralForDebug(vars[varName]);
      } else {
        out += 'NULL';
      }
      i = j;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function capCursorSql(sql: string, maxRows: number): string {
  const clean = sql.trim().replace(/;\s*$/, '');
  const stripped = clean.replace(/'(?:''|[^'])*'/g, "''");
  if (/\b(FIRST\s+\d+|SKIP\s+\d+|ROWS\s+\d+|FETCH\s+(FIRST|NEXT))\b/i.test(stripped)) {
    return clean;
  }
  return `${clean}\nROWS 1 TO ${maxRows}`;
}

function evalPsqlExpr(expr: string, vars: Record<string, SqlValue>, db: FirebirdDatabase): SqlValue {
  const cleaned = expr.trim().replace(/:([A-Za-z_][A-Za-z0-9_$]*)/g, '$1');
  try {
    return evaluateExpression(cleaned, vars, db, vars);
  } catch {
    return null;
  }
}

function evalPsqlCond(cond: string, vars: Record<string, SqlValue>, db: FirebirdDatabase): boolean {
  const cleaned = cond.trim().replace(/:([A-Za-z_][A-Za-z0-9_$]*)/g, '$1');
  try {
    return evaluateCondition(cleaned, vars, db, vars);
  } catch {
    return false;
  }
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
  const outParams = proc.params.filter((p) => p.direction === 'OUT');

  for (const p of proc.params) {
    const up = p.name.toUpperCase();
    if (p.direction === 'IN') {
      vars[up] =
        up in inputParams
          ? inputParams[up]
          : p.name in inputParams
            ? inputParams[p.name]
            : p.defaultValue
              ? evalPsqlExpr(p.defaultValue, {}, db)
              : null;
    } else {
      vars[up] = null;
    }
  }

  for (const decl of extractDeclaredVariables(tokens, beginIdx)) {
    if (!(decl.name in vars)) {
      vars[decl.name] = decl.defaultExpr ? evalPsqlExpr(decl.defaultExpr, vars, db) : null;
    }
  }

  const parsed = parsePsqlBody(tokens, beginIdx >= 0 ? beginIdx : 0);

  return { db, lines, vars, outParams, beginLine, parsed };
}

/**
 * Asynchronous PSQL step-by-step debugger.
 * When `options.runQuery` is provided (connected real Firebird database), `SELECT ... INTO`
 * and `FOR SELECT ... INTO` execute LIVE read-only queries against Firebird while keeping
 * DML (INSERT/UPDATE/DELETE) safely simulated so debugging never corrupts production data.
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
  const { db, lines, vars, outParams, beginLine, parsed } = prepareInitialState(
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

  const runSelectQuery = async (rawSelectSql: string, capRows: number): Promise<QueryResult> => {
    const bound = bindPsqlVariablesInSql(rawSelectSql, vars);
    if (options.runQuery) {
      const capped = capCursorSql(bound, capRows);
      const res = await options.runQuery(capped);
      if (res.success) return res;
      // Retry without auto-cap if syntax clashed with ROWS
      if (capped !== bound && /token unknown|syntax|ROWS/i.test(res.error || '')) {
        return await options.runQuery(bound);
      }
      return res;
    }
    return executeSql(db, bound);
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
        for (const child of node.body) {
          if (exited || leaveLoop) break;
          await execNode(child);
        }
        return;
      }

      case 'IF': {
        const cond = evalPsqlCond(node.condition, vars, db);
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
          const cond = evalPsqlCond(node.condition, vars, db);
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
        const res = await runSelectQuery(node.selectSql, maxCursorRows);
        if (!res.success) throw new Error(res.error || 'Erro ao executar FOR SELECT.');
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
          const vals = Object.values(res.rows[rIdx]);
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
        const res = await runSelectQuery(node.selectSql, 1);
        if (!res.success) throw new Error(res.error || 'Erro ao executar SELECT INTO.');
        const firstRow = res.rows[0];
        node.intoVars.forEach((vn, idx) => {
          vars[vn] = firstRow ? Object.values(firstRow)[idx] ?? null : null;
        });
        pushFrame(
          node.line,
          node.raw.slice(0, 84),
          firstRow
            ? `SELECT INTO atribuído: ${node.intoVars.map((v) => `${v}=${vars[v]}`).join(', ')}`
            : `SELECT INTO não retornou linhas (${node.intoVars.join(', ')} = NULL).`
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
        vars[node.target] = evalPsqlExpr(node.expr, vars, db);
        pushFrame(node.line, node.raw.slice(0, 84), `Variável ${node.target} = ${vars[node.target]}`);
        return;
      }

      case 'DML': {
        const bound = bindPsqlVariablesInSql(node.raw, vars);
        if (!options.runQuery) {
          const res = executeSql(db, bound);
          if (!res.success) throw new Error(res.error);
          if (res.mutatedDatabase) Object.assign(db, res.mutatedDatabase);
          pushFrame(node.line, node.raw.slice(0, 84), `DML PSQL (simulado): ${res.message}`);
        } else {
          // Never mutate real Firebird tables during step-by-step debugging
          pushFrame(
            node.line,
            node.raw.slice(0, 84),
            `DML simulado com segurança (não grava no banco durante debug): ${bound.slice(0, 120)}`
          );
        }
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
  const { db, lines, vars, outParams, beginLine, parsed } = prepareInitialState(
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
      case 'BLOCK':
        for (const child of node.body) {
          if (exited || leaveLoop) break;
          execNodeSync(child);
        }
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
        const res = executeSql(db, bindPsqlVariablesInSql(node.selectSql, vars));
        if (!res.success) throw new Error(res.error);
        for (let rIdx = 0; rIdx < res.rows.length; rIdx++) {
          if (exited) break;
          const vals = Object.values(res.rows[rIdx]);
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
        const res = executeSql(db, bindPsqlVariablesInSql(node.selectSql, vars));
        if (!res.success) throw new Error(res.error);
        const firstRow = res.rows[0];
        node.intoVars.forEach((vn, idx) => {
          vars[vn] = firstRow ? Object.values(firstRow)[idx] ?? null : null;
        });
        pushFrame(
          node.line,
          node.raw.slice(0, 84),
          `SELECT INTO atribuído: ${node.intoVars.map((v) => `${v}=${vars[v]}`).join(', ')}`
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
        const res = executeSql(db, bindPsqlVariablesInSql(node.raw, vars));
        if (!res.success) throw new Error(res.error);
        if (res.mutatedDatabase) Object.assign(db, res.mutatedDatabase);
        pushFrame(node.line, node.raw.slice(0, 84), `DML PSQL (simulado no depurador): ${res.message}`);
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
