'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  parseRegQueryOutput,
  parseIbexpertIni,
  discoverIbexpertUdbSettings,
  parseUdbTarget,
  parseUdbPropsText,
  parseIbexpertUdbRows,
  buildUdbConnectionCandidates,
  readIbexpertUdbWithFirebird,
  UDB_QUERY,
} = require('./ibexpertUdb.cjs');
const { readIbexpertSource } = require('./ibexpertSource.cjs');

test('IBExpert UDB: lê configuração do registro/INI e resolve caminho configurado', () => {
  const regText = [
    '',
    'HKEY_CURRENT_USER\\Software\\HK Software\\IBExpert\\CurrentData',
    '    UDBConnectString    REG_SZ    localhost/3050:C:\\Sky\\config.fdb',
    '    UDBUserName    REG_SZ    SYSDBA',
    '    UDBPassword    REG_SZ    masterkey',
    '    UDBClientLib    REG_SZ    C:\\IBExpert\\IBEUDB\\fbembed.dll',
    '',
  ].join('\r\n');
  const reg = parseRegQueryOutput(regText);
  assert.equal(reg.UDBConnectString, 'localhost/3050:C:\\Sky\\config.fdb');
  assert.equal(reg.UDBUserName, 'SYSDBA');
  assert.equal(reg.UDBClientLib, 'C:\\IBExpert\\IBEUDB\\fbembed.dll');

  const settings = discoverIbexpertUdbSettings({
    appDataPath: 'C:\\Perfil\\AppData\\Roaming',
    iniValues: {},
    registryReader: () => reg,
  });
  assert.equal(settings.found, true);
  assert.equal(settings.configured, true);
  assert.equal(settings.source, 'registry');
  assert.equal(settings.connectString, 'localhost/3050:C:\\Sky\\config.fdb');
  assert.equal(settings.userName, 'SYSDBA');
  assert.equal(settings.password, 'masterkey');

  const ini = parseIbexpertIni(
    '[UserDB]\r\nUDBConnectString=localhost:C:\\dados\\ibexpert.fdb\r\nUDBUserName=ADMIN\r\nUDBPassword=segredo\r\n'
  );
  assert.equal(ini.UDBConnectString, 'localhost:C:\\dados\\ibexpert.fdb');
  assert.equal(ini.UDBUserName, 'ADMIN');
  assert.equal(ini.UDBPassword, 'segredo');

  // INI tem prioridade conforme documentação do IBExpert
  const iniSettings = discoverIbexpertUdbSettings({
    appDataPath: 'C:\\Perfil\\AppData\\Roaming',
    iniValues: ini,
    registryReader: () => reg,
  });
  assert.equal(iniSettings.source, 'ini');
  assert.equal(iniSettings.connectString, 'localhost:C:\\dados\\ibexpert.fdb');
  assert.equal(iniSettings.userName, 'ADMIN');
});

test('IBExpert UDB: descobre User Database padrão quando não configurado', () => {
  const appData = fs.mkdtempSync(path.join(os.tmpdir(), 'ibforge-udb-default-'));
  try {
    const missing = discoverIbexpertUdbSettings({
      appDataPath: appData,
      iniValues: {},
      registryReader: () => null,
    });
    assert.equal(missing.found, false);

    const dir = path.join(appData, 'HK-Software', 'IBExpert');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'ibexpert.udb'), Buffer.from('fake'));
    const found = discoverIbexpertUdbSettings({
      appDataPath: appData,
      iniValues: {},
      registryReader: () => null,
    });
    assert.equal(found.found, true);
    assert.equal(found.configured, false);
    assert.equal(found.source, 'default');
    assert.equal(found.connectString, path.join(dir, 'ibexpert.udb'));
  } finally {
    fs.rmSync(appData, { recursive: true, force: true });
  }
});

