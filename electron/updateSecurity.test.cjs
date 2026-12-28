'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const security = require('./updateSecurity.cjs');

test('accepts only https URLs from GitHub download hosts', () => {
  assert.equal(security.isAllowedDownloadUrl('https://github.com/owner/repo/releases/download/v1/x.exe'), true);
  assert.equal(security.isAllowedDownloadUrl('https://objects.githubusercontent.com/token/x.exe'), true);
  assert.equal(security.isAllowedDownloadUrl('http://github.com/owner/repo/x.exe'), false);
  assert.equal(security.isAllowedDownloadUrl('https://evil.example.com/x.exe'), false);
  assert.equal(security.isAllowedDownloadUrl('file:///C:/Windows/System32/calc.exe'), false);
  assert.equal(security.isAllowedDownloadUrl(''), false);
});

test('isPathInside rejects traversal and sibling directories', () => {
  const base = path.join('C:', 'temp', 'ibforge-updates');
  assert.equal(security.isPathInside(base, path.join(base, 'setup.exe')), true);
  assert.equal(security.isPathInside(base, path.join(base, '..', 'setup.exe')), false);
  assert.equal(security.isPathInside(base, 'C:\\Windows\\System32\\calc.exe'), false);
  assert.equal(security.isPathInside(base, base), false);
});

test('normalizeDigest accepts only sha256 hex from GitHub', () => {
  const hex = 'a'.repeat(64);
  assert.equal(security.normalizeDigest('sha256:' + hex), hex);
  assert.equal(security.normalizeDigest('SHA256:' + hex.toUpperCase()), hex);
  assert.equal(security.normalizeDigest('md5:' + hex), '');
  assert.equal(security.normalizeDigest('sha256:abc'), '');
  assert.equal(security.normalizeDigest(null), '');
});

test('findReleaseAsset requires matching name, digest and trusted URL', () => {
  const digest = 'sha256:' + 'b'.repeat(64);
  const release = {
    assets: [
      {
        name: 'IBForge-Studio-1.10.0-Setup.exe',
        digest,
        size: 123,
        browser_download_url: 'https://github.com/willendary/IBForge-Studio/releases/download/v1.10.0/IBForge-Studio-1.10.0-Setup.exe',
      },
      { name: 'SemDigest.exe', size: 1, browser_download_url: 'https://github.com/w/x/y' },
      { name: 'HostRuim.exe', digest, browser_download_url: 'https://evil.example.com/x.exe' },
    ],
  };

  const asset = security.findReleaseAsset(release, 'IBForge-Studio-1.10.0-Setup.exe');
  assert.equal(asset.digest, 'b'.repeat(64));
  assert.equal(security.findReleaseAsset(release, 'SemDigest.exe'), null);
  assert.equal(security.findReleaseAsset(release, 'HostRuim.exe'), null);
  assert.equal(security.findReleaseAsset(release, 'Inexistente.exe'), null);
});

test('releaseMetadataUrl validates repo and version', () => {
  assert.equal(
    security.releaseMetadataUrl('willendary/IBForge-Studio', '1.10.0'),
    'https://api.github.com/repos/willendary/IBForge-Studio/releases/tags/v1.10.0'
  );
  assert.throws(() => security.releaseMetadataUrl('repo-invalido', '1.10.0'));
  assert.throws(() => security.releaseMetadataUrl('a/b', '1.0.0; rm -rf'));
});

test('versionFromInstallerName extracts the release version', () => {
  assert.equal(security.versionFromInstallerName('IBForge-Studio-1.10.0-Setup.exe'), '1.10.0');
  assert.equal(security.versionFromInstallerName('IBForge-Studio-1.11.2-Portable.exe'), '1.11.2');
  assert.equal(security.versionFromInstallerName('installer.exe'), '');
});

test('sha256File hashes file contents', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ibforge-sha-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'installer.exe');
  fs.writeFileSync(file, 'conteudo do instalador');

  const expected = crypto.createHash('sha256').update('conteudo do instalador').digest('hex');
  assert.equal(await security.sha256File(file), expected);
});

