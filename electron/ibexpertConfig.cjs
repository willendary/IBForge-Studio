'use strict';

const fs = require('fs');
const path = require('path');

/**
 * Leitor das conexões cadastradas no IBExpert.
 *
 * O IBExpert (versões clássicas, ex.: 2012 usada nas estações) guarda os bancos
 * registrados em %APPDATA%\HK-Software\IBExpert\IBExpert.stg, um OLE Compound
 * File com um storage "Databases" contendo storages numerados ("0000", "0001"…)
 * e streams de propriedades (ServerName, DBName, Alias, User, Password…).
 *
 * O parser abaixo lê apenas o necessário do formato Compound File (header, FAT,
 * miniFAT, diretório e streams) usando somente Buffer, sem dependências novas.
 * Versões modernas que usam User Database (ibexpert.udb) são detectadas e
 * reportadas como não suportadas.
 */

const CFB_SIGNATURE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const MAX_STG_BYTES = 64 * 1024 * 1024;
const MAX_DIRECTORY_ENTRIES = 20000;
const MAX_CHAIN_STEPS = 100000;
const END_OF_CHAIN = 0xfffffffe;
const FREE_SECT = 0xffffffff;

const PROPERTY_NAMES = new Set([
  'DBID',
  'DBType',
  'SrvType',
  'Protocol',
  'SrvVer',
  'ServerName',
  'DBName',
  'Alias',
  'User',
  'Password',
  'Charset',
  'Role',
  'ClientLib',
  'LoginPrompt',
  'AutoOpen',
]);

const VALID_CHARSETS = new Set(['UTF8', 'WIN1252', 'ISO8859_1', 'NONE']);

function isUsableSectorId(value) {
  return Number.isInteger(value) && value >= 0 && value < 0xfffffff0;
}

