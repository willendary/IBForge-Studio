import { resolveTypeAheadTarget } from '../engine/explorerNavigation';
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
  Folder,
  FolderOpen,
  FolderPlus,
  FolderInput,
  Pencil,
  Trash2,
  Play,
  Copy,
  FileCode2,
  Calculator,
  ExternalLink,
  X,
  Check,
  Loader2,
  RefreshCw,
  CopyPlus,
  Download,
  Upload,
  Star,
  History,
} from 'lucide-react';
import { DatabaseFolder, DatabaseFolderColor, FirebirdDatabase } from '../engine/types';
import { SessionHealthEntry } from '../engine/sessionRecovery';
import {
  compareObjectNames,
  formatFolderBreadcrumb,
  getObjectCategoryLabel,
  quoteSqlIdentifier,
  sortByObjectName,
} from '../engine/databaseProfile';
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
  folders: DatabaseFolder[];
  activeDbId: string;
  connectingDbId?: string | null;
  refreshingDbId?: string | null;
  onSelectDb: (dbId: string) => void;
  onToggleConnect: (dbId: string) => void;
  onRefreshMetadata?: (dbId: string) => void;
  onRefreshCategory?: (dbId: string, category: ObjectCategory) => void;
  onDuplicateDb?: (dbId: string) => void;
  onRevealDbFolder?: (dbId: string) => void;
  onDropObject?: (dbId: string, category: ObjectCategory, objectName: string) => void;
  onOpenObject: (dbId: string, category: ObjectCategory, objectName: string) => void;
  onOpenSystemQuery: (dbId: string, systemTableName: string) => void;
  onRunQuickSql?: (dbId: string, sql: string, autoRun?: boolean) => void;
  onOpenCrudGenerator?: (dbId: string, tableName: string) => void;
  sessionHealthMap?: Record<string, SessionHealthEntry>;
  onReconnectDb?: (dbId: string) => void;
  onNotify?: (message: string) => void;
  onCreateObject: (dbId: string, category: ObjectCategory) => void;
  onRegisterDb: (folderId?: string) => void;
  onEditDb: (dbId: string) => void;
  onDeleteDb: (dbId: string) => void;
  onCreateFolder: (name: string, parentId?: string, color?: DatabaseFolderColor) => void;
  onRenameFolder: (folderId: string, name: string) => void;
  onChangeFolderColor: (folderId: string, color: DatabaseFolderColor) => void;
  onDeleteFolder: (folderId: string) => void;
  onMoveDbToFolder: (dbId: string, folderId?: string) => void;
  width?: number;
  onExportConnections?: () => void;
  onImportConnections?: () => void;
  onImportIbexpert?: () => void;
  savedQueriesCount?: number;
  historyCount?: number;
  activeSidebarView?: 'EXPLORER' | 'FAVORITES' | 'HISTORY';
  onChangeSidebarView?: (view: 'EXPLORER' | 'FAVORITES' | 'HISTORY') => void;
  favoritesContent?: React.ReactNode;
  historyContent?: React.ReactNode;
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

const FOLDER_COLOR_OPTIONS: { id: DatabaseFolderColor; label: string; iconCls: string; dotCls: string }[] = [
  { id: 'amber', label: 'Âmbar (padrão)', iconCls: 'text-amber-500 dark:text-amber-400', dotCls: 'bg-amber-500' },
  { id: 'blue', label: 'Azul', iconCls: 'text-blue-600 dark:text-blue-400', dotCls: 'bg-blue-600' },
  { id: 'emerald', label: 'Esmeralda', iconCls: 'text-emerald-600 dark:text-emerald-400', dotCls: 'bg-emerald-600' },
  { id: 'red', label: 'Vermelho', iconCls: 'text-red-600 dark:text-red-400', dotCls: 'bg-red-600' },
  { id: 'violet', label: 'Violeta', iconCls: 'text-violet-600 dark:text-violet-400', dotCls: 'bg-violet-600' },
  { id: 'slate', label: 'Cinza', iconCls: 'text-slate-500 dark:text-slate-400', dotCls: 'bg-slate-500' },
];

function getFolderIconColor(color?: DatabaseFolderColor): string {
  return FOLDER_COLOR_OPTIONS.find((c) => c.id === color)?.iconCls ?? FOLDER_COLOR_OPTIONS[0].iconCls;
}

