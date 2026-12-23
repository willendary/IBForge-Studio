import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Code2,
  Copy,
  Database,
  History,
  Loader2,
  Play,
  Plus,
  Send,
  Settings,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Table2,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import {
  AiChatUiMessage,
  AiConversation,
  AiInlineQueryResult,
  AiToolStep,
  cancelProposal,
  createEmptyConversation,
  executeApprovedProposal,
  ExecuteDbSqlFn,
  loadAiConversations,
  PendingSqlProposal,
  runAiAgentTurn,
  saveAiConversations,
} from '../engine/aiAgent';
import { ActiveWorkspaceContext } from '../engine/aiDbContext';
import { getAiService } from '../engine/aiService';
import {
  AiAuditEntry,
  appendAiAuditEntry,
  classifySqlOperation,
  clearAiAuditLog,
  loadAiAuditLog,
} from '../engine/aiSqlSafety';
import { DesktopAiConfig } from '../engine/autoUpdater';
import { getSqlTokenClass, tokenizeSqlByLine } from '../engine/sqlHighlighter';

interface AiChatPanelProps {
  context: ActiveWorkspaceContext;
  executeSql: ExecuteDbSqlFn;
  onApplySqlToEditor: (sql: string, target?: 'active' | 'new') => void;
  onRefreshMetadata: (dbId: string) => void;
  onOpenSettings: () => void;
  onClose: () => void;
  queuedPrompt?: { id: string; text: string } | null;
  onConsumeQueuedPrompt?: () => void;
  configRevision?: number;
}

const DEFAULT_FALLBACK_CONFIG: DesktopAiConfig = {
  enabled: true,
  provider: 'opencode',
  endpoint: 'https://opencode.ai/zen/v1/chat/completions',
  model: 'deepseek-v4.1-flash',
  sendSchemaContext: true,
  hasApiKey: false,
  apiKeySource: 'none',
  temperature: 0.2,
  maxTokens: 2048,
  timeoutMs: 45000,
  autoExecuteReadOnly: true,
};

function HighlightedSqlBlock({
  sql,
  onCopy,
  onApply,
  onRun,
}: {
  sql: string;
  onCopy: (text: string) => void;
  onApply?: (sql: string) => void;
  onRun?: (sql: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  const lines = useMemo(() => tokenizeSqlByLine(sql), [sql]);
  const safety = useMemo(() => classifySqlOperation(sql), [sql]);

  const handleCopy = () => {
    onCopy(sql);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="my-2 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 overflow-hidden">
      <div className="px-2 py-1 bg-slate-100/90 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-[10px]">
        <span className="font-mono font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
          SQL · {safety.operationType}
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleCopy}
            className="px-1.5 py-0.5 rounded hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center gap-1 transition-colors"
            title="Copiar SQL"
          >
            {copied ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
            <span>{copied ? 'Copiado' : 'Copiar'}</span>
          </button>
          {onApply && (
            <button
              type="button"
              onClick={() => onApply(sql)}
              className="px-1.5 py-0.5 rounded hover:bg-blue-100 dark:hover:bg-blue-950/60 text-blue-700 dark:text-blue-300 flex items-center gap-1 transition-colors"
              title="Inserir no Editor SQL"
            >
              <Code2 className="w-3 h-3" />
              <span>Editor</span>
            </button>
          )}
          {onRun && (
            <button
              type="button"
              onClick={() => onRun(sql)}
              className={`px-1.5 py-0.5 rounded flex items-center gap-1 font-medium transition-colors ${
                safety.category === 'CATEGORY_3_DESTRUCTIVE'
                  ? 'hover:bg-red-100 dark:hover:bg-red-950/60 text-red-700 dark:text-red-300'
                  : safety.category === 'CATEGORY_2_MUTATE'
                  ? 'hover:bg-amber-100 dark:hover:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                  : 'hover:bg-emerald-100 dark:hover:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
              }`}
              title={
                safety.category === 'CATEGORY_1_READ'
                  ? 'Executar consulta SELECT'
                  : 'Revisar e confirmar execução'
              }
            >
              <Play className="w-3 h-3" />
              <span>{safety.category === 'CATEGORY_1_READ' ? 'Executar' : 'Revisar'}</span>
            </button>
          )}
        </div>
      </div>
      <pre className="p-2 overflow-x-auto text-[11px] leading-[1.45] font-mono text-slate-800 dark:text-slate-200">
        {lines.map((tokens, lineIdx) => (
          <div key={lineIdx} className="whitespace-pre">
            {tokens.length === 0
              ? ' '
              : tokens.map((tok, tokIdx) => (
                  <span key={tokIdx} className={getSqlTokenClass(tok.type)}>
                    {tok.value}
                  </span>
                ))}
          </div>
        ))}
      </pre>
    </div>
  );
}

function renderInlineMarkdown(text: string): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  const regex = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(<React.Fragment key={key++}>{text.slice(lastIndex, match.index)}</React.Fragment>);
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      parts.push(
        <strong key={key++} className="font-semibold text-slate-900 dark:text-slate-100">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      parts.push(
        <code
          key={key++}
          className="px-1 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 font-mono text-[11px] text-slate-900 dark:text-slate-100"
        >
          {token.slice(1, -1)}
        </code>
      );
    }
    lastIndex = match.index + token.length;
  }
  if (lastIndex < text.length) {
    parts.push(<React.Fragment key={key++}>{text.slice(lastIndex)}</React.Fragment>);
  }
  return parts;
}

