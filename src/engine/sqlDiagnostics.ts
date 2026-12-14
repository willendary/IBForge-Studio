import { DbEnvironment } from './types';

export type DiagnosticSeverity = 'ERROR' | 'WARNING' | 'INFO';

export interface SqlDiagnostic {
  id: string;
  severity: DiagnosticSeverity;
  code: string;
  line: number;
  message: string;
  suggestion?: string;
}

/**
 * Static pre-execution Firebird SQL / PSQL linter (#66).
 * Detects common syntax errors, non-Firebird dialects (LIMIT/TOP/AUTO_INCREMENT),
 * unbalanced delimiters/BEGIN..END, and destructive DML without WHERE before sending to the server.
 */
export function lintFirebirdSql(
  sql: string,
  options: { environment?: DbEnvironment } = {}
): SqlDiagnostic[] {
  const diagnostics: SqlDiagnostic[] = [];
  if (!sql || !sql.trim()) return diagnostics;

  let line = 1;
  let inSingle = false;
  let inDouble = false;
  let inLineComment = false;
  let inBlockComment = false;
  let openSingleLine = 0;
  let openDoubleLine = 0;
  let openBlockCommentLine = 0;
  let parenDepth = 0;
  let firstOpenParenLine = 0;
  let beginDepth = 0;
  let caseDepth = 0;
  let firstBeginLine = 0;
  let stripped = '';

  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (ch === '\n') {
      line++;
      if (inLineComment) inLineComment = false;
      stripped += '\n';
      continue;
    }

    if (inLineComment) {
      stripped += ' ';
      continue;
    }

    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        stripped += '  ';
        i++;
      } else {
        stripped += ' ';
      }
      continue;
    }

    if (inSingle) {
      if (ch === "'" && next === "'") {
        stripped += '  ';
        i++;
        continue;
      }
      if (ch === "'") inSingle = false;
      stripped += ' ';
      continue;
    }

    if (inDouble) {
      if (ch === '"' && next === '"') {
        stripped += '  ';
        i++;
        continue;
      }
      if (ch === '"') inDouble = false;
      stripped += ' ';
      continue;
    }

    if (ch === '-' && next === '-') {
      inLineComment = true;
      stripped += '  ';
      i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      openBlockCommentLine = line;
      stripped += '  ';
      i++;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      openSingleLine = line;
      stripped += ' ';
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      openDoubleLine = line;
      stripped += ' ';
      continue;
    }

    if (ch === '(') {
      if (parenDepth === 0) firstOpenParenLine = line;
      parenDepth++;
    } else if (ch === ')') {
      parenDepth--;
      if (parenDepth < 0) {
        diagnostics.push({
          id: `paren-close-${line}-${i}`,
          severity: 'ERROR',
          code: 'FB-LINT-001',
          line,
          message: 'Parêntese de fechamento ")" excedente sem abertura correspondente.',
        });
        parenDepth = 0;
      }
    }

    if (/[A-Za-z_]/.test(ch)) {
      const prev = i > 0 ? sql[i - 1] : ' ';
      if (!/[A-Za-z0-9_$]/.test(prev)) {
        let j = i + 1;
        while (j < sql.length && /[A-Za-z0-9_$]/.test(sql[j])) j++;
        const word = sql.slice(i, j);
        const up = word.toUpperCase();
        if (up === 'BEGIN') {
          if (beginDepth === 0) firstBeginLine = line;
          beginDepth++;
        } else if (up === 'CASE') {
          caseDepth++;
        } else if (up === 'END') {
          if (caseDepth > 0) caseDepth--;
          else if (beginDepth > 0) beginDepth--;
          else {
            diagnostics.push({
              id: `end-extra-${line}-${i}`,
              severity: 'ERROR',
              code: 'FB-LINT-002',
              line,
              message: 'Palavra-chave END sem BEGIN ou CASE correspondente.',
            });
          }
        }
        stripped += word;
        i = j - 1;
        continue;
      }
    }

    stripped += ch;
  }

  if (inSingle) {
    diagnostics.push({
      id: 'unclosed-single',
      severity: 'ERROR',
      code: 'FB-LINT-003',
      line: openSingleLine || line,
      message: "String literal (aspas simples ') não fechada.",
    });
  }
  if (inDouble) {
    diagnostics.push({
      id: 'unclosed-double',
      severity: 'ERROR',
      code: 'FB-LINT-004',
      line: openDoubleLine || line,
      message: 'Identificador delimitado (aspas duplas ") não fechado.',
    });
  }
  if (inBlockComment) {
    diagnostics.push({
      id: 'unclosed-comment',
      severity: 'ERROR',
      code: 'FB-LINT-005',
      line: openBlockCommentLine || line,
      message: 'Comentário de bloco /* ... */ não fechado.',
    });
  }
  if (parenDepth > 0) {
    diagnostics.push({
      id: 'unclosed-paren',
      severity: 'ERROR',
      code: 'FB-LINT-006',
      line: firstOpenParenLine || line,
      message: `Faltam ${parenDepth} parêntese(s) de fechamento ")".`,
    });
  }
  if (beginDepth > 0) {
    diagnostics.push({
      id: 'unclosed-begin',
      severity: 'ERROR',
      code: 'FB-LINT-007',
      line: firstBeginLine || line,
      message: `Bloco PSQL BEGIN aberto sem END correspondente (${beginDepth} pendente(s)).`,
    });
  }

  // Non-Firebird dialect pitfalls
  const lines = stripped.split('\n');
  lines.forEach((rawLine, idx) => {
    const lineNo = idx + 1;
    const up = rawLine.toUpperCase();

    if (/\bLIMIT\s+\d+\b/.test(up) && !/\bFETCH\s+FIRST\b/.test(up)) {
      diagnostics.push({
        id: `dialect-limit-${lineNo}`,
        severity: 'WARNING',
        code: 'FB-DIALECT-001',
        line: lineNo,
        message: 'Firebird não suporta cláusula LIMIT (sintaxe MySQL/PostgreSQL).',
        suggestion: 'Use SELECT FIRST N ... ou ROWS 1 TO N ou FETCH FIRST N ROWS ONLY.',
      });
    }

    if (/\bSELECT\s+TOP\s+\d+\b/.test(up)) {
      diagnostics.push({
        id: `dialect-top-${lineNo}`,
        severity: 'WARNING',
        code: 'FB-DIALECT-002',
        line: lineNo,
        message: 'Firebird não suporta SELECT TOP N (sintaxe SQL Server).',
        suggestion: 'Substitua por SELECT FIRST N ...',
      });
    }

    if (/\bAUTO_INCREMENT\b|\bSERIAL\b/.test(up)) {
      diagnostics.push({
        id: `dialect-autoinc-${lineNo}`,
        severity: 'WARNING',
        code: 'FB-DIALECT-003',
        line: lineNo,
        message: 'Firebird não usa AUTO_INCREMENT/SERIAL.',
        suggestion: 'Use GENERATED BY DEFAULT AS IDENTITY (FB 3+) ou SEQUENCE/GENERATOR + Trigger.',
      });
    }

    if (/\bIF\s+NOT\s+EXISTS\b|\bIF\s+EXISTS\b/.test(up) && /\b(CREATE|DROP)\s+TABLE\b/.test(up)) {
      diagnostics.push({
        id: `dialect-ifexists-${lineNo}`,
        severity: 'INFO',
        code: 'FB-DIALECT-004',
        line: lineNo,
        message: 'Firebird usa RECREATE TABLE ou CREATE OR ALTER em vez de IF [NOT] EXISTS.',
      });
    }
  });

  // Destructive DML without WHERE check
  const upperWhole = stripped.toUpperCase();
  const isProd = options.environment === 'PRODUCAO';
  const lineOfMatch = (re: RegExp): number => {
    const m = re.exec(upperWhole);
    if (!m) return 1;
    return upperWhole.slice(0, m.index).split('\n').length;
  };
  const deleteRe = /\bDELETE\s+FROM\s+[A-Z0-9_$"]+/;
  if (deleteRe.test(upperWhole) && !/\bWHERE\b/.test(upperWhole)) {
    diagnostics.push({
      id: 'dml-delete-no-where',
      severity: isProd ? 'ERROR' : 'WARNING',
      code: 'FB-SAFE-001',
      line: lineOfMatch(deleteRe),
      message: isProd
        ? 'DELETE sem cláusula WHERE em banco de PRODUÇÃO — apagará toda a tabela!'
        : 'DELETE sem cláusula WHERE detectado — todos os registros serão removidos.',
    });
  }
  const updateRe = /\bUPDATE\s+[A-Z0-9_$"]+\s+SET\b/;
  if (updateRe.test(upperWhole) && !/\bWHERE\b/.test(upperWhole)) {
    diagnostics.push({
      id: 'dml-update-no-where',
      severity: isProd ? 'ERROR' : 'WARNING',
      code: 'FB-SAFE-002',
      line: lineOfMatch(updateRe),
      message: isProd
        ? 'UPDATE sem cláusula WHERE em banco de PRODUÇÃO — alterará todas as linhas!'
        : 'UPDATE sem cláusula WHERE detectado — todas as linhas serão modificadas.',
    });
  }

  return diagnostics;
}
