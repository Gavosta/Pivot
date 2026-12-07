import { Capacitor } from '@capacitor/core';
import type {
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
  listSyncRoots,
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

export async function syncDesktopLibrary(): Promise<{
  filesSynced: number;
  userFolders: DesktopUserFolder[];
}> {
  if (!isElectronDesktop()) {
    const ok = await probeDesktopBridgeAvailability();
    if (!ok) return { filesSynced: 0, userFolders: [] };
  }
  const res = await fetch('/__pivot_desktop/scan-library', { cache: 'no-store' });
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
  const mappedEntries: FileEntry[] = (json.files || []).map((item) => ({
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
} = {}): Promise<MobileSyncSummary> {
  if (!Capacitor.isNativePlatform()) {
    if (isElectronDesktop()) {
      const desktopRes = await syncDesktopLibrary();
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

  const [scanRes, appsRes] = await Promise.all([
    PivotDeviceSync.scanDeviceFiles().catch(() => ({
      files: [] as ScannedDeviceFile[],
      total: 0,
      allFilesAccess: status.allFilesAccess,
    })),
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
  const mappedEntries: FileEntry[] = (scanRes.files || []).map((item) => ({
    id: item.id,
    name: item.name,
    parentId: mapScannedFileToParentId(item),
    kind: item.kind,
    size: item.size || 0,
    mimeType: item.mimeType || 'application/octet-stream',
    createdAt: item.modifiedAt || now,
    modifiedAt: item.modifiedAt || now,
    trashed: false,
    source: 'android-device',
    devicePath: item.path,
    deviceUri: item.uri,
    parentFolderName: item.parentFolder,
  }));

  await upsertSyncedEntries(mappedEntries, undefined, 'android-device');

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
  limit = 1000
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
      try {
        const file = await (handle as FileSystemFileHandle).getFile();
        const kind = detectKindFromFilename(file.name, file.type);
        const entryId = `foldersync-${syncRootId}-${relPath}`;
        let smallBlob: Uint8Array | undefined;
        if (file.size <= 3 * 1024 * 1024) {
          smallBlob = new Uint8Array(await file.arrayBuffer());
        }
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
          blob: smallBlob,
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
  const blobs = new Map<string, Uint8Array>();
  for (const item of collected) {
    if (item.blob) blobs.set(item.entry.id, item.blob);
  }

  await saveSyncRoot({
    id: rootId,
    name: handle.name,
    handle,
    lastSyncedAt: Date.now(),
    fileCount: entries.length,
  });

  await upsertSyncedEntries(entries, blobs, { syncRootId: rootId });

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
      const blobs = new Map<string, Uint8Array>();
      for (const item of collected) {
        if (item.blob) blobs.set(item.entry.id, item.blob);
      }

      await upsertSyncedEntries(entries, blobs, { syncRootId: root.id });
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
  }, 45_000);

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
    items: Array.isArray(json.items) ? json.items : [],
  };
}

export function getDesktopFileStreamUrl(filePath: string): string {
  const qs = new URLSearchParams({ path: filePath });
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
  bytes: Uint8Array | Blob
): Promise<void> {
  const qs = new URLSearchParams({ path: filePath });
  const body =
    bytes instanceof Blob ? bytes : new Blob([new Uint8Array(bytes)]);
  const res = await fetch(`/__pivot_desktop/fs/write-raw?${qs.toString()}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body,
  });
  const json = (await res.json()) as { saved?: boolean; error?: string };
  if (!res.ok || json.error) {
    throw new Error(json.error || 'Impossible d’enregistrer le fichier sur le disque.');
  }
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
  const res = await fetch('/__pivot_desktop/fs/rename', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fromPath, toPath }),
  });
  const json = (await res.json()) as { renamed?: boolean; error?: string };
  if (!res.ok || json.error) {
    throw new Error(json.error || 'Impossible de renommer cet élément.');
  }
}

export async function deleteDesktopPath(
  targetPath: string,
  isDirectory: boolean
): Promise<void> {
  const res = await fetch('/__pivot_desktop/fs/delete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: targetPath, isDirectory }),
  });
  const json = (await res.json()) as { deleted?: boolean; error?: string };
  if (!res.ok || json.error) {
    throw new Error(json.error || 'Impossible de supprimer cet élément.');
  }
}

export async function copyDesktopPaths(
  fromPaths: string[],
  toDirPath: string
): Promise<{ processedCount: number; skippedCount: number; errors: string[] }> {
  const res = await fetch('/__pivot_desktop/fs/copy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fromPaths, toDirPath }),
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
  toDirPath: string
): Promise<{ processedCount: number; skippedCount: number; errors: string[] }> {
  const res = await fetch('/__pivot_desktop/fs/move', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fromPaths, toDirPath }),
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
  return PivotDeviceSync.listDeviceDirectoryContents(options);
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
  return PivotDeviceSync.deleteDeviceFile(options);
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
  dirPath: string;
  name: string;
  bytes: Uint8Array;
}): Promise<{ path: string; uri: string; size: number; modifiedAt: number }> {
  const cleanDir = params.dirPath.replace(/\/+$/, '');
  const fullPath = cleanDir ? `${cleanDir}/${params.name}` : undefined;
  return PivotDeviceSync.writeDeviceFile({
    path: fullPath,
    folder: cleanDir || 'Documents/Pivot',
    name: params.name,
    dataBase64: uint8ToBase64(params.bytes),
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

  let nativeNeedsAllFiles = false;
  try {
    const res = await PivotDeviceSync.transferDevicePath({
      sourcePath: params.sourcePath,
      sourceUri: params.sourceUri,
      safTreeUri: params.safTreeUri,
      documentId: params.documentId,
      targetDirPath: cleanTargetDir,
      name: params.name,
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
    if (res && typeof res.ok === 'boolean' && !params.isDirectory) {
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
        fileName: params.name,
      });
      if (moved.moved) {
        params.onProgress?.({ items: 1, currentName: params.name });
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
      name: params.name,
      bytes,
    });
    if (written.path) {
      params.onProgress?.({ items: 1, bytes: bytes.byteLength, currentName: params.name });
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
  const destSubDir = `${cleanTargetDir}/${params.name}`;
  const created = await PivotDeviceSync.createDeviceDirectory({
    parentPath: cleanTargetDir,
    name: params.name,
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