function parseCompoundFile(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 512) {
    throw new Error('Arquivo STG inválido: menor que o cabeçalho mínimo.');
  }
  if (!buffer.subarray(0, 8).equals(CFB_SIGNATURE)) {
    throw new Error('Arquivo STG inválido: assinatura Compound File ausente.');
  }

  const sectorShift = buffer.readUInt16LE(30);
  const miniSectorShift = buffer.readUInt16LE(32);
  if (sectorShift < 9 || sectorShift > 12 || miniSectorShift < 3 || miniSectorShift > 6) {
    throw new Error('Arquivo STG inválido: setores com tamanho não suportado.');
  }

  const sectorSize = 1 << sectorShift;
  const miniSectorSize = 1 << miniSectorShift;
  const totalSectors = Math.floor(buffer.length / sectorSize) - 1;
  if (totalSectors <= 0) {
    throw new Error('Arquivo STG inválido: sem setores de dados.');
  }

  function readSector(sectorId) {
    if (!isUsableSectorId(sectorId) || sectorId >= totalSectors) {
      throw new Error('Arquivo STG inválido: setor fora do arquivo.');
    }
    const start = (sectorId + 1) * sectorSize;
    return buffer.subarray(start, start + sectorSize);
  }

  const fatSectorIds = [];
  for (let i = 0; i < 109; i++) {
    const id = buffer.readUInt32LE(76 + i * 4);
    if (isUsableSectorId(id)) fatSectorIds.push(id);
  }

  let difatSector = buffer.readUInt32LE(68);
  const numDifatSectors = buffer.readUInt32LE(72);
  const difatLimit = Math.min(numDifatSectors, totalSectors);
  for (let i = 0; i < difatLimit; i++) {
    if (!isUsableSectorId(difatSector) || difatSector >= totalSectors) break;
    const sector = readSector(difatSector);
    const entriesPerSector = sectorSize / 4 - 1;
    for (let j = 0; j < entriesPerSector; j++) {
      const id = sector.readUInt32LE(j * 4);
      if (isUsableSectorId(id)) fatSectorIds.push(id);
    }
    difatSector = sector.readUInt32LE(sectorSize - 4);
  }

  const fat = [];
  for (const fatSectorId of fatSectorIds) {
    if (!isUsableSectorId(fatSectorId) || fatSectorId >= totalSectors) continue;
    const sector = readSector(fatSectorId);
    const entries = sectorSize / 4;
    for (let i = 0; i < entries; i++) fat.push(sector.readUInt32LE(i * 4));
  }
  if (fat.length === 0) {
    throw new Error('Arquivo STG inválido: tabela FAT ausente.');
  }

  function collectChain(startSector, table, maxSteps = MAX_CHAIN_STEPS) {
    const chain = [];
    const visited = new Set();
    let current = startSector;
    for (let step = 0; step < maxSteps; step++) {
      if (current === END_OF_CHAIN) break;
      if (!isUsableSectorId(current) || visited.has(current) || current >= table.length) break;
      visited.add(current);
      chain.push(current);
      current = table[current];
    }
    return chain;
  }

  function readRegularChain(startSector, size) {
    const chunks = [];
    let remaining = size;
    for (const sectorId of collectChain(startSector, fat)) {
      if (remaining <= 0) break;
      const sector = readSector(sectorId);
      chunks.push(remaining < sector.length ? sector.subarray(0, remaining) : sector);
      remaining -= sector.length;
    }
    return Buffer.concat(chunks, size - Math.max(0, remaining));
  }

  const directoryStart = buffer.readUInt32LE(48);
  let directoryData = Buffer.alloc(0);
  if (isUsableSectorId(directoryStart) && directoryStart < totalSectors) {
    const chunks = [];
    for (const sectorId of collectChain(directoryStart, fat)) {
      chunks.push(readSector(sectorId));
    }
    directoryData = Buffer.concat(chunks);
  }
  if (directoryData.length < 128) {
    throw new Error('Arquivo STG inválido: diretório ausente.');
  }

  const entries = [];
  const entryCount = Math.min(
    Math.floor(directoryData.length / 128),
    MAX_DIRECTORY_ENTRIES
  );
  for (let index = 0; index < entryCount; index++) {
    const raw = directoryData.subarray(index * 128, index * 128 + 128);
    const type = raw[66];
    if (type === 0) {
      entries.push(null);
      continue;
    }
    const nameLength = raw.readUInt16LE(64);
    let name = '';
    if (nameLength >= 2 && nameLength <= 64 && nameLength % 2 === 0) {
      name = raw
        .subarray(0, nameLength - 2)
        .toString('utf16le')
        .replace(/\0+$/g, '');
    }
    entries.push({
      name,
      type,
      left: raw.readUInt32LE(68),
      right: raw.readUInt32LE(72),
      child: raw.readUInt32LE(76),
      startSector: raw.readUInt32LE(116),
      size: raw.readUInt32LE(120),
    });
  }
  if (!entries[0] || entries[0].type !== 5) {
    throw new Error('Arquivo STG inválido: entrada raiz ausente.');
  }

  const rootEntry = entries[0];
  let miniStreamData = Buffer.alloc(0);
  if (
    rootEntry.size > 0 &&
    rootEntry.size <= MAX_STG_BYTES &&
    isUsableSectorId(rootEntry.startSector) &&
    rootEntry.startSector < totalSectors
  ) {
    miniStreamData = readRegularChain(rootEntry.startSector, rootEntry.size);
  }

  const miniFat = [];
  const firstMiniFatSector = buffer.readUInt32LE(60);
  if (isUsableSectorId(firstMiniFatSector) && firstMiniFatSector < totalSectors) {
    for (const sectorId of collectChain(firstMiniFatSector, fat)) {
      const sector = readSector(sectorId);
      for (let i = 0; i < sectorSize / 4; i++) {
        miniFat.push(sector.readUInt32LE(i * 4));
      }
    }
  }

  function readMiniChain(startMiniSector, size) {
    const chunks = [];
    let remaining = size;
    for (const miniSectorId of collectChain(startMiniSector, miniFat)) {
      if (remaining <= 0) break;
      const start = miniSectorId * miniSectorSize;
      if (start < 0 || start >= miniStreamData.length) break;
      const end = Math.min(start + miniSectorSize, miniStreamData.length);
      const chunk = miniStreamData.subarray(start, end);
      chunks.push(remaining < chunk.length ? chunk.subarray(0, remaining) : chunk);
      remaining -= chunk.length;
    }
    return Buffer.concat(chunks);
  }

  function readStream(entry) {
    if (!entry || entry.size <= 0 || entry.size > MAX_STG_BYTES) return Buffer.alloc(0);
    const miniCutoff = buffer.readUInt32LE(56) || 4096;
    if (entry.size < miniCutoff && entry.type !== 5) {
      return readMiniChain(entry.startSector, entry.size).subarray(0, entry.size);
    }
    return readRegularChain(entry.startSector, entry.size);
  }

  function children(storageIndex) {
    const storage = entries[storageIndex];
    if (!storage || (storage.type !== 1 && storage.type !== 5)) return [];
    const result = [];
    const stack = [storage.child];
    const visited = new Set();
    while (stack.length > 0 && result.length < MAX_DIRECTORY_ENTRIES) {
      const index = stack.pop();
      if (!isUsableSectorId(index) || index >= entries.length || visited.has(index)) continue;
      visited.add(index);
      const entry = entries[index];
      if (!entry) continue;
      result.push(index);
      if (isUsableSectorId(entry.left)) stack.push(entry.left);
      if (isUsableSectorId(entry.right)) stack.push(entry.right);
    }
    return result;
  }

  return { entries, children, readStream };
}

