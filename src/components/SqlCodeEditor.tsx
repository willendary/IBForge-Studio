import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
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
import { FirebirdDatabase } from '../engine/types';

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
}

interface AutocompletePopupState {
  result: SqlCompletionResult;
  x: number;
  y: number;
  above: boolean;
  selectedIndex: number;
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

function findAllMatches(
  text: string,
  query: string,
  caseSensitive: boolean
): { start: number; end: number }[] {
  if (!query) return [];
  const haystack = caseSensitive ? text : text.toLowerCase();
  const needle = caseSensitive ? query : query.toLowerCase();
  const matches: { start: number; end: number }[] = [];
  let pos = 0;
  while (pos <= haystack.length - needle.length) {
    const idx = haystack.indexOf(needle, pos);
    if (idx === -1) break;
    matches.push({ start: idx, end: idx + needle.length });
    pos = idx + Math.max(1, needle.length);
    if (matches.length >= 2000) break;
  }
  return matches;
}

interface HoverTipState {
  key: string;
  displayName: string;
  x: number;
  y: number;
  below: boolean;
}

function formatDebugValue(val: unknown): { text: string; kind: 'null' | 'number' | 'boolean' | 'string' | 'other'; rawCopy: string } {
  if (val === null || val === undefined) {
    return { text: 'NULL', kind: 'null', rawCopy: 'NULL' };
  }
  if (typeof val === 'number') {
    return { text: String(val), kind: 'number', rawCopy: String(val) };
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
}) => {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const preRef = useRef<HTMLPreElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const activeLineRef = useRef<HTMLDivElement>(null);
  const charMeasureRef = useRef<HTMLSpanElement>(null);
  const acItemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const findInputRef = useRef<HTMLInputElement>(null);
  const closeTipTimerRef = useRef<number | null>(null);
  const [hoverTip, setHoverTip] = useState<HoverTipState | null>(null);
  const [copiedTip, setCopiedTip] = useState(false);

  // Floating IntelliSense autocomplete state
  const [acPopup, setAcPopup] = useState<AutocompletePopupState | null>(null);

  // Built-in Find & Replace (Ctrl+F / Ctrl+H)
  const [findOpen, setFindOpen] = useState(false);
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [replaceQuery, setReplaceQuery] = useState('');
  const [findCaseSensitive, setFindCaseSensitive] = useState(false);
  const [activeFindIdx, setActiveFindIdx] = useState(0);

  const findMatches = useMemo(
    () => (findOpen && findQuery ? findAllMatches(value, findQuery, findCaseSensitive) : []),
    [findOpen, findQuery, value, findCaseSensitive]
  );

  useEffect(() => {
    if (activeFindIdx >= findMatches.length && findMatches.length > 0) {
      setActiveFindIdx(0);
    }
  }, [activeFindIdx, findMatches.length]);

  useEffect(() => {
    if (!acPopup) return;
    const itemEl = acItemRefs.current[acPopup.selectedIndex];
    itemEl?.scrollIntoView({ block: 'nearest' });
  }, [acPopup]);

  const computeCaretPopupPosition = useCallback((text: string, pos: number) => {
    const ta = textareaRef.current;
    if (!ta) return { x: 80, y: 120, above: false };
    const taRect = ta.getBoundingClientRect();
    const before = text.slice(0, pos);
    const lines = before.split('\n');
    const lineIdx = lines.length - 1;
    const colExpanded = lines[lineIdx].replace(/\t/g, '  ').length;
    const measuredTen = charMeasureRef.current?.getBoundingClientRect().width;
    const charW = measuredTen && measuredTen > 20 ? measuredTen / 10 : 7.82;
    const lineH = 24;
    const padLeft = 14;
    const padTop = 10;
    const popupW = 352;
    const popupMaxH = 256;

    const rawX = taRect.left + padLeft + colExpanded * charW - ta.scrollLeft;
    const clampedX = Math.max(12, Math.min(rawX, window.innerWidth - popupW - 12));
    const belowY = taRect.top + padTop + (lineIdx + 1) * lineH - ta.scrollTop + 2;
    const fitsBelow = belowY + popupMaxH <= window.innerHeight - 10;
    const above = !fitsBelow && belowY - lineH > 220;
    const y = above ? Math.max(12, belowY - lineH - 4) : Math.min(belowY, window.innerHeight - 60);
    return { x: clampedX, y, above };
  }, []);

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
      onChange(next);
      setAcPopup(null);
      requestAnimationFrame(() => {
        const ta = textareaRef.current;
        if (!ta) return;
        ta.focus();
        ta.selectionStart = ta.selectionEnd = nextCaret;
        onSelectionChange?.({ start: nextCaret, end: nextCaret });
      });
    },
    [acPopup, onChange, readOnly, value, onSelectionChange]
  );

  const focusFindMatch = useCallback(
    (matchIndex: number, list = findMatches) => {
      const ta = textareaRef.current;
      if (!ta || list.length === 0) return;
      const wrapped = ((matchIndex % list.length) + list.length) % list.length;
      const target = list[wrapped];
      setActiveFindIdx(wrapped);
      const lineIdx = value.slice(0, target.start).split('\n').length - 1;
      const desiredScroll = Math.max(0, lineIdx * 24 - ta.clientHeight / 2 + 24);
      ta.scrollTop = desiredScroll;
      syncScrollPositions();
      ta.setSelectionRange(target.start, target.end);
      onSelectionChange?.({ start: target.start, end: target.end });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [findMatches, value, onSelectionChange]
  );

  const openFindBar = useCallback(
    (withReplace: boolean) => {
      setAcPopup(null);
      const ta = textareaRef.current;
      if (ta) {
        const s = ta.selectionStart ?? 0;
        const e = ta.selectionEnd ?? 0;
        if (e > s) {
          const selected = value.slice(s, e);
          if (!selected.includes('\n') && selected.length <= 120) {
            setFindQuery(selected);
            setActiveFindIdx(0);
          }
        }
      }
      setFindOpen(true);
      setReplaceOpen(withReplace && !readOnly);
      requestAnimationFrame(() => {
        findInputRef.current?.focus();
        findInputRef.current?.select();
      });
    },
    [value, readOnly]
  );

  const handleReplaceCurrent = useCallback(() => {
    if (readOnly || !onChange || findMatches.length === 0) return;
    const target = findMatches[Math.min(activeFindIdx, findMatches.length - 1)];
    if (!target) return;
    const next = value.slice(0, target.start) + replaceQuery + value.slice(target.end);
    onChange(next);
    const nextMatches = findAllMatches(next, findQuery, findCaseSensitive);
    if (nextMatches.length > 0) {
      const nextIdx = nextMatches.findIndex((m) => m.start >= target.start + replaceQuery.length);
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
  }, [readOnly, onChange, findMatches, activeFindIdx, value, replaceQuery, findQuery, findCaseSensitive]);

  const handleReplaceAll = useCallback(() => {
    if (readOnly || !onChange || findMatches.length === 0) return;
    let out = '';
    let last = 0;
    for (const m of findMatches) {
      out += value.slice(last, m.start) + replaceQuery;
      last = m.end;
    }
    out += value.slice(last);
    onChange(out);
    setActiveFindIdx(0);
  }, [readOnly, onChange, findMatches, value, replaceQuery]);

  const tokenizedLines = useMemo(() => tokenizeSqlByLine(value), [value]);
  const isDebugView = Boolean(readOnly && (onToggleBreakpoint || activeLine !== undefined));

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

  useEffect(() => {
    return () => {
      if (closeTipTimerRef.current !== null) {
        window.clearTimeout(closeTipTimerRef.current);
      }
    };
  }, []);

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
      onSelectionChange?.({
        start: el.selectionStart ?? 0,
        end: el.selectionEnd ?? 0,
      });
    },
    [onSelectionChange]
  );

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Ctrl+F / Ctrl+H: Built-in Find & Replace
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      e.stopPropagation();
      openFindBar(false);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'h' && !readOnly) {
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
      triggerAutocomplete(value, el.selectionStart ?? value.length, true);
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

    if (e.key === 'Escape' && findOpen) {
      e.preventDefault();
      setFindOpen(false);
      return;
    }

    if ((e.key === 'F9' || ((e.ctrlKey || e.metaKey) && e.key === 'Enter')) && onExecuteShortcut) {
      e.preventDefault();
      e.stopPropagation();
      setAcPopup(null);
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
      onChange(next);
      requestAnimationFrame(() => {
        el.selectionStart = el.selectionEnd = start + 2;
      });
    }
  };

  const insertSuggestion = (token: string) => {
    if (!onChange || readOnly) return;
    const el = textareaRef.current;
    if (!el) {
      onChange(`${value} ${token}`);
      return;
    }
    const start = el.selectionStart ?? value.length;
    const end = el.selectionEnd ?? value.length;
    const next = value.slice(0, start) + token + value.slice(end);
    onChange(next);
    requestAnimationFrame(() => {
      el.focus();
      el.selectionStart = el.selectionEnd = start + token.length;
    });
  };

  if (isDebugView) {
    const activeHoverEntry = hoverTip ? varLookup.get(hoverTip.key) ?? null : null;
    const formattedHover = activeHoverEntry ? formatDebugValue(activeHoverEntry.meta.value) : null;

    return (
      <div
        role="region"
        aria-label={ariaLabel}
        className="relative flex flex-col h-full min-h-0 border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden bg-white dark:bg-slate-950"
      >
        <div
          onScroll={() => setHoverTip(null)}
          className="flex-1 min-h-0 overflow-auto font-mono text-[13px] leading-6 py-1.5"
          style={{ minHeight, tabSize: 2, fontVariantLigatures: 'none' }}
        >
          {tokenizedLines.map((lineTokens, idx) => {
            const lineNum = idx + 1;
            const hasBp = Boolean(breakpoints?.includes(lineNum));
            const isCurrent = activeLine === lineNum;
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
                  title={hasBp ? `Remover breakpoint linha ${lineNum}` : `Definir breakpoint linha ${lineNum}`}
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
                <div className="px-3.5 whitespace-pre flex-1">
                  {lineTokens.length === 0
                    ? ' '
                    : lineTokens.map((tok, tIdx) => {
                        const match = resolveHoverVarKey(lineTokens, tIdx, varLookup);
                        const baseClass = getSqlTokenClass(tok.type);
                        if (!match) {
                          return baseClass ? (
                            <span key={tIdx} className={baseClass}>
                              {tok.value}
                            </span>
                          ) : (
                            <React.Fragment key={tIdx}>{tok.value}</React.Fragment>
                          );
                        }
                        return (
                          <span
                            key={tIdx}
                            onMouseEnter={(e) =>
                              openTooltip(e.currentTarget, match.key, match.displayName)
                            }
                            onMouseLeave={scheduleCloseTooltip}
                            className={`${baseClass} cursor-help rounded-xs underline decoration-dotted decoration-blue-500/65 dark:decoration-sky-400/65 underline-offset-2 transition-colors hover:bg-blue-500/20 dark:hover:bg-sky-400/25 ${
                              match.meta.changed
                                ? 'bg-amber-200/70 dark:bg-amber-700/40'
                                : ''
                            }`}
                          >
                            {tok.value}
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

  return (
    <div className="flex flex-col h-full min-h-0 border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden bg-white dark:bg-slate-950">
      {/* Compact Find & Replace Toolbar (Ctrl+F / Ctrl+H) */}
      {findOpen && (
        <div className="flex flex-wrap items-center gap-1.5 px-2.5 py-1.5 bg-slate-100 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 text-xs shrink-0">
          <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <input
            ref={findInputRef}
            type="text"
            value={findQuery}
            onChange={(e) => {
              const q = e.target.value;
              setFindQuery(q);
              const nextMatches = findAllMatches(value, q, findCaseSensitive);
              if (nextMatches.length > 0) {
                focusFindMatch(0, nextMatches);
              } else {
                setActiveFindIdx(0);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                focusFindMatch(activeFindIdx + (e.shiftKey ? -1 : 1));
              } else if (e.key === 'Escape') {
                e.preventDefault();
                setFindOpen(false);
                textareaRef.current?.focus();
              }
            }}
            placeholder="Localizar no SQL..."
            className="w-44 sm:w-52 px-2 py-1 font-mono text-[11px] bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
          <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 min-w-[44px] text-center">
            {findQuery ? (findMatches.length > 0 ? `${activeFindIdx + 1}/${findMatches.length}` : '0') : '—'}
          </span>
          <button
            type="button"
            onClick={() => setFindCaseSensitive((prev) => !prev)}
            title="Diferenciar maiúsculas/minúsculas"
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
            disabled={findMatches.length === 0}
            onClick={() => focusFindMatch(activeFindIdx - 1)}
            title="Ocorrência anterior (Shift+Enter)"
            className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-800 disabled:opacity-40"
          >
            <ChevronUp className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={findMatches.length === 0}
            onClick={() => focusFindMatch(activeFindIdx + 1)}
            title="Próxima ocorrência (Enter)"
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
                    setFindOpen(false);
                    textareaRef.current?.focus();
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
            onClick={() => {
              setFindOpen(false);
              textareaRef.current?.focus();
            }}
            aria-label="Fechar busca"
            className="ml-auto p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-800"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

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
                {tokenizedLines.map((lineTokens, lineIdx) => (
                  <React.Fragment key={lineIdx}>
                    {lineTokens.map((tok, tokIdx) => {
                      const cls = getSqlTokenClass(tok.type);
                      return cls ? (
                        <span key={tokIdx} className={cls}>
                          {tok.value}
                        </span>
                      ) : (
                        <React.Fragment key={tokIdx}>{tok.value}</React.Fragment>
                      );
                    })}
                    {lineIdx < tokenizedLines.length - 1 ? '\n' : ' '}
                  </React.Fragment>
                ))}
              </>
            )}
          </pre>

          <textarea
            ref={textareaRef}
            value={value}
            onChange={(e) => {
              const nextVal = e.target.value;
              const nextPos = e.currentTarget.selectionStart ?? nextVal.length;
              onChange?.(nextVal);
              reportSelection(e.currentTarget);
              triggerAutocomplete(nextVal, nextPos, false);
            }}
            onScroll={() => {
              syncScrollPositions();
              setAcPopup(null);
            }}
            onKeyDown={handleKeyDown}
            onSelect={(e) => reportSelection(e.currentTarget)}
            onKeyUp={(e) => reportSelection(e.currentTarget)}
            onMouseUp={(e) => reportSelection(e.currentTarget)}
            onClick={(e) => {
              reportSelection(e.currentTarget);
              setAcPopup(null);
            }}
            onBlur={() => setAcPopup(null)}
            readOnly={readOnly}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            aria-label={ariaLabel}
            aria-placeholder={placeholder}
            style={{ tabSize: 2, fontVariantLigatures: 'none' }}
            className="sql-code relative z-10 w-full h-full resize-none bg-transparent px-3.5 py-2.5 font-mono text-[13px] leading-6 text-transparent caret-blue-600 dark:caret-sky-400 selection:bg-blue-500/25 dark:selection:bg-sky-400/25 focus:outline-none whitespace-pre overflow-auto"
          />
        </div>
      </div>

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
            Ctrl+Espaço sugestões · Ctrl+F buscar
          </span>
        </div>
      )}
    </div>
  );
};
