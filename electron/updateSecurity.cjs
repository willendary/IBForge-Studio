'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

/**
 * Trust rules for the auto-updater.
 *
 * The renderer is untrusted: it may be compromised by injected content. The
 * main process must therefore decide by itself where an update comes from and
 * which bytes are expected. The only accepted source is a GitHub release of the
 * official repository, and the installer is only executed after its SHA-256
 * matches the digest published by the GitHub API.
 */

const OFFICIAL_GITHUB_REPO = 'willendary/IBForge-Studio';

const ALLOWED_DOWNLOAD_HOSTS = new Set([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
]);

const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;
const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

function parseHttpsUrl(raw) {
  try {
    const parsed = new URL(String(raw || ''));
    if (parsed.protocol !== 'https:') return null;
    return parsed;
  } catch {
    return null;
  }
}

function isAllowedDownloadUrl(raw) {
  const parsed = parseHttpsUrl(raw);
  return Boolean(parsed && ALLOWED_DOWNLOAD_HOSTS.has(parsed.hostname.toLowerCase()));
}

function isPathInside(parentDir, targetPath) {
  if (!parentDir || !targetPath) return false;
  const parent = path.resolve(String(parentDir));
  const target = path.resolve(String(targetPath));
  const relative = path.relative(parent, target);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('error', reject);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

function normalizeDigest(digest) {
  const text = String(digest || '').trim().toLowerCase();
  if (!text.startsWith('sha256:')) return '';
  const hex = text.slice('sha256:'.length);
  return /^[a-f0-9]{64}$/.test(hex) ? hex : '';
}

function findReleaseAsset(release, fileName) {
  const assets = release && Array.isArray(release.assets) ? release.assets : [];
  const safeName = path.basename(String(fileName || ''));
  if (!safeName) return null;
  const asset = assets.find((item) => item && String(item.name) === safeName);
  if (!asset) return null;
  const digest = normalizeDigest(asset.digest);
  const url = String(asset.browser_download_url || '');
  if (!digest || !isAllowedDownloadUrl(url)) return null;
  return {
    name: safeName,
    url,
    digest,
    size: Number(asset.size) || 0,
  };
}

function releaseMetadataUrl(repo, version) {
  const cleanRepo = String(repo || '').trim();
  if (!REPO_PATTERN.test(cleanRepo)) {
    throw new Error('Repositório de atualização inválido.');
  }
  const cleanVersion = String(version || '').trim().replace(/^v/i, '');
  if (!VERSION_PATTERN.test(cleanVersion)) {
    throw new Error('Versão de atualização inválida.');
  }
  return 'https://api.github.com/repos/' + cleanRepo + '/releases/tags/v' + cleanVersion;
}

function versionFromInstallerName(fileName) {
  const match = String(fileName || '').match(/(\d+\.\d+\.\d+)/);
  return match ? match[1] : '';
}

module.exports = {
  OFFICIAL_GITHUB_REPO,
  ALLOWED_DOWNLOAD_HOSTS,
  isAllowedDownloadUrl,
  isPathInside,
  sha256File,
  normalizeDigest,
  findReleaseAsset,
  releaseMetadataUrl,
  versionFromInstallerName,
};
