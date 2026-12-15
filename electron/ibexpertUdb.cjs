'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { parseHostPort, parseDatabaseTarget, mapCharset } = require('./ibexpertConfig.cjs');

/**
 * Leitura do IBExpert User Database (ibexpert.udb / config.fdb).
 *
 * O IBExpert moderno guarda os bancos cadastrados em um banco Firebird/InterBase.
 * A tabela DATABASES possui os registros (REC_TYPE = 0) e cada linha traz um
 * texto INI em PROPS (ex.: DBNames=..., ServerName=..., Alias=..., User=...).
 *
 * A configuração do User Database fica no registro
 * HKCU\Software\HK Software\IBExpert\CurrentData (UDBConnectString,
 * UDBUserName, UDBPassword, UDBClientLib) ou em IBExpert.ini [UserDB].
 */

const REGISTRY_CURRENT_DATA = 'HKCU\\Software\\HK Software\\IBExpert\\CurrentData';
const REGISTRY_KEYS = [
  'HKCU\\Software\\HK Software\\IBExpert\\CurrentData',
  'HKCU\\Software\\HK Software\\IBExpert',
  'HKCU\\Software\\HK-Software\\IBExpert\\CurrentData',
  'HKCU\\Software\\HK-Software\\IBExpert',
];
const LOCAL_SERVER_PORTS = [3050, 3055, 3053, 3054, 3052, 3051];
const ATTACH_TIMEOUT_MS = 3500;
const UDB_QUERY = 'SELECT ID, PARENT_ID, REC_TYPE, DB_ORDER, PROPS FROM DATABASES';

function expandEnvVars(value, extra = {}) {
  return String(value || '').replace(/%([^%]+)%/g, (match, name) => {
    const key = String(name || '').toUpperCase();
    if (Object.prototype.hasOwnProperty.call(extra, key)) return extra[key];
    if (Object.prototype.hasOwnProperty.call(extra, key.toLowerCase())) return extra[key.toLowerCase()];
    for (const envKey of Object.keys(process.env)) {
      if (envKey.toUpperCase() === key) return process.env[envKey];
    }
    return match;
  });
}

function stripOuterQuotes(value) {
  const text = String(value || '').trim();
  if (
    text.length >= 2 &&
    ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'")))
  ) {
    return text.slice(1, -1).trim();
  }
  return text;
}

function parseRegQueryOutput(text) {
  const values = {};
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const match = rawLine.match(/^\s{4}(\S.*?)\s{4}(REG_[A-Z_]+)\s{4}(.*)$/);
    if (!match) continue;
    values[match[1].trim()] = match[3].trim();
  }
  return values;
}

function readRegistryValues(execFileSyncImpl, key) {
  try {
    const output = (execFileSyncImpl || execFileSync)(
      'reg.exe',
      ['query', key],
      { encoding: 'latin1', windowsHide: true, timeout: 3000 }
    );
    return parseRegQueryOutput(output);
  } catch {
    return null;
  }
}

function readIbexpertRegistryValues(execFileSyncImpl) {
  if (process.platform !== 'win32' && !execFileSyncImpl) return null;
  for (const key of REGISTRY_KEYS) {
    const values = readRegistryValues(execFileSyncImpl, key);
    if (values && Object.keys(values).length > 0) return values;
  }
  return null;
}

function parseIbexpertIni(text) {
  const values = {};
  let section = '';
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith(';') || line.startsWith('#')) continue;
    const sectionMatch = line.match(/^\[(.+)\]$/);
    if (sectionMatch) {
      section = sectionMatch[1].trim().toLowerCase();
      continue;
    }
    if (section !== 'userdb') continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    values[key] = stripOuterQuotes(line.slice(eq + 1));
  }
  return values;
}

function findIniValue(iniValues, names) {
  const wanted = names.map((n) => n.toLowerCase());
  for (const [key, value] of Object.entries(iniValues || {})) {
    if (wanted.includes(key.toLowerCase()) && String(value || '').trim()) return value;
  }
  return '';
}

