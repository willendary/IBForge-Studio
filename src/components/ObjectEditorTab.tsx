import React, { useEffect, useState } from 'react';
import {
  Play,
  Save,
  Bug,
  StepForward,
  FastForward,
  RotateCcw,
  Plus,
  Terminal,
} from 'lucide-react';
import {
  DebugSession,
  FirebirdDatabase,
  QueryResult,
  SqlValue,
} from '../engine/types';
import { ObjectCategory } from './DatabaseExplorer';
import {
  generateDomainDDL,
  generateExceptionDDL,
  generateFunctionDDL,
  generateGeneratorDDL,
  generatePackageDDL,
  generateProcedureDDL,
  generateRoleDDL,
  generateTriggerDDL,
  generateViewDDL,
} from '../engine/ddlGenerator';
import { createPsqlDebugSession } from '../engine/psqlDebugger';
import { sqlLiteral } from '../engine/sqlUtils';
import { SqlCodeEditor } from './SqlCodeEditor';

interface ObjectEditorTabProps {
  db: FirebirdDatabase;
  category: ObjectCategory;
  objectName: string;
  onUpdateDb: (updater: (db: FirebirdDatabase) => FirebirdDatabase, traceMsg: string) => void;
  onOpenInSql: (sql: string) => void;
  onRunSql: (sql: string) => Promise<QueryResult>;
}

