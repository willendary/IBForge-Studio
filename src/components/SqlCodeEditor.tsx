import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  KeyRound,
  Replace,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { getSqlTokenClass, SqlToken, tokenizeSqlByLine } from '../engine/sqlHighlighter';
import {
  CompletionKind,
  getSqlCompletions,
  SqlCompletionItem,
  SqlCompletionResult,
} from '../engine/sqlAutocomplete';
import { EditorHistoryStack, getOrCreateDocumentHistory } from '../engine/editorHistory';
import {
  computeLineStartOffsets,
  findAllTextMatches,
  findSelectionOccurrences,
  findSelectionOccurrencesByText,
  segmentLineTokensWithMatches,
} from '../engine/findHighlight';
import { getSqlSignatureHelp, SqlSignatureHelpResult } from '../engine/sqlSignatureHelp';
import { ResolvedSqlDefinition, resolveSqlDefinition } from '../engine/sqlGoToDefinition';
import { FirebirdDatabase, SqlValue } from '../engine/types';
import { formatDebugVariableDisplay, formatTemporalDisplay, isTemporalType } from '../engine/gridEditEngine';

export interface DebugVariableMeta {
  value: unknown;
  kind?: 'IN' | 'OUT' | 'VAR';
  dataType?: string;
  changed?: boolean;
  preExecution?: boolean;
}

interface SqlCodeEditorProps {
  value: string;
  onChange?: (next: string) => void;
  readOnly?: boolean;
  onExecuteShortcut?: (selection: { start: number; end: number }) => void;
  onSelectionChange?: (selection: { start: number; end: number }) => void;
  placeholder?: string;
  ariaLabel?: string;
  minHeight?: string;
  activeLine?: number;
  breakpoints?: number[];
  onToggleBreakpoint?: (lineNumber: number) => void;
  suggestions?: string[];
  debugVariables?: Record<string, DebugVariableMeta>;
  database?: FirebirdDatabase | null;
  autocompleteVariables?: { name: string; dataType?: string; kind?: string }[];
  triggerTableName?: string;
  /** Stable identifier per open tab/object to preserve Ctrl+Z / Ctrl+Y history across tab switches. */
  documentKey?: string;
  /** Callback invoked when the user Ctrl+Clicks or uses the Go-to-Definition chip on a known Firebird object. */
  onNavigateToDefinition?: (def: ResolvedSqlDefinition) => void;
  /** Callback invoked on Shift+Alt+F to format SQL/PSQL in place. */
  onFormatShortcut?: () => void;
}

interface AutocompletePopupState {
  result: SqlCompletionResult;
  x: number;
  y: number;
  above: boolean;
  selectedIndex: number;
}

interface SignaturePopupState {
  info: SqlSignatureHelpResult;
  x: number;
  y: number;
  above: boolean;
}

interface DefinitionPopupState {
  def: ResolvedSqlDefinition;
  x: number;
  y: number;
}

