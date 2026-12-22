const { app, BrowserWindow, clipboard, ipcMain, Menu, nativeImage, shell } = require('electron');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const {
  LAN_SHARE_PORT,
  MIME_TYPES,
  startWindowsWifiShareServer,
  handleDesktopBridgeRoute,
  cleanupDragStagingDir,
  sendJson,
} = require('./desktopBridge.cjs');

const FIXED_PORT = 47831;
const DIST_DIR = path.join(__dirname, '..', 'dist');

let staticServer = null;
let wifiShareServer = null;
let wifiShareActivePort = LAN_SHARE_PORT;
let mainWindow = null;

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function parseSemverTriplet(val) {
  const m = String(val || '').match(/(\d+)\.(\d+)\.(\d+)/);
  if (!m) return null;
  return [
    Number.parseInt(m[1], 10),
    Number.parseInt(m[2], 10),
    Number.parseInt(m[3], 10),
  ];
}

function isOtaMetaNewer(otaMeta, bundledMeta) {
  if (!otaMeta) return false;
  if (!bundledMeta) return true;
  const a = parseSemverTriplet(otaMeta.releaseTag || otaMeta.version);
  const b = parseSemverTriplet(bundledMeta.releaseTag || bundledMeta.version);
  if (a && b) {
    for (let i = 0; i < 3; i += 1) {
      if (a[i] > b[i]) return true;
      if (a[i] < b[i]) return false;
    }
  }
  if (
    otaMeta.releaseTag &&
    bundledMeta.releaseTag &&
    otaMeta.releaseTag === bundledMeta.releaseTag &&
    otaMeta.buildId === bundledMeta.buildId
  ) {
    return false;
  }
  const otaTime = Date.parse(otaMeta.buildTime || '') || 0;
  const bundledTime = Date.parse(bundledMeta.buildTime || '') || 0;
  if (otaTime && bundledTime) {
    return otaTime > bundledTime;
  }
  return Boolean(otaMeta.releaseTag && otaMeta.releaseTag !== bundledMeta.releaseTag);
}

function getOtaDistDir() {
  return path.join(app.getPath('userData'), 'ota-dist');
}

function resolveActiveDistDir() {
  const otaDir = getOtaDistDir();
  if (fs.existsSync(path.join(otaDir, 'index.html'))) {
    const otaMeta = readJsonSafe(path.join(otaDir, 'version.json'));
    const bundledMeta = readJsonSafe(path.join(DIST_DIR, 'version.json'));
    if (isOtaMetaNewer(otaMeta, bundledMeta)) {
      return otaDir;
    }
  }
  return DIST_DIR;
}

function getRuntimeAppInfo() {
  const bundledMeta = readJsonSafe(path.join(DIST_DIR, 'version.json'));
  const activeDir = resolveActiveDistDir();
  const activeMeta = readJsonSafe(path.join(activeDir, 'version.json')) || bundledMeta;
  return {
    isElectron: true,
    isPackaged: app.isPackaged,
    isPortable: Boolean(process.env.PORTABLE_EXECUTABLE_FILE),
    portablePath: process.env.PORTABLE_EXECUTABLE_FILE || '',
    execPath: process.execPath,
    appVersion: (activeMeta && activeMeta.version) || app.getVersion(),
    releaseTag: (activeMeta && activeMeta.releaseTag) || '',
    buildId: (activeMeta && activeMeta.buildId) || '',
    usingOtaDist: activeDir !== DIST_DIR,
    userDataDir: app.getPath('userData'),
  };
}

let cachedActiveDistDir = null;

function refreshActiveDistDir() {
  cachedActiveDistDir = resolveActiveDistDir();
  return cachedActiveDistDir;
}

function getActiveDistDirFast() {
  return cachedActiveDistDir || refreshActiveDistDir();
}

