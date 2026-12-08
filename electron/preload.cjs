const { contextBridge, webUtils } = require('electron');

contextBridge.exposeInMainWorld('pivotDesktop', {
  platform: process.platform,
  isElectron: true,
  getPathForFile: (file) => {
    try {
      if (!file || !webUtils || typeof webUtils.getPathForFile !== 'function') {
        return '';
      }
      return String(webUtils.getPathForFile(file) || '');
    } catch {
      return '';
    }
  },
  getPathsForFiles: (fileList) => {
    try {
      if (!fileList || !webUtils || typeof webUtils.getPathForFile !== 'function') {
        return [];
      }
      const len = typeof fileList.length === 'number' ? fileList.length : 0;
      const out = [];
      for (let i = 0; i < len; i += 1) {
        const f = fileList[i];
        if (!f) continue;
        try {
          const p = String(webUtils.getPathForFile(f) || '');
          if (p && !out.includes(p)) {
            out.push(p);
          }
        } catch {
          // Skip unresolvable item
        }
      }
      return out;
    } catch {
      return [];
    }
  },
});
