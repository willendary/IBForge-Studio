import React, { useState } from 'react';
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
} from 'lucide-react';
import { FirebirdDatabase } from '../engine/types';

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
  onCreateObject: (dbId: string, category: ObjectCategory) => void;
  onRegisterDb: () => void;
  onEditDb: (dbId: string) => void;
  onDeleteDb: (dbId: string) => void;
}

const SYSTEM_TABLES = [
  'RDB$DATABASE',
  'RDB$RELATIONS',
  'RDB$FIELDS',
  'RDB$INDICES',
  'RDB$GENERATORS',
  'RDB$PROCEDURES',
  'RDB$TRIGGERS',
  'RDB$EXCEPTIONS',
  'MON$ATTACHMENTS',
  'MON$TRANSACTIONS',
  'MON$STATEMENTS',
];

export const DatabaseExplorer: React.FC<DatabaseExplorerProps> = ({
  databases,
  activeDbId,
  onSelectDb,
  onToggleConnect,
  onOpenObject,
  onOpenSystemQuery,
  onCreateObject,
  onRegisterDb,
  onEditDb,
  onDeleteDb,
}) => {
  const [filter, setFilter] = useState('');
  const [showSystemTables, setShowSystemTables] = useState(false);
  const [expandedDbs, setExpandedDbs] = useState<Record<string, boolean>>({
    'db-prod': true,
    'db-homolog': false,
  });
  const [expandedNodes, setExpandedNodes] = useState<Record<string, boolean>>({
    'db-prod:TABLE': true,
    'db-prod:VIEW': true,
    'db-prod:PROCEDURE': true,
    'db-prod:TRIGGER': false,
    'db-prod:GENERATOR': false,
    'db-prod:DOMAIN': false,
  });

  const toggleDb = (dbId: string) => {
    setExpandedDbs((prev) => ({ ...prev, [dbId]: !prev[dbId] }));
    onSelectDb(dbId);
  };

  const toggleNode = (key: string) => {
    setExpandedNodes((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const normFilter = filter.trim().toLowerCase();
  const matches = (name: string) => !normFilter || name.toLowerCase().includes(normFilter);

  return (
    <aside
      aria-label="Explorador de Banco de Dados"
      className="w-64 lg:w-72 shrink-0 h-full flex flex-col bg-slate-50 dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 select-none"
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
            type="text"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filtrar objetos..."
            aria-label="Filtrar objetos no Database Explorer"
            className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-blue-600"
          />
        </div>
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
      <div className="flex-1 overflow-y-auto px-1.5 py-2 space-y-1">
        {databases.map((db) => {
          const isActive = db.id === activeDbId;
          const isOpen = expandedDbs[db.id] ?? false;

          const categories: {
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
                    const filteredItems = cat.items.filter((it) => matches(it.name));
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
                              filteredItems.map((it) => (
                                <button
                                  key={it.name}
                                  type="button"
                                  onClick={() =>
                                    cat.key === 'SYSTEM_TABLE'
                                      ? onOpenSystemQuery(db.id, it.name)
                                      : onOpenObject(db.id, cat.key, it.name)
                                  }
                                  className="w-full px-2 py-1 rounded text-left text-[12px] font-mono text-slate-700 dark:text-slate-300 hover:bg-blue-50 dark:hover:bg-blue-950/60 hover:text-blue-800 dark:hover:text-blue-200 flex items-center justify-between gap-2 transition-colors"
                                >
                                  <span className="truncate">{it.name}</span>
                                  {it.sub && (
                                    <span className="text-[10px] text-slate-400 dark:text-slate-500 shrink-0">
                                      {it.sub}
                                    </span>
                                  )}
                                </button>
                              ))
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
    </aside>
  );
};
