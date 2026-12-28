'use strict';

const Firebird = require('node-firebird');

const connections = new Map();

class FirebirdEngineError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'FirebirdEngineError';
    this.sqlState = details.sqlState;
    this.iscErrorCode = details.iscErrorCode;
  }
}

function formatError(err) {
  if (!err) return { message: 'Erro desconhecido no motor Firebird.' };
  const parts = [];
  parts.push(err.message || String(err));
  if (err.sqlState) parts.push(`SQLSTATE: ${err.sqlState}`);
  if (err.gdscode) parts.push(`GDS: ${err.gdscode}`);
  if (Array.isArray(err.gdsparams) && err.gdsparams.length > 0) {
    const extra = err.gdsparams
      .map((p) => (typeof p === 'string' ? p : p && p.message ? p.message : ''))
      .filter(Boolean)
      .join(' ');
    if (extra && !parts[0].includes(extra)) parts.push(extra);
  }
  return {
    message: parts.join(' · '),
    sqlState: err.sqlState ? String(err.sqlState) : undefined,
    iscErrorCode: err.gdscode ? String(err.gdscode) : undefined,
  };
}

function makeError(err) {
  const info = formatError(err);
  return new FirebirdEngineError(info.message, info);
}

function sqlLiteral(value) {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return 'NULL';
    return String(value);
  }
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  return `'${String(value).replace(/'/g, "''")}'`;
}

function quoteIdentifier(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

const DEFAULT_SELECT_LIMIT = 500;
const MAX_UI_ROWS = 2000;
const MAX_CELL_CHARS = 131072; // 128 KB per cell to keep Electron IPC fast & safe
const QUERY_TIMEOUT_MS = 30000;

/**
 * Strip a single trailing statement terminator (;) outside quotes/comments
 * and optionally append `ROWS 1 TO <limit+1>` for unbounded SELECT queries so
 * `SELECT * FROM tabela_gigante` returns instantly instead of fetching 500k rows.
 */
function stripTrailingSemicolon(sql) {
  return String(sql || '').trim().replace(/;\s*$/, '').trim();
}

function applyDefaultSelectLimit(sql, limit = DEFAULT_SELECT_LIMIT) {
  const clean = stripTrailingSemicolon(sql);
  if (!clean) return { sql: clean, appliedLimit: null };
  // Allow caller to explicitly disable automatic row limiting via 0 / null / negative
  if (limit === null || limit === 0 || (typeof limit === 'number' && limit < 0)) {
    return { sql: clean, appliedLimit: null };
  }
  const safeLimit = Number.isFinite(Number(limit)) && Number(limit) > 0 ? Math.floor(Number(limit)) : DEFAULT_SELECT_LIMIT;
  // Only apply to plain SELECT / WITH ... SELECT
  if (!/^(SELECT|WITH)\b/i.test(clean)) return { sql: clean, appliedLimit: null };
  // Strip string literals & comments for safe keyword detection
  const stripped = clean
    .replace(/'(?:''|[^'])*'/g, "''")
    .replace(/--[^\n]*/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  if (
    /\b(FIRST\s+\d+|SKIP\s+\d+|ROWS\s+\d+|FETCH\s+(FIRST|NEXT)|FOR\s+UPDATE|WITH\s+LOCK|INTO\s+:)\b/i.test(
      stripped
    )
  ) {
    return { sql: clean, appliedLimit: null };
  }
  return {
    sql: `${clean}\nROWS 1 TO ${safeLimit + 1}`,
    appliedLimit: safeLimit,
  };
}

function parseBackupState(rawState) {
  const n = Number(rawState);
  if (n === 1) return 'STALLED';
  if (n === 2) return 'MERGE';
  const s = String(rawState || '').toUpperCase().trim();
  if (s === 'STALLED' || s === 'MERGE') return s;
  return 'NORMAL';
}

function resolveTransactionIsolation(isolation, waitMode) {
  const iso = String(isolation || 'READ COMMITTED').toUpperCase().trim();
  const wait = String(waitMode || 'WAIT').toUpperCase().trim();
  const base = (() => {
    if (iso.includes('READ ONLY') || iso.includes('(RO)')) {
      return Firebird.ISOLATION_READ_COMMITTED_READ_ONLY || Firebird.ISOLATION_READ_COMMITTED;
    }
    if (iso.includes('SNAPSHOT') || iso.includes('REPEATABLE')) {
      return Firebird.ISOLATION_REPEATABLE_READ;
    }
    if (iso.includes('CONSISTENCY') || iso.includes('SERIALIZABLE')) {
      return Firebird.ISOLATION_SERIALIZABLE;
    }
    return Firebird.ISOLATION_READ_COMMITTED;
  })();

  if (Array.isArray(base) && wait === 'NO WAIT' && typeof Firebird.ISOLATION_NO_WAIT !== 'undefined') {
    const filtered = base.filter((b) => b !== Firebird.ISOLATION_WAIT);
    if (!filtered.includes(Firebird.ISOLATION_NO_WAIT)) filtered.push(Firebird.ISOLATION_NO_WAIT);
    return filtered;
  }
  return base;
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function pad4(n) {
  return String(n).padStart(4, '0');
}

function formatMsFraction(ms) {
  if (!ms) return '';
  const trimmed = String(ms).padStart(3, '0').replace(/0+$/, '');
  return trimmed ? `.${trimmed}` : '';
}

function formatFirebirdDate(d) {
  return `${pad4(d.getFullYear())}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function formatFirebirdTime(d) {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}${formatMsFraction(d.getMilliseconds())}`;
}

function formatFirebirdTimestamp(d) {
  return `${formatFirebirdDate(d)} ${formatFirebirdTime(d)}`;
}

/**
 * Formats a JS Date returned by node-firebird according to its Firebird SQL type.
 * node-firebird decodes naive DATE / TIME / TIMESTAMP into LOCAL wall-clock JS Dates
 * (it does not support a `dateStrings` option). Calling `.toISOString()` shifts values
 * to UTC (+3h in Brazil, turning evening timestamps into the next day and leaking
 * `YYYY-MM-DDT03:00:00.000Z` everywhere).
 */
function formatDateForFirebirdType(value, fieldTypeName) {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) return value;
  const upper = String(fieldTypeName || '').toUpperCase().trim();
  if (upper === 'DATE') return formatFirebirdDate(value);
  if (upper === 'TIME') return formatFirebirdTime(value);
  if (upper === 'TIMESTAMP') return formatFirebirdTimestamp(value);
  return value.toISOString();
}

function createFirebirdTypeCast() {
  return function firebirdTypeCast(column, next) {
    const val = next();
    if (val === null || val === undefined || !(val instanceof Date)) return val;
    const typeName = column && column.typeName ? String(column.typeName).toUpperCase() : '';
    if (typeName === 'DATE' || typeName === 'TIME' || typeName === 'TIMESTAMP') {
      return formatDateForFirebirdType(val, typeName);
    }
    return val;
  };
}

function isPlainRowObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date) && !Buffer.isBuffer(v);
}

function normalizeValue(value, fieldTypeName = '') {
  if (value === null || value === undefined) return null;
  if (typeof value === 'function') return '[BLOB]';
  if (typeof value === 'symbol') return String(value);
  if (value instanceof Date) return formatDateForFirebirdType(value, fieldTypeName);
  if (Buffer.isBuffer(value)) {
    if (value.length > 8192) {
      return `[BLOB ${value.length} bytes]`;
    }
    return value.toString('base64');
  }
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'string') {
    if (value.length > MAX_CELL_CHARS) {
      return `${value.slice(0, MAX_CELL_CHARS)}... [${value.length} chars]`;
    }
    return value;
  }
  if (typeof value === 'object') {
    try {
      const json = JSON.stringify(value);
      return json === undefined ? String(value) : json;
    } catch {
      return String(value);
    }
  }
  return value;
}

function normalizeRows(rows, fields = [], columns = null) {
  const fieldList = Array.isArray(fields) ? fields : [];
  const colList = Array.isArray(columns) && columns.length > 0 ? columns : describeColumns(fieldList, []);
  const fieldTypeByName = new Map();
  for (let i = 0; i < fieldList.length; i++) {
    const f = fieldList[i];
    const key = colList[i]?.name || f?.alias || f?.field;
    if (key && f?.typeName && !fieldTypeByName.has(key)) {
      fieldTypeByName.set(key, f.typeName);
    }
  }

  let rowArray;
  if (!Array.isArray(rows)) {
    if (!isPlainRowObject(rows)) return [];
    rowArray = [rows];
  } else if (
    rows.length > 0 &&
    !Array.isArray(rows[0]) &&
    !isPlainRowObject(rows[0]) &&
    fieldList.length > 0
  ) {
    // Singleton positional row (e.g. EXECUTE PROCEDURE with asObject: false)
    rowArray = [rows];
  } else {
    rowArray = rows;
  }

  return rowArray.map((row) => {
    if (Array.isArray(row)) {
      const next = {};
      const count = Math.max(colList.length, row.length);
      for (let i = 0; i < count; i++) {
        const colName = colList[i]?.name || `COLUMN_${i + 1}`;
        const fType = fieldList[i]?.typeName || '';
        next[colName] = normalizeValue(row[i], fType);
      }
      return next;
    }
    if (!isPlainRowObject(row)) return { VALUE: normalizeValue(row) };
    const next = {};
    for (const [key, value] of Object.entries(row)) {
      next[key] = normalizeValue(value, fieldTypeByName.get(key) || '');
    }
    return next;
  });
}

