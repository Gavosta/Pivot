const { clipboard, contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('pivotDesktop', {
  platform: process.platform,
  isElectron: true,
  readClipboardText: () => {
    try {
      return String(clipboard.readText() || '');
    } catch {
      return '';
    }
  },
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
  startNativeDrag: (paths) => {
    try {
      if (!Array.isArray(paths) || paths.length === 0) return false;
      const clean = paths.filter((p) => typeof p === 'string' && p.trim().length > 0);
      if (clean.length === 0) return false;
      ipcRenderer.send('pivot-native-start-drag', { paths: clean });
      return true;
    } catch {
      return false;
    }
  },
  onNativeDragEnded: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, info) => {
      try {
        callback(info);
      } catch {
        // Ignore callback error
      }
    };
    ipcRenderer.on('pivot-native-drag-ended', listener);
    return () => {
      ipcRenderer.removeListener('pivot-native-drag-ended', listener);
    };
  },
});
