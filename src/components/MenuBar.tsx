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
  Sparkles,
  RefreshCw,
  BookOpen,
  Loader2,
  RotateCw,
  Settings,
  Maximize2,
  Code2,
  HeartPulse,
} from 'lucide-react';
import { DbEnvironment } from '../engine/types';
import { UpdateDownloadState } from '../engine/autoUpdater';
import { IBForgeLogo } from './IBForgeLogo';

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
  | 'desktop-export'
  | 'dba-health'
  | 'dba-transactions'
  | 'dba-index-advisor'
  | 'dba-fragmentation'
  | 'dba-plan-compare'
  | 'dba-firebird-log'
  | 'dba-nbackup'
  | 'dba-profile'
  | 'eng-test-data'
  | 'eng-global-data'
  | 'eng-version-history'
  | 'eng-refactor'
  | 'eng-docs-git'
  | 'eng-scheduler'
  | 'check-updates'
  | 'whats-new'
  | 'privacy-telemetry'
  | 'command-palette'
  | 'open-sql-file'
  | 'save-sql-file'
  | 'save-sql-file-as'
  | 'export-connections'
  | 'import-connections'
  | 'import-ibexpert'
  | 'system-preferences'
  | 'snippets-manager'
  | 'toggle-zen-mode'
  | 'logs-diagnostics'
  | 'keybindings-config'
  | 'ai-assistant-config'
  | 'toggle-ai-panel';

interface MenuBarProps {
  darkMode: boolean;
  onToggleTheme: () => void;
  onAction: (action: IdeToolAction) => void;
  activeDbAlias: string;
  activeEnvironment?: DbEnvironment;
  currentVersion: string;
  availableUpdateVersion?: string;
  updateDownloadState?: UpdateDownloadState;
  showEnvironmentGlow?: boolean;
  zenMode?: boolean;
  aiPanelOpen?: boolean;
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
      { label: 'Perfil de Ambiente, fbclient.dll & SSH...', action: 'dba-profile' },
      { label: 'Exportar Conexões e Pastas (JSON)...', action: 'export-connections', dividerBefore: true },
      { label: 'Importar Conexões e Pastas (JSON)...', action: 'import-connections' },
      { label: 'Importar Bancos Cadastrados no IBExpert...', action: 'import-ibexpert' },
      { label: 'Extrair Metadados (DDL Completo)', shortcut: 'Ctrl+Shift+M', action: 'extract-metadata', dividerBefore: true },
      { label: 'Documentação Técnica & Git por Objeto', action: 'eng-docs-git' },
      { label: 'Histórico de Versões DDL & Diff', action: 'eng-version-history' },
      { label: 'Refatoração Segura de Colunas', action: 'eng-refactor' },
      { label: 'Comparar Bancos de Dados', action: 'db-comparer', dividerBefore: true },
      { label: 'Comparar Dados de Tabelas', action: 'data-comparer' },
    ],
  },
  {
    id: 'ferramentas',
    label: 'Ferramentas',
    items: [
      { label: 'Editor SQL', shortcut: 'F12', action: 'new-sql' },
      { label: 'Abrir arquivo .SQL...', shortcut: 'Ctrl+O', action: 'open-sql-file' },
      { label: 'Salvar arquivo .SQL', shortcut: 'Ctrl+S', action: 'save-sql-file' },
      { label: 'Salvar .SQL como...', shortcut: 'Ctrl+Shift+S', action: 'save-sql-file-as' },
      { label: 'Construtor Visual de Consultas', action: 'query-builder', dividerBefore: true },
      { label: 'Snippets & Templates SQL...', action: 'snippets-manager' },
      { label: 'Executor de Scripts (Script Executive)', shortcut: 'Ctrl+F12', action: 'script-executive' },
      { label: 'Automação IBEBlock', action: 'ibeblock' },
      { label: 'Designer de Banco (Diagrama ER)', action: 'er-designer', dividerBefore: true },
      { label: 'Pesquisar nos Metadados', shortcut: 'Ctrl+Shift+F', action: 'search-metadata' },
      { label: 'Pesquisa Global nos Dados', action: 'eng-global-data' },
      { label: 'Gerador de Massa de Dados (Test Data)', action: 'eng-test-data', dividerBefore: true },
      { label: 'Importar / Exportar & Data Pump', action: 'data-pump' },
      { label: 'Agendador de Rotinas & Scripts', action: 'eng-scheduler' },
    ],
  },
  {
    id: 'servicos',
    label: 'Serviços DBA',
    items: [
      { label: 'Saúde & Diagnóstico Firebird', action: 'dba-health' },
      { label: 'Monitor Gráfico de Transações (OIT/OAT) & MON$', action: 'dba-transactions' },
      { label: 'Consultor Automático de Índices', action: 'dba-index-advisor' },
      { label: 'Mapa de Fragmentação (gstat -d -r)', action: 'dba-fragmentation' },
      { label: 'Comparador de Planos de Execução (A vs B)', action: 'dba-plan-compare' },
      { label: 'Analisador de firebird.log', action: 'dba-firebird-log' },
      { label: 'Backup & Restore (gbak)', action: 'backup-restore', dividerBefore: true },
      { label: 'nbackup Incremental & Replicação (FB 4/5)', action: 'dba-nbackup' },
      { label: 'Estatísticas do Banco (gstat)', action: 'db-statistics' },
      { label: 'Validação, Sweep & Índices (gfix)', action: 'validation-sweep' },
      { label: 'Gerenciador de Usuários & Grants', action: 'grant-manager', dividerBefore: true },
      { label: 'Monitor SQL & Auditoria (Trace)', action: 'trace-monitor' },
    ],
  },
  {
    id: 'desktop',
    label: 'Sistema',
    items: [
      { label: 'Preferências, Temas e Efeitos Visuais...', action: 'system-preferences' },
      { label: 'Atalhos de Teclado Customizáveis...', action: 'keybindings-config' },
      { label: 'Painel Assistente IA (Chat DBA)', shortcut: 'Ctrl+Shift+I', action: 'toggle-ai-panel' },
      { label: 'Configurações do Assistente IA (OpenCode)...', action: 'ai-assistant-config' },
      { label: 'Alternar Modo Zen (Foco Total)', shortcut: 'Ctrl+Shift+Z', action: 'toggle-zen-mode' },
      { label: 'Logs & Pacote de Diagnóstico...', action: 'logs-diagnostics', dividerBefore: true },
      { label: 'O que há de novo...', action: 'whats-new', dividerBefore: true },
      { label: 'Verificar Atualizações Automáticas...', action: 'check-updates' },
      { label: 'Privacidade & Telemetria...', action: 'privacy-telemetry', dividerBefore: true },
      { label: 'Empacotamento Desktop (.EXE Electron)', action: 'desktop-export', dividerBefore: true },
    ],
  },
];