function detectStatementType(sql) {
  const clean = String(sql).trim().replace(/^\(+/, '');
  const first = (clean.match(/^([A-Za-z]+)/) || [])[1] || '';
  const word = first.toUpperCase();
  if (['SELECT', 'WITH'].includes(word)) return 'SELECT';
  if (['INSERT'].includes(word)) return 'INSERT';
  if (['UPDATE'].includes(word)) return 'UPDATE';
  if (['DELETE', 'MERGE'].includes(word)) return 'DELETE';
  if (['EXECUTE'].includes(word)) return 'EXEC_PROC';
  if (['COMMIT', 'ROLLBACK', 'SET'].includes(word)) return 'TRANSACTION';
  return 'DDL';
}

function describeColumns(fields, rows) {
  if (Array.isArray(fields) && fields.length > 0) {
    const usedNames = new Set();
    return fields.map((field, index) => {
      const baseName = field.alias || field.field || `COLUMN_${index + 1}`;
      let name = baseName;
      if (usedNames.has(name)) {
        let suffix = 2;
        while (usedNames.has(`${baseName}_${suffix}`)) suffix++;
        name = `${baseName}_${suffix}`;
      }
      usedNames.add(name);

      let type = field.typeName || '';
      if (field.length && /^(CHAR|VARCHAR|VARYING|TEXT|BLOB)$/i.test(type)) {
        if (/^VARYING$/i.test(type)) type = `VARCHAR(${field.length})`;
        else if (/^CHAR$/i.test(type)) type = `CHAR(${field.length})`;
        else if (/^BLOB$/i.test(type)) type = 'BLOB';
        else if (/^TEXT$/i.test(type)) type = 'BLOB SUB_TYPE TEXT';
      }
      return { name, dataType: type || 'UNKNOWN' };
    });
  }
  if (Array.isArray(rows) && rows.length > 0) {
    return Object.keys(rows[0]).map((name) => {
      const value = rows[0][name];
      let dataType = 'VARCHAR';
      if (typeof value === 'number') dataType = Number.isInteger(value) ? 'INTEGER' : 'NUMERIC(18,2)';
      else if (typeof value === 'boolean') dataType = 'BOOLEAN';
      else if (typeof value === 'string') dataType = 'VARCHAR';
      return { name, dataType };
    });
  }
  return [];
}

/** Split a Firebird script honoring strings, comments and SET TERM. */
function splitFirebirdScript(script) {
  const statements = [];
  let current = '';
  let index = 0;
  let terminator = ';';
  let state = 'normal';
  let blockDepth = 0;
  let caseDepth = 0;
  let awaitingBlockBody = false;
  let localRoutineHeader = false;
  let lastWord = '';

  const flush = () => {
    const sql = current.trim();
    if (sql) statements.push(sql);
    current = '';
    lastWord = '';
    localRoutineHeader = false;
  };

  while (index < script.length) {
    const char = script[index];
    const next = script[index + 1];

    if (state === 'line-comment') {
      current += char;
      if (char === '\n') state = 'normal';
      index += 1;
      continue;
    }
    if (state === 'block-comment') {
      current += char;
      if (char === '*' && next === '/') {
        current += next;
        index += 2;
        state = 'normal';
        continue;
      }
      index += 1;
      continue;
    }
    if (state === 'single-quote') {
      current += char;
      if (char === "'" && next === "'") {
        current += next;
        index += 2;
        continue;
      }
      if (char === "'") state = 'normal';
      index += 1;
      continue;
    }
    if (state === 'double-quote') {
      current += char;
      if (char === '"' && next === '"') {
        current += next;
        index += 2;
        continue;
      }
      if (char === '"') state = 'normal';
      index += 1;
      continue;
    }

    if (char === '-' && next === '-') {
      state = 'line-comment';
      current += char + next;
      index += 2;
      continue;
    }
    if (char === '/' && next === '*') {
      state = 'block-comment';
      current += char + next;
      index += 2;
      continue;
    }
    if (char === "'") {
      state = 'single-quote';
      current += char;
      index += 1;
      continue;
    }
    if (char === '"') {
      state = 'double-quote';
      current += char;
      index += 1;
      continue;
    }

    // Track PSQL BEGIN/END and CASE/END depth, and the body of EXECUTE BLOCK,
    // so internal semicolons (including declarations before BEGIN) never split
    // a block that arrives without SET TERM markers.
    if (/[A-Za-z_]/.test(char)) {
      const prev = index > 0 ? script[index - 1] : ' ';
      if (!/[A-Za-z0-9_$]/.test(prev)) {
        let wordEnd = index + 1;
        while (wordEnd < script.length && /[A-Za-z0-9_$]/.test(script[wordEnd])) wordEnd++;
        const word = script.slice(index, wordEnd).toUpperCase();
        current += script.slice(index, wordEnd);
        if (word === 'EXECUTE') {
          lastWord = 'EXECUTE';
        } else if (word === 'BLOCK' && lastWord === 'EXECUTE') {
          awaitingBlockBody = true;
          lastWord = '';
        } else if (
          awaitingBlockBody &&
          blockDepth === 0 &&
          lastWord === 'DECLARE' &&
          (word === 'FUNCTION' || word === 'PROCEDURE')
        ) {
          localRoutineHeader = true;
          lastWord = word;
        } else {
          lastWord = word;
        }
        if (word === 'BEGIN') {
          blockDepth += 1;
          if (awaitingBlockBody) {
            if (localRoutineHeader) {
              localRoutineHeader = false;
            } else {
              awaitingBlockBody = false;
            }
          }
        } else if (word === 'CASE') {
          caseDepth += 1;
        } else if (word === 'END') {
          if (caseDepth > 0) caseDepth -= 1;
          else if (blockDepth > 0) blockDepth -= 1;
        }
        index = wordEnd;
        continue;
      }
    }

    const canSplitHere = !awaitingBlockBody && blockDepth === 0 && caseDepth === 0;
    const isTerminator =
      canSplitHere &&
      (terminator === ';' ? char === ';' : script.startsWith(terminator, index));
    if (isTerminator) {
      const matchedLen = terminator.length;
      const setTermMatch = current.trim().match(/^SET\s+TERM\s+(\S+)$/i);
      if (setTermMatch) {
        terminator = setTermMatch[1];
        current = '';
      } else {
        flush();
      }
      index += matchedLen;
      continue;
    }

    // Handle glued `SET TERM ^;` / `SET TERM ;^` directives where the new terminator
    // is written immediately adjacent to the old terminator without whitespace (#53).
    if (canSplitHere && (char === '\n' || char === '\r' || index === script.length - 1)) {
      const candidate = (current + (char === '\n' || char === '\r' ? '' : char)).trim();
      if (/^SET\s+TERM\s+/i.test(candidate) && candidate.endsWith(terminator)) {
        const withoutOld = candidate.slice(0, candidate.length - terminator.length).trim();
        const gluedMatch = withoutOld.match(/^SET\s+TERM\s+(\S+)$/i);
        if (gluedMatch) {
          terminator = gluedMatch[1];
          current = '';
          index += 1;
          continue;
        }
      }
    }

    current += char;
    index += 1;
  }
  flush();
  return statements;
}

function buildOptions(profile, credentials, createIfMissing) {
  const charset = profile.charset && profile.charset !== 'NONE' ? profile.charset : 'UTF8';
  const wireCrypt =
    profile.wireCrypt === 'Disabled'
      ? Firebird.WIRE_CRYPT_DISABLE
      : Firebird.WIRE_CRYPT_ENABLE;
  return {
    host: profile.server || 'localhost',
    port: Number(profile.port) || 3050,
    database: profile.filePath,
    user: credentials.username || profile.username || 'SYSDBA',
    password: credentials.password || '',
    role: credentials.role || profile.role || undefined,
    encoding: charset,
    lowercase_keys: false,
    blobAsText: true,
    typeCast: createFirebirdTypeCast(),
    wireCrypt,
    connectTimeout: 20000,
    createIfMissing,
  };
}

function isRetryableAuthOrHandshakeError(err) {
  if (!err) return false;
  if (err.gdscode === 335544375) return true; // Unavailable database (common on FB 4/5 auth/wireCrypt mismatch)
  const msg = String(err.message || err);
  return /unavailable database|connection to firebird server was lost|wirecrypt|crypt|plugin|srp|auth|incompatible wire/i.test(
    msg
  );
}

async function attachDatabase(profile, credentials) {
  const createIfMissing = Boolean(credentials.createIfMissing);
  const baseOptions = buildOptions(profile, credentials, createIfMissing);
  const attach = createIfMissing ? Firebird.attachOrCreateAsync : Firebird.attachAsync;

  const tryAttach = async (opts) => {
    try {
      return await attach(opts);
    } catch (err) {
      const text = String(err && err.message ? err.message : err);
      if (opts.role && /role|RDB\$ADMIN/i.test(text)) {
        const withoutRole = { ...opts };
        delete withoutRole.role;
        return await attach(withoutRole);
      }
      throw err;
    }
  };

  try {
    return await tryAttach(baseOptions);
  } catch (primaryErr) {
    if (!isRetryableAuthOrHandshakeError(primaryErr)) {
      throw primaryErr;
    }

    const fallbacks = [
      {
        ...baseOptions,
        pluginName: Firebird.AUTH_PLUGIN_SRP256 || 'Srp256',
        wireCrypt: Firebird.WIRE_CRYPT_ENABLE,
      },
      {
        ...baseOptions,
        pluginName: Firebird.AUTH_PLUGIN_LEGACY || 'Legacy_Auth',
        wireCrypt: Firebird.WIRE_CRYPT_DISABLE,
      },
      {
        ...baseOptions,
        pluginName: Firebird.AUTH_PLUGIN_LEGACY || 'Legacy_Auth',
        wireCrypt: Firebird.WIRE_CRYPT_ENABLE,
      },
    ];

    for (const candidate of fallbacks) {
      try {
        return await tryAttach(candidate);
      } catch {
        // Try next compatible auth/wireCrypt combination
      }
    }

    throw primaryErr;
  }
}

async function readConnectionInfo(db) {
  const info = {
    serverVersion: '',
    odsVersion: '',
    pageSize: 0,
    databaseName: '',
    dialect: 3,
    sweepInterval: 20000,
    pageBuffers: 0,
    oldestTransaction: 0,
    oldestActive: 0,
    oldestSnapshot: 0,
    nextTransaction: 0,
    forcedWrites: true,
    readOnly: false,
    backupState: 'NORMAL',
    pages: 0,
    currentConnectionId: 0,
  };
  try {
    const rows = await db.queryAsync(
      `SELECT rdb$get_context('SYSTEM','ENGINE_VERSION') AS ENGINE_VERSION,
              rdb$get_context('SYSTEM','DB_NAME') AS DB_NAME,
              CURRENT_CONNECTION AS CURRENT_CONN_ID
       FROM RDB$DATABASE`
    );
    if (rows && rows[0]) {
      info.serverVersion = String(rows[0].ENGINE_VERSION || '').trim();
      info.databaseName = String(rows[0].DB_NAME || '').trim();
      info.currentConnectionId = Number(rows[0].CURRENT_CONN_ID) || 0;
    }
  } catch {
    // Older servers may not expose every context variable.
  }
  try {
    const rows = await db.queryAsync(
      `SELECT MON$PAGE_SIZE, MON$ODS_MAJOR, MON$ODS_MINOR,
              MON$SQL_DIALECT, MON$SWEEP_INTERVAL, MON$PAGE_BUFFERS,
              MON$OLDEST_TRANSACTION, MON$OLDEST_ACTIVE, MON$OLDEST_SNAPSHOT,
              MON$NEXT_TRANSACTION, MON$FORCED_WRITES, MON$READ_ONLY,
              MON$BACKUP_STATE, MON$PAGES
       FROM MON$DATABASE`
    );
    if (rows && rows[0]) {
      const r = rows[0];
      info.pageSize = Number(r.MON$PAGE_SIZE) || 0;
      const major = r.MON$ODS_MAJOR;
      const minor = r.MON$ODS_MINOR;
      if (major !== undefined && major !== null) info.odsVersion = `${major}.${minor ?? 0}`;
      if (r.MON$SQL_DIALECT !== undefined && r.MON$SQL_DIALECT !== null) info.dialect = Number(r.MON$SQL_DIALECT) || 3;
      if (r.MON$SWEEP_INTERVAL !== undefined && r.MON$SWEEP_INTERVAL !== null) info.sweepInterval = Number(r.MON$SWEEP_INTERVAL) || 0;
      if (r.MON$PAGE_BUFFERS !== undefined && r.MON$PAGE_BUFFERS !== null) info.pageBuffers = Number(r.MON$PAGE_BUFFERS) || 0;
      if (r.MON$OLDEST_TRANSACTION !== undefined && r.MON$OLDEST_TRANSACTION !== null) info.oldestTransaction = Number(r.MON$OLDEST_TRANSACTION) || 0;
      if (r.MON$OLDEST_ACTIVE !== undefined && r.MON$OLDEST_ACTIVE !== null) info.oldestActive = Number(r.MON$OLDEST_ACTIVE) || 0;
      if (r.MON$OLDEST_SNAPSHOT !== undefined && r.MON$OLDEST_SNAPSHOT !== null) info.oldestSnapshot = Number(r.MON$OLDEST_SNAPSHOT) || 0;
      if (r.MON$NEXT_TRANSACTION !== undefined && r.MON$NEXT_TRANSACTION !== null) info.nextTransaction = Number(r.MON$NEXT_TRANSACTION) || 0;
      if (r.MON$FORCED_WRITES !== undefined && r.MON$FORCED_WRITES !== null) info.forcedWrites = Number(r.MON$FORCED_WRITES) !== 0;
      if (r.MON$READ_ONLY !== undefined && r.MON$READ_ONLY !== null) info.readOnly = Number(r.MON$READ_ONLY) !== 0;
      if (r.MON$BACKUP_STATE !== undefined && r.MON$BACKUP_STATE !== null) info.backupState = parseBackupState(r.MON$BACKUP_STATE);
      if (r.MON$PAGES !== undefined && r.MON$PAGES !== null) info.pages = Number(r.MON$PAGES) || 0;
    }
  } catch {
    // Fallback minimal MON$DATABASE query for Firebird 2.1/2.5 servers missing newer columns
    try {
      const rows = await db.queryAsync(
        'SELECT MON$PAGE_SIZE, MON$ODS_MAJOR, MON$ODS_MINOR, MON$OLDEST_TRANSACTION, MON$OLDEST_ACTIVE, MON$NEXT_TRANSACTION FROM MON$DATABASE'
      );
      if (rows && rows[0]) {
        const r = rows[0];
        info.pageSize = Number(r.MON$PAGE_SIZE) || 0;
        const major = r.MON$ODS_MAJOR;
        const minor = r.MON$ODS_MINOR;
        if (major !== undefined && major !== null) info.odsVersion = `${major}.${minor ?? 0}`;
        info.oldestTransaction = Number(r.MON$OLDEST_TRANSACTION) || 0;
        info.oldestActive = Number(r.MON$OLDEST_ACTIVE) || 0;
        info.nextTransaction = Number(r.MON$NEXT_TRANSACTION) || 0;
      }
    } catch {
      // MON$DATABASE unavailable
    }
  }
  return info;
}

function enqueue(connection, task) {
  const run = connection.queue.then(task, task);
  connection.queue = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

function requireConnection(id) {
  const connection = connections.get(String(id || ''));
  if (!connection) {
    throw new FirebirdEngineError('Conexão não está aberta. Conecte o banco novamente.');
  }
  return connection;
}

function buildQueryResult(
  statementType,
  meta,
  startedAt,
  appliedLimit = null,
  maxUiRows = MAX_UI_ROWS,
  metrics = {}
) {
  const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
  const fields = meta && Array.isArray(meta.fields) ? meta.fields : [];
  const rawInput = meta ? meta.rows : [];
  let rawRows;
  if (Array.isArray(rawInput)) {
    if (
      rawInput.length > 0 &&
      !Array.isArray(rawInput[0]) &&
      !isPlainRowObject(rawInput[0]) &&
      fields.length > 0
    ) {
      rawRows = [rawInput];
    } else {
      rawRows = rawInput;
    }
  } else if (isPlainRowObject(rawInput)) {
    rawRows = [rawInput];
  } else {
    rawRows = [];
  }
  const totalReturned = rawRows.length;
  const effectiveCap = appliedLimit ? Math.min(appliedLimit, maxUiRows) : maxUiRows;
  const hitAutoLimit = Boolean(appliedLimit && totalReturned > appliedLimit);
  const truncated = hitAutoLimit || totalReturned > effectiveCap;
  const columns = describeColumns(fields, []);
  const rows = normalizeRows(truncated ? rawRows.slice(0, effectiveCap) : rawRows, fields, columns);
  const finalColumns = columns.length > 0 ? columns : describeColumns([], rows);
  const affected = meta && typeof meta.affectedRows === 'number' ? meta.affectedRows : rows.length;
  const prettyType = statementType === 'SELECT' || statementType === 'EXEC_PROC' ? statementType : statementType;
  const result = {
    success: true,
    statementType: prettyType,
    columns: finalColumns,
    rows,
    rowsAffected: affected,
    message:
      statementType === 'SELECT'
        ? hitAutoLimit
          ? `Exibindo os primeiros ${effectiveCap} registros (há mais linhas). Ajuste o Limite na barra do editor ou use FIRST/ROWS.`
          : truncated
            ? `Exibindo ${effectiveCap} de ${totalReturned} registro(s). Use FIRST/ROWS para filtrar.`
            : `${totalReturned} registro(s) retornado(s).`
        : `${affected} registro(s) afetado(s).`,
    durationMs: Math.max(0.01, Number(durationMs.toFixed(2))),
    prepareMs:
      typeof metrics.prepareMs === 'number' && Number.isFinite(metrics.prepareMs)
        ? Math.max(0, Number(metrics.prepareMs.toFixed(2)))
        : 0,
    perfStats: Array.isArray(metrics.perfStats) ? metrics.perfStats : [],
  };
  if (metrics.plan) result.plan = metrics.plan;
  if (metrics.ioStats) result.ioStats = metrics.ioStats;
  return result;
}

// Firebird inf_pub.h constants for op_info_database (isc_database_info) & op_info_sql
const DB_INFO = {
  OP_INFO_DATABASE: 40,
  ISC_INFO_END: 1,
  ISC_INFO_TRUNCATED: 2,
  ISC_INFO_ERROR: 3,
  ISC_INFO_READS: 5,
  ISC_INFO_WRITES: 6,
  ISC_INFO_FETCHES: 7,
  ISC_INFO_MARKS: 8,
  ISC_INFO_CURRENT_MEMORY: 17,
  ISC_INFO_MAX_MEMORY: 18,
  ISC_INFO_READ_SEQ_COUNT: 23,
  ISC_INFO_READ_IDX_COUNT: 24,
  ISC_INFO_INSERT_COUNT: 25,
  ISC_INFO_UPDATE_COUNT: 26,
  ISC_INFO_DELETE_COUNT: 27,
  ISC_INFO_BACKOUT_COUNT: 28,
  ISC_INFO_PURGE_COUNT: 29,
  ISC_INFO_EXPUNGE_COUNT: 30,
  ISC_INFO_SQL_EXPLAIN_PLAN: 26,
};

const DB_PERF_INFO_ITEMS = [
  DB_INFO.ISC_INFO_READS,
  DB_INFO.ISC_INFO_WRITES,
  DB_INFO.ISC_INFO_FETCHES,
  DB_INFO.ISC_INFO_MARKS,
  DB_INFO.ISC_INFO_CURRENT_MEMORY,
  DB_INFO.ISC_INFO_MAX_MEMORY,
  DB_INFO.ISC_INFO_READ_SEQ_COUNT,
  DB_INFO.ISC_INFO_READ_IDX_COUNT,
  DB_INFO.ISC_INFO_INSERT_COUNT,
  DB_INFO.ISC_INFO_UPDATE_COUNT,
  DB_INFO.ISC_INFO_DELETE_COUNT,
  DB_INFO.ISC_INFO_BACKOUT_COUNT,
  DB_INFO.ISC_INFO_PURGE_COUNT,
  DB_INFO.ISC_INFO_EXPUNGE_COUNT,
  DB_INFO.ISC_INFO_END,
];

function readVaxUInt(buf, offset, len) {
  if (!buf || len <= 0 || offset + len > buf.length) return 0;
  if (len === 1) return buf.readUInt8(offset);
  if (len === 2) return buf.readUInt16LE(offset);
  if (len === 4) return buf.readUInt32LE(offset);
  if (len === 8) {
    try {
      return Number(buf.readBigUInt64LE(offset));
    } catch {
      return buf.readUInt32LE(offset);
    }
  }
  let acc = 0;
  let mult = 1;
  for (let i = 0; i < len; i++) {
    acc += buf[offset + i] * mult;
    mult *= 256;
  }
  return acc;
}

function parseDatabaseInfoBuffer(buffer) {
  const snap = {
    reads: 0,
    writes: 0,
    fetches: 0,
    marks: 0,
    currentMemory: 0,
    maxMemory: 0,
    tables: new Map(), // relationId -> { seq, idx, ins, upd, del, backout, purge, expunge }
  };
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return snap;

  const ensureRel = (relId) => {
    let entry = snap.tables.get(relId);
    if (!entry) {
      entry = { seq: 0, idx: 0, ins: 0, upd: 0, del: 0, backout: 0, purge: 0, expunge: 0 };
      snap.tables.set(relId, entry);
    }
    return entry;
  };

  const relFieldByTag = {
    [DB_INFO.ISC_INFO_READ_SEQ_COUNT]: 'seq',
    [DB_INFO.ISC_INFO_READ_IDX_COUNT]: 'idx',
    [DB_INFO.ISC_INFO_INSERT_COUNT]: 'ins',
    [DB_INFO.ISC_INFO_UPDATE_COUNT]: 'upd',
    [DB_INFO.ISC_INFO_DELETE_COUNT]: 'del',
    [DB_INFO.ISC_INFO_BACKOUT_COUNT]: 'backout',
    [DB_INFO.ISC_INFO_PURGE_COUNT]: 'purge',
    [DB_INFO.ISC_INFO_EXPUNGE_COUNT]: 'expunge',
  };

  let pos = 0;
  while (pos < buffer.length) {
    const tag = buffer[pos++];
    if (tag === DB_INFO.ISC_INFO_END || tag === DB_INFO.ISC_INFO_TRUNCATED) break;
    if (tag === DB_INFO.ISC_INFO_ERROR) {
      if (pos + 2 <= buffer.length) {
        const errLen = buffer.readUInt16LE(pos);
        pos += 2 + errLen;
      } else {
        break;
      }
      continue;
    }
    if (pos + 2 > buffer.length) break;
    const len = buffer.readUInt16LE(pos);
    pos += 2;
    if (pos + len > buffer.length) break;

    if (tag === DB_INFO.ISC_INFO_READS) snap.reads = readVaxUInt(buffer, pos, len);
    else if (tag === DB_INFO.ISC_INFO_WRITES) snap.writes = readVaxUInt(buffer, pos, len);
    else if (tag === DB_INFO.ISC_INFO_FETCHES) snap.fetches = readVaxUInt(buffer, pos, len);
    else if (tag === DB_INFO.ISC_INFO_MARKS) snap.marks = readVaxUInt(buffer, pos, len);
    else if (tag === DB_INFO.ISC_INFO_CURRENT_MEMORY) snap.currentMemory = readVaxUInt(buffer, pos, len);
    else if (tag === DB_INFO.ISC_INFO_MAX_MEMORY) snap.maxMemory = readVaxUInt(buffer, pos, len);
    else if (relFieldByTag[tag]) {
      const fieldKey = relFieldByTag[tag];
      let p = pos;
      const end = pos + len;
      while (p + 6 <= end) {
        const relId = buffer.readUInt16LE(p);
        const count = buffer.readUInt32LE(p + 2);
        ensureRel(relId)[fieldKey] = count;
        p += 6;
      }
    }
    pos += len;
  }
  return snap;
}

function diffDatabasePerfSnapshots(before, after, relationNames = new Map()) {
  if (!before || !after) return { perfStats: [], ioStats: undefined, unknownRelationIds: [] };

  const ioStats = {
    reads: Math.max(0, after.reads - before.reads),
    writes: Math.max(0, after.writes - before.writes),
    fetches: Math.max(0, after.fetches - before.fetches),
    marks: Math.max(0, after.marks - before.marks),
    currentMemory: after.currentMemory || 0,
    maxMemory: after.maxMemory || 0,
  };

  const perfStats = [];
  const unknownRelationIds = [];
  const allRelIds = new Set([...before.tables.keys(), ...after.tables.keys()]);

  for (const relId of allRelIds) {
    const b = before.tables.get(relId) || { seq: 0, idx: 0, ins: 0, upd: 0, del: 0, backout: 0, purge: 0, expunge: 0 };
    const a = after.tables.get(relId) || { seq: 0, idx: 0, ins: 0, upd: 0, del: 0, backout: 0, purge: 0, expunge: 0 };
    const nonIndexedReads = Math.max(0, a.seq - b.seq);
    const indexedReads = Math.max(0, a.idx - b.idx);
    const inserts = Math.max(0, a.ins - b.ins);
    const updates = Math.max(0, a.upd - b.upd);
    const deletes = Math.max(0, a.del - b.del);
    const backouts = Math.max(0, a.backout - b.backout);
    const purges = Math.max(0, a.purge - b.purge);
    const expunges = Math.max(0, a.expunge - b.expunge);

    if (
      indexedReads === 0 &&
      nonIndexedReads === 0 &&
      inserts === 0 &&
      updates === 0 &&
      deletes === 0 &&
      backouts === 0 &&
      purges === 0 &&
      expunges === 0
    ) {
      continue;
    }

    const name = relationNames.get(relId);
    if (!name) unknownRelationIds.push(relId);
    perfStats.push({
      tableName: name || `REL#${relId}`,
      indexedReads,
      nonIndexedReads,
      inserts,
      updates,
      deletes,
      backouts,
      purges,
      expunges,
    });
  }

  perfStats.sort((x, y) => {
    const xSys = /^(RDB\$|MON\$|SEC\$)/i.test(x.tableName) ? 1 : 0;
    const ySys = /^(RDB\$|MON\$|SEC\$)/i.test(y.tableName) ? 1 : 0;
    if (xSys !== ySys) return xSys - ySys;
    const xTot = x.nonIndexedReads + x.indexedReads + x.inserts + x.updates + x.deletes;
    const yTot = y.nonIndexedReads + y.indexedReads + y.inserts + y.updates + y.deletes;
    if (yTot !== xTot) return yTot - xTot;
    return x.tableName.localeCompare(y.tableName);
  });

  return { perfStats, ioStats, unknownRelationIds };
}

function parseExplainPlanBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return '';
  let pos = 0;
  while (pos < buffer.length) {
    const tag = buffer[pos++];
    if (tag === DB_INFO.ISC_INFO_END || tag === DB_INFO.ISC_INFO_TRUNCATED) break;
    if (pos + 2 > buffer.length) break;
    const len = buffer.readUInt16LE(pos);
    pos += 2;
    if (pos + len > buffer.length) break;
    if (tag === DB_INFO.ISC_INFO_SQL_EXPLAIN_PLAN) {
      return buffer.slice(pos, pos + len).toString('utf8').trim();
    }
    pos += len;
  }
  return '';
}

function parseFirebirdPlan(rawPlanText, rawExplainedPlanText = '', perfStats = []) {
  const planText = String(rawPlanText || '').trim();
  const explainedPlanText = String(rawExplainedPlanText || '').trim();
  if (!planText && !explainedPlanText) return undefined;

  const naturalScans = [];
  const naturalSeen = new Set();
  const indexedScans = [];
  const indexedSeen = new Set();

  const IDENT = '(?:"(?:""|[^"])+"|[A-Za-z_][A-Za-z0-9_$]*)';
  const TABLE_REF = `(${IDENT}(?:\\s+${IDENT})?)`;

  // Match `TABLE [ALIAS] NATURAL`
  const natRx = new RegExp(`(?:^|[(\\s,])${TABLE_REF}\\s+NATURAL\\b`, 'gi');
  let m;
  while ((m = natRx.exec(planText)) !== null) {
    const tbl = m[1].replace(/\s+/g, ' ').trim();
    const key = tbl.toUpperCase();
    if (tbl && !/^(PLAN|JOIN|SORT|MERGE|HASH|INDEX|ORDER)$/i.test(key) && !naturalSeen.has(key)) {
      naturalSeen.add(key);
      naturalScans.push(tbl);
    }
  }

  // Match `TABLE [ALIAS] ORDER IX_NAME [INDEX (IX1, IX2)]` and `TABLE [ALIAS] INDEX (IX1, IX2)`
  const idxRx = new RegExp(
    `(?:^|[(\\s,])${TABLE_REF}\\s+(?:ORDER\\s+(${IDENT})(?:\\s+INDEX\\s*\\(([^)]+)\\))?|INDEX\\s*\\(([^)]+)\\))`,
    'gi'
  );
  while ((m = idxRx.exec(planText)) !== null) {
    const tbl = m[1].replace(/\s+/g, ' ').trim();
    const orderIdx = m[2] ? m[2].trim() : '';
    const extraIdx = (m[3] || m[4] || '').replace(/\s+/g, ' ').trim();
    const indexLabel = orderIdx && extraIdx
      ? `ORDER ${orderIdx}, ${extraIdx}`
      : orderIdx
        ? `ORDER ${orderIdx}`
        : extraIdx;
    const key = `${tbl.toUpperCase()}|${indexLabel.toUpperCase()}`;
    if (tbl && indexLabel && !indexedSeen.has(key)) {
      indexedSeen.add(key);
      indexedScans.push({ table: tbl, index: indexLabel });
    }
  }

  const sortUsed = /\bSORT\s*\(/i.test(planText);
  const hashUsed = /\bHASH\s*\(/i.test(planText);
  const mergeUsed = /\bMERGE\s*\(/i.test(planText);

  const totalNaturalReads = (perfStats || []).reduce((acc, s) => acc + (s.nonIndexedReads || 0), 0);
  const totalIndexedReads = (perfStats || []).reduce((acc, s) => acc + (s.indexedReads || 0), 0);
  const totalReads = totalNaturalReads + totalIndexedReads;
  const estimatedCost =
    totalReads > 0
      ? totalReads
      : Math.max(1, naturalScans.length * 100 + indexedScans.length * 10 + (sortUsed ? 25 : 0));

  const hints = [];
  if (naturalScans.length > 0) {
    hints.push(
      `Leitura sequencial (PLAN NATURAL) detectada em: ${naturalScans.join(', ')}. Avalie criar ou revisar índices nas colunas usadas no WHERE/JOIN.`
    );
  }
  if (totalNaturalReads > 0) {
    hints.push(
      `Foram lidos ${totalNaturalReads.toLocaleString('pt-BR')} registro(s) sem índice (Non-Indexed Reads)${totalIndexedReads > 0 ? ` contra ${totalIndexedReads.toLocaleString('pt-BR')} indexado(s)` : ''}.`
    );
  }
  if (sortUsed) {
    hints.push(
      'O otimizador aplicou PLAN SORT (ordenação em memória/disco para ORDER BY, GROUP BY ou DISTINCT). Um índice compatível com a ordenação pode eliminar o sort.'
    );
  }
  if (hashUsed) {
    hints.push('O Firebird utilizou HASH JOIN para combinar fluxos sem índice adequado em um dos lados da junção.');
  }
  if (mergeUsed) {
    hints.push('O Firebird utilizou MERGE JOIN (ordenação prévia dos dois conjuntos antes da junção).');
  }
  if (naturalScans.length === 0 && indexedScans.length > 0) {
    hints.push(
      `Todas as ${indexedScans.length} tabela(s) acessadas utilizaram índice (sem PLAN NATURAL).`
    );
  }
  if (hints.length === 0) {
    hints.push('Plano gerado diretamente pelo otimizador do servidor Firebird.');
  }

  return {
    planText: planText || explainedPlanText,
    ...(explainedPlanText ? { explainedPlanText } : {}),
    naturalScans,
    indexedScans,
    sortUsed,
    estimatedCost,
    hints,
  };
}

function queryDatabaseInfo(wireConn, items, bufferSize = 65535) {
  return new Promise((resolve) => {
    if (!wireConn || wireConn._isClosed || typeof wireConn._queueEvent !== 'function') {
      resolve(null);
      return;
    }
    try {
      wireConn._pending.push('databaseInfo');
      const msg = wireConn._msg;
      const blr = wireConn._blr;
      msg.pos = 0;
      blr.pos = 0;
      blr.addBytes(items);
      msg.addInt(DB_INFO.OP_INFO_DATABASE);
      msg.addInt(wireConn.dbhandle || 0);
      msg.addInt(0);
      msg.addBlr(blr);
      msg.addInt(bufferSize);
      wireConn._queueEvent((err, ret) => {
        if (err) resolve(null);
        else resolve(ret && ret.buffer ? ret.buffer : null);
      });
    } catch {
      resolve(null);
    }
  });
}

async function readDatabasePerfSnapshot(connection) {
  const wireConn = connection && connection.db && connection.db.connection;
  if (!wireConn) return null;
  const buf = await queryDatabaseInfo(wireConn, DB_PERF_INFO_ITEMS, 65535);
  return buf ? parseDatabaseInfoBuffer(buf) : null;
}

async function ensureRelationNames(connection, forceRefresh = false) {
  if (!connection) return;
  if (!forceRefresh && connection.relationNames && connection.relationNames.size > 0) return;
  try {
    const rows = await connection.db.queryAsync(
      'SELECT RDB$RELATION_ID AS REL_ID, TRIM(RDB$RELATION_NAME) AS REL_NAME FROM RDB$RELATIONS WHERE RDB$RELATION_ID IS NOT NULL'
    );
    const map = new Map();
    for (const r of rows || []) {
      const id = Number(r.REL_ID);
      const name = cleanName(r.REL_NAME);
      if (Number.isFinite(id) && name) map.set(id, name);
    }
    connection.relationNames = map;
  } catch {
    if (!connection.relationNames) connection.relationNames = new Map();
  }
}

async function prepareStatementPlan(connection, tx, sql) {
  const wireConn = connection && connection.db && connection.db.connection;
  if (!wireConn || typeof wireConn.prepare !== 'function') {
    return { planText: '', explainedPlanText: '', prepareMs: 0, fields: [] };
  }

  let tempTx = null;
  let activeTx = tx;
  if (!activeTx) {
    const iso = Firebird.ISOLATION_READ_COMMITTED_READ_ONLY || Firebird.ISOLATION_READ_COMMITTED;
    tempTx = await connection.db.transactionAsync(iso);
    activeTx = tempTx;
  }

  try {
    const prepStart = process.hrtime.bigint();
    const statement = await new Promise((resolve, reject) => {
      wireConn.prepare(activeTx, sql, true, (err, stmt) => {
        if (err) reject(err);
        else resolve(stmt);
      });
    });
    const prepareMs = Math.max(0.01, Number((Number(process.hrtime.bigint() - prepStart) / 1_000_000).toFixed(2)));

    try {
      const planText = typeof statement.plan === 'string' ? statement.plan.trim() : '';
      const fields = Array.isArray(statement.output)
        ? statement.output.map((col) => {
            const rawKey =
              (Firebird.SQL_TYPES &&
                Object.keys(Firebird.SQL_TYPES).find((k) => Firebird.SQL_TYPES[k] === col.type)) ||
              '';
            return {
              alias: col.alias || col.field || '',
              field: col.field || '',
              typeName: rawKey.replace(/^SQL_(?:TYPE_)?/, ''),
              length: col.nativeLength !== undefined ? col.nativeLength : col.length,
            };
          })
        : [];

      let explainedPlanText = '';
      const protoVer = wireConn.accept && wireConn.accept.protocolVersion ? wireConn.accept.protocolVersion : 0;
      if (protoVer >= 13 && typeof wireConn.statementInfo === 'function') {
        explainedPlanText = await new Promise((resolve) => {
          wireConn.statementInfo(
            statement,
            [DB_INFO.ISC_INFO_SQL_EXPLAIN_PLAN, DB_INFO.ISC_INFO_END],
            (err, info) => {
              if (err || !info || !info.buffer) resolve('');
              else resolve(parseExplainPlanBuffer(info.buffer));
            }
          );
        });
      }

      return { planText, explainedPlanText, prepareMs, fields };
    } finally {
      try {
        statement.release();
      } catch {
        // ignore release error
      }
    }
  } finally {
    if (tempTx) {
      try {
        await tempTx.commitAsync();
      } catch {
        // ignore temp tx commit error
      }
    }
  }
}

function isCommit(sql) {
  return /^(COMMIT|ROLLBACK)(\s+WORK)?(\s+RETAINING)?\s*$/i.test(sql.trim());
}

async function ensureTransaction(connection) {
  if (connection.autoCommit) return null;
  if (!connection.tx) {
    const isolation = resolveTransactionIsolation(connection.txIsolation, connection.txWaitMode);
    connection.tx = await connection.db.transactionAsync(isolation);
  }
  return connection.tx;
}

async function executeOne(connection, sql, autoCommit, options = {}) {
  const statementType = detectStatementType(sql);
  const startedAt = process.hrtime.bigint();

  if (options.isolation) connection.txIsolation = String(options.isolation);
  if (options.waitMode) connection.txWaitMode = String(options.waitMode);

  if (/^SET\s+TRANSACTION\b/i.test(sql)) {
    const upper = sql.toUpperCase();
    if (upper.includes('READ ONLY')) connection.txIsolation = 'READ COMMITTED (RO)';
    else if (upper.includes('SNAPSHOT')) connection.txIsolation = 'SNAPSHOT';
    else if (upper.includes('CONSISTENCY')) connection.txIsolation = 'CONSISTENCY';
    else if (upper.includes('READ COMMITTED')) connection.txIsolation = 'READ COMMITTED';
    if (upper.includes('NO WAIT')) connection.txWaitMode = 'NO WAIT';
    else if (upper.includes('WAIT')) connection.txWaitMode = 'WAIT';
    return {
      success: true,
      statementType: 'TRANSACTION',
      columns: [],
      rows: [],
      rowsAffected: 0,
      message: `Transação configurada: ${connection.txIsolation} · ${connection.txWaitMode}.`,
      durationMs: 0.1,
      prepareMs: 0,
      perfStats: [],
    };
  }

  if (isCommit(sql)) {
    const retaining = /\bRETAINING\b/i.test(sql);
    if (/^ROLLBACK/i.test(sql)) await rollbackConnection(connection, retaining);
    else await commitConnection(connection, retaining);
    return {
      success: true,
      statementType: 'TRANSACTION',
      columns: [],
      rows: [],
      rowsAffected: 0,
      message: sql.trim().toUpperCase(),
      durationMs: 0.1,
      prepareMs: 0,
      perfStats: [],
    };
  }

  if (autoCommit && connection.tx) await commitConnection(connection, false);
  connection.autoCommit = Boolean(autoCommit);
  const tx = await ensureTransaction(connection);
  const runner = tx || connection.db;

  const cleanSql = stripTrailingSemicolon(sql);
  const prepareOnly = Boolean(options && options.prepareOnly);
  const collectMetrics = Boolean(options && options.collectMetrics);

  if (prepareOnly) {
    const prep = await prepareStatementPlan(connection, tx, cleanSql);
    const plan = parseFirebirdPlan(prep.planText, prep.explainedPlanText, []);
    const durationMs = Math.max(0.01, Number((Number(process.hrtime.bigint() - startedAt) / 1_000_000).toFixed(2)));
    return {
      success: true,
      statementType,
      columns: describeColumns(prep.fields, []),
      rows: [],
      rowsAffected: 0,
      message: plan
        ? `Plano de execução analisado em ${prep.prepareMs} ms (instrução preparada sem execução).`
        : 'Instrução preparada com sucesso (o Firebird não retornou plano de otimização para este comando).',
      durationMs,
      prepareMs: prep.prepareMs,
      plan,
      perfStats: [],
    };
  }

  const requestedLimit =
    options && options.selectLimit !== undefined ? options.selectLimit : DEFAULT_SELECT_LIMIT;
  const maxUiRows =
    options && Number.isFinite(Number(options.maxRows)) && Number(options.maxRows) > 0
      ? Math.min(Number(options.maxRows), 100000)
      : requestedLimit === 0
        ? 50000
        : Math.max(MAX_UI_ROWS, Number(requestedLimit) || MAX_UI_ROWS);
  const timeoutMs =
    options && Number.isFinite(Number(options.queryTimeoutMs)) && Number(options.queryTimeoutMs) > 0
      ? Number(options.queryTimeoutMs)
      : QUERY_TIMEOUT_MS;

  const limited = statementType === 'SELECT'
    ? applyDefaultSelectLimit(cleanSql, requestedLimit)
    : { sql: cleanSql, appliedLimit: null };

  const shouldMeasure =
    collectMetrics && ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'EXEC_PROC'].includes(statementType);

  let prepInfo = null;
  let beforeSnap = null;
  if (shouldMeasure) {
    await ensureRelationNames(connection);
    try {
      prepInfo = await prepareStatementPlan(connection, tx, limited.sql);
    } catch {
      // If auto-ROWS failed during prepare, retry preparing original cleanSql below if execution falls back
      prepInfo = null;
    }
    beforeSnap = await readDatabasePerfSnapshot(connection);
  }

  const runWithTimeout = async (statementSql) => {
    const controller = new AbortController();
    connection.activeAbortController = controller;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort(new Error('QUERY_TIMEOUT'));
    }, timeoutMs);
    try {
      return await runner.queryAsync(statementSql, [], {
        withMeta: true,
        asObject: false,
        signal: controller.signal,
      });
    } catch (err) {
      if (controller.signal.aborted) {
        if (timedOut) {
          throw new FirebirdEngineError(
            `Tempo limite (${Math.round(timeoutMs / 1000)}s) excedido ao executar a consulta. Adicione WHERE ou FIRST/ROWS para restringir os dados.`
          );
        }
        throw new FirebirdEngineError('Consulta cancelada pelo usuário.');
      }
      throw err;
    } finally {
      clearTimeout(timer);
      if (connection.activeAbortController === controller) {
        connection.activeAbortController = null;
      }
    }
  };

  let meta;
  let appliedLimit = limited.appliedLimit;
  const execStartedAt = process.hrtime.bigint();
  try {
    meta = await runWithTimeout(limited.sql);
  } catch (err) {
    // If auto-appending ROWS caused a syntax error on an unusual query, retry original SQL once.
    if (appliedLimit && /token unknown|syntax|ROWS/i.test(String(err && err.message ? err.message : err))) {
      appliedLimit = null;
      if (shouldMeasure) {
        try {
          prepInfo = await prepareStatementPlan(connection, tx, cleanSql);
        } catch {
          prepInfo = null;
        }
        beforeSnap = await readDatabasePerfSnapshot(connection);
      }
      meta = await runWithTimeout(cleanSql);
    } else {
      throw err;
    }
  }

  let perfStats = [];
  let ioStats;
  let plan;
  if (shouldMeasure) {
    const afterSnap = await readDatabasePerfSnapshot(connection);
    let diff = diffDatabasePerfSnapshots(beforeSnap, afterSnap, connection.relationNames);
    if (diff.unknownRelationIds.length > 0) {
      await ensureRelationNames(connection, true);
      diff = diffDatabasePerfSnapshots(beforeSnap, afterSnap, connection.relationNames);
    }
    perfStats = diff.perfStats;
    ioStats = diff.ioStats;
    if (prepInfo) {
      plan = parseFirebirdPlan(prepInfo.planText, prepInfo.explainedPlanText, perfStats);
    }
  }

  return buildQueryResult(statementType, meta, execStartedAt, appliedLimit, maxUiRows, {
    prepareMs: prepInfo ? prepInfo.prepareMs : 0,
    plan,
    perfStats,
    ioStats,
  });
}

async function commitConnection(connection, retaining = false) {
  if (connection.tx) {
    const tx = connection.tx;
    if (retaining && typeof tx.commitRetainingAsync === 'function') {
      await tx.commitRetainingAsync();
      return;
    }
    connection.tx = null;
    await tx.commitAsync();
  }
}

async function rollbackConnection(connection, retaining = false) {
  if (connection.tx) {
    const tx = connection.tx;
    if (retaining && typeof tx.rollbackRetainingAsync === 'function') {
      await tx.rollbackRetainingAsync();
      return;
    }
    connection.tx = null;
    await tx.rollbackAsync();
  }
}

async function connect({ id, profile, credentials }) {
  if (!profile || !profile.filePath) {
    throw new FirebirdEngineError('Informe o caminho do banco de dados (.FDB/.GDB).');
  }
  if (connections.has(String(id))) {
    await disconnect(String(id));
  }
  const db = await attachDatabase(profile, credentials || {});
  const connection = {
    id: String(id),
    db,
    profile,
    tx: null,
    autoCommit: false,
    txIsolation: 'READ COMMITTED',
    txWaitMode: 'WAIT',
    activeAbortController: null,
    relationNames: new Map(),
    queue: Promise.resolve(),
  };
  connections.set(connection.id, connection);
  const info = await readConnectionInfo(db);
  return {
    ok: true,
    info: {
      ...info,
      username: (credentials && credentials.username) || profile.username || 'SYSDBA',
    },
  };
}

async function disconnect(id) {
  const key = String(id || '');
  const connection = connections.get(key);
  if (!connection) return { ok: true };
  connections.delete(key);
  try {
    await rollbackConnection(connection);
  } catch {
    // ignore rollback failures while closing
  }
  try {
    await connection.db.detachAsync();
  } catch {
    // ignore detach failures
  }
  return { ok: true };
}

async function cancelQuery(id) {
  const connection = connections.get(String(id || ''));
  if (!connection) return { ok: false, error: 'Conexão não encontrada.' };
  let cancelled = false;
  if (connection.activeAbortController && !connection.activeAbortController.signal.aborted) {
    connection.activeAbortController.abort(new Error('USER_CANCEL'));
    cancelled = true;
  }
  try {
    if (connection.db && typeof connection.db.cancel === 'function') {
      connection.db.cancel(() => {});
      cancelled = true;
    }
  } catch {
    // Best-effort cancel
  }
  return { ok: true, cancelled };
}

async function query({
  id,
  sql,
  autoCommit,
  selectLimit,
  maxRows,
  queryTimeoutMs,
  isolation,
  waitMode,
  prepareOnly,
  collectMetrics,
}) {
  const connection = requireConnection(id);
  return enqueue(connection, async () => {
    try {
      return await executeOne(connection, String(sql || ''), autoCommit, {
        selectLimit,
        maxRows,
        queryTimeoutMs,
        isolation,
        waitMode,
        prepareOnly,
        collectMetrics,
      });
    } catch (err) {
      const info = formatError(err);
      return {
        success: false,
        statementType: detectStatementType(String(sql || '')),
        columns: [],
        rows: [],
        rowsAffected: 0,
        message: '',
        error: info.message,
        sqlState: info.sqlState,
        iscErrorCode: info.iscErrorCode,
        durationMs: 0,
        prepareMs: 0,
        perfStats: [],
      };
    }
  });
}

async function executeScript({ id, sql, stopOnError, autoCommit, selectLimit, maxRows, queryTimeoutMs, isolation, waitMode }) {
  const connection = requireConnection(id);
  return enqueue(connection, async () => {
    const statements = splitFirebirdScript(String(sql || ''));
    const steps = [];
    let success = true;
    for (let index = 0; index < statements.length; index += 1) {
      const statement = statements[index];
      const startedAt = process.hrtime.bigint();
      try {
        const result = await executeOne(connection, statement, autoCommit, {
          selectLimit,
          maxRows,
          queryTimeoutMs,
          isolation,
          waitMode,
        });
        steps.push({
          index: index + 1,
          sql: statement,
          success: true,
          message: result.message,
          durationMs: result.durationMs,
          result,
        });
      } catch (err) {
        const info = formatError(err);
        steps.push({
          index: index + 1,
          sql: statement,
          success: false,
          message: info.message,
          durationMs: Math.max(
            0.01,
            Number((Number(process.hrtime.bigint() - startedAt) / 1_000_000).toFixed(2))
          ),
        });
        success = false;
        if (stopOnError) break;
      }
    }
    return { success, steps };
  });
}

function typeNameFromField(field) {
  const type = Number(field.RDB$FIELD_TYPE);
  const subType = Number(field.RDB$FIELD_SUB_TYPE || 0);
  const scale = Number(field.RDB$FIELD_SCALE || 0);
  const precision = Number(field.RDB$FIELD_PRECISION || 0);
  const charLength = Number(field.RDB$CHARACTER_LENGTH || field.RDB$FIELD_LENGTH || 0);

  if (scale < 0 && [7, 8, 16, 24, 25, 26, 27].includes(type)) {
    const digits = precision > 0 ? precision : type === 7 ? 4 : type === 8 ? 9 : 18;
    return `NUMERIC(${digits},${-scale})`;
  }

  switch (type) {
    case 7:
      return 'SMALLINT';
    case 8:
      return 'INTEGER';
    case 9:
      return 'QUAD';
    case 10:
      return 'FLOAT';
    case 11:
      return 'D_FLOAT';
    case 12:
      return 'DATE';
    case 13:
      return 'TIME';
    case 14:
      return `CHAR(${charLength})`;
    case 16:
      if (scale < 0) return `NUMERIC(${precision || 18},${-scale})`;
      return 'BIGINT';
    case 23:
      return 'BOOLEAN';
    case 24:
    case 25:
    case 26:
      if (scale < 0) return `DECIMAL(${precision || 18},${-scale})`;
      return 'INT128';
    case 27:
      return 'DOUBLE PRECISION';
    case 35:
      return 'TIMESTAMP';
    case 37:
      return `VARCHAR(${charLength})`;
    case 261:
      return subType === 1 ? 'BLOB SUB_TYPE TEXT' : 'BLOB';
    default:
      if (scale < 0) return `NUMERIC(${precision || 18},${-scale})`;
      return `TYPE_${type}`;
  }
}

function cleanName(value) {
  return value === null || value === undefined ? '' : String(value).trim();
}

function compareObjectNames(a, b) {
  return String(a ?? '').localeCompare(String(b ?? ''), undefined, {
    sensitivity: 'base',
    numeric: true,
  });
}

function sortByName(items, key = 'name') {
  return [...items].sort((a, b) => compareObjectNames(a?.[key], b?.[key]));
}

function cleanDefault(value) {
  const text = cleanName(value);
  const cleaned = text.replace(/^(?:DEFAULT\s+|=\s*)/i, '').trim();
  return cleaned || undefined;
}

async function readRows(connection, sql) {
  const runner = connection.tx || connection.db;
  return runner.queryAsync(sql, []);
}

async function readOptional(connection, sql) {
  try {
    return await readRows(connection, sql);
  } catch {
    return [];
  }
}

async function loadMetadata(id) {
  const connection = requireConnection(id);
  return enqueue(connection, async () => {
    const [
      domainRows,
      relationRows,
      columnRows,
      constraintRows,
      indexSegmentRows,
      indexRows,
      refRows,
      procedureRows,
      procedureParamRows,
      triggerRows,
      generatorRows,
      exceptionRows,
      functionRows,
      packageRows,
      roleRows,
      grantRows,
      checkConstraintRows,
      userRows,
      info,
    ] = await Promise.all([
      readOptional(
        connection,
        `SELECT TRIM(f.RDB$FIELD_NAME) AS NAME, f.RDB$FIELD_TYPE, f.RDB$FIELD_SUB_TYPE,
                f.RDB$FIELD_LENGTH, f.RDB$CHARACTER_LENGTH, f.RDB$FIELD_PRECISION,
                f.RDB$FIELD_SCALE, f.RDB$NULL_FLAG, f.RDB$DEFAULT_SOURCE,
                f.RDB$VALIDATION_SOURCE, f.RDB$DESCRIPTION, cs.RDB$CHARACTER_SET_NAME AS CHARSET
         FROM RDB$FIELDS f
         LEFT JOIN RDB$CHARACTER_SETS cs ON cs.RDB$CHARACTER_SET_ID = f.RDB$CHARACTER_SET_ID
         WHERE COALESCE(f.RDB$SYSTEM_FLAG, 0) = 0
           AND f.RDB$FIELD_NAME NOT STARTING WITH 'RDB$'`
      ),
      readOptional(
        connection,
        `SELECT TRIM(r.RDB$RELATION_NAME) AS NAME, r.RDB$DESCRIPTION,
                r.RDB$VIEW_SOURCE AS VIEW_SOURCE, r.RDB$VIEW_BLR AS VIEW_BLR
         FROM RDB$RELATIONS r
         WHERE COALESCE(r.RDB$SYSTEM_FLAG, 0) = 0`
      ),
      readOptional(
        connection,
        `SELECT TRIM(rf.RDB$RELATION_NAME) AS TABLE_NAME, TRIM(rf.RDB$FIELD_NAME) AS NAME,
                TRIM(rf.RDB$FIELD_SOURCE) AS FIELD_SOURCE, rf.RDB$NULL_FLAG,
                rf.RDB$DEFAULT_SOURCE, rf.RDB$DESCRIPTION,
                f.RDB$COMPUTED_SOURCE, f.RDB$FIELD_TYPE, f.RDB$FIELD_SUB_TYPE, f.RDB$FIELD_LENGTH,
                f.RDB$CHARACTER_LENGTH, f.RDB$FIELD_PRECISION, f.RDB$FIELD_SCALE,
                cs.RDB$CHARACTER_SET_NAME AS CHARSET
         FROM RDB$RELATION_FIELDS rf
         JOIN RDB$FIELDS f ON f.RDB$FIELD_NAME = rf.RDB$FIELD_SOURCE
         LEFT JOIN RDB$CHARACTER_SETS cs ON cs.RDB$CHARACTER_SET_ID = f.RDB$CHARACTER_SET_ID
         WHERE COALESCE(rf.RDB$SYSTEM_FLAG, 0) = 0
         ORDER BY rf.RDB$RELATION_NAME, rf.RDB$FIELD_POSITION`
      ),
      readOptional(
        connection,
        `SELECT TRIM(rc.RDB$CONSTRAINT_NAME) AS NAME, TRIM(rc.RDB$RELATION_NAME) AS TABLE_NAME,
                TRIM(rc.RDB$CONSTRAINT_TYPE) AS CONSTRAINT_TYPE, TRIM(rc.RDB$INDEX_NAME) AS INDEX_NAME
         FROM RDB$RELATION_CONSTRAINTS rc
         WHERE rc.RDB$RELATION_NAME NOT STARTING WITH 'RDB$'`
      ),
      readOptional(
        connection,
        `SELECT TRIM(s.RDB$INDEX_NAME) AS INDEX_NAME, TRIM(s.RDB$FIELD_NAME) AS FIELD_NAME,
                s.RDB$FIELD_POSITION AS FIELD_POSITION
         FROM RDB$INDEX_SEGMENTS s
         ORDER BY s.RDB$INDEX_NAME, s.RDB$FIELD_POSITION`
      ),
      readOptional(
        connection,
        `SELECT TRIM(i.RDB$INDEX_NAME) AS NAME, TRIM(i.RDB$RELATION_NAME) AS TABLE_NAME,
                i.RDB$UNIQUE_FLAG, i.RDB$INDEX_INACTIVE, i.RDB$STATISTICS,
                i.RDB$INDEX_TYPE, i.RDB$DESCRIPTION
         FROM RDB$INDICES i
         WHERE COALESCE(i.RDB$SYSTEM_FLAG, 0) = 0`
      ),
      readOptional(
        connection,
        `SELECT TRIM(rc.RDB$CONSTRAINT_NAME) AS NAME, TRIM(rc2.RDB$RELATION_NAME) AS REF_TABLE,
                TRIM(rc.RDB$UPDATE_RULE) AS UPDATE_RULE, TRIM(rc.RDB$DELETE_RULE) AS DELETE_RULE,
                TRIM(rc.RDB$CONST_NAME_UQ) AS REF_CONSTRAINT
         FROM RDB$REF_CONSTRAINTS rc
         JOIN RDB$RELATION_CONSTRAINTS rc2 ON rc2.RDB$CONSTRAINT_NAME = rc.RDB$CONST_NAME_UQ`
      ),
      readOptional(
        connection,
        `SELECT TRIM(p.RDB$PROCEDURE_NAME) AS NAME, p.RDB$PROCEDURE_SOURCE AS BODY,
                p.RDB$DESCRIPTION
         FROM RDB$PROCEDURES p
         WHERE COALESCE(p.RDB$SYSTEM_FLAG, 0) = 0`
      ),
      (async () => {
        try {
          return await readRows(
            connection,
            `SELECT TRIM(pp.RDB$PROCEDURE_NAME) AS PROCEDURE_NAME, TRIM(pp.RDB$PARAMETER_NAME) AS NAME,
                    pp.RDB$PARAMETER_TYPE AS PARAMETER_TYPE, pp.RDB$PARAMETER_NUMBER AS PARAMETER_POSITION,
                    pp.RDB$DEFAULT_SOURCE AS PARAM_DEFAULT_SOURCE,
                    f.RDB$DEFAULT_SOURCE AS FIELD_DEFAULT_SOURCE,
                    f.RDB$FIELD_TYPE, f.RDB$FIELD_SUB_TYPE, f.RDB$FIELD_LENGTH,
                    f.RDB$CHARACTER_LENGTH, f.RDB$FIELD_PRECISION, f.RDB$FIELD_SCALE
             FROM RDB$PROCEDURE_PARAMETERS pp
             JOIN RDB$FIELDS f ON f.RDB$FIELD_NAME = pp.RDB$FIELD_SOURCE
             WHERE COALESCE(pp.RDB$SYSTEM_FLAG, 0) = 0
             ORDER BY pp.RDB$PROCEDURE_NAME, pp.RDB$PARAMETER_TYPE, pp.RDB$PARAMETER_NUMBER`
          );
        } catch {
          return readOptional(
            connection,
            `SELECT TRIM(pp.RDB$PROCEDURE_NAME) AS PROCEDURE_NAME, TRIM(pp.RDB$PARAMETER_NAME) AS NAME,
                    pp.RDB$PARAMETER_TYPE AS PARAMETER_TYPE, pp.RDB$PARAMETER_NUMBER AS PARAMETER_POSITION,
                    f.RDB$DEFAULT_SOURCE AS FIELD_DEFAULT_SOURCE,
                    f.RDB$FIELD_TYPE, f.RDB$FIELD_SUB_TYPE, f.RDB$FIELD_LENGTH,
                    f.RDB$CHARACTER_LENGTH, f.RDB$FIELD_PRECISION, f.RDB$FIELD_SCALE
             FROM RDB$PROCEDURE_PARAMETERS pp
             JOIN RDB$FIELDS f ON f.RDB$FIELD_NAME = pp.RDB$FIELD_SOURCE
             WHERE COALESCE(pp.RDB$SYSTEM_FLAG, 0) = 0
             ORDER BY pp.RDB$PROCEDURE_NAME, pp.RDB$PARAMETER_TYPE, pp.RDB$PARAMETER_NUMBER`
          );
        }
      })(),
      readOptional(
        connection,
        `SELECT TRIM(t.RDB$TRIGGER_NAME) AS NAME, TRIM(t.RDB$RELATION_NAME) AS TABLE_NAME,
                t.RDB$TRIGGER_TYPE AS TRIGGER_TYPE, t.RDB$TRIGGER_INACTIVE AS INACTIVE,
                t.RDB$TRIGGER_SEQUENCE AS POSITION, t.RDB$TRIGGER_SOURCE AS BODY, t.RDB$DESCRIPTION
         FROM RDB$TRIGGERS t
         WHERE COALESCE(t.RDB$SYSTEM_FLAG, 0) = 0`
      ),
      readOptional(
        connection,
        `SELECT TRIM(g.RDB$GENERATOR_NAME) AS NAME, g.RDB$DESCRIPTION
         FROM RDB$GENERATORS g
         WHERE COALESCE(g.RDB$SYSTEM_FLAG, 0) = 0`
      ),
      readOptional(
        connection,
        `SELECT TRIM(e.RDB$EXCEPTION_NAME) AS NAME, e.RDB$MESSAGE AS MESSAGE, e.RDB$DESCRIPTION
         FROM RDB$EXCEPTIONS e`
      ),
      readOptional(
        connection,
        `SELECT TRIM(f.RDB$FUNCTION_NAME) AS NAME, f.RDB$DESCRIPTION,
                f.RDB$FUNCTION_SOURCE AS BODY
         FROM RDB$FUNCTIONS f
         WHERE COALESCE(f.RDB$SYSTEM_FLAG, 0) = 0`
      ),
      readOptional(
        connection,
        `SELECT TRIM(p.RDB$PACKAGE_NAME) AS NAME, p.RDB$DESCRIPTION,
                p.RDB$PACKAGE_HEADER_SOURCE AS HEADER_SOURCE,
                p.RDB$PACKAGE_BODY_SOURCE AS BODY_SOURCE
         FROM RDB$PACKAGES p
         WHERE COALESCE(p.RDB$SYSTEM_FLAG, 0) = 0`
      ),
      readOptional(
        connection,
        `SELECT TRIM(r.RDB$ROLE_NAME) AS NAME, TRIM(r.RDB$OWNER_NAME) AS OWNER
         FROM RDB$ROLES r`
      ),
      readOptional(
        connection,
        `SELECT TRIM(p.RDB$USER) AS GRANTEE, TRIM(p.RDB$RELATION_NAME) AS OBJECT_NAME,
                TRIM(p.RDB$PRIVILEGE) AS PRIVILEGE, p.RDB$GRANT_OPTION,
                p.RDB$OBJECT_TYPE
         FROM RDB$USER_PRIVILEGES p`
      ),
      readOptional(
        connection,
        `SELECT TRIM(cc.RDB$CONSTRAINT_NAME) AS NAME, t.RDB$TRIGGER_SOURCE AS CHECK_SOURCE
         FROM RDB$CHECK_CONSTRAINTS cc
         JOIN RDB$TRIGGERS t ON t.RDB$TRIGGER_NAME = cc.RDB$TRIGGER_NAME
         WHERE t.RDB$TRIGGER_TYPE = 1`
      ),
      readOptional(
        connection,
        `SELECT TRIM(u.SEC$USER_NAME) AS USERNAME,
                TRIM(COALESCE(u.SEC$FIRST_NAME, '')) AS FIRST_NAME,
                TRIM(COALESCE(u.SEC$LAST_NAME, '')) AS LAST_NAME,
                u.SEC$ADMIN AS IS_ADMIN,
                u.SEC$ACTIVE AS IS_ACTIVE
         FROM SEC$USERS u`
      ),
      readConnectionInfo(connection.db),
    ]);

    const indexColumns = new Map();
    for (const row of indexSegmentRows) {
      const key = cleanName(row.INDEX_NAME);
      if (!indexColumns.has(key)) indexColumns.set(key, []);
      indexColumns.get(key).push(cleanName(row.FIELD_NAME));
    }

    const tableColumns = new Map();
    for (const row of columnRows) {
      const tableName = cleanName(row.TABLE_NAME);
      if (!tableColumns.has(tableName)) tableColumns.set(tableName, []);
      const source = cleanName(row.FIELD_SOURCE);
      const isDomain = source && !source.startsWith('RDB$');
      tableColumns.get(tableName).push({
        name: cleanName(row.NAME),
        domain: isDomain ? source : undefined,
        dataType: typeNameFromField(row),
        notNull: Number(row.RDB$NULL_FLAG) === 1,
        defaultValue: row.RDB$DEFAULT_SOURCE ? cleanDefault(row.RDB$DEFAULT_SOURCE) : undefined,
        computedBy: row.RDB$COMPUTED_SOURCE ? cleanName(row.RDB$COMPUTED_SOURCE) : undefined,
        description: row.RDB$DESCRIPTION ? cleanName(row.RDB$DESCRIPTION) : undefined,
      });
    }

    const refsByConstraint = new Map();
    for (const row of refRows) {
      refsByConstraint.set(cleanName(row.NAME), row);
    }

    const checkByConstraint = new Map();
    for (const row of checkConstraintRows) {
      const cName = cleanName(row.NAME);
      const src = cleanName(row.CHECK_SOURCE).replace(/^CHECK\s*\(([\s\S]*)\)$/i, '$1').trim();
      if (cName && src) checkByConstraint.set(cName, src);
    }

    const constraintIndexByName = new Map();
    for (const row of constraintRows) {
      constraintIndexByName.set(cleanName(row.NAME), cleanName(row.INDEX_NAME));
    }

    const constraintsByTable = new Map();
    for (const row of constraintRows) {
      const tableName = cleanName(row.TABLE_NAME);
      if (!constraintsByTable.has(tableName)) constraintsByTable.set(tableName, []);
      const type = cleanName(row.CONSTRAINT_TYPE);
      if (!['PRIMARY KEY', 'FOREIGN KEY', 'UNIQUE', 'CHECK'].includes(type)) continue;
      const name = cleanName(row.NAME);
      const constraint = {
        name,
        type,
        columns: indexColumns.get(cleanName(row.INDEX_NAME)) || [],
      };
      if (type === 'CHECK' && checkByConstraint.has(name)) {
        constraint.checkExpression = checkByConstraint.get(name);
      }
      const ref = refsByConstraint.get(name);
      if (ref) {
        constraint.refTable = cleanName(ref.REF_TABLE);
        const refIndex = constraintIndexByName.get(cleanName(ref.REF_CONSTRAINT));
        const refCols = indexColumns.get(refIndex) || [];
        if (refCols.length > 0) constraint.refColumns = refCols;
        constraint.onUpdate = cleanName(ref.UPDATE_RULE) || 'NO ACTION';
        constraint.onDelete = cleanName(ref.DELETE_RULE) || 'NO ACTION';
      }
      constraintsByTable.get(tableName).push(constraint);
    }

    const constraintNames = new Set(constraintRows.map((row) => cleanName(row.INDEX_NAME)).filter(Boolean));
    const indicesByTable = new Map();
    for (const row of indexRows) {
      const name = cleanName(row.NAME);
      if (constraintNames.has(name)) continue;
      const tableName = cleanName(row.TABLE_NAME);
      if (!indicesByTable.has(tableName)) indicesByTable.set(tableName, []);
      indicesByTable.get(tableName).push({
        name,
        tableName,
        columns: indexColumns.get(name) || [],
        unique: Number(row.RDB$UNIQUE_FLAG) === 1,
        descending: Number(row.RDB$INDEX_TYPE) === 1,
        active: Number(row.RDB$INDEX_INACTIVE) !== 1,
        selectivity: Number(row.RDB$STATISTICS) || 0,
      });
    }

    const tables = [];
    const views = [];
    for (const row of relationRows) {
      const name = cleanName(row.NAME);
      if (!name) continue;
      if (row.VIEW_BLR) {
        views.push({
          name,
          sql: row.VIEW_SOURCE ? cleanName(row.VIEW_SOURCE) : '',
          columns: (tableColumns.get(name) || []).map((column) => column.name),
          description: row.RDB$DESCRIPTION ? cleanName(row.RDB$DESCRIPTION) : undefined,
        });
        continue;
      }
      const constraints = constraintsByTable.get(name) || [];
      const primaryKey = constraints.find((constraint) => constraint.type === 'PRIMARY KEY');
      const columns = (tableColumns.get(name) || []).map((column) => ({
        ...column,
        primaryKey: Boolean(primaryKey && primaryKey.columns.includes(column.name)),
      }));
      tables.push({
        name,
        description: row.RDB$DESCRIPTION ? cleanName(row.RDB$DESCRIPTION) : undefined,
        columns,
        constraints,
        indices: sortByName(indicesByTable.get(name) || []),
        rows: [],
      });
    }

    const paramMap = new Map();
    for (const row of procedureParamRows) {
      const procName = cleanName(row.PROCEDURE_NAME);
      if (!paramMap.has(procName)) paramMap.set(procName, []);
      const rawDefault = row.PARAM_DEFAULT_SOURCE || row.FIELD_DEFAULT_SOURCE;
      const cleanedDefault = rawDefault ? cleanDefault(rawDefault) : '';
      paramMap.get(procName).push({
        name: cleanName(row.NAME),
        dataType: typeNameFromField(row),
        direction: Number(row.PARAMETER_TYPE) === 1 ? 'OUT' : 'IN',
        defaultValue: cleanedDefault || undefined,
      });
    }

    const triggerTypeMap = {
      1: { timing: 'BEFORE', events: ['INSERT'] },
      2: { timing: 'BEFORE', events: ['UPDATE'] },
      3: { timing: 'BEFORE', events: ['DELETE'] },
      4: { timing: 'AFTER', events: ['INSERT'] },
      5: { timing: 'AFTER', events: ['UPDATE'] },
      6: { timing: 'AFTER', events: ['DELETE'] },
      7: { timing: 'BEFORE', events: ['INSERT', 'UPDATE'] },
      8: { timing: 'BEFORE', events: ['INSERT', 'DELETE'] },
      9: { timing: 'BEFORE', events: ['UPDATE', 'DELETE'] },
      10: { timing: 'BEFORE', events: ['INSERT', 'UPDATE', 'DELETE'] },
      11: { timing: 'AFTER', events: ['INSERT', 'UPDATE'] },
      12: { timing: 'AFTER', events: ['INSERT', 'DELETE'] },
      13: { timing: 'AFTER', events: ['UPDATE', 'DELETE'] },
      14: { timing: 'AFTER', events: ['INSERT', 'UPDATE', 'DELETE'] },
      8192: { timing: 'ON', events: ['CONNECT'] },
      8193: { timing: 'ON', events: ['DISCONNECT'] },
      8194: { timing: 'ON', events: ['TRANSACTION START'] },
      8195: { timing: 'ON', events: ['TRANSACTION COMMIT'] },
      8196: { timing: 'ON', events: ['TRANSACTION ROLLBACK'] },
    };

    const grants = grantRows.map((row, index) => {
      const objectTypeMap = { 0: 'TABLE', 5: 'PROCEDURE', 7: 'GENERATOR', 9: 'FUNCTION', 13: 'PACKAGE' };
      return {
        id: `grant-${index + 1}`,
        objectType: objectTypeMap[Number(row.RDB$OBJECT_TYPE)] || 'TABLE',
        objectName: cleanName(row.OBJECT_NAME),
        grantee: cleanName(row.GRANTEE),
        privileges: [cleanName(row.PRIVILEGE)].filter(Boolean),
        withGrantOption: Number(row.RDB$GRANT_OPTION) === 1,
      };
    });

    const users = sortByName(
      userRows
        .map((row) => ({
          username: cleanName(row.USERNAME),
          firstName: cleanName(row.FIRST_NAME) || undefined,
          lastName: cleanName(row.LAST_NAME) || undefined,
          admin: Boolean(row.IS_ADMIN),
          active: row.IS_ACTIVE === undefined || row.IS_ACTIVE === null ? true : Boolean(row.IS_ACTIVE),
        }))
        .filter((u) => u.username),
      'username'
    );

    return {
      ok: true,
      metadata: {
        serverVersion: info.serverVersion,
        odsVersion: info.odsVersion,
        pageSize: info.pageSize,
        databaseName: info.databaseName,
        dialect: info.dialect,
        sweepInterval: info.sweepInterval,
        pageBuffers: info.pageBuffers,
        oldestTransaction: info.oldestTransaction,
        oldestActive: info.oldestActive,
        oldestSnapshot: info.oldestSnapshot,
        nextTransaction: info.nextTransaction,
        forcedWrites: info.forcedWrites,
        readOnly: info.readOnly,
        backupState: info.backupState,
        pages: info.pages,
        currentConnectionId: info.currentConnectionId,
        domains: sortByName(
          domainRows.map((row) => ({
            name: cleanName(row.NAME),
            dataType: typeNameFromField(row),
            notNull: Number(row.RDB$NULL_FLAG) === 1,
            defaultValue: row.RDB$DEFAULT_SOURCE ? cleanDefault(row.RDB$DEFAULT_SOURCE) : undefined,
            checkConstraint: row.RDB$VALIDATION_SOURCE
              ? cleanName(row.RDB$VALIDATION_SOURCE).replace(/^CHECK\s*\(([\s\S]*)\)$/i, '$1').trim()
              : undefined,
            charset: row.CHARSET ? cleanName(row.CHARSET) : undefined,
            description: row.RDB$DESCRIPTION ? cleanName(row.RDB$DESCRIPTION) : undefined,
          }))
        ),
        tables: sortByName(tables),
        views: sortByName(views),
        procedures: sortByName(
          procedureRows.map((row) => ({
            name: cleanName(row.NAME),
            params: paramMap.get(cleanName(row.NAME)) || [],
            body: row.BODY ? cleanName(row.BODY) : '',
            description: row.RDB$DESCRIPTION ? cleanName(row.RDB$DESCRIPTION) : undefined,
          }))
        ),
        triggers: sortByName(
          triggerRows.map((row) => {
            const typeInfo = triggerTypeMap[Number(row.TRIGGER_TYPE)] || {
              timing: 'BEFORE',
              events: ['INSERT'],
            };
            return {
              name: cleanName(row.NAME),
              tableName: cleanName(row.TABLE_NAME) || undefined,
              active: Number(row.INACTIVE) !== 1,
              timing: typeInfo.timing,
              events: typeInfo.events,
              position: Number(row.POSITION) || 0,
              body: row.BODY ? cleanName(row.BODY) : '',
              description: row.RDB$DESCRIPTION ? cleanName(row.RDB$DESCRIPTION) : undefined,
            };
          })
        ),
        generators: sortByName(
          generatorRows.map((row) => ({
            name: cleanName(row.NAME),
            value: 0,
            increment: 1,
            description: row.RDB$DESCRIPTION ? cleanName(row.RDB$DESCRIPTION) : undefined,
          }))
        ),
        exceptions: sortByName(
          exceptionRows.map((row) => ({
            name: cleanName(row.NAME),
            message: row.MESSAGE ? cleanName(row.MESSAGE) : '',
            description: row.RDB$DESCRIPTION ? cleanName(row.RDB$DESCRIPTION) : undefined,
          }))
        ),
        functions: sortByName(
          functionRows.map((row) => ({
            name: cleanName(row.NAME),
            kind: 'PSQL',
            params: [],
            returnType: '',
            body: row.BODY ? cleanName(row.BODY) : '',
            description: row.RDB$DESCRIPTION ? cleanName(row.RDB$DESCRIPTION) : undefined,
          }))
        ),
        packages: sortByName(
          packageRows.map((row) => ({
            name: cleanName(row.NAME),
            header: row.HEADER_SOURCE ? cleanName(row.HEADER_SOURCE) : '',
            body: row.BODY_SOURCE ? cleanName(row.BODY_SOURCE) : '',
            description: row.RDB$DESCRIPTION ? cleanName(row.RDB$DESCRIPTION) : undefined,
          }))
        ),
        roles: sortByName(
          roleRows.map((row) => ({
            name: cleanName(row.NAME),
            owner: cleanName(row.OWNER),
          }))
        ),
        users,
        grants,
      },
    };
  });
}

async function loadMetadataCategory(id, category) {
  const cat = String(category || '').toUpperCase().trim();
  const full = await loadMetadata(id);
  if (!full.ok || !full.metadata) return full;
  const map = {
    TABLE: { tables: full.metadata.tables },
    VIEW: { views: full.metadata.views },
    PROCEDURE: { procedures: full.metadata.procedures },
    TRIGGER: { triggers: full.metadata.triggers },
    GENERATOR: { generators: full.metadata.generators },
    DOMAIN: { domains: full.metadata.domains },
    EXCEPTION: { exceptions: full.metadata.exceptions },
    FUNCTION: { functions: full.metadata.functions },
    PACKAGE: { packages: full.metadata.packages },
    ROLE: { roles: full.metadata.roles, users: full.metadata.users, grants: full.metadata.grants },
  };
  return {
    ok: true,
    category: cat,
    data: map[cat] || full.metadata,
  };
}

const DEP_TYPE_NAMES = {
  0: 'TABLE',
  1: 'VIEW',
  2: 'TRIGGER',
  3: 'COMPUTED_FIELD',
  4: 'VALIDATION',
  5: 'PROCEDURE',
  6: 'EXPRESSION_INDEX',
  7: 'EXCEPTION',
  8: 'USER',
  9: 'DOMAIN',
  10: 'INDEX',
  14: 'GENERATOR',
  15: 'FUNCTION',
  18: 'PACKAGE',
  19: 'PACKAGE_BODY',
};

async function loadDependencies(id, objectName) {
  const connection = requireConnection(id);
  const name = cleanName(objectName);
  if (!name) return { ok: true, dependsOn: [], usedBy: [] };
  const escaped = sqlLiteral(name);
  return enqueue(connection, async () => {
    const [depRows, usedRows] = await Promise.all([
      readOptional(
        connection,
        `SELECT DISTINCT TRIM(d.RDB$DEPENDED_ON_NAME) AS OBJ_NAME,
                d.RDB$DEPENDED_ON_TYPE AS OBJ_TYPE,
                TRIM(COALESCE(d.RDB$FIELD_NAME, '')) AS FIELD_NAME
         FROM RDB$DEPENDENCIES d
         WHERE TRIM(d.RDB$DEPENDENT_NAME) = ${escaped}
         ORDER BY OBJ_TYPE, OBJ_NAME`
      ),
      readOptional(
        connection,
        `SELECT DISTINCT TRIM(d.RDB$DEPENDENT_NAME) AS OBJ_NAME,
                d.RDB$DEPENDENT_TYPE AS OBJ_TYPE,
                TRIM(COALESCE(d.RDB$FIELD_NAME, '')) AS FIELD_NAME
         FROM RDB$DEPENDENCIES d
         WHERE TRIM(d.RDB$DEPENDED_ON_NAME) = ${escaped}
         ORDER BY OBJ_TYPE, OBJ_NAME`
      ),
    ]);
    return {
      ok: true,
      dependsOn: depRows
        .map((r) => ({
          objectName: cleanName(r.OBJ_NAME),
          objectType: DEP_TYPE_NAMES[Number(r.OBJ_TYPE)] || `TYPE_${r.OBJ_TYPE}`,
          fieldName: cleanName(r.FIELD_NAME) || undefined,
        }))
        .filter((d) => d.objectName),
      usedBy: usedRows
        .map((r) => ({
          objectName: cleanName(r.OBJ_NAME),
          objectType: DEP_TYPE_NAMES[Number(r.OBJ_TYPE)] || `TYPE_${r.OBJ_TYPE}`,
          fieldName: cleanName(r.FIELD_NAME) || undefined,
        }))
        .filter((d) => d.objectName),
    };
  });
}

async function refreshDatabaseStats(id) {
  const connection = requireConnection(id);
  return enqueue(connection, async () => {
    const info = await readConnectionInfo(connection.db);
    return { ok: true, info };
  });
}

function detectMimeFromBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return 'application/octet-stream';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return 'image/gif';
  if (buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46) return 'application/pdf';
  if (buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) return 'application/zip';
  return 'application/octet-stream';
}

