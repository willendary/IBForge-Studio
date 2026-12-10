'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  createCredentialsStore,
  LEGACY_INSECURE_PREFIX,
  SECURE_PREFIX,
} = require('./credentials.cjs');

function fakeSafeStorage(available = true) {
  return {
    isEncryptionAvailable: () => available,
    encryptString: (plain) => Buffer.from(`enc:${plain}`, 'utf-8'),
    decryptString: (buffer) => {
      const value = buffer.toString('utf-8');
      if (!value.startsWith('enc:')) throw new Error('invalid ciphertext');
      return value.slice(4);
    },
  };
}

function makeStore(t, safeStorage = fakeSafeStorage()) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ibforge-cred-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const filePath = path.join(dir, 'credentials.json');
  return { dir, filePath, store: createCredentialsStore({ safeStorage, filePath }) };
}

test('saves password encrypted and reads it back', (t) => {
  const { filePath, store } = makeStore(t);

  assert.deepEqual(store.save('db-1', { username: 'sysdba', password: 'masterkey', role: 'RDB$ADMIN' }), {
    ok: true,
  });

  const raw = fs.readFileSync(filePath, 'utf-8');
  assert.match(raw, new RegExp(`"passwordEnc": "${SECURE_PREFIX}`));
  assert.doesNotMatch(raw, /masterkey/);

  const result = store.get('db-1');
  assert.equal(result.ok, true);
  assert.equal(result.hasPassword, true);
  assert.equal(result.username, 'SYSDBA');
  assert.equal(result.role, 'RDB$ADMIN');
  assert.equal(result.password, 'masterkey');
});

test('refuses to persist password when secure storage is unavailable', (t) => {
  const { filePath, store } = makeStore(t, fakeSafeStorage(false));

  const result = store.save('db-1', { username: 'SYSDBA', password: 'masterkey' });

  assert.equal(result.ok, false);
  assert.match(result.error, /Armazenamento seguro indisponível/);
  assert.equal(fs.existsSync(filePath), false);
});

test('discards legacy base64 password instead of treating it as encryption', (t) => {
  const { filePath, store } = makeStore(t);
  fs.writeFileSync(
    filePath,
    JSON.stringify({
      'db-legado': {
        username: 'SYSDBA',
        passwordEnc: `${LEGACY_INSECURE_PREFIX}${Buffer.from('masterkey', 'utf-8').toString('base64')}`,
        updatedAt: new Date().toISOString(),
      },
      'db-ok': {
        username: 'SYSDBA',
        passwordEnc: `${SECURE_PREFIX}${Buffer.from('enc:segredo', 'utf-8').toString('base64')}`,
      },
    }),
    'utf-8'
  );

  const discarded = store.get('db-legado');
  assert.equal(discarded.hasPassword, false);
  assert.equal(discarded.discardedLegacy, true);

  const kept = store.get('db-ok');
  assert.equal(kept.hasPassword, true);
  assert.equal(kept.password, 'segredo');

  const raw = fs.readFileSync(filePath, 'utf-8');
  assert.doesNotMatch(raw, new RegExp(LEGACY_INSECURE_PREFIX));
});

test('treats undecryptable entries as absent', (t) => {
  const { filePath, store } = makeStore(t);
  fs.writeFileSync(
    filePath,
    JSON.stringify({ 'db-1': { passwordEnc: `${SECURE_PREFIX}${Buffer.from('lixo', 'utf-8').toString('base64')}` } }),
    'utf-8'
  );

  const result = store.get('db-1');
  assert.equal(result.ok, true);
  assert.equal(result.hasPassword, false);
});

test('removes saved credentials', (t) => {
  const { filePath, store } = makeStore(t);
  store.save('db-1', { username: 'SYSDBA', password: 'masterkey' });

  assert.deepEqual(store.remove('db-1'), { ok: true });
  assert.equal(store.get('db-1').hasPassword, false);
  assert.deepEqual(JSON.parse(fs.readFileSync(filePath, 'utf-8')), {});
});

test('rejects empty and prototype-polluting ids', (t) => {
  const { filePath, store } = makeStore(t);

  assert.equal(store.save('', { password: 'x' }).ok, false);
  assert.equal(store.save('__proto__', { password: 'x' }).ok, false);
  assert.equal(fs.existsSync(filePath), false);
});
