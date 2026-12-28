const { app, BrowserWindow, Menu, ipcMain, nativeImage, safeStorage, dialog, shell, screen } = require('electron');
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const firebirdEngine = require('./firebirdEngine.cjs');
const { createCredentialsStore } = require('./credentials.cjs');
const ibexpertConfig = require('./ibexpertConfig.cjs');
const { readIbexpertSource } = require('./ibexpertSource.cjs');
const {
  OFFICIAL_GITHUB_REPO,
  isAllowedDownloadUrl,
  isPathInside,
  sha256File,
  findReleaseAsset,
  releaseMetadataUrl,
  versionFromInstallerName,
  resolveInstalledAppDir,
  buildInstallerArgs,
} = require('./updateSecurity.cjs');
const { createTelemetryClient, loadBundledTelemetryConfig } = require('./telemetry.cjs');
const { parseFileArgFromArgv } = require('./fileAssociation.cjs');
const { createLogger } = require('./logger.cjs');
const { createAiProvider } = require('./aiProvider.cjs');

let mainWindow = null;
let splashWindow = null;
let splashShownAt = null;
let splashReadyPromise = null;
let localServer = null;
let telemetryClient = null;
let appLogger = null;
let aiProvider = null;
let pendingOpenFile = parseFileArgFromArgv(process.argv);
const approvedSqlPaths = new Set();

function rememberApprovedPath(filePath) {
  if (!filePath) return;
  try {
    approvedSqlPaths.add(path.resolve(String(filePath)));
  } catch {
    // ignore
  }
}

if (pendingOpenFile && pendingOpenFile.filePath) {
  rememberApprovedPath(pendingOpenFile.filePath);
}

