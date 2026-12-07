const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('pivotDesktop', {
  platform: process.platform,
  isElectron: true,
});
