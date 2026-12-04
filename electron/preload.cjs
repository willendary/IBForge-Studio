const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('ibforgeDesktop', {
  platform: process.platform,
  versions: {
    electron: process.versions.electron,
    node: process.versions.node,
  },
});