const COMPLETION_KIND_BADGE: Record<CompletionKind, { tag: string; cls: string }> = {
  COLUMN: {
    tag: 'COL',
    cls: 'bg-sky-100 text-sky-800 dark:bg-sky-900/60 dark:text-sky-300',
  },
  TABLE: {
    tag: 'TAB',
    cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-300',
  },
  VIEW: {
    tag: 'VIEW',
    cls: 'bg-teal-100 text-teal-800 dark:bg-teal-900/60 dark:text-teal-300',
  },
  PROCEDURE: {
    tag: 'PROC',
    cls: 'bg-violet-100 text-violet-800 dark:bg-violet-900/60 dark:text-violet-300',
  },
  FUNCTION: {
    tag: 'FN',
    cls: 'bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-300',
  },
  GENERATOR: {
    tag: 'GEN',
    cls: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/60 dark:text-indigo-300',
  },
  DOMAIN: {
    tag: 'DOM',
    cls: 'bg-cyan-100 text-cyan-800 dark:bg-cyan-900/60 dark:text-cyan-300',
  },
  EXCEPTION: {
    tag: 'EXC',
    cls: 'bg-red-100 text-red-800 dark:bg-red-900/60 dark:text-red-300',
  },
  VARIABLE: {
    tag: 'VAR',
    cls: 'bg-rose-100 text-rose-800 dark:bg-rose-900/60 dark:text-rose-300',
  },
  KEYWORD: {
    tag: 'SQL',
    cls: 'bg-slate-200/80 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  },
};

interface HoverTipState {
  key: string;
  displayName: string;
  x: number;
  y: number;
  below: boolean;
}

function formatDebugValue(
  val: unknown,
  dataType?: string
): {
  text: string;
  kind: 'null' | 'number' | 'boolean' | 'string' | 'other';
  rawCopy: string;
} {
  if (val === null || val === undefined) {
    return { text: 'NULL', kind: 'null', rawCopy: 'NULL' };
  }
  if (dataType && isTemporalType(dataType)) {
    const formatted = formatTemporalDisplay(val as SqlValue, dataType);
    return { text: formatted, kind: 'other', rawCopy: formatted };
  }
  if (typeof val === 'number') {
    const formatted = formatDebugVariableDisplay(val, dataType) ?? String(val);
    return { text: formatted, kind: 'number', rawCopy: formatted };
  }
  if (typeof val === 'boolean') {
    const label = val ? 'TRUE' : 'FALSE';
    return { text: label, kind: 'boolean', rawCopy: label };
  }
  if (typeof val === 'string') {
    return { text: `'${val}'`, kind: 'string', rawCopy: val };
  }
  try {
    const json = JSON.stringify(val);
    return { text: json, kind: 'other', rawCopy: json };
  } catch {
    const str = String(val);
    return { text: str, kind: 'other', rawCopy: str };
  }
}

function resolveHoverVarKey(
  lineTokens: SqlToken[],
  tokenIndex: number,
  varLookup: Map<string, { displayName: string; meta: DebugVariableMeta }>
): { key: string; displayName: string; meta: DebugVariableMeta } | null {
  if (varLookup.size === 0) return null;
  const tok = lineTokens[tokenIndex];
  if (
    tok.type === 'comment' ||
    tok.type === 'string' ||
    tok.type === 'number' ||
    tok.type === 'operator' ||
    tok.type === 'whitespace'
  ) {
    return null;
  }

  let candidate: string;
  if (tok.type === 'parameter') {
    if (!tok.value.startsWith(':') || tok.value.length < 2) return null;
    candidate = tok.value.slice(1).toUpperCase();
  } else if (tok.type === 'quotedIdent') {
    candidate = tok.value.slice(1, -1).replace(/""/g, '"').toUpperCase();
  } else {
    candidate = tok.value.toUpperCase();
  }

  // Avoid false tooltips on table-qualified columns (e.g. r.TOTAL), unless NEW./OLD.
  if (tok.type !== 'parameter') {
    let prevIdx = tokenIndex - 1;
    while (prevIdx >= 0 && lineTokens[prevIdx].type === 'whitespace') prevIdx--;
    if (prevIdx >= 0 && lineTokens[prevIdx].type === 'operator' && lineTokens[prevIdx].value === '.') {
      let qualIdx = prevIdx - 1;
      while (qualIdx >= 0 && lineTokens[qualIdx].type === 'whitespace') qualIdx--;
      const qual = qualIdx >= 0 ? lineTokens[qualIdx].value.toUpperCase() : '';
      if (qual === 'NEW' || qual === 'OLD') {
        const qualifiedKey = `${qual}.${candidate}`;
        const qualMatch = varLookup.get(qualifiedKey);
        if (qualMatch) return { key: qualifiedKey, ...qualMatch };
      }
      return null;
    }
  }

  const found = varLookup.get(candidate);
  return found ? { key: candidate, ...found } : null;
}

export const SqlCodeEditor: React.FC<SqlCodeEditorProps> = ({
  value,
  onChange,
  readOnly = false,
  onExecuteShortcut,
  onSelectionChange,
  placeholder,
  ariaLabel = 'Editor de código SQL',
  minHeight = '180px',
  activeLine,
  breakpoints,
  onToggleBreakpoint,
  suggestions,
  debugVariables,
  database,
  autocompleteVariables,
  triggerTableName,
  documentKey,
  onNavigateToDefinition,
  onFormatShortcut,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const preRef = useRef<HTMLPreElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const debugScrollRef = useRef<HTMLDivElement>(null);
  const activeLineRef = useRef<HTMLDivElement>(null);
  const activeDebugFindRef = useRef<HTMLElement | null>(null);
  const charMeasureRef = useRef<HTMLSpanElement>(null);
  const acItemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const findInputRef = useRef<HTMLInputElement>(null);
  const closeTipTimerRef = useRef<number | null>(null);
  const [hoverTip, setHoverTip] = useState<HoverTipState | null>(null);
  const [copiedTip, setCopiedTip] = useState(false);
  const [selectionRange, setSelectionRange] = useState<{ start: number; end: number }>({
    start: 0,
    end: 0,
  });
  const [debugSelection, setDebugSelection] = useState<{
    start: number;
    end: number;
    text: string;
  } | null>(null);

  // Per-document Undo/Redo history (#23)
  const historyRef = useRef<EditorHistoryStack | null>(null);
  const historyDocKeyRef = useRef<string | undefined>(undefined);
  const isInternalChangeRef = useRef(false);

  const getHistory = useCallback((): EditorHistoryStack => {
    if (documentKey) {
      if (historyDocKeyRef.current !== documentKey || !historyRef.current) {
        historyRef.current = getOrCreateDocumentHistory(documentKey, value);
        historyDocKeyRef.current = documentKey;
      }
      return historyRef.current;
    }
    if (!historyRef.current || historyDocKeyRef.current !== undefined) {
      historyRef.current = new EditorHistoryStack(value);
      historyDocKeyRef.current = undefined;
    }
    return historyRef.current;
  }, [documentKey, value]);

  // Synchronize external programmatic value changes (Format SQL, snippets, etc.) into undo stack
  useEffect(() => {
    const stack = getHistory();
    if (isInternalChangeRef.current) {
      isInternalChangeRef.current = false;
      return;
    }
    if (stack.current().value !== value) {
      const ta = textareaRef.current;
      const selStart = ta ? Math.min(ta.selectionStart ?? value.length, value.length) : value.length;
      const selEnd = ta ? Math.min(ta.selectionEnd ?? value.length, value.length) : value.length;
      stack.syncExternalValue(value, selStart, selEnd);
    }
  }, [value, documentKey, getHistory]);

  const applyInternalEdit = useCallback(
    (nextValue: string, nextStart: number, nextEnd: number, forceNewStep = false) => {
      if (!onChange || readOnly) return;
      const stack = getHistory();
      stack.push(nextValue, nextStart, nextEnd, { forceNewStep });
      isInternalChangeRef.current = true;
      onChange(nextValue);
    },
    [onChange, readOnly, getHistory]
  );

  // Floating IntelliSense autocomplete state
  const [acPopup, setAcPopup] = useState<AutocompletePopupState | null>(null);

  // Floating Signature Help state (#22)
  const [sigPopup, setSigPopup] = useState<SignaturePopupState | null>(null);
  const dismissedSigAnchorRef = useRef<number | null>(null);

  // Go-to-Definition state (#26): Ctrl+Hover underline/tooltip + non-breaking Double-Click chip
  const [ctrlHeld, setCtrlHeld] = useState(false);
  const [ctrlHoverDef, setCtrlHoverDef] = useState<DefinitionPopupState | null>(null);
  const [gotoChip, setGotoChip] = useState<DefinitionPopupState | null>(null);

  // Built-in Find & Replace (Ctrl+F / Ctrl+H) (#25)
  const [findOpen, setFindOpen] = useState(false);
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [replaceQuery, setReplaceQuery] = useState('');
  const [findCaseSensitive, setFindCaseSensitive] = useState(false);
  const [findWholeWord, setFindWholeWord] = useState(false);
  const [activeFindIdx, setActiveFindIdx] = useState(0);

  const findMatches = useMemo(
    () =>
      findOpen && findQuery
        ? findAllTextMatches(value, findQuery, {
            caseSensitive: findCaseSensitive,
            wholeWord: findWholeWord,
          })
        : [],
    [findOpen, findQuery, value, findCaseSensitive, findWholeWord]
  );

  const lineStartOffsets = useMemo(() => computeLineStartOffsets(value), [value]);

  const isDebugView = Boolean(readOnly && (onToggleBreakpoint || activeLine !== undefined));

  const occurrenceResult = useMemo(() => {
    if (isDebugView) {
      if (!debugSelection) return null;
      if (debugSelection.start >= 0 && debugSelection.end > debugSelection.start) {
        return findSelectionOccurrences(value, debugSelection.start, debugSelection.end, {
          includeSelectedRange: false,
        });
      }
      return findSelectionOccurrencesByText(value, debugSelection.text);
    }
    return findSelectionOccurrences(value, selectionRange.start, selectionRange.end, {
      includeSelectedRange: false,
    });
  }, [isDebugView, debugSelection, value, selectionRange]);

  const occurrenceMatches = occurrenceResult?.matches ?? [];

  useEffect(() => {
    if (activeFindIdx >= findMatches.length && findMatches.length > 0) {
      setActiveFindIdx(0);
    }
  }, [activeFindIdx, findMatches.length]);

  useEffect(() => {
    setSelectionRange((prev) => {
      if (prev.start === prev.end && prev.start <= value.length) return prev;
      if (prev.end > value.length) return { start: 0, end: 0 };
      return prev;
    });
    setDebugSelection(null);
  }, [value]);

  useEffect(() => {
    if (!acPopup) return;
    const itemEl = acItemRefs.current[acPopup.selectedIndex];
    itemEl?.scrollIntoView({ block: 'nearest' });
  }, [acPopup]);

  // Track Ctrl/Meta key state for Go-to-Definition hover cursor
  useEffect(() => {
    if (!database || !onNavigateToDefinition) {
      setCtrlHeld(false);
      setCtrlHoverDef(null);
      return;
    }
    const handleWinKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Control' || e.key === 'Meta') {
        setCtrlHeld(true);
      }
    };
    const handleWinKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Control' || e.key === 'Meta') {
        setCtrlHeld(false);
        setCtrlHoverDef(null);
      }
    };
    const handleWinBlur = () => {
      setCtrlHeld(false);
      setCtrlHoverDef(null);
    };
    window.addEventListener('keydown', handleWinKeyDown);
    window.addEventListener('keyup', handleWinKeyUp);
    window.addEventListener('blur', handleWinBlur);
    return () => {
      window.removeEventListener('keydown', handleWinKeyDown);
      window.removeEventListener('keyup', handleWinKeyUp);
      window.removeEventListener('blur', handleWinBlur);
    };
  }, [database, onNavigateToDefinition]);

  const measureCharWidth = useCallback((): number => {
    const measuredTen = charMeasureRef.current?.getBoundingClientRect().width;
    return measuredTen && measuredTen > 20 ? measuredTen / 10 : 7.82;
  }, []);

  const computeCaretPopupPosition = useCallback(
    (text: string, pos: number, popupW = 352, popupMaxH = 256, preferAbove = false) => {
      const ta = textareaRef.current;
      if (!ta) return { x: 80, y: 120, above: false };
      const taRect = ta.getBoundingClientRect();
      const before = text.slice(0, pos);
      const lines = before.split('\n');
      const lineIdx = lines.length - 1;
      const colExpanded = lines[lineIdx].replace(/\t/g, '  ').length;
      const charW = measureCharWidth();
      const lineH = 24;
      const padLeft = 14;
      const padTop = 10;

      const rawX = taRect.left + padLeft + colExpanded * charW - ta.scrollLeft;
      const clampedX = Math.max(12, Math.min(rawX, window.innerWidth - popupW - 12));
      const lineTopY = taRect.top + padTop + lineIdx * lineH - ta.scrollTop;
      const belowY = lineTopY + lineH + 2;

      if (preferAbove) {
        const fitsAbove = lineTopY >= 104;
        if (fitsAbove) {
          return { x: clampedX, y: Math.max(12, lineTopY - 6), above: true };
        }
        return { x: clampedX, y: Math.min(belowY, window.innerHeight - 60), above: false };
      }

      const fitsBelow = belowY + popupMaxH <= window.innerHeight - 10;
      const above = !fitsBelow && lineTopY > 220;
      const y = above ? Math.max(12, lineTopY - 4) : Math.min(belowY, window.innerHeight - 60);
      return { x: clampedX, y, above };
    },
    [measureCharWidth]
  );

  const updateSignatureHelp = useCallback(
    (text: string, caretPos: number) => {
      if (readOnly || !database) {
        setSigPopup(null);
        return;
      }
      const info = getSqlSignatureHelp(text, caretPos, database);
      if (!info) {
        dismissedSigAnchorRef.current = null;
        setSigPopup(null);
        return;
      }
      if (dismissedSigAnchorRef.current === info.anchorOffset) {
        return;
      }
      dismissedSigAnchorRef.current = null;
      const coords = computeCaretPopupPosition(text, info.anchorOffset, 440, 140, true);
      setSigPopup({
        info,
        x: coords.x,
        y: coords.y,
        above: coords.above,
      });
    },
    [readOnly, database, computeCaretPopupPosition]
  );

  const triggerAutocomplete = useCallback(
    (text: string, caretPos: number, manual: boolean) => {
      if (readOnly || !onChange) {
        setAcPopup(null);
        return;
      }
      const res = getSqlCompletions(text, caretPos, database, {
        manual,
        extraVariables: autocompleteVariables,
        triggerTableName,
      });
      if (!res || res.items.length === 0) {
        setAcPopup(null);
        return;
      }
      const coords = computeCaretPopupPosition(text, caretPos);
      setAcPopup({
        result: res,
        x: coords.x,
        y: coords.y,
        above: coords.above,
        selectedIndex: 0,
      });
    },
    [readOnly, onChange, database, autocompleteVariables, triggerTableName, computeCaretPopupPosition]
  );

  const acceptCompletion = useCallback(
    (item: SqlCompletionItem) => {
      if (!acPopup || !onChange || readOnly) return;
      const { replaceStart, replaceEnd } = acPopup.result;
      const next = value.slice(0, replaceStart) + item.insertText + value.slice(replaceEnd);
      const nextCaret = replaceStart + item.insertText.length;
      applyInternalEdit(next, nextCaret, nextCaret, true);
      setAcPopup(null);
      requestAnimationFrame(() => {
        const ta = textareaRef.current;
        if (!ta) return;
        ta.focus();
        ta.selectionStart = ta.selectionEnd = nextCaret;
        onSelectionChange?.({ start: nextCaret, end: nextCaret });
        updateSignatureHelp(next, nextCaret);
      });
    },
    [acPopup, onChange, readOnly, value, applyInternalEdit, onSelectionChange, updateSignatureHelp]
  );

  const syncScrollPositions = useCallback(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    if (gutterRef.current) {
      gutterRef.current.scrollTop = ta.scrollTop;
    }
    if (preRef.current) {
      preRef.current.scrollTop = ta.scrollTop;
      preRef.current.scrollLeft = ta.scrollLeft;
    }
  }, []);

  const focusFindMatch = useCallback(
    (matchIndex: number, list = findMatches, focusTextarea = false) => {
      if (list.length === 0) return;
      const wrapped = ((matchIndex % list.length) + list.length) % list.length;
      const target = list[wrapped];
      setActiveFindIdx(wrapped);

      const ta = textareaRef.current;
      if (!ta) return;

      const beforeTarget = value.slice(0, target.start);
      const lastNl = beforeTarget.lastIndexOf('\n');
      const lineIdx = beforeTarget.split('\n').length - 1;
      const lineBeforeMatch = lastNl >= 0 ? beforeTarget.slice(lastNl + 1) : beforeTarget;
      const colExpanded = lineBeforeMatch.replace(/\t/g, '  ').length;

      const desiredScrollTop = Math.max(0, lineIdx * 24 - ta.clientHeight / 2 + 24);
      ta.scrollTop = desiredScrollTop;

      const charW = measureCharWidth();
      const matchLeftPx = 14 + colExpanded * charW;
      const matchRightPx = matchLeftPx + Math.max(1, target.end - target.start) * charW;
      if (matchLeftPx < ta.scrollLeft + 24 || matchRightPx > ta.scrollLeft + ta.clientWidth - 24) {
        ta.scrollLeft = Math.max(0, matchLeftPx - ta.clientWidth / 3);
      }

      syncScrollPositions();
      ta.setSelectionRange(target.start, target.end);
      setSelectionRange({ start: target.start, end: target.end });
      onSelectionChange?.({ start: target.start, end: target.end });
      if (focusTextarea) {
        ta.focus();
      }
    },
    [findMatches, value, measureCharWidth, syncScrollPositions, onSelectionChange]
  );

  const openFindBar = useCallback(
    (withReplace: boolean) => {
      setAcPopup(null);
      setGotoChip(null);
      setHoverTip(null);
      const ta = textareaRef.current;
      let initialQuery = findQuery;
      let caretPos = 0;

      if (ta) {
        const s = ta.selectionStart ?? 0;
        const e = ta.selectionEnd ?? 0;
        caretPos = s;
        if (e > s) {
          const selected = value.slice(s, e);
          if (!selected.includes('\n') && !selected.includes('\r') && selected.length <= 120) {
            initialQuery = selected;
            setFindQuery(selected);
            setActiveFindIdx(0);
          }
        }
      } else {
        let selected = debugSelection?.text ?? '';
        caretPos = debugSelection && debugSelection.start >= 0 ? debugSelection.start : 0;
        if (!selected && debugScrollRef.current) {
          const sel = window.getSelection();
          if (
            sel &&
            !sel.isCollapsed &&
            sel.anchorNode &&
            sel.focusNode &&
            debugScrollRef.current.contains(sel.anchorNode) &&
            debugScrollRef.current.contains(sel.focusNode)
          ) {
            selected = sel.toString();
          }
        }
        if (selected && !selected.includes('\n') && !selected.includes('\r') && selected.length <= 120) {
          initialQuery = selected;
          setFindQuery(selected);
          setActiveFindIdx(0);
        }
      }

      setFindOpen(true);
      setReplaceOpen(withReplace && !readOnly);
      if (initialQuery) {
        const initialMatches = findAllTextMatches(value, initialQuery, {
          caseSensitive: findCaseSensitive,
          wholeWord: findWholeWord,
        });
        if (initialMatches.length > 0) {
          const nearest = initialMatches.findIndex((m) => m.start >= caretPos);
          focusFindMatch(nearest >= 0 ? nearest : 0, initialMatches, false);
        }
      }
      requestAnimationFrame(() => {
        findInputRef.current?.focus();
        findInputRef.current?.select();
      });
    },
    [value, readOnly, findQuery, findCaseSensitive, findWholeWord, focusFindMatch, debugSelection]
  );

  const closeFindBar = useCallback(() => {
    setFindOpen(false);
    setReplaceOpen(false);
    if (textareaRef.current) {
      textareaRef.current.focus();
    } else {
      containerRef.current?.focus();
    }
  }, []);

  const handleReplaceCurrent = useCallback(() => {
    if (readOnly || !onChange || findMatches.length === 0) return;
    const target = findMatches[Math.min(activeFindIdx, findMatches.length - 1)];
    if (!target) return;
    const next = value.slice(0, target.start) + replaceQuery + value.slice(target.end);
    const nextCaret = target.start + replaceQuery.length;
    applyInternalEdit(next, nextCaret, nextCaret, true);
    const nextMatches = findAllTextMatches(next, findQuery, {
      caseSensitive: findCaseSensitive,
      wholeWord: findWholeWord,
    });
    if (nextMatches.length > 0) {
      const nextIdx = nextMatches.findIndex((m) => m.start >= nextCaret);
      const chosen = nextIdx >= 0 ? nextIdx : 0;
      setActiveFindIdx(chosen);
      requestAnimationFrame(() => {
        const ta = textareaRef.current;
        const m = nextMatches[chosen];
        if (ta && m) {
          ta.setSelectionRange(m.start, m.end);
        }
      });
    }
  }, [
    readOnly,
    onChange,
    findMatches,
    activeFindIdx,
    value,
    replaceQuery,
    applyInternalEdit,
    findQuery,
    findCaseSensitive,
    findWholeWord,
  ]);

  const handleReplaceAll = useCallback(() => {
    if (readOnly || !onChange || findMatches.length === 0) return;
    let out = '';
    let last = 0;
    for (const m of findMatches) {
      out += value.slice(last, m.start) + replaceQuery;
      last = m.end;
    }
    out += value.slice(last);
    applyInternalEdit(out, 0, 0, true);
    setActiveFindIdx(0);
  }, [readOnly, onChange, findMatches, value, replaceQuery, applyInternalEdit]);

  const tokenizedLines = useMemo(() => tokenizeSqlByLine(value), [value]);

  const varLookup = useMemo(() => {
    const map = new Map<string, { displayName: string; meta: DebugVariableMeta }>();
    if (!debugVariables) return map;
    for (const [name, meta] of Object.entries(debugVariables)) {
      map.set(name.toUpperCase(), { displayName: name, meta });
    }
    return map;
  }, [debugVariables]);

  useEffect(() => {
    if (isDebugView && activeLine && activeLineRef.current) {
      activeLineRef.current.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }, [isDebugView, activeLine]);

  // Smoothly scroll the active Ctrl+F match into view in Debug mode
  useEffect(() => {
    if (!isDebugView || !findOpen || findMatches.length === 0) return;
    const frameId = requestAnimationFrame(() => {
      activeDebugFindRef.current?.scrollIntoView({
        block: 'center',
        inline: 'nearest',
        behavior: 'smooth',
      });
    });
    return () => cancelAnimationFrame(frameId);
  }, [isDebugView, findOpen, activeFindIdx, findQuery, findMatches.length]);

  // Track text selection inside Debug view to highlight all matching occurrences
  useEffect(() => {
    if (!isDebugView) return;
    const syncDebugSelection = () => {
      const container = debugScrollRef.current;
      const sel = window.getSelection();
      if (
        !container ||
        !sel ||
        sel.rangeCount === 0 ||
        sel.isCollapsed ||
        !sel.anchorNode ||
        !sel.focusNode ||
        !container.contains(sel.anchorNode) ||
        !container.contains(sel.focusNode)
      ) {
        setDebugSelection((prev) => (prev === null ? prev : null));
        return;
      }

      const range = sel.getRangeAt(0);
      const rawText = range.toString();
      if (!rawText || rawText.includes('\n') || rawText.includes('\r')) {
        setDebugSelection((prev) => (prev === null ? prev : null));
        return;
      }

      const startEl = (
        range.startContainer.nodeType === Node.ELEMENT_NODE
          ? (range.startContainer as Element)
          : range.startContainer.parentElement
      )?.closest('[data-debug-line]');
      const endEl = (
        range.endContainer.nodeType === Node.ELEMENT_NODE
          ? (range.endContainer as Element)
          : range.endContainer.parentElement
      )?.closest('[data-debug-line]');

      if (startEl && endEl && startEl === endEl) {
        const lineIdx = Number(startEl.getAttribute('data-debug-line'));
        const lineOffset = lineStartOffsets[lineIdx];
        if (Number.isInteger(lineIdx) && lineOffset !== undefined) {
          try {
            const preRange = document.createRange();
            preRange.selectNodeContents(startEl);
            preRange.setEnd(range.startContainer, range.startOffset);
            const colStart = preRange.toString().length;
            const absStart = lineOffset + colStart;
            const absEnd = absStart + rawText.length;
            if (value.slice(absStart, absEnd) === rawText) {
              setDebugSelection((prev) =>
                prev && prev.start === absStart && prev.end === absEnd && prev.text === rawText
                  ? prev
                  : { start: absStart, end: absEnd, text: rawText }
              );
              return;
            }
          } catch {
            // Fall through to text-only matching
          }
        }
      }

      setDebugSelection((prev) =>
        prev && prev.start === -1 && prev.text === rawText
          ? prev
          : { start: -1, end: -1, text: rawText }
      );
    };

    document.addEventListener('selectionchange', syncDebugSelection);
    return () => document.removeEventListener('selectionchange', syncDebugSelection);
  }, [isDebugView, lineStartOffsets, value]);

  // Global Ctrl+F / Escape handler when PSQL Debug view is visible
  useEffect(() => {
    if (!isDebugView) return;
    const onWinKeyDown = (e: KeyboardEvent) => {
      const lower = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && lower === 'f') {
        const el = containerRef.current;
        if (!el || el.offsetParent === null) return;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return;
        const activeEl = document.activeElement;
        if (activeEl === findInputRef.current) {
          e.preventDefault();
          e.stopPropagation();
          findInputRef.current?.select();
          return;
        }
        if (activeEl?.closest('[role="dialog"]')) return;
        const otherEditor = activeEl?.closest('[data-sql-code-editor="true"]');
        if (otherEditor && otherEditor !== el) return;
        e.preventDefault();
        e.stopPropagation();
        openFindBar(false);
      } else if (e.key === 'Escape' && findOpen) {
        const el = containerRef.current;
        if (!el || el.offsetParent === null) return;
        const activeEl = document.activeElement;
        if (activeEl?.closest('[role="dialog"]')) return;
        e.preventDefault();
        e.stopPropagation();
        closeFindBar();
      }
    };
    window.addEventListener('keydown', onWinKeyDown, true);
    return () => window.removeEventListener('keydown', onWinKeyDown, true);
  }, [isDebugView, findOpen, openFindBar, closeFindBar]);

  useEffect(() => {
    return () => {
      if (closeTipTimerRef.current !== null) {
        window.clearTimeout(closeTipTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    syncScrollPositions();
  }, [value, syncScrollPositions]);

  const cancelCloseTooltip = useCallback(() => {
    if (closeTipTimerRef.current !== null) {
      window.clearTimeout(closeTipTimerRef.current);
      closeTipTimerRef.current = null;
    }
  }, []);

  const scheduleCloseTooltip = useCallback(() => {
    cancelCloseTooltip();
    closeTipTimerRef.current = window.setTimeout(() => {
      setHoverTip(null);
      setCopiedTip(false);
    }, 130);
  }, [cancelCloseTooltip]);

  const openTooltip = useCallback(
    (el: HTMLElement, key: string, displayName: string) => {
      cancelCloseTooltip();
      const rect = el.getBoundingClientRect();
      const tipWidth = 288;
      const clampedLeft = Math.min(Math.max(12, rect.left), window.innerWidth - tipWidth - 12);
      const below = rect.top < 110;
      setCopiedTip(false);
      setHoverTip({
        key,
        displayName,
        x: clampedLeft,
        y: below ? rect.bottom + 6 : rect.top - 6,
        below,
      });
    },
    [cancelCloseTooltip]
  );

  const reportSelection = useCallback(
    (el: HTMLTextAreaElement) => {
      const start = el.selectionStart ?? 0;
      const end = el.selectionEnd ?? 0;
      getHistory().updateSelection(start, end);
      setSelectionRange((prev) => (prev.start === start && prev.end === end ? prev : { start, end }));
      onSelectionChange?.({ start, end });
    },
    [getHistory, onSelectionChange]
  );

  const getCharOffsetFromMouseEvent = useCallback(
    (e: React.MouseEvent<HTMLTextAreaElement>): number | null => {
      const ta = textareaRef.current;
      if (!ta || !value) return null;
      const rect = ta.getBoundingClientRect();
      const padLeft = 14;
      const padTop = 10;
      const lineH = 24;
      const charW = measureCharWidth();

      const relX = e.clientX - rect.left + ta.scrollLeft - padLeft;
      const relY = e.clientY - rect.top + ta.scrollTop - padTop;
      if (relX < 0 || relY < 0) return null;

      const lineIdx = Math.floor(relY / lineH);
      if (lineIdx < 0 || lineIdx >= lineStartOffsets.length) return null;

      const lineStart = lineStartOffsets[lineIdx];
      const nextLineStart =
        lineIdx + 1 < lineStartOffsets.length ? lineStartOffsets[lineIdx + 1] - 1 : value.length;
      const lineText = value.slice(lineStart, nextLineStart);
      if (!lineText) return null;

      const targetVisualCol = Math.floor(relX / charW);
      let visualCol = 0;
      for (let i = 0; i < lineText.length; i++) {
        const width = lineText[i] === '\t' ? 2 : 1;
        if (targetVisualCol < visualCol + width) {
          return lineStart + i;
        }
        visualCol += width;
      }
      return null;
    },
    [value, lineStartOffsets, measureCharWidth]
  );

  const handleTextareaMouseMove = useCallback(
    (e: React.MouseEvent<HTMLTextAreaElement>) => {
      if (!(e.ctrlKey || e.metaKey) || !database || !onNavigateToDefinition) {
        if (ctrlHoverDef) setCtrlHoverDef(null);
        return;
      }
      const offset = getCharOffsetFromMouseEvent(e);
      if (offset === null) {
        if (ctrlHoverDef) setCtrlHoverDef(null);
        return;
      }
      const def = resolveSqlDefinition(value, offset, database);
      if (!def) {
        if (ctrlHoverDef) setCtrlHoverDef(null);
        return;
      }
      const x = Math.max(12, Math.min(e.clientX + 12, window.innerWidth - 280));
      const y = Math.max(12, e.clientY - 38);
      setCtrlHoverDef({ def, x, y });
    },
    [database, onNavigateToDefinition, ctrlHoverDef, getCharOffsetFromMouseEvent, value]
  );

  const handleTextareaMouseDown = useCallback(
    (e: React.MouseEvent<HTMLTextAreaElement>) => {
      setGotoChip(null);
      if (e.button === 0 && (e.ctrlKey || e.metaKey) && database && onNavigateToDefinition) {
        const offset = getCharOffsetFromMouseEvent(e);
        if (offset !== null) {
          const def = resolveSqlDefinition(value, offset, database);
          if (def) {
            e.preventDefault();
            setCtrlHoverDef(null);
            setAcPopup(null);
            setSigPopup(null);
            onNavigateToDefinition(def);
          }
        }
      }
    },
    [database, onNavigateToDefinition, getCharOffsetFromMouseEvent, value]
  );

  const handleTextareaDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLTextAreaElement>) => {
      if (!database || !onNavigateToDefinition) return;
      const ta = e.currentTarget;
      const offset = getCharOffsetFromMouseEvent(e) ?? ta.selectionStart ?? 0;
      const def = resolveSqlDefinition(value, offset, database);
      if (!def) {
        setGotoChip(null);
        return;
      }
      const coords = computeCaretPopupPosition(value, def.start, 290, 44, true);
      setGotoChip({
        def,
        x: coords.x,
        y: coords.above ? coords.y - 34 : coords.y + 4,
      });
    },
    [database, onNavigateToDefinition, getCharOffsetFromMouseEvent, value, computeCaretPopupPosition]
  );

  const performUndoOrRedo = useCallback(
    (direction: 'undo' | 'redo') => {
      if (readOnly || !onChange) return;
      const stack = getHistory();
      const snap = direction === 'undo' ? stack.undo() : stack.redo();
      if (!snap) return;
      isInternalChangeRef.current = true;
      onChange(snap.value);
      setAcPopup(null);
      setGotoChip(null);
      requestAnimationFrame(() => {
        const ta = textareaRef.current;
        if (!ta) return;
        ta.focus();
        const start = Math.min(snap.selectionStart, snap.value.length);
        const end = Math.min(snap.selectionEnd, snap.value.length);
        ta.setSelectionRange(start, end);
        syncScrollPositions();
        onSelectionChange?.({ start, end });
        updateSignatureHelp(snap.value, start);
      });
    },
    [readOnly, onChange, getHistory, syncScrollPositions, onSelectionChange, updateSignatureHelp]
  );

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const lowerKey = e.key.toLowerCase();

    // Ctrl+Z / Cmd+Z: Undo (#23)
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && lowerKey === 'z' && !readOnly && onChange) {
      e.preventDefault();
      e.stopPropagation();
      performUndoOrRedo('undo');
      return;
    }

    // Ctrl+Y / Ctrl+Shift+Z / Cmd+Shift+Z: Redo (#23)
    if (
      (e.ctrlKey || e.metaKey) &&
      !e.altKey &&
      (lowerKey === 'y' || (e.shiftKey && lowerKey === 'z')) &&
      !readOnly &&
      onChange
    ) {
      e.preventDefault();
      e.stopPropagation();
      performUndoOrRedo('redo');
      return;
    }

    // Shift+Alt+F: Format SQL / PSQL (#16)
    if (e.shiftKey && e.altKey && !e.ctrlKey && !e.metaKey && lowerKey === 'f' && !readOnly && onFormatShortcut) {
      e.preventDefault();
      e.stopPropagation();
      onFormatShortcut();
      return;
    }

    // Ctrl+F / Ctrl+H: Built-in Find & Replace (#25)
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && lowerKey === 'f') {
      e.preventDefault();
      e.stopPropagation();
      openFindBar(false);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && lowerKey === 'h' && !readOnly) {
      e.preventDefault();
      e.stopPropagation();
      openFindBar(true);
      return;
    }

    // Ctrl+Space: Manual IntelliSense Autocomplete trigger
    if ((e.ctrlKey || e.metaKey) && (e.code === 'Space' || e.key === ' ') && !readOnly) {
      e.preventDefault();
      e.stopPropagation();
      const el = e.currentTarget;
      const pos = el.selectionStart ?? value.length;
      triggerAutocomplete(value, pos, true);
      updateSignatureHelp(value, pos);
      return;
    }

    // Keyboard navigation while Autocomplete popup is open
    if (acPopup && acPopup.result.items.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setAcPopup((prev) =>
          prev
            ? {
                ...prev,
                selectedIndex: (prev.selectedIndex + 1) % prev.result.items.length,
              }
            : null
        );
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setAcPopup((prev) =>
          prev
            ? {
                ...prev,
                selectedIndex:
                  (prev.selectedIndex - 1 + prev.result.items.length) % prev.result.items.length,
              }
            : null
        );
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        const chosen = acPopup.result.items[acPopup.selectedIndex] || acPopup.result.items[0];
        if (chosen) acceptCompletion(chosen);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setAcPopup(null);
        return;
      }
      if (
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight' ||
        e.key === 'Home' ||
        e.key === 'End' ||
        e.key === 'PageUp' ||
        e.key === 'PageDown'
      ) {
        setAcPopup(null);
      }
    }

    if (e.key === 'Escape') {
      if (gotoChip) {
        e.preventDefault();
        setGotoChip(null);
        return;
      }
      if (sigPopup) {
        e.preventDefault();
        dismissedSigAnchorRef.current = sigPopup.info.anchorOffset;
        setSigPopup(null);
        return;
      }
      if (findOpen) {
        e.preventDefault();
        closeFindBar();
        return;
      }
    }

    if ((e.key === 'F9' || ((e.ctrlKey || e.metaKey) && e.key === 'Enter')) && onExecuteShortcut) {
      e.preventDefault();
      e.stopPropagation();
      setAcPopup(null);
      setSigPopup(null);
      setGotoChip(null);
      const el = e.currentTarget;
      const sel = { start: el.selectionStart ?? 0, end: el.selectionEnd ?? 0 };
      onSelectionChange?.(sel);
      onExecuteShortcut(sel);
      return;
    }

    if (e.key === 'Tab' && !readOnly && onChange) {
      e.preventDefault();
      const el = e.currentTarget;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const next = value.slice(0, start) + '  ' + value.slice(end);
      const nextCaret = start + 2;
      applyInternalEdit(next, nextCaret, nextCaret, true);
      requestAnimationFrame(() => {
        el.selectionStart = el.selectionEnd = nextCaret;
      });
    }
  };

  const insertSuggestion = (token: string) => {
    if (!onChange || readOnly) return;
    const el = textareaRef.current;
    if (!el) {
      const next = `${value} ${token}`;
      applyInternalEdit(next, next.length, next.length, true);
      return;
    }
    const start = el.selectionStart ?? value.length;
    const end = el.selectionEnd ?? value.length;
    const next = value.slice(0, start) + token + value.slice(end);
    const nextCaret = start + token.length;
    applyInternalEdit(next, nextCaret, nextCaret, true);
    requestAnimationFrame(() => {
      el.focus();
      el.selectionStart = el.selectionEnd = nextCaret;
      updateSignatureHelp(next, nextCaret);
    });
  };

  const hasZeroFindMatches = Boolean(findOpen && findQuery && findMatches.length === 0);

  const renderFindBar = () =>
    findOpen ? (
      <div
        data-testid="sql-find-bar"
        className="flex flex-wrap items-center gap-1.5 px-2.5 py-1.5 bg-slate-100 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 text-xs shrink-0"
      >
        <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
        <input
          ref={findInputRef}
          type="text"
          value={findQuery}
          onChange={(e) => {
            const q = e.target.value;
            setFindQuery(q);
            const nextMatches = findAllTextMatches(value, q, {
              caseSensitive: findCaseSensitive,
              wholeWord: findWholeWord,
            });
            if (nextMatches.length > 0) {
              focusFindMatch(0, nextMatches, false);
            } else {
              setActiveFindIdx(0);
            }
          }}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'f') {
              e.preventDefault();
              e.stopPropagation();
              findInputRef.current?.select();
            } else if (e.key === 'Enter') {
              e.preventDefault();
              focusFindMatch(activeFindIdx + (e.shiftKey ? -1 : 1), findMatches, false);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              closeFindBar();
            }
          }}
          placeholder={isDebugView ? 'Localizar no PSQL...' : 'Localizar no SQL...'}
          aria-label={isDebugView ? 'Localizar no PSQL' : 'Localizar no SQL'}
          className={`w-44 sm:w-52 px-2 py-1 font-mono text-[11px] bg-white dark:bg-slate-950 border rounded focus:outline-none focus:ring-1 ${
            hasZeroFindMatches
              ? 'border-red-400 dark:border-red-500 focus:ring-red-500'
              : 'border-slate-300 dark:border-slate-700 focus:ring-blue-500'
          }`}
        />
        <span
          data-testid="sql-find-counter"
          className={`font-mono text-[11px] min-w-[44px] text-center ${
            hasZeroFindMatches
              ? 'text-red-600 dark:text-red-400 font-semibold'
              : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          {findQuery
            ? findMatches.length > 0
              ? `${Math.min(activeFindIdx + 1, findMatches.length)}/${findMatches.length}`
              : '0/0'
            : '—'}
        </span>
        <button
          type="button"
          onClick={() => {
            const nextCase = !findCaseSensitive;
            setFindCaseSensitive(nextCase);
            const nextMatches = findAllTextMatches(value, findQuery, {
              caseSensitive: nextCase,
              wholeWord: findWholeWord,
            });
            if (nextMatches.length > 0) {
              focusFindMatch(0, nextMatches, false);
            } else {
              setActiveFindIdx(0);
            }
          }}
          title="Diferenciar maiúsculas/minúsculas"
          aria-pressed={findCaseSensitive}
          className={`px-1.5 py-0.5 font-mono text-[11px] rounded border ${
            findCaseSensitive
              ? 'bg-blue-100 dark:bg-blue-900/60 border-blue-400 text-blue-800 dark:text-blue-200 font-semibold'
              : 'border-slate-300 dark:border-slate-700 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          Aa
        </button>
        <button
          type="button"
          onClick={() => {
            const nextWhole = !findWholeWord;
            setFindWholeWord(nextWhole);
            const nextMatches = findAllTextMatches(value, findQuery, {
              caseSensitive: findCaseSensitive,
              wholeWord: nextWhole,
            });
            if (nextMatches.length > 0) {
              focusFindMatch(0, nextMatches, false);
            } else {
              setActiveFindIdx(0);
            }
          }}
          title="Palavra inteira"
          aria-pressed={findWholeWord}
          className={`px-1.5 py-0.5 font-mono text-[11px] rounded border ${
            findWholeWord
              ? 'bg-blue-100 dark:bg-blue-900/60 border-blue-400 text-blue-800 dark:text-blue-200 font-semibold'
              : 'border-slate-300 dark:border-slate-700 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          \b
        </button>
        <button
          type="button"
          disabled={findMatches.length === 0}
          onClick={() => focusFindMatch(activeFindIdx - 1, findMatches, false)}
          title="Ocorrência anterior (Shift+Enter)"
          aria-label="Ocorrência anterior"
          className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-800 disabled:opacity-40"
        >
          <ChevronUp className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          disabled={findMatches.length === 0}
          onClick={() => focusFindMatch(activeFindIdx + 1, findMatches, false)}
          title="Próxima ocorrência (Enter)"
          aria-label="Próxima ocorrência"
          className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-800 disabled:opacity-40"
        >
          <ChevronDown className="w-3.5 h-3.5" />
        </button>

        {!readOnly && (
          <button
            type="button"
            onClick={() => setReplaceOpen((prev) => !prev)}
            title="Alternar substituir (Ctrl+H)"
            className={`px-1.5 py-0.5 text-[11px] rounded border flex items-center gap-1 ${
              replaceOpen
                ? 'bg-blue-100 dark:bg-blue-900/60 border-blue-400 text-blue-800 dark:text-blue-200'
                : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:text-slate-900'
            }`}
          >
            <Replace className="w-3 h-3" />
            Substituir
          </button>
        )}

        {replaceOpen && !readOnly && (
          <>
            <input
              type="text"
              value={replaceQuery}
              onChange={(e) => setReplaceQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleReplaceCurrent();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  closeFindBar();
                }
              }}
              placeholder="Substituir por..."
              className="w-40 px-2 py-1 font-mono text-[11px] bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
            <button
              type="button"
              disabled={findMatches.length === 0}
              onClick={handleReplaceCurrent}
              className="px-2 py-1 text-[11px] font-medium rounded bg-blue-700 hover:bg-blue-800 text-white disabled:opacity-40"
            >
              Trocar
            </button>
            <button
              type="button"
              disabled={findMatches.length === 0}
              onClick={handleReplaceAll}
              className="px-2 py-1 text-[11px] font-medium rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-200/70 dark:hover:bg-slate-700 disabled:opacity-40"
            >
              Tudo ({findMatches.length})
            </button>
          </>
        )}

        <button
          type="button"
          onClick={closeFindBar}
          aria-label="Fechar busca"
          className="ml-auto p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-800"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    ) : null;

  if (isDebugView) {
    const activeHoverEntry = hoverTip ? varLookup.get(hoverTip.key) ?? null : null;
    const formattedHover = activeHoverEntry
      ? formatDebugValue(activeHoverEntry.meta.value, activeHoverEntry.meta.dataType)
      : null;
    activeDebugFindRef.current = null;

    return (
      <div
        ref={containerRef}
        data-sql-code-editor="true"
        tabIndex={0}
        role="region"
        aria-label={ariaLabel}
        className="relative flex flex-col h-full min-h-0 border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden bg-white dark:bg-slate-950 focus:outline-none"
      >
        {renderFindBar()}
        <div
          ref={debugScrollRef}
          onScroll={() => setHoverTip(null)}
          className="flex-1 min-h-0 overflow-auto font-mono text-[13px] leading-6 py-1.5"
          style={{ minHeight, tabSize: 2, fontVariantLigatures: 'none' }}
        >
          {tokenizedLines.map((lineTokens, idx) => {
            const lineNum = idx + 1;
            const hasBp = Boolean(breakpoints?.includes(lineNum));
            const isCurrent = activeLine === lineNum;
            const segments = segmentLineTokensWithMatches(
              lineTokens,
              lineStartOffsets[idx] ?? 0,
              findOpen ? findMatches : [],
              activeFindIdx,
              null,
              occurrenceMatches
            );
            return (
              <div
                key={lineNum}
                ref={isCurrent ? activeLineRef : undefined}
                className={`group flex items-stretch min-w-max ${
                  isCurrent
                    ? 'bg-amber-100/90 dark:bg-amber-900/40'
                    : hasBp
                      ? 'bg-red-50/70 dark:bg-red-950/25'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-900/60'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onToggleBreakpoint?.(lineNum)}
                  title={
                    hasBp
                      ? `Remover breakpoint linha ${lineNum}`
                      : `Definir breakpoint linha ${lineNum}`
                  }
                  aria-label={`Alternar breakpoint linha ${lineNum}`}
                  className={`w-16 shrink-0 select-none px-2 flex items-center justify-between border-r border-slate-200 dark:border-slate-800 text-xs transition-colors cursor-pointer ${
                    isCurrent
                      ? 'bg-amber-200/80 dark:bg-amber-900/70 text-amber-900 dark:text-amber-200 font-bold'
                      : 'bg-slate-50 dark:bg-slate-900 text-slate-400 dark:text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <span className="w-3 flex items-center justify-center">
                    {hasBp ? (
                      <span className="w-2.5 h-2.5 rounded-full bg-red-600 shadow-xs" />
                    ) : isCurrent ? (
                      <span className="text-[10px] text-amber-700 dark:text-amber-300">▶</span>
                    ) : (
                      <span className="w-2 h-2 rounded-full bg-red-400/0 group-hover:bg-red-400/50 transition-colors" />
                    )}
                  </span>
                  <span>{lineNum}</span>
                </button>
                <div data-debug-line={idx} className="px-3.5 whitespace-pre flex-1">
                  {segments.length === 0
                    ? ' '
                    : segments.map((seg, segIdx) => {
                        const match =
                          seg.tokenIndex !== undefined
                            ? resolveHoverVarKey(lineTokens, seg.tokenIndex, varLookup)
                            : null;
                        const baseClass = getSqlTokenClass(seg.tokenType);
                        const hoverClass = match
                          ? `cursor-help rounded-xs underline decoration-dotted decoration-blue-500/65 dark:decoration-sky-400/65 underline-offset-2 transition-colors hover:bg-blue-500/20 dark:hover:bg-sky-400/25 ${
                              match.meta.changed && seg.matchKind === 'none'
                                ? 'bg-amber-200/70 dark:bg-amber-700/40'
                                : ''
                            }`
                          : '';
                        const hoverHandlers = match
                          ? {
                              onMouseEnter: (e: React.MouseEvent<HTMLElement>) =>
                                openTooltip(e.currentTarget, match.key, match.displayName),
                              onMouseLeave: scheduleCloseTooltip,
                            }
                          : {};

                        if (seg.matchKind === 'active' || seg.matchKind === 'match') {
                          const markCls =
                            seg.matchKind === 'active'
                              ? 'bg-amber-400/85 dark:bg-amber-500/75 text-slate-950 dark:text-slate-950 rounded-[2px] ring-1 ring-orange-500/90 px-0'
                              : 'bg-yellow-300/65 dark:bg-yellow-500/35 text-inherit rounded-[2px] px-0';
                          return (
                            <mark
                              key={segIdx}
                              ref={
                                seg.matchKind === 'active' && !activeDebugFindRef.current
                                  ? (el) => {
                                      if (el) activeDebugFindRef.current = el;
                                    }
                                  : undefined
                              }
                              data-find-match={seg.matchKind}
                              {...hoverHandlers}
                              className={`${baseClass} ${markCls} ${hoverClass}`.trim()}
                            >
                              {seg.text}
                            </mark>
                          );
                        }

                        if (seg.matchKind === 'occurrence') {
                          return (
                            <mark
                              key={segIdx}
                              data-occurrence-match="true"
                              {...hoverHandlers}
                              className={`${baseClass} bg-sky-300/40 dark:bg-sky-500/30 text-inherit rounded-[2px] ring-1 ring-sky-500/60 dark:ring-sky-400/55 px-0 ${hoverClass}`.trim()}
                            >
                              {seg.text}
                            </mark>
                          );
                        }

                        const combined = `${baseClass} ${hoverClass}`.trim();
                        if (!combined && !match) {
                          return <React.Fragment key={segIdx}>{seg.text}</React.Fragment>;
                        }
                        return (
                          <span key={segIdx} {...hoverHandlers} className={combined}>
                            {seg.text}
                          </span>
                        );
                      })}
                </div>
              </div>
            );
          })}
        </div>

        {/* Live Debugger Hover DataTip */}
        {hoverTip && activeHoverEntry && formattedHover && (
          <div
            role="tooltip"
            onMouseEnter={cancelCloseTooltip}
            onMouseLeave={scheduleCloseTooltip}
            style={{
              left: hoverTip.x,
              top: hoverTip.y,
              transform: hoverTip.below ? 'none' : 'translateY(-100%)',
            }}
            className="fixed z-50 w-72 max-w-[90vw] rounded-lg border border-slate-200 dark:border-slate-700 bg-white/98 dark:bg-slate-900/98 shadow-xl backdrop-blur-xs text-xs overflow-hidden"
          >
            <div className="px-2.5 py-1.5 bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200/80 dark:border-slate-700/80 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                {activeHoverEntry.meta.kind && (
                  <span
                    className={`px-1.5 py-0.2 rounded text-[9px] font-sans font-bold uppercase tracking-wide shrink-0 ${
                      activeHoverEntry.meta.kind === 'IN'
                        ? 'bg-blue-100 dark:bg-blue-900/70 text-blue-700 dark:text-blue-300'
                        : activeHoverEntry.meta.kind === 'OUT'
                          ? 'bg-emerald-100 dark:bg-emerald-900/70 text-emerald-700 dark:text-emerald-300'
                          : 'bg-violet-100 dark:bg-violet-900/70 text-violet-700 dark:text-violet-300'
                    }`}
                  >
                    {activeHoverEntry.meta.kind}
                  </span>
                )}
                <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {activeHoverEntry.displayName}
                </span>
                {activeHoverEntry.meta.dataType && (
                  <span className="font-mono text-[10px] text-teal-700 dark:text-teal-300 truncate">
                    {activeHoverEntry.meta.dataType}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {activeHoverEntry.meta.changed && (
                  <span className="px-1.5 py-0.2 rounded text-[9px] font-sans font-semibold bg-amber-200/90 dark:bg-amber-800/80 text-amber-900 dark:text-amber-200">
                    alterada
                  </span>
                )}
                <button
                  type="button"
                  title="Copiar valor"
                  aria-label={`Copiar valor de ${activeHoverEntry.displayName}`}
                  onClick={() => {
                    navigator.clipboard
                      ?.writeText(formattedHover.rawCopy)
                      .then(() => {
                        setCopiedTip(true);
                        window.setTimeout(() => setCopiedTip(false), 1200);
                      })
                      .catch(() => {});
                  }}
                  className="p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-700"
                >
                  {copiedTip ? (
                    <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                </button>
              </div>
            </div>
            <div className="px-2.5 py-2 font-mono text-[12px] max-h-36 overflow-auto whitespace-pre-wrap break-all">
              {formattedHover.kind === 'null' ? (
                <span className="italic text-slate-400 dark:text-slate-500">NULL</span>
              ) : formattedHover.kind === 'number' ? (
                <span className="text-orange-600 dark:text-orange-300 font-semibold">
                  {formattedHover.text}
                </span>
              ) : formattedHover.kind === 'boolean' ? (
                <span className="text-purple-600 dark:text-purple-300 font-semibold">
                  {formattedHover.text}
                </span>
              ) : formattedHover.kind === 'string' ? (
                <span className="text-emerald-700 dark:text-emerald-300">
                  {formattedHover.text}
                </span>
              ) : (
                <span className="text-slate-800 dark:text-slate-200">{formattedHover.text}</span>
              )}
            </div>
            {activeHoverEntry.meta.preExecution && (
              <div className="px-2.5 py-1 bg-slate-50/80 dark:bg-slate-800/50 border-t border-slate-100 dark:border-slate-800 text-[10px] text-slate-400">
                Valor de entrada (antes de iniciar o debug)
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  const underlineRange = ctrlHoverDef
    ? { start: ctrlHoverDef.def.start, end: ctrlHoverDef.def.end }
    : null;

  return (
    <div
      ref={containerRef}
      data-sql-code-editor="true"
      className="flex flex-col h-full min-h-0 border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden bg-white dark:bg-slate-950"
    >
      {/* Compact Find & Replace Toolbar (Ctrl+F / Ctrl+H) (#25) */}
      {renderFindBar()}

      <div className="relative flex flex-1 min-h-0 overflow-hidden" style={{ minHeight }}>
        {/* Line Numbers / Breakpoint Gutter */}
        <div
          ref={gutterRef}
          aria-hidden={!onToggleBreakpoint}
          className="w-12 shrink-0 select-none overflow-hidden bg-slate-50 dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 pt-2.5 pb-12 text-right font-mono text-xs leading-6 text-slate-400 dark:text-slate-500"
        >
          {tokenizedLines.map((_, idx) => {
            const lineNum = idx + 1;
            const hasBp = breakpoints?.includes(lineNum);
            const isCurrent = activeLine === lineNum;
            return (
              <div
                key={lineNum}
                className={`px-2 flex items-center justify-end gap-1 ${
                  isCurrent
                    ? 'bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-200 font-semibold'
                    : ''
                }`}
              >
                {onToggleBreakpoint && (
                  <button
                    type="button"
                    aria-label={`Alternar breakpoint linha ${lineNum}`}
                    onClick={() => onToggleBreakpoint(lineNum)}
                    className={`w-2.5 h-2.5 rounded-full transition-colors ${
                      hasBp ? 'bg-red-600' : 'bg-transparent hover:bg-red-400/50'
                    }`}
                  />
                )}
                <span>{lineNum}</span>
              </div>
            );
          })}
        </div>

        {/* Syntax Highlighted Underlay + Synchronized Transparent Textarea */}
        <div className="relative flex-1 min-w-0 h-full overflow-hidden">
          <span
            ref={charMeasureRef}
            aria-hidden="true"
            className="pointer-events-none invisible absolute top-0 left-0 font-mono text-[13px] leading-6 whitespace-pre"
            style={{ fontVariantLigatures: 'none' }}
          >
            MMMMMMMMMM
          </span>
          <pre
            ref={preRef}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 m-0 overflow-hidden px-3.5 py-2.5 font-mono text-[13px] leading-6 whitespace-pre"
            style={{
              tabSize: 2,
              fontVariantLigatures: 'none',
              paddingBottom: '48px',
              paddingRight: '48px',
            }}
          >
            {value.length === 0 && placeholder ? (
              <span className="text-slate-400 dark:text-slate-500">{placeholder}</span>
            ) : (
              <>
                {tokenizedLines.map((lineTokens, lineIdx) => {
                  const segments = segmentLineTokensWithMatches(
                    lineTokens,
                    lineStartOffsets[lineIdx] ?? 0,
                    findOpen ? findMatches : [],
                    activeFindIdx,
                    underlineRange,
                    occurrenceMatches
                  );
                  return (
                    <React.Fragment key={lineIdx}>
                      {segments.map((seg, segIdx) => {
                        const baseCls = getSqlTokenClass(seg.tokenType);
                        const linkCls = seg.isUnderline
                          ? 'underline decoration-2 decoration-blue-600 dark:decoration-sky-400 underline-offset-2 text-blue-700 dark:text-sky-300'
                          : '';
                        if (seg.matchKind === 'active' || seg.matchKind === 'match') {
                          const markCls =
                            seg.matchKind === 'active'
                              ? 'bg-amber-400/85 dark:bg-amber-500/75 text-slate-950 dark:text-slate-950 rounded-[2px] ring-1 ring-orange-500/90 px-0'
                              : 'bg-yellow-300/65 dark:bg-yellow-500/35 text-inherit rounded-[2px] px-0';
                          return (
                            <mark
                              key={segIdx}
                              data-find-match={seg.matchKind}
                              className={`${baseCls} ${markCls} ${linkCls}`.trim()}
                            >
                              {seg.text}
                            </mark>
                          );
                        }
                        if (seg.matchKind === 'occurrence') {
                          return (
                            <mark
                              key={segIdx}
                              data-occurrence-match="true"
                              className={`${baseCls} bg-sky-300/40 dark:bg-sky-500/30 text-inherit rounded-[2px] ring-1 ring-sky-500/60 dark:ring-sky-400/55 px-0 ${linkCls}`.trim()}
                            >
                              {seg.text}
                            </mark>
                          );
                        }
                        const combined = `${baseCls} ${linkCls}`.trim();
                        return combined ? (
                          <span key={segIdx} className={combined}>
                            {seg.text}
                          </span>
                        ) : (
                          <React.Fragment key={segIdx}>{seg.text}</React.Fragment>
                        );
                      })}
                      {lineIdx < tokenizedLines.length - 1 ? '\n' : ' '}
                    </React.Fragment>
                  );
                })}
              </>
            )}
          </pre>

          <textarea
            ref={textareaRef}
            value={value}
            onChange={(e) => {
              const nextVal = e.target.value;
              const nextPos = e.currentTarget.selectionStart ?? nextVal.length;
              setGotoChip(null);
              setSelectionRange({ start: nextPos, end: nextPos });
              applyInternalEdit(nextVal, nextPos, nextPos, false);
              onSelectionChange?.({ start: nextPos, end: nextPos });
              triggerAutocomplete(nextVal, nextPos, false);
              updateSignatureHelp(nextVal, nextPos);
            }}
            onScroll={() => {
              syncScrollPositions();
              setAcPopup(null);
              setSigPopup(null);
              setCtrlHoverDef(null);
              setGotoChip(null);
            }}
            onKeyDown={handleKeyDown}
            onSelect={(e) => {
              reportSelection(e.currentTarget);
              updateSignatureHelp(value, e.currentTarget.selectionStart ?? 0);
            }}
            onKeyUp={(e) => {
              reportSelection(e.currentTarget);
              updateSignatureHelp(value, e.currentTarget.selectionStart ?? 0);
            }}
            onMouseMove={handleTextareaMouseMove}
            onMouseLeave={() => setCtrlHoverDef(null)}
            onMouseDown={handleTextareaMouseDown}
            onMouseUp={(e) => reportSelection(e.currentTarget)}
            onDoubleClick={handleTextareaDoubleClick}
            onClick={(e) => {
              reportSelection(e.currentTarget);
              setAcPopup(null);
              updateSignatureHelp(value, e.currentTarget.selectionStart ?? 0);
            }}
            onBlur={() => {
              setAcPopup(null);
              setSigPopup(null);
              setCtrlHoverDef(null);
              setGotoChip(null);
            }}
            readOnly={readOnly}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            aria-label={ariaLabel}
            aria-placeholder={placeholder}
            style={{ tabSize: 2, fontVariantLigatures: 'none' }}
            className={`sql-code relative z-10 w-full h-full resize-none bg-transparent px-3.5 py-2.5 font-mono text-[13px] leading-6 text-transparent caret-blue-600 dark:caret-sky-400 selection:bg-blue-500/25 dark:selection:bg-sky-400/25 focus:outline-none whitespace-pre overflow-auto ${
              ctrlHeld && ctrlHoverDef ? 'cursor-pointer' : ''
            }`}
          />
        </div>
      </div>

      {/* Floating Procedure / Function Signature Help Tooltip (#22) */}
      {sigPopup && !readOnly && (
        <div
          role="status"
          data-testid="sql-signature-help"
          style={{
            position: 'fixed',
            left: sigPopup.x,
            top: sigPopup.y,
            transform: sigPopup.above ? 'translateY(-100%)' : undefined,
            zIndex: 58,
          }}
          className="pointer-events-none max-w-[min(520px,calc(100vw-24px))] rounded-lg border border-slate-300 dark:border-slate-700 bg-white/98 dark:bg-slate-900/98 shadow-xl backdrop-blur-xs text-xs overflow-hidden"
        >
          <div className="px-2.5 py-1.5 font-mono text-[12px] leading-5 flex flex-wrap items-baseline gap-y-0.5 text-slate-800 dark:text-slate-100">
            <span
              className={`mr-1.5 px-1 py-0.2 rounded text-[9px] font-sans font-bold uppercase tracking-wide shrink-0 ${
                sigPopup.info.kind === 'PROCEDURE'
                  ? 'bg-violet-100 text-violet-800 dark:bg-violet-900/70 dark:text-violet-300'
                  : 'bg-amber-100 text-amber-800 dark:bg-amber-900/70 dark:text-amber-300'
              }`}
            >
              {sigPopup.info.kind === 'PROCEDURE' ? 'PROC' : 'FN'}
            </span>
            <span className="font-semibold text-slate-900 dark:text-white">
              {sigPopup.info.name}
            </span>
            <span className="text-slate-400">(</span>
            {sigPopup.info.inputParams.length === 0 ? (
              <span className="italic text-slate-400 text-[11px]">sem parâmetros de entrada</span>
            ) : (
              sigPopup.info.inputParams.map((p, idx) => {
                const isActive = idx === sigPopup.info.activeParamIndex;
                return (
                  <React.Fragment key={`${p.name}-${idx}`}>
                    {idx > 0 && <span className="text-slate-400 mr-1.5">,</span>}
                    <span
                      data-sig-param-active={isActive ? 'true' : 'false'}
                      className={
                        isActive
                          ? 'px-1 rounded bg-blue-100 dark:bg-blue-900/70 text-blue-900 dark:text-sky-200 font-bold underline decoration-blue-500/70 underline-offset-2'
                          : 'text-slate-700 dark:text-slate-300'
                      }
                    >
                      {p.name}{' '}
                      <span
                        className={
                          isActive
                            ? 'text-blue-700 dark:text-sky-300 font-semibold'
                            : 'text-teal-700 dark:text-teal-400'
                        }
                      >
                        {p.dataType}
                      </span>
                      {p.defaultValue ? (
                        <span className="text-slate-400"> = {p.defaultValue}</span>
                      ) : null}
                    </span>
                  </React.Fragment>
                );
              })
            )}
            <span className="text-slate-400">)</span>
          </div>
          {(sigPopup.info.outputParams.length > 0 || sigPopup.info.returnType) && (
            <div className="px-2.5 py-1 bg-slate-50 dark:bg-slate-950/90 border-t border-slate-200/80 dark:border-slate-800 font-mono text-[11px] text-slate-600 dark:text-slate-400 flex flex-wrap items-center gap-x-1">
              {sigPopup.info.outputParams.length > 0 ? (
                <>
                  <span className="text-[10px] font-sans font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
                    RETURNS
                  </span>
                  <span>
                    (
                    {sigPopup.info.outputParams
                      .map((o) => `${o.name} ${o.dataType}`)
                      .join(', ')}
                    )
                  </span>
                </>
              ) : (
                <>
                  <span className="text-[10px] font-sans font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-400">
                    RETORNA
                  </span>
                  <span>{sigPopup.info.returnType}</span>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* Ctrl+Hover Go-to-Definition Tooltip (#26) */}
      {ctrlHeld && ctrlHoverDef && onNavigateToDefinition && (
        <div
          data-testid="sql-ctrl-hover-tip"
          style={{
            position: 'fixed',
            left: ctrlHoverDef.x,
            top: ctrlHoverDef.y,
            zIndex: 62,
          }}
          className="pointer-events-none px-2.5 py-1 rounded-md border border-blue-300 dark:border-sky-700 bg-slate-900/95 text-white shadow-lg text-[11px] flex items-center gap-1.5"
        >
          <span className="px-1 py-0.2 rounded bg-blue-600/80 font-mono text-[9px] font-bold uppercase">
            {ctrlHoverDef.def.label}
          </span>
          <span className="font-mono font-semibold">{ctrlHoverDef.def.name}</span>
          {ctrlHoverDef.def.detail && (
            <span className="text-slate-300 font-mono text-[10px]">
              ({ctrlHoverDef.def.detail})
            </span>
          )}
          <span className="text-sky-300 text-[10px] ml-1">· Ctrl+Clique</span>
        </div>
      )}

      {/* Non-breaking Double-Click Go-to-Definition Chip (#26) */}
      {gotoChip && onNavigateToDefinition && (
        <button
          type="button"
          data-testid="sql-goto-chip"
          style={{
            position: 'fixed',
            left: gotoChip.x,
            top: Math.max(12, gotoChip.y),
            zIndex: 62,
          }}
          onMouseDown={(e) => {
            e.preventDefault();
            const target = gotoChip.def;
            setGotoChip(null);
            onNavigateToDefinition(target);
          }}
          className="px-2.5 py-1 rounded-md border border-blue-300 dark:border-sky-700 bg-white dark:bg-slate-900 hover:bg-blue-50 dark:hover:bg-slate-800 text-blue-700 dark:text-sky-300 shadow-lg text-[11px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
        >
          <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
          <span>
            Ir para definição:{' '}
            <strong className="font-mono">{gotoChip.def.name}</strong>
          </span>
          <span className="text-[10px] text-slate-400">({gotoChip.def.label})</span>
        </button>
      )}

      {/* Floating IntelliSense Autocomplete Popup */}
      {acPopup && acPopup.result.items.length > 0 && !readOnly && (
        <div
          role="listbox"
          aria-label="Sugestões de código SQL"
          style={{
            position: 'fixed',
            left: acPopup.x,
            top: acPopup.y,
            transform: acPopup.above ? 'translateY(-100%)' : undefined,
            zIndex: 60,
          }}
          className="w-[352px] max-w-[calc(100vw-24px)] rounded-lg border border-slate-300 dark:border-slate-700 bg-white/98 dark:bg-slate-900/98 shadow-2xl backdrop-blur-xs overflow-hidden text-xs"
        >
          <div className="px-2.5 py-1 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-[10px]">
            <span className="font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1 truncate">
              <Sparkles className="w-3 h-3 text-blue-600 dark:text-sky-400 shrink-0" />
              {acPopup.result.qualifier
                ? `Colunas de ${acPopup.result.qualifier}`
                : acPopup.result.context === 'TABLE'
                  ? 'Tabelas & Views'
                  : acPopup.result.context === 'PROCEDURE'
                    ? 'Procedures'
                    : 'Sugestões Firebird SQL'}
            </span>
            <span className="text-slate-400 font-mono shrink-0">Tab/Enter · Esc</span>
          </div>
          <div className="max-h-[220px] overflow-y-auto py-1">
            {acPopup.result.items.map((item, idx) => {
              const badge = COMPLETION_KIND_BADGE[item.kind];
              const isSelected = idx === acPopup.selectedIndex;
              return (
                <button
                  key={`${item.kind}:${item.label}:${idx}`}
                  ref={(el) => {
                    acItemRefs.current[idx] = el;
                  }}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onMouseEnter={() =>
                    setAcPopup((prev) => (prev ? { ...prev, selectedIndex: idx } : null))
                  }
                  onMouseDown={(e) => {
                    e.preventDefault();
                    acceptCompletion(item);
                  }}
                  className={`w-full px-2.5 py-1 text-left flex items-center justify-between gap-2 transition-colors ${
                    isSelected
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <span className="flex items-center gap-1.5 min-w-0">
                    <span
                      className={`px-1 py-0.5 rounded font-mono text-[9px] font-bold shrink-0 ${
                        isSelected ? 'bg-white/20 text-white' : badge.cls
                      }`}
                    >
                      {badge.tag}
                    </span>
                    <span className="font-mono text-[12px] font-medium truncate">
                      {item.label}
                    </span>
                    {item.isPrimaryKey && (
                      <KeyRound
                        className={`w-3 h-3 shrink-0 ${
                          isSelected ? 'text-amber-200' : 'text-amber-500'
                        }`}
                      />
                    )}
                  </span>
                  {item.detail && (
                    <span
                      className={`font-mono text-[10px] truncate max-w-[145px] shrink-0 ${
                        isSelected ? 'text-blue-100' : 'text-slate-400 dark:text-slate-500'
                      }`}
                    >
                      {item.detail}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Optional Quick Autocomplete Token Bar */}
      {suggestions && suggestions.length > 0 && !readOnly && (
        <div className="flex items-center justify-between gap-2 px-3 py-1.5 bg-slate-50 dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 text-xs">
          <div className="flex items-center gap-1.5 overflow-x-auto min-w-0">
            <span className="text-slate-500 dark:text-slate-400 shrink-0 mr-1">Inserir:</span>
            {suggestions.slice(0, 12).map((tok) => (
              <button
                key={tok}
                type="button"
                onClick={() => insertSuggestion(tok)}
                className="px-2 py-0.5 rounded font-mono text-[11px] text-slate-700 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              >
                {tok}
              </button>
            ))}
          </div>
          <span className="hidden lg:inline font-mono text-[10px] text-slate-400 shrink-0">
            Ctrl+Espaço · Ctrl+F · Ctrl+Z · Ctrl+Clique
          </span>
        </div>
      )}
    </div>
  );
};