function MessageMarkdownContent({
  content,
  onCopy,
  onApplySql,
  onRunSql,
}: {
  content: string;
  onCopy: (text: string) => void;
  onApplySql: (sql: string) => void;
  onRunSql: (sql: string) => void;
}) {
  const segments = useMemo(() => {
    const out: Array<{ kind: 'text' | 'code'; lang?: string; body: string }> = [];
    const fenceRegex = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;
    let last = 0;
    let match: RegExpExecArray | null;
    while ((match = fenceRegex.exec(content)) !== null) {
      if (match.index > last) {
        out.push({ kind: 'text', body: content.slice(last, match.index) });
      }
      out.push({ kind: 'code', lang: (match[1] || '').toLowerCase(), body: match[2].trim() });
      last = match.index + match[0].length;
    }
    if (last < content.length) {
      out.push({ kind: 'text', body: content.slice(last) });
    }
    return out;
  }, [content]);

  return (
    <div className="space-y-1.5 break-words">
      {segments.map((seg, idx) => {
        if (seg.kind === 'code') {
          const isSql =
            !seg.lang || seg.lang === 'sql' || seg.lang === 'psql' || seg.lang === 'firebird';
          if (isSql) {
            return (
              <HighlightedSqlBlock
                key={idx}
                sql={seg.body}
                onCopy={onCopy}
                onApply={onApplySql}
                onRun={onRunSql}
              />
            );
          }
          return (
            <pre
              key={idx}
              className="my-1.5 p-2 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-[11px] overflow-x-auto"
            >
              {seg.body}
            </pre>
          );
        }

        const lines = seg.body.split('\n');
        return (
          <div key={idx} className="space-y-1">
            {lines.map((line, lIdx) => {
              const trimmed = line.trim();
              if (!trimmed) return <div key={lIdx} className="h-1" />;
              if (trimmed.startsWith('### ')) {
                return (
                  <h4 key={lIdx} className="font-semibold text-[12px] text-slate-900 dark:text-slate-100 pt-1">
                    {renderInlineMarkdown(trimmed.slice(4))}
                  </h4>
                );
              }
              if (trimmed.startsWith('## ')) {
                return (
                  <h3 key={lIdx} className="font-bold text-[12.5px] text-slate-900 dark:text-slate-100 pt-1">
                    {renderInlineMarkdown(trimmed.slice(3))}
                  </h3>
                );
              }
              if (/^[-*]\s+/.test(trimmed)) {
                return (
                  <div key={lIdx} className="flex items-start gap-1.5 pl-1">
                    <span className="text-slate-400 mt-0.5 select-none">•</span>
                    <span>{renderInlineMarkdown(trimmed.replace(/^[-*]\s+/, ''))}</span>
                  </div>
                );
              }
              return <p key={lIdx}>{renderInlineMarkdown(line)}</p>;
            })}
          </div>
        );
      })}
    </div>
  );
}

