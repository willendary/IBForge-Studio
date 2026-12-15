const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');

const AI_PROVIDERS = ['ollama', 'openai-compatible', 'opencode'];

// Defaults per provider. OpenCode Zen is an OpenAI-compatible gateway
// (https://opencode.ai/zen) authenticated with an OpenCode API key.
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

const DEFAULT_CONFIG = {
  enabled: false,
  provider: 'ollama', // 'ollama' | 'openai-compatible' | 'opencode'
  endpoint: PROVIDER_PRESETS.ollama.endpoint,
  model: PROVIDER_PRESETS.ollama.model,
  sendSchemaContext: false,
  hasApiKey: false,
};

const REQUEST_TIMEOUT_MS = 60000;

function normalizeProvider(value) {
  return AI_PROVIDERS.includes(value) ? value : 'ollama';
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

function stripReasoning(text) {
  return String(text || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim();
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

function sanitizePromptContext(payload = {}) {
  const cleanText = (v, maxLen = 6000) =>
    String(v || '')
      .replace(/(password\s*[:=]\s*)(['"]?)[^'"\s,;)]+\2/gi, '$1[REDACTED]')
      .replace(/(api[_-]?key\s*[:=]\s*)(['"]?)[^'"\s,;)]+\2/gi, '$1[REDACTED]')
      .slice(0, maxLen);

  return {
    task: String(payload.task || 'diagnose_error'),
    sql: cleanText(payload.sql, 6000),
    errorText: cleanText(payload.errorText, 2000),
    planText: cleanText(payload.planText, 2000),
    firebirdVersion: cleanText(payload.firebirdVersion, 60),
    schemaSummary: payload.includeSchema ? cleanText(payload.schemaSummary, 4000) : '',
  };
}

function createAiProvider({ configFile, safeStorage }) {
  function readRaw() {
    if (!configFile || !fs.existsSync(configFile)) {
      return { ...DEFAULT_CONFIG, encryptedApiKey: '' };
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(configFile, 'utf-8'));
      return {
        ...DEFAULT_CONFIG,
        ...parsed,
        enabled: Boolean(parsed.enabled),
        sendSchemaContext: Boolean(parsed.sendSchemaContext),
      };
    } catch {
      return { ...DEFAULT_CONFIG, encryptedApiKey: '' };
    }
  }

  function decryptKey(raw) {
    if (!raw.encryptedApiKey) return '';
    try {
      const buf = Buffer.from(raw.encryptedApiKey, 'base64');
      if (safeStorage && safeStorage.isEncryptionAvailable && safeStorage.isEncryptionAvailable()) {
        return safeStorage.decryptString(buf);
      }
      return '';
    } catch {
      return '';
    }
  }

  function getConfig() {
    const raw = readRaw();
    const provider = normalizeProvider(raw.provider);
    return {
      enabled: Boolean(raw.enabled),
      provider,
      endpoint: raw.endpoint || PROVIDER_PRESETS[provider].endpoint,
      model: raw.model || PROVIDER_PRESETS[provider].model,
      sendSchemaContext: Boolean(raw.sendSchemaContext),
      hasApiKey: Boolean(raw.encryptedApiKey),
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
      if (safeStorage && safeStorage.isEncryptionAvailable && safeStorage.isEncryptionAvailable()) {
        encryptedApiKey = safeStorage.encryptString(update.apiKey.trim()).toString('base64');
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
      encryptedApiKey,
    };

    if (configFile) {
      fs.mkdirSync(path.dirname(configFile), { recursive: true });
      fs.writeFileSync(configFile, JSON.stringify(next, null, 2), 'utf-8');
    }
    return { ok: true, config: getConfig() };
  }

  function sendJson(urlObj, { method, headers, body, timeoutMs }) {
    return new Promise((resolve) => {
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
          res.on('end', () => resolve({ statusCode: res.statusCode || 0, data }));
        }
      );
      req.on('timeout', () => {
        req.destroy();
        resolve({ error: `Tempo esgotado (${Math.round(timeoutMs / 1000)}s) aguardando resposta do provedor de IA.` });
      });
      req.on('error', (err) => {
        resolve({ error: `Falha ao conectar ao provedor de IA: ${err.message}` });
      });
      if (body !== undefined) req.write(body);
      req.end();
    });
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
      typeof draft.apiKey === 'string' && draft.apiKey.trim() ? draft.apiKey.trim() : decryptKey(raw);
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
        // Only chat models are useful here (skip embeddings, image, tts...).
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

    const apiKey = decryptKey(raw);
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
      timeoutMs: REQUEST_TIMEOUT_MS,
    });
    if (res.error) return { ok: false, error: res.error };
    if (res.statusCode >= 400) {
      return { ok: false, error: extractErrorMessage(res.statusCode, res.data) };
    }
    try {
      const json = JSON.parse(res.data);
      const text = stripReasoning(
        json?.choices?.[0]?.message?.content || json?.message?.content || json?.response || ''
      );
      if (!text) {
        return { ok: false, error: 'Resposta vazia recebida do provedor de IA.' };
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
    listModels,
  };
}

module.exports = {
  AI_PROVIDERS,
  PROVIDER_PRESETS,
  DEFAULT_CONFIG,
  isAllowedAiEndpoint,
  resolveChatCompletionsUrl,
  resolveModelsUrl,
  extractErrorMessage,
  sanitizePromptContext,
  createAiProvider,
};