function decodeStgProperty(data) {
  if (!Buffer.isBuffer(data) || data.length < 2) return undefined;
  const tag = data.readUInt16LE(0);
  if (tag === 2) {
    const text = new TextDecoder('windows-1252').decode(data.subarray(2));
    return text.replace(/\0+$/g, '');
  }
  if (tag === 1) {
    if (data.length < 6) return undefined;
    return data.readUInt32LE(2);
  }
  if (tag === 3) {
    if (data.length < 4) return undefined;
    return data.readUInt16LE(2) !== 0;
  }
  return undefined;
}

function cleanString(value) {
  return typeof value === 'string' ? value.replace(/\0+$/g, '').trim() : '';
}

function parseHostPort(rawServer, defaultPort = 3050) {
  let server = cleanString(rawServer);
  let port = defaultPort;
  if (!server) return { server: 'localhost', port };

  // Formato usual do IBExpert: "host/porta" (ex.: 127.0.0.1/3055)
  const slashIndex = server.lastIndexOf('/');
  if (slashIndex > 0) {
    const portText = server.slice(slashIndex + 1);
    if (/^\d{1,5}$/.test(portText)) {
      const parsedPort = Number(portText);
      if (parsedPort > 0 && parsedPort <= 65535) {
        server = server.slice(0, slashIndex);
        port = parsedPort;
      }
    }
  }

  // Aceita também "host:porta" e "[ipv6]:porta" quando não há barra.
  if (port === defaultPort) {
    const match = server.match(/^(\[[^\]]+\]|[^:/\\]+):(\d{1,5})$/);
    if (match) {
      const parsedPort = Number(match[2]);
      if (parsedPort > 0 && parsedPort <= 65535) {
        server = match[1];
        port = parsedPort;
      }
    }
  }

  if (server.startsWith('[') && server.endsWith(']')) {
    server = server.slice(1, -1);
  }
  server = server.trim();
  return { server: server || 'localhost', port };
}

function parseDatabaseTarget(rawDbName, serverName, defaultPort = 3050) {
  let serverInfo = parseHostPort(serverName, defaultPort);
  let filePath = cleanString(rawDbName);
  if (!filePath) return { ...serverInfo, filePath: '' };

  // Caminho combinado "host/porta:caminho" ou "host:caminho" (sem confundir com "C:\...")
  const colonIndex = filePath.indexOf(':');
  if (colonIndex > 1) {
    const prefix = filePath.slice(0, colonIndex);
    const rest = filePath.slice(colonIndex + 1).trim();
    const isDriveLetter = /^[A-Za-z]$/.test(prefix);
    if (!isDriveLetter && !prefix.includes('\\') && rest) {
      const looksLikeHost = /^[A-Za-z0-9_.\-\[\]/]+$/.test(prefix);
      if (looksLikeHost) {
        const combined = parseHostPort(prefix, serverInfo.port);
        serverInfo = { server: combined.server, port: combined.port };
        filePath = rest;
      }
    }
  }

  return { ...serverInfo, filePath };
}

function mapCharset(raw) {
  const value = cleanString(raw).toUpperCase().replace(/-/g, '_').replace(/\s+/g, '_');
  if (!value) return 'UTF8';
  if (VALID_CHARSETS.has(value)) return value;
  if (value === 'ISO8859_1' || value === 'ISO_8859_1' || value === 'ISO8859_1') return 'ISO8859_1';
  return 'UTF8';
}

function basenameFromDbPath(filePath) {
  const parts = String(filePath || '').split(/[\\/]/).filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : '';
}

function normalizeRegistration(props, fallbackIndex) {
  const dbName = cleanString(props.DBName);
  if (!dbName) return null;

  const target = parseDatabaseTarget(dbName, props.ServerName, 3050);
  if (!target.filePath) return null;

  const rawId = props.DBID;
  const sourceId =
    rawId !== undefined && rawId !== null && String(rawId).trim() !== ''
      ? String(rawId).trim()
      : `stg-${fallbackIndex}`;
  const alias =
    cleanString(props.Alias) ||
    basenameFromDbPath(target.filePath) ||
    `Banco IBExpert ${fallbackIndex + 1}`;
  const user = cleanString(props.User) || 'SYSDBA';
  const password =
    typeof props.Password === 'string' ? props.Password.replace(/\0+$/g, '') : '';

  return {
    sourceId,
    alias,
    server: target.server,
    port: target.port,
    filePath: target.filePath,
    charset: mapCharset(props.Charset),
    dialect: 3,
    pageSize: 8192,
    username: user.toUpperCase(),
    role: cleanString(props.Role) || undefined,
    password: password || undefined,
  };
}

