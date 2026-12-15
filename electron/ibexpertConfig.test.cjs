'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  locateIbexpert,
  readIbexpertRegistrations,
  scanIbexpertConfig,
  parseHostPort,
  parseDatabaseTarget,
  mapCharset,
} = require('./ibexpertConfig.cjs');

const SECTOR_SIZE = 512;
const MINI_SECTOR_SIZE = 64;
const MINI_CUTOFF = 4096;
const END_OF_CHAIN = 0xfffffffe;
const FREE_SECT = 0xffffffff;
const FATSECT = 0xfffffffd;
const NOSTREAM = 0xffffffff;

function encodeStgString(value) {
  const header = Buffer.alloc(2);
  header.writeUInt16LE(2, 0);
  return Buffer.concat([header, Buffer.from(String(value), 'latin1')]);
}

function encodeStgInt(value) {
  const buf = Buffer.alloc(6);
  buf.writeUInt16LE(1, 0);
  buf.writeUInt32LE(Number(value) >>> 0, 2);
  return buf;
}

function encodeStgBool(value) {
  const buf = Buffer.alloc(4);
  buf.writeUInt16LE(3, 0);
  buf.writeUInt16LE(value ? 1 : 0, 2);
  return buf;
}

function buildCompoundFile(rootNode) {
  // Flatten nodes into directory entries (root first).
  const entries = [];
  function register(node, parentIndex) {
    const index = entries.length;
    entries.push({
      name: node.name,
      type: node.type,
      data: node.data || null,
      children: [],
      parentIndex,
      startSector: END_OF_CHAIN,
      size: node.data ? node.data.length : 0,
    });
    if (node.children) {
      for (const child of node.children) {
        const childIndex = register(child, index);
        entries[index].children.push(childIndex);
      }
    }
    return index;
  }
  register(rootNode, -1);

  const sectors = [];
  const fatEntries = [];

  function allocBuffer(buf) {
    if (!buf || buf.length === 0) return END_OF_CHAIN;
    const count = Math.ceil(buf.length / SECTOR_SIZE);
    const start = sectors.length;
    for (let i = 0; i < count; i++) {
      const chunk = Buffer.alloc(SECTOR_SIZE);
      buf.copy(chunk, 0, i * SECTOR_SIZE, Math.min(buf.length, (i + 1) * SECTOR_SIZE));
      sectors.push(chunk);
      fatEntries.push(i === count - 1 ? END_OF_CHAIN : start + i + 1);
    }
    return start;
  }

  // Mini stream + miniFAT for streams smaller than the cutoff.
  const miniSectors = [];
  const miniFatEntries = [];
  for (const entry of entries) {
    if (entry.type !== 2 || !entry.data) continue;
    if (entry.data.length === 0 || entry.data.length >= MINI_CUTOFF) continue;
    const count = Math.ceil(entry.data.length / MINI_SECTOR_SIZE);
    const start = miniSectors.length;
    for (let i = 0; i < count; i++) {
      const chunk = Buffer.alloc(MINI_SECTOR_SIZE);
      entry.data.copy(
        chunk,
        0,
        i * MINI_SECTOR_SIZE,
        Math.min(entry.data.length, (i + 1) * MINI_SECTOR_SIZE)
      );
      miniSectors.push(chunk);
      miniFatEntries.push(i === count - 1 ? END_OF_CHAIN : start + i + 1);
    }
    entry.startSector = start;
    entry.usesMiniStream = true;
  }

  const miniStreamData = Buffer.concat(miniSectors);
  entries[0].startSector = allocBuffer(miniStreamData);
  entries[0].size = miniStreamData.length;

  for (const entry of entries) {
    if (entry.type !== 2 || !entry.data || entry.usesMiniStream) continue;
    entry.startSector = allocBuffer(entry.data);
  }

  // MiniFAT regular sectors.
  let firstMiniFatSector = END_OF_CHAIN;
  let numMiniFatSectors = 0;
  if (miniFatEntries.length > 0) {
    const entriesPerSector = SECTOR_SIZE / 4;
    const padding = (entriesPerSector - (miniFatEntries.length % entriesPerSector)) % entriesPerSector;
    const all = [...miniFatEntries, ...Array(padding).fill(FREE_SECT)];
    const miniFatBuf = Buffer.alloc(all.length * 4);
    all.forEach((value, i) => miniFatBuf.writeUInt32LE(value >>> 0, i * 4));
    const before = sectors.length;
    firstMiniFatSector = allocBuffer(miniFatBuf);
    numMiniFatSectors = sectors.length - before;
  }

  // Directory entries with sibling/child links.
  const directoryData = Buffer.alloc(entries.length * 128);
  entries.forEach((entry, index) => {
    const raw = directoryData.subarray(index * 128, index * 128 + 128);
    const nameBuf = Buffer.from(`${entry.name}\0`, 'utf16le');
    nameBuf.copy(raw, 0);
    raw.writeUInt16LE(nameBuf.length, 64);
    raw[66] = entry.type;
    raw[67] = 1;
    raw.writeUInt32LE(NOSTREAM, 68);
    raw.writeUInt32LE(NOSTREAM, 72);
    raw.writeUInt32LE(NOSTREAM, 76);
    raw.writeUInt32LE(entry.startSector >>> 0, 116);
    raw.writeUInt32LE(entry.size >>> 0, 120);
  });
  entries.forEach((entry, index) => {
    if (entry.children.length === 0) return;
    const raw = directoryData.subarray(index * 128, index * 128 + 128);
    raw.writeUInt32LE(entry.children[0], 76);
    for (let i = 0; i < entry.children.length; i++) {
      const childIndex = entry.children[i];
      const childRaw = directoryData.subarray(childIndex * 128, childIndex * 128 + 128);
      const next = entry.children[i + 1];
      childRaw.writeUInt32LE(next === undefined ? NOSTREAM : next, 72);
    }
  });
  const firstDirSector = allocBuffer(directoryData);

  // FAT sectors: enough to cover all data sectors plus the FAT sectors themselves.
  let fatSectorCount = 1;
  while (fatSectorCount * (SECTOR_SIZE / 4) < sectors.length + fatSectorCount) {
    fatSectorCount++;
  }
  const fatSectorIds = [];
  for (let i = 0; i < fatSectorCount; i++) {
    const id = sectors.length;
    sectors.push(Buffer.alloc(SECTOR_SIZE));
    fatEntries.push(FATSECT);
    fatSectorIds.push(id);
  }
  const fatBuf = Buffer.alloc(sectors.length * 4);
  fatEntries.forEach((value, i) => fatBuf.writeUInt32LE(value >>> 0, i * 4));
  const fatEntriesPerSector = SECTOR_SIZE / 4;
  fatSectorIds.forEach((sectorId, index) => {
    const source = fatBuf.subarray(index * fatEntriesPerSector * 4, (index + 1) * fatEntriesPerSector * 4);
    source.copy(sectors[sectorId]);
  });

  const header = Buffer.alloc(SECTOR_SIZE);
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(header, 0);
  header.writeUInt16LE(0x003e, 24);
  header.writeUInt16LE(0x0003, 26);
  header.writeUInt16LE(0xfffe, 28);
  header.writeUInt16LE(9, 30);
  header.writeUInt16LE(6, 32);
  header.writeUInt32LE(0, 40);
  header.writeUInt32LE(fatSectorIds.length, 44);
  header.writeUInt32LE(firstDirSector, 48);
  header.writeUInt32LE(MINI_CUTOFF, 56);
  header.writeUInt32LE(firstMiniFatSector >>> 0, 60);
  header.writeUInt32LE(numMiniFatSectors, 64);
  header.writeUInt32LE(END_OF_CHAIN, 68);
  header.writeUInt32LE(0, 72);
  fatSectorIds.forEach((id, i) => header.writeUInt32LE(id, 76 + i * 4));

  return Buffer.concat([header, ...sectors]);
}