test('IBExpert UDB: parseia PROPS da tabela DATABASES em registros normalizados', () => {
  const rows = [
    {
      ID: 1,
      PARENT_ID: 0,
      REC_TYPE: 0,
      DB_ORDER: 0,
      PROPS:
        'DBNames=D:\\Dados\\sky\\FINANCEIRO.FDB\r\nServerName=127.0.0.1/3055\r\nAlias=Financeiro Poa\r\nUser=SYSDBA\r\nPassword=masterkey\r\nCharset=NONE\r\nRole=ADMIN\r\nProtocol=3',
    },
    {
      ID: 2,
      PARENT_ID: 0,
      REC_TYPE: 0,
      DB_ORDER: 1,
      PROPS: 'DBNames=C:\\Bases\\SKYBOLETOS.FDB\r\nUser=admin\r\nNames=WIN1252',
    },
    {
      ID: 3,
      PARENT_ID: 0,
      REC_TYPE: 1,
      DB_ORDER: 2,
      PROPS: 'FolderCaption=Pasta',
    },
    {
      ID: 4,
      PARENT_ID: 0,
      REC_TYPE: 0,
      DB_ORDER: 3,
      PROPS: 'Database=c:\\base.fdb\r\nHost=10.10.1.2\r\nPort=3052\r\nAliasName=Remoto',
    },
    {
      ID: 5,
      PARENT_ID: 0,
      REC_TYPE: 0,
      DB_ORDER: 4,
      PROPS: 'DBNames=',
    },
  ];

  const props = parseUdbPropsText(rows[0].PROPS);
  assert.equal(props.dbnames, 'D:\\Dados\\sky\\FINANCEIRO.FDB');
  assert.equal(props.servername, '127.0.0.1/3055');

  const parsed = parseIbexpertUdbRows(rows);
  assert.equal(parsed.length, 3);

  const first = parsed.find((d) => d.alias === 'Financeiro Poa');
  assert.ok(first);
  assert.equal(first.sourceId, 'udb-1');
  assert.equal(first.server, '127.0.0.1');
  assert.equal(first.port, 3055);
  assert.equal(first.filePath, 'D:\\Dados\\sky\\FINANCEIRO.FDB');
  assert.equal(first.charset, 'NONE');
  assert.equal(first.username, 'SYSDBA');
  assert.equal(first.role, 'ADMIN');
  assert.equal(first.password, 'masterkey');

  const second = parsed.find((d) => d.alias === 'SKYBOLETOS.FDB');
  assert.ok(second);
  assert.equal(second.server, 'localhost');
  assert.equal(second.port, 3050);
  assert.equal(second.charset, 'WIN1252');
  assert.equal(second.username, 'ADMIN');

  const third = parsed.find((d) => d.alias === 'Remoto');
  assert.ok(third);
  assert.equal(third.server, '10.10.1.2');
  assert.equal(third.port, 3052);
  assert.equal(third.filePath, 'c:\\base.fdb');
});

test('IBExpert UDB: interpreta destino e monta candidatos de conexão Firebird', () => {
  assert.deepEqual(parseUdbTarget('localhost/3050:C:\\Sky\\config.fdb'), {
    host: 'localhost',
    port: 3050,
    explicitPort: true,
    database: 'C:\\Sky\\config.fdb',
    isLocalPath: false,
  });
  assert.equal(parseUdbTarget('localhost:C:\\Sky\\config.fdb').explicitPort, false);
  assert.equal(parseUdbTarget('C:\\Sky\\config.fdb').isLocalPath, true);
  assert.equal(parseUdbTarget('servidor/3055:C:\\dados\\ube.fdb').host, 'servidor');

  const explicit = buildUdbConnectionCandidates(
    { connectString: 'localhost/3052:C:\\Sky\\config.fdb' },
    { appDataPath: 'C:\\Perfil' }
  );
  assert.equal(explicit.length, 1);
  assert.equal(explicit[0].port, 3052);
  assert.equal(explicit[0].database, 'C:\\Sky\\config.fdb');

  const local = buildUdbConnectionCandidates(
    { connectString: 'C:\\Sky\\config.fdb' },
    { appDataPath: 'C:\\Perfil' }
  );
  assert.equal(local[0].port, 3050);
  assert.ok(local.some((c) => c.port === 3055));
  assert.equal(local[0].database, 'C:\\Sky\\config.fdb');
});