function startStaticServer() {
  refreshActiveDistDir();
  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      try {
        const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
        let pathname = decodeURIComponent(reqUrl.pathname || '/');

        if (pathname.startsWith('/__pivot_desktop/')) {
          const handled = await handleDesktopBridgeRoute(req, res, pathname, reqUrl, {
            wifiShareRunning: Boolean(wifiShareServer),
            wifiShareActivePort,
            trashItem: (absPath) => shell.trashItem(absPath),
            openPath: (absPath) => shell.openPath(absPath),
            openExternal: (targetUrl) => shell.openExternal(targetUrl),
            quitApp: () => {
              setTimeout(() => {
                app.quit();
              }, 350);
            },
            reloadWindow: async () => {
              refreshActiveDistDir();
              if (mainWindow && !mainWindow.isDestroyed()) {
                try {
                  await mainWindow.webContents.session.clearCache();
                } catch {
                  // Ignore cache clear failure
                }
                mainWindow.webContents.reloadIgnoringCache();
              }
            },
            otaDistDir: getOtaDistDir(),
            userDataDir: app.getPath('userData'),
            appInfo: getRuntimeAppInfo(),
          });
          if (handled) return;
        }

        const activeDistDir = getActiveDistDirFast();
        if (pathname === '/') pathname = '/index.html';

        const safeRelative = path.normalize(pathname).replace(/^([/\\])+/, '');
        let targetPath = path.join(activeDistDir, safeRelative);

        if (
          targetPath !== activeDistDir &&
          !targetPath.startsWith(activeDistDir + path.sep)
        ) {
          res.writeHead(403);
          res.end('Forbidden');
          return;
        }

        let targetStat = null;
        try {
          targetStat = await fs.promises.stat(targetPath);
        } catch {
          targetStat = null;
        }

        if (!targetStat || targetStat.isDirectory()) {
          if (!path.extname(pathname)) {
            targetPath = path.join(activeDistDir, 'index.html');
          } else {
            res.writeHead(404);
            res.end('Not Found');
            return;
          }
        }

        const ext = path.extname(targetPath).toLowerCase();
        const isImmutableAsset = pathname.startsWith('/assets/') && ext !== '.html';
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'Cache-Control': isImmutableAsset ? 'public, max-age=31536000, immutable' : 'no-store',
        });
        fs.createReadStream(targetPath).pipe(res);
      } catch (err) {
        sendJson(res, 500, {
          error: err instanceof Error ? err.message : 'Internal Server Error',
        });
      }
    });

    let retriesLeft = 15;
    const tryListenFixed = () => {
      server.listen(FIXED_PORT, '127.0.0.1', () => {
        const addr = server.address();
        resolve({ server, port: addr.port });
      });
    };

    server.on('error', (err) => {
      if (err && err.code === 'EADDRINUSE') {
        if (retriesLeft > 0) {
          retriesLeft -= 1;
          setTimeout(() => {
            tryListenFixed();
          }, 200);
          return;
        }
        const fallback = server.listen(0, '127.0.0.1', () => {
          const addr = fallback.address();
          resolve({ server: fallback, port: addr.port });
        });
      } else {
        reject(err);
      }
    });

    tryListenFixed();
  });
}

function resolveWindowIcon() {
  const candidates = [
    path.join(__dirname, '..', 'build', 'icon.ico'),
    path.join(DIST_DIR, 'pivot-icon.png'),
    path.join(__dirname, '..', 'public', 'pivot-icon.png'),
  ];
  return candidates.find((p) => fs.existsSync(p));
}

function resolveDragIcon() {
  const pngCandidates = [
    path.join(getActiveDistDirFast(), 'pivot-icon.png'),
    path.join(DIST_DIR, 'pivot-icon.png'),
    path.join(__dirname, '..', 'public', 'pivot-icon.png'),
  ];
  for (const candidate of pngCandidates) {
    try {
      if (fs.existsSync(candidate)) {
        const img = nativeImage.createFromPath(candidate);
        if (img && !img.isEmpty()) {
          return img.resize({ width: 32, height: 32 });
        }
      }
    } catch {
      // Try next candidate
    }
  }
  return nativeImage.createFromDataURL(
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAH0lEQVQ4T2Nk+M9QzwAEjDAGhgYGBgYGLAaMGoABBgBQAwH/gN4a8wAAAABJRU5ErkJggg=='
  );
}

ipcMain.on('pivot-native-start-drag', (event, payload) => {
  const rawPaths = Array.isArray(payload?.paths) ? payload.paths : [];
  const validPaths = [];
  for (const p of rawPaths) {
    if (typeof p !== 'string' || !p.trim()) continue;
    const resolved = path.resolve(p.trim());
    try {
      if (fs.existsSync(resolved) && !validPaths.includes(resolved)) {
        validPaths.push(resolved);
      }
    } catch {
      // Skip inaccessible path
    }
  }
  if (validPaths.length === 0) {
    if (!event.sender.isDestroyed()) {
      event.sender.send('pivot-native-drag-ended', { started: false });
    }
    return;
  }
  try {
    event.sender.startDrag({
      file: validPaths[0],
      files: validPaths,
      icon: resolveDragIcon(),
    });
  } catch {
    // Ignore native drag failure
  } finally {
    setTimeout(() => {
      try {
        if (!event.sender.isDestroyed()) {
          event.sender.send('pivot-native-drag-ended', { started: true });
        }
      } catch {
        // Ignore
      }
    }, 120);
  }
});

