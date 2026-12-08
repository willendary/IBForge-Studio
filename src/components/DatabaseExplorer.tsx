import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Database,
  Table2,
  Eye,
  Cpu,
  Zap,
  Hash,
  AlertTriangle,
  Layers,
  Code2,
  Package,
  Shield,
  Users,
  Search,
  Plus,
  Plug,
  Unplug,
  FolderCog,
  Pencil,
  Trash2,
  Play,
  Copy,
  FileCode2,
  Calculator,
  ExternalLink,
  X,
} from 'lucide-react';
import { FirebirdDatabase } from '../engine/types';
import { quoteSqlIdentifier, sortByObjectName } from '../engine/databaseProfile';
import {
  generateDomainDDL,
  generateExceptionDDL,
  generateFunctionDDL,
  generateGeneratorDDL,
  generatePackageDDL,
  generateProcedureDDL,
  generateRoleDDL,
  generateTableDDL,
  generateTriggerDDL,
  generateViewDDL,
} from '../engine/ddlGenerator';

export type ObjectCategory =
  | 'DOMAIN'
  | 'TABLE'
  | 'SYSTEM_TABLE'
  | 'VIEW'
  | 'PROCEDURE'
  | 'TRIGGER'
  | 'GENERATOR'
  | 'EXCEPTION'
  | 'FUNCTION'
  | 'PACKAGE'
  | 'ROLE'
  | 'USER';

interface DatabaseExplorerProps {
  databases: FirebirdDatabase[];
  activeDbId: string;
  onSelectDb: (dbId: string) => void;
  onToggleConnect: (dbId: string) => void;
  onOpenObject: (dbId: string, category: ObjectCategory, objectName: string) => void;
  onOpenSystemQuery: (dbId: string, systemTableName: string) => void;
  onRunQuickSql?: (dbId: string, sql: string, autoRun?: boolean) => void;
  onNotify?: (message: string) => void;
  onCreateObject: (dbId: string, category: ObjectCategory) => void;
  onRegisterDb: () => void;
  onEditDb: (dbId: string) => void;
  onDeleteDb: (dbId: string) => void;
}

const SYSTEM_TABLES = [
  'MON$ATTACHMENTS',
  'MON$STATEMENTS',
  'MON$TRANSACTIONS',
  'RDB$DATABASE',
  'RDB$EXCEPTIONS',
  'RDB$FIELDS',
  'RDB$GENERATORS',
  'RDB$INDICES',
  'RDB$PROCEDURES',
  'RDB$RELATIONS',
  'RDB$TRIGGERS',
];

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return Boolean(target.closest('[contenteditable="true"]'));
}

function renderHighlightedName(name: string, query: string): React.ReactNode {
  if (!query) return name;
  const idx = name.toLowerCase().indexOf(query);
  if (idx < 0) return name;
  const before = name.slice(0, idx);
  const match = name.slice(idx, idx + query.length);
  const after = name.slice(idx + query.length);
  return (
    <>
      {before}
      <mark className="bg-amber-200/80 dark:bg-amber-500/30 text-inherit rounded-xs px-0.5">
        {match}
      </mark>
      {after}
    </>
  );
}

