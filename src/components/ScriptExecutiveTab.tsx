import React, { useMemo, useRef, useState } from 'react';
import {
  Play,
  Square,
  Upload,
  Save,
  AlignLeft,
  CheckCircle2,
  XCircle,
  Trash2,
  Clock,
  SkipForward,
  Loader2,
  ChevronDown,
  ChevronRight,
  Copy,
  Check,
  Download,
  AlertTriangle,
} from 'lucide-react';
import { FirebirdDatabase, QueryResult, TransactionState } from '../engine/types';
import { SqlCodeEditor } from './SqlCodeEditor';
import { ResolvedSqlDefinition } from '../engine/sqlGoToDefinition';
import { formatFirebirdSql } from '../engine/proFeatures';
import { decodeSqlBytes, SqlFileEncoding } from '../engine/sqlFileEncoding';
import { saveLocalSqlFile } from '../engine/desktopFiles';
import {
  createInitialScriptSteps,
  formatScriptExecutionReport,
  isExplicitCommitStatement,
  isExplicitRollbackStatement,
  LiveScriptStep,
  summarizeScriptProgress,
} from '../engine/scriptExecution';
import { downloadTextFile } from '../utils/exportUtils';

interface ScriptExecutiveTabProps {
  tabId?: string;
  db: FirebirdDatabase;
  tx: TransactionState;
  initialScript?: string;
  onExecuteStatement: (sql: string) => Promise<QueryResult>;
  onCommit: (retaining?: boolean) => Promise<void>;
  onRollback: (retaining?: boolean) => Promise<void>;
  onCancelCurrent?: () => Promise<void>;
  onAfterScriptComplete?: () => Promise<void>;
  onNavigateToDefinition?: (def: ResolvedSqlDefinition) => void;
  onCelebrate?: (label: string) => void;
}

const DEFAULT_SCRIPT = `/* Script Executive — Suporta SET TERM ^ ; e múltiplos comandos DDL/DML */
CREATE SEQUENCE GEN_CONTRATOS_ID;

CREATE TABLE CONTRATOS (
  ID INTEGER NOT NULL PRIMARY KEY,
  CLIENTE_ID INTEGER NOT NULL,
  DESCRICAO VARCHAR(120) NOT NULL,
  VALOR_MENSAL NUMERIC(15,2) DEFAULT 0.00 NOT NULL
);

SET TERM ^ ;
CREATE OR ALTER TRIGGER TRG_CONTRATOS_BI FOR CONTRATOS
ACTIVE BEFORE INSERT POSITION 0
AS
BEGIN
  IF (NEW.ID IS NULL) THEN
    NEW.ID = GEN_ID(GEN_CONTRATOS_ID, 1);
END^
SET TERM ; ^

INSERT INTO CONTRATOS (CLIENTE_ID, DESCRICAO, VALOR_MENSAL)
VALUES (1, 'Contrato Suporte Firebird 24x7', 4800.00);

INSERT INTO CONTRATOS (CLIENTE_ID, DESCRICAO, VALOR_MENSAL)
VALUES (2, 'Monitoramento Datacenter & Backup', 7200.00);

COMMIT WORK;`;