function readIbexpertIniCandidates(appDataPath, env) {
  const candidates = [];
  if (appDataPath) candidates.push(path.join(appDataPath, 'HK-Software', 'IBExpert', 'IBExpert.ini'));
  if (env && env.USERPROFILE) candidates.push(path.join(env.USERPROFILE, 'IBExpert.ini'));
  if (env && env.APPDATA) candidates.push(path.join(env.APPDATA, 'HK-Software', 'IBExpert', 'IBExpert.ini'));
  for (const base of [env && env['ProgramFiles(x86)'], env && env.ProgramFiles]) {
    if (base) candidates.push(path.join(base, 'HK-Software', 'IBExpert', 'IBExpert.ini'));
  }
  const unique = Array.from(new Set(candidates.filter(Boolean)));
  let merged = {};
  for (const candidate of unique) {
    try {
      if (!fs.existsSync(candidate)) continue;
      const parsed = parseIbexpertIni(fs.readFileSync(candidate, 'utf-8'));
      if (Object.keys(parsed).length > 0) {
        merged = { ...merged, ...parsed };
        if (findIniValue(parsed, ['UDBConnectString'])) break;
      }
    } catch {
      // ignore unreadable ini
    }
  }
  return merged;
}

function discoverIbexpertUdbSettings({
  appDataPath,
  env = process.env,
  registryReader,
  iniValues,
} = {}) {
  const registryValues = registryReader ? registryReader() : readIbexpertRegistryValues();
  const ini = iniValues !== undefined ? iniValues : readIbexpertIniCandidates(appDataPath, env);
  const iniConnect = findIniValue(ini, ['UDBConnectString']);
  const regConnect =
    (registryValues && (registryValues.UDBConnectString || registryValues.udbconnectstring)) || '';
  const connectString = String(iniConnect || regConnect || '').trim();

  if (connectString) {
    const source = iniConnect ? ini : registryValues || {};
    const userName = findIniValue(source, ['UDBUserName', 'UserName']) || 'SYSDBA';
    const password = findIniValue(source, ['UDBPassword', 'Password']) || 'masterkey';
    const clientLib = findIniValue(source, ['UDBClientLib', 'ClientLib']) || '';
    return {
      found: true,
      configured: true,
      source: iniConnect ? 'ini' : 'registry',
      connectString,
      userName,
      password,
      clientLib,
    };
  }

  const defaultUdb = appDataPath
    ? path.join(appDataPath, 'HK-Software', 'IBExpert', 'ibexpert.udb')
    : '';
  if (defaultUdb && fs.existsSync(defaultUdb)) {
    return {
      found: true,
      configured: false,
      source: 'default',
      connectString: defaultUdb,
      userName: 'SYSDBA',
      password: 'masterkey',
      clientLib: '',
    };
  }
  return { found: false, configured: false, connectString: '' };
}

function parseUdbTarget(rawConnectString, settings = {}) {
  const raw = stripOuterQuotes(String(rawConnectString || '').trim());
  if (!raw) return { host: 'localhost', port: 3050, explicitPort: false, database: '', isLocalPath: false };

  // Caminho local Windows/Unix ou UNC
  const looksLocalPath =
    /^[A-Za-z]:[\\/]/.test(raw) ||
    raw.startsWith('\\\\') ||
    raw.startsWith('/') ||
    raw.startsWith('./') ||
    raw.startsWith('.\\') ||
    (!raw.includes(':') && /\.(fdb|gdb|udb)$/i.test(raw));
  if (looksLocalPath) {
    return { host: 'localhost', port: 3050, explicitPort: false, database: raw, isLocalPath: true };
  }

  // Formato "host:caminho" / "host/porta:caminho"
  const colonIndex = raw.indexOf(':');
  if (colonIndex > 0) {
    const prefix = raw.slice(0, colonIndex);
    const rest = raw.slice(colonIndex + 1);
    if (!/^[A-Za-z]$/.test(prefix) && rest) {
      const hasExplicitPort = prefix.includes('/');
      const hostInfo = parseHostPort(prefix, 3050);
      return {
        host: hostInfo.server || 'localhost',
        port: hostInfo.port || 3050,
        explicitPort: hasExplicitPort,
        database: rest.trim(),
        isLocalPath: false,
      };
    }
  }

  return {
    host: 'localhost',
    port: 3050,
    explicitPort: false,
    database: raw,
    isLocalPath: false,
  };
}

function resolveLocalDatabasePath(rawPath, settings, appDataPath, env) {
  const extra = {};
  if (env && env.IBE_APPDIR) extra.IBE_APPDIR = env.IBE_APPDIR;
  const expanded = expandEnvVars(stripOuterQuotes(rawPath), extra);
  if (!expanded) return '';
  if (path.isAbsolute(expanded) || expanded.startsWith('\\\\')) {
    return fs.existsSync(expanded) ? expanded : '';
  }
  const bases = [];
  if (appDataPath) bases.push(path.join(appDataPath, 'HK-Software', 'IBExpert'));
  if (env && env.USERPROFILE) bases.push(env.USERPROFILE);
  if (settings && settings.clientLib) {
    const clientDir = path.dirname(expandEnvVars(settings.clientLib, extra));
    if (clientDir) {
      bases.push(clientDir);
      bases.push(path.dirname(clientDir));
    }
  }
  for (const base of bases) {
    const candidate = path.resolve(base, expanded);
    if (fs.existsSync(candidate)) return candidate;
  }
  return '';
}

