import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import type {
  DeepCleanCategory,
  DeepCleanDeleteResult,
  DeepCleanItem,
  DeepCleanScanResult,
  DesktopDriveInfo,
  DesktopFsItem,
  DesktopUserFolder,
  DeviceStorageStats,
  FileEntry,
  FileKind,
  InstalledAppEntry,
  SyncRootRecord,
} from '../types/files';
import {
  ROOT_IDS,
  deleteSyncRoot,
  detectKindFromFilename,
  isCrucialDeviceOrSystemFile,
  isHiddenIniFilename,
  listSyncRoots,
  permanentlyDeleteMultipleFiles,
  removeSyncedEntriesByDevicePaths,
  saveSyncRoot,
  uint8ToBase64,
  upsertSyncedEntries,
} from './fileStore';
import {
  isElectronDesktop,
  probeDesktopBridgeAvailability,
} from './lanWifiService';
import {
  type DeviceDirectoryItem,
  type DeviceStorageRoot,
  type DeviceStorageStatusResult,
  PivotDeviceSync,
  type SafTreeRoot,
  type ScannedDeviceFile,
} from './pivotDevicePlugin';

export interface MobileSyncSummary {
  supported: boolean;
  granted: boolean;
  hasAllMedia: boolean;
  allFilesAccess: boolean;
  persistedTrees: number;
  filesSynced: number;
  appsCount: number;
  apps: InstalledAppEntry[];
  storageStats: DeviceStorageStats | null;
  message: string;
}

const MAX_SYNCED_FOLDER_FILES = 10_000;

function mapScannedFileToParentId(item: ScannedDeviceFile): string {
  const folderLower = (item.parentFolder || '').toLowerCase();
  const pathLower = (item.path || '').toLowerCase();

  if (item.kind === 'apk') return ROOT_IDS.APPS;
  if (pathLower.includes('/download') || folderLower === 'download' || folderLower === 'downloads') {
    return ROOT_IDS.DOWNLOADS;
  }
  if (item.kind === 'image') return ROOT_IDS.DCIM;
  if (item.kind === 'video') return ROOT_IDS.VIDEOS;
  if (item.kind === 'audio') return ROOT_IDS.MUSIC;
  return ROOT_IDS.DOCUMENTS;
}

function mapFolderKindToParentId(kind: FileKind, relPath: string): string {
  const lower = relPath.toLowerCase();
  if (kind === 'apk') return ROOT_IDS.APPS;
  if (lower.includes('download')) return ROOT_IDS.DOWNLOADS;
  if (kind === 'image') return ROOT_IDS.DCIM;
  if (kind === 'video') return ROOT_IDS.VIDEOS;
  if (kind === 'audio') return ROOT_IDS.MUSIC;
  return ROOT_IDS.DOCUMENTS;
}

export function isNativeAndroidDevice(): boolean {
  return Capacitor.isNativePlatform();
}

export async function getRealStorageStats(files: FileEntry[]): Promise<DeviceStorageStats> {
  if (Capacitor.isNativePlatform()) {
    try {
      const status = await PivotDeviceSync.getStorageStatus();
      if (status.totalBytes && status.totalBytes > 0) {
        return {
          totalBytes: status.totalBytes,
          freeBytes: status.freeBytes ?? 0,
          source: 'android',
        };
      }
    } catch {
      // Fall back below
    }
  }

  if (isElectronDesktop()) {
    try {
      const drives = await listDesktopDrives();
      if (drives.length > 0) {
        const fixedDrives = drives.filter(
          (d) => d.driveType === 'fixed' || d.driveType === 'removable'
        );
        const targetDrives = fixedDrives.length > 0 ? fixedDrives : drives;
        const totalBytes = targetDrives.reduce((acc, d) => acc + d.totalBytes, 0);
        const freeBytes = targetDrives.reduce((acc, d) => acc + d.freeBytes, 0);
        if (totalBytes > 0) {
          return {
            totalBytes,
            freeBytes,
            source: 'desktop',
          };
        }
      }
    } catch {
      // Fall back below
    }
  }

  if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
    try {
      const est = await navigator.storage.estimate();
      if (est.quota && est.quota > 0) {
        const used = est.usage ?? 0;
        return {
          totalBytes: est.quota,
          freeBytes: Math.max(0, est.quota - used),
          source: 'browser',
        };
      }
    } catch {
      // Ignore estimate errors
    }
  }

  const totalFilesBytes = files
    .filter((f) => !f.trashed && f.kind !== 'folder')
    .reduce((acc, f) => acc + f.size, 0);

  return {
    totalBytes: totalFilesBytes,
    freeBytes: 0,
    source: 'files',
  };
}

export async function getNativeStorageStatus(): Promise<DeviceStorageStatusResult | null> {
  if (!Capacitor.isNativePlatform()) return null;
  try {
    return await PivotDeviceSync.getStorageStatus();
  } catch {
    return null;
  }
}

let cachedApps: InstalledAppEntry[] = [];
let lastAppsFetchAt = 0;
const APPS_CACHE_TTL_MS = 90_000;

function mapDesktopFileToParentId(kind: FileKind, rootKey: string): string {
  if (kind === 'apk') return ROOT_IDS.APPS;
  if (rootKey === 'downloads') return ROOT_IDS.DOWNLOADS;
  if (kind === 'image') return ROOT_IDS.DCIM;
  if (kind === 'video') return ROOT_IDS.VIDEOS;
  if (kind === 'audio') return ROOT_IDS.MUSIC;
  return ROOT_IDS.DOCUMENTS;
}

export async function listDesktopUserFolders(): Promise<DesktopUserFolder[]> {
  if (!isElectronDesktop()) {
    const ok = await probeDesktopBridgeAvailability();
    if (!ok) return [];
  }
  try {
    const res = await fetch('/__pivot_desktop/user-folders', { cache: 'no-store' });
    if (!res.ok) return [];
    const json = (await res.json()) as { userFolders?: DesktopUserFolder[] };
    return Array.isArray(json.userFolders) ? json.userFolders : [];
  } catch {
    return [];
  }
}

export async function listDesktopSharedFolders(): Promise<DesktopUserFolder[]> {
  if (!isElectronDesktop()) {
    const ok = await probeDesktopBridgeAvailability();
    if (!ok) return [];
  }
  const res = await fetch('/__pivot_desktop/shared-folders', { cache: 'no-store' });
  const json = (await res.json().catch(() => ({}))) as {
    folders?: DesktopUserFolder[];
    error?: string;
  };
  if (!res.ok || json.error) {
    throw new Error(json.error || 'Impossible de lire les dossiers partagés Windows.');
  }
  return Array.isArray(json.folders) ? json.folders : [];
}

export async function scanDesktopSharedAudioFolder(
  folderPath: string
): Promise<{ files: FileEntry[] }> {
  const res = await fetch('/__pivot_desktop/scan-shared-audio', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: folderPath }),
  });
  const json = (await res.json().catch(() => ({}))) as {
    files?: Array<{
      path: string;
      name: string;
      parentFolder: string;
      size: number;
      mimeType: string;
      modifiedAt: number;
    }>;
    error?: string;
  };
  if (!res.ok || json.error) {
    throw new Error(json.error || 'Impossible de rechercher les pistes audio partagées.');
  }
  const files = (Array.isArray(json.files) ? json.files : []).map((item) => ({
    id: `desktop-fs::${item.path}`,
    name: item.name,
    parentId: ROOT_IDS.MUSIC,
    kind: 'audio' as const,
    size: item.size || 0,
    mimeType: item.mimeType || 'application/octet-stream',
    createdAt: item.modifiedAt || Date.now(),
    modifiedAt: item.modifiedAt || Date.now(),
    trashed: false,
    source: 'desktop-device' as const,
    devicePath: item.path,
    parentFolderName: item.parentFolder,
  }));
  return { files };
}

