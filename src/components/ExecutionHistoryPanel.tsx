import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Copy,
  History,
  Play,
  Search,
  Star,
  X,
  XCircle,
} from 'lucide-react';
import { SqlHistoryItem } from '../engine/types';
import { DEFAULT_QUERY_FOLDER, filterSqlHistory } from '../engine/savedQueries';

interface ExecutionHistoryPanelProps {
  history: SqlHistoryItem[];
  onOpenSql: (sql: string, autoRun?: boolean) => void;
  onSaveFavorite: (title: string, folder: string, sql: string) => void;
  onNotify?: (msg: string) => void;
}

export const ExecutionHistoryPanel: React.FC<ExecutionHistoryPanelProps> = ({
  history,
  onOpenSql,
  onSaveFavorite,
  onNotify,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'SUCCESS' | 'ERROR'>('ALL');
  const [dbFilter, setDbFilter] = useState('ALL');

  const dbAliases = useMemo(() => {
    const set = new Set<string>();
    for (const h of history) {
      if (h.databaseAlias) set.add(h.databaseAlias);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [history]);

  const filtered = useMemo(
    () =>
      filterSqlHistory(history, {
        search,
        databaseAlias: dbFilter,
        status: statusFilter,
      }),
    [history, search, dbFilter, statusFilter]
  );

  return (
    <div
      data-testid="execution-history-panel"
      className="flex-1 min-h-0 flex flex-col overflow-hidden"
    >
      <div className="p-2.5 border-b border-slate-200 dark:border-slate-800 space-y-2">
        <div className="relative">
          <Search
            className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar no histórico SQL..."
            aria-label="Buscar no histórico de consultas"
            className="w-full pl-7 pr-6 py-1 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-blue-600"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Limpar busca do histórico"
              className="absolute right-1 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <div className="flex p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded text-[10px]">
            {(
              [
                { id: 'ALL', label: 'Todos' },
                { id: 'SUCCESS', label: 'OK' },
                { id: 'ERROR', label: 'Erros' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setStatusFilter(opt.id)}
                className={`px-2 py-0.5 rounded font-medium transition-colors ${
                  statusFilter === opt.id
                    ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {dbAliases.length > 1 && (
            <select
              aria-label="Filtrar histórico por banco"
              value={dbFilter}
              onChange={(e) => setDbFilter(e.target.value)}
              className="flex-1 min-w-0 px-1.5 py-0.5 text-[10px] bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded truncate"
            >
              <option value="ALL">Todos os bancos</option>
              {dbAliases.map((alias) => (
                <option key={alias} value={alias}>
                  {alias}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-1.5 py-2 space-y-1.5">
        {filtered.length === 0 ? (
          <div className="px-3 py-8 text-center text-xs text-slate-400 space-y-1.5">
            <History className="w-5 h-5 mx-auto text-slate-400/70" />
            <p className="font-medium text-slate-500 dark:text-slate-400">
              {search ? 'Nenhuma execução encontrada.' : 'Nenhuma consulta executada ainda.'}
            </p>
            {!search && (
              <p className="text-[11px]">
                Toda consulta rodada no Editor SQL aparece aqui para reabrir com 1 clique.
              </p>
            )}
          </div>
        ) : (
          filtered.slice(0, 80).map((item) => (
            <div
              key={item.id}
              className="group p-2 rounded border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950/80 hover:border-blue-300 dark:hover:border-blue-800 transition-colors"
            >
              <div className="flex items-center justify-between gap-1 text-[10px] text-slate-500 dark:text-slate-400">
                <span className="flex items-center gap-1 min-w-0">
                  {item.success ? (
                    <CheckCircle2 className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  ) : (
                    <XCircle className="w-3 h-3 text-red-600 dark:text-red-400 shrink-0" />
                  )}
                  <span className="truncate font-medium">{item.databaseAlias}</span>
                </span>
                <span className="font-mono tabular-nums shrink-0 flex items-center gap-1">
                  <Clock className="w-2.5 h-2.5" />
                  {item.durationMs.toFixed(1)}ms · {item.executedAt}
                </span>
              </div>

              <button
                type="button"
                onClick={() => onOpenSql(item.sql, false)}
                title="Abrir no Editor SQL"
                className="mt-1 w-full text-left font-mono text-[11px] text-slate-800 dark:text-slate-200 line-clamp-2 whitespace-pre-wrap hover:text-blue-700 dark:hover:text-blue-300"
              >
                {item.sql}
              </button>

              <div className="mt-1.5 flex items-center justify-end gap-0.5 opacity-80 group-hover:opacity-100">
                <button
                  type="button"
                  onClick={() => onOpenSql(item.sql, true)}
                  title="Abrir e executar"
                  aria-label="Executar consulta do histórico"
                  className="p-1 rounded text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/60"
                >
                  <Play className="w-3 h-3 fill-current" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const snippetTitle = item.sql.replace(/\s+/g, ' ').trim().slice(0, 40);
                    onSaveFavorite(snippetTitle || 'Consulta do Histórico', DEFAULT_QUERY_FOLDER, item.sql);
                  }}
                  title="Salvar nas Favoritas"
                  aria-label="Favoritar consulta do histórico"
                  className="p-1 rounded text-amber-600 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/60"
                >
                  <Star className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(item.sql).catch(() => {});
                    onNotify?.('SQL do histórico copiado.');
                  }}
                  title="Copiar SQL"
                  aria-label="Copiar consulta do histórico"
                  className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <Copy className="w-3 h-3" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