function buildUdbConnectionCandidates(settings, { appDataPath, env = process.env } = {}) {
  const expandedConnect = expandEnvVars(stripOuterQuotes(settings.connectString || ''), {});
  const target = parseUdbTarget(expandedConnect, settings);
  let database = target.database;
  let isLocalPath = target.isLocalPath;

  if (target.isLocalPath) {
    const resolved = resolveLocalDatabasePath(database, settings, appDataPath, env);
    if (resolved) database = resolved;
    else isLocalPath = true; // conexão será tentada mesmo assim (servidor pode ter outro mapeamento)
  }

  const isLocalHost = /^(localhost|127\.0\.0\.1|::1)$/i.test(target.host || '');

  const ports = [];
  if (target.explicitPort) ports.push(target.port);
  if (isLocalHost && !target.explicitPort) {
    for (const port of [target.port, ...LOCAL_SERVER_PORTS]) {
      if (!ports.includes(port)) ports.push(port);
    }
  } else if (!target.explicitPort) {
    ports.push(target.port);
  }
  const selectedPorts = ports.filter((p) => Number.isInteger(p) && p > 0 && p <= 65535);

  const candidates = [];
  for (const port of selectedPorts) {
    candidates.push({
      host: target.host || 'localhost',
      port: Number(port) || 3050,
      database,
      isLocalPath,
      rawTarget: target,
    });
  }
  return candidates;
}

