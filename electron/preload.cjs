const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ibforgeDesktop', {
  platform: process.platform,
  versions: {
    electron: process.versions.electron,
    node: process.versions.node,
  },
  firebird: {
    connect: (dbId, profile, credentials) =>
      ipcRenderer.invoke('ibforge:db-connect', { id: dbId, profile, credentials }),
    testConnection: (profile, credentials) =>
      ipcRenderer.invoke('ibforge:db-test', { profile, credentials }),
    disconnect: (dbId) => ipcRenderer.invoke('ibforge:db-disconnect', dbId),
    query: (dbId, sql, autoCommit) =>
      ipcRenderer.invoke('ibforge:db-query', { id: dbId, sql, autoCommit }),
    executeScript: (dbId, sql, stopOnError, autoCommit) =>
      ipcRenderer.invoke('ibforge:db-script', { id: dbId, sql, stopOnError, autoCommit }),
    loadMetadata: (dbId) => ipcRenderer.invoke('ibforge:db-metadata', dbId),
    commit: (dbId) => ipcRenderer.invoke('ibforge:db-commit', dbId),
    rollback: (dbId) => ipcRenderer.invoke('ibforge:db-rollback', dbId),
    cancel: (dbId) => ipcRenderer.invoke('ibforge:db-cancel', dbId),
  },
  dialog: {
    pickDatabaseFile: (defaultPath) => ipcRenderer.invoke('ibforge:pick-db-file', defaultPath),
    revealInExplorer: (targetPath) => ipcRenderer.invoke('ibforge:reveal-in-explorer', targetPath),
  },
  files: {
    openSql: (defaultPath) => ipcRenderer.invoke('ibforge:file-open-sql', defaultPath),
    readSql: (filePath) => ipcRenderer.invoke('ibforge:file-read-sql', filePath),
    saveSql: (filePath, base64) => ipcRenderer.invoke('ibforge:file-save-sql', { filePath, base64 }),
    saveSqlAs: (defaultPath, base64) =>
      ipcRenderer.invoke('ibforge:file-save-sql-as', { defaultPath, base64 }),
  },
  credentials: {
    save: (dbId, username, password, role) =>
      ipcRenderer.invoke('ibforge:cred-save', { id: dbId, username, password, role }),
    get: (dbId) => ipcRenderer.invoke('ibforge:cred-get', dbId),
    remove: (dbId) => ipcRenderer.invoke('ibforge:cred-delete', dbId),
  },
  updater: {
    getVersion: () => ipcRenderer.invoke('ibforge:get-version'),
    checkForUpdates: (githubRepo) => ipcRenderer.invoke('ibforge:check-update', githubRepo),
    getDownloadState: (query) => ipcRenderer.invoke('ibforge:get-update-download-state', query || {}),
    downloadUpdate: (downloadUrl, fileName, version, expectedSize) =>
      ipcRenderer.invoke('ibforge:download-update', { downloadUrl, fileName, version, expectedSize }),
    installAndRestart: (filePath, mode) =>
      ipcRenderer.invoke('ibforge:install-and-restart', { filePath, mode }),
    quitApp: () => ipcRenderer.invoke('ibforge:quit-app'),
    relaunchApp: () => ipcRenderer.invoke('ibforge:relaunch-app'),
    onDownloadProgress: (callback) => {
      const handler = (_event, payload) => callback(payload);
      ipcRenderer.on('ibforge:update-progress', handler);
      return () => ipcRenderer.removeListener('ibforge:update-progress', handler);
    },
  },
  telemetry: {
    getState: () => ipcRenderer.invoke('ibforge:telemetry-get-state'),
    setEnabled: (enabled) => ipcRenderer.invoke('ibforge:telemetry-set-enabled', Boolean(enabled)),
    resetId: () => ipcRenderer.invoke('ibforge:telemetry-reset-id'),
    capture: (event, properties) =>
      ipcRenderer.invoke('ibforge:telemetry-capture', { event, properties: properties || {} }),
  },
});
