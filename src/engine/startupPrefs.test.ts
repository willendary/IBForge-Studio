import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_STARTUP_PREFS,
  STARTUP_PREFS_STORAGE_KEY,
  loadStartupPrefs,
  normalizeStartupPrefs,
  resolveAutoConnectTarget,
  sanitizeLastConnectedDb,
  saveStartupPrefs,
} from './startupPrefs';
import { createEmptyDatabaseProfile } from './databaseProfile';
import { FirebirdDatabase } from './types';

function makeDb(overrides: Partial<FirebirdDatabase> = {}): FirebirdDatabase {
  return {
    ...createEmptyDatabaseProfile(),
    id: 'db-hom',
    alias: 'ERP_HOM',
    server: 'localhost',
    port: 3050,
    filePath: 'C:\\Dados\\ERP_HOM.FDB',
    environment: 'HOMOLOGACAO',
    connected: false,
    ...overrides,
  };
}

function makeMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

test('normalizeStartupPrefs returns safe defaults for invalid values', () => {
  assert.deepEqual(normalizeStartupPrefs(null), DEFAULT_STARTUP_PREFS);
  assert.deepEqual(normalizeStartupPrefs('invalid'), DEFAULT_STARTUP_PREFS);
  assert.deepEqual(
    normalizeStartupPrefs({ autoConnectLastDb: 'yes', lastConnectedDbId: '   ' }),
    { autoConnectLastDb: false, lastConnectedDbId: null, enableHealthCheck: true }
  );
  assert.deepEqual(
    normalizeStartupPrefs({
      autoConnectLastDb: true,
      lastConnectedDbId: ' db-1 ',
      enableHealthCheck: false,
    }),
    { autoConnectLastDb: true, lastConnectedDbId: 'db-1', enableHealthCheck: false }
  );
});

test('loadStartupPrefs and saveStartupPrefs round-trip and recover from corrupted JSON', () => {
  const storage = makeMemoryStorage();
  assert.deepEqual(loadStartupPrefs(storage), DEFAULT_STARTUP_PREFS);

  saveStartupPrefs(
    { autoConnectLastDb: true, lastConnectedDbId: 'db-prod', enableHealthCheck: false },
    storage
  );
  assert.deepEqual(loadStartupPrefs(storage), {
    autoConnectLastDb: true,
    lastConnectedDbId: 'db-prod',
    enableHealthCheck: false,
  });

  storage.setItem(STARTUP_PREFS_STORAGE_KEY, '{corrupted json');
  assert.deepEqual(loadStartupPrefs(storage), DEFAULT_STARTUP_PREFS);
});

test('resolveAutoConnectTarget respects toggle, missing DB, placeholder DB, and connected state', () => {
  const placeholder = createEmptyDatabaseProfile();
  const dbHom = makeDb({ id: 'db-hom', alias: 'ERP_HOM', connected: false });
  const dbConnected = makeDb({ id: 'db-conn', alias: 'ERP_CONN', connected: true });
  const list = [placeholder, dbHom, dbConnected];

  // Disabled
  assert.equal(
    resolveAutoConnectTarget(
      { autoConnectLastDb: false, lastConnectedDbId: 'db-hom', enableHealthCheck: true },
      list
    ),
    null
  );

  // Missing ID
  assert.equal(
    resolveAutoConnectTarget(
      { autoConnectLastDb: true, lastConnectedDbId: 'db-missing', enableHealthCheck: true },
      list
    ),
    null
  );

  // Placeholder DB
  assert.equal(
    resolveAutoConnectTarget(
      { autoConnectLastDb: true, lastConnectedDbId: placeholder.id, enableHealthCheck: true },
      list
    ),
    null
  );

  // Already connected DB
  assert.equal(
    resolveAutoConnectTarget(
      { autoConnectLastDb: true, lastConnectedDbId: 'db-conn', enableHealthCheck: true },
      list
    ),
    null
  );

  // Valid unconnected target
  const target = resolveAutoConnectTarget(
    { autoConnectLastDb: true, lastConnectedDbId: 'db-hom', enableHealthCheck: true },
    list
  );
  assert.equal(target?.id, 'db-hom');
  assert.equal(target?.alias, 'ERP_HOM');
});

test('sanitizeLastConnectedDb clears deleted database references and keeps valid ones', () => {
  const dbHom = makeDb({ id: 'db-hom' });
  const dbDev = makeDb({ id: 'db-dev', alias: 'ERP_DEV' });

  const kept = sanitizeLastConnectedDb(
    { autoConnectLastDb: true, lastConnectedDbId: 'db-hom', enableHealthCheck: true },
    [dbHom, dbDev]
  );
  assert.equal(kept.lastConnectedDbId, 'db-hom');

  const cleared = sanitizeLastConnectedDb(
    { autoConnectLastDb: true, lastConnectedDbId: 'db-hom', enableHealthCheck: true },
    [dbDev]
  );
  assert.deepEqual(cleared, {
    autoConnectLastDb: true,
    lastConnectedDbId: null,
    enableHealthCheck: true,
  });
});
