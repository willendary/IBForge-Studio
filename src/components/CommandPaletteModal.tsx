import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  Table2,
  Eye,
  Cpu,
  Zap,
  Hash,
  Layers,
  AlertTriangle,
  Code2,
  Database,
  Terminal,
  Sparkles,
  Sun,
  Moon,
  Download,
  GitCompare,
  Network,
  FileCode2,
  Plus,
  RefreshCw,
  Settings,
  HeartPulse,
  Maximize2,
} from 'lucide-react';
import { FirebirdDatabase } from '../engine/types';
import { ObjectCategory } from './DatabaseExplorer';
import { IdeToolAction } from './MenuBar';
import { quoteSqlIdentifier } from '../engine/databaseProfile';
import { AccessibleDialog } from './AccessibleDialog';

interface CommandPaletteModalProps {
  databases: FirebirdDatabase[];
  activeDb: FirebirdDatabase;
  darkMode: boolean;
  onClose: () => void;
  onSelectDb: (dbId: string) => void;
  onToggleConnect: (dbId: string) => void;
  onOpenObject: (dbId: string, category: ObjectCategory, objectName: string) => void;
  onRunQuickSql: (dbId: string, sql: string, autoRun?: boolean) => void;
  onAction: (action: IdeToolAction) => void;
  onToggleTheme: () => void;
}

interface PaletteEntry {
  id: string;
  group: 'Ações' | 'Conexões' | 'Objetos';
  label: string;
  detail: string;
  badge?: string;
  searchKey: string;
  icon: React.ReactNode;
  run: (shiftKey?: boolean) => void;
}