function normalizePropKey(key) {
  return String(key || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function parseUdbPropsText(text) {
  const props = {};
  for (const rawLine of String(text == null ? '' : text).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith(';') || line.startsWith('#') || line.startsWith('[')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = normalizePropKey(line.slice(0, eq));
    if (!key) continue;
    props[key] = stripOuterQuotes(line.slice(eq + 1));
  }
  return props;
}

function pickProp(props, candidates) {
  for (const candidate of candidates) {
    const key = normalizePropKey(candidate);
    if (typeof props[key] === 'string' && props[key].trim() !== '') return props[key].trim();
  }
  return '';
}

function firstDatabaseName(value) {
  const text = stripOuterQuotes(String(value || '').trim());
  if (!text) return '';
  const semicolonIndex = text.indexOf(';');
  const first = semicolonIndex >= 0 ? text.slice(0, semicolonIndex) : text;
  return stripOuterQuotes(first.trim());
}

function basenameFromPath(filePath) {
  const parts = String(filePath || '').split(/[\\/]/).filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : '';
}

function mapUdbRowToRegistration(row, fallbackIndex) {
  if (!row) return null;
  const recType = Number(row.REC_TYPE);
  if (Number.isFinite(recType) && recType !== 0) return null;

  const propsText = row.PROPS != null ? String(row.PROPS) : '';
  const props = parseUdbPropsText(propsText);
  const pickedDbName = pickProp(props, [
    'DBNames',
    'DBName',
    'FileName',
    'Database',
    'DatabaseFile',
    'DBFile',
    'Path',
  ]);
  let dbNameRaw = firstDatabaseName(
    pickedDbName || (!propsText.includes('=') ? propsText.trim() : '')
  );
  let connectionTarget = null;
  if (!dbNameRaw) {
    const connectionString = pickProp(props, ['ConnectionString', 'Connection']);
    if (connectionString) {
      const parsedConn = parseUdbTarget(connectionString);
      if (parsedConn.database) {
        connectionTarget = parsedConn;
        dbNameRaw = parsedConn.database;
      }
    }
  }
  if (!dbNameRaw) return null;

  const rawServer = pickProp(props, ['ServerName', 'HostName', 'Server', 'Host']);
  const rawPortText = pickProp(props, ['Port']);
  const rawPortNum = Number(rawPortText);
  const defaultPort =
    Number.isInteger(rawPortNum) && rawPortNum > 0 && rawPortNum <= 65535 ? rawPortNum : 3050;
  const target = connectionTarget
    ? { server: connectionTarget.host, port: connectionTarget.port, filePath: connectionTarget.database }
    : parseDatabaseTarget(dbNameRaw, rawServer, defaultPort);

  const alias =
    pickProp(props, ['Alias', 'AliasName', 'Caption', 'Name', 'DatabaseAlias']) ||
    basenameFromPath(target.filePath) ||
    `Banco IBExpert ${fallbackIndex + 1}`;
  const user = pickProp(props, ['User', 'UserName', 'Login', 'UserId']) || 'SYSDBA';
  const password = pickProp(props, ['Password', 'Passwd', 'Pwd']);
  const role = pickProp(props, ['Role', 'RoleName']);
  const charsetRaw = pickProp(props, ['Charset', 'Names', 'LC_CTYPE', 'CharacterSet']);
  const rawId = row.ID;
  const sourceId =
    rawId !== undefined && rawId !== null && String(rawId).trim() !== ''
      ? `udb-${String(rawId).trim()}`
      : `udb-row-${fallbackIndex}`;

  return {
    sourceId,
    alias,
    server: target.server || 'localhost',
    port: target.port || defaultPort,
    filePath: target.filePath,
    charset: mapCharset(charsetRaw),
    dialect: 3,
    pageSize: 8192,
    username: user.toUpperCase(),
    role: role || undefined,
    password: password || undefined,
  };
}

function parseIbexpertUdbRows(rows) {
  const registrations = [];
  const list = Array.isArray(rows) ? rows : [];
  list.forEach((row, index) => {
    try {
      const mapped = mapUdbRowToRegistration(row, registrations.length);
      if (mapped) registrations.push(mapped);
    } catch {
      // ignore malformed row
    }
  });
  return registrations.sort((a, b) => a.alias.localeCompare(b.alias, 'pt-BR'));
}

function attachFirebird(firebirdModule, options) {
  if (typeof firebirdModule.attachAsync === 'function') {
    return firebirdModule.attachAsync(options);
  }
  return new Promise((resolve, reject) => {
    firebirdModule.attach(options, (err, db) => {
      if (err) reject(err);
      else resolve(db);
    });
  });
}

function queryFirebird(db, sql) {
  return new Promise((resolve, reject) => {
    db.query(sql, (err, result) => {
      if (err) reject(err);
      else resolve(result);
    });
  });
}

function detachFirebird(db) {
  return new Promise((resolve) => {
    if (!db || typeof db.detach !== 'function') {
      resolve();
      return;
    }
    try {
      const maybePromise = db.detach(() => resolve());
      if (maybePromise && typeof maybePromise.then === 'function') maybePromise.then(resolve, resolve);
    } catch {
      resolve();
    }
  });
}

async function readIbexpertUdbWithFirebird({
  settings,
  appDataPath,
  env = process.env,
  firebirdModule,
} = {}) {
  const fb = firebirdModule || require('node-firebird');
  const candidates = buildUdbConnectionCandidates(settings || {}, { appDataPath, env });
  if (!settings || !settings.connectString || candidates.length === 0) {
    return {
      available: false,
      supported: false,
      configPath: null,
      reason: 'IBExpert User Database não configurado.',
      databases: [],
    };
  }

  let lastError = '';
  for (const candidate of candidates) {
    let db = null;
    try {
      db = await attachFirebird(fb, {
        host: candidate.host,
        port: candidate.port,
        database: candidate.database,
        user: settings.userName || 'SYSDBA',
        password: settings.password || 'masterkey',
        encoding: 'UTF8',
        lowercase_keys: false,
        blobAsText: true,
        connectTimeout: ATTACH_TIMEOUT_MS,
      });
      const rows = await queryFirebird(db, UDB_QUERY);
      const databases = parseIbexpertUdbRows(rows);
      return {
        available: true,
        supported: true,
        configPath: candidate.database,
        sourceType: 'udb',
        databases,
      };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    } finally {
      if (db) await detachFirebird(db);
    }
  }

  return {
    available: true,
    supported: false,
    configPath: settings.connectString || null,
    reason: `Não foi possível ler o User Database do IBExpert (${settings.connectString}): ${
      lastError || 'sem conexão Firebird disponível'
    }`,
    databases: [],
  };
}

module.exports = {
  REGISTRY_CURRENT_DATA,
  LOCAL_SERVER_PORTS,
  UDB_QUERY,
  parseRegQueryOutput,
  parseIbexpertIni,
  discoverIbexpertUdbSettings,
  parseUdbTarget,
  parseUdbPropsText,
  parseIbexpertUdbRows,
  mapUdbRowToRegistration,
  buildUdbConnectionCandidates,
  readIbexpertUdbWithFirebird,
};
