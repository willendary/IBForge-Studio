import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Save,
  Bug,
  StepForward,
  StepBack,
  FastForward,
  RotateCcw,
  Plus,
  Terminal,
  Loader2,
  Database,
  ListTree,
  Table2,
  Variable,
  AlertCircle,
  CheckCircle2,
  X,
  Sparkles,
} from 'lucide-react';
import {
  DebugSession,
  FirebirdDatabase,
  QueryResult,
  SqlValue,
} from '../engine/types';
import { ObjectCategory } from './DatabaseExplorer';
import {
  generateDomainDDL,
  generateExceptionDDL,
  generateFunctionDDL,
  generateGeneratorDDL,
  generatePackageDDL,
  generateProcedureDDL,
  generateRoleDDL,
  generateTriggerDDL,
  generateViewDDL,
} from '../engine/ddlGenerator';
import { createPsqlDebugSessionAsync, formatParamDefaultForInput } from '../engine/psqlDebugger';
import { trackTelemetryEvent } from '../engine/telemetry';
import { quoteSqlIdentifier } from '../engine/databaseProfile';
import { handleSimpleGridScrollKeyDown } from '../engine/dataGridNavigation';
import {
  formatDebugVariableDisplay,
  isDateType,
  isTimestampType,
  isTimeType,
  parseEditedCellInput,
  resolveDomainDataType,
  toFirebirdSqlLiteral,
} from '../engine/gridEditEngine';
import { stripSqlComments } from '../engine/psqlExprEval';
import { desktopLoadDependencies } from '../engine/desktopFirebird';
import { DebugVariableMeta, SqlCodeEditor } from './SqlCodeEditor';
import { ResolvedSqlDefinition } from '../engine/sqlGoToDefinition';

function extractDeclaredVarTypes(body: string): Record<string, string> {
  const map: Record<string, string> = {};
  const cleanBody = stripSqlComments(body);
  // Stop at the main BEGIN while skipping Firebird 3+ DECLARE FUNCTION/PROCEDURE blocks
  let headerPart = cleanBody;
  const mainBeginMatch = cleanBody.match(/\bBEGIN\b/i);
  if (mainBeginMatch && mainBeginMatch.index !== undefined && !/\bDECLARE\s+(?:FUNCTION|PROCEDURE)\b/i.test(cleanBody.slice(0, mainBeginMatch.index))) {
    headerPart = cleanBody.slice(0, mainBeginMatch.index);
  }
  const regex = /\bDECLARE\s+(?:VARIABLE\s+)?([A-Za-z_$][A-Za-z0-9_$]*)\s+([^;=]+?)(?=\s*(?:=|DEFAULT\b|;))/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(headerPart)) !== null) {
    const name = match[1].toUpperCase();
    if (name === 'FUNCTION' || name === 'PROCEDURE' || name === 'CURSOR' || name === 'EXTERNAL') {
      continue;
    }
    const rawType = match[2].replace(/\s+/g, ' ').trim();
    if (name && rawType && !/\bCURSOR\s+FOR\b/i.test(rawType)) {
      map[name] = rawType;
    }
  }
  return map;
}

function getParamPlaceholder(dataType: string, defaultValue?: string): string {
  if (defaultValue) {
    const cleaned = defaultValue.trim().replace(/^(?:DEFAULT\s+|=\s*)/i, '').trim();
    if (cleaned) return `padrão: ${cleaned}`;
  }
  if (isDateType(dataType)) return 'DD/MM/AAAA';
  if (isTimestampType(dataType)) return 'DD/MM/AAAA HH:MM:SS';
  if (isTimeType(dataType)) return 'HH:MM:SS';
  return dataType;
}

function buildInitialParamState(
  proc: FirebirdDatabase['procedures'][number] | undefined,
  db: FirebirdDatabase
): { inputs: Record<string, string>; nulls: Record<string, boolean> } {
  const inputs: Record<string, string> = {};
  const nulls: Record<string, boolean> = {};
  if (!proc) return { inputs, nulls };
  for (const p of proc.params.filter((x) => x.direction === 'IN')) {
    const resolvedType = resolveDomainDataType(p.dataType, db);
    const formatted = formatParamDefaultForInput(p.defaultValue, resolvedType);
    inputs[p.name] = formatted.value;
    if (formatted.isNull) {
      nulls[p.name] = true;
    }
  }
  return { inputs, nulls };
}

function buildEditableProcedureSource(proc: FirebirdDatabase['procedures'][number]): string {
  return generateProcedureDDL(proc, true).replace(/\^\s*$/, '').trim();
}

function buildEditableTriggerSource(trg: FirebirdDatabase['triggers'][number]): string {
  return generateTriggerDDL(trg, true).replace(/\^\s*$/, '').trim();
}

function buildEditableViewSource(view: FirebirdDatabase['views'][number]): string {
  return generateViewDDL(view).trim();
}

/**
 * Extracts the PSQL body (from first DECLARE/BEGIN after top-level AS) from a full
 * CREATE [OR ALTER] PROCEDURE / TRIGGER script so the PSQL debugger and metadata
 * cache stay synchronized even when the user edits the complete DDL in IBExpert mode.
 */
function extractBodyFromDdlSource(source: string, fallbackBody: string): string {
  const trimmed = source.trim().replace(/\^\s*$/, '').trim();
  if (!/^\s*(?:CREATE(?:\s+OR\s+ALTER)?|ALTER|RECREATE)\s+(?:PROCEDURE|TRIGGER)\b/i.test(trimmed)) {
    return trimmed;
  }
  const asMatch = trimmed.match(/\bAS\b\s*([\s\S]*)$/i);
  if (asMatch && asMatch[1]) {
    return asMatch[1].trim();
  }
  return fallbackBody;
}

function extractViewSelectFromDdl(source: string, fallbackSql: string): string {
  const trimmed = source.trim().replace(/;\s*$/, '').trim();
  if (!/^\s*(?:CREATE(?:\s+OR\s+ALTER)?|ALTER|RECREATE)\s+VIEW\b/i.test(trimmed)) {
    return trimmed;
  }
  const asMatch = trimmed.match(/\bAS\b\s*([\s\S]*)$/i);
  if (asMatch && asMatch[1]) {
    return asMatch[1].trim().replace(/;\s*$/, '').trim();
  }
  return fallbackSql;
}

function parseFirebirdErrorLocation(errorText: string): { line?: number; column?: number } {
  const match = errorText.match(/\bline\s+(\d+)\s*,\s*column\s+(\d+)/i);
  if (!match) return {};
  return { line: Number(match[1]), column: Number(match[2]) };
}

interface ObjectEditorTabProps {
  db: FirebirdDatabase;
  category: ObjectCategory;
  objectName: string;
  draftSource?: string;
  onDraftChange?: (draft: string, isDirty: boolean) => void;
  onAskAiAboutCode?: (prompt: string) => void;
  onUpdateDb: (updater: (db: FirebirdDatabase) => FirebirdDatabase, traceMsg: string) => void;
  onOpenInSql: (sql: string) => void;
  onRunSql: (sql: string) => Promise<QueryResult>;
  onNavigateToDefinition?: (def: ResolvedSqlDefinition) => void;
}