export const CommandPaletteModal: React.FC<CommandPaletteModalProps> = ({
  databases,
  activeDb,
  darkMode,
  onClose,
  onSelectDb,
  onToggleConnect,
  onOpenObject,
  onRunQuickSql,
  onAction,
  onToggleTheme,
}) => {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const allEntries = useMemo<PaletteEntry[]>(() => {
    const items: PaletteEntry[] = [
      {
        id: 'cmd-new-sql',
        group: 'Ações',
        label: 'Nova Consulta SQL',
        detail: `Abrir editor SQL em ${activeDb.alias}`,
        badge: 'F12',
        searchKey: 'nova consulta sql editor query f12',
        icon: <Terminal className="w-4 h-4 text-blue-600 dark:text-blue-400" />,
        run: () => onAction('new-sql'),
      },
      {
        id: 'cmd-register-db',
        group: 'Ações',
        label: 'Registrar / Criar Banco (.FDB / .GDB)...',
        detail: 'Adicionar nova conexão Firebird',
        badge: 'Ctrl+N',
        searchKey: 'registrar criar novo banco conexao fdb gdb',
        icon: <Plus className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />,
        run: () => onAction('register-db'),
      },
      {
        id: 'cmd-script-exec',
        group: 'Ações',
        label: 'Executor de Scripts (Script Executive)',
        detail: 'Rodar scripts DDL/DML com SET TERM',
        badge: 'Ctrl+F12',
        searchKey: 'executor scripts ddl set term',
        icon: <FileCode2 className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />,
        run: () => onAction('script-executive'),
      },
      {
        id: 'cmd-extract-ddl',
        group: 'Ações',
        label: 'Extrair Metadados (DDL Completo)',
        detail: `Exportar estrutura DDL de ${activeDb.alias}`,
        badge: 'Ctrl+Shift+M',
        searchKey: 'extrair metadados ddl export',
        icon: <Download className="w-4 h-4 text-slate-600 dark:text-slate-300" />,
        run: () => onAction('extract-metadata'),
      },
      {
        id: 'cmd-search-meta',
        group: 'Ações',
        label: 'Pesquisar nos Metadados',
        detail: 'Buscar texto dentro de tabelas, colunas, procedures e triggers',
        badge: 'Ctrl+Shift+F',
        searchKey: 'pesquisar buscar metadados psql',
        icon: <Search className="w-4 h-4 text-slate-600 dark:text-slate-300" />,
        run: () => onAction('search-metadata'),
      },
      {
        id: 'cmd-er-designer',
        group: 'Ações',
        label: 'Diagrama ER (Designer de Banco)',
        detail: 'Visualizar relacionamentos entre tabelas',
        searchKey: 'diagrama er designer relacionamentos',
        icon: <Network className="w-4 h-4 text-sky-600 dark:text-sky-400" />,
        run: () => onAction('er-designer'),
      },
      {
        id: 'cmd-comparer',
        group: 'Ações',
        label: 'Comparar Bancos de Dados',
        detail: 'Comparar schemas ou dados entre conexões',
        searchKey: 'comparar bancos schema diff',
        icon: <GitCompare className="w-4 h-4 text-amber-600 dark:text-amber-400" />,
        run: () => onAction('db-comparer'),
      },
      {
        id: 'cmd-theme',
        group: 'Ações',
        label: darkMode ? 'Mudar para Tema Claro' : 'Mudar para Tema Escuro',
        detail: 'Alternar aparência da IDE',
        searchKey: 'tema claro escuro dark light theme',
        icon: darkMode ? (
          <Sun className="w-4 h-4 text-amber-500" />
        ) : (
          <Moon className="w-4 h-4 text-slate-600" />
        ),
        run: () => onToggleTheme(),
      },
      {
        id: 'cmd-whats-new',
        group: 'Ações',
        label: 'O que há de novo',
        detail: 'Ver novidades e histórico de versões',
        searchKey: 'novidades changelog versao o que ha de novo',
        icon: <Sparkles className="w-4 h-4 text-orange-500" />,
        run: () => onAction('whats-new'),
      },
      {
        id: 'cmd-snippets',
        group: 'Ações',
        label: 'Snippets & Templates SQL',
        detail: 'Inserir ou criar templates SQL parametrizados com {{variaveis}}',
        searchKey: 'snippets templates sql blocos atalho placeholder',
        icon: <Code2 className="w-4 h-4 text-violet-600 dark:text-violet-400" />,
        run: () => onAction('snippets-manager'),
      },
      {
        id: 'cmd-dba-health',
        group: 'Ações',
        label: 'Saúde & Diagnóstico Firebird',
        detail: 'Score OIT/OAT, Sweep, latência ao vivo e queries lentas',
        searchKey: 'saude diagnostico health sweep oit oat latencia dba',
        icon: <HeartPulse className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />,
        run: () => onAction('dba-health'),
      },
      {
        id: 'cmd-zen-mode',
        group: 'Ações',
        label: 'Alternar Modo Zen (Foco Total)',
        detail: 'Oculta menus, barra lateral e rodapé para tela limpa de trabalho',
        badge: 'Ctrl+Shift+Z',
        searchKey: 'modo zen foco tela cheia fullscreen ocultar barra',
        icon: <Maximize2 className="w-4 h-4 text-sky-600 dark:text-sky-400" />,
        run: () => onAction('toggle-zen-mode'),
      },
      {
        id: 'cmd-system-preferences',
        group: 'Ações',
        label: 'Preferências, Temas e Efeitos Visuais',
        detail: 'Personalizar pacote de destaque, efeitos visuais e inicialização',
        searchKey: 'preferencias configuracoes inicializacao tema accent efeitos visuais startup',
        icon: <Settings className="w-4 h-4 text-blue-600 dark:text-blue-400" />,
        run: () => onAction('system-preferences'),
      },
      {
        id: 'cmd-check-updates',
        group: 'Ações',
        label: 'Verificar Atualizações Automáticas',
        detail: 'Checar novas releases no GitHub',
        searchKey: 'atualizar updates versao github',
        icon: <RefreshCw className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />,
        run: () => onAction('check-updates'),
      },
    ];

    // Databases
    databases.forEach((db) => {
      items.push({
        id: `db-${db.id}`,
        group: 'Conexões',
        label: db.alias,
        detail: `${db.server}:${db.port} · ${db.filePath}`,
        badge: db.connected ? 'Conectado' : 'Conectar',
        searchKey: `banco conexao ${db.alias} ${db.server} ${db.filePath}`.toLowerCase(),
        icon: (
          <Database
            className={`w-4 h-4 ${
              db.connected ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'
            }`}
          />
        ),
        run: () => {
          onSelectDb(db.id);
          if (!db.connected) onToggleConnect(db.id);
        },
      });
    });

    // Objects of active connected database
    if (activeDb.connected) {
      activeDb.tables.forEach((t) => {
        items.push({
          id: `obj-tbl-${t.name}`,
          group: 'Objetos',
          label: t.name,
          detail: `Tabela · ${t.columns.length} colunas (Shift+Enter: SELECT FIRST 100)`,
          badge: 'TABLE',
          searchKey: `tabela table ${t.name}`.toLowerCase(),
          icon: <Table2 className="w-4 h-4 text-blue-600 dark:text-blue-400" />,
          run: (shiftKey) => {
            if (shiftKey) {
              onRunQuickSql(activeDb.id, `SELECT FIRST 100 * FROM ${quoteSqlIdentifier(t.name)};`, true);
            } else {
              onOpenObject(activeDb.id, 'TABLE', t.name);
            }
          },
        });
      });

      activeDb.views.forEach((v) => {
        items.push({
          id: `obj-view-${v.name}`,
          group: 'Objetos',
          label: v.name,
          detail: 'View (Shift+Enter: SELECT FIRST 100)',
          badge: 'VIEW',
          searchKey: `view visao ${v.name}`.toLowerCase(),
          icon: <Eye className="w-4 h-4 text-sky-600 dark:text-sky-400" />,
          run: (shiftKey) => {
            if (shiftKey) {
              onRunQuickSql(activeDb.id, `SELECT FIRST 100 * FROM ${quoteSqlIdentifier(v.name)};`, true);
            } else {
              onOpenObject(activeDb.id, 'VIEW', v.name);
            }
          },
        });
      });

      activeDb.procedures.forEach((p) => {
        items.push({
          id: `obj-proc-${p.name}`,
          group: 'Objetos',
          label: p.name,
          detail: 'Stored Procedure',
          badge: 'PROC',
          searchKey: `procedure sp ${p.name}`.toLowerCase(),
          icon: <Cpu className="w-4 h-4 text-purple-600 dark:text-purple-400" />,
          run: () => onOpenObject(activeDb.id, 'PROCEDURE', p.name),
        });
      });

      activeDb.triggers.forEach((tr) => {
        items.push({
          id: `obj-trg-${tr.name}`,
          group: 'Objetos',
          label: tr.name,
          detail: `Trigger em ${tr.tableName} (${tr.active ? 'Ativa' : 'Inativa'})`,
          badge: 'TRIGGER',
          searchKey: `trigger ${tr.name} ${tr.tableName}`.toLowerCase(),
          icon: <Zap className="w-4 h-4 text-amber-600 dark:text-amber-400" />,
          run: () => onOpenObject(activeDb.id, 'TRIGGER', tr.name),
        });
      });

      activeDb.generators.forEach((g) => {
        items.push({
          id: `obj-gen-${g.name}`,
          group: 'Objetos',
          label: g.name,
          detail: 'Generator / Sequence',
          badge: 'GEN',
          searchKey: `generator sequence ${g.name}`.toLowerCase(),
          icon: <Hash className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />,
          run: () => onOpenObject(activeDb.id, 'GENERATOR', g.name),
        });
      });

      activeDb.domains.forEach((d) => {
        items.push({
          id: `obj-dom-${d.name}`,
          group: 'Objetos',
          label: d.name,
          detail: `Domínio (${d.dataType})`,
          badge: 'DOMAIN',
          searchKey: `domain dominio ${d.name} ${d.dataType}`.toLowerCase(),
          icon: <Layers className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />,
          run: () => onOpenObject(activeDb.id, 'DOMAIN', d.name),
        });
      });

      activeDb.exceptions.forEach((e) => {
        items.push({
          id: `obj-exc-${e.name}`,
          group: 'Objetos',
          label: e.name,
          detail: e.message || 'Exception',
          badge: 'EXC',
          searchKey: `exception ${e.name}`.toLowerCase(),
          icon: <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400" />,
          run: () => onOpenObject(activeDb.id, 'EXCEPTION', e.name),
        });
      });

      activeDb.functions.forEach((f) => {
        items.push({
          id: `obj-fn-${f.name}`,
          group: 'Objetos',
          label: f.name,
          detail: `Função / UDF (${f.returnType})`,
          badge: 'FUNC',
          searchKey: `function udf funcao ${f.name}`.toLowerCase(),
          icon: <Code2 className="w-4 h-4 text-teal-600 dark:text-teal-400" />,
          run: () => onOpenObject(activeDb.id, 'FUNCTION', f.name),
        });
      });
    }

    return items;
  }, [databases, activeDb, darkMode, onAction, onOpenObject, onRunQuickSql, onSelectDb, onToggleConnect, onToggleTheme]);

  const filtered = useMemo(() => {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (terms.length === 0) {
      return allEntries.slice(0, 35);
    }

    const scored: { entry: PaletteEntry; score: number }[] = [];
    for (const entry of allEntries) {
      const labelLower = entry.label.toLowerCase();
      let matched = true;
      let score = 0;

      for (const term of terms) {
        if (labelLower === term) {
          score += 100;
        } else if (labelLower.startsWith(term)) {
          score += 60;
        } else if (labelLower.includes(term)) {
          score += 30;
        } else if (entry.searchKey.includes(term)) {
          score += 12;
        } else {
          matched = false;
          break;
        }
      }

      if (matched) {
        // Slightly prioritize Tables/Actions when scores tie
        if (entry.badge === 'TABLE') score += 5;
        scored.push({ entry, score });
      }
    }

    scored.sort((a, b) => b.score - a.score || a.entry.label.localeCompare(b.entry.label));
    return scored.slice(0, 40).map((s) => s.entry);
  }, [allEntries, query]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const activeEl = listRef.current?.querySelector(`[data-idx="${selectedIndex}"]`);
    if (activeEl) {
      activeEl.scrollIntoView({ block: 'nearest' });
    }
  }, [selectedIndex]);

  const executeEntry = (entry: PaletteEntry | undefined, shiftKey = false) => {
    if (!entry) return;
    onClose();
    entry.run(shiftKey);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((prev) => (filtered.length > 0 ? (prev + 1) % filtered.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((prev) =>
        filtered.length > 0 ? (prev - 1 + filtered.length) % filtered.length : 0
      );
    } else if (e.key === 'Enter') {
      e.preventDefault();
      executeEntry(filtered[selectedIndex], e.shiftKey);
    }
  };

  return (
    <AccessibleDialog
      ariaLabel="Paleta de Comandos"
      onClose={onClose}
      closeOnBackdropClick
      overlayClassName="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-[2px] flex items-start justify-center pt-[10vh] px-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
        className="w-full max-w-2xl ibf-glass-panel ibf-modal-enter border border-slate-200/90 dark:border-slate-700/90 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[70vh]"
      >
        {/* Search Input */}
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center gap-3">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Buscar tabelas, procedures, views ou comandos em ${activeDb.alias}...`}
            className="flex-1 bg-transparent text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
          />
          <kbd className="px-1.5 py-0.5 text-[10px] font-mono text-slate-400 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded">
            ESC
          </kbd>
        </div>

        {/* Results */}
        <div ref={listRef} className="overflow-y-auto py-1.5 flex-1">
          {filtered.length === 0 ? (
            <div className="px-4 py-10 text-center text-xs text-slate-400">
              Nenhum objeto ou comando encontrado para <span className="font-mono">"{query}"</span>.
            </div>
          ) : (
            filtered.map((entry, idx) => {
              const isSelected = idx === selectedIndex;
              return (
                <button
                  key={entry.id}
                  data-idx={idx}
                  type="button"
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={(e) => executeEntry(entry, e.shiftKey)}
                  className={`w-full px-4 py-2 text-left flex items-center justify-between gap-3 transition-colors ${
                    isSelected
                      ? 'bg-blue-50 dark:bg-blue-950/70 text-blue-950 dark:text-blue-100'
                      : 'text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="shrink-0">{entry.icon}</span>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold font-mono truncate">{entry.label}</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {entry.detail}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {entry.badge && (
                      <span className="px-1.5 py-0.5 text-[10px] font-mono rounded bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700">
                        {entry.badge}
                      </span>
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Footer hints */}
        <div className="px-4 py-2 bg-slate-50 dark:bg-slate-950 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-500">
          <div className="flex items-center gap-3">
            <span><kbd className="font-mono">↑↓</kbd> navegar</span>
            <span><kbd className="font-mono">Enter</kbd> abrir</span>
            <span><kbd className="font-mono">Shift+Enter</kbd> SELECT FIRST 100</span>
          </div>
          <span className="font-mono">{filtered.length} resultados</span>
        </div>
      </div>
    </AccessibleDialog>
  );
};