function buildStgFixture(databases) {
  const databaseStorages = databases.map((props, index) => {
    const streams = [];
    for (const [name, value] of Object.entries(props)) {
      if (value === undefined) continue;
      let data;
      if (typeof value === 'number') data = encodeStgInt(value);
      else if (typeof value === 'boolean') data = encodeStgBool(value);
      else data = encodeStgString(value);
      streams.push({ name, type: 2, data });
    }
    // Sub-storage irrelevante (como SQLEditorQueries/Forms no STG real).
    streams.push({ name: 'Forms', type: 1, children: [] });
    return { name: String(index).padStart(4, '0'), type: 1, children: streams };
  });

  return buildCompoundFile({
    name: 'Root Entry',
    type: 5,
    children: [
      { name: 'General', type: 1, children: [{ name: 'Name', type: 2, data: encodeStgString('x') }] },
      { name: 'Databases', type: 1, children: databaseStorages },
    ],
  });
}

function makeTempProfile(stgBuffer, extras = {}) {
  const appData = fs.mkdtempSync(path.join(os.tmpdir(), 'ibforge-ibexpert-'));
  const dir = path.join(appData, 'HK-Software', 'IBExpert');
  fs.mkdirSync(dir, { recursive: true });
  if (stgBuffer) fs.writeFileSync(path.join(dir, 'IBExpert.stg'), stgBuffer);
  for (const [fileName, content] of Object.entries(extras)) {
    fs.writeFileSync(path.join(dir, fileName), content);
  }
  return appData;
}

