const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const crypto = require('crypto');

const AI_PROVIDERS = ['ollama', 'openai-compatible', 'opencode'];

// Defaults per provider. OpenCode Zen / Console are OpenAI-compatible gateways
// authenticated with an OpenCode API key (Bearer token).
const PROVIDER_PRESETS = {
  ollama: {
    endpoint: 'http://127.0.0.1:11434/v1/chat/completions',
    model: 'qwen2.5-coder:7b',
  },
  'openai-compatible': {
    endpoint: 'https://api.openai.com/v1/chat/completions',
    model: 'gpt-4o-mini',
  },
  opencode: {
    endpoint: 'https://opencode.ai/zen/v1/chat/completions',
    model: 'deepseek-v4.1-flash',
  },
};

const MAX_USER_CONTENT_LEN = 200000;
const MAX_TOKENS_CAP = 65536;
const MIN_TIMEOUT_MS = 10000;
const MAX_TIMEOUT_MS = 600000;

const DEFAULT_CONFIG = {
  enabled: false,
  provider: 'opencode', // 'opencode' | 'ollama' | 'openai-compatible'
  endpoint: PROVIDER_PRESETS.opencode.endpoint,
  model: PROVIDER_PRESETS.opencode.model,
  sendSchemaContext: false,
  hasApiKey: false,
  temperature: 0.2,
  maxTokens: 0, // 0 = Automático (usa o limite padrão do modelo sem forçar max_tokens)
  timeoutMs: 180000, // 3 minutos para comportar scripts grandes e modelos com raciocínio interno
  autoExecuteReadOnly: true,
};

const REQUEST_TIMEOUT_MS = DEFAULT_CONFIG.timeoutMs;

function normalizeProvider(value) {
  return AI_PROVIDERS.includes(value) ? value : 'opencode';
}

function clampNumber(val, min, max, fallback) {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

function normalizeMaxTokens(val, fallback = DEFAULT_CONFIG.maxTokens) {
  if (val === undefined || val === null || val === '') return fallback;
  if (String(val).toLowerCase() === 'auto') return 0;
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  if (num <= 0) return 0;
  return Math.round(Math.max(256, Math.min(MAX_TOKENS_CAP, num)));
}

/**
 * Accepts either a full chat-completions URL or a base URL ("https://host/v1",
 * "http://127.0.0.1:11434") and returns the chat-completions URL.
 */
function resolveChatCompletionsUrl(rawUrl) {
  const value = String(rawUrl || '').trim();
  if (!value) return value;
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return value;
  }
  let pathname = parsed.pathname.replace(/\/+$/, '');
  if (/\/chat\/completions$/i.test(pathname)) return parsed.toString();
  if (!pathname) pathname = '/v1';
  parsed.pathname = `${pathname}/chat/completions`;
  return parsed.toString();
}

/** Derives the OpenAI-compatible "/models" URL from a chat-completions URL. */
function resolveModelsUrl(rawUrl) {
  const chatUrl = resolveChatCompletionsUrl(rawUrl);
  try {
    const parsed = new URL(chatUrl);
    parsed.pathname = parsed.pathname.replace(/\/chat\/completions\/?$/i, '/models');
    parsed.search = '';
    return parsed.toString();
  } catch {
    return '';
  }
}

function extractErrorMessage(statusCode, data) {
  let detail = '';
  try {
    const json = JSON.parse(data);
    detail =
      (json && json.error && (json.error.message || (typeof json.error === 'string' ? json.error : ''))) ||
      (json && json.message) ||
      '';
  } catch {
    detail = '';
  }
  const hints = {
    401: 'Chave API inválida ou ausente.',
    403: 'Acesso negado pelo provedor.',
    404: 'Endpoint ou modelo não encontrado.',
    429: 'Limite de uso/requisições atingido.',
  };
  const base = `Endpoint IA retornou HTTP ${statusCode}.`;
  const extra = String(detail || hints[statusCode] || '').slice(0, 400);
  return extra ? `${base} ${extra}` : base;
}

const MAX_TOOL_CONTENT_LEN = 96000;

function extractMessageText(rawContent) {
  if (typeof rawContent === 'string') return rawContent;
  if (Array.isArray(rawContent)) {
    return rawContent
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object' && typeof part.text === 'string') {
          return part.text;
        }
        return '';
      })
      .filter(Boolean)
      .join('\n');
  }
  return '';
}

