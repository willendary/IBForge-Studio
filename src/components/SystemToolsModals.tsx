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
  ChevronDown,
  ChevronRight,
} from 'lucide-react';
import { AccessibleDialog } from './AccessibleDialog';
import { DesktopAiConfig, DesktopAiModel, DesktopLogEntry } from '../engine/autoUpdater';
import { AI_PROVIDER_PRESETS, getAiService } from '../engine/aiService';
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
 * 3. AI Assistant Configuration Modal (OpenCode / Ollama / OpenAI-Compatible)
 * ========================================================================== */
interface AiAssistantModalProps {
  onClose: () => void;
  onConfigSaved?: (config: DesktopAiConfig) => void;
}

export const AiAssistantModal: React.FC<AiAssistantModalProps> = ({ onClose, onConfigSaved }) => {
  const aiService = getAiService();
  const [config, setConfig] = useState<DesktopAiConfig>({
    enabled: true,
    provider: 'opencode',
    endpoint: AI_PROVIDER_PRESETS.opencode.endpoint,
    model: AI_PROVIDER_PRESETS.opencode.model,
    sendSchemaContext: true,
    hasApiKey: false,
    apiKeySource: 'none',
    temperature: 0.2,
    maxTokens: 0,
    timeoutMs: 180000,
    autoExecuteReadOnly: true,
  });
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const [clearApiKey, setClearApiKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);
  const [models, setModels] = useState<DesktopAiModel[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);

  useEffect(() => {
    let mounted = true;
    void aiService.getConfig().then((res) => {
      if (mounted && res.ok && res.config) {
        setConfig((prev) => ({ ...prev, ...res.config }));
      }
    });
    return () => {
      mounted = false;
    };
  }, []);

  const handleLoadModels = async () => {
    setLoadingModels(true);
    setFeedback(null);
    try {
      const res = await aiService.listModels({
        provider: config.provider,
        endpoint: config.endpoint,
        ...(apiKeyDraft.trim() ? { apiKey: apiKeyDraft.trim() } : {}),
      });
      if (res.ok && res.models) {
        const sorted = [...res.models].sort(
          (a, b) => Number(Boolean(b.free)) - Number(Boolean(a.free)) || a.id.localeCompare(b.id)
        );
        setModels(sorted);
        setFeedback({ type: 'ok', text: `${sorted.length} modelo(s) carregado(s) do provedor.` });
      } else {
        setFeedback({ type: 'error', text: res.error || 'Falha ao listar modelos.' });
      }
    } finally {
      setLoadingModels(false);
    }
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setFeedback(null);
    try {
      const res = await aiService.testConnection({
        provider: config.provider,
        endpoint: config.endpoint,
        ...(apiKeyDraft.trim() ? { apiKey: apiKeyDraft.trim() } : {}),
      });
      if (res.ok) {
        setFeedback({
          type: 'ok',
          text:
            res.message ||
            `Conexão OK${typeof res.latencyMs === 'number' ? ` (${res.latencyMs}ms)` : ''}${
              typeof res.modelCount === 'number' ? ` · ${res.modelCount} modelo(s)` : ''
            }.`,
        });
      } else {
        setFeedback({ type: 'error', text: res.error || 'Falha ao testar conexão com o provedor.' });
      }
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const res = await aiService.setConfig({
        enabled: config.enabled,
        provider: config.provider,
        endpoint: config.endpoint,
        model: config.model,
        sendSchemaContext: config.sendSchemaContext,
        temperature: config.temperature,
        maxTokens: config.maxTokens,
        timeoutMs: config.timeoutMs,
        autoExecuteReadOnly: config.autoExecuteReadOnly,
        ...(apiKeyDraft.trim() ? { apiKey: apiKeyDraft.trim() } : {}),
        ...(clearApiKey && !apiKeyDraft.trim() ? { clearApiKey: true } : {}),
      });
      if (res.ok && res.config) {
        setConfig(res.config);
        setApiKeyDraft('');
        setClearApiKey(false);
        onConfigSaved?.(res.config);
        setFeedback({ type: 'ok', text: 'Configuração do Assistente IA salva com segurança.' });
      } else {
        setFeedback({ type: 'error', text: res.error || 'Falha ao salvar configuração.' });
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <AccessibleDialog ariaLabel="Configuração do Assistente IA" onClose={onClose} closeOnBackdropClick>
      <div
        data-testid="ai-settings-modal"
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-2xl w-full max-w-2xl overflow-hidden text-xs"
      >
        <div className="px-4 py-3 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <h2 className="font-display font-bold text-sm text-slate-900 dark:text-slate-100">
              Assistente IA Firebird — OpenCode & Segurança
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-4 space-y-3.5 max-h-[82vh] overflow-y-auto">
          <div className="p-2.5 rounded border border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200 flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <strong>Armazenamento Seguro:</strong> a API Key nunca fica exposta no código ou logs e é protegida via criptografia local (ou pela variável <code className="font-mono">OPENCODE_API_KEY</code>). Comandos de alteração (Cat. 2) e destrutivos (Cat. 3) sempre exigem confirmação manual.
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="font-medium text-slate-600 dark:text-slate-400">Provedor</span>
              <select
                data-testid="ai-provider-select"
                value={config.provider}
                onChange={(e) => {
                  const nextProv = e.target.value as DesktopAiConfig['provider'];
                  setModels([]);
                  setConfig((c) => ({
                    ...c,
                    provider: nextProv,
                    endpoint: AI_PROVIDER_PRESETS[nextProv].endpoint,
                    model: AI_PROVIDER_PRESETS[nextProv].model,
                  }));
                }}
                className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
              >
                <option value="opencode">OpenCode (Zen / Console)</option>
                <option value="ollama">Ollama Local (127.0.0.1 — Offline)</option>
                <option value="openai-compatible">API OpenAI-Compatível (HTTPS)</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="font-medium text-slate-600 dark:text-slate-400">Modelo</span>
              <div className="flex gap-1.5">
                <input
                  data-testid="ai-model-input"
                  value={config.model}
                  onChange={(e) => setConfig((c) => ({ ...c, model: e.target.value }))}
                  placeholder={AI_PROVIDER_PRESETS[config.provider].model}
                  list="ibforge-ai-models"
                  className="w-full min-w-0 px-2.5 py-1.5 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
                />
                <button
                  type="button"
                  onClick={() => void handleLoadModels()}
                  disabled={loadingModels}
                  title="Carregar modelos disponíveis no provedor"
                  aria-label="Carregar modelos disponíveis no provedor"
                  className="shrink-0 px-2 border border-slate-200 dark:border-slate-700 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingModels ? 'animate-spin' : ''}`} />
                </button>
              </div>
              <datalist id="ibforge-ai-models">
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.free ? `${m.name || m.id} (grátis)` : m.name || m.id}
                  </option>
                ))}
              </datalist>
            </label>
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-slate-600 dark:text-slate-400">Endpoint da API</span>
              {config.provider === 'opencode' && (
                <div className="flex items-center gap-1.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() =>
                      setConfig((c) => ({ ...c, endpoint: AI_PROVIDER_PRESETS.opencode.endpoint }))
                    }
                    className="text-blue-700 dark:text-blue-400 hover:underline"
                  >
                    OpenCode Zen
                  </button>
                  <span className="text-slate-400">·</span>
                  <button
                    type="button"
                    onClick={() =>
                      setConfig((c) => ({
                        ...c,
                        endpoint:
                          AI_PROVIDER_PRESETS.opencode.consoleEndpoint ||
                          AI_PROVIDER_PRESETS.opencode.endpoint,
                      }))
                    }
                    className="text-blue-700 dark:text-blue-400 hover:underline"
                  >
                    OpenCode Console
                  </button>
                </div>
              )}
            </div>
            <input
              data-testid="ai-endpoint-input"
              value={config.endpoint}
              onChange={(e) => setConfig((c) => ({ ...c, endpoint: e.target.value }))}
              className="w-full px-2.5 py-1.5 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
            />
          </div>

          {config.provider !== 'ollama' && (
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-medium text-slate-600 dark:text-slate-400">
                  API Key{' '}
                  {config.apiKeySource === 'env'
                    ? '(carregada de OPENCODE_API_KEY)'
                    : config.hasApiKey
                    ? '(salva criptografada — deixe em branco para manter)'
                    : '(não configurada)'}
                </span>
                {config.hasApiKey && config.apiKeySource !== 'env' && (
                  <button
                    type="button"
                    onClick={() => {
                      setClearApiKey(true);
                      setApiKeyDraft('');
                      setConfig((c) => ({ ...c, hasApiKey: false, apiKeySource: 'none' }));
                    }}
                    className="text-[11px] text-red-600 dark:text-red-400 hover:underline"
                  >
                    Remover chave
                  </button>
                )}
              </div>
              <input
                type="password"
                data-testid="ai-apikey-input"
                value={apiKeyDraft}
                onChange={(e) => {
                  setApiKeyDraft(e.target.value);
                  setClearApiKey(false);
                }}
                placeholder={config.hasApiKey ? '••••••••••••••••' : 'sk-...'}
                autoComplete="off"
                className="w-full px-2.5 py-1.5 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
              />
            </div>
          )}

          {/* Advanced Model Tuning (Collapsed by default) */}
          <div className="rounded border border-slate-200 dark:border-slate-800 overflow-hidden">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              aria-expanded={showAdvanced}
              className="w-full px-3 py-2 flex items-center justify-between gap-2 bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-900 text-left"
            >
              <span className="flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-300">
                {showAdvanced ? (
                  <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 text-slate-500" />
                )}
                Configurações avançadas (opcional)
              </span>
              <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                Temp {config.temperature ?? 0.2} · Resposta {(config.maxTokens ?? 0) > 0 ? config.maxTokens : 'Auto'} · {Math.round((config.timeoutMs ?? 180000) / 1000)}s
              </span>
            </button>

            {showAdvanced && (
              <div className="p-3 space-y-3 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="space-y-1">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Temperatura</span>
                    <select
                      value={
                        [0, 0.2, 0.5, 0.7].includes(Number(config.temperature ?? 0.2))
                          ? String(Number(config.temperature ?? 0.2))
                          : 'custom'
                      }
                      onChange={(e) => {
                        if (e.target.value !== 'custom') {
                          setConfig((c) => ({ ...c, temperature: Number(e.target.value) }));
                        }
                      }}
                      className="w-full px-2 py-1 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
                    >
                      <option value="0">0.0 — Máxima precisão</option>
                      <option value="0.2">0.2 — Recomendado (SQL)</option>
                      <option value="0.5">0.5 — Equilibrado</option>
                      <option value="0.7">0.7 — Criativo</option>
                      {![0, 0.2, 0.5, 0.7].includes(Number(config.temperature ?? 0.2)) && (
                        <option value="custom">Personalizado ({config.temperature})</option>
                      )}
                    </select>
                    <p className="text-[10px] leading-snug text-slate-500">
                      Valores baixos evitam que a IA invente colunas ou sintaxe.
                    </p>
                  </label>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-medium text-slate-700 dark:text-slate-300">Limite de resposta</span>
                      <label className="flex items-center gap-1 text-[10px] text-slate-600 dark:text-slate-400 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={(config.maxTokens ?? 0) === 0}
                          onChange={(e) =>
                            setConfig((c) => ({ ...c, maxTokens: e.target.checked ? 0 : 8192 }))
                          }
                        />
                        Auto
                      </label>
                    </div>
                    {(config.maxTokens ?? 0) === 0 ? (
                      <div className="w-full px-2 py-1 text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700 rounded bg-slate-50 dark:bg-slate-950">
                        Automático (modelo)
                      </div>
                    ) : (
                      <input
                        type="number"
                        min={256}
                        max={65536}
                        step={512}
                        value={config.maxTokens ?? 8192}
                        onChange={(e) =>
                          setConfig((c) => ({ ...c, maxTokens: Number(e.target.value) || 0 }))
                        }
                        className="w-full px-2 py-1 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 tabular-nums"
                      />
                    )}
                    <p className="text-[10px] leading-snug text-slate-500">
                      Limita só a <strong>saída</strong>, não o tamanho do script enviado.
                    </p>
                  </div>

                  <label className="space-y-1">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Tempo limite (seg)</span>
                    <input
                      type="number"
                      min={10}
                      max={600}
                      step={30}
                      value={Math.round((config.timeoutMs ?? 180000) / 1000)}
                      onChange={(e) =>
                        setConfig((c) => ({
                          ...c,
                          timeoutMs: Math.max(10, Math.min(600, Number(e.target.value) || 180)) * 1000,
                        }))
                      }
                      className="w-full px-2 py-1 font-mono border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 tabular-nums"
                    />
                    <p className="text-[10px] leading-snug text-slate-500">
                      Até 600s (10 min) para scripts grandes e modelos com raciocínio.
                    </p>
                  </label>
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() =>
                      setConfig((c) => ({
                        ...c,
                        temperature: 0.2,
                        maxTokens: 0,
                        timeoutMs: 180000,
                      }))
                    }
                    className="text-[11px] font-medium text-blue-700 dark:text-blue-400 hover:underline flex items-center gap-1"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Restaurar padrões recomendados
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Safety & Context Policies */}
          <div className="p-2.5 rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-2">
            <label className="flex items-center gap-2 font-medium text-slate-800 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={config.enabled}
                onChange={(e) => setConfig((c) => ({ ...c, enabled: e.target.checked }))}
              />
              Habilitar Assistente IA e Agente DBA no IBForge Studio
            </label>
            <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={config.sendSchemaContext}
                onChange={(e) => setConfig((c) => ({ ...c, sendSchemaContext: e.target.checked }))}
              />
              Enviar metadados de estrutura (tabelas, colunas, código aberto) sob demanda
            </label>
            <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={config.autoExecuteReadOnly !== false}
                onChange={(e) =>
                  setConfig((c) => ({ ...c, autoExecuteReadOnly: e.target.checked }))
                }
              />
              Executar automaticamente consultas SELECT somente leitura (Categoria 1)
            </label>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 pl-5">
              Política fixa: Categoria 2 (INSERT/UPDATE/DELETE com WHERE/DDL) e Categoria 3 (DROP/TRUNCATE/DELETE sem WHERE) nunca executam sem confirmação explícita.
            </p>
          </div>

          {feedback && (
            <div
              data-testid="ai-settings-feedback"
              className={`p-2 rounded flex items-center gap-1.5 ${
                feedback.type === 'ok'
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800'
                  : 'bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-200 border border-red-200 dark:border-red-800'
              }`}
            >
              {feedback.type === 'ok' ? (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{feedback.text}</span>
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              data-testid="ai-test-connection-btn"
              onClick={() => void handleTestConnection()}
              disabled={testing}
              className="px-3 py-1.5 border border-slate-300 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 font-medium flex items-center gap-1.5 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${testing ? 'animate-spin' : ''}`} />
              <span>{testing ? 'Testando...' : 'Testar Conexão'}</span>
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Fechar
              </button>
              <button
                type="submit"
                data-testid="ai-save-config-btn"
                disabled={saving}
                className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white font-semibold rounded disabled:opacity-50"
              >
                {saving ? 'Salvando...' : 'Salvar Configuração'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </AccessibleDialog>
  );
};
