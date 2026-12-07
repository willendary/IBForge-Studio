import React, { useMemo, useState } from 'react';
import {
  Play,
  CheckCircle2,
  RotateCcw,
  Download,
  Clock,
  FileSearch,
  BarChart3,
  MessageSquare,
  History,
  Table2,
  Sparkles,
  FileText,
  AlignLeft,
  ShieldAlert,
  Loader2,
  Square,
} from 'lucide-react';
import {
  FirebirdDatabase,
  IsolationLevel,
  QueryResult,
  SqlHistoryItem,
  SqlValue,
  TransactionState,
} from '../engine/types';
import { SqlCodeEditor } from './SqlCodeEditor';
import {
  downloadTextFile,
  rowsToCsv,
  rowsToExcelXml,
  rowsToHtmlTable,
  rowsToMarkdown,
  rowsToSqlInserts,
} from '../utils/exportUtils';
import {
  analyzeSqlSafety,
  bindNamedParameters,
  extractNamedParameters,
  formatFirebirdSql,
  getContextSuggestions,
} from '../engine/proFeatures';

interface SqlEditorTabProps {
  db: FirebirdDatabase;
  sql: string;
  onChangeSql: (sql: string) => void;
  result: QueryResult | null;
  txState: TransactionState;
  history: SqlHistoryItem[];
  isExecuting?: boolean;
  onExecute: (sql: string) => void;
  onCancel?: () => void;
  onPrepareOnly: (sql: string) => void;
  onCommit: (retaining?: boolean) => void;
  onRollback: (retaining?: boolean) => void;
  onToggleAutoCommit: () => void;
  onChangeIsolation: (level: IsolationLevel) => void;
  onOpenBlob: (title: string, value: string) => void;
}

const QUICK_SNIPPETS: { label: string; sql: string }[] = [
  {
    label: 'Faturamento por Cliente (JOIN + GROUP BY)',
    sql: `SELECT
  c.ID,
  c.NOME,
  c.UF,
  COUNT(p.ID) AS QTD_PEDIDOS,
  COALESCE(SUM(p.VALOR_TOTAL), 0) AS TOTAL_COMPRAS
FROM CLIENTES c
LEFT JOIN PEDIDOS p ON p.CLIENTE_ID = c.ID
WHERE c.ATIVO = 'S'
GROUP BY c.ID, c.NOME, c.UF
ORDER BY TOTAL_COMPRAS DESC;`,
  },
  {
    label: 'Consultar View VW_ESTOQUE_CATALOGO',
    sql: `SELECT FIRST 10 *
FROM VW_ESTOQUE_CATALOGO
ORDER BY PRECO_UNITARIO DESC;`,
  },
  {
    label: 'Executar Procedure SP_TOP_VENDEDORES',
    sql: `SELECT * FROM SP_TOP_VENDEDORES;`,
  },
  {
    label: 'Consultar Tabelas de Sistema (RDB$RELATIONS)',
    sql: `SELECT RDB$RELATION_NAME, RDB$RELATION_TYPE, RDB$OWNER_NAME
FROM RDB$RELATIONS
ORDER BY RDB$RELATION_TYPE, RDB$RELATION_NAME;`,
  },
  {
    label: 'Inserir Novo Cliente (Dispara Trigger BI + Generator)',
    sql: `INSERT INTO CLIENTES (NOME, CNPJ, EMAIL, CIDADE, UF, LIMITE_CREDITO)
VALUES ('TechSul Sistemas Ltda', '78.901.234/0001-56', 'ti@techsul.com.br', 'Porto Alegre', 'RS', 75000.00);`,
  },
  {
    label: 'Consultar Monitoramento (MON$ATTACHMENTS)',
    sql: `SELECT * FROM MON$ATTACHMENTS;`,
  },
  {
    label: 'EXECUTE BLOCK Parametrizado (:P_UF)',
    sql: `EXECUTE BLOCK (P_UF CHAR(2) = :P_UF)
RETURNS (ID INTEGER, NOME VARCHAR(120), CIDADE VARCHAR(60))
AS
BEGIN
  SELECT ID, NOME, CIDADE FROM CLIENTES WHERE UF = :P_UF;
END`,
  },
  {
    label: 'Snippet PSQL — Trigger de Auditoria',
    sql: `SET TERM ^ ;
CREATE OR ALTER TRIGGER TRG_CLIENTES_AUDIT AFTER UPDATE ON CLIENTES
AS
BEGIN
  INSERT INTO AUDITORIA_LOG (TABELA, OPERACAO, CHAVE_REGISTRO, USUARIO, DETALHES)
  VALUES ('CLIENTES', 'UPDATE', NEW.ID, CURRENT_USER, 'Registro atualizado');
END^
SET TERM ; ^`,
  },
];

