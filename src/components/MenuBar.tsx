import React, { useEffect, useRef, useState } from 'react';
import {
  Terminal,
  FileCode2,
  GitCompare,
  Network,
  Download,
  HardDrive,
  Activity,
  ShieldCheck,
  Search,
  Blocks,
  Moon,
  Sun,
  Plus,
  LayoutGrid,
  Database,
  Wrench,
  Laptop,
} from 'lucide-react';

export type IdeToolAction =
  | 'new-sql'
  | 'script-executive'
  | 'query-builder'
  | 'er-designer'
  | 'extract-metadata'
  | 'db-comparer'
  | 'data-comparer'
  | 'ibeblock'
  | 'backup-restore'
  | 'db-statistics'
  | 'validation-sweep'
  | 'grant-manager'
  | 'data-pump'
  | 'trace-monitor'
  | 'search-metadata'
  | 'register-db'
  | 'create-table'
  | 'desktop-export';

interface MenuBarProps {
  darkMode: boolean;
  onToggleTheme: () => void;
  onAction: (action: IdeToolAction) => void;
  activeDbAlias: string;
}

interface MenuGroup {
  id: string;
  label: string;
  items: { label: string; shortcut?: string; action: IdeToolAction; dividerBefore?: boolean }[];
}

const MENUS: MenuGroup[] = [
  {
    id: 'banco',
    label: 'Banco de Dados',
    items: [
      { label: 'Registrar / Criar Banco (.FDB)...', shortcut: 'Ctrl+N', action: 'register-db' },
      { label: 'Nova Tabela...', action: 'create-table' },
      { label: 'Extrair Metadados (DDL Completo)', shortcut: 'Ctrl+Shift+M', action: 'extract-metadata', dividerBefore: true },
      { label: 'Comparar Bancos de Dados', action: 'db-comparer' },
      { label: 'Comparar Dados de Tabelas', action: 'data-comparer' },
    ],
  },
  {
    id: 'ferramentas',
    label: 'Ferramentas',
    items: [
      { label: 'Editor SQL', shortcut: 'F12', action: 'new-sql' },
      { label: 'Construtor Visual de Consultas', action: 'query-builder' },
      { label: 'Executor de Scripts (Script Executive)', shortcut: 'Ctrl+F12', action: 'script-executive' },
      { label: 'Automação IBEBlock', action: 'ibeblock' },
      { label: 'Designer de Banco (Diagrama ER)', action: 'er-designer', dividerBefore: true },
      { label: 'Pesquisar nos Metadados', shortcut: 'Ctrl+Shift+F', action: 'search-metadata' },
      { label: 'Importar / Exportar & Data Pump', action: 'data-pump', dividerBefore: true },
    ],
  },
  {
    id: 'servicos',
    label: 'Serviços',
    items: [
      { label: 'Backup & Restore (gbak)', action: 'backup-restore' },
      { label: 'Estatísticas do Banco (gstat)', action: 'db-statistics' },
      { label: 'Validação, Sweep & Índices (gfix)', action: 'validation-sweep' },
      { label: 'Gerenciador de Usuários & Permissões (Grants)', action: 'grant-manager', dividerBefore: true },
      { label: 'Monitor SQL & Auditoria (MON$ / Trace)', action: 'trace-monitor' },
    ],
  },
  {
    id: 'desktop',
    label: 'Projeto Desktop',
    items: [
      { label: 'Empacotamento Desktop (Electron) & Arquitetura', action: 'desktop-export' },
    ],
  },
];

