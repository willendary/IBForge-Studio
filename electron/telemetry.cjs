const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const DEFAULT_POSTHOG_HOST = 'https://us.i.posthog.com';
const DEFAULT_HEARTBEAT_MS = 30 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 5000;

const BLOCKED_KEY_PATTERN =
  /(sql|query|pass|pwd|secret|token|key|auth|path|file|host|server|ip|port|alias|user|name|email|db|database|table|column|schema|row|data|error|stack|msg|message)/i;

function normalizePostHogHost(rawHost) {
  const trimmed = String(rawHost || '').trim().replace(/\/+$/, '');
  if (!trimmed) return DEFAULT_POSTHOG_HOST;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

function extractFirebirdMajor(serverVersion) {
  const text = String(serverVersion || '');
  const match = text.match(/(\d+\.\d+)/);
  return match ? match[1] : 'unknown';
}

function sanitizeTelemetryProperties(input) {
  const out = {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) return out;
  for (const [rawKey, value] of Object.entries(input)) {
    const key = String(rawKey || '').trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
    if (!key || key.length > 40) continue;
    if (BLOCKED_KEY_PATTERN.test(key)) continue;
    if (typeof value === 'boolean') {
      out[key] = value;
    } else if (typeof value === 'number' && Number.isFinite(value)) {
      out[key] = value;
    } else if (typeof value === 'string') {
      const cleanVal = value.trim().slice(0, 64);
      if (cleanVal) out[key] = cleanVal;
    }
  }
  return out;
}

function loadBundledTelemetryConfig(configPath) {
  let fileCfg = {};
  if (configPath && fs.existsSync(configPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
      if (parsed && typeof parsed === 'object') {
        fileCfg = parsed;
      }
    } catch {
      fileCfg = {};
    }
  }
  const envKey = String(process.env.POSTHOG_KEY || process.env.VITE_POSTHOG_KEY || '').trim();
  const envHost = String(process.env.POSTHOG_HOST || process.env.VITE_POSTHOG_HOST || '').trim();
  const apiKey = envKey || String(fileCfg.apiKey || '').trim();
  const host = normalizePostHogHost(envHost || fileCfg.host || DEFAULT_POSTHOG_HOST);
  return { apiKey, host };
}

function atomicWriteJson(filePath, payload) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpFile = `${filePath}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(payload, null, 2), 'utf-8');
  fs.renameSync(tmpFile, filePath);
}

function createTelemetryClient(options) {
  const {
    stateFile,
    appVersion = '0.0.0',
    apiKey = '',
    host = DEFAULT_POSTHOG_HOST,
    fetchImpl = typeof fetch === 'function' ? fetch : null,
    platform = process.platform,
    arch = process.arch,
    osRelease = os.release(),
    runtime = 'electron',
    dedupeWindowMs = 8000,
  } = options || {};

  const normalizedHost = normalizePostHogHost(host);
  const cleanApiKey = String(apiKey || '').trim();
  const recentEvents = new Map();
  let heartbeatTimer = null;

  function loadOrCreateState() {
    if (stateFile && fs.existsSync(stateFile)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(stateFile, 'utf-8'));
        if (parsed && typeof parsed.installId === 'string' && parsed.installId.trim().length >= 8) {
          return {
            installId: parsed.installId.trim(),
            enabled: parsed.enabled !== false,
            createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : new Date().toISOString(),
          };
        }
      } catch {
        // fall through and regenerate cleanly
      }
    }
    const fresh = {
      installId: crypto.randomUUID(),
      enabled: true,
      createdAt: new Date().toISOString(),
    };
    if (stateFile) {
      try {
        atomicWriteJson(stateFile, fresh);
      } catch {
        // ignore write errors in restricted environments
      }
    }
    return fresh;
  }

  let state = loadOrCreateState();

  function persistState() {
    if (!stateFile) return;
    try {
      atomicWriteJson(stateFile, state);
    } catch {
      // ignore disk errors
    }
  }

  function getState() {
    return {
      enabled: state.enabled,
      configured: Boolean(cleanApiKey),
      installId: state.installId,
      host: normalizedHost,
    };
  }

  function setEnabled(nextEnabled) {
    state = { ...state, enabled: Boolean(nextEnabled) };
    persistState();
    return getState();
  }

  function resetInstallId() {
    state = {
      ...state,
      installId: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
    };
    persistState();
    return getState();
  }

  async function capture(eventName, extraProps = {}, captureOpts = {}) {
    const cleanEvent = String(eventName || '').trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
    if (!cleanEvent || cleanEvent.length > 64) {
      return { sent: false, reason: 'invalid_event' };
    }
    if (!state.enabled) {
      return { sent: false, reason: 'disabled' };
    }
    if (!cleanApiKey) {
      return { sent: false, reason: 'unconfigured' };
    }
    if (!fetchImpl) {
      return { sent: false, reason: 'no_fetch' };
    }

    const safeProps = sanitizeTelemetryProperties(extraProps);
    const dedupeKey = `${cleanEvent}:${JSON.stringify(safeProps)}`;
    const now = Date.now();
    if (!captureOpts.skipDedupe && dedupeWindowMs > 0) {
      const lastSent = recentEvents.get(dedupeKey) || 0;
      if (now - lastSent < dedupeWindowMs) {
        return { sent: false, reason: 'throttled' };
      }
      recentEvents.set(dedupeKey, now);
      if (recentEvents.size > 100) {
        recentEvents.clear();
      }
    }

    const baseProps = {
      app_version: String(appVersion),
      platform: String(platform),
      arch: String(arch),
      os_release: String(osRelease),
      runtime: String(runtime),
    };

    const payload = {
      api_key: cleanApiKey,
      event: cleanEvent,
      distinct_id: state.installId,
      properties: {
        $lib: 'ibforge-electron',
        $lib_version: String(appVersion),
        $process_person_profile: true,
        ...baseProps,
        ...safeProps,
        $set: {
          ...baseProps,
        },
        $set_once: {
          first_version: String(appVersion),
        },
      },
      timestamp: new Date(now).toISOString(),
    };

    try {
      const init = {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      };
      if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
        init.signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
      }
      const res = await fetchImpl(`${normalizedHost}/capture/`, init);
      return { sent: Boolean(res && res.ok), status: res ? res.status : 0 };
    } catch {
      return { sent: false, reason: 'network_error' };
    }
  }

  function startHeartbeat(intervalMs = DEFAULT_HEARTBEAT_MS) {
    stopHeartbeat();
    void capture('app_opened', {}, { skipDedupe: true });
    heartbeatTimer = setInterval(() => {
      void capture('app_heartbeat', {}, { skipDedupe: true });
    }, intervalMs);
    if (heartbeatTimer && typeof heartbeatTimer.unref === 'function') {
      heartbeatTimer.unref();
    }
  }

  function stopHeartbeat() {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  }

  return {
    getState,
    setEnabled,
    resetInstallId,
    capture,
    startHeartbeat,
    stopHeartbeat,
  };
}

module.exports = {
  DEFAULT_POSTHOG_HOST,
  normalizePostHogHost,
  extractFirebirdMajor,
  sanitizeTelemetryProperties,
  loadBundledTelemetryConfig,
  createTelemetryClient,
};