export async function syncDesktopLibrary(forceRefresh = false): Promise<{
  filesSynced: number;
  userFolders: DesktopUserFolder[];
}> {
  if (!isElectronDesktop()) {
    const ok = await probeDesktopBridgeAvailability();
    if (!ok) return { filesSynced: 0, userFolders: [] };
  }
  const res = await fetch(
    `/__pivot_desktop/scan-library${forceRefresh ? '?refresh=1' : ''}`,
    { cache: 'no-store' }
  );
  if (!res.ok) {
    throw new Error('Impossible de synchroniser les dossiers de cet ordinateur.');
  }
  const json = (await res.json()) as {
    userFolders?: DesktopUserFolder[];
    files?: Array<{
      id: string;
      name: string;
      path: string;
      parentFolder: string;
      rootKey: string;
      kind: FileKind;
      size: number;
      mimeType: string;
      modifiedAt: number;
    }>;
  };
  const now = Date.now();
  const mappedEntries: FileEntry[] = (json.files || [])
    .filter((item) => !isHiddenIniFilename(item.name))
    .map((item) => ({
      id: item.id,
      name: item.name,
      parentId: mapDesktopFileToParentId(item.kind, item.rootKey),
      kind: item.kind,
      size: item.size || 0,
      mimeType: item.mimeType || 'application/octet-stream',
      createdAt: item.modifiedAt || now,
      modifiedAt: item.modifiedAt || now,
      trashed: false,
      source: 'desktop-device',
      devicePath: item.path,
      parentFolderName: item.parentFolder || 'PC',
    }));
  await upsertSyncedEntries(mappedEntries, undefined, 'desktop-device');
  return {
    filesSynced: mappedEntries.length,
    userFolders: Array.isArray(json.userFolders) ? json.userFolders : [],
  };
}

export async function syncAndroidDevice(options: {
  requestPermission?: boolean;
  openAllFilesSettings?: boolean;
  forceAppsRefresh?: boolean;
  forceDesktopRefresh?: boolean;
} = {}): Promise<MobileSyncSummary> {
  if (!Capacitor.isNativePlatform()) {
    if (isElectronDesktop()) {
      const desktopRes = await syncDesktopLibrary(options.forceDesktopRefresh);
      const stats = await getRealStorageStats([]);
      return {
        supported: true,
        granted: true,
        hasAllMedia: true,
        allFilesAccess: true,
        persistedTrees: desktopRes.userFolders.length,
        filesSynced: desktopRes.filesSynced,
        appsCount: 0,
        apps: [],
        storageStats: stats,
        message: `${desktopRes.filesSynced} fichier(s) synchronisé(s) avec cet ordinateur Windows.`,
      };
    }
    const webResult = await syncLinkedWebFolders();
    return {
      supported: false,
      granted: webResult.syncedRoots > 0,
      hasAllMedia: webResult.syncedRoots > 0,
      allFilesAccess: false,
      persistedTrees: webResult.syncedRoots,
      filesSynced: webResult.filesSynced,
      appsCount: 0,
      apps: [],
      storageStats: null,
      message:
        webResult.syncedRoots > 0
          ? `${webResult.filesSynced} fichier(s) synchronisé(s) depuis votre dossier lié.`
          : 'Liez un dossier de votre appareil pour synchroniser vos vidéos, photos et documents.',
    };
  }

  let status = await PivotDeviceSync.getStorageStatus();
  if (
    (options.openAllFilesSettings && !status.allFilesAccess) ||
    (options.requestPermission && !(status.hasAllMedia ?? status.granted)) ||
    !status.granted
  ) {
    status = await PivotDeviceSync.requestStorageAccess({
      openAllFilesSettings: Boolean(options.openAllFilesSettings),
    });
  }

  const nowTs = Date.now();
  const shouldFetchApps =
    Boolean(options.forceAppsRefresh) ||
    cachedApps.length === 0 ||
    nowTs - lastAppsFetchAt > APPS_CACHE_TTL_MS;

  let scanSucceeded = true;
  const [scanRes, appsRes] = await Promise.all([
    PivotDeviceSync.scanDeviceFiles().catch(() => {
      scanSucceeded = false;
      return {
        files: [] as ScannedDeviceFile[],
        total: 0,
        allFilesAccess: status.allFilesAccess,
      };
    }),
    shouldFetchApps
      ? PivotDeviceSync.listInstalledApps().catch(() => ({
          apps: cachedApps,
        }))
      : Promise.resolve({ apps: cachedApps }),
  ]);

  if (shouldFetchApps && appsRes.apps && appsRes.apps.length > 0) {
    cachedApps = appsRes.apps;
    lastAppsFetchAt = Date.now();
  }

  const now = Date.now();
  const mappedEntries: FileEntry[] = (scanRes.files || [])
    .map((item): FileEntry => {
      const detectedKind = detectKindFromFilename(item.name, item.mimeType);
      const kind: ScannedDeviceFile['kind'] =
        detectedKind === 'document' || detectedKind === 'folder' ? item.kind : detectedKind;
      const normalizedItem = { ...item, kind };
      return {
        id: item.id,
        name: item.name,
        parentId: mapScannedFileToParentId(normalizedItem),
        kind,
        size: item.size || 0,
        mimeType: item.mimeType || 'application/octet-stream',
        createdAt: item.modifiedAt || now,
        modifiedAt: item.modifiedAt || now,
        trashed: false,
        source: 'android-device',
        devicePath: item.path,
        deviceUri: item.uri,
        parentFolderName: item.parentFolder === '0' ? 'Stockage interne' : item.parentFolder,
      };
    })
    .filter((entry) => !isCrucialDeviceOrSystemFile(entry));

  if (scanSucceeded) {
    await upsertSyncedEntries(mappedEntries, undefined, 'android-device');
  }

  const apps = [...(appsRes.apps || [])].sort((a, b) =>
    a.name.localeCompare(b.name, 'fr')
  );

  const storageStats: DeviceStorageStats | null =
    status.totalBytes && status.totalBytes > 0
      ? {
          totalBytes: status.totalBytes,
          freeBytes: status.freeBytes ?? 0,
          source: 'android',
        }
      : null;

  return {
    supported: true,
    granted: status.granted,
    hasAllMedia: Boolean(status.hasAllMedia ?? status.granted),
    allFilesAccess: status.allFilesAccess,
    persistedTrees: status.persistedTrees ?? 0,
    filesSynced: mappedEntries.length,
    appsCount: apps.length,
    apps,
    storageStats,
    message: status.granted
      ? `${mappedEntries.length} fichier(s) et ${apps.length} application(s) synchronisés avec le mobile.`
      : 'Autorisation de stockage requise pour lire vos photos, musiques et documents.',
  };
}

export async function linkAndroidSafFolder(): Promise<MobileSyncSummary> {
  if (!Capacitor.isNativePlatform()) {
    await linkAndSyncWebDeviceFolder();
    return syncAndroidDevice();
  }
  await PivotDeviceSync.pickDeviceFolder();
  return syncAndroidDevice({ requestPermission: false });
}

