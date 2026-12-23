import {
  AiChatCompletionResponse,
  AiChatMessagePayload,
  AiTestConnectionResponse,
  AiToolSchema,
  DesktopAiConfig,
  DesktopAiModel,
} from './autoUpdater';

export const AI_PROVIDER_PRESETS: Record<
  DesktopAiConfig['provider'],
  { label: string; endpoint: string; model: string; consoleEndpoint?: string }
> = {
  opencode: {
    label: 'OpenCode (Zen / Console)',
    endpoint: 'https://opencode.ai/zen/v1/chat/completions',
    consoleEndpoint: 'https://opencode.ai/inference/openai/v1/chat/completions',
    model: 'deepseek-v4.1-flash',
  },
  ollama: {
    label: 'Ollama Local (127.0.0.1)',
    endpoint: 'http://127.0.0.1:11434/v1/chat/completions',
    model: 'qwen2.5-coder:7b',
  },
  'openai-compatible': {
    label: 'API OpenAI-Compatível (HTTPS)',
    endpoint: 'https://api.openai.com/v1/chat/completions',
    model: 'gpt-4o-mini',
  },
};

export interface AiChatRequest {
  requestId?: string;
  messages: AiChatMessagePayload[];
  tools?: AiToolSchema[];
  toolChoice?: 'auto' | 'none';
  model?: string;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface AiServiceClient {
  getConfig: () => Promise<{ ok: boolean; config?: DesktopAiConfig; error?: string }>;
  setConfig: (
    update: Partial<Omit<DesktopAiConfig, 'hasApiKey' | 'apiKeySource'>> & {
      apiKey?: string;
      clearApiKey?: boolean;
    }
  ) => Promise<{ ok: boolean; config?: DesktopAiConfig; error?: string }>;
  testConnection: (draft?: {
    provider?: DesktopAiConfig['provider'];
    endpoint?: string;
    apiKey?: string;
  }) => Promise<AiTestConnectionResponse>;
  listModels: (draft?: {
    provider?: DesktopAiConfig['provider'];
    endpoint?: string;
    apiKey?: string;
  }) => Promise<{ ok: boolean; models?: DesktopAiModel[]; error?: string }>;
  chat: (payload: AiChatRequest) => Promise<AiChatCompletionResponse>;
  cancelRequest: (requestId: string) => Promise<{ ok: boolean; canceled?: boolean }>;
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    ...init,
  });
  const text = await res.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    return { ok: false, error: `Resposta inválida do servidor local (HTTP ${res.status}).` } as T;
  }
}

/**
 * Unified AI client that transparently uses Electron IPC (`window.ibforgeDesktop.ai`)
 * in the desktop app and local server proxy routes (`/api/ai/*`) in Web/dev mode.
 */
export function getAiService(): AiServiceClient {
  const bridge = typeof window !== 'undefined' ? window.ibforgeDesktop?.ai : undefined;

  return {
    async getConfig() {
      if (bridge?.getConfig) return bridge.getConfig();
      return fetchJson<{ ok: boolean; config?: DesktopAiConfig; error?: string }>('/api/ai/config', {
        method: 'GET',
      });
    },

    async setConfig(update) {
      if (bridge?.setConfig) return bridge.setConfig(update);
      return fetchJson<{ ok: boolean; config?: DesktopAiConfig; error?: string }>('/api/ai/config', {
        method: 'POST',
        body: JSON.stringify(update),
      });
    },

    async testConnection(draft) {
      if (bridge?.testConnection) return bridge.testConnection(draft);
      return fetchJson<AiTestConnectionResponse>('/api/ai/test', {
        method: 'POST',
        body: JSON.stringify(draft || {}),
      });
    },

    async listModels(draft) {
      if (bridge?.listModels) return bridge.listModels(draft);
      return fetchJson<{ ok: boolean; models?: DesktopAiModel[]; error?: string }>('/api/ai/models', {
        method: 'POST',
        body: JSON.stringify(draft || {}),
      });
    },

    async chat(payload) {
      const { signal, ...wirePayload } = payload;
      if (bridge?.chat) {
        if (signal) {
          const onAbort = () => {
            if (wirePayload.requestId && bridge.cancelRequest) {
              void bridge.cancelRequest(wirePayload.requestId);
            }
          };
          if (signal.aborted) {
            return { ok: false, canceled: true, error: 'Requisição cancelada pelo usuário.' };
          }
          signal.addEventListener('abort', onAbort, { once: true });
          try {
            return await bridge.chat(wirePayload);
          } finally {
            signal.removeEventListener('abort', onAbort);
          }
        }
        return bridge.chat(wirePayload);
      }

      try {
        return await fetchJson<AiChatCompletionResponse>('/api/ai/chat', {
          method: 'POST',
          body: JSON.stringify(wirePayload),
          signal,
        });
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          if (wirePayload.requestId) {
            void fetchJson('/api/ai/cancel', {
              method: 'POST',
              body: JSON.stringify({ requestId: wirePayload.requestId }),
            }).catch(() => {});
          }
          return { ok: false, canceled: true, error: 'Requisição cancelada pelo usuário.' };
        }
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Falha ao comunicar com o servidor de IA.',
        };
      }
    },

    async cancelRequest(requestId: string) {
      if (bridge?.cancelRequest) return bridge.cancelRequest(requestId);
      return fetchJson<{ ok: boolean; canceled?: boolean }>('/api/ai/cancel', {
        method: 'POST',
        body: JSON.stringify({ requestId }),
      });
    },
  };
}