export const MenuBar: React.FC<MenuBarProps> = ({
  darkMode,
  onToggleTheme,
  onAction,
  activeDbAlias,
  activeEnvironment = 'DESENVOLVIMENTO',
  currentVersion,
  availableUpdateVersion,
  updateDownloadState,
  showEnvironmentGlow = true,
  zenMode = false,
  aiPanelOpen = false,
}) => {
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const openMenuRef = useRef<string | null>(null);
  openMenuRef.current = openMenu;
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const dropdownRef = useRef<HTMLDivElement | null>(null);
  const focusRafRef = useRef<number | null>(null);
  const isDesktopApp = typeof window !== 'undefined' && Boolean(window.ibforgeDesktop);

  const cancelPendingFocus = () => {
    if (focusRafRef.current !== null) {
      window.cancelAnimationFrame(focusRafRef.current);
      focusRafRef.current = null;
    }
  };

  const closeMenuAndRestoreFocus = (menuId?: string | null) => {
    const targetId = menuId ?? openMenuRef.current;
    cancelPendingFocus();
    openMenuRef.current = null;
    setOpenMenu(null);
    if (targetId) {
      triggerRefs.current[targetId]?.focus();
    }
  };

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        cancelPendingFocus();
        openMenuRef.current = null;
        setOpenMenu(null);
      }
    };
    const onDocKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && openMenuRef.current) {
        e.preventDefault();
        closeMenuAndRestoreFocus(openMenuRef.current);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onDocKey);
    return () => {
      cancelPendingFocus();
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onDocKey);
    };
  }, []);

  const focusMenuItem = (index: number, immediate = false) => {
    cancelPendingFocus();
    const applyFocus = () => {
      const items = dropdownRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]');
      if (!items || items.length === 0) return false;
      const safeIdx = ((index % items.length) + items.length) % items.length;
      items[safeIdx]?.focus();
      return true;
    };
    if (immediate && applyFocus()) return;
    focusRafRef.current = window.requestAnimationFrame(() => {
      focusRafRef.current = null;
      applyFocus();
    });
  };

  const handleTriggerKeyDown = (menuIndex: number, menuId: string, e: React.KeyboardEvent) => {
    if (e.key === 'Escape' && openMenuRef.current) {
      e.preventDefault();
      e.stopPropagation();
      closeMenuAndRestoreFocus(menuId);
      return;
    }
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      const next = MENUS[(menuIndex + 1) % MENUS.length];
      if (openMenuRef.current) {
        openMenuRef.current = next.id;
        setOpenMenu(next.id);
        focusMenuItem(0);
      } else {
        triggerRefs.current[next.id]?.focus();
      }
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      const prev = MENUS[(menuIndex - 1 + MENUS.length) % MENUS.length];
      if (openMenuRef.current) {
        openMenuRef.current = prev.id;
        setOpenMenu(prev.id);
        focusMenuItem(0);
      } else {
        triggerRefs.current[prev.id]?.focus();
      }
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      openMenuRef.current = menuId;
      setOpenMenu(menuId);
      focusMenuItem(0);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      openMenuRef.current = menuId;
      setOpenMenu(menuId);
      focusMenuItem(-1);
    }
  };

  const handleMenuDropdownKeyDown = (menuIndex: number, e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeMenuAndRestoreFocus(MENUS[menuIndex]?.id);
      return;
    }
    const items = Array.from(
      dropdownRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') || []
    );
    const activeIdx = items.findIndex((el) => el === document.activeElement);

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      focusMenuItem(activeIdx + 1, true);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      focusMenuItem(activeIdx <= 0 ? items.length - 1 : activeIdx - 1, true);
    } else if (e.key === 'Home') {
      e.preventDefault();
      focusMenuItem(0, true);
    } else if (e.key === 'End') {
      e.preventDefault();
      focusMenuItem(items.length - 1, true);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      const next = MENUS[(menuIndex + 1) % MENUS.length];
      openMenuRef.current = next.id;
      setOpenMenu(next.id);
      focusMenuItem(0);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      const prev = MENUS[(menuIndex - 1 + MENUS.length) % MENUS.length];
      openMenuRef.current = prev.id;
      setOpenMenu(prev.id);
      focusMenuItem(0);
    }
  };

  const envBarClass = showEnvironmentGlow
    ? activeEnvironment === 'PRODUCAO'
      ? 'ibf-env-bar-prod'
      : activeEnvironment === 'HOMOLOGACAO'
      ? 'ibf-env-bar-hom'
      : 'ibf-env-bar-dev'
    : activeEnvironment === 'PRODUCAO'
    ? 'bg-red-600'
    : activeEnvironment === 'HOMOLOGACAO'
    ? 'bg-amber-500'
    : 'bg-blue-700';

  const toolbarButtons: { id: IdeToolAction; label: string; icon: React.ReactNode }[] = [
    { id: 'new-sql', label: 'Editor SQL', icon: <Terminal className="w-3.5 h-3.5" /> },
    { id: 'query-builder', label: 'Query Builder', icon: <LayoutGrid className="w-3.5 h-3.5" /> },
    { id: 'snippets-manager', label: 'Snippets', icon: <Code2 className="w-3.5 h-3.5" /> },
    { id: 'script-executive', label: 'Scripts', icon: <FileCode2 className="w-3.5 h-3.5" /> },
    { id: 'er-designer', label: 'Diagrama ER', icon: <Network className="w-3.5 h-3.5" /> },
    { id: 'db-comparer', label: 'Comparar', icon: <GitCompare className="w-3.5 h-3.5" /> },
    { id: 'dba-health', label: 'Central DBA', icon: <HeartPulse className="w-3.5 h-3.5" /> },
    { id: 'eng-test-data', label: 'Engenharia', icon: <BookOpen className="w-3.5 h-3.5" /> },
    { id: 'ibeblock', label: 'IBEBlock', icon: <Blocks className="w-3.5 h-3.5" /> },
    { id: 'backup-restore', label: 'Backup', icon: <HardDrive className="w-3.5 h-3.5" /> },
    { id: 'grant-manager', label: 'Grants', icon: <ShieldCheck className="w-3.5 h-3.5" /> },
    { id: 'search-metadata', label: 'Pesquisar', icon: <Search className="w-3.5 h-3.5" /> },
  ];

  return (
    <div ref={menuRef} className="shrink-0 select-none">
      {/* Living environment indicator strip (Production = Red pulse, Staging = Amber flow, Dev = Accent) */}
      <div
        data-testid="environment-glow-bar"
        className={`h-[3px] w-full ${envBarClass}`}
        aria-hidden="true"
      />

      {/* Row 1: Top Menu Bar */}
      <header className="h-10 px-3 flex items-center justify-between gap-2 xl:gap-6 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
        {/* Zone 1: Brand wordmark */}
        <div className="flex items-center gap-2 whitespace-nowrap shrink-0">
          <IBForgeLogo size={26} className="shrink-0 drop-shadow-xs" />
          <span className="font-display font-bold text-sm tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0">
            IB<span className="text-orange-600 dark:text-orange-400">Forge</span> Studio
          </span>
          <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400 hidden sm:inline">v{currentVersion}</span>
        </div>

        {/* Zone 2: Desktop Menus */}
        <nav aria-label="Menu principal" role="menubar" className="flex items-center gap-1">
          {MENUS.map((menu, menuIdx) => (
            <div key={menu.id} className="relative">
              <button
                ref={(el) => {
                  triggerRefs.current[menu.id] = el;
                }}
                type="button"
                role="menuitem"
                aria-haspopup="menu"
                aria-expanded={openMenu === menu.id}
                onClick={() => setOpenMenu(openMenu === menu.id ? null : menu.id)}
                onKeyDown={(e) => handleTriggerKeyDown(menuIdx, menu.id, e)}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                  openMenu === menu.id
                    ? 'bg-slate-200 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800/70'
                }`}
              >
                {menu.label}
              </button>
              {openMenu === menu.id && (
                <div
                  ref={dropdownRef}
                  role="menu"
                  aria-label={menu.label}
                  onKeyDown={(e) => handleMenuDropdownKeyDown(menuIdx, e)}
                  className="absolute left-0 top-full mt-1 w-80 py-1 ibf-glass-panel ibf-modal-enter border border-slate-200/90 dark:border-slate-700/90 rounded-md shadow-lg z-50"
                >
                  {menu.items
                    .filter((item) => !(isDesktopApp && item.action === 'desktop-export'))
                    .map((item) => (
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
                        className="w-full px-3 py-1.5 text-left text-xs text-slate-800 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-blue-950/60 hover:text-blue-800 dark:hover:text-blue-200 focus:bg-blue-50 dark:focus:bg-blue-950/60 focus:text-blue-800 dark:focus:text-blue-200 focus:outline-none flex items-center justify-between gap-4 transition-colors"
                      >
                        <span className="truncate">{item.label}</span>
                        {item.shortcut && (
                          <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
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

        {/* Zone 3: Command Palette + Update Notification Button + Primary Action */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onAction('command-palette')}
            title="Paleta de Comandos e Busca Rápida (Ctrl+K)"
            className="hidden sm:flex items-center gap-1.5 px-2 py-1 text-xs text-slate-500 dark:text-slate-400 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <Search className="w-3 h-3" aria-hidden="true" />
            <span className="hidden xl:inline">Buscar objeto...</span>
            <kbd className="px-1 py-0.5 text-[10px] font-mono bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 rounded">
              Ctrl+K
            </kbd>
          </button>

          {updateDownloadState?.status === 'DOWNLOADING' ? (
            <button
              type="button"
              onClick={() => onAction('check-updates')}
              title={`Baixando atualização v${updateDownloadState.version || availableUpdateVersion || ''} em segundo plano (${updateDownloadState.percent}%) — clique para acompanhar`}
              className="px-2.5 py-1 text-xs font-semibold text-blue-900 dark:text-blue-200 bg-blue-100 dark:bg-blue-950/80 border border-blue-300 dark:border-blue-700 hover:bg-blue-200 dark:hover:bg-blue-900 rounded flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              <span className="font-mono tabular-nums">
                Baixando {updateDownloadState.percent}%
              </span>
            </button>
          ) : updateDownloadState?.status === 'READY' ? (
            <button
              type="button"
              onClick={() => onAction('check-updates')}
              title={`Atualização v${updateDownloadState.version || availableUpdateVersion || ''} já baixada — clique para reiniciar e instalar`}
              className="px-2.5 py-1 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 border border-emerald-800/40 dark:border-emerald-400/30 rounded flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors shadow-xs"
            >
              <RotateCw className="w-3.5 h-3.5" aria-hidden="true" />
              Reiniciar p/ v{updateDownloadState.version || availableUpdateVersion}
            </button>
          ) : availableUpdateVersion ? (
            <button
              type="button"
              onClick={() => onAction('check-updates')}
              className="px-2.5 py-1 text-xs font-semibold text-emerald-900 dark:text-emerald-200 bg-emerald-100 dark:bg-emerald-950/80 border border-emerald-300 dark:border-emerald-700 hover:bg-emerald-200 dark:hover:bg-emerald-900 rounded flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              Atualizar v{availableUpdateVersion}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onAction('check-updates')}
              title="Verificar Atualizações Automáticas"
              aria-label="Verificar Atualizações Automáticas"
              className="px-2 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 rounded flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors"
            >
              <RefreshCw className="w-3 h-3" aria-hidden="true" />
              <span className="hidden xl:inline">Atualizações</span>
            </button>
          )}

          <button
            type="button"
            data-testid="toggle-ai-panel-btn"
            onClick={() => onAction('toggle-ai-panel')}
            title="Abrir / Ocultar Painel do Assistente IA (Ctrl+Shift+I)"
            aria-pressed={aiPanelOpen}
            className={`px-2.5 py-1 text-xs font-semibold rounded border flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
              aiPanelOpen
                ? 'bg-blue-50 dark:bg-blue-950/60 border-blue-400 dark:border-blue-600 text-blue-700 dark:text-blue-300'
                : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
            <span>Assistente IA</span>
          </button>

          <button
            type="button"
            onClick={() => onAction('new-sql')}
            className="px-3 py-1 text-xs font-semibold text-white ibf-accent-btn rounded transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            Nova Consulta SQL
          </button>
        </div>
      </header>

      {/* Row 2: Workspace Tool Strip */}
      <div className="h-10 px-2.5 flex items-center justify-between gap-1.5 bg-white dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 overflow-x-auto">
        <div className="flex items-center gap-0.5">
          {toolbarButtons.map((btn) => (
            <button
              key={btn.id}
              type="button"
              onClick={() => onAction(btn.id)}
              className="px-2 py-1 rounded text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-900 hover:text-slate-950 dark:hover:text-white flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
            >
              <span className="text-slate-500 dark:text-slate-400" aria-hidden="true">
                {btn.icon}
              </span>
              <span>{btn.label}</span>
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1 shrink-0 pl-2 border-l border-slate-200 dark:border-slate-800">
          <span
            title={`Ambiente: ${activeEnvironment}`}
            className={`hidden 2xl:inline text-xs font-mono whitespace-nowrap mr-1 ${
              activeEnvironment === 'PRODUCAO'
                ? 'text-red-700 dark:text-red-400 font-semibold'
                : activeEnvironment === 'HOMOLOGACAO'
                ? 'text-amber-700 dark:text-amber-400 font-semibold'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            {activeDbAlias}
          </span>
          <button
            type="button"
            onClick={() => onAction('extract-metadata')}
            aria-label="Extrair Metadados DDL"
            title="Extrair Metadados (DDL)"
            className="p-1.5 rounded text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-900 transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onAction('db-statistics')}
            aria-label="Estatísticas e Validação Firebird"
            title="Estatísticas (gstat) & Validação (gfix)"
            className="p-1.5 rounded text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-900 transition-colors"
          >
            <Wrench className="w-3.5 h-3.5" />
          </button>
          {!isDesktopApp && (
            <button
              type="button"
              onClick={() => onAction('desktop-export')}
              aria-label="Projeto Desktop Electron"
              title="Projeto Desktop Electron"
              className="p-1.5 rounded text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-900 transition-colors"
            >
              <Laptop className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            data-testid="toggle-zen-mode-btn"
            onClick={() => onAction('toggle-zen-mode')}
            aria-label={zenMode ? 'Sair do Modo Zen (Ctrl+Shift+Z)' : 'Ativar Modo Zen (Ctrl+Shift+Z)'}
            title="Modo Zen — foco total no SQL (Ctrl+Shift+Z)"
            className={`p-1.5 rounded transition-colors ${
              zenMode
                ? 'bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-900'
            }`}
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onAction('system-preferences')}
            aria-label="Preferências, Temas e Inicialização"
            title="Preferências, Temas e Efeitos Visuais"
            className="p-1.5 rounded text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-900 transition-colors"
          >
            <Settings className="w-3.5 h-3.5" />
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