async function collectFilesFromDirectoryHandle(
  dirHandle: FileSystemDirectoryHandle,
  syncRootId: string,
  prefix = '',
  depth = 0,
  limit = MAX_SYNCED_FOLDER_FILES
): Promise<Array<{ entry: FileEntry; blob?: Uint8Array }>> {
  const results: Array<{ entry: FileEntry; blob?: Uint8Array }> = [];
  if (depth > 5) return results;

  for await (const [name, handle] of (
    dirHandle as unknown as AsyncIterable<[string, FileSystemHandle]>
  )) {
    if (results.length >= limit) break;
    if (name.startsWith('.')) continue;

    const relPath = prefix ? `${prefix}/${name}` : name;
    if (handle.kind === 'directory') {
      const nested = await collectFilesFromDirectoryHandle(
        handle as FileSystemDirectoryHandle,
        syncRootId,
        relPath,
        depth + 1,
        limit - results.length
      );
      results.push(...nested);
    } else if (handle.kind === 'file') {
      if (isHiddenIniFilename(name)) continue;
      try {
        const file = await (handle as FileSystemFileHandle).getFile();
        if (isHiddenIniFilename(file.name)) continue;
        const kind = detectKindFromFilename(file.name, file.type);
        const entryId = `foldersync-${syncRootId}-${relPath}`;
        results.push({
          entry: {
            id: entryId,
            name: file.name,
            parentId: mapFolderKindToParentId(kind, relPath),
            kind,
            size: file.size,
            mimeType: file.type || 'application/octet-stream',
            createdAt: file.lastModified || Date.now(),
            modifiedAt: file.lastModified || Date.now(),
            trashed: false,
            source: 'folder-sync',
            syncRootId,
            relativePath: relPath,
            parentFolderName: prefix || dirHandle.name,
          },
        });
      } catch {
        // Skip unreadable file
      }
    }
  }
  return results;
}

export async function linkAndSyncWebDeviceFolder(): Promise<{
  linked: boolean;
  folderName?: string;
  filesSynced: number;
}> {
  const win = window as unknown as {
    showDirectoryPicker?: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
  };
  if (typeof win.showDirectoryPicker !== 'function') {
    throw new Error('Sélection de dossier non prise en charge sur ce navigateur.');
  }

  const handle = await win.showDirectoryPicker({ mode: 'readwrite' });
  const existingRoots = await listSyncRoots();
  const existingSame = existingRoots.find((r) => r.name === handle.name);
  const rootId = existingSame?.id || `sync-${crypto.randomUUID()}`;

  const collected = await collectFilesFromDirectoryHandle(handle, rootId);
  const entries = collected.map((c) => c.entry);

  await saveSyncRoot({
    id: rootId,
    name: handle.name,
    handle,
    lastSyncedAt: Date.now(),
    fileCount: entries.length,
  });

  await upsertSyncedEntries(entries, undefined, { syncRootId: rootId });

  return {
    linked: true,
    folderName: handle.name,
    filesSynced: entries.length,
  };
}

export async function syncLinkedWebFolders(): Promise<{
  syncedRoots: number;
  filesSynced: number;
}> {
  const roots = await listSyncRoots();
  if (roots.length === 0) {
    return { syncedRoots: 0, filesSynced: 0 };
  }

  let totalFiles = 0;
  let syncedCount = 0;

  for (const root of roots) {
    try {
      const perm = await (
        root.handle as unknown as {
          queryPermission?: (opts: { mode: string }) => Promise<string>;
        }
      ).queryPermission?.({ mode: 'readwrite' });

      if (perm !== 'granted') {
        continue;
      }

      const collected = await collectFilesFromDirectoryHandle(root.handle, root.id);
      const entries = collected.map((c) => c.entry);

      await upsertSyncedEntries(entries, undefined, { syncRootId: root.id });
      await saveSyncRoot({
        ...root,
        lastSyncedAt: Date.now(),
        fileCount: entries.length,
      });

      totalFiles += entries.length;
      syncedCount += 1;
    } catch {
      // Skip roots whose permission expired
    }
  }

  return { syncedRoots: syncedCount, filesSynced: totalFiles };
}

export async function getLinkedWebFolders(): Promise<SyncRootRecord[]> {
  return listSyncRoots();
}

export async function unlinkWebFolder(id: string): Promise<void> {
  await deleteSyncRoot(id);
}

export async function launchAndroidApp(packageName: string): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  await PivotDeviceSync.launchApp({ packageName });
}

export async function uninstallAndroidApp(packageName: string): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  await PivotDeviceSync.uninstallApp({ packageName });
}

export async function subscribeToDeviceChanges(
  onChange: () => void
): Promise<() => void> {
  let listenerHandle: { remove: () => Promise<void> } | null = null;
  let debounceTimer: number | null = null;

  const triggerDebounced = () => {
    if (debounceTimer !== null) {
      window.clearTimeout(debounceTimer);
    }
    debounceTimer = window.setTimeout(() => {
      debounceTimer = null;
      onChange();
    }, 1200);
  };

  if (Capacitor.isNativePlatform()) {
    try {
      listenerHandle = await PivotDeviceSync.addListener(
        'deviceFilesChanged',
        () => {
          triggerDebounced();
        }
      );
    } catch {
      // Ignore if native listener unavailable
    }
  }

  const handleResumeLike = () => {
    if (document.visibilityState === 'visible') {
      triggerDebounced();
    }
  };
  window.addEventListener('pageshow', handleResumeLike);

  const intervalId = window.setInterval(() => {
    if (document.visibilityState === 'visible') {
      onChange();
    }
  }, 10_000);

  return () => {
    if (debounceTimer !== null) {
      window.clearTimeout(debounceTimer);
    }
    window.clearInterval(intervalId);
    window.removeEventListener('pageshow', handleResumeLike);
    listenerHandle?.remove().catch(() => {});
  };
}

export async function listDesktopDrives(
  forceRefresh = false
): Promise<DesktopDriveInfo[]> {
  if (!isElectronDesktop()) {
    const ok = await probeDesktopBridgeAvailability();
    if (!ok) return [];
  }
  const qs = forceRefresh ? '?refresh=1' : '';
  const res = await fetch(`/__pivot_desktop/drives${qs}`, { cache: 'no-store' });
  if (!res.ok) {
    throw new Error('Impossible de lister les disques de cet ordinateur.');
  }
  const data = (await res.json()) as { drives?: DesktopDriveInfo[] };
  return Array.isArray(data.drives) ? data.drives : [];
}

export async function listDesktopDirectory(dirPath: string): Promise<{
  path: string;
  parentPath: string | null;
  items: DesktopFsItem[];
}> {
  const qs = new URLSearchParams({ path: dirPath });
  const res = await fetch(`/__pivot_desktop/fs/list?${qs.toString()}`, {
    cache: 'no-store',
  });
  const json = (await res.json()) as {
    path?: string;
    parentPath?: string | null;
    items?: DesktopFsItem[];
    error?: string;
  };
  if (!res.ok || json.error) {
    throw new Error(json.error || 'Dossier inaccessible sur ce disque.');
  }
  return {
    path: json.path || dirPath,
    parentPath: json.parentPath ?? null,
    items: (Array.isArray(json.items) ? json.items : []).filter(
      (item) => item.isDirectory || !isHiddenIniFilename(item.name)
    ),
  };
}

export async function calculateDesktopFolderSizes(
  paths: string[]
): Promise<
  Array<{
    path: string;
    size?: number;
    error?: string;
    subfolders?: Array<{ path: string; size: number }>;
  }>