export const ScriptExecutiveTab: React.FC<ScriptExecutiveTabProps> = ({
  tabId,
  db,
  tx,
  initialScript,
  onExecuteStatement,
  onCommit,
  onRollback,
  onCancelCurrent,
  onAfterScriptComplete,
  onNavigateToDefinition,
  onCelebrate,
}) => {
  const [script, setScript] = useState(initialScript || DEFAULT_SCRIPT);
  const [encoding, setEncoding] = useState<SqlFileEncoding>('UTF-8');
  const [filePath, setFilePath] = useState<string | undefined>(undefined);
  const [fileName, setFileName] = useState<string | undefined>(undefined);
  const [stopOnError, setStopOnError] = useState(true);
  const [steps, setSteps] = useState<LiveScriptStep[]>([]);
  const [runStatus, setRunStatus] = useState<'IDLE' | 'RUNNING' | 'SUCCESS' | 'ERROR' | 'CANCELED'>('IDLE');
  const [expandedStepIds, setExpandedStepIds] = useState<Set<number>>(new Set());
  const [copiedReport, setCopiedReport] = useState(false);
  const [cancelNotice, setCancelNotice] = useState<string | null>(null);
  const [explicitTxActions, setExplicitTxActions] = useState<string[]>([]);

  const cancelRequestedRef = useRef(false);

  const summary = useMemo(() => summarizeScriptProgress(steps), [steps]);
  const currentRunningStep = useMemo(
    () => steps.find((s) => s.status === 'RUNNING') || null,
    [steps]
  );

  const txNote = useMemo(() => {
    if (tx.autoCommit) {
      return 'Auto-Commit ativo: cada instrução bem-sucedida foi confirmada individualmente.';
    }
    if (explicitTxActions.length > 0) {
      const last = explicitTxActions[explicitTxActions.length - 1];
      return `Último controle explícito no script: ${last}. Pendências atuais na transação: ${tx.pendingOps}.`;
    }
    return `Transação explícita (nenhum COMMIT/ROLLBACK implícito executado). Operações pendentes: ${tx.pendingOps}.`;
  }, [tx.autoCommit, tx.pendingOps, explicitTxActions]);

  const toggleExpand = (idx: number) => {
    setExpandedStepIds((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  const handleCancel = async () => {
    if (runStatus !== 'RUNNING') return;
    cancelRequestedRef.current = true;
    setCancelNotice(
      'Cancelamento solicitado. Se a instrução atual já estiver no servidor Firebird, aguardará conclusão ou interrupção segura antes de encerrar o lote.'
    );
    if (onCancelCurrent) {
      try {
        await onCancelCurrent();
      } catch {
        // ignore cancel rejection
      }
    }
  };

  const handleRun = async () => {
    if (runStatus === 'RUNNING') return;
    const initial = createInitialScriptSteps(script);
    if (initial.length === 0) {
      setSteps([]);
      setRunStatus('IDLE');
      return;
    }

    cancelRequestedRef.current = false;
    setCancelNotice(null);
    setExplicitTxActions([]);
    setExpandedStepIds(new Set());
    setSteps(initial);
    setRunStatus('RUNNING');

    let anyError = false;
    let wasCanceled = false;
    let anySucceeded = false;

    for (let i = 0; i < initial.length; i++) {
      if (cancelRequestedRef.current) {
        wasCanceled = true;
        setSteps((prev) =>
          prev.map((s, idx) =>
            idx >= i && s.status === 'PENDING'
              ? { ...s, status: 'SKIPPED', message: 'Ignorada após cancelamento do usuário.' }
              : s
          )
        );
        break;
      }

      const step = initial[i];
      setSteps((prev) =>
        prev.map((s, idx) =>
          idx === i ? { ...s, status: 'RUNNING', message: 'Executando no Firebird...' } : s
        )
      );

      const startedAt = performance.now();
      const commitInfo = isExplicitCommitStatement(step.sql);
      const rollbackInfo = isExplicitRollbackStatement(step.sql);

      if (commitInfo.isCommit) {
        try {
          await onCommit(commitInfo.retaining);
          const durationMs = Math.max(1, Math.round(performance.now() - startedAt));
          anySucceeded = true;
          const label = commitInfo.retaining ? 'COMMIT RETAINING' : 'COMMIT WORK';
          setExplicitTxActions((prev) => [...prev, label]);
          setSteps((prev) =>
            prev.map((s, idx) =>
              idx === i
                ? { ...s, status: 'SUCCESS', message: `${label} executado explicitamente.`, durationMs }
                : s
            )
          );
        } catch (err) {
          const durationMs = Math.max(1, Math.round(performance.now() - startedAt));
          anyError = true;
          const msg = err instanceof Error ? err.message : String(err);
          setSteps((prev) =>
            prev.map((s, idx) =>
              idx === i ? { ...s, status: 'ERROR', message: msg, durationMs } : s
            )
          );
          setExpandedStepIds((prev) => new Set(prev).add(step.index));
          if (stopOnError) {
            setSteps((prev) =>
              prev.map((s, idx) =>
                idx > i
                  ? { ...s, status: 'SKIPPED', message: 'Ignorada porque "Parar ao encontrar erro" está ativo.' }
                  : s
              )
            );
            break;
          }
        }
        continue;
      }

      if (rollbackInfo.isRollback) {
        try {
          await onRollback(rollbackInfo.retaining);
          const durationMs = Math.max(1, Math.round(performance.now() - startedAt));
          anySucceeded = true;
          const label = rollbackInfo.retaining ? 'ROLLBACK RETAINING' : 'ROLLBACK WORK';
          setExplicitTxActions((prev) => [...prev, label]);
          setSteps((prev) =>
            prev.map((s, idx) =>
              idx === i
                ? { ...s, status: 'SUCCESS', message: `${label} executado explicitamente.`, durationMs }
                : s
            )
          );
        } catch (err) {
          const durationMs = Math.max(1, Math.round(performance.now() - startedAt));
          anyError = true;
          const msg = err instanceof Error ? err.message : String(err);
          setSteps((prev) =>
            prev.map((s, idx) =>
              idx === i ? { ...s, status: 'ERROR', message: msg, durationMs } : s
            )
          );
          setExpandedStepIds((prev) => new Set(prev).add(step.index));
          if (stopOnError) {
            setSteps((prev) =>
              prev.map((s, idx) =>
                idx > i
                  ? { ...s, status: 'SKIPPED', message: 'Ignorada porque "Parar ao encontrar erro" está ativo.' }
                  : s
              )
            );
            break;
          }
        }
        continue;
      }

      const result = await onExecuteStatement(step.sql);
      const durationMs = Math.max(1, Math.round(result.durationMs || performance.now() - startedAt));

      if (result.success) {
        anySucceeded = true;
        setSteps((prev) =>
          prev.map((s, idx) =>
            idx === i
              ? {
                  ...s,
                  status: 'SUCCESS',
                  message:
                    result.message ||
                    (result.rowsAffected > 0
                      ? `${result.rowsAffected} registro(s) afetado(s).`
                      : 'Instrução executada com sucesso.'),
                  durationMs,
                  rowsAffected: result.rowsAffected,
                }
              : s
          )
        );
      } else {
        anyError = true;
        setSteps((prev) =>
          prev.map((s, idx) =>
            idx === i
              ? {
                  ...s,
                  status: 'ERROR',
                  message: result.error || 'Erro ao executar instrução.',
                  durationMs,
                  sqlState: result.sqlState,
                  iscErrorCode: result.iscErrorCode,
                }
              : s
          )
        );
        setExpandedStepIds((prev) => new Set(prev).add(step.index));
        if (stopOnError) {
          setSteps((prev) =>
            prev.map((s, idx) =>
              idx > i
                ? {
                    ...s,
                    status: 'SKIPPED',
                    message: 'Ignorada porque "Parar ao encontrar erro" está ativo.',
                  }
                : s
            )
          );
          break;
        }
      }
    }

    if (wasCanceled) {
      setRunStatus('CANCELED');
    } else if (anyError) {
      setRunStatus('ERROR');
    } else {
      setRunStatus('SUCCESS');
      if (anySucceeded) {
        onCelebrate?.(`Script concluído: ${initial.length} instrução(ões) com 100% de sucesso!`);
      }
    }

    if (anySucceeded && onAfterScriptComplete) {
      try {
        await onAfterScriptComplete();
      } catch {
        // ignore metadata refresh issues after script
      }
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const buffer = await file.arrayBuffer();
    const decoded = decodeSqlBytes(new Uint8Array(buffer), 'AUTO');
    setScript(decoded.text);
    setEncoding(decoded.encoding);
    setFileName(file.name);
    setFilePath(undefined);
    e.target.value = '';
  };

  const handleSaveScript = async () => {
    const res = await saveLocalSqlFile({
      content: script,
      encoding,
      filePath,
      suggestedName: fileName || `script_${db.alias.toLowerCase().replace(/[^a-z0-9]+/g, '_')}.sql`,
    });
    if (res.ok && !res.canceled) {
      if (res.filePath) setFilePath(res.filePath);
      if (res.fileName) setFileName(res.fileName);
    }
  };

  const handleCopyReport = () => {
    const report = formatScriptExecutionReport(db.alias, steps, txNote);
    navigator.clipboard?.writeText(report);
    setCopiedReport(true);
    window.setTimeout(() => setCopiedReport(false), 1800);
  };

  const handleExportReport = () => {
    const report = formatScriptExecutionReport(db.alias, steps, txNote);
    downloadTextFile(
      `script_report_${db.alias.toLowerCase().replace(/[^a-z0-9]+/g, '_')}.txt`,
      report,
      'text/plain;charset=utf-8'
    );
  };

  const isRunning = runStatus === 'RUNNING';

  return (
    <div className="flex flex-col h-full min-h-0 p-4 gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h2 className="font-display font-bold text-sm text-slate-900 dark:text-slate-100">
            Script Executive — Executor de Scripts DDL/DML ({db.alias})
          </h2>
          <p className="text-xs text-slate-500">
            Execução passo a passo com progresso ao vivo, suporte a SET TERM ^ ; e controle transacional explícito.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs flex-wrap">
          <label className="flex items-center gap-1.5 text-slate-600 dark:text-slate-400 cursor-pointer">
            <input
              type="checkbox"
              disabled={isRunning}
              checked={stopOnError}
              onChange={(e) => setStopOnError(e.target.checked)}
            />
            Parar ao encontrar erro
          </label>
          <select
            aria-label="Codificação do script SQL"
            disabled={isRunning}
            value={encoding}
            onChange={(e) => setEncoding(e.target.value as SqlFileEncoding)}
            className="px-2 py-1.5 font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded text-slate-700 dark:text-slate-300"
          >
            <option value="UTF-8">UTF-8</option>
            <option value="WIN1252">WIN1252 (ANSI)</option>
          </select>
          <button
            type="button"
            disabled={isRunning}
            onClick={() => setScript(formatFirebirdSql(script))}
            title="Formatar SQL / PSQL (Shift+Alt+F)"
            className="px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1 disabled:opacity-50"
          >
            <AlignLeft className="w-3.5 h-3.5" /> Formatar
          </button>
          <label className="px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer flex items-center gap-1">
            <Upload className="w-3.5 h-3.5" /> Carregar .SQL
            <input
              type="file"
              accept=".sql,.txt"
              disabled={isRunning}
              onChange={(e) => void handleFileUpload(e)}
              className="sr-only"
            />
          </label>
          <button
            type="button"
            onClick={() => void handleSaveScript()}
            className="px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
          >
            <Save className="w-3.5 h-3.5" /> Salvar .SQL
          </button>
          <button
            type="button"
            disabled={isRunning}
            onClick={() => {
              setSteps([]);
              setRunStatus('IDLE');
              setCancelNotice(null);
              setExplicitTxActions([]);
            }}
            className="px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1 disabled:opacity-50"
          >
            <Trash2 className="w-3.5 h-3.5" /> Limpar Log
          </button>
          {isRunning ? (
            <button
              type="button"
              onClick={() => void handleCancel()}
              data-testid="script-cancel-btn"
              className="px-3.5 py-1.5 font-semibold text-white bg-red-600 hover:bg-red-700 rounded flex items-center gap-1.5"
            >
              <Square className="w-3 h-3 fill-current" /> Cancelar Execução
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleRun()}
              data-testid="script-run-btn"
              className="px-3.5 py-1.5 font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded flex items-center gap-1.5"
            >
              <Play className="w-3.5 h-3.5 fill-current" /> Executar Script
            </button>
          )}
        </div>
      </div>

      <div className="h-[46%] min-h-[180px]">
        <SqlCodeEditor
          value={script}
          onChange={setScript}
          onExecuteShortcut={() => void handleRun()}
          onFormatShortcut={() => setScript(formatFirebirdSql(script))}
          database={db}
          documentKey={tabId ? `script:${tabId}` : `script:${db.id}`}
          onNavigateToDefinition={onNavigateToDefinition}
          ariaLabel="Código SQL do Script Executive"
        />
      </div>

      {/* Live progress & transaction summary bar */}
      {steps.length > 0 && (
        <div
          data-testid="script-progress-panel"
          className="px-3 py-2.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 space-y-2 text-xs shrink-0"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              {isRunning ? (
                <Loader2 className="w-3.5 h-3.5 text-blue-600 animate-spin shrink-0" />
              ) : runStatus === 'SUCCESS' ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              ) : runStatus === 'CANCELED' ? (
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
              ) : (
                <XCircle className="w-3.5 h-3.5 text-red-600 shrink-0" />
              )}
              <span className="font-semibold text-slate-800 dark:text-slate-100">
                {isRunning && currentRunningStep
                  ? `Executando instrução ${currentRunningStep.index} de ${summary.total}...`
                  : runStatus === 'CANCELED'
                    ? `Execução cancelada (${summary.completed} de ${summary.total} processadas)`
                    : `Concluído: ${summary.completed} de ${summary.total} instruções`}
              </span>
              {summary.percent !== null && (
                <span className="font-mono text-[11px] font-semibold text-blue-700 dark:text-blue-400">
                  {summary.percent}%
                </span>
              )}
            </div>

            <div className="flex items-center gap-3 text-[11px] font-mono">
              <span className="text-emerald-700 dark:text-emerald-400">
                {summary.succeeded} ok
              </span>
              <span className="text-red-600 dark:text-red-400">{summary.failed} erro(s)</span>
              {summary.skipped > 0 && (
                <span className="text-slate-500">{summary.skipped} ignorada(s)</span>
              )}
              <span className="text-slate-500">{summary.totalDurationMs} ms</span>
            </div>
          </div>

          {summary.percent !== null && (
            <div
              role="progressbar"
              aria-label="Progresso da execução do script"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={summary.percent}
              className="h-2 w-full bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden"
            >
              <div
                className={`h-full transition-all duration-150 ${
                  runStatus === 'ERROR'
                    ? 'bg-red-600'
                    : runStatus === 'CANCELED'
                      ? 'bg-amber-500'
                      : runStatus === 'SUCCESS'
                        ? 'bg-emerald-600'
                        : 'bg-blue-600'
                }`}
                style={{ width: `${summary.percent}%` }}
              />
            </div>
          )}

          {currentRunningStep && (
            <div className="font-mono text-[11px] text-slate-600 dark:text-slate-300 truncate">
              L{currentRunningStep.startLine}: {currentRunningStep.sql.replace(/\s+/g, ' ').slice(0, 140)}
            </div>
          )}

          {isRunning && cancelNotice ? (
            <div className="text-[11px] text-amber-800 dark:text-amber-300">{cancelNotice}</div>
          ) : !isRunning && runStatus === 'CANCELED' ? (
            <div className="text-[11px] text-amber-800 dark:text-amber-300">
              Execução interrompida pelo usuário entre instruções. As instruções restantes foram marcadas como ignoradas.
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200/80 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-400">
            <span>{txNote}</span>
            <div className="flex items-center gap-1.5">
              {!tx.autoCommit && tx.pendingOps > 0 && !isRunning && (
                <>
                  <button
                    type="button"
                    onClick={() => void onCommit(false)}
                    className="px-2 py-0.5 font-semibold text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 rounded hover:bg-emerald-100"
                  >
                    Commit ({tx.pendingOps})
                  </button>
                  <button
                    type="button"
                    onClick={() => void onRollback(false)}
                    className="px-2 py-0.5 font-semibold text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800 rounded hover:bg-red-100"
                  >
                    Rollback
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={handleCopyReport}
                className="px-2 py-0.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
              >
                {copiedReport ? (
                  <>
                    <Check className="w-3 h-3 text-emerald-600" /> Copiado
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" /> Copiar Relatório
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={handleExportReport}
                className="px-2 py-0.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
              >
                <Download className="w-3 h-3" /> Exportar .TXT
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="flex-1 min-h-0 flex flex-col border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden">
        <div className="px-3 py-2 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
          <span className="font-semibold text-slate-800 dark:text-slate-200">
            Log de Execução Passo a Passo
          </span>
          {steps.length > 0 && (
            <span className="font-mono text-[11px] text-slate-500">
              {steps.length} instrução(ões) no lote
            </span>
          )}
        </div>
        <div className="flex-1 overflow-auto divide-y divide-slate-100 dark:divide-slate-800 text-xs">
          {steps.length === 0 ? (
            <div className="p-6 text-center text-slate-500">
              Clique em Executar Script para acompanhar cada declaração em tempo real.
            </div>
          ) : (
            steps.map((s) => {
              const isExpanded = expandedStepIds.has(s.index);
              const badgeMap: Record<LiveScriptStep['status'], { label: string; cls: string }> = {
                PENDING: {
                  label: 'AGUARDANDO',
                  cls: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
                },
                RUNNING: {
                  label: 'EXECUTANDO',
                  cls: 'bg-blue-100 text-blue-800 dark:bg-blue-950/70 dark:text-blue-300',
                },
                SUCCESS: {
                  label: 'SUCESSO',
                  cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300',
                },
                ERROR: {
                  label: 'ERRO',
                  cls: 'bg-red-100 text-red-800 dark:bg-red-950/70 dark:text-red-300',
                },
                SKIPPED: {
                  label: 'IGNORADA',
                  cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300',
                },
              };
              const badge = badgeMap[s.status];

              return (
                <div
                  key={s.index}
                  data-testid={`script-step-${s.index}`}
                  className={`px-3 py-2 ${
                    s.status === 'RUNNING'
                      ? 'bg-blue-50/50 dark:bg-blue-950/20'
                      : s.status === 'ERROR'
                        ? 'bg-red-50/40 dark:bg-red-950/15'
                        : ''
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    {s.status === 'SUCCESS' ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    ) : s.status === 'ERROR' ? (
                      <XCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    ) : s.status === 'RUNNING' ? (
                      <Loader2 className="w-4 h-4 text-blue-600 animate-spin shrink-0 mt-0.5" />
                    ) : s.status === 'SKIPPED' ? (
                      <SkipForward className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    ) : (
                      <Clock className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                    )}

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                          #{s.index} · L{s.startLine}
                        </span>
                        <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${badge.cls}`}>
                          {badge.label}
                        </span>
                        <span className="font-mono text-[11px] text-slate-500 truncate">
                          {s.sql.replace(/\s+/g, ' ').slice(0, 110)}
                        </span>
                      </div>
                      <div
                        className={`mt-0.5 ${
                          s.status === 'ERROR'
                            ? 'text-red-700 dark:text-red-300 font-medium'
                            : s.status === 'SKIPPED'
                              ? 'text-slate-500 italic'
                              : 'text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        {s.message}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono text-[11px] text-slate-500">{s.durationMs} ms</span>
                      <button
                        type="button"
                        onClick={() => toggleExpand(s.index)}
                        aria-expanded={isExpanded}
                        aria-label={`Alternar detalhes da instrução ${s.index}`}
                        className="p-0.5 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 rounded"
                      >
                        {isExpanded ? (
                          <ChevronDown className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="mt-2 ml-6 p-2.5 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 space-y-1.5">
                      {(s.sqlState || s.iscErrorCode) && (
                        <div className="flex items-center gap-3 font-mono text-[11px] text-red-700 dark:text-red-300">
                          {s.sqlState && <span>SQLSTATE: {s.sqlState}</span>}
                          {s.iscErrorCode && <span>ISC Error: {s.iscErrorCode}</span>}
                        </div>
                      )}
                      <pre className="font-mono text-[11px] text-slate-700 dark:text-slate-300 whitespace-pre-wrap break-words max-h-40 overflow-auto">
                        {s.sql}
                      </pre>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
