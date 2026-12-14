const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createLogger, redactString, redactValue } = require('./logger.cjs');

describe('electron/logger structured logging & redaction (#68)', () => {
  it('redacts passwords, API keys and bearer tokens in strings and nested objects', () => {
    const str = redactString('Connect failed password=masterkey api_key=sk-1234567890abcdef Bearer superSecretToken123');
    assert.ok(!str.includes('masterkey'));
    assert.ok(!str.includes('sk-1234567890abcdef'));
    assert.ok(!str.includes('superSecretToken123'));
    assert.ok(str.includes('[REDACTED]'));

    const obj = redactValue({
      host: '127.0.0.1',
      credentials: { user: 'SYSDBA', password: 'secret-value' },
      token: 'ghp_1234567890abcdef',
    });
    assert.equal(obj.host, '127.0.0.1');
    assert.equal(obj.credentials, '[REDACTED]');
    assert.equal(obj.token, '[REDACTED]');
  });

  it('writes JSON lines and rotates log files when exceeding maxBytes', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ibforge-log-test-'));
    try {
      const logger = createLogger({ logsDir: tmpDir, maxBytes: 4096, maxFiles: 3 });
      for (let i = 0; i < 60; i++) {
        logger.info('firebird', `Query executed #${i} with payload ${'x'.repeat(80)}`, { password: 'should_not_leak' });
      }
      assert.ok(fs.existsSync(path.join(tmpDir, 'ibforge.log')));
      assert.ok(fs.existsSync(path.join(tmpDir, 'ibforge.log.1')), 'Log rotation should create .1 file');
      const content = fs.readFileSync(path.join(tmpDir, 'ibforge.log'), 'utf-8');
      assert.ok(!content.includes('should_not_leak'));

      const bundle = logger.buildDiagnosticBundle({ appVersion: '1.13.0', apiKey: 'secret-key' });
      assert.equal(bundle.context.apiKey, '[REDACTED]');
      assert.ok(bundle.recentEntries.length > 0);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
