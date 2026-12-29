import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  CheckCircle2,
  RotateCcw,
  Download,
  Clock,
  FileSearch,
  BarChart3,
  MessageSquare,
  History,
  Table2,
  Sparkles,
  FileText,
  AlignLeft,
  ShieldAlert,
  Loader2,
  Square,
  Plus,
  Trash2,
  Undo2,
  Save,
  Code2,
  Copy,
  CopyPlus,
  Check,
  X,
  ArrowUp,
  ArrowDown,
  Lock,
  Pencil,
  Ban,
  RefreshCw,
  FolderOpen,
  Star,
  Search,
  ExternalLink,
  Maximize2,
  Minimize2,
  ArrowLeft,
  Eraser,
} from 'lucide-react';
import {
  FirebirdDatabase,
  IsolationLevel,
  QueryResult,
  RowRecord,
  SqlHistoryItem,
  SqlValue,
  TransactionOptions,
  TransactionState,
} from '../engine/types';
import { SqlCodeEditor } from './SqlCodeEditor';
import {
  downloadTextFile,
  rowsToCsv,
  rowsToExcelXml,
  rowsToHtmlTable,
  rowsToMarkdown,
  rowsToSqlInserts,
} from '../utils/exportUtils';
import {
  analyzeSqlSafety,
  bindNamedParameters,
  extractNamedParameters,
  formatFirebirdSql,
  getContextSuggestions,
  NamedParamType,
} from '../engine/proFeatures';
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
  valuesAreEquivalent,
} from '../engine/gridEditEngine';
import { resolveSqlToExecute, splitSqlStatementsWithRanges } from '../engine/sqlStatementSplitter';
import { ResolvedSqlDefinition } from '../engine/sqlGoToDefinition';
import { SqlFileEncoding } from '../engine/sqlFileEncoding';
import { DEFAULT_QUERY_FOLDER, filterSqlHistory } from '../engine/savedQueries';
import { clampSqlEditorHeightPct, DEFAULT_SQL_EDITOR_HEIGHT_PCT } from '../engine/workspaceLayout';
import { lintFirebirdSql } from '../engine/sqlDiagnostics';
import { diagnoseFirebirdError } from '../engine/firebirdErrorCatalog';
import { SqlSubTab } from '../engine/sqlSubTabs';
import {
  computeNextGridPosition,
  formatCompactSqlPreview,
  handleSimpleGridScrollKeyDown,
  loadSqlResultViewPrefs,
  saveSqlResultViewPrefs,
  scrollCellIntoContainerView,
  shouldAutoExpandSqlResult,
} from '../engine/dataGridNavigation';

export interface GridApplyOutcome {
  ok: boolean;
  appliedCount: number;
  committed: boolean;
  error?: string;
  failedSql?: string;
}

interface SqlEditorTabProps {
  tabId?: string;
  db: FirebirdDatabase;
  sql: string;
  executedSql?: string;
  onChangeSql: (sql: string) => void;
  result: QueryResult | null;
  txState: TransactionState;
  history: SqlHistoryItem[];
  isExecuting?: boolean;
  onExecute: (sql: string) => void;
  onExecuteAll?: (statements: string[]) => Promise<QueryResult[]>;
  onCancel?: () => void;
  onPrepareOnly: (sql: string) => void;
  onApplyGridChanges?: (
    selectSql: string,
    statements: GridDmlStatement[],
    commitAfter: boolean
  ) => Promise<GridApplyOutcome>;
  onCommit: (retaining?: boolean) => void | Promise<void>;
  onRollback: (retaining?: boolean) => void | Promise<void>;
  onToggleAutoCommit: () => void;
  onChangeIsolation: (level: IsolationLevel) => void;
  onChangeTxOptions?: (options: TransactionOptions) => void;
  selectLimit?: number;
  onChangeSelectLimit?: (limit: number) => void;
  onOpenBlob: (title: string, value: string, onSave?: (nextVal: string) => void) => void;
  onNavigateToDefinition?: (def: ResolvedSqlDefinition) => void;
  filePath?: string;
  fileName?: string;
  encoding?: SqlFileEncoding;
  dirty?: boolean;
  onOpenSqlFile?: () => void;
  onSaveSqlFile?: () => void;
  onSaveSqlFileAs?: () => void;
  onChangeEncoding?: (encoding: SqlFileEncoding) => void;
  onSaveFavorite?: (title: string, folder: string, sql: string) => void;
  existingFavoriteFolders?: string[];
  onOpenSqlInNewTab?: (sql: string) => void;
  editorHeightPct?: number;
  onChangeEditorHeightPct?: (pct: number) => void;
  onOpenSnippets?: () => void;
  onOpenAiSettings?: () => void;
  onCelebrate?: (label: string) => void;
  subTabs?: SqlSubTab[];
  activeSubTabId?: string;
  onSelectSubTab?: (subTabId: string) => void;
  onAddSubTab?: () => void;
  onCloseSubTab?: (subTabId: string) => void;
}

const QUICK_SNIPPETS: { label: string; sql: string }[] = [
  {
    label: 'Faturamento por Cliente (JOIN + GROUP BY)',
    sql: `SELECT
  c.ID,
  c.NOME,
  c.UF,
  COUNT(p.ID) AS QTD_PEDIDOS,
  COALESCE(SUM(p.VALOR_TOTAL), 0) AS TOTAL_COMPRAS
FROM CLIENTES c
LEFT JOIN PEDIDOS p ON p.CLIENTE_ID = c.ID
WHERE c.ATIVO = 'S'
GROUP BY c.ID, c.NOME, c.UF
ORDER BY TOTAL_COMPRAS DESC;`,
  },
  {
    label: 'Consultar View VW_ESTOQUE_CATALOGO',
    sql: `SELECT FIRST 10 *
FROM VW_ESTOQUE_CATALOGO
ORDER BY PRECO_UNITARIO DESC;`,
  },
  {
    label: 'Executar Procedure SP_TOP_VENDEDORES',
    sql: `SELECT * FROM SP_TOP_VENDEDORES;`,
  },
  {
    label: 'Consultar Tabelas de Sistema (RDB$RELATIONS)',
    sql: `SELECT RDB$RELATION_NAME, RDB$RELATION_TYPE, RDB$OWNER_NAME
FROM RDB$RELATIONS
ORDER BY RDB$RELATION_TYPE, RDB$RELATION_NAME;`,
  },
  {
    label: 'Inserir Novo Cliente (Dispara Trigger BI + Generator)',
    sql: `INSERT INTO CLIENTES (NOME, CNPJ, EMAIL, CIDADE, UF, LIMITE_CREDITO)
VALUES ('TechSul Sistemas Ltda', '78.901.234/0001-56', 'ti@techsul.com.br', 'Porto Alegre', 'RS', 75000.00);`,
  },
  {
    label: 'Consultar Monitoramento (MON$ATTACHMENTS)',
    sql: `SELECT * FROM MON$ATTACHMENTS;`,
  },
  {
    label: 'EXECUTE BLOCK Parametrizado (:P_UF)',
    sql: `EXECUTE BLOCK (P_UF CHAR(2) = :P_UF)
RETURNS (ID INTEGER, NOME VARCHAR(120), CIDADE VARCHAR(60))
AS
BEGIN
  SELECT ID, NOME, CIDADE FROM CLIENTES WHERE UF = :P_UF;
END`,
  },
  {
    label: 'Snippet PSQL — Trigger de Auditoria',
    sql: `SET TERM ^ ;
CREATE OR ALTER TRIGGER TRG_CLIENTES_AUDIT AFTER UPDATE ON CLIENTES
AS
BEGIN
  INSERT INTO AUDITORIA_LOG (TABELA, OPERACAO, CHAVE_REGISTRO, USUARIO, DETALHES)
  VALUES ('CLIENTES', 'UPDATE', NEW.ID, CURRENT_USER, 'Registro atualizado');
END^
SET TERM ; ^`,
  },
];

type SubTab = 'DATA' | 'PLAN' | 'PERF' | 'MSG' | 'HISTORY';

type CellRef =
  | { kind: 'EXISTING'; origIdx: number; colName: string }
  | { kind: 'INSERTED'; tempId: string; colName: string };

type EditingCellState = CellRef & { draft: string };

interface CellContextMenuState {
  x: number;
  y: number;
  cell: CellRef;
}