async function createWindow() {
  const started = await startStaticServer();
  staticServer = started.server;
  wifiShareServer = await startWindowsWifiShareServer(LAN_SHARE_PORT, (activePort) => {
    wifiShareActivePort = activePort;
  });
  const appUrl = `http://127.0.0.1:${started.port}`;

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 860,
    minHeight: 580,
    show: false,
    title: 'Pivot — Gestionnaire de fichiers, PDF & Docs',
    icon: resolveWindowIcon(),
    autoHideMenuBar: true,
    backgroundColor: '#F8FAFC',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
      backgroundThrottling: false,
    },
  });

  const editSubmenu = [
    { label: 'Annuler', role: 'undo' },
    { label: 'Rétablir', role: 'redo' },
    { type: 'separator' },
    { label: 'Couper', role: 'cut' },
    { label: 'Copier', role: 'copy' },
    { label: 'Coller', role: 'paste' },
    { label: 'Coller en texte brut', role: 'pasteAndMatchStyle' },
    { label: 'Tout sélectionner', role: 'selectAll' },
  ];
  const menuTemplate =
    process.platform === 'darwin'
      ? [{ label: app.name, submenu: [{ role: 'about' }, { type: 'separator' }, { role: 'quit' }] }, { label: 'Édition', submenu: editSubmenu }]
      : [{ label: 'Édition', submenu: editSubmenu }];
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate));

  mainWindow.once('ready-to-show', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.maximize();
      mainWindow.show();
    }
  });

  mainWindow.webContents.on('context-menu', (_event, params) => {
    const template = [];
    if (params.isEditable) {
      let hasClipboardText = false;
      try {
        hasClipboardText = clipboard.readText().length > 0;
      } catch {
        hasClipboardText = false;
      }
      template.push(
        {
          label: 'Annuler',
          enabled: Boolean(params.editFlags?.canUndo),
          click: () => mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents.undo(),
        },
        { type: 'separator' },
        {
          label: 'Couper',
          enabled: Boolean(params.editFlags?.canCut),
          click: () => mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents.cut(),
        },
        {
          label: 'Copier',
          enabled: Boolean(params.editFlags?.canCopy),
          click: () => mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents.copy(),
        },
        {
          label: 'Coller',
          enabled: Boolean(params.editFlags?.canPaste || hasClipboardText),
          click: () => mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents.paste(),
        },
        { type: 'separator' },
        {
          label: 'Tout sélectionner',
          enabled: Boolean(params.editFlags?.canSelectAll),
          click: () => mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents.selectAll(),
        }
      );
    } else if (params.selectionText && params.selectionText.trim().length > 0) {
      template.push({
        label: 'Copier',
        click: () => mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents.copy(),
      });
    }
    if (template.length > 0 && mainWindow && !mainWindow.isDestroyed()) {
      const ctxMenu = Menu.buildFromTemplate(template);
      ctxMenu.popup({ window: mainWindow });
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url) && !url.startsWith(appUrl)) {
      void shell.openExternal(url);
      return { action: 'deny' };
    }
    if (!url.startsWith(appUrl)) {
      return { action: 'deny' };
    }
    return { action: 'allow' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url.startsWith(appUrl)) return;
    event.preventDefault();
    if (/^https?:\/\//i.test(url)) {
      void shell.openExternal(url);
    }
  });

  await mainWindow.loadURL(appUrl);
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    void cleanupDragStagingDir(0);
    void createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        void createWindow();
      }
    });
  });
}

function closeBridgeServers() {
  if (wifiShareServer) {
    try {
      wifiShareServer.closeAllConnections?.();
      wifiShareServer.close();
    } catch {
      // Ignore
    }
    wifiShareServer = null;
  }
  if (staticServer) {
    try {
      staticServer.closeAllConnections?.();
      staticServer.close();
    } catch {
      // Ignore
    }
    staticServer = null;
  }
}

app.on('before-quit', () => {
  void cleanupDragStagingDir(0);
  closeBridgeServers();
});

app.on('window-all-closed', () => {
  closeBridgeServers();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