export const ObjectEditorTab: React.FC<ObjectEditorTabProps> = ({
  db,
  category,
  objectName,
  onUpdateDb,
  onOpenInSql,
  onRunSql,
}) => {
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const flashSaved = (msg: string) => {
    setSavedNotice(msg);
    setTimeout(() => setSavedNotice(null), 2400);
  };

  // --- PROCEDURE EDITOR + PSQL DEBUGGER ---
  const proc = category === 'PROCEDURE' ? db.procedures.find((p) => p.name === objectName) : undefined;
  const [procTab, setProcTab] = useState<'SOURCE' | 'EXEC' | 'DEBUG' | 'DDL'>('SOURCE');
  const [procBody, setProcBody] = useState(proc?.body || '');
  const [procParamInputs, setProcParamInputs] = useState<Record<string, string>>(() => {
    const map: Record<string, string> = {};
    proc?.params
      .filter((p) => p.direction === 'IN')
      .forEach((p) => {
        map[p.name] = p.defaultValue ?? '';
      });
    return map;
  });
  const [procResult, setProcResult] = useState<QueryResult | null>(null);
  const [debugBreakpoints, setDebugBreakpoints] = useState<number[]>([]);
  const [debugSession, setDebugSession] = useState<DebugSession | null>(null);

  // --- VIEW EDITOR ---
  const view = category === 'VIEW' ? db.views.find((v) => v.name === objectName) : undefined;
  const [viewTab, setViewTab] = useState<'SOURCE' | 'DATA' | 'DDL'>('SOURCE');
  const [viewSql, setViewSql] = useState(view?.sql || '');
  const [viewData, setViewData] = useState<QueryResult | null>(null);
  useEffect(() => {
    if (!view || viewTab !== 'DATA' || !db.connected) {
      setViewData(null);
      return;
    }
    let active = true;
    void onRunSql(`SELECT FIRST 200 * FROM ${view.name}`).then((result) => {
      if (active) setViewData(result);
    });
    return () => {
      active = false;
    };
  }, [db.connected, onRunSql, view, viewTab]);

  // --- TRIGGER EDITOR ---
  const trigger = category === 'TRIGGER' ? db.triggers.find((t) => t.name === objectName) : undefined;
  const [trgBody, setTrgBody] = useState(trigger?.body || '');
  const [trgActive, setTrgActive] = useState(trigger?.active ?? true);
  const [trgPosition, setTrgPosition] = useState(trigger?.position ?? 0);

  // --- DOMAIN EDITOR ---
  const domain = category === 'DOMAIN' ? db.domains.find((d) => d.name === objectName) : undefined;
  const [domType, setDomType] = useState(domain?.dataType || '');
  const [domNotNull, setDomNotNull] = useState(domain?.notNull ?? false);
  const [domDefault, setDomDefault] = useState(domain?.defaultValue || '');
  const [domCheck, setDomCheck] = useState(domain?.checkConstraint || '');
  const [domDesc, setDomDesc] = useState(domain?.description || '');

  // --- GENERATOR EDITOR ---
  const generator = category === 'GENERATOR' ? db.generators.find((g) => g.name === objectName) : undefined;
  const [genValInput, setGenValInput] = useState(String(generator?.value ?? 0));

  // --- EXCEPTION EDITOR ---
  const exc = category === 'EXCEPTION' ? db.exceptions.find((e) => e.name === objectName) : undefined;
  const [excMsg, setExcMsg] = useState(exc?.message || '');

  // --- FUNCTION / UDF EDITOR ---
  const fnObj = category === 'FUNCTION' ? db.functions.find((f) => f.name === objectName) : undefined;
  const [fnBody, setFnBody] = useState(fnObj?.body || '');

  // --- PACKAGE EDITOR ---
  const pkg = category === 'PACKAGE' ? db.packages.find((p) => p.name === objectName) : undefined;
  const [pkgTab, setPkgTab] = useState<'HEADER' | 'BODY' | 'DDL'>('HEADER');
  const [pkgHeader, setPkgHeader] = useState(pkg?.header || '');
  const [pkgBody, setPkgBody] = useState(pkg?.body || '');

  const parseProcParams = (): Record<string, SqlValue> => {
    const out: Record<string, SqlValue> = {};
    if (!proc) return out;
    for (const p of proc.params.filter((x) => x.direction === 'IN')) {
      const raw = procParamInputs[p.name] ?? '';
      if (raw === '') out[p.name] = null;
      else if (p.dataType.includes('INT') || p.dataType.includes('NUMERIC')) out[p.name] = Number(raw);
      else out[p.name] = raw;
    }
    return out;
  };

  // RENDER PROCEDURE
  if (category === 'PROCEDURE' && proc) {
    const inParams = proc.params.filter((p) => p.direction === 'IN');
    const outParams = proc.params.filter((p) => p.direction === 'OUT');
    const activeFrame = debugSession ? debugSession.steps[debugSession.currentStepIndex] : null;

    const handleCompileProc = async () => {
      const ddl = generateProcedureDDL({ ...proc, body: procBody });
      const result = await onRunSql(ddl);
      if (!result.success) {
        flashSaved(`Erro ao compilar: ${result.error || 'falha no Firebird'}`);
        return;
      }
      onUpdateDb((prev) => {
        const next: FirebirdDatabase = JSON.parse(JSON.stringify(prev));
        const target = next.procedures.find((p) => p.name === proc.name);
        if (target) target.body = procBody;
        return next;
      }, `CREATE OR ALTER PROCEDURE ${proc.name}`);
      flashSaved(`Procedure ${proc.name} compilada com sucesso.`);
    };

    const handleRunProc = async () => {
      const params = parseProcParams();
      const args = inParams.map((param) => sqlLiteral(params[param.name] ?? null)).join(', ');
      const call = outParams.length > 0
        ? `SELECT * FROM ${proc.name}(${args})`
        : `EXECUTE PROCEDURE ${proc.name}(${args})`;
      setProcResult(await onRunSql(call));
    };

    const handleStartDebug = () => {
      const procDraft = { ...proc, body: procBody };
      const session = createPsqlDebugSession(db, procDraft, parseProcParams(), debugBreakpoints);
      setDebugSession(session);
      setProcTab('DEBUG');
    };

    const handleStepOver = () => {
      if (!debugSession) return;
      const nextIdx = Math.min(debugSession.steps.length - 1, debugSession.currentStepIndex + 1);
      setDebugSession({
        ...debugSession,
        currentStepIndex: nextIdx,
        finished: nextIdx >= debugSession.steps.length - 1,
      });
    };

    const handleRunToBreakpoint = () => {
      if (!debugSession) return;
      let idx = debugSession.currentStepIndex + 1;
      while (idx < debugSession.steps.length - 1) {
        if (debugBreakpoints.includes(debugSession.steps[idx].lineNumber)) break;
        idx++;
      }
      setDebugSession({
        ...debugSession,
        currentStepIndex: Math.min(idx, debugSession.steps.length - 1),
        finished: idx >= debugSession.steps.length - 1,
      });
    };

    return (
      <div className="flex flex-col h-full min-h-0">
        <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="font-display font-bold text-sm font-mono text-slate-900 dark:text-slate-100">
                {proc.name}
              </h2>
              <span className="text-xs text-slate-500">
                Stored Procedure · {inParams.length} IN · {outParams.length} OUT
              </span>
            </div>
            {proc.description && <p className="text-xs text-slate-500 mt-0.5">{proc.description}</p>}
          </div>
          <div className="flex items-center gap-2">
            {savedNotice && <span className="text-xs text-emerald-700 dark:text-emerald-400 font-medium">{savedNotice}</span>}
            <button
              type="button"
              onClick={handleCompileProc}
              className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded flex items-center gap-1.5"
            >
              <Save className="w-3.5 h-3.5" /> Compilar
            </button>
            <button
              type="button"
              onClick={handleStartDebug}
              className="px-3 py-1.5 text-xs font-medium text-amber-900 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 hover:bg-amber-100 rounded flex items-center gap-1.5"
            >
              <Bug className="w-3.5 h-3.5" /> Depurar PSQL
            </button>
          </div>
        </div>

        <div role="tablist" className="px-4 flex items-center gap-1 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
          {(
            [
              { id: 'SOURCE', label: 'Código PSQL' },
              { id: 'EXEC', label: 'Executar Procedure' },
              { id: 'DEBUG', label: 'Depurador PSQL (Step-by-Step)' },
              { id: 'DDL', label: 'DDL' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={procTab === t.id}
              onClick={() => setProcTab(t.id)}
              className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
                procTab === t.id
                  ? 'border-blue-700 dark:border-blue-400 text-blue-800 dark:text-blue-300'
                  : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex-1 min-h-0 overflow-auto p-4 bg-white dark:bg-slate-950">
          {procTab === 'SOURCE' && (
            <div className="h-full flex flex-col gap-3">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div className="p-2.5 border border-slate-200 dark:border-slate-800 rounded">
                  <div className="font-semibold text-slate-700 dark:text-slate-300 mb-1">Parâmetros de Entrada (IN)</div>
                  {inParams.length === 0 ? (
                    <div className="text-slate-400">Nenhum parâmetro de entrada</div>
                  ) : (
                    <div className="space-y-0.5 font-mono">
                      {inParams.map((p) => (
                        <div key={p.name}>
                          {p.name} <span className="text-slate-500">{p.dataType}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <div className="p-2.5 border border-slate-200 dark:border-slate-800 rounded">
                  <div className="font-semibold text-slate-700 dark:text-slate-300 mb-1">Parâmetros de Retorno (OUT)</div>
                  {outParams.length === 0 ? (
                    <div className="text-slate-400">Nenhum parâmetro de saída</div>
                  ) : (
                    <div className="space-y-0.5 font-mono">
                      {outParams.map((p) => (
                        <div key={p.name}>
                          {p.name} <span className="text-slate-500">{p.dataType}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
              <div className="flex-1 min-h-[260px]">
                <SqlCodeEditor
                  value={procBody}
                  onChange={setProcBody}
                  ariaLabel={`Corpo PSQL da procedure ${proc.name}`}
                />
              </div>
            </div>
          )}

          {procTab === 'EXEC' && (
            <div className="space-y-4 text-xs">
              <div className="p-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md space-y-3">
                <div className="font-semibold text-slate-800 dark:text-slate-200">
                  Parâmetros de Execução
                </div>
                {inParams.length === 0 ? (
                  <p className="text-slate-500">Esta procedure não exige parâmetros de entrada.</p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    {inParams.map((p) => (
                      <div key={p.name}>
                        <label className="block font-mono text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                          {p.name} ({p.dataType})
                        </label>
                        <input
                          value={procParamInputs[p.name] ?? ''}
                          onChange={(e) =>
                            setProcParamInputs((prev) => ({ ...prev, [p.name]: e.target.value }))
                          }
                          className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded font-mono"
                        />
                      </div>
                    ))}
                  </div>
                )}
                <button
                  type="button"
                  onClick={handleRunProc}
                  className="px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded inline-flex items-center gap-1.5"
                >
                  <Play className="w-3.5 h-3.5 fill-current" /> Executar {proc.name}
                </button>
              </div>

              {procResult && (
                <div className="border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden">
                  {!procResult.success ? (
                    <div role="alert" className="p-3 bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-200 font-mono">
                      {procResult.error}
                    </div>
                  ) : (
                    <>
                      <div className="px-3 py-2 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200 border-b border-emerald-200 dark:border-emerald-900">
                        {procResult.message} ({procResult.durationMs} ms)
                      </div>
                      <table className="w-full text-left border-collapse">
                        <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 font-mono">
                          <tr>
                            {procResult.columns.map((c) => (
                              <th key={c.name} className="px-3 py-2 font-semibold">{c.name}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
                          {procResult.rows.map((r, i) => (
                            <tr key={i}>
                              {procResult.columns.map((c) => (
                                <td key={c.name} className="px-3 py-2">
                                  {r[c.name] === null ? <span className="italic text-slate-400">NULL</span> : String(r[c.name])}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </>
                  )}
                </div>
              )}
            </div>
          )}

          {procTab === 'DEBUG' && (
            <div className="h-full flex flex-col gap-3">
              {/* Debugger Controls */}
              <div className="p-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <button
                    type="button"
                    onClick={handleStartDebug}
                    className="px-2.5 py-1.5 font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded flex items-center gap-1"
                  >
                    <Play className="w-3.5 h-3.5" /> Iniciar Sessão
                  </button>
                  <button
                    type="button"
                    onClick={handleStepOver}
                    disabled={!debugSession || debugSession.finished}
                    className="px-2.5 py-1.5 font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 rounded hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 flex items-center gap-1"
                  >
                    <StepForward className="w-3.5 h-3.5" /> Step Over (F8)
                  </button>
                  <button
                    type="button"
                    onClick={handleRunToBreakpoint}
                    disabled={!debugSession || debugSession.finished}
                    className="px-2.5 py-1.5 font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 rounded hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 flex items-center gap-1"
                  >
                    <FastForward className="w-3.5 h-3.5" /> Continuar (F9)
                  </button>
                  <button
                    type="button"
                    onClick={() => setDebugSession(null)}
                    disabled={!debugSession}
                    className="px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 rounded hover:bg-slate-100 disabled:opacity-40 flex items-center gap-1"
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> Reiniciar
                  </button>
                </div>
                <div className="text-slate-500 font-mono">
                  {debugSession
                    ? `Passo ${debugSession.currentStepIndex + 1} de ${debugSession.steps.length} · Linha ${activeFrame?.lineNumber ?? '-'}`
                    : 'Clique nos pontos da margem esquerda para definir breakpoints'}
                </div>
              </div>

              <div className="flex-1 min-h-[320px] grid grid-cols-1 lg:grid-cols-3 gap-3">
                <div className="lg:col-span-2 min-h-0 flex flex-col">
                  <SqlCodeEditor
                    value={procBody}
                    readOnly
                    activeLine={activeFrame?.lineNumber}
                    breakpoints={debugBreakpoints}
                    onToggleBreakpoint={(ln) =>
                      setDebugBreakpoints((prev) =>
                        prev.includes(ln) ? prev.filter((x) => x !== ln) : [...prev, ln]
                      )
                    }
                    ariaLabel={`Código PSQL no depurador para ${proc.name}`}
                  />
                </div>

                {/* Watch Variables & Call Stack */}
                <div className="border border-slate-200 dark:border-slate-800 rounded-md flex flex-col overflow-hidden text-xs">
                  <div className="px-3 py-2 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 font-semibold">
                    Watch Variables (Local &amp; Params)
                  </div>
                  <div className="flex-1 overflow-auto divide-y divide-slate-100 dark:divide-slate-800 font-mono">
                    {activeFrame ? (
                      Object.entries(activeFrame.variables).map(([k, v]) => (
                        <div key={k} className="px-3 py-1.5 flex items-center justify-between gap-2">
                          <span className="text-blue-800 dark:text-blue-300 font-medium">{k}</span>
                          <span className="text-slate-800 dark:text-slate-200 truncate">
                            {v === null ? <i className="text-slate-400">NULL</i> : String(v)}
                          </span>
                        </div>
                      ))
                    ) : (
                      <div className="p-3 text-slate-400 font-sans">
                        Inicie a sessão de depuração para inspecionar variáveis em tempo real.
                      </div>
                    )}
                  </div>
                  {activeFrame && (
                    <div className="p-2.5 bg-slate-50 dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 space-y-1">
                      <div className="font-semibold text-slate-700 dark:text-slate-300">Log do Passo</div>
                      <div className="text-slate-600 dark:text-slate-400">{activeFrame.log}</div>
                      {debugSession?.error && (
                        <div className="text-red-600 font-mono">{debugSession.error}</div>
                      )}
                      {activeFrame.outputRows.length > 0 && (
                        <div className="text-emerald-700 dark:text-emerald-400 font-mono">
                          SUSPEND emitidos: {activeFrame.outputRows.length} linha(s)
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {procTab === 'DDL' && (
            <div className="h-full min-h-[300px]">
              <SqlCodeEditor value={generateProcedureDDL({ ...proc, body: procBody })} readOnly />
            </div>
          )}
        </div>
      </div>
    );
  }

  // RENDER VIEW
  if (category === 'VIEW' && view) {
    return (
      <div className="flex flex-col h-full min-h-0">
        <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="font-display font-bold text-sm font-mono">{view.name}</h2>
            <p className="text-xs text-slate-500">{view.description || 'View Firebird'}</p>
          </div>
          <div className="flex items-center gap-2">
            {savedNotice && <span className="text-xs text-emerald-700">{savedNotice}</span>}
            <button
              type="button"
              onClick={() => {
                void onRunSql(generateViewDDL({ ...view, sql: viewSql })).then((result) => {
                  if (!result.success) {
                    flashSaved(`Erro ao compilar View: ${result.error || 'falha no Firebird'}`);
                    return;
                  }
                  onUpdateDb((prev) => {
                    const next: FirebirdDatabase = JSON.parse(JSON.stringify(prev));
                    const v = next.views.find((x) => x.name === view.name);
                    if (v) v.sql = viewSql;
                    return next;
                  }, `CREATE OR ALTER VIEW ${view.name}`);
                  flashSaved('View recompilada.');
                });
              }}
              className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded flex items-center gap-1"
            >
              <Save className="w-3.5 h-3.5" /> Compilar View
            </button>
            <button
              type="button"
              onClick={() => onOpenInSql(`SELECT * FROM ${view.name};`)}
              className="px-3 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded flex items-center gap-1"
            >
              <Terminal className="w-3.5 h-3.5" /> Abrir no SQL
            </button>
          </div>
        </div>
        <div className="px-4 flex gap-1 border-b border-slate-200 dark:border-slate-800">
          {(['SOURCE', 'DATA', 'DDL'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setViewTab(t)}
              className={`px-3 py-2 text-xs font-medium border-b-2 ${
                viewTab === t ? 'border-blue-700 text-blue-800 dark:text-blue-300' : 'border-transparent text-slate-500'
              }`}
            >
              {t === 'SOURCE' ? 'Definição SQL' : t === 'DATA' ? 'Dados da View' : 'DDL'}
            </button>
          ))}
        </div>
        <div className="flex-1 min-h-0 overflow-auto p-4">
          {viewTab === 'SOURCE' && (
            <SqlCodeEditor value={viewSql} onChange={setViewSql} ariaLabel={`SQL da view ${view.name}`} />
          )}
          {viewTab === 'DATA' && viewData && (
            <div className="border border-slate-200 dark:border-slate-800 rounded-md overflow-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 font-mono">
                  <tr>
                    {viewData.columns.map((c) => (
                      <th key={c.name} className="px-3 py-2 font-semibold">{c.name}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {viewData.rows.map((r, i) => (
                    <tr key={i}>
                      {viewData.columns.map((c) => (
                        <td key={c.name} className="px-3 py-1.5 font-mono">
                          {r[c.name] === null ? <i className="text-slate-400">NULL</i> : String(r[c.name])}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {viewTab === 'DDL' && (
            <SqlCodeEditor value={generateViewDDL({ ...view, sql: viewSql })} readOnly />
          )}
        </div>
      </div>
    );
  }

  // RENDER TRIGGER
  if (category === 'TRIGGER' && trigger) {
    return (
      <div className="flex flex-col h-full min-h-0 p-4 space-y-3 overflow-auto">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="font-display font-bold text-sm font-mono">{trigger.name}</h2>
            <p className="text-xs text-slate-500">
              {trigger.tableName ? `Tabela ${trigger.tableName}` : 'Database Trigger'} · {trigger.timing}{' '}
              {trigger.events.join(' OR ')}
            </p>
          </div>
          <div className="flex items-center gap-3 text-xs">
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={trgActive} onChange={(e) => setTrgActive(e.target.checked)} />
              ACTIVE
            </label>
            <label className="flex items-center gap-1.5">
              Position:
              <input
                type="number"
                value={trgPosition}
                onChange={(e) => setTrgPosition(Number(e.target.value))}
                className="w-16 px-2 py-1 border border-slate-200 dark:border-slate-700 rounded font-mono bg-white dark:bg-slate-950"
              />
            </label>
            <button
              type="button"
              onClick={() => {
                const draft = { ...trigger, active: trgActive, position: trgPosition, body: trgBody };
                void onRunSql(generateTriggerDDL(draft)).then((result) => {
                  if (!result.success) {
                    flashSaved(`Erro ao compilar Trigger: ${result.error || 'falha no Firebird'}`);
                    return;
                  }
                  onUpdateDb((prev) => {
                    const next: FirebirdDatabase = JSON.parse(JSON.stringify(prev));
                    const t = next.triggers.find((x) => x.name === trigger.name);
                    if (t) {
                      t.active = trgActive;
                      t.position = trgPosition;
                      t.body = trgBody;
                    }
                    return next;
                  }, `CREATE OR ALTER TRIGGER ${trigger.name}`);
                  flashSaved('Trigger salva.');
                });
              }}
              className="px-3 py-1.5 font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded flex items-center gap-1"
            >
              <Save className="w-3.5 h-3.5" /> Compilar Trigger
            </button>
          </div>
        </div>
        {savedNotice && <div className="text-xs text-emerald-700">{savedNotice}</div>}
        <div className="flex-1 min-h-[240px]">
          <SqlCodeEditor value={trgBody} onChange={setTrgBody} ariaLabel={`Código da trigger ${trigger.name}`} />
        </div>
        <div className="h-40">
          <SqlCodeEditor value={generateTriggerDDL({ ...trigger, active: trgActive, position: trgPosition, body: trgBody })} readOnly />
        </div>
      </div>
    );
  }

  // RENDER DOMAIN
  if (category === 'DOMAIN' && domain) {
    return (
      <div className="p-5 max-w-3xl space-y-4 text-xs overflow-auto">
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
          <div>
            <h2 className="font-display font-bold text-base font-mono">{domain.name}</h2>
            <p className="text-slate-500">Editor de Domínio Firebird (RDB$FIELDS)</p>
          </div>
          <button
            type="button"
            onClick={() => {
              const draft = {
                ...domain,
                dataType: domType,
                notNull: domNotNull,
                defaultValue: domDefault || undefined,
                checkConstraint: domCheck || undefined,
                description: domDesc || undefined,
              };
              void onRunSql(generateDomainDDL(draft)).then((result) => {
                if (!result.success) {
                  flashSaved(`Erro ao alterar Domínio: ${result.error || 'falha no Firebird'}`);
                  return;
                }
                onUpdateDb((prev) => {
                  const next: FirebirdDatabase = JSON.parse(JSON.stringify(prev));
                  const d = next.domains.find((x) => x.name === domain.name);
                  if (d) {
                    d.dataType = domType;
                    d.notNull = domNotNull;
                    d.defaultValue = domDefault || undefined;
                    d.checkConstraint = domCheck || undefined;
                    d.description = domDesc || undefined;
                  }
                  return next;
                }, `ALTER DOMAIN ${domain.name} TYPE ${domType}`);
                flashSaved('Domínio atualizado.');
              });
            }}
            className="px-3 py-1.5 font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded flex items-center gap-1"
          >
            <Save className="w-3.5 h-3.5" /> Salvar Domínio
          </button>
        </div>
        {savedNotice && <div className="text-emerald-700 font-medium">{savedNotice}</div>}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className="block text-slate-600 dark:text-slate-400 mb-1">Tipo de Dados</label>
            <input value={domType} onChange={(e) => setDomType(e.target.value)} className="w-full px-2.5 py-1.5 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950" />
          </div>
          <div>
            <label className="block text-slate-600 dark:text-slate-400 mb-1">Valor Padrão (DEFAULT)</label>
            <input value={domDefault} onChange={(e) => setDomDefault(e.target.value)} className="w-full px-2.5 py-1.5 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950" />
          </div>
          <div className="md:col-span-2">
            <label className="block text-slate-600 dark:text-slate-400 mb-1">Validação CHECK</label>
            <input value={domCheck} onChange={(e) => setDomCheck(e.target.value)} className="w-full px-2.5 py-1.5 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950" />
          </div>
          <div className="md:col-span-2">
            <label className="block text-slate-600 dark:text-slate-400 mb-1">Descrição</label>
            <input value={domDesc} onChange={(e) => setDomDesc(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950" />
          </div>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={domNotNull} onChange={(e) => setDomNotNull(e.target.checked)} />
            NOT NULL obrigatório
          </label>
        </div>
        <div className="h-36">
          <SqlCodeEditor
            value={generateDomainDDL({
              ...domain,
              dataType: domType,
              notNull: domNotNull,
              defaultValue: domDefault || undefined,
              checkConstraint: domCheck || undefined,
              description: domDesc || undefined,
            })}
            readOnly
          />
        </div>
      </div>
    );
  }

  // RENDER GENERATOR / SEQUENCE
  if (category === 'GENERATOR' && generator) {
    const updateValue = (nextVal: number) => {
      setGenValInput(String(nextVal));
      void onRunSql(`ALTER SEQUENCE ${generator.name} RESTART WITH ${nextVal}`).then((result) => {
        if (!result.success) {
          flashSaved(`Erro ao ajustar sequência: ${result.error || 'falha no Firebird'}`);
          return;
        }
        onUpdateDb((prev) => {
          const next: FirebirdDatabase = JSON.parse(JSON.stringify(prev));
          const g = next.generators.find((x) => x.name === generator.name);
          if (g) g.value = nextVal;
          return next;
        }, `ALTER SEQUENCE ${generator.name} RESTART WITH ${nextVal}`);
        flashSaved(`Sequência ajustada para ${nextVal}.`);
      });
    };

    return (
      <div className="p-5 max-w-2xl space-y-4 text-xs">
        <div className="border-b border-slate-200 dark:border-slate-800 pb-3">
          <h2 className="font-display font-bold text-base font-mono">{generator.name}</h2>
          <p className="text-slate-500">{generator.description || 'Generator / Sequence Firebird'}</p>
        </div>
        {savedNotice && <div className="text-emerald-700 font-medium">{savedNotice}</div>}
        <div className="p-4 border border-slate-200 dark:border-slate-800 rounded-md flex flex-wrap items-end gap-3">
          <div>
            <label className="block text-slate-500 mb-1">Valor Atual (GEN_ID)</label>
            <input
              type="number"
              value={genValInput}
              onChange={(e) => setGenValInput(e.target.value)}
              className="w-36 px-3 py-1.5 font-mono text-base font-semibold border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
            />
          </div>
          <button
            type="button"
            onClick={() => updateValue(Number(genValInput))}
            className="px-3 py-2 font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded"
          >
            Definir Valor
          </button>
          <button
            type="button"
            onClick={() => updateValue(generator.value + 1)}
            className="px-3 py-2 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
          >
            <Plus className="w-3.5 h-3.5" /> Incrementar (+1)
          </button>
        </div>
        <div className="h-32">
          <SqlCodeEditor value={generateGeneratorDDL(generator)} readOnly />
        </div>
      </div>
    );
  }

  // RENDER EXCEPTION
  if (category === 'EXCEPTION' && exc) {
    return (
      <div className="p-5 max-w-2xl space-y-4 text-xs">
        <h2 className="font-display font-bold text-base font-mono">{exc.name}</h2>
        <div>
          <label className="block text-slate-600 dark:text-slate-400 mb-1">Mensagem da Exceção</label>
          <input
            value={excMsg}
            onChange={(e) => setExcMsg(e.target.value)}
            className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
          />
        </div>
        <button
          type="button"
          onClick={() => {
            void onRunSql(generateExceptionDDL({ ...exc, message: excMsg })).then((result) => {
              if (!result.success) {
                flashSaved(`Erro ao alterar Exception: ${result.error || 'falha no Firebird'}`);
                return;
              }
              onUpdateDb((prev) => {
                const next: FirebirdDatabase = JSON.parse(JSON.stringify(prev));
                const e = next.exceptions.find((x) => x.name === exc.name);
                if (e) e.message = excMsg;
                return next;
              }, `ALTER EXCEPTION ${exc.name}`);
              flashSaved('Exception atualizada.');
            });
          }}
          className="px-3 py-1.5 font-semibold text-white bg-blue-700 rounded"
        >
          Salvar Mensagem
        </button>
        {savedNotice && <span className="ml-3 text-emerald-700">{savedNotice}</span>}
        <div className="h-28">
          <SqlCodeEditor value={generateExceptionDDL({ ...exc, message: excMsg })} readOnly />
        </div>
      </div>
    );
  }

  // RENDER FUNCTION / UDF
  if (category === 'FUNCTION' && fnObj) {
    return (
      <div className="p-5 space-y-4 text-xs h-full flex flex-col">
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
          <div>
            <h2 className="font-display font-bold text-base font-mono">{fnObj.name}</h2>
            <p className="text-slate-500">
              Tipo: {fnObj.kind} · Retorno: {fnObj.returnType}
              {fnObj.moduleName ? ` · Módulo: ${fnObj.moduleName} (${fnObj.entryPoint})` : ''}
            </p>
          </div>
          {fnObj.kind === 'PSQL' && (
            <button
              type="button"
              onClick={() => {
                void onRunSql(generateFunctionDDL({ ...fnObj, body: fnBody })).then((result) => {
                  if (!result.success) {
                    flashSaved(`Erro ao compilar Função: ${result.error || 'falha no Firebird'}`);
                    return;
                  }
                  onUpdateDb((prev) => {
                    const next: FirebirdDatabase = JSON.parse(JSON.stringify(prev));
                    const f = next.functions.find((x) => x.name === fnObj.name);
                    if (f) f.body = fnBody;
                    return next;
                  }, `CREATE OR ALTER FUNCTION ${fnObj.name}`);
                  flashSaved('Função PSQL compilada.');
                });
              }}
              className="px-3 py-1.5 font-semibold text-white bg-blue-700 rounded"
            >
              Compilar Função
            </button>
          )}
        </div>
        {savedNotice && <div className="text-emerald-700">{savedNotice}</div>}
        {fnObj.kind === 'PSQL' ? (
          <div className="flex-1 min-h-[220px]">
            <SqlCodeEditor value={fnBody} onChange={setFnBody} />
          </div>
        ) : null}
        <div className="h-44">
          <SqlCodeEditor value={generateFunctionDDL({ ...fnObj, body: fnBody })} readOnly />
        </div>
      </div>
    );
  }

  // RENDER PACKAGE
  if (category === 'PACKAGE' && pkg) {
    return (
      <div className="flex flex-col h-full min-h-0">
        <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="font-display font-bold text-sm font-mono">{pkg.name}</h2>
            <p className="text-xs text-slate-500">{pkg.description || 'Package Firebird 3+'}</p>
          </div>
          <button
            type="button"
            onClick={() => {
              void onRunSql(generatePackageDDL({ ...pkg, header: pkgHeader, body: pkgBody })).then((result) => {
                if (!result.success) {
                  flashSaved(`Erro ao compilar Package: ${result.error || 'falha no Firebird'}`);
                  return;
                }
                onUpdateDb((prev) => {
                  const next: FirebirdDatabase = JSON.parse(JSON.stringify(prev));
                  const p = next.packages.find((x) => x.name === pkg.name);
                  if (p) {
                    p.header = pkgHeader;
                    p.body = pkgBody;
                  }
                  return next;
                }, `CREATE OR ALTER PACKAGE ${pkg.name}`);
                flashSaved('Package compilado.');
              });
            }}
            className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 rounded flex items-center gap-1"
          >
            <Save className="w-3.5 h-3.5" /> Compilar Package
          </button>
        </div>
        <div className="px-4 flex gap-1 border-b border-slate-200 dark:border-slate-800">
          {(['HEADER', 'BODY', 'DDL'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setPkgTab(t)}
              className={`px-3 py-2 text-xs font-medium border-b-2 ${
                pkgTab === t ? 'border-blue-700 text-blue-800 dark:text-blue-300' : 'border-transparent text-slate-500'
              }`}
            >
              {t === 'HEADER' ? 'Header' : t === 'BODY' ? 'Body' : 'DDL Completo'}
            </button>
          ))}
        </div>
        <div className="flex-1 min-h-0 p-4">
          {savedNotice && <div className="mb-2 text-xs text-emerald-700">{savedNotice}</div>}
          {pkgTab === 'HEADER' && <SqlCodeEditor value={pkgHeader} onChange={setPkgHeader} />}
          {pkgTab === 'BODY' && <SqlCodeEditor value={pkgBody} onChange={setPkgBody} />}
          {pkgTab === 'DDL' && (
            <SqlCodeEditor value={generatePackageDDL({ ...pkg, header: pkgHeader, body: pkgBody })} readOnly />
          )}
        </div>
      </div>
    );
  }

  // RENDER ROLE OR USER
  if (category === 'ROLE') {
    const role = db.roles.find((r) => r.name === objectName);
    if (role) {
      return (
        <div className="p-5 max-w-2xl space-y-4 text-xs">
          <h2 className="font-display font-bold text-base font-mono">{role.name}</h2>
          <p className="text-slate-600 dark:text-slate-400">Owner: {role.owner} · {role.description || 'Role Firebird'}</p>
          <div className="h-24">
            <SqlCodeEditor value={generateRoleDDL(role)} readOnly />
          </div>
        </div>
      );
    }
  }

  if (category === 'USER') {
    const user = db.users.find((u) => u.username === objectName);
    if (user) {
      return (
        <div className="p-5 max-w-2xl space-y-3 text-xs">
          <h2 className="font-display font-bold text-base font-mono">{user.username}</h2>
          <div className="text-slate-600 dark:text-slate-400">
            Nome: {user.firstName} {user.lastName} · Administrador: {user.admin ? 'Sim' : 'Não'} · Status: {user.active ? 'Ativo' : 'Inativo'}
          </div>
          <div>
            <span className="font-semibold">Roles atribuídas:</span>{' '}
            <span className="font-mono">{user.roles.join(', ') || 'Nenhuma'}</span>
          </div>
        </div>
      );
    }
  }

  return (
    <div className="p-6 text-xs text-slate-500">
      Objeto <span className="font-mono">{objectName}</span> não encontrado em {db.alias}.
    </div>
  );
};
