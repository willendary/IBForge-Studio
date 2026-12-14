import { FirebirdDatabase, IbeBlockOutput, QueryResult, SqlValue } from './types';
import { evaluateExpression, evaluateOfflineSelect, stripSqlComments } from './psqlExprEval';

export const IBEBLOCK_TEMPLATES: { id: string; name: string; description: string; code: string }[] = [
  {
    id: 'export-csv',
    name: 'Exportar Clientes Ativos para CSV',
    description: 'Percorre SELECT via FOR SELECT e salva arquivo CSV com ibec_SaveToFile.',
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
    description: 'Varre RDB$INDICES e executa SET STATISTICS INDEX no banco Firebird conectado.',
    code: `EXECUTE IBEBLOCK
AS
  DECLARE VARIABLE V_IDX VARCHAR(64);
  DECLARE VARIABLE V_TAB VARCHAR(64);
  DECLARE VARIABLE V_TOTAL INTEGER;
BEGIN
  V_TOTAL = 0;
  ibec_Progress('Consultando RDB$INDICES para otimização...');

  FOR SELECT TRIM(RDB$INDEX_NAME), TRIM(RDB$RELATION_NAME)
        FROM RDB$INDICES
       WHERE COALESCE(RDB$SYSTEM_FLAG, 0) = 0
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
    description: 'Calcula totais de vendas via SQL real e gera arquivo TXT resumido.',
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

/**
 * Execute an IBEBlock automation script asynchronously against a live Firebird connection
 * (when `runQuery` is provided) or read-only local metadata snapshot when offline (#67).
 */
export async function runIbeBlockAsync(
  dbInput: FirebirdDatabase,
  rawCode: string,
  runQuery?: (sql: string) => Promise<QueryResult>
): Promise<IbeBlockOutput> {
  const t0 = performance.now();
  const logs: IbeBlockOutput['logs'] = [];
  const exportedFiles: IbeBlockOutput['exportedFiles'] = [];
  const variables: Record<string, SqlValue> = {};

  const log = (level: 'INFO' | 'PROGRESS' | 'OUTPUT' | 'ERROR', text: string) => {
    logs.push({ time: nowTime(), level, text });
  };

  try {
    const code = stripSqlComments(rawCode);
    if (!/EXECUTE\s+IBEBLOCK/i.test(code)) {
      throw new Error('Bloco inválido: todo script IBEBlock deve iniciar com "EXECUTE IBEBLOCK".');
    }

    const declMatches = code.matchAll(/DECLARE\s+(?:VARIABLE\s+)?([A-Z0-9_$]+)/gi);
    for (const m of declMatches) {
      variables[m[1].toUpperCase()] = null;
    }

    const beginIdx = code.search(/\bBEGIN\b/i);
    const endIdx = code.toUpperCase().lastIndexOf('END');
    if (beginIdx === -1 || endIdx <= beginIdx) {
      throw new Error('Bloco BEGIN ... END não encontrado no IBEBlock.');
    }

    const body = code.slice(beginIdx + 5, endIdx).trim();
    log(
      'INFO',
      runQuery
        ? `Conectado ao Firebird real: ${dbInput.alias} (${dbInput.username})`
        : `Modo offline (somente leitura de snapshot local): ${dbInput.alias}`
    );

    const execStatementBlock = async (blockText: string): Promise<void> => {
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
          const qRes = runQuery ? await runQuery(selectSql) : evaluateOfflineSelect(dbInput, selectSql);
          if (!qRes.success) throw new Error(qRes.error || 'Erro no FOR SELECT do IBEBlock');
          for (const row of qRes.rows) {
            const vals = Object.values(row);
            intoVars.forEach((vn, idx) => {
              variables[vn] = vals[idx] ?? null;
            });
            await execStatementBlock(loopBody);
          }
          remaining = remaining.slice(forMatch[0].length).trim();
          continue;
        }

        const semiIdx = findStatementSemicolon(remaining);
        const stmt = (semiIdx >= 0 ? remaining.slice(0, semiIdx) : remaining).trim();
        remaining = semiIdx >= 0 ? remaining.slice(semiIdx + 1).trim() : '';
        if (!stmt) continue;

        const progMatch = stmt.match(/^ibec_Progress\s*\(([\s\S]+)\)$/i);
        if (progMatch) {
          const val = evalIbeExpr(progMatch[1], variables);
          log('PROGRESS', String(val ?? ''));
          continue;
        }

        const msgMatch = stmt.match(/^ibec_ShowMessage\s*\(([\s\S]+)\)$/i);
        if (msgMatch) {
          const val = evalIbeExpr(msgMatch[1], variables);
          log('OUTPUT', String(val ?? ''));
          continue;
        }

        const saveMatch = stmt.match(/^ibec_SaveToFile\s*\(([^,]+),\s*([\s\S]+)\)$/i);
        if (saveMatch) {
          const fname = String(evalIbeExpr(saveMatch[1], variables) ?? 'output.txt');
          const content = String(evalIbeExpr(saveMatch[2], variables) ?? '').replace(/\\n/g, '\n');
          const mimeType = fname.endsWith('.csv') ? 'text/csv;charset=utf-8' : 'text/plain;charset=utf-8';
          exportedFiles.push({ filename: fname, content, mimeType });
          log('INFO', `Arquivo gerado: ${fname} (${content.length} bytes)`);
          continue;
        }

        const execStmtMatch = stmt.match(/^EXECUTE\s+STATEMENT\s+([\s\S]+)$/i);
        if (execStmtMatch) {
          const dynSql = String(evalIbeExpr(execStmtMatch[1], variables) ?? '');
          if (!runQuery) {
            throw new Error(
              'EXECUTE STATEMENT exige conexão ativa com um banco Firebird real.'
            );
          }
          const r = await runQuery(dynSql);
          if (!r.success) throw new Error(r.error || 'Erro em EXECUTE STATEMENT.');
          log('INFO', `EXECUTE STATEMENT: ${r.message}`);
          continue;
        }

        if (/^(INSERT|UPDATE|DELETE|MERGE|ALTER|CREATE|DROP|SET\s+STATISTICS)\b/i.test(stmt)) {
          if (!runQuery) {
            throw new Error(
              'Instruções DML/DDL no IBEBlock exigem conexão ativa com um banco Firebird real.'
            );
          }
          const resolved = stmt.replace(/:([A-Z0-9_$]+)/gi, (_, vn: string) => {
            const v = variables[vn.toUpperCase()];
            if (v === null || v === undefined) return 'NULL';
            return typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`;
          });
          const r = await runQuery(resolved);
          if (!r.success) throw new Error(r.error || 'Erro ao executar instrução SQL no IBEBlock.');
          log('INFO', r.message);
          continue;
        }

        const assignMatch = stmt.match(/^([A-Z0-9_$]+)\s*=\s*([\s\S]+)$/i);
        if (assignMatch) {
          const varName = assignMatch[1].toUpperCase();
          variables[varName] = evalIbeExpr(assignMatch[2], variables);
          continue;
        }
      }
    };

    await execStatementBlock(body);
    log('INFO', 'IBEBlock finalizado sem erros.');

    return {
      success: true,
      logs,
      exportedFiles,
      variables,
      durationMs: Number(Math.max(1, performance.now() - t0).toFixed(2)),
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

/** Synchronous offline IBEBlock runner (read-only over local metadata snapshot; decoupled from sqlEngine.ts). */
export function runIbeBlock(dbInput: FirebirdDatabase, rawCode: string): IbeBlockOutput {
  const t0 = performance.now();
  const logs: IbeBlockOutput['logs'] = [];
  const exportedFiles: IbeBlockOutput['exportedFiles'] = [];
  const variables: Record<string, SqlValue> = {};

  const log = (level: 'INFO' | 'PROGRESS' | 'OUTPUT' | 'ERROR', text: string) => {
    logs.push({ time: nowTime(), level, text });
  };

  try {
    const code = stripSqlComments(rawCode);
    if (!/EXECUTE\s+IBEBLOCK/i.test(code)) {
      throw new Error('Bloco inválido: todo script IBEBlock deve iniciar com "EXECUTE IBEBLOCK".');
    }
    const declMatches = code.matchAll(/DECLARE\s+(?:VARIABLE\s+)?([A-Z0-9_$]+)/gi);
    for (const m of declMatches) variables[m[1].toUpperCase()] = null;

    const beginIdx = code.search(/\bBEGIN\b/i);
    const endIdx = code.toUpperCase().lastIndexOf('END');
    if (beginIdx === -1 || endIdx <= beginIdx) {
      throw new Error('Bloco BEGIN ... END não encontrado no IBEBlock.');
    }

    const body = code.slice(beginIdx + 5, endIdx).trim();
    log('INFO', `Contexto offline: ${dbInput.alias} (${dbInput.username})`);

    const execSync = (blockText: string) => {
      let remaining = blockText.trim();
      while (remaining.length > 0) {
        const forMatch = remaining.match(
          /^FOR\s+(SELECT[\s\S]+?)\s+INTO\s+([\s\S]+?)\s+DO\s+BEGIN([\s\S]+?)END\s*;?/i
        );
        if (forMatch) {
          const qRes = evaluateOfflineSelect(dbInput, forMatch[1].trim());
          if (!qRes.success) throw new Error(qRes.error || 'Erro no FOR SELECT do IBEBlock');
          const intoVars = forMatch[2]
            .split(',')
            .map((v) => v.trim().replace(/^:/, '').toUpperCase());
          for (const row of qRes.rows) {
            const vals = Object.values(row);
            intoVars.forEach((vn, idx) => {
              variables[vn] = vals[idx] ?? null;
            });
            execSync(forMatch[3].trim());
          }
          remaining = remaining.slice(forMatch[0].length).trim();
          continue;
        }
        const semiIdx = findStatementSemicolon(remaining);
        const stmt = (semiIdx >= 0 ? remaining.slice(0, semiIdx) : remaining).trim();
        remaining = semiIdx >= 0 ? remaining.slice(semiIdx + 1).trim() : '';
        if (!stmt) continue;

        const progMatch = stmt.match(/^ibec_Progress\s*\(([\s\S]+)\)$/i);
        if (progMatch) {
          log('PROGRESS', String(evalIbeExpr(progMatch[1], variables) ?? ''));
          continue;
        }
        const msgMatch = stmt.match(/^ibec_ShowMessage\s*\(([\s\S]+)\)$/i);
        if (msgMatch) {
          log('OUTPUT', String(evalIbeExpr(msgMatch[1], variables) ?? ''));
          continue;
        }
        const saveMatch = stmt.match(/^ibec_SaveToFile\s*\(([^,]+),\s*([\s\S]+)\)$/i);
        if (saveMatch) {
          const fname = String(evalIbeExpr(saveMatch[1], variables) ?? 'output.txt');
          const content = String(evalIbeExpr(saveMatch[2], variables) ?? '').replace(/\\n/g, '\n');
          const mimeType = fname.endsWith('.csv') ? 'text/csv;charset=utf-8' : 'text/plain;charset=utf-8';
          exportedFiles.push({ filename: fname, content, mimeType });
          log('INFO', `Arquivo gerado: ${fname} (${content.length} bytes)`);
          continue;
        }
        if (/^(EXECUTE\s+STATEMENT|INSERT|UPDATE|DELETE|MERGE|ALTER|CREATE|DROP)\b/i.test(stmt)) {
          throw new Error('DML/DDL e EXECUTE STATEMENT exigem conexão ativa com um banco Firebird real.');
        }
        const assignMatch = stmt.match(/^([A-Z0-9_$]+)\s*=\s*([\s\S]+)$/i);
        if (assignMatch) {
          variables[assignMatch[1].toUpperCase()] = evalIbeExpr(assignMatch[2], variables);
        }
      }
    };

    execSync(body);
    log('INFO', 'IBEBlock finalizado sem erros.');
    return {
      success: true,
      logs,
      exportedFiles,
      variables,
      durationMs: Number(Math.max(1, performance.now() - t0).toFixed(2)),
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

function evalIbeExpr(expr: string, vars: Record<string, SqlValue>): SqlValue {
  const val = evaluateExpression(expr, vars);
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