test('IBExpert STG: extrai bancos cadastrados, normaliza campos e nunca expõe senha no scan', () => {
  const stg = buildStgFixture([
    {
      DBID: 7,
      ServerName: '127.0.0.1/3052',
      DBName: 'D:\\Dados\\sky\\skyboletos.fdb',
      Alias: 'Base Principal',
      User: 'sysdba',
      Password: 'masterkey',
      Charset: 'NONE',
      Role: 'ADMIN',
      ClientLib: 'gds32.dll',
    },
    {
      DBID: 8,
      ServerName: '10.10.1.2',
      DBName: '/sky/dados/financeiro.gdb',
      Alias: '',
      User: '',
      Charset: 'WIN1252',
    },
    {
      DBID: 9,
      ServerName: '',
      DBName: 'localhost/3055:C:\\DB\\COMBINADO.FDB',
      Alias: 'Combinado',
      Charset: 'CHARSET_INEXISTENTE',
    },
    {
      DBID: 10,
      ServerName: '127.0.0.1/3055',
      DBName: '',
      Alias: 'Sem arquivo',
    },
  ]);
  const appData = makeTempProfile(stg);
  try {
    const scan = scanIbexpertConfig({ appDataPath: appData });
    assert.equal(scan.available, true);
    assert.equal(scan.supported, true);
    assert.equal(scan.databases.length, 3);
    assert.equal(JSON.stringify(scan).includes('masterkey'), false);
    assert.equal('password' in scan.databases[0], false);

    const [first, second, third] = scan.databases;
    assert.equal(first.sourceId, '7');
    assert.equal(first.alias, 'Base Principal');
    assert.equal(first.server, '127.0.0.1');
    assert.equal(first.port, 3052);
    assert.equal(first.filePath, 'D:\\Dados\\sky\\skyboletos.fdb');
    assert.equal(first.username, 'SYSDBA');
    assert.equal(first.role, 'ADMIN');
    assert.equal(first.charset, 'NONE');
    assert.equal(first.dialect, 3);
    assert.equal(first.pageSize, 8192);

    assert.equal(second.alias, 'financeiro.gdb');
    assert.equal(second.server, '10.10.1.2');
    assert.equal(second.port, 3050);
    assert.equal(second.username, 'SYSDBA');
    assert.equal(second.charset, 'WIN1252');

    assert.equal(third.server, 'localhost');
    assert.equal(third.port, 3055);
    assert.equal(third.filePath, 'C:\\DB\\COMBINADO.FDB');
    assert.equal(third.charset, 'UTF8');

    const internal = readIbexpertRegistrations({ appDataPath: appData });
    assert.equal(internal.databases.length, 3);
    assert.equal(internal.databases[0].password, 'masterkey');
    assert.equal(internal.databases[1].password, undefined);
  } finally {
    fs.rmSync(appData, { recursive: true, force: true });
  }
});