// Ensure single instance & route OS file-association double-clicks to the active window (#55)
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, commandLine) => {
    const incoming = parseFileArgFromArgv(commandLine);
    if (incoming) {
      pendingOpenFile = incoming;
      rememberApprovedPath(incoming.filePath);
      if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
        mainWindow.webContents.send('ibforge:open-file-event', incoming);
      }
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

function getAppIcon() {
  const candidates = [
    path.resolve(__dirname, 'assets', 'icon.ico'),
    path.resolve(__dirname, 'assets', 'icon.png'),
  ].map((p) => p.replace('app.asar', 'app.asar.unpacked'));

  for (const file of candidates) {
    if (fs.existsSync(file)) {
      const img = nativeImage.createFromPath(file);
      if (!img.isEmpty()) return img;
    }
  }
  const fallbackPng = path.resolve(__dirname, 'assets', 'icon.png');
  if (fs.existsSync(fallbackPng)) {
    const img = nativeImage.createFromPath(fallbackPng);
    if (!img.isEmpty()) return img;
  }
  return undefined;
}

function createSplashWindow() {
  const appIcon = getAppIcon();
  splashWindow = new BrowserWindow({
    width: 560,
    height: 370,
    frame: false,
    transparent: true,
    resizable: false,
    movable: true,
    center: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    icon: appIcon,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  const splashPath = path.join(__dirname, 'splash.html');
  splashWindow.loadFile(splashPath, { query: { v: app.getVersion() } });

  splashShownAt = null;
  let resolveSplashReady = () => {};
  splashReadyPromise = new Promise((resolve) => {
    resolveSplashReady = resolve;
  });

  const splashReadyFallback = setTimeout(() => {
    if (!splashShownAt) splashShownAt = Date.now();
    resolveSplashReady();
  }, 2500);

  splashWindow.once('ready-to-show', () => {
    clearTimeout(splashReadyFallback);
    if (splashWindow && !splashWindow.isDestroyed()) {
      splashWindow.show();
      splashShownAt = Date.now();
      splashWindow.webContents
        .executeJavaScript('window.__startSplash && window.__startSplash()')
        .catch(() => {});
    } else {
      splashShownAt = Date.now();
    }
    resolveSplashReady();
  });

  splashWindow.on('closed', () => {
    clearTimeout(splashReadyFallback);
    splashWindow = null;
    resolveSplashReady();
  });

  return splashWindow;
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

function getWorkspaceFilePath() {
  const dir = path.join(app.getPath('userData'), 'data');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return path.join(dir, 'workspace.json');
}

function getCredentialsFilePath() {
  const dir = path.join(app.getPath('userData'), 'data');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return path.join(dir, 'credentials.json');
}

let credentialsStoreInstance = null;
function getCredentialsStore() {
  if (!credentialsStoreInstance) {
    credentialsStoreInstance = createCredentialsStore({
      safeStorage,
      filePath: getCredentialsFilePath(),
    });
  }
  return credentialsStoreInstance;
}

function getIbexpertImportStateFilePath() {
  const dir = path.join(app.getPath('userData'), 'data');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return path.join(dir, 'ibexpert-import.json');
}

function readIbexpertImportState() {
  try {
    const raw = fs.readFileSync(getIbexpertImportStateFilePath(), 'utf-8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return { done: false };
    const importedCount = Number(parsed.importedCount);
    const stateVersion = Number(parsed.stateVersion);
    return {
      done: Boolean(parsed.done),
      stateVersion: Number.isFinite(stateVersion) ? Math.trunc(stateVersion) : 0,
      completedAt: typeof parsed.completedAt === 'string' ? parsed.completedAt : undefined,
      sourcePath: typeof parsed.sourcePath === 'string' ? parsed.sourcePath : undefined,
      importedCount: Number.isFinite(importedCount) ? Math.max(0, Math.trunc(importedCount)) : 0,
    };
  } catch {
    return { done: false };
  }
}

function writeIbexpertImportState(payload) {
  const state = {
    stateVersion: 3,
    done: Boolean(payload && payload.done),
    completedAt: new Date().toISOString(),
    sourcePath: payload && typeof payload.sourcePath === 'string' ? payload.sourcePath : '',
    importedCount: Math.max(0, Math.trunc(Number(payload && payload.importedCount) || 0)),
  };
  const stateFile = getIbexpertImportStateFilePath();
  const tmpFile = `${stateFile}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(state, null, 2), 'utf-8');
  fs.renameSync(tmpFile, stateFile);
  return state;
}

function registerIbexpertIpc() {
  let lastIbexpertRegistrations = [];

  ipcMain.handle('ibforge:ibexpert-scan', async () => {
    try {
      const result = await readIbexpertSource({
        appDataPath: app.getPath('appData'),
      });
      lastIbexpertRegistrations = Array.isArray(result.databases) ? result.databases : [];
      return {
        ok: true,
        available: Boolean(result.available),
        supported: Boolean(result.supported),
        configPath: result.configPath || null,
        reason: result.reason,
        sourceType: result.sourceType || 'none',
        databases: lastIbexpertRegistrations.map(({ password: _password, ...publicEntry }) => publicEntry),
      };
    } catch (err) {
      return {
        ok: false,
        available: false,
        supported: false,
        configPath: null,
        databases: [],
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });

  ipcMain.handle('ibforge:ibexpert-save-credentials', async (_event, payload) => {
    try {
      const items = Array.isArray(payload && payload.items) ? payload.items.slice(0, 5000) : [];
      if (items.length === 0) return { ok: true, saved: 0, failed: 0 };
      if (lastIbexpertRegistrations.length === 0) {
        const refreshed = await readIbexpertSource({
          appDataPath: app.getPath('appData'),
        });
        lastIbexpertRegistrations = Array.isArray(refreshed.databases)
          ? refreshed.databases
          : [];
      }
      const bySourceId = new Map(
        lastIbexpertRegistrations.map((db) => [String(db.sourceId), db])
      );
      const credentialsStore = getCredentialsStore();
      let saved = 0;
      let failed = 0;

      for (const item of items) {
        const dbId = item && typeof item.dbId === 'string' ? item.dbId.trim() : '';
        const sourceId = item && item.sourceId !== undefined ? String(item.sourceId) : '';
        const registration = bySourceId.get(sourceId);
        if (!dbId || !registration || !registration.password) continue;
        const result = credentialsStore.save(dbId, {
          username: registration.username,
          role: registration.role,
          password: registration.password,
        });
        if (result && result.ok) saved++;
        else failed++;
      }
      return { ok: true, saved, failed };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle('ibforge:ibexpert-get-auto-import-state', () => {
    try {
      return { ok: true, ...readIbexpertImportState() };
    } catch (err) {
      return { ok: false, done: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle('ibforge:ibexpert-set-auto-import-state', (_event, payload) => {
    try {
      return { ok: true, state: writeIbexpertImportState(payload) };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });
}

function registerCredentialsIpc() {
  const credentialsStore = getCredentialsStore();

  ipcMain.handle('ibforge:cred-save', (_event, payload) => {
    try {
      return credentialsStore.save(payload?.id, {
        username: payload?.username,
        role: payload?.role,
        password: payload?.password,
      });
    } catch (err) {
      return errorPayload(err);
    }
  });

  ipcMain.handle('ibforge:cred-get', (_event, dbId) => {
    try {
      return credentialsStore.get(dbId);
    } catch (err) {
      return errorPayload(err);
    }
  });

  ipcMain.handle('ibforge:cred-delete', (_event, dbId) => {
    try {
      return credentialsStore.remove(dbId);
    } catch (err) {
      return errorPayload(err);
    }
  });
}

const MAX_SQL_FILE_BYTES = 20 * 1024 * 1024; // 20 MB guard

function isForbiddenWritePath(resolvedPath) {
  const updatesDir = getUpdatesTempDir();
  const userDataDir = app.getPath('userData');
  return isPathInside(updatesDir, resolvedPath) || isPathInside(userDataDir, resolvedPath);
}

function registerSqlFileIpc() {
  ipcMain.handle('ibforge:get-pending-open-file', () => {
    const current = pendingOpenFile;
    pendingOpenFile = null;
    return current || null;
  });

  ipcMain.handle('ibforge:file-open-sql', async (_event, defaultPath) => {
    try {
      const targetWin = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
      const result = await dialog.showOpenDialog(targetWin, {
        title: 'Abrir arquivo SQL',
        defaultPath: defaultPath ? String(defaultPath) : undefined,
        filters: [
          { name: 'Scripts SQL (*.sql, *.ddl, *.psql)', extensions: ['sql', 'ddl', 'psql'] },
          { name: 'Arquivos de texto (*.txt)', extensions: ['txt'] },
          { name: 'Todos os arquivos (*.*)', extensions: ['*'] },
        ],
        properties: ['openFile'],
      });
      if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
        return { ok: true, canceled: true };
      }
      const filePath = result.filePaths[0];
      rememberApprovedPath(filePath);
      const stat = fs.statSync(filePath);
      if (stat.size > MAX_SQL_FILE_BYTES) {
        return { ok: false, error: 'Arquivo SQL excede o limite de 20 MB.' };
      }
      const buf = fs.readFileSync(filePath);
      return {
        ok: true,
        canceled: false,
        filePath,
        fileName: path.basename(filePath),
        base64: buf.toString('base64'),
      };
    } catch (err) {
      return errorPayload(err);
    }
  });

  ipcMain.handle('ibforge:file-read-sql', async (_event, targetPath) => {
    try {
      const filePath = String(targetPath || '').trim();
      if (!filePath) return { ok: false, error: 'Caminho de arquivo inválido.' };
      const resolved = path.resolve(filePath);
      if (!approvedSqlPaths.has(resolved)) {
        return {
          ok: false,
          error: 'Leitura direta recusada por segurança. Abra o arquivo através do diálogo do sistema.',
        };
      }
      if (!fs.existsSync(resolved)) {
        return { ok: false, error: 'Arquivo não encontrado no disco.' };
      }
      const stat = fs.statSync(resolved);
      if (!stat.isFile()) {
        return { ok: false, error: 'O caminho selecionado não é um arquivo.' };
      }
      if (stat.size > MAX_SQL_FILE_BYTES) {
        return { ok: false, error: 'Arquivo SQL excede o limite de 20 MB.' };
      }
      const buf = fs.readFileSync(resolved);
      return {
        ok: true,
        filePath: resolved,
        fileName: path.basename(resolved),
        base64: buf.toString('base64'),
      };
    } catch (err) {
      return errorPayload(err);
    }
  });

  ipcMain.handle('ibforge:file-save-sql', async (_event, payload) => {
    try {
      const filePath = String(payload?.filePath || '').trim();
      const base64 = String(payload?.base64 || '');
      if (!filePath) return { ok: false, error: 'Caminho de arquivo inválido.' };
      const resolved = path.resolve(filePath);
      if (!approvedSqlPaths.has(resolved)) {
        return {
          ok: false,
          error: 'Gravação recusada: utilize "Salvar Como" para autorizar este destino.',
        };
      }
      if (isForbiddenWritePath(resolved)) {
        return {
          ok: false,
          error: 'Gravação bloqueada em diretórios internos protegidos do IBForge Studio.',
        };
      }
      const buf = Buffer.from(base64, 'base64');
      fs.writeFileSync(resolved, buf);
      return {
        ok: true,
        canceled: false,
        filePath: resolved,
        fileName: path.basename(resolved),
      };
    } catch (err) {
      return errorPayload(err);
    }
  });

  ipcMain.handle('ibforge:file-save-sql-as', async (_event, payload) => {
    try {
      const targetWin = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
      const defaultPath = payload?.defaultPath ? String(payload.defaultPath) : 'consulta.sql';
      const base64 = String(payload?.base64 || '');
      const result = await dialog.showSaveDialog(targetWin, {
        title: 'Salvar arquivo SQL como...',
        defaultPath,
        filters: [
          { name: 'Script SQL (*.sql)', extensions: ['sql'] },
          { name: 'Arquivo de texto (*.txt)', extensions: ['txt'] },
          { name: 'Todos os arquivos (*.*)', extensions: ['*'] },
        ],
      });
      if (result.canceled || !result.filePath) {
        return { ok: true, canceled: true };
      }
      const resolved = path.resolve(result.filePath);
      if (isForbiddenWritePath(resolved)) {
        return {
          ok: false,
          error: 'Não é permitido salvar scripts dentro de pastas internas do sistema.',
        };
      }
      rememberApprovedPath(resolved);
      const buf = Buffer.from(base64, 'base64');
      fs.writeFileSync(resolved, buf);
      return {
        ok: true,
        canceled: false,
        filePath: resolved,
        fileName: path.basename(resolved),
      };
    } catch (err) {
      return errorPayload(err);
    }
  });

  ipcMain.handle('ibforge:export-git-bundle', async (_event, payload) => {
    try {
      const targetWin = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
      const files = Array.isArray(payload?.files) ? payload.files : [];
      if (files.length === 0) {
        return { ok: false, error: 'Nenhum objeto DDL disponível para exportar.' };
      }
      const picked = await dialog.showOpenDialog(targetWin, {
        title: 'Selecionar pasta destino para exportação Git-per-Object',
        properties: ['openDirectory', 'createDirectory'],
      });
      if (picked.canceled || !picked.filePaths || picked.filePaths.length === 0) {
        return { ok: true, canceled: true };
      }
      const rootDir = path.resolve(picked.filePaths[0]);
      if (isForbiddenWritePath(rootDir)) {
        return { ok: false, error: 'Pasta protegida não pode ser utilizada como destino.' };
      }
      let written = 0;
      for (const item of files) {
        const rel = String(item?.path || '').replace(/\\/g, '/').replace(/^\/+/, '');
        if (!rel || rel.includes('..')) continue;
        const dest = path.resolve(rootDir, rel);
        if (!isPathInside(rootDir, dest)) continue;
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, String(item?.content || ''), 'utf-8');
        written++;
      }
      if (payload?.readmeContent) {
        const readmeDest = path.resolve(rootDir, 'README.md');
        if (isPathInside(rootDir, readmeDest)) {
          fs.writeFileSync(readmeDest, String(payload.readmeContent), 'utf-8');
          written++;
        }
      }
      if (appLogger) {
        appLogger.info('git-export', `Exported ${written} DDL files to folder`, { written });
      }
      return { ok: true, canceled: false, directory: rootDir, written };
    } catch (err) {
      return errorPayload(err);
    }
  });
}

function fetchJsonHttps(urlStr) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      urlStr,
      {
        headers: {
          'User-Agent': `IBForge-Studio/${app.getVersion()}`,
          Accept: 'application/vnd.github+json',
        },
      },
      (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          fetchJsonHttps(res.headers.location).then(resolve).catch(reject);
          return;
        }
        let body = '';
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => {
          if (res.statusCode && res.statusCode >= 400) {
            reject(new Error(`GitHub API HTTP ${res.statusCode}`));
            return;
          }
          try {
            resolve(JSON.parse(body));
          } catch (err) {
            reject(err);
          }
        });
      }
    );
    req.on('error', reject);
  });
}

function downloadFileWithProgress(urlStr, destPath, onProgress, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 6) {
      reject(new Error('Muitos redirecionamentos durante o download da atualização.'));
      return;
    }
    if (!isAllowedDownloadUrl(urlStr)) {
      reject(new Error('Origem de download não permitida.'));
      return;
    }
    const partPath = `${destPath}.part`;
    const cleanupPart = () => {
      try {
        if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
      } catch {
        // ignore
      }
    };
    const client = urlStr.startsWith('https') ? https : http;
    const req = client.get(
      urlStr,
      { headers: { 'User-Agent': `IBForge-Studio/${app.getVersion()}` } },
      (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          const nextUrl = new URL(res.headers.location, urlStr).toString();
          downloadFileWithProgress(nextUrl, destPath, onProgress, redirects + 1)
            .then(resolve)
            .catch(reject);
          return;
        }
        if (res.statusCode && res.statusCode >= 400) {
          res.resume();
          reject(new Error(`Falha no download (HTTP ${res.statusCode})`));
          return;
        }
        const totalBytes = Number(res.headers['content-length'] || 0);
        let transferredBytes = 0;
        let lastEmitAt = 0;
        const fileStream = fs.createWriteStream(partPath);
        res.on('data', (chunk) => {
          transferredBytes += chunk.length;
          const now = Date.now();
          if (now - lastEmitAt >= 120) {
            lastEmitAt = now;
            const percent =
              totalBytes > 0 ? Math.min(99, Math.round((transferredBytes / totalBytes) * 100)) : 50;
            onProgress({ percent, transferredBytes, totalBytes });
          }
        });
        res.on('error', (err) => {
          fileStream.destroy();
          cleanupPart();
          reject(err);
        });
        res.pipe(fileStream);
        fileStream.on('finish', () => {
          fileStream.close((closeErr) => {
            if (closeErr) {
              cleanupPart();
              reject(closeErr);
              return;
            }
            if (totalBytes > 0 && transferredBytes < totalBytes) {
              cleanupPart();
              reject(new Error('Download interrompido antes de concluir. Tente novamente.'));
              return;
            }
            try {
              if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
              fs.renameSync(partPath, destPath);
              onProgress({
                percent: 100,
                transferredBytes,
                totalBytes: totalBytes || transferredBytes,
              });
              resolve(destPath);
            } catch (renameErr) {
              cleanupPart();
              reject(renameErr);
            }
          });
        });
        fileStream.on('error', (err) => {
          cleanupPart();
          reject(err);
        });
      }
    );
    req.on('error', (err) => {
      cleanupPart();
      reject(err);
    });
  });
}

function getUpdatesTempDir() {
  return path.join(app.getPath('temp'), 'ibforge-updates');
}

function compareSemverTuple(a, b) {
  const pa = String(a || '0.0.0').replace(/^v/i, '').split('.').map((x) => parseInt(x, 10) || 0);
  const pb = String(b || '0.0.0').replace(/^v/i, '').split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

function sanitizeInstallerName(fileName) {
  return path.basename(String(fileName || 'IBForge-Studio-Update.exe')).replace(/[^A-Za-z0-9._-]/g, '_');
}

function cleanupOldUpdateInstallers(keepFileName = '') {
  try {
    const dir = getUpdatesTempDir();
    if (!fs.existsSync(dir)) return;
    const currentVersion = app.getVersion();
    for (const entry of fs.readdirSync(dir)) {
      if (keepFileName && entry === keepFileName) continue;
      const fullPath = path.join(dir, entry);
      try {
        if (!fs.statSync(fullPath).isFile()) continue;
        // Always clean stale partial downloads (.part)
        if (entry.endsWith('.part')) {
          if (!keepFileName || entry !== `${keepFileName}.part`) {
            fs.unlinkSync(fullPath);
          }
          continue;
        }
        // Keep cached newer installers when cleaning up on startup without explicit keepFileName
        if (!keepFileName) {
          const verMatch = entry.match(/(\d+\.\d+\.\d+)/);
          if (verMatch && compareSemverTuple(verMatch[1], currentVersion) > 0) {
            continue;
          }
        }
        fs.unlinkSync(fullPath);
      } catch {
        // Ignore files that may still be locked by an active installer process
      }
    }
  } catch {
    // Ignore cleanup errors
  }
}

let activeUpdateDownload = {
  status: 'IDLE',
  version: '',
  fileName: '',
  filePath: '',
  percent: 0,
  transferredBytes: 0,
  totalBytes: 0,
  error: '',
};
let activeUpdateDownloadPromise = null;

function broadcastUpdateDownloadState() {
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
    mainWindow.webContents.send('ibforge:update-progress', { ...activeUpdateDownload });
  }
}

function findCachedInstaller(fileName, expectedSize) {
  if (!fileName) return null;
  const safeName = sanitizeInstallerName(fileName);
  const destPath = path.join(getUpdatesTempDir(), safeName);
  try {
    if (!fs.existsSync(destPath)) return null;
    const stat = fs.statSync(destPath);
    if (!stat.isFile() || stat.size <= 0) return null;
    if (expectedSize && Number(expectedSize) > 0 && stat.size !== Number(expectedSize)) {
      return null;
    }
    return { safeName, destPath, size: stat.size };
  } catch {
    return null;
  }
}

const verifiedUpdateFiles = new Map();

async function resolveOfficialUpdateAsset(fileName, version) {
  const cleanVersion = String(version || '').trim() || versionFromInstallerName(fileName);
  const metadataUrl = cleanVersion
    ? releaseMetadataUrl(OFFICIAL_GITHUB_REPO, cleanVersion)
    : 'https://api.github.com/repos/' + OFFICIAL_GITHUB_REPO + '/releases/latest';
  const release = await fetchJsonHttps(metadataUrl);
  const asset = findReleaseAsset(release, fileName);
  if (!asset) {
    throw new Error(
      'Instalador não encontrado no release oficial (ou release sem digest SHA-256 publicado).'
    );
  }
  return asset;
}

async function verifyInstallerDigest(filePath, asset) {
  const actual = await sha256File(filePath);
  if (actual !== asset.digest) {
    throw new Error(
      'O instalador não confere com o release oficial. Arquivo descartado por segurança.'
    );
  }
  verifiedUpdateFiles.set(path.resolve(filePath), asset.digest);
  return actual;
}

function registerUpdaterIpc() {
  ipcMain.handle('ibforge:get-version', () => app.getVersion());

  ipcMain.handle('ibforge:check-update', async () => {
    try {
      const release = await fetchJsonHttps(
        `https://api.github.com/repos/${OFFICIAL_GITHUB_REPO}/releases/latest`
      );
      return { ok: true, release };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Erro ao consultar GitHub Releases.' };
    }
  });

  ipcMain.handle('ibforge:get-update-download-state', (_event, query = {}) => {
    const reqName = query && query.fileName ? sanitizeInstallerName(query.fileName) : '';
    const reqVersion = query && query.version ? String(query.version) : '';
    const reqSize = query && query.expectedSize ? Number(query.expectedSize) : 0;

    if (activeUpdateDownload.status === 'DOWNLOADING') {
      if (!reqName || activeUpdateDownload.fileName === reqName) {
        return { ...activeUpdateDownload };
      }
    }

    if (
      activeUpdateDownload.status === 'READY' &&
      activeUpdateDownload.filePath &&
      fs.existsSync(activeUpdateDownload.filePath) &&
      (!reqName || activeUpdateDownload.fileName === reqName)
    ) {
      return { ...activeUpdateDownload };
    }

    if (reqName) {
      const cached = findCachedInstaller(reqName, reqSize);
      if (cached) {
        activeUpdateDownload = {
          status: 'READY',
          version: reqVersion || activeUpdateDownload.version,
          fileName: cached.safeName,
          filePath: cached.destPath,
          percent: 100,
          transferredBytes: cached.size,
          totalBytes: cached.size,
          error: '',
        };
        return { ...activeUpdateDownload };
      }
    }

    return {
      status: 'IDLE',
      version: '',
      fileName: '',
      filePath: '',
      percent: 0,
      transferredBytes: 0,
      totalBytes: 0,
      error: '',
    };
  });

  ipcMain.handle('ibforge:download-update', async (_event, { downloadUrl, fileName, version }) => {
    const safeName = sanitizeInstallerName(fileName);
    const cleanVersion = String(version || '');
    if (downloadUrl && !isAllowedDownloadUrl(downloadUrl)) {
      return { ok: false, error: 'Origem de download não permitida.' };
    }
    const targetDir = getUpdatesTempDir();
    if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true });
    const destPath = path.join(targetDir, safeName);

    // If the exact same installer is already downloading in background, join the in-flight promise
    if (
      activeUpdateDownloadPromise &&
      activeUpdateDownload.status === 'DOWNLOADING' &&
      activeUpdateDownload.fileName === safeName
    ) {
      return activeUpdateDownloadPromise;
    }

    let asset;
    try {
      asset = await resolveOfficialUpdateAsset(safeName, cleanVersion);
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Falha ao validar o release oficial.',
      };
    }

    // Reuse the cached installer only when its SHA-256 matches the official release digest
    const cached = findCachedInstaller(safeName, asset.size);
    if (cached) {
      try {
        await verifyInstallerDigest(cached.destPath, asset);
        activeUpdateDownload = {
          status: 'READY',
          version: cleanVersion,
          fileName: cached.safeName,
          filePath: cached.destPath,
          percent: 100,
          transferredBytes: cached.size,
          totalBytes: cached.size,
          error: '',
        };
        broadcastUpdateDownloadState();
        return { ok: true, filePath: cached.destPath, alreadyDownloaded: true };
      } catch {
        try {
          fs.unlinkSync(cached.destPath);
        } catch {
          // ignore; a fresh download will overwrite it
        }
      }
    }

    cleanupOldUpdateInstallers(safeName);

    activeUpdateDownload = {
      status: 'DOWNLOADING',
      version: cleanVersion,
      fileName: safeName,
      filePath: '',
      percent: 1,
      transferredBytes: 0,
      totalBytes: asset.size || 0,
      error: '',
    };
    broadcastUpdateDownloadState();

    activeUpdateDownloadPromise = (async () => {
      try {
        await downloadFileWithProgress(asset.url, destPath, (progress) => {
          activeUpdateDownload = {
            ...activeUpdateDownload,
            status: 'DOWNLOADING',
            percent: progress.percent,
            transferredBytes: progress.transferredBytes,
            totalBytes: progress.totalBytes || activeUpdateDownload.totalBytes,
          };
          broadcastUpdateDownloadState();
        });

        await verifyInstallerDigest(destPath, asset);

        const finalStat = fs.statSync(destPath);
        activeUpdateDownload = {
          status: 'READY',
          version: cleanVersion,
          fileName: safeName,
          filePath: destPath,
          percent: 100,
          transferredBytes: finalStat.size,
          totalBytes: finalStat.size,
          error: '',
        };
        broadcastUpdateDownloadState();
        return { ok: true, filePath: destPath };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Erro ao baixar atualização.';
        try {
          if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
        } catch {
          // ignore cleanup failure
        }
        activeUpdateDownload = {
          ...activeUpdateDownload,
          status: 'ERROR',
          error: msg,
        };
        broadcastUpdateDownloadState();
        return { ok: false, error: msg };
      } finally {
        activeUpdateDownloadPromise = null;
      }
    })();

    return activeUpdateDownloadPromise;
  });

  ipcMain.handle('ibforge:install-and-restart', async (_event, { filePath, mode }) => {
    try {
      const updatesDir = getUpdatesTempDir();
      const resolved = path.resolve(String(filePath || ''));
      if (!isPathInside(updatesDir, resolved)) {
        return {
          ok: false,
          error: 'Instalador fora do diretório de atualizações. Operação recusada.',
        };
      }
      if (!fs.existsSync(resolved) || !/\.exe$/i.test(resolved)) {
        return { ok: false, error: 'Instalador de atualização inválido.' };
      }

      // Re-verify the bytes right before execution: another local process (or the
      // renderer through a file IPC) could have overwritten the cached installer.
      const actualDigest = await sha256File(resolved);
      const knownDigest = verifiedUpdateFiles.get(resolved);
      if (knownDigest) {
        if (actualDigest !== knownDigest) {
          return {
            ok: false,
            error: 'O instalador foi alterado após o download. Operação recusada.',
          };
        }
      } else {
        const asset = await resolveOfficialUpdateAsset(
          path.basename(resolved),
          versionFromInstallerName(path.basename(resolved))
        );
        if (actualDigest !== asset.digest) {
          return {
            ok: false,
            error: 'O instalador não confere com o release oficial. Operação recusada.',
          };
        }
      }

      const installDir = resolveInstalledAppDir({
        execPath: process.execPath,
        tempDir: app.getPath('temp'),
        existsSyncFn: fs.existsSync,
      });
      const { args: installerArgs, windowsVerbatimArguments } = buildInstallerArgs({
        fileName: path.basename(resolved),
        mode,
        installDir,
      });
      const child = spawn(resolved, installerArgs, {
        detached: true,
        stdio: 'ignore',
        ...(windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
      });
      await new Promise((resolve, reject) => {
        child.once('error', reject);
        child.once('spawn', resolve);
      });
      child.unref();
      setTimeout(() => {
        app.quit();
      }, 250);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Erro ao iniciar instalador.' };
    }
  });

  ipcMain.handle('ibforge:quit-app', () => {
    app.quit();
  });

  ipcMain.handle('ibforge:relaunch-app', () => {
    app.relaunch();
    app.exit(0);
  });
}