function normalizeBlobPayload(rawVal) {
  if (rawVal === null || rawVal === undefined) {
    return { ok: true, isNull: true, isBinary: false, byteLength: 0 };
  }
  if (Buffer.isBuffer(rawVal)) {
    const capped = rawVal.length > 2 * 1024 * 1024 ? rawVal.subarray(0, 2 * 1024 * 1024) : rawVal;
    const mimeType = detectMimeFromBuffer(capped);
    const hasNullByte = capped.includes(0);
    return {
      ok: true,
      isNull: false,
      isBinary: hasNullByte || mimeType !== 'application/octet-stream',
      mimeType,
      byteLength: rawVal.length,
      base64: capped.toString('base64'),
      text: !hasNullByte ? capped.toString('utf8').slice(0, 65536) : undefined,
    };
  }
  const text = String(rawVal);
  const buf = Buffer.from(text, 'utf8');
  return {
    ok: true,
    isNull: false,
    isBinary: false,
    mimeType: 'text/plain; charset=utf-8',
    byteLength: buf.length,
    base64: buf.toString('base64'),
    text: text.slice(0, 65536),
  };
}

async function readBlobCell({ id, tableName, columnName, whereSql }) {
  const connection = requireConnection(id);
  const tbl = cleanName(tableName);
  const col = cleanName(columnName);
  const where = String(whereSql || '').trim();
  if (!tbl || !col || !where) {
    throw new FirebirdEngineError('Tabela, coluna e cláusula WHERE são obrigatórias para inspecionar BLOB.');
  }
  if (/;|--|\*\/|\/\*/.test(where)) {
    throw new FirebirdEngineError('Cláusula WHERE inválida para leitura de BLOB.');
  }
  return enqueue(connection, async () => {
    const sql = `SELECT FIRST 1 ${quoteIdentifier(col)} AS BLOB_VAL FROM ${quoteIdentifier(tbl)} WHERE ${where}`;
    const runner = connection.tx || connection.db;
    const rows = await runner.queryAsync(sql, []);
    if (!rows || rows.length === 0) {
      return { ok: true, isNull: true, isBinary: false, byteLength: 0 };
    }
    const val = rows[0].BLOB_VAL;
    if (typeof val === 'function') {
      const buf = await new Promise((resolve, reject) => {
        val((err, _name, eventEmitter) => {
          if (err) return reject(err);
          const chunks = [];
          let total = 0;
          eventEmitter.on('data', (chunk) => {
            const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            if (total < 2 * 1024 * 1024) {
              chunks.push(b);
              total += b.length;
            }
          });
          eventEmitter.on('end', () => resolve(Buffer.concat(chunks)));
          eventEmitter.on('error', reject);
        });
      });
      return normalizeBlobPayload(buf);
    }
    return normalizeBlobPayload(val);
  });
}

