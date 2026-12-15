const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  isAllowedAiEndpoint,
  sanitizePromptContext,
  createAiProvider,
  resolveChatCompletionsUrl,
  resolveModelsUrl,
  extractErrorMessage,
  PROVIDER_PRESETS,
} = require('./aiProvider.cjs');

describe('electron/aiProvider opt-in safety & sanitization (#73)', () => {
  it('allows loopback HTTP for Ollama and HTTPS for external endpoints, blocks private IP SSRF and plain HTTP', () => {
    assert.equal(isAllowedAiEndpoint('http://127.0.0.1:11434/v1/chat/completions').ok, true);
    assert.equal(isAllowedAiEndpoint('http://localhost:1234/v1/chat/completions').ok, true);
    assert.equal(isAllowedAiEndpoint('https://api.openai.com/v1/chat/completions').ok, true);
    assert.equal(isAllowedAiEndpoint('http://api.openai.com/v1/chat/completions').ok, false);
    assert.equal(isAllowedAiEndpoint('https://169.254.169.254/latest/meta-data').ok, false);
    assert.equal(isAllowedAiEndpoint('https://10.0.0.5/v1/chat').ok, false);
  });

  it('strips passwords and omits schema unless explicitly opted in', () => {
    const clean = sanitizePromptContext({
      task: 'diagnose_error',
      sql: 'CONNECT password=masterkey',
      schemaSummary: 'TABLE CLIENTES (ID, NOME)',
      includeSchema: false,
    });
    assert.ok(!clean.sql.includes('masterkey'));
    assert.equal(clean.schemaSummary, '');
  });

  it('refuses analysis when disabled by default', async () => {
    const ai = createAiProvider({ configFile: null });
    const res = await ai.analyze({ sql: 'SELECT 1 FROM RDB$DATABASE' });
    assert.equal(res.ok, false);
    assert.match(res.error, /desativado/i);
  });
});

describe('electron/aiProvider OpenCode Zen provider', () => {
  const fakeSafeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: (s) => Buffer.from(`enc:${s}`),
    decryptString: (b) => b.toString().replace(/^enc:/, ''),
  };

  function tempConfigFile() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ibforge-ai-'));
    return path.join(dir, 'ai-config.json');
  }

  it('normalizes base URLs to the chat-completions route and derives /models', () => {
    assert.equal(resolveChatCompletionsUrl('https://opencode.ai/zen/v1'), 'https://opencode.ai/zen/v1/chat/completions');
    assert.equal(resolveChatCompletionsUrl('https://opencode.ai/zen/v1/'), 'https://opencode.ai/zen/v1/chat/completions');
    assert.equal(
      resolveChatCompletionsUrl('https://opencode.ai/zen/v1/chat/completions'),
      'https://opencode.ai/zen/v1/chat/completions'
    );
    assert.equal(resolveChatCompletionsUrl('http://127.0.0.1:11434'), 'http://127.0.0.1:11434/v1/chat/completions');
    assert.equal(resolveModelsUrl('https://opencode.ai/zen/v1/chat/completions'), 'https://opencode.ai/zen/v1/models');
  });

  it('persists the opencode provider with its preset endpoint and encrypted key', () => {
    const configFile = tempConfigFile();
    const ai = createAiProvider({ configFile, safeStorage: fakeSafeStorage });
    const res = ai.setConfig({ enabled: true, provider: 'opencode', endpoint: '', apiKey: 'sk-test' });
    assert.equal(res.ok, true);
    assert.equal(res.config.provider, 'opencode');
    assert.equal(res.config.endpoint, PROVIDER_PRESETS.opencode.endpoint);
    assert.equal(res.config.model, PROVIDER_PRESETS.opencode.model);
    assert.equal(res.config.hasApiKey, true);
    assert.ok(!fs.readFileSync(configFile, 'utf-8').includes('sk-test'));
  });

  it('requires an API key before calling OpenCode Zen', async () => {
    const ai = createAiProvider({ configFile: tempConfigFile(), safeStorage: fakeSafeStorage });
    ai.setConfig({ enabled: true, provider: 'opencode' });
    const res = await ai.analyze({ sql: 'SELECT 1 FROM RDB$DATABASE' });
    assert.equal(res.ok, false);
    assert.match(res.error, /chave API do OpenCode/i);
  });

  it('surfaces provider error messages from HTTP error bodies', () => {
    const msg = extractErrorMessage(
      429,
      JSON.stringify({ type: 'error', error: { type: 'FreeUsageLimitError', message: 'Free usage limit reached.' } })
    );
    assert.match(msg, /HTTP 429/);
    assert.match(msg, /Free usage limit reached/);
    assert.match(extractErrorMessage(401, '<html>'), /Chave API inválida/);
  });
});