export const DatabaseExplorer: React.FC<DatabaseExplorerProps> = ({
  databases,
  activeDbId,
  onSelectDb,
  onToggleConnect,
  onOpenObject,
  onOpenSystemQuery,
  onRunQuickSql,
  onNotify,
  onCreateObject,
  onRegisterDb,
  onEditDb,
  onDeleteDb,
}) => {
  const [filter, setFilter] = useState('');
  const [showSystemTables, setShowSystemTables] = useState(false);
  const [activeMatchIndex, setActiveMatchIndex] = useState(0);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    dbId: string;
    category: ObjectCategory;
    objectName: string;
  } | null>(null);
  const sidebarRef = useRef<HTMLElement | null>(null);
  const filterInputRef = useRef<HTMLInputElement | null>(null);
  const itemRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const prevConnectedIdsRef = useRef<Set<string>>(
    new Set(databases.filter((db) => db.connected).map((db) => db.id))
  );

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', close, true);
    };
  }, [contextMenu]);

  const getObjectDdl = (db: FirebirdDatabase, category: ObjectCategory, name: string): string | null => {
    switch (category) {
      case 'TABLE': {
        const obj = db.tables.find((t) => t.name === name);
        return obj ? generateTableDDL(obj, db) : null;
      }
      case 'VIEW': {
        const obj = db.views.find((v) => v.name === name);
        return obj ? generateViewDDL(obj) : null;
      }
      case 'PROCEDURE': {
        const obj = db.procedures.find((p) => p.name === name);
        return obj ? generateProcedureDDL(obj) : null;
      }
      case 'TRIGGER': {
        const obj = db.triggers.find((t) => t.name === name);
        return obj ? generateTriggerDDL(obj) : null;
      }
      case 'GENERATOR': {
        const obj = db.generators.find((g) => g.name === name);
        return obj ? generateGeneratorDDL(obj) : null;
      }
      case 'DOMAIN': {
        const obj = db.domains.find((d) => d.name === name);
        return obj ? generateDomainDDL(obj) : null;
      }
      case 'EXCEPTION': {
        const obj = db.exceptions.find((e) => e.name === name);
        return obj ? generateExceptionDDL(obj) : null;
      }
      case 'FUNCTION': {
        const obj = db.functions.find((f) => f.name === name);
        return obj ? generateFunctionDDL(obj) : null;
      }
      case 'PACKAGE': {
        const obj = db.packages.find((p) => p.name === name);
        return obj ? generatePackageDDL(obj) : null;
      }
      case 'ROLE': {
        const obj = db.roles.find((r) => r.name === name);
        return obj ? generateRoleDDL(obj) : null;
      }
      default:
        return null;
    }
  };

  const copyToClipboard = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onNotify?.(`${label} copiado para a área de transferência.`);
    } catch {
      onNotify?.(`Não foi possível copiar ${label.toLowerCase()}.`);
    }
  };
  const [expandedDbs, setExpandedDbs] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {
      'db-prod': true,
      'db-homolog': false,
    };
    databases.forEach((db) => {
      if (db.connected) initial[db.id] = true;
    });
    return initial;
  });
  const [expandedNodes, setExpandedNodes] = useState<Record<string, boolean>>({
    'db-prod:TABLE': true,
    'db-prod:VIEW': true,
    'db-prod:PROCEDURE': true,
    'db-prod:TRIGGER': false,
    'db-prod:GENERATOR': false,
    'db-prod:DOMAIN': false,
  });

  // Auto-expand databases when they transition to connected
  useEffect(() => {
    const prevConnected = prevConnectedIdsRef.current;
    const newlyConnected = databases.filter((db) => db.connected && !prevConnected.has(db.id));
    prevConnectedIdsRef.current = new Set(databases.filter((db) => db.connected).map((db) => db.id));
    if (newlyConnected.length > 0) {
      setExpandedDbs((prev) => {
        const next = { ...prev };
        newlyConnected.forEach((db) => {
          next[db.id] = true;
        });
        return next;
      });
    }
  }, [databases]);

  const toggleDb = (dbId: string) => {
    setExpandedDbs((prev) => ({ ...prev, [dbId]: !prev[dbId] }));
    onSelectDb(dbId);
  };

  const toggleNode = (key: string) => {
    setExpandedNodes((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const normFilter = filter.trim().toLowerCase();

  const dbEntries = useMemo(() => {
    const matches = (name: string) => !normFilter || name.toLowerCase().includes(normFilter);
    return databases.map((db) => {
      const rawCategories: {
        key: ObjectCategory;
        label: string;
        icon: React.ReactNode;
        items: { name: string; sub?: string }[];
        creatable?: boolean;
      }[] = [
        {
          key: 'DOMAIN',
          label: 'Domínios',
          icon: <Layers className="w-3.5 h-3.5 text-slate-500" />,
          items: db.domains.map((d) => ({ name: d.name, sub: d.dataType })),
          creatable: true,
        },
        {
          key: 'TABLE',
          label: 'Tabelas',
          icon: <Table2 className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400" />,
          items: db.tables.map((t) => ({ name: t.name, sub: `${t.rows.length}` })),
          creatable: true,
        },
        ...(showSystemTables
          ? [
              {
                key: 'SYSTEM_TABLE' as ObjectCategory,
                label: 'Tabelas de Sistema',
                icon: <FolderCog className="w-3.5 h-3.5 text-slate-500" />,
                items: SYSTEM_TABLES.map((s) => ({ name: s })),
                creatable: false,
              },
            ]
          : []),
        {
          key: 'VIEW',
          label: 'Views',
          icon: <Eye className="w-3.5 h-3.5 text-slate-500" />,
          items: db.views.map((v) => ({ name: v.name })),
          creatable: true,
        },
        {
          key: 'PROCEDURE',
          label: 'Procedures',
          icon: <Cpu className="w-3.5 h-3.5 text-slate-500" />,
          items: db.procedures.map((p) => ({ name: p.name })),
          creatable: true,
        },
        {
          key: 'TRIGGER',
          label: 'Triggers',
          icon: <Zap className="w-3.5 h-3.5 text-slate-500" />,
          items: db.triggers.map((t) => ({ name: t.name, sub: t.active ? undefined : 'inativa' })),
          creatable: true,
        },
        {
          key: 'GENERATOR',
          label: 'Generators',
          icon: <Hash className="w-3.5 h-3.5 text-slate-500" />,
          items: db.generators.map((g) => ({ name: g.name, sub: String(g.value) })),
          creatable: true,
        },
        {
          key: 'EXCEPTION',
          label: 'Exceptions',
          icon: <AlertTriangle className="w-3.5 h-3.5 text-slate-500" />,
          items: db.exceptions.map((e) => ({ name: e.name })),
          creatable: true,
        },
        {
          key: 'FUNCTION',
          label: 'Funções & UDFs',
          icon: <Code2 className="w-3.5 h-3.5 text-slate-500" />,
          items: db.functions.map((f) => ({ name: f.name, sub: f.kind })),
          creatable: true,
        },
        {
          key: 'PACKAGE',
          label: 'Packages',
          icon: <Package className="w-3.5 h-3.5 text-slate-500" />,
          items: db.packages.map((p) => ({ name: p.name })),
          creatable: true,
        },
        {
          key: 'ROLE',
          label: 'Roles',
          icon: <Shield className="w-3.5 h-3.5 text-slate-500" />,
          items: db.roles.map((r) => ({ name: r.name })),
          creatable: true,
        },
        {
          key: 'USER',
          label: 'Usuários',
          icon: <Users className="w-3.5 h-3.5 text-slate-500" />,
          items: db.users.map((u) => ({ name: u.username })),
          creatable: false,
        },
      ];

      const categories = rawCategories.map((cat) => {
        const sortedItems = sortByObjectName(cat.items, (it) => it.name);
        const filteredItems = normFilter
          ? sortedItems.filter((it) => matches(it.name))
          : sortedItems;
        return { ...cat, filteredItems };
      });

      const totalMatches = categories.reduce((sum, cat) => sum + cat.filteredItems.length, 0);
      return { db, categories, totalMatches };
    });
  }, [databases, showSystemTables, normFilter]);

  const flatMatches = useMemo(() => {
    if (!normFilter) return [] as { key: string; dbId: string; category: ObjectCategory; name: string }[];
    const list: { key: string; dbId: string; category: ObjectCategory; name: string }[] = [];
    for (const entry of dbEntries) {
      if (!entry.db.connected) continue;
      for (const cat of entry.categories) {
        for (const it of cat.filteredItems) {
          list.push({
            key: `${entry.db.id}:${cat.key}:${it.name}`,
            dbId: entry.db.id,
            category: cat.key,
            name: it.name,
          });
        }
      }
    }
    return list;
  }, [dbEntries, normFilter]);

  useEffect(() => {
    setActiveMatchIndex(0);
  }, [normFilter, flatMatches.length]);

  const activeMatchKey =
    normFilter && flatMatches.length > 0
      ? flatMatches[Math.min(activeMatchIndex, flatMatches.length - 1)]?.key ?? null
      : null;

  useEffect(() => {
    if (!activeMatchKey) return;
    const el = itemRefs.current.get(activeMatchKey);
    if (el) {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [activeMatchKey]);

  const openMatchItem = useCallback(
    (dbId: string, category: ObjectCategory, name: string) => {
      if (category === 'SYSTEM_TABLE') {
        onOpenSystemQuery(dbId, name);
      } else {
        onOpenObject(dbId, category, name);
      }
    },
    [onOpenObject, onOpenSystemQuery]
  );

  const startTypeAheadWithValue = useCallback((nextValue: string) => {
    const input = filterInputRef.current;
    if (input) {
      input.value = nextValue;
      input.focus({ preventScroll: true });
      const pos = nextValue.length;
      input.setSelectionRange(pos, pos);
    }
    setFilter(nextValue);
    setActiveMatchIndex(0);
  }, []);

  // Type-ahead anywhere outside editable controls/modals + Ctrl+E shortcut from anywhere in IDE
  useEffect(() => {
    const onWindowKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;

      // Ctrl+E / Cmd+E focuses Explorer search from anywhere in the IDE
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'e') {
        if (document.querySelector('[role="dialog"], [aria-modal="true"]')) return;
        e.preventDefault();
        const input = filterInputRef.current;
        if (input) {
          input.focus({ preventScroll: true });
          input.select();
        }
        return;
      }

      if (contextMenu) return;
      if (document.querySelector('[role="dialog"], [aria-modal="true"]')) return;

      const target = e.target;
      if (target === filterInputRef.current) return;
      if (isEditableElement(target)) return;

      const isInsideSidebar =
        target instanceof Node && Boolean(sidebarRef.current?.contains(target));

      // Escape clears active sidebar filter when focused inside sidebar or body
      if (e.key === 'Escape' && filter && (isInsideSidebar || target === document.body)) {
        e.preventDefault();
        setFilter('');
        return;
      }

      // Backspace while focused inside sidebar tree trims filter and focuses search box
      if (e.key === 'Backspace' && filter && isInsideSidebar && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        startTypeAheadWithValue(filter.slice(0, -1));
        return;
      }

      // Printable character triggers instant search in Database Explorer without clicking the top input
      if (
        e.key.length === 1 &&
        e.key !== ' ' &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey
      ) {
        const hasConnectedDb = databases.some((db) => db.connected);
        if (!isInsideSidebar && !hasConnectedDb) return;
        e.preventDefault();
        startTypeAheadWithValue(e.key);
      }
    };

    window.addEventListener('keydown', onWindowKeyDown);
    return () => window.removeEventListener('keydown', onWindowKeyDown);
  }, [contextMenu, databases, filter, startTypeAheadWithValue]);

  const handleFilterInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      if (filter) {
        setFilter('');
      } else {
        filterInputRef.current?.blur();
      }
      return;
    }
    if (flatMatches.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveMatchIndex((prev) => (prev + 1) % flatMatches.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveMatchIndex((prev) => (prev - 1 + flatMatches.length) % flatMatches.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = flatMatches[Math.min(activeMatchIndex, flatMatches.length - 1)];
      if (target) {
        openMatchItem(target.dbId, target.category, target.name);
      }
    }
  };

  return (
    <aside
      ref={sidebarRef}
      tabIndex={-1}
      aria-label="Explorador de Banco de Dados"
      className="w-64 lg:w-72 shrink-0 h-full flex flex-col bg-slate-50 dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 select-none focus:outline-none"
    >
      {/* Explorer Header */}
      <div className="px-3 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
        <span className="font-display text-xs font-semibold text-slate-800 dark:text-slate-200 tracking-tight">
          Database Explorer
        </span>
        <button
          type="button"
          onClick={onRegisterDb}
          aria-label="Registrar novo banco de dados"
          title="Registrar / Criar Banco (.FDB)"
          className="px-2 py-1 text-[11px] font-medium text-blue-700 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/60 rounded flex items-center gap-1 transition-colors whitespace-nowrap"
        >
          <Plus className="w-3 h-3" aria-hidden="true" />
          Novo Banco
        </button>
      </div>

      {/* Filter & System Tables Toggle */}
      <div className="p-2.5 border-b border-slate-200 dark:border-slate-800 space-y-2">
        <div className="relative">
          <Search
            className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            ref={filterInputRef}
            type="text"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={handleFilterInputKeyDown}
            placeholder="Filtrar ou digite na árvore..."
            title="Digite diretamente na árvore ou pressione Ctrl+E para buscar objetos"
            aria-label="Filtrar objetos no Database Explorer"
            className="w-full pl-8 pr-12 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-blue-600"
          />
          {filter ? (
            <button
              type="button"
              onClick={() => {
                setFilter('');
                filterInputRef.current?.focus({ preventScroll: true });
              }}
              aria-label="Limpar filtro"
              title="Limpar filtro (Esc)"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          ) : (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 px-1 py-0.5 text-[9px] font-mono text-slate-400 bg-slate-100 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700 rounded"
            >
              Ctrl+E
            </span>
          )}
        </div>
        {normFilter && (
          <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400 px-0.5">
            <span>
              {flatMatches.length === 0
                ? 'Nenhum objeto encontrado'
                : `${flatMatches.length} ${flatMatches.length === 1 ? 'item encontrado' : 'itens encontrados'}`}
            </span>
            <span className="font-mono text-[9px] text-slate-400">↑↓ Enter · Esc</span>
          </div>
        )}
        <label className="flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-400 cursor-pointer">
          <input
            type="checkbox"
            checked={showSystemTables}
            onChange={(e) => setShowSystemTables(e.target.checked)}
            className="rounded border-slate-300 dark:border-slate-700 text-blue-700 focus:ring-blue-600"
          />
          Exibir Tabelas de Sistema (RDB$ / MON$)
        </label>
      </div>

      {/* Tree Content */}
      <div
        tabIndex={0}
        className="flex-1 overflow-y-auto px-1.5 py-2 space-y-1 focus:outline-none"
      >
        {dbEntries.map(({ db, categories, totalMatches }) => {
          const isActive = db.id === activeDbId;
          const isOpen =
            (Boolean(normFilter) && db.connected && totalMatches > 0) ||
            (expandedDbs[db.id] ?? false);

          return (
            <div key={db.id} className="space-y-0.5">
              {/* Database Node */}
              <div
                title={`${db.alias} — Ambiente: ${db.environment || 'DESENVOLVIMENTO'} (${db.fbClientPath || 'fbclient.dll padrão'})`}
                className={`group flex items-center justify-between px-1.5 py-1.5 rounded text-xs transition-colors border-l-2 ${
                  db.environment === 'PRODUCAO'
                    ? 'border-l-red-600 dark:border-l-red-500'
                    : db.environment === 'HOMOLOGACAO'
                    ? 'border-l-amber-500 dark:border-l-amber-400'
                    : 'border-l-blue-600 dark:border-l-blue-400'
                } ${
                  isActive
                    ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-900 dark:text-blue-200 font-semibold'
                    : 'text-slate-800 dark:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800/60 font-medium'
                }`}
              >
                <button
                  type="button"
                  onClick={() => toggleDb(db.id)}
                  className="flex items-center gap-1.5 min-w-0 flex-1 text-left"
                >
                  {isOpen ? (
                    <ChevronDown className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                  )}
                  <Database
                    className={`w-3.5 h-3.5 shrink-0 ${
                      db.connected
                        ? 'text-blue-700 dark:text-blue-400'
                        : 'text-slate-400'
                    }`}
                  />
                  <span className="truncate font-mono text-[12px]">{db.alias}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onEditDb(db.id)}
                  aria-label={`Editar conexão ${db.alias}`}
                  title="Editar conexão"
                  className="p-1 rounded text-slate-400 hover:text-blue-700 dark:hover:text-blue-400 hover:bg-slate-200/70 dark:hover:bg-slate-700"
                >
                  <Pencil className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteDb(db.id)}
                  aria-label={`Remover conexão ${db.alias}`}
                  title="Remover conexão (não apaga o arquivo)"
                  className="p-1 rounded text-slate-400 hover:text-red-700 dark:hover:text-red-400 hover:bg-slate-200/70 dark:hover:bg-slate-700"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => onToggleConnect(db.id)}
                  aria-label={db.connected ? `Desconectar ${db.alias}` : `Conectar ${db.alias}`}
                  title={db.connected ? 'Desconectar' : 'Conectar'}
                  className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-700"
                >
                  {db.connected ? <Plug className="w-3 h-3 text-emerald-700 dark:text-emerald-400" /> : <Unplug className="w-3 h-3" />}
                </button>
              </div>

              {/* Object Categories */}
              {isOpen && db.connected && (
                <div className="pl-3 space-y-0.5">
                  {categories.map((cat) => {
                    const filteredItems = cat.filteredItems;
                    const nodeKey = `${db.id}:${cat.key}`;
                    const nodeOpen = normFilter ? filteredItems.length > 0 : expandedNodes[nodeKey] ?? false;

                    return (
                      <div key={cat.key}>
                        <div className="group flex items-center justify-between px-1.5 py-1 rounded text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800/60">
                          <button
                            type="button"
                            onClick={() => toggleNode(nodeKey)}
                            className="flex items-center gap-1.5 flex-1 min-w-0 text-left"
                          >
                            {nodeOpen ? (
                              <ChevronDown className="w-3 h-3 shrink-0 text-slate-400" />
                            ) : (
                              <ChevronRight className="w-3 h-3 shrink-0 text-slate-400" />
                            )}
                            <span aria-hidden="true">{cat.icon}</span>
                            <span className="truncate font-medium">{cat.label}</span>
                            <span className="text-[11px] font-mono text-slate-400 ml-1">
                              ({filteredItems.length})
                            </span>
                          </button>
                          {cat.creatable && (
                            <button
                              type="button"
                              aria-label={`Novo ${cat.label} em ${db.alias}`}
                              title={`Novo ${cat.label}`}
                              onClick={() => onCreateObject(db.id, cat.key)}
                              className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-0.5 rounded text-slate-500 hover:text-blue-700 dark:hover:text-blue-400 hover:bg-slate-200 dark:hover:bg-slate-700 transition-opacity"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          )}
                        </div>

                        {nodeOpen && (
                          <div className="pl-5 py-0.5 space-y-0.5">
                            {filteredItems.length === 0 ? (
                              <div className="px-2 py-1 text-[11px] text-slate-400 italic">
                                Nenhum item
                              </div>
                            ) : (
                              filteredItems.map((it) => {
                                const itemKey = `${db.id}:${cat.key}:${it.name}`;
                                const isKeyboardSelected = activeMatchKey === itemKey;
                                return (
                                  <button
                                    key={it.name}
                                    ref={(el) => {
                                      if (el) itemRefs.current.set(itemKey, el);
                                      else itemRefs.current.delete(itemKey);
                                    }}
                                    type="button"
                                    onClick={() => openMatchItem(db.id, cat.key, it.name)}
                                    onContextMenu={(e) => {
                                      e.preventDefault();
                                      const menuW = 228;
                                      const menuH = 220;
                                      const x = Math.min(e.clientX, window.innerWidth - menuW - 8);
                                      const y = Math.min(e.clientY, window.innerHeight - menuH - 8);
                                      setContextMenu({
                                        x: Math.max(8, x),
                                        y: Math.max(8, y),
                                        dbId: db.id,
                                        category: cat.key,
                                        objectName: it.name,
                                      });
                                    }}
                                    className={`w-full px-2 py-1 rounded text-left text-[12px] font-mono flex items-center justify-between gap-2 transition-colors ${
                                      isKeyboardSelected
                                        ? 'bg-blue-100 dark:bg-blue-900/70 text-blue-900 dark:text-blue-100 ring-1 ring-blue-500/60'
                                        : 'text-slate-700 dark:text-slate-300 hover:bg-blue-50 dark:hover:bg-blue-950/60 hover:text-blue-800 dark:hover:text-blue-200'
                                    }`}
                                  >
                                    <span className="truncate">
                                      {renderHighlightedName(it.name, normFilter)}
                                    </span>
                                    {it.sub && (
                                      <span className="text-[10px] text-slate-400 dark:text-slate-500 shrink-0">
                                        {it.sub}
                                      </span>
                                    )}
                                  </button>
                                );
                              })
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {isOpen && !db.connected && (
                <div className="pl-6 py-1.5 text-[11px] text-slate-400">
                  Desconectado.{' '}
                  <button
                    type="button"
                    onClick={() => onToggleConnect(db.id)}
                    className="text-blue-700 dark:text-blue-400 underline"
                  >
                    Conectar agora
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Right-click Context Menu for Explorer Objects */}
      {contextMenu && (() => {
        const ctxDb = databases.find((d) => d.id === contextMenu.dbId);
        const quoted = quoteSqlIdentifier(contextMenu.objectName);
        const isTabular =
          contextMenu.category === 'TABLE' ||
          contextMenu.category === 'VIEW' ||
          contextMenu.category === 'SYSTEM_TABLE';
        const ddl = ctxDb ? getObjectDdl(ctxDb, contextMenu.category, contextMenu.objectName) : null;

        return (
          <div
            role="menu"
            style={{ left: contextMenu.x, top: contextMenu.y }}
            onClick={(e) => e.stopPropagation()}
            className="fixed z-50 w-56 py-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md shadow-xl text-xs"
          >
            <div className="px-3 py-1.5 border-b border-slate-100 dark:border-slate-800 font-mono text-[11px] font-semibold text-slate-500 dark:text-slate-400 truncate">
              {contextMenu.objectName}
            </div>

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                if (contextMenu.category === 'SYSTEM_TABLE') {
                  onOpenSystemQuery(contextMenu.dbId, contextMenu.objectName);
                } else {
                  onOpenObject(contextMenu.dbId, contextMenu.category, contextMenu.objectName);
                }
                setContextMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left text-slate-800 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-blue-950/60 flex items-center gap-2"
            >
              <ExternalLink className="w-3.5 h-3.5 text-slate-400" />
              Abrir {contextMenu.category === 'TABLE' ? 'estrutura / dados' : 'objeto'}
            </button>

            {isTabular && onRunQuickSql && (
              <>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onRunQuickSql(contextMenu.dbId, `SELECT FIRST 100 * FROM ${quoted};`, true);
                    setContextMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left text-slate-800 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-blue-950/60 flex items-center gap-2"
                >
                  <Play className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  SELECT FIRST 100 *
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onRunQuickSql(contextMenu.dbId, `SELECT COUNT(*) AS TOTAL_REGISTROS FROM ${quoted};`, true);
                    setContextMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left text-slate-800 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-blue-950/60 flex items-center gap-2"
                >
                  <Calculator className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  Contar registros (COUNT *)
                </button>
              </>
            )}

            {contextMenu.category === 'PROCEDURE' && onRunQuickSql && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onRunQuickSql(contextMenu.dbId, `SELECT * FROM ${quoted};`, false);
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left text-slate-800 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-blue-950/60 flex items-center gap-2"
              >
                <Play className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400" />
                Abrir SELECT da Procedure
              </button>
            )}

            {contextMenu.category === 'GENERATOR' && onRunQuickSql && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onRunQuickSql(
                    contextMenu.dbId,
                    `SELECT GEN_ID(${quoted}, 0) AS VALOR_ATUAL FROM RDB$DATABASE;`,
                    true
                  );
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left text-slate-800 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-blue-950/60 flex items-center gap-2"
              >
                <Hash className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                Consultar valor atual (GEN_ID)
              </button>
            )}

            <div className="my-1 border-t border-slate-100 dark:border-slate-800" />

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                void copyToClipboard(contextMenu.objectName, `Nome "${contextMenu.objectName}"`);
                setContextMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left text-slate-800 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-blue-950/60 flex items-center gap-2"
            >
              <Copy className="w-3.5 h-3.5 text-slate-400" />
              Copiar nome
            </button>

            {ddl && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  void copyToClipboard(ddl, `DDL de "${contextMenu.objectName}"`);
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left text-slate-800 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-blue-950/60 flex items-center gap-2"
              >
                <FileCode2 className="w-3.5 h-3.5 text-orange-600 dark:text-orange-400" />
                Copiar DDL
              </button>
            )}
          </div>
        );
      })()}
    </aside>
  );
};
