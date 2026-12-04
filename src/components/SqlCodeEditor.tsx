import React, { useMemo, useRef } from 'react';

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

  const lines = useMemo(() => value.split('\n'), [value]);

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
