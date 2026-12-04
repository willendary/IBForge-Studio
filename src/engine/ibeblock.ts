import { FirebirdDatabase, IbeBlockOutput, SqlValue } from './types';
import { evaluateExpression, executeSql, stripSqlComments } from './sqlEngine';

export const IBEBLOCK_TEMPLATES: { id: string; name: string; description: string; code: string }[] = [
  {
    id: 'export-csv',
    name: 'Exportar Clientes Ativos para CSV',
    description: 'Percorre SELECT via FOR EXECUTE STATEMENT e salva arquivo CSV com ibec_SaveToFile.',
    code: `EXECUTE IBEBLOCK
AS
  DECLARE VARIABLE V_ID INTEGER;
  DECLARE VARIABLE V_NOME VARCHAR(120);
  DECLARE VARIABLE V_CIDADE VARCHAR(60);
  DECLARE VARIABLE V_LIMITE NUMERIC(15,2);
  DECLARE VARIABLE V_CSV BLOB SUB_TYPE TEXT;
  DECLARE VARIABLE V_COUNT INTEGER;
BEGIN
  V_COUNT = 0;
  V_CSV = 'ID;NOME;CIDADE;LIMITE_CREDITO';
  ibec_Progress('Iniciando extração de clientes ativos...');

  FOR SELECT ID, NOME, CIDADE, LIMITE_CREDITO
        FROM CLIENTES
       WHERE ATIVO = 'S'
       ORDER BY ID
        INTO :V_ID, :V_NOME, :V_CIDADE, :V_LIMITE
  DO
  BEGIN
    V_COUNT = V_COUNT + 1;
    V_CSV = V_CSV || '\\n' || V_ID || ';' || V_NOME || ';' || V_CIDADE || ';' || V_LIMITE;
    ibec_Progress('Processado cliente #' || V_ID || ': ' || V_NOME);
  END

  ibec_SaveToFile('clientes_ativos.csv', V_CSV);
  ibec_ShowMessage('Exportação concluída com ' || V_COUNT || ' registros.');
END`,
  },
  {
    id: 'recompute-stats',
    name: 'Recalcular Seletividade de Índices (SET STATISTICS)',
    description: 'Varre RDB$INDICES e registra plano de manutenção de seletividade.',
    code: `EXECUTE IBEBLOCK
AS
  DECLARE VARIABLE V_IDX VARCHAR(64);
  DECLARE VARIABLE V_TAB VARCHAR(64);
  DECLARE VARIABLE V_TOTAL INTEGER;
BEGIN
  V_TOTAL = 0;
  ibec_Progress('Consultando RDB$INDICES para otimização...');

  FOR SELECT RDB$INDEX_NAME, RDB$RELATION_NAME
        FROM RDB$INDICES
        INTO :V_IDX, :V_TAB
  DO
  BEGIN
    V_TOTAL = V_TOTAL + 1;
    ibec_Progress('SET STATISTICS INDEX ' || V_IDX || ' (' || V_TAB || ')');
  END

  ibec_ShowMessage('Total de índices analisados: ' || V_TOTAL);
END`,
  },
  {
    id: 'audit-summary',
    name: 'Relatório Consolidado de Faturamento',
    description: 'Calcula totais de vendas via SQL e gera arquivo TXT resumido.',
    code: `EXECUTE IBEBLOCK
AS
  DECLARE VARIABLE V_VENDEDOR VARCHAR(60);
  DECLARE VARIABLE V_QTD INTEGER;
  DECLARE VARIABLE V_TOTAL NUMERIC(15,2);
  DECLARE VARIABLE V_REPORT VARCHAR(4000);
BEGIN
  V_REPORT = 'RELATORIO DE VENDAS POR VENDEDOR\\n----------------------------------';
  FOR SELECT VENDEDOR, COUNT(ID), SUM(VALOR_TOTAL)
        FROM PEDIDOS
       WHERE STATUS <> 'CANCELADO'
       GROUP BY VENDEDOR
       ORDER BY SUM(VALOR_TOTAL) DESC
        INTO :V_VENDEDOR, :V_QTD, :V_TOTAL
  DO
  BEGIN
    V_REPORT = V_REPORT || '\\n' || V_VENDEDOR || ' | Pedidos: ' || V_QTD || ' | Total: R$ ' || V_TOTAL;
  END

  ibec_SaveToFile('resumo_vendas.txt', V_REPORT);
  ibec_ShowMessage('Relatório resumo_vendas.txt gerado com sucesso.');
END`,
  },
];

