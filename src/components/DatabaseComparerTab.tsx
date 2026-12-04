import React, { useMemo, useState } from 'react';
import { GitCompare, Download, Play, Terminal } from 'lucide-react';
import { FirebirdDatabase } from '../engine/types';
import { buildSyncScript, compareDatabases, compareTableData } from '../engine/comparer';
import { DesktopScriptStep } from '../engine/desktopFirebird';
import { SqlCodeEditor } from './SqlCodeEditor';
import { downloadTextFile } from '../utils/exportUtils';

interface DatabaseComparerTabProps {
  databases: FirebirdDatabase[];
  initialMode?: 'SCHEMA' | 'DATA';
  onRunScript: (dbId: string, script: string, stopOnError: boolean) => Promise<{
    success: boolean;
    steps: DesktopScriptStep[];
  }>;
  onSendToScriptExecutive: (dbId: string, script: string) => void;
}

export const DatabaseComparerTab: React.FC<DatabaseComparerTabProps> = ({
  databases,
  initialMode = 'SCHEMA',
  onRunScript,
  onSendToScriptExecutive,
}) => {
  const [mode, setMode] = useState<'SCHEMA' | 'DATA'>(initialMode);
  const [sourceId, setSourceId] = useState(databases[0]?.id || '');
  const [targetId, setTargetId] = useState(databases[1]?.id || databases[0]?.id || '');
  const [selectedTable, setSelectedTable] = useState('CLIENTES');
  const [appliedMsg, setAppliedMsg] = useState<string | null>(null);

  const sourceDb = databases.find((d) => d.id === sourceId) || databases[0];
  const targetDb = databases.find((d) => d.id === targetId) || databases[1] || databases[0];

  const schemaDiffs = useMemo(
    () => (sourceDb && targetDb ? compareDatabases(sourceDb, targetDb) : []),
    [sourceDb, targetDb]
  );

  const schemaSyncScript = useMemo(
    () => (sourceDb && targetDb ? buildSyncScript(schemaDiffs, sourceDb.alias, targetDb.alias) : ''),
    [schemaDiffs, sourceDb, targetDb]
  );

  const commonTables = useMemo(() => {
    if (!sourceDb || !targetDb) return [];
    return sourceDb.tables
      .map((t) => t.name)
      .filter((n) => targetDb.tables.some((tt) => tt.name === n));
  }, [sourceDb, targetDb]);

  const dataDiffs = useMemo(
    () => (sourceDb && targetDb && mode === 'DATA' ? compareTableData(sourceDb, targetDb, selectedTable) : []),
    [sourceDb, targetDb, selectedTable, mode]
  );

  const dataSyncScript = useMemo(() => {
    if (dataDiffs.length === 0) return `/* Dados da tabela ${selectedTable} já estão idênticos. */`;
    return [
      `/* Sincronização de Dados — Tabela ${selectedTable} (${sourceDb.alias} -> ${targetDb.alias}) */`,
      ...dataDiffs.map((d) => d.syncSql),
      'COMMIT WORK;',
    ].join('\n');
  }, [dataDiffs, selectedTable, sourceDb, targetDb]);

  const activeScript = mode === 'SCHEMA' ? schemaSyncScript : dataSyncScript;

  const handleApplyDirect = async () => {
    if (!targetDb) return;
    if (!targetDb.connected) {
      setAppliedMsg(`Conecte o banco de destino ${targetDb.alias} antes de aplicar a sincronização.`);
      setTimeout(() => setAppliedMsg(null), 4000);
      return;
    }
    const run = await onRunScript(targetDb.id, activeScript, false);
    const okCount = run.steps.filter((s) => s.success).length;
    setAppliedMsg(
      `Sincronização executada em ${targetDb.alias}: ${okCount}/${run.steps.length} instruções aplicadas.`
    );
    setTimeout(() => setAppliedMsg(null), 4000);
  };

  return (
    <div className="flex flex-col h-full min-h-0 p-4 gap-3 overflow-auto">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h2 className="font-display font-bold text-sm text-slate-900 dark:text-slate-100">
            Comparador de Bancos &amp; Dados (Database / Table Data Comparer)
          </h2>
          <p className="text-xs text-slate-500">
            Detecta divergências estruturais (DDL) ou de registros (DML) e gera o script de migração automática.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-md text-xs">
          <button
            type="button"
            onClick={() => setMode('SCHEMA')}
            className={`px-3 py-1 rounded font-medium transition-colors ${
              mode === 'SCHEMA'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Estrutura (Metadados)
          </button>
          <button
            type="button"
            onClick={() => setMode('DATA')}
            className={`px-3 py-1 rounded font-medium transition-colors ${
              mode === 'DATA'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Dados de Tabela
          </button>
        </div>
      </div>

      {/* Source / Target Selectors */}
      <div className="p-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md flex flex-wrap items-end justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="block text-[11px] text-slate-500 mb-1">Banco Origem (Referência)</label>
            <select
              aria-label="Banco de origem para comparação"
              value={sourceId}
              onChange={(e) => setSourceId(e.target.value)}
              className="px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded font-mono"
            >
              {databases.map((d) => (
                <option key={d.id} value={d.id}>{d.alias}</option>
              ))}
            </select>
          </div>
          <GitCompare className="w-4 h-4 text-slate-400 mb-2" aria-hidden="true" />
          <div>
            <label className="block text-[11px] text-slate-500 mb-1">Banco Destino (A sincronizar)</label>
            <select
              aria-label="Banco de destino para comparação"
              value={targetId}
              onChange={(e) => setTargetId(e.target.value)}
              className="px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded font-mono"
            >
              {databases.map((d) => (
                <option key={d.id} value={d.id}>{d.alias}</option>
              ))}
            </select>
          </div>
          {mode === 'DATA' && (
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Tabela em Comum</label>
              <select
                aria-label="Tabela para comparação de dados"
                value={selectedTable}
                onChange={(e) => setSelectedTable(e.target.value)}
                className="px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded font-mono"
              >
                {commonTables.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => downloadTextFile(`sync_${mode.toLowerCase()}.sql`, activeScript)}
            className="px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
          >
            <Download className="w-3.5 h-3.5" /> Baixar Script
          </button>
          <button
            type="button"
            onClick={() => onSendToScriptExecutive(targetDb.id, activeScript)}
            className="px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
          >
            <Terminal className="w-3.5 h-3.5" /> Script Executive
          </button>
          <button
            type="button"
            onClick={handleApplyDirect}
            disabled={mode === 'SCHEMA' ? schemaDiffs.length === 0 : dataDiffs.length === 0}
            className="px-3 py-1.5 font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-40 rounded flex items-center gap-1"
          >
            <Play className="w-3.5 h-3.5 fill-current" /> Aplicar em {targetDb?.alias}
          </button>
        </div>
      </div>

      {appliedMsg && (
        <div className="px-3 py-2 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 rounded text-xs text-emerald-800 dark:text-emerald-200 font-medium">
          {appliedMsg}
        </div>
      )}

      {/* Diff Table */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-md overflow-auto max-h-60 text-xs">
        {mode === 'SCHEMA' ? (
          <table className="w-full text-left border-collapse">
            <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 sticky top-0">
              <tr>
                <th className="px-3 py-2 font-semibold">Tipo</th>
                <th className="px-3 py-2 font-semibold">Objeto</th>
                <th className="px-3 py-2 font-semibold">Diferença</th>
                <th className="px-3 py-2 font-semibold">Origem ({sourceDb?.alias})</th>
                <th className="px-3 py-2 font-semibold">Destino ({targetDb?.alias})</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
              {schemaDiffs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-3 py-6 text-center text-emerald-700 dark:text-emerald-400 font-sans">
                    Nenhuma diferença estrutural encontrada entre os dois bancos.
                  </td>
                </tr>
              ) : (
                schemaDiffs.map((d) => (
                  <tr key={d.id}>
                    <td className="px-3 py-1.5 text-slate-500">{d.objectType}</td>
                    <td className="px-3 py-1.5 font-semibold text-slate-900 dark:text-slate-100">{d.objectName}</td>
                    <td
                      className={`px-3 py-1.5 font-sans font-medium ${
                        d.status === 'ONLY_IN_SOURCE'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : d.status === 'ONLY_IN_TARGET'
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-amber-700 dark:text-amber-400'
                      }`}
                    >
                      {d.status === 'ONLY_IN_SOURCE'
                        ? 'Criar no Destino'
                        : d.status === 'ONLY_IN_TARGET'
                          ? 'Remover do Destino'
                          : 'Modificado'}
                    </td>
                    <td className="px-3 py-1.5 text-slate-600 dark:text-slate-400">{d.sourceDetail || '—'}</td>
                    <td className="px-3 py-1.5 text-slate-600 dark:text-slate-400">{d.targetDetail || '—'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        ) : (
          <table className="w-full text-left border-collapse">
            <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 sticky top-0">
              <tr>
                <th className="px-3 py-2 font-semibold">Chave (PK)</th>
                <th className="px-3 py-2 font-semibold">Ação DML</th>
                <th className="px-3 py-2 font-semibold">Colunas Divergentes</th>
                <th className="px-3 py-2 font-semibold">Comando Gerado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
              {dataDiffs.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-3 py-6 text-center text-emerald-700 dark:text-emerald-400 font-sans">
                    Todos os registros da tabela {selectedTable} estão sincronizados.
                  </td>
                </tr>
              ) : (
                dataDiffs.map((row) => (
                  <tr key={`${row.status}-${row.pkKey}`}>
                    <td className="px-3 py-1.5 font-semibold">{row.pkKey}</td>
                    <td
                      className={`px-3 py-1.5 font-semibold ${
                        row.status === 'INSERT'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : row.status === 'DELETE'
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-amber-700 dark:text-amber-400'
                      }`}
                    >
                      {row.status}
                    </td>
                    <td className="px-3 py-1.5 text-slate-500">
                      {row.changedColumns?.join(', ') || (row.status === 'INSERT' ? 'Registro ausente no destino' : 'Registro excedente no destino')}
                    </td>
                    <td className="px-3 py-1.5 truncate max-w-[360px] text-slate-600 dark:text-slate-400">
                      {row.syncSql}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}
      </div>

      {/* Sync Script Preview */}
      <div className="flex-1 min-h-[180px] flex flex-col">
        <div className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
          Script de Sincronização Gerado ({mode === 'SCHEMA' ? schemaDiffs.length : dataDiffs.length} alteração(ões))
        </div>
        <div className="flex-1 min-h-0">
          <SqlCodeEditor value={activeScript} readOnly ariaLabel="Script de sincronização SQL" />
        </div>
      </div>
    </div>
  );
};
