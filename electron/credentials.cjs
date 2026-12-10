'use strict';

const fs = require('fs');
const path = require('path');

/**
 * Credential store for saved Firebird passwords.
 *
 * Passwords are only ever persisted through Electron safeStorage (Windows:
 * DPAPI, bound to the current Windows user). There is intentionally no
 * Base64/plaintext fallback: when safeStorage is unavailable the password is
 * not written and the caller gets an explicit error instead.
 *
 * Legacy `b64:` entries written by older versions are discarded on read; the
 * user is told to type the password again and it is saved securely. Entries
 * that can no longer be decrypted (another Windows user or machine, corrupt
 * file) are treated as absent, never as an error.
 */

const SECURE_PREFIX = 'dpapi:';
const LEGACY_INSECURE_PREFIX = 'b64:';
const UNSAFE_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function secureStorageAvailable(safeStorage) {
  try {
    return Boolean(safeStorage && safeStorage.isEncryptionAvailable());
  } catch {
    return false;
  }
}

function encryptSecret(safeStorage, plain) {
  if (!plain) return '';
  if (!secureStorageAvailable(safeStorage)) return '';
  return `${SECURE_PREFIX}${safeStorage.encryptString(String(plain)).toString('base64')}`;
}

function decryptSecret(safeStorage, encoded) {
  if (!encoded || typeof encoded !== 'string') return '';
  if (!encoded.startsWith(SECURE_PREFIX)) return '';
  if (!secureStorageAvailable(safeStorage)) return '';
  try {
    return safeStorage.decryptString(
      Buffer.from(encoded.slice(SECURE_PREFIX.length), 'base64')
    );
  } catch {
    return '';
  }
}

function isLegacyInsecureEntry(entry) {
  return Boolean(
    entry &&
      typeof entry.passwordEnc === 'string' &&
      entry.passwordEnc.startsWith(LEGACY_INSECURE_PREFIX)
  );
}

function createCredentialsStore({ safeStorage, filePath }) {
  function readRaw() {
    try {
      if (!fs.existsSync(filePath)) return {};
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  function writeRaw(store) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(store, null, 2), 'utf-8');
    try {
      fs.chmodSync(filePath, 0o600);
    } catch {
      // Windows ACLs from the user profile already restrict access; chmod is best effort.
    }
  }

  function load() {
    const store = readRaw();
    const discarded = [];
    for (const [id, entry] of Object.entries(store)) {
      if (isLegacyInsecureEntry(entry)) {
        delete store[id];
        discarded.push(id);
      }
    }
    if (discarded.length > 0) writeRaw(store);
    return { store, discarded };
  }

  function normalizeId(id) {
    const cleanId = String(id || '').trim();
    if (!cleanId || UNSAFE_OBJECT_KEYS.has(cleanId)) return '';
    return cleanId;
  }

  function save(id, { username, role, password } = {}) {
    const cleanId = normalizeId(id);
    if (!cleanId) return { ok: false, error: 'ID do banco inválido.' };

    const plain = String(password || '');
    if (plain && !secureStorageAvailable(safeStorage)) {
      return {
        ok: false,
        error:
          'Armazenamento seguro indisponível neste computador. A senha não foi salva; ela será pedida a cada conexão.',
      };
    }

    const { store } = load();
    store[cleanId] = {
      username: String(username || 'SYSDBA').trim().toUpperCase(),
      role: role ? String(role).trim() : '',
      passwordEnc: encryptSecret(safeStorage, plain),
      updatedAt: new Date().toISOString(),
    };
    writeRaw(store);
    return { ok: true };
  }

  function get(id) {
    const cleanId = normalizeId(id);
    if (!cleanId) return { ok: true, hasPassword: false, discardedLegacy: false };

    const { store, discarded } = load();
    const discardedLegacy = discarded.includes(cleanId);
    const entry = store[cleanId];
    if (!entry || !entry.passwordEnc) {
      return { ok: true, hasPassword: false, discardedLegacy };
    }
    const password = decryptSecret(safeStorage, entry.passwordEnc);
    if (!password) {
      return { ok: true, hasPassword: false, discardedLegacy };
    }
    return {
      ok: true,
      hasPassword: true,
      username: entry.username || 'SYSDBA',
      role: entry.role || undefined,
      password,
      discardedLegacy: false,
    };
  }

  function remove(id) {
    const cleanId = normalizeId(id);
    if (!cleanId) return { ok: true };
    const { store } = load();
    if (Object.prototype.hasOwnProperty.call(store, cleanId)) {
      delete store[cleanId];
      writeRaw(store);
    }
    return { ok: true };
  }

  return { save, get, remove };
}

module.exports = {
  createCredentialsStore,
  encryptSecret,
  decryptSecret,
  secureStorageAvailable,
  SECURE_PREFIX,
  LEGACY_INSECURE_PREFIX,
};