test('IBExpert UDB: consulta DATABASES via Firebird e tenta portas locais até conectar', async () => {
  const attachCalls = [];
  let detachCount = 0;
  let querySql = '';
  const fakeFirebird = {
    async attachAsync(options) {
      attachCalls.push(options);
      if (attachCalls.length === 1) throw new Error('connection refused');
      return {
        query(sql, cb) {
          querySql = sql;
          cb(null, [
            {
              ID: 10,
              PARENT_ID: 0,
              REC_TYPE: 0,
              DB_ORDER: 0,
              PROPS: 'DBNames=C:\\base.fdb\r\nAlias=Base Config\r\nUser=SYSDBA\r\nPassword=masterkey',
            },
          ]);
        },
        detach(cb) {
          detachCount++;
          if (cb) cb();
        },
      };
    },
  };

  const result = await readIbexpertUdbWithFirebird({
    settings: {
      found: true,
      configured: false,
      connectString: 'C:\\Sky\\config.fdb',
      userName: 'SYSDBA',
      password: 'masterkey',
    },
    firebirdModule: fakeFirebird,
  });

  assert.equal(attachCalls.length, 2);
  assert.equal(attachCalls[0].port, 3050);
  assert.equal(attachCalls[1].port, 3055);
  assert.equal(attachCalls[0].database, 'C:\\Sky\\config.fdb');
  assert.equal(attachCalls[0].user, 'SYSDBA');
  assert.equal(querySql, UDB_QUERY);
  assert.equal(detachCount, 1);
  assert.equal(result.available, true);
  assert.equal(result.supported, true);
  assert.equal(result.databases.length, 1);
  assert.equal(result.databases[0].alias, 'Base Config');
  assert.equal(result.databases[0].password, 'masterkey');
});

test('IBExpert UDB: falha de conexão retorna motivo claro e nunca lança exceção', async () => {
  const fakeFirebird = {
    async attachAsync() {
      throw new Error('unavailable database');
    },
  };
  const result = await readIbexpertUdbWithFirebird({
    settings: {
      found: true,
      configured: true,
      connectString: 'C:\\Sky\\config.fdb',
      userName: 'SYSDBA',
      password: 'masterkey',
    },
    firebirdModule: fakeFirebird,
  });
  assert.equal(result.available, true);
  assert.equal(result.supported, false);
  assert.equal(result.databases.length, 0);
  assert.match(result.reason, /User Database/i);
  assert.match(result.reason, /unavailable database/i);
});

test('IBExpert source: User Database configurado tem prioridade e é consumido pelo scan', async () => {
  const appData = fs.mkdtempSync(path.join(os.tmpdir(), 'ibforge-udb-source-'));
  try {
    const fakeFirebird = {
      async attachAsync() {
        return {
          query(_sql, cb) {
            cb(null, [
              {
                ID: 77,
                PARENT_ID: 0,
                REC_TYPE: 0,
                DB_ORDER: 0,
                PROPS: 'DBNames=D:\\dados\\configurado.fdb\r\nAlias=Configurado\r\nPassword=masterkey',
              },
            ]);
          },
          detach(cb) {
            if (cb) cb();
          },
        };
      },
    };

    const result = await readIbexpertSource({
      appDataPath: appData,
      iniValues: {},
      registryReader: () => ({
        UDBConnectString: 'localhost/3052:C:\\Sky\\config.fdb',
        UDBUserName: 'SYSDBA',
        UDBPassword: 'masterkey',
      }),
      firebirdModule: fakeFirebird,
    });
    assert.equal(result.available, true);
    assert.equal(result.supported, true);
    assert.equal(result.sourceType, 'udb');
    assert.equal(result.databases.length, 1);
    assert.equal(result.databases[0].alias, 'Configurado');
  } finally {
    fs.rmSync(appData, { recursive: true, force: true });
  }
});
