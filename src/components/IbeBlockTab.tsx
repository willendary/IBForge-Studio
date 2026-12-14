import React, { useState } from 'react';
import { Play, Download, FileText, Loader2, AlertTriangle } from 'lucide-react';
import { FirebirdDatabase, IbeBlockOutput, QueryResult } from '../engine/types';
import { IBEBLOCK_TEMPLATES, runIbeBlockAsync } from '../engine/ibeblock';
import { SqlCodeEditor } from './SqlCodeEditor';
import { downloadTextFile } from '../utils/exportUtils';

interface IbeBlockTabProps {
  db: FirebirdDatabase;
  onApplyDb?: (nextDb: FirebirdDatabase, traceMsg: string) => void;
  onRunSql?: (sql: string) => Promise<QueryResult>;
}

export const IbeBlockTab: React.FC<IbeBlockTabProps> = ({ db, onRunSql }) => {
  const [selectedTpl, setSelectedTpl] = useState(IBEBLOCK_TEMPLATES[0].id);
  const [code, setCode] = useState(IBEBLOCK_TEMPLATES[0].code);
  const [output, setOutput] = useState<IbeBlockOutput | null>(null);
  const [running, setRunning] = useState(false);

  const handleRun = async () => {
    if (running) return;
    setRunning(true);
    try {
      const res = await runIbeBlockAsync(db, code, db.connected ? onRunSql : undefined);
      setOutput(res);
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="flex flex-col h-full min-h-0 p-4 gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h2 className="font-display font-bold text-sm text-slate-900 dark:text-slate-100">
            IBEBlock — Motor de Automação &amp; ETL Firebird
          </h2>
          <p className="text-xs text-slate-500">
            Linguagem de script procedural com FOR SELECT, ibec_Progress, ibec_SaveToFile e EXECUTE STATEMENT ao vivo no Firebird.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <select
            aria-label="Selecionar modelo IBEBlock"
            value={selectedTpl}
            onChange={(e) => {
              setSelectedTpl(e.target.value);
              const tpl = IBEBLOCK_TEMPLATES.find((t) => t.id === e.target.value);
              if (tpl) setCode(tpl.code);
            }}
            className="px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
          >
            {IBEBLOCK_TEMPLATES.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={running}
            onClick={() => void handleRun()}
            className="px-3.5 py-1.5 font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded flex items-center gap-1.5"
          >
            {running ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Play className="w-3.5 h-3.5 fill-current" />
            )}
            {running ? 'Executando...' : 'Executar IBEBlock (F9)'}
          </button>
        </div>
      </div>

      {!db.connected && (
        <div className="px-3 py-2 rounded border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 text-xs flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>
            Banco <strong>{db.alias}</strong> desconectado — conecte-se ao Firebird real para executar consultas, DML e EXECUTE STATEMENT.
          </span>
        </div>
      )}

      <div className="h-[52%] min-h-[200px]">
        <SqlCodeEditor
          value={code}
          onChange={setCode}
          onExecuteShortcut={handleRun}
          ariaLabel="Editor de código IBEBlock"
        />
      </div>

      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-3 gap-3 text-xs">
        {/* Console Output */}
        <div className="lg:col-span-2 border border-slate-200 dark:border-slate-800 rounded-md flex flex-col overflow-hidden">
          <div className="px-3 py-2 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between font-semibold">
            <span>Console IBEBlock</span>
            {output && (
              <span className="font-mono font-normal text-slate-500">
                {output.success ? 'Concluído' : 'Erro'} · {output.durationMs} ms
              </span>
            )}
          </div>
          <div className="flex-1 overflow-auto p-3 font-mono space-y-1 bg-white dark:bg-slate-950">
            {!output ? (
              <div className="text-slate-400 font-sans">
                Execute um bloco IBEBlock para acompanhar o progresso e mensagens em tempo real.
              </div>
            ) : (
              output.logs.map((l, i) => (
                <div key={i} className="flex gap-2">
                  <span className="text-slate-400 shrink-0">{l.time}</span>
                  <span
                    className={
                      l.level === 'ERROR'
                        ? 'text-red-600 font-semibold'
                        : l.level === 'OUTPUT'
                          ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                          : l.level === 'PROGRESS'
                            ? 'text-blue-700 dark:text-blue-400'
                            : 'text-slate-700 dark:text-slate-300'
                    }
                  >
                    [{l.level}] {l.text}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Exported Files & Variables */}
        <div className="border border-slate-200 dark:border-slate-800 rounded-md flex flex-col overflow-hidden">
          <div className="px-3 py-2 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 font-semibold">
            Arquivos Gerados &amp; Variáveis
          </div>
          <div className="flex-1 overflow-auto p-3 space-y-3 bg-white dark:bg-slate-950">
            {output && output.exportedFiles.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-slate-500">Arquivos (ibec_SaveToFile)</div>
                {output.exportedFiles.map((f, idx) => (
                  <div
                    key={idx}
                    className="p-2 border border-slate-200 dark:border-slate-800 rounded flex items-center justify-between gap-2"
                  >
                    <div className="flex items-center gap-1.5 min-w-0 font-mono">
                      <FileText className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                      <span className="truncate">{f.filename}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => downloadTextFile(f.filename, f.content, f.mimeType)}
                      className="px-2 py-1 text-[11px] font-medium text-white bg-blue-700 rounded flex items-center gap-1 shrink-0"
                    >
                      <Download className="w-3 h-3" /> Baixar
                    </button>
                  </div>
                ))}
              </div>
            )}
            {output && (
              <div className="space-y-1">
                <div className="text-[11px] font-semibold text-slate-500">Estado Final das Variáveis</div>
                <div className="divide-y divide-slate-100 dark:divide-slate-800 font-mono text-[11px]">
                  {Object.entries(output.variables).map(([k, v]) => (
                    <div key={k} className="py-1 flex justify-between gap-2">
                      <span className="text-blue-800 dark:text-blue-300">{k}</span>
                      <span className="truncate max-w-[140px] text-slate-600 dark:text-slate-400">
                        {v === null ? 'NULL' : String(v).replace(/\n/g, '↵')}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {!output && <div className="text-slate-400">Nenhum artefato gerado ainda.</div>}
          </div>
        </div>
      </div>
    </div>
  );
};
