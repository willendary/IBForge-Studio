const fs = require('fs');
const path = require('path');

const SECRET_KEYS = new Set([
  'password',
  'passwd',
  'pass',
  'secret',
  'apikey',
  'api_key',
  'token',
  'authorization',
  'auth',
  'credential',
  'credentials',
  'privatekey',
  'access_token',
  'refresh_token',
]);

const SECRET_STRING_PATTERNS = [
  /(password\s*[:=]\s*)(['"]?)[^'"\s,;)]+\2/gi,
  /(api[_-]?key\s*[:=]\s*)(['"]?)[^'"\s,;)]+\2/gi,
  /(bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi,
  /(sk-[A-Za-z0-9_-]{12,})/g,
  /(ghp_[A-Za-z0-9]{12,})/g,
  /(AIza[0-9A-Za-z_-]{20,})/g,
];

function redactString(input) {
  let out = String(input ?? '');
  for (const rx of SECRET_STRING_PATTERNS) {
    out = out.replace(rx, (match, prefix) => (prefix ? `${prefix}[REDACTED]` : '[REDACTED]'));
  }
  return out;
}

function redactValue(value, depth = 0) {
  if (depth > 6) return '[MAX_DEPTH]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return redactString(value);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactString(value.message),
      stack: value.stack ? redactString(value.stack) : undefined,
    };
  }
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => redactValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    const clean = {};
    for (const [k, v] of Object.entries(value)) {
      if (SECRET_KEYS.has(k.toLowerCase())) {
        clean[k] = '[REDACTED]';
      } else {
        clean[k] = redactValue(v, depth + 1);
      }
    }
    return clean;
  }
  return String(value);
}

function createLogger(options = {}) {
  const logsDir = options.logsDir;
  const maxBytes = Math.max(4096, Number(options.maxBytes || 2 * 1024 * 1024));
  const maxFiles = Math.max(2, Number(options.maxFiles || 5));
  const baseName = options.baseName || 'ibforge.log';
  const memoryBuffer = [];
  const MAX_MEMORY_ENTRIES = 300;

  if (logsDir && !fs.existsSync(logsDir)) {
    fs.mkdirSync(logsDir, { recursive: true });
  }

  const primaryPath = logsDir ? path.join(logsDir, baseName) : null;

  function rotateIfNeeded() {
    if (!primaryPath || !fs.existsSync(primaryPath)) return;
    try {
      const stat = fs.statSync(primaryPath);
      if (stat.size < maxBytes) return;
      for (let idx = maxFiles - 1; idx >= 1; idx--) {
        const src = idx === 1 ? primaryPath : `${primaryPath}.${idx - 1}`;
        const dst = `${primaryPath}.${idx}`;
        if (fs.existsSync(src)) {
          if (fs.existsSync(dst)) fs.unlinkSync(dst);
          fs.renameSync(src, dst);
        }
      }
    } catch {
      // Ignore rotation failures to avoid interrupting app operations
    }
  }

  function write(level, scope, message, meta) {
    const entry = {
      ts: new Date().toISOString(),
      level: String(level || 'INFO').toUpperCase(),
      scope: String(scope || 'app'),
      message: redactString(message),
      meta: meta !== undefined ? redactValue(meta) : undefined,
    };

    memoryBuffer.push(entry);
    if (memoryBuffer.length > MAX_MEMORY_ENTRIES) {
      memoryBuffer.shift();
    }

    if (primaryPath) {
      try {
        rotateIfNeeded();
        fs.appendFileSync(primaryPath, `${JSON.stringify(entry)}\n`, 'utf-8');
      } catch {
        // Ignore disk write errors
      }
    }
    return entry;
  }

  function getRecentEntries(limit = 150) {
    const cap = Math.max(1, Math.min(500, Number(limit || 150)));
    if (memoryBuffer.length > 0) {
      return memoryBuffer.slice(-cap);
    }
    if (!primaryPath || !fs.existsSync(primaryPath)) return [];
    try {
      const lines = fs
        .readFileSync(primaryPath, 'utf-8')
        .split('\n')
        .filter(Boolean)
        .slice(-cap);
      return lines.map((line) => {
        try {
          return JSON.parse(line);
        } catch {
          return { ts: '', level: 'INFO', scope: 'raw', message: redactString(line) };
        }
      });
    } catch {
      return [];
    }
  }

  function buildDiagnosticBundle(extraContext = {}) {
    return {
      generatedAt: new Date().toISOString(),
      context: redactValue(extraContext),
      logsDir: logsDir || '',
      recentEntries: getRecentEntries(250),
    };
  }

  return {
    logsDir: logsDir || '',
    primaryPath: primaryPath || '',
    info: (scope, message, meta) => write('INFO', scope, message, meta),
    warn: (scope, message, meta) => write('WARN', scope, message, meta),
    error: (scope, message, meta) => write('ERROR', scope, message, meta),
    debug: (scope, message, meta) => write('DEBUG', scope, message, meta),
    getRecentEntries,
    buildDiagnosticBundle,
  };
}

module.exports = {
  createLogger,
  redactString,
  redactValue,
};