async function setTransactionOptions({ id, isolation, waitMode }) {
  const connection = requireConnection(id);
  return enqueue(connection, async () => {
    if (isolation) connection.txIsolation = String(isolation);
    if (waitMode) connection.txWaitMode = String(waitMode);
    return {
      ok: true,
      isolation: connection.txIsolation,
      waitMode: connection.txWaitMode,
    };
  });
}

async function disconnectAll() {
  const ids = Array.from(connections.keys());
  await Promise.allSettled(ids.map((id) => disconnect(id)));
  return { ok: true };
}

class FirebirdEngine {
  connect(id, profile, credentials) {
    return connect({ id, profile, credentials });
  }
  disconnect(id) {
    return disconnect(id);
  }
  disconnectAll() {
    return disconnectAll();
  }
  executeQuery(id, sql, autoCommit = false, options = {}) {
    return query({ id, sql, autoCommit, ...(options || {}) });
  }
  executeScript(id, sql, stopOnError = true, autoCommit = false, options = {}) {
    return executeScript({ id, sql, stopOnError, autoCommit, ...(options || {}) });
  }
  loadMetadata(id) {
    return loadMetadata(id);
  }
  loadMetadataCategory(id, category) {
    return loadMetadataCategory(id, category);
  }
  loadDependencies(id, objectName) {
    return loadDependencies(id, objectName);
  }
  refreshDatabaseStats(id) {
    return refreshDatabaseStats(id);
  }
  readBlobCell(payload) {
    return readBlobCell(payload);
  }
  setTransactionOptions(payload) {
    return setTransactionOptions(payload);
  }
  commit(id, retaining = false) {
    return module.exports.commit({ id, retaining });
  }
  rollback(id, retaining = false) {
    return module.exports.rollback({ id, retaining });
  }
}

