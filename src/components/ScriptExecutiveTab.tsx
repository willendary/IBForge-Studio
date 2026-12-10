import React, { useState } from 'react';
import { Play, Upload, Save, AlignLeft, CheckCircle2, XCircle, Trash2 } from 'lucide-react';
import { FirebirdDatabase } from '../engine/types';
import { DesktopScriptStep } from '../engine/desktopFirebird';
import { SqlCodeEditor } from './SqlCodeEditor';
import { ResolvedSqlDefinition } from '../engine/sqlGoToDefinition';
import { formatFirebirdSql } from '../engine/proFeatures';
import { decodeSqlBytes, SqlFileEncoding } from '../engine/sqlFileEncoding';
import { saveLocalSqlFile } from '../engine/desktopFiles';

interface ScriptExecutiveTabProps {
  tabId?: string;
  db: FirebirdDatabase;
  initialScript?: string;
  onRunScript: (script: string, stopOnError: boolean) => Promise<{
    success: boolean;
    steps: DesktopScriptStep[];
  }>;
  onNavigateToDefinition?: (def: ResolvedSqlDefinition) => void;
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
  initialScript,
  onRunScript,
  onNavigateToDefinition,
}) => {
  const [script, setScript] = useState(initialScript || DEFAULT_SCRIPT);
  const [encoding, setEncoding] = useState<SqlFileEncoding>('UTF-8');
  const [filePath, setFilePath] = useState<string | undefined>(undefined);
  const [fileName, setFileName] = useState<string | undefined>(undefined);
  const [stopOnError, setStopOnError] = useState(true);
  const [steps, setSteps] = useState<
    { index: number; sql: string; success: boolean; message: string; durationMs: number }[]
  >([]);
  const [runStatus, setRunStatus] = useState<'IDLE' | 'SUCCESS' | 'ERROR'>('IDLE');

  const handleRun = async () => {
    const res = await onRunScript(script, stopOnError);
    setSteps(res.steps);
    setRunStatus(res.success ? 'SUCCESS' : 'ERROR');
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
        <div className="flex items-center gap-2 text-xs flex-wrap">
          <label className="flex items-center gap-1.5 text-slate-600 dark:text-slate-400 cursor-pointer">
            <input
              type="checkbox"
              checked={stopOnError}
              onChange={(e) => setStopOnError(e.target.checked)}
            />
            Parar ao encontrar erro
          </label>
          <select
            aria-label="Codificação do script SQL"
            value={encoding}
            onChange={(e) => setEncoding(e.target.value as SqlFileEncoding)}
            className="px-2 py-1.5 font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded text-slate-700 dark:text-slate-300"
          >
            <option value="UTF-8">UTF-8</option>
            <option value="WIN1252">WIN1252 (ANSI)</option>
          </select>
          <button
            type="button"
            onClick={() => setScript(formatFirebirdSql(script))}
            title="Formatar SQL / PSQL (Shift+Alt+F)"
            className="px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
          >
            <AlignLeft className="w-3.5 h-3.5" /> Formatar
          </button>
          <label className="px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer flex items-center gap-1">
            <Upload className="w-3.5 h-3.5" /> Carregar .SQL
            <input type="file" accept=".sql,.txt" onChange={(e) => void handleFileUpload(e)} className="sr-only" />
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
          onFormatShortcut={() => setScript(formatFirebirdSql(script))}
          database={db}
          documentKey={tabId ? `script:${tabId}` : `script:${db.id}`}
          onNavigateToDefinition={onNavigateToDefinition}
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
