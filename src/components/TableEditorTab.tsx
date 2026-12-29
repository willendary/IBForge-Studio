import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Plus,
  Trash2,
  Download,
  Copy,
  Check,
  Terminal,
  FileText,
  KeyRound,
  Save,
  X,
  Code2,
  RotateCcw,
  CheckCircle2,
  Eye,
  CopyPlus,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Filter,
  Undo2,
  Loader2,
  ShieldAlert,
  ArrowUp,
  ArrowDown,
  ExternalLink,
} from 'lucide-react';
import {
  ColumnDef,
  FirebirdDatabase,
  GrantDef,
  QueryResult,
  RowRecord,
  SqlValue,
  TableDef,
  TransactionState,
} from '../engine/types';
import { generateTableDDL, getTableDependencies } from '../engine/ddlGenerator';
import { quoteSqlName } from '../engine/sqlUtils';
import { quoteSqlIdentifier } from '../engine/databaseProfile';
import {
  buildAllGridDmlStatements,
  detectEditableGridTarget,
  formatCellForInput,
  formatTemporalDisplay,
  GridDmlStatement,
  InsertedDraftRow,
  isDateType,
  isNumericType,
  isTemporalType,
  isTimestampType,
  isTimeType,
  parseEditedCellInput,
  resolveDomainDataType,
  toFirebirdSqlLiteral,
  valuesAreEquivalent,
} from '../engine/gridEditEngine';
import { GridApplyOutcome } from './SqlEditorTab';
import { SqlCodeEditor } from './SqlCodeEditor';
import { downloadTextFile, rowsToCsv, rowsToSqlInserts } from '../utils/exportUtils';
import {
  desktopLoadDependencies,
  desktopReadBlob,
  DesktopBlobReadResponse,
} from '../engine/desktopFirebird';
import { sqlLiteral } from '../engine/sqlUtils';
import {
  computeNextGridPosition,
  handleSimpleGridScrollKeyDown,
  scrollCellIntoContainerView,
} from '../engine/dataGridNavigation';

interface TableEditorTabProps {
  db: FirebirdDatabase;
  table: TableDef;
  tx: TransactionState;
  onUpdateDb: (updater: (db: FirebirdDatabase) => FirebirdDatabase, traceMsg: string) => void;
  onOpenInSql: (sql: string, autoRun?: boolean) => void;
  onOpenCrudGenerator?: (tableName: string) => void;
  onOpenBlob: (title: string, value: string, onSave?: (next: string) => void) => void;
  onRunSql: (sql: string) => Promise<QueryResult>;
  onApplyGridDml: (
    statements: GridDmlStatement[],
    commitAfter: boolean
  ) => Promise<GridApplyOutcome>;
  onCommit: (retaining?: boolean) => Promise<void>;
  onRollback: (retaining?: boolean) => Promise<void>;
}

type TableSubTab =
  | 'FIELDS'
  | 'CONSTRAINTS'
  | 'INDICES'
  | 'TRIGGERS'
  | 'DATA'
  | 'DEPS'
  | 'GRANTS'
  | 'DDL';

type ActiveCellEdit =
  | { kind: 'EXISTING'; rowIndex: number; colName: string; value: string }
  | { kind: 'DRAFT'; tempId: string; colName: string; value: string };

type SelectedTableCell =
  | { kind: 'EXISTING'; rowIndex: number; colName: string }
  | { kind: 'DRAFT'; tempId: string; colName: string };

