const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  createTelemetryClient,
  extractFirebirdMajor,
  normalizePostHogHost,
  sanitizeTelemetryProperties,
} = require('./telemetry.cjs');

test('sanitizeTelemetryProperties keeps safe metadata and strips sensitive keys', () => {
  const cleaned = sanitizeTelemetryProperties({
    feature: 'sql_editor',
    firebird_major: '5.0',
    count: 3,
    is_auto: true,
    sql: 'SELECT * FROM CLIENTES',
    password: 'secret',
    filePath: 'D:\\Dados\\FINANCEIRO.GDB',
    username: 'SYSDBA',
    server: '192.168.0.10',
    databaseAlias: 'FINANCEIRO',
  });
  assert.deepEqual(cleaned, {
    feature: 'sql_editor',
    firebird_major: '5.0',
    count: 3,
    is_auto: true,
  });
});

test('extractFirebirdMajor extracts major.minor cleanly without server details', () => {
  assert.equal(extractFirebirdMajor('WI-V5.0.1.1469 Firebird 5.0'), '5.0');
  assert.equal(extractFirebirdMajor('LI-V3.0.11.33703 Firebird 3.0'), '3.0');
  assert.equal(extractFirebirdMajor('WI-V2.5.9.27139 Firebird 2.5'), '2.5');
  assert.equal(extractFirebirdMajor(''), 'unknown');
});

test('normalizePostHogHost normalizes host URLs safely', () => {
  assert.equal(normalizePostHogHost(''), 'https://us.i.posthog.com');
  assert.equal(normalizePostHogHost('https://eu.i.posthog.com/'), 'https://eu.i.posthog.com');
  assert.equal(normalizePostHogHost('us.i.posthog.com/'), 'https://us.i.posthog.com');
});

test('createTelemetryClient persists anonymous installId, sends valid PostHog payload, and honors opt-out', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ibforge-telemetry-'));
  const stateFile = path.join(tmpDir, 'telemetry.json');
  const calls = [];

  const mockFetch = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    return { ok: true, status: 200 };
  };

  try {
    const client1 = createTelemetryClient({
      stateFile,
      appVersion: '1.8.0',
      apiKey: 'phc_test_key_123',
      host: 'https://us.i.posthog.com/',
      fetchImpl: mockFetch,
      platform: 'win32',
      arch: 'x64',
      osRelease: '10.0.22631',
      dedupeWindowMs: 0,
    });

    const state1 = client1.getState();
    assert.equal(state1.enabled, true);
    assert.equal(state1.configured, true);
    assert.match(state1.installId, /^[0-9a-f-]{36}$/i);

    // Reload from disk keeps the exact same anonymous installId
    const client2 = createTelemetryClient({
      stateFile,
      appVersion: '1.8.0',
      apiKey: 'phc_test_key_123',
      fetchImpl: mockFetch,
      dedupeWindowMs: 0,
    });
    assert.equal(client2.getState().installId, state1.installId);

    const res1 = await client2.capture('feature_used', {
      feature: 'psql_debugger',
      sql: 'SHOULD_BE_STRIPPED',
    });
    assert.equal(res1.sent, true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://us.i.posthog.com/capture/');
    assert.equal(calls[0].body.api_key, 'phc_test_key_123');
    assert.equal(calls[0].body.event, 'feature_used');
    assert.equal(calls[0].body.distinct_id, state1.installId);
    assert.equal(calls[0].body.properties.feature, 'psql_debugger');
    assert.equal(calls[0].body.properties.sql, undefined);
    assert.equal(calls[0].body.properties.app_version, '1.8.0');
    assert.equal(calls[0].body.properties.$set.app_version, '1.8.0');

    // Opt-out blocks all requests immediately
    client2.setEnabled(false);
    const res2 = await client2.capture('app_opened');
    assert.equal(res2.sent, false);
    assert.equal(res2.reason, 'disabled');
    assert.equal(calls.length, 1);

    // Resetting install ID generates a brand-new anonymous UUID
    const afterReset = client2.resetInstallId();
    assert.notEqual(afterReset.installId, state1.installId);
    assert.match(afterReset.installId, /^[0-9a-f-]{36}$/i);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
