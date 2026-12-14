const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');

const DEFAULT_CONFIG = {
  enabled: false,
  provider: 'ollama', // 'ollama' | 'openai-compatible'
  endpoint: 'http://127.0.0.1:11434/v1/chat/completions',
  model: 'qwen2.5-coder:7b',
  sendSchemaContext: false,
  hasApiKey: false,
};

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
    return {
      enabled: Boolean(raw.enabled),
      provider: raw.provider || DEFAULT_CONFIG.provider,
      endpoint: raw.endpoint || DEFAULT_CONFIG.endpoint,
      model: raw.model || DEFAULT_CONFIG.model,
      sendSchemaContext: Boolean(raw.sendSchemaContext),
      hasApiKey: Boolean(raw.encryptedApiKey),
    };
  }

  function setConfig(update = {}) {
    const prev = readRaw();
    const nextEndpoint = update.endpoint !== undefined ? String(update.endpoint).trim() : prev.endpoint;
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
      provider: update.provider === 'openai-compatible' ? 'openai-compatible' : 'ollama',
      endpoint: nextEndpoint || DEFAULT_CONFIG.endpoint,
      model: String(update.model || prev.model || DEFAULT_CONFIG.model).trim(),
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

  function analyze(payload = {}) {
    return new Promise((resolve) => {
      const raw = readRaw();
      if (!raw.enabled) {
        resolve({
          ok: false,
          error: 'Assistente IA desativado (Opt-In). Ative em Ajuda → Assistente IA Firebird para utilizar.',
        });
        return;
      }

      const check = isAllowedAiEndpoint(raw.endpoint);
      if (!check.ok) {
        resolve({ ok: false, error: check.reason });
        return;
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

      const apiKey = decryptKey(raw);
      const urlObj = check.parsed;
      const client = urlObj.protocol === 'https:' ? https : http;
      const headers = {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(bodyStr),
      };
      if (apiKey) {
        headers.Authorization = `Bearer ${apiKey}`;
      }

      const req = client.request(
        {
          hostname: urlObj.hostname,
          port: urlObj.port || (urlObj.protocol === 'https:' ? 443 : 80),
          path: `${urlObj.pathname}${urlObj.search}`,
          method: 'POST',
          headers,
          timeout: 25000,
        },
        (res) => {
          let data = '';
          res.on('data', (chunk) => {
            data += chunk;
          });
          res.on('end', () => {
            if (res.statusCode && res.statusCode >= 400) {
              resolve({ ok: false, error: `Endpoint IA retornou HTTP ${res.statusCode}.` });
              return;
            }
            try {
              const json = JSON.parse(data);
              const text =
                json?.choices?.[0]?.message?.content ||
                json?.message?.content ||
                json?.response ||
                '';
              if (!text) {
                resolve({ ok: false, error: 'Resposta vazia recebida do provedor de IA.' });
                return;
              }
              resolve({ ok: true, answer: String(text).trim(), model: raw.model });
            } catch {
              resolve({ ok: false, error: 'Resposta inválida (JSON) recebida do provedor de IA.' });
            }
          });
        }
      );

      req.on('timeout', () => {
        req.destroy();
        resolve({ ok: false, error: 'Tempo esgotado (25s) aguardando resposta do provedor de IA.' });
      });
      req.on('error', (err) => {
        resolve({ ok: false, error: `Falha ao conectar ao provedor de IA: ${err.message}` });
      });
      req.write(bodyStr);
      req.end();
    });
  }

  return {
    getConfig,
    setConfig,
    analyze,
  };
}

module.exports = {
  DEFAULT_CONFIG,
  isAllowedAiEndpoint,
  sanitizePromptContext,
  createAiProvider,
};