function nowTime(): string {
  return new Date().toTimeString().slice(0, 8);
}

/** Execute an IBExpert IBEBlock automation script against the active database */
export function runIbeBlock(dbInput: FirebirdDatabase, rawCode: string): IbeBlockOutput {
  const t0 = performance.now();
  const logs: IbeBlockOutput['logs'] = [];
  const exportedFiles: IbeBlockOutput['exportedFiles'] = [];
  const variables: Record<string, SqlValue> = {};
  let currentDb: FirebirdDatabase = JSON.parse(JSON.stringify(dbInput));
  let mutated = false;

  const log = (level: 'INFO' | 'PROGRESS' | 'OUTPUT' | 'ERROR', text: string) => {
    logs.push({ time: nowTime(), level, text });
  };

  try {
    const code = stripSqlComments(rawCode);
    if (!/EXECUTE\s+IBEBLOCK/i.test(code)) {
      throw new Error('Bloco inválido: todo script IBEBlock deve iniciar com "EXECUTE IBEBLOCK".');
    }

    // Parse DECLARE VARIABLE declarations
    const declMatches = code.matchAll(/DECLARE\s+VARIABLE\s+([A-Z0-9_$]+)/gi);
    for (const m of declMatches) {
      variables[m[1].toUpperCase()] = null;
    }

    const beginIdx = code.search(/\bBEGIN\b/i);
    const endIdx = code.toUpperCase().lastIndexOf('END');
    if (beginIdx === -1 || endIdx <= beginIdx) {
      throw new Error('Bloco BEGIN ... END não encontrado no IBEBlock.');
    }

    const body = code.slice(beginIdx + 5, endIdx).trim();
    log('INFO', `Conectado ao contexto ${currentDb.alias} (${currentDb.username})`);

    const execStatementBlock = (blockText: string) => {
      // Split sequentially, handling FOR SELECT ... INTO ... DO BEGIN ... END blocks
      let remaining = blockText.trim();
      while (remaining.length > 0) {
        const forMatch = remaining.match(
          /^FOR\s+(SELECT[\s\S]+?)\s+INTO\s+([\s\S]+?)\s+DO\s+BEGIN([\s\S]+?)END\s*;?/i
        );
        if (forMatch) {
          const selectSql = forMatch[1].trim();
          const intoVars = forMatch[2]
            .split(',')
            .map((v) => v.trim().replace(/^:/, '').toUpperCase());
          const loopBody = forMatch[3].trim();
          const qRes = executeSql(currentDb, selectSql);
          if (!qRes.success) throw new Error(qRes.error || 'Erro no FOR SELECT do IBEBlock');
          for (const row of qRes.rows) {
            const vals = Object.values(row);
            intoVars.forEach((vn, idx) => {
              variables[vn] = vals[idx] ?? null;
            });
            execStatementBlock(loopBody);
          }
          remaining = remaining.slice(forMatch[0].length).trim();
          continue;
        }

        // Single statement ending in ;
        const semiIdx = findStatementSemicolon(remaining);
        const stmt = (semiIdx >= 0 ? remaining.slice(0, semiIdx) : remaining).trim();
        remaining = semiIdx >= 0 ? remaining.slice(semiIdx + 1).trim() : '';
        if (!stmt) continue;

        // ibec_Progress(expr)
        const progMatch = stmt.match(/^ibec_Progress\s*\(([\s\S]+)\)$/i);
        if (progMatch) {
          const val = evalIbeExpr(progMatch[1], variables, currentDb);
          log('PROGRESS', String(val ?? ''));
          continue;
        }

        // ibec_ShowMessage(expr)
        const msgMatch = stmt.match(/^ibec_ShowMessage\s*\(([\s\S]+)\)$/i);
        if (msgMatch) {
          const val = evalIbeExpr(msgMatch[1], variables, currentDb);
          log('OUTPUT', String(val ?? ''));
          continue;
        }

        // ibec_SaveToFile(filename, content)
        const saveMatch = stmt.match(/^ibec_SaveToFile\s*\(([^,]+),\s*([\s\S]+)\)$/i);
        if (saveMatch) {
          const fname = String(evalIbeExpr(saveMatch[1], variables, currentDb) ?? 'output.txt');
          const content = String(evalIbeExpr(saveMatch[2], variables, currentDb) ?? '').replace(/\\n/g, '\n');
          const mimeType = fname.endsWith('.csv') ? 'text/csv;charset=utf-8' : 'text/plain;charset=utf-8';
          exportedFiles.push({ filename: fname, content, mimeType });
          log('INFO', `Arquivo gerado: ${fname} (${content.length} bytes)`);
          continue;
        }

        // EXECUTE STATEMENT '...'
        const execStmtMatch = stmt.match(/^EXECUTE\s+STATEMENT\s+([\s\S]+)$/i);
        if (execStmtMatch) {
          const dynSql = String(evalIbeExpr(execStmtMatch[1], variables, currentDb) ?? '');
          const r = executeSql(currentDb, dynSql);
          if (!r.success) throw new Error(r.error);
          if (r.mutatedDatabase) {
            currentDb = r.mutatedDatabase;
            mutated = true;
          }
          log('INFO', `EXECUTE STATEMENT: ${r.message}`);
          continue;
        }

        // Direct DML inside block
        if (/^(INSERT|UPDATE|DELETE)\b/i.test(stmt)) {
          const resolved = stmt.replace(/:([A-Z0-9_$]+)/gi, (_, vn: string) => {
            const v = variables[vn.toUpperCase()];
            if (v === null || v === undefined) return 'NULL';
            return typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`;
          });
          const r = executeSql(currentDb, resolved);
          if (!r.success) throw new Error(r.error);
          if (r.mutatedDatabase) {
            currentDb = r.mutatedDatabase;
            mutated = true;
          }
          log('INFO', r.message);
          continue;
        }

        // Assignment: VAR = EXPR
        const assignMatch = stmt.match(/^([A-Z0-9_$]+)\s*=\s*([\s\S]+)$/i);
        if (assignMatch) {
          const varName = assignMatch[1].toUpperCase();
          variables[varName] = evalIbeExpr(assignMatch[2], variables, currentDb);
          continue;
        }
      }
    };

    execStatementBlock(body);
    log('INFO', 'IBEBlock finalizado sem erros.');

    return {
      success: true,
      logs,
      exportedFiles,
      variables,
      durationMs: Number(Math.max(1, performance.now() - t0).toFixed(2)),
      mutatedDatabase: mutated ? currentDb : undefined,
    };
  } catch (err) {
    log('ERROR', err instanceof Error ? err.message : String(err));
    return {
      success: false,
      logs,
      exportedFiles,
      variables,
      durationMs: Number(Math.max(1, performance.now() - t0).toFixed(2)),
    };
  }
}

function evalIbeExpr(expr: string, vars: Record<string, SqlValue>, db: FirebirdDatabase): SqlValue {
  const val = evaluateExpression(expr, vars, db, vars);
  if (typeof val === 'string') return val.replace(/\\n/g, '\n');
  return val;
}

function findStatementSemicolon(str: string): number {
  let inSingle = false;
  for (let i = 0; i < str.length; i++) {
    if (str[i] === "'") {
      if (inSingle && str[i + 1] === "'") {
        i++;
        continue;
      }
      inSingle = !inSingle;
    } else if (!inSingle && str[i] === ';') {
      return i;
    }
  }
  return -1;
}