export const SqlEditorTab: React.FC<SqlEditorTabProps> = ({
  tabId,
  db,
  sql,
  executedSql,
  onChangeSql,
  result,
  txState,
  history,
  isExecuting = false,
  onExecute,
  onExecuteAll,
  onCancel,
  onPrepareOnly,
  onApplyGridChanges,
  onCommit,
  onRollback,
  onToggleAutoCommit,
  onChangeIsolation,
  onChangeTxOptions,
  selectLimit = 500,
  onChangeSelectLimit,
  onOpenBlob,
  onNavigateToDefinition,
  filePath,
  fileName,
  encoding = 'UTF-8',
  dirty = false,
  onOpenSqlFile,
  onSaveSqlFile,
  onSaveSqlFileAs,
  onChangeEncoding,
  onSaveFavorite,
  existingFavoriteFolders = [],
  onOpenSqlInNewTab,
  editorHeightPct = DEFAULT_SQL_EDITOR_HEIGHT_PCT,
  onChangeEditorHeightPct,
  onOpenSnippets,
  onOpenAiSettings,
  onCelebrate,
  subTabs,
  activeSubTabId,
  onSelectSubTab,
  onAddSubTab,
  onCloseSubTab,
}) => {
  const [subTab, setSubTab] = useState<SubTab>('DATA');
  const [gridFilter, setGridFilter] = useState('');
  const [exportFormat, setExportFormat] = useState<'CSV' | 'XLS' | 'JSON' | 'SQL' | 'HTML' | 'MD'>('CSV');
  const [paramValues, setParamValues] = useState<Record<string, string>>({ P_UF: 'SP' });
  const [paramTypes, setParamTypes] = useState<Record<string, NamedParamType>>({});
  const [pendingDangerSql, setPendingDangerSql] = useState<{ sql: string; reason: string } | null>(null);
  const [editorSelection, setEditorSelection] = useState<{ start: number; end: number }>({
    start: 0,
    end: 0,
  });
  const [flashedCellKey, setFlashedCellKey] = useState<string | null>(null);
  const flashTimerRef = useRef<number | null>(null);
  const [execFeedback, setExecFeedback] = useState<'idle' | 'success' | 'error'>('idle');
  const lastResultRef = useRef<QueryResult | null>(result);
  // Multi-statement Execute All results (#66)
  const [batchResults, setBatchResults] = useState<QueryResult[]>([]);
  const [activeBatchIdx, setActiveBatchIdx] = useState(0);
  const [batchRunning, setBatchRunning] = useState(false);
  // Open-transaction duration warning (#63)
  const [txOpenSeconds, setTxOpenSeconds] = useState(0);
  // Opt-in AI error explanation & plan optimization (#73)
  const [aiExplainLoading, setAiExplainLoading] = useState(false);
  const [aiExplainText, setAiExplainText] = useState<string | null>(null);
  const [aiExplainError, setAiExplainError] = useState<string | null>(null);
  const [aiPlanLoading, setAiPlanLoading] = useState(false);
  const [aiPlanText, setAiPlanText] = useState<string | null>(null);
  const [aiPlanError, setAiPlanError] = useState<string | null>(null);
  // IBExpert-style clean / expanded SQL results view
  const [resultViewMode, setResultViewMode] = useState<'SPLIT' | 'RESULTS_ONLY'>('SPLIT');
  const [autoExpandOnSelect, setAutoExpandOnSelect] = useState<boolean>(
    () => loadSqlResultViewPrefs().autoExpandOnSelect
  );
  const [isResultCleared, setIsResultCleared] = useState(false);

  const toggleAutoExpandOnSelect = useCallback(() => {
    setAutoExpandOnSelect((prev) => {
      const next = !prev;
      saveSqlResultViewPrefs({ autoExpandOnSelect: next });
      return next;
    });
  }, []);

  const effectiveResult = isResultCleared
    ? null
    : batchResults.length > 0
      ? (batchResults[activeBatchIdx] ?? result)
      : result;

  useEffect(() => {
    setIsResultCleared(false);
    setBatchResults([]);
    setActiveBatchIdx(0);
    setAiExplainText(null);
    setAiExplainError(null);
    setAiPlanText(null);
    setAiPlanError(null);
  }, [result]);

  useEffect(() => {
    if (!txState.active || txState.pendingOps === 0) {
      setTxOpenSeconds(0);
      return;
    }
    const startMs = txState.startedAt ? Date.parse(txState.startedAt) || Date.now() : Date.now();
    const tick = () => setTxOpenSeconds(Math.max(0, Math.floor((Date.now() - startMs) / 1000)));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [txState.active, txState.pendingOps, txState.startedAt]);

  const cellKeyOf = (cell: CellRef) =>
    cell.kind === 'INSERTED' ? `ins:${cell.tempId}:${cell.colName}` : `ex:${cell.origIdx}:${cell.colName}`;

  const triggerCellFlash = useCallback((cell: CellRef) => {
    const k = cellKeyOf(cell);
    setFlashedCellKey(k);
    if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
    flashTimerRef.current = window.setTimeout(() => {
      setFlashedCellKey(null);
      flashTimerRef.current = null;
    }, 600);
  }, []);

  useEffect(() => {
    if (result && result !== lastResultRef.current) {
      lastResultRef.current = result;
      setExecFeedback(result.success ? 'success' : 'error');
      if (result.success && result.columns.length > 0) {
        setSubTab('DATA');
      }
      if (shouldAutoExpandSqlResult(result, autoExpandOnSelect)) {
        setResultViewMode('RESULTS_ONLY');
        window.requestAnimationFrame(() => {
          gridContainerRef.current?.focus({ preventScroll: true });
        });
      }
      const timer = window.setTimeout(() => setExecFeedback('idle'), 900);
      return () => window.clearTimeout(timer);
    }
    lastResultRef.current = result;
  }, [result, autoExpandOnSelect]);

  useEffect(() => {
    return () => {
      if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
    };
  }, []);

  // Favorite query popover state (#54)
  const [showFavPopover, setShowFavPopover] = useState(false);
  const [favTitle, setFavTitle] = useState('');
  const [favFolder, setFavFolder] = useState(DEFAULT_QUERY_FOLDER);

  // Searchable / filterable SQL History state (#53)
  const [historySearch, setHistorySearch] = useState('');
  const [historyDbFilter, setHistoryDbFilter] = useState('ALL');
  const [historyStatusFilter, setHistoryStatusFilter] = useState<'ALL' | 'SUCCESS' | 'ERROR'>('ALL');

  // Vertical resizable splitter between SQL editor and results grid (#9)
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const [isDraggingSplitter, setIsDraggingSplitter] = useState(false);

  const handleSplitterMouseDown = useCallback(
    (e: React.MouseEvent) => {
      if (!onChangeEditorHeightPct) return;
      e.preventDefault();
      setIsDraggingSplitter(true);
      const onMouseMove = (moveEvent: MouseEvent) => {
        const container = splitContainerRef.current;
        if (!container) return;
        const rect = container.getBoundingClientRect();
        if (rect.height <= 0) return;
        const nextPct = ((moveEvent.clientY - rect.top) / rect.height) * 100;
        onChangeEditorHeightPct(clampSqlEditorHeightPct(nextPct));
      };
      const onMouseUp = () => {
        setIsDraggingSplitter(false);
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', onMouseUp);
      };
      window.addEventListener('mousemove', onMouseMove);
      window.addEventListener('mouseup', onMouseUp);
    },
    [onChangeEditorHeightPct]
  );

  const historyDatabases = useMemo(() => {
    const set = new Set<string>();
    for (const item of history) {
      if (item.databaseAlias) set.add(item.databaseAlias);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [history]);

  const filteredHistory = useMemo(
    () =>
      filterSqlHistory(history, {
        search: historySearch,
        databaseAlias: historyDbFilter,
        status: historyStatusFilter,
      }),
    [history, historySearch, historyDbFilter, historyStatusFilter]
  );

  const handleConfirmSaveFavorite = (e: React.FormEvent) => {
    e.preventDefault();
    if (!onSaveFavorite) return;
    const trimmedTitle = favTitle.trim();
    if (!trimmedTitle || !sql.trim()) return;
    onSaveFavorite(trimmedTitle, favFolder.trim() || DEFAULT_QUERY_FOLDER, sql);
    setShowFavPopover(false);
    setFavTitle('');
  };

  // Editable grid state
  const [lastQuerySql, setLastQuerySql] = useState<string>(executedSql || sql);
  const [stagedUpdates, setStagedUpdates] = useState<Record<number, Record<string, SqlValue>>>({});
  const [insertedRows, setInsertedRows] = useState<InsertedDraftRow[]>([]);
  const [deletedRowIndices, setDeletedRowIndices] = useState<Set<number>>(new Set());
  const [selectedCell, setSelectedCell] = useState<CellRef | null>(null);
  const [editingCell, setEditingCell] = useState<EditingCellState | null>(null);
  const [sortState, setSortState] = useState<{ colName: string; dir: 'ASC' | 'DESC' } | null>(null);
  const [showSqlPreview, setShowSqlPreview] = useState(false);
  const [gridBusy, setGridBusy] = useState(false);
  const [gridNotice, setGridNotice] = useState<{
    type: 'success' | 'error' | 'info';
    message: string;
    sql?: string;
  } | null>(null);
  const [pendingProdGridCommit, setPendingProdGridCommit] = useState<boolean>(false);
  const [cellContextMenu, setCellContextMenu] = useState<CellContextMenuState | null>(null);
  const gridContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (executedSql) setLastQuerySql(executedSql);
  }, [executedSql]);

  // Reset staged edits whenever a fresh query result replaces the dataset
  useEffect(() => {
    setStagedUpdates({});
    setInsertedRows([]);
    setDeletedRowIndices(new Set());
    setSelectedCell(null);
    setEditingCell(null);
    setSortState(null);
    setShowSqlPreview(false);
    setPendingProdGridCommit(false);
  }, [result]);

  useEffect(() => {
    if (!cellContextMenu) return;
    const close = () => setCellContextMenu(null);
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
  }, [cellContextMenu]);

  const effectiveSelectSql = executedSql || lastQuerySql || sql;
  const editableTarget = useMemo(() => {
    if (!result || !result.success || result.statementType !== 'SELECT' || !db.connected) return null;
    return detectEditableGridTarget(effectiveSelectSql, db, result.columns);
  }, [effectiveSelectSql, db, result]);

  const canEditGrid = Boolean(editableTarget && onApplyGridChanges);

  const dmlStatements = useMemo(() => {
    if (!editableTarget || !result) return [];
    return buildAllGridDmlStatements(
      editableTarget,
      result.rows,
      stagedUpdates,
      insertedRows,
      deletedRowIndices
    );
  }, [editableTarget, result, stagedUpdates, insertedRows, deletedRowIndices]);

  const pendingCounts = useMemo(() => {
    let updates = 0;
    for (const rIdxStr of Object.keys(stagedUpdates)) {
      const rIdx = Number(rIdxStr);
      if (!deletedRowIndices.has(rIdx) && Object.keys(stagedUpdates[rIdx] || {}).length > 0) {
        updates++;
      }
    }
    const inserts = insertedRows.filter((r) => r.touched.size > 0).length;
    const deletes = deletedRowIndices.size;
    return { updates, inserts, deletes, total: updates + inserts + deletes };
  }, [stagedUpdates, insertedRows, deletedRowIndices]);

  const suggestions = useMemo(() => getContextSuggestions(db, sql), [db, sql]);
  const executionTarget = useMemo(
    () => resolveSqlToExecute(sql, editorSelection.start, editorSelection.end),
    [sql, editorSelection.start, editorSelection.end]
  );
  const detectedParams = useMemo(() => extractNamedParameters(executionTarget.sql || sql), [executionTarget.sql, sql]);

  const sqlDiagnostics = useMemo(
    () => lintFirebirdSql(sql, { environment: db.environment }),
    [sql, db.environment]
  );

  const errorDiagnosis = useMemo(
    () =>
      effectiveResult && !effectiveResult.success && effectiveResult.error
        ? diagnoseFirebirdError(effectiveResult.error, effectiveResult.iscErrorCode)
        : null,
    [effectiveResult]
  );

  const handleExplainErrorWithAi = async () => {
    if (!effectiveResult?.error || aiExplainLoading) return;
    const bridge = typeof window !== 'undefined' ? window.ibforgeDesktop?.ai : undefined;
    if (!bridge) {
      onOpenAiSettings?.();
      return;
    }
    setAiExplainLoading(true);
    setAiExplainError(null);
    try {
      const res = await bridge.analyze({
        task: 'diagnose_error',
        sql: effectiveSelectSql,
        errorText: effectiveResult.error,
        firebirdVersion: db.serverVersion,
      });
      if (res.ok && res.answer) {
        setAiExplainText(res.answer);
      } else {
        setAiExplainError(res.error || 'Assistente IA desativado ou indisponível.');
      }
    } finally {
      setAiExplainLoading(false);
    }
  };

  const handleOptimizePlanWithAi = async () => {
    if (!effectiveResult?.plan || aiPlanLoading) return;
    const bridge = typeof window !== 'undefined' ? window.ibforgeDesktop?.ai : undefined;
    if (!bridge) {
      onOpenAiSettings?.();
      return;
    }
    setAiPlanLoading(true);
    setAiPlanError(null);
    try {
      const fullPlan = effectiveResult.plan.explainedPlanText
        ? `${effectiveResult.plan.planText}\n\nEXPLAIN:\n${effectiveResult.plan.explainedPlanText}`
        : effectiveResult.plan.planText;
      const res = await bridge.analyze({
        task: 'optimize_plan',
        sql: effectiveSelectSql,
        planText: fullPlan,
        firebirdVersion: db.serverVersion,
      });
      if (res.ok && res.answer) {
        setAiPlanText(res.answer);
      } else {
        setAiPlanError(res.error || 'Assistente IA desativado ou indisponível.');
      }
    } finally {
      setAiPlanLoading(false);
    }
  };

  const resolveSqlWithParams = useCallback(
    (rawSql: string): string => {
      const localParams = extractNamedParameters(rawSql);
      if (localParams.length === 0) return rawSql;
      // Preserve EXECUTE BLOCK intact — never strip PSQL blocks down to their inner SELECT (#53)
      return bindNamedParameters(rawSql, paramValues, paramTypes);
    },
    [paramValues, paramTypes]
  );

  const handleRunAllStatements = useCallback(async () => {
    if (!onExecuteAll || batchRunning || isExecuting) return;
    const spans = splitSqlStatementsWithRanges(sql);
    const statements = spans.map((s) => resolveSqlWithParams(s.sql)).filter(Boolean);
    if (statements.length === 0) return;
    if (statements.length === 1) {
      onExecute(statements[0]);
      setSubTab('DATA');
      return;
    }
    setBatchRunning(true);
    setBatchResults([]);
    setActiveBatchIdx(0);
    try {
      const results = await onExecuteAll(statements);
      setBatchResults(results);
      setActiveBatchIdx(0);
      setSubTab('DATA');
    } finally {
      setBatchRunning(false);
    }
  }, [batchRunning, isExecuting, onExecute, onExecuteAll, resolveSqlWithParams, sql]);

  const runWithSafetyCheck = useCallback(
    (rawSql: string, bypassGuard = false) => {
      const finalSql = resolveSqlWithParams(rawSql).trim();
      if (!finalSql) return;
      if (!bypassGuard) {
        const safety = analyzeSqlSafety(db, finalSql);
        if (safety.dangerous) {
          setPendingDangerSql({ sql: finalSql, reason: safety.reason });
          return;
        }
      }
      setPendingDangerSql(null);
      setGridNotice(null);
      setBatchResults([]);
      setLastQuerySql(finalSql);
      onExecute(finalSql);
      setSubTab('DATA');
    },
    [db, onExecute, resolveSqlWithParams]
  );

  const runActiveSql = useCallback(
    (overrideSelection?: { start: number; end: number }) => {
      const sel = overrideSelection ?? editorSelection;
      const target = resolveSqlToExecute(sql, sel.start, sel.end);
      runWithSafetyCheck(target.sql, false);
    },
    [editorSelection, runWithSafetyCheck, sql]
  );

  // Global F9 / Ctrl+Shift+F9 shortcut when SQL tab is visible
  useEffect(() => {
    const onWindowKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'F9' || e.altKey) return;
      if (document.querySelector('[role="dialog"], [aria-modal="true"]')) return;
      if (isExecuting || batchRunning) return;
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && onExecuteAll) {
        e.preventDefault();
        void handleRunAllStatements();
        return;
      }
      if (!e.ctrlKey && !e.metaKey && !e.shiftKey) {
        e.preventDefault();
        runActiveSql();
      }
    };
    window.addEventListener('keydown', onWindowKeyDown);
    return () => window.removeEventListener('keydown', onWindowKeyDown);
  }, [batchRunning, handleRunAllStatements, isExecuting, onExecuteAll, runActiveSql]);

  // Preserve original index across filter + sort so edits always map to exact original rows
  const displayRows = useMemo(() => {
    if (!effectiveResult || !effectiveResult.rows.length) return [] as { row: RowRecord; origIdx: number }[];
    const q = gridFilter.trim().toLowerCase();
    const mapped = effectiveResult.rows.map((row, origIdx) => {
      const mods = batchResults.length > 1 ? undefined : stagedUpdates[origIdx];
      const merged = mods ? { ...row, ...mods } : row;
      return { row: merged, origIdx };
    });
    const filtered = q
      ? mapped.filter(({ row }) =>
          Object.values(row).some((v) => v !== null && v !== undefined && String(v).toLowerCase().includes(q))
        )
      : mapped;

    if (!sortState) return filtered;
    const { colName, dir } = sortState;
    const factor = dir === 'ASC' ? 1 : -1;
    return [...filtered].sort((a, b) => {
      const va = a.row[colName];
      const vb = b.row[colName];
      if (va === null || va === undefined) return vb === null || vb === undefined ? 0 : 1;
      if (vb === null || vb === undefined) return -1;
      if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * factor;
      return String(va).localeCompare(String(vb), undefined, { numeric: true, sensitivity: 'base' }) * factor;
    });
  }, [effectiveResult, batchResults.length, gridFilter, stagedUpdates, sortState]);

  const colTypeOf = useCallback(
    (colName: string): string => {
      if (editableTarget?.columnTypes[colName]) return editableTarget.columnTypes[colName];
      return effectiveResult?.columns.find((c) => c.name === colName)?.dataType || 'VARCHAR';
    },
    [editableTarget, effectiveResult]
  );

  const isColEditable = useCallback(
    (colName: string): boolean => Boolean(canEditGrid && editableTarget?.editableColumns.has(colName)),
    [canEditGrid, editableTarget]
  );

  const getEffectiveValue = useCallback(
    (cell: CellRef): SqlValue => {
      if (cell.kind === 'INSERTED') {
        const draft = insertedRows.find((r) => r.tempId === cell.tempId);
        return draft ? draft.values[cell.colName] ?? null : null;
      }
      const mods = stagedUpdates[cell.origIdx];
      if (mods && cell.colName in mods) return mods[cell.colName];
      return result?.rows[cell.origIdx]?.[cell.colName] ?? null;
    },
    [insertedRows, stagedUpdates, result]
  );

  const stageCellValue = useCallback(
    (cell: CellRef, nextVal: SqlValue) => {
      if (!isColEditable(cell.colName)) return;
      const dt = colTypeOf(cell.colName);

      if (cell.kind === 'INSERTED') {
        setInsertedRows((prev) =>
          prev.map((r) => {
            if (r.tempId !== cell.tempId) return r;
            const touched = new Set(r.touched);
            touched.add(cell.colName);
            return { ...r, values: { ...r.values, [cell.colName]: nextVal }, touched };
          })
        );
        triggerCellFlash(cell);
        return;
      }

      const originalVal = result?.rows[cell.origIdx]?.[cell.colName] ?? null;
      setStagedUpdates((prev) => {
        const existingRowMods = { ...(prev[cell.origIdx] || {}) };
        if (valuesAreEquivalent(originalVal, nextVal, dt)) {
          delete existingRowMods[cell.colName];
        } else {
          existingRowMods[cell.colName] = nextVal;
        }
        const next = { ...prev };
        if (Object.keys(existingRowMods).length === 0) {
          delete next[cell.origIdx];
        } else {
          next[cell.origIdx] = existingRowMods;
        }
        return next;
      });
      triggerCellFlash(cell);
    },
    [colTypeOf, isColEditable, result, triggerCellFlash]
  );

  const revertSingleCell = useCallback((origIdx: number, colName: string) => {
    setStagedUpdates((prev) => {
      const existingRowMods = { ...(prev[origIdx] || {}) };
      delete existingRowMods[colName];
      const next = { ...prev };
      if (Object.keys(existingRowMods).length === 0) delete next[origIdx];
      else next[origIdx] = existingRowMods;
      return next;
    });
  }, []);

  const beginEditCell = useCallback(
    (cell: CellRef) => {
      if (!isColEditable(cell.colName)) return;
      if (cell.kind === 'EXISTING' && deletedRowIndices.has(cell.origIdx)) return;
      const dt = colTypeOf(cell.colName);
      const curVal = getEffectiveValue(cell);
      if (dt.toUpperCase().includes('BLOB')) {
        onOpenBlob(`${editableTarget?.tableName || ''}.${cell.colName}`, curVal === null || curVal === undefined ? '' : String(curVal), (updatedText) => {
          stageCellValue(cell, updatedText);
        });
        return;
      }
      setSelectedCell(cell);
      setEditingCell({ ...cell, draft: formatCellForInput(curVal, dt) });
      setGridNotice(null);
    },
    [colTypeOf, deletedRowIndices, editableTarget, getEffectiveValue, isColEditable, onOpenBlob, stageCellValue]
  );

  const commitInlineEdit = useCallback(
    (moveDir?: 'NEXT' | 'PREV') => {
      if (!editingCell || !result) return;
      const dt = colTypeOf(editingCell.colName);
      const parsed = parseEditedCellInput(editingCell.draft, dt);
      if (parsed.error) {
        setGridNotice({ type: 'error', message: parsed.error });
        return;
      }
      stageCellValue(editingCell, parsed.value);
      setGridNotice(null);

      if (moveDir) {
        const editableCols = result.columns
          .map((c) => c.name)
          .filter((name) => isColEditable(name));
        const idx = editableCols.indexOf(editingCell.colName);
        const nextIdx = moveDir === 'NEXT' ? idx + 1 : idx - 1;
        if (nextIdx >= 0 && nextIdx < editableCols.length) {
          const nextCol = editableCols[nextIdx];
          const nextCell: CellRef =
            editingCell.kind === 'INSERTED'
              ? { kind: 'INSERTED', tempId: editingCell.tempId, colName: nextCol }
              : { kind: 'EXISTING', origIdx: editingCell.origIdx, colName: nextCol };
          setEditingCell(null);
          // Queue next cell edit cleanly
          requestAnimationFrame(() => beginEditCell(nextCell));
          return;
        }
      }
      setEditingCell(null);
    },
    [beginEditCell, colTypeOf, editingCell, isColEditable, result, stageCellValue]
  );

  const handleInsertNewRow = useCallback(
    (cloneFrom?: RowRecord) => {
      if (!canEditGrid || !editableTarget || !result) return;
      const tempId = `new-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const values: Record<string, SqlValue> = {};
      const touched = new Set<string>();
      const pkSet = new Set(
        editableTarget.keyMode === 'PRIMARY_KEY' && editableTarget.keyColumns.length === 1
          ? editableTarget.keyColumns
          : []
      );

      for (const col of result.columns) {
        if (!editableTarget.editableColumns.has(col.name)) continue;
        if (cloneFrom && !pkSet.has(col.name)) {
          values[col.name] = cloneFrom[col.name] ?? null;
          touched.add(col.name);
        } else {
          values[col.name] = null;
        }
      }

      const newDraft: InsertedDraftRow = { tempId, values, touched };
      setInsertedRows((prev) => [newDraft, ...prev]);
      const firstEditable = result.columns.find((c) => editableTarget.editableColumns.has(c.name))?.name;
      if (firstEditable) {
        const targetCell: CellRef = { kind: 'INSERTED', tempId, colName: firstEditable };
        setSelectedCell(targetCell);
        setEditingCell({
          ...targetCell,
          draft: formatCellForInput(values[firstEditable] ?? null, colTypeOf(firstEditable)),
        });
      }
      setGridNotice(null);
    },
    [canEditGrid, colTypeOf, editableTarget, result]
  );

  const handleToggleDeleteSelectedRow = useCallback(
    (targetCell?: CellRef | null) => {
      const ref = targetCell ?? selectedCell;
      if (!ref || !canEditGrid) return;
      if (ref.kind === 'INSERTED') {
        setInsertedRows((prev) => prev.filter((r) => r.tempId !== ref.tempId));
        if (editingCell?.kind === 'INSERTED' && editingCell.tempId === ref.tempId) setEditingCell(null);
        if (selectedCell?.kind === 'INSERTED' && selectedCell.tempId === ref.tempId) setSelectedCell(null);
        return;
      }
      setDeletedRowIndices((prev) => {
        const next = new Set(prev);
        if (next.has(ref.origIdx)) next.delete(ref.origIdx);
        else next.add(ref.origIdx);
        return next;
      });
      if (editingCell?.kind === 'EXISTING' && editingCell.origIdx === ref.origIdx) {
        setEditingCell(null);
      }
    },
    [canEditGrid, editingCell, selectedCell]
  );

  const handleDiscardAllDrafts = useCallback(() => {
    setStagedUpdates({});
    setInsertedRows([]);
    setDeletedRowIndices(new Set());
    setEditingCell(null);
    setShowSqlPreview(false);
    setPendingProdGridCommit(false);
    setGridNotice({ type: 'info', message: 'Alterações em rascunho descartadas.' });
  }, []);

  const handleApplyChanges = useCallback(
    async (commitAfter: boolean, bypassProdGuard = false) => {
      if (!onApplyGridChanges || !editableTarget || dmlStatements.length === 0) return;
      if (commitAfter && !bypassProdGuard && db.environment === 'PRODUCAO') {
        setPendingProdGridCommit(true);
        return;
      }
      setPendingProdGridCommit(false);
      setEditingCell(null);
      setGridBusy(true);
      setGridNotice(null);
      try {
        const outcome = await onApplyGridChanges(effectiveSelectSql, dmlStatements, commitAfter);
        if (outcome.ok) {
          setStagedUpdates({});
          setInsertedRows([]);
          setDeletedRowIndices(new Set());
          setShowSqlPreview(false);
          setGridNotice({
            type: 'success',
            message: outcome.committed
              ? `${outcome.appliedCount} alteração(ões) aplicada(s) e confirmada(s) com COMMIT em ${editableTarget.tableName}.`
              : `${outcome.appliedCount} alteração(ões) aplicada(s) na Transação #${txState.txId}. Clique em Commit para confirmar ou Rollback para desfazer.`,
          });
          if (outcome.committed) {
            onCelebrate?.(`${outcome.appliedCount} registro(s) confirmados em ${editableTarget.tableName}!`);
          }
        } else {
          setGridNotice({
            type: 'error',
            message: outcome.error || 'Erro ao aplicar alterações no Firebird.',
            sql: outcome.failedSql,
          });
        }
      } finally {
        setGridBusy(false);
      }
    },
    [db.environment, dmlStatements, editableTarget, effectiveSelectSql, onApplyGridChanges, onCelebrate, txState.txId]
  );

  const handleCommitClick = async (retaining = false) => {
    await onCommit(retaining);
    setGridNotice({
      type: 'success',
      message: retaining
        ? `COMMIT RETAINING executado na Transação #${txState.txId}.`
        : `COMMIT executado — alterações gravadas permanentemente no Firebird.`,
    });
  };

  const handleRollbackClick = async () => {
    setStagedUpdates({});
    setInsertedRows([]);
    setDeletedRowIndices(new Set());
    setEditingCell(null);
    setShowSqlPreview(false);
    await onRollback(false);
    if (result?.statementType === 'SELECT' && effectiveSelectSql) {
      onExecute(effectiveSelectSql);
    }
    setGridNotice({
      type: 'info',
      message: 'ROLLBACK executado — todas as alterações não confirmadas foram desfeitas e a grade foi recarregada.',
    });
  };

  const handleClearResults = useCallback(() => {
    setIsResultCleared(true);
    setBatchResults([]);
    setActiveBatchIdx(0);
    setGridFilter('');
    setSelectedCell(null);
    setEditingCell(null);
    setGridNotice(null);
    setShowSqlPreview(false);
    setResultViewMode('SPLIT');
  }, []);

  // Ensure keyboard-selected cell is always scrolled cleanly into horizontal & vertical view
  useEffect(() => {
    if (!selectedCell || !effectiveResult || subTab !== 'DATA') return;
    const container = gridContainerRef.current;
    if (!container) return;
    const targetKey = cellKeyOf(selectedCell);
    let cellEl: HTMLElement | null = null;
    const cells = container.querySelectorAll<HTMLElement>('[data-grid-cell]');
    for (let i = 0; i < cells.length; i++) {
      if (cells[i].dataset.gridCell === targetKey) {
        cellEl = cells[i];
        break;
      }
    }
    if (!cellEl) return;
    const colIdx = effectiveResult.columns.findIndex((c) => c.name === selectedCell.colName);
    scrollCellIntoContainerView(container, cellEl, {
      padding: 14,
      snapToStartEdge: colIdx === 0,
      snapToEndEdge: colIdx === effectiveResult.columns.length - 1,
    });
  }, [selectedCell, effectiveResult, subTab]);

  // Global Alt+M / Escape shortcuts for IBExpert clean results mode
  useEffect(() => {
    const onWindowKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && (e.key === 'm' || e.key === 'M')) {
        if (effectiveResult && effectiveResult.success && effectiveResult.columns.length > 0) {
          e.preventDefault();
          setResultViewMode((prev) => {
            const next = prev === 'RESULTS_ONLY' ? 'SPLIT' : 'RESULTS_ONLY';
            if (next === 'RESULTS_ONLY') {
              setSubTab('DATA');
              window.requestAnimationFrame(() => gridContainerRef.current?.focus({ preventScroll: true }));
            }
            return next;
          });
        }
        return;
      }
      if (e.key === 'Escape' && resultViewMode === 'RESULTS_ONLY') {
        if (editingCell || cellContextMenu || pendingDangerSql || pendingProdGridCommit) return;
        const activeTag = (document.activeElement as HTMLElement | null)?.tagName;
        if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT') return;
        e.preventDefault();
        setResultViewMode('SPLIT');
      }
    };
    window.addEventListener('keydown', onWindowKeyDown);
    return () => window.removeEventListener('keydown', onWindowKeyDown);
  }, [
    cellContextMenu,
    editingCell,
    effectiveResult,
    pendingDangerSql,
    pendingProdGridCommit,
    resultViewMode,
  ]);

  const handleGridKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (editingCell) return;
    const targetTag = (e.target as HTMLElement | null)?.tagName;
    if (targetTag === 'INPUT' || targetTag === 'TEXTAREA' || targetTag === 'SELECT') return;

    if (e.key === 'Escape' && resultViewMode === 'RESULTS_ONLY' && !cellContextMenu) {
      e.preventDefault();
      setResultViewMode('SPLIT');
      return;
    }

    if (!effectiveResult || subTab !== 'DATA') {
      handleSimpleGridScrollKeyDown(e, gridContainerRef.current);
      return;
    }

    if (selectedCell && (e.key === 'F2' || e.key === 'Enter')) {
      if (isColEditable(selectedCell.colName)) {
        e.preventDefault();
        beginEditCell(selectedCell);
      }
      return;
    }
    if (selectedCell && (e.ctrlKey || e.metaKey) && (e.key === 'Delete' || e.key === '0')) {
      if (isColEditable(selectedCell.colName)) {
        e.preventDefault();
        stageCellValue(selectedCell, null);
      }
      return;
    }

    const cols = effectiveResult.columns.map((c) => c.name);
    const flatRows: ({ kind: 'INSERTED'; tempId: string } | { kind: 'EXISTING'; origIdx: number })[] = [
      ...insertedRows.map((r) => ({ kind: 'INSERTED' as const, tempId: r.tempId })),
      ...displayRows.map((r) => ({ kind: 'EXISTING' as const, origIdx: r.origIdx })),
    ];

    if (cols.length === 0 || flatRows.length === 0) {
      handleSimpleGridScrollKeyDown(e, gridContainerRef.current);
      return;
    }

    const curColIdx = selectedCell ? cols.indexOf(selectedCell.colName) : -1;
    const curRowPos = selectedCell
      ? flatRows.findIndex((r) =>
          selectedCell.kind === 'INSERTED'
            ? r.kind === 'INSERTED' && r.tempId === selectedCell.tempId
            : r.kind === 'EXISTING' && r.origIdx === selectedCell.origIdx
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
      // Already at edge column: still ensure container scrolls fully to the start/end edge
      const container = gridContainerRef.current;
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
      nr.kind === 'INSERTED'
        ? { kind: 'INSERTED', tempId: nr.tempId, colName: nextColName }
        : { kind: 'EXISTING', origIdx: nr.origIdx, colName: nextColName }
    );
  };

  const handleExport = () => {
    if (!effectiveResult || effectiveResult.columns.length === 0) return;
    const cols = effectiveResult.columns.map((c) => c.name);
    const exportRows = displayRows.map((d) => d.row);
    const stamp = new Date().toISOString().slice(0, 10);
    const tableName = editableTarget?.tableName || 'RESULTADO';
    if (exportFormat === 'CSV') {
      downloadTextFile(`consulta_${stamp}.csv`, rowsToCsv(cols, exportRows), 'text/csv;charset=utf-8');
    } else if (exportFormat === 'XLS') {
      downloadTextFile(`consulta_${stamp}.xls`, rowsToExcelXml('Resultado', cols, exportRows), 'application/vnd.ms-excel;charset=utf-8');
    } else if (exportFormat === 'JSON') {
      downloadTextFile(`consulta_${stamp}.json`, JSON.stringify(exportRows, null, 2), 'application/json');
    } else if (exportFormat === 'SQL') {
      const colTypes: Record<string, string> = {};
      for (const c of result?.columns || []) colTypes[c.name] = colTypeOf(c.name);
      downloadTextFile(
        `consulta_${stamp}.sql`,
        rowsToSqlInserts(tableName, cols, exportRows, colTypes),
        'text/plain;charset=utf-8'
      );
    } else if (exportFormat === 'MD') {
      downloadTextFile(`consulta_${stamp}.md`, rowsToMarkdown(cols, exportRows), 'text/markdown;charset=utf-8');
    } else {
      downloadTextFile(`consulta_${stamp}.html`, rowsToHtmlTable('Resultado SQL', cols, exportRows), 'text/html;charset=utf-8');
    }
  };

  // Numeric column quick statistics for selected column
  const selectedColumnStats = useMemo(() => {
    if (!selectedCell || displayRows.length === 0) return null;
    const dt = colTypeOf(selectedCell.colName);
    if (!isNumericType(dt)) return null;
    let count = 0;
    let sum = 0;
    let min = Infinity;
    let max = -Infinity;
    for (const { row } of displayRows) {
      const v = row[selectedCell.colName];
      if (typeof v === 'number' && Number.isFinite(v)) {
        count++;
        sum += v;
        if (v < min) min = v;
        if (v > max) max = v;
      }
    }
    if (count === 0) return null;
    return {
      colName: selectedCell.colName,
      count,
      sum,
      avg: sum / count,
      min,
      max,
    };
  }, [selectedCell, displayRows, colTypeOf]);

  const renderCellDisplay = (colName: string, val: SqlValue, dataType: string, cellRef: CellRef) => {
    if (val === null || val === undefined) {
      return <span className="italic text-slate-400 dark:text-slate-500 text-[11px]">NULL</span>;
    }
    if (isTemporalType(dataType)) {
      return <span className="font-mono tabular-nums">{formatTemporalDisplay(val, dataType)}</span>;
    }
    const isBlob = dataType.toUpperCase().includes('BLOB') || String(val).length > 70 || String(val).includes('\n');
    if (isBlob) {
      return (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            const editable = isColEditable(colName) && !(cellRef.kind === 'EXISTING' && deletedRowIndices.has(cellRef.origIdx));
            onOpenBlob(
              `${colName} (BLOB)`,
              String(val),
              editable ? (updated) => stageCellValue(cellRef, updated) : undefined
            );
          }}
          className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-400 hover:underline text-xs font-mono"
        >
          <FileText className="w-3 h-3 shrink-0" />
          <span className="truncate max-w-[200px]">{String(val).replace(/\n/g, ' ')}</span>
        </button>
      );
    }
    if (typeof val === 'number') {
      return (
        <span className="block text-right font-mono tabular-nums">
          {Number.isInteger(val) ? val : val.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}
        </span>
      );
    }
    if (typeof val === 'boolean') {
      return <span className="font-mono font-semibold text-purple-700 dark:text-purple-400">{val ? 'TRUE' : 'FALSE'}</span>;
    }
    return <span className="truncate block max-w-[280px]">{String(val)}</span>;
  };

  const renderInlineEditor = (colName: string, dataType: string) => {
    if (!editingCell) return null;
    return (
      <div
        className="flex items-center gap-1 -my-0.5 min-w-[140px]"
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        <input
          autoFocus
          type="text"
          value={editingCell.draft}
          onChange={(e) => setEditingCell({ ...editingCell, draft: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitInlineEdit();
            } else if (e.key === 'Tab') {
              e.preventDefault();
              commitInlineEdit(e.shiftKey ? 'PREV' : 'NEXT');
            } else if (e.key === 'Escape') {
              e.preventDefault();
              setEditingCell(null);
              setGridNotice(null);
            }
          }}
          placeholder={
            isDateType(dataType)
              ? 'AAAA-MM-DD'
              : isTimestampType(dataType)
                ? 'AAAA-MM-DD HH:MM:SS'
                : dataType
          }
          aria-label={`Editar ${colName}`}
          className="flex-1 min-w-[90px] px-1.5 py-0.5 font-mono text-xs bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-blue-600 rounded focus:outline-none focus:ring-1 focus:ring-blue-500"
        />
        <button
          type="button"
          title="Definir como NULL"
          onClick={() => {
            stageCellValue(editingCell, null);
            setEditingCell(null);
            setGridNotice(null);
          }}
          className="px-1 py-0.5 text-[10px] font-mono rounded border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700"
        >
          NULL
        </button>
        <button
          type="button"
          title="Confirmar edição (Enter)"
          onClick={() => commitInlineEdit()}
          className="p-0.5 rounded text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/60"
        >
          <Check className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          title="Cancelar edição (Esc)"
          onClick={() => {
            setEditingCell(null);
            setGridNotice(null);
          }}
          className="p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  };

  const previewSqlText = useMemo(
    () => dmlStatements.map((s) => `-- [${s.kind}] ${s.rowLabel}\n${s.sql}`).join('\n\n'),
    [dmlStatements]
  );

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* IBExpert-style Clean Full-Screen Results Header Bar */}
      {resultViewMode === 'RESULTS_ONLY' && (
        <div
          data-testid="sql-results-focus-bar"
          className="px-3 py-1.5 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0"
        >
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <button
              type="button"
              data-testid="sql-results-back-btn"
              onClick={() => setResultViewMode('SPLIT')}
              title="Voltar ao editor SQL (Esc ou Alt+M)"
              className="px-2.5 py-1 text-xs font-semibold text-white ibf-accent-btn rounded flex items-center gap-1.5 shrink-0 whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              Voltar ao SQL
              <span className="font-mono text-[10px] opacity-80 ml-0.5">Esc</span>
            </button>

            <div className="h-4 w-px bg-slate-200 dark:bg-slate-700 shrink-0" aria-hidden="true" />

            <button
              type="button"
              onClick={() => setResultViewMode('SPLIT')}
              title={`${effectiveSelectSql}\n\nClique para voltar e editar o SQL`}
              className="font-mono text-[11px] text-slate-700 dark:text-slate-300 hover:text-blue-700 dark:hover:text-blue-400 truncate text-left min-w-0"
            >
              {formatCompactSqlPreview(effectiveSelectSql, 110)}
            </button>

            {effectiveResult && effectiveResult.success && (
              <span className="hidden lg:inline text-[11px] font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0">
                · {displayRows.length.toLocaleString('pt-BR')} {displayRows.length === 1 ? 'linha' : 'linhas'} · {effectiveResult.durationMs} ms · Tx #{txState.txId}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {txState.pendingOps > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => void handleCommitClick(false)}
                  title="Confirmar transação ativa (COMMIT)"
                  className="px-2 py-1 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded flex items-center gap-1 whitespace-nowrap"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Commit ({txState.pendingOps})
                </button>
                <button
                  type="button"
                  onClick={() => void handleRollbackClick()}
                  title="Desfazer transação ativa (ROLLBACK)"
                  className="px-2 py-1 text-xs font-medium text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 hover:bg-red-100 rounded flex items-center gap-1 whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  Rollback
                </button>
                <div className="h-4 w-px bg-slate-200 dark:bg-slate-700 mx-0.5" aria-hidden="true" />
              </>
            )}

            <button
              type="button"
              onClick={handleClearResults}
              title="Limpar resultado e voltar ao editor"
              className="px-2 py-1 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded flex items-center gap-1 whitespace-nowrap"
            >
              <Eraser className="w-3.5 h-3.5" aria-hidden="true" />
              Limpar
            </button>

            <button
              type="button"
              onClick={() => setResultViewMode('SPLIT')}
              title="Mostrar editor SQL e resultados divididos (Esc ou Alt+M)"
              className="px-2 py-1 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded flex items-center gap-1 whitespace-nowrap"
            >
              <Minimize2 className="w-3.5 h-3.5" aria-hidden="true" />
              Dividido
            </button>
          </div>
        </div>
      )}

      {/* SQL Execution & Transaction Bar (hidden in clean full-screen Results view) */}
      {resultViewMode === 'SPLIT' && (
      <div className="px-3 py-2 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            disabled={isExecuting}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => runActiveSql()}
            title={
              executionTarget.mode === 'SELECTION'
                ? 'Executa apenas o trecho selecionado (F9 ou Ctrl+Enter)'
                : executionTarget.mode === 'STATEMENT_AT_CURSOR'
                  ? `Executa apenas a instrução sob o cursor (${(executionTarget.statementIndex ?? 0) + 1} de ${executionTarget.totalStatements}) — F9 ou Ctrl+Enter`
                  : 'Executar consulta SQL (F9 ou Ctrl+Enter)'
            }
            className={`px-3 py-1.5 text-xs font-semibold text-white ibf-accent-btn disabled:opacity-60 disabled:cursor-wait rounded flex items-center gap-1.5 transition-colors whitespace-nowrap ${
              execFeedback === 'success' ? 'ibf-pulse-success' : ''
            }`}
          >
            {isExecuting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
            )}
            {isExecuting
              ? 'Executando...'
              : executionTarget.mode === 'SELECTION'
                ? 'Executar Seleção (F9)'
                : 'Executar (F9)'}
            {!isExecuting && executionTarget.mode === 'STATEMENT_AT_CURSOR' && executionTarget.totalStatements > 1 && (
              <span className="ml-0.5 px-1.5 py-0.2 rounded bg-white/20 font-mono text-[10px]">
                {(executionTarget.statementIndex ?? 0) + 1}/{executionTarget.totalStatements}
              </span>
            )}
          </button>

          {onExecuteAll && executionTarget.totalStatements > 1 && (
            <button
              type="button"
              disabled={isExecuting || batchRunning}
              onClick={() => void handleRunAllStatements()}
              title="Executar todas as instruções do editor em abas de resultado separadas (Ctrl+Shift+F9)"
              className="px-2.5 py-1.5 text-xs font-semibold text-blue-800 dark:text-blue-200 bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 hover:bg-blue-100 dark:hover:bg-blue-900/50 disabled:opacity-50 rounded flex items-center gap-1 whitespace-nowrap"
            >
              {batchRunning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3 h-3" />}
              Executar Tudo ({executionTarget.totalStatements})
            </button>
          )}

          {isExecuting && onCancel && (
            <button
              type="button"
              onClick={onCancel}
              title="Cancelar execução da consulta no Firebird"
              className="px-2.5 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Square className="w-3 h-3 fill-current" aria-hidden="true" />
              Cancelar
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              onPrepareOnly(resolveSqlWithParams(executionTarget.sql || sql));
              setSubTab('PLAN');
            }}
            className="px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <FileSearch className="w-3.5 h-3.5" aria-hidden="true" />
            Analisar Plano
          </button>

          <button
            type="button"
            onClick={() => onChangeSql(formatFirebirdSql(sql))}
            title="Formatar e indentar SQL / PSQL automaticamente (Shift+Alt+F)"
            className="px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <AlignLeft className="w-3.5 h-3.5" aria-hidden="true" />
            Formatar
          </button>

          {onOpenSnippets && (
            <button
              type="button"
              data-testid="sql-editor-snippets-btn"
              onClick={onOpenSnippets}
              title="Inserir ou gerenciar Snippets & Templates SQL parametrizados"
              className="px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Code2 className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" aria-hidden="true" />
              Snippets
            </button>
          )}

          {/* Local .SQL File Actions (#17) & Save Favorite (#54) */}
          {(onOpenSqlFile || onSaveSqlFile || onSaveFavorite) && (
            <>
              <div className="h-5 w-px bg-slate-200 dark:bg-slate-700 mx-0.5" aria-hidden="true" />
              {onOpenSqlFile && (
                <button
                  type="button"
                  onClick={onOpenSqlFile}
                  title="Abrir arquivo .SQL local (Ctrl+O)"
                  aria-label="Abrir arquivo SQL"
                  className="p-1.5 text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded transition-colors"
                >
                  <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
              {onSaveSqlFile && (
                <button
                  type="button"
                  onClick={onSaveSqlFile}
                  title={filePath || fileName ? `Salvar ${fileName || filePath} (Ctrl+S)` : 'Salvar consulta como arquivo .SQL (Ctrl+S)'}
                  aria-label="Salvar arquivo SQL"
                  className={`px-2 py-1.5 text-xs font-medium bg-white dark:bg-slate-950 border rounded flex items-center gap-1 transition-colors whitespace-nowrap ${
                    dirty
                      ? 'border-amber-400 dark:border-amber-600 text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40'
                      : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <Save className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Salvar</span>
                  {dirty && <span className="w-1.5 h-1.5 rounded-full bg-amber-500" aria-label="Alterações não salvas" />}
                </button>
              )}
              {onSaveFavorite && (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      if (!showFavPopover) {
                        const firstLine = sql.trim().split('\n')[0]?.replace(/^--+\s*/, '').slice(0, 42) || 'Consulta SQL';
                        setFavTitle(fileName ? fileName.replace(/\.sql$/i, '') : firstLine);
                        setFavFolder(existingFavoriteFolders[0] || DEFAULT_QUERY_FOLDER);
                      }
                      setShowFavPopover((v) => !v);
                    }}
                    title="Salvar consulta atual nas Queries Favoritas"
                    aria-label="Favoritar consulta"
                    className={`px-2 py-1.5 text-xs font-medium bg-white dark:bg-slate-950 border rounded flex items-center gap-1 transition-colors whitespace-nowrap ${
                      showFavPopover
                        ? 'border-amber-400 text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40'
                        : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Star className="w-3.5 h-3.5 text-amber-500" aria-hidden="true" />
                    Favoritar
                  </button>
                  {showFavPopover && (
                    <form
                      onSubmit={handleConfirmSaveFavorite}
                      className="absolute left-0 top-full mt-1.5 z-40 w-72 p-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md shadow-xl space-y-2 text-xs"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-slate-800 dark:text-slate-100">Salvar nos Favoritos</span>
                        <button
                          type="button"
                          onClick={() => setShowFavPopover(false)}
                          className="p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                          aria-label="Fechar"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <label className="block space-y-1">
                        <span className="text-[11px] text-slate-500">Nome da consulta</span>
                        <input
                          type="text"
                          value={favTitle}
                          onChange={(e) => setFavTitle(e.target.value)}
                          placeholder="Ex: Relatório mensal"
                          autoFocus
                          required
                          className="w-full px-2 py-1 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-600"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-[11px] text-slate-500">Pasta</span>
                        <input
                          type="text"
                          value={favFolder}
                          onChange={(e) => setFavFolder(e.target.value)}
                          list="sql-editor-fav-folders"
                          placeholder={DEFAULT_QUERY_FOLDER}
                          className="w-full px-2 py-1 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-600"
                        />
                        <datalist id="sql-editor-fav-folders">
                          <option value={DEFAULT_QUERY_FOLDER} />
                          {existingFavoriteFolders.map((f) => (
                            <option key={f} value={f} />
                          ))}
                        </datalist>
                      </label>
                      <div className="flex items-center justify-end gap-1.5 pt-1">
                        <button
                          type="button"
                          onClick={() => setShowFavPopover(false)}
                          className="px-2 py-1 text-[11px] text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded"
                        >
                          Cancelar
                        </button>
                        <button
                          type="submit"
                          className="px-2.5 py-1 text-[11px] font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded"
                        >
                          Salvar Favorito
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )}
            </>
          )}

          <div className="h-5 w-px bg-slate-200 dark:bg-slate-700 mx-1" aria-hidden="true" />

          {/* Transaction Controls */}
          <button
            type="button"
            onClick={() => void handleCommitClick(false)}
            disabled={txState.pendingOps === 0}
            title="Confirmar permanentemente todas as alterações da transação ativa (COMMIT)"
            className="px-2.5 py-1.5 text-xs font-semibold rounded flex items-center gap-1 transition-colors whitespace-nowrap disabled:opacity-40 text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100 dark:hover:bg-emerald-900/50"
          >
            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
            Commit ({txState.pendingOps})
          </button>

          <button
            type="button"
            onClick={() => void handleCommitClick(true)}
            disabled={txState.pendingOps === 0}
            title="Commit Retaining — confirma mantendo o contexto da transação ativo"
            className="px-2 py-1.5 text-xs font-medium rounded flex items-center gap-1 transition-colors whitespace-nowrap disabled:opacity-40 text-teal-800 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800 hover:bg-teal-100 dark:hover:bg-teal-900/50"
          >
            Commit Ret.
          </button>

          <button
            type="button"
            onClick={() => void handleRollbackClick()}
            disabled={txState.pendingOps === 0 && pendingCounts.total === 0}
            title="Desfazer todas as alterações não confirmadas da transação (ROLLBACK) e recarregar a grade"
            className="px-2.5 py-1.5 text-xs font-semibold rounded flex items-center gap-1 transition-colors whitespace-nowrap disabled:opacity-40 text-red-800 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 hover:bg-red-100 dark:hover:bg-red-900/50"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            Rollback
          </button>

          <button
            type="button"
            onClick={() => void onRollback(true)}
            disabled={txState.pendingOps === 0}
            title="Rollback Retaining — desfaz alterações mantendo o contexto da transação aberto"
            className="px-2 py-1.5 text-xs font-medium rounded flex items-center gap-1 transition-colors whitespace-nowrap disabled:opacity-40 text-rose-800 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 hover:bg-rose-100 dark:hover:bg-rose-900/50"
          >
            Rollback Ret.
          </button>

          <label className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400 ml-1 cursor-pointer whitespace-nowrap">
            <input
              type="checkbox"
              checked={txState.autoCommit}
              onChange={onToggleAutoCommit}
              className="rounded border-slate-300 dark:border-slate-700 text-blue-700 focus:ring-blue-600"
            />
            Auto-Commit
          </label>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {onChangeSelectLimit && (
            <select
              aria-label="Limite de linhas por SELECT"
              title="Limite máximo de linhas retornadas em SELECT sem FIRST/ROWS"
              value={selectLimit}
              onChange={(e) => onChangeSelectLimit(Number(e.target.value))}
              className="px-2 py-1 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded text-slate-700 dark:text-slate-300"
            >
              <option value={500}>Limite: 500</option>
              <option value={2000}>Limite: 2.000</option>
              <option value={10000}>Limite: 10.000</option>
              <option value={0}>Sem limite</option>
            </select>
          )}

          {onChangeEncoding && (
            <select
              aria-label="Codificação do arquivo SQL"
              title="Codificação ao abrir/salvar arquivo .SQL"
              value={encoding}
              onChange={(e) => onChangeEncoding(e.target.value as SqlFileEncoding)}
              className="px-2 py-1 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded text-slate-700 dark:text-slate-300"
            >
              <option value="UTF-8">UTF-8</option>
              <option value="WIN1252">WIN1252 (ANSI)</option>
            </select>
          )}

          <select
            aria-label="Nível de isolamento da transação"
            value={txState.isolation}
            onChange={(e) => onChangeIsolation(e.target.value as IsolationLevel)}
            className="px-2 py-1 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded text-slate-700 dark:text-slate-300"
          >
            <option value="READ COMMITTED">READ COMMITTED</option>
            <option value="READ COMMITTED READ ONLY">READ COMMITTED (RO)</option>
            <option value="SNAPSHOT (CONCURRENCY)">SNAPSHOT</option>
            <option value="CONSISTENCY (TABLE STABILITY)">CONSISTENCY</option>
          </select>

          {onChangeTxOptions && (
            <select
              aria-label="Modo de espera de lock (WAIT / NO WAIT)"
              value={txState.waitMode || 'WAIT'}
              onChange={(e) =>
                onChangeTxOptions({
                  isolation: txState.isolation,
                  waitMode: e.target.value as 'WAIT' | 'NO WAIT',
                })
              }
              className="px-2 py-1 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded text-slate-700 dark:text-slate-300"
            >
              <option value="WAIT">WAIT</option>
              <option value="NO WAIT">NO WAIT</option>
            </select>
          )}

          <select
            aria-label="Exemplos rápidos de consulta SQL"
            value=""
            onChange={(e) => {
              if (e.target.value) onChangeSql(e.target.value);
            }}
            className="px-2 py-1 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded text-slate-700 dark:text-slate-300 max-w-[210px]"
          >
            <option value="">Consultas Exemplo...</option>
            {QUICK_SNIPPETS.map((s) => (
              <option key={s.label} value={s.sql}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
      </div>
      )}

      {/* Open-transaction long duration warning (#63) */}
      {txOpenSeconds >= 120 && txState.pendingOps > 0 && (
        <div className="px-3 py-1.5 bg-amber-50 dark:bg-amber-950/50 border-b border-amber-200 dark:border-amber-900 text-[11px] text-amber-900 dark:text-amber-200 flex items-center justify-between gap-2">
          <span>
            Transação aberta há <strong>{Math.floor(txOpenSeconds / 60)}m {txOpenSeconds % 60}s</strong> ({txState.pendingOps} operação(ões) pendente(s)) — transações longas seguram o OAT e degradam o garbage collection do Firebird.
          </span>
          <button
            type="button"
            onClick={() => void handleCommitClick(false)}
            className="px-2 py-0.5 rounded bg-emerald-700 text-white font-semibold"
          >
            Commit Agora
          </button>
        </div>
      )}

      {/* Pre-execution SQL Diagnostics strip (#66) */}
      {resultViewMode === 'SPLIT' && sqlDiagnostics.length > 0 && (
        <div
          data-testid="sql-lint-bar"
          className="px-3 py-1 bg-amber-50/70 dark:bg-amber-950/30 border-b border-amber-200/80 dark:border-amber-900/60 flex items-center gap-2 overflow-x-auto text-[11px]"
        >
          <ShieldAlert className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
          {sqlDiagnostics.slice(0, 3).map((d, idx) => (
            <span
              key={`${d.code}-${idx}`}
              className={`shrink-0 ${
                d.severity === 'ERROR'
                  ? 'text-red-700 dark:text-red-300 font-semibold'
                  : 'text-amber-900 dark:text-amber-200'
              }`}
            >
              [L{d.line}] {d.message}
            </span>
          ))}
        </div>
      )}

      {/* Active local .SQL file strip */}
      {resultViewMode === 'SPLIT' && (filePath || fileName) && (
        <div className="px-3 py-1 bg-slate-100/70 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-400">
          <div className="flex items-center gap-2 min-w-0">
            <FileText className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" aria-hidden="true" />
            <span className="font-mono truncate" title={filePath || fileName}>
              {filePath || fileName}
            </span>
            {dirty && (
              <span className="text-amber-700 dark:text-amber-400 font-medium shrink-0">
                • Modificado
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
              {encoding}
            </span>
            {onSaveSqlFileAs && (
              <button
                type="button"
                onClick={onSaveSqlFileAs}
                className="text-[11px] text-blue-700 dark:text-blue-400 hover:underline"
              >
                Salvar Como...
              </button>
            )}
          </div>
        </div>
      )}

      {/* Production Safety Guard Banner */}
      {pendingDangerSql && (
        <div role="alert" className="mx-3 mt-2 p-2.5 bg-red-50 dark:bg-red-950/50 border border-red-300 dark:border-red-800 rounded flex flex-wrap items-center justify-between gap-2 text-xs text-red-900 dark:text-red-200">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0 text-red-600" />
            <span className="font-medium">{pendingDangerSql.reason}</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPendingDangerSql(null)}
              className="px-2.5 py-1 bg-white dark:bg-slate-900 border border-red-200 dark:border-red-800 rounded"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => runWithSafetyCheck(pendingDangerSql.sql, true)}
              className="px-2.5 py-1 font-semibold text-white bg-red-700 hover:bg-red-800 rounded"
            >
              Confirmar Execução em Produção
            </button>
          </div>
        </div>
      )}

      {/* Named Parameter Bar (:PARAM / EXECUTE BLOCK) */}
      {resultViewMode === 'SPLIT' && detectedParams.length > 0 && (
        <div className="mx-3 mt-2 px-2.5 py-1.5 bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900 rounded flex flex-wrap items-center gap-3 text-xs">
          <span className="font-semibold text-blue-900 dark:text-blue-200">Parâmetros detectados:</span>
          {detectedParams.map((p) => {
            const pType = paramTypes[p] || 'AUTO';
            const ph =
              pType === 'DATE'
                ? 'DD/MM/AAAA'
                : pType === 'TIMESTAMP'
                  ? 'DD/MM/AAAA HH:MM:SS'
                  : pType === 'TIME'
                    ? 'HH:MM:SS'
                    : pType === 'NULL'
                      ? 'NULL'
                      : 'valor ou DD/MM/AAAA';
            return (
              <div key={p} className="flex items-center gap-1 font-mono">
                <span className="text-blue-700 dark:text-blue-400">:{p}</span>
                <select
                  aria-label={`Tipo do parâmetro ${p}`}
                  value={pType}
                  onChange={(e) =>
                    setParamTypes((prev) => ({ ...prev, [p]: e.target.value as NamedParamType }))
                  }
                  className="px-1 py-0.5 text-[10px] font-sans bg-white dark:bg-slate-950 border border-blue-200 dark:border-blue-800 rounded text-slate-600 dark:text-slate-300"
                >
                  <option value="AUTO">Auto</option>
                  <option value="DATE">DATE</option>
                  <option value="TIMESTAMP">TIMESTAMP</option>
                  <option value="TIME">TIME</option>
                  <option value="NUMBER">Número</option>
                  <option value="STRING">Texto</option>
                  <option value="NULL">NULL</option>
                </select>
                <input
                  type="text"
                  disabled={pType === 'NULL'}
                  value={pType === 'NULL' ? '' : (paramValues[p] ?? '')}
                  onChange={(e) => setParamValues((prev) => ({ ...prev, [p]: e.target.value }))}
                  placeholder={ph}
                  className="w-36 px-2 py-0.5 text-xs bg-white dark:bg-slate-950 border border-blue-200 dark:border-blue-800 rounded disabled:opacity-50"
                />
              </div>
            );
          })}
        </div>
      )}

      {/* Resizable Split Workspace: SQL Editor (Top) + Results/History (Bottom) */}
      <div ref={splitContainerRef} className="flex-1 min-h-0 flex flex-col">
        {/* Top Pane: SQL Code Editor (hidden in IBExpert Clean Full-Screen Results mode) */}
        {resultViewMode === 'SPLIT' && (
          <>
            <div
              style={{ height: `${clampSqlEditorHeightPct(editorHeightPct)}%` }}
              className="min-h-[120px] p-3 pb-1 flex flex-col shrink-0"
            >
              <SqlCodeEditor
                value={sql}
                onChange={onChangeSql}
                onSelectionChange={setEditorSelection}
                onExecuteShortcut={(sel) => runActiveSql(sel)}
                onFormatShortcut={() => onChangeSql(formatFirebirdSql(sql))}
                database={db}
                documentKey={tabId ? `sql:${tabId}` : undefined}
                onNavigateToDefinition={onNavigateToDefinition}
                ariaLabel="Editor de comando SQL Firebird"
                placeholder="Digite uma ou mais consultas SQL Firebird (Ctrl+Espaço para sugestões, F9 para executar, Shift+Alt+F para formatar)..."
                suggestions={suggestions}
              />
            </div>

            {/* Draggable Horizontal Splitter (#9) */}
            <div
              role="separator"
              aria-orientation="horizontal"
              aria-label="Redimensionar altura do editor SQL e grade de resultados"
              data-testid="sql-editor-splitter"
              onMouseDown={handleSplitterMouseDown}
              onDoubleClick={() => onChangeEditorHeightPct?.(DEFAULT_SQL_EDITOR_HEIGHT_PCT)}
              title="Arraste para redimensionar Editor / Resultados (duplo clique restaura padrão)"
              className={`h-2 shrink-0 cursor-row-resize flex items-center justify-center group select-none ${
                isDraggingSplitter ? 'bg-blue-500/20' : 'hover:bg-blue-500/10'
              }`}
            >
              <div
                className={`w-14 h-1 rounded-full transition-colors ${
                  isDraggingSplitter
                    ? 'bg-blue-600'
                    : 'bg-slate-200 dark:bg-slate-700 group-hover:bg-blue-500'
                }`}
              />
            </div>
          </>
        )}

        {/* Bottom Pane: Results / Plan / Performance / Messages / History */}
        <div className={`flex-1 min-h-0 flex flex-col px-3 pb-3 ${resultViewMode === 'RESULTS_ONLY' ? 'pt-2' : 'pt-1'}`}>
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 mb-2 gap-2">
          <div role="tablist" aria-label="Abas de resultado SQL" className="flex items-center gap-1 overflow-x-auto">
            {(
              [
                { id: 'DATA', label: 'Dados', icon: <Table2 className="w-3.5 h-3.5" />, count: effectiveResult?.rows.length },
                { id: 'PLAN', label: 'Plano de Execução', icon: <FileSearch className="w-3.5 h-3.5" /> },
                { id: 'PERF', label: 'Performance', icon: <BarChart3 className="w-3.5 h-3.5" /> },
                { id: 'MSG', label: 'Mensagens', icon: <MessageSquare className="w-3.5 h-3.5" /> },
                { id: 'HISTORY', label: 'Histórico SQL', icon: <History className="w-3.5 h-3.5" />, count: history.length },
              ] as { id: SubTab; label: string; icon: React.ReactNode; count?: number }[]
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={subTab === t.id}
                onClick={() => setSubTab(t.id)}
                className={`px-3 py-1.5 text-xs font-medium border-b-2 flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                  subTab === t.id
                    ? 'border-blue-700 dark:border-blue-400 text-blue-800 dark:text-blue-300'
                    : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <span aria-hidden="true">{t.icon}</span>
                <span>{t.label}</span>
                {t.count !== undefined && (
                  <span className="font-mono text-[11px] text-slate-400">({t.count})</span>
                )}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5 pb-1 shrink-0">
            <label
              className="inline-flex items-center gap-1.5 px-2 py-1 text-[11px] text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer select-none whitespace-nowrap"
              title="Estilo IBExpert: ao executar um SELECT, oculta o editor SQL e abre os resultados em tela cheia automaticamente"
            >
              <input
                type="checkbox"
                data-testid="sql-auto-expand-toggle"
                checked={autoExpandOnSelect}
                onChange={toggleAutoExpandOnSelect}
                className="rounded border-slate-300 dark:border-slate-600 text-blue-700 focus:ring-blue-600 w-3.5 h-3.5"
              />
              <span>Tela limpa no SELECT</span>
            </label>

            {subTab === 'DATA' && effectiveResult && effectiveResult.success && effectiveResult.columns.length > 0 && (
              <>
                <div className="h-4 w-px bg-slate-200 dark:bg-slate-700" aria-hidden="true" />
                <button
                  type="button"
                  disabled={isExecuting || gridBusy}
                  onClick={() => onExecute(effectiveSelectSql)}
                  title="Recarregar consulta atual"
                  aria-label="Recarregar consulta atual"
                  className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isExecuting ? 'animate-spin' : ''}`} />
                </button>
                <input
                  type="text"
                  value={gridFilter}
                  onChange={(e) => setGridFilter(e.target.value)}
                  placeholder="Filtrar linhas..."
                  aria-label="Filtrar linhas do resultado"
                  className="px-2 py-1 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded w-36 text-slate-800 dark:text-slate-200"
                />
                <select
                  aria-label="Formato de exportação"
                  value={exportFormat}
                  onChange={(e) => setExportFormat(e.target.value as 'CSV' | 'XLS' | 'JSON' | 'SQL' | 'HTML' | 'MD')}
                  className="px-1.5 py-1 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded text-slate-700 dark:text-slate-300"
                >
                  <option value="CSV">CSV</option>
                  <option value="XLS">Excel (.xls)</option>
                  <option value="JSON">JSON</option>
                  <option value="SQL">SQL INSERT</option>
                  <option value="HTML">HTML</option>
                  <option value="MD">Markdown</option>
                </select>
                <button
                  type="button"
                  onClick={handleExport}
                  className="px-2 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded flex items-center gap-1 whitespace-nowrap"
                >
                  <Download className="w-3 h-3" aria-hidden="true" />
                  Exportar
                </button>
                {resultViewMode === 'SPLIT' && (
                  <button
                    type="button"
                    data-testid="sql-clear-result-btn"
                    onClick={handleClearResults}
                    title="Limpar resultado atual da tela"
                    aria-label="Limpar resultado"
                    className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 rounded"
                  >
                    <Eraser className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                )}
                <button
                  type="button"
                  data-testid="sql-toggle-fullscreen-results-btn"
                  onClick={() => {
                    setResultViewMode((prev) => {
                      const next = prev === 'RESULTS_ONLY' ? 'SPLIT' : 'RESULTS_ONLY';
                      if (next === 'RESULTS_ONLY') {
                        window.requestAnimationFrame(() => gridContainerRef.current?.focus({ preventScroll: true }));
                      }
                      return next;
                    });
                  }}
                  title={
                    resultViewMode === 'RESULTS_ONLY'
                      ? 'Voltar ao editor SQL dividido (Esc ou Alt+M)'
                      : 'Expandir resultado em tela limpa (Alt+M)'
                  }
                  aria-label={
                    resultViewMode === 'RESULTS_ONLY'
                      ? 'Voltar ao editor dividido'
                      : 'Expandir resultados em tela cheia'
                  }
                  className={`px-2 py-1 text-xs font-medium rounded flex items-center gap-1 whitespace-nowrap border transition-colors ${
                    resultViewMode === 'RESULTS_ONLY'
                      ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-800 dark:text-blue-200 border-blue-200 dark:border-blue-800'
                      : 'bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {resultViewMode === 'RESULTS_ONLY' ? (
                    <>
                      <Minimize2 className="w-3 h-3" aria-hidden="true" />
                      <span>Dividido</span>
                    </>
                  ) : (
                    <>
                      <Maximize2 className="w-3 h-3" aria-hidden="true" />
                      <span>Tela Cheia</span>
                    </>
                  )}
                </button>
              </>
            )}
          </div>
        </div>

        {/* Editable Data Grid Action Bar */}
        {subTab === 'DATA' && effectiveResult && effectiveResult.success && effectiveResult.columns.length > 0 && (
          <div className="mb-1.5 px-2.5 py-1.5 bg-slate-50 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-md flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-1.5 flex-wrap">
              {canEditGrid && editableTarget ? (
                <>
                  <span
                    title={`Tabela base: ${editableTarget.tableName} · Chave WHERE: ${editableTarget.keyColumns.join(', ')}`}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border ${
                      editableTarget.keyMode === 'PRIMARY_KEY'
                        ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                        : editableTarget.keyMode === 'UNIQUE_KEY'
                          ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300 border-blue-200 dark:border-blue-800'
                          : 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                    }`}
                  >
                    <Pencil className="w-3 h-3" />
                    <span className="font-mono font-semibold">{editableTarget.tableName}</span>
                    <span className="opacity-80">
                      {editableTarget.keyMode === 'PRIMARY_KEY'
                        ? `(PK: ${editableTarget.keyColumns.join(', ')})`
                        : editableTarget.keyMode === 'UNIQUE_KEY'
                          ? `(UNIQUE: ${editableTarget.keyColumns.join(', ')})`
                          : '(sem PK · WHERE completo)'}
                    </span>
                  </span>

                  <div className="h-4 w-px bg-slate-200 dark:bg-slate-700 mx-0.5" />

                  <button
                    type="button"
                    disabled={gridBusy}
                    onClick={() => handleInsertNewRow()}
                    title="Inserir uma nova linha na grade"
                    className="px-2 py-1 text-[11px] font-medium bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 hover:bg-blue-50 dark:hover:bg-blue-950/50 text-slate-700 dark:text-slate-200 rounded flex items-center gap-1"
                  >
                    <Plus className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                    Nova Linha
                  </button>

                  <button
                    type="button"
                    disabled={gridBusy || !selectedCell}
                    onClick={() => {
                      if (!selectedCell) return;
                      const src =
                        selectedCell.kind === 'INSERTED'
                          ? insertedRows.find((r) => r.tempId === selectedCell.tempId)?.values
                          : {
                              ...(result?.rows?.[selectedCell.origIdx] || {}),
                              ...(stagedUpdates[selectedCell.origIdx] || {}),
                            };
                      if (src) handleInsertNewRow(src);
                    }}
                    title="Duplicar a linha selecionada"
                    className="px-2 py-1 text-[11px] font-medium bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 rounded flex items-center gap-1 disabled:opacity-40"
                  >
                    <CopyPlus className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                    Duplicar
                  </button>

                  <button
                    type="button"
                    disabled={gridBusy || !selectedCell}
                    onClick={() => handleToggleDeleteSelectedRow()}
                    title="Marcar ou desmarcar linha selecionada para exclusão"
                    className="px-2 py-1 text-[11px] font-medium bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 hover:bg-red-50 dark:hover:bg-red-950/50 text-red-700 dark:text-red-400 rounded flex items-center gap-1 disabled:opacity-40"
                  >
                    <Trash2 className="w-3 h-3" />
                    {selectedCell?.kind === 'EXISTING' && deletedRowIndices.has(selectedCell.origIdx)
                      ? 'Restaurar Linha'
                      : 'Excluir Linha'}
                  </button>

                  <button
                    type="button"
                    disabled={
                      gridBusy ||
                      !selectedCell ||
                      !isColEditable(selectedCell.colName) ||
                      (selectedCell.kind === 'EXISTING' && deletedRowIndices.has(selectedCell.origIdx))
                    }
                    onClick={() => selectedCell && stageCellValue(selectedCell, null)}
                    title="Definir a célula selecionada como NULL (Ctrl+0)"
                    className="px-2 py-1 text-[11px] font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 rounded flex items-center gap-1 disabled:opacity-40"
                  >
                    <Ban className="w-3 h-3" />
                    NULL
                  </button>
                </>
              ) : (
                <span className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                  <Lock className="w-3 h-3" />
                  Grade somente leitura (use SELECT de tabela única sem JOIN/GROUP BY para editar inline)
                </span>
              )}
            </div>

            {/* Staged Drafts & Transaction Commit/Rollback Actions */}
            <div className="flex items-center gap-1.5 flex-wrap">
              {dmlStatements.length > 0 && (
                <>
                  <span className="font-mono text-[11px] text-amber-700 dark:text-amber-300 bg-amber-100/80 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 px-2 py-0.5 rounded-full">
                    {[
                      pendingCounts.updates > 0 ? `${pendingCounts.updates} alt.` : '',
                      pendingCounts.inserts > 0 ? `${pendingCounts.inserts} ins.` : '',
                      pendingCounts.deletes > 0 ? `${pendingCounts.deletes} exc.` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>

                  <button
                    type="button"
                    onClick={() => setShowSqlPreview((v) => !v)}
                    className={`px-2 py-1 text-[11px] font-medium border rounded flex items-center gap-1 ${
                      showSqlPreview
                        ? 'bg-blue-50 dark:bg-blue-950/60 border-blue-400 text-blue-700 dark:text-blue-300'
                        : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Code2 className="w-3 h-3" />
                    Ver SQL ({dmlStatements.length})
                  </button>

                  <button
                    type="button"
                    disabled={gridBusy}
                    onClick={handleDiscardAllDrafts}
                    title="Descartar todas as alterações ainda não aplicadas"
                    className="px-2 py-1 text-[11px] font-medium bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 rounded flex items-center gap-1"
                  >
                    <Undo2 className="w-3 h-3" />
                    Descartar
                  </button>

                  <button
                    type="button"
                    disabled={gridBusy}
                    onClick={() => void handleApplyChanges(false)}
                    title="Executa UPDATE/INSERT/DELETE na transação ativa (permite conferir e dar Commit ou Rollback depois)"
                    className="px-2.5 py-1 text-[11px] font-semibold text-white bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 rounded flex items-center gap-1 disabled:opacity-50"
                  >
                    {gridBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Save className="w-3 h-3" />}
                    Aplicar (Tx)
                  </button>

                  <button
                    type="button"
                    disabled={gridBusy}
                    onClick={() => void handleApplyChanges(true)}
                    title="Aplica as alterações e já executa COMMIT no Firebird"
                    className="px-2.5 py-1 text-[11px] font-semibold text-white bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 rounded flex items-center gap-1 disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-3 h-3" />
                    Aplicar &amp; Commit
                  </button>
                </>
              )}

              {txState.pendingOps > 0 && dmlStatements.length === 0 && (
                <>
                  <span className="font-mono text-[11px] text-amber-700 dark:text-amber-300">
                    Tx #{txState.txId}: {txState.pendingOps} op. pendente(s)
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCommitClick(false)}
                    className="px-2.5 py-1 text-[11px] font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded flex items-center gap-1"
                  >
                    <CheckCircle2 className="w-3 h-3" />
                    Commit ({txState.pendingOps})
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRollbackClick()}
                    className="px-2.5 py-1 text-[11px] font-semibold text-white bg-red-600 hover:bg-red-700 rounded flex items-center gap-1"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Rollback
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        {/* Production Guard for Grid Apply & Commit */}
        {pendingProdGridCommit && editableTarget && (
          <div role="alert" className="mb-1.5 px-3 py-2 bg-red-50 dark:bg-red-950/60 border border-red-300 dark:border-red-800 rounded-md flex flex-wrap items-center justify-between gap-2 text-xs text-red-900 dark:text-red-200">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0 text-red-600" />
              <span>
                Banco em ambiente <b>PRODUÇÃO</b>: confirmar gravação + COMMIT de{' '}
                <b>{dmlStatements.length}</b> comando(s) em <code className="font-mono">{editableTarget.tableName}</code>?
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPendingProdGridCommit(false)}
                className="px-2.5 py-1 bg-white dark:bg-slate-900 border border-red-200 dark:border-red-800 rounded"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void handleApplyChanges(true, true)}
                className="px-2.5 py-1 font-semibold text-white bg-red-700 hover:bg-red-800 rounded"
              >
                Confirmar e Gravar (COMMIT)
              </button>
            </div>
          </div>
        )}

        {/* Grid Notice / Feedback Banner */}
        {subTab === 'DATA' && gridNotice && (
          <div
            role="status"
            className={`mb-1.5 px-3 py-1.5 rounded-md border text-xs flex items-start justify-between gap-2 ${
              gridNotice.type === 'error'
                ? 'bg-red-50 dark:bg-red-950/50 border-red-200 dark:border-red-800 text-red-800 dark:text-red-200'
                : gridNotice.type === 'success'
                  ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                  : 'bg-blue-50 dark:bg-blue-950/50 border-blue-200 dark:border-blue-800 text-blue-800 dark:text-blue-200'
            }`}
          >
            <div className="min-w-0 space-y-0.5">
              <div className="font-medium">{gridNotice.message}</div>
              {gridNotice.sql && (
                <div className="font-mono text-[11px] opacity-85 truncate">{gridNotice.sql}</div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setGridNotice(null)}
              aria-label="Fechar aviso"
              className="p-0.5 rounded hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Collapsible Generated DML SQL Preview */}
        {subTab === 'DATA' && showSqlPreview && dmlStatements.length > 0 && (
          <div className="mb-2 border border-blue-200 dark:border-blue-900 rounded-md overflow-hidden bg-white dark:bg-slate-950">
            <div className="px-3 py-1.5 bg-blue-50/70 dark:bg-blue-950/40 border-b border-blue-200/80 dark:border-blue-900 flex items-center justify-between text-xs">
              <span className="font-semibold text-blue-900 dark:text-blue-200 flex items-center gap-1.5">
                <Code2 className="w-3.5 h-3.5" />
                SQL gerado pela edição na grade ({dmlStatements.length} comando{dmlStatements.length > 1 ? 's' : ''})
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(dmlStatements.map((s) => s.sql).join('\n')).catch(() => {});
                    setGridNotice({ type: 'info', message: 'Comandos SQL copiados para a área de transferência.' });
                  }}
                  className="px-2 py-0.5 text-[11px] bg-white dark:bg-slate-900 border border-blue-200 dark:border-blue-800 rounded hover:bg-blue-100/60 dark:hover:bg-blue-900/50 flex items-center gap-1"
                >
                  <Copy className="w-3 h-3" />
                  Copiar SQL
                </button>
                <button
                  type="button"
                  onClick={() => setShowSqlPreview(false)}
                  className="p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
            <div className="h-32">
              <SqlCodeEditor value={previewSqlText} readOnly minHeight="110px" ariaLabel="Preview dos comandos SQL da grade" />
            </div>
          </div>
        )}

        {/* Sub-tab Body */}
        <div
          ref={gridContainerRef}
          tabIndex={0}
          data-testid="sql-result-grid-container"
          onKeyDown={handleGridKeyDown}
          className="flex-1 min-h-0 overflow-auto border border-slate-200 dark:border-slate-800 rounded-md bg-white dark:bg-slate-950 focus:outline-none focus-visible:ring-1 focus-visible:ring-blue-500/50"
        >
          {/* Cinematic SQL Execution Light Beam */}
          {isExecuting && (
            <div data-testid="sql-exec-beam" className="ibf-exec-beam-track">
              <div className="ibf-exec-beam-bar" />
            </div>
          )}

          {/* Multi-statement Result Set Tabs (#66) */}
          {batchResults.length > 1 && (
            <div className="px-2 py-1 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center gap-1 overflow-x-auto text-[11px]">
              {batchResults.map((br, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setActiveBatchIdx(idx)}
                  className={`px-2 py-0.5 rounded font-mono ${
                    activeBatchIdx === idx
                      ? 'bg-blue-700 text-white font-semibold'
                      : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
                  }`}
                >
                  Resultado {idx + 1} ({br.success ? `${br.rows.length} lin.` : 'ERRO'})
                </button>
              ))}
            </div>
          )}

          {/* Error Banner + Offline Firebird ISC/GDS Diagnosis + Optional Opt-In AI Explain (#73) */}
          {effectiveResult && !effectiveResult.success && subTab !== 'HISTORY' && (
            <div
              role="alert"
              className={`p-4 bg-red-50 dark:bg-red-950/40 text-red-900 dark:text-red-200 border-b border-red-200 dark:border-red-900 text-xs space-y-2 ${
                execFeedback === 'error' ? 'ibf-shake-error' : ''
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-semibold">
                  Erro de Execução Firebird{' '}
                  {effectiveResult.iscErrorCode
                    ? `(ISC ${effectiveResult.iscErrorCode}${effectiveResult.sqlState ? ` / SQLSTATE ${effectiveResult.sqlState}` : ''})`
                    : ''}
                </div>
                <button
                  type="button"
                  disabled={aiExplainLoading}
                  onClick={() => void handleExplainErrorWithAi()}
                  className="px-2.5 py-1 text-[11px] font-medium rounded border border-red-300 dark:border-red-800 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:bg-red-100/50 dark:hover:bg-red-950/70 inline-flex items-center gap-1"
                >
                  <Sparkles className="w-3 h-3 text-violet-600 dark:text-violet-400" />
                  {aiExplainLoading ? 'Analisando...' : 'Explicar com IA (Opt-In)'}
                </button>
              </div>
              <div className="font-mono">{effectiveResult.error}</div>

              {errorDiagnosis && (
                <div className="p-2.5 rounded bg-white/80 dark:bg-slate-900/80 border border-red-200/80 dark:border-red-900/70 space-y-1 text-slate-800 dark:text-slate-200">
                  <div className="font-semibold text-[11px] text-red-800 dark:text-red-300">
                    Diagnóstico Offline ({errorDiagnosis.title})
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300">{errorDiagnosis.cause}</p>
                  <ul className="list-disc pl-4 text-[11px] space-y-0.5 text-slate-700 dark:text-slate-300">
                    {errorDiagnosis.suggestions.map((s, idx) => (
                      <li key={idx}>{s}</li>
                    ))}
                  </ul>
                </div>
              )}

              {aiExplainText && (
                <div className="p-2.5 rounded bg-violet-50/80 dark:bg-violet-950/40 border border-violet-200 dark:border-violet-800 text-slate-800 dark:text-slate-200 whitespace-pre-wrap text-[11px]">
                  <div className="font-semibold text-violet-800 dark:text-violet-300 mb-1">
                    Análise do Assistente IA
                  </div>
                  {aiExplainText}
                </div>
              )}
              {aiExplainError && (
                <div className="text-[11px] text-amber-800 dark:text-amber-300 flex items-center gap-2">
                  <span>{aiExplainError}</span>
                  {onOpenAiSettings && (
                    <button
                      type="button"
                      onClick={onOpenAiSettings}
                      className="underline font-semibold"
                    >
                      Configurar IA
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {subTab === 'DATA' && (
            <>
              {isExecuting ? (
                <div className="h-full flex flex-col items-center justify-center p-8 text-center text-slate-500 dark:text-slate-400 gap-2.5">
                  <Loader2 className="w-6 h-6 animate-spin text-blue-600 dark:text-blue-400" />
                  <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                    Executando consulta em {db.alias}...
                  </p>
                  <p className="text-xs">
                    Aguardando resposta do servidor Firebird (limite padrão: 500 registros / timeout 30s).
                  </p>
                  {onCancel && (
                    <button
                      type="button"
                      onClick={onCancel}
                      className="mt-1 px-3 py-1.5 text-xs font-semibold text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 hover:bg-red-100 dark:hover:bg-red-900/60 rounded-md inline-flex items-center gap-1.5 transition-colors"
                    >
                      <Square className="w-3 h-3 fill-current" />
                      Cancelar consulta
                    </button>
                  )}
                </div>
              ) : !effectiveResult ? (
                <div className="h-full flex flex-col items-center justify-center p-8 text-center text-slate-500 dark:text-slate-400">
                  <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                    Pronto para executar consultas em {db.alias}
                  </p>
                  <p className="text-xs mt-1">
                    Pressione <span className="font-mono font-semibold">F9</span> ou clique em Executar para visualizar e editar dados, plano de execução e estatísticas.
                  </p>
                </div>
              ) : effectiveResult.success && effectiveResult.columns.length === 0 ? (
                <div className="p-6 text-xs text-emerald-800 dark:text-emerald-300 space-y-1">
                  <div className="font-semibold text-sm">{effectiveResult.message}</div>
                  <div className="font-mono text-slate-500 dark:text-slate-400">
                    Tempo de execução: {effectiveResult.durationMs} ms · Prepare: {effectiveResult.prepareMs} ms · Transação #{txState.txId}
                  </div>
                </div>
              ) : effectiveResult.success ? (
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 z-10">
                    <tr>
                      <th className="px-2.5 py-2 font-mono text-[11px] font-medium text-slate-400 border-r border-slate-200 dark:border-slate-800 w-12 text-right select-none">
                        #
                      </th>
                      {effectiveResult.columns.map((col) => {
                        const isPk =
                          editableTarget?.keyMode === 'PRIMARY_KEY' &&
                          editableTarget.keyColumns.includes(col.name);
                        const isComputed = editableTarget?.computedColumns.has(col.name);
                        const isSorted = sortState?.colName === col.name;
                        return (
                          <th
                            key={col.name}
                            onClick={() =>
                              setSortState((prev) =>
                                !prev || prev.colName !== col.name
                                  ? { colName: col.name, dir: 'ASC' }
                                  : prev.dir === 'ASC'
                                    ? { colName: col.name, dir: 'DESC' }
                                    : null
                              )
                            }
                            title={`Clique para ordenar por ${col.name}${isPk ? ' (Chave Primária)' : isComputed ? ' (Coluna calculada - somente leitura)' : ''}`}
                            className="px-3 py-2 font-mono font-semibold text-slate-800 dark:text-slate-200 border-r border-slate-200 dark:border-slate-800 whitespace-nowrap cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800/80 select-none"
                          >
                            <div className="flex items-center gap-1">
                              <span>{col.name}</span>
                              {isPk && (
                                <span className="px-1 py-0.2 text-[9px] rounded bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-300 font-sans font-bold">
                                  PK
                                </span>
                              )}
                              {isComputed && (
                                <span className="px-1 py-0.2 text-[9px] rounded bg-slate-200 dark:bg-slate-800 text-slate-500 font-sans">
                                  CALC
                                </span>
                              )}
                              {isSorted &&
                                (sortState.dir === 'ASC' ? (
                                  <ArrowUp className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                                ) : (
                                  <ArrowDown className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                                ))}
                            </div>
                            <div className="text-[10px] font-normal text-slate-400">
                              {colTypeOf(col.name)}
                            </div>
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    {/* Newly Inserted Draft Rows */}
                    {insertedRows.map((draft, iIdx) => (
                      <tr
                        key={draft.tempId}
                        className="bg-emerald-50/70 dark:bg-emerald-950/25 hover:bg-emerald-50 dark:hover:bg-emerald-950/35 transition-colors"
                      >
                        <td className="px-2 py-1.5 font-mono text-[11px] font-bold text-emerald-700 dark:text-emerald-400 border-r border-emerald-200/70 dark:border-emerald-900/60 text-right select-none">
                          +{iIdx + 1}
                        </td>
                        {effectiveResult.columns.map((col) => {
                          const cellRef: CellRef = { kind: 'INSERTED', tempId: draft.tempId, colName: col.name };
                          const isSelected =
                            selectedCell?.kind === 'INSERTED' &&
                            selectedCell.tempId === draft.tempId &&
                            selectedCell.colName === col.name;
                          const isEditing =
                            editingCell?.kind === 'INSERTED' &&
                            editingCell.tempId === draft.tempId &&
                            editingCell.colName === col.name;
                          const editable = isColEditable(col.name);
                          const val = draft.values[col.name] ?? null;
                          const dt = colTypeOf(col.name);

                          return (
                            <td
                              key={col.name}
                              data-grid-cell={cellKeyOf(cellRef)}
                              onClick={() => {
                                setSelectedCell(cellRef);
                                if (!isEditing) {
                                  gridContainerRef.current?.focus({ preventScroll: true });
                                }
                              }}
                              onDoubleClick={() => beginEditCell(cellRef)}
                              onContextMenu={(e) => {
                                e.preventDefault();
                                setSelectedCell(cellRef);
                                gridContainerRef.current?.focus({ preventScroll: true });
                                setCellContextMenu({
                                  x: Math.max(8, Math.min(e.clientX, window.innerWidth - 230)),
                                  y: Math.max(8, Math.min(e.clientY, window.innerHeight - 280)),
                                  cell: cellRef,
                                });
                              }}
                              className={`px-3 py-1.5 border-r border-emerald-100 dark:border-emerald-900/40 whitespace-nowrap ${
                                editable ? 'cursor-text' : 'opacity-60 cursor-not-allowed'
                              } ${isSelected ? 'ring-2 ring-inset ring-blue-500 bg-blue-50/50 dark:bg-blue-950/40' : ''}`}
                            >
                              {isEditing
                                ? renderInlineEditor(col.name, dt)
                                : draft.touched.has(col.name)
                                  ? renderCellDisplay(col.name, val, dt, cellRef)
                                  : <span className="italic text-emerald-700/60 dark:text-emerald-400/60 text-[11px]">padrão / NULL</span>}
                            </td>
                          );
                        })}
                      </tr>
                    ))}

                    {/* Existing Rows from Firebird Query */}
                    {displayRows.map(({ row, origIdx }) => {
                      const isDeleted = deletedRowIndices.has(origIdx);
                      const rowMods = stagedUpdates[origIdx];
                      const hasRowMods = Boolean(rowMods && Object.keys(rowMods).length > 0);
                      const isRowSelected =
                        selectedCell?.kind === 'EXISTING' && selectedCell.origIdx === origIdx;

                      return (
                        <tr
                          key={origIdx}
                          className={`transition-colors ${
                            isDeleted
                              ? 'bg-red-50/80 dark:bg-red-950/35 text-red-700/80 dark:text-red-300/80 line-through'
                              : hasRowMods
                                ? 'bg-amber-50/35 dark:bg-amber-950/15 hover:bg-amber-50/60 dark:hover:bg-amber-950/25'
                                : isRowSelected
                                  ? 'bg-blue-50/40 dark:bg-blue-950/25'
                                  : 'hover:bg-blue-50/40 dark:hover:bg-blue-950/25'
                          }`}
                        >
                          <td
                            className={`px-2 py-1.5 font-mono text-[11px] border-r border-slate-100 dark:border-slate-800 text-right select-none ${
                              isDeleted
                                ? 'text-red-600 dark:text-red-400 font-bold'
                                : hasRowMods
                                  ? 'text-amber-700 dark:text-amber-400 font-bold'
                                  : 'text-slate-400'
                            }`}
                          >
                            {isDeleted ? `-${origIdx + 1}` : hasRowMods ? `*${origIdx + 1}` : origIdx + 1}
                          </td>
                          {effectiveResult.columns.map((col) => {
                            const cellRef: CellRef = { kind: 'EXISTING', origIdx, colName: col.name };
                            const isSelected =
                              selectedCell?.kind === 'EXISTING' &&
                              selectedCell.origIdx === origIdx &&
                              selectedCell.colName === col.name;
                            const isEditing =
                              editingCell?.kind === 'EXISTING' &&
                              editingCell.origIdx === origIdx &&
                              editingCell.colName === col.name;
                            const isModified = Boolean(!isDeleted && rowMods && col.name in rowMods);
                            const editable = isColEditable(col.name) && !isDeleted;
                            const dt = colTypeOf(col.name);
                            const origVal = effectiveResult.rows[origIdx]?.[col.name];

                            return (
                              <td
                                key={col.name}
                                data-grid-cell={cellKeyOf(cellRef)}
                                onClick={() => {
                                  setSelectedCell(cellRef);
                                  if (!isEditing) {
                                    gridContainerRef.current?.focus({ preventScroll: true });
                                  }
                                }}
                                onDoubleClick={() => beginEditCell(cellRef)}
                                onContextMenu={(e) => {
                                  e.preventDefault();
                                  setSelectedCell(cellRef);
                                  gridContainerRef.current?.focus({ preventScroll: true });
                                  setCellContextMenu({
                                    x: Math.max(8, Math.min(e.clientX, window.innerWidth - 230)),
                                    y: Math.max(8, Math.min(e.clientY, window.innerHeight - 280)),
                                    cell: cellRef,
                                  });
                                }}
                                title={
                                  isModified
                                    ? `Alterado — Original: ${origVal === null || origVal === undefined ? 'NULL' : formatCellForInput(origVal, dt)}`
                                    : editable
                                      ? 'Duplo clique ou F2 para editar'
                                      : undefined
                                }
                                className={`px-3 py-1.5 border-r border-slate-100 dark:border-slate-800 whitespace-nowrap ${
                                  isDeleted
                                    ? 'text-red-700/80 dark:text-red-300/80'
                                    : 'text-slate-800 dark:text-slate-200'
                                } ${
                                  isModified
                                    ? 'bg-amber-100/80 dark:bg-amber-900/40 ring-1 ring-inset ring-amber-400/70'
                                    : ''
                                } ${
                                  isSelected
                                    ? 'ring-2 ring-inset ring-blue-500'
                                    : ''
                                } ${
                                  flashedCellKey === cellKeyOf(cellRef)
                                    ? 'ibf-cell-flash'
                                    : ''
                                } ${editable ? 'cursor-text' : ''}`}
                              >
                                {isEditing
                                  ? renderInlineEditor(col.name, dt)
                                  : renderCellDisplay(col.name, row[col.name], dt, cellRef)}
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}

                    {displayRows.length === 0 && insertedRows.length === 0 && (
                      <tr>
                        <td
                          colSpan={effectiveResult.columns.length + 1}
                          className="px-4 py-8 text-center text-xs text-slate-400"
                        >
                          {gridFilter
                            ? 'Nenhum registro corresponde ao filtro.'
                            : canEditGrid
                              ? 'A consulta retornou 0 registros. Clique em "Nova Linha" para inserir diretamente na grade.'
                              : 'A consulta retornou 0 registros.'}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              ) : null}
            </>
          )}

          {subTab === 'PLAN' && (
            <div className="p-4 space-y-4 text-xs">
              {effectiveResult?.plan ? (
                <>
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                      <h4 className="font-display font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                        Plano Gerado pelo Otimizador Firebird
                        <span className="font-mono text-[11px] font-normal text-slate-500 dark:text-slate-400">
                          (Prepare: {effectiveResult.prepareMs} ms)
                        </span>
                        {effectiveResult.plan.sortUsed && (
                          <span className="px-1.5 py-0.5 text-[10px] font-mono rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                            PLAN SORT
                          </span>
                        )}
                      </h4>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void navigator.clipboard?.writeText(effectiveResult.plan?.planText || '')}
                          className="px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded inline-flex items-center gap-1"
                        >
                          <Copy className="w-3 h-3" /> Copiar PLAN
                        </button>
                        <button
                          type="button"
                          disabled={aiPlanLoading}
                          onClick={() => void handleOptimizePlanWithAi()}
                          className="px-2 py-1 text-[11px] font-medium text-violet-700 dark:text-violet-300 bg-violet-50 dark:bg-violet-950/40 border border-violet-200 dark:border-violet-800 hover:bg-violet-100 dark:hover:bg-violet-900/50 rounded inline-flex items-center gap-1 disabled:opacity-50"
                        >
                          <Sparkles className="w-3 h-3" />
                          {aiPlanLoading ? 'Analisando...' : 'Otimizar com IA'}
                        </button>
                      </div>
                    </div>
                    <pre className="p-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded font-mono text-[12px] text-blue-800 dark:text-blue-300 overflow-x-auto whitespace-pre-wrap">
                      {effectiveResult.plan.planText}
                    </pre>
                  </div>

                  {effectiveResult.plan.explainedPlanText && (
                    <div>
                      <h4 className="font-display font-semibold text-slate-900 dark:text-slate-100 mb-1.5">
                        Plano Detalhado (EXPLAIN — Firebird 3+)
                      </h4>
                      <pre className="p-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded font-mono text-[11px] text-slate-800 dark:text-slate-200 overflow-x-auto whitespace-pre">
                        {effectiveResult.plan.explainedPlanText}
                      </pre>
                    </div>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-1">
                    <div className="p-3 border border-slate-200 dark:border-slate-800 rounded">
                      <div className="text-slate-500 dark:text-slate-400">
                        {effectiveResult.perfStats.length > 0 ? 'Leituras Reais (Registros)' : 'Custo Estimado'}
                      </div>
                      <div className="font-mono text-lg font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                        {effectiveResult.plan.estimatedCost.toLocaleString('pt-BR')}
                      </div>
                    </div>
                    <div className="p-3 border border-slate-200 dark:border-slate-800 rounded">
                      <div className="text-slate-500 dark:text-slate-400">Leituras Indexadas</div>
                      <div className="font-mono text-sm font-medium text-emerald-700 dark:text-emerald-400 mt-1">
                        {effectiveResult.plan.indexedScans.length > 0
                          ? effectiveResult.plan.indexedScans.map((s) => `${s.table} (${s.index})`).join(', ')
                          : 'Nenhuma'}
                      </div>
                    </div>
                    <div className="p-3 border border-slate-200 dark:border-slate-800 rounded">
                      <div className="text-slate-500 dark:text-slate-400">Leituras NATURAL</div>
                      <div className="font-mono text-sm font-medium text-amber-700 dark:text-amber-400 mt-1">
                        {effectiveResult.plan.naturalScans.length > 0 ? effectiveResult.plan.naturalScans.join(', ') : 'Nenhuma'}
                      </div>
                    </div>
                  </div>
                  <div>
                    <h4 className="font-display font-semibold text-slate-900 dark:text-slate-100 mb-1.5 flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400" />
                      Recomendações do Plan Analyzer
                    </h4>
                    <ul className="space-y-1 text-slate-700 dark:text-slate-300 list-disc pl-5">
                      {effectiveResult.plan.hints.map((h, i) => (
                        <li key={i}>{h}</li>
                      ))}
                    </ul>
                  </div>
                  {aiPlanText && (
                    <div className="p-3 rounded border border-violet-200 dark:border-violet-800 bg-violet-50/60 dark:bg-violet-950/30 text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                      <div className="font-semibold text-violet-800 dark:text-violet-300 mb-1">
                        Sugestões de Otimização (IA)
                      </div>
                      {aiPlanText}
                    </div>
                  )}
                  {aiPlanError && (
                    <div className="p-2.5 rounded border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200">
                      {aiPlanError}
                    </div>
                  )}
                </>
              ) : (
                <div className="text-slate-500 dark:text-slate-400">
                  Execute uma instrução SELECT/DML ou clique em <strong>Analisar Plano</strong> para inspecionar o plano de execução real do otimizador Firebird (sem executar a consulta).
                </div>
              )}
            </div>
          )}

          {subTab === 'PERF' && (
            <div className="p-4 space-y-4 text-xs">
              {effectiveResult ? (
                <>
                  <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800 pb-3">
                    <span>
                      Prepare: <strong className="font-mono text-slate-900 dark:text-slate-100">{effectiveResult.prepareMs} ms</strong>
                    </span>
                    <span>
                      Execução: <strong className="font-mono text-slate-900 dark:text-slate-100">{effectiveResult.durationMs} ms</strong>
                    </span>
                    <span>
                      Registros afetados/lidos: <strong className="font-mono text-slate-900 dark:text-slate-100">{effectiveResult.rowsAffected.toLocaleString('pt-BR')}</strong>
                    </span>
                    <span>
                      Page Size: <strong className="font-mono text-slate-900 dark:text-slate-100">{db.pageSize} bytes</strong>
                    </span>
                  </div>

                  {effectiveResult.ioStats && (
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2.5">
                      <div className="p-2.5 rounded border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60">
                        <div className="text-[10px] uppercase tracking-wide text-slate-500">Fetches (Cache)</div>
                        <div className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                          {effectiveResult.ioStats.fetches.toLocaleString('pt-BR')}
                        </div>
                      </div>
                      <div className="p-2.5 rounded border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60">
                        <div className="text-[10px] uppercase tracking-wide text-slate-500">Disk Reads</div>
                        <div className="font-mono text-sm font-semibold text-amber-700 dark:text-amber-400 mt-0.5">
                          {effectiveResult.ioStats.reads.toLocaleString('pt-BR')}
                        </div>
                      </div>
                      <div className="p-2.5 rounded border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60">
                        <div className="text-[10px] uppercase tracking-wide text-slate-500">Disk Writes</div>
                        <div className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                          {effectiveResult.ioStats.writes.toLocaleString('pt-BR')}
                        </div>
                      </div>
                      <div className="p-2.5 rounded border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60">
                        <div className="text-[10px] uppercase tracking-wide text-slate-500">Buffer Marks</div>
                        <div className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                          {effectiveResult.ioStats.marks.toLocaleString('pt-BR')}
                        </div>
                      </div>
                      <div className="p-2.5 rounded border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60">
                        <div className="text-[10px] uppercase tracking-wide text-slate-500">Cache Hit</div>
                        <div className="font-mono text-sm font-semibold text-emerald-700 dark:text-emerald-400 mt-0.5">
                          {effectiveResult.ioStats.fetches > 0
                            ? `${Math.max(0, Math.min(100, ((effectiveResult.ioStats.fetches - effectiveResult.ioStats.reads) / effectiveResult.ioStats.fetches) * 100)).toFixed(1)}%`
                            : '—'}
                        </div>
                      </div>
                      <div className="p-2.5 rounded border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60">
                        <div className="text-[10px] uppercase tracking-wide text-slate-500">Memória Sessão</div>
                        <div className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                          {effectiveResult.ioStats.currentMemory
                            ? `${(effectiveResult.ioStats.currentMemory / (1024 * 1024)).toFixed(1)} MB`
                            : '—'}
                        </div>
                      </div>
                    </div>
                  )}

                  <table className="w-full text-left border-collapse">
                    <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="px-3 py-2 font-semibold text-slate-700 dark:text-slate-300">Tabela</th>
                        <th className="px-3 py-2 font-semibold text-right text-slate-700 dark:text-slate-300">Indexed Reads</th>
                        <th className="px-3 py-2 font-semibold text-right text-slate-700 dark:text-slate-300">Non-Indexed Reads</th>
                        <th className="px-3 py-2 font-semibold text-right text-slate-700 dark:text-slate-300">Inserts</th>
                        <th className="px-3 py-2 font-semibold text-right text-slate-700 dark:text-slate-300">Updates</th>
                        <th className="px-3 py-2 font-semibold text-right text-slate-700 dark:text-slate-300">Deletes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
                      {effectiveResult.perfStats.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="px-3 py-4 text-center text-slate-400 font-sans">
                            Sem leituras físicas de tabela nesta instrução.
                          </td>
                        </tr>
                      ) : (
                        effectiveResult.perfStats.map((st, idx) => (
                          <tr
                            key={idx}
                            className={
                              st.nonIndexedReads > 0
                                ? 'bg-amber-50/50 dark:bg-amber-950/20'
                                : ''
                            }
                          >
                            <td className="px-3 py-2 font-semibold text-slate-900 dark:text-slate-100">{st.tableName}</td>
                            <td className="px-3 py-2 text-right text-emerald-700 dark:text-emerald-400">
                              {st.indexedReads.toLocaleString('pt-BR')}
                            </td>
                            <td className="px-3 py-2 text-right text-amber-700 dark:text-amber-400 font-semibold">
                              {st.nonIndexedReads.toLocaleString('pt-BR')}
                            </td>
                            <td className="px-3 py-2 text-right">{st.inserts.toLocaleString('pt-BR')}</td>
                            <td className="px-3 py-2 text-right">{st.updates.toLocaleString('pt-BR')}</td>
                            <td className="px-3 py-2 text-right">{st.deletes.toLocaleString('pt-BR')}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                    {effectiveResult.perfStats.length > 1 && (
                      <tfoot className="bg-slate-50 dark:bg-slate-900 border-t-2 border-slate-200 dark:border-slate-700 font-mono font-semibold">
                        <tr>
                          <td className="px-3 py-2 text-slate-700 dark:text-slate-300">
                            Total ({effectiveResult.perfStats.length} tabelas)
                          </td>
                          <td className="px-3 py-2 text-right text-emerald-700 dark:text-emerald-400">
                            {effectiveResult.perfStats
                              .reduce((acc, s) => acc + s.indexedReads, 0)
                              .toLocaleString('pt-BR')}
                          </td>
                          <td className="px-3 py-2 text-right text-amber-700 dark:text-amber-400">
                            {effectiveResult.perfStats
                              .reduce((acc, s) => acc + s.nonIndexedReads, 0)
                              .toLocaleString('pt-BR')}
                          </td>
                          <td className="px-3 py-2 text-right">
                            {effectiveResult.perfStats
                              .reduce((acc, s) => acc + s.inserts, 0)
                              .toLocaleString('pt-BR')}
                          </td>
                          <td className="px-3 py-2 text-right">
                            {effectiveResult.perfStats
                              .reduce((acc, s) => acc + s.updates, 0)
                              .toLocaleString('pt-BR')}
                          </td>
                          <td className="px-3 py-2 text-right">
                            {effectiveResult.perfStats
                              .reduce((acc, s) => acc + s.deletes, 0)
                              .toLocaleString('pt-BR')}
                          </td>
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </>
              ) : (
                <div className="text-slate-500">Nenhuma estatística capturada ainda.</div>
              )}
            </div>
          )}

          {subTab === 'MSG' && (
            <div className="p-4 font-mono text-xs space-y-1.5 text-slate-700 dark:text-slate-300">
              {effectiveResult ? (
                <>
                  <div>Banco: {db.alias} ({db.server}:{db.port})</div>
                  <div>Transação: #{txState.txId} · Isolamento: {txState.isolation}</div>
                  <div>Status: {effectiveResult.success ? 'SUCESSO' : 'ERRO'}</div>
                  <div>Mensagem: {effectiveResult.success ? effectiveResult.message : effectiveResult.error}</div>
                  <div>Tempo Total: {effectiveResult.durationMs} ms (Prepare {effectiveResult.prepareMs} ms)</div>
                </>
              ) : (
                <div className="text-slate-400 font-sans">Nenhuma mensagem registrada.</div>
              )}
            </div>
          )}

          {subTab === 'HISTORY' && (
            <div className="flex flex-col h-full min-h-0">
              {/* Search & Filter Bar (#53) */}
              <div className="p-2 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-2 text-xs shrink-0">
                <div className="relative flex-1 min-w-[180px]">
                  <Search
                    className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    value={historySearch}
                    onChange={(e) => setHistorySearch(e.target.value)}
                    placeholder="Buscar no histórico SQL..."
                    aria-label="Buscar no histórico SQL"
                    data-testid="history-search-input"
                    className="w-full pl-8 pr-7 py-1 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-blue-600"
                  />
                  {historySearch && (
                    <button
                      type="button"
                      onClick={() => setHistorySearch('')}
                      aria-label="Limpar busca do histórico"
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>

                <select
                  aria-label="Filtrar histórico por banco de dados"
                  value={historyDbFilter}
                  onChange={(e) => setHistoryDbFilter(e.target.value)}
                  className="px-2 py-1 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded text-slate-700 dark:text-slate-300"
                >
                  <option value="ALL">Todos os bancos</option>
                  {historyDatabases.map((alias) => (
                    <option key={alias} value={alias}>
                      {alias}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filtrar histórico por status"
                  value={historyStatusFilter}
                  onChange={(e) => setHistoryStatusFilter(e.target.value as 'ALL' | 'SUCCESS' | 'ERROR')}
                  className="px-2 py-1 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded text-slate-700 dark:text-slate-300"
                >
                  <option value="ALL">Todos status</option>
                  <option value="SUCCESS">Apenas Sucesso</option>
                  <option value="ERROR">Apenas Erros</option>
                </select>

                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
                  {filteredHistory.length} / {history.length}
                </span>
              </div>

              <div className="flex-1 overflow-auto divide-y divide-slate-100 dark:divide-slate-800">
                {history.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-400">
                    O histórico de comandos SQL executados aparecerá aqui.
                  </div>
                ) : filteredHistory.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-400">
                    Nenhum comando encontrado com os filtros atuais.
                  </div>
                ) : (
                  filteredHistory.map((item) => (
                    <div
                      key={item.id}
                      className="p-3 hover:bg-slate-50 dark:hover:bg-slate-900 flex items-start justify-between gap-4"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 flex-wrap">
                          <Clock className="w-3 h-3" aria-hidden="true" />
                          <span className="font-mono">{item.executedAt}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">{item.databaseAlias}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">{item.durationMs} ms</span>
                          <span aria-hidden="true">·</span>
                          <span className={item.success ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}>
                            {item.success ? `${item.rowsAffected} reg.` : 'Erro'}
                          </span>
                        </div>
                        <pre className="font-mono text-xs text-slate-800 dark:text-slate-200 whitespace-pre-wrap line-clamp-2">
                          {item.sql}
                        </pre>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => onChangeSql(item.sql)}
                          className="px-2.5 py-1 text-xs font-medium text-blue-700 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/60 rounded whitespace-nowrap"
                        >
                          Carregar
                        </button>
                        {onOpenSqlInNewTab && (
                          <button
                            type="button"
                            onClick={() => onOpenSqlInNewTab(item.sql)}
                            title="Abrir esta consulta em uma nova aba SQL"
                            className="p-1.5 text-slate-500 hover:text-blue-700 dark:hover:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/60 rounded"
                          >
                            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

        {/* Compact Data Grid Footer (Row Count + Numeric Stats + Shortcuts) */}
        {subTab === 'DATA' && effectiveResult && effectiveResult.success && effectiveResult.columns.length > 0 && (
          <div className="mt-1 px-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
            <div className="flex items-center gap-3 font-mono">
              <span>
                {displayRows.length} de {effectiveResult.rows.length} reg.
                {insertedRows.length > 0 ? ` (+${insertedRows.length} nova)` : ''}
              </span>
              {selectedColumnStats && (
                <span className="text-blue-700 dark:text-blue-400">
                  {selectedColumnStats.colName}: Soma={selectedColumnStats.sum.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} · Média={selectedColumnStats.avg.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} · Mín={selectedColumnStats.min} · Máx={selectedColumnStats.max}
                </span>
              )}
            </div>
            <span className="text-[10px]">
              {canEditGrid
                ? 'Duplo clique ou F2 edita · Tab próxima célula · Ctrl+0 NULL · Botão direito ações'
                : 'Clique na coluna para ordenar · Botão direito copia valor'}
            </span>
          </div>
        )}
        </div>
      </div>

      {/* IBExpert-style numbered SQL sub-tabs strip (1 | 2 | 3 | +) */}
      {subTabs && subTabs.length > 0 && onSelectSubTab && onAddSubTab && (
        <div
          role="tablist"
          aria-label="Sub-abas do Editor SQL"
          data-testid="sql-subtabs-bar"
          className="h-7 px-2 bg-slate-100 dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex items-center gap-0.5 overflow-x-auto shrink-0 select-none"
        >
          {subTabs.map((sub, idx) => {
            const isActive = sub.id === (activeSubTabId || subTabs[0].id);
            const hasContent = Boolean(sub.sql.trim());
            const preview = sub.fileName
              ? sub.fileName
              : hasContent
                ? sub.sql.trim().replace(/\s+/g, ' ').slice(0, 80)
                : `Sub-aba ${idx + 1} (vazia)`;
            return (
              <div
                key={sub.id}
                role="presentation"
                onAuxClick={(e) => {
                  if (e.button === 1 && onCloseSubTab && subTabs.length > 1) {
                    e.preventDefault();
                    onCloseSubTab(sub.id);
                  }
                }}
                className={`group flex items-center h-[22px] rounded-t border text-[11px] font-mono transition-colors ${
                  isActive
                    ? 'bg-white dark:bg-slate-950 border-slate-300 dark:border-slate-700 border-b-white dark:border-b-slate-950 text-blue-700 dark:text-blue-400 font-bold shadow-xs -mb-[1px]'
                    : 'bg-slate-200/60 dark:bg-slate-800/60 border-transparent hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400'
                }`}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  aria-label={`Sub-aba SQL ${idx + 1}${sub.fileName ? ` (${sub.fileName})` : ''}`}
                  data-testid={`sql-subtab-${idx + 1}`}
                  title={preview}
                  onClick={() => onSelectSubTab(sub.id)}
                  className="h-full px-2.5 flex items-center gap-1 whitespace-nowrap"
                >
                  <span>{idx + 1}</span>
                  {(sub.dirty || (!isActive && hasContent)) && (
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        sub.dirty
                          ? 'bg-amber-500'
                          : 'bg-blue-500/70 dark:bg-blue-400/70'
                      }`}
                    />
                  )}
                </button>
                {onCloseSubTab && subTabs.length > 1 && (
                  <button
                    type="button"
                    aria-label={`Fechar sub-aba SQL ${idx + 1}`}
                    data-testid={`sql-subtab-close-${idx + 1}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onCloseSubTab(sub.id);
                    }}
                    className={`mr-1 p-0.5 rounded hover:bg-slate-300/70 dark:hover:bg-slate-700/80 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 ${
                      isActive ? 'opacity-70 hover:opacity-100' : 'opacity-0 group-hover:opacity-100 focus:opacity-100'
                    }`}
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                )}
              </div>
            );
          })}
          <button
            type="button"
            data-testid="sql-subtab-add-btn"
            aria-label="Adicionar nova sub-aba SQL"
            title="Nova sub-aba SQL neste editor"
            onClick={onAddSubTab}
            className="h-[22px] w-[22px] ml-0.5 rounded flex items-center justify-center text-slate-500 dark:text-slate-400 hover:text-blue-700 dark:hover:text-blue-400 hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Right-click Cell Context Menu */}
      {cellContextMenu && result && (() => {
        const { cell } = cellContextMenu;
        const dt = colTypeOf(cell.colName);
        const curVal = getEffectiveValue(cell);
        const editable =
          isColEditable(cell.colName) &&
          !(cell.kind === 'EXISTING' && deletedRowIndices.has(cell.origIdx));
        const isModified =
          cell.kind === 'EXISTING' &&
          Boolean(stagedUpdates[cell.origIdx] && cell.colName in stagedUpdates[cell.origIdx]);
        const isDeleted = cell.kind === 'EXISTING' && deletedRowIndices.has(cell.origIdx);
        const rowData: RowRecord =
          cell.kind === 'INSERTED'
            ? insertedRows.find((r) => r.tempId === cell.tempId)?.values || {}
            : { ...(result.rows[cell.origIdx] || {}), ...(stagedUpdates[cell.origIdx] || {}) };

        return (
          <div
            role="menu"
            style={{ left: cellContextMenu.x, top: cellContextMenu.y }}
            onClick={(e) => e.stopPropagation()}
            className="fixed z-50 w-56 py-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md shadow-xl text-xs"
          >
            <div className="px-3 py-1.5 border-b border-slate-100 dark:border-slate-800 font-mono text-[11px] font-semibold text-slate-500 dark:text-slate-400 truncate">
              {cell.colName} <span className="font-normal opacity-75">({dt})</span>
            </div>

            {editable && (
              <>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    beginEditCell(cell);
                    setCellContextMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left text-slate-800 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-blue-950/60 flex items-center gap-2"
                >
                  <Pencil className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  Editar célula (F2)
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    stageCellValue(cell, null);
                    setCellContextMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left text-slate-800 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-blue-950/60 flex items-center gap-2"
                >
                  <Ban className="w-3.5 h-3.5 text-slate-400" />
                  Definir como NULL
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onOpenBlob(
                      `${editableTarget?.tableName || ''}.${cell.colName}`,
                      curVal === null || curVal === undefined ? '' : formatCellForInput(curVal, dt),
                      (updated) => stageCellValue(cell, updated)
                    );
                    setCellContextMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left text-slate-800 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-blue-950/60 flex items-center gap-2"
                >
                  <FileText className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                  Abrir / Editar texto longo (BLOB)
                </button>
              </>
            )}

            {isModified && cell.kind === 'EXISTING' && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  revertSingleCell(cell.origIdx, cell.colName);
                  setCellContextMenu(null);
                }}
                className="w-full px-3 py-1.5 text-left text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/50 flex items-center gap-2"
              >
                <Undo2 className="w-3.5 h-3.5" />
                Desfazer alteração desta célula
              </button>
            )}

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const text = curVal === null || curVal === undefined ? 'NULL' : formatCellForInput(curVal, dt);
                navigator.clipboard?.writeText(text).catch(() => {});
                triggerCellFlash(cell);
                setCellContextMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left text-slate-800 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-blue-950/60 flex items-center gap-2"
            >
              <Copy className="w-3.5 h-3.5 text-slate-400" />
              Copiar valor da célula
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const colTypes: Record<string, string> = {};
                for (const c of result.columns) colTypes[c.name] = colTypeOf(c.name);
                const insertSql = rowsToSqlInserts(
                  editableTarget?.tableName || 'TABELA',
                  result.columns.map((c) => c.name),
                  [rowData],
                  colTypes
                );
                navigator.clipboard?.writeText(insertSql).catch(() => {});
                setGridNotice({ type: 'info', message: 'SQL INSERT da linha copiado.' });
                setCellContextMenu(null);
              }}
              className="w-full px-3 py-1.5 text-left text-slate-800 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-blue-950/60 flex items-center gap-2"
            >
              <Code2 className="w-3.5 h-3.5 text-orange-500" />
              Copiar linha como SQL INSERT
            </button>

            {canEditGrid && (
              <>
                <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    handleInsertNewRow();
                    setCellContextMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left text-slate-800 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-blue-950/60 flex items-center gap-2"
                >
                  <Plus className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  Inserir nova linha
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    handleInsertNewRow(rowData);
                    setCellContextMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left text-slate-800 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-blue-950/60 flex items-center gap-2"
                >
                  <CopyPlus className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  Duplicar esta linha
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    handleToggleDeleteSelectedRow(cell);
                    setCellContextMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 flex items-center gap-2"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {isDeleted ? 'Restaurar linha' : 'Marcar linha para exclusão'}
                </button>
              </>
            )}
          </div>
        );
      })()}
    </div>
  );
};