function errorPayload(err) {
  return {
    ok: false,
    error: err instanceof Error ? err.message : String(err),
    sqlState: err && err.sqlState ? String(err.sqlState) : undefined,
    iscErrorCode: err && err.iscErrorCode ? String(err.iscErrorCode) : undefined,
  };
}

function registerFirebirdIpc() {
  ipcMain.handle('ibforge:db-connect', async (_event, payload) => {
    try {
      return await firebirdEngine.connect(payload || {});
    } catch (err) {
      return errorPayload(err);
    }
  });

  ipcMain.handle('ibforge:db-test', async (_event, payload) => {
    const testId = `__test_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    try {
      const res = await firebirdEngine.connect({
        ...(payload || {}),
        id: testId,
        credentials: { ...((payload && payload.credentials) || {}), createIfMissing: false },
      });
      await firebirdEngine.disconnect(testId).catch(() => {});
      return res;
    } catch (err) {
      await firebirdEngine.disconnect(testId).catch(() => {});
      return errorPayload(err);
    }
  });

  ipcMain.handle('ibforge:db-disconnect', async (_event, dbId) => {
    try {
      return await firebirdEngine.disconnect(dbId);
    } catch (err) {
      return errorPayload(err);
    }
  });

  ipcMain.handle('ibforge:db-query', async (_event, payload) => {
    try {
      return await firebirdEngine.query(payload || {});
    } catch (err) {
      return errorPayload(err);
    }
  });

  ipcMain.handle('ibforge:db-script', async (_event, payload) => {
    try {
      return await firebirdEngine.executeScript(payload || {});
    } catch (err) {
      return errorPayload(err);
    }
  });

  ipcMain.handle('ibforge:db-metadata', async (_event, dbId) => {
    try {
      return await firebirdEngine.loadMetadata(dbId);
    } catch (err) {
      if (appLogger) appLogger.error('firebird', 'Metadata load failed', { dbId, error: err.message });
      return errorPayload(err);
    }
  });

  ipcMain.handle('ibforge:db-metadata-category', async (_event, payload) => {
    try {
      return await firebirdEngine.loadMetadataCategory(payload?.id, payload?.category);
    } catch (err) {
      return errorPayload(err);
    }
  });

  ipcMain.handle('ibforge:db-dependencies', async (_event, payload) => {
    try {
      return await firebirdEngine.loadDependencies(payload?.id, payload?.objectName);
    } catch (err) {
      return errorPayload(err);
    }
  });

  ipcMain.handle('ibforge:db-stats', async (_event, dbId) => {
    try {
      return await firebirdEngine.refreshDatabaseStats(dbId);
    } catch (err) {
      return errorPayload(err);
    }
  });

  ipcMain.handle('ibforge:db-read-blob', async (_event, payload) => {
    try {
      return await firebirdEngine.readBlobCell(payload || {});
    } catch (err) {
      return errorPayload(err);
    }
  });

  ipcMain.handle('ibforge:db-set-tx-options', async (_event, payload) => {
    try {
      return await firebirdEngine.setTransactionOptions(payload || {});
    } catch (err) {
      return errorPayload(err);
    }
  });

  ipcMain.handle('ibforge:db-commit', async (_event, payload) => {
    try {
      const normalized = typeof payload === 'string' ? { id: payload } : payload || {};
      return await firebirdEngine.commit(normalized);
    } catch (err) {
      return errorPayload(err);
    }
  });

  ipcMain.handle('ibforge:db-rollback', async (_event, payload) => {
    try {
      const normalized = typeof payload === 'string' ? { id: payload } : payload || {};
      return await firebirdEngine.rollback(normalized);
    } catch (err) {
      return errorPayload(err);
    }
  });

  ipcMain.handle('ibforge:db-cancel', async (_event, payload) => {
    try {
      const normalized = typeof payload === 'string' ? { id: payload } : payload || {};
      return await firebirdEngine.cancelQuery(normalized.id, normalized.sessionId);
    } catch (err) {
      return errorPayload(err);
    }
  });

  ipcMain.handle('ibforge:reveal-in-explorer', async (_event, targetPath) => {
    try {
      const raw = String(targetPath || '').trim();
      if (!raw) return { ok: false, error: 'Caminho do banco não informado.' };
      if (fs.existsSync(raw)) {
        shell.showItemInFolder(raw);
        return { ok: true };
      }
      const parentDir = path.dirname(raw);
      if (parentDir && fs.existsSync(parentDir)) {
        const errMsg = await shell.openPath(parentDir);
        return errMsg ? { ok: false, error: errMsg } : { ok: true };
      }
      return { ok: false, error: `Caminho não encontrado neste computador: ${raw}` };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle('ibforge:pick-db-file', async (_event, defaultPath) => {
    try {
      const targetWin = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
      const result = await dialog.showOpenDialog(targetWin, {
        title: 'Selecionar arquivo de banco Firebird / InterBase',
        defaultPath: defaultPath ? String(defaultPath) : undefined,
        filters: [
          { name: 'Bancos Firebird / InterBase (*.fdb, *.gdb, *.ib)', extensions: ['fdb', 'gdb', 'ib'] },
          { name: 'Todos os arquivos (*.*)', extensions: ['*'] },
        ],
        properties: ['openFile'],
      });
      if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
        return { ok: true, canceled: true };
      }
      return { ok: true, canceled: false, filePath: result.filePaths[0] };
    } catch (err) {
      return errorPayload(err);
    }
  });
}

function startEmbeddedServer() {
  return new Promise((resolve, reject) => {
    const distDir = path.resolve(__dirname, '..', 'dist');
    const workspaceFile = getWorkspaceFilePath();

    const server = http.createServer((req, res) => {
      // Strict Host header verification to prevent DNS rebinding against 127.0.0.1 (#60)
      const hostHeader = String(req.headers.host || '').toLowerCase();
      if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(hostHeader)) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden host');
        return;
      }

      const securityHeaders = {
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy':
          "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' http://127.0.0.1:* http://localhost:* https://api.github.com; object-src 'none'; base-uri 'self';",
      };

      const reqUrl = (req.url || '/').split('?')[0];

      // Workspace persistence API (/api/workspace) — block cross-origin requests (#60)
      if (reqUrl === '/api/workspace') {
        const origin = String(req.headers.origin || '');
        if (origin && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin)) {
          res.writeHead(403, { ...securityHeaders, 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'Origem não autorizada.' }));
          return;
        }
        if (req.method === 'GET') {
          try {
            if (!fs.existsSync(workspaceFile)) {
              res.writeHead(200, { ...securityHeaders, 'Content-Type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify({ databases: null }));
              return;
            }
            const raw = fs.readFileSync(workspaceFile, 'utf-8');
            res.writeHead(200, { ...securityHeaders, 'Content-Type': 'application/json; charset=utf-8' });
            res.end(raw);
          } catch {
            res.writeHead(500, { ...securityHeaders, 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ error: 'Falha ao ler workspace local.' }));
          }
          return;
        }

        if (req.method === 'PUT') {
          const chunks = [];
          let totalSize = 0;
          req.on('data', (chunk) => {
            totalSize += chunk.length;
            if (totalSize <= 25 * 1024 * 1024) chunks.push(chunk);
          });
          req.on('end', () => {
            try {
              if (totalSize > 25 * 1024 * 1024) {
                res.writeHead(413, { ...securityHeaders, 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ error: 'Workspace excede o limite de 25 MB.' }));
                return;
              }
              const body = JSON.parse(Buffer.concat(chunks).toString('utf-8') || '{}');
              if (!Array.isArray(body.databases)) {
                res.writeHead(400, { ...securityHeaders, 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ error: 'Payload inválido.' }));
                return;
              }
              const nextWorkspace = {
                databases: body.databases,
                databaseFolders: Array.isArray(body.databaseFolders) ? body.databaseFolders : [],
                sqlHistory: Array.isArray(body.sqlHistory) ? body.sqlHistory : [],
                updatedAt: new Date().toISOString(),
              };
              const tmpWorkspaceFile = `${workspaceFile}.tmp`;
              fs.writeFileSync(tmpWorkspaceFile, JSON.stringify(nextWorkspace, null, 2), 'utf-8');
              fs.renameSync(tmpWorkspaceFile, workspaceFile);
              res.writeHead(200, { ...securityHeaders, 'Content-Type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify({ ok: true }));
            } catch {
              res.writeHead(500, { ...securityHeaders, 'Content-Type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify({ error: 'Falha ao gravar workspace local.' }));
            }
          });
          return;
        }
      }

      // Serve static built frontend from dist/
      const safeRelPath = path.normalize(reqUrl === '/' ? '/index.html' : reqUrl).replace(/^(\.\.[/\\])+/, '');
      let filePath = path.join(distDir, safeRelPath);

      if (!filePath.startsWith(distDir) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(distDir, 'index.html');
      }

      fs.readFile(filePath, (err, content) => {
        if (err) {
          res.writeHead(404, { ...securityHeaders, 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Arquivo não encontrado. Execute "npm run build" antes de iniciar o Electron.');
          return;
        }
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, { ...securityHeaders, 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
        res.end(content);
      });
    });

    // Prefer a stable localhost port so Chromium preserves localStorage (SQL tabs, preferences) across restarts.
    const PREFERRED_PORT = 17845;
    const onFallbackError = (err) => {
      server.removeListener('listening', onListening);
      reject(err);
    };
    const onPrimaryError = (err) => {
      if (err && (err.code === 'EADDRINUSE' || err.code === 'EACCES')) {
        server.once('error', onFallbackError);
        server.listen(0, '127.0.0.1');
        return;
      }
      server.removeListener('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.removeListener('error', onPrimaryError);
      server.removeListener('error', onFallbackError);
      const addr = server.address();
      resolve({ server, port: addr.port });
    };
    server.once('listening', onListening);
    server.once('error', onPrimaryError);
    server.listen(PREFERRED_PORT, '127.0.0.1');
  });
}

function createWindow(url) {
  const minSplashVisibleMs = 2400;
  const appIcon = getAppIcon();
  const display = screen.getPrimaryDisplay();
  const workArea = display && display.workArea ? display.workArea : { x: 0, y: 0, width: 1440, height: 900 };

  mainWindow = new BrowserWindow({
    x: workArea.x,
    y: workArea.y,
    width: workArea.width,
    height: workArea.height,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    icon: appIcon,
    title: `IBForge Studio v${app.getVersion()} — IDE Completa Firebird & InterBase`,
    backgroundColor: '#0a101d',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  Menu.setApplicationMenu(null);

  // Harden the renderer: never open new Electron windows and never navigate away
  // from the local app origin; external http(s) links go to the system browser.
  const appOrigin = new URL(url).origin;
  mainWindow.webContents.setWindowOpenHandler(({ url: targetUrl }) => {
    if (/^https?:\/\//i.test(targetUrl)) shell.openExternal(targetUrl);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    let targetOrigin = '';
    try {
      targetOrigin = new URL(targetUrl).origin;
    } catch {
      // invalid URL: block below
    }
    if (targetOrigin === appOrigin) return;
    event.preventDefault();
    if (/^https?:\/\//i.test(targetUrl)) shell.openExternal(targetUrl);
  });

  mainWindow.loadURL(url);

  let revealed = false;
  const revealMainWindow = async () => {
    if (revealed || !mainWindow || mainWindow.isDestroyed()) return;
    revealed = true;

    if (splashReadyPromise) {
      await splashReadyPromise;
    }

    const elapsedVisible = splashShownAt ? Date.now() - splashShownAt : 0;
    const waitMs = Math.max(0, minSplashVisibleMs - elapsedVisible);

    const showMaximizedMain = () => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      if (appIcon) mainWindow.setIcon(appIcon);
      mainWindow.maximize();
      mainWindow.show();
      if (!mainWindow.isMaximized()) {
        mainWindow.maximize();
      }
      mainWindow.focus();
    };

    setTimeout(() => {
      if (splashWindow && !splashWindow.isDestroyed()) {
        splashWindow.webContents.executeJavaScript('window.__closeSplash && window.__closeSplash()').catch(() => {});
        setTimeout(() => {
          showMaximizedMain();
          if (splashWindow && !splashWindow.isDestroyed()) {
            splashWindow.close();
          }
        }, 320);
      } else {
        showMaximizedMain();
      }
    }, waitMs);
  };

  mainWindow.once('ready-to-show', () => {
    void revealMainWindow();
  });

  // Safety fallback in case ready-to-show is delayed
  setTimeout(() => {
    void revealMainWindow();
  }, 7500);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function registerTelemetryIpc() {
  const dataDir = path.join(app.getPath('userData'), 'data');
  const stateFile = path.join(dataDir, 'telemetry.json');
  const bundledCfg = loadBundledTelemetryConfig(path.join(__dirname, 'telemetry.config.json'));

  telemetryClient = createTelemetryClient({
    stateFile,
    appVersion: app.getVersion(),
    apiKey: bundledCfg.apiKey,
    host: bundledCfg.host,
  });

  ipcMain.handle('ibforge:telemetry-get-state', () => {
    return telemetryClient ? telemetryClient.getState() : { enabled: false, configured: false, installId: '', host: '' };
  });

  ipcMain.handle('ibforge:telemetry-set-enabled', (_event, enabled) => {
    return telemetryClient ? telemetryClient.setEnabled(Boolean(enabled)) : { enabled: false, configured: false, installId: '', host: '' };
  });

  ipcMain.handle('ibforge:telemetry-reset-id', () => {
    return telemetryClient ? telemetryClient.resetInstallId() : { enabled: false, configured: false, installId: '', host: '' };
  });

  ipcMain.handle('ibforge:telemetry-capture', async (_event, payload) => {
    if (!telemetryClient || !payload || typeof payload.event !== 'string') {
      return { sent: false, reason: 'invalid' };
    }
    return telemetryClient.capture(payload.event, payload.properties || {});
  });

  telemetryClient.startHeartbeat();
}

function registerCrashHandlers() {
  const writeCrashLog = (kind, err) => {
    try {
      const dir = path.join(app.getPath('userData'), 'logs');
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, 'main-crash.log');
      const detail = err && err.stack ? err.stack : String(err);
      fs.appendFileSync(file, `[${new Date().toISOString()}] ${kind}: ${detail}\n\n`, 'utf-8');
      return file;
    } catch {
      return '';
    }
  };

  process.on('uncaughtException', (err) => {
    const logFile = writeCrashLog('uncaughtException', err);
    try {
      dialog.showErrorBox(
        'IBForge Studio encontrou um erro',
        `${err && err.message ? err.message : String(err)}${logFile ? `\n\nLog: ${logFile}` : ''}`
      );
    } catch {
      // dialog may be unavailable during shutdown
    }
    app.exit(1);
  });

  process.on('unhandledRejection', (reason) => {
    writeCrashLog('unhandledRejection', reason);
  });
}

function registerLoggerAndAiIpc() {
  const logsDir = path.join(app.getPath('userData'), 'logs');
  appLogger = createLogger({ logsDir, maxBytes: 2 * 1024 * 1024, maxFiles: 5 });
  appLogger.info('app', 'IBForge Studio started', {
    version: app.getVersion(),
    platform: process.platform,
    electron: process.versions.electron,
  });

  aiProvider = createAiProvider({
    configFile: path.join(app.getPath('userData'), 'data', 'ai-config.json'),
    safeStorage,
  });

  ipcMain.handle('ibforge:logs-get', (_event, limit) => {
    return {
      ok: true,
      logsDir: appLogger.logsDir,
      entries: appLogger.getRecentEntries(limit || 200),
    };
  });

  ipcMain.handle('ibforge:logs-open-dir', async () => {
    try {
      const errMsg = await shell.openPath(appLogger.logsDir);
      return errMsg ? { ok: false, error: errMsg } : { ok: true };
    } catch (err) {
      return errorPayload(err);
    }
  });

  ipcMain.handle('ibforge:logs-export-diagnostics', async (_event, extraContext) => {
    try {
      const targetWin = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
      const picked = await dialog.showSaveDialog(targetWin, {
        title: 'Exportar pacote de diagnóstico (sem senhas)',
        defaultPath: `ibforge-diagnostico-${app.getVersion()}-${new Date().toISOString().slice(0, 10)}.json`,
        filters: [{ name: 'JSON Diagnóstico (*.json)', extensions: ['json'] }],
      });
      if (picked.canceled || !picked.filePath) {
        return { ok: true, canceled: true };
      }
      const bundle = appLogger.buildDiagnosticBundle({
        appVersion: app.getVersion(),
        platform: process.platform,
        arch: process.arch,
        electron: process.versions.electron,
        node: process.versions.node,
        ...(extraContext || {}),
      });
      fs.writeFileSync(picked.filePath, JSON.stringify(bundle, null, 2), 'utf-8');
      return { ok: true, canceled: false, filePath: picked.filePath };
    } catch (err) {
      return errorPayload(err);
    }
  });

  ipcMain.handle('ibforge:ai-get-config', () => {
    return { ok: true, config: aiProvider.getConfig() };
  });

  ipcMain.handle('ibforge:ai-set-config', (_event, update) => {
    return aiProvider.setConfig(update || {});
  });

  ipcMain.handle('ibforge:ai-analyze', async (_event, payload) => {
    return aiProvider.analyze(payload || {});
  });

  ipcMain.handle('ibforge:ai-chat', async (_event, payload) => {
    return aiProvider.chat(payload || {});
  });

  ipcMain.handle('ibforge:ai-cancel', (_event, requestId) => {
    return aiProvider.cancelRequest(requestId);
  });

  ipcMain.handle('ibforge:ai-test', async (_event, draft) => {
    return aiProvider.testConnection(draft || {});
  });

  ipcMain.handle('ibforge:ai-list-models', async (_event, draft) => {
    return aiProvider.listModels(draft || {});
  });
}

app.whenReady().then(async () => {
  if (!gotSingleInstanceLock) return;
  if (process.platform === 'win32') {
    app.setAppUserModelId('com.ibforge.studio');
  }
  registerCrashHandlers();
  registerLoggerAndAiIpc();
  cleanupOldUpdateInstallers();
  registerUpdaterIpc();
  registerFirebirdIpc();
  registerCredentialsIpc();
  registerIbexpertIpc();
  registerSqlFileIpc();
  registerTelemetryIpc();

  createSplashWindow();

  if (process.env.ELECTRON_DEV_URL) {
    createWindow(process.env.ELECTRON_DEV_URL);
  } else {
    const started = await startEmbeddedServer();
    localServer = started.server;
    createWindow(`http://127.0.0.1:${started.port}`);
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      if (process.env.ELECTRON_DEV_URL) {
        createWindow(process.env.ELECTRON_DEV_URL);
      } else if (localServer) {
        const addr = localServer.address();
        createWindow(`http://127.0.0.1:${addr.port}`);
      }
    }
  });
});

let isDisconnectingOnQuit = false;
app.on('before-quit', (event) => {
  if (isDisconnectingOnQuit) return;
  isDisconnectingOnQuit = true;
  event.preventDefault();
  Promise.race([
    typeof firebirdEngine.disconnectAll === 'function' ? firebirdEngine.disconnectAll() : Promise.resolve(),
    new Promise((resolve) => setTimeout(resolve, 3000)),
  ])
    .catch(() => {})
    .finally(() => {
      app.exit(0);
    });
});

app.on('window-all-closed', () => {
  if (telemetryClient) {
    telemetryClient.stopHeartbeat();
  }
  if (localServer) {
    localServer.close();
    localServer = null;
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
