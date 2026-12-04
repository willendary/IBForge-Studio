import { DebugFrame, DebugSession, FirebirdDatabase, ProcedureDef, RowRecord, SqlValue } from './types';
import { evaluateCondition, evaluateExpression, executeSql } from './sqlEngine';

/**
 * Builds a complete deterministic step-by-step trace of a Firebird PSQL Stored Procedure
 * so the user can step over (F8), run to breakpoint (F9), inspect live Watch Variables,
 * and observe output rows emitted on SUSPEND.
 */
export function createPsqlDebugSession(
  dbInput: FirebirdDatabase,
  proc: ProcedureDef,
  inputParams: Record<string, SqlValue>,
  initialBreakpoints: number[] = []
): DebugSession {
  const db: FirebirdDatabase = JSON.parse(JSON.stringify(dbInput));
  const lines = proc.body.split('\n');
  const vars: Record<string, SqlValue> = {};
  const outParams = proc.params.filter((p) => p.direction === 'OUT');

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

  // Register DECLARE VARIABLE vars
  lines.forEach((l) => {
    const m = l.match(/DECLARE\s+VARIABLE\s+([A-Z0-9_$]+)/i);
    if (m) vars[m[1].toUpperCase()] = null;
  });

  const steps: DebugFrame[] = [];
  const executableLines: number[] = [];
  const outputRows: RowRecord[] = [];
  let error: string | undefined;

  // Locate line indices for statements inside BEGIN ... END
  const beginLineIdx = lines.findIndex((l) => /^\s*BEGIN\b/i.test(l));
  const startLine = beginLineIdx >= 0 ? beginLineIdx + 1 : 0;

  // Gather logical statements with their starting 1-based line number
  const logicalStmts: { lineNumber: number; text: string }[] = [];
  let buffer = '';
  let bufStartLine = startLine + 1;

  for (let i = startLine; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.startsWith('/*') || trimmed.startsWith('--')) continue;
    if (/^END\b/i.test(trimmed) && !buffer) continue;
    if (/^BEGIN\b/i.test(trimmed) && !buffer) continue;
    if (/^DO\b/i.test(trimmed) && !buffer) continue;

    if (!buffer) bufStartLine = i + 1;
    buffer += (buffer ? ' ' : '') + trimmed;

    if (trimmed.endsWith(';') || /^DO$/i.test(trimmed)) {
      const cleanStmt = buffer.replace(/;\s*$/, '').trim();
      if (cleanStmt) {
        logicalStmts.push({ lineNumber: bufStartLine, text: cleanStmt });
        executableLines.push(bufStartLine);
      }
      buffer = '';
    }
  }

  // Initial entry frame
  steps.push({
    lineNumber: Math.max(1, beginLineIdx + 1),
    statement: `Entrada em ${proc.name}`,
    variables: { ...vars },
    outputRows: [],
    log: `Depuração iniciada para ${proc.name} com parâmetros de entrada.`,
  });

  try {
    for (let i = 0; i < logicalStmts.length; i++) {
      const st = logicalStmts[i];

      // Handle FOR SELECT ... INTO ... DO
      const forMatch = st.text.match(/^FOR\s+(SELECT[\s\S]+?)\s+INTO\s+([\s\S]+?)(?:\s+DO)?$/i);
      if (forMatch) {
        const res = executeSql(db, forMatch[1].trim());
        if (!res.success) throw new Error(res.error);
        const intoVars = forMatch[2].split(',').map((v) => v.trim().replace(/^:/, '').toUpperCase());
        const nextStmt = logicalStmts[i + 1];
        for (let rIdx = 0; rIdx < res.rows.length; rIdx++) {
          const vals = Object.values(res.rows[rIdx]);
          intoVars.forEach((vn, idx) => {
            vars[vn] = vals[idx] ?? null;
          });
          steps.push({
            lineNumber: st.lineNumber,
            statement: `FOR SELECT (iteração ${rIdx + 1}/${res.rows.length})`,
            variables: { ...vars },
            outputRows: [...outputRows],
            log: `Cursor retornou linha ${rIdx + 1}: ${intoVars.map((v) => `${v}=${vars[v]}`).join(', ')}`,
          });
          if (nextStmt && /^SUSPEND$/i.test(nextStmt.text)) {
            const outRow: RowRecord = {};
            for (const op of outParams) outRow[op.name] = vars[op.name.toUpperCase()] ?? null;
            outputRows.push(outRow);
            steps.push({
              lineNumber: nextStmt.lineNumber,
              statement: 'SUSPEND',
              variables: { ...vars },
              outputRows: [...outputRows],
              log: `SUSPEND emitiu linha #${outputRows.length} no conjunto de saída.`,
            });
          }
        }
        if (nextStmt && /^SUSPEND$/i.test(nextStmt.text)) i++;
        continue;
      }

      // IF (...) THEN EXCEPTION
      const ifExc = st.text.match(/^IF\s*\(([\s\S]+)\)\s*THEN\s+EXCEPTION\s+([A-Z0-9_$]+)/i);
      if (ifExc) {
        const cond = evaluateCondition(ifExc[1], vars, db, vars);
        steps.push({
          lineNumber: st.lineNumber,
          statement: st.text,
          variables: { ...vars },
          outputRows: [...outputRows],
          log: `Condição IF avaliada como ${cond ? 'TRUE (disparando exceção)' : 'FALSE'}.`,
        });
        if (cond) {
          const exc = db.exceptions.find((e) => e.name.toUpperCase() === ifExc[2].toUpperCase());
          throw new Error(`Exception ${ifExc[2]}: ${exc ? exc.message : 'Exceção PSQL'}`);
        }
        continue;
      }

      // SELECT ... INTO
      const selInto = st.text.match(/^(SELECT[\s\S]+?)\s+INTO\s+([\s\S]+)$/i);
      if (selInto) {
        const resolvedSql = selInto[1].replace(/:([A-Z0-9_$]+)/gi, (_, vn: string) => {
          const val = vars[vn.toUpperCase()];
          if (val === null || val === undefined) return 'NULL';
          return typeof val === 'number' ? String(val) : `'${String(val).replace(/'/g, "''")}'`;
        });
        const res = executeSql(db, resolvedSql);
        if (!res.success) throw new Error(res.error);
        const intoVars = selInto[2].split(',').map((v) => v.trim().replace(/^:/, '').toUpperCase());
        const firstRow = res.rows[0];
        intoVars.forEach((vn, idx) => {
          vars[vn] = firstRow ? Object.values(firstRow)[idx] ?? null : null;
        });
        steps.push({
          lineNumber: st.lineNumber,
          statement: st.text.slice(0, 80),
          variables: { ...vars },
          outputRows: [...outputRows],
          log: `SELECT INTO atribuído: ${intoVars.map((v) => `${v}=${vars[v]}`).join(', ')}`,
        });
        continue;
      }

      // UPDATE / INSERT / DELETE
      if (/^(UPDATE|INSERT|DELETE)\b/i.test(st.text)) {
        const resolvedSql = st.text.replace(/:([A-Z0-9_$]+)/gi, (_, vn: string) => {
          const val = vars[vn.toUpperCase()];
          if (val === null || val === undefined) return 'NULL';
          return typeof val === 'number' ? String(val) : `'${String(val).replace(/'/g, "''")}'`;
        });
        const res = executeSql(db, resolvedSql);
        if (!res.success) throw new Error(res.error);
        if (res.mutatedDatabase) Object.assign(db, res.mutatedDatabase);
        steps.push({
          lineNumber: st.lineNumber,
          statement: st.text.slice(0, 80),
          variables: { ...vars },
          outputRows: [...outputRows],
          log: `DML PSQL (simulado no depurador): ${res.message}`,
        });
        continue;
      }

      // SUSPEND
      if (/^SUSPEND$/i.test(st.text)) {
        const outRow: RowRecord = {};
        for (const op of outParams) outRow[op.name] = vars[op.name.toUpperCase()] ?? null;
        outputRows.push(outRow);
        steps.push({
          lineNumber: st.lineNumber,
          statement: 'SUSPEND',
          variables: { ...vars },
          outputRows: [...outputRows],
          log: `SUSPEND emitiu registro de saída #${outputRows.length}.`,
        });
        continue;
      }

      // Assignment
      const assign = st.text.match(/^([A-Z0-9_$]+)\s*=\s*([\s\S]+)$/i);
      if (assign) {
        const vn = assign[1].toUpperCase();
        vars[vn] = evaluateExpression(assign[2], vars, db, vars);
        steps.push({
          lineNumber: st.lineNumber,
          statement: st.text,
          variables: { ...vars },
          outputRows: [...outputRows],
          log: `Variável ${vn} = ${vars[vn]}`,
        });
      }
    }
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }

  return {
    procedureName: proc.name,
    lines,
    executableLines: Array.from(new Set(executableLines)),
    breakpoints: initialBreakpoints,
    currentStepIndex: 0,
    steps,
    finished: steps.length <= 1,
    error,
  };
}