test('IBExpert STG: preserva acentos Windows-1252 no alias', () => {
  const stg = buildStgFixture([
    {
      DBID: 12,
      ServerName: '127.0.0.1',
      DBName: 'D:\\Dados\\base.gdb',
      Alias: 'Base de atualização',
      Charset: 'NONE',
    },
  ]);
  const appData = makeTempProfile(stg);
  try {
    const scan = scanIbexpertConfig({ appDataPath: appData });
    assert.equal(scan.databases[0].alias, 'Base de atualização');
  } finally {
    fs.rmSync(appData, { recursive: true, force: true });
  }
});

test('IBExpert: detecta UDB não suportado, ausência e arquivo corrompido', () => {
  const udbDir = makeTempProfile(null, { 'ibexpert.udb': Buffer.from('udb') });
  try {
    const result = scanIbexpertConfig({ appDataPath: udbDir });
    assert.equal(result.available, true);
    assert.equal(result.supported, false);
    assert.equal(result.databases.length, 0);
    assert.match(result.reason, /User Database/i);
  } finally {
    fs.rmSync(udbDir, { recursive: true, force: true });
  }

  const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ibforge-noibexpert-'));
  try {
    const result = scanIbexpertConfig({ appDataPath: emptyDir });
    assert.equal(result.available, false);
    assert.equal(result.supported, false);
    assert.equal(result.databases.length, 0);
  } finally {
    fs.rmSync(emptyDir, { recursive: true, force: true });
  }

  const corruptDir = makeTempProfile(Buffer.from('não é um compound file'));
  try {
    const result = scanIbexpertConfig({ appDataPath: corruptDir });
    assert.equal(result.available, true);
    assert.equal(result.supported, false);
    assert.match(result.reason, /Não foi possível ler/i);
  } finally {
    fs.rmSync(corruptDir, { recursive: true, force: true });
  }

  const location = locateIbexpert('C:\\Perfil');
  assert.equal(location.stgPath, path.join('C:\\Perfil', 'HK-Software', 'IBExpert', 'IBExpert.stg'));
  assert.equal(location.udbPath, path.join('C:\\Perfil', 'HK-Software', 'IBExpert', 'ibexpert.udb'));
});

test('IBExpert: parsers auxiliares de servidor/porta, caminho combinado e charset', () => {
  assert.deepEqual(parseHostPort('127.0.0.1/3055'), { server: '127.0.0.1', port: 3055 });
  assert.deepEqual(parseHostPort('localhost'), { server: 'localhost', port: 3050 });
  assert.deepEqual(parseHostPort('servidor:43001'), { server: 'servidor', port: 43001 });
  assert.deepEqual(parseHostPort('[::1]/3050'), { server: '::1', port: 3050 });
  assert.deepEqual(parseHostPort('', 3050), { server: 'localhost', port: 3050 });

  assert.deepEqual(parseDatabaseTarget('D:\\Dados\\base.fdb', '127.0.0.1/3055'), {
    server: '127.0.0.1',
    port: 3055,
    filePath: 'D:\\Dados\\base.fdb',
  });
  assert.deepEqual(parseDatabaseTarget('localhost/3052:C:\\DB\\X.FDB', ''), {
    server: 'localhost',
    port: 3052,
    filePath: 'C:\\DB\\X.FDB',
  });
  assert.equal(mapCharset('NONE'), 'NONE');
  assert.equal(mapCharset('win1252'), 'WIN1252');
  assert.equal(mapCharset('ISO8859-1'), 'ISO8859_1');
  assert.equal(mapCharset('OUTRO'), 'UTF8');
});
