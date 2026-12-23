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
    query: (dbId, sql, autoCommit, options) =>
      ipcRenderer.invoke('ibforge:db-query', { id: dbId, sql, autoCommit, ...(options || {}) }),
    executeScript: (dbId, sql, stopOnError, autoCommit, options) =>
      ipcRenderer.invoke('ibforge:db-script', { id: dbId, sql, stopOnError, autoCommit, ...(options || {}) }),
    loadMetadata: (dbId) => ipcRenderer.invoke('ibforge:db-metadata', dbId),
    loadMetadataCategory: (dbId, category) =>
      ipcRenderer.invoke('ibforge:db-metadata-category', { id: dbId, category }),
    loadDependencies: (dbId, objectName) =>
      ipcRenderer.invoke('ibforge:db-dependencies', { id: dbId, objectName }),
    refreshStats: (dbId) => ipcRenderer.invoke('ibforge:db-stats', dbId),
    readBlob: (dbId, payload) => ipcRenderer.invoke('ibforge:db-read-blob', { id: dbId, ...(payload || {}) }),
    setTransactionOptions: (dbId, options) =>
      ipcRenderer.invoke('ibforge:db-set-tx-options', { id: dbId, ...(options || {}) }),
    commit: (dbId, retaining, sessionId) =>
      ipcRenderer.invoke('ibforge:db-commit', { id: dbId, retaining: Boolean(retaining), sessionId }),
    rollback: (dbId, retaining, sessionId) =>
      ipcRenderer.invoke('ibforge:db-rollback', { id: dbId, retaining: Boolean(retaining), sessionId }),
    cancel: (dbId, sessionId) => ipcRenderer.invoke('ibforge:db-cancel', { id: dbId, sessionId }),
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
    exportGitBundle: (files, readmeContent) =>
      ipcRenderer.invoke('ibforge:export-git-bundle', { files, readmeContent }),
    getPendingOpenFile: () => ipcRenderer.invoke('ibforge:get-pending-open-file'),
    getPendingExternalFiles: async () => {
      const item = await ipcRenderer.invoke('ibforge:get-pending-open-file');
      if (!item || !item.filePath) return [];
      return [
        {
          kind: String(item.kind || '').toLowerCase() === 'database' ? 'DATABASE' : 'SQL',
          filePath: item.filePath,
          fileName: item.fileName,
        },
      ];
    },
    onOpenFile: (callback) => {
      const handler = (_event, payload) => callback(payload);
      ipcRenderer.on('ibforge:open-file-event', handler);
      return () => ipcRenderer.removeListener('ibforge:open-file-event', handler);
    },
    onOpenExternalFile: (callback) => {
      const handler = (_event, payload) => {
        if (!payload || !payload.filePath) return;
        callback({
          kind: String(payload.kind || '').toLowerCase() === 'database' ? 'DATABASE' : 'SQL',
          filePath: payload.filePath,
          fileName: payload.fileName,
        });
      };
      ipcRenderer.on('ibforge:open-file-event', handler);
      return () => ipcRenderer.removeListener('ibforge:open-file-event', handler);
    },
  },
  credentials: {
    save: (dbId, username, password, role) =>
      ipcRenderer.invoke('ibforge:cred-save', { id: dbId, username, password, role }),
    get: (dbId) => ipcRenderer.invoke('ibforge:cred-get', dbId),
    remove: (dbId) => ipcRenderer.invoke('ibforge:cred-delete', dbId),
  },
  ibexpert: {
    scan: () => ipcRenderer.invoke('ibforge:ibexpert-scan'),
    saveCredentials: (items) =>
      ipcRenderer.invoke('ibforge:ibexpert-save-credentials', { items }),
    getAutoImportState: () => ipcRenderer.invoke('ibforge:ibexpert-get-auto-import-state'),
    setAutoImportState: (payload) =>
      ipcRenderer.invoke('ibforge:ibexpert-set-auto-import-state', payload),
  },
  logs: {
    getRecent: (limit) => ipcRenderer.invoke('ibforge:logs-get', limit),
    openDirectory: () => ipcRenderer.invoke('ibforge:logs-open-dir'),
    exportDiagnostics: (extraContext) => ipcRenderer.invoke('ibforge:logs-export-diagnostics', extraContext),
  },
  ai: {
    getConfig: () => ipcRenderer.invoke('ibforge:ai-get-config'),
    setConfig: (update) => ipcRenderer.invoke('ibforge:ai-set-config', update),
    analyze: (payload) => ipcRenderer.invoke('ibforge:ai-analyze', payload),
    chat: (payload) => ipcRenderer.invoke('ibforge:ai-chat', payload),
    cancelRequest: (requestId) => ipcRenderer.invoke('ibforge:ai-cancel', requestId),
    testConnection: (draft) => ipcRenderer.invoke('ibforge:ai-test', draft),
    listModels: (draft) => ipcRenderer.invoke('ibforge:ai-list-models', draft),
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