function extractRegistrations(buffer) {
  const compound = parseCompoundFile(buffer);
  const rootChildren = compound.children(0);
  const databasesIndex = rootChildren.find((index) => {
    const entry = compound.entries[index];
    return entry && entry.type === 1 && entry.name.toLowerCase() === 'databases';
  });
  if (databasesIndex === undefined) return [];

  const databases = [];
  for (const storageIndex of compound.children(databasesIndex)) {
    const storage = compound.entries[storageIndex];
    if (!storage || storage.type !== 1) continue;
    const props = {};
    try {
      for (const propIndex of compound.children(storageIndex)) {
        const prop = compound.entries[propIndex];
        if (!prop || prop.type !== 2 || !PROPERTY_NAMES.has(prop.name)) continue;
        props[prop.name] = decodeStgProperty(compound.readStream(prop));
      }
    } catch {
      continue;
    }
    const normalized = normalizeRegistration(props, databases.length);
    if (normalized) databases.push(normalized);
  }

  databases.sort((a, b) => {
    const numA = Number(a.sourceId);
    const numB = Number(b.sourceId);
    if (Number.isFinite(numA) && Number.isFinite(numB) && numA !== numB) return numA - numB;
    return a.alias.localeCompare(b.alias, 'pt-BR');
  });
  return databases;
}

function locateIbexpert(appDataPath) {
  const base = cleanString(appDataPath) || process.env.APPDATA || process.env.USERPROFILE || '';
  const dir = base ? path.join(base, 'HK-Software', 'IBExpert') : '';
  return {
    dir,
    stgPath: dir ? path.join(dir, 'IBExpert.stg') : '',
    udbPath: dir ? path.join(dir, 'ibexpert.udb') : '',
  };
}

function readIbexpertRegistrations({ appDataPath } = {}) {
  const location = locateIbexpert(appDataPath);
  const stgExists = Boolean(location.stgPath) && fs.existsSync(location.stgPath);
  const udbExists = Boolean(location.udbPath) && fs.existsSync(location.udbPath);

  if (!stgExists) {
    if (udbExists) {
      return {
        available: true,
        supported: false,
        configPath: location.udbPath,
        reason:
          'O IBExpert desta estação usa User Database (ibexpert.udb). A importação automática desse formato ainda não é suportada.',
        databases: [],
      };
    }
    return {
      available: false,
      supported: false,
      configPath: null,
      reason: 'IBExpert não encontrado nesta estação.',
      databases: [],
    };
  }

  try {
    const stat = fs.statSync(location.stgPath);
    if (!stat.isFile()) throw new Error('Configuração do IBExpert não é um arquivo.');
    if (stat.size > MAX_STG_BYTES) {
      throw new Error('Arquivo IBExpert.stg excede o limite de segurança.');
    }
    const buffer = fs.readFileSync(location.stgPath);
    const databases = extractRegistrations(buffer);
    if (databases.length === 0 && udbExists) {
      return {
        available: true,
        supported: false,
        configPath: location.udbPath,
        reason:
          'O IBExpert desta estação usa User Database (ibexpert.udb). A importação automática desse formato ainda não é suportada.',
        databases: [],
      };
    }
    return {
      available: true,
      supported: true,
      configPath: location.stgPath,
      databases,
    };
  } catch (err) {
    return {
      available: true,
      supported: false,
      configPath: location.stgPath,
      reason: `Não foi possível ler a configuração do IBExpert: ${
        err instanceof Error ? err.message : String(err)
      }`,
      databases: [],
    };
  }
}

function scanIbexpertConfig(options = {}) {
  const result = readIbexpertRegistrations(options);
  return {
    ...result,
    databases: result.databases.map(({ password: _password, ...publicEntry }) => publicEntry),
  };
}

module.exports = {
  locateIbexpert,
  readIbexpertRegistrations,
  scanIbexpertConfig,
  extractRegistrations,
  parseCompoundFile,
  parseHostPort,
  parseDatabaseTarget,
  mapCharset,
  MAX_STG_BYTES,
};
