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

const UNINSTALLER_FILENAME = 'Uninstall IBForge Studio.exe';

function isWindowsDrivePath(value) {
  return /^[A-Za-z]:[\\/]/.test(String(value || ''));
}

function sanitizeWindowsInstallDir(rawDir) {
  const value = String(rawDir || '').trim();
  if (!value) return '';
  // Reject quotes and ASCII control chars so NSIS /D=<dir> cannot be truncated or injected.
  if (/["\x00-\x1f\x7f]/.test(value)) return '';
  // Strip trailing separators except for a drive root like "C:\".
  const stripped = value.replace(/[\\/]+$/, '');
  if (!stripped || /^[A-Za-z]:$/.test(stripped)) return '';
  return stripped;
}

function isDirInsideOrEqual(parentDir, targetDir) {
  if (!parentDir || !targetDir) return false;
  const useWin32 = isWindowsDrivePath(parentDir) || isWindowsDrivePath(targetDir);
  const pathImpl = useWin32 ? path.win32 : path;
  const parent = pathImpl.resolve(String(parentDir));
  const target = pathImpl.resolve(String(targetDir));
  const normalizedParent = useWin32 ? parent.toLowerCase() : parent;
  const normalizedTarget = useWin32 ? target.toLowerCase() : target;
  if (normalizedParent === normalizedTarget) return true;
  const relative = pathImpl.relative(normalizedParent, normalizedTarget);
  return relative !== '' && !relative.startsWith('..') && !pathImpl.isAbsolute(relative);
}

function resolveInstalledAppDir({ execPath, tempDir, existsSyncFn } = {}) {
  const rawExec = String(execPath || '').trim();
  if (!rawExec) return '';
  const useWin32 = isWindowsDrivePath(rawExec);
  const pathImpl = useWin32 ? path.win32 : path;
  const baseName = pathImpl.basename(rawExec);
  if (/portable/i.test(baseName)) return '';

  const execDir = sanitizeWindowsInstallDir(pathImpl.dirname(rawExec));
  if (!execDir) return '';
  if (tempDir && isDirInsideOrEqual(tempDir, execDir)) return '';

  const checkExists = typeof existsSyncFn === 'function' ? existsSyncFn : fs.existsSync;
  const uninstallerPath = pathImpl.join(execDir, UNINSTALLER_FILENAME);
  if (!checkExists(uninstallerPath)) return '';

  return execDir;
}

function buildInstallerArgs({ fileName, mode, installDir } = {}) {
  const safeName = path.basename(String(fileName || ''));
  // Portable builds have no NSIS assisted installer switches.
  if (!/setup/i.test(safeName)) {
    return { args: [], windowsVerbatimArguments: false };
  }

  // NSIS assisted installer (oneClick: false):
  // - --updated: treats this as an in-place upgrade (graceful app wait, keeps shortcuts & app data).
  // - --force-run: required with /S + oneClick: false so installSection.nsh relaunches the app.
  // - /S: silent install without wizard.
  // - /D=<dir>: must be the LAST argument and unquoted per NSIS contract.
  const args = ['--updated'];
  if (mode !== 'quit') {
    args.push('--force-run');
  }
  args.push('/S');

  const safeDir = sanitizeWindowsInstallDir(installDir);
  if (safeDir) {
    args.push('/D=' + safeDir);
    return { args, windowsVerbatimArguments: true };
  }

  return { args, windowsVerbatimArguments: false };
}

module.exports = {
  OFFICIAL_GITHUB_REPO,
  ALLOWED_DOWNLOAD_HOSTS,
  UNINSTALLER_FILENAME,
  isAllowedDownloadUrl,
  isPathInside,
  sha256File,
  normalizeDigest,
  findReleaseAsset,
  releaseMetadataUrl,
  versionFromInstallerName,
  sanitizeWindowsInstallDir,
  resolveInstalledAppDir,
  buildInstallerArgs,
};