> {
  if (paths.length === 0) return [];
  const res = await fetch('/__pivot_desktop/fs/folder-sizes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ paths }),
  });
  const json = (await res.json().catch(() => ({}))) as {
    items?: Array<{
      path: string;
      size?: number;
      error?: string;
      subfolders?: Array<{ path: string; size: number }>;
    }>;
    error?: string;
  };
  if (!res.ok || json.error) {
    throw new Error(json.error || 'Impossible de calculer les tailles des dossiers.');
  }
  return Array.isArray(json.items) ? json.items : [];
}

export async function statDesktopPaths(paths: string[]): Promise<DesktopFsItem[]> {
  if (paths.length === 0) return [];
  const res = await fetch('/__pivot_desktop/fs/stat-paths', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ paths }),
  });
  const json = (await res.json().catch(() => ({}))) as {
    items?: DesktopFsItem[];
    error?: string;
  };
  if (!res.ok || json.error) {
    throw new Error(json.error || 'Impossible de lire les éléments déposés.');
  }
  return Array.isArray(json.items) ? json.items : [];
}

export async function checkAndroidFilesExist(
  items: Array<{ id: string; path?: string; uri?: string }>
): Promise<string[]> {
  if (!Capacitor.isNativePlatform() || items.length === 0) return [];
  try {
    if (typeof PivotDeviceSync.checkDeviceFilesExist !== 'function') {
      return [];
    }
    const res = await PivotDeviceSync.checkDeviceFilesExist({ items });
    return Array.isArray(res?.missingIds) ? res.missingIds : [];
  } catch {
    return [];
  }
}

export function getDesktopFileStreamUrl(filePath: string, version?: number): string {
  const qs = new URLSearchParams({ path: filePath });
  if (version) {
    qs.set('v', String(version));
  }
  return `/__pivot_desktop/fs/read?${qs.toString()}`;
}