function stripReasoning(text) {
  return extractMessageText(text)
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*$/i, '')
    .trim();
}

function extractReasoningOnlyText(rawText, reasoningText) {
  const fromField = extractMessageText(reasoningText).trim();
  if (fromField) return fromField;
  const text = extractMessageText(rawText);
  const matches = [];
  const regex = /<think>([\s\S]*?)<\/think>/gi;
  let match;
  while ((match = regex.exec(text)) !== null) {
    if (match[1] && match[1].trim()) matches.push(match[1].trim());
  }
  if (matches.length > 0) return matches.join('\n\n');
  const unclosed = text.match(/<think>([\s\S]*)$/i);
  if (unclosed && unclosed[1] && unclosed[1].trim()) return unclosed[1].trim();
  return '';
}

const REASONING_RETRY_PROMPT =
  'Você concluiu o raciocínio interno mas não exibiu a resposta final. Apresente agora diretamente a resposta final objetiva em Português do Brasil com base nas informações já coletadas, sem chamar ferramentas.';

function sanitizeToolContent(raw, maxLen = MAX_TOOL_CONTENT_LEN) {
  const redacted = redactSecrets(raw, Math.max(String(raw || '').length, maxLen));
  if (redacted.length <= maxLen) return redacted;
  const previewLen = Math.max(0, maxLen - 260);
  return JSON.stringify({
    ok: true,
    truncated: true,
    note: 'Saída da ferramenta resumida automaticamente por exceder o limite seguro de envio.',
    preview: redacted.slice(0, previewLen),
  });
}

function buildEmptyResponseError({ choice, rawText, reasoningText }) {
  if (!choice) {
    return 'O provedor de IA retornou uma resposta sem escolhas (choices vazio).';
  }
  const finishReason = String(choice.finish_reason || '').toLowerCase();
  const hasThinking = Boolean(
    String(reasoningText || '').trim() || /<think>/i.test(String(rawText || ''))
  );
  if (finishReason === 'length') {
    if (hasThinking) {
      return 'O modelo atingiu o limite de tokens de resposta durante o raciocínio interno antes de gerar o texto final. Em Configurações avançadas da IA, deixe "Limite de resposta" em Automático (ou aumente o valor) ou escolha um modelo mais direto.';
    }
    return 'O modelo atingiu o limite de tokens de resposta antes de emitir um texto visível. Em Configurações avançadas da IA, deixe "Limite de resposta" em Automático ou aumente o valor.';
  }
  if (finishReason === 'content_filter') {
    return 'A resposta foi bloqueada pelo filtro de conteúdo do provedor de IA.';
  }
  if (hasThinking) {
    return 'O modelo retornou apenas raciocínio interno, sem resposta final. Tente novamente ou deixe "Limite de resposta" em Automático em Configurações avançadas.';
  }
  if (finishReason && finishReason !== 'stop') {
    return `Resposta vazia recebida do provedor de IA (finish_reason: ${finishReason}).`;
  }
  return 'Resposta vazia recebida do provedor de IA.';
}

function extractNormalizedToolCalls(msg) {
  if (msg && Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
    return msg.tool_calls;
  }
  // Legacy OpenAI function_call fallback
  if (msg && msg.function_call && msg.function_call.name) {
    return [
      {
        id: msg.function_call.id || `fc_${Date.now().toString(36)}`,
        type: 'function',
        function: {
          name: String(msg.function_call.name),
          arguments:
            typeof msg.function_call.arguments === 'string'
              ? msg.function_call.arguments
              : JSON.stringify(msg.function_call.arguments || {}),
        },
      },
    ];
  }
  return [];
}

function isAllowedAiEndpoint(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    return { ok: false, reason: 'URL de endpoint inválida.' };
  }

  const proto = parsed.protocol.toLowerCase();
  const host = parsed.hostname.toLowerCase();

  // Local LLM servers (Ollama / LM Studio / LocalAI) are allowed over HTTP/HTTPS on loopback only
  const isLoopback = host === '127.0.0.1' || host === 'localhost' || host === '::1';
  if (isLoopback) {
    if (proto !== 'http:' && proto !== 'https:') {
      return { ok: false, reason: 'Apenas HTTP/HTTPS é permitido para endpoints locais.' };
    }
    return { ok: true, parsed };
  }

  // Remote endpoints MUST use HTTPS and MUST NOT target private/metadata IP ranges
  if (proto !== 'https:') {
    return { ok: false, reason: 'Endpoints externos devem utilizar HTTPS.' };
  }
  if (
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
    /^169\.254\./.test(host) ||
    host === '0.0.0.0' ||
    host.endsWith('.local')
  ) {
    return { ok: false, reason: 'Endereços privados/metadata não são permitidos como endpoint remoto.' };
  }
  return { ok: true, parsed };
}