type SubTab = 'DATA' | 'PLAN' | 'PERF' | 'MSG' | 'HISTORY';

export const SqlEditorTab: React.FC<SqlEditorTabProps> = ({
  db,
  sql,
  onChangeSql,
  result,
  txState,
  history,
  isExecuting = false,
  onExecute,
  onCancel,
  onPrepareOnly,
  onCommit,
  onRollback,
  onToggleAutoCommit,
  onChangeIsolation,
  onOpenBlob,
}) => {
  const [subTab, setSubTab] = useState<SubTab>('DATA');
  const [gridFilter, setGridFilter] = useState('');
  const [exportFormat, setExportFormat] = useState<'CSV' | 'XLS' | 'JSON' | 'SQL' | 'HTML' | 'MD'>('CSV');
  const [paramValues, setParamValues] = useState<Record<string, string>>({ P_UF: 'SP' });
  const [pendingDangerSql, setPendingDangerSql] = useState<{ sql: string; reason: string } | null>(null);

  const suggestions = useMemo(() => getContextSuggestions(db, sql), [db, sql]);
  const detectedParams = useMemo(() => extractNamedParameters(sql), [sql]);

  const resolveSqlWithParams = (rawSql: string): string => {
    if (detectedParams.length === 0) return rawSql;
    const bound = bindNamedParameters(rawSql, paramValues);
    if (/^\s*EXECUTE\s+BLOCK\b/i.test(bound)) {
      const bodyMatch = bound.match(/\bBEGIN\b([\s\S]*)\bEND\b/i);
      const inner = bodyMatch ? bodyMatch[1] : bound;
      const stmtMatch = inner.match(/\b(SELECT|INSERT|UPDATE|DELETE)\b[\s\S]*?;/i);
      if (stmtMatch) return stmtMatch[0];
    }
    return bound;
  };

  const runWithSafetyCheck = (rawSql: string, bypassGuard = false) => {
    const finalSql = resolveSqlWithParams(rawSql);
    if (!bypassGuard) {
      const safety = analyzeSqlSafety(db, finalSql);
      if (safety.dangerous) {
        setPendingDangerSql({ sql: finalSql, reason: safety.reason });
        return;
      }
    }
    setPendingDangerSql(null);
    onExecute(finalSql);
    setSubTab('DATA');
  };

  const filteredRows = useMemo(() => {
    if (!result || !result.rows.length) return [];
    const q = gridFilter.trim().toLowerCase();
    if (!q) return result.rows;
    return result.rows.filter((r) =>
      Object.values(r).some((v) => v !== null && String(v).toLowerCase().includes(q))
    );
  }, [result, gridFilter]);

  const handleExport = () => {
    if (!result || result.columns.length === 0) return;
    const cols = result.columns.map((c) => c.name);
    const stamp = new Date().toISOString().slice(0, 10);
    if (exportFormat === 'CSV') {
      downloadTextFile(`consulta_${stamp}.csv`, rowsToCsv(cols, filteredRows), 'text/csv;charset=utf-8');
    } else if (exportFormat === 'XLS') {
      downloadTextFile(`consulta_${stamp}.xls`, rowsToExcelXml('Resultado', cols, filteredRows), 'application/vnd.ms-excel;charset=utf-8');
    } else if (exportFormat === 'JSON') {
      downloadTextFile(`consulta_${stamp}.json`, JSON.stringify(filteredRows, null, 2), 'application/json');
    } else if (exportFormat === 'SQL') {
      downloadTextFile(`consulta_${stamp}.sql`, rowsToSqlInserts('RESULTADO', cols, filteredRows), 'text/plain;charset=utf-8');
    } else if (exportFormat === 'MD') {
      downloadTextFile(`consulta_${stamp}.md`, rowsToMarkdown(cols, filteredRows), 'text/markdown;charset=utf-8');
    } else {
      downloadTextFile(`consulta_${stamp}.html`, rowsToHtmlTable('Resultado SQL', cols, filteredRows), 'text/html;charset=utf-8');
    }
  };

  const renderCell = (colName: string, val: SqlValue, dataType: string) => {
    if (val === null || val === undefined) {
      return <span className="italic text-slate-400 dark:text-slate-500 text-[11px]">NULL</span>;
    }
    const isBlob = dataType.includes('BLOB') || String(val).length > 70 || String(val).includes('\n');
    if (isBlob) {
      return (
        <button
          type="button"
          onClick={() => onOpenBlob(`${colName} (BLOB)`, String(val))}
          className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-400 hover:underline text-xs font-mono"
        >
          <FileText className="w-3 h-3 shrink-0" />
          <span className="truncate max-w-[200px]">{String(val).replace(/\n/g, ' ')}</span>
        </button>
      );
    }
    if (typeof val === 'number') {
      return (
        <span className="block text-right font-mono tabular-nums">
          {Number.isInteger(val) ? val : val.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
        </span>
      );
    }
    return <span className="truncate block max-w-[280px]">{String(val)}</span>;
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* SQL Execution & Transaction Bar */}
      <div className="px-3 py-2 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            disabled={isExecuting}
            onClick={() => runWithSafetyCheck(sql, false)}
            className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 disabled:opacity-60 disabled:cursor-wait rounded flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            {isExecuting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
            )}
            {isExecuting ? 'Executando...' : 'Executar (F9)'}
          </button>

          {isExecuting && onCancel && (
            <button
              type="button"
              onClick={onCancel}
              title="Cancelar execução da consulta no Firebird"
              className="px-2.5 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Square className="w-3 h-3 fill-current" aria-hidden="true" />
              Cancelar
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              onPrepareOnly(resolveSqlWithParams(sql));
              setSubTab('PLAN');
            }}
            className="px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <FileSearch className="w-3.5 h-3.5" aria-hidden="true" />
            Analisar Plano
          </button>

          <button
            type="button"
            onClick={() => onChangeSql(formatFirebirdSql(sql))}
            title="Formatar e indentar SQL / PSQL automaticamente"
            className="px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <AlignLeft className="w-3.5 h-3.5" aria-hidden="true" />
            Formatar
          </button>

          <div className="h-5 w-px bg-slate-200 dark:bg-slate-700 mx-1" aria-hidden="true" />

          {/* Transaction Controls */}
          <button
            type="button"
            onClick={() => onCommit(false)}
            disabled={txState.pendingOps === 0}
            className="px-2.5 py-1.5 text-xs font-medium rounded flex items-center gap-1 transition-colors whitespace-nowrap disabled:opacity-40 text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100 dark:hover:bg-emerald-900/50"
          >
            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
            Commit ({txState.pendingOps})
          </button>

          <button
            type="button"
            onClick={() => onRollback(false)}
            disabled={txState.pendingOps === 0}
            className="px-2.5 py-1.5 text-xs font-medium rounded flex items-center gap-1 transition-colors whitespace-nowrap disabled:opacity-40 text-red-800 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 hover:bg-red-100 dark:hover:bg-red-900/50"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            Rollback
          </button>

          <label className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400 ml-1 cursor-pointer whitespace-nowrap">
            <input
              type="checkbox"
              checked={txState.autoCommit}
              onChange={onToggleAutoCommit}
              className="rounded border-slate-300 dark:border-slate-700 text-blue-700 focus:ring-blue-600"
            />
            Auto-Commit
          </label>
        </div>

        <div className="flex items-center gap-2">
          <select
            aria-label="Nível de isolamento da transação"
            value={txState.isolation}
            onChange={(e) => onChangeIsolation(e.target.value as IsolationLevel)}
            className="px-2 py-1 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded text-slate-700 dark:text-slate-300"
          >
            <option value="READ COMMITTED">READ COMMITTED</option>
            <option value="SNAPSHOT (CONCURRENCY)">SNAPSHOT</option>
            <option value="CONSISTENCY (TABLE STABILITY)">CONSISTENCY</option>
          </select>

          <select
            aria-label="Exemplos rápidos de consulta SQL"
            value=""
            onChange={(e) => {
              if (e.target.value) onChangeSql(e.target.value);
            }}
            className="px-2 py-1 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded text-slate-700 dark:text-slate-300 max-w-[210px]"
          >
            <option value="">Consultas Exemplo...</option>
            {QUICK_SNIPPETS.map((s) => (
              <option key={s.label} value={s.sql}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Production Safety Guard Banner */}
      {pendingDangerSql && (
        <div role="alert" className="mx-3 mt-2 p-2.5 bg-red-50 dark:bg-red-950/50 border border-red-300 dark:border-red-800 rounded flex flex-wrap items-center justify-between gap-2 text-xs text-red-900 dark:text-red-200">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0 text-red-600" />
            <span className="font-medium">{pendingDangerSql.reason}</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPendingDangerSql(null)}
              className="px-2.5 py-1 bg-white dark:bg-slate-900 border border-red-200 dark:border-red-800 rounded"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => runWithSafetyCheck(pendingDangerSql.sql, true)}
              className="px-2.5 py-1 font-semibold text-white bg-red-700 hover:bg-red-800 rounded"
            >
              Confirmar Execução em Produção
            </button>
          </div>
        </div>
      )}

      {/* Named Parameter Bar (:PARAM / EXECUTE BLOCK) */}
      {detectedParams.length > 0 && (
        <div className="mx-3 mt-2 px-2.5 py-1.5 bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900 rounded flex flex-wrap items-center gap-3 text-xs">
          <span className="font-semibold text-blue-900 dark:text-blue-200">Parâmetros detectados:</span>
          {detectedParams.map((p) => (
            <label key={p} className="flex items-center gap-1.5 font-mono">
              <span className="text-blue-700 dark:text-blue-400">:{p} =</span>
              <input
                type="text"
                value={paramValues[p] ?? ''}
                onChange={(e) => setParamValues((prev) => ({ ...prev, [p]: e.target.value }))}
                placeholder="valor"
                className="w-24 px-2 py-0.5 text-xs bg-white dark:bg-slate-950 border border-blue-200 dark:border-blue-800 rounded"
              />
            </label>
          ))}
        </div>
      )}

      {/* Top Pane: SQL Code Editor */}
      <div className="h-[47%] min-h-[200px] p-3 pb-1.5 flex flex-col">
        <SqlCodeEditor
          value={sql}
          onChange={onChangeSql}
          onExecuteShortcut={() => runWithSafetyCheck(sql, false)}
          ariaLabel="Editor de comando SQL Firebird"
          placeholder="Digite uma consulta SQL Firebird (SELECT, INSERT, UPDATE, DELETE, EXECUTE BLOCK, DDL) e pressione F9..."
          suggestions={suggestions}
        />
      </div>

      {/* Bottom Pane: Results / Plan / Performance / Messages / History */}
      <div className="flex-1 min-h-0 flex flex-col px-3 pt-1.5 pb-3">
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 mb-2 gap-2">
          <div role="tablist" aria-label="Abas de resultado SQL" className="flex items-center gap-1 overflow-x-auto">
            {(
              [
                { id: 'DATA', label: 'Dados', icon: <Table2 className="w-3.5 h-3.5" />, count: result?.rows.length },
                { id: 'PLAN', label: 'Plano de Execução', icon: <FileSearch className="w-3.5 h-3.5" /> },
                { id: 'PERF', label: 'Performance', icon: <BarChart3 className="w-3.5 h-3.5" /> },
                { id: 'MSG', label: 'Mensagens', icon: <MessageSquare className="w-3.5 h-3.5" /> },
                { id: 'HISTORY', label: 'Histórico SQL', icon: <History className="w-3.5 h-3.5" />, count: history.length },
              ] as { id: SubTab; label: string; icon: React.ReactNode; count?: number }[]
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={subTab === t.id}
                onClick={() => setSubTab(t.id)}
                className={`px-3 py-1.5 text-xs font-medium border-b-2 flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                  subTab === t.id
                    ? 'border-blue-700 dark:border-blue-400 text-blue-800 dark:text-blue-300'
                    : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <span aria-hidden="true">{t.icon}</span>
                <span>{t.label}</span>
                {t.count !== undefined && (
                  <span className="font-mono text-[11px] text-slate-400">({t.count})</span>
                )}
              </button>
            ))}
          </div>

          {subTab === 'DATA' && result && result.rows.length > 0 && (
            <div className="flex items-center gap-1.5 pb-1 shrink-0">
              <input
                type="text"
                value={gridFilter}
                onChange={(e) => setGridFilter(e.target.value)}
                placeholder="Filtrar linhas..."
                aria-label="Filtrar linhas do resultado"
                className="px-2 py-1 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded w-36 text-slate-800 dark:text-slate-200"
              />
              <select
                aria-label="Formato de exportação"
                value={exportFormat}
                onChange={(e) => setExportFormat(e.target.value as 'CSV' | 'XLS' | 'JSON' | 'SQL' | 'HTML' | 'MD')}
                className="px-1.5 py-1 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded text-slate-700 dark:text-slate-300"
              >
                <option value="CSV">CSV</option>
                <option value="XLS">Excel (.xls)</option>
                <option value="JSON">JSON</option>
                <option value="SQL">SQL INSERT</option>
                <option value="HTML">HTML</option>
                <option value="MD">Markdown</option>
              </select>
              <button
                type="button"
                onClick={handleExport}
                className="px-2 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded flex items-center gap-1 whitespace-nowrap"
              >
                <Download className="w-3 h-3" aria-hidden="true" />
                Exportar
              </button>
            </div>
          )}
        </div>

        {/* Sub-tab Body */}
        <div className="flex-1 min-h-0 overflow-auto border border-slate-200 dark:border-slate-800 rounded-md bg-white dark:bg-slate-950">
          {/* Error Banner */}
          {result && !result.success && (
            <div role="alert" className="p-4 bg-red-50 dark:bg-red-950/40 text-red-900 dark:text-red-200 border-b border-red-200 dark:border-red-900 text-xs space-y-1">
              <div className="font-semibold">
                Erro de Execução Firebird {result.iscErrorCode ? `(ISC ${result.iscErrorCode} / SQLSTATE ${result.sqlState})` : ''}
              </div>
              <div className="font-mono">{result.error}</div>
            </div>
          )}

          {subTab === 'DATA' && (
            <>
              {isExecuting ? (
                <div className="h-full flex flex-col items-center justify-center p-8 text-center text-slate-500 dark:text-slate-400 gap-2.5">
                  <Loader2 className="w-6 h-6 animate-spin text-blue-600 dark:text-blue-400" />
                  <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                    Executando consulta em {db.alias}...
                  </p>
                  <p className="text-xs">
                    Aguardando resposta do servidor Firebird (limite padrão: 500 registros / timeout 30s).
                  </p>
                  {onCancel && (
                    <button
                      type="button"
                      onClick={onCancel}
                      className="mt-1 px-3 py-1.5 text-xs font-semibold text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 hover:bg-red-100 dark:hover:bg-red-900/60 rounded-md inline-flex items-center gap-1.5 transition-colors"
                    >
                      <Square className="w-3 h-3 fill-current" />
                      Cancelar consulta
                    </button>
                  )}
                </div>
              ) : !result ? (
                <div className="h-full flex flex-col items-center justify-center p-8 text-center text-slate-500 dark:text-slate-400">
                  <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                    Pronto para executar consultas em {db.alias}
                  </p>
                  <p className="text-xs mt-1">
                    Pressione <span className="font-mono font-semibold">F9</span> ou clique em Executar para visualizar dados, plano de execução e estatísticas.
                  </p>
                </div>
              ) : result.success && result.columns.length === 0 ? (
                <div className="p-6 text-xs text-emerald-800 dark:text-emerald-300 space-y-1">
                  <div className="font-semibold text-sm">{result.message}</div>
                  <div className="font-mono text-slate-500 dark:text-slate-400">
                    Tempo de execução: {result.durationMs} ms · Prepare: {result.prepareMs} ms · Transação #{txState.txId}
                  </div>
                </div>
              ) : result.success ? (
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 z-10">
                    <tr>
                      <th className="px-2.5 py-2 font-mono text-[11px] font-medium text-slate-400 border-r border-slate-200 dark:border-slate-800 w-10 text-right">
                        #
                      </th>
                      {result.columns.map((col) => (
                        <th
                          key={col.name}
                          className="px-3 py-2 font-mono font-semibold text-slate-800 dark:text-slate-200 border-r border-slate-200 dark:border-slate-800 whitespace-nowrap"
                        >
                          <div>{col.name}</div>
                          <div className="text-[10px] font-normal text-slate-400">{col.dataType}</div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    {filteredRows.map((row, rIdx) => (
                      <tr
                        key={rIdx}
                        className="hover:bg-blue-50/50 dark:hover:bg-blue-950/30 transition-colors"
                      >
                        <td className="px-2.5 py-1.5 font-mono text-[11px] text-slate-400 border-r border-slate-100 dark:border-slate-800 text-right">
                          {rIdx + 1}
                        </td>
                        {result.columns.map((col) => (
                          <td
                            key={col.name}
                            className="px-3 py-1.5 text-slate-800 dark:text-slate-200 border-r border-slate-100 dark:border-slate-800 whitespace-nowrap"
                          >
                            {renderCell(col.name, row[col.name], col.dataType)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : null}
            </>
          )}

          {subTab === 'PLAN' && (
            <div className="p-4 space-y-4 text-xs">
              {result?.plan ? (
                <>
                  <div>
                    <h4 className="font-display font-semibold text-slate-900 dark:text-slate-100 mb-1.5">
                      Plano Gerado pelo Otimizador Firebird
                    </h4>
                    <pre className="p-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded font-mono text-[12px] text-blue-800 dark:text-blue-300 overflow-x-auto">
                      {result.plan.planText}
                    </pre>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-1">
                    <div className="p-3 border border-slate-200 dark:border-slate-800 rounded">
                      <div className="text-slate-500 dark:text-slate-400">Custo Estimado</div>
                      <div className="font-mono text-lg font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                        {result.plan.estimatedCost}
                      </div>
                    </div>
                    <div className="p-3 border border-slate-200 dark:border-slate-800 rounded">
                      <div className="text-slate-500 dark:text-slate-400">Leituras Indexadas</div>
                      <div className="font-mono text-sm font-medium text-emerald-700 dark:text-emerald-400 mt-1">
                        {result.plan.indexedScans.length > 0
                          ? result.plan.indexedScans.map((s) => `${s.table} (${s.index})`).join(', ')
                          : 'Nenhuma'}
                      </div>
                    </div>
                    <div className="p-3 border border-slate-200 dark:border-slate-800 rounded">
                      <div className="text-slate-500 dark:text-slate-400">Leituras NATURAL</div>
                      <div className="font-mono text-sm font-medium text-amber-700 dark:text-amber-400 mt-1">
                        {result.plan.naturalScans.length > 0 ? result.plan.naturalScans.join(', ') : 'Nenhuma'}
                      </div>
                    </div>
                  </div>
                  <div>
                    <h4 className="font-display font-semibold text-slate-900 dark:text-slate-100 mb-1.5 flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400" />
                      Recomendações do Plan Analyzer
                    </h4>
                    <ul className="space-y-1 text-slate-700 dark:text-slate-300 list-disc pl-5">
                      {result.plan.hints.map((h, i) => (
                        <li key={i}>{h}</li>
                      ))}
                    </ul>
                  </div>
                </>
              ) : (
                <div className="text-slate-500 dark:text-slate-400">
                  Execute uma instrução SELECT ou clique em Analisar Plano para inspecionar o plano de execução.
                </div>
              )}
            </div>
          )}

          {subTab === 'PERF' && (
            <div className="p-4 space-y-4 text-xs">
              {result ? (
                <>
                  <div className="flex flex-wrap items-center gap-6 text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800 pb-3">
                    <span>
                      Prepare: <strong className="font-mono text-slate-900 dark:text-slate-100">{result.prepareMs} ms</strong>
                    </span>
                    <span>
                      Execução: <strong className="font-mono text-slate-900 dark:text-slate-100">{result.durationMs} ms</strong>
                    </span>
                    <span>
                      Registros afetados/lidos: <strong className="font-mono text-slate-900 dark:text-slate-100">{result.rowsAffected}</strong>
                    </span>
                    <span>
                      Page Size: <strong className="font-mono text-slate-900 dark:text-slate-100">{db.pageSize} bytes</strong>
                    </span>
                  </div>
                  <table className="w-full text-left border-collapse">
                    <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="px-3 py-2 font-semibold text-slate-700 dark:text-slate-300">Tabela</th>
                        <th className="px-3 py-2 font-semibold text-right text-slate-700 dark:text-slate-300">Indexed Reads</th>
                        <th className="px-3 py-2 font-semibold text-right text-slate-700 dark:text-slate-300">Non-Indexed Reads</th>
                        <th className="px-3 py-2 font-semibold text-right text-slate-700 dark:text-slate-300">Inserts</th>
                        <th className="px-3 py-2 font-semibold text-right text-slate-700 dark:text-slate-300">Updates</th>
                        <th className="px-3 py-2 font-semibold text-right text-slate-700 dark:text-slate-300">Deletes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
                      {result.perfStats.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="px-3 py-4 text-center text-slate-400 font-sans">
                            Sem leituras físicas de tabela nesta instrução.
                          </td>
                        </tr>
                      ) : (
                        result.perfStats.map((st, idx) => (
                          <tr key={idx}>
                            <td className="px-3 py-2 font-semibold text-slate-900 dark:text-slate-100">{st.tableName}</td>
                            <td className="px-3 py-2 text-right text-emerald-700 dark:text-emerald-400">{st.indexedReads}</td>
                            <td className="px-3 py-2 text-right text-amber-700 dark:text-amber-400">{st.nonIndexedReads}</td>
                            <td className="px-3 py-2 text-right">{st.inserts}</td>
                            <td className="px-3 py-2 text-right">{st.updates}</td>
                            <td className="px-3 py-2 text-right">{st.deletes}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </>
              ) : (
                <div className="text-slate-500">Nenhuma estatística capturada ainda.</div>
              )}
            </div>
          )}

          {subTab === 'MSG' && (
            <div className="p-4 font-mono text-xs space-y-1.5 text-slate-700 dark:text-slate-300">
              {result ? (
                <>
                  <div>Banco: {db.alias} ({db.server}:{db.port})</div>
                  <div>Transação: #{txState.txId} · Isolamento: {txState.isolation}</div>
                  <div>Status: {result.success ? 'SUCESSO' : 'ERRO'}</div>
                  <div>Mensagem: {result.success ? result.message : result.error}</div>
                  <div>Tempo Total: {result.durationMs} ms (Prepare {result.prepareMs} ms)</div>
                </>
              ) : (
                <div className="text-slate-400 font-sans">Nenhuma mensagem registrada.</div>
              )}
            </div>
          )}

          {subTab === 'HISTORY' && (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {history.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-400">
                  O histórico de comandos SQL executados aparecerá aqui.
                </div>
              ) : (
                history.map((item) => (
                  <div
                    key={item.id}
                    className="p-3 hover:bg-slate-50 dark:hover:bg-slate-900 flex items-start justify-between gap-4"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                        <Clock className="w-3 h-3" aria-hidden="true" />
                        <span className="font-mono">{item.executedAt}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">{item.databaseAlias}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">{item.durationMs} ms</span>
                        <span aria-hidden="true">·</span>
                        <span className={item.success ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}>
                          {item.success ? `${item.rowsAffected} reg.` : 'Erro'}
                        </span>
                      </div>
                      <pre className="font-mono text-xs text-slate-800 dark:text-slate-200 whitespace-pre-wrap line-clamp-2">
                        {item.sql}
                      </pre>
                    </div>
                    <button
                      type="button"
                      onClick={() => onChangeSql(item.sql)}
                      className="px-2.5 py-1 text-xs font-medium text-blue-700 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/60 rounded whitespace-nowrap shrink-0"
                    >
                      Carregar
                    </button>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
