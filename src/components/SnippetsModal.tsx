import React, { useMemo, useRef, useState } from 'react';
import {
  Code2,
  Copy,
  Download,
  Plus,
  Search,
  Sparkles,
  Terminal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  BUILTIN_SNIPPETS,
  createCustomSnippet,
  exportSnippetsJson,
  extractSnippetPlaceholders,
  filterSnippets,
  importSnippetsJson,
  renderSnippetBody,
  SqlSnippet,
} from '../engine/snippets';
import { downloadTextFile } from '../utils/exportUtils';
import { AccessibleDialog } from './AccessibleDialog';

interface SnippetsModalProps {
  customSnippets: SqlSnippet[];
  onSaveCustomSnippets: (next: SqlSnippet[]) => void;
  onInsertSql: (sql: string) => void;
  onOpenInNewTab?: (sql: string) => void;
  onClose: () => void;
}

const CATEGORIES: ('ALL' | SqlSnippet['category'])[] = [
  'ALL',
  'Consultas',
  'DML',
  'PSQL',
  'Monitoramento',
  'Personalizados',
];

export const SnippetsModal: React.FC<SnippetsModalProps> = ({
  customSnippets,
  onSaveCustomSnippets,
  onInsertSql,
  onOpenInNewTab,
  onClose,
}) => {
  const allSnippets = useMemo(
    () => [...customSnippets, ...BUILTIN_SNIPPETS],
    [customSnippets]
  );

  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<'ALL' | SqlSnippet['category']>('ALL');
  const [selectedId, setSelectedId] = useState<string>(allSnippets[0]?.id || '');
  const [paramValues, setParamValues] = useState<Record<string, string>>({});
  const [creating, setCreating] = useState(false);

  // New snippet form state
  const [newTrigger, setNewTrigger] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [newBody, setNewBody] = useState('');
  const [importFeedback, setImportFeedback] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleExportJson = () => {
    const json = exportSnippetsJson(customSnippets);
    downloadTextFile('ibforge-snippets.json', json, 'application/json;charset=utf-8');
    setImportFeedback(`Exportados ${customSnippets.length} snippet(s) personalizado(s).`);
    setTimeout(() => setImportFeedback(null), 3500);
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const res = importSnippetsJson(text, customSnippets);
    if (res.error) {
      setImportFeedback(res.error);
    } else {
      onSaveCustomSnippets(res.snippets);
      setImportFeedback(`Importação concluída: ${res.added} novo(s), ${res.updated} atualizado(s).`);
    }
    e.target.value = '';
    setTimeout(() => setImportFeedback(null), 4000);
  };

  const filtered = useMemo(
    () => filterSnippets(allSnippets, search, category),
    [allSnippets, search, category]
  );

  const selected = useMemo(
    () => filtered.find((s) => s.id === selectedId) || filtered[0] || null,
    [filtered, selectedId]
  );

  const placeholders = useMemo(
    () => (selected ? extractSnippetPlaceholders(selected.body) : []),
    [selected]
  );

  const renderedSql = useMemo(
    () => (selected ? renderSnippetBody(selected.body, paramValues) : ''),
    [selected, paramValues]
  );

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() || !newBody.trim()) return;
    const item = createCustomSnippet({
      trigger: newTrigger || newTitle.slice(0, 10),
      title: newTitle,
      description: newDescription,
      body: newBody,
      category: 'Personalizados',
    });
    const next = [item, ...customSnippets];
    onSaveCustomSnippets(next);
    setSelectedId(item.id);
    setCreating(false);
    setNewTrigger('');
    setNewTitle('');
    setNewDescription('');
    setNewBody('');
  };

  const handleDeleteCustom = (id: string) => {
    const next = customSnippets.filter((s) => s.id !== id);
    onSaveCustomSnippets(next);
    if (selectedId === id) {
      setSelectedId(BUILTIN_SNIPPETS[0]?.id || '');
    }
  };

  return (
    <AccessibleDialog
      ariaLabel="Biblioteca de Snippets SQL e Templates"
      onClose={onClose}
      closeOnBackdropClick
      overlayClassName="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-[3px] flex items-center justify-center p-4"
    >
      <div
        data-testid="snippets-modal"
        className="w-full max-w-4xl h-[78vh] ibf-glass-panel ibf-modal-enter border border-slate-200 dark:border-slate-700 rounded-xl shadow-2xl overflow-hidden flex flex-col text-xs"
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2">
            <Code2 className="w-4 h-4 text-blue-700 dark:text-blue-400" />
            <div>
              <h2 className="font-display font-bold text-sm text-slate-900 dark:text-slate-100">
                Snippets &amp; Templates SQL Parametrizados
              </h2>
              <div className="text-[11px] text-slate-500">
                Use variáveis como <code className="font-mono">{'{{tabela}}'}</code> para preencher rapidamente e inserir no Editor SQL.
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => void handleImportFile(e)}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              title="Importar snippets de arquivo JSON"
              className="px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
            >
              <Upload className="w-3.5 h-3.5" /> Importar JSON
            </button>
            <button
              type="button"
              onClick={handleExportJson}
              title="Exportar snippets personalizados para JSON"
              className="px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
            >
              <Download className="w-3.5 h-3.5" /> Exportar JSON
            </button>
            <button
              type="button"
              onClick={() => setCreating((v) => !v)}
              className="px-2.5 py-1.5 rounded font-semibold ibf-accent-btn flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" /> Novo Snippet
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar biblioteca de snippets"
              className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
        {importFeedback && (
          <div className="px-4 py-1.5 bg-blue-50 dark:bg-blue-950/50 border-b border-blue-200 dark:border-blue-900 text-blue-800 dark:text-blue-200 text-[11px]">
            {importFeedback}
          </div>
        )}

        {/* Body */}
        <div className="flex-1 min-h-0 flex overflow-hidden">
          {/* Left sidebar list */}
          <div className="w-72 shrink-0 border-r border-slate-200 dark:border-slate-800 flex flex-col min-h-0 bg-slate-50/70 dark:bg-slate-950/40">
            <div className="p-2.5 space-y-2 border-b border-slate-200 dark:border-slate-800">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Buscar por atalho ou título..."
                  aria-label="Buscar snippets SQL"
                  className="w-full pl-7 pr-2 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded"
                />
              </div>
              <div className="flex flex-wrap gap-1">
                {CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategory(cat)}
                    className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors ${
                      category === cat
                        ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                    }`}
                  >
                    {cat === 'ALL' ? 'Todos' : cat}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-1.5 space-y-1">
              {filtered.length === 0 ? (
                <div className="p-4 text-center text-slate-400">Nenhum snippet encontrado.</div>
              ) : (
                filtered.map((item) => {
                  const isActive = selected?.id === item.id && !creating;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setCreating(false);
                        setSelectedId(item.id);
                      }}
                      className={`w-full text-left p-2 rounded-md border transition-colors ${
                        isActive
                          ? 'bg-white dark:bg-slate-900 border-blue-500/70 shadow-xs'
                          : 'border-transparent hover:bg-white/70 dark:hover:bg-slate-900/60'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                          {item.title}
                        </span>
                        <span className="font-mono text-[10px] text-blue-700 dark:text-blue-400 shrink-0">
                          /{item.trigger}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {item.category} · {item.description || 'Snippet personalizado'}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Right detail / create pane */}
          <div className="flex-1 min-w-0 p-4 overflow-y-auto flex flex-col gap-3">
            {creating ? (
              <form onSubmit={handleCreateSubmit} className="space-y-3">
                <div className="font-display font-bold text-sm text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-amber-500" />
                  Criar Novo Snippet Personalizado
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div className="sm:col-span-2">
                    <label className="block text-slate-600 dark:text-slate-400 mb-1">Título</label>
                    <input
                      type="text"
                      required
                      value={newTitle}
                      onChange={(e) => setNewTitle(e.target.value)}
                      placeholder="Ex: Consulta de Vendas por Período"
                      className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 dark:text-slate-400 mb-1">Atalho (trigger)</label>
                    <input
                      type="text"
                      value={newTrigger}
                      onChange={(e) => setNewTrigger(e.target.value)}
                      placeholder="Ex: vendas"
                      className="w-full px-2.5 py-1.5 font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-slate-600 dark:text-slate-400 mb-1">Descrição</label>
                  <input
                    type="text"
                    value={newDescription}
                    onChange={(e) => setNewDescription(e.target.value)}
                    placeholder="Breve resumo do uso deste template"
                    className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 dark:text-slate-400 mb-1">
                    Corpo SQL (use <code className="font-mono">{'{{parametro}}'}</code> para campos preenchíveis)
                  </label>
                  <textarea
                    required
                    rows={8}
                    value={newBody}
                    onChange={(e) => setNewBody(e.target.value)}
                    placeholder={`SELECT FIRST 50 *\nFROM {{tabela}}\nWHERE DATA_EMISSAO BETWEEN '{{inicio}}' AND '{{fim}}';`}
                    className="w-full p-2.5 font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded resize-y"
                  />
                </div>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setCreating(false)}
                    className="px-3 py-1.5 border border-slate-200 dark:border-slate-700 rounded"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-1.5 font-semibold rounded ibf-accent-btn"
                  >
                    Salvar Snippet
                  </button>
                </div>
              </form>
            ) : selected ? (
              <>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="font-display font-bold text-sm text-slate-900 dark:text-slate-100">
                      {selected.title}
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Atalho: <code className="font-mono font-semibold">/{selected.trigger}</code> · {selected.description}
                    </p>
                  </div>
                  {!selected.builtIn && (
                    <button
                      type="button"
                      onClick={() => handleDeleteCustom(selected.id)}
                      aria-label={`Excluir snippet ${selected.title}`}
                      className="p-1.5 text-slate-400 hover:text-red-600 rounded"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>

                {/* Inline Parameter Placeholders */}
                {placeholders.length > 0 && (
                  <div className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-2">
                    <div className="font-semibold text-[11px] text-slate-700 dark:text-slate-300">
                      Parâmetros do Template ({placeholders.length})
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {placeholders.map((key) => (
                        <label key={key} className="block space-y-1">
                          <span className="font-mono text-[11px] text-slate-500">{`{{${key}}}`}</span>
                          <input
                            type="text"
                            value={paramValues[key] || ''}
                            onChange={(e) =>
                              setParamValues((prev) => ({ ...prev, [key]: e.target.value }))
                            }
                            placeholder={`Valor para ${key}...`}
                            aria-label={`Parâmetro ${key}`}
                            className="w-full px-2 py-1 font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded"
                          />
                        </label>
                      ))}
                    </div>
                  </div>
                )}

                {/* Rendered SQL Preview */}
                <div className="flex-1 min-h-[160px] flex flex-col">
                  <div className="text-[11px] font-semibold text-slate-500 mb-1">
                    Pré-visualização SQL
                  </div>
                  <pre
                    data-testid="snippet-preview-sql"
                    className="flex-1 p-3 font-mono text-xs bg-slate-950 text-slate-100 rounded-md border border-slate-800 overflow-auto whitespace-pre-wrap"
                  >
                    {renderedSql}
                  </pre>
                </div>

                {/* Actions */}
                <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(renderedSql).catch(() => {});
                    }}
                    className="px-3 py-1.5 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1.5"
                  >
                    <Copy className="w-3.5 h-3.5" /> Copiar
                  </button>
                  {onOpenInNewTab && (
                    <button
                      type="button"
                      onClick={() => {
                        onOpenInNewTab(renderedSql);
                        onClose();
                      }}
                      className="px-3 py-1.5 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1.5"
                    >
                      <Terminal className="w-3.5 h-3.5" /> Abrir em Nova Aba
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      onInsertSql(renderedSql);
                      onClose();
                    }}
                    className="px-4 py-1.5 font-semibold rounded ibf-accent-btn flex items-center gap-1.5"
                  >
                    <Code2 className="w-3.5 h-3.5" /> Inserir no Editor
                  </button>
                </div>
              </>
            ) : (
              <div className="flex-1 flex items-center justify-center text-slate-400">
                Selecione um snippet à esquerda ou crie um novo template.
              </div>
            )}
          </div>
        </div>
      </div>
    </AccessibleDialog>
  );
};