function redactSecrets(text, maxLen = 16000) {
  return String(text || '')
    .replace(/(password\s*[:=]\s*)(['"]?)[^'"\s,;)]+\2/gi, '$1[REDACTED]')
    .replace(/(api[_-]?key\s*[:=]\s*)(['"]?)[^'"\s,;)]+\2/gi, '$1[REDACTED]')
    .slice(0, maxLen);
}

function sanitizePromptContext(payload = {}) {
  return {
    task: String(payload.task || 'diagnose_error'),
    sql: redactSecrets(payload.sql, 32000),
    errorText: redactSecrets(payload.errorText, 8000),
    planText: redactSecrets(payload.planText, 4000),
    firebirdVersion: redactSecrets(payload.firebirdVersion, 60),
    schemaSummary: payload.includeSchema ? redactSecrets(payload.schemaSummary, 16000) : '',
  };
}

/**
 * Local AES-256-GCM fallback encryption for non-Electron server mode (e.g. local
 * Express server.ts). Keys are stored with 0600 permissions in a local data file.
 */
function createLocalCipher(configFile) {
  if (!configFile) return null;
  const keyFile = path.join(path.dirname(configFile), '.ai-local.key');
  const getKey = () => {
    fs.mkdirSync(path.dirname(keyFile), { recursive: true });
    if (fs.existsSync(keyFile)) {
      const hex = fs.readFileSync(keyFile, 'utf-8').trim();
      const buf = Buffer.from(hex, 'hex');
      if (buf.length === 32) return buf;
    }
    const fresh = crypto.randomBytes(32);
    fs.writeFileSync(keyFile, fresh.toString('hex'), { encoding: 'utf-8', mode: 0o600 });
    return fresh;
  };
  return {
    isEncryptionAvailable: () => true,
    encryptString: (plaintext) => {
      const key = getKey();
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
      const tag = cipher.getAuthTag();
      return Buffer.concat([iv, tag, enc]);
    },
    decryptString: (buf) => {
      if (!Buffer.isBuffer(buf) || buf.length < 29) return '';
      const key = getKey();
      const iv = buf.subarray(0, 12);
      const tag = buf.subarray(12, 28);
      const enc = buf.subarray(28);
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
    },
  };
}

function createAiProvider({ configFile, safeStorage, allowLocalCipher = false, env = process.env }) {
  const effectiveStorage = safeStorage || (allowLocalCipher ? createLocalCipher(configFile) : null);
  const activeRequests = new Map();

  function getEnvApiKey(provider) {
    if (provider === 'opencode') {
      return String((env && env.OPENCODE_API_KEY) || '').trim();
    }
    return '';
  }

  function readRaw() {
    if (!configFile || !fs.existsSync(configFile)) {
      const envOpenCodeKey = getEnvApiKey('opencode');
      if (envOpenCodeKey && allowLocalCipher) {
        return {
          ...DEFAULT_CONFIG,
          enabled: true,
          provider: 'opencode',
          endpoint: PROVIDER_PRESETS.opencode.endpoint,
          model: PROVIDER_PRESETS.opencode.model,
          sendSchemaContext: true,
          encryptedApiKey: '',
        };
      }
      return { ...DEFAULT_CONFIG, encryptedApiKey: '' };
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(configFile, 'utf-8'));
      return {
        ...DEFAULT_CONFIG,
        ...parsed,
        enabled: Boolean(parsed.enabled),
        sendSchemaContext: Boolean(parsed.sendSchemaContext),
        temperature: clampNumber(parsed.temperature, 0, 1.5, DEFAULT_CONFIG.temperature),
        maxTokens: normalizeMaxTokens(parsed.maxTokens, DEFAULT_CONFIG.maxTokens),
        timeoutMs: Math.round(clampNumber(parsed.timeoutMs, MIN_TIMEOUT_MS, MAX_TIMEOUT_MS, DEFAULT_CONFIG.timeoutMs)),
        autoExecuteReadOnly:
          parsed.autoExecuteReadOnly !== undefined ? Boolean(parsed.autoExecuteReadOnly) : true,
      };
    } catch {
      return { ...DEFAULT_CONFIG, encryptedApiKey: '' };
    }
  }

  function decryptKey(raw, providerOverride) {
    const prov = normalizeProvider(providerOverride || raw.provider);
    if (raw.encryptedApiKey) {
      try {
        const buf = Buffer.from(raw.encryptedApiKey, 'base64');
        if (effectiveStorage && effectiveStorage.isEncryptionAvailable && effectiveStorage.isEncryptionAvailable()) {
          const decrypted = effectiveStorage.decryptString(buf);
          if (decrypted) return decrypted;
        }
      } catch {
        // fall through to env fallback
      }
    }
    return getEnvApiKey(prov);
  }

  function getConfig() {
    const raw = readRaw();
    const provider = normalizeProvider(raw.provider);
    const hasEnvKey = Boolean(getEnvApiKey(provider));
    return {
      enabled: Boolean(raw.enabled),
      provider,
      endpoint: raw.endpoint || PROVIDER_PRESETS[provider].endpoint,
      model: raw.model || PROVIDER_PRESETS[provider].model,
      sendSchemaContext: Boolean(raw.sendSchemaContext),
      hasApiKey: Boolean(raw.encryptedApiKey) || hasEnvKey,
      apiKeySource: raw.encryptedApiKey ? 'stored' : hasEnvKey ? 'env' : 'none',
      temperature: clampNumber(raw.temperature, 0, 1.5, DEFAULT_CONFIG.temperature),
      maxTokens: normalizeMaxTokens(raw.maxTokens, DEFAULT_CONFIG.maxTokens),
      timeoutMs: Math.round(clampNumber(raw.timeoutMs, MIN_TIMEOUT_MS, MAX_TIMEOUT_MS, DEFAULT_CONFIG.timeoutMs)),
      autoExecuteReadOnly:
        raw.autoExecuteReadOnly !== undefined ? Boolean(raw.autoExecuteReadOnly) : true,
    };
  }

  function setConfig(update = {}) {
    const prev = readRaw();
    const nextProvider = normalizeProvider(update.provider !== undefined ? update.provider : prev.provider);
    const providerChanged = nextProvider !== normalizeProvider(prev.provider);
    const rawEndpoint =
      update.endpoint !== undefined ? String(update.endpoint).trim() : providerChanged ? '' : prev.endpoint;
    const nextEndpoint = rawEndpoint
      ? resolveChatCompletionsUrl(rawEndpoint)
      : PROVIDER_PRESETS[nextProvider].endpoint;
    if (nextEndpoint) {
      const check = isAllowedAiEndpoint(nextEndpoint);
      if (!check.ok) {
        return { ok: false, error: check.reason };
      }
    }

    let encryptedApiKey = prev.encryptedApiKey || '';
    if (update.clearApiKey) {
      encryptedApiKey = '';
    } else if (typeof update.apiKey === 'string' && update.apiKey.trim()) {
      if (effectiveStorage && effectiveStorage.isEncryptionAvailable && effectiveStorage.isEncryptionAvailable()) {
        encryptedApiKey = effectiveStorage.encryptString(update.apiKey.trim()).toString('base64');
      } else {
        return { ok: false, error: 'Criptografia do sistema indisponível para armazenar a chave de API com segurança.' };
      }
    }

    const next = {
      enabled: update.enabled !== undefined ? Boolean(update.enabled) : Boolean(prev.enabled),
      provider: nextProvider,
      endpoint: nextEndpoint,
      model: String(
        update.model || (providerChanged ? '' : prev.model) || PROVIDER_PRESETS[nextProvider].model
      ).trim(),
      sendSchemaContext:
        update.sendSchemaContext !== undefined ? Boolean(update.sendSchemaContext) : Boolean(prev.sendSchemaContext),
      temperature:
        update.temperature !== undefined
          ? clampNumber(update.temperature, 0, 1.5, DEFAULT_CONFIG.temperature)
          : clampNumber(prev.temperature, 0, 1.5, DEFAULT_CONFIG.temperature),
      maxTokens:
        update.maxTokens !== undefined
          ? normalizeMaxTokens(update.maxTokens, DEFAULT_CONFIG.maxTokens)
          : normalizeMaxTokens(prev.maxTokens, DEFAULT_CONFIG.maxTokens),
      timeoutMs:
        update.timeoutMs !== undefined
          ? Math.round(clampNumber(update.timeoutMs, MIN_TIMEOUT_MS, MAX_TIMEOUT_MS, DEFAULT_CONFIG.timeoutMs))
          : Math.round(clampNumber(prev.timeoutMs, MIN_TIMEOUT_MS, MAX_TIMEOUT_MS, DEFAULT_CONFIG.timeoutMs)),
      autoExecuteReadOnly:
        update.autoExecuteReadOnly !== undefined
          ? Boolean(update.autoExecuteReadOnly)
          : prev.autoExecuteReadOnly !== undefined
            ? Boolean(prev.autoExecuteReadOnly)
            : true,
      encryptedApiKey,
    };

    if (configFile) {
      fs.mkdirSync(path.dirname(configFile), { recursive: true });
      fs.writeFileSync(configFile, JSON.stringify(next, null, 2), 'utf-8');
    }
    return { ok: true, config: getConfig() };
  }

  function sendJson(urlObj, { method, headers, body, timeoutMs, requestId }) {
    return new Promise((resolve) => {
      let settled = false;
      const done = (result) => {
        if (settled) return;
        settled = true;
        if (requestId) activeRequests.delete(requestId);
        resolve(result);
      };

      const client = urlObj.protocol === 'https:' ? https : http;
      const finalHeaders = { Accept: 'application/json', ...headers };
      if (body !== undefined) finalHeaders['Content-Length'] = Buffer.byteLength(body);

      const req = client.request(
        {
          hostname: urlObj.hostname,
          port: urlObj.port || (urlObj.protocol === 'https:' ? 443 : 80),
          path: `${urlObj.pathname}${urlObj.search}`,
          method,
          headers: finalHeaders,
          timeout: timeoutMs,
        },
        (res) => {
          let data = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => {
            data += chunk;
          });
          res.on('end', () => done({ statusCode: res.statusCode || 0, data }));
        }
      );

      if (requestId) {
        activeRequests.set(requestId, {
          cancel: () => {
            req.destroy();
            done({ canceled: true, error: 'Requisição cancelada pelo usuário.' });
          },
        });
      }

      req.on('timeout', () => {
        req.destroy();
        done({
          error: `Tempo esgotado (${Math.round(timeoutMs / 1000)}s) aguardando resposta do provedor de IA. Para scripts grandes ou modelos com raciocínio interno, aumente o "Tempo limite" em Configurações avançadas da IA.`,
        });
      });
      req.on('error', (err) => {
        done({ error: `Falha ao conectar ao provedor de IA: ${err.message}` });
      });
      if (body !== undefined) req.write(body);
      req.end();
    });
  }

  function cancelRequest(requestId) {
    if (!requestId) return { ok: false, canceled: false };
    const entry = activeRequests.get(String(requestId));
    if (!entry) return { ok: true, canceled: false };
    entry.cancel();
    return { ok: true, canceled: true };
  }

  function buildAuthHeaders(apiKey) {
    return apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
  }

  /**
   * Lists chat models from the OpenAI-compatible "/models" route. Accepts an
   * optional draft (provider/endpoint/apiKey) so the settings modal can load
   * models before saving.
   */
  async function listModels(draft = {}) {
    const raw = readRaw();
    const provider = normalizeProvider(draft.provider !== undefined ? draft.provider : raw.provider);
    const endpoint = String(draft.endpoint || raw.endpoint || PROVIDER_PRESETS[provider].endpoint).trim();
    const modelsUrl = resolveModelsUrl(endpoint);
    const check = isAllowedAiEndpoint(modelsUrl);
    if (!check.ok) return { ok: false, error: check.reason };

    const apiKey =
      typeof draft.apiKey === 'string' && draft.apiKey.trim()
        ? draft.apiKey.trim()
        : decryptKey(raw, provider);
    const res = await sendJson(check.parsed, {
      method: 'GET',
      headers: buildAuthHeaders(apiKey),
      timeoutMs: 20000,
    });
    if (res.error) return { ok: false, error: res.error };
    if (res.statusCode >= 400) return { ok: false, error: extractErrorMessage(res.statusCode, res.data) };
    try {
      const json = JSON.parse(res.data);
      const list = Array.isArray(json && json.data) ? json.data : Array.isArray(json && json.models) ? json.models : [];
      const models = list
        .filter((m) => m && (m.id || m.name || m.model))
        .filter((m) => !m.type || String(m.type).toLowerCase() === 'chat')
        .map((m) => ({
          id: String(m.id || m.model || m.name),
          name: m.name ? String(m.name) : undefined,
          free: /-free$/i.test(String(m.id || '')),
        }));
      return { ok: true, models };
    } catch {
      return { ok: false, error: 'Resposta inválida (JSON) ao listar modelos.' };
    }
  }

  /**
   * Tests connectivity and authentication with the configured or draft AI provider.
   */
  async function testConnection(draft = {}) {
    const started = Date.now();
    const raw = readRaw();
    const provider = normalizeProvider(draft.provider !== undefined ? draft.provider : raw.provider);
    const endpoint = resolveChatCompletionsUrl(
      String(draft.endpoint || raw.endpoint || PROVIDER_PRESETS[provider].endpoint).trim()
    );
    const check = isAllowedAiEndpoint(endpoint);
    if (!check.ok) return { ok: false, error: check.reason };

    const apiKey =
      typeof draft.apiKey === 'string' && draft.apiKey.trim()
        ? draft.apiKey.trim()
        : decryptKey(raw, provider);
    if (provider === 'opencode' && !apiKey) {
      return {
        ok: false,
        error: 'Informe a chave API do OpenCode (https://opencode.ai/auth) para testar a conexão.',
      };
    }

    const modelsRes = await listModels({ provider, endpoint, apiKey });
    const latencyMs = Date.now() - started;
    if (modelsRes.ok) {
      return {
        ok: true,
        provider,
        endpoint,
        latencyMs,
        modelCount: (modelsRes.models || []).length,
        models: modelsRes.models || [],
        message: `Conexão validada (${latencyMs} ms · ${(modelsRes.models || []).length} modelos disponíveis).`,
      };
    }
    return { ok: false, latencyMs, error: modelsRes.error || 'Falha ao testar conexão com a API de IA.' };
  }

  /**
   * Multi-turn chat completion with OpenAI-compatible function/tool calling and cancellation.
   */
  async function chat(payload = {}) {
    const raw = readRaw();
    if (!raw.enabled) {
      return {
        ok: false,
        error: 'Assistente IA desativado. Ative e configure sua chave API nas Configurações de IA.',
      };
    }

    const provider = normalizeProvider(raw.provider);
    const endpoint = resolveChatCompletionsUrl(raw.endpoint || PROVIDER_PRESETS[provider].endpoint);
    const check = isAllowedAiEndpoint(endpoint);
    if (!check.ok) {
      return { ok: false, error: check.reason };
    }

    const apiKey = decryptKey(raw, provider);
    if (provider === 'opencode' && !apiKey) {
      return {
        ok: false,
        error: 'Informe a chave API do OpenCode (https://opencode.ai/auth) nas Configurações de IA.',
      };
    }

    const rawMessages = Array.isArray(payload.messages) ? payload.messages : [];
    if (rawMessages.length === 0) {
      return { ok: false, error: 'Nenhuma mensagem informada para o assistente IA.' };
    }

    const sanitizedMessages = rawMessages.map((msg) => {
      const role = String(msg.role || 'user');
      const clean = { role };
      if (msg.content !== undefined && msg.content !== null) {
        if (typeof msg.content === 'string') {
          clean.content =
            role === 'tool'
              ? sanitizeToolContent(msg.content)
              : redactSecrets(msg.content, MAX_USER_CONTENT_LEN);
        } else {
          clean.content = msg.content;
        }
      } else {
        clean.content = null;
      }
      if (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
        clean.tool_calls = msg.tool_calls;
        // DeepSeek V3.2/R1/V4 thinking-with-tools expects reasoning_content echoed back on assistant tool_calls turns.
        if (role === 'assistant' && typeof msg.reasoning_content === 'string' && msg.reasoning_content.trim()) {
          clean.reasoning_content = redactSecrets(msg.reasoning_content, MAX_TOOL_CONTENT_LEN);
        }
      }
      if (msg.tool_call_id) clean.tool_call_id = String(msg.tool_call_id);
      if (msg.name) clean.name = String(msg.name);
      return clean;
    });

    const resolvedMaxTokens = normalizeMaxTokens(
      payload.maxTokens !== undefined ? payload.maxTokens : raw.maxTokens,
      DEFAULT_CONFIG.maxTokens
    );

    const requestBody = {
      model: String(payload.model || raw.model || PROVIDER_PRESETS[provider].model).trim(),
      temperature: clampNumber(
        payload.temperature !== undefined ? payload.temperature : raw.temperature,
        0,
        1.5,
        DEFAULT_CONFIG.temperature
      ),
      messages: sanitizedMessages,
    };

    // Only enforce max_tokens when the user explicitly sets a manual cap (> 0).
    // When 0 (Automático), omit it so the provider applies the model's native limit.
    if (resolvedMaxTokens > 0) {
      requestBody.max_tokens = resolvedMaxTokens;
    }

    if (Array.isArray(payload.tools) && payload.tools.length > 0) {
      requestBody.tools = payload.tools;
      requestBody.tool_choice = payload.toolChoice || 'auto';
    }

    const timeoutMs = Math.round(
      clampNumber(
        payload.timeoutMs !== undefined ? payload.timeoutMs : raw.timeoutMs,
        MIN_TIMEOUT_MS,
        MAX_TIMEOUT_MS,
        REQUEST_TIMEOUT_MS
      )
    );

    const res = await sendJson(check.parsed, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...buildAuthHeaders(apiKey) },
      body: JSON.stringify(requestBody),
      timeoutMs,
      requestId: payload.requestId ? String(payload.requestId) : undefined,
    });

    if (res.canceled) return { ok: false, canceled: true, error: res.error };
    if (res.error) return { ok: false, error: res.error };
    if (res.statusCode >= 400) {
      return { ok: false, error: extractErrorMessage(res.statusCode, res.data) };
    }

    try {
      const json = JSON.parse(res.data);
      const choice = json && Array.isArray(json.choices) ? json.choices[0] : null;
      const msg = (choice && choice.message) || json.message || {};
      const finishReason = String((choice && choice.finish_reason) || (json && json.finish_reason) || '').toLowerCase();
      const rawText = extractMessageText(msg.content !== undefined && msg.content !== null ? msg.content : json.response);
      const reasoningText = extractMessageText(msg.reasoning_content || msg.reasoning || '');
      const content = stripReasoning(rawText);
      const toolCalls = extractNormalizedToolCalls(msg);

      if (!content && toolCalls.length === 0) {
        const extractedReasoning = extractReasoningOnlyText(rawText, reasoningText);
        // Recovery for reasoning models (e.g. DeepSeek/OpenCode Zen) that finish with stop + only reasoning_content/<think>.
        if (
          extractedReasoning &&
          finishReason !== 'length' &&
          finishReason !== 'content_filter'
        ) {
          if (!payload._isReasoningRetry) {
            const retryMessages = [
              ...rawMessages,
              { role: 'user', content: REASONING_RETRY_PROMPT },
            ];
            const retryRes = await chat({
              ...payload,
              messages: retryMessages,
              tools: [],
              _isReasoningRetry: true,
            });
            if (retryRes && retryRes.canceled) return retryRes;
            if (retryRes && retryRes.ok && retryRes.message && retryRes.message.content) {
              return retryRes;
            }
          }
          // Last-resort fallback: show the cleaned reasoning text instead of throwing away a completed answer.
          return {
            ok: true,
            model: json.model || requestBody.model,
            finishReason: finishReason || 'stop',
            usage: json.usage || undefined,
            reasoningFallback: true,
            message: {
              role: 'assistant',
              content: `*(O modelo enviou a análise apenas no canal de raciocínio interno — exibindo o conteúdo recebido:)*\n\n${extractedReasoning}`,
              tool_calls: [],
            },
          };
        }

        return {
          ok: false,
          finishReason: (choice && choice.finish_reason) || undefined,
          usage: json.usage || undefined,
          error: buildEmptyResponseError({
            choice: choice || (json && json.message ? { finish_reason: json.finish_reason } : null),
            rawText,
            reasoningText,
          }),
        };
      }

      const assistantMsg = {
        role: 'assistant',
        content,
        tool_calls: toolCalls,
      };
      if (toolCalls.length > 0 && reasoningText) {
        assistantMsg.reasoning_content = reasoningText;
      }

      return {
        ok: true,
        model: json.model || requestBody.model,
        finishReason: (choice && choice.finish_reason) || 'stop',
        usage: json.usage || undefined,
        message: assistantMsg,
      };
    } catch {
      return { ok: false, error: 'Resposta inválida (JSON) recebida do provedor de IA.' };
    }
  }

  async function analyze(payload = {}) {
    const raw = readRaw();
    if (!raw.enabled) {
      return {
        ok: false,
        error: 'Assistente IA desativado (Opt-In). Ative em Ajuda → Assistente IA Firebird para utilizar.',
      };
    }

    const provider = normalizeProvider(raw.provider);
    const check = isAllowedAiEndpoint(resolveChatCompletionsUrl(raw.endpoint));
    if (!check.ok) {
      return { ok: false, error: check.reason };
    }

    const apiKey = decryptKey(raw, provider);
    if (provider === 'opencode' && !apiKey) {
      return {
        ok: false,
        error: 'Informe a chave API do OpenCode Zen (https://opencode.ai/auth) em Ajuda → Assistente IA Firebird.',
      };
    }

    const sanitized = sanitizePromptContext({
      ...payload,
      includeSchema: Boolean(raw.sendSchemaContext),
    });

    const systemPrompt =
      'Você é um especialista sênior em bancos de dados Firebird SQL (2.5 a 5.0). Responda em Português do Brasil de forma objetiva, técnica e segura. Nunca invente dados de tabelas. Ao sugerir SQL/PSQL, destaque riscos em produção.';

    const userParts = [
      `Tarefa: ${sanitized.task}`,
      sanitized.firebirdVersion ? `Versão Firebird: ${sanitized.firebirdVersion}` : '',
      sanitized.sql ? `SQL/PSQL:\n\`\`\`sql\n${sanitized.sql}\n\`\`\`` : '',
      sanitized.errorText ? `Erro ISC/GDS:\n${sanitized.errorText}` : '',
      sanitized.planText ? `Plano de Execução:\n${sanitized.planText}` : '',
      sanitized.schemaSummary ? `Metadados (sem dados de linhas):\n${sanitized.schemaSummary}` : '',
    ].filter(Boolean);

    const bodyStr = JSON.stringify({
      model: raw.model,
      temperature: 0.2,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userParts.join('\n\n') },
      ],
    });

    const res = await sendJson(check.parsed, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...buildAuthHeaders(apiKey) },
      body: bodyStr,
      timeoutMs: clampNumber(raw.timeoutMs, MIN_TIMEOUT_MS, MAX_TIMEOUT_MS, REQUEST_TIMEOUT_MS),
    });
    if (res.error) return { ok: false, error: res.error };
    if (res.statusCode >= 400) {
      return { ok: false, error: extractErrorMessage(res.statusCode, res.data) };
    }
    try {
      const json = JSON.parse(res.data);
      const choice = json && Array.isArray(json.choices) ? json.choices[0] : null;
      const msg = (choice && choice.message) || json.message || {};
      const rawText = extractMessageText(msg.content !== undefined && msg.content !== null ? msg.content : json.response);
      const reasoningText = extractMessageText(msg.reasoning_content || msg.reasoning || '');
      const text = stripReasoning(rawText);
      if (!text) {
        return {
          ok: false,
          error: buildEmptyResponseError({
            choice: choice || (json && json.message ? { finish_reason: json.finish_reason } : null),
            rawText,
            reasoningText,
          }),
        };
      }
      return { ok: true, answer: text, model: json?.model || raw.model };
    } catch {
      return { ok: false, error: 'Resposta inválida (JSON) recebida do provedor de IA.' };
    }
  }

  return {
    getConfig,
    setConfig,
    analyze,
    chat,
    cancelRequest,
    testConnection,
    listModels,
  };
}

module.exports = {
  AI_PROVIDERS,
  PROVIDER_PRESETS,
  DEFAULT_CONFIG,
  MAX_USER_CONTENT_LEN,
  MAX_TOOL_CONTENT_LEN,
  MAX_TOKENS_CAP,
  MIN_TIMEOUT_MS,
  MAX_TIMEOUT_MS,
  normalizeMaxTokens,
  isAllowedAiEndpoint,
  resolveChatCompletionsUrl,
  resolveModelsUrl,
  extractErrorMessage,
  extractMessageText,
  stripReasoning,
  extractReasoningOnlyText,
  sanitizeToolContent,
  buildEmptyResponseError,
  sanitizePromptContext,
  createAiProvider,
};
