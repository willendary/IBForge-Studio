import React, { useEffect, useMemo, useRef } from 'react';

interface SqlCodeEditorProps {
  value: string;
  onChange?: (next: string) => void;
  readOnly?: boolean;
  onExecuteShortcut?: () => void;
  placeholder?: string;
  ariaLabel?: string;
  minHeight?: string;
  activeLine?: number;
  breakpoints?: number[];
  onToggleBreakpoint?: (lineNumber: number) => void;
  suggestions?: string[];
}

export const SqlCodeEditor: React.FC<SqlCodeEditorProps> = ({
  value,
  onChange,
  readOnly = false,
  onExecuteShortcut,
  placeholder,
  ariaLabel = 'Editor de código SQL',
  minHeight = '180px',
  activeLine,
  breakpoints,
  onToggleBreakpoint,
  suggestions,
}) => {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const activeLineRef = useRef<HTMLDivElement>(null);

  const lines = useMemo(() => value.split('\n'), [value]);
  const isDebugView = Boolean(readOnly && (onToggleBreakpoint || activeLine !== undefined));

  useEffect(() => {
    if (isDebugView && activeLine && activeLineRef.current) {
      activeLineRef.current.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }, [isDebugView, activeLine]);

  const handleScroll = () => {
    if (textareaRef.current && gutterRef.current) {
      gutterRef.current.scrollTop = textareaRef.current.scrollTop;
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.key === 'F9' || ((e.ctrlKey || e.metaKey) && e.key === 'Enter')) && onExecuteShortcut) {
      e.preventDefault();
      onExecuteShortcut();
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
    return (
      <div
        role="region"
        aria-label={ariaLabel}
        className="flex flex-col h-full min-h-0 border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden bg-white dark:bg-slate-950"
      >
        <div
          className="flex-1 min-h-0 overflow-auto font-mono text-[13px] leading-6 py-1.5"
          style={{ minHeight }}
        >
          {lines.map((lineText, idx) => {
            const lineNum = idx + 1;
            const hasBp = Boolean(breakpoints?.includes(lineNum));
            const isCurrent = activeLine === lineNum;
            return (
              <div
                key={lineNum}
                ref={isCurrent ? activeLineRef : undefined}
                className={`group flex items-stretch min-w-max ${
                  isCurrent
                    ? 'bg-amber-100/90 dark:bg-amber-900/40 text-slate-950 dark:text-amber-50'
                    : hasBp
                      ? 'bg-red-50/70 dark:bg-red-950/25 text-slate-900 dark:text-slate-100'
                      : 'text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-900/60'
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
                  {lineText || ' '}
                </div>
              </div>
            );
          })}
        </div>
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
          className="w-12 shrink-0 select-none overflow-hidden bg-slate-50 dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 py-2.5 text-right font-mono text-xs leading-6 text-slate-400 dark:text-slate-500"
        >
          {lines.map((_, idx) => {
            const lineNum = idx + 1;
            const hasBp = breakpoints?.includes(lineNum);
            const isCurrent = activeLine === lineNum;
            if (isDebugView) {
    return (
      <div
        role="region"
        aria-label={ariaLabel}
        className="flex flex-col h-full min-h-0 border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden bg-white dark:bg-slate-950"
      >
        <div
          className="flex-1 min-h-0 overflow-auto font-mono text-[13px] leading-6 py-1.5"
          style={{ minHeight }}
        >
          {lines.map((lineText, idx) => {
            const lineNum = idx + 1;
            const hasBp = Boolean(breakpoints?.includes(lineNum));
            const isCurrent = activeLine === lineNum;
            return (
              <div
                key={lineNum}
                ref={isCurrent ? activeLineRef : undefined}
                className={`group flex items-stretch min-w-max ${
                  isCurrent
                    ? 'bg-amber-100/90 dark:bg-amber-900/40 text-slate-950 dark:text-amber-50'
                    : hasBp
                      ? 'bg-red-50/70 dark:bg-red-950/25 text-slate-900 dark:text-slate-100'
                      : 'text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-900/60'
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
                  {lineText || ' '}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  return (
              <div
                key={lineNum}
                className={`px-2 flex items-center justify-end gap-1 ${
                  isCurrent ? 'bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-200 font-semibold' : ''
                }`}
              >
                {onToggleBreakpoint && (
                  <button
                    type="button"
                    aria-label={`Alternar breakpoint linha ${lineNum}`}
                    onClick={() => onToggleBreakpoint(lineNum)}
                    className={`w-2.5 h-2.5 rounded-full transition-colors ${
                      hasBp
                        ? 'bg-red-600'
                        : 'bg-transparent hover:bg-red-400/50'
                    }`}
                  />
                )}
                <span>{lineNum}</span>
              </div>
            );
          })}
        </div>

        {/* Code Textarea */}
        <textarea
          ref={textareaRef}
          value={value}
          onChange={(e) => onChange?.(e.target.value)}
          onScroll={handleScroll}
          onKeyDown={handleKeyDown}
          readOnly={readOnly}
          spellCheck={false}
          aria-label={ariaLabel}
          placeholder={placeholder}
          className="sql-code flex-1 w-full h-full resize-none bg-transparent px-3.5 py-2.5 font-mono text-[13px] leading-6 text-slate-900 dark:text-slate-100 focus:outline-none whitespace-pre overflow-auto"
        />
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
