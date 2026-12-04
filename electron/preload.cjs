const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ibforgeDesktop', {
  platform: process.platform,
  versions: {
    electron: process.versions.electron,
    node: process.versions.node,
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
