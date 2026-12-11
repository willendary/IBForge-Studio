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
