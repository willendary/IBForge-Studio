import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckSquare,
  Download,
  GitCompare,
  Loader2,
  Play,
  RefreshCw,
  ShieldAlert,
  Square,
  Terminal,
  XCircle,
} from 'lucide-react';
import { CompareDiffItem, DataDiffRow, FirebirdDatabase, QueryResult } from '../engine/types';
import {
  buildSelectiveSyncScript,
  compareDatabases,
  compareTableData,
} from '../engine/comparer';
import { compareTableDataLive, DataSyncMode } from '../engine/dataComparer';
import { computeLineDiff } from '../engine/proFeatures';
import { DesktopScriptStep } from '../engine/desktopFirebird';
import { SqlCodeEditor } from './SqlCodeEditor';
import { downloadTextFile } from '../utils/exportUtils';

interface DatabaseComparerTabProps {
  databases: FirebirdDatabase[];
  initialMode?: 'SCHEMA' | 'DATA';
  onRunScript: (
    dbId: string,
    script: string,
    stopOnError: boolean
  ) => Promise<{
    success: boolean;
    steps: DesktopScriptStep[];
  }>;
  onRunSql?: (dbId: string, sql: string) => Promise<QueryResult>;
  onRefreshMetadata?: (dbId: string) => Promise<void>;
  onSendToScriptExecutive: (dbId: string, script: string) => void;
}

const OBJECT_TYPE_FILTERS: ('ALL' | CompareDiffItem['objectType'])[] = [
  'ALL',
  'DOMAIN',
  'GENERATOR',
  'EXCEPTION',
  'TABLE',
  'COLUMN',
  'CONSTRAINT',
  'INDEX',
  'VIEW',
  'FUNCTION',
  'PACKAGE',
  'PROCEDURE',
  'TRIGGER',
  'ROLE',
  'GRANT',
];

