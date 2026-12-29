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
  extractMessageText,
  stripReasoning,
  extractReasoningOnlyText,
  sanitizeToolContent,
  buildEmptyResponseError,
  DEFAULT_CONFIG,
  normalizeMaxTokens,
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

  it('supports OPENCODE_API_KEY env fallback and persists tuning parameters', () => {
    const configFile = tempConfigFile();
    const ai = createAiProvider({
      configFile,
      safeStorage: fakeSafeStorage,
      env: { OPENCODE_API_KEY: 'oc_env_secret_key' },
    });
    const res = ai.setConfig({
      enabled: true,
      provider: 'opencode',
      temperature: 0.35,
      maxTokens: 2048,
      timeoutMs: 45000,
      autoExecuteReadOnly: false,
    });
    assert.equal(res.ok, true);
    assert.equal(res.config.hasApiKey, true);
    assert.equal(res.config.apiKeySource, 'env');
    assert.equal(res.config.temperature, 0.35);
    assert.equal(res.config.maxTokens, 2048);
    assert.equal(res.config.timeoutMs, 45000);
    assert.equal(res.config.autoExecuteReadOnly, false);
  });

  it('supports multi-turn chat with tool_calls, testConnection, and request cancellation over local HTTP mock', async () => {
    const http = require('http');
    let lastReqBody = null;
    const server = http.createServer((req, res) => {
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'deepseek-v4.1-flash', type: 'chat' }] }));
        return;
      }
      if (req.url === '/v1/chat/completions') {
        let raw = '';
        req.on('data', (c) => (raw += c));
        req.on('end', () => {
          lastReqBody = JSON.parse(raw);
          if (lastReqBody.messages.some((m) => String(m.content || '').includes('SLOW_CANCEL'))) {
            setTimeout(() => {
              if (!res.writableEnded) {
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'late' } }] }));
              }
            }, 3000);
            return;
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              model: 'deepseek-v4.1-flash',
              choices: [
                {
                  finish_reason: 'tool_calls',
                  message: {
                    role: 'assistant',
                    content: '',
                    tool_calls: [
                      {
                        id: 'call_1',
                        type: 'function',
                        function: { name: 'list_objects', arguments: '{"category":"TABLE"}' },
                      },
                    ],
                  },
                },
              ],
            })
          );
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;

    try {
      const ai = createAiProvider({
        configFile: tempConfigFile(),
        safeStorage: fakeSafeStorage,
      });
      ai.setConfig({
        enabled: true,
        provider: 'ollama',
        endpoint: `http://127.0.0.1:${port}/v1/chat/completions`,
        model: 'deepseek-v4.1-flash',
      });

      const testRes = await ai.testConnection();
      assert.equal(testRes.ok, true);
      assert.equal(testRes.modelCount, 1);

      const chatRes = await ai.chat({
        requestId: 'req-tool-1',
        messages: [{ role: 'user', content: 'Liste as tabelas password=supersecret' }],
        tools: [
          {
            type: 'function',
            function: { name: 'list_objects', description: 'List objects', parameters: { type: 'object' } },
          },
        ],
      });
      assert.equal(chatRes.ok, true);
      assert.equal(chatRes.message.tool_calls.length, 1);
      assert.equal(chatRes.message.tool_calls[0].function.name, 'list_objects');
      assert.ok(!JSON.stringify(lastReqBody).includes('supersecret'));

      // Verify in-flight cancellation
      const slowPromise = ai.chat({
        requestId: 'req-cancel-1',
        messages: [{ role: 'user', content: 'SLOW_CANCEL' }],
      });
      await new Promise((r) => setTimeout(r, 40));
      const cancelRes = ai.cancelRequest('req-cancel-1');
      assert.equal(cancelRes.canceled, true);
      const slowOutcome = await slowPromise;
      assert.equal(slowOutcome.ok, false);
      assert.equal(slowOutcome.canceled, true);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('extracts array content parts, strips unclosed <think> blocks, and keeps oversized tool JSON valid', () => {
    assert.equal(
      extractMessageText([
        { type: 'text', text: 'Linha 1' },
        { type: 'text', text: 'Linha 2' },
      ]),
      'Linha 1\nLinha 2'
    );
    assert.equal(stripReasoning('<think>rascunho</think>Resposta final'), 'Resposta final');
    assert.equal(stripReasoning('<think>cortado no meio'), '');

    const hugeJson = JSON.stringify({ ok: true, columns: Array.from({ length: 120 }, (_, i) => ({ name: `COL_${i}`, pad: 'x'.repeat(300) })) });
    const sanitized = sanitizeToolContent(hugeJson, 2000);
    const parsed = JSON.parse(sanitized);
    assert.equal(parsed.truncated, true);
    assert.equal(typeof parsed.preview, 'string');
    assert.ok(sanitized.length <= 2000);
  });

  it('returns actionable empty-response diagnostics for finish_reason=length, reasoning_content, content_filter, and missing choices', () => {
    assert.match(
      buildEmptyResponseError({ choice: null, rawText: '', reasoningText: '' }),
      /choices vazio/i
    );
    assert.match(
      buildEmptyResponseError({
        choice: { finish_reason: 'length' },
        rawText: '',
        reasoningText: 'Analisando colunas...',
      }),
      /limite de tokens[\s\S]*raciocínio interno/i
    );
    assert.match(
      buildEmptyResponseError({
        choice: { finish_reason: 'length' },
        rawText: '<think>Analisando',
        reasoningText: '',
      }),
      /limite de tokens[\s\S]*raciocínio interno/i
    );
    assert.match(
      buildEmptyResponseError({
        choice: { finish_reason: 'stop' },
        rawText: '',
        reasoningText: 'Pensamento apenas',
      }),
      /apenas raciocínio interno/i
    );
    assert.match(
      buildEmptyResponseError({
        choice: { finish_reason: 'content_filter' },
        rawText: '',
        reasoningText: '',
      }),
      /filtro de conteúdo/i
    );
  });

  it('surfaces finish_reason=length reasoning exhaustion and normalizes array content + legacy function_call in chat()', async () => {
    const http = require('http');
    let mode = 'length-reasoning';
    const server = http.createServer((req, res) => {
      if (req.url === '/v1/chat/completions') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        if (mode === 'length-reasoning') {
          res.end(
            JSON.stringify({
              model: 'deepseek-v4.1-flash',
              choices: [
                {
                  finish_reason: 'length',
                  message: { role: 'assistant', content: '', reasoning_content: 'analisando 90 colunas...' },
                },
              ],
            })
          );
          return;
        }
        if (mode === 'array-content') {
          res.end(
            JSON.stringify({
              model: 'deepseek-v4.1-flash',
              choices: [
                {
                  finish_reason: 'stop',
                  message: { role: 'assistant', content: [{ type: 'text', text: 'Coluna TOTALSELO está NULL.' }] },
                },
              ],
            })
          );
          return;
        }
        res.end(
          JSON.stringify({
            model: 'legacy-model',
            choices: [
              {
                finish_reason: 'function_call',
                message: {
                  role: 'assistant',
                  content: null,
                  function_call: { name: 'describe_table', arguments: '{"table_name":"ENCAMINHARECIBOS"}' },
                },
              },
            ],
          })
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    try {
      const ai = createAiProvider({ configFile: tempConfigFile(), safeStorage: fakeSafeStorage });
      ai.setConfig({
        enabled: true,
        provider: 'ollama',
        endpoint: `http://127.0.0.1:${port}/v1/chat/completions`,
        model: 'deepseek-v4.1-flash',
      });

      const r1 = await ai.chat({ messages: [{ role: 'user', content: 'oi' }] });
      assert.equal(r1.ok, false);
      assert.match(r1.error, /limite de tokens[\s\S]*raciocínio interno/i);

      mode = 'array-content';
      const r2 = await ai.chat({ messages: [{ role: 'user', content: 'oi' }] });
      assert.equal(r2.ok, true);
      assert.equal(r2.message.content, 'Coluna TOTALSELO está NULL.');

      mode = 'legacy-fc';
      const r3 = await ai.chat({ messages: [{ role: 'user', content: 'oi' }] });
      assert.equal(r3.ok, true);
      assert.equal(r3.message.tool_calls.length, 1);
      assert.equal(r3.message.tool_calls[0].function.name, 'describe_table');
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('defaults to Auto maxTokens (omits max_tokens), allows 600s timeout, and preserves large SQL scripts', async () => {
    assert.equal(DEFAULT_CONFIG.maxTokens, 0);
    assert.equal(DEFAULT_CONFIG.timeoutMs, 180000);
    assert.equal(DEFAULT_CONFIG.temperature, 0.2);
    assert.equal(normalizeMaxTokens(0), 0);
    assert.equal(normalizeMaxTokens('auto'), 0);
    assert.equal(normalizeMaxTokens(32768), 32768);
    assert.equal(normalizeMaxTokens(999999), 65536);

    const http = require('http');
    let capturedBody = null;
    const server = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        capturedBody = JSON.parse(raw);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'ok' } }] }));
      });
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    try {
      const ai = createAiProvider({ configFile: tempConfigFile(), safeStorage: fakeSafeStorage });
      const saved = ai.setConfig({
        enabled: true,
        provider: 'ollama',
        endpoint: `http://127.0.0.1:${port}/v1/chat/completions`,
        model: 'deepseek-v4.1-flash',
        maxTokens: 0,
        timeoutMs: 300000,
      });
      assert.equal(saved.ok, true);
      assert.equal(saved.config.maxTokens, 0);
      assert.equal(saved.config.timeoutMs, 300000);

      const largeScript = 'SELECT 1 FROM RDB$DATABASE;\n'.repeat(3000); // ~81k chars (> 32k old cap)
      const res = await ai.chat({ messages: [{ role: 'user', content: largeScript }] });
      assert.equal(res.ok, true);
      assert.equal('max_tokens' in capturedBody, false);
      assert.equal(capturedBody.messages[0].content.length, largeScript.length);

      // Manual high limit above old 16384 cap is honored
      await ai.chat({ maxTokens: 32768, messages: [{ role: 'user', content: 'oi' }] });
      assert.equal(capturedBody.max_tokens, 32768);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('retries once without tools on stop+reasoning-only, falls back to cleaned reasoning text, and echoes reasoning_content on tool_calls', async () => {
    assert.equal(
      extractReasoningOnlyText('<think>Passo 1</think>', ''),
      'Passo 1'
    );
    assert.equal(
      extractReasoningOnlyText('<think>Incompleto', ''),
      'Incompleto'
    );

    const http = require('http');
    let calls = [];
    let scenario = 'retry-succeeds';
    const server = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        const body = JSON.parse(raw);
        calls.push(body);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        if (scenario === 'retry-succeeds') {
          if (calls.length === 1) {
            res.end(
              JSON.stringify({
                choices: [
                  {
                    finish_reason: 'stop',
                    message: { role: 'assistant', content: '', reasoning_content: 'TOTALSELO esta NULL na posicao 32.' },
                  },
                ],
              })
            );
            return;
          }
          res.end(
            JSON.stringify({
              choices: [
                {
                  finish_reason: 'stop',
                  message: { role: 'assistant', content: 'A coluna TOTALSELO esta sendo enviada como NULL.' },
                },
              ],
            })
          );
          return;
        }
        if (scenario === 'always-reasoning') {
          res.end(
            JSON.stringify({
              choices: [
                {
                  finish_reason: 'stop',
                  message: { role: 'assistant', content: '', reasoning_content: 'Defina TOTALSELO como 0 em vez de NULL.' },
                },
              ],
            })
          );
          return;
        }
        // scenario === 'echo-reasoning-tool'
        res.end(
          JSON.stringify({
            choices: [
              {
                finish_reason: 'tool_calls',
                message: {
                  role: 'assistant',
                  content: '',
                  reasoning_content: 'Preciso ler ENCAMINHARECIBOS.',
                  tool_calls: [
                    { id: 'tc_1', type: 'function', function: { name: 'describe_table', arguments: '{"table_name":"ENCAMINHARECIBOS"}' } },
                  ],
                },
              },
            ],
          })
        );
      });
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    try {
      const ai = createAiProvider({ configFile: tempConfigFile(), safeStorage: fakeSafeStorage });
      ai.setConfig({
        enabled: true,
        provider: 'ollama',
        endpoint: `http://127.0.0.1:${port}/v1/chat/completions`,
        model: 'deepseek-v4.1-flash',
      });

      // 1) First call returns only reasoning_content -> automatic retry without tools succeeds
      calls = [];
      scenario = 'retry-succeeds';
      const r1 = await ai.chat({
        messages: [{ role: 'user', content: 'Analise' }],
        tools: [{ type: 'function', function: { name: 'describe_table', parameters: { type: 'object' } } }],
      });
      assert.equal(r1.ok, true);
      assert.equal(calls.length, 2);
      assert.equal(calls[1].tools, undefined);
      assert.equal(r1.message.content, 'A coluna TOTALSELO esta sendo enviada como NULL.');

      // 2) Both calls return only reasoning_content -> safe fallback displays cleaned reasoning text
      calls = [];
      scenario = 'always-reasoning';
      const r2 = await ai.chat({ messages: [{ role: 'user', content: 'Analise' }] });
      assert.equal(r2.ok, true);
      assert.equal(r2.reasoningFallback, true);
      assert.match(r2.message.content, /Defina TOTALSELO como 0/);

      // 3) Tool call response preserves reasoning_content and forwards it on next turn
      calls = [];
      scenario = 'echo-reasoning-tool';
      const r3 = await ai.chat({ messages: [{ role: 'user', content: 'Analise' }] });
      assert.equal(r3.ok, true);
      assert.equal(r3.message.reasoning_content, 'Preciso ler ENCAMINHARECIBOS.');
      await ai.chat({
        messages: [
          { role: 'user', content: 'Analise' },
          r3.message,
          { role: 'tool', tool_call_id: 'tc_1', name: 'describe_table', content: '{"ok":true}' },
        ],
      });
      assert.equal(calls[1].messages[1].reasoning_content, 'Preciso ler ENCAMINHARECIBOS.');
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