test('sanitizeWindowsInstallDir strips trailing slash and rejects unsafe chars', () => {
  assert.equal(
    security.sanitizeWindowsInstallDir('C:\\Program Files\\IBForge Studio\\'),
    'C:\\Program Files\\IBForge Studio'
  );
  assert.equal(
    security.sanitizeWindowsInstallDir('C:\\Users\\Joao\\AppData\\Local\\Programs\\IBForge Studio'),
    'C:\\Users\\Joao\\AppData\\Local\\Programs\\IBForge Studio'
  );
  assert.equal(security.sanitizeWindowsInstallDir('C:\\'), '');
  assert.equal(security.sanitizeWindowsInstallDir('C:\\Bad"Path'), '');
  assert.equal(security.sanitizeWindowsInstallDir('C:\\Bad\nPath'), '');
  assert.equal(security.sanitizeWindowsInstallDir(''), '');
});

test('resolveInstalledAppDir accepts only installed directories with uninstaller outside temp', () => {
  const existing = new Set(['C:\\Program Files\\IBForge Studio\\Uninstall IBForge Studio.exe']);
  const existsSyncFn = (p) => existing.has(p);

  assert.equal(
    security.resolveInstalledAppDir({
      execPath: 'C:\\Program Files\\IBForge Studio\\IBForge Studio.exe',
      tempDir: 'C:\\Users\\Dev\\AppData\\Local\\Temp',
      existsSyncFn,
    }),
    'C:\\Program Files\\IBForge Studio'
  );

  // Portable exe must never trigger /D=
  assert.equal(
    security.resolveInstalledAppDir({
      execPath: 'C:\\Program Files\\IBForge Studio\\IBForge-Studio-1.20.0-Portable.exe',
      tempDir: 'C:\\Users\\Dev\\AppData\\Local\\Temp',
      existsSyncFn,
    }),
    ''
  );

  // Temp directory must never trigger /D=
  assert.equal(
    security.resolveInstalledAppDir({
      execPath: 'C:\\Users\\Dev\\AppData\\Local\\Temp\\ibforge\\IBForge Studio.exe',
      tempDir: 'C:\\Users\\Dev\\AppData\\Local\\Temp',
      existsSyncFn: () => true,
    }),
    ''
  );

  // Directory without uninstaller (e.g., dev Electron binary) returns ''
  assert.equal(
    security.resolveInstalledAppDir({
      execPath: 'D:\\repo\\node_modules\\electron\\dist\\electron.exe',
      tempDir: 'C:\\Temp',
      existsSyncFn: () => false,
    }),
    ''
  );
});

test('buildInstallerArgs passes --updated, --force-run, /S and unquoted trailing /D=', () => {
  assert.deepEqual(
    security.buildInstallerArgs({
      fileName: 'IBForge-Studio-1.20.1-Setup.exe',
      mode: 'restart',
      installDir: 'C:\\Program Files\\IBForge Studio',
    }),
    {
      args: ['--updated', '--force-run', '/S', '/D=C:\\Program Files\\IBForge Studio'],
      windowsVerbatimArguments: true,
    }
  );

  assert.deepEqual(
    security.buildInstallerArgs({
      fileName: 'IBForge-Studio-1.20.1-Setup.exe',
      mode: 'quit',
      installDir: 'C:\\Program Files\\IBForge Studio',
    }),
    {
      args: ['--updated', '/S', '/D=C:\\Program Files\\IBForge Studio'],
      windowsVerbatimArguments: true,
    }
  );

  assert.deepEqual(
    security.buildInstallerArgs({
      fileName: 'IBForge-Studio-1.20.1-Setup.exe',
      mode: 'restart',
      installDir: '',
    }),
    {
      args: ['--updated', '--force-run', '/S'],
      windowsVerbatimArguments: false,
    }
  );

  // Unsafe installDir is ignored cleanly
  assert.deepEqual(
    security.buildInstallerArgs({
      fileName: 'IBForge-Studio-1.20.1-Setup.exe',
      mode: 'restart',
      installDir: 'C:\\Bad"Dir',
    }),
    {
      args: ['--updated', '--force-run', '/S'],
      windowsVerbatimArguments: false,
    }
  );

  // Portable exe receives no NSIS args
  assert.deepEqual(
    security.buildInstallerArgs({
      fileName: 'IBForge-Studio-1.20.1-Portable.exe',
      mode: 'restart',
      installDir: 'C:\\Program Files\\IBForge Studio',
    }),
    {
      args: [],
      windowsVerbatimArguments: false,
    }
  );
});
