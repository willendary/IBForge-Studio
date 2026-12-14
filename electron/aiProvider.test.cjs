const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { isAllowedAiEndpoint, sanitizePromptContext, createAiProvider } = require('./aiProvider.cjs');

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
