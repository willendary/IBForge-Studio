import React, { useEffect, useState } from 'react';
import {
  FileText,
  FolderOpen,
  Download,
  RefreshCw,
  Keyboard,
  RotateCcw,
  Sparkles,
  ShieldCheck,
  X,
  AlertTriangle,
  CheckCircle2,
} from 'lucide-react';
import { AccessibleDialog } from './AccessibleDialog';
import { DesktopAiConfig, DesktopLogEntry } from '../engine/autoUpdater';
import {
  DEFAULT_KEYBINDINGS,
  eventToCombo,
  findKeybindingConflicts,
  KeybindingActionId,
  KeybindingEntry,
  loadKeybindings,
  saveKeybindings,
} from '../engine/keybindings';

/* ============================================================================
 * 1. Logs & Diagnostics Modal (#68)
 * ========================================================================== */
interface LogsDiagnosticsModalProps {
  onClose: () => void;
  appVersion: string;
}

export const LogsDiagnosticsModal: React.FC<LogsDiagnosticsModalProps> = ({
  onClose,
  appVersion,
}) => {
  const [entries, setEntries] = useState<DesktopLogEntry[]>([]);
  const [logsDir, setLogsDir] = useState('');
  const [loading, setLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const logsBridge = typeof window !== 'undefined' ? window.ibforgeDesktop?.logs : undefined;

  const refreshLogs = async () => {
    if (!logsBridge) return;
    setLoading(true);
    try {
      const res = await logsBridge.getRecent(150);
      if (res.ok) {
        setEntries(res.entries || []);
        setLogsDir(res.logsDir || '');
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refreshLogs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleExport = async () => {
    if (!logsBridge) return;
    const res = await logsBridge.exportDiagnostics({ appVersion, ua: navigator.userAgent });
    if (res.ok && !res.canceled) {
      setStatusMsg(`Pacote de diagnóstico (com senhas redatadas) salvo em: ${res.filePath}`);
    } else if (res.error) {
      setStatusMsg(`Erro ao exportar: ${res.error}`);
    }
  };

  return (
    <AccessibleDialog ariaLabel="Logs e Pacote de Diagnóstico" onClose={onClose} closeOnBackdropClick>
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-2xl w-full max-w-4xl max-h-[85vh] flex flex-col overflow-hidden text-xs">
        <div className="px-4 py-3 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FileText className="w-4 h-4 text-blue-700 dark:text-blue-400" />
            <h2 className="font-display font-bold text-sm text-slate-900 dark:text-slate-100">
              Logs Estruturados &amp; Pacote de Diagnóstico
            </h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Fechar" className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 flex-1 min-h-0 flex flex-col gap-3 overflow-hidden">
          {!logsBridge ? (
            <div className="p-4 rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300 space-y-1">
              <div className="font-semibold">Logs rotativos em disco ativos no aplicativo Desktop (.exe).</div>
              <p>
                No app instalado, os logs JSONL rotativos (5 MB × 3 arquivos, com redação automática de senhas e tokens) ficam em <code className="font-mono">%APPDATA%/IBForge Studio/logs</code>.
              </p>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-mono text-[11px] text-slate-500 truncate">
                  Diretório: {logsDir || 'userData/logs'}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => void refreshLogs()}
                    className="px-2.5 py-1 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                    Atualizar
                  </button>
                  <button
                    type="button"
                    onClick={() => void logsBridge.openDirectory()}
                    className="px-2.5 py-1 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    Abrir Pasta
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExport()}
                    className="px-3 py-1 bg-blue-700 hover:bg-blue-800 text-white font-semibold rounded inline-flex items-center gap-1"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Exportar Diagnóstico (.json)
                  </button>
                </div>
              </div>

              {statusMsg && (
                <div className="p-2.5 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded text-emerald-800 dark:text-emerald-200 font-mono text-[11px]">
                  {statusMsg}
                </div>
              )}

              <div className="flex-1 min-h-0 overflow-auto border border-slate-200 dark:border-slate-800 rounded bg-slate-950 text-slate-200 font-mono text-[11px] divide-y divide-slate-800/80">
                {entries.length === 0 ? (
                  <div className="p-6 text-center text-slate-500 font-sans">Nenhum registro de log encontrado ainda.</div>
                ) : (
                  entries.map((entry, idx) => (
                    <div key={idx} className="px-3 py-1.5 flex items-start gap-2">
                      <span className="text-slate-500 shrink-0">{entry.ts}</span>
                      <span
                        className={`px-1.5 rounded text-[10px] font-bold shrink-0 ${
                          entry.level === 'error'
                            ? 'bg-red-900/70 text-red-200'
                            : entry.level === 'warn'
                            ? 'bg-amber-900/70 text-amber-200'
                            : 'bg-slate-800 text-slate-300'
                        }`}
                      >
                        {entry.level.toUpperCase()}
                      </span>
                      <span className="text-blue-300 shrink-0">[{entry.scope}]</span>
                      <span className="break-all">{entry.message}</span>
                    </div>
                  ))
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </AccessibleDialog>
  );
};

/* ============================================================================
 * 2. Customizable Keybindings Modal (#69)
 * ========================================================================== */
interface KeybindingsModalProps {
  onClose: () => void;
}

export const KeybindingsModal: React.FC<KeybindingsModalProps> = ({ onClose }) => {
  const [entries, setEntries] = useState<KeybindingEntry[]>(() => loadKeybindings());
  const [capturingId, setCapturingId] = useState<KeybindingActionId | null>(null);
  const [conflictMsg, setConflictMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!capturingId) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        setCapturingId(null);
        return;
      }
      const combo = eventToCombo(e);
      if (!combo) return;
      const candidate = entries.map((item) =>
        item.id === capturingId ? { ...item, combo } : item
      );
      const conflicts = findKeybindingConflicts(candidate);
      const conflictIds = conflicts[combo.toUpperCase()];
      if (conflictIds && conflictIds.length > 1) {
        const otherId = conflictIds.find((id) => id !== capturingId);
        const other = entries.find((d) => d.id === otherId);
        setConflictMsg(`Conflito: ${combo} já está em uso por "${other?.label || otherId}".`);
        return;
      }
      setConflictMsg(null);
      setEntries(candidate);
      saveKeybindings(candidate);
      setCapturingId(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [entries, capturingId]);

  const handleReset = () => {
    const defaults = DEFAULT_KEYBINDINGS.map((k) => ({ ...k }));
    setEntries(defaults);
    saveKeybindings(defaults);
    setConflictMsg(null);
    setCapturingId(null);
  };

  return (
    <AccessibleDialog
      ariaLabel="Atalhos de Teclado Customizáveis"
      onClose={onClose}
      disableEscape={Boolean(capturingId)}
      closeOnBackdropClick
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-2xl w-full max-w-2xl max-h-[85vh] flex flex-col overflow-hidden text-xs">
        <div className="px-4 py-3 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Keyboard className="w-4 h-4 text-blue-700 dark:text-blue-400" />
            <h2 className="font-display font-bold text-sm text-slate-900 dark:text-slate-100">
              Atalhos de Teclado Customizáveis
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleReset}
              className="px-2.5 py-1 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Restaurar Padrões
            </button>
            <button type="button" onClick={onClose} aria-label="Fechar" className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-4 flex-1 min-h-0 overflow-auto space-y-3">
          <p className="text-slate-500">
            Clique em um atalho para gravar uma nova combinação (ex: <code className="font-mono">Ctrl+Enter</code>). Pressione <code className="font-mono">Esc</code> para cancelar a captura.
          </p>

          {conflictMsg && (
            <div role="alert" className="p-2.5 bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 rounded text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              {conflictMsg}
            </div>
          )}

          <div className="border border-slate-200 dark:border-slate-800 rounded divide-y divide-slate-100 dark:divide-slate-800">
            {entries.map((entry) => {
              const isCapturing = capturingId === entry.id;
              return (
                <div key={entry.id} className="px-3 py-2 flex items-center justify-between gap-3">
                  <div>
                    <div className="font-medium text-slate-900 dark:text-slate-100">{entry.label}</div>
                    <div className="text-[11px] text-slate-400">{entry.category} · Padrão: {entry.defaultCombo}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setConflictMsg(null);
                      setCapturingId(isCapturing ? null : entry.id);
                    }}
                    className={`px-3 py-1 font-mono rounded border text-[11px] min-w-[130px] text-center ${
                      isCapturing
                        ? 'bg-blue-700 text-white border-blue-700 animate-pulse'
                        : 'bg-slate-50 dark:bg-slate-950 border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:border-blue-500'
                    }`}
                  >
                    {isCapturing ? 'Pressione a tecla...' : entry.combo || entry.defaultCombo}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </AccessibleDialog>
  );
};

/* ============================================================================
 * 3. Opt-In AI Assistant Settings Modal (#73)
 * ========================================================================== */
interface AiAssistantModalProps {
  onClose: () => void;
}

export const AiAssistantModal: React.FC<AiAssistantModalProps> = ({ onClose }) => {
  const aiBridge = typeof window !== 'undefined' ? window.ibforgeDesktop?.ai : undefined;
  const [config, setConfig] = useState<DesktopAiConfig>({
    enabled: false,
    provider: 'ollama',
    endpoint: 'http://127.0.0.1:11434',
    model: 'qwen2.5-coder:7b',
    sendSchemaContext: false,
    hasApiKey: false,
  });
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (!aiBridge) return;
    void aiBridge.getConfig().then((res) => {
      if (res.ok && res.config) setConfig(res.config);
    });
  }, [aiBridge]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!aiBridge) return;
    setSaving(true);
    setFeedback(null);
    try {
      const res = await aiBridge.setConfig({
        enabled: config.enabled,
        provider: config.provider,
        endpoint: config.endpoint,
        model: config.model,
        sendSchemaContext: config.sendSchemaContext,
        ...(apiKeyDraft.trim() ? { apiKey: apiKeyDraft.trim() } : {}),
      });
      if (res.ok && res.config) {
        setConfig(res.config);
        setApiKeyDraft('');
        setFeedback({ type: 'ok', text: 'Configuração do Assistente IA salva com segurança.' });
      } else {
        setFeedback({ type: 'error', text: res.error || 'Falha ao salvar configuração.' });
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <AccessibleDialog ariaLabel="Configuração do Assistente IA Opt-In" onClose={onClose} closeOnBackdropClick>
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-2xl w-full max-w-xl overflow-hidden text-xs">
        <div className="px-4 py-3 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-violet-600 dark:text-violet-400" />
            <h2 className="font-display font-bold text-sm text-slate-900 dark:text-slate-100">
              Assistente IA Firebird (Opt-In)
            </h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Fechar" className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200">
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-4 space-y-3">
          <div className="p-2.5 rounded border border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200 flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <strong>Privacidade por padrão:</strong> o assistente vem <strong>desativado</strong>. Nenhum dado de tabela ou consulta sai da sua máquina sem ativação explícita. Chaves API são protegidas via criptografia do sistema operacional.
            </div>
          </div>

          {!aiBridge ? (
            <div className="p-3 rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300">
              A integração local (Ollama) ou HTTPS externa (OpenAI-compatível) está disponível no aplicativo desktop (.exe). O diagnóstico offline de erros ISC/GDS funciona em todos os ambientes.
            </div>
          ) : (
            <>
              <label className="flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.enabled}
                  onChange={(e) => setConfig((c) => ({ ...c, enabled: e.target.checked }))}
                />
                Habilitar Assistente IA sob demanda (botão "Explicar com IA")
              </label>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="font-medium text-slate-600 dark:text-slate-400">Provedor</span>
                  <select
                    value={config.provider}
                    onChange={(e) => {
                      const nextProv = e.target.value as DesktopAiConfig['provider'];
                      setConfig((c) => ({
                        ...c,
                        provider: nextProv,
                        endpoint:
                          nextProv === 'ollama'
                            ? 'http://127.0.0.1:11434'
                            : 'https://api.openai.com/v1',
                        model: nextProv === 'ollama' ? 'qwen2.5-coder:7b' : 'gpt-4o-mini',
                      }));
                    }}
                    className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
                  >
                    <option value="ollama">Ollama Local (127.0.0.1 — 100% offline)</option>
                    <option value="openai-compatible">API OpenAI-Compatível (HTTPS obrigatório)</option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="font-medium text-slate-600 dark:text-slate-400">Modelo</span>
                  <input
                    value={config.model}
                    onChange={(e) => setConfig((c) => ({ ...c, model: e.target.value }))}
                    placeholder="qwen2.5-coder:7b"
                    className="w-full px-2.5 py-1.5 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <span className="font-medium text-slate-600 dark:text-slate-400">Endpoint</span>
                <input
                  value={config.endpoint}
                  onChange={(e) => setConfig((c) => ({ ...c, endpoint: e.target.value }))}
                  className="w-full px-2.5 py-1.5 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
                />
              </label>

              {config.provider === 'openai-compatible' && (
                <label className="block space-y-1">
                  <span className="font-medium text-slate-600 dark:text-slate-400">
                    Chave API {config.hasApiKey ? '(já salva criptografada — deixe em branco para manter)' : ''}
                  </span>
                  <input
                    type="password"
                    value={apiKeyDraft}
                    onChange={(e) => setApiKeyDraft(e.target.value)}
                    placeholder="sk-..."
                    className="w-full px-2.5 py-1.5 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
                  />
                </label>
              )}

              <label className="flex items-center gap-2 text-slate-600 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.sendSchemaContext}
                  onChange={(e) => setConfig((c) => ({ ...c, sendSchemaContext: e.target.checked }))}
                />
                Permitir envio de nomes de tabelas/colunas (nunca envia linhas de dados)
              </label>

              {feedback && (
                <div
                  className={`p-2 rounded flex items-center gap-1.5 ${
                    feedback.type === 'ok'
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200'
                      : 'bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-200'
                  }`}
                >
                  {feedback.type === 'ok' ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertTriangle className="w-3.5 h-3.5" />}
                  {feedback.text}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3 py-1.5 border border-slate-200 dark:border-slate-700 rounded"
                >
                  Fechar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-3.5 py-1.5 bg-violet-700 hover:bg-violet-800 text-white font-semibold rounded disabled:opacity-50"
                >
                  {saving ? 'Salvando...' : 'Salvar Configuração'}
                </button>
              </div>
            </>
          )}
        </form>
      </div>
    </AccessibleDialog>
  );
};
