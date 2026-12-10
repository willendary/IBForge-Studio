import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Copy,
  Folder,
  Play,
  Plus,
  Search,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import {
  DEFAULT_QUERY_FOLDER,
  filterSavedQueries,
  groupSavedQueriesByFolder,
  SavedQueryItem,
} from '../engine/savedQueries';

interface SavedQueriesPanelProps {
  queries: SavedQueryItem[];
  onOpenQuery: (item: SavedQueryItem, autoRun?: boolean) => void;
  onCreateQuery: (title: string, folder: string, sql: string) => void;
  onDeleteQuery: (id: string) => void;
  onNotify?: (msg: string) => void;
}

export const SavedQueriesPanel: React.FC<SavedQueriesPanelProps> = ({
  queries,
  onOpenQuery,
  onCreateQuery,
  onDeleteQuery,
  onNotify,
}) => {
  const [search, setSearch] = useState('');
  const [collapsedFolders, setCollapsedFolders] = useState<Record<string, boolean>>({});
  const [creating, setCreating] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftFolder, setDraftFolder] = useState(DEFAULT_QUERY_FOLDER);
  const [draftSql, setDraftSql] = useState('');

  const filtered = useMemo(() => filterSavedQueries(queries, search), [queries, search]);
  const groups = useMemo(() => groupSavedQueriesByFolder(filtered), [filtered]);
  const existingFolders = useMemo(
    () => Array.from(new Set([DEFAULT_QUERY_FOLDER, ...queries.map((q) => q.folder)])),
    [queries]
  );

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftTitle.trim() || !draftSql.trim()) return;
    onCreateQuery(draftTitle.trim(), draftFolder.trim() || DEFAULT_QUERY_FOLDER, draftSql);
    setDraftTitle('');
    setDraftSql('');
    setCreating(false);
  };

  return (
    <div
      data-testid="saved-queries-panel"
      className="flex-1 min-h-0 flex flex-col overflow-hidden"
    >
      <div className="p-2.5 border-b border-slate-200 dark:border-slate-800 space-y-2">
        <div className="flex items-center gap-1.5">
          <div className="relative flex-1 min-w-0">
            <Search
              className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar favorita..."
              aria-label="Filtrar queries favoritas"
              className="w-full pl-7 pr-6 py-1 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-blue-600"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label="Limpar busca de favoritas"
                className="absolute right-1 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => setCreating((v) => !v)}
            title="Nova query favorita"
            className="px-2 py-1 text-[11px] font-medium text-blue-700 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/50 hover:bg-blue-100 dark:hover:bg-blue-900/60 rounded flex items-center gap-1 shrink-0"
          >
            <Plus className="w-3 h-3" />
            Nova
          </button>
        </div>

        {creating && (
          <form
            onSubmit={handleCreateSubmit}
            className="p-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded space-y-1.5 text-xs"
          >
            <input
              type="text"
              value={draftTitle}
              onChange={(e) => setDraftTitle(e.target.value)}
              placeholder="Nome da consulta..."
              required
              className="w-full px-2 py-1 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded"
            />
            <input
              type="text"
              list="ibforge-fav-folders"
              value={draftFolder}
              onChange={(e) => setDraftFolder(e.target.value)}
              placeholder="Pasta (ex.: Relatórios)"
              className="w-full px-2 py-1 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded"
            />
            <datalist id="ibforge-fav-folders">
              {existingFolders.map((f) => (
                <option key={f} value={f} />
              ))}
            </datalist>
            <textarea
              value={draftSql}
              onChange={(e) => setDraftSql(e.target.value)}
              placeholder="SELECT * FROM ..."
              rows={3}
              required
              className="w-full px-2 py-1 font-mono text-[11px] bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded resize-none"
            />
            <div className="flex items-center justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setCreating(false)}
                className="px-2 py-1 text-[11px] text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-2.5 py-1 text-[11px] font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded"
              >
                Salvar
              </button>
            </div>
          </form>
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-1.5 py-2 space-y-1.5">
        {groups.length === 0 ? (
          <div className="px-3 py-8 text-center text-xs text-slate-400 space-y-1.5">
            <Star className="w-5 h-5 mx-auto text-amber-400/70" />
            <p className="font-medium text-slate-500 dark:text-slate-400">
              {search ? 'Nenhuma favorita encontrada.' : 'Nenhuma consulta favorita salva.'}
            </p>
            {!search && (
              <p className="text-[11px]">
                Clique em <strong>Favoritar</strong> na barra do Editor SQL ou em <strong>+ Nova</strong> acima.
              </p>
            )}
          </div>
        ) : (
          groups.map((grp) => {
            const isOpen = search.trim() ? true : !collapsedFolders[grp.folder];
            return (
              <div key={grp.folder} className="space-y-0.5">
                <button
                  type="button"
                  onClick={() =>
                    setCollapsedFolders((prev) => ({ ...prev, [grp.folder]: !prev[grp.folder] }))
                  }
                  className="w-full px-1.5 py-1 rounded flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800/60"
                >
                  {isOpen ? (
                    <ChevronDown className="w-3 h-3 text-slate-400 shrink-0" />
                  ) : (
                    <ChevronRight className="w-3 h-3 text-slate-400 shrink-0" />
                  )}
                  <Folder className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                  <span className="truncate">{grp.folder}</span>
                  <span className="ml-auto font-mono text-[10px] text-slate-400">
                    {grp.items.length}
                  </span>
                </button>
                {isOpen && (
                  <div className="pl-3 space-y-1">
                    {grp.items.map((item) => (
                      <div
                        key={item.id}
                        className="group p-2 rounded border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950/80 hover:border-blue-300 dark:hover:border-blue-800 transition-colors"
                      >
                        <div className="flex items-start justify-between gap-1">
                          <button
                            type="button"
                            onClick={() => onOpenQuery(item, false)}
                            className="text-left flex-1 min-w-0"
                            title="Abrir consulta em nova aba SQL"
                          >
                            <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate flex items-center gap-1">
                              <Star className="w-3 h-3 text-amber-500 fill-amber-400 shrink-0" />
                              <span className="truncate">{item.title}</span>
                            </div>
                            <div className="mt-0.5 font-mono text-[10px] text-slate-500 dark:text-slate-400 line-clamp-2 whitespace-pre-wrap">
                              {item.sql}
                            </div>
                          </button>
                          <div className="flex items-center gap-0.5 shrink-0 opacity-75 group-hover:opacity-100">
                            <button
                              type="button"
                              onClick={() => onOpenQuery(item, true)}
                              title="Abrir e executar (F9)"
                              aria-label={`Executar favorita ${item.title}`}
                              className="p-1 rounded text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/60"
                            >
                              <Play className="w-3 h-3 fill-current" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard?.writeText(item.sql).catch(() => {});
                                onNotify?.(`SQL "${item.title}" copiado.`);
                              }}
                              title="Copiar SQL"
                              aria-label={`Copiar SQL de ${item.title}`}
                              className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              <Copy className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteQuery(item.id)}
                              title="Remover favorita"
                              aria-label={`Remover favorita ${item.title}`}
                              className="p-1 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/60"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