export const TableEditorTab: React.FC<TableEditorTabProps> = ({
  db,
  table,
  tx,
  onUpdateDb,
  onOpenInSql,
  onOpenCrudGenerator,
  onOpenBlob,
  onRunSql,
  onApplyGridDml,
  onCommit,
  onRollback,
}) => {
  const [activeTab, setActiveTab] = useState<TableSubTab>('FIELDS');
  const [dataSearch, setDataSearch] = useState('');
  const [copiedDdl, setCopiedDdl] = useState(false);
  const [copiedPreviewKey, setCopiedPreviewKey] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionInfo, setActionInfo] = useState<string | null>(null);

  // Add Column form
  const [addingCol, setAddingCol] = useState(false);
  const [newColName, setNewColName] = useState('');
  const [newColType, setNewColType] = useState('VARCHAR(80)');
  const [newColDomain, setNewColDomain] = useState('');
  const [newColNotNull, setNewColNotNull] = useState(false);
  const [newColDefault, setNewColDefault] = useState('');

  // Add Index form
  const [addingIdx, setAddingIdx] = useState(false);
  const [newIdxName, setNewIdxName] = useState('');
  const [newIdxCol, setNewIdxCol] = useState(table.columns[0]?.name || '');
  const [newIdxUnique, setNewIdxUnique] = useState(false);
  const [newIdxDesc, setNewIdxDesc] = useState(false);

  // Data tab pagination, deterministic ORDER BY, & visual SQL WHERE filter (#64)
  const [whereInput, setWhereInput] = useState('');
  const [appliedWhere, setAppliedWhere] = useState('');
  const [sortCol, setSortCol] = useState<string>('');
  const [sortDir, setSortDir] = useState<'ASC' | 'DESC'>('ASC');
  const [filterCol, setFilterCol] = useState(table.columns[0]?.name || '');
  const [filterOp, setFilterOp] = useState<'=' | '<>' | '>' | '<' | 'CONTAINING' | 'STARTING WITH' | 'IS NULL' | 'IS NOT NULL'>('CONTAINING');
  const [filterVal, setFilterVal] = useState('');
  const [pageSize, setPageSize] = useState(100);
  const [pageIndex, setPageIndex] = useState(0);
  const [loadedRows, setLoadedRows] = useState<RowRecord[]>(table.rows);
  const [hasCustomQuery, setHasCustomQuery] = useState(false);
  const [loadingData, setLoadingData] = useState(false);

  // Live binary BLOB inspector modal (#58, #64)
  const [binaryBlobModal, setBinaryBlobModal] = useState<{
    title: string;
    data: DesktopBlobReadResponse;
  } | null>(null);
  const [loadingBlobCell, setLoadingBlobCell] = useState<string | null>(null);

  // Live RDB$DEPENDENCIES (#65)
  const [liveDeps, setLiveDeps] = useState<{
    dependsOn: { objectName: string; objectType: string; fieldName?: string }[];
    usedBy: { objectName: string; objectType: string; fieldName?: string }[];
  } | null>(null);
  const [loadingLiveDeps, setLoadingLiveDeps] = useState(false);

  // Unified Grid Staging state (gridEditEngine)
  const [stagedUpdates, setStagedUpdates] = useState<Record<number, Record<string, SqlValue>>>({});
  const [insertedRows, setInsertedRows] = useState<InsertedDraftRow[]>([]);
  const [deletedRowIndices, setDeletedRowIndices] = useState<Set<number>>(new Set());
  const [activeCell, setActiveCell] = useState<ActiveCellEdit | null>(null);
  const [selectedCell, setSelectedCell] = useState<SelectedTableCell | null>(null);
  const [showDmlPreview, setShowDmlPreview] = useState(false);
  const [applyingDml, setApplyingDml] = useState(false);
  const gridScrollRef = useRef<HTMLDivElement | null>(null);

  const tableCellKeyOf = (cell: SelectedTableCell) =>
    cell.kind === 'DRAFT' ? `draft:${cell.tempId}:${cell.colName}` : `ex:${cell.rowIndex}:${cell.colName}`;

  const fkByColumn = useMemo(() => {
    const map = new Map<string, { refTable: string; refColumn: string }>();
    for (const c of table.constraints) {
      if (c.type === 'FOREIGN KEY' && c.refTable && c.columns.length > 0) {
        c.columns.forEach((col, i) => {
          const refCol = c.refColumns?.[i] || c.refColumns?.[0] || col;
          map.set(col, { refTable: c.refTable!, refColumn: refCol });
        });
      }
    }
    return map;
  }, [table.constraints]);

  // Keep loadedRows synced with table.rows when user hasn't run a custom WHERE/page query
  useEffect(() => {
    if (!hasCustomQuery) {
      setLoadedRows(table.rows);
    }
  }, [table.rows, hasCustomQuery]);

  // Reset per-table state when switching tables
  useEffect(() => {
    setNewIdxCol(table.columns[0]?.name || '');
    setFilterCol(table.columns[0]?.name || '');
    setFilterVal('');
    setWhereInput('');
    setAppliedWhere('');
    setSortCol('');
    setSortDir('ASC');
    setPageIndex(0);
    setHasCustomQuery(false);
    setLoadedRows(table.rows);
    setStagedUpdates({});
    setInsertedRows([]);
    setDeletedRowIndices(new Set());
    setActiveCell(null);
    setSelectedCell(null);
    setShowDmlPreview(false);
    setActionError(null);
    setActionInfo(null);
    setLiveDeps(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [table.name, db.id]);

  // Auto-load real RDB$DEPENDENCIES when opening DEPS tab on a connected database (#65)
  useEffect(() => {
    if (activeTab !== 'DEPS' || !db.connected) return;
    let cancelled = false;
    setLoadingLiveDeps(true);
    void desktopLoadDependencies(db.id, table.name).then((res) => {
      if (cancelled) return;
      if (res.ok) {
        setLiveDeps({
          dependsOn: res.dependsOn || [],
          usedBy: res.usedBy || [],
        });
      }
      setLoadingLiveDeps(false);
    });
    return () => {
      cancelled = true;
    };
  }, [activeTab, db.connected, db.id, table.name]);

  const runSqlOrReport = async (sql: string): Promise<boolean> => {
    const result = await onRunSql(sql);
    if (!result.success) {
      setActionError(result.error || 'Falha ao executar o comando no Firebird.');
      return false;
    }
    setActionError(null);
    return true;
  };

  const buildSelectSql = (
    whereClause: string,
    limit: number,
    page: number,
    orderCol = sortCol,
    orderDir = sortDir
  ) => {
    const skip = Math.max(0, page * limit);
    const trimmedWhere = whereClause.trim();
    const skipPart = skip > 0 ? ` SKIP ${skip}` : '';
    const wherePart = trimmedWhere ? ` WHERE ${trimmedWhere}` : '';
    const pkCols = table.columns.filter((c) => c.primaryKey).map((c) => quoteSqlIdentifier(c.name));
    const orderPart = orderCol
      ? ` ORDER BY ${quoteSqlIdentifier(orderCol)} ${orderDir}`
      : pkCols.length > 0
      ? ` ORDER BY ${pkCols.join(', ')}`
      : '';
    return `SELECT FIRST ${limit}${skipPart} * FROM ${quoteSqlIdentifier(table.name)}${wherePart}${orderPart}`;
  };

  const currentSelectSql = useMemo(
    () => buildSelectSql(appliedWhere, pageSize, pageIndex, sortCol, sortDir),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [table.name, appliedWhere, pageSize, pageIndex, sortCol, sortDir]
  );

  const loadDataPage = async (
    whereClause: string,
    limit: number,
    page: number,
    orderCol = sortCol,
    orderDir = sortDir
  ) => {
    if (!db.connected) {
      setActionError('Conecte-se ao banco de dados para carregar registros.');
      return;
    }
    setLoadingData(true);
    setActionError(null);
    try {
      const sql = buildSelectSql(whereClause, limit, page, orderCol, orderDir);
      const res = await onRunSql(sql);
      if (!res.success) {
        setActionError(res.error || 'Erro ao carregar dados da tabela.');
        return;
      }
      setAppliedWhere(whereClause);
      setPageSize(limit);
      setPageIndex(page);
      setSortCol(orderCol);
      setSortDir(orderDir);
      setHasCustomQuery(true);
      setLoadedRows(res.rows);
      setStagedUpdates({});
      setInsertedRows([]);
      setDeletedRowIndices(new Set());
      setActiveCell(null);
    } finally {
      setLoadingData(false);
    }
  };

  const handleApplyVisualFilter = () => {
    if (!filterCol) return;
    const colRef = quoteSqlIdentifier(filterCol);
    let expr = '';
    if (filterOp === 'IS NULL' || filterOp === 'IS NOT NULL') {
      expr = `${colRef} ${filterOp}`;
    } else {
      const colMeta = table.columns.find((c) => c.name === filterCol);
      const colType = resolveDomainDataType(colMeta?.dataType, db);
      const isTextOp = filterOp === 'CONTAINING' || filterOp === 'STARTING WITH';
      const valTrim = filterVal.trim();
      if (!valTrim) return;
      let lit: string;
      if (!isTextOp && colType && isTemporalType(colType)) {
        const parsed = parseEditedCellInput(valTrim, colType);
        if (parsed.error) {
          setActionError(`Filtro em ${filterCol}: ${parsed.error}`);
          return;
        }
        lit = toFirebirdSqlLiteral(parsed.value, colType);
      } else if (!isTextOp && colType && isNumericType(colType) && !Number.isNaN(Number(valTrim.replace(',', '.')))) {
        lit = String(Number(valTrim.replace(',', '.')));
      } else {
        lit = sqlLiteral(valTrim);
      }
      expr = `${colRef} ${filterOp} ${lit}`;
    }
    const combined = whereInput.trim() ? `(${whereInput.trim()}) AND ${expr}` : expr;
    setWhereInput(combined);
    void loadDataPage(combined, pageSize, 0);
  };

  const handleInspectBlobCell = async (rowIdx: number, colName: string, fallbackVal: SqlValue) => {
    const keyCols = editableTarget?.keyColumns || [];
    const row = loadedRows[rowIdx];
    const cellKey = `${rowIdx}:${colName}`;
    if (db.connected && row && keyCols.length > 0 && window.ibforgeDesktop?.firebird?.readBlob) {
      const whereParts = keyCols.map((kc) => {
        const v = row[kc];
        if (v === null || v === undefined) return `${quoteSqlIdentifier(kc)} IS NULL`;
        const kcMeta = table.columns.find((c) => c.name === kc);
        const kcType = resolveDomainDataType(kcMeta?.dataType, db);
        return `${quoteSqlIdentifier(kc)} = ${toFirebirdSqlLiteral(v, kcType)}`;
      });
      setLoadingBlobCell(cellKey);
      try {
        const res = await desktopReadBlob(db.id, {
          tableName: table.name,
          columnName: colName,
          whereSql: whereParts.join(' AND '),
        });
        if (res.ok && res.isBinary) {
          setBinaryBlobModal({ title: `${table.name}.${colName} [Linha ${rowIdx + 1}]`, data: res });
          return;
        }
        if (res.ok && !res.isBinary && typeof res.text === 'string') {
          onOpenBlob(`${table.name}.${colName} [Linha ${rowIdx + 1}]`, res.text, (updatedText) => {
            setStagedUpdates((prev) => ({
              ...prev,
              [rowIdx]: { ...(prev[rowIdx] || {}), [colName]: updatedText },
            }));
          });
          return;
        }
      } finally {
        setLoadingBlobCell(null);
      }
    }
    onOpenBlob(
      `${table.name}.${colName} [Linha ${rowIdx + 1}]`,
      String(fallbackVal ?? ''),
      (updatedText) => {
        setStagedUpdates((prev) => ({
          ...prev,
          [rowIdx]: { ...(prev[rowIdx] || {}), [colName]: updatedText },
        }));
      }
    );
  };

  // Live DDL previews for Add Column and Add Index
  const addColumnPreviewDdl = useMemo(() => {
    const cleanName = newColName.trim().toUpperCase().replace(/\s+/g, '_') || 'NOVA_COLUNA';
    const dom = db.domains.find((d) => d.name === newColDomain);
    const colTypeSql = dom
      ? quoteSqlName(dom.name)
      : newColType.trim().toUpperCase() || 'VARCHAR(80)';
    const isNotNull = newColNotNull || Boolean(dom?.notNull);
    const defVal = newColDefault.trim() || dom?.defaultValue || '';
    return `ALTER TABLE ${quoteSqlName(table.name)} ADD ${quoteSqlName(cleanName)} ${colTypeSql}${
      defVal ? ` DEFAULT ${defVal}` : ''
    }${isNotNull ? ' NOT NULL' : ''};`;
  }, [table.name, newColName, newColDomain, newColType, newColNotNull, newColDefault, db.domains]);

  const addIndexPreviewDdl = useMemo(() => {
    const targetCol = newIdxCol || table.columns[0]?.name || 'COLUNA';
    const idxName = (newIdxName.trim() || `IDX_${table.name}_${targetCol}`).toUpperCase();
    return `CREATE ${newIdxUnique ? 'UNIQUE ' : ''}${
      newIdxDesc ? 'DESCENDING ' : ''
    }INDEX ${quoteSqlName(idxName)} ON ${quoteSqlName(table.name)} (${quoteSqlName(targetCol)});`;
  }, [table.name, table.columns, newIdxName, newIdxCol, newIdxUnique, newIdxDesc]);

  const copyPreviewText = (key: string, text: string) => {
    navigator.clipboard?.writeText(text);
    setCopiedPreviewKey(key);
    setTimeout(() => setCopiedPreviewKey((cur) => (cur === key ? null : cur)), 1600);
  };

  const ddl = useMemo(() => generateTableDDL(table, db), [table, db]);
  const deps = useMemo(() => getTableDependencies(db, table.name), [db, table.name]);
  const tableTriggers = useMemo(
    () => db.triggers.filter((t) => t.tableName === table.name),
    [db.triggers, table.name]
  );

  // Unified gridEditEngine target for DATA tab
  const editableTarget = useMemo(() => {
    const resultCols = table.columns.map((c) => ({ name: c.name, dataType: c.dataType }));
    return detectEditableGridTarget(
      `SELECT * FROM ${quoteSqlIdentifier(table.name)}`,
      db,
      resultCols
    );
  }, [db, table.name, table.columns]);

  const editableColumnOrder = useMemo(
    () => table.columns.filter((c) => editableTarget?.editableColumns.has(c.name) && !c.dataType.toUpperCase().includes('BLOB')).map((c) => c.name),
    [table.columns, editableTarget]
  );

  const pendingStatements = useMemo(() => {
    if (!editableTarget) return [];
    return buildAllGridDmlStatements(
      editableTarget,
      loadedRows,
      stagedUpdates,
      insertedRows,
      deletedRowIndices
    );
  }, [editableTarget, loadedRows, stagedUpdates, insertedRows, deletedRowIndices]);

  const hasStagedChanges =
    Object.keys(stagedUpdates).length > 0 ||
    insertedRows.length > 0 ||
    deletedRowIndices.size > 0;

  const filteredRows = useMemo(() => {
    const q = dataSearch.trim().toLowerCase();
    return loadedRows
      .map((row, idx) => ({ row, idx }))
      .filter(({ row, idx }) => {
        if (!q) return true;
        const merged = { ...row, ...(stagedUpdates[idx] || {}) };
        return Object.values(merged).some(
          (v) => v !== null && v !== undefined && String(v).toLowerCase().includes(q)
        );
      });
  }, [loadedRows, stagedUpdates, dataSearch]);

  const handleAddColumn = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newColName.trim().toUpperCase().replace(/\s+/g, '_');
    if (!name || table.columns.some((c) => c.name === name)) return;
    const dom = db.domains.find((d) => d.name === newColDomain);
    const col: ColumnDef = {
      name,
      domain: dom?.name,
      dataType: dom ? dom.dataType : newColType.trim().toUpperCase(),
      notNull: newColNotNull || Boolean(dom?.notNull),
      defaultValue: newColDefault.trim() || dom?.defaultValue,
    };
    const alterSql = addColumnPreviewDdl.replace(/;\s*$/, '');
    if (!(await runSqlOrReport(alterSql))) return;
    onUpdateDb((prev) => {
      const next: FirebirdDatabase = JSON.parse(JSON.stringify(prev));
      const t = next.tables.find((x) => x.name === table.name)!;
      t.columns.push(col);
      t.rows.forEach((r) => {
        r[name] = null;
      });
      return next;
    }, alterSql);
    setNewColName('');
    setNewColDefault('');
    setAddingCol(false);
    setActionInfo(`Coluna ${name} adicionada em ${table.name}.`);
  };

  const handleDropColumn = async (colName: string) => {
    const dropSql = `ALTER TABLE ${quoteSqlName(table.name)} DROP ${quoteSqlName(colName)}`;
    if (!(await runSqlOrReport(dropSql))) return;
    onUpdateDb((prev) => {
      const next: FirebirdDatabase = JSON.parse(JSON.stringify(prev));
      const t = next.tables.find((x) => x.name === table.name)!;
      t.columns = t.columns.filter((c) => c.name !== colName);
      t.rows.forEach((r) => {
        delete r[colName];
      });
      return next;
    }, dropSql);
  };

  const handleAddIndex = async (e: React.FormEvent) => {
    e.preventDefault();
    const idxName = (newIdxName.trim() || `IDX_${table.name}_${newIdxCol}`).toUpperCase();
    if (!newIdxCol || table.indices.some((i) => i.name === idxName)) return;
    const createSql = addIndexPreviewDdl.replace(/;\s*$/, '');
    if (!(await runSqlOrReport(createSql))) return;
    onUpdateDb((prev) => {
      const next: FirebirdDatabase = JSON.parse(JSON.stringify(prev));
      const t = next.tables.find((x) => x.name === table.name)!;
      t.indices.push({
        name: idxName,
        tableName: table.name,
        columns: [newIdxCol],
        unique: newIdxUnique,
        descending: newIdxDesc,
        active: true,
        selectivity: Number((1 / Math.max(1, t.rows.length)).toFixed(4)),
      });
      return next;
    }, createSql);
    setNewIdxName('');
    setAddingIdx(false);
    setActionInfo(`Índice ${idxName} criado em ${table.name}.`);
  };

  const handleToggleIndex = async (idxName: string) => {
    const idxObj = table.indices.find((i) => i.name === idxName);
    const nextState = idxObj?.active ? 'INACTIVE' : 'ACTIVE';
    const alterSql = `ALTER INDEX ${quoteSqlName(idxName)} ${nextState}`;
    if (!(await runSqlOrReport(alterSql))) return;
    onUpdateDb((prev) => {
      const next: FirebirdDatabase = JSON.parse(JSON.stringify(prev));
      const t = next.tables.find((x) => x.name === table.name)!;
      const idx = t.indices.find((i) => i.name === idxName);
      if (idx) idx.active = !idx.active;
      return next;
    }, alterSql);
  };

  // --- Unified Grid Editing Actions ---
  const commitActiveCellToStaging = (
    overrideValue?: string,
    forceNull = false
  ): boolean => {
    if (!activeCell || !editableTarget) return true;
    const colDef = table.columns.find((c) => c.name === activeCell.colName);
    const dataType = colDef?.dataType || '';
    const rawStr = overrideValue !== undefined ? overrideValue : activeCell.value;

    let parsedValue: SqlValue;
    if (forceNull) {
      parsedValue = null;
    } else {
      const parsed = parseEditedCellInput(rawStr, dataType);
      if (parsed.error) {
        setActionError(parsed.error);
        return false;
      }
      parsedValue = parsed.value;
    }
    setActionError(null);

    if (activeCell.kind === 'EXISTING') {
      const { rowIndex, colName } = activeCell;
      const origVal = loadedRows[rowIndex]?.[colName] ?? null;
      setStagedUpdates((prev) => {
        const next = { ...prev };
        const rowPatch = { ...(next[rowIndex] || {}) };
        if (valuesAreEquivalent(origVal, parsedValue, dataType)) {
          delete rowPatch[colName];
        } else {
          rowPatch[colName] = parsedValue;
        }
        if (Object.keys(rowPatch).length === 0) {
          delete next[rowIndex];
        } else {
          next[rowIndex] = rowPatch;
        }
        return next;
      });
    } else {
      const { tempId, colName } = activeCell;
      setInsertedRows((prev) =>
        prev.map((draft) => {
          if (draft.tempId !== tempId) return draft;
          const nextTouched = new Set(draft.touched);
          nextTouched.add(colName);
          return {
            ...draft,
            values: { ...draft.values, [colName]: parsedValue },
            touched: nextTouched,
          };
        })
      );
    }
    setActiveCell(null);
    return true;
  };

  const openCellEditor = (
    kind: 'EXISTING' | 'DRAFT',
    rowKey: number | string,
    colName: string,
    currentVal: SqlValue
  ) => {
    const colDef = table.columns.find((c) => c.name === colName);
    if (!colDef || !editableTarget?.editableColumns.has(colName)) return;
    if (colDef.dataType.toUpperCase().includes('BLOB')) return;
    const formatted = formatCellForInput(currentVal, colDef.dataType);
    if (kind === 'EXISTING') {
      setActiveCell({ kind: 'EXISTING', rowIndex: rowKey as number, colName, value: formatted });
    } else {
      setActiveCell({ kind: 'DRAFT', tempId: rowKey as string, colName, value: formatted });
    }
  };

  const handleCellKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!activeCell) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      setActiveCell(null);
      window.requestAnimationFrame(() => gridScrollRef.current?.focus({ preventScroll: true }));
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (commitActiveCellToStaging()) {
        window.requestAnimationFrame(() => gridScrollRef.current?.focus({ preventScroll: true }));
      }
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      const current = activeCell;
      if (!commitActiveCellToStaging()) return;
      const curIdx = editableColumnOrder.indexOf(current.colName);
      if (curIdx < 0) return;
      const nextIdx = e.shiftKey ? curIdx - 1 : curIdx + 1;
      if (nextIdx >= 0 && nextIdx < editableColumnOrder.length) {
        const nextCol = editableColumnOrder[nextIdx];
        if (current.kind === 'EXISTING') {
          const val =
            stagedUpdates[current.rowIndex]?.[nextCol] !== undefined
              ? stagedUpdates[current.rowIndex][nextCol]
              : loadedRows[current.rowIndex]?.[nextCol] ?? null;
          setSelectedCell({ kind: 'EXISTING', rowIndex: current.rowIndex, colName: nextCol });
          openCellEditor('EXISTING', current.rowIndex, nextCol, val);
        } else {
          const draft = insertedRows.find((r) => r.tempId === current.tempId);
          setSelectedCell({ kind: 'DRAFT', tempId: current.tempId, colName: nextCol });
          openCellEditor('DRAFT', current.tempId, nextCol, draft?.values[nextCol] ?? null);
        }
      }
    }
  };

  // Automatically scroll selected cell into horizontal & vertical view in Data tab
  useEffect(() => {
    if (!selectedCell || activeTab !== 'DATA') return;
    const container = gridScrollRef.current;
    if (!container) return;
    const targetKey = tableCellKeyOf(selectedCell);
    let cellEl: HTMLElement | null = null;
    const cells = container.querySelectorAll<HTMLElement>('[data-table-grid-cell]');
    for (let i = 0; i < cells.length; i++) {
      if (cells[i].dataset.tableGridCell === targetKey) {
        cellEl = cells[i];
        break;
      }
    }
    if (!cellEl) return;
    const colIdx = table.columns.findIndex((c) => c.name === selectedCell.colName);
    scrollCellIntoContainerView(container, cellEl, {
      padding: 14,
      snapToStartEdge: colIdx === 0,
      snapToEndEdge: colIdx === table.columns.length - 1,
    });
  }, [selectedCell, activeTab, table.columns]);

  const handleTableGridKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (activeCell) return;
    const targetTag = (e.target as HTMLElement | null)?.tagName;
    if (targetTag === 'INPUT' || targetTag === 'TEXTAREA' || targetTag === 'SELECT') return;

    const cols = table.columns.map((c) => c.name);
    const flatRows: ({ kind: 'DRAFT'; tempId: string } | { kind: 'EXISTING'; rowIndex: number })[] = [
      ...insertedRows.map((d) => ({ kind: 'DRAFT' as const, tempId: d.tempId })),
      ...filteredRows.map((fr) => ({ kind: 'EXISTING' as const, rowIndex: fr.idx })),
    ];

    if (selectedCell && (e.key === 'F2' || e.key === 'Enter')) {
      const colDef = table.columns.find((c) => c.name === selectedCell.colName);
      if (colDef && !colDef.computedBy && !colDef.dataType.toUpperCase().includes('BLOB')) {
        if (selectedCell.kind === 'EXISTING' && !deletedRowIndices.has(selectedCell.rowIndex)) {
          e.preventDefault();
          const rowPatch = stagedUpdates[selectedCell.rowIndex] || {};
          const val = Object.prototype.hasOwnProperty.call(rowPatch, selectedCell.colName)
            ? rowPatch[selectedCell.colName]
            : loadedRows[selectedCell.rowIndex]?.[selectedCell.colName] ?? null;
          openCellEditor('EXISTING', selectedCell.rowIndex, selectedCell.colName, val);
          return;
        }
        if (selectedCell.kind === 'DRAFT') {
          e.preventDefault();
          const draft = insertedRows.find((d) => d.tempId === selectedCell.tempId);
          openCellEditor('DRAFT', selectedCell.tempId, selectedCell.colName, draft?.values[selectedCell.colName] ?? null);
          return;
        }
      }
      return;
    }

    if (cols.length === 0 || flatRows.length === 0) {
      handleSimpleGridScrollKeyDown(e, gridScrollRef.current);
      return;
    }

    const curColIdx = selectedCell ? cols.indexOf(selectedCell.colName) : -1;
    const curRowPos = selectedCell
      ? flatRows.findIndex((r) =>
          selectedCell.kind === 'DRAFT'
            ? r.kind === 'DRAFT' && r.tempId === selectedCell.tempId
            : r.kind === 'EXISTING' && r.rowIndex === selectedCell.rowIndex
        )
      : -1;

    const nextPos = computeNextGridPosition({
      rowIdx: curRowPos,
      colIdx: curColIdx,
      rowCount: flatRows.length,
      colCount: cols.length,
      key: e.key,
      ctrlOrMeta: e.ctrlKey || e.metaKey,
      shiftKey: e.shiftKey,
      pageSize: 15,
    });

    if (!nextPos) return;
    e.preventDefault();

    const nr = flatRows[nextPos.rowIdx];
    const nextColName = cols[nextPos.colIdx];
    const sameCell =
      curRowPos === nextPos.rowIdx && curColIdx === nextPos.colIdx && selectedCell !== null;

    if (sameCell) {
      const container = gridScrollRef.current;
      if (container) {
        if (e.key === 'ArrowLeft' || e.key === 'Home') {
          container.scrollLeft = 0;
        } else if (e.key === 'ArrowRight' || e.key === 'End') {
          container.scrollLeft = Math.max(0, container.scrollWidth - container.clientWidth);
        }
      }
      return;
    }

    setSelectedCell(
      nr.kind === 'DRAFT'
        ? { kind: 'DRAFT', tempId: nr.tempId, colName: nextColName }
        : { kind: 'EXISTING', rowIndex: nr.rowIndex, colName: nextColName }
    );
  };

  const handleAddDraftRow = (sourceRow?: RowRecord) => {
    const tempId = `draft-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const values: Record<string, SqlValue> = {};
    const touched = new Set<string>();
    for (const col of table.columns) {
      if (!editableTarget?.editableColumns.has(col.name)) continue;
      if (sourceRow) {
        // When duplicating a row, omit single numeric PK so user/trigger can assign new ID
        if (col.primaryKey && isNumericType(col.dataType)) {
          values[col.name] = null;
        } else {
          values[col.name] = sourceRow[col.name] ?? null;
          if (sourceRow[col.name] !== undefined && sourceRow[col.name] !== null) {
            touched.add(col.name);
          }
        }
      } else {
        values[col.name] = null;
      }
    }
    setInsertedRows((prev) => [...prev, { tempId, values, touched }]);
    const firstEditable = editableColumnOrder[0];
    if (firstEditable) {
      openCellEditor('DRAFT', tempId, firstEditable, values[firstEditable] ?? null);
    }
  };

  const handleToggleDeleteRow = (rowIndex: number) => {
    setDeletedRowIndices((prev) => {
      const next = new Set(prev);
      if (next.has(rowIndex)) next.delete(rowIndex);
      else next.add(rowIndex);
      return next;
    });
  };

  const handleDiscardStaged = () => {
    setStagedUpdates({});
    setInsertedRows([]);
    setDeletedRowIndices(new Set());
    setActiveCell(null);
    setActionError(null);
    setActionInfo('Alterações pendentes descartadas.');
  };

  const handleApplyStaged = async (commitAfter: boolean) => {
    if (activeCell && !commitActiveCellToStaging()) return;
    if (pendingStatements.length === 0) return;
    setApplyingDml(true);
    setActionError(null);
    setActionInfo(null);
    try {
      const outcome = await onApplyGridDml(pendingStatements, commitAfter);
      if (!outcome.ok) {
        setActionError(
          outcome.error ||
            'Falha ao aplicar alterações. Revise a transação (Commit/Rollback) antes de continuar.'
        );
        return;
      }
      setStagedUpdates({});
      setInsertedRows([]);
      setDeletedRowIndices(new Set());
      setActiveCell(null);
      setShowDmlPreview(false);
      setActionInfo(
        outcome.committed
          ? `${outcome.appliedCount} operação(ões) aplicada(s) e confirmada(s) (COMMIT).`
          : `${outcome.appliedCount} operação(ões) aplicada(s) na transação ativa. Use Commit para confirmar ou Rollback para desfazer.`
      );
      // Reload current page within active session/transaction so DB defaults/triggers appear
      const refreshed = await onRunSql(currentSelectSql);
      if (refreshed.success) {
        setLoadedRows(refreshed.rows);
      }
    } finally {
      setApplyingDml(false);
    }
  };

  const handleTxCommit = async () => {
    setActionError(null);
    await onCommit(false);
    setActionInfo('Transação confirmada (COMMIT WORK).');
    if (db.connected) {
      const refreshed = await onRunSql(currentSelectSql);
      if (refreshed.success) setLoadedRows(refreshed.rows);
    }
  };

  const handleTxRollback = async () => {
    setActionError(null);
    await onRollback(false);
    setStagedUpdates({});
    setInsertedRows([]);
    setDeletedRowIndices(new Set());
    setActionInfo('Transação desfeita (ROLLBACK WORK).');
    if (db.connected) {
      const refreshed = await onRunSql(currentSelectSql);
      if (refreshed.success) setLoadedRows(refreshed.rows);
    }
  };

  const toggleGrantPrivilege = async (
    grantee: string,
    priv: 'SELECT' | 'INSERT' | 'UPDATE' | 'DELETE' | 'REFERENCES'
  ) => {
    const existing = db.grants.find(
      (grant) =>
        grant.objectType === 'TABLE' &&
        grant.objectName === table.name &&
        grant.grantee === grantee
    );
    const hasPrivilege = Boolean(existing?.privileges.includes(priv));
    const grantSql = `${hasPrivilege ? 'REVOKE' : 'GRANT'} ${priv} ON TABLE ${quoteSqlName(
      table.name
    )} ${hasPrivilege ? 'FROM' : 'TO'} ${quoteSqlName(grantee)}`;
    if (!(await runSqlOrReport(grantSql))) return;
    onUpdateDb((prev) => {
      const next: FirebirdDatabase = JSON.parse(JSON.stringify(prev));
      let g = next.grants.find(
        (x) =>
          x.objectType === 'TABLE' && x.objectName === table.name && x.grantee === grantee
      );
      if (!g) {
        g = {
          id: `g-${Date.now()}`,
          objectType: 'TABLE',
          objectName: table.name,
          grantee,
          privileges: [priv],
          withGrantOption: false,
        } as GrantDef;
        next.grants.push(g);
      } else if (g.privileges.includes(priv)) {
        g.privileges = g.privileges.filter((p) => p !== priv);
      } else {
        g.privileges.push(priv);
      }
      return next;
    }, grantSql);
  };

  const renderCellDisplayValue = (val: SqlValue, dataType: string) => {
    if (val === null || val === undefined) {
      return <span className="italic text-slate-400 dark:text-slate-500 text-[11px]">NULL</span>;
    }
    const resolvedType = resolveDomainDataType(dataType, db);
    if (isTemporalType(resolvedType)) {
      return (
        <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
          {formatTemporalDisplay(val, resolvedType)}
        </span>
      );
    }
    if (typeof val === 'number' || isNumericType(dataType)) {
      return (
        <span className="block text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
          {String(val)}
        </span>
      );
    }
    return (
      <span className="truncate block max-w-[240px]" title={String(val)}>
        {String(val)}
      </span>
    );
  };

  const grantees = [...db.roles.map((r) => r.name), ...db.users.map((u) => u.username)];

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Table Header */}
      <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="font-display font-bold text-sm text-slate-900 dark:text-slate-100 font-mono">
              {table.name}
            </h2>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {table.columns.length} colunas · {loadedRows.length} registros carregados ·{' '}
              {table.indices.length} índices
            </span>
          </div>
          {table.description && (
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
              {table.description}
            </p>
          )}
        </div>
        <div className="flex items-center gap-2">
          {onOpenCrudGenerator && (
            <button
              type="button"
              data-testid="table-open-crud"
              onClick={() => onOpenCrudGenerator(table.name)}
              className="px-3 py-1.5 text-xs font-medium text-indigo-700 dark:text-indigo-300 bg-white dark:bg-slate-950 border border-indigo-200 dark:border-indigo-800 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 rounded flex items-center gap-1.5 whitespace-nowrap"
            >
              <Code2 className="w-3.5 h-3.5" aria-hidden="true" />
              Gerar CRUD
            </button>
          )}
          <button
            type="button"
            onClick={() => onOpenInSql(`SELECT FIRST 100 * FROM ${quoteSqlIdentifier(table.name)};`, true)}
            className="px-3 py-1.5 text-xs font-medium text-blue-700 dark:text-blue-400 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 hover:bg-blue-50 dark:hover:bg-blue-950/60 rounded flex items-center gap-1.5 whitespace-nowrap"
          >
            <Terminal className="w-3.5 h-3.5" aria-hidden="true" />
            Consultar no Editor SQL
          </button>
        </div>
      </div>

      {actionError && (
        <div
          role="alert"
          className="mx-4 mt-2 px-3 py-2 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded text-xs text-red-800 dark:text-red-200 flex items-center justify-between gap-2"
        >
          <span>{actionError}</span>
          <button type="button" onClick={() => setActionError(null)} className="underline shrink-0">
            Fechar
          </button>
        </div>
      )}

      {actionInfo && !actionError && (
        <div
          role="status"
          className="mx-4 mt-2 px-3 py-1.5 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded text-xs text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-2"
        >
          <span>{actionInfo}</span>
          <button type="button" onClick={() => setActionInfo(null)} className="underline shrink-0">
            Dispensar
          </button>
        </div>
      )}

      {/* IBExpert Classic Table Editor Tabs */}
      <div
        role="tablist"
        aria-label={`Abas da tabela ${table.name}`}
        className="px-4 flex items-center gap-1 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-x-auto shrink-0"
      >
        {(
          [
            { id: 'FIELDS', label: 'Campos', count: table.columns.length },
            { id: 'CONSTRAINTS', label: 'Restrições', count: table.constraints.length },
            { id: 'INDICES', label: 'Índices', count: table.indices.length },
            { id: 'TRIGGERS', label: 'Triggers', count: tableTriggers.length },
            { id: 'DATA', label: 'Dados', count: loadedRows.length },
            {
              id: 'DEPS',
              label: 'Dependências',
              count: deps.dependsOn.length + deps.dependedBy.length,
            },
            { id: 'GRANTS', label: 'Permissões' },
            { id: 'DDL', label: 'DDL' },
          ] as { id: TableSubTab; label: string; count?: number }[]
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            data-testid={`table-subtab-${tab.id}`}
            aria-selected={activeTab === tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              activeTab === tab.id
                ? 'border-blue-700 dark:border-blue-400 text-blue-800 dark:text-blue-300'
                : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            {tab.label}
            {tab.count !== undefined && (
              <>
                {' '}
                <span className="font-mono text-[11px] text-slate-400">({tab.count})</span>
              </>
            )}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      <div className="flex-1 min-h-0 overflow-auto p-4 bg-white dark:bg-slate-950">
        {activeTab === 'FIELDS' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                Estrutura de Colunas e Domínios
              </span>
              <button
                type="button"
                data-testid="table-add-col-toggle"
                onClick={() => setAddingCol(!addingCol)}
                className="px-2.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                Nova Coluna
              </button>
            </div>

            {addingCol && (
              <form
                onSubmit={handleAddColumn}
                className="p-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md space-y-3 text-xs"
              >
                <div className="grid grid-cols-1 md:grid-cols-6 gap-2 items-end">
                  <div>
                    <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                      Nome da Coluna
                    </label>
                    <input
                      required
                      data-testid="add-col-name-input"
                      value={newColName}
                      onChange={(e) => setNewColName(e.target.value)}
                      placeholder="EX: TELEFONE"
                      className="w-full px-2 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                      Domínio (opcional)
                    </label>
                    <select
                      value={newColDomain}
                      onChange={(e) => setNewColDomain(e.target.value)}
                      className="w-full px-2 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded font-mono"
                    >
                      <option value="">Tipo Direto</option>
                      {db.domains.map((d) => (
                        <option key={d.name} value={d.name}>
                          {d.name} ({d.dataType})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                      Tipo SQL
                    </label>
                    <input
                      value={newColType}
                      disabled={Boolean(newColDomain)}
                      onChange={(e) => setNewColType(e.target.value)}
                      className="w-full px-2 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded font-mono disabled:opacity-50"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                      Default
                    </label>
                    <input
                      value={newColDefault}
                      onChange={(e) => setNewColDefault(e.target.value)}
                      placeholder="Opcional"
                      className="w-full px-2 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded font-mono"
                    />
                  </div>
                  <label className="flex items-center gap-1.5 py-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newColNotNull}
                      onChange={(e) => setNewColNotNull(e.target.checked)}
                    />
                    NOT NULL
                  </label>
                  <div className="flex gap-1.5 justify-end">
                    <button
                      type="submit"
                      className="px-3 py-1.5 bg-blue-700 text-white rounded font-medium hover:bg-blue-800"
                    >
                      Adicionar
                    </button>
                    <button
                      type="button"
                      onClick={() => setAddingCol(false)}
                      className="px-2 py-1.5 border border-slate-200 dark:border-slate-700 rounded"
                    >
                      Cancelar
                    </button>
                  </div>
                </div>

                {/* Live DDL preview before executing */}
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                      Prévia do DDL que será executado
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => copyPreviewText('col', addColumnPreviewDdl)}
                        className="px-2 py-0.5 text-[11px] border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
                      >
                        {copiedPreviewKey === 'col' ? (
                          <Check className="w-3 h-3 text-emerald-600" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        {copiedPreviewKey === 'col' ? 'Copiado' : 'Copiar'}
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenInSql(addColumnPreviewDdl, false)}
                        className="px-2 py-0.5 text-[11px] text-blue-700 dark:text-blue-400 border border-slate-200 dark:border-slate-700 rounded hover:bg-blue-50 dark:hover:bg-blue-950/50 flex items-center gap-1"
                      >
                        <Terminal className="w-3 h-3" /> Abrir no Editor SQL
                      </button>
                    </div>
                  </div>
                  <pre
                    data-testid="add-column-ddl-preview"
                    className="px-2.5 py-1.5 bg-slate-900 text-emerald-300 rounded font-mono text-[11px] overflow-x-auto"
                  >
                    {addColumnPreviewDdl}
                  </pre>
                </div>
              </form>
            )}

            <div className="border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="px-3 py-2 font-semibold text-slate-700 dark:text-slate-300 w-10">
                      PK
                    </th>
                    <th className="px-3 py-2 font-semibold text-slate-700 dark:text-slate-300">
                      Coluna
                    </th>
                    <th className="px-3 py-2 font-semibold text-slate-700 dark:text-slate-300">
                      Domínio
                    </th>
                    <th className="px-3 py-2 font-semibold text-slate-700 dark:text-slate-300">
                      Tipo de Dados
                    </th>
                    <th className="px-3 py-2 font-semibold text-slate-700 dark:text-slate-300">
                      Not Null
                    </th>
                    <th className="px-3 py-2 font-semibold text-slate-700 dark:text-slate-300">
                      Default
                    </th>
                    <th className="px-3 py-2 font-semibold text-right text-slate-700 dark:text-slate-300">
                      Ações
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
                  {table.columns.map((col) => (
                    <tr key={col.name} className="hover:bg-slate-50 dark:hover:bg-slate-900/50">
                      <td className="px-3 py-2 text-amber-600 dark:text-amber-400">
                        {col.primaryKey ? (
                          <KeyRound className="w-3.5 h-3.5" aria-label="Chave primária" />
                        ) : (
                          ''
                        )}
                      </td>
                      <td className="px-3 py-2 font-semibold text-slate-900 dark:text-slate-100">
                        {col.name}
                        {col.computedBy && (
                          <span className="ml-1.5 text-[10px] font-sans font-normal text-slate-500">
                            (COMPUTED)
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-blue-700 dark:text-blue-400">
                        {col.domain || '—'}
                      </td>
                      <td className="px-3 py-2 text-slate-700 dark:text-slate-300">
                        {col.dataType}
                      </td>
                      <td className="px-3 py-2 font-sans text-slate-600 dark:text-slate-400">
                        {col.notNull ? 'Sim' : 'Não'}
                      </td>
                      <td className="px-3 py-2 text-slate-600 dark:text-slate-400">
                        {col.defaultValue || '—'}
                      </td>
                      <td className="px-3 py-2 text-right">
                        {!col.primaryKey && (
                          <button
                            type="button"
                            onClick={() => handleDropColumn(col.name)}
                            aria-label={`Remover coluna ${col.name}`}
                            className="p-1 text-slate-400 hover:text-red-600 rounded"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeTab === 'CONSTRAINTS' && (
          <div className="border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="px-3 py-2 font-semibold">Nome da Restrição</th>
                  <th className="px-3 py-2 font-semibold">Tipo</th>
                  <th className="px-3 py-2 font-semibold">Colunas</th>
                  <th className="px-3 py-2 font-semibold">Referência / Expressão</th>
                  <th className="px-3 py-2 font-semibold">Regras FK</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
                {table.constraints.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-3 py-4 text-center font-sans text-slate-500">
                      Nenhuma restrição cadastrada nesta tabela.
                    </td>
                  </tr>
                ) : (
                  table.constraints.map((c) => (
                    <tr key={c.name}>
                      <td className="px-3 py-2 font-semibold text-slate-900 dark:text-slate-100">
                        {c.name}
                      </td>
                      <td className="px-3 py-2 text-blue-700 dark:text-blue-400">{c.type}</td>
                      <td className="px-3 py-2">{c.columns.join(', ')}</td>
                      <td className="px-3 py-2">
                        {c.refTable
                          ? `${c.refTable} (${c.refColumns?.join(', ')})`
                          : c.checkExpression || '—'}
                      </td>
                      <td className="px-3 py-2 font-sans text-slate-500">
                        {c.type === 'FOREIGN KEY'
                          ? `ON UPDATE ${c.onUpdate || 'NO ACTION'} · ON DELETE ${
                              c.onDelete || 'NO ACTION'
                            }`
                          : '—'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {activeTab === 'INDICES' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                Índices e Seletividade Firebird (RDB$INDICES)
              </span>
              <button
                type="button"
                data-testid="table-add-idx-toggle"
                onClick={() => setAddingIdx(!addingIdx)}
                className="px-2.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                Novo Índice
              </button>
            </div>

            {addingIdx && (
              <form
                onSubmit={handleAddIndex}
                className="p-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md space-y-3 text-xs"
              >
                <div className="flex flex-wrap items-end gap-3">
                  <div>
                    <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                      Nome do Índice
                    </label>
                    <input
                      value={newIdxName}
                      onChange={(e) => setNewIdxName(e.target.value)}
                      placeholder={`IDX_${table.name}_${newIdxCol}`}
                      className="px-2 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                      Coluna
                    </label>
                    <select
                      value={newIdxCol}
                      onChange={(e) => setNewIdxCol(e.target.value)}
                      className="px-2 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded font-mono"
                    >
                      {table.columns.map((c) => (
                        <option key={c.name} value={c.name}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <label className="flex items-center gap-1.5 py-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newIdxUnique}
                      onChange={(e) => setNewIdxUnique(e.target.checked)}
                    />
                    UNIQUE
                  </label>
                  <label className="flex items-center gap-1.5 py-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newIdxDesc}
                      onChange={(e) => setNewIdxDesc(e.target.checked)}
                    />
                    DESCENDING
                  </label>
                  <button
                    type="submit"
                    className="px-3 py-1.5 bg-blue-700 hover:bg-blue-800 text-white rounded font-medium"
                  >
                    Criar Índice
                  </button>
                  <button
                    type="button"
                    onClick={() => setAddingIdx(false)}
                    className="px-2 py-1.5 border border-slate-200 dark:border-slate-700 rounded"
                  >
                    Cancelar
                  </button>
                </div>

                {/* Live DDL preview */}
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                      Prévia do DDL que será executado
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => copyPreviewText('idx', addIndexPreviewDdl)}
                        className="px-2 py-0.5 text-[11px] border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
                      >
                        {copiedPreviewKey === 'idx' ? (
                          <Check className="w-3 h-3 text-emerald-600" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        {copiedPreviewKey === 'idx' ? 'Copiado' : 'Copiar'}
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenInSql(addIndexPreviewDdl, false)}
                        className="px-2 py-0.5 text-[11px] text-blue-700 dark:text-blue-400 border border-slate-200 dark:border-slate-700 rounded hover:bg-blue-50 dark:hover:bg-blue-950/50 flex items-center gap-1"
                      >
                        <Terminal className="w-3 h-3" /> Abrir no Editor SQL
                      </button>
                    </div>
                  </div>
                  <pre
                    data-testid="add-index-ddl-preview"
                    className="px-2.5 py-1.5 bg-slate-900 text-emerald-300 rounded font-mono text-[11px] overflow-x-auto"
                  >
                    {addIndexPreviewDdl}
                  </pre>
                </div>
              </form>
            )}

            <div className="border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Índice</th>
                    <th className="px-3 py-2 font-semibold">Colunas</th>
                    <th className="px-3 py-2 font-semibold">Ordem</th>
                    <th className="px-3 py-2 font-semibold">Unique</th>
                    <th className="px-3 py-2 font-semibold text-right">Seletividade</th>
                    <th className="px-3 py-2 font-semibold">Estado</th>
                    <th className="px-3 py-2 font-semibold text-right">Ação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
                  {table.indices.map((idx) => (
                    <tr key={idx.name}>
                      <td className="px-3 py-2 font-semibold">{idx.name}</td>
                      <td className="px-3 py-2">{idx.columns.join(', ')}</td>
                      <td className="px-3 py-2">{idx.descending ? 'DESC' : 'ASC'}</td>
                      <td className="px-3 py-2 font-sans">{idx.unique ? 'Sim' : 'Não'}</td>
                      <td className="px-3 py-2 text-right">{idx.selectivity.toFixed(6)}</td>
                      <td
                        className={`px-3 py-2 font-sans font-medium ${
                          idx.active
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {idx.active ? 'ACTIVE' : 'INACTIVE'}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <button
                          type="button"
                          onClick={() => handleToggleIndex(idx.name)}
                          className="text-xs font-sans text-blue-700 dark:text-blue-400 hover:underline"
                        >
                          {idx.active ? 'Desativar' : 'Ativar'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeTab === 'TRIGGERS' && (
          <div className="space-y-3">
            {tableTriggers.length === 0 ? (
              <p className="text-xs text-slate-500">
                Nenhuma trigger associada à tabela {table.name}.
              </p>
            ) : (
              tableTriggers.map((trg) => (
                <div
                  key={trg.name}
                  className="border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden"
                >
                  <div className="px-3 py-2 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
                    <div>
                      <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {trg.name}
                      </span>
                      <span className="ml-2 text-slate-500">
                        {trg.timing} {trg.events.join(' OR ')} · Position {trg.position} ·{' '}
                        {trg.active ? 'ACTIVE' : 'INACTIVE'}
                      </span>
                    </div>
                  </div>
                  <pre className="p-3 font-mono text-xs text-slate-800 dark:text-slate-200 overflow-x-auto bg-white dark:bg-slate-950">
                    {trg.body}
                  </pre>
                </div>
              ))
            )}
          </div>
        )}

        {activeTab === 'DATA' && (
          <div className="space-y-3">
            {/* Visual Filter Builder (#64) */}
            <div className="p-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md flex flex-wrap items-center gap-2 text-xs">
              <span className="text-[11px] font-semibold text-slate-500">Filtro Rápido:</span>
              <select
                aria-label="Coluna do filtro rápido"
                value={filterCol}
                onChange={(e) => setFilterCol(e.target.value)}
                className="px-2 py-1 font-mono bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded"
              >
                {table.columns.map((c) => (
                  <option key={c.name} value={c.name}>{c.name}</option>
                ))}
              </select>
              <select
                aria-label="Operador do filtro rápido"
                value={filterOp}
                onChange={(e) => setFilterOp(e.target.value as typeof filterOp)}
                className="px-2 py-1 font-mono bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded"
              >
                <option value="CONTAINING">CONTAINING</option>
                <option value="STARTING WITH">STARTING WITH</option>
                <option value="=">=</option>
                <option value="<>">&lt;&gt;</option>
                <option value=">">&gt;</option>
                <option value="<">&lt;</option>
                <option value="IS NULL">IS NULL</option>
                <option value="IS NOT NULL">IS NOT NULL</option>
              </select>
              {filterOp !== 'IS NULL' && filterOp !== 'IS NOT NULL' && (
                <input
                  value={filterVal}
                  onChange={(e) => setFilterVal(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleApplyVisualFilter();
                    }
                  }}
                  placeholder="Valor..."
                  className="px-2 py-1 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded font-mono w-40"
                />
              )}
              <button
                type="button"
                onClick={handleApplyVisualFilter}
                className="px-2.5 py-1 border border-blue-300 dark:border-blue-800 text-blue-700 dark:text-blue-300 rounded hover:bg-blue-50 dark:hover:bg-blue-950/50 font-medium"
              >
                + Adicionar ao WHERE
              </button>
              {whereInput.trim() && (
                <button
                  type="button"
                  onClick={() => {
                    setWhereInput('');
                    void loadDataPage('', pageSize, 0);
                  }}
                  className="px-2 py-1 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                >
                  Limpar WHERE
                </button>
              )}
            </div>

            {/* SQL WHERE Filter + FIRST/SKIP Pagination Bar */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void loadDataPage(whereInput, pageSize, 0);
              }}
              className="p-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md flex flex-wrap items-center gap-2 text-xs"
            >
              <div className="flex items-center gap-1.5 flex-1 min-w-[220px]">
                <Filter className="w-3.5 h-3.5 text-slate-500 shrink-0" aria-hidden="true" />
                <span className="font-mono text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                  WHERE
                </span>
                <input
                  type="text"
                  data-testid="table-data-where"
                  value={whereInput}
                  onChange={(e) => setWhereInput(e.target.value)}
                  placeholder="Ex: ATIVO = 1 AND ID > 10"
                  aria-label={`Filtro SQL WHERE para ${table.name}`}
                  className="flex-1 px-2 py-1 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded font-mono text-xs"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <label className="text-[11px] text-slate-600 dark:text-slate-400 font-mono">
                  FIRST
                </label>
                <select
                  aria-label="Registros por página"
                  value={pageSize}
                  onChange={(e) => {
                    const nextLimit = Number(e.target.value);
                    setPageSize(nextLimit);
                    void loadDataPage(whereInput, nextLimit, 0);
                  }}
                  className="px-2 py-1 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded font-mono text-xs"
                >
                  {[50, 100, 250, 500].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="submit"
                data-testid="table-data-load"
                disabled={loadingData}
                className="px-2.5 py-1 font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded flex items-center gap-1"
              >
                {loadingData ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                Carregar
              </button>
              <div className="flex items-center gap-1 border-l border-slate-200 dark:border-slate-700 pl-2">
                <button
                  type="button"
                  disabled={loadingData || pageIndex === 0}
                  onClick={() => void loadDataPage(appliedWhere, pageSize, Math.max(0, pageIndex - 1))}
                  aria-label="Página anterior"
                  className="p-1 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <span className="font-mono text-[11px] text-slate-600 dark:text-slate-400 px-1">
                  Pág. {pageIndex + 1} (SKIP {pageIndex * pageSize})
                </span>
                <button
                  type="button"
                  disabled={loadingData || loadedRows.length < pageSize}
                  onClick={() => void loadDataPage(appliedWhere, pageSize, pageIndex + 1)}
                  aria-label="Próxima página"
                  className="p-1 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </form>

            {/* Editing Toolbar + Key Mode Indicator + Export */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="table-grid-add-row"
                  disabled={!editableTarget}
                  onClick={() => handleAddDraftRow()}
                  className="px-2.5 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  Nova Linha
                </button>
                <input
                  type="text"
                  value={dataSearch}
                  onChange={(e) => setDataSearch(e.target.value)}
                  placeholder="Filtrar na página..."
                  aria-label={`Filtrar registros carregados de ${table.name}`}
                  className="px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded w-48"
                />
                {editableTarget && (
                  <span
                    data-testid="table-grid-key-mode"
                    className={`px-2 py-1 rounded text-[11px] font-medium border flex items-center gap-1 ${
                      editableTarget.keyMode === 'PRIMARY_KEY'
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                        : editableTarget.keyMode === 'UNIQUE_KEY'
                          ? 'bg-blue-50 dark:bg-blue-950/40 text-blue-800 dark:text-blue-300 border-blue-200 dark:border-blue-800'
                          : 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                    }`}
                  >
                    {editableTarget.keyMode === 'ALL_COLUMNS' ? (
                      <>
                        <ShieldAlert className="w-3 h-3" aria-hidden="true" />
                        Sem PK (ROWS 1)
                      </>
                    ) : (
                      <>
                        <KeyRound className="w-3 h-3" aria-hidden="true" />
                        {editableTarget.keyMode === 'PRIMARY_KEY' ? 'PK' : 'UNIQUE'}:{' '}
                        <span className="font-mono">{editableTarget.keyColumns.join(', ')}</span>
                      </>
                    )}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    downloadTextFile(
                      `${table.name.toLowerCase()}.csv`,
                      rowsToCsv(
                        table.columns.map((c) => c.name),
                        loadedRows
                      ),
                      'text/csv;charset=utf-8'
                    )
                  }
                  className="px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" /> CSV
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const colTypes = Object.fromEntries(
                      table.columns.map((c) => [c.name, c.dataType])
                    );
                    downloadTextFile(
                      `${table.name.toLowerCase()}_inserts.sql`,
                      rowsToSqlInserts(
                        table.name,
                        table.columns.map((c) => c.name),
                        loadedRows,
                        colTypes
                      ),
                      'text/plain;charset=utf-8'
                    );
                  }}
                  className="px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" /> SQL INSERTs
                </button>
              </div>
            </div>

            {/* Staging & Explicit Transaction Action Bar */}
            {(hasStagedChanges || tx.pendingOps > 0) && (
              <div
                data-testid="table-grid-staging-bar"
                className="p-2.5 bg-amber-50/90 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-md space-y-2 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-amber-900 dark:text-amber-200">
                    {hasStagedChanges && (
                      <span className="font-semibold">
                        {pendingStatements.length} alteração(ões) em rascunho
                      </span>
                    )}
                    {tx.pendingOps > 0 && (
                      <span
                        data-testid="table-grid-pending-tx"
                        className="px-2 py-0.5 rounded bg-blue-100 dark:bg-blue-950/70 text-blue-800 dark:text-blue-200 font-medium"
                      >
                        Transação #{tx.txId}: {tx.pendingOps} pendente(s)
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {pendingStatements.length > 0 && (
                      <>
                        <button
                          type="button"
                          data-testid="table-grid-preview-sql"
                          onClick={() => setShowDmlPreview((v) => !v)}
                          className="px-2.5 py-1 border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:bg-amber-100/60 dark:hover:bg-amber-900/40 rounded flex items-center gap-1"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          {showDmlPreview ? 'Ocultar SQL' : 'Ver SQL'}
                        </button>
                        <button
                          type="button"
                          data-testid="table-grid-discard"
                          disabled={applyingDml}
                          onClick={handleDiscardStaged}
                          className="px-2.5 py-1 border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded flex items-center gap-1"
                        >
                          <RotateCcw className="w-3.5 h-3.5" /> Descartar
                        </button>
                        <button
                          type="button"
                          data-testid="table-grid-apply-tx"
                          disabled={applyingDml}
                          onClick={() => void handleApplyStaged(false)}
                          className="px-2.5 py-1 font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded flex items-center gap-1"
                        >
                          {applyingDml ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Save className="w-3.5 h-3.5" />
                          )}
                          Aplicar (Tx)
                        </button>
                        <button
                          type="button"
                          data-testid="table-grid-apply-commit"
                          disabled={applyingDml}
                          onClick={() => void handleApplyStaged(true)}
                          className="px-2.5 py-1 font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded flex items-center gap-1"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Aplicar + Commit
                        </button>
                      </>
                    )}
                    {tx.pendingOps > 0 && (
                      <>
                        <button
                          type="button"
                          data-testid="table-grid-commit"
                          onClick={() => void handleTxCommit()}
                          className="px-2.5 py-1 font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded flex items-center gap-1"
                        >
                          <Check className="w-3.5 h-3.5" /> Commit ({tx.pendingOps})
                        </button>
                        <button
                          type="button"
                          data-testid="table-grid-rollback"
                          onClick={() => void handleTxRollback()}
                          className="px-2.5 py-1 font-semibold text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800 hover:bg-red-100 dark:hover:bg-red-900/50 rounded flex items-center gap-1"
                        >
                          <Undo2 className="w-3.5 h-3.5" /> Rollback
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {showDmlPreview && pendingStatements.length > 0 && (
                  <div
                    data-testid="table-grid-dml-preview"
                    className="bg-slate-900 text-slate-100 rounded p-2.5 space-y-1.5"
                  >
                    <div className="flex items-center justify-between text-[11px] text-slate-400">
                      <span>Comandos DML a executar no Firebird:</span>
                      <button
                        type="button"
                        onClick={() =>
                          copyPreviewText(
                            'dml',
                            pendingStatements.map((s) => s.sql).join('\n')
                          )
                        }
                        className="text-slate-300 hover:text-white flex items-center gap-1"
                      >
                        {copiedPreviewKey === 'dml' ? (
                          <Check className="w-3 h-3 text-emerald-400" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        {copiedPreviewKey === 'dml' ? 'Copiado' : 'Copiar SQL'}
                      </button>
                    </div>
                    <pre className="font-mono text-[11px] text-emerald-300 whitespace-pre-wrap overflow-x-auto max-h-40">
                      {pendingStatements.map((s) => `-- ${s.rowLabel}\n${s.sql}`).join('\n')}
                    </pre>
                  </div>
                )}
              </div>
            )}

            {/* Data Grid */}
            <div
              ref={gridScrollRef}
              tabIndex={0}
              data-testid="table-data-grid-container"
              onKeyDown={handleTableGridKeyDown}
              className="border border-slate-200 dark:border-slate-800 rounded-md overflow-auto focus:outline-none focus-visible:ring-1 focus-visible:ring-blue-500/50"
            >
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="px-2 py-2 font-mono text-[11px] text-slate-400 w-10 text-right border-r border-slate-200 dark:border-slate-800">
                      #
                    </th>
                    {table.columns.map((c) => {
                      const isSorted = sortCol === c.name;
                      return (
                        <th
                          key={c.name}
                          onClick={() => {
                            const nextDir: 'ASC' | 'DESC' =
                              isSorted && sortDir === 'ASC' ? 'DESC' : 'ASC';
                            void loadDataPage(appliedWhere, pageSize, 0, c.name, nextDir);
                          }}
                          title={`Clique para ordenar no servidor por ${c.name}`}
                          className="px-3 py-2 font-mono font-semibold whitespace-nowrap border-r border-slate-200 dark:border-slate-800 cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800 select-none"
                        >
                          <span className="inline-flex items-center gap-1">
                            {c.primaryKey && (
                              <KeyRound
                                className="w-3 h-3 text-amber-500"
                                aria-label="Chave primária"
                              />
                            )}
                            {c.name}
                            {isSorted &&
                              (sortDir === 'ASC' ? (
                                <ArrowUp className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                              ) : (
                                <ArrowDown className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                              ))}
                          </span>
                        </th>
                      );
                    })}
                    <th className="px-2 py-2 text-right w-20">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {/* Newly inserted draft rows at top */}
                  {insertedRows.map((draft, dIdx) => (
                    <tr
                      key={draft.tempId}
                      data-testid={`table-draft-row-${dIdx}`}
                      className="bg-blue-50/70 dark:bg-blue-950/35"
                    >
                      <td className="px-2 py-1.5 font-mono text-[11px] font-semibold text-blue-700 dark:text-blue-300 text-right border-r border-slate-200 dark:border-slate-800">
                        +
                      </td>
                      {table.columns.map((col) => {
                        const isEditing =
                          activeCell?.kind === 'DRAFT' &&
                          activeCell.tempId === draft.tempId &&
                          activeCell.colName === col.name;
                        const isComputed = Boolean(col.computedBy);
                        const val = draft.values[col.name] ?? null;

                        const isSelected =
                          selectedCell?.kind === 'DRAFT' &&
                          selectedCell.tempId === draft.tempId &&
                          selectedCell.colName === col.name;

                        return (
                          <td
                            key={col.name}
                            data-table-grid-cell={tableCellKeyOf({ kind: 'DRAFT', tempId: draft.tempId, colName: col.name })}
                            onClick={() => {
                              setSelectedCell({ kind: 'DRAFT', tempId: draft.tempId, colName: col.name });
                              if (!isComputed && !isEditing) {
                                openCellEditor('DRAFT', draft.tempId, col.name, val);
                              } else {
                                gridScrollRef.current?.focus({ preventScroll: true });
                              }
                            }}
                            className={`px-3 py-1.5 border-r border-slate-200 dark:border-slate-800 whitespace-nowrap cursor-pointer ${
                              isSelected ? 'ring-2 ring-inset ring-blue-500' : ''
                            }`}
                          >
                            {isEditing ? (
                              <div className="flex items-center gap-1">
                                <input
                                  autoFocus
                                  value={activeCell.value}
                                  onChange={(e) =>
                                    setActiveCell({ ...activeCell, value: e.target.value })
                                  }
                                  onKeyDown={handleCellKeyDown}
                                  className="px-1.5 py-0.5 text-xs font-mono bg-white dark:bg-slate-900 border border-blue-600 rounded w-36"
                                />
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    commitActiveCellToStaging();
                                  }}
                                  aria-label="Confirmar célula"
                                  className="text-emerald-700 dark:text-emerald-400"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    commitActiveCellToStaging('', true);
                                  }}
                                  title="Definir como NULL"
                                  className="px-1 text-[10px] font-mono text-slate-500 border border-slate-300 dark:border-slate-600 rounded"
                                >
                                  NULL
                                </button>
                              </div>
                            ) : isComputed ? (
                              <span className="italic text-[11px] text-slate-400">(calculada)</span>
                            ) : (
                              renderCellDisplayValue(val, col.dataType)
                            )}
                          </td>
                        );
                      })}
                      <td className="px-2 py-1.5 text-right">
                        <button
                          type="button"
                          onClick={() =>
                            setInsertedRows((prev) =>
                              prev.filter((r) => r.tempId !== draft.tempId)
                            )
                          }
                          aria-label="Remover rascunho"
                          className="p-1 text-slate-500 hover:text-red-600 rounded"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}

                  {/* Existing loaded rows */}
                  {filteredRows.length === 0 && insertedRows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={table.columns.length + 2}
                        className="px-4 py-8 text-center text-xs text-slate-500"
                      >
                        Nenhum registro encontrado.
                      </td>
                    </tr>
                  ) : (
                    filteredRows.map(({ row, idx }) => {
                      const isDeleted = deletedRowIndices.has(idx);
                      const rowPatch = stagedUpdates[idx] || {};

                      return (
                        <tr
                          key={idx}
                          className={
                            isDeleted
                              ? 'bg-red-50/75 dark:bg-red-950/35 line-through text-red-700 dark:text-red-300'
                              : 'hover:bg-blue-50/40 dark:hover:bg-blue-950/30'
                          }
                        >
                          <td className="px-2 py-1.5 font-mono text-[11px] text-slate-400 text-right border-r border-slate-100 dark:border-slate-800">
                            {pageIndex * pageSize + idx + 1}
                          </td>
                          {table.columns.map((col) => {
                            const isModified = Object.prototype.hasOwnProperty.call(
                              rowPatch,
                              col.name
                            );
                            const val = isModified ? rowPatch[col.name] : row[col.name];
                            const isEditing =
                              activeCell?.kind === 'EXISTING' &&
                              activeCell.rowIndex === idx &&
                              activeCell.colName === col.name;
                            const isBlob = col.dataType.toUpperCase().includes('BLOB');
                            const isComputed = Boolean(col.computedBy);

                            const isSelected =
                              selectedCell?.kind === 'EXISTING' &&
                              selectedCell.rowIndex === idx &&
                              selectedCell.colName === col.name;

                            return (
                              <td
                                key={col.name}
                                data-testid={`table-cell-${idx}-${col.name}`}
                                data-table-grid-cell={tableCellKeyOf({ kind: 'EXISTING', rowIndex: idx, colName: col.name })}
                                onClick={() => {
                                  setSelectedCell({ kind: 'EXISTING', rowIndex: idx, colName: col.name });
                                  if (!isEditing) {
                                    gridScrollRef.current?.focus({ preventScroll: true });
                                  }
                                }}
                                onDoubleClick={() => {
                                  setSelectedCell({ kind: 'EXISTING', rowIndex: idx, colName: col.name });
                                  if (!isDeleted && !isBlob && !isComputed) {
                                    openCellEditor('EXISTING', idx, col.name, val);
                                  }
                                }}
                                title={
                                  isComputed
                                    ? 'Coluna calculada (COMPUTED BY)'
                                    : isDeleted
                                      ? 'Linha marcada para exclusão'
                                      : 'Clique para selecionar (setas navegam) · Duplo clique ou F2 para editar'
                                }
                                className={`px-3 py-1.5 border-r border-slate-100 dark:border-slate-800 whitespace-nowrap ${
                                  isModified && !isDeleted
                                    ? 'bg-amber-50 dark:bg-amber-950/50 ring-1 ring-inset ring-amber-300/70 dark:ring-amber-700/70'
                                    : ''
                                } ${
                                  isSelected
                                    ? 'ring-2 ring-inset ring-blue-500'
                                    : ''
                                }`}
                              >
                                {isEditing ? (
                                  <div className="flex items-center gap-1">
                                    <input
                                      autoFocus
                                      data-testid="table-cell-editor-input"
                                      value={activeCell.value}
                                      onChange={(e) =>
                                        setActiveCell({ ...activeCell, value: e.target.value })
                                      }
                                      onKeyDown={handleCellKeyDown}
                                      className="px-1.5 py-0.5 text-xs font-mono bg-white dark:bg-slate-900 border border-blue-600 rounded w-36"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => commitActiveCellToStaging()}
                                      aria-label="Confirmar célula"
                                      className="text-emerald-700 dark:text-emerald-400"
                                    >
                                      <Check className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => commitActiveCellToStaging('', true)}
                                      title="Definir como NULL"
                                      className="px-1 text-[10px] font-mono text-slate-500 border border-slate-300 dark:border-slate-600 rounded"
                                    >
                                      NULL
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setActiveCell(null)}
                                      aria-label="Cancelar edição"
                                      className="text-slate-400"
                                    >
                                      <X className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                ) : isBlob ? (
                                  <button
                                    type="button"
                                    disabled={loadingBlobCell === `${idx}:${col.name}`}
                                    onClick={() => void handleInspectBlobCell(idx, col.name, val)}
                                    className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-400 hover:underline font-mono text-xs"
                                  >
                                    {loadingBlobCell === `${idx}:${col.name}` ? (
                                      <Loader2 className="w-3 h-3 animate-spin" />
                                    ) : (
                                      <FileText className="w-3 h-3" />
                                    )}
                                    <span className="truncate max-w-[180px]">
                                      {val ? String(val).replace(/\n/g, ' ') : '(BLOB)'}
                                    </span>
                                  </button>
                                ) : (
                                  <div className="inline-flex items-center gap-1.5">
                                    {renderCellDisplayValue(val, col.dataType)}
                                    {val !== null && val !== undefined && fkByColumn.has(col.name) && (
                                      <button
                                        type="button"
                                        title={`Ir para ${fkByColumn.get(col.name)!.refTable} onde ${fkByColumn.get(col.name)!.refColumn} = ${String(val)}`}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          const fk = fkByColumn.get(col.name)!;
                                          const fkType = resolveDomainDataType(col.dataType, db);
                                          onOpenInSql(
                                            `SELECT FIRST 100 * FROM ${quoteSqlIdentifier(fk.refTable)} WHERE ${quoteSqlIdentifier(fk.refColumn)} = ${toFirebirdSqlLiteral(val, fkType)};`,
                                            true
                                          );
                                        }}
                                        className="p-0.5 text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 rounded"
                                      >
                                        <ExternalLink className="w-3 h-3" />
                                      </button>
                                    )}
                                  </div>
                                )}
                              </td>
                            );
                          })}
                          <td className="px-2 py-1.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-0.5">
                              <button
                                type="button"
                                onClick={() => handleAddDraftRow({ ...row, ...rowPatch })}
                                title="Duplicar registro como nova linha"
                                aria-label={`Duplicar registro ${idx + 1}`}
                                className="p-1 text-slate-400 hover:text-blue-600 rounded"
                              >
                                <CopyPlus className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleToggleDeleteRow(idx)}
                                title={
                                  isDeleted
                                    ? 'Desfazer marcação de exclusão'
                                    : 'Marcar linha para exclusão'
                                }
                                aria-label={
                                  isDeleted
                                    ? `Desfazer exclusão do registro ${idx + 1}`
                                    : `Marcar registro ${idx + 1} para exclusão`
                                }
                                className={`p-1 rounded ${
                                  isDeleted
                                    ? 'text-amber-700 dark:text-amber-400 hover:bg-amber-100'
                                    : 'text-slate-400 hover:text-red-600'
                                }`}
                              >
                                {isDeleted ? (
                                  <RotateCcw className="w-3.5 h-3.5" />
                                ) : (
                                  <Trash2 className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Dica: Use as setas do teclado (← → ↑ ↓) para navegar e rolar pelas colunas. Dê duplo clique ou pressione F2/Enter na célula selecionada para editar (Tab avança, Enter confirma, Esc cancela).
            </p>
          </div>
        )}

        {activeTab === 'DEPS' && (
          <div className="space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-slate-500">
                {liveDeps
                  ? 'Dependências reais consultadas via RDB$DEPENDENCIES.'
                  : 'Dependências inferidas dos metadados carregados.'}
              </span>
              {db.connected && (
                <button
                  type="button"
                  disabled={loadingLiveDeps}
                  onClick={() => {
                    setLoadingLiveDeps(true);
                    void desktopLoadDependencies(db.id, table.name).then((res) => {
                      if (res.ok) {
                        setLiveDeps({
                          dependsOn: res.dependsOn || [],
                          usedBy: res.usedBy || [],
                        });
                      }
                      setLoadingLiveDeps(false);
                    });
                  }}
                  className="px-2.5 py-1 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1"
                >
                  <RefreshCw className={`w-3 h-3 ${loadingLiveDeps ? 'animate-spin' : ''}`} />
                  Consultar RDB$DEPENDENCIES
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div>
                <h3 className="font-display font-semibold text-slate-900 dark:text-slate-100 mb-2">
                  {table.name} depende de ({liveDeps ? liveDeps.dependsOn.length : deps.dependsOn.length})
                </h3>
                <div className="border border-slate-200 dark:border-slate-800 rounded-md divide-y divide-slate-100 dark:divide-slate-800">
                  {liveDeps ? (
                    liveDeps.dependsOn.length === 0 ? (
                      <div className="p-4 text-slate-400">Sem dependências em RDB$DEPENDENCIES.</div>
                    ) : (
                      liveDeps.dependsOn.map((d, i) => (
                        <div key={i} className="px-3 py-2 flex items-center justify-between">
                          <span className="font-mono font-semibold">{d.objectName}</span>
                          <span className="text-slate-500">
                            {d.objectType}
                            {d.fieldName ? ` · ${d.fieldName}` : ''}
                          </span>
                        </div>
                      ))
                    )
                  ) : deps.dependsOn.length === 0 ? (
                    <div className="p-4 text-slate-400">Sem dependências externas.</div>
                  ) : (
                    deps.dependsOn.map((d, i) => (
                      <div key={i} className="px-3 py-2 flex items-center justify-between">
                        <span className="font-mono font-semibold">{d.name}</span>
                        <span className="text-slate-500">
                          {d.type} · {d.relation}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
              <div>
                <h3 className="font-display font-semibold text-slate-900 dark:text-slate-100 mb-2">
                  Objetos que dependem de {table.name} ({liveDeps ? liveDeps.usedBy.length : deps.dependedBy.length})
                </h3>
                <div className="border border-slate-200 dark:border-slate-800 rounded-md divide-y divide-slate-100 dark:divide-slate-800">
                  {liveDeps ? (
                    liveDeps.usedBy.length === 0 ? (
                      <div className="p-4 text-slate-400">Nenhum objeto dependente em RDB$DEPENDENCIES.</div>
                    ) : (
                      liveDeps.usedBy.map((d, i) => (
                        <div key={i} className="px-3 py-2 flex items-center justify-between">
                          <span className="font-mono font-semibold">{d.objectName}</span>
                          <span className="text-slate-500">
                            {d.objectType}
                            {d.fieldName ? ` · ${d.fieldName}` : ''}
                          </span>
                        </div>
                      ))
                    )
                  ) : deps.dependedBy.length === 0 ? (
                    <div className="p-4 text-slate-400">Nenhum objeto dependente encontrado.</div>
                  ) : (
                    deps.dependedBy.map((d, i) => (
                      <div key={i} className="px-3 py-2 flex items-center justify-between">
                        <span className="font-mono font-semibold">{d.name}</span>
                        <span className="text-slate-500">
                          {d.type} · {d.relation}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'GRANTS' && (
          <div className="border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="px-3 py-2 font-semibold">Role / Usuário</th>
                  {(['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'REFERENCES'] as const).map((p) => (
                    <th key={p} className="px-3 py-2 font-mono font-semibold text-center">
                      {p}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {grantees.map((grantee) => {
                  const grant = db.grants.find(
                    (g) =>
                      g.objectType === 'TABLE' &&
                      g.objectName === table.name &&
                      g.grantee === grantee
                  );
                  return (
                    <tr key={grantee} className="hover:bg-slate-50 dark:hover:bg-slate-900/50">
                      <td className="px-3 py-2 font-mono font-semibold">{grantee}</td>
                      {(['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'REFERENCES'] as const).map(
                        (priv) => {
                          const checked = grant?.privileges.includes(priv) ?? false;
                          return (
                            <td key={priv} className="px-3 py-2 text-center">
                              <input
                                type="checkbox"
                                aria-label={`${priv} em ${table.name} para ${grantee}`}
                                checked={checked}
                                onChange={() => toggleGrantPrivilege(grantee, priv)}
                                className="rounded border-slate-300 dark:border-slate-700 text-blue-700 focus:ring-blue-600"
                              />
                            </td>
                          );
                        }
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {activeTab === 'DDL' && (
          <div className="flex flex-col h-full min-h-[340px] space-y-2">
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(ddl);
                  setCopiedDdl(true);
                  setTimeout(() => setCopiedDdl(false), 1800);
                }}
                className="px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
              >
                {copiedDdl ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {copiedDdl ? 'Copiado' : 'Copiar DDL'}
              </button>
              <button
                type="button"
                onClick={() => downloadTextFile(`${table.name.toLowerCase()}.sql`, ddl)}
                className="px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
              >
                <Download className="w-3.5 h-3.5" /> Baixar .SQL
              </button>
              <button
                type="button"
                onClick={() => onOpenInSql(ddl, false)}
                className="px-2.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded flex items-center gap-1"
              >
                <Terminal className="w-3.5 h-3.5" /> Abrir no Editor SQL
              </button>
            </div>
            <div className="flex-1 min-h-0">
              <SqlCodeEditor value={ddl} readOnly ariaLabel={`DDL da tabela ${table.name}`} />
            </div>
          </div>
        )}
      </div>

      {/* Binary BLOB Inspector Modal (#58, #64) */}
      {binaryBlobModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={binaryBlobModal.title}
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-2xl w-full max-w-2xl max-h-[85vh] flex flex-col overflow-hidden text-xs">
            <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                  {binaryBlobModal.title}
                </div>
                <div className="text-[11px] text-slate-500 font-mono">
                  MIME: {binaryBlobModal.data.mimeType || 'application/octet-stream'} ·{' '}
                  {binaryBlobModal.data.byteLength ?? 0} bytes
                </div>
              </div>
              <div className="flex items-center gap-2">
                {binaryBlobModal.data.base64 && (
                  <a
                    href={`data:${binaryBlobModal.data.mimeType || 'application/octet-stream'};base64,${binaryBlobModal.data.base64}`}
                    download={`${table.name.toLowerCase()}_blob.bin`}
                    className="px-2.5 py-1 bg-blue-700 text-white rounded font-medium inline-flex items-center gap-1"
                  >
                    <Download className="w-3.5 h-3.5" /> Baixar Binário
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => setBinaryBlobModal(null)}
                  className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="p-4 overflow-auto flex-1 space-y-3">
              {binaryBlobModal.data.base64 &&
              binaryBlobModal.data.mimeType?.startsWith('image/') ? (
                <img
                  src={`data:${binaryBlobModal.data.mimeType};base64,${binaryBlobModal.data.base64}`}
                  alt={binaryBlobModal.title}
                  className="max-w-full max-h-[55vh] mx-auto rounded border border-slate-200 dark:border-slate-800"
                />
              ) : (
                <pre className="p-3 bg-slate-950 text-slate-200 rounded font-mono text-[11px] whitespace-pre-wrap break-all max-h-[55vh] overflow-auto">
                  {binaryBlobModal.data.base64
                    ? `Base64 (primeiros 4000 chars):\n${binaryBlobModal.data.base64.slice(0, 4000)}`
                    : '(BLOB vazio)'}
                </pre>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