module.exports = {
  FirebirdEngine,
  connect,
  disconnect,
  disconnectAll,
  query,
  cancelQuery,
  executeScript,
  loadMetadata,
  loadMetadataCategory,
  loadDependencies,
  refreshDatabaseStats,
  readBlobCell,
  setTransactionOptions,
  commit: async ({ id, retaining }) => {
    const connection = requireConnection(id);
    return enqueue(connection, async () => {
      await commitConnection(connection, Boolean(retaining));
      return { ok: true };
    });
  },
  rollback: async ({ id, retaining }) => {
    const connection = requireConnection(id);
    return enqueue(connection, async () => {
      await rollbackConnection(connection, Boolean(retaining));
      return { ok: true };
    });
  },
  // Exported for tests.
  splitFirebirdScript,
  typeNameFromField,
  cleanDefault,
  sqlLiteral,
  quoteIdentifier,
  makeError,
  normalizeValue,
  normalizeRows,
  describeColumns,
  buildQueryResult,
  createFirebirdTypeCast,
  formatDateForFirebirdType,
  applyDefaultSelectLimit,
  stripTrailingSemicolon,
  compareObjectNames,
  sortByName,
  buildOptions,
  parseBackupState,
  resolveTransactionIsolation,
  normalizeBlobPayload,
  parseDatabaseInfoBuffer,
  diffDatabasePerfSnapshots,
  parseExplainPlanBuffer,
  parseFirebirdPlan,
};