export async function readDesktopFileBytes(filePath: string): Promise<Uint8Array> {
  const res = await fetch(getDesktopFileStreamUrl(filePath), {
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new Error('Impossible de lire ce fichier sur le disque.');
  }
  return new Uint8Array(await res.arrayBuffer());
}

export async function writeDesktopFileBytes(
  filePath: string,
  bytes: Uint8Array | Blob,
  options: { forceAdmin?: boolean } = {}
): Promise<{ elevated?: boolean }> {
  const qs = new URLSearchParams({ path: filePath });
  if (options.forceAdmin) {
    qs.set('admin', '1');
  }
  const body =
    bytes instanceof Blob ? bytes : new Blob([new Uint8Array(bytes)]);
  const res = await fetch(`/__pivot_desktop/fs/write-raw?${qs.toString()}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body,
  });
  const json = (await res.json().catch(() => ({}))) as {
    saved?: boolean;
    elevated?: boolean;
    error?: string;
  };
  if (!res.ok || json.error || json.saved === false) {
    throw new Error(json.error || 'Impossible d’enregistrer le fichier sur le disque.');
  }
  return { elevated: Boolean(json.elevated) };
}

export async function getDesktopAdminStatus(): Promise<{
  platform: string;
  isElevated: boolean;
  canElevate: boolean;
}> {
  if (!isElectronDesktop()) {
    const ok = await probeDesktopBridgeAvailability();
    if (!ok) return { platform: 'web', isElevated: false, canElevate: false };
  }
  try {
    const res = await fetch('/__pivot_desktop/admin-status', { cache: 'no-store' });
    if (!res.ok) return { platform: 'win32', isElevated: false, canElevate: true };
    const json = (await res.json()) as {
      platform?: string;
      isElevated?: boolean;
      canElevate?: boolean;
    };
    return {
      platform: json.platform || 'win32',
      isElevated: Boolean(json.isElevated),
      canElevate: Boolean(json.canElevate),
    };
  } catch {
    return { platform: 'win32', isElevated: false, canElevate: false };
  }
}

export async function listInstalledDesktopApps(
  forceRefresh = false
): Promise<InstalledAppEntry[]> {
  if (!isElectronDesktop()) {
    const ok = await probeDesktopBridgeAvailability();
    if (!ok) return [];
  }
  const qs = forceRefresh ? '?refresh=1' : '';
  const res = await fetch(`/__pivot_desktop/installed-apps${qs}`, {
    cache: 'no-store',
  });
  if (!res.ok) return [];
  const json = (await res.json()) as { apps?: InstalledAppEntry[] };
  return Array.isArray(json.apps) ? json.apps : [];
}

export async function launchDesktopApp(app: InstalledAppEntry): Promise<void> {
  const res = await fetch('/__pivot_desktop/apps/launch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      packageName: app.packageName,
      launchPath: app.launchPath || '',
    }),
  });
  const json = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok || json.error) {
    throw new Error(json.error || 'Impossible de lancer cette application.');
  }
}

export async function uninstallDesktopApp(app: InstalledAppEntry): Promise<void> {
  const res = await fetch('/__pivot_desktop/apps/uninstall', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      packageName: app.packageName,
      uninstallString: app.uninstallString || '',
    }),
  });
  const json = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok || json.error) {
    throw new Error(json.error || 'Impossible de lancer la désinstallation.');
  }
}

export interface ExternalOpenPlatformInfo {
  androidNative: boolean;
  desktopBridge: boolean;
  desktopPlatform: string;
}

export async function detectExternalOpenCapabilities(): Promise<ExternalOpenPlatformInfo> {
  if (Capacitor.isNativePlatform()) {
    return {
      androidNative: true,
      desktopBridge: false,
      desktopPlatform: 'android',
    };
  }
  const hasDesktop = isElectronDesktop() || (await probeDesktopBridgeAvailability());
  if (hasDesktop) {
    try {
      const res = await fetch('/__pivot_desktop/capabilities', { cache: 'no-store' });
      if (res.ok) {
        const cap = (await res.json()) as { available?: boolean; platform?: string };
        if (cap.available) {
          return {
            androidNative: false,
            desktopBridge: true,
            desktopPlatform: cap.platform || 'desktop',
          };
        }
      }
    } catch {
      // Ignore probe failures
    }
  }
  return {
    androidNative: false,
    desktopBridge: false,
    desktopPlatform: 'web',
  };
}

export interface OpenExternalFileOptions {
  fileName: string;
  bytes?: Uint8Array;
  filePath?: string;
  fileUri?: string;
  mimeType?: string;
  magnetUri?: string;
  action?: 'open' | 'openWith' | 'magnet';
  chooserTitle?: string;
}

function isUnimplementedPluginError(err: unknown): boolean {
  if (!err) return false;
  const msg = err instanceof Error ? err.message : String(err);
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  return (
    code.toUpperCase() === 'UNIMPLEMENTED' ||
    /not implemented/i.test(msg) ||
    /unimplemented/i.test(msg)
  );
}

function isUserCancelledError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /cancel/i.test(msg);
}

function sanitizeSafeOpenFilename(name: string): string {
  const base = (name || 'fichier.torrent').split(/[\\/]/).pop() || 'fichier.torrent';
  const cleaned = base.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim();
  return cleaned || 'fichier.torrent';
}

export interface OpenExternalFileResult {
  opened: boolean;
  mode:
    | 'android'
    | 'android-share-fallback'
    | 'android-magnet-fallback'
    | 'android-cancelled'
    | 'desktop-open'
    | 'desktop-open-with'
    | 'desktop-magnet'
    | 'web-magnet'
    | 'unsupported';
}

export type NativeVideoPlayerResult =
  | { opened: true; engine: 'libvlc' }
  | { opened: false; reason: 'not-native' | 'missing-source' | 'unimplemented' | 'error'; message?: string };

export async function openVideoWithNativePlayer(options: {
  filePath?: string;
  fileUri?: string;
  title?: string;
  mimeType?: string;
}): Promise<NativeVideoPlayerResult> {
  if (!Capacitor.isNativePlatform()) {
    return { opened: false, reason: 'not-native' };
  }
  if (!options.filePath && !options.fileUri) {
    return { opened: false, reason: 'missing-source' };
  }
  if (!PivotDeviceSync.openNativeVideoPlayer) {
    return { opened: false, reason: 'unimplemented' };
  }
  try {
    const res = await PivotDeviceSync.openNativeVideoPlayer({
      path: options.filePath,
      uri: options.fileUri,
      title: options.title,
      mimeType: options.mimeType,
    });
    if (res?.opened) {
      return { opened: true, engine: 'libvlc' };
    }
    return { opened: false, reason: 'error' };
  } catch (err) {
    if (isUnimplementedPluginError(err)) {
      return { opened: false, reason: 'unimplemented' };
    }
    return {
      opened: false,
      reason: 'error',
      message: err instanceof Error ? err.message : undefined,
    };
  }
}

export async function openFileWithExternalProgram(
  options: OpenExternalFileOptions
): Promise<OpenExternalFileResult> {
  const action = options.action || 'open';
  const mimeType = options.mimeType || 'application/octet-stream';

  // Android native (Capacitor APK)
  if (Capacitor.isNativePlatform()) {
    if (action === 'magnet' && options.magnetUri) {
      if (PivotDeviceSync.openExternalUri) {
        try {
          await PivotDeviceSync.openExternalUri({ url: options.magnetUri });
          return { opened: true, mode: 'android' };
        } catch (err) {
          if (!isUnimplementedPluginError(err)) {
            throw err;
          }
        }
      }
      // Fallback for already-installed APKs without openExternalUri compiled in
      const a = document.createElement('a');
      a.href = options.magnetUri;
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      a.remove();
      return { opened: true, mode: 'android-magnet-fallback' };
    }

    if (PivotDeviceSync.openFileWithSystem) {
      const payload: {
        path?: string;
        uri?: string;
        fileName?: string;
        dataBase64?: string;
        mimeType?: string;
        chooserTitle?: string;
        forceChooser?: boolean;
      } = {
        fileName: options.fileName,
        mimeType,
        chooserTitle: options.chooserTitle || 'Ouvrir avec un programme torrent',
        forceChooser: false,
      };
      if (options.filePath) payload.path = options.filePath;
      if (options.fileUri) payload.uri = options.fileUri;
      // Provide base64 when file isn't directly backed by a device path/uri
      if ((!options.filePath && !options.fileUri) && options.bytes && options.bytes.byteLength > 0) {
        payload.dataBase64 = uint8ToBase64(options.bytes);
      }
      try {
        await PivotDeviceSync.openFileWithSystem(payload);
        return { opened: true, mode: 'android' };
      } catch (err) {
        if (!isUnimplementedPluginError(err)) {
          throw err;
        }
      }
    }

    // Fallback for already-installed APKs without openFileWithSystem compiled in:
    // use pre-compiled @capacitor/filesystem + @capacitor/share system sheet.
    try {
      let dataBase64 = '';
      if (options.bytes && options.bytes.byteLength > 0) {
        dataBase64 = uint8ToBase64(options.bytes);
      } else if (options.filePath || options.fileUri) {
        const readRes = await PivotDeviceSync.readDeviceFile({
          path: options.filePath,
          uri: options.fileUri,
        });
        dataBase64 = readRes.dataBase64 || '';
      }

      const safeName = sanitizeSafeOpenFilename(options.fileName);
      if (dataBase64) {
        await Filesystem.rmdir({
          path: 'PivotOpen',
          directory: Directory.Cache,
          recursive: true,
        }).catch(() => {});
        const writeRes = await Filesystem.writeFile({
          path: `PivotOpen/${safeName}`,
          data: dataBase64,
          directory: Directory.Cache,
          recursive: true,
        });
        await Share.share({
          title: safeName,
          url: writeRes.uri,
          dialogTitle: options.chooserTitle || 'Ouvrir avec une app torrent',
        });
        return { opened: true, mode: 'android-share-fallback' };
      }

      if (options.magnetUri && /^magnet:\?/i.test(options.magnetUri)) {
        const a = document.createElement('a');
        a.href = options.magnetUri;
        a.rel = 'noopener noreferrer';
        document.body.appendChild(a);
        a.click();
        a.remove();
        return { opened: true, mode: 'android-magnet-fallback' };
      }

      throw new Error(
        'Impossible de lire le fichier pour le partager vers une application torrent.'
      );
    } catch (err) {
      if (isUserCancelledError(err)) {
        return { opened: false, mode: 'android-cancelled' };
      }
      throw err;
    }
  }

  // Desktop loopback bridge (Electron or local server)
  const hasDesktop = isElectronDesktop() || (await probeDesktopBridgeAvailability());
  if (hasDesktop) {
    const body: Record<string, unknown> = {
      action,
      fileName: options.fileName,
      mimeType,
    };
    if (options.magnetUri) {
      body.magnetUri = options.magnetUri;
    }
    if (options.filePath) {
      body.filePath = options.filePath;
    }
    if (action !== 'magnet' && !options.filePath && options.bytes && options.bytes.byteLength > 0) {
      body.dataBase64 = uint8ToBase64(options.bytes);
    }
    const res = await fetch('/__pivot_desktop/fs/open-external', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as { error?: string; mode?: string };
    if (!res.ok || json.error) {
      throw new Error(json.error || 'Impossible d’ouvrir ce fichier avec un programme externe.');
    }
    return {
      opened: true,
      mode:
        action === 'magnet'
          ? 'desktop-magnet'
          : action === 'openWith'
          ? 'desktop-open-with'
          : 'desktop-open',
    };
  }

  // Web browser fallback: trigger magnet URI handler safely if available
  if (options.magnetUri && /^magnet:\?/i.test(options.magnetUri)) {
    const a = document.createElement('a');
    a.href = options.magnetUri;
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    a.remove();
    return { opened: true, mode: 'web-magnet' };
  }

  return { opened: false, mode: 'unsupported' };
}

export async function createDesktopFolder(dirPath: string): Promise<void> {
  const res = await fetch('/__pivot_desktop/fs/mkdir', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: dirPath }),
  });
  const json = (await res.json()) as { created?: boolean; error?: string };
  if (!res.ok || json.error) {
    throw new Error(json.error || 'Impossible de créer le dossier sur le disque.');
  }
}

export async function renameDesktopPath(
  fromPath: string,
  toPath: string
): Promise<void> {
  if (!fromPath || !toPath || fromPath === toPath) return;
  const res = await fetch('/__pivot_desktop/fs/rename', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fromPath, toPath }),
  });
  const json = (await res.json().catch(() => ({}))) as {
    renamed?: boolean;
    error?: string;
  };
  if (!res.ok || json.error) {
    throw new Error(json.error || 'Impossible de renommer cet élément.');
  }
}

function emitDeletedDevicePathsEvent(detail: {
  paths?: string[];
  uris?: string[];
  isDirectory?: boolean;
}) {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent('pivot:device-paths-deleted', { detail }));
  } catch {
    // Ignore event dispatch errors
  }
}

export async function deleteDesktopPath(
  targetPath: string,
  isDirectory: boolean,
  options: { forceAdmin?: boolean } = {}
): Promise<void> {
  const res = await fetch('/__pivot_desktop/fs/delete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      path: targetPath,
      isDirectory,
      forceAdmin: Boolean(options.forceAdmin),
    }),
  });
  const json = (await res.json()) as { deleted?: boolean; error?: string };
  if (!res.ok || json.error) {
    throw new Error(json.error || 'Impossible de supprimer cet élément.');
  }
  await removeSyncedEntriesByDevicePaths({
    paths: [targetPath],
    isDirectory,
    source: 'desktop-device',
  }).catch(() => {});
  emitDeletedDevicePathsEvent({ paths: [targetPath], isDirectory });
}

export async function copyDesktopPaths(
  fromPaths: string[],
  toDirPath: string,
  conflictAction?: 'overwrite' | 'keep-both' | 'skip'
): Promise<{ processedCount: number; skippedCount: number; errors: string[] }> {
  const res = await fetch('/__pivot_desktop/fs/copy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fromPaths, toDirPath, conflictAction }),
  });
  const json = (await res.json()) as {
    ok?: boolean;
    processedCount?: number;
    skippedCount?: number;
    errors?: string[];
    error?: string;
  };
  if (!res.ok || json.error) {
    throw new Error(json.error || 'Impossible de copier sur le disque.');
  }
  return {
    processedCount: Number(json.processedCount || 0),
    skippedCount: Number(json.skippedCount || 0),
    errors: Array.isArray(json.errors) ? json.errors : [],
  };
}

export async function moveDesktopPaths(
  fromPaths: string[],
  toDirPath: string,
  conflictAction?: 'overwrite' | 'keep-both' | 'skip'
): Promise<{ processedCount: number; skippedCount: number; errors: string[] }> {
  const res = await fetch('/__pivot_desktop/fs/move', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fromPaths, toDirPath, conflictAction }),
  });
  const json = (await res.json()) as {
    ok?: boolean;
    processedCount?: number;
    skippedCount?: number;
    errors?: string[];
    error?: string;
  };
  if (!res.ok || json.error) {
    throw new Error(json.error || 'Impossible de déplacer sur le disque.');
  }
  return {
    processedCount: Number(json.processedCount || 0),
    skippedCount: Number(json.skippedCount || 0),
    errors: Array.isArray(json.errors) ? json.errors : [],
  };
}

let cachedDragStagingRoot = '';

export async function getDesktopDragStagingRoot(): Promise<string> {
  if (cachedDragStagingRoot) return cachedDragStagingRoot;
  const res = await fetch('/__pivot_desktop/drag/staging-root', { cache: 'no-store' });
  const json = (await res.json().catch(() => ({}))) as { stagingRoot?: string };
  if (res.ok && json.stagingRoot) {
    cachedDragStagingRoot = json.stagingRoot;
    return cachedDragStagingRoot;
  }
  throw new Error('Dossier temporaire de glisser-déposer indisponible.');
}

export async function createDesktopDragStagingFolder(dirPath: string): Promise<string> {
  const res = await fetch('/__pivot_desktop/drag/stage-mkdir', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: dirPath }),
  });
  const json = (await res.json().catch(() => ({}))) as {
    path?: string;
    error?: string;
  };
  if (!res.ok || !json.path) {
    throw new Error(json.error || 'Impossible de préparer le dossier temporaire.');
  }
  return json.path;
}

export async function writeDesktopDragStagingFile(
  filePath: string,
  bytes: Uint8Array | Blob
): Promise<string> {
  const qs = new URLSearchParams({ path: filePath });
  const body = bytes instanceof Blob ? bytes : new Blob([new Uint8Array(bytes)]);
  const res = await fetch(`/__pivot_desktop/drag/stage-write-raw?${qs.toString()}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body,
  });
  const json = (await res.json().catch(() => ({}))) as {
    path?: string;
    error?: string;
  };
  if (!res.ok || !json.path) {
    throw new Error(json.error || 'Impossible de préparer le fichier temporaire.');
  }
  return json.path;
}