export const MenuBar: React.FC<MenuBarProps> = ({
  darkMode,
  onToggleTheme,
  onAction,
  activeDbAlias,
}) => {
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const toolbarButtons: { id: IdeToolAction; label: string; icon: React.ReactNode }[] = [
    { id: 'new-sql', label: 'Editor SQL', icon: <Terminal className="w-3.5 h-3.5" /> },
    { id: 'query-builder', label: 'Query Builder', icon: <LayoutGrid className="w-3.5 h-3.5" /> },
    { id: 'script-executive', label: 'Scripts', icon: <FileCode2 className="w-3.5 h-3.5" /> },
    { id: 'er-designer', label: 'Diagrama ER', icon: <Network className="w-3.5 h-3.5" /> },
    { id: 'db-comparer', label: 'Comparar', icon: <GitCompare className="w-3.5 h-3.5" /> },
    { id: 'extract-metadata', label: 'Extrair DDL', icon: <Download className="w-3.5 h-3.5" /> },
    { id: 'ibeblock', label: 'IBEBlock', icon: <Blocks className="w-3.5 h-3.5" /> },
    { id: 'backup-restore', label: 'Backup / gbak', icon: <HardDrive className="w-3.5 h-3.5" /> },
    { id: 'grant-manager', label: 'Grants', icon: <ShieldCheck className="w-3.5 h-3.5" /> },
    { id: 'trace-monitor', label: 'Monitor SQL', icon: <Activity className="w-3.5 h-3.5" /> },
    { id: 'search-metadata', label: 'Pesquisar', icon: <Search className="w-3.5 h-3.5" /> },
  ];

  return (
    <div ref={menuRef} className="shrink-0 select-none">
      {/* Row 1: Top Menu Bar (3-zone Desktop Contract) */}
      <header className="h-10 px-4 flex items-center justify-between gap-8 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
        {/* Zone 1: Brand wordmark */}
        <div className="flex items-center gap-2 whitespace-nowrap shrink-0">
          <Database className="w-4 h-4 text-blue-700 dark:text-blue-400" aria-hidden="true" />
          <span className="font-display font-bold text-sm tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0">
            IBForge Studio
          </span>
        </div>

        {/* Zone 2: Desktop Menus */}
        <nav aria-label="Menu principal" className="flex items-center gap-1">
          {MENUS.map((menu) => (
            <div key={menu.id} className="relative">
              <button
                type="button"
                aria-expanded={openMenu === menu.id}
                onClick={() => setOpenMenu(openMenu === menu.id ? null : menu.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                  openMenu === menu.id
                    ? 'bg-slate-200 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800/70'
                }`}
              >
                {menu.label}
              </button>
              {openMenu === menu.id && (
                <div
                  role="menu"
                  className="absolute left-0 top-full mt-1 w-72 py-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md shadow-lg z-50"
                >
                  {menu.items.map((item) => (
                    <React.Fragment key={item.label}>
                      {item.dividerBefore && (
                        <div className="my-1 border-t border-slate-200 dark:border-slate-800" />
                      )}
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setOpenMenu(null);
                          onAction(item.action);
                        }}
                        className="w-full px-3 py-1.5 text-left text-xs text-slate-800 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-blue-950/60 hover:text-blue-800 dark:hover:text-blue-200 flex items-center justify-between gap-4 transition-colors"
                      >
                        <span className="truncate">{item.label}</span>
                        {item.shortcut && (
                          <span className="font-mono text-[11px] text-slate-400 shrink-0">
                            {item.shortcut}
                          </span>
                        )}
                      </button>
                    </React.Fragment>
                  ))}
                </div>
              )}
            </div>
          ))}
        </nav>

        {/* Zone 3: Primary Action */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onAction('new-sql')}
            className="px-3 py-1 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 rounded transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            Nova Consulta SQL
          </button>
        </div>
      </header>

      {/* Row 2: Workspace Tool Strip */}
      <div className="h-10 px-3 flex items-center justify-between gap-2 bg-white dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 overflow-x-auto">
        <div className="flex items-center gap-0.5">
          {toolbarButtons.map((btn) => (
            <button
              key={btn.id}
              type="button"
              onClick={() => onAction(btn.id)}
              className="px-2.5 py-1.5 rounded text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-900 hover:text-slate-950 dark:hover:text-white flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
            >
              <span className="text-slate-500 dark:text-slate-400" aria-hidden="true">
                {btn.icon}
              </span>
              <span>{btn.label}</span>
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 shrink-0 pl-2 border-l border-slate-200 dark:border-slate-800">
          <span className="hidden xl:inline text-xs font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
            {activeDbAlias}
          </span>
          <button
            type="button"
            onClick={() => onAction('db-statistics')}
            aria-label="Estatísticas e Validação Firebird"
            title="Estatísticas (gstat) & Validação (gfix)"
            className="p-1.5 rounded text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-900 transition-colors"
          >
            <Wrench className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onAction('desktop-export')}
            aria-label="Projeto Desktop Electron"
            title="Projeto Desktop Electron"
            className="p-1.5 rounded text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-900 transition-colors"
          >
            <Laptop className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={darkMode ? 'Alternar para tema claro' : 'Alternar para tema escuro'}
            title={darkMode ? 'Tema Claro' : 'Tema Escuro'}
            className="p-1.5 rounded text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-900 transition-colors"
          >
            {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>
    </div>
  );
};
