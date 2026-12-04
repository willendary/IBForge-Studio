import React, { useState } from 'react';
import { Play, Upload, CheckCircle2, XCircle, Trash2 } from 'lucide-react';
import { FirebirdDatabase } from '../engine/types';
import { executeScript } from '../engine/sqlEngine';
import { SqlCodeEditor } from './SqlCodeEditor';

interface ScriptExecutiveTabProps {
  db: FirebirdDatabase;
  initialScript?: string;
  onApplyDb: (nextDb: FirebirdDatabase, traceMsg: string) => void;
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
  db,
  initialScript,
  onApplyDb,
}) => {
  const [script, setScript] = useState(initialScript || DEFAULT_SCRIPT);
  const [stopOnError, setStopOnError] = useState(true);
  const [steps, setSteps] = useState<
    { index: number; sql: string; success: boolean; message: string; durationMs: number }[]
  >([]);
  const [runStatus, setRunStatus] = useState<'IDLE' | 'SUCCESS' | 'ERROR'>('IDLE');

  const handleRun = () => {
    const res = executeScript(db, script, stopOnError);
    setSteps(res.steps);
    setRunStatus(res.success ? 'SUCCESS' : 'ERROR');
    if (res.steps.some((s) => s.success)) {
      onApplyDb(
        res.mutatedDatabase,
        `Script Executive: ${res.steps.filter((s) => s.success).length}/${res.steps.length} instruções aplicadas.`
      );
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setScript(reader.result);
    };
    reader.readAsText(file);
  };

  return (
    <div className="flex flex-col h-full min-h-0 p-4 gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h2 className="font-display font-bold text-sm text-slate-900 dark:text-slate-100">
            Script Executive — Executor de Scripts DDL/DML ({db.alias})
          </h2>
          <p className="text-xs text-slate-500">
            Executa lotes completos de instruções Firebird com suporte nativo a SET TERM ^ ; e COMMIT WORK.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <label className="flex items-center gap-1.5 text-slate-600 dark:text-slate-400 cursor-pointer">
            <input
              type="checkbox"
              checked={stopOnError}
              onChange={(e) => setStopOnError(e.target.checked)}
            />
            Parar ao encontrar erro
          </label>
          <label className="px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer flex items-center gap-1">
            <Upload className="w-3.5 h-3.5" /> Carregar .SQL
            <input type="file" accept=".sql,.txt" onChange={handleFileUpload} className="sr-only" />
          </label>
          <button
            type="button"
            onClick={() => {
              setSteps([]);
              setRunStatus('IDLE');
            }}
            className="px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
          >
            <Trash2 className="w-3.5 h-3.5" /> Limpar Log
          </button>
          <button
            type="button"
            onClick={handleRun}
            className="px-3.5 py-1.5 font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded flex items-center gap-1.5"
          >
            <Play className="w-3.5 h-3.5 fill-current" /> Executar Script
          </button>
        </div>
      </div>

      <div className="h-[52%] min-h-[200px]">
        <SqlCodeEditor
          value={script}
          onChange={setScript}
          onExecuteShortcut={handleRun}
          ariaLabel="Código SQL do Script Executive"
        />
      </div>

      <div className="flex-1 min-h-0 flex flex-col border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden">
        <div className="px-3 py-2 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
          <span className="font-semibold">Log de Execução Passo a Passo</span>
          {runStatus !== 'IDLE' && (
            <span className={runStatus === 'SUCCESS' ? 'text-emerald-700 dark:text-emerald-400 font-medium' : 'text-red-600 font-medium'}>
              {steps.filter((s) => s.success).length} sucesso(s) · {steps.filter((s) => !s.success).length} erro(s)
            </span>
          )}
        </div>
        <div className="flex-1 overflow-auto divide-y divide-slate-100 dark:divide-slate-800 text-xs">
          {steps.length === 0 ? (
            <div className="p-6 text-center text-slate-400">
              Clique em Executar Script para processar todas as declarações sequencialmente.
            </div>
          ) : (
            steps.map((s) => (
              <div key={s.index} className="px-3 py-2 flex items-start gap-2.5">
                {s.success ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                ) : (
                  <XCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="font-mono text-[11px] text-slate-500 truncate">
                    #{s.index} · {s.sql.replace(/\s+/g, ' ').slice(0, 120)}
                  </div>
                  <div className={s.success ? 'text-slate-800 dark:text-slate-200' : 'text-red-700 dark:text-red-300 font-medium'}>
                    {s.message}
                  </div>
                </div>
                <span className="font-mono text-[11px] text-slate-400 shrink-0">{s.durationMs} ms</span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