export async function copyToDesktopDragStaging(
  fromPaths: string[],
  toDirPath: string
): Promise<void> {
  const res = await fetch('/__pivot_desktop/drag/stage-copy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fromPaths, toDirPath }),
  });
  if (!res.ok) {
    throw new Error('Impossible de copier vers le dossier temporaire.');
  }
}

export interface MobileFolderListing {
  rootPath: string;
  currentPath: string;
  parentPath: string;
  allFilesAccess: boolean;
  directories: DeviceDirectoryItem[];
  files: ScannedDeviceFile[];
}

export async function getMobileStorageRoots(): Promise<{
  roots: DeviceStorageRoot[];
  safTrees: SafTreeRoot[];
  allFilesAccess: boolean;
  persistedTrees: number;
}> {
  if (!Capacitor.isNativePlatform()) {
    return { roots: [], safTrees: [], allFilesAccess: false, persistedTrees: 0 };
  }
  return PivotDeviceSync.getDeviceStorageRoots();
}

export async function listMobileDirectoryContents(options?: {
  dirPath?: string;
  safTreeUri?: string;
  documentId?: string;
}): Promise<MobileFolderListing> {
  if (!Capacitor.isNativePlatform()) {
    return {
      rootPath: '',
      currentPath: '',
      parentPath: '',
      allFilesAccess: false,
      directories: [],
      files: [],
    };
  }
  const listing = await PivotDeviceSync.listDeviceDirectoryContents(options);
  return {
    ...listing,
    files: (listing.files || []).filter((f) => !isHiddenIniFilename(f.name)),
  };
}

export async function renameMobilePath(options: {
  path?: string;
  uri?: string;
  newName: string;
}) {
  if (!Capacitor.isNativePlatform()) {
    return { renamed: false };
  }
  return PivotDeviceSync.renameDeviceFile(options);
}

export async function deleteMobilePath(options: {
  path?: string;
  uri?: string;
}) {
  if (!Capacitor.isNativePlatform()) {
    return { deleted: false };
  }
  const res = await PivotDeviceSync.deleteDeviceFile(options);
  if (res?.deleted) {
    await removeSyncedEntriesByDevicePaths({
      paths: options.path ? [options.path] : [],
      uris: options.uri ? [options.uri] : [],
      isDirectory: true,
      source: 'android-device',
    }).catch(() => {});
    emitDeletedDevicePathsEvent({
      paths: options.path ? [options.path] : [],
      uris: options.uri ? [options.uri] : [],
      isDirectory: true,
    });
  }
  return res;
}