export const ObjectEditorTab: React.FC<ObjectEditorTabProps> = ({
  db,
  category,
  objectName,
  draftSource,
  onDraftChange,
  onAskAiAboutCode,
  onUpdateDb,
  onOpenInSql,
  onRunSql,
  onNavigateToDefinition,
}) => {
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [compileError, setCompileError] = useState<string | null>(null);
  const [compiling, setCompiling] = useState(false);
  const flashSaved = (msg: string) => {
    setSavedNotice(msg);
    setTimeout(() => setSavedNotice(null), 3200);
  };

  // --- PROCEDURE EDITOR + PSQL DEBUGGER ---
  const proc = category === 'PROCEDURE' ? db.procedures.find((p) => p.name === objectName) : undefined;
  const baselineProcSource = useMemo(() => (proc ? buildEditableProcedureSource(proc) : ''), [proc]);
  const [procTab, setProcTab] = useState<'SOURCE' | 'EXEC' | 'DEBUG' | 'DEPS' | 'DDL'>('SOURCE');
  const [procSource, setProcSource] = useState<string>(() =>
    draftSource !== undefined ? draftSource : baselineProcSource
  );
  const procBody = useMemo(
    () => extractBodyFromDdlSource(procSource, proc?.body || ''),
    [procSource, proc?.body]
  );
  const isProcDirty = proc ? procSource !== baselineProcSource : false;
  const handleProcSourceChange = useCallback(
    (next: string) => {
      setProcSource(next);
      setCompileError(null);
      onDraftChange?.(next, next !== baselineProcSource);
    },
    [baselineProcSource, onDraftChange]
  );
  const [procParamInputs, setProcParamInputs] = useState<Record<string, string>>(
    () => buildInitialParamState(proc, db).inputs
  );
  const [procParamNulls, setProcParamNulls] = useState<Record<string, boolean>>(
    () => buildInitialParamState(proc, db).nulls
  );
  const lastProcKeyRef = useRef<string>(proc ? `${db.id}:${proc.name}` : '');
  const procDefaultsSignature = proc
    ? proc.params
        .filter((p) => p.direction === 'IN')
        .map((p) => `${p.name}=${p.defaultValue ?? ''}`)
        .join('|')
    : '';

  useEffect(() => {
    if (!proc) return;
    const key = `${db.id}:${proc.name}`;
    const initial = buildInitialParamState(proc, db);
    if (lastProcKeyRef.current !== key) {
      lastProcKeyRef.current = key;
      setProcSource(draftSource !== undefined ? draftSource : buildEditableProcedureSource(proc));
      setProcParamInputs(initial.inputs);
      setProcParamNulls(initial.nulls);
      setDebugSession(null);
      setProcParamError(null);
      setCompileError(null);
      return;
    }
    // Metadata refresh on same procedure: fill newly discovered defaults for untouched empty fields
    setProcParamInputs((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const [k, v] of Object.entries(initial.inputs)) {
        if ((next[k] === undefined || next[k] === '') && v !== '') {
          next[k] = v;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [db, draftSource, proc, procDefaultsSignature]);

  const [procParamError, setProcParamError] = useState<string | null>(null);
  const [procResult, setProcResult] = useState<QueryResult | null>(null);
  const [debugBreakpoints, setDebugBreakpoints] = useState<number[]>([]);
  const [debugSession, setDebugSession] = useState<DebugSession | null>(null);
  const [debugBusy, setDebugBusy] = useState(false);
  const [debugInspectorTab, setDebugInspectorTab] = useState<'WATCH' | 'OUTPUT' | 'TRACE'>('WATCH');

  // --- VIEW EDITOR ---
  const view = category === 'VIEW' ? db.views.find((v) => v.name === objectName) : undefined;
  const baselineViewSource = useMemo(() => (view ? buildEditableViewSource(view) : ''), [view]);
  const [viewTab, setViewTab] = useState<'SOURCE' | 'DATA' | 'DEPS' | 'DDL'>('SOURCE');
  const [viewSource, setViewSource] = useState<string>(() =>
    draftSource !== undefined ? draftSource : baselineViewSource
  );
  const viewSql = useMemo(
    () => extractViewSelectFromDdl(viewSource, view?.sql || ''),
    [viewSource, view?.sql]
  );
  const isViewDirty = view ? viewSource !== baselineViewSource : false;
  const handleViewSourceChange = useCallback(
    (next: string) => {
      setViewSource(next);
      setCompileError(null);
      onDraftChange?.(next, next !== baselineViewSource);
    },
    [baselineViewSource, onDraftChange]
  );
  const [viewData, setViewData] = useState<QueryResult | null>(null);

  // Live RDB$DEPENDENCIES for Procedure / View (#65)
  const [objDeps, setObjDeps] = useState<{
    dependsOn: { objectName: string; objectType: string; fieldName?: string }[];
    usedBy: { objectName: string; objectType: string; fieldName?: string }[];
  } | null>(null);
  useEffect(() => {
    if (!db.connected) return;
    if ((category === 'PROCEDURE' && procTab === 'DEPS') || (category === 'VIEW' && viewTab === 'DEPS')) {
      let active = true;
      void desktopLoadDependencies(db.id, objectName).then((res) => {
        if (active && res.ok) {
          setObjDeps({ dependsOn: res.dependsOn || [], usedBy: res.usedBy || [] });
        }
      });
      return () => {
        active = false;
      };
    }
  }, [category, db.connected, db.id, objectName, procTab, viewTab]);

  useEffect(() => {
    if (!view || viewTab !== 'DATA' || !db.connected) {
      setViewData(null);
      return;
    }
    let active = true;
    void onRunSql(`SELECT FIRST 200 * FROM ${quoteSqlIdentifier(view.name)}`).then((result) => {
      if (active) setViewData(result);
    });
    return () => {
      active = false;
    };
  }, [db.connected, onRunSql, view, viewTab]);

  // --- TRIGGER EDITOR ---
  const trigger = category === 'TRIGGER' ? db.triggers.find((t) => t.name === objectName) : undefined;
  const baselineTrgSource = useMemo(() => (trigger ? buildEditableTriggerSource(trigger) : ''), [trigger]);
  const [trgTab, setTrgTab] = useState<'SOURCE' | 'DDL'>('SOURCE');
  const [trgSource, setTrgSource] = useState<string>(() =>
    draftSource !== undefined ? draftSource : baselineTrgSource
  );
  const trgBody = useMemo(
    () => extractBodyFromDdlSource(trgSource, trigger?.body || ''),
    [trgSource, trigger?.body]
  );
  const isTrgDirty = trigger ? trgSource !== baselineTrgSource : false;
  const [trgActive, setTrgActive] = useState(trigger?.active ?? true);
  const [trgPosition, setTrgPosition] = useState(trigger?.position ?? 0);
  const handleTrgSourceChange = useCallback(
    (next: string) => {
      setTrgSource(next);
      setCompileError(null);
      onDraftChange?.(next, next !== baselineTrgSource);
    },
    [baselineTrgSource, onDraftChange]
  );

  // --- DOMAIN EDITOR ---
  const domain = category === 'DOMAIN' ? db.domains.find((d) => d.name === objectName) : undefined;
  const [domType, setDomType] = useState(domain?.dataType || '');
  const [domNotNull, setDomNotNull] = useState(domain?.notNull ?? false);
  const [domDefault, setDomDefault] = useState(domain?.defaultValue || '');
  const [domCheck, setDomCheck] = useState(domain?.checkConstraint || '');
  const [domDesc, setDomDesc] = useState(domain?.description || '');

  // --- GENERATOR EDITOR ---
  const generator = category === 'GENERATOR' ? db.generators.find((g) => g.name === objectName) : undefined;
  const [genValInput, setGenValInput] = useState(String(generator?.value ?? 0));

  // --- EXCEPTION EDITOR ---
  const exc = category === 'EXCEPTION' ? db.exceptions.find((e) => e.name === objectName) : undefined;
  const [excMsg, setExcMsg] = useState(exc?.message || '');

  // --- FUNCTION / UDF EDITOR ---
  const fnObj = category === 'FUNCTION' ? db.functions.find((f) => f.name === objectName) : undefined;
  const [fnBody, setFnBody] = useState(fnObj?.body || '');

  // --- PACKAGE EDITOR ---
  const pkg = category === 'PACKAGE' ? db.packages.find((p) => p.name === objectName) : undefined;
  const [pkgTab, setPkgTab] = useState<'HEADER' | 'BODY' | 'DDL'>('HEADER');
  const [pkgHeader, setPkgHeader] = useState(pkg?.header || '');
  const [pkgBody, setPkgBody] = useState(pkg?.body || '');

  const parseProcParams = useCallback((): { values: Record<string, SqlValue>; error?: string } => {
    const values: Record<string, SqlValue> = {};
    if (!proc) return { values };
    for (const p of proc.params.filter((x) => x.direction === 'IN')) {
      if (procParamNulls[p.name]) {
        values[p.name] = null;
        continue;
      }
      const raw = procParamInputs[p.name] ?? '';
      const resolvedType = resolveDomainDataType(p.dataType, db);
      if (raw.trim() === '') {
        // When user leaves a defaulted parameter blank without checking NULL, omit it so the
        // debugger/Firebird evaluates the declared parameter default (e.g. CURRENT_DATE, 'T').
        if (p.defaultValue && p.defaultValue.trim() !== '') {
          continue;
        }
        values[p.name] = null;
        continue;
      }
      const parsed = parseEditedCellInput(raw, resolvedType);
      if (parsed.error) {
        return { values, error: `Parâmetro ${p.name} (${p.dataType}): ${parsed.error}` };
      }
      values[p.name] = parsed.value;
    }
    return { values };
  }, [db, proc, procParamInputs, procParamNulls]);

  const startDebugSession = useCallback(
    async (runToFirstBreakpoint = false) => {
      if (!proc || debugBusy) return;
      const parsedParams = parseProcParams();
      if (parsedParams.error) {
        setProcParamError(parsedParams.error);
        return;
      }
      setProcParamError(null);
      setDebugBusy(true);
      setProcTab('DEBUG');
      trackTelemetryEvent('feature_used', { feature: 'psql_debugger' });
      try {
        const procDraft = { ...proc, body: procBody };
        const session = await createPsqlDebugSessionAsync(
          db,
          procDraft,
          parsedParams.values,
          debugBreakpoints,
          {
            runQuery: db.connected ? (sql) => onRunSql(sql) : undefined,
          }
        );
        if (runToFirstBreakpoint && session.steps.length > 1) {
          let idx = 1;
          while (idx < session.steps.length - 1) {
            if (debugBreakpoints.includes(session.steps[idx].lineNumber)) break;
            idx++;
          }
          session.currentStepIndex = Math.min(idx, session.steps.length - 1);
          session.finished = session.currentStepIndex >= session.steps.length - 1;
        }
        setDebugSession(session);
      } finally {
        setDebugBusy(false);
      }
    },
    [db, debugBreakpoints, debugBusy, onRunSql, parseProcParams, proc, procBody]
  );

  const handleStepOver = useCallback(() => {
    if (debugBusy) return;
    if (!debugSession) {
      void startDebugSession(false);
      return;
    }
    if (debugSession.finished) return;
    const nextIdx = Math.min(debugSession.steps.length - 1, debugSession.currentStepIndex + 1);
    setDebugSession({
      ...debugSession,
      currentStepIndex: nextIdx,
      finished: nextIdx >= debugSession.steps.length - 1,
    });
  }, [debugBusy, debugSession, startDebugSession]);

  const handleStepBack = useCallback(() => {
    if (debugBusy || !debugSession || debugSession.currentStepIndex <= 0) return;
    const prevIdx = Math.max(0, debugSession.currentStepIndex - 1);
    setDebugSession({
      ...debugSession,
      currentStepIndex: prevIdx,
      finished: false,
    });
  }, [debugBusy, debugSession]);

  const handleRunToBreakpoint = useCallback(() => {
    if (debugBusy) return;
    if (!debugSession) {
      void startDebugSession(true);
      return;
    }
    if (debugSession.finished) return;
    let idx = debugSession.currentStepIndex + 1;
    while (idx < debugSession.steps.length - 1) {
      if (debugBreakpoints.includes(debugSession.steps[idx].lineNumber)) break;
      idx++;
    }
    const targetIdx = Math.min(idx, debugSession.steps.length - 1);
    setDebugSession({
      ...debugSession,
      currentStepIndex: targetIdx,
      finished: targetIdx >= debugSession.steps.length - 1,
    });
  }, [debugBreakpoints, debugBusy, debugSession, startDebugSession]);

  // Global keyboard shortcuts when PSQL Debugger tab is active (F8, Shift+F8, F9, Ctrl+F2)
  useEffect(() => {
    if (category !== 'PROCEDURE' || !proc || procTab !== 'DEBUG') return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F8') {
        e.preventDefault();
        e.stopPropagation();
        if (e.shiftKey) {
          handleStepBack();
        } else {
          handleStepOver();
        }
      } else if (e.key === 'F9') {
        e.preventDefault();
        e.stopPropagation();
        handleRunToBreakpoint();
      } else if (e.key === 'F2' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        e.stopPropagation();
        setDebugSession(null);
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [category, proc, procTab, handleStepOver, handleStepBack, handleRunToBreakpoint]);

  const debugHoverVariables = useMemo<Record<string, DebugVariableMeta> | undefined>(() => {
    if (category !== 'PROCEDURE' || !proc) return undefined;
    const paramByUpper = new Map(proc.params.map((p) => [p.name.toUpperCase(), p]));
    const declaredTypes = extractDeclaredVarTypes(procBody);
    const frame = debugSession ? debugSession.steps[debugSession.currentStepIndex] : null;
    const result: Record<string, DebugVariableMeta> = {};

    if (frame) {
      for (const [k, v] of Object.entries(frame.variables)) {
        const up = k.toUpperCase();
        const param = paramByUpper.get(up);
        const displayName = param?.name ?? k;
        const resolvedType = resolveDomainDataType(param?.dataType ?? declaredTypes[up], db);
        result[displayName] = {
          value: v,
          kind: param ? param.direction : 'VAR',
          dataType: resolvedType || param?.dataType || declaredTypes[up],
          changed: Boolean(frame.changedVars?.includes(k)),
        };
      }
      return result;
    }

    // Before session starts, allow previewing configured IN parameter values on hover
    const inParamsList = proc.params.filter((p) => p.direction === 'IN');
    if (inParamsList.length === 0) return undefined;
    const previewParsed = parseProcParams().values;
    for (const p of inParamsList) {
      const resolvedType = resolveDomainDataType(p.dataType, db);
      result[p.name] = {
        value: p.name in previewParsed ? previewParsed[p.name] : null,
        kind: 'IN',
        dataType: resolvedType || p.dataType,
        preExecution: true,
      };
    }
    return result;
  }, [category, db, proc, procBody, debugSession, parseProcParams]);

  // RENDER PROCEDURE (IBExpert-style clean full-screen SQL editor)
  if (category === 'PROCEDURE' && proc) {
    const inParams = proc.params.filter((p) => p.direction === 'IN');
    const outParams = proc.params.filter((p) => p.direction === 'OUT');
    const activeFrame = debugSession ? debugSession.steps[debugSession.currentStepIndex] : null;
    const errLoc = compileError ? parseFirebirdErrorLocation(compileError) : {};

    const handleCompileProc = async () => {
      if (compiling) return;
      setCompiling(true);
      setCompileError(null);
      try {
        const trimmed = procSource.trim().replace(/\^\s*$/, '').trim();
        const ddlToRun = /^\s*(?:CREATE(?:\s+OR\s+ALTER)?|ALTER|RECREATE)\s+PROCEDURE\b/i.test(trimmed)
          ? trimmed
          : generateProcedureDDL({ ...proc, body: trimmed }, true).replace(/\^\s*$/, '').trim();
        const result = await onRunSql(ddlToRun);
        if (!result.success) {
          setCompileError(result.error || 'Falha ao compilar procedure no Firebird.');
          return;
        }
        const nextBody = extractBodyFromDdlSource(ddlToRun, procBody);
        onUpdateDb((prev) => {
          const next: FirebirdDatabase = JSON.parse(JSON.stringify(prev));
          const target = next.procedures.find((p) => p.name === proc.name);
          if (target) target.body = nextBody;
          return next;
        }, `CREATE OR ALTER PROCEDURE ${proc.name}`);
        onDraftChange?.(procSource, false);
        flashSaved(`Compilada às ${new Date().toLocaleTimeString('pt-BR')}`);
      } finally {
        setCompiling(false);
      }
    };

    const handleRunProc = async () => {
      const parsed = parseProcParams();
      if (parsed.error) {
        setProcParamError(parsed.error);
        return;
      }
      setProcParamError(null);
      const args = inParams
        .map((param) => {
          if (!(param.name in parsed.values) && param.defaultValue) {
            const rawDef = param.defaultValue.trim().replace(/^(?:DEFAULT\s+|=\s*)/i, '').trim();
            if (rawDef) return rawDef;
          }
          return toFirebirdSqlLiteral(
            parsed.values[param.name] ?? null,
            resolveDomainDataType(param.dataType, db)
          );
        })
        .join(', ');
      const call = outParams.length > 0
        ? `SELECT * FROM ${proc.name}(${args})`
        : `EXECUTE PROCEDURE ${proc.name}(${args})`;
      setProcResult(await onRunSql(call));
    };

    const handleStartDebug = () => {
      void startDebugSession(false);
    };

    return (
      <div
        className="flex flex-col h-full min-h-0 bg-white dark:bg-slate-950"
        onKeyDown={(e) => {
          if (procTab === 'SOURCE' && ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's')) {
            e.preventDefault();
            void handleCompileProc();
          }
        }}
      >
        {/* Single compact IBExpert-style toolbar & mode bar */}
        <div className="px-2.5 h-9 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0 overflow-hidden">
          <div className="flex items-center gap-1.5 flex-1 min-w-0 overflow-x-auto">
            <span className="font-mono font-bold text-xs text-slate-900 dark:text-slate-100 truncate max-w-[160px] shrink-0" title={proc.name}>
              {proc.name}
            </span>
            <span className="text-[10.5px] font-mono text-slate-400 hidden 2xl:inline shrink-0">
              {inParams.length} IN / {outParams.length} OUT
            </span>
            {isProcDirty && (
              <span
                data-testid="object-dirty-indicator"
                className="text-[10px] font-medium text-amber-700 dark:text-amber-400 shrink-0 whitespace-nowrap"
              >
                ● Alterado
              </span>
            )}
            <div
              role="tablist"
              aria-label="Modos da procedure"
              className="flex items-center gap-0.5 ml-1 pl-2 border-l border-slate-200 dark:border-slate-800 shrink-0"
            >
              {(
                [
                  { id: 'SOURCE', label: 'Código' },
                  { id: 'EXEC', label: 'Executar' },
                  { id: 'DEBUG', label: 'Depurar' },
                  { id: 'DEPS', label: 'Dependências' },
                  { id: 'DDL', label: 'DDL' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={procTab === t.id}
                  onClick={() => setProcTab(t.id)}
                  className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    procTab === t.id
                      ? 'bg-blue-100/90 dark:bg-blue-950/80 text-blue-800 dark:text-blue-300'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0 pl-1.5 border-l border-slate-200/70 dark:border-slate-800/70">
            {savedNotice && (
              <span className="text-[11px] text-emerald-700 dark:text-emerald-400 font-medium flex items-center gap-1 whitespace-nowrap">
                <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                {savedNotice}
              </span>
            )}
            {onAskAiAboutCode && (
              <button
                type="button"
                onClick={() =>
                  onAskAiAboutCode(
                    `Analise a stored procedure ${proc.name} atualmente aberta no editor, identifique possíveis bugs ou gargalos de performance e sugira melhorias.`
                  )
                }
                title="Analisar esta procedure com o Assistente IA"
                className="px-2 py-1 text-[11px] font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/50 border border-blue-200/80 dark:border-blue-800/80 rounded flex items-center gap-1 whitespace-nowrap"
              >
                <Sparkles className="w-3 h-3" aria-hidden="true" />
                <span className="hidden 2xl:inline">Analisar IA</span>
                <span className="2xl:hidden">IA</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleStartDebug}
              title="Iniciar depurador PSQL passo a passo"
              className="px-2 py-1 text-[11px] font-medium text-amber-900 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 hover:bg-amber-100 rounded flex items-center gap-1 whitespace-nowrap"
            >
              <Bug className="w-3 h-3" aria-hidden="true" /> Depurar
            </button>
            <button
              type="button"
              disabled={compiling}
              onClick={() => void handleCompileProc()}
              title="Compilar / Salvar alterações no Firebird (Ctrl+S ou F9)"
              data-testid="object-compile-btn"
              className="px-2.5 py-1 text-[11px] font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded flex items-center gap-1 whitespace-nowrap"
            >
              {compiling ? (
                <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
              ) : (
                <Save className="w-3 h-3" aria-hidden="true" />
              )}
              Compilar (F9)
            </button>
          </div>
        </div>

        {/* Full-area main workspace */}
        <div
          className={`flex-1 min-h-0 flex flex-col ${
            procTab === 'SOURCE' || procTab === 'DDL' ? 'overflow-hidden' : 'overflow-auto p-4'
          }`}
        >
          {procTab === 'SOURCE' && (
            <div className="flex-1 min-h-0 flex flex-col">
              <div className="flex-1 min-h-0">
                <SqlCodeEditor
                  value={procSource}
                  onChange={handleProcSourceChange}
                  onExecuteShortcut={() => void handleCompileProc()}
                  database={db}
                  documentKey={`proc:${db.id}:${proc.name}`}
                  onNavigateToDefinition={onNavigateToDefinition}
                  minHeight="100%"
                  autocompleteVariables={[
                    ...proc.params.map((p) => ({
                      name: p.name,
                      dataType: p.dataType,
                      kind: p.direction,
                    })),
                    ...Object.entries(extractDeclaredVarTypes(procBody)).map(([name, dataType]) => ({
                      name,
                      dataType,
                      kind: 'VAR',
                    })),
                  ]}
                  ariaLabel={`Código SQL completo da procedure ${proc.name}`}
                />
              </div>

              {compileError && (
                <div
                  role="alert"
                  data-testid="object-compile-error"
                  className="shrink-0 max-h-36 overflow-auto px-3 py-2 bg-red-50 dark:bg-red-950/60 border-t border-red-300 dark:border-red-800 text-xs text-red-900 dark:text-red-200 flex items-start justify-between gap-3"
                >
                  <div className="flex items-start gap-2 min-w-0">
                    <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" aria-hidden="true" />
                    <div className="min-w-0 space-y-0.5">
                      <div className="font-semibold flex items-center gap-2">
                        <span>Erro de compilação em {proc.name}</span>
                        {errLoc.line !== undefined && (
                          <span className="font-mono text-[10.5px] text-red-700 dark:text-red-300">
                            Linha {errLoc.line}
                            {errLoc.column !== undefined ? `, Coluna ${errLoc.column}` : ''}
                          </span>
                        )}
                      </div>
                      <pre className="font-mono text-[11px] whitespace-pre-wrap break-words text-red-800 dark:text-red-200">
                        {compileError}
                      </pre>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCompileError(null)}
                    aria-label="Fechar erro de compilação"
                    className="p-0.5 text-red-500 hover:text-red-800 dark:hover:text-red-200 shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          )}

          {procTab === 'EXEC' && (
            <div className="space-y-4 text-xs">
              <div className="p-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md space-y-3">
                <div className="font-semibold text-slate-800 dark:text-slate-200">
                  Parâmetros de Execução
                </div>
                {inParams.length === 0 ? (
                  <p className="text-slate-500">Esta procedure não exige parâmetros de entrada.</p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    {inParams.map((p) => {
                      const resolvedType = resolveDomainDataType(p.dataType, db);
                      const isNullChecked = Boolean(procParamNulls[p.name]);
                      return (
                        <div key={p.name}>
                          <div className="flex items-center justify-between gap-2 mb-1">
                            <label className="font-mono text-[11px] text-slate-600 dark:text-slate-400 truncate">
                              {p.name} ({p.dataType})
                            </label>
                            <label className="inline-flex items-center gap-1 text-[10px] text-slate-500 cursor-pointer shrink-0">
                              <input
                                type="checkbox"
                                checked={isNullChecked}
                                onChange={(e) => {
                                  setProcParamError(null);
                                  setProcParamNulls((prev) => ({ ...prev, [p.name]: e.target.checked }));
                                }}
                              />
                              NULL
                            </label>
                          </div>
                          <input
                            disabled={isNullChecked}
                            value={isNullChecked ? '' : (procParamInputs[p.name] ?? '')}
                            onChange={(e) => {
                              setProcParamError(null);
                              setProcParamInputs((prev) => ({ ...prev, [p.name]: e.target.value }));
                            }}
                            placeholder={isNullChecked ? 'NULL' : getParamPlaceholder(resolvedType, p.defaultValue)}
                            className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded font-mono disabled:opacity-50"
                          />
                        </div>
                      );
                    })}
                  </div>
                )}
                {procParamError && (
                  <div role="alert" className="px-2.5 py-1.5 rounded bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-900">
                    {procParamError}
                  </div>
                )}
                <button
                  type="button"
                  onClick={handleRunProc}
                  className="px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded inline-flex items-center gap-1.5"
                >
                  <Play className="w-3.5 h-3.5 fill-current" /> Executar {proc.name}
                </button>
              </div>

              {procResult && (
                <div className="border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden">
                  {!procResult.success ? (
                    <div role="alert" className="p-3 bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-200 font-mono">
                      {procResult.error}
                    </div>
                  ) : (
                    <>
                      <div className="px-3 py-2 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200 border-b border-emerald-200 dark:border-emerald-900">
                        {procResult.message} ({procResult.durationMs} ms)
                      </div>
                      <table className="w-full text-left border-collapse">
                        <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 font-mono">
                          <tr>
                            {procResult.columns.map((c) => (
                              <th key={c.name} className="px-3 py-2 font-semibold">{c.name}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
                          {procResult.rows.map((r, i) => (
                            <tr key={i}>
                              {procResult.columns.map((c) => {
                                const outMatch = outParams.find((op) => op.name.toUpperCase() === c.name.toUpperCase());
                                const cellType = resolveDomainDataType(outMatch?.dataType || c.dataType, db);
                                const cellVal = r[c.name];
                                const formattedCell = formatDebugVariableDisplay(cellVal ?? null, cellType);
                                return (
                                  <td key={c.name} className="px-3 py-2">
                                    {formattedCell === null ? (
                                      <span className="italic text-slate-400">NULL</span>
                                    ) : (
                                      formattedCell
                                    )}
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </>
                  )}
                </div>
              )}
            </div>
          )}

          {procTab === 'DEBUG' && (
            <div className="h-full flex flex-col gap-3">
              {/* Debugger Controls */}
              <div className="p-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <button
                    type="button"
                    disabled={debugBusy}
                    onClick={handleStartDebug}
                    className="px-2.5 py-1.5 font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded flex items-center gap-1"
                  >
                    {debugBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Play className="w-3.5 h-3.5" />
                    )}
                    {debugBusy ? 'Analisando...' : debugSession ? 'Reexecutar' : 'Iniciar Sessão'}
                  </button>
                  <button
                    type="button"
                    onClick={handleStepBack}
                    disabled={debugBusy || !debugSession || debugSession.currentStepIndex <= 0}
                    title="Voltar 1 passo (Shift+F8)"
                    className="px-2.5 py-1.5 font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 rounded hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 flex items-center gap-1"
                  >
                    <StepBack className="w-3.5 h-3.5" /> Voltar (Shift+F8)
                  </button>
                  <button
                    type="button"
                    onClick={handleStepOver}
                    disabled={debugBusy || Boolean(debugSession?.finished)}
                    title="Avançar 1 passo (F8)"
                    className="px-2.5 py-1.5 font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 rounded hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 flex items-center gap-1"
                  >
                    <StepForward className="w-3.5 h-3.5" /> Step Over (F8)
                  </button>
                  <button
                    type="button"
                    onClick={handleRunToBreakpoint}
                    disabled={debugBusy || Boolean(debugSession?.finished)}
                    title="Continuar até próximo breakpoint ou fim (F9)"
                    className="px-2.5 py-1.5 font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 rounded hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 flex items-center gap-1"
                  >
                    <FastForward className="w-3.5 h-3.5" /> Continuar (F9)
                  </button>
                  <button
                    type="button"
                    onClick={() => setDebugSession(null)}
                    disabled={debugBusy || !debugSession}
                    title="Limpar sessão (Ctrl+F2)"
                    className="px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 rounded hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 flex items-center gap-1"
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> Parar (Ctrl+F2)
                  </button>
                </div>
                <div className="flex items-center gap-2 text-slate-500 font-mono">
                  {debugSession?.usedRealDatabase && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] rounded-full bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                      <Database className="w-3 h-3" /> SELECT ao vivo
                    </span>
                  )}
                  <span>
                    {debugSession
                      ? `Passo ${debugSession.currentStepIndex + 1}/${debugSession.steps.length} · Linha ${activeFrame?.lineNumber ?? '-'}${debugSession.finished ? ' (Fim)' : ''} · Ctrl+F busca · Passe o mouse sobre variáveis`
                      : 'Clique na linha para breakpoint · F8/F9 inicia direto · Ctrl+F busca · Hover inspeciona variáveis'}
                  </span>
                </div>
              </div>

              {/* Inline Input Parameters Bar (when procedure has IN params) */}
              {inParams.length > 0 && (
                <div className="px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md flex flex-wrap items-center gap-3 text-xs">
                  <span className="font-semibold text-slate-600 dark:text-slate-400 shrink-0">
                    Parâmetros IN:
                  </span>
                  {inParams.map((p) => {
                    const resolvedType = resolveDomainDataType(p.dataType, db);
                    const isNullChecked = Boolean(procParamNulls[p.name]);
                    return (
                      <div key={p.name} className="flex items-center gap-1.5">
                        <span className="font-mono text-blue-700 dark:text-blue-400" title={p.dataType}>
                          {p.name}
                        </span>
                        <input
                          disabled={isNullChecked}
                          value={isNullChecked ? '' : (procParamInputs[p.name] ?? '')}
                          onChange={(e) => {
                            setProcParamError(null);
                            setProcParamInputs((prev) => ({ ...prev, [p.name]: e.target.value }));
                          }}
                          placeholder={isNullChecked ? 'NULL' : getParamPlaceholder(resolvedType, p.defaultValue)}
                          className="w-32 px-2 py-0.5 font-mono text-xs border border-slate-200 dark:border-slate-700 rounded bg-slate-50 dark:bg-slate-900 disabled:opacity-50"
                        />
                        <label className="inline-flex items-center gap-0.5 text-[10px] text-slate-500 cursor-pointer" title="Enviar NULL">
                          <input
                            type="checkbox"
                            checked={isNullChecked}
                            onChange={(e) => {
                              setProcParamError(null);
                              setProcParamNulls((prev) => ({ ...prev, [p.name]: e.target.checked }));
                            }}
                          />
                          NULL
                        </label>
                      </div>
                    );
                  })}
                  {procParamError && (
                    <span role="alert" className="text-red-600 dark:text-red-400 font-medium">
                      {procParamError}
                    </span>
                  )}
                </div>
              )}

              <div className="flex-1 min-h-[320px] grid grid-cols-1 lg:grid-cols-3 gap-3">
                <div className="lg:col-span-2 min-h-0 flex flex-col">
                  <SqlCodeEditor
                    value={procBody}
                    readOnly
                    activeLine={activeFrame?.lineNumber}
                    breakpoints={debugBreakpoints}
                    onToggleBreakpoint={(ln) =>
                      setDebugBreakpoints((prev) =>
                        prev.includes(ln) ? prev.filter((x) => x !== ln) : [...prev, ln]
                      )
                    }
                    debugVariables={debugHoverVariables}
                    ariaLabel={`Código PSQL no depurador para ${proc.name}`}
                  />
                </div>

                {/* Watch Variables, SUSPEND Output & Execution Trace */}
                <div className="border border-slate-200 dark:border-slate-800 rounded-md flex flex-col overflow-hidden text-xs bg-white dark:bg-slate-950">
                  <div className="flex items-center bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => setDebugInspectorTab('WATCH')}
                      className={`flex-1 px-2.5 py-2 font-semibold flex items-center justify-center gap-1 border-b-2 transition-colors ${
                        debugInspectorTab === 'WATCH'
                          ? 'border-blue-600 text-blue-700 dark:text-blue-400 bg-white dark:bg-slate-950'
                          : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                      }`}
                    >
                      <Variable className="w-3.5 h-3.5" />
                      Variáveis
                    </button>
                    <button
                      type="button"
                      onClick={() => setDebugInspectorTab('OUTPUT')}
                      className={`flex-1 px-2.5 py-2 font-semibold flex items-center justify-center gap-1 border-b-2 transition-colors ${
                        debugInspectorTab === 'OUTPUT'
                          ? 'border-blue-600 text-blue-700 dark:text-blue-400 bg-white dark:bg-slate-950'
                          : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                      }`}
                    >
                      <Table2 className="w-3.5 h-3.5" />
                      Saída ({activeFrame?.outputRows.length ?? 0})
                    </button>
                    <button
                      type="button"
                      onClick={() => setDebugInspectorTab('TRACE')}
                      className={`flex-1 px-2.5 py-2 font-semibold flex items-center justify-center gap-1 border-b-2 transition-colors ${
                        debugInspectorTab === 'TRACE'
                          ? 'border-blue-600 text-blue-700 dark:text-blue-400 bg-white dark:bg-slate-950'
                          : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                      }`}
                    >
                      <ListTree className="w-3.5 h-3.5" />
                      Trace ({debugSession?.steps.length ?? 0})
                    </button>
                  </div>

                  {/* Tab 1: Watch Variables */}
                  {debugInspectorTab === 'WATCH' && (
                    <div className="flex-1 overflow-auto divide-y divide-slate-100 dark:divide-slate-800 font-mono">
                      {activeFrame ? (
                        Object.entries(activeFrame.variables).length === 0 ? (
                          <div className="p-3 text-slate-400 font-sans">Nenhuma variável declarada.</div>
                        ) : (
                          Object.entries(activeFrame.variables).map(([k, v]) => {
                            const changed = Boolean(activeFrame.changedVars?.includes(k));
                            const varMeta =
                              debugHoverVariables?.[k] ??
                              Object.entries(debugHoverVariables || {}).find(
                                ([key]) => key.toUpperCase() === k.toUpperCase()
                              )?.[1];
                            const varType = resolveDomainDataType(varMeta?.dataType, db);
                            const displayVal = formatDebugVariableDisplay(v ?? null, varType);
                            return (
                              <div
                                key={k}
                                className={`px-3 py-1.5 flex items-center justify-between gap-2 transition-colors ${
                                  changed ? 'bg-amber-50 dark:bg-amber-950/40' : ''
                                }`}
                              >
                                <span className="flex items-center gap-1.5 min-w-0">
                                  <span
                                    title={varMeta?.dataType ? `${k}: ${varMeta.dataType}` : k}
                                    className="text-blue-800 dark:text-blue-300 font-medium truncate"
                                  >
                                    {k}
                                  </span>
                                  {varMeta?.dataType && (
                                    <span className="hidden xl:inline text-[10px] text-slate-400 dark:text-slate-500 truncate max-w-[92px]">
                                      {varMeta.dataType}
                                    </span>
                                  )}
                                  {changed && (
                                    <span className="px-1 py-0.2 text-[9px] font-sans font-semibold rounded bg-amber-200/80 dark:bg-amber-800/70 text-amber-900 dark:text-amber-200 shrink-0">
                                      alterada
                                    </span>
                                  )}
                                </span>
                                <span
                                  title={displayVal === null ? 'NULL' : displayVal}
                                  className="text-slate-800 dark:text-slate-200 truncate max-w-[160px] shrink-0"
                                >
                                  {displayVal === null ? <i className="text-slate-400">NULL</i> : displayVal}
                                </span>
                              </div>
                            );
                          })
                        )
                      ) : (
                        <div className="p-3 text-slate-400 font-sans">
                          Pressione <kbd className="font-mono font-semibold">F8</kbd>,{' '}
                          <kbd className="font-mono font-semibold">F9</kbd> ou clique em{' '}
                          <b>Iniciar Sessão</b> para inspecionar variáveis passo a passo.
                        </div>
                      )}
                    </div>
                  )}

                  {/* Tab 2: Output Rows (SUSPEND) */}
                  {debugInspectorTab === 'OUTPUT' && (
                    <div className="flex-1 overflow-auto">
                      {!activeFrame || activeFrame.outputRows.length === 0 ? (
                        <div className="p-3 text-slate-400">
                          Nenhuma linha emitida por <code className="font-mono">SUSPEND</code> até este passo.
                        </div>
                      ) : (
                        <table className="w-full text-left border-collapse font-mono text-[11px]">
                          <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
                            <tr>
                              <th className="px-2 py-1 text-slate-400">#</th>
                              {Object.keys(activeFrame.outputRows[0]).map((col) => (
                                <th key={col} className="px-2 py-1 text-slate-700 dark:text-slate-300">
                                  {col}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {activeFrame.outputRows.map((row, rIdx) => (
                              <tr key={rIdx}>
                                <td className="px-2 py-1 text-slate-400">{rIdx + 1}</td>
                                {Object.entries(row).map(([colName, val], cIdx) => {
                                  const outParam = outParams.find((op) => op.name.toUpperCase() === colName.toUpperCase());
                                  const colType = resolveDomainDataType(outParam?.dataType, db);
                                  const formatted = formatDebugVariableDisplay(val ?? null, colType);
                                  return (
                                    <td key={cIdx} className="px-2 py-1 truncate max-w-[140px]">
                                      {formatted === null ? <i className="text-slate-400">NULL</i> : formatted}
                                    </td>
                                  );
                                })}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
                  )}

                  {/* Tab 3: Clickable Step Trace */}
                  {debugInspectorTab === 'TRACE' && (
                    <div className="flex-1 overflow-auto divide-y divide-slate-100 dark:divide-slate-800 font-mono text-[11px]">
                      {debugSession ? (
                        debugSession.steps.map((st, idx) => {
                          const isCurrent = idx === debugSession.currentStepIndex;
                          return (
                            <button
                              key={idx}
                              type="button"
                              onClick={() =>
                                setDebugSession({
                                  ...debugSession,
                                  currentStepIndex: idx,
                                  finished: idx >= debugSession.steps.length - 1,
                                })
                              }
                              className={`w-full px-2.5 py-1.5 text-left flex items-center gap-2 transition-colors ${
                                isCurrent
                                  ? 'bg-amber-100 dark:bg-amber-900/50 text-amber-950 dark:text-amber-100 font-semibold'
                                  : 'hover:bg-slate-50 dark:hover:bg-slate-900 text-slate-700 dark:text-slate-300'
                              }`}
                            >
                              <span className="text-slate-400 shrink-0">L{st.lineNumber}</span>
                              <span className="truncate">{st.statement}</span>
                            </button>
                          );
                        })
                      ) : (
                        <div className="p-3 text-slate-400 font-sans">Nenhuma sessão ativa.</div>
                      )}
                    </div>
                  )}

                  {activeFrame && (
                    <div className="p-2.5 bg-slate-50 dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 space-y-1">
                      <div className="font-semibold text-slate-700 dark:text-slate-300">
                        Linha {activeFrame.lineNumber} · Log do Passo
                      </div>
                      <div className="text-slate-600 dark:text-slate-400">{activeFrame.log}</div>
                      {debugSession?.error && (
                        <div className="text-red-600 dark:text-red-400 font-mono break-words">
                          {debugSession.error}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {procTab === 'DEPS' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="border border-slate-200 dark:border-slate-800 rounded p-3 space-y-1.5">
                <div className="font-semibold">Depende de ({objDeps?.dependsOn.length ?? 0})</div>
                {!objDeps || objDeps.dependsOn.length === 0 ? (
                  <div className="text-slate-400">Nenhuma dependência registrada em RDB$DEPENDENCIES.</div>
                ) : (
                  objDeps.dependsOn.map((d, i) => (
                    <div key={i} className="font-mono flex justify-between">
                      <span>{d.objectName}</span>
                      <span className="text-slate-500">{d.objectType}</span>
                    </div>
                  ))
                )}
              </div>
              <div className="border border-slate-200 dark:border-slate-800 rounded p-3 space-y-1.5">
                <div className="font-semibold">Usada por ({objDeps?.usedBy.length ?? 0})</div>
                {!objDeps || objDeps.usedBy.length === 0 ? (
                  <div className="text-slate-400">Nenhum objeto dependente em RDB$DEPENDENCIES.</div>
                ) : (
                  objDeps.usedBy.map((d, i) => (
                    <div key={i} className="font-mono flex justify-between">
                      <span>{d.objectName}</span>
                      <span className="text-slate-500">{d.objectType}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {procTab === 'DDL' && (
            <div className="h-full min-h-[300px]">
              <SqlCodeEditor value={generateProcedureDDL({ ...proc, body: procBody })} readOnly />
            </div>
          )}
        </div>
      </div>
    );
  }

  // RENDER VIEW (IBExpert-style clean full-screen SQL editor)
  if (category === 'VIEW' && view) {
    const errLoc = compileError ? parseFirebirdErrorLocation(compileError) : {};
    const handleCompileView = async () => {
      if (compiling) return;
      setCompiling(true);
      setCompileError(null);
      try {
        const trimmed = viewSource.trim();
        const ddlToRun = /^\s*(?:CREATE(?:\s+OR\s+ALTER)?|ALTER|RECREATE)\s+VIEW\b/i.test(trimmed)
          ? trimmed
          : generateViewDDL({ ...view, sql: trimmed });
        const result = await onRunSql(ddlToRun);
        if (!result.success) {
          setCompileError(result.error || 'Falha ao compilar View no Firebird.');
          return;
        }
        const nextSql = extractViewSelectFromDdl(ddlToRun, viewSql);
        onUpdateDb((prev) => {
          const next: FirebirdDatabase = JSON.parse(JSON.stringify(prev));
          const v = next.views.find((x) => x.name === view.name);
          if (v) v.sql = nextSql;
          return next;
        }, `CREATE OR ALTER VIEW ${view.name}`);
        onDraftChange?.(viewSource, false);
        flashSaved(`Compilada às ${new Date().toLocaleTimeString('pt-BR')}`);
      } finally {
        setCompiling(false);
      }
    };

    return (
      <div
        className="flex flex-col h-full min-h-0 bg-white dark:bg-slate-950"
        onKeyDown={(e) => {
          if (viewTab === 'SOURCE' && ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's')) {
            e.preventDefault();
            void handleCompileView();
          }
        }}
      >
        <div className="px-2.5 h-9 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0 overflow-hidden">
          <div className="flex items-center gap-1.5 flex-1 min-w-0 overflow-x-auto">
            <span className="font-mono font-bold text-xs text-slate-900 dark:text-slate-100 truncate max-w-[160px] shrink-0">
              {view.name}
            </span>
            <span className="text-[10.5px] font-mono text-slate-400 hidden 2xl:inline shrink-0">VIEW</span>
            {isViewDirty && (
              <span data-testid="object-dirty-indicator" className="text-[10px] font-medium text-amber-700 dark:text-amber-400 shrink-0 whitespace-nowrap">
                ● Alterado
              </span>
            )}
            <div role="tablist" className="flex items-center gap-0.5 ml-1 pl-2 border-l border-slate-200 dark:border-slate-800 shrink-0">
              {(['SOURCE', 'DATA', 'DEPS', 'DDL'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  role="tab"
                  aria-selected={viewTab === t}
                  onClick={() => setViewTab(t)}
                  className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    viewTab === t
                      ? 'bg-blue-100/90 dark:bg-blue-950/80 text-blue-800 dark:text-blue-300'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800/70'
                  }`}
                >
                  {t === 'SOURCE' ? 'Código' : t === 'DATA' ? 'Dados' : t === 'DEPS' ? 'Dependências' : 'DDL'}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0 pl-1.5 border-l border-slate-200/70 dark:border-slate-800/70">
            {savedNotice && (
              <span className="text-[11px] text-emerald-700 dark:text-emerald-400 font-medium flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                {savedNotice}
              </span>
            )}
            <button
              type="button"
              onClick={() => onOpenInSql(`SELECT * FROM ${quoteSqlIdentifier(view.name)};`)}
              className="px-2 py-1 text-[11px] border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded flex items-center gap-1 whitespace-nowrap"
            >
              <Terminal className="w-3 h-3" aria-hidden="true" /> SQL
            </button>
            <button
              type="button"
              disabled={compiling}
              onClick={() => void handleCompileView()}
              data-testid="object-compile-btn"
              className="px-2.5 py-1 text-[11px] font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded flex items-center gap-1 whitespace-nowrap"
            >
              {compiling ? <Loader2 className="w-3 h-3 animate-spin" /> : <Save className="w-3 h-3" />}
              Compilar (F9)
            </button>
          </div>
        </div>

        <div
          className={`flex-1 min-h-0 flex flex-col ${
            viewTab === 'SOURCE' || viewTab === 'DDL' ? 'overflow-hidden' : 'overflow-auto p-4'
          }`}
        >
          {viewTab === 'SOURCE' && (
            <div className="flex-1 min-h-0 flex flex-col">
              <div className="flex-1 min-h-0">
                <SqlCodeEditor
                  value={viewSource}
                  onChange={handleViewSourceChange}
                  onExecuteShortcut={() => void handleCompileView()}
                  database={db}
                  documentKey={`view:${db.id}:${view.name}`}
                  onNavigateToDefinition={onNavigateToDefinition}
                  minHeight="100%"
                  ariaLabel={`Código SQL completo da view ${view.name}`}
                />
              </div>
              {compileError && (
                <div
                  role="alert"
                  data-testid="object-compile-error"
                  className="shrink-0 max-h-36 overflow-auto px-3 py-2 bg-red-50 dark:bg-red-950/60 border-t border-red-300 dark:border-red-800 text-xs text-red-900 dark:text-red-200 flex items-start justify-between gap-3"
                >
                  <div className="flex items-start gap-2 min-w-0">
                    <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                    <div className="min-w-0 space-y-0.5">
                      <div className="font-semibold">
                        Erro de compilação em {view.name}
                        {errLoc.line !== undefined ? ` (Linha ${errLoc.line})` : ''}
                      </div>
                      <pre className="font-mono text-[11px] whitespace-pre-wrap break-words">{compileError}</pre>
                    </div>
                  </div>
                  <button type="button" onClick={() => setCompileError(null)} aria-label="Fechar erro" className="p-0.5 text-red-500">
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          )}
          {viewTab === 'DATA' && viewData && (
            <div
              tabIndex={0}
              onKeyDown={(e) => handleSimpleGridScrollKeyDown(e, e.currentTarget)}
              className="border border-slate-200 dark:border-slate-800 rounded-md overflow-auto focus:outline-none focus-visible:ring-1 focus-visible:ring-blue-500/50"
            >
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 font-mono">
                  <tr>
                    {viewData.columns.map((c) => (
                      <th key={c.name} className="px-3 py-2 font-semibold">{c.name}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {viewData.rows.map((r, i) => (
                    <tr key={i}>
                      {viewData.columns.map((c) => (
                        <td key={c.name} className="px-3 py-1.5 font-mono">
                          {r[c.name] === null ? <i className="text-slate-400">NULL</i> : String(r[c.name])}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {viewTab === 'DEPS' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="border border-slate-200 dark:border-slate-800 rounded p-3 space-y-1.5">
                <div className="font-semibold">Depende de ({objDeps?.dependsOn.length ?? 0})</div>
                {!objDeps || objDeps.dependsOn.length === 0 ? (
                  <div className="text-slate-400">Nenhuma dependência registrada em RDB$DEPENDENCIES.</div>
                ) : (
                  objDeps.dependsOn.map((d, i) => (
                    <div key={i} className="font-mono flex justify-between">
                      <span>{d.objectName}</span>
                      <span className="text-slate-500">{d.objectType}</span>
                    </div>
                  ))
                )}
              </div>
              <div className="border border-slate-200 dark:border-slate-800 rounded p-3 space-y-1.5">
                <div className="font-semibold">Usada por ({objDeps?.usedBy.length ?? 0})</div>
                {!objDeps || objDeps.usedBy.length === 0 ? (
                  <div className="text-slate-400">Nenhum objeto dependente em RDB$DEPENDENCIES.</div>
                ) : (
                  objDeps.usedBy.map((d, i) => (
                    <div key={i} className="font-mono flex justify-between">
                      <span>{d.objectName}</span>
                      <span className="text-slate-500">{d.objectType}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
          {viewTab === 'DDL' && (
            <div className="flex-1 min-h-0">
              <SqlCodeEditor value={generateViewDDL({ ...view, sql: viewSql })} readOnly minHeight="100%" />
            </div>
          )}
        </div>
      </div>
    );
  }

  // RENDER TRIGGER (IBExpert-style clean full-screen SQL editor)
  if (category === 'TRIGGER' && trigger) {
    const errLoc = compileError ? parseFirebirdErrorLocation(compileError) : {};
    const handleCompileTrigger = async () => {
      if (compiling) return;
      setCompiling(true);
      setCompileError(null);
      try {
        const trimmed = trgSource.trim().replace(/\^\s*$/, '').trim();
        const ddlToRun = /^\s*(?:CREATE(?:\s+OR\s+ALTER)?|ALTER|RECREATE)\s+TRIGGER\b/i.test(trimmed)
          ? trimmed
          : generateTriggerDDL({ ...trigger, active: trgActive, position: trgPosition, body: trimmed }, true)
              .replace(/\^\s*$/, '')
              .trim();
        const result = await onRunSql(ddlToRun);
        if (!result.success) {
          setCompileError(result.error || 'Falha ao compilar Trigger no Firebird.');
          return;
        }
        const nextBody = extractBodyFromDdlSource(ddlToRun, trgBody);
        const nextActive = /\bINACTIVE\b/i.test(ddlToRun.split(/\bAS\b/i)[0] || '') ? false : trgActive;
        onUpdateDb((prev) => {
          const next: FirebirdDatabase = JSON.parse(JSON.stringify(prev));
          const t = next.triggers.find((x) => x.name === trigger.name);
          if (t) {
            t.active = nextActive;
            t.position = trgPosition;
            t.body = nextBody;
          }
          return next;
        }, `CREATE OR ALTER TRIGGER ${trigger.name}`);
        onDraftChange?.(trgSource, false);
        flashSaved(`Compilada às ${new Date().toLocaleTimeString('pt-BR')}`);
      } finally {
        setCompiling(false);
      }
    };

    return (
      <div
        className="flex flex-col h-full min-h-0 bg-white dark:bg-slate-950"
        onKeyDown={(e) => {
          if (trgTab === 'SOURCE' && ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's')) {
            e.preventDefault();
            void handleCompileTrigger();
          }
        }}
      >
        <div className="px-2.5 h-9 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0 overflow-hidden">
          <div className="flex items-center gap-1.5 flex-1 min-w-0 overflow-x-auto">
            <span className="font-mono font-bold text-xs text-slate-900 dark:text-slate-100 truncate max-w-[160px] shrink-0" title={trigger.name}>
              {trigger.name}
            </span>
            <span className="text-[10.5px] font-mono text-slate-400 hidden 2xl:inline truncate">
              {trigger.tableName ? trigger.tableName : 'DB'} · {trigger.timing} {trigger.events.join(' OR ')}
            </span>
            {isTrgDirty && (
              <span data-testid="object-dirty-indicator" className="text-[10px] font-medium text-amber-700 dark:text-amber-400 shrink-0 whitespace-nowrap">
                ● Alterado
              </span>
            )}
            <div role="tablist" className="flex items-center gap-0.5 ml-1 pl-2 border-l border-slate-200 dark:border-slate-800 shrink-0">
              {(['SOURCE', 'DDL'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  role="tab"
                  aria-selected={trgTab === t}
                  onClick={() => setTrgTab(t)}
                  className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    trgTab === t
                      ? 'bg-blue-100/90 dark:bg-blue-950/80 text-blue-800 dark:text-blue-300'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800/70'
                  }`}
                >
                  {t === 'SOURCE' ? 'Código' : 'DDL'}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2 text-[11px] shrink-0 pl-1.5 border-l border-slate-200/70 dark:border-slate-800/70">
            {savedNotice && (
              <span className="text-emerald-700 dark:text-emerald-400 font-medium flex items-center gap-1 whitespace-nowrap">
                <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                {savedNotice}
              </span>
            )}
            <label className="flex items-center gap-1 text-slate-600 dark:text-slate-300 cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={trgActive}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setTrgActive(checked);
                  const updated = trgSource.replace(/\b(ACTIVE|INACTIVE)\b/i, checked ? 'ACTIVE' : 'INACTIVE');
                  handleTrgSourceChange(updated);
                }}
                className="w-3 h-3"
              />
              ACTIVE
            </label>
            <label className="hidden sm:flex items-center gap-1 text-slate-600 dark:text-slate-300 shrink-0">
              Pos:
              <input
                type="number"
                value={trgPosition}
                onChange={(e) => {
                  const nextPos = Number(e.target.value);
                  setTrgPosition(nextPos);
                  const updated = trgSource.replace(/\bPOSITION\s+\d+/i, `POSITION ${nextPos}`);
                  handleTrgSourceChange(updated);
                }}
                className="w-12 px-1.5 py-0.5 border border-slate-200 dark:border-slate-700 rounded font-mono text-[11px] bg-white dark:bg-slate-950"
              />
            </label>
            {onAskAiAboutCode && (
              <button
                type="button"
                onClick={() =>
                  onAskAiAboutCode(
                    `Analise a trigger ${trigger.name} atualmente aberta no editor, verifique riscos de recursão, performance ou integridade e sugira melhorias.`
                  )
                }
                title="Analisar esta trigger com o Assistente IA"
                className="px-2 py-1 text-[11px] font-medium text-violet-700 dark:text-violet-300 hover:bg-violet-50 dark:hover:bg-violet-950/50 border border-violet-200/80 dark:border-violet-800/80 rounded flex items-center gap-1 whitespace-nowrap"
              >
                <Sparkles className="w-3 h-3" aria-hidden="true" />
                <span className="hidden lg:inline">IA</span>
              </button>
            )}
            <button
              type="button"
              disabled={compiling}
              onClick={() => void handleCompileTrigger()}
              data-testid="object-compile-btn"
              title="Compilar / Salvar trigger (Ctrl+S ou F9)"
              className="px-2.5 py-1 text-[11px] font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded flex items-center gap-1 whitespace-nowrap"
            >
              {compiling ? <Loader2 className="w-3 h-3 animate-spin" /> : <Save className="w-3 h-3" />}
              Compilar (F9)
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {trgTab === 'SOURCE' ? (
            <>
              <div className="flex-1 min-h-0">
                <SqlCodeEditor
                  value={trgSource}
                  onChange={handleTrgSourceChange}
                  onExecuteShortcut={() => void handleCompileTrigger()}
                  database={db}
                  documentKey={`trg:${db.id}:${trigger.name}`}
                  onNavigateToDefinition={onNavigateToDefinition}
                  triggerTableName={trigger.tableName}
                  minHeight="100%"
                  autocompleteVariables={Object.entries(extractDeclaredVarTypes(trgBody)).map(
                    ([name, dataType]) => ({
                      name,
                      dataType,
                      kind: 'VAR',
                    })
                  )}
                  ariaLabel={`Código SQL completo da trigger ${trigger.name}`}
                />
              </div>
              {compileError && (
                <div
                  role="alert"
                  data-testid="object-compile-error"
                  className="shrink-0 max-h-36 overflow-auto px-3 py-2 bg-red-50 dark:bg-red-950/60 border-t border-red-300 dark:border-red-800 text-xs text-red-900 dark:text-red-200 flex items-start justify-between gap-3"
                >
                  <div className="flex items-start gap-2 min-w-0">
                    <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                    <div className="min-w-0 space-y-0.5">
                      <div className="font-semibold">
                        Erro de compilação em {trigger.name}
                        {errLoc.line !== undefined ? ` (Linha ${errLoc.line})` : ''}
                      </div>
                      <pre className="font-mono text-[11px] whitespace-pre-wrap break-words">{compileError}</pre>
                    </div>
                  </div>
                  <button type="button" onClick={() => setCompileError(null)} aria-label="Fechar erro" className="p-0.5 text-red-500">
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </>
          ) : (
            <div className="flex-1 min-h-0">
              <SqlCodeEditor
                value={generateTriggerDDL({ ...trigger, active: trgActive, position: trgPosition, body: trgBody })}
                readOnly
                minHeight="100%"
              />
            </div>
          )}
        </div>
      </div>
    );
  }

  // RENDER DOMAIN
  if (category === 'DOMAIN' && domain) {
    return (
      <div className="p-5 max-w-3xl space-y-4 text-xs overflow-auto">
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
          <div>
            <h2 className="font-display font-bold text-base font-mono">{domain.name}</h2>
            <p className="text-slate-500">Editor de Domínio Firebird (RDB$FIELDS)</p>
          </div>
          <button
            type="button"
            onClick={() => {
              const draft = {
                ...domain,
                dataType: domType,
                notNull: domNotNull,
                defaultValue: domDefault || undefined,
                checkConstraint: domCheck || undefined,
                description: domDesc || undefined,
              };
              void onRunSql(generateDomainDDL(draft)).then((result) => {
                if (!result.success) {
                  flashSaved(`Erro ao alterar Domínio: ${result.error || 'falha no Firebird'}`);
                  return;
                }
                onUpdateDb((prev) => {
                  const next: FirebirdDatabase = JSON.parse(JSON.stringify(prev));
                  const d = next.domains.find((x) => x.name === domain.name);
                  if (d) {
                    d.dataType = domType;
                    d.notNull = domNotNull;
                    d.defaultValue = domDefault || undefined;
                    d.checkConstraint = domCheck || undefined;
                    d.description = domDesc || undefined;
                  }
                  return next;
                }, `ALTER DOMAIN ${domain.name} TYPE ${domType}`);
                flashSaved('Domínio atualizado.');
              });
            }}
            className="px-3 py-1.5 font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded flex items-center gap-1"
          >
            <Save className="w-3.5 h-3.5" /> Salvar Domínio
          </button>
        </div>
        {savedNotice && <div className="text-emerald-700 font-medium">{savedNotice}</div>}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className="block text-slate-600 dark:text-slate-400 mb-1">Tipo de Dados</label>
            <input value={domType} onChange={(e) => setDomType(e.target.value)} className="w-full px-2.5 py-1.5 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950" />
          </div>
          <div>
            <label className="block text-slate-600 dark:text-slate-400 mb-1">Valor Padrão (DEFAULT)</label>
            <input value={domDefault} onChange={(e) => setDomDefault(e.target.value)} className="w-full px-2.5 py-1.5 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950" />
          </div>
          <div className="md:col-span-2">
            <label className="block text-slate-600 dark:text-slate-400 mb-1">Validação CHECK</label>
            <input value={domCheck} onChange={(e) => setDomCheck(e.target.value)} className="w-full px-2.5 py-1.5 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950" />
          </div>
          <div className="md:col-span-2">
            <label className="block text-slate-600 dark:text-slate-400 mb-1">Descrição</label>
            <input value={domDesc} onChange={(e) => setDomDesc(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950" />
          </div>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={domNotNull} onChange={(e) => setDomNotNull(e.target.checked)} />
            NOT NULL obrigatório
          </label>
        </div>
        <div className="h-36">
          <SqlCodeEditor
            value={generateDomainDDL({
              ...domain,
              dataType: domType,
              notNull: domNotNull,
              defaultValue: domDefault || undefined,
              checkConstraint: domCheck || undefined,
              description: domDesc || undefined,
            })}
            readOnly
          />
        </div>
      </div>
    );
  }

  // RENDER GENERATOR / SEQUENCE
  if (category === 'GENERATOR' && generator) {
    const updateValue = (nextVal: number) => {
      setGenValInput(String(nextVal));
      void onRunSql(`ALTER SEQUENCE ${generator.name} RESTART WITH ${nextVal}`).then((result) => {
        if (!result.success) {
          flashSaved(`Erro ao ajustar sequência: ${result.error || 'falha no Firebird'}`);
          return;
        }
        onUpdateDb((prev) => {
          const next: FirebirdDatabase = JSON.parse(JSON.stringify(prev));
          const g = next.generators.find((x) => x.name === generator.name);
          if (g) g.value = nextVal;
          return next;
        }, `ALTER SEQUENCE ${generator.name} RESTART WITH ${nextVal}`);
        flashSaved(`Sequência ajustada para ${nextVal}.`);
      });
    };

    return (
      <div className="p-5 max-w-2xl space-y-4 text-xs">
        <div className="border-b border-slate-200 dark:border-slate-800 pb-3">
          <h2 className="font-display font-bold text-base font-mono">{generator.name}</h2>
          <p className="text-slate-500">{generator.description || 'Generator / Sequence Firebird'}</p>
        </div>
        {savedNotice && <div className="text-emerald-700 font-medium">{savedNotice}</div>}
        <div className="p-4 border border-slate-200 dark:border-slate-800 rounded-md flex flex-wrap items-end gap-3">
          <div>
            <label className="block text-slate-500 mb-1">Valor Atual (GEN_ID)</label>
            <input
              type="number"
              value={genValInput}
              onChange={(e) => setGenValInput(e.target.value)}
              className="w-36 px-3 py-1.5 font-mono text-base font-semibold border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
            />
          </div>
          <button
            type="button"
            onClick={() => updateValue(Number(genValInput))}
            className="px-3 py-2 font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded"
          >
            Definir Valor
          </button>
          <button
            type="button"
            onClick={() => updateValue(generator.value + 1)}
            className="px-3 py-2 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
          >
            <Plus className="w-3.5 h-3.5" /> Incrementar (+1)
          </button>
        </div>
        <div className="h-32">
          <SqlCodeEditor value={generateGeneratorDDL(generator)} readOnly />
        </div>
      </div>
    );
  }

  // RENDER EXCEPTION
  if (category === 'EXCEPTION' && exc) {
    return (
      <div className="p-5 max-w-2xl space-y-4 text-xs">
        <h2 className="font-display font-bold text-base font-mono">{exc.name}</h2>
        <div>
          <label className="block text-slate-600 dark:text-slate-400 mb-1">Mensagem da Exceção</label>
          <input
            value={excMsg}
            onChange={(e) => setExcMsg(e.target.value)}
            className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
          />
        </div>
        <button
          type="button"
          onClick={() => {
            void onRunSql(generateExceptionDDL({ ...exc, message: excMsg })).then((result) => {
              if (!result.success) {
                flashSaved(`Erro ao alterar Exception: ${result.error || 'falha no Firebird'}`);
                return;
              }
              onUpdateDb((prev) => {
                const next: FirebirdDatabase = JSON.parse(JSON.stringify(prev));
                const e = next.exceptions.find((x) => x.name === exc.name);
                if (e) e.message = excMsg;
                return next;
              }, `ALTER EXCEPTION ${exc.name}`);
              flashSaved('Exception atualizada.');
            });
          }}
          className="px-3 py-1.5 font-semibold text-white bg-blue-700 rounded"
        >
          Salvar Mensagem
        </button>
        {savedNotice && <span className="ml-3 text-emerald-700">{savedNotice}</span>}
        <div className="h-28">
          <SqlCodeEditor value={generateExceptionDDL({ ...exc, message: excMsg })} readOnly />
        </div>
      </div>
    );
  }

  // RENDER FUNCTION / UDF
  if (category === 'FUNCTION' && fnObj) {
    return (
      <div className="p-5 space-y-4 text-xs h-full flex flex-col">
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
          <div>
            <h2 className="font-display font-bold text-base font-mono">{fnObj.name}</h2>
            <p className="text-slate-500">
              Tipo: {fnObj.kind} · Retorno: {fnObj.returnType}
              {fnObj.moduleName ? ` · Módulo: ${fnObj.moduleName} (${fnObj.entryPoint})` : ''}
            </p>
          </div>
          {fnObj.kind === 'PSQL' && (
            <button
              type="button"
              onClick={() => {
                void onRunSql(generateFunctionDDL({ ...fnObj, body: fnBody })).then((result) => {
                  if (!result.success) {
                    flashSaved(`Erro ao compilar Função: ${result.error || 'falha no Firebird'}`);
                    return;
                  }
                  onUpdateDb((prev) => {
                    const next: FirebirdDatabase = JSON.parse(JSON.stringify(prev));
                    const f = next.functions.find((x) => x.name === fnObj.name);
                    if (f) f.body = fnBody;
                    return next;
                  }, `CREATE OR ALTER FUNCTION ${fnObj.name}`);
                  flashSaved('Função PSQL compilada.');
                });
              }}
              className="px-3 py-1.5 font-semibold text-white bg-blue-700 rounded"
            >
              Compilar Função
            </button>
          )}
        </div>
        {savedNotice && <div className="text-emerald-700">{savedNotice}</div>}
        {fnObj.kind === 'PSQL' ? (
          <div className="flex-1 min-h-[220px]">
            <SqlCodeEditor
              value={fnBody}
              onChange={setFnBody}
              database={db}
              documentKey={`fn:${db.id}:${fnObj.name}`}
              onNavigateToDefinition={onNavigateToDefinition}
            />
          </div>
        ) : null}
        <div className="h-44">
          <SqlCodeEditor value={generateFunctionDDL({ ...fnObj, body: fnBody })} readOnly />
        </div>
      </div>
    );
  }

  // RENDER PACKAGE
  if (category === 'PACKAGE' && pkg) {
    return (
      <div className="flex flex-col h-full min-h-0">
        <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="font-display font-bold text-sm font-mono">{pkg.name}</h2>
            <p className="text-xs text-slate-500">{pkg.description || 'Package Firebird 3+'}</p>
          </div>
          <button
            type="button"
            onClick={() => {
              void onRunSql(generatePackageDDL({ ...pkg, header: pkgHeader, body: pkgBody })).then((result) => {
                if (!result.success) {
                  flashSaved(`Erro ao compilar Package: ${result.error || 'falha no Firebird'}`);
                  return;
                }
                onUpdateDb((prev) => {
                  const next: FirebirdDatabase = JSON.parse(JSON.stringify(prev));
                  const p = next.packages.find((x) => x.name === pkg.name);
                  if (p) {
                    p.header = pkgHeader;
                    p.body = pkgBody;
                  }
                  return next;
                }, `CREATE OR ALTER PACKAGE ${pkg.name}`);
                flashSaved('Package compilado.');
              });
            }}
            className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 rounded flex items-center gap-1"
          >
            <Save className="w-3.5 h-3.5" /> Compilar Package
          </button>
        </div>
        <div className="px-4 flex gap-1 border-b border-slate-200 dark:border-slate-800">
          {(['HEADER', 'BODY', 'DDL'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setPkgTab(t)}
              className={`px-3 py-2 text-xs font-medium border-b-2 ${
                pkgTab === t ? 'border-blue-700 text-blue-800 dark:text-blue-300' : 'border-transparent text-slate-500'
              }`}
            >
              {t === 'HEADER' ? 'Header' : t === 'BODY' ? 'Body' : 'DDL Completo'}
            </button>
          ))}
        </div>
        <div className="flex-1 min-h-0 p-4">
          {savedNotice && <div className="mb-2 text-xs text-emerald-700">{savedNotice}</div>}
          {pkgTab === 'HEADER' && (
            <SqlCodeEditor
              value={pkgHeader}
              onChange={setPkgHeader}
              database={db}
              documentKey={`pkg-hdr:${db.id}:${pkg.name}`}
              onNavigateToDefinition={onNavigateToDefinition}
            />
          )}
          {pkgTab === 'BODY' && (
            <SqlCodeEditor
              value={pkgBody}
              onChange={setPkgBody}
              database={db}
              documentKey={`pkg-body:${db.id}:${pkg.name}`}
              onNavigateToDefinition={onNavigateToDefinition}
            />
          )}
          {pkgTab === 'DDL' && (
            <SqlCodeEditor value={generatePackageDDL({ ...pkg, header: pkgHeader, body: pkgBody })} readOnly />
          )}
        </div>
      </div>
    );
  }

  // RENDER ROLE OR USER
  if (category === 'ROLE') {
    const role = db.roles.find((r) => r.name === objectName);
    if (role) {
      return (
        <div className="p-5 max-w-2xl space-y-4 text-xs">
          <h2 className="font-display font-bold text-base font-mono">{role.name}</h2>
          <p className="text-slate-600 dark:text-slate-400">Owner: {role.owner} · {role.description || 'Role Firebird'}</p>
          <div className="h-24">
            <SqlCodeEditor value={generateRoleDDL(role)} readOnly />
          </div>
        </div>
      );
    }
  }

  if (category === 'USER') {
    const user = db.users.find((u) => u.username === objectName);
    if (user) {
      return (
        <div className="p-5 max-w-2xl space-y-3 text-xs">
          <h2 className="font-display font-bold text-base font-mono">{user.username}</h2>
          <div className="text-slate-600 dark:text-slate-400">
            Nome: {user.firstName} {user.lastName} · Administrador: {user.admin ? 'Sim' : 'Não'} · Status: {user.active ? 'Ativo' : 'Inativo'}
          </div>
          <div>
            <span className="font-semibold">Roles atribuídas:</span>{' '}
            <span className="font-mono">{user.roles.join(', ') || 'Nenhuma'}</span>
          </div>
        </div>
      );
    }
  }

  return (
    <div className="p-6 text-xs text-slate-500">
      {!db.connected ? (
        <>
          Banco <span className="font-mono font-semibold">{db.alias}</span> está desconectado. Conecte o banco no Database Explorer para carregar{' '}
          <span className="font-mono">{objectName}</span>.
        </>
      ) : (
        <>
          Objeto <span className="font-mono">{objectName}</span> não encontrado em {db.alias}.
        </>
      )}
    </div>
  );
};
