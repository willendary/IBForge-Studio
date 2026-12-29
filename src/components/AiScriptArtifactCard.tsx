import React, { useMemo, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  Download,
  FileCode2,
  GitCompare,
  Maximize2,
  Minimize2,
  Replace,
} from 'lucide-react';
import { AiScriptArtifact, computeScriptDiff } from '../engine/aiScripts';
import { getSqlTokenClass, tokenizeSqlByLine } from '../engine/sqlHighlighter';

interface AiScriptArtifactCardProps {
  artifact: AiScriptArtifact;
  canApplyToActiveEditor?: boolean;
  onCopy: (text: string) => void;
  onSaveFile: (artifact: AiScriptArtifact) => Promise<void>;
  onOpenInNewEditor: (sql: string, filename: string) => void;
  onApplyToActiveEditor?: (sql: string) => void;
}

export const AiScriptArtifactCard: React.FC<AiScriptArtifactCardProps> = ({
  artifact,
  canApplyToActiveEditor = false,
  onCopy,
  onSaveFile,
  onOpenInNewEditor,
  onApplyToActiveEditor,
}) => {
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const [applied, setApplied] = useState(false);
  const [viewMode, setViewMode] = useState<'code' | 'diff'>('code');
  const [diffChangesOnly, setDiffChangesOnly] = useState(false);
  const [expanded, setExpanded] = useState(false);

  const isSqlLike = ['sql', 'psql', 'firebird', 'ddl'].includes(
    (artifact.language || 'sql').toLowerCase()
  );

  const sqlLines = useMemo(
    () => (isSqlLike ? tokenizeSqlByLine(artifact.content) : null),
    [artifact.content, isSqlLike]
  );

  const plainLines = useMemo(
    () => (isSqlLike ? [] : artifact.content.split('\n')),
    [artifact.content, isSqlLike]
  );

  const hasDiff = typeof artifact.originalContent === 'string' && artifact.originalContent.length > 0;
  const diffResult = useMemo(() => {
    if (!hasDiff) return null;
    return computeScriptDiff(artifact.originalContent!, artifact.content);
  }, [hasDiff, artifact.originalContent, artifact.content]);

  const visibleDiffLines = useMemo(() => {
    if (!diffResult) return [];
    if (!diffChangesOnly) return diffResult.lines;
    // Show changed lines with 2 lines of context around each change
    const keep = new Set<number>();
    diffResult.lines.forEach((line, idx) => {
      if (line.type !== 'unchanged') {
        for (let k = Math.max(0, idx - 2); k <= Math.min(diffResult.lines.length - 1, idx + 2); k++) {
          keep.add(k);
        }
      }
    });
    return diffResult.lines.filter((_, idx) => keep.has(idx));
  }, [diffResult, diffChangesOnly]);

  const handleCopy = () => {
    onCopy(artifact.content);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await onSaveFile(artifact);
    } finally {
      setSaving(false);
    }
  };

  const handleApplyActive = () => {
    if (!onApplyToActiveEditor) return;
    onApplyToActiveEditor(artifact.content);
    setApplied(true);
    window.setTimeout(() => setApplied(false), 1800);
  };

  const isLongScript = artifact.lineCount > 18;

  return (
    <div
      data-testid="ai-script-artifact"
      data-artifact-kind={artifact.kind}
      data-artifact-version={artifact.version}
      className="rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 overflow-hidden text-[11px]"
    >
      {/* Header: filename + unboxed metadata separated by middle dot */}
      <div className="px-2.5 py-2 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 space-y-1.5">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-2 min-w-0">
            <FileCode2 className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div
                data-testid="ai-artifact-filename"
                className="font-mono font-semibold text-[11.5px] text-slate-900 dark:text-slate-100 truncate"
                title={artifact.filename}
              >
                {artifact.filename}
              </div>
              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                <span
                  className={
                    artifact.kind === 'modified'
                      ? 'font-semibold text-blue-700 dark:text-blue-300'
                      : 'font-semibold text-emerald-700 dark:text-emerald-400'
                  }
                >
                  {artifact.kind === 'modified' ? 'Modificado' : 'Gerado'}
                </span>
                <span className="whitespace-nowrap">· v{artifact.version}</span>
                <span className="whitespace-nowrap">· {artifact.lineCount} linhas</span>
                <span className="uppercase whitespace-nowrap">· {artifact.language}</span>
                {artifact.basedOnName && (
                  <span
                    className="truncate max-w-[165px] whitespace-nowrap"
                    title={`Baseado em ${artifact.basedOnName}`}
                  >
                    · base: {artifact.basedOnName}
                  </span>
                )}
              </div>
              {artifact.savedToDisk && (
                <div className="text-[10px] font-mono font-semibold text-emerald-700 dark:text-emerald-400 truncate mt-0.5">
                  Salvo{artifact.savedFileName ? `: ${artifact.savedFileName}` : ''}
                </div>
              )}
            </div>
          </div>

          {isLongScript && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              title={expanded ? 'Recolher altura do código' : 'Expandir código completo'}
              aria-label={expanded ? 'Recolher código' : 'Expandir código'}
              className="p-1 rounded text-slate-500 hover:text-slate-800 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-slate-800 shrink-0"
            >
              {expanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            </button>
          )}
        </div>

        {(artifact.changesSummary || artifact.summary) && (
          <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
            {artifact.changesSummary || artifact.summary}
          </p>
        )}

        {/* Action Toolbar */}
        <div className="flex flex-wrap items-center gap-1 pt-0.5">
          <button
            type="button"
            data-testid="ai-artifact-copy-btn"
            onClick={handleCopy}
            className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center gap-1 text-[10.5px] font-medium whitespace-nowrap transition-colors"
          >
            {copied ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
            <span>{copied ? 'Copiado' : 'Copiar'}</span>
          </button>

          <button
            type="button"
            data-testid="ai-artifact-save-btn"
            onClick={() => void handleSave()}
            disabled={saving}
            className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center gap-1 text-[10.5px] font-medium whitespace-nowrap transition-colors disabled:opacity-50"
            title="Salvar como novo arquivo (nunca sobrescreve o original sem sua escolha)"
          >
            <Download className="w-3 h-3" />
            <span>{saving ? 'Salvando...' : 'Salvar arquivo'}</span>
          </button>

          <button
            type="button"
            data-testid="ai-artifact-open-editor-btn"
            onClick={() => onOpenInNewEditor(artifact.content, artifact.filename)}
            className="px-2 py-1 rounded border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/40 hover:bg-blue-100 dark:hover:bg-blue-950/70 text-blue-800 dark:text-blue-200 flex items-center gap-1 text-[10.5px] font-medium whitespace-nowrap transition-colors"
            title="Abrir script completo em uma nova aba do Editor SQL"
          >
            <Code2 className="w-3 h-3" />
            <span>Abrir no Editor</span>
          </button>

          {canApplyToActiveEditor && onApplyToActiveEditor && (
            <button
              type="button"
              data-testid="ai-artifact-apply-editor-btn"
              onClick={handleApplyActive}
              className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center gap-1 text-[10.5px] font-medium whitespace-nowrap transition-colors"
              title="Substituir o código da aba SQL ativa por este script completo"
            >
              {applied ? (
                <Check className="w-3 h-3 text-emerald-600" />
              ) : (
                <Replace className="w-3 h-3" />
              )}
              <span>{applied ? 'Aplicado' : 'Aplicar no Editor'}</span>
            </button>
          )}

          {diffResult && (
            <button
              type="button"
              data-testid="ai-artifact-diff-toggle-btn"
              onClick={() => setViewMode((m) => (m === 'diff' ? 'code' : 'diff'))}
              className={`px-2 py-1 rounded border flex items-center gap-1 text-[10.5px] font-medium whitespace-nowrap transition-colors ${
                viewMode === 'diff'
                  ? 'border-blue-600 bg-blue-600 text-white'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
              }`}
            >
              <GitCompare className="w-3 h-3" />
              <span>{viewMode === 'diff' ? 'Ver código' : 'Comparar (Diff)'}</span>
              <span
                className={`font-mono tabular-nums text-[9.5px] ${
                  viewMode === 'diff' ? 'text-blue-100' : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                +{diffResult.addedCount}/-{diffResult.removedCount}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Body: Syntax-highlighted Code with Line Numbers OR Diff View */}
      {viewMode === 'diff' && diffResult ? (
        <div data-testid="ai-artifact-diff-view">
          <div className="px-2.5 py-1 bg-slate-100/70 dark:bg-slate-900/80 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-[10px] font-mono tabular-nums">
            <div className="flex items-center gap-2 whitespace-nowrap min-w-0">
              <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                +{diffResult.addedCount} add
              </span>
              <span className="text-red-700 dark:text-red-400 font-semibold">
                -{diffResult.removedCount} rem
              </span>
              <span className="text-slate-500 dark:text-slate-400">
                · {diffResult.unchangedCount} iguais
              </span>
            </div>
            <button
              type="button"
              onClick={() => setDiffChangesOnly((v) => !v)}
              className="text-blue-700 dark:text-blue-400 hover:underline font-sans font-medium whitespace-nowrap shrink-0"
            >
              {diffChangesOnly ? 'Mostrar tudo' : 'Só alterações'}
            </button>
          </div>
          <div
            className={`overflow-auto font-mono text-[10.5px] leading-[1.45] ${
              expanded ? 'max-h-[560px]' : 'max-h-72'
            }`}
          >
            {visibleDiffLines.length === 0 ? (
              <div className="p-3 text-slate-500 dark:text-slate-400 font-sans text-[11px]">
                Nenhuma diferença detectada em relação à versão anterior.
              </div>
            ) : (
              visibleDiffLines.map((line, idx) => (
                <div
                  key={idx}
                  className={`flex whitespace-pre ${
                    line.type === 'added'
                      ? 'bg-emerald-50/90 dark:bg-emerald-950/40 text-emerald-950 dark:text-emerald-100'
                      : line.type === 'removed'
                        ? 'bg-red-50/90 dark:bg-red-950/40 text-red-950 dark:text-red-200'
                        : 'text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <span className="w-8 px-1.5 text-right select-none text-slate-400 dark:text-slate-600 tabular-nums shrink-0 border-r border-slate-200/70 dark:border-slate-800">
                    {line.oldLineNumber ?? ''}
                  </span>
                  <span className="w-8 px-1.5 text-right select-none text-slate-400 dark:text-slate-600 tabular-nums shrink-0 border-r border-slate-200/70 dark:border-slate-800">
                    {line.newLineNumber ?? ''}
                  </span>
                  <span
                    className={`w-5 text-center select-none font-bold shrink-0 ${
                      line.type === 'added'
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : line.type === 'removed'
                          ? 'text-red-700 dark:text-red-400'
                          : 'text-slate-400'
                    }`}
                  >
                    {line.type === 'added' ? '+' : line.type === 'removed' ? '-' : ' '}
                  </span>
                  <span className="pr-3">{line.text || ' '}</span>
                </div>
              ))
            )}
          </div>
        </div>
      ) : (
        <div
          data-testid="ai-artifact-code-view"
          className={`overflow-auto font-mono text-[10.5px] leading-[1.45] bg-slate-50/40 dark:bg-slate-950 ${
            expanded ? 'max-h-[560px]' : 'max-h-72'
          }`}
        >
          <div className="py-1.5 min-w-max">
            {sqlLines
              ? sqlLines.map((tokens, lineIdx) => (
                  <div
                    key={lineIdx}
                    className="flex hover:bg-slate-100/80 dark:hover:bg-slate-900/70 whitespace-pre"
                  >
                    <span className="w-10 px-2 text-right select-none text-slate-400 dark:text-slate-600 tabular-nums shrink-0">
                      {lineIdx + 1}
                    </span>
                    <span className="pr-3 text-slate-800 dark:text-slate-200">
                      {tokens.length === 0
                        ? ' '
                        : tokens.map((tok, tokIdx) => (
                            <span key={tokIdx} className={getSqlTokenClass(tok.type)}>
                              {tok.value}
                            </span>
                          ))}
                    </span>
                  </div>
                ))
              : plainLines.map((lineText, lineIdx) => (
                  <div
                    key={lineIdx}
                    className="flex hover:bg-slate-100/80 dark:hover:bg-slate-900/70 whitespace-pre"
                  >
                    <span className="w-10 px-2 text-right select-none text-slate-400 dark:text-slate-600 tabular-nums shrink-0">
                      {lineIdx + 1}
                    </span>
                    <span className="pr-3 text-slate-800 dark:text-slate-200">{lineText || ' '}</span>
                  </div>
                ))}
          </div>
        </div>
      )}
    </div>
  );
};
