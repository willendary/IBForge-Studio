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
    downloadUpdate: (downloadUrl, fileName) =>
      ipcRenderer.invoke('ibforge:download-update', { downloadUrl, fileName }),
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
});