export const DatabaseComparerTab: React.FC<DatabaseComparerTabProps> = ({
  databases,
  initialMode = 'SCHEMA',
  onRunScript,
  onRunSql,
  onRefreshMetadata,
  onSendToScriptExecutive,
}) => {
  const [mode, setMode] = useState<'SCHEMA' | 'DATA'>(initialMode);
  const [sourceId, setSourceId] = useState(databases[0]?.id || '');
  const [targetId, setTargetId] = useState(databases[1]?.id || databases[0]?.id || '');
  const [selectedTable, setSelectedTable] = useState('');
  const [appliedMsg, setAppliedMsg] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  // Schema comparer options & selective checkboxes (#61)
  const [typeFilter, setTypeFilter] = useState<'ALL' | CompareDiffItem['objectType']>('ALL');
  const [ignoreWs, setIgnoreWs] = useState(true);
  const [stopOnError, setStopOnError] = useState(true);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [focusedDiffId, setFocusedDiffId] = useState<string | null>(null);
  const [confirmProdOpen, setConfirmProdOpen] = useState(false);

  // Live Data Comparer state (#62)
  const [whereClause, setWhereClause] = useState('');
  const [syncMode, setSyncMode] = useState<DataSyncMode>('FULL');
  const [liveDataDiffs, setLiveDataDiffs] = useState<DataDiffRow[] | null>(null);
  const [dataProgress, setDataProgress] = useState<string | null>(null);
  const [dataError, setDataError] = useState<string | null>(null);
  const [dataScanning, setDataScanning] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const sourceDb = databases.find((d) => d.id === sourceId) || databases[0];
  const targetDb = databases.find((d) => d.id === targetId) || databases[1] || databases[0];

  const commonTables = useMemo(() => {
    if (!sourceDb || !targetDb) return [];
    return sourceDb.tables
      .map((t) => t.name)
      .filter((n) => targetDb.tables.some((tt) => tt.name.toUpperCase() === n.toUpperCase()));
  }, [sourceDb, targetDb]);

  useEffect(() => {
    if (commonTables.length > 0 && !commonTables.includes(selectedTable)) {
      setSelectedTable(commonTables[0]);
    }
  }, [commonTables, selectedTable]);

  const schemaDiffs = useMemo(
    () =>
      sourceDb && targetDb
        ? compareDatabases(sourceDb, targetDb, { ignoreCommentsAndWhitespace: ignoreWs })
        : [],
    [sourceDb, targetDb, ignoreWs]
  );

  // Auto-select all non-destructive diffs by default whenever comparison changes
  useEffect(() => {
    setSelectedIds(new Set(schemaDiffs.map((d) => d.id)));
    setFocusedDiffId(schemaDiffs[0]?.id || null);
  }, [schemaDiffs]);

  const visibleSchemaDiffs = useMemo(
    () => (typeFilter === 'ALL' ? schemaDiffs : schemaDiffs.filter((d) => d.objectType === typeFilter)),
    [schemaDiffs, typeFilter]
  );

  const focusedDiff = useMemo(
    () => schemaDiffs.find((d) => d.id === focusedDiffId) || visibleSchemaDiffs[0] || null,
    [schemaDiffs, visibleSchemaDiffs, focusedDiffId]
  );

  const sideBySideLines = useMemo(() => {
    if (!focusedDiff) return [];
    return computeLineDiff(focusedDiff.targetDdl || '', focusedDiff.sourceDdl || '');
  }, [focusedDiff]);

  const schemaSyncScript = useMemo(
    () =>
      sourceDb && targetDb
        ? buildSelectiveSyncScript(schemaDiffs, sourceDb.alias, targetDb.alias, selectedIds)
        : '',
    [schemaDiffs, sourceDb, targetDb, selectedIds]
  );

  const offlineDataDiffs = useMemo(
    () =>
      sourceDb && targetDb && mode === 'DATA' && selectedTable && liveDataDiffs === null
        ? compareTableData(sourceDb, targetDb, selectedTable)
        : [],
    [sourceDb, targetDb, selectedTable, mode, liveDataDiffs]
  );

  const activeDataDiffs = liveDataDiffs ?? offlineDataDiffs;

  const dataSyncScript = useMemo(() => {
    if (!selectedTable) return '/* Selecione uma tabela em comum para comparar dados. */';
    if (activeDataDiffs.length === 0) return `/* Dados da tabela ${selectedTable} já estão idênticos. */`;
    return [
      `/* Sincronização de Dados — Tabela ${selectedTable} (${sourceDb?.alias} -> ${targetDb?.alias}) */`,
      ...activeDataDiffs.map((d) => d.syncSql),
      'COMMIT WORK;',
    ].join('\n');
  }, [activeDataDiffs, selectedTable, sourceDb, targetDb]);

  const activeScript = mode === 'SCHEMA' ? schemaSyncScript : dataSyncScript;
  const selectedDestructiveCount = schemaDiffs.filter((d) => selectedIds.has(d.id) && d.destructive).length;

  const handleRefreshBoth = async () => {
    if (!onRefreshMetadata || refreshing) return;
    setRefreshing(true);
    try {
      if (sourceDb?.connected) await onRefreshMetadata(sourceDb.id);
      if (targetDb?.connected && targetDb.id !== sourceDb?.id) await onRefreshMetadata(targetDb.id);
    } finally {
      setRefreshing(false);
    }
  };

  const handleLiveDataCompare = async () => {
    if (!sourceDb || !targetDb || !selectedTable || !onRunSql) return;
    const sTable = sourceDb.tables.find((t) => t.name.toUpperCase() === selectedTable.toUpperCase());
    const tTable = targetDb.tables.find((t) => t.name.toUpperCase() === selectedTable.toUpperCase());
    if (!sTable || !tTable) return;
    if (!sourceDb.connected || !targetDb.connected) {
      setDataError('Conecte ambos os bancos (Origem e Destino) para executar comparação de dados ao vivo.');
      return;
    }

    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setDataScanning(true);
    setDataError(null);
    setDataProgress('Iniciando leitura paginada...');

    try {
      const res = await compareTableDataLive(
        (sql) => onRunSql(sourceDb.id, sql),
        (sql) => onRunSql(targetDb.id, sql),
        sTable,
        tTable,
        {
          whereClause,
          syncMode,
          signal: ctrl.signal,
          onProgress: (p) =>
            setDataProgress(`${p.phase} (Origem: ${p.sourceRows} · Destino: ${p.targetRows})`),
        }
      );
      if (res.error) {
        setDataError(res.error);
      } else if (res.cancelled) {
        setDataProgress('Comparação cancelada pelo usuário.');
      } else {
        setLiveDataDiffs(res.diffs);
        setDataProgress(
          `Concluído: ${res.sourceRowsScanned} lin. origem · ${res.targetRowsScanned} lin. destino · ${res.diffs.length} diferença(s)${res.truncated ? ' (limite de 20.000 linhas atingido)' : ''}.`
        );
      }
    } finally {
      setDataScanning(false);
    }
  };

  const executeApplyNow = async () => {
    if (!targetDb) return;
    setConfirmProdOpen(false);
    if (!targetDb.connected) {
      setAppliedMsg(`Conecte o banco de destino ${targetDb.alias} antes de aplicar a sincronização.`);
      setTimeout(() => setAppliedMsg(null), 4000);
      return;
    }
    const run = await onRunScript(targetDb.id, activeScript, stopOnError);
    const okCount = run.steps.filter((s) => s.success).length;
    setAppliedMsg(
      `Sincronização executada em ${targetDb.alias}: ${okCount}/${run.steps.length} instruções aplicadas${run.success ? '' : ' (interrompida por erro)'}.`
    );
    setTimeout(() => setAppliedMsg(null), 5000);
  };

  const handleApplyClick = () => {
    if (!targetDb) return;
    if (targetDb.environment === 'PRODUCAO' || selectedDestructiveCount > 0) {
      setConfirmProdOpen(true);
      return;
    }
    void executeApplyNow();
  };

  const toggleItem = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="flex flex-col h-full min-h-0 p-4 gap-3 overflow-auto">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h2 className="font-display font-bold text-sm text-slate-900 dark:text-slate-100">
            Comparador Profissional de Estrutura &amp; Dados
          </h2>
          <p className="text-xs text-slate-500">
            Comparação completa de metadados Firebird com diff lado a lado, seleção granular e sincronização paginada de registros.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {onRefreshMetadata && (
            <button
              type="button"
              onClick={() => void handleRefreshBoth()}
              disabled={refreshing}
              className="px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} /> Atualizar Metadados
            </button>
          )}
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
      </div>

      {/* Source / Target Selectors */}
      <div className="p-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md flex flex-wrap items-end justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="block text-[11px] text-slate-500 mb-1">Banco Origem (Referência)</label>
            <select
              aria-label="Banco de origem para comparação"
              value={sourceId}
              onChange={(e) => {
                setSourceId(e.target.value);
                setLiveDataDiffs(null);
              }}
              className="px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded font-mono"
            >
              {databases.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.alias} {d.connected ? '●' : '(offline)'}
                </option>
              ))}
            </select>
          </div>
          <GitCompare className="w-4 h-4 text-slate-400 mb-2" aria-hidden="true" />
          <div>
            <label className="block text-[11px] text-slate-500 mb-1">Banco Destino (A sincronizar)</label>
            <select
              aria-label="Banco de destino para comparação"
              value={targetId}
              onChange={(e) => {
                setTargetId(e.target.value);
                setLiveDataDiffs(null);
              }}
              className="px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded font-mono"
            >
              {databases.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.alias} {d.environment === 'PRODUCAO' ? '[PROD]' : ''} {d.connected ? '●' : '(offline)'}
                </option>
              ))}
            </select>
          </div>

          {mode === 'SCHEMA' ? (
            <>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Filtrar Categoria</label>
                <select
                  aria-label="Filtrar categoria de objeto"
                  value={typeFilter}
                  onChange={(e) => setTypeFilter(e.target.value as 'ALL' | CompareDiffItem['objectType'])}
                  className="px-2 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded"
                >
                  {OBJECT_TYPE_FILTERS.map((t) => (
                    <option key={t} value={t}>
                      {t === 'ALL' ? 'Todas categorias' : t}
                    </option>
                  ))}
                </select>
              </div>
              <label className="flex items-center gap-1.5 py-1.5 cursor-pointer text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={ignoreWs}
                  onChange={(e) => setIgnoreWs(e.target.checked)}
                />
                Ignorar comentários/espaços
              </label>
            </>
          ) : (
            <>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Tabela em Comum</label>
                <select
                  aria-label="Tabela para comparação de dados"
                  value={selectedTable}
                  onChange={(e) => {
                    setSelectedTable(e.target.value);
                    setLiveDataDiffs(null);
                  }}
                  className="px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded font-mono"
                >
                  {commonTables.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Modo Sync</label>
                <select
                  aria-label="Modo de sincronização de dados"
                  value={syncMode}
                  onChange={(e) => setSyncMode(e.target.value as DataSyncMode)}
                  className="px-2 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded"
                >
                  <option value="INSERT_ONLY">Somente INSERT</option>
                  <option value="UPSERT">INSERT + UPDATE</option>
                  <option value="FULL">Completo (INSERT + UPDATE + DELETE)</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Filtro WHERE (opcional)</label>
                <input
                  type="text"
                  value={whereClause}
                  onChange={(e) => setWhereClause(e.target.value)}
                  placeholder="Ex: ATIVO = 'S'"
                  className="px-2 py-1.5 w-40 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded font-mono"
                />
              </div>
              {onRunSql && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={dataScanning || !selectedTable}
                    onClick={() => void handleLiveDataCompare()}
                    className="px-3 py-1.5 font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-40 rounded flex items-center gap-1"
                  >
                    {dataScanning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <GitCompare className="w-3.5 h-3.5" />}
                    Comparar Ao Vivo
                  </button>
                  {dataScanning && (
                    <button
                      type="button"
                      onClick={() => abortRef.current?.abort()}
                      className="px-2.5 py-1.5 border border-red-300 text-red-700 rounded flex items-center gap-1"
                    >
                      <XCircle className="w-3.5 h-3.5" /> Cancelar
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1 text-[11px] text-slate-600 dark:text-slate-400">
            <input
              type="checkbox"
              checked={stopOnError}
              onChange={(e) => setStopOnError(e.target.checked)}
            />
            Parar no 1º erro
          </label>
          <button
            type="button"
            onClick={() => downloadTextFile(`sync_${mode.toLowerCase()}.sql`, activeScript)}
            className="px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
          >
            <Download className="w-3.5 h-3.5" /> Baixar Script
          </button>
          <button
            type="button"
            onClick={() => targetDb && onSendToScriptExecutive(targetDb.id, activeScript)}
            className="px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
          >
            <Terminal className="w-3.5 h-3.5" /> Script Executive
          </button>
          <button
            type="button"
            onClick={handleApplyClick}
            disabled={mode === 'SCHEMA' ? selectedIds.size === 0 : activeDataDiffs.length === 0}
            className="px-3 py-1.5 font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-40 rounded flex items-center gap-1"
          >
            <Play className="w-3.5 h-3.5 fill-current" /> Aplicar em {targetDb?.alias}
          </button>
        </div>
      </div>

      {/* Disconnected / Production / Progress banners */}
      {(!sourceDb?.connected || !targetDb?.connected) && (
        <div className="px-3 py-2 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 rounded text-xs text-amber-800 dark:text-amber-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>
            Um ou ambos os bancos estão desconectados. A comparação estrutural usa o último snapshot carregado; conecte-os e clique em <strong>Atualizar Metadados</strong> para sincronização real.
          </span>
        </div>
      )}

      {confirmProdOpen && targetDb && (
        <div className="p-3 bg-red-50 dark:bg-red-950/50 border border-red-300 dark:border-red-800 rounded-md text-xs text-red-900 dark:text-red-100 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-red-600 shrink-0" />
            <span>
              <strong>Confirmação de Segurança:</strong> destino <strong>{targetDb.alias}</strong>
              {targetDb.environment === 'PRODUCAO' ? ' está marcado como PRODUÇÃO' : ''}{' '}
              {selectedDestructiveCount > 0 ? `e o script contém ${selectedDestructiveCount} operação(ões) destrutiva(s) (DROP/REVOKE)` : ''}.
              Deseja aplicar o script agora?
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setConfirmProdOpen(false)}
              className="px-2.5 py-1 border border-red-300 dark:border-red-700 rounded"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => void executeApplyNow()}
              className="px-3 py-1 font-semibold bg-red-600 hover:bg-red-700 text-white rounded"
            >
              Confirmar e Aplicar
            </button>
          </div>
        </div>
      )}

      {appliedMsg && (
        <div className="px-3 py-2 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 rounded text-xs text-emerald-800 dark:text-emerald-200 font-medium">
          {appliedMsg}
        </div>
      )}
      {dataProgress && mode === 'DATA' && (
        <div className="px-3 py-1.5 bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900 rounded text-xs text-blue-800 dark:text-blue-200">
          {dataProgress}
        </div>
      )}
      {dataError && mode === 'DATA' && (
        <div className="px-3 py-1.5 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded text-xs text-red-800 dark:text-red-200">
          {dataError}
        </div>
      )}

      {/* Selection helper bar for Schema mode */}
      {mode === 'SCHEMA' && schemaDiffs.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSelectedIds(new Set(schemaDiffs.map((d) => d.id)))}
              className="px-2 py-1 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
            >
              <CheckSquare className="w-3.5 h-3.5" /> Selecionar Todos ({schemaDiffs.length})
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set(schemaDiffs.filter((d) => !d.destructive).map((d) => d.id)))}
              className="px-2 py-1 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Somente Seguros (sem DROP)
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="px-2 py-1 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
            >
              <Square className="w-3.5 h-3.5" /> Limpar Seleção
            </button>
          </div>
          <span className="text-slate-500 font-mono">
            {selectedIds.size}/{schemaDiffs.length} selecionada(s)
            {selectedDestructiveCount > 0 ? ` · ${selectedDestructiveCount} destrutiva(s)` : ''}
          </span>
        </div>
      )}

      {/* Diff Table + Side-by-side DDL Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3 min-h-[220px]">
        <div className="border border-slate-200 dark:border-slate-800 rounded-md overflow-auto max-h-64 text-xs">
          {mode === 'SCHEMA' ? (
            <table className="w-full text-left border-collapse">
              <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 sticky top-0">
                <tr>
                  <th className="px-2 py-2 w-7 text-center">✓</th>
                  <th className="px-2.5 py-2 font-semibold">Tipo</th>
                  <th className="px-2.5 py-2 font-semibold">Objeto</th>
                  <th className="px-2.5 py-2 font-semibold">Ação</th>
                  <th className="px-2.5 py-2 font-semibold">Resumo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
                {visibleSchemaDiffs.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-3 py-6 text-center text-emerald-700 dark:text-emerald-400 font-sans">
                      Nenhuma diferença estrutural encontrada neste filtro.
                    </td>
                  </tr>
                ) : (
                  visibleSchemaDiffs.map((d) => {
                    const isFocused = focusedDiff?.id === d.id;
                    return (
                      <tr
                        key={d.id}
                        onClick={() => setFocusedDiffId(d.id)}
                        className={`cursor-pointer ${
                          isFocused
                            ? 'bg-blue-50/70 dark:bg-blue-950/40'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-900/50'
                        }`}
                      >
                        <td
                          className="px-2 py-1.5 text-center"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="checkbox"
                            aria-label={`Selecionar ${d.objectType} ${d.objectName}`}
                            checked={selectedIds.has(d.id)}
                            onChange={() => toggleItem(d.id)}
                          />
                        </td>
                        <td className="px-2.5 py-1.5 text-slate-500">{d.objectType}</td>
                        <td className="px-2.5 py-1.5 font-semibold text-slate-900 dark:text-slate-100">
                          {d.objectName}
                          {d.destructive && (
                            <span className="ml-1.5 px-1 py-0.5 text-[9px] font-sans font-semibold bg-red-100 dark:bg-red-950 text-red-700 dark:text-red-300 rounded">
                              DROP
                            </span>
                          )}
                        </td>
                        <td
                          className={`px-2.5 py-1.5 font-sans font-medium ${
                            d.status === 'ONLY_IN_SOURCE'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : d.status === 'ONLY_IN_TARGET'
                                ? 'text-red-600 dark:text-red-400'
                                : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          {d.status === 'ONLY_IN_SOURCE'
                            ? 'Criar'
                            : d.status === 'ONLY_IN_TARGET'
                              ? 'Remover'
                              : 'Alterar'}
                        </td>
                        <td className="px-2.5 py-1.5 text-slate-600 dark:text-slate-400 truncate max-w-[180px]">
                          {d.sourceDetail || d.targetDetail || '—'}
                        </td>
                      </tr>
                    );
                  })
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
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
                {activeDataDiffs.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="px-3 py-6 text-center text-emerald-700 dark:text-emerald-400 font-sans">
                      Todos os registros da tabela {selectedTable || '—'} estão sincronizados.
                    </td>
                  </tr>
                ) : (
                  activeDataDiffs.map((row, idx) => (
                    <tr key={`${row.status}-${row.pkKey}-${idx}`}>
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
                        {row.changedColumns?.join(', ') ||
                          (row.status === 'INSERT'
                            ? 'Ausente no destino'
                            : 'Excedente no destino')}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>

        {/* Side-by-side DDL Diff Viewer */}
        <div className="border border-slate-200 dark:border-slate-800 rounded-md flex flex-col max-h-64 overflow-hidden text-xs">
          <div className="px-3 py-1.5 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between font-semibold">
            <span>
              {mode === 'SCHEMA' && focusedDiff
                ? `Diff DDL: ${focusedDiff.objectType} ${focusedDiff.objectName}`
                : 'Visualizador de Diferenças'}
            </span>
            <span className="text-[11px] font-normal text-slate-500">
              Destino (-) vs Origem (+)
            </span>
          </div>
          <div className="flex-1 overflow-auto p-2 font-mono text-[11px] bg-white dark:bg-slate-950 space-y-0.5">
            {mode === 'SCHEMA' && focusedDiff ? (
              sideBySideLines.length > 0 ? (
                sideBySideLines.map((ln, idx) => (
                  <div
                    key={idx}
                    className={`px-1.5 py-0.5 whitespace-pre-wrap rounded-xs ${
                      ln.type === 'added'
                        ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300'
                        : ln.type === 'removed'
                          ? 'bg-red-50 dark:bg-red-950/50 text-red-800 dark:text-red-300'
                          : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    <span className="inline-block w-4 select-none opacity-60">
                      {ln.type === 'added' ? '+' : ln.type === 'removed' ? '-' : ' '}
                    </span>
                    {ln.text}
                  </div>
                ))
              ) : (
                <pre className="whitespace-pre-wrap text-slate-700 dark:text-slate-300">
                  {focusedDiff.syncSql}
                </pre>
              )
            ) : (
              <div className="text-slate-400 font-sans p-2">
                Clique em qualquer diferença estrutural na tabela ao lado para inspecionar o DDL linha a linha.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Sync Script Preview */}
      <div className="flex-1 min-h-[160px] flex flex-col">
        <div className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
          Script de Sincronização Gerado ({mode === 'SCHEMA' ? selectedIds.size : activeDataDiffs.length} alteração(ões))
        </div>
        <div className="flex-1 min-h-0">
          <SqlCodeEditor value={activeScript} readOnly ariaLabel="Script de sincronização SQL" />
        </div>
      </div>
    </div>
  );
};