function InlineQueryResultCard({
  res,
  onOpenInEditor,
}: {
  res: AiInlineQueryResult;
  onOpenInEditor: (sql: string) => void;
}) {
  const previewRows = res.rows.slice(0, 25);
  return (
    <div
      data-testid="ai-inline-query-result"
      className="mt-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 overflow-hidden"
    >
      <div className="px-2 py-1 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-[10px]">
        <div className="flex items-center gap-1.5 min-w-0">
          <Table2 className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <span className="font-semibold text-slate-700 dark:text-slate-200 truncate">
            {res.purpose || `Resultado (${res.databaseAlias})`}
          </span>
          <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
            {res.rowCount} linha(s) · {res.durationMs}ms
          </span>
        </div>
        <button
          type="button"
          onClick={() => onOpenInEditor(res.sql)}
          className="text-blue-700 dark:text-blue-400 hover:underline shrink-0"
        >
          Abrir no SQL
        </button>
      </div>
      <div className="overflow-x-auto max-h-52">
        <table className="w-full text-left border-collapse text-[11px] font-mono">
          <thead>
            <tr className="bg-slate-100/80 dark:bg-slate-900/90 border-b border-slate-200 dark:border-slate-800">
              {res.columns.map((col) => (
                <th
                  key={col}
                  className="px-2 py-1 font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap"
                >
                  {col}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {previewRows.length === 0 ? (
              <tr>
                <td
                  colSpan={Math.max(1, res.columns.length)}
                  className="px-2 py-2 text-slate-500 italic font-sans"
                >
                  Nenhum registro retornado.
                </td>
              </tr>
            ) : (
              previewRows.map((row, rIdx) => (
                <tr key={rIdx} className="hover:bg-slate-50 dark:hover:bg-slate-900/60">
                  {res.columns.map((col) => {
                    const val = row[col];
                    return (
                      <td
                        key={col}
                        className="px-2 py-1 text-slate-800 dark:text-slate-200 whitespace-nowrap max-w-[200px] truncate tabular-nums"
                        title={val === null || val === undefined ? 'NULL' : String(val)}
                      >
                        {val === null || val === undefined ? (
                          <span className="text-slate-400 italic">NULL</span>
                        ) : (
                          String(val)
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      {res.rows.length > previewRows.length && (
        <div className="px-2 py-1 text-[10px] text-slate-500 bg-slate-50 dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800">
          Exibindo {previewRows.length} de {res.rows.length} linhas. Clique em &quot;Abrir no SQL&quot; para ver tudo.
        </div>
      )}
    </div>
  );
}

function SqlProposalCard({
  proposal,
  onApprove,
  onCancel,
  onCopy,
  onApply,
}: {
  proposal: PendingSqlProposal;
  onApprove: (proposal: PendingSqlProposal, typedConfirmation?: string) => Promise<void>;
  onCancel: (proposal: PendingSqlProposal) => void;
  onCopy: (text: string) => void;
  onApply: (sql: string) => void;
}) {
  const [typedInput, setTypedInput] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const isDestructive = proposal.classification.category === 'CATEGORY_3_DESTRUCTIVE';
  const isProd = proposal.environment === 'PRODUCAO';
  const requiredToken = (proposal.classification.targetObject || 'CONFIRMAR DESTRUIÇÃO').trim();
  const canApprove =
    proposal.status === 'PENDING' &&
    !submitting &&
    (!isDestructive ||
      !proposal.classification.requiresTypedObjectName ||
      typedInput.trim().toUpperCase() === requiredToken.toUpperCase());

  const handleConfirm = async () => {
    if (!canApprove) return;
    setSubmitting(true);
    try {
      await onApprove(proposal, isDestructive ? typedInput.trim() : undefined);
    } finally {
      setSubmitting(false);
    }
  };

  const borderClass = isDestructive
    ? 'border-red-300 dark:border-red-800 bg-red-50/40 dark:bg-red-950/20'
    : 'border-amber-300 dark:border-amber-800 bg-amber-50/40 dark:bg-amber-950/20';

  const headerClass = isDestructive
    ? 'bg-red-100/80 dark:bg-red-950/60 text-red-900 dark:text-red-200 border-b border-red-200 dark:border-red-800/80'
    : 'bg-amber-100/75 dark:bg-amber-950/50 text-amber-950 dark:text-amber-200 border-b border-amber-200 dark:border-amber-800/80';

  return (
    <div
      data-testid="ai-proposal-card"
      data-category={proposal.classification.category}
      data-status={proposal.status}
      className={`mt-2 rounded border ${borderClass} overflow-hidden text-[11.5px]`}
    >
      <div className={`px-2.5 py-1.5 flex items-center justify-between gap-2 ${headerClass}`}>
        <div className="flex items-center gap-1.5 font-semibold min-w-0">
          {isDestructive ? (
            <AlertOctagon className="w-3.5 h-3.5 shrink-0 text-red-600 dark:text-red-400" />
          ) : (
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
          )}
          <span className="truncate">
            {isDestructive ? 'OPERAÇÃO DESTRUTIVA' : 'Confirmação Obrigatória'} ·{' '}
            {proposal.classification.operationType}
          </span>
        </div>
        <span className="font-mono text-[10px] shrink-0 opacity-85">
          {proposal.databaseAlias}
          {isProd ? ' [PRODUÇÃO]' : ''}
        </span>
      </div>

      <div className="p-2.5 space-y-2">
        {isProd && (
          <div className="px-2 py-1 rounded bg-red-100 dark:bg-red-950/70 border border-red-300 dark:border-red-800 text-red-900 dark:text-red-200 text-[11px] font-semibold flex items-center gap-1.5">
            <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
            Atenção: banco marcado como PRODUÇÃO. Verifique cuidadosamente antes de confirmar.
          </div>
        )}

        <p className="text-slate-800 dark:text-slate-200 leading-snug">{proposal.explanation}</p>

        {proposal.impactsText && (
          <div className="text-[11px] text-slate-600 dark:text-slate-300 bg-white/70 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 rounded px-2 py-1.5">
            <span className="font-semibold">Impacto: </span>
            {proposal.impactsText}
          </div>
        )}

        <HighlightedSqlBlock sql={proposal.sql} onCopy={onCopy} onApply={onApply} />

        {proposal.status === 'PENDING' && (
          <div className="space-y-2 pt-1">
            {isDestructive && proposal.classification.requiresTypedObjectName && (
              <label className="block space-y-1">
                <span className="text-[11px] font-semibold text-red-800 dark:text-red-300">
                  Para liberar esta ação destrutiva, digite exatamente{' '}
                  <code className="px-1 py-0.5 rounded bg-red-100 dark:bg-red-950 font-mono">
                    {requiredToken}
                  </code>
                  :
                </span>
                <input
                  type="text"
                  data-testid="ai-destructive-confirm-input"
                  value={typedInput}
                  onChange={(e) => setTypedInput(e.target.value)}
                  placeholder={requiredToken}
                  autoComplete="off"
                  className="w-full px-2 py-1 font-mono text-[11px] rounded border border-red-300 dark:border-red-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-red-500"
                />
              </label>
            )}

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                data-testid="ai-proposal-cancel-btn"
                onClick={() => onCancel(proposal)}
                disabled={submitting}
                className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium text-[11px]"
              >
                Cancelar
              </button>
              <button
                type="button"
                data-testid="ai-proposal-approve-btn"
                onClick={() => void handleConfirm()}
                disabled={!canApprove}
                className={`px-3 py-1 rounded font-semibold text-[11px] text-white flex items-center gap-1.5 transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                  isDestructive
                    ? 'bg-red-700 hover:bg-red-800'
                    : 'bg-amber-600 hover:bg-amber-700 dark:bg-amber-600 dark:hover:bg-amber-500'
                }`}
              >
                {submitting ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <ShieldCheck className="w-3.5 h-3.5" />
                )}
                <span>{isDestructive ? 'Confirmar Execução Destrutiva' : 'Aprovar e Executar'}</span>
              </button>
            </div>
          </div>
        )}

        {proposal.status === 'EXECUTED' && (
          <div className="px-2 py-1.5 rounded bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200 flex items-center gap-1.5 text-[11px]">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span>
              {proposal.executionResult?.message || 'Executado com sucesso.'}
              {typeof proposal.executionResult?.durationMs === 'number'
                ? ` (${proposal.executionResult.durationMs}ms)`
                : ''}
            </span>
          </div>
        )}

        {proposal.status === 'CANCELLED' && (
          <div className="px-2 py-1.5 rounded bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 flex items-center gap-1.5 text-[11px]">
            <XCircle className="w-3.5 h-3.5 shrink-0" />
            <span>Operação cancelada pelo usuário. Nada foi executado no banco.</span>
          </div>
        )}

        {(proposal.status === 'FAILED' || proposal.status === 'BLOCKED') && (
          <div className="px-2 py-1.5 rounded bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 text-red-800 dark:text-red-200 flex items-start gap-1.5 text-[11px]">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span className="font-mono break-all">
              {proposal.executionResult?.error || 'Falha ao executar comando.'}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

export const AiChatPanel: React.FC<AiChatPanelProps> = ({
  context,
  executeSql,
  onApplySqlToEditor,
  onRefreshMetadata,
  onOpenSettings,
  onClose,
  queuedPrompt,
  onConsumeQueuedPrompt,
  configRevision = 0,
}) => {
  const aiService = useMemo(() => getAiService(), []);
  const [config, setConfig] = useState<DesktopAiConfig>(DEFAULT_FALLBACK_CONFIG);
  const [conversations, setConversations] = useState<AiConversation[]>(() => {
    const loaded = loadAiConversations();
    return loaded.length > 0 ? loaded : [createEmptyConversation(context.activeDb?.alias)];
  });
  const [activeConvId, setActiveConvId] = useState<string>(() => conversations[0]?.id || '');
  const [showConvDropdown, setShowConvDropdown] = useState(false);
  const [viewMode, setViewMode] = useState<'chat' | 'audit'>('chat');
  const [auditEntries, setAuditEntries] = useState<AiAuditEntry[]>(() => loadAiAuditLog());

  const [input, setInput] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [liveSteps, setLiveSteps] = useState<AiToolStep[]>([]);
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const lastProcessedQueuedIdRef = useRef<string | null>(null);

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeConvId) || conversations[0],
    [conversations, activeConvId]
  );

  // Sync AI config on mount and whenever settings modal saves
  useEffect(() => {
    let active = true;
    void aiService.getConfig().then((res) => {
      if (active && res.ok && res.config) {
        setConfig(res.config);
      }
    });
    return () => {
      active = false;
    };
  }, [aiService, configRevision]);

  // Persist conversations
  useEffect(() => {
    saveAiConversations(conversations);
  }, [conversations]);

  // Auto-scroll to bottom when messages or live steps update
  useEffect(() => {
    if (viewMode === 'chat' && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [activeConversation?.messages.length, liveSteps.length, isSending, viewMode]);

  const copyText = useCallback((text: string) => {
    try {
      void navigator.clipboard?.writeText(text);
    } catch {
      // ignore clipboard errors in restricted environments
    }
  }, []);

  const updateActiveConversation = useCallback(
    (updater: (conv: AiConversation) => AiConversation) => {
      setConversations((prev) =>
        prev.map((c) => (c.id === (activeConversation?.id || activeConvId) ? updater(c) : c))
      );
    },
    [activeConversation?.id, activeConvId]
  );

  const handleAuditRecorded = useCallback((entry: AiAuditEntry) => {
    setAuditEntries((prev) => [entry, ...prev].slice(0, 150));
  }, []);

  const handleNewConversation = () => {
    const fresh = createEmptyConversation(context.activeDb?.alias);
    setConversations((prev) => [fresh, ...prev]);
    setActiveConvId(fresh.id);
    setShowConvDropdown(false);
    setViewMode('chat');
  };

  const handleDeleteConversation = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setConversations((prev) => {
      const remaining = prev.filter((c) => c.id !== id);
      if (remaining.length === 0) {
        const fresh = createEmptyConversation(context.activeDb?.alias);
        setActiveConvId(fresh.id);
        return [fresh];
      }
      if (id === activeConvId) {
        setActiveConvId(remaining[0].id);
      }
      return remaining;
    });
  };

  const handleSendMessage = useCallback(
    async (promptOverride?: string) => {
      const text = (promptOverride ?? input).trim();
      if (!text || isSending) return;

      setViewMode('chat');
      if (!promptOverride) setInput('');
      setIsSending(true);
      setLiveSteps([]);

      const userMsg: AiChatUiMessage = {
        id: `u_${Date.now().toString(36)}`,
        role: 'user',
        content: text,
        timestamp: new Date().toISOString(),
      };

      const prevHistory = activeConversation?.messages || [];
      updateActiveConversation((conv) => ({
        ...conv,
        title: conv.messages.length === 0 ? text.slice(0, 44) : conv.title,
        updatedAt: new Date().toISOString(),
        databaseAlias: context.activeDb?.alias || conv.databaseAlias,
        messages: [...conv.messages, userMsg],
      }));

      const controller = new AbortController();
      abortRef.current = controller;

      try {
        const assistantMsg = await runAiAgentTurn({
          history: prevHistory,
          userPrompt: text,
          context,
          aiClient: aiService,
          config,
          executeSql,
          onStepUpdate: (steps) => setLiveSteps(steps),
          onAuditRecorded: handleAuditRecorded,
          signal: controller.signal,
        });

        updateActiveConversation((conv) => ({
          ...conv,
          updatedAt: new Date().toISOString(),
          messages: [...conv.messages, assistantMsg],
        }));
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        updateActiveConversation((conv) => ({
          ...conv,
          updatedAt: new Date().toISOString(),
          messages: [
            ...conv.messages,
            {
              id: `e_${Date.now().toString(36)}`,
              role: 'assistant',
              content: '',
              error: errMsg,
              timestamp: new Date().toISOString(),
            },
          ],
        }));
      } finally {
        abortRef.current = null;
        setIsSending(false);
        setLiveSteps([]);
      }
    },
    [
      activeConversation?.messages,
      aiService,
      config,
      context,
      executeSql,
      handleAuditRecorded,
      input,
      isSending,
      updateActiveConversation,
    ]
  );

  // Consume external queued prompt (e.g., "Perguntar à IA" button inside Procedure/Trigger Editor)
  useEffect(() => {
    if (queuedPrompt && queuedPrompt.id !== lastProcessedQueuedIdRef.current && !isSending) {
      lastProcessedQueuedIdRef.current = queuedPrompt.id;
      onConsumeQueuedPrompt?.();
      void handleSendMessage(queuedPrompt.text);
    }
  }, [queuedPrompt, isSending, onConsumeQueuedPrompt, handleSendMessage]);

  const handleCancelGeneration = () => {
    abortRef.current?.abort();
  };

  // Run SQL directly clicked on a markdown SQL code block (always passes through 3-tier safety!)
  const handleRunSqlFromCodeBlock = useCallback(
    async (sql: string) => {
      const db = context.activeDb;
      if (!db || !db.id) {
        updateActiveConversation((conv) => ({
          ...conv,
          messages: [
            ...conv.messages,
            {
              id: `sys_${Date.now().toString(36)}`,
              role: 'assistant',
              content: '',
              error: 'Selecione e conecte um banco Firebird no Explorer antes de executar comandos.',
              timestamp: new Date().toISOString(),
            },
          ],
        }));
        return;
      }

      const classification = classifySqlOperation(sql, db.alias);
      if (classification.category === 'CATEGORY_1_READ' && config.autoExecuteReadOnly !== false) {
        const qRes = await executeSql(db.id, sql, { readOnly: true });
        const audit: AiAuditEntry = {
          id: `audit_${Date.now().toString(36)}`,
          timestamp: new Date().toISOString(),
          databaseId: db.id,
          databaseAlias: db.alias,
          environment: db.environment,
          category: 'CATEGORY_1_READ',
          operationType: 'SELECT',
          targetObject: null,
          sql,
          sqlFingerprint: classification.sqlFingerprint,
          status: qRes.success ? 'AUTO_EXECUTED' : 'FAILED',
          rowCount: qRes.rows.length,
          durationMs: qRes.durationMs,
          error: qRes.success ? undefined : qRes.error,
        };
        appendAiAuditEntry(audit);
        handleAuditRecorded(audit);

        updateActiveConversation((conv) => ({
          ...conv,
          messages: [
            ...conv.messages,
            {
              id: `run_${Date.now().toString(36)}`,
              role: 'assistant',
              content: qRes.success
                ? `Consulta executada em **${db.alias}** (${qRes.rows.length} linha(s) em ${qRes.durationMs}ms).`
                : '',
              error: qRes.success ? undefined : qRes.error || 'Erro ao executar SELECT.',
              timestamp: new Date().toISOString(),
              queryResults:
                qRes.success && qRes.columns.length > 0
                  ? [
                      {
                        id: `qr_${Date.now().toString(36)}`,
                        sql,
                        databaseAlias: db.alias,
                        columns: qRes.columns.map((c) => c.name),
                        rows: qRes.rows as Record<string, unknown>[],
                        rowCount: qRes.rows.length,
                        durationMs: qRes.durationMs,
                        plan: qRes.plan?.planText,
                      },
                    ]
                  : undefined,
            },
          ],
        }));
        return;
      }

      // Mutating or Destructive -> ALWAYS emit a confirmation card, never auto-execute
      const proposal: PendingSqlProposal = {
        id: `prop_${Date.now().toString(36)}`,
        sql,
        explanation: `Revisão solicitada para ${classification.operationType} em ${db.alias}.`,
        impactsText: classification.impacts.join(' '),
        databaseId: db.id,
        databaseAlias: db.alias,
        environment: db.environment,
        classification: { ...classification, requiresConfirmation: true },
        status: 'PENDING',
      };
      updateActiveConversation((conv) => ({
        ...conv,
        messages: [
          ...conv.messages,
          {
            id: `rev_${Date.now().toString(36)}`,
            role: 'assistant',
            content: 'Confirme abaixo se deseja executar esta operação no banco ativo.',
            timestamp: new Date().toISOString(),
            proposals: [proposal],
          },
        ],
      }));
    },
    [config.autoExecuteReadOnly, context.activeDb, executeSql, handleAuditRecorded, updateActiveConversation]
  );

  const patchProposalInMessages = useCallback(
    (updated: PendingSqlProposal) => {
      updateActiveConversation((conv) => ({
        ...conv,
        messages: conv.messages.map((m) =>
          m.proposals?.some((p) => p.id === updated.id)
            ? {
                ...m,
                proposals: m.proposals.map((p) => (p.id === updated.id ? updated : p)),
              }
            : m
        ),
      }));
    },
    [updateActiveConversation]
  );

  const handleApproveProposal = useCallback(
    async (proposal: PendingSqlProposal, typedConfirmation?: string) => {
      const updated = await executeApprovedProposal({
        proposal,
        typedConfirmation,
        executeSql,
        onRefreshMetadata,
        onAuditRecorded: handleAuditRecorded,
      });
      patchProposalInMessages(updated);
    },
    [executeSql, handleAuditRecorded, onRefreshMetadata, patchProposalInMessages]
  );

  const handleCancelProposal = useCallback(
    (proposal: PendingSqlProposal) => {
      const updated = cancelProposal(proposal, handleAuditRecorded);
      patchProposalInMessages(updated);
    },
    [handleAuditRecorded, patchProposalInMessages]
  );

  const quickPrompts = useMemo(() => {
    const items: Array<{ label: string; prompt: string }> = [];
    if (context.activeEditor?.code && context.activeEditor.title) {
      items.push({
        label: `Explicar ${context.activeEditor.title}`,
        prompt: `Analise e explique o código atualmente aberto (${context.activeEditor.title}), apontando possíveis bugs ou melhorias de performance no Firebird.`,
      });
    }
    items.push(
      {
        label: 'Mapear tabelas e relacionamentos',
        prompt: 'Liste as principais tabelas do banco ativo e explique como elas se relacionam por chaves estrangeiras.',
      },
      {
        label: 'Consultar registros reais',
        prompt: 'Consulte a primeira tabela disponível com SELECT FIRST 10 e mostre um resumo dos dados retornados.',
      },
      {
        label: 'Sugerir índices e otimização',
        prompt: 'Analise a estrutura de tabelas e índices do banco ativo e sugira melhorias de performance Firebird.',
      }
    );
    return items.slice(0, 4);
  }, [context.activeEditor]);

  const activeDbLabel = context.activeDb?.alias || 'Sem banco ativo';
  const isProd = context.activeDb?.environment === 'PRODUCAO';

  return (
    <aside
      data-testid="ai-chat-panel"
      aria-label="Assistente IA Firebird"
      className="h-full flex flex-col bg-white dark:bg-slate-950 border-l border-slate-200 dark:border-slate-800 select-text overflow-hidden"
    >
      {/* Top Panel Header */}
      <div className="h-9 px-2.5 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-1.5 shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <Sparkles className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
          <span className="font-semibold text-xs text-slate-900 dark:text-slate-100 truncate">
            Assistente IA
          </span>
          <span
            className="hidden sm:inline font-mono text-[10px] text-slate-500 dark:text-slate-400 truncate max-w-[110px]"
            title={`Modelo: ${config.model} (${config.provider})`}
          >
            {config.model}
          </span>
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowConvDropdown((v) => !v)}
              title="Histórico de conversas"
              className="px-1.5 py-1 rounded text-[11px] text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 flex items-center gap-1"
            >
              <History className="w-3.5 h-3.5" />
              <ChevronDown className="w-3 h-3" />
            </button>
            {showConvDropdown && (
              <div className="absolute right-0 top-full mt-1 w-64 max-h-72 overflow-y-auto rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg z-40 py-1 text-xs">
                <button
                  type="button"
                  onClick={handleNewConversation}
                  className="w-full px-2.5 py-1.5 text-left font-medium text-blue-700 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 flex items-center gap-1.5 border-b border-slate-200 dark:border-slate-800"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Nova conversa
                </button>
                {conversations.map((conv) => (
                  <div
                    key={conv.id}
                    onClick={() => {
                      setActiveConvId(conv.id);
                      setShowConvDropdown(false);
                      setViewMode('chat');
                    }}
                    className={`px-2.5 py-1.5 flex items-center justify-between gap-2 cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800 ${
                      conv.id === activeConversation?.id ? 'bg-blue-50/70 dark:bg-blue-950/30 font-semibold' : ''
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="truncate text-[11.5px] text-slate-800 dark:text-slate-200">
                        {conv.title}
                      </div>
                      <div className="text-[10px] text-slate-400">
                        {conv.messages.length} msg · {conv.databaseAlias || 'Geral'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => handleDeleteConversation(conv.id, e)}
                      title="Excluir conversa"
                      className="p-1 text-slate-400 hover:text-red-600 rounded"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={handleNewConversation}
            title="Nova conversa"
            aria-label="Nova conversa"
            className="p-1 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            data-testid="ai-audit-toggle-btn"
            onClick={() => setViewMode((v) => (v === 'audit' ? 'chat' : 'audit'))}
            title="Histórico de Auditoria de Operações SQL"
            aria-label="Auditoria SQL"
            className={`p-1 rounded transition-colors ${
              viewMode === 'audit'
                ? 'bg-blue-100 text-blue-700 dark:bg-blue-950/70 dark:text-blue-300'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
            }`}
          >
            <Shield className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            data-testid="ai-open-settings-btn"
            onClick={onOpenSettings}
            title="Configurar OpenCode API Key, Modelo e Segurança"
            aria-label="Configurações da IA"
            className="p-1 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800"
          >
            <Settings className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={onClose}
            title="Ocultar painel IA (Ctrl+Shift+I)"
            aria-label="Fechar painel IA"
            className="p-1 rounded text-slate-500 hover:text-slate-800 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-slate-800"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Compact Context Bar */}
      <div className="px-2.5 py-1 bg-slate-50/70 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-[10.5px] shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <Database
            className={`w-3 h-3 shrink-0 ${
              context.activeDb?.connected
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-slate-400'
            }`}
          />
          <span
            className={`font-mono font-semibold truncate ${
              isProd ? 'text-red-700 dark:text-red-400' : 'text-slate-700 dark:text-slate-200'
            }`}
            title={
              context.activeDb
                ? `${context.activeDb.alias} (${context.activeDb.filePath})`
                : 'Nenhum banco ativo'
            }
          >
            {activeDbLabel}
          </span>
          {context.activeEditor?.title && (
            <>
              <span className="text-slate-400">·</span>
              <span className="font-mono text-slate-500 dark:text-slate-400 truncate">
                {context.activeEditor.title}
              </span>
            </>
          )}
        </div>
        {!config.hasApiKey && config.provider !== 'ollama' && (
          <button
            type="button"
            onClick={onOpenSettings}
            className="text-[10px] font-semibold text-amber-700 dark:text-amber-400 hover:underline shrink-0"
          >
            Configurar API Key
          </button>
        )}
      </div>

      {/* View 1: Audit History */}
      {viewMode === 'audit' ? (
        <div data-testid="ai-audit-view" className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="px-2.5 py-2 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-800 dark:text-slate-200">
              Auditoria de Operações ({auditEntries.length})
            </span>
            <div className="flex items-center gap-2">
              {auditEntries.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    clearAiAuditLog();
                    setAuditEntries([]);
                  }}
                  className="text-[11px] text-slate-500 hover:text-red-600"
                >
                  Limpar
                </button>
              )}
              <button
                type="button"
                onClick={() => setViewMode('chat')}
                className="text-[11px] text-blue-700 dark:text-blue-400 font-medium hover:underline"
              >
                Voltar ao Chat
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
            {auditEntries.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                Nenhuma operação SQL executada ou revisada pelo Assistente IA até o momento.
              </div>
            ) : (
              auditEntries.map((entry) => (
                <div
                  key={entry.id}
                  className="p-2 rounded border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 space-y-1 text-[11px]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                      {entry.operationType} · {entry.databaseAlias}
                    </span>
                    <span
                      className={`font-mono text-[10px] font-semibold ${
                        entry.status === 'APPROVED_EXECUTED' || entry.status === 'AUTO_EXECUTED'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : entry.status === 'CANCELLED'
                          ? 'text-slate-500'
                          : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {entry.status}
                    </span>
                  </div>
                  <pre className="font-mono text-[10.5px] text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-950 p-1.5 rounded border border-slate-200/70 dark:border-slate-800 overflow-x-auto max-h-24">
                    {entry.sql}
                  </pre>
                  <div className="flex items-center justify-between text-[10px] text-slate-500 font-mono">
                    <span>{new Date(entry.timestamp).toLocaleString('pt-BR')}</span>
                    <span>
                      {entry.category === 'CATEGORY_3_DESTRUCTIVE'
                        ? 'Cat. 3 (Destrutiva)'
                        : entry.category === 'CATEGORY_2_MUTATE'
                        ? 'Cat. 2 (Alteração)'
                        : 'Cat. 1 (Leitura)'}
                    </span>
                  </div>
                  {entry.error && (
                    <div className="text-[10.5px] text-red-600 dark:text-red-400 font-mono break-all">
                      {entry.error}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      ) : (
        /* View 2: Interactive Chat Stream */
        <>
          <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3 text-xs">
            {(!activeConversation || activeConversation.messages.length === 0) && (
              <div className="py-4 space-y-3">
                <div className="space-y-1">
                  <h3 className="font-semibold text-[13px] text-slate-900 dark:text-slate-100">
                    Agente DBA Firebird
                  </h3>
                  <p className="text-[11.5px] text-slate-600 dark:text-slate-400 leading-relaxed">
                    Inspeciona tabelas, procedures, triggers, views e executa SELECTs reais no banco ativo.
                    Alterações e comandos destrutivos sempre exigem sua confirmação explícita.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Sugestões rápidas
                  </div>
                  {quickPrompts.map((qp) => (
                    <button
                      key={qp.label}
                      type="button"
                      onClick={() => void handleSendMessage(qp.prompt)}
                      className="w-full text-left px-2.5 py-2 rounded border border-slate-200 dark:border-slate-800 hover:border-blue-400 dark:hover:border-blue-700 hover:bg-blue-50/50 dark:hover:bg-blue-950/30 text-[11.5px] text-slate-700 dark:text-slate-200 transition-colors"
                    >
                      {qp.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {activeConversation?.messages.map((msg) => (
              <div
                key={msg.id}
                data-testid={msg.role === 'user' ? 'ai-msg-user' : 'ai-msg-assistant'}
                className={
                  msg.role === 'user'
                    ? 'ml-6 p-2.5 rounded-md bg-blue-600 text-white text-[12px] leading-relaxed'
                    : 'p-2.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/70 text-slate-800 dark:text-slate-200 text-[12px] leading-relaxed space-y-2'
                }
              >
                {msg.role === 'user' ? (
                  <div className="whitespace-pre-wrap break-words">{msg.content}</div>
                ) : (
                  <>
                    {/* Tool execution steps */}
                    {msg.steps && msg.steps.length > 0 && (
                      <div className="space-y-1 pb-1.5 border-b border-slate-200/80 dark:border-slate-800">
                        {msg.steps.map((st) => (
                          <div
                            key={st.id}
                            className="flex items-center gap-1.5 text-[10.5px] text-slate-600 dark:text-slate-400"
                          >
                            {st.status === 'done' ? (
                              <CheckCircle2 className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
                            ) : st.status === 'blocked' ? (
                              <ShieldAlert className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0" />
                            ) : st.status === 'error' ? (
                              <XCircle className="w-3 h-3 text-red-600 dark:text-red-400 shrink-0" />
                            ) : (
                              <Loader2 className="w-3 h-3 animate-spin text-blue-600 shrink-0" />
                            )}
                            <span className="truncate">{st.label}</span>
                            {st.detail && (
                              <span className="font-mono text-[10px] text-slate-400 truncate">
                                — {st.detail}
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Assistant markdown & SQL blocks */}
                    {msg.content && (
                      <MessageMarkdownContent
                        content={msg.content}
                        onCopy={copyText}
                        onApplySql={(sql) => onApplySqlToEditor(sql, 'active')}
                        onRunSql={(sql) => void handleRunSqlFromCodeBlock(sql)}
                      />
                    )}

                    {/* Error notice */}
                    {msg.error && (
                      <div className="p-2 rounded bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-800 dark:text-red-200 text-[11px] flex items-start gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <div className="min-w-0 space-y-1">
                          <div className="break-words">{msg.error}</div>
                          {msg.error.toLowerCase().includes('chave') && (
                            <button
                              type="button"
                              onClick={onOpenSettings}
                              className="underline font-semibold text-red-900 dark:text-red-100"
                            >
                              Abrir configurações da API Key
                            </button>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Inline query results */}
                    {msg.queryResults?.map((qr) => (
                      <InlineQueryResultCard
                        key={qr.id}
                        res={qr}
                        onOpenInEditor={(sql) => onApplySqlToEditor(sql, 'new')}
                      />
                    ))}

                    {/* Category 2 / 3 Confirmation Proposals */}
                    {msg.proposals?.map((prop) => (
                      <SqlProposalCard
                        key={prop.id}
                        proposal={prop}
                        onApprove={handleApproveProposal}
                        onCancel={handleCancelProposal}
                        onCopy={copyText}
                        onApply={(sql) => onApplySqlToEditor(sql, 'active')}
                      />
                    ))}

                    <div className="flex items-center justify-between pt-0.5 text-[10px] text-slate-400 font-mono">
                      <span>{msg.model || ''}</span>
                      <span className="flex items-center gap-1">
                        <Clock className="w-2.5 h-2.5" />
                        {new Date(msg.timestamp).toLocaleTimeString('pt-BR', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                  </>
                )}
              </div>
            ))}

            {/* Live in-flight processing indicator */}
            {isSending && (
              <div className="p-2.5 rounded-md border border-blue-200 dark:border-blue-900 bg-blue-50/50 dark:bg-blue-950/30 space-y-1.5 text-[11.5px]">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-blue-800 dark:text-blue-200 font-medium">
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                    <span>Consultando IA e contexto Firebird...</span>
                  </div>
                  <button
                    type="button"
                    onClick={handleCancelGeneration}
                    className="px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[10.5px] text-slate-700 dark:text-slate-200 hover:bg-slate-100 flex items-center gap-1"
                  >
                    <Square className="w-2.5 h-2.5 fill-current" />
                    Cancelar
                  </button>
                </div>
                {liveSteps.length > 0 && (
                  <div className="space-y-1 pl-1">
                    {liveSteps.map((st) => (
                      <div key={st.id} className="flex items-center gap-1.5 text-[10.5px] text-slate-600 dark:text-slate-300">
                        {st.status === 'running' ? (
                          <Loader2 className="w-3 h-3 animate-spin text-blue-600 shrink-0" />
                        ) : st.status === 'done' ? (
                          <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
                        ) : (
                          <ShieldAlert className="w-3 h-3 text-amber-600 shrink-0" />
                        )}
                        <span className="truncate">{st.label}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Composer */}
          <div className="p-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/70 shrink-0 space-y-1.5">
            <div className="flex items-end gap-1.5">
              <textarea
                data-testid="ai-chat-input"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleSendMessage();
                  }
                }}
                rows={2}
                placeholder="Pergunte sobre tabelas, procedures, SQL ou peça consultas..."
                className="flex-1 min-w-0 resize-none px-2.5 py-1.5 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
              <button
                type="button"
                data-testid="ai-chat-send-btn"
                onClick={() => void handleSendMessage()}
                disabled={!input.trim() || isSending}
                title="Enviar mensagem (Enter)"
                aria-label="Enviar mensagem"
                className="h-[52px] px-3 rounded bg-blue-600 hover:bg-blue-700 disabled:opacity-45 text-white flex items-center justify-center transition-colors shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400">
              <span>Enter envia · Shift+Enter quebra linha</span>
              <span className="flex items-center gap-1">
                <ShieldCheck className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                Cat. 2/3 sempre exigem confirmação
              </span>
            </div>
          </div>
        </>
      )}
    </aside>
  );
};