type ExplorerContextMenu =
  | { kind: 'OBJECT'; x: number; y: number; dbId: string; category: ObjectCategory; objectName: string }
  | { kind: 'DB'; x: number; y: number; dbId: string }
  | { kind: 'FOLDER'; x: number; y: number; folderId: string }
  | { kind: 'ROOT'; x: number; y: number };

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
  folders,
  activeDbId,
  connectingDbId = null,
  refreshingDbId = null,
  onSelectDb,
  onToggleConnect,
  onRefreshMetadata,
  onRefreshCategory,
  onDuplicateDb,
  onRevealDbFolder,
  onDropObject,
  onOpenObject,
  onOpenSystemQuery,
  onRunQuickSql,
  onOpenCrudGenerator,
  sessionHealthMap,
  onReconnectDb,
  onNotify,
  onCreateObject,
  onRegisterDb,
  onEditDb,
  onDeleteDb,
  onCreateFolder,
  onRenameFolder,
  onChangeFolderColor,
  onDeleteFolder,
  onMoveDbToFolder,
  width,
  onExportConnections,
  onImportConnections,
  onImportIbexpert,
  savedQueriesCount = 0,
  historyCount = 0,
  activeSidebarView = 'EXPLORER',
  onChangeSidebarView,
  favoritesContent,
  historyContent,
}) => {
  const [filter, setFilter] = useState('');
  const [showSystemTables, setShowSystemTables] = useState(false);
  const [activeMatchIndex, setActiveMatchIndex] = useState(0);
  const [contextMenu, setContextMenu] = useState<ExplorerContextMenu | null>(null);

  // Inline folder create / rename state (Electron does not support window.prompt)
  const [creatingFolderParent, setCreatingFolderParent] = useState<string | null | false>(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [renameFolderDraft, setRenameFolderDraft] = useState('');

  // Drag-and-drop state for moving databases into folders or root
  const [draggedDbId, setDraggedDbId] = useState<string | null>(null);
  const [dropTargetFolderId, setDropTargetFolderId] = useState<string | '__ROOT__' | null>(null);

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

  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    folders.forEach((f) => {
      initial[f.id] = true;
    });
    return initial;
  });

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
  const [expandedTables, setExpandedTables] = useState<Record<string, boolean>>({});
  const [refreshingCatKey, setRefreshingCatKey] = useState<string | null>(null);

  // Auto-expand databases (and their parent folders) when they transition to connected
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
      const folderMap = new Map(folders.map((f) => [f.id, f]));
      const foldersToOpen: string[] = [];
      newlyConnected.forEach((db) => {
        let cur = db.folderId;
        while (cur) {
          foldersToOpen.push(cur);
          cur = folderMap.get(cur)?.parentId;
        }
      });
      if (foldersToOpen.length > 0) {
        setExpandedFolders((prev) => {
          const next = { ...prev };
          foldersToOpen.forEach((fid) => {
            next[fid] = true;
          });
          return next;
        });
      }
    }
  }, [databases, folders]);

  const toggleFolder = (folderId: string) => {
    setExpandedFolders((prev) => ({ ...prev, [folderId]: !(prev[folderId] ?? true) }));
  };

  const toggleDb = (dbId: string) => {
    setExpandedDbs((prev) => ({ ...prev, [dbId]: !prev[dbId] }));
    onSelectDb(dbId);
  };

  const toggleNode = (key: string) => {
    setExpandedNodes((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const startCreatingFolder = (parentId: string | null) => {
    setRenamingFolderId(null);
    setNewFolderName('');
    setCreatingFolderParent(parentId);
    if (parentId) {
      setExpandedFolders((prev) => ({ ...prev, [parentId]: true }));
    }
  };

  const commitCreateFolder = () => {
    const trimmed = newFolderName.trim();
    if (trimmed && creatingFolderParent !== false) {
      onCreateFolder(trimmed, creatingFolderParent || undefined, 'amber');
    }
    setCreatingFolderParent(false);
    setNewFolderName('');
  };

  const startRenamingFolder = (folder: DatabaseFolder) => {
    setCreatingFolderParent(false);
    setRenamingFolderId(folder.id);
    setRenameFolderDraft(folder.name);
  };

  const commitRenameFolder = () => {
    if (renamingFolderId && renameFolderDraft.trim()) {
      onRenameFolder(renamingFolderId, renameFolderDraft.trim());
    }
    setRenamingFolderId(null);
    setRenameFolderDraft('');
  };

  const normFilter = filter.trim().toLowerCase();

  const dbEntries = useMemo(() => {
    const matches = (name: string) => !normFilter || name.toLowerCase().includes(normFilter);
    const sortedDbs = sortByObjectName(databases, (db) => db.alias);
    return sortedDbs.map((db) => {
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
          icon: <Layers className="w-3 h-3 text-cyan-600 dark:text-cyan-400" />,
          items: db.domains.map((d) => ({ name: d.name, sub: d.dataType })),
          creatable: true,
        },
        {
          key: 'TABLE',
          label: 'Tabelas',
          icon: <Table2 className="w-3 h-3 text-blue-600 dark:text-blue-400" />,
          items: db.tables.map((t) => ({ name: t.name, sub: `${t.rows.length}` })),
          creatable: true,
        },
        ...(showSystemTables
          ? [
              {
                key: 'SYSTEM_TABLE' as ObjectCategory,
                label: 'Tabelas de Sistema',
                icon: <FolderCog className="w-3 h-3 text-slate-500 dark:text-slate-400" />,
                items: SYSTEM_TABLES.map((s) => ({ name: s })),
                creatable: false,
              },
            ]
          : []),
        {
          key: 'VIEW',
          label: 'Views',
          icon: <Eye className="w-3 h-3 text-teal-600 dark:text-teal-400" />,
          items: db.views.map((v) => ({ name: v.name })),
          creatable: true,
        },
        {
          key: 'PROCEDURE',
          label: 'Procedures',
          icon: <Cpu className="w-3 h-3 text-violet-600 dark:text-violet-400" />,
          items: db.procedures.map((p) => ({ name: p.name })),
          creatable: true,
        },
        {
          key: 'TRIGGER',
          label: 'Triggers',
          icon: <Zap className="w-3 h-3 text-amber-600 dark:text-amber-400" />,
          items: db.triggers.map((t) => ({ name: t.name, sub: t.active ? undefined : 'inativa' })),
          creatable: true,
        },
        {
          key: 'GENERATOR',
          label: 'Generators',
          icon: <Hash className="w-3 h-3 text-indigo-600 dark:text-indigo-400" />,
          items: db.generators.map((g) => ({ name: g.name, sub: String(g.value) })),
          creatable: true,
        },
        {
          key: 'EXCEPTION',
          label: 'Exceptions',
          icon: <AlertTriangle className="w-3 h-3 text-rose-600 dark:text-rose-400" />,
          items: db.exceptions.map((e) => ({ name: e.name })),
          creatable: true,
        },
        {
          key: 'FUNCTION',
          label: 'Funções & UDFs',
          icon: <Code2 className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />,
          items: db.functions.map((f) => ({ name: f.name, sub: f.kind })),
          creatable: true,
        },
        {
          key: 'PACKAGE',
          label: 'Packages',
          icon: <Package className="w-3 h-3 text-fuchsia-600 dark:text-fuchsia-400" />,
          items: db.packages.map((p) => ({ name: p.name })),
          creatable: true,
        },
        {
          key: 'ROLE',
          label: 'Roles',
          icon: <Shield className="w-3 h-3 text-slate-600 dark:text-slate-400" />,
          items: db.roles.map((r) => ({ name: r.name })),
          creatable: true,
        },
        {
          key: 'USER',
          label: 'Usuários',
          icon: <Users className="w-3 h-3 text-sky-600 dark:text-sky-400" />,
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
      const aliasMatches = Boolean(normFilter) && db.alias.toLowerCase().includes(normFilter);
      return { db, categories, totalMatches, aliasMatches };
    });
  }, [databases, showSystemTables, normFilter]);

  const validFolderIds = useMemo(() => new Set(folders.map((f) => f.id)), [folders]);

  const sortedFolders = useMemo(
    () => [...folders].sort((a, b) => compareObjectNames(a.name, b.name)),
    [folders]
  );

  const folderTreeStats = useMemo(() => {
    const dbCountByFolder = new Map<string, number>();
    const hasMatchByFolder = new Map<string, boolean>();
    const childrenByParent = new Map<string, DatabaseFolder[]>();

    for (const f of sortedFolders) {
      const pKey = f.parentId && validFolderIds.has(f.parentId) ? f.parentId : '__ROOT__';
      const arr = childrenByParent.get(pKey) || [];
      arr.push(f);
      childrenByParent.set(pKey, arr);
    }

    const dbsByFolder = new Map<string, typeof dbEntries>();
    for (const entry of dbEntries) {
      const fKey = entry.db.folderId && validFolderIds.has(entry.db.folderId) ? entry.db.folderId : '__ROOT__';
      const arr = dbsByFolder.get(fKey) || [];
      arr.push(entry);
      dbsByFolder.set(fKey, arr);
    }

    const computeStats = (folderId: string): { count: number; hasMatch: boolean } => {
      if (dbCountByFolder.has(folderId)) {
        return {
          count: dbCountByFolder.get(folderId) || 0,
          hasMatch: hasMatchByFolder.get(folderId) || false,
        };
      }
      const folder = sortedFolders.find((f) => f.id === folderId);
      const directDbs = dbsByFolder.get(folderId) || [];
      const childFolders = childrenByParent.get(folderId) || [];

      let count = directDbs.length;
      let hasMatch = Boolean(normFilter && folder?.name.toLowerCase().includes(normFilter));
      for (const d of directDbs) {
        if (d.aliasMatches || (d.db.connected && d.totalMatches > 0)) {
          hasMatch = true;
        }
      }
      for (const cf of childFolders) {
        const sub = computeStats(cf.id);
        count += sub.count;
        if (sub.hasMatch) hasMatch = true;
      }
      dbCountByFolder.set(folderId, count);
      hasMatchByFolder.set(folderId, hasMatch);
      return { count, hasMatch };
    };

    sortedFolders.forEach((f) => computeStats(f.id));
    return { childrenByParent, dbsByFolder, dbCountByFolder, hasMatchByFolder };
  }, [sortedFolders, validFolderIds, dbEntries, normFilter]);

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

  const focusFilterWithValue = useCallback((nextValue: string) => {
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

  const [prefix, setPrefix] = useState('');
  const lastKeyAt = useRef(0);
  const prefixTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(prefixTimer.current), []);

  const handleTreeKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.defaultPrevented || e.nativeEvent.isComposing || e.ctrlKey || e.metaKey || e.altKey ||
        contextMenu || isEditableElement(e.target) || document.querySelector('[role="dialog"], [aria-modal="true"]')) return;
    const tree = e.currentTarget;
    const current = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-explorer-key]');
    // Não tomar as teclas dos botões auxiliares da árvore.
    if (!current && e.target !== tree) return;
    if (e.key === 'Escape' && prefix) {
      e.preventDefault();
      setPrefix('');
      return;
    }
    const moveTo = (item?: HTMLButtonElement) => {
      item?.focus({ preventScroll: true });
      item?.scrollIntoView({ block: 'nearest' });
    };
    // O DOM já segue a ordem das pastas e exclui nós recolhidos e objetos filtrados.
    if (e.key.startsWith('Arrow')) {
      e.preventDefault();
      setPrefix('');
      const rows = Array.from(tree.querySelectorAll<HTMLButtonElement>('[data-explorer-key]'));
      const index = current ? rows.indexOf(current) : -1;
      if (e.key === 'ArrowDown') return moveTo(rows[index + 1]);
      if (e.key === 'ArrowUp') return moveTo(rows[index < 0 ? rows.length - 1 : index - 1]);
      if (!current) return moveTo(rows[0]);
      const expanded = current.getAttribute('aria-expanded');
      const right = e.key === 'ArrowRight';
      if (expanded === (right ? 'false' : 'true')) {
        if (current.dataset.object) {
          const key = current.dataset.explorerKey!;
          setExpandedTables((prev) => ({ ...prev, [key]: right }));
        } else {
          current.click();
        }
      } else if (!right) {
        moveTo(rows.find((row) => row.dataset.explorerKey === current.dataset.parent));
      } else if (rows[index + 1]?.dataset.parent === current.dataset.explorerKey) {
        moveTo(rows[index + 1]);
      }
      return;
    }
    // Enter mantém a ação nativa do botão em foco.
    if (e.key.length !== 1 || e.key === ' ') return;
    e.preventDefault();
    const category = current?.dataset.category;
    const objects = Array.from(tree.querySelectorAll<HTMLButtonElement>('[data-object]')).filter(
      (item) => category ? item.dataset.category === category : item.dataset.db === (current?.dataset.db ?? activeDbId)
    );
    const now = performance.now();
    const result = resolveTypeAheadTarget(
      objects.map((item) => item.dataset.object!),
      current ? objects.indexOf(current) : -1,
      e.key, { buffer: prefix, lastKeyAt: lastKeyAt.current }, now
    );
    lastKeyAt.current = now;
    window.clearTimeout(prefixTimer.current);
    prefixTimer.current = window.setTimeout(() => setPrefix(''), 1000);
    setPrefix(result.nextBuffer);
    if (result.matched) moveTo(objects[result.nextIndex]);
  };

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

      // F5 refreshes metadata of the active connected Firebird database (and blocks Electron page reload)
      if (e.key === 'F5' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
        if (document.querySelector('[role="dialog"], [aria-modal="true"]')) return;
        const activeTarget = databases.find((d) => d.id === activeDbId && d.connected);
        if (activeTarget && onRefreshMetadata) {
          e.preventDefault();
          onRefreshMetadata(activeTarget.id);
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

      if (e.key === 'Escape' && filter && (isInsideSidebar || target === document.body)) {
        e.preventDefault();
        setFilter('');
        return;
      }

      if (e.key === 'Backspace' && filter && isInsideSidebar && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        focusFilterWithValue(filter.slice(0, -1));
        return;
      }
    };

    window.addEventListener('keydown', onWindowKeyDown);
    return () => window.removeEventListener('keydown', onWindowKeyDown);
  }, [activeDbId, contextMenu, databases, filter, onRefreshMetadata, focusFilterWithValue]);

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

  const openPositionedMenu = (
    e: React.MouseEvent,
    menuW: number,
    menuH: number,
    build: (x: number, y: number) => ExplorerContextMenu
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const x = Math.max(8, Math.min(e.clientX, window.innerWidth - menuW - 8));
    const y = Math.max(8, Math.min(e.clientY, window.innerHeight - menuH - 8));
    setContextMenu(build(x, y));
  };

  const renderInlineFolderCreateRow = (parentId: string | null) => {
    if (creatingFolderParent !== parentId) return null;
    return (
      <div className="flex items-center gap-1 px-1.5 py-1 rounded bg-white dark:bg-slate-950 border border-blue-500/80 shadow-xs">
        <FolderPlus className="w-3.5 h-3.5 text-amber-500 shrink-0" />
        <input
          autoFocus
          type="text"
          value={newFolderName}
          onChange={(e) => setNewFolderName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitCreateFolder();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              setCreatingFolderParent(false);
              setNewFolderName('');
            }
          }}
          placeholder={parentId ? 'Nome da subpasta...' : 'Nome da pasta...'}
          aria-label="Nome da nova pasta de bancos"
          className="flex-1 min-w-0 text-xs bg-transparent text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
        />
        <button
          type="button"
          onClick={commitCreateFolder}
          title="Criar pasta (Enter)"
          aria-label="Confirmar criação da pasta"
          className="p-0.5 rounded text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/60"
        >
          <Check className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => {
            setCreatingFolderParent(false);
            setNewFolderName('');
          }}
          title="Cancelar (Esc)"
          aria-label="Cancelar criação da pasta"
          className="p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  };

  const renderDatabaseEntry = (entry: (typeof dbEntries)[number]) => {
    const { db, categories, totalMatches, aliasMatches } = entry;
    if (normFilter && !aliasMatches && !(db.connected && totalMatches > 0)) {
      return null;
    }
    const isActive = db.id === activeDbId;
    const isConnecting = connectingDbId === db.id;
    const isOpen =
      (Boolean(normFilter) && db.connected && totalMatches > 0) ||
      (expandedDbs[db.id] ?? false);

    const envBorderClass =
      db.environment === 'PRODUCAO'
        ? db.connected
          ? 'border-l-red-600 dark:border-l-red-500'
          : 'border-l-red-400/50 dark:border-l-red-800/60'
        : db.environment === 'HOMOLOGACAO'
          ? db.connected
            ? 'border-l-amber-500 dark:border-l-amber-400'
            : 'border-l-amber-400/50 dark:border-l-amber-700/60'
          : db.connected
            ? 'border-l-emerald-500 dark:border-l-emerald-400'
            : 'border-l-slate-300 dark:border-l-slate-700';

    const rowStateClass = isConnecting
      ? 'bg-blue-50/95 dark:bg-blue-950/55 text-blue-800 dark:text-blue-200 font-semibold ring-1 ring-blue-400/50 dark:ring-blue-600/50'
      : db.connected
        ? isActive
          ? 'bg-emerald-100/90 dark:bg-emerald-950/75 text-emerald-950 dark:text-emerald-100 font-semibold ring-1 ring-emerald-500/50 dark:ring-emerald-500/40'
          : 'bg-emerald-50/75 dark:bg-emerald-950/35 text-emerald-900 dark:text-emerald-200 hover:bg-emerald-100/80 dark:hover:bg-emerald-950/55 font-semibold'
        : isActive
          ? 'bg-slate-200/75 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300 font-medium'
          : 'text-slate-500 dark:text-slate-400 hover:bg-slate-200/50 dark:hover:bg-slate-800/50 hover:text-slate-700 dark:hover:text-slate-200 font-normal';

    const fullDbPath = `${db.server || 'localhost'}:${db.port || 3050}/${db.filePath || db.alias}`;
    const dbTooltip = `${db.alias}\nCaminho: ${fullDbPath}\nStatus: ${
      isConnecting
        ? 'Conectando...'
        : db.connected
          ? 'Conectado'
          : 'Desconectado (duplo clique para conectar)'
    }\nAmbiente: ${db.environment || 'DESENVOLVIMENTO'} · Dialect ${db.dialect} · ${db.charset}`;

    return (
      <div key={db.id} className="space-y-px">
        {/* Database Node (draggable into folders; double-click connects when disconnected) */}
        <div
          draggable
          onDragStart={(e) => {
            e.dataTransfer.setData('text/x-ibforge-db', db.id);
            e.dataTransfer.effectAllowed = 'move';
            setDraggedDbId(db.id);
          }}
          onDragEnd={() => {
            setDraggedDbId(null);
            setDropTargetFolderId(null);
          }}
          onContextMenu={(e) =>
            openPositionedMenu(e, 248, 340, (x, y) => ({ kind: 'DB', x, y, dbId: db.id }))
          }
          title={dbTooltip}
          className={`group flex items-center justify-between gap-0.5 px-1 py-[3px] rounded text-[11px] leading-[15px] transition-colors border-l-2 select-none ${
            draggedDbId === db.id ? 'opacity-50' : ''
          } ${envBorderClass} ${rowStateClass}`}
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              toggleDb(db.id);
            }}
            aria-label={isOpen ? `Recolher ${db.alias}` : `Expandir ${db.alias}`}
            className="p-0.5 -ml-0.5 rounded hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
          >
            {isOpen ? (
              <ChevronDown
                className={`w-3 h-3 shrink-0 ${
                  db.connected ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'
                }`}
              />
            ) : (
              <ChevronRight
                className={`w-3 h-3 shrink-0 ${
                  db.connected ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'
                }`}
              />
            )}
          </button>
          <button
            type="button"
            role="treeitem"
            data-explorer-key={`db:${db.id}`}
            data-parent={db.folderId ? `folder:${db.folderId}` : undefined}
            data-db={db.id}
            aria-expanded={db.connected ? isOpen : undefined}
            onClick={() => {
              if (db.connected) {
                toggleDb(db.id);
              } else {
                onSelectDb(db.id);
              }
            }}
            onDoubleClick={(e) => {
              e.preventDefault();
              if (!db.connected && !isConnecting) {
                onSelectDb(db.id);
                onToggleConnect(db.id);
              }
            }}
            title={dbTooltip}
            className="flex items-center gap-1 min-w-0 flex-1 text-left"
          >
            {isConnecting || sessionHealthMap?.[db.id]?.status === 'RECONNECTING' ? (
              <Loader2 className="w-3 h-3 shrink-0 text-blue-600 dark:text-blue-400 animate-spin" />
            ) : (
              <span className="relative shrink-0 flex items-center">
                <Database
                  className={`w-3 h-3 shrink-0 ${
                    sessionHealthMap?.[db.id]?.status === 'DEGRADED'
                      ? 'text-amber-600 dark:text-amber-400'
                      : db.connected
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-slate-400 dark:text-slate-500'
                  }`}
                />
                {db.connected && (
                  <span
                    aria-hidden="true"
                    className={`absolute -bottom-0.5 -right-0.5 w-1.5 h-1.5 rounded-full ring-1 ring-white dark:ring-slate-900 ${
                      sessionHealthMap?.[db.id]?.status === 'DEGRADED'
                        ? 'bg-amber-500'
                        : 'bg-emerald-500'
                    }`}
                  />
                )}
              </span>
            )}
            <span className="min-w-0 flex-1 flex flex-col">
              <span className="truncate font-mono text-[11px] leading-tight">
                {renderHighlightedName(db.alias, normFilter)}
              </span>
              {db.filePath && db.filePath !== db.alias && (
                <span className="truncate font-mono text-[9.5px] leading-tight text-slate-400 dark:text-slate-500 font-normal">
                  {db.server ? `${db.server}:` : ''}
                  {db.filePath}
                </span>
              )}
            </span>
            {sessionHealthMap?.[db.id]?.status === 'RECONNECTING' ? (
              <span className="text-[9.5px] font-sans font-medium text-amber-700 dark:text-amber-300 shrink-0">
                Reconect...
              </span>
            ) : isConnecting ? (
              <span className="text-[9.5px] font-sans font-medium text-blue-600 dark:text-blue-400 shrink-0">
                Conect...
              </span>
            ) : null}
          </button>
          {sessionHealthMap?.[db.id]?.status === 'DEGRADED' && onReconnectDb && (
            <button
              type="button"
              data-testid={`explorer-reconnect-${db.id}`}
              onClick={(e) => {
                e.stopPropagation();
                onReconnectDb(db.id);
              }}
              title={sessionHealthMap[db.id]?.reason || 'Sessão interrompida — clique para reconectar'}
              className="px-1 py-0.5 text-[9.5px] font-semibold bg-amber-100 dark:bg-amber-950/80 text-amber-800 dark:text-amber-200 border border-amber-300 dark:border-amber-700 hover:bg-amber-200 dark:hover:bg-amber-900/70 rounded shrink-0 flex items-center gap-0.5"
            >
              <AlertTriangle className="w-2.5 h-2.5" aria-hidden="true" />
              Reconectar
            </button>
          )}
          <div className="flex items-center shrink-0">
            {db.connected && onRefreshMetadata && (
              <button
                type="button"
                disabled={refreshingDbId === db.id}
                onClick={() => onRefreshMetadata(db.id)}
                aria-label={`Atualizar metadados de ${db.alias}`}
                title="Atualizar metadados (F5)"
                className="hidden group-hover:inline-flex group-focus-within:inline-flex p-0.5 rounded text-emerald-700/75 dark:text-emerald-400/80 hover:text-emerald-900 dark:hover:text-emerald-200 hover:bg-emerald-200/60 dark:hover:bg-emerald-900/50 disabled:opacity-70"
              >
                <RefreshCw
                  className={`w-3 h-3 ${refreshingDbId === db.id ? 'animate-spin' : ''}`}
                />
              </button>
            )}
            <button
              type="button"
              onClick={() => onEditDb(db.id)}
              aria-label={`Editar conexão ${db.alias}`}
              title="Editar conexão"
              className="hidden group-hover:inline-flex group-focus-within:inline-flex p-0.5 rounded text-slate-400 hover:text-blue-700 dark:hover:text-blue-400 hover:bg-slate-200/70 dark:hover:bg-slate-700"
            >
              <Pencil className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => onDeleteDb(db.id)}
              aria-label={`Remover conexão ${db.alias}`}
              title="Remover conexão (não apaga o arquivo)"
              className="hidden group-hover:inline-flex group-focus-within:inline-flex p-0.5 rounded text-slate-400 hover:text-red-700 dark:hover:text-red-400 hover:bg-slate-200/70 dark:hover:bg-slate-700"
            >
              <Trash2 className="w-3 h-3" />
            </button>
            <button
              type="button"
              disabled={isConnecting}
              onClick={() => onToggleConnect(db.id)}
              aria-label={
                isConnecting
                  ? `Conectando ${db.alias}`
                  : db.connected
                    ? `Desconectar ${db.alias}`
                    : `Conectar ${db.alias}`
              }
              title={
                isConnecting
                  ? 'Conectando...'
                  : db.connected
                    ? 'Desconectar'
                    : 'Conectar (ou duplo clique no banco)'
              }
              className="p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-700 disabled:opacity-80 disabled:cursor-wait"
            >
              {isConnecting ? (
                <Loader2 className="w-3 h-3 text-blue-600 dark:text-blue-400 animate-spin" />
              ) : db.connected ? (
                <Plug className="w-3 h-3 text-emerald-700 dark:text-emerald-400" />
              ) : (
                <Unplug className="w-3 h-3 opacity-60 group-hover:opacity-100" />
              )}
            </button>
          </div>
        </div>

        {/* Object Categories */}
        {isOpen && db.connected && (
          <div className="pl-2.5 space-y-px">
            {categories.map((cat) => {
              const filteredItems = cat.filteredItems;
              const nodeKey = `${db.id}:${cat.key}`;
              const nodeOpen = normFilter ? filteredItems.length > 0 : expandedNodes[nodeKey] ?? false;

              return (
                <div key={cat.key}>
                  <div className="group flex items-center justify-between px-1 py-[2px] rounded text-[11px] leading-[15px] text-slate-700 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800/60">
                    <button
                      type="button"
                      role="treeitem"
                      data-explorer-key={nodeKey}
                      data-category={nodeKey}
                      data-parent={`db:${db.id}`}
                      aria-expanded={nodeOpen}
                      onClick={() => toggleNode(nodeKey)}
                      title={`${cat.label} (${filteredItems.length})`}
                      className="flex items-center gap-1 flex-1 min-w-0 text-left"
                    >
                      {nodeOpen ? (
                        <ChevronDown className="w-3 h-3 shrink-0 text-slate-400" />
                      ) : (
                        <ChevronRight className="w-3 h-3 shrink-0 text-slate-400" />
                      )}
                      <span aria-hidden="true" className="shrink-0">{cat.icon}</span>
                      <span className="truncate font-medium">{cat.label}</span>
                      <span className="text-[10px] font-mono tabular-nums text-slate-400 ml-0.5 shrink-0">
                        ({filteredItems.length})
                      </span>
                    </button>
                    <div className="flex items-center gap-0.5 shrink-0">
                      {onRefreshCategory && cat.key !== 'SYSTEM_TABLE' && (
                        <button
                          type="button"
                          aria-label={`Atualizar ${cat.label} em ${db.alias}`}
                          title={`Atualizar apenas ${cat.label}`}
                          onClick={() => {
                            setRefreshingCatKey(nodeKey);
                            onRefreshCategory(db.id, cat.key);
                            window.setTimeout(
                              () => setRefreshingCatKey((cur) => (cur === nodeKey ? null : cur)),
                              700
                            );
                          }}
                          className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-0.5 rounded text-slate-500 hover:text-emerald-700 dark:hover:text-emerald-400 hover:bg-slate-200 dark:hover:bg-slate-700 transition-opacity"
                        >
                          <RefreshCw
                            className={`w-2.5 h-2.5 ${refreshingCatKey === nodeKey ? 'animate-spin' : ''}`}
                          />
                        </button>
                      )}
                      {cat.creatable && (
                        <button
                          type="button"
                          aria-label={`Novo ${cat.label} em ${db.alias}`}
                          title={`Novo ${cat.label}`}
                          onClick={() => onCreateObject(db.id, cat.key)}
                          className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-0.5 rounded text-slate-500 hover:text-blue-700 dark:hover:text-blue-400 hover:bg-slate-200 dark:hover:bg-slate-700 transition-opacity"
                        >
                          <Plus className="w-2.5 h-2.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {nodeOpen && (
                    <div className="pl-3 py-px space-y-px border-l border-slate-200/70 dark:border-slate-800/80 ml-2">
                      {filteredItems.length === 0 ? (
                        <div className="px-1.5 py-0.5 text-[10px] text-slate-400 italic">
                          Nenhum item
                        </div>
                      ) : (
                        filteredItems.map((it) => {
                          const itemKey = `${db.id}:${cat.key}:${it.name}`;
                          const isKeyboardSelected = activeMatchKey === itemKey;
                          const isTable = cat.key === 'TABLE';
                          const tableExpanded = isTable && Boolean(expandedTables[itemKey]);
                          const tableMeta = isTable
                            ? db.tables.find((t) => t.name === it.name)
                            : undefined;
                          const tableTriggers = isTable
                            ? db.triggers.filter((tr) => tr.tableName === it.name)
                            : [];
                          const itemTooltip = it.sub
                            ? `${it.name} (${cat.label} · ${it.sub}) — ${db.alias}`
                            : `${it.name} (${cat.label}) — ${db.alias}`;

                          return (
                            <div key={it.name}>
                              <div className="flex items-center gap-0.5">
                                {isTable && (
                                  <button
                                    type="button"
                                    aria-label={
                                      tableExpanded
                                        ? `Recolher estrutura de ${it.name}`
                                        : `Expandir estrutura de ${it.name}`
                                    }
                                    onClick={() =>
                                      setExpandedTables((prev) => ({
                                        ...prev,
                                        [itemKey]: !prev[itemKey],
                                      }))
                                    }
                                    className="p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded shrink-0"
                                  >
                                    {tableExpanded ? (
                                      <ChevronDown className="w-2.5 h-2.5" />
                                    ) : (
                                      <ChevronRight className="w-2.5 h-2.5" />
                                    )}
                                  </button>
                                )}
                                <button
                                  ref={(el) => {
                                    if (el) itemRefs.current.set(itemKey, el);
                                    else itemRefs.current.delete(itemKey);
                                  }}
                                  type="button"
                                  role="treeitem"
                                  data-explorer-key={itemKey}
                                  data-parent={nodeKey}
                                  data-category={nodeKey}
                                  data-db={db.id}
                                  data-object={it.name}
                                  aria-expanded={isTable ? tableExpanded : undefined}
                                  title={itemTooltip}
                                  onClick={() => openMatchItem(db.id, cat.key, it.name)}
                                  onDoubleClick={() => openMatchItem(db.id, cat.key, it.name)}
                                  onContextMenu={(e) =>
                                    openPositionedMenu(e, 236, 276, (x, y) => ({
                                      kind: 'OBJECT',
                                      x,
                                      y,
                                      dbId: db.id,
                                      category: cat.key,
                                      objectName: it.name,
                                    }))
                                  }
                                  className={`flex-1 min-w-0 px-1.5 py-[2px] rounded text-left text-[11px] leading-[15px] font-mono flex items-center justify-between gap-1.5 transition-colors ${
                                    isKeyboardSelected
                                      ? 'bg-blue-100 dark:bg-blue-900/70 text-blue-900 dark:text-blue-100 ring-1 ring-blue-500/60'
                                      : 'text-slate-700 dark:text-slate-300 hover:bg-blue-50 dark:hover:bg-blue-950/60 hover:text-blue-800 dark:hover:text-blue-200'
                                  }`}
                                >
                                  <span className="truncate">
                                    {renderHighlightedName(it.name, normFilter)}
                                  </span>
                                  {it.sub && (
                                    <span className="text-[9.5px] tabular-nums text-slate-400 dark:text-slate-500 shrink-0">
                                      {it.sub}
                                    </span>
                                  )}
                                </button>
                              </div>

                              {/* Inline Table Sub-nodes: Colunas, Restrições, Índices, Triggers (#65) */}
                              {tableExpanded && tableMeta && (
                                <div className="pl-5 py-1 space-y-1 text-[11px] border-l border-slate-200 dark:border-slate-800 ml-2">
                                  <div>
                                    <div className="text-[10px] font-sans font-semibold uppercase tracking-wide text-slate-400 px-1">
                                      Colunas ({tableMeta.columns.length})
                                    </div>
                                    <div className="space-y-0.5 pl-1">
                                      {tableMeta.columns.map((col) => (
                                        <div
                                          key={col.name}
                                          className="flex items-center justify-between gap-1 px-1 py-0.5 rounded font-mono text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60"
                                        >
                                          <span className="truncate flex items-center gap-1">
                                            {col.primaryKey && (
                                              <span className="text-[9px] font-sans font-bold text-amber-600 dark:text-amber-400">
                                                PK
                                              </span>
                                            )}
                                            <span className="truncate">{col.name}</span>
                                          </span>
                                          <span className="text-[10px] text-slate-400 shrink-0">
                                            {col.dataType}
                                          </span>
                                        </div>
                                      ))}
                                    </div>
                                  </div>

                                  {tableMeta.indices.length > 0 && (
                                    <div>
                                      <div className="text-[10px] font-sans font-semibold uppercase tracking-wide text-slate-400 px-1">
                                        Índices ({tableMeta.indices.length})
                                      </div>
                                      <div className="space-y-0.5 pl-1">
                                        {tableMeta.indices.map((idx) => (
                                          <div
                                            key={idx.name}
                                            className="flex items-center justify-between gap-1 px-1 py-0.5 font-mono text-slate-600 dark:text-slate-400"
                                          >
                                            <span className="truncate">{idx.name}</span>
                                            {!idx.active && (
                                              <span className="text-[9px] text-amber-600">inativo</span>
                                            )}
                                          </div>
                                        ))}
                                      </div>
                                    </div>
                                  )}

                                  {tableTriggers.length > 0 && (
                                    <div>
                                      <div className="text-[10px] font-sans font-semibold uppercase tracking-wide text-slate-400 px-1">
                                        Triggers ({tableTriggers.length})
                                      </div>
                                      <div className="space-y-0.5 pl-1">
                                        {tableTriggers.map((tr) => (
                                          <button
                                            key={tr.name}
                                            type="button"
                                            onClick={() => onOpenObject(db.id, 'TRIGGER', tr.name)}
                                            className="w-full flex items-center justify-between gap-1 px-1 py-0.5 rounded text-left font-mono text-slate-600 dark:text-slate-400 hover:bg-blue-50 dark:hover:bg-blue-950/50"
                                          >
                                            <span className="truncate">{tr.name}</span>
                                            {!tr.active && (
                                              <span className="text-[9px] text-amber-600">inativa</span>
                                            )}
                                          </button>
                                        ))}
                                      </div>
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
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
          <div className="pl-6 py-1.5 text-[11px] text-slate-400 flex items-center gap-1.5">
            {isConnecting ? (
              <>
                <Loader2 className="w-3 h-3 text-blue-600 dark:text-blue-400 animate-spin shrink-0" />
                <span className="text-blue-600 dark:text-blue-400">Conectando ao Firebird...</span>
              </>
            ) : (
              <>
                Desconectado.{' '}
                <button
                  type="button"
                  onClick={() => onToggleConnect(db.id)}
                  className="text-blue-700 dark:text-blue-400 underline"
                >
                  Conectar agora
                </button>
              </>
            )}
          </div>
        )}
      </div>
    );
  };

  const renderFolderNode = (folder: DatabaseFolder, depth = 0): React.ReactNode => {
    const childFolders = folderTreeStats.childrenByParent.get(folder.id) || [];
    const directDbs = folderTreeStats.dbsByFolder.get(folder.id) || [];
    const dbCount = folderTreeStats.dbCountByFolder.get(folder.id) || 0;
    const hasMatch = folderTreeStats.hasMatchByFolder.get(folder.id) || false;

    if (normFilter && !hasMatch) return null;

    const isOpen = normFilter
      ? hasMatch
      : (expandedFolders[folder.id] ?? true);
    const isDropTarget = dropTargetFolderId === folder.id;
    const isRenaming = renamingFolderId === folder.id;
    const folderColorCls = getFolderIconColor(folder.color);

    return (
      <div key={folder.id} className="space-y-px">
        <div
          onDragOver={(e) => {
            if (!draggedDbId) return;
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = 'move';
            if (dropTargetFolderId !== folder.id) setDropTargetFolderId(folder.id);
          }}
          onDragLeave={(e) => {
            e.stopPropagation();
            if (dropTargetFolderId === folder.id) setDropTargetFolderId(null);
          }}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            const droppedId = e.dataTransfer.getData('text/x-ibforge-db') || draggedDbId;
            if (droppedId) {
              onMoveDbToFolder(droppedId, folder.id);
              setExpandedFolders((prev) => ({ ...prev, [folder.id]: true }));
            }
            setDraggedDbId(null);
            setDropTargetFolderId(null);
          }}
          onContextMenu={(e) =>
            openPositionedMenu(e, 224, 240, (x, y) => ({ kind: 'FOLDER', x, y, folderId: folder.id }))
          }
          title={`${folder.name} (${dbCount} banco${dbCount === 1 ? '' : 's'})`}
          className={`group flex items-center justify-between px-1 py-[2px] rounded text-[11px] leading-[15px] transition-colors ${
            isDropTarget
              ? 'bg-blue-100/90 dark:bg-blue-900/60 ring-1 ring-blue-500 text-blue-900 dark:text-blue-100'
              : 'text-slate-700 dark:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800/60'
          }`}
        >
          {isRenaming ? (
            <div className="flex items-center gap-1 flex-1 min-w-0">
              <FolderOpen className={`w-3 h-3 shrink-0 ${folderColorCls}`} />
              <input
                autoFocus
                type="text"
                value={renameFolderDraft}
                onChange={(e) => setRenameFolderDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitRenameFolder();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    setRenamingFolderId(null);
                  }
                }}
                onBlur={commitRenameFolder}
                aria-label="Renomear pasta"
                className="flex-1 min-w-0 px-1 py-0.5 text-[11px] bg-white dark:bg-slate-950 border border-blue-500 rounded text-slate-900 dark:text-slate-100 focus:outline-none"
              />
            </div>
          ) : (
            <>
              <button
                type="button"
                role="treeitem"
                data-explorer-key={`folder:${folder.id}`}
                data-parent={folder.parentId ? `folder:${folder.parentId}` : undefined}
                aria-expanded={isOpen}
                onClick={() => toggleFolder(folder.id)}
                className="flex items-center gap-1 min-w-0 flex-1 text-left"
              >
                {isOpen ? (
                  <ChevronDown className="w-3 h-3 shrink-0 text-slate-400" />
                ) : (
                  <ChevronRight className="w-3 h-3 shrink-0 text-slate-400" />
                )}
                {isOpen ? (
                  <FolderOpen className={`w-3 h-3 shrink-0 ${folderColorCls}`} />
                ) : (
                  <Folder className={`w-3 h-3 shrink-0 ${folderColorCls}`} />
                )}
                <span className="truncate font-semibold text-[11px]">
                  {renderHighlightedName(folder.name, normFilter)}
                </span>
                <span className="text-[9.5px] font-mono tabular-nums text-slate-400 shrink-0">
                  ({dbCount})
                </span>
              </button>
              <div className="hidden group-hover:flex group-focus-within:flex items-center shrink-0">
                <button
                  type="button"
                  onClick={() => onRegisterDb(folder.id)}
                  title={`Registrar banco em "${folder.name}"`}
                  aria-label={`Registrar banco na pasta ${folder.name}`}
                  className="p-0.5 rounded text-slate-400 hover:text-blue-700 dark:hover:text-blue-400 hover:bg-slate-200 dark:hover:bg-slate-700"
                >
                  <Plus className="w-2.5 h-2.5" />
                </button>
                {depth < 3 && (
                  <button
                    type="button"
                    onClick={() => startCreatingFolder(folder.id)}
                    title={`Criar subpasta em "${folder.name}"`}
                    aria-label={`Criar subpasta em ${folder.name}`}
                    className="p-0.5 rounded text-slate-400 hover:text-amber-600 dark:hover:text-amber-400 hover:bg-slate-200 dark:hover:bg-slate-700"
                  >
                    <FolderPlus className="w-2.5 h-2.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => startRenamingFolder(folder)}
                  title="Renomear pasta"
                  aria-label={`Renomear pasta ${folder.name}`}
                  className="p-0.5 rounded text-slate-400 hover:text-blue-700 dark:hover:text-blue-400 hover:bg-slate-200 dark:hover:bg-slate-700"
                >
                  <Pencil className="w-2.5 h-2.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteFolder(folder.id)}
                  title="Excluir pasta (os bancos são movidos para fora sem apagar)"
                  aria-label={`Excluir pasta ${folder.name}`}
                  className="p-0.5 rounded text-slate-400 hover:text-red-700 dark:hover:text-red-400 hover:bg-slate-200 dark:hover:bg-slate-700"
                >
                  <Trash2 className="w-2.5 h-2.5" />
                </button>
              </div>
            </>
          )}
        </div>

        {isOpen && (
          <div className="pl-2 ml-1.5 border-l border-slate-200/80 dark:border-slate-800 space-y-px">
            {renderInlineFolderCreateRow(folder.id)}
            {childFolders.map((cf) => renderFolderNode(cf, depth + 1))}
            {directDbs.map((entry) => renderDatabaseEntry(entry))}
            {childFolders.length === 0 && directDbs.length === 0 && creatingFolderParent !== folder.id && (
              <div className="px-1.5 py-0.5 text-[10px] text-slate-400 italic">
                Pasta vazia — arraste um banco ou clique em +
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  const rootFolders = folderTreeStats.childrenByParent.get('__ROOT__') || [];
  const rootDbs = folderTreeStats.dbsByFolder.get('__ROOT__') || [];
  const draggedDb = draggedDbId ? databases.find((d) => d.id === draggedDbId) : null;

  return (
    <aside
      ref={sidebarRef}
      tabIndex={-1}
      aria-label="Explorador de Banco de Dados"
      style={width ? { width: `${width}px` } : undefined}
      className={`${width ? '' : 'w-64 lg:w-72 '}shrink-0 h-full flex flex-col bg-slate-50 dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 select-none focus:outline-none`}
    >
      {/* Explorer Header */}
      <div className="px-2 py-1.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-1">
        <span className="font-display text-[11px] font-semibold text-slate-800 dark:text-slate-200 tracking-tight truncate">
          {activeSidebarView === 'FAVORITES'
            ? 'Favoritas'
            : activeSidebarView === 'HISTORY'
            ? 'Histórico SQL'
            : 'Explorer'}
        </span>
        <div className="flex items-center gap-0.5 shrink-0">
          {onExportConnections && (
            <button
              type="button"
              onClick={onExportConnections}
              aria-label="Exportar conexões em JSON"
              title="Exportar conexões e pastas em JSON (sem senhas)"
              className="p-1 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-slate-800 rounded transition-colors"
            >
              <Download className="w-3 h-3" aria-hidden="true" />
            </button>
          )}
          {onImportConnections && (
            <button
              type="button"
              onClick={onImportConnections}
              aria-label="Importar conexões de JSON"
              title="Importar conexões e pastas de JSON"
              className="p-1 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-slate-800 rounded transition-colors"
            >
              <Upload className="w-3 h-3" aria-hidden="true" />
            </button>
          )}
          {onImportIbexpert && (
            <button
              type="button"
              onClick={onImportIbexpert}
              aria-label="Importar bancos cadastrados no IBExpert"
              title="Importar bancos cadastrados no IBExpert"
              className="p-1 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-slate-800 rounded transition-colors"
            >
              <RefreshCw className="w-3 h-3" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              onChangeSidebarView?.('EXPLORER');
              startCreatingFolder(null);
            }}
            aria-label="Criar nova pasta de bancos"
            title="Nova Pasta de Bancos (Database Folder)"
            className="p-1 text-amber-600 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/50 rounded transition-colors"
          >
            <FolderPlus className="w-3 h-3" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => {
              onChangeSidebarView?.('EXPLORER');
              onRegisterDb(undefined);
            }}
            aria-label="Registrar novo banco de dados"
            title="Registrar / Criar Banco (.FDB)"
            className="px-1.5 py-0.5 text-[10.5px] font-medium text-blue-700 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/60 rounded flex items-center gap-0.5 transition-colors whitespace-nowrap"
          >
            <Plus className="w-3 h-3" aria-hidden="true" />
            Novo
          </button>
        </div>
      </div>

      {/* Sidebar View Switcher (Conexões / Favoritas / Histórico) */}
      {(favoritesContent || historyContent) && onChangeSidebarView && (
        <div
          role="tablist"
          aria-label="Visão do painel lateral"
          className={`grid ${historyContent ? 'grid-cols-3' : 'grid-cols-2'} border-b border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-900/70 text-[10.5px] font-medium`}
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeSidebarView === 'EXPLORER'}
            onClick={() => onChangeSidebarView('EXPLORER')}
            className={`py-1 px-1 flex items-center justify-center gap-1 border-b-2 transition-colors ${
              activeSidebarView === 'EXPLORER'
                ? 'border-blue-600 text-blue-700 dark:text-blue-400 bg-white dark:bg-slate-950/80'
                : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Database className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
            <span className="truncate">Conexões</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeSidebarView === 'FAVORITES'}
            onClick={() => onChangeSidebarView('FAVORITES')}
            className={`py-1 px-1 flex items-center justify-center gap-1 border-b-2 transition-colors ${
              activeSidebarView === 'FAVORITES'
                ? 'border-amber-500 text-amber-700 dark:text-amber-400 bg-white dark:bg-slate-950/80'
                : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Star className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
            <span className="truncate">Favoritas</span>
            {savedQueriesCount > 0 && (
              <span className="font-mono text-[9.5px] tabular-nums text-slate-400">({savedQueriesCount})</span>
            )}
          </button>
          {historyContent && (
            <button
              type="button"
              role="tab"
              data-testid="sidebar-tab-history"
              aria-selected={activeSidebarView === 'HISTORY'}
              onClick={() => onChangeSidebarView('HISTORY')}
              className={`py-1 px-1 flex items-center justify-center gap-1 border-b-2 transition-colors ${
                activeSidebarView === 'HISTORY'
                  ? 'border-emerald-600 text-emerald-700 dark:text-emerald-400 bg-white dark:bg-slate-950/80'
                  : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <History className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
              <span className="truncate">Histórico</span>
              {historyCount > 0 && (
                <span className="font-mono text-[9.5px] tabular-nums text-slate-400">({historyCount})</span>
              )}
            </button>
          )}
        </div>
      )}

      {activeSidebarView === 'FAVORITES' && favoritesContent ? (
        <div className="flex-1 min-h-0 flex flex-col">{favoritesContent}</div>
      ) : activeSidebarView === 'HISTORY' && historyContent ? (
        <div className="flex-1 min-h-0 flex flex-col">{historyContent}</div>
      ) : (
        <>
      {/* Filter & System Tables Toggle */}
      <div className="p-1.5 border-b border-slate-200 dark:border-slate-800 space-y-1">
        <div className="relative">
          <Search
            className="w-3 h-3 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            ref={filterInputRef}
            type="text"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={handleFilterInputKeyDown}
            placeholder="Filtrar objetos (Ctrl+E)..."
            title="Digite na árvore para saltar por prefixo ou pressione Ctrl+E para filtrar"
            aria-label="Filtrar objetos no Database Explorer"
            className="w-full pl-6.5 pr-11 py-1 text-[11px] bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-blue-600"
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
              className="absolute right-1 top-1/2 -translate-y-1/2 p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="w-3 h-3" />
            </button>
          ) : (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 px-1 py-px text-[8.5px] font-mono text-slate-400 bg-slate-100 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700 rounded"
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
        <label className="flex items-center gap-1.5 text-[10.5px] text-slate-600 dark:text-slate-400 cursor-pointer px-0.5">
          <input
            type="checkbox"
            checked={showSystemTables}
            onChange={(e) => setShowSystemTables(e.target.checked)}
            className="w-3 h-3 rounded border-slate-300 dark:border-slate-700 text-blue-700 focus:ring-blue-600"
          />
          Tabelas de Sistema (RDB$ / MON$)
        </label>
      </div>

      {prefix && (
        <div role="status" className="px-2 py-1 text-xs text-blue-700 dark:text-blue-300">
          Ir para: {prefix}
        </div>
      )}
      {/* Tree Content */}
      <div
        role="tree"
        aria-label="Objetos do banco"
        onKeyDown={handleTreeKeyDown}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) setPrefix('');
        }}
        tabIndex={0}
        onContextMenu={(e) => {
          if (e.target === e.currentTarget) {
            openPositionedMenu(e, 200, 100, (x, y) => ({ kind: 'ROOT', x, y }));
          }
        }}
        className="flex-1 overflow-y-auto px-1 py-1 space-y-0.5 [&_[data-explorer-key]:focus]:ring-2 [&_[data-explorer-key]:focus]:ring-inset [&_[data-explorer-key]:focus]:ring-blue-500"
      >
        {/* Root drop-zone banner when dragging a DB currently inside a folder */}
        {draggedDb && draggedDb.folderId && (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              if (dropTargetFolderId !== '__ROOT__') setDropTargetFolderId('__ROOT__');
            }}
            onDragLeave={() => {
              if (dropTargetFolderId === '__ROOT__') setDropTargetFolderId(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              const droppedId = e.dataTransfer.getData('text/x-ibforge-db') || draggedDbId;
              if (droppedId) onMoveDbToFolder(droppedId, undefined);
              setDraggedDbId(null);
              setDropTargetFolderId(null);
            }}
            className={`px-2 py-1.5 rounded border border-dashed text-[11px] text-center transition-colors ${
              dropTargetFolderId === '__ROOT__'
                ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-medium'
                : 'border-slate-300 dark:border-slate-700 text-slate-500 dark:text-slate-400'
            }`}
          >
            Soltar aqui para mover para a raiz (sem pasta)
          </div>
        )}

        {/* Inline new root folder input */}
        {renderInlineFolderCreateRow(null)}

        {/* Database Folders (IBExpert style) */}
        {rootFolders.map((folder) => renderFolderNode(folder, 0))}

        {/* Root-level databases (not assigned to any folder) */}
        {rootDbs.map((entry) => renderDatabaseEntry(entry))}
      </div>
        </>
      )}

      {/* Right-click Context Menus */}
      {contextMenu?.kind === 'ROOT' && (
        <div
          role="menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-50 w-52 py-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md shadow-xl text-xs"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              startCreatingFolder(null);
              setContextMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left text-slate-800 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-blue-950/60 flex items-center gap-2"
          >
            <FolderPlus className="w-3.5 h-3.5 text-amber-500" />
            Nova Pasta de Bancos
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onRegisterDb(undefined);
              setContextMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left text-slate-800 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-blue-950/60 flex items-center gap-2"
          >
            <Plus className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            Registrar Novo Banco
          </button>
        </div>
      )}

      {contextMenu?.kind === 'FOLDER' && (() => {
        const folder = folders.find((f) => f.id === contextMenu.folderId);
        if (!folder) return null;
        return (
          <div
            role="menu"
            style={{ left: contextMenu.x, top: contextMenu.y }}
            onClick={(e) => e.stopPropagation()}
            className="fixed z-50 w-56 py-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md shadow-xl text-xs"
          >
            <div className="px-3 py-1.5 border-b border-slate-100 dark:border-slate-800 text-[11px] font-semibold text-slate-500 dark:text-slate-400 truncate flex items-center gap-1.5">
              <Folder className={`w-3.5 h-3.5 shrink-0 ${getFolderIconColor(folder.color)}`} />
              <span className="truncate">{folder.name}</span>
            </div>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onRegisterDb(folder.id);
                setContextMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left text-slate-800 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-blue-950/60 flex items-center gap-2"
            >
              <Plus className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              Novo Banco nesta pasta
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                startCreatingFolder(folder.id);
                setContextMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left text-slate-800 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-blue-950/60 flex items-center gap-2"
            >
              <FolderPlus className="w-3.5 h-3.5 text-amber-500" />
              Nova Subpasta
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                startRenamingFolder(folder);
                setContextMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left text-slate-800 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-blue-950/60 flex items-center gap-2"
            >
              <Pencil className="w-3.5 h-3.5 text-slate-400" />
              Renomear pasta
            </button>
            <div className="px-3 py-1.5 border-y border-slate-100 dark:border-slate-800 my-1">
              <div className="text-[10px] text-slate-400 mb-1.5">Cor da pasta</div>
              <div className="flex items-center gap-2">
                {FOLDER_COLOR_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    title={opt.label}
                    aria-label={`Cor ${opt.label}`}
                    onClick={() => {
                      onChangeFolderColor(folder.id, opt.id);
                      setContextMenu(null);
                    }}
                    className={`w-4 h-4 rounded-full ${opt.dotCls} transition-transform hover:scale-110 ${
                      (folder.color || 'amber') === opt.id
                        ? 'ring-2 ring-offset-2 ring-blue-600 dark:ring-offset-slate-900'
                        : ''
                    }`}
                  />
                ))}
              </div>
            </div>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onDeleteFolder(folder.id);
                setContextMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 flex items-center gap-2"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Excluir pasta (manter bancos)
            </button>
          </div>
        );
      })()}

      {contextMenu?.kind === 'DB' && (() => {
        const db = databases.find((d) => d.id === contextMenu.dbId);
        if (!db) return null;
        return (
          <div
            role="menu"
            style={{ left: contextMenu.x, top: contextMenu.y }}
            onClick={(e) => e.stopPropagation()}
            className="fixed z-50 w-60 py-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md shadow-xl text-xs"
          >
            <div className="px-3 py-1.5 border-b border-slate-100 dark:border-slate-800 font-mono text-[11px] font-semibold text-slate-500 dark:text-slate-400 truncate">
              {db.alias}
            </div>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onToggleConnect(db.id);
                setContextMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left text-slate-800 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-blue-950/60 flex items-center gap-2"
            >
              {db.connected ? (
                <Unplug className="w-3.5 h-3.5 text-slate-400" />
              ) : (
                <Plug className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              )}
              {db.connected ? 'Desconectar' : 'Conectar'}
            </button>
            {db.connected && onRefreshMetadata && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onRefreshMetadata(db.id);
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left text-slate-800 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-blue-950/60 flex items-center justify-between gap-2"
              >
                <span className="flex items-center gap-2">
                  <RefreshCw className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  Atualizar metadados
                </span>
                <span className="font-mono text-[10px] text-slate-400">F5</span>
              </button>
            )}
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onEditDb(db.id);
                setContextMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left text-slate-800 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-blue-950/60 flex items-center gap-2"
            >
              <Pencil className="w-3.5 h-3.5 text-slate-400" />
              Editar conexão
            </button>
            {onDuplicateDb && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onDuplicateDb(db.id);
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left text-slate-800 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-blue-950/60 flex items-center gap-2"
              >
                <CopyPlus className="w-3.5 h-3.5 text-slate-400" />
                Duplicar conexão
              </button>
            )}
            {onRevealDbFolder && db.filePath && typeof window !== 'undefined' && window.ibforgeDesktop?.dialog?.revealInExplorer && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onRevealDbFolder(db.id);
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left text-slate-800 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-blue-950/60 flex items-center gap-2"
              >
                <FolderOpen className="w-3.5 h-3.5 text-amber-500" />
                Abrir pasta no Windows
              </button>
            )}

            <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
            <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400 flex items-center gap-1.5">
              <FolderInput className="w-3 h-3" />
              Mover para pasta
            </div>
            <div className="max-h-36 overflow-y-auto">
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onMoveDbToFolder(db.id, undefined);
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1 text-left text-slate-700 dark:text-slate-300 hover:bg-blue-50 dark:hover:bg-blue-950/60 flex items-center justify-between gap-2"
              >
                <span className="truncate italic">Raiz (sem pasta)</span>
                {!db.folderId && <Check className="w-3 h-3 text-blue-600 dark:text-blue-400 shrink-0" />}
              </button>
              {sortedFolders.map((f) => {
                const crumb = formatFolderBreadcrumb(f.id, folders) || f.name;
                return (
                  <button
                    key={f.id}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onMoveDbToFolder(db.id, f.id);
                      setExpandedFolders((prev) => ({ ...prev, [f.id]: true }));
                      setContextMenu(null);
                    }}
                    className="w-full px-3 py-1 text-left text-slate-700 dark:text-slate-300 hover:bg-blue-50 dark:hover:bg-blue-950/60 flex items-center justify-between gap-2"
                  >
                    <span className="flex items-center gap-1.5 min-w-0">
                      <Folder className={`w-3 h-3 shrink-0 ${getFolderIconColor(f.color)}`} />
                      <span className="truncate">{crumb}</span>
                    </span>
                    {db.folderId === f.id && (
                      <Check className="w-3 h-3 text-blue-600 dark:text-blue-400 shrink-0" />
                    )}
                  </button>
                );
              })}
            </div>

            <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onDeleteDb(db.id);
                setContextMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 flex items-center gap-2"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Remover conexão
            </button>
          </div>
        );
      })()}

      {contextMenu?.kind === 'OBJECT' && (() => {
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

            {contextMenu.category === 'TABLE' && onOpenCrudGenerator && (
              <button
                type="button"
                role="menuitem"
                data-testid="ctx-generate-crud"
                onClick={() => {
                  onOpenCrudGenerator(contextMenu.dbId, contextMenu.objectName);
                  setContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left text-slate-800 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-blue-950/60 flex items-center gap-2"
              >
                <Code2 className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                Gerar SQL CRUD...
              </button>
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

            {onDropObject &&
              contextMenu.category !== 'SYSTEM_TABLE' &&
              contextMenu.category !== 'USER' && (
                <>
                  <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onDropObject(contextMenu.dbId, contextMenu.category, contextMenu.objectName);
                      setContextMenu(null);
                    }}
                    className="w-full px-3 py-1.5 text-left text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 flex items-center gap-2 font-medium"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Excluir {getObjectCategoryLabel(contextMenu.category)} (DROP)
                  </button>
                </>
              )}
          </div>
        );
      })()}
    </aside>
  );
};