export async function readMobileFileBytes(options: {
  path?: string;
  uri?: string;
}): Promise<Uint8Array> {
  const res = await PivotDeviceSync.readDeviceFile(options);
  const bin = atob(res.dataBase64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export async function createMobileFolder(parentPath: string, name: string) {
  return PivotDeviceSync.createDeviceDirectory({ parentPath, name });
}

export async function writeMobileFileBytes(params: {
  path?: string;
  dirPath: string;
  name: string;
  bytes: Uint8Array;
  uri?: string;
  overwriteOnly?: boolean;
}): Promise<{
  saved?: boolean;
  path: string;
  uri: string;
  size: number;
  modifiedAt: number;
  needsAllFilesAccess?: boolean;
  error?: string;
}> {
  const cleanDir = params.dirPath.replace(/\/+$/, '');
  const fullPath =
    params.path && params.path.trim()
      ? params.path.trim()
      : cleanDir
      ? `${cleanDir}/${params.name}`
      : undefined;
  return PivotDeviceSync.writeDeviceFile({
    path: fullPath,
    uri: params.uri,
    folder: cleanDir || 'Documents/Pivot',
    name: params.name,
    dataBase64: uint8ToBase64(params.bytes),
    overwriteOnly: params.overwriteOnly,
  });
}

export async function transferMobilePath(params: {
  sourcePath?: string;
  sourceUri?: string;
  safTreeUri?: string;
  documentId?: string;
  targetDirPath: string;
  name: string;
  mode: 'copy' | 'move';
  isDirectory?: boolean;
  conflictAction?: 'overwrite' | 'keep-both' | 'skip';
  onProgress?: (info: { items?: number; bytes?: number; currentName?: string }) => void;
}): Promise<{
  ok: boolean;
  newPath?: string;
  newUri?: string;
  parentFolderName?: string;
  modifiedAt?: number;
  needsAllFilesAccess?: boolean;
  error?: string;
}> {
  if (!Capacitor.isNativePlatform()) {
    return { ok: false };
  }
  const cleanTargetDir = params.targetDirPath.replace(/\/+$/, '');

  // Descendant guard on JS side as well
  if (params.isDirectory && params.sourcePath) {
    const cleanSrc = params.sourcePath.replace(/\/+$/, '');
    if (cleanTargetDir === cleanSrc || cleanTargetDir.startsWith(`${cleanSrc}/`)) {
      return {
        ok: false,
        error: 'Impossible de transférer un dossier dans lui-même.',
      };
    }
  }

  let targetName = params.name;
  if (params.conflictAction && cleanTargetDir) {
    const destListing = await listMobileDirectoryContents({ dirPath: cleanTargetDir }).catch(
      () => null
    );
    if (destListing) {
      const existingNames = new Set(
        [
          ...(destListing.directories || []).map((d) => d.name.toLowerCase()),
          ...(destListing.files || []).map((f) => f.name.toLowerCase()),
        ]
      );
      const lower = targetName.toLowerCase();
      if (existingNames.has(lower)) {
        if (params.conflictAction === 'skip') {
          return { ok: true };
        }
        if (params.conflictAction === 'overwrite') {
          const matchDir = (destListing.directories || []).find(
            (d) => d.name.toLowerCase() === lower
          );
          const matchFile = (destListing.files || []).find(
            (f) => f.name.toLowerCase() === lower
          );
          const existingTargetPath =
            matchDir?.path || matchFile?.path || `${cleanTargetDir}/${params.name}`;
          const srcClean = (params.sourcePath || '').replace(/\/+$/, '').toLowerCase();
          if (existingTargetPath.replace(/\/+$/, '').toLowerCase() !== srcClean) {
            await PivotDeviceSync.deleteDeviceFile({
              path: matchDir?.path || matchFile?.path || `${cleanTargetDir}/${params.name}`,
              uri: matchDir?.uri || matchFile?.uri,
            }).catch(() => {});
          }
        } else if (params.conflictAction === 'keep-both') {
          const dot = params.isDirectory ? -1 : params.name.lastIndexOf('.');
          const stem = dot > 0 ? params.name.slice(0, dot) : params.name;
          const ext = dot > 0 ? params.name.slice(dot) : '';
          let idx = 1;
          while (existingNames.has(`${stem} (${idx})${ext}`.toLowerCase()) && idx < 500) {
            idx += 1;
          }
          targetName = `${stem} (${idx})${ext}`;
        }
      }
    }
  }

  let nativeNeedsAllFiles = false;
  try {
    const res = await PivotDeviceSync.transferDevicePath({
      sourcePath: params.sourcePath,
      sourceUri: params.sourceUri,
      safTreeUri: params.safTreeUri,
      documentId: params.documentId,
      targetDirPath: cleanTargetDir,
      name: targetName,
      mode: params.mode,
      isDirectory: params.isDirectory,
    });
    if (res && res.ok) {
      params.onProgress?.({ items: 1, currentName: params.name });
      return res;
    }
    if (res?.needsAllFilesAccess) {
      nativeNeedsAllFiles = true;
    }
    if (res?.error && /lui-même/i.test(res.error)) {
      return res;
    }
  } catch {
    // Fallback below for pre-OTA APK builds or SAF directory trees
  }

  // Fallback path (compatible with existing APK binaries & SAF directory trees)
  if (!params.isDirectory) {
    params.onProgress?.({ items: 0, currentName: params.name });
    if (params.mode === 'move') {
      const moved = await PivotDeviceSync.moveDeviceFile({
        sourcePath: params.sourcePath,
        sourceUri: params.sourceUri,
        targetDirPath: cleanTargetDir,
        fileName: targetName,
      });
      if (moved.moved) {
        params.onProgress?.({ items: 1, currentName: targetName });
      }
      return {
        ok: Boolean(moved.moved),
        newPath: moved.newPath,
        newUri: moved.newUri,
        parentFolderName: moved.parentFolderName,
        modifiedAt: moved.modifiedAt,
        needsAllFilesAccess: moved.needsAllFilesAccess,
      };
    }
    const bytes = await readMobileFileBytes({
      path: params.sourcePath,
      uri: params.sourceUri,
    });
    const written = await writeMobileFileBytes({
      dirPath: cleanTargetDir,
      name: targetName,
      bytes,
    });
    if (written.path) {
      params.onProgress?.({ items: 1, bytes: bytes.byteLength, currentName: targetName });
    }
    return {
      ok: Boolean(written.path),
      newPath: written.path,
      newUri: written.uri,
      parentFolderName: cleanTargetDir.split('/').pop() || '',
      modifiedAt: written.modifiedAt,
    };
  }

  // Recursive JS fallback for directories (including SAF trees)
  const isSaf = Boolean(
    params.safTreeUri || (params.sourceUri && params.sourceUri.startsWith('content://'))
  );
  const destSubDir = `${cleanTargetDir}/${targetName}`;
  const created = await PivotDeviceSync.createDeviceDirectory({
    parentPath: cleanTargetDir,
    name: targetName,
  });
  if (!created.created && created.needsAllFilesAccess) {
    return { ok: false, needsAllFilesAccess: true };
  }
  const actualDestDir = created.path || destSubDir;
  let listing;
  try {
    listing = await PivotDeviceSync.listDeviceDirectoryContents({
      dirPath: isSaf ? undefined : params.sourcePath,
      safTreeUri: params.safTreeUri || (isSaf ? params.sourceUri : undefined),
      documentId: params.documentId,
    });
  } catch {
    if (nativeNeedsAllFiles) {
      return { ok: false, needsAllFilesAccess: true };
    }
    return { ok: false };
  }

  for (const childFile of listing.files || []) {
    const fileRes = await transferMobilePath({
      sourcePath: childFile.path,
      sourceUri: childFile.uri,
      targetDirPath: actualDestDir,
      name: childFile.name,
      mode: params.mode,
      isDirectory: false,
      onProgress: params.onProgress,
    });
    if (!fileRes.ok) {
      return fileRes;
    }
  }
  for (const childDir of listing.directories || []) {
    const dirRes = await transferMobilePath({
      sourcePath: childDir.path,
      sourceUri: childDir.uri,
      safTreeUri: childDir.safTreeUri || params.safTreeUri,
      documentId: childDir.documentId,
      targetDirPath: actualDestDir,
      name: childDir.name,
      mode: params.mode,
      isDirectory: true,
      onProgress: params.onProgress,
    });
    if (!dirRes.ok) {
      return dirRes;
    }
  }
  if (params.mode === 'move' && (params.sourcePath || params.sourceUri)) {
    await PivotDeviceSync.deleteDeviceFile({
      path: params.sourcePath,
      uri: params.sourceUri,
    }).catch(() => {});
  }
  params.onProgress?.({ items: 1, currentName: params.name });
  return {
    ok: true,
    newPath: actualDestDir,
    parentFolderName: cleanTargetDir.split('/').pop() || '',
    modifiedAt: Date.now(),
  };
}

function buildPivotTrashCacheCategory(pivotFiles: FileEntry[]): DeepCleanCategory | null {
  const candidates = pivotFiles.filter(
    (f) => !f.isSystem && f.kind !== 'folder' && (f.trashed || f.isCache)
  );
  if (candidates.length === 0) return null;
  const items: DeepCleanItem[] = candidates
    .map((f) => ({
      id: `pivot-${f.id}`,
      name: f.name,
      path: f.trashed ? 'Corbeille Pivot' : 'Cache Pivot',
      size: Math.max(0, f.size || 0),
      modifiedAt: f.modifiedAt || Date.now(),
      isDirectory: false,
      categoryId: 'pivot_trash_cache',
      source: 'pivot-idb' as const,
      reason: f.trashed ? 'Élément dans la corbeille Pivot' : 'Cache interne Pivot',
      pivotFileId: f.id,
      defaultSelected: true,
    }))
    .sort((a, b) => b.size - a.size);
  const totalBytes = items.reduce((acc, it) => acc + it.size, 0);
  return {
    id: 'pivot_trash_cache',
    title: 'Corbeille & cache interne Pivot',
    description: 'Fichiers supprimés ou mis en cache dans la bibliothèque Pivot.',
    safetyLevel: 'safe',
    defaultSelected: true,
    totalBytes,
    itemCount: items.length,
    items,
  };
}

export async function scanDeepStorageJunk(
  pivotFiles: FileEntry[]
): Promise<DeepCleanScanResult> {
  let platform: 'windows' | 'android' | 'web' = 'web';
  let allFilesAccess = true;
  let categories: DeepCleanCategory[] = [];

  if (Capacitor.isNativePlatform()) {
    platform = 'android';
    const nativeRes = await PivotDeviceSync.scanDeepStorageJunk();
    allFilesAccess = Boolean(nativeRes.allFilesAccess);
    categories = Array.isArray(nativeRes.categories) ? nativeRes.categories : [];
  } else if (isElectronDesktop() || (await probeDesktopBridgeAvailability())) {
    platform = 'windows';
    const res = await fetch('/__pivot_desktop/cleaner/scan', { cache: 'no-store' });
    if (!res.ok) {
      throw new Error('Impossible d’analyser le stockage Windows.');
    }
    const json = (await res.json()) as DeepCleanScanResult;
    categories = Array.isArray(json.categories) ? json.categories : [];
  }

  const pivotCat = buildPivotTrashCacheCategory(pivotFiles);
  if (pivotCat) {
    categories = [...categories, pivotCat];
  }

  // Normalize sorting: items descending by size, categories descending by totalBytes
  const normalizedCategories = categories
    .map((cat) => {
      const sortedItems = [...(cat.items || [])]
        .filter((it) => it.isDirectory || !isHiddenIniFilename(it.name))
        .sort((a, b) => (b.size || 0) - (a.size || 0));
      const totalBytes = sortedItems.reduce((acc, it) => acc + (it.size || 0), 0);
      return {
        ...cat,
        items: sortedItems,
        itemCount: sortedItems.length,
        totalBytes,
      };
    })
    .filter((cat) => cat.itemCount > 0)
    .sort((a, b) => b.totalBytes - a.totalBytes);

  let totalReclaimableBytes = 0;
  let recommendedBytes = 0;
  let totalItems = 0;
  for (const cat of normalizedCategories) {
    totalReclaimableBytes += cat.totalBytes;
    totalItems += cat.itemCount;
    for (const it of cat.items) {
      if (it.defaultSelected) recommendedBytes += it.size || 0;
    }
  }

  return {
    scannedAt: Date.now(),
    platform,
    totalReclaimableBytes,
    recommendedBytes,
    totalItems,
    allFilesAccess,
    categories: normalizedCategories,
  };
}

export async function executeDeepStorageClean(
  selectedItems: DeepCleanItem[]
): Promise<DeepCleanDeleteResult> {
  let deletedCount = 0;
  let failedCount = 0;
  let freedBytes = 0;
  const errors: string[] = [];

  const pivotItems = selectedItems.filter(
    (it) => it.source === 'pivot-idb' && it.pivotFileId
  );
  const windowsItems = selectedItems.filter((it) => it.source === 'windows');
  const androidItems = selectedItems.filter((it) => it.source === 'android');

  if (pivotItems.length > 0) {
    const ids = pivotItems.map((it) => it.pivotFileId!).filter(Boolean);
    await permanentlyDeleteMultipleFiles(ids, { syncToDevice: false });
    deletedCount += pivotItems.length;
    freedBytes += pivotItems.reduce((acc, it) => acc + (it.size || 0), 0);
  }

  if (windowsItems.length > 0) {
    const res = await fetch('/__pivot_desktop/cleaner/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: windowsItems.map((it) => ({
          path: it.path,
          isDirectory: Boolean(it.isDirectory),
          size: it.size || 0,
        })),
      }),
    });
    const json = (await res.json()) as DeepCleanDeleteResult & { error?: string };
    if (!res.ok) {
      failedCount += windowsItems.length;
      errors.push(json.error || 'Erreur suppression Windows.');
    } else {
      deletedCount += Number(json.deletedCount || 0);
      failedCount += Number(json.failedCount || 0);
      freedBytes += Number(json.freedBytes || 0);
      if (Array.isArray(json.errors)) errors.push(...json.errors);
      if (Number(json.deletedCount || 0) > 0) {
        const winPaths = windowsItems.map((it) => it.path).filter(Boolean);
        await removeSyncedEntriesByDevicePaths({
          paths: winPaths,
          isDirectory: true,
          source: 'desktop-device',
        }).catch(() => {});
        emitDeletedDevicePathsEvent({ paths: winPaths, isDirectory: true });
      }
    }
  }

  if (androidItems.length > 0 && Capacitor.isNativePlatform()) {
    const nativeRes = await PivotDeviceSync.deleteDeepStorageItems({
      items: androidItems.map((it) => ({
        path: it.path,
        isDirectory: Boolean(it.isDirectory),
        size: it.size || 0,
      })),
    });
    deletedCount += Number(nativeRes.deletedCount || 0);
    failedCount += Number(nativeRes.failedCount || 0);
    freedBytes += Number(nativeRes.freedBytes || 0);
    if (Array.isArray(nativeRes.errors)) errors.push(...nativeRes.errors);
    if (Number(nativeRes.deletedCount || 0) > 0) {
      const androidPaths = androidItems.map((it) => it.path).filter(Boolean);
      await removeSyncedEntriesByDevicePaths({
        paths: androidPaths,
        isDirectory: true,
        source: 'android-device',
      }).catch(() => {});
      emitDeletedDevicePathsEvent({ paths: androidPaths, isDirectory: true });
    }
  }

  return {
    deletedCount,
    failedCount,
    freedBytes,
    errors,
  };
}


