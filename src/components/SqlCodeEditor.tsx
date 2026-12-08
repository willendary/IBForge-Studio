import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { getSqlTokenClass, SqlToken, tokenizeSqlByLine } from '../engine/sqlHighlighter';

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
}) => {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const preRef = useRef<HTMLPreElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const activeLineRef = useRef<HTMLDivElement>(null);
  const closeTipTimerRef = useRef<number | null>(null);
  const [hoverTip, setHoverTip] = useState<HoverTipState | null>(null);
  const [copiedTip, setCopiedTip] = useState(false);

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
    if ((e.key === 'F9' || ((e.ctrlKey || e.metaKey) && e.key === 'Enter')) && onExecuteShortcut) {
      e.preventDefault();
      e.stopPropagation();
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
              onChange?.(e.target.value);
              reportSelection(e.currentTarget);
            }}
            onScroll={syncScrollPositions}
            onKeyDown={handleKeyDown}
            onSelect={(e) => reportSelection(e.currentTarget)}
            onKeyUp={(e) => reportSelection(e.currentTarget)}
            onMouseUp={(e) => reportSelection(e.currentTarget)}
            onClick={(e) => reportSelection(e.currentTarget)}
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

      {/* Optional Quick Autocomplete Token Bar */}
      {suggestions && suggestions.length > 0 && !readOnly && (
        <div className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-50 dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 overflow-x-auto text-xs">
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
      )}
    </div>
  );
};
