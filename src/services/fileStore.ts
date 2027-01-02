import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import type {
  CloudAccount,
  FileEntry,
  FileKind,
  NetworkConnection,
  SavedSignature,
  SyncRootRecord,
} from '../types/files';
import { PivotDeviceSync } from './pivotDevicePlugin';
import { schedulePersistentBackup } from './persistenceBackupService';

const DB_NAME = 'pivot_explorateur_db';
const DB_VERSION = 2;
const FOLDERS_INIT_KEY = 'pivot_folders_init_v2';
const DEMO_PURGED_KEY = 'pivot_demo_purged_v2';

const LEGACY_DEMO_FILE_IDS = [
  'file-audio-demo',
  'file-word-docx',
  'file-contract-pdf',
  'file-order-pdf',
  'file-attestation-pdf',
  'file-notes-txt',
  'file-scan-1',
  'file-scan-2',
  'file-apk-1',
  'file-cache-1',
  'root-cache',
];

const LEGACY_DEMO_NETWORK_IDS = ['net-local-nas', 'net-ftp-docs'];

export const ROOT_IDS = {
  PRIMARY: 'root-primary',
  DOWNLOADS: 'root-downloads',
  DOCUMENTS: 'root-documents',
  DCIM: 'root-dcim',
  MUSIC: 'root-music',
  VIDEOS: 'root-videos',
  APPS: 'root-apps',
} as const;

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('files')) {
        db.createObjectStore('files', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('blobs')) {
        db.createObjectStore('blobs');
      }
      if (!db.objectStoreNames.contains('signatures')) {
        db.createObjectStore('signatures', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('networks')) {
        db.createObjectStore('networks', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('syncRoots')) {
        db.createObjectStore('syncRoots', { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function idbGetAll<T>(storeName: string): Promise<T[]> {
  return openDatabase().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const store = tx.objectStore(storeName);
        const req = store.getAll();
        req.onsuccess = () => resolve(req.result as T[]);
        req.onerror = () => reject(req.error);
      })
  );
}

function idbGetOne<T>(storeName: string, key: string): Promise<T | null> {
  return openDatabase().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).get(key);
        req.onsuccess = () => resolve((req.result as T) ?? null);
        req.onerror = () => reject(req.error);
      })
  );
}

function idbPut<T>(storeName: string, value: T, key?: string): Promise<void> {
  return openDatabase().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        if (key !== undefined) store.put(value, key);
        else store.put(value);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      })
  );
}

function idbPutBatch<T>(storeName: string, values: T[]): Promise<void> {
  if (values.length === 0) return Promise.resolve();
  return openDatabase().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        for (const val of values) {
          store.put(val);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      })
  );
}

function idbDelete(storeName: string, key: string): Promise<void> {
  return openDatabase().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      })
  );
}

export function listExistingBlobIds(): Promise<Set<string>> {
  return openDatabase().then(
    (db) =>
      new Promise((resolve) => {
        try {
          const tx = db.transaction('blobs', 'readonly');
          const req = tx.objectStore('blobs').getAllKeys();
          req.onsuccess = () => {
            const keys = Array.isArray(req.result) ? req.result : [];
            resolve(new Set(keys.map((k) => String(k))));
          };
          req.onerror = () => resolve(new Set());
        } catch {
          resolve(new Set());
        }
      })
  );
}

export function hasRealDiskBacking(entry: FileEntry): boolean {
  return Boolean(
    ((entry.source === 'desktop-device' || entry.id.startsWith('desktop-fs::')) &&
      entry.devicePath) ||
      ((entry.source === 'android-device' || entry.id.startsWith('mobile-fs::')) &&
        (entry.devicePath || entry.deviceUri)) ||
      (entry.source === 'folder-sync' && entry.syncRootId && entry.relativePath)
  );
}

/**
 * Purges all cached/copied file blobs and legacy internal-copy entries from Pivot's IndexedDB
 * so Pivot never retains internal copies of user files.
 */
export async function purgeInternalBlobCopies(): Promise<number> {
  const db = await openDatabase();
  let removedEntries = 0;

  // 1. Wipe the entire 'blobs' object store
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction('blobs', 'readwrite');
      tx.objectStore('blobs').clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });

  // 2. Remove legacy non-folder file entries that have no real disk/device/folder-sync backing
  try {
    const allFiles = await idbGetAll<FileEntry>('files');
    const orphanIds = allFiles
      .filter((f) => !f.isSystem && f.kind !== 'folder' && !hasRealDiskBacking(f))
      .map((f) => f.id);

    if (orphanIds.length > 0) {
      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction('files', 'readwrite');
          const store = tx.objectStore('files');
          for (const id of orphanIds) {
            store.delete(id);
          }
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch {
          resolve();
        }
      });
      removedEntries = orphanIds.length;
    }
  } catch {
    // Ignore read/delete errors
  }

  // 3. On native mobile (Android), also remove leftover temp share/open folders from app cache
  if (Capacitor.isNativePlatform()) {
    await Filesystem.rmdir({
      path: 'Pivot',
      directory: Directory.Cache,
      recursive: true,
    }).catch(() => {});
    await Filesystem.rmdir({
      path: 'PivotOpen',
      directory: Directory.Cache,
      recursive: true,
    }).catch(() => {});
  }

  return removedEntries;
}


export function detectKindFromFilename(name: string, mimeType = ''): FileKind {
  const lower = name.toLowerCase();
  if (lower.endsWith('.pdf') || mimeType === 'application/pdf') return 'pdf';
  if (
    lower.endsWith('.docx') ||
    lower.endsWith('.doc') ||
    lower.endsWith('.rtf') ||
    lower.endsWith('.odt') ||
    mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    mimeType === 'application/msword'
  ) {
    return 'word';
  }
  if (
    lower.endsWith('.apk') ||
    lower.endsWith('.xapk') ||
    lower.endsWith('.aab') ||
    mimeType === 'application/vnd.android.package-archive'
  ) {
    return 'apk';
  }
  if (
    /\.(png|jpe?g|jpe|jfif|jp2|j2k|webp|gif|svg|bmp|heic|heif|avif|raw|dng|ico|tiff?)$/.test(lower) ||
    mimeType.startsWith('image/')
  ) {
    return 'image';
  }
  if (
    /\.(mp3|wav|wave|ogg|oga|opus|m4a|m4b|flac|aac|wma|aiff?|midi?|amr)$/.test(lower) ||
    mimeType.startsWith('audio/')
  ) {
    return 'audio';
  }
  if (
    /\.(mp4|mkv|webm|mov|avi|3gp|m4v|ts|m2ts|mts|vob|wmv|flv|f4v|mpeg|mpg|h265|hevc|ogv|divx|asf|rmvb)$/.test(
      lower
    ) ||
    mimeType.startsWith('video/')
  ) {
    return 'video';
  }
  if (/\.(zip|rar|7z|tar|gz|tgz|bz2|xz|iso|dmg|cab|zst)$/.test(lower)) return 'archive';
  return 'document';
}

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 o';
  const units = ['o', 'Ko', 'Mo', 'Go', 'To'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / Math.pow(1024, i);
  return `${value >= 10 || i === 0 ? value.toFixed(0) : value.toFixed(1).replace('.', ',')} ${units[i]}`;
}

export function formatBytesPrecise(bytes: number): string {
  if (bytes <= 0) return '0 o';
  const units = ['o', 'Ko', 'Mo', 'Go', 'To'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / Math.pow(1024, i);
  return `${value.toFixed(i === 0 ? 0 : 2).replace('.', ',')} ${units[i]}`;
}

export function formatSizeCompactMbGb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) {
    const gb = mb / 1024;
    const formattedGb =
      gb >= 100
        ? gb.toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
        : gb.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return `${formattedGb} GB`;
  }
  if (mb < 0.01) return '< 0,01 MB';
  const formattedMb =
    mb >= 100
      ? mb.toLocaleString('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: 0 })
      : mb >= 10
      ? mb.toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
      : mb.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${formattedMb} MB`;
}

export function formatSizeMbAndGb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) {
    const gb = mb / 1024;
    const formattedGb =
      gb >= 100
        ? gb.toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
        : gb.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const formattedMb = Math.round(mb).toLocaleString('fr-FR');
    return `${formattedGb} GB (${formattedMb} MB)`;
  }
  return formatSizeCompactMbGb(bytes);
}

export function formatDateRelative(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const isToday =
    d.getDate() === now.getDate() &&
    d.getMonth() === now.getMonth() &&
    d.getFullYear() === now.getFullYear();
  if (isToday) {
    return `Aujourd'hui ${d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`;
  }
  return d.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function base64ToUint8(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

async function resolveFolderSyncFileHandle(
  rootHandle: FileSystemDirectoryHandle,
  relativePath: string
): Promise<FileSystemFileHandle | null> {
  const parts = relativePath.split('/').filter(Boolean);
  if (parts.length === 0) return null;
  let dir: FileSystemDirectoryHandle = rootHandle;
  for (let i = 0; i < parts.length - 1; i += 1) {
    dir = await dir.getDirectoryHandle(parts[i]);
  }
  return dir.getFileHandle(parts[parts.length - 1]);
}

async function writeToFolderSyncHandleDetailed(
  rootHandle: FileSystemDirectoryHandle,
  relativePath: string,
  bytes: Uint8Array
): Promise<{ ok: boolean; error?: string }> {
  try {
    const perm = await (
      rootHandle as unknown as {
        queryPermission?: (opts: { mode: string }) => Promise<string>;
        requestPermission?: (opts: { mode: string }) => Promise<string>;
      }
    ).queryPermission?.({ mode: 'readwrite' });
    if (perm !== 'granted') {
      const req = await (
        rootHandle as unknown as {
          requestPermission?: (opts: { mode: string }) => Promise<string>;
        }
      ).requestPermission?.({ mode: 'readwrite' });
      if (req !== 'granted') {
        return { ok: false, error: 'Permission d’écriture refusée sur le dossier lié.' };
      }
    }

    const parts = relativePath.split('/').filter(Boolean);
    if (parts.length === 0) {
      return { ok: false, error: 'Chemin relatif invalide dans le dossier lié.' };
    }
    let dir: FileSystemDirectoryHandle = rootHandle;
    for (let i = 0; i < parts.length - 1; i += 1) {
      dir = await dir.getDirectoryHandle(parts[i], { create: true });
    }
    const fh = await dir.getFileHandle(parts[parts.length - 1], { create: true });
    const writable = await fh.createWritable();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    await writable.write(copy);
    await writable.close();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'Impossible d’écrire le fichier dans le dossier lié.',
    };
  }
}

async function writeToFolderSyncHandle(
  rootHandle: FileSystemDirectoryHandle,
  relativePath: string,
  bytes: Uint8Array
): Promise<boolean> {
  const res = await writeToFolderSyncHandleDetailed(rootHandle, relativePath, bytes);
  return res.ok;
}

export async function writeFileToSyncRootRelativePath(
  syncRootId: string,
  relativePath: string,
  bytes: Uint8Array
): Promise<{ ok: boolean; error?: string }> {
  const syncRoot = await idbGetOne<SyncRootRecord>('syncRoots', syncRootId);
  if (!syncRoot?.handle) {
    return { ok: false, error: 'Dossier synchronisé introuvable.' };
  }
  return writeToFolderSyncHandleDetailed(syncRoot.handle, relativePath, bytes);
}

async function deleteFromFolderSyncHandle(
  rootHandle: FileSystemDirectoryHandle,
  relativePath: string
): Promise<boolean> {
  try {
    const perm = await (
      rootHandle as unknown as {
        queryPermission?: (opts: { mode: string }) => Promise<string>;
        requestPermission?: (opts: { mode: string }) => Promise<string>;
      }
    ).queryPermission?.({ mode: 'readwrite' });
    if (perm !== 'granted') {
      const req = await (
        rootHandle as unknown as {
          requestPermission?: (opts: { mode: string }) => Promise<string>;
        }
      ).requestPermission?.({ mode: 'readwrite' });
      if (req !== 'granted') return false;
    }

    const parts = relativePath.split('/').filter(Boolean);
    if (parts.length === 0) return false;
    let dir: FileSystemDirectoryHandle = rootHandle;
    for (let i = 0; i < parts.length - 1; i += 1) {
      dir = await dir.getDirectoryHandle(parts[i]);
    }
    await dir.removeEntry(parts[parts.length - 1]);
    return true;
  } catch {
    return false;
  }
}

async function purgeLegacyDemoData(): Promise<void> {
  if (localStorage.getItem(DEMO_PURGED_KEY)) return;

  for (const demoId of LEGACY_DEMO_FILE_IDS) {
    await idbDelete('files', demoId).catch(() => {});
    await idbDelete('blobs', demoId).catch(() => {});
  }
  for (const netId of LEGACY_DEMO_NETWORK_IDS) {
    await idbDelete('networks', netId).catch(() => {});
  }

  localStorage.removeItem('pivot_seeded_v1');
  localStorage.removeItem('pivot_seeded_audio_v1');
  localStorage.setItem(DEMO_PURGED_KEY, '1');
}

export async function ensureSystemFolders(): Promise<void> {
  await purgeLegacyDemoData();

  const existing = await idbGetAll<FileEntry>('files');
  const existingIds = new Set(existing.map((f) => f.id));
  const now = Date.now();

  const systemFolders: FileEntry[] = [
    {
      id: ROOT_IDS.DOCUMENTS,
      name: 'Documents',
      parentId: ROOT_IDS.PRIMARY,
      kind: 'folder',
      size: 0,
      mimeType: 'inode/directory',
      createdAt: now,
      modifiedAt: now,
      trashed: false,
      isSystem: true,
    },
    {
      id: ROOT_IDS.DOWNLOADS,
      name: 'Téléchargements',
      parentId: ROOT_IDS.PRIMARY,
      kind: 'folder',
      size: 0,
      mimeType: 'inode/directory',
      createdAt: now,
      modifiedAt: now,
      trashed: false,
      isSystem: true,
    },
    {
      id: ROOT_IDS.DCIM,
      name: 'Photos & DCIM',
      parentId: ROOT_IDS.PRIMARY,
      kind: 'folder',
      size: 0,
      mimeType: 'inode/directory',
      createdAt: now,
      modifiedAt: now,
      trashed: false,
      isSystem: true,
    },
    {
      id: ROOT_IDS.VIDEOS,
      name: 'Vidéos',
      parentId: ROOT_IDS.PRIMARY,
      kind: 'folder',
      size: 0,
      mimeType: 'inode/directory',
      createdAt: now,
      modifiedAt: now,
      trashed: false,
      isSystem: true,
    },
    {
      id: ROOT_IDS.MUSIC,
      name: 'Audio',
      parentId: ROOT_IDS.PRIMARY,
      kind: 'folder',
      size: 0,
      mimeType: 'inode/directory',
      createdAt: now,
      modifiedAt: now,
      trashed: false,
      isSystem: true,
    },
    {
      id: ROOT_IDS.APPS,
      name: 'Packages APK',
      parentId: ROOT_IDS.PRIMARY,
      kind: 'folder',
      size: 0,
      mimeType: 'inode/directory',
      createdAt: now,
      modifiedAt: now,
      trashed: false,
      isSystem: true,
    },
  ];

  const missing = systemFolders.filter((folder) => !existingIds.has(folder.id));
  if (missing.length > 0) {
    await idbPutBatch('files', missing);
  }
  localStorage.setItem(FOLDERS_INIT_KEY, '1');
}

export function isHiddenIniFilename(name?: string | null): boolean {
  if (!name) return false;
  const trimmed = String(name).trim().toLowerCase();
  return trimmed.endsWith('.ini');
}

export async function listAllFiles(): Promise<FileEntry[]> {
  await ensureSystemFolders();
  const entries = await idbGetAll<FileEntry>('files');
  return entries.filter((entry) => entry.kind === 'folder' || !isHiddenIniFilename(entry.name));
}

export async function getFileBlob(id: string): Promise<Uint8Array | null> {
  const entry = await idbGetOne<FileEntry>('files', id);
  if (!entry) return null;

  if (entry.source === 'android-device' && Capacitor.isNativePlatform()) {
    try {
      const res = await PivotDeviceSync.readDeviceFile({
        path: entry.devicePath,
        uri: entry.deviceUri,
      });
      if (res?.dataBase64) {
        return base64ToUint8(res.dataBase64);
      }
    } catch {
      return null;
    }
  }

  if (entry.source === 'desktop-device' && entry.devicePath && !Capacitor.isNativePlatform()) {
    try {
      const qs = new URLSearchParams({ path: entry.devicePath });
      const res = await fetch(`/__pivot_desktop/fs/read?${qs.toString()}`, {
        cache: 'no-store',
      });
      if (res.ok) {
        return new Uint8Array(await res.arrayBuffer());
      }
    } catch {
      return null;
    }
  }

  if (entry.source === 'folder-sync' && entry.syncRootId && entry.relativePath) {
    const syncRoot = await idbGetOne<SyncRootRecord>('syncRoots', entry.syncRootId);
    if (syncRoot?.handle) {
      try {
        const fh = await resolveFolderSyncFileHandle(syncRoot.handle, entry.relativePath);
        if (fh) {
          const file = await fh.getFile();
          return new Uint8Array(await file.arrayBuffer());
        }
      } catch {
        return null;
      }
    }
  }

  return null;
}

export function getNativeMediaUrl(entry: FileEntry): string | null {
  if (
    (entry.source === 'desktop-device' || entry.id.startsWith('desktop-fs::')) &&
    entry.devicePath &&
    !Capacitor.isNativePlatform()
  ) {
    const qs = new URLSearchParams({ path: entry.devicePath });
    if (entry.modifiedAt) {
      qs.set('v', String(entry.modifiedAt));
    }
    return `/__pivot_desktop/fs/read?${qs.toString()}`;
  }
  if (!Capacitor.isNativePlatform()) return null;
  if (entry.deviceUri && entry.deviceUri.startsWith('content://')) {
    return Capacitor.convertFileSrc(entry.deviceUri);
  }
  if (entry.devicePath) {
    return Capacitor.convertFileSrc(entry.devicePath);
  }
  if (entry.deviceUri && entry.deviceUri.startsWith('file://')) {
    return Capacitor.convertFileSrc(entry.deviceUri);
  }
  return null;
}

const CRUCIAL_EXACT_FILENAMES = new Set([
  'desktop.ini',
  'thumbs.db',
  'ehthumbs.db',
  'ehthumbs_vista.db',
  'iconcache.db',
  'thumbcache.db',
  'hiberfil.sys',
  'pagefile.sys',
  'swapfile.sys',
  'dumpstack.log',
  'dumpstack.log.tmp',
  'bootmgr',
  'bootnxt',
  'boot.ini',
  'ntldr',
  'ntuser.dat',
  'ntuser.dat.log',
  'usrclass.dat',
  'bootstat.dat',
  '.nomedia',
  '.ds_store',
  '.localized',
  '.gitignore',
  '.gitattributes',
  '.env',
  '.bashrc',
  '.zshrc',
  '.profile',
  'pivot-user-backup.json',
  'pivot-user-backup.json.bak',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
]);

const CRUCIAL_FILENAME_PREFIXES = [
  '.',
  '~$',
  'ntuser.dat',
  'usrclass.dat',
  'thumbcache_',
  'iconcache_',
];

const CRUCIAL_SYSTEM_EXTENSIONS = new Set([
  '.sys',
  '.dll',
  '.drv',
  '.ocx',
  '.cpl',
  '.scr',
  '.mui',
  '.cat',
  '.inf',
  '.reg',
  '.vxd',
  '.386',
  '.efi',
  '.rom',
  '.bios',
  '.exe',
  '.msi',
  '.msix',
  '.msp',
  '.bat',
  '.cmd',
  '.ps1',
  '.vbs',
  '.wsf',
  '.com',
  '.lnk',
  '.url',
  '.pif',
  '.scf',
  '.dat',
  '.db',
  '.db-wal',
  '.db-shm',
  '.db-journal',
  '.sqlite',
  '.sqlite3',
  '.mdb',
  '.idx',
  '.pak',
  '.asar',
  '.ini',
  '.cfg',
  '.conf',
  '.plist',
  '.manifest',
  '.policy',
  '.props',
  '.targets',
  '.lock',
  '.tmp',
  '.temp',
  '.bak',
  '.old',
  '.dmp',
  '.mdmp',
  '.hdmp',
  '.wer',
  '.etl',
  '.evtx',
  '.log',
  '.dex',
  '.odex',
  '.vdex',
  '.art',
  '.so',
  '.obb',
]);

const CRUCIAL_PATH_SEGMENTS = [
  '/windows/',
  '/program files/',
  '/program files (x86)/',
  '/programdata/',
  '/appdata/',
  '/$recycle.bin/',
  '/system volume information/',
  '/recovery/',
  '/perflogs/',
  '/boot/',
  '/efi/',
  '/msocache/',
  '/winsxs/',
  '/system32/',
  '/syswow64/',
  '/.pivot-user-data/',
  '/pivot-desktop/',
  '/android/data/',
  '/android/obb/',
  '/android/media/',
  '/data/data/',
  '/data/user/',
  '/lost.dir/',
  '/.thumbnails/',
  '/.trash/',
  '/.trashed/',
  '/cache/',
  '/code_cache/',
  '/shared_prefs/',
  '/databases/',
  '/app_webview/',
  '/ota-bundles/',
  '/node_modules/',
  '/.git/',
  '/.svn/',
  '/.venv/',
  '/__pycache__/',
  '/.gradle/',
  '/.android/',
  '/.gs_fs0/',
  '/saved searches/',
  '/lost+found/',
];

const CRUCIAL_SYSTEM_PARENT_FOLDERS = new Set([
  'appdata',
  'system32',
  'syswow64',
  'windows',
  'program files',
  'program files (x86)',
  'programdata',
  '.thumbnails',
  '.gs_fs0',
  '.trashed',
  '.trash',
  'obb',
  'cache',
  'code_cache',
  'lost.dir',
  'lost+found',
  '$recycle.bin',
  'node_modules',
  '.git',
  'saved searches',
  'download files',
]);

const VALID_USER_MEDIA_MIME_PREFIXES = [
  'image/',
  'video/',
  'audio/',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument',
  'application/vnd.ms-excel',
  'application/vnd.ms-powerpoint',
  'application/vnd.android.package-archive',
];

export function isCrucialDeviceOrSystemFile(entry: FileEntry): boolean {
  if (entry.isSystem || entry.isCache) return true;

  const lowerName = (entry.name || '').trim().toLowerCase();
  if (!lowerName) return true;
  if (isHiddenIniFilename(lowerName)) return true;

  const lowerMime = (entry.mimeType || '').trim().toLowerCase();
  if (
    lowerMime === 'inode/directory' ||
    lowerMime === 'vnd.android.document/directory' ||
    lowerMime.endsWith('/directory')
  ) {
    return true;
  }

  if (CRUCIAL_EXACT_FILENAMES.has(lowerName)) return true;
  if (CRUCIAL_FILENAME_PREFIXES.some((prefix) => lowerName.startsWith(prefix))) {
    return true;
  }

  const dotIdx = lowerName.lastIndexOf('.');
  const hasExtension = dotIdx > 0 && dotIdx < lowerName.length - 1;
  if (hasExtension) {
    const ext = lowerName.slice(dotIdx);
    if (CRUCIAL_SYSTEM_EXTENSIONS.has(ext)) {
      return true;
    }
  } else {
    // MediaStore.Files on Android often indexes directories & system nodes (e.g. Pivot, Reddit, files, dirs, Watch, Facebook, Messages)
    // as extensionless entries with size 0 or 3.4 KB/4 KB and empty/octet-stream mimeType.
    const hasExplicitMediaOrDocMime = VALID_USER_MEDIA_MIME_PREFIXES.some((p) =>
      lowerMime.startsWith(p)
    );
    if (!hasExplicitMediaOrDocMime) {
      return true;
    }
    if (entry.size === 0 || entry.size === 3488 || entry.size === 4096) {
      return true;
    }
  }

  const normalizedPath = `/${(entry.devicePath || entry.relativePath || '')
    .toLowerCase()
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')}`;
  if (normalizedPath.length > 1) {
    if (normalizedPath.includes('/.')) {
      return true;
    }
    if (CRUCIAL_PATH_SEGMENTS.some((seg) => normalizedPath.includes(seg))) {
      return true;
    }
  }

  const parentLower = (entry.parentFolderName || '').trim().toLowerCase();
  if (
    parentLower.startsWith('.') ||
    CRUCIAL_SYSTEM_PARENT_FOLDERS.has(parentLower)
  ) {
    return true;
  }

  return false;
}

function resolveAndroidSubfolder(parentId: string, kind: FileKind): string {
  if (parentId === ROOT_IDS.DOWNLOADS) return 'Download';
  if (parentId === ROOT_IDS.DCIM || kind === 'image') return 'Pictures/Pivot';
  if (parentId === ROOT_IDS.VIDEOS || kind === 'video') return 'Movies/Pivot';
  if (parentId === ROOT_IDS.MUSIC || kind === 'audio') return 'Music/Pivot';
  return 'Documents/Pivot';
}

export async function saveNewFile(params: {
  name: string;
  parentId: string;
  mimeType?: string;
  kind?: FileKind;
  data: Uint8Array;
}): Promise<FileEntry> {
  const now = Date.now();
  const kind = params.kind || detectKindFromFilename(params.name, params.mimeType);
  let entry: FileEntry = {
    id: `file-${crypto.randomUUID()}`,
    name: params.name,
    parentId: params.parentId,
    kind,
    size: params.data.byteLength,
    mimeType: params.mimeType || (kind === 'pdf' ? 'application/pdf' : 'application/octet-stream'),
    createdAt: now,
    modifiedAt: now,
    trashed: false,
    source: 'local',
  };

  // Sync addition to real Android mobile storage
  if (Capacitor.isNativePlatform()) {
    try {
      const folder = resolveAndroidSubfolder(params.parentId, kind);
      const written = await PivotDeviceSync.writeDeviceFile({
        folder,
        name: params.name,
        dataBase64: uint8ToBase64(params.data),
      });
      if (written?.path) {
        entry = {
          ...entry,
          source: 'android-device',
          devicePath: written.path,
          deviceUri: written.uri,
          modifiedAt: written.modifiedAt || now,
        };
      }
    } catch {
      // Zero-copy policy: do not silently drop a fallback copy in Documents/Pivot/.
    }
  } else {
    // Web: if parentId belongs to a synced folder (or user has linked a mobile folder), write directly to it
    const allFiles = await idbGetAll<FileEntry>('files');
    const parentEntry = allFiles.find((f) => f.id === params.parentId);
    const syncRoots = await idbGetAll<SyncRootRecord>('syncRoots');
    const targetSyncRoot = parentEntry?.syncRootId
      ? syncRoots.find((r) => r.id === parentEntry.syncRootId)
      : syncRoots[0];

    if (targetSyncRoot?.handle) {
      const relPrefix = parentEntry?.relativePath ? `${parentEntry.relativePath}/` : '';
      const relPath = `${relPrefix}${params.name}`;
      const ok = await writeToFolderSyncHandle(targetSyncRoot.handle, relPath, params.data);
      if (ok) {
        entry = {
          ...entry,
          source: 'folder-sync',
          syncRootId: targetSyncRoot.id,
          relativePath: relPath,
        };
      }
    }
  }

  // Zero-copy policy: NEVER store file bytes in Pivot's internal IndexedDB blobs store.
  // Only store lightweight metadata when the file exists on real device/folder-sync storage.
  if (hasRealDiskBacking(entry)) {
    await idbPut('files', entry);
    schedulePersistentBackup();
  } else {
    await downloadOrShareFile(entry, params.data).catch(() => {});
  }
  return entry;
}

export async function updateFileBlob(
  id: string,
  data: Uint8Array,
  newName?: string,
  options?: { skipDeviceWrite?: boolean }
): Promise<FileEntry | null> {
  const target = await idbGetOne<FileEntry>('files', id);
  if (!target) return null;

  const updatedName = newName || target.name;
  let updated: FileEntry = {
    ...target,
    name: updatedName,
    size: data.byteLength,
    modifiedAt: Date.now(),
  };

  if (!options?.skipDeviceWrite && Capacitor.isNativePlatform()) {
    const written = await PivotDeviceSync.writeDeviceFile({
      path: target.devicePath,
      uri: target.deviceUri,
      folder: resolveAndroidSubfolder(target.parentId || ROOT_IDS.DOCUMENTS, target.kind),
      name: updatedName,
      dataBase64: uint8ToBase64(data),
      overwriteOnly: Boolean(target.devicePath || target.deviceUri),
    });
    if (written && (written.saved === false || written.needsAllFilesAccess)) {
      throw new Error(
        written.needsAllFilesAccess
          ? 'Autorisation « Tous les fichiers » requise pour modifier le fichier source.'
          : written.error || 'Impossible de modifier le fichier source sur cet appareil.'
      );
    }
    if (!written || (written.saved !== true && !written.path && !written.uri)) {
      throw new Error('Android n’a pas confirmé la sauvegarde sur le fichier source.');
    }
    updated = {
      ...updated,
      source: 'android-device',
      devicePath: written.path || target.devicePath,
      deviceUri: written.uri || target.deviceUri,
      modifiedAt: written.modifiedAt || updated.modifiedAt,
    };
  } else if (!options?.skipDeviceWrite && target.source === 'desktop-device' && target.devicePath) {
    let targetDiskPath = target.devicePath;
    if (newName && newName !== target.name) {
      const parentDir = target.devicePath.replace(/[\\/][^\\/]+$/, '');
      const nextDiskPath = joinDesktopFsPath(parentDir, newName);
      const renRes = await fetch('/__pivot_desktop/fs/rename', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fromPath: target.devicePath, toPath: nextDiskPath }),
      });
      const renJson = (await renRes.json().catch(() => ({}))) as { error?: string };
      if (!renRes.ok || renJson.error) {
        throw new Error(renJson.error || 'Impossible de renommer le fichier source sur le PC.');
      }
      targetDiskPath = nextDiskPath;
      updated = { ...updated, devicePath: nextDiskPath };
    }
    const qs = new URLSearchParams({ path: targetDiskPath });
    const res = await fetch(`/__pivot_desktop/fs/write-raw?${qs.toString()}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: new Blob([new Uint8Array(data)]),
    });
    const json = (await res.json().catch(() => ({}))) as {
      saved?: boolean;
      size?: number;
      modifiedAt?: number;
      error?: string;
    };
    if (!res.ok || json.error || json.saved === false) {
      throw new Error(json.error || 'Impossible d’enregistrer le fichier source sur le PC.');
    }
    if (typeof json.size === 'number' && json.size !== data.byteLength) {
      throw new Error(
        `Taille écrite incohérente sur le disque (${json.size} au lieu de ${data.byteLength} octets).`
      );
    }
    updated = {
      ...updated,
      modifiedAt: json.modifiedAt || updated.modifiedAt,
    };
  } else if (target.source === 'folder-sync' && target.syncRootId && target.relativePath) {
    const syncRoot = await idbGetOne<SyncRootRecord>('syncRoots', target.syncRootId);
    if (!syncRoot?.handle) {
      throw new Error('Dossier synchronisé introuvable.');
    }
    const writeRes = await writeToFolderSyncHandleDetailed(
      syncRoot.handle,
      target.relativePath,
      data
    );
    if (!writeRes.ok) {
      throw new Error(writeRes.error || 'Permission d’écriture refusée sur le dossier lié.');
    }
  }

  // Zero-copy policy: never store a blob copy inside Pivot's IndexedDB.
  if (hasRealDiskBacking(updated)) {
    await idbPut('files', updated);
    await idbDelete('blobs', id).catch(() => {});
    schedulePersistentBackup();
  }
  return updated;
}

export async function saveFileBytesToEntry(
  entry: FileEntry,
  data: Uint8Array,
  options: { forceAdmin?: boolean; previousRelativePath?: string } = {}
): Promise<{
  entry: FileEntry;
  elevated?: boolean;
  needsAllFilesAccess?: boolean;
  saved?: boolean;
  error?: string;
}> {
  const now = Date.now();
  let updated: FileEntry = {
    ...entry,
    size: data.byteLength,
    modifiedAt: now,
  };
  let elevated = false;

  const isMobileEntry =
    entry.source === 'android-device' || entry.id.startsWith('mobile-fs::');
  const isDesktopEntry =
    entry.source === 'desktop-device' || entry.id.startsWith('desktop-fs::');
  const isMobileSource = isMobileEntry && Capacitor.isNativePlatform();
  const isDesktopSource = isDesktopEntry && !Capacitor.isNativePlatform();

  if (isMobileSource && !entry.devicePath && !entry.deviceUri) {
    throw new Error('Impossible d’enregistrer : chemin du fichier Android introuvable.');
  }
  if (isDesktopSource && !entry.devicePath) {
    throw new Error('Impossible d’enregistrer : chemin du fichier PC introuvable.');
  }

  if (isMobileSource) {
    const written = await PivotDeviceSync.writeDeviceFile({
      path: entry.devicePath,
      uri: entry.deviceUri,
      name: entry.name,
      dataBase64: uint8ToBase64(data),
      overwriteOnly: true,
    });
    if (written && (written.saved === false || written.needsAllFilesAccess)) {
      return {
        entry,
        saved: false,
        needsAllFilesAccess: Boolean(written.needsAllFilesAccess),
        error: written.error,
      };
    }
    const confirmedByLegacyApk =
      Boolean(written) &&
      written.saved === undefined &&
      !written.error &&
      Boolean(written.path || written.uri) &&
      (typeof written.size !== 'number' || written.size === data.byteLength);
    if (!written || (written.saved !== true && !confirmedByLegacyApk)) {
      throw new Error(
        written?.error ||
          'Android n’a pas confirmé l’enregistrement du fichier audio.'
      );
    }
    const savedPath = written.path || entry.devicePath;
    const savedUri = written.uri || entry.deviceUri;
    updated = {
      ...updated,
      devicePath: savedPath,
      deviceUri: savedUri,
      modifiedAt: written.modifiedAt || now,
    };
  } else if (isDesktopSource && entry.devicePath) {
    const qs = new URLSearchParams({ path: entry.devicePath });
    if (options.forceAdmin) {
      qs.set('admin', '1');
    }
    const res = await fetch(`/__pivot_desktop/fs/write-raw?${qs.toString()}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: new Blob([new Uint8Array(data)]),
    });
    const json = (await res.json().catch(() => ({}))) as {
      saved?: boolean;
      size?: number;
      modifiedAt?: number;
      elevated?: boolean;
      error?: string;
    };
    if (!res.ok || json.error || json.saved === false) {
      throw new Error(
        json.error || 'Le fichier audio n’a pas été enregistré sur l’ordinateur.'
      );
    }
    if (typeof json.size === 'number' && json.size !== data.byteLength) {
      throw new Error(
        `Taille écrite incohérente sur le disque (${json.size} au lieu de ${data.byteLength} octets).`
      );
    }
    updated = {
      ...updated,
      modifiedAt: json.modifiedAt || now,
    };
    elevated = Boolean(json.elevated);
  } else if (entry.source === 'folder-sync' && entry.syncRootId && entry.relativePath) {
    const syncRoot = await idbGetOne<SyncRootRecord>('syncRoots', entry.syncRootId);
    if (!syncRoot?.handle) {
      throw new Error('Dossier synchronisé introuvable.');
    }
    const writeRes = await writeToFolderSyncHandleDetailed(
      syncRoot.handle,
      entry.relativePath,
      data
    );
    if (!writeRes.ok) {
      throw new Error(writeRes.error || 'Permission d’écriture refusée sur le dossier lié.');
    }
    if (
      options.previousRelativePath &&
      options.previousRelativePath.toLowerCase() !== entry.relativePath.toLowerCase()
    ) {
      await deleteFromFolderSyncHandle(syncRoot.handle, options.previousRelativePath).catch(
        () => false
      );
    }
  }

  const existingInIdb = await idbGetOne<FileEntry>('files', entry.id);
  const isSyntheticFsId =
    entry.id.startsWith('desktop-fs::') || entry.id.startsWith('mobile-fs::');

  // Zero-copy policy: always ensure no blob copy remains in IndexedDB
  await idbDelete('blobs', entry.id).catch(() => {});

  if (hasRealDiskBacking(updated) && (existingInIdb || !isSyntheticFsId)) {
    await idbPut('files', updated);
    schedulePersistentBackup();
  }

  return { entry: updated, elevated, saved: true };
}

export async function createFolder(name: string, parentId: string): Promise<FileEntry> {
  const now = Date.now();
  const folder: FileEntry = {
    id: `folder-${crypto.randomUUID()}`,
    name: name.trim() || 'Nouveau dossier',
    parentId,
    kind: 'folder',
    size: 0,
    mimeType: 'inode/directory',
    createdAt: now,
    modifiedAt: now,
    trashed: false,
    source: 'local',
  };
  await idbPut('files', folder);
  schedulePersistentBackup();
  return folder;
}

export async function renameAudioEntry(
  entry: FileEntry,
  newNameRaw: string
): Promise<{ entry: FileEntry; needsAllFilesAccess?: boolean }> {
  const clean = newNameRaw.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean || clean === entry.name) {
    return { entry };
  }

  const now = Date.now();
  let updated: FileEntry = {
    ...entry,
    name: clean,
    modifiedAt: now,
  };

  const isDesktopSource =
    (entry.source === 'desktop-device' || entry.id.startsWith('desktop-fs::')) &&
    !Capacitor.isNativePlatform() &&
    Boolean(entry.devicePath);

  const isMobileSource =
    (entry.source === 'android-device' || entry.id.startsWith('mobile-fs::')) &&
    Capacitor.isNativePlatform() &&
    Boolean(entry.devicePath || entry.deviceUri);

  if (isDesktopSource && entry.devicePath) {
    const parentDir = entry.devicePath.replace(/[\\/][^\\/]+$/, '');
    const nextPath = joinDesktopFsPath(parentDir, clean);
    const res = await fetch('/__pivot_desktop/fs/rename', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fromPath: entry.devicePath, toPath: nextPath }),
    });
    const json = (await res.json().catch(() => ({}))) as {
      renamed?: boolean;
      error?: string;
    };
    if (!res.ok || json.error) {
      throw new Error(json.error || 'Impossible de renommer ce fichier sur le PC.');
    }
    updated = {
      ...updated,
      id: entry.id.startsWith('desktop-fs::') ? `desktop-fs::${nextPath}` : entry.id,
      devicePath: nextPath,
    };
  } else if (isMobileSource) {
    const res = await PivotDeviceSync.renameDeviceFile({
      path: entry.devicePath,
      uri: entry.deviceUri,
      newName: clean,
    });
    if (!res.renamed) {
      return {
        entry,
        needsAllFilesAccess: Boolean(res.needsAllFilesAccess),
      };
    }
    const nextPath = res.newPath || entry.devicePath;
    const nextUri = res.newUri || entry.deviceUri;
    updated = {
      ...updated,
      id: entry.id.startsWith('mobile-fs::')
        ? `mobile-fs::${nextPath || nextUri || entry.id.slice('mobile-fs::'.length)}`
        : entry.id,
      devicePath: nextPath,
      deviceUri: nextUri,
    };
  } else if (entry.source === 'folder-sync' && entry.syncRootId && entry.relativePath) {
    const syncRoot = await idbGetOne<SyncRootRecord>('syncRoots', entry.syncRootId);
    if (syncRoot?.handle) {
      const parts = entry.relativePath.split('/').filter(Boolean);
      const oldName = parts.pop();
      let dirHandle: FileSystemDirectoryHandle = syncRoot.handle;
      for (const seg of parts) {
        dirHandle = await dirHandle.getDirectoryHandle(seg, { create: false });
      }
      if (oldName) {
        const oldHandle = await dirHandle.getFileHandle(oldName, { create: false });
        const fileObj = await oldHandle.getFile();
        const bytes = new Uint8Array(await fileObj.arrayBuffer());
        const newRelPath = [...parts, clean].join('/');
        await writeToFolderSyncHandle(syncRoot.handle, newRelPath, bytes);
        try {
          await dirHandle.removeEntry(oldName);
        } catch {
          // Keep copy if browser refuses removeEntry
        }
        updated = {
          ...updated,
          relativePath: newRelPath,
        };
      }
    }
  }

  const existingInIdb = await idbGetOne<FileEntry>('files', entry.id);
  const isSyntheticFsId =
    entry.id.startsWith('desktop-fs::') || entry.id.startsWith('mobile-fs::');
  if (existingInIdb || entry.source === 'local' || (!entry.source && !isSyntheticFsId)) {
    if (updated.id !== entry.id && existingInIdb) {
      await idbDelete('files', entry.id).catch(() => {});
    }
    await idbPut('files', updated);
    schedulePersistentBackup();
  }

  return { entry: updated };
}

function sanitizeRenameFilename(raw: string): string {
  const cleaned = (raw || '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.+$/g, '')
    .trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') return '';
  return cleaned;
}

export async function renameFileEntry(
  id: string,
  newName: string
): Promise<FileEntry | null> {
  const item = await idbGetOne<FileEntry>('files', id);
  const clean = sanitizeRenameFilename(newName);
  if (!item) return null;
  if (!clean) {
    throw new Error('Nom de fichier invalide.');
  }
  if (clean === item.name) return item;
  let nextDevicePath = item.devicePath;
  let nextDeviceUri = item.deviceUri;
  if (
    item.source === 'desktop-device' &&
    item.devicePath &&
    !Capacitor.isNativePlatform()
  ) {
    const parentDir = item.devicePath.replace(/[\\/][^\\/]+$/, '');
    const nextPath = joinDesktopFsPath(parentDir, clean);
    const res = await fetch('/__pivot_desktop/fs/rename', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fromPath: item.devicePath, toPath: nextPath }),
    });
    const json = (await res.json().catch(() => ({}))) as {
      renamed?: boolean;
      error?: string;
    };
    if (!res.ok || json.error) {
      throw new Error(json.error || 'Impossible de renommer ce fichier sur le PC.');
    }
    nextDevicePath = nextPath;
  } else if (
    item.source === 'android-device' &&
    (item.devicePath || item.deviceUri) &&
    Capacitor.isNativePlatform()
  ) {
    const res = await PivotDeviceSync.renameDeviceFile({
      path: item.devicePath,
      uri: item.deviceUri,
      newName: clean,
    });
    if (!res?.renamed) {
      throw new Error(
        res?.needsAllFilesAccess
          ? 'Autorisez la gestion de tous les fichiers sur le mobile pour renommer cet élément.'
          : 'Impossible de renommer ce fichier sur le mobile.'
      );
    }
    nextDevicePath = res.newPath || item.devicePath;
    nextDeviceUri = res.newUri || item.deviceUri;
  }
  const updated: FileEntry = {
    ...item,
    name: clean,
    devicePath: nextDevicePath,
    deviceUri: nextDeviceUri,
    modifiedAt: Date.now(),
  };
  await idbPut('files', updated);
  schedulePersistentBackup();
  return updated;
}

export async function moveFileEntry(id: string, newParentId: string): Promise<void> {
  const item = await idbGetOne<FileEntry>('files', id);
  if (!item || item.id === newParentId) return;
  await idbPut('files', {
    ...item,
    parentId: newParentId,
    modifiedAt: Date.now(),
  });
}

export type MoveDestination =
  | {
      kind: 'android-path';
      dirPath: string;
      folderName: string;
      pivotParentId?: string;
      mode?: 'copy' | 'move';
    }
  | {
      kind: 'desktop-path';
      dirPath: string;
      driveLabel: string;
      mode?: 'copy' | 'move';
    }
  | {
      kind: 'pivot-folder';
      folderId: string;
      mode?: 'copy' | 'move';
    }
  | {
      kind: 'lan-server';
      connection: NetworkConnection;
      subPath: string;
      deleteSource?: boolean;
      mode?: 'copy' | 'move';
    }
  | {
      kind: 'cloud-account';
      account: CloudAccount;
      folderPathOrId: string;
      deleteSource?: boolean;
      mode?: 'copy' | 'move';
    };

export function joinDesktopFsPath(dirPath: string, name: string): string {
  if (/^mtp:\/\//i.test(dirPath)) {
    const cleanDir = dirPath.replace(/\/+$/, '');
    const cleanSeg = name.replace(/^[\\/]+/, '');
    return cleanDir ? `${cleanDir}/${encodeURIComponent(cleanSeg)}` : cleanSeg;
  }
  const sep = dirPath.includes('\\') || /^[a-zA-Z]:/.test(dirPath) ? '\\' : '/';
  const cleanDir = dirPath.replace(/[\\/]+$/, '');
  const cleanName = name.replace(/^[\\/]+/, '');
  return cleanDir ? `${cleanDir}${sep}${cleanName}` : cleanName;
}

async function createDesktopFsDir(dirPath: string): Promise<void> {
  const res = await fetch('/__pivot_desktop/fs/mkdir', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: dirPath }),
  });
  if (!res.ok) {
    throw new Error('Impossible de créer le dossier sur le disque PC.');
  }
}

async function writeBytesToDesktopFs(
  dirPath: string,
  fileName: string,
  bytes: Uint8Array
): Promise<void> {
  const targetPath = joinDesktopFsPath(dirPath, fileName);
  const qs = new URLSearchParams({ path: targetPath });
  const body = new Blob([new Uint8Array(bytes)]);
  const res = await fetch(`/__pivot_desktop/fs/write-raw?${qs.toString()}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body,
  });
  if (!res.ok) {
    throw new Error('Impossible d’écrire le fichier sur le disque PC.');
  }
}

async function readEntryBytesAnySource(entry: FileEntry): Promise<Uint8Array | null> {
  const cached = await getFileBlob(entry.id);
  if (cached) return cached;
  if (
    Capacitor.isNativePlatform() &&
    entry.source === 'android-device' &&
    (entry.devicePath || entry.deviceUri)
  ) {
    try {
      const res = await PivotDeviceSync.readDeviceFile({
        path: entry.devicePath,
        uri: entry.deviceUri,
      });
      const bin = atob(res.dataBase64);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) {
        out[i] = bin.charCodeAt(i);
      }
      return out;
    } catch {
      return null;
    }
  }
  return null;
}

function resolveAndroidPhysicalDirForPivotRoot(
  folderId: string
): { dirPath: string; folderName: string } | null {
  switch (folderId) {
    case ROOT_IDS.DOWNLOADS:
      return { dirPath: '/storage/emulated/0/Download', folderName: 'Download' };
    case ROOT_IDS.DOCUMENTS:
      return { dirPath: '/storage/emulated/0/Documents/Pivot', folderName: 'Pivot' };
    case ROOT_IDS.DCIM:
      return { dirPath: '/storage/emulated/0/Pictures/Pivot', folderName: 'Pivot' };
    case ROOT_IDS.VIDEOS:
      return { dirPath: '/storage/emulated/0/Movies/Pivot', folderName: 'Pivot' };
    case ROOT_IDS.MUSIC:
      return { dirPath: '/storage/emulated/0/Music/Pivot', folderName: 'Pivot' };
    default:
      return null;
  }
}

export function mapDeviceDirPathToPivotRoot(
  dirPath: string,
  kind: FileKind
): string {
  const lower = dirPath.toLowerCase();
  if (kind === 'apk') return ROOT_IDS.APPS;
  if (lower.includes('/download')) return ROOT_IDS.DOWNLOADS;
  if (lower.includes('/dcim') || lower.includes('/pictures') || kind === 'image') {
    return ROOT_IDS.DCIM;
  }
  if (lower.includes('/movies') || kind === 'video') return ROOT_IDS.VIDEOS;
  if (lower.includes('/music') || lower.includes('/audiobooks') || lower.includes('/podcasts') || kind === 'audio') {
    return ROOT_IDS.MUSIC;
  }
  return ROOT_IDS.DOCUMENTS;
}

function isDescendantFolder(
  allFiles: FileEntry[],
  candidateParentId: string,
  movingFolderId: string
): boolean {
  const byId = new Map(allFiles.map((f) => [f.id, f]));
  let cur: string | null = candidateParentId;
  const visited = new Set<string>();
  while (cur && !visited.has(cur)) {
    if (cur === movingFolderId) return true;
    visited.add(cur);
    cur = byId.get(cur)?.parentId ?? null;
  }
  return false;
}

export type EntryTransferProgress = (info: {
  items?: number;
  bytes?: number;
  currentName?: string;
}) => void;

export type TransferConflictAction = 'overwrite' | 'keep-both' | 'skip';

function buildUniqueConflictName(
  desiredName: string,
  existingLowerNames: Set<string>,
  isDirectory: boolean
): string {
  if (!existingLowerNames.has(desiredName.toLowerCase())) return desiredName;
  const dot = isDirectory ? -1 : desiredName.lastIndexOf('.');
  const stem = dot > 0 ? desiredName.slice(0, dot) : desiredName;
  const ext = dot > 0 ? desiredName.slice(dot) : '';
  for (let i = 1; i < 500; i += 1) {
    const candidate = `${stem} (${i})${ext}`;
    if (!existingLowerNames.has(candidate.toLowerCase())) return candidate;
  }
  return `${stem}_${Date.now()}${ext}`;
}

async function listDesktopDirNamesLower(dirPath: string): Promise<Set<string>> {
  try {
    const qs = new URLSearchParams({ path: dirPath });
    const res = await fetch(`/__pivot_desktop/fs/list?${qs.toString()}`);
    if (!res.ok) return new Set();
    const json = (await res.json()) as { items?: Array<{ name?: string }> };
    return new Set(
      (json.items || [])
        .map((item) => item.name?.toLowerCase())
        .filter((name): name is string => Boolean(name))
    );
  } catch {
    return new Set();
  }
}

async function deletePivotEntryRecursive(
  rootEntry: FileEntry,
  allFiles: FileEntry[]
): Promise<void> {
  if (rootEntry.kind === 'folder') {
    const children = allFiles.filter((f) => f.parentId === rootEntry.id);
    for (const child of children) {
      await deletePivotEntryRecursive(child, allFiles);
    }
  } else {
    await idbDelete('blobs', rootEntry.id).catch(() => {});
  }
  await idbDelete('files', rootEntry.id).catch(() => {});
}

export async function moveEntriesToDestination(
  ids: string[],
  destination: MoveDestination,
  onProgress?: EntryTransferProgress,
  conflictAction?: TransferConflictAction
): Promise<{
  movedCount: number;
  failedCount: number;
  needsAllFilesAccess: boolean;
}> {
  if (destination.kind === 'lan-server' || destination.kind === 'cloud-account') {
    return { movedCount: 0, failedCount: ids.length, needsAllFilesAccess: false };
  }

  const allFiles = await idbGetAll<FileEntry>('files');
  const byId = new Map(allFiles.map((f) => [f.id, f]));
  let movedCount = 0;
  let failedCount = 0;
  let needsAllFilesAccess = false;

  for (const id of ids) {
    const entry = byId.get(id);
    if (!entry || entry.isSystem) continue;
    let targetName = entry.name;
    onProgress?.({ items: 0, currentName: entry.name });

    if (destination.kind === 'desktop-path') {
      try {
        if (entry.kind === 'folder') {
          const nextDir = joinDesktopFsPath(destination.dirPath, targetName);
          await createDesktopFsDir(nextDir);
          const children = allFiles.filter((f) => !f.trashed && f.parentId === entry.id);
          let childFailures = 0;
          if (children.length > 0) {
            const subRes = await moveEntriesToDestination(
              children.map((c) => c.id),
              {
                kind: 'desktop-path',
                dirPath: nextDir,
                driveLabel: targetName,
                mode: 'move',
              },
              onProgress,
              conflictAction
            );
            childFailures = subRes.failedCount;
            failedCount += subRes.failedCount;
            if (subRes.needsAllFilesAccess) needsAllFilesAccess = true;
          }
          if (childFailures === 0) {
            await idbDelete('files', entry.id);
            schedulePersistentBackup(100);
          }
          movedCount += 1;
          onProgress?.({ items: 1, currentName: entry.name });
          continue;
        }

        if (entry.source === 'desktop-device' && entry.devicePath && !Capacitor.isNativePlatform()) {
          const mvRes = await fetch('/__pivot_desktop/fs/move', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              fromPaths: [entry.devicePath],
              toDirPath: destination.dirPath,
              conflictAction,
            }),
          });
          const mvJson = (await mvRes.json().catch(() => ({}))) as {
            ok?: boolean;
            processedCount?: number;
            errors?: string[];
          };
          if (!mvRes.ok || Number(mvJson.processedCount || 0) === 0) {
            if (conflictAction === 'skip') continue;
            failedCount += 1;
            continue;
          }
          await idbDelete('blobs', entry.id).catch(() => {});
          await idbDelete('files', entry.id);
          schedulePersistentBackup(100);
          movedCount += 1;
          onProgress?.({ items: 1, bytes: entry.size || 0, currentName: entry.name });
          continue;
        }

        if (conflictAction === 'skip' || conflictAction === 'keep-both') {
          const existingDesktopNames = await listDesktopDirNamesLower(destination.dirPath);
          if (existingDesktopNames.has(targetName.toLowerCase())) {
            if (conflictAction === 'skip') continue;
            targetName = buildUniqueConflictName(targetName, existingDesktopNames, false);
          }
        }
        const bytes = await readEntryBytesAnySource(entry);
        if (!bytes) {
          failedCount += 1;
          continue;
        }
        await writeBytesToDesktopFs(destination.dirPath, targetName, bytes);
        const delRes = await deleteEntryFromPhysicalDevice(entry);
        if (delRes.needsAllFilesAccess) needsAllFilesAccess = true;
        await idbDelete('blobs', entry.id).catch(() => {});
        await idbDelete('files', entry.id);
        schedulePersistentBackup(100);
        movedCount += 1;
        onProgress?.({ items: 1, bytes: bytes.byteLength, currentName: targetName });
      } catch {
        failedCount += 1;
      }
      continue;
    }

    if (destination.kind === 'android-path') {
      if (entry.kind === 'folder') {
        const targetPivotId =
          destination.pivotParentId ||
          mapDeviceDirPathToPivotRoot(destination.dirPath, entry.kind);
        if (Capacitor.isNativePlatform()) {
          const cleanTargetDir = destination.dirPath.replace(/\/+$/, '');
          const created = await PivotDeviceSync.createDeviceDirectory({
            parentPath: cleanTargetDir,
            name: entry.name,
          }).catch(() => ({ created: false, path: '', needsAllFilesAccess: false }));
          const nextDirPath = created.path || `${cleanTargetDir}/${entry.name}`;
          const children = allFiles.filter((f) => !f.trashed && f.parentId === entry.id);
          if (children.length > 0) {
            const subRes = await moveEntriesToDestination(
              children.map((c) => c.id),
              {
                kind: 'android-path',
                dirPath: nextDirPath,
                folderName: entry.name,
                pivotParentId: targetPivotId,
                mode: 'move',
              },
              onProgress
            );
            if (subRes.needsAllFilesAccess) needsAllFilesAccess = true;
            failedCount += subRes.failedCount;
          }
          await idbPut('files', {
            ...entry,
            parentId: targetPivotId,
            parentFolderName: destination.folderName,
            modifiedAt: Date.now(),
          });
          movedCount += 1;
          onProgress?.({ items: 1, currentName: entry.name });
          continue;
        }
        if (!isDescendantFolder(allFiles, targetPivotId, entry.id)) {
          await idbPut('files', {
            ...entry,
            parentId: targetPivotId,
            parentFolderName: destination.folderName,
            modifiedAt: Date.now(),
          });
          movedCount += 1;
          onProgress?.({ items: 1, currentName: entry.name });
        }
        continue;
      }

      if (Capacitor.isNativePlatform()) {
        if (entry.source === 'android-device' && (entry.devicePath || entry.deviceUri)) {
          try {
            const res = await PivotDeviceSync.moveDeviceFile({
              sourcePath: entry.devicePath,
              sourceUri: entry.deviceUri,
              targetDirPath: destination.dirPath,
              fileName: entry.name,
            });
            if (res.moved && res.newPath) {
              const nextParentId =
                destination.pivotParentId ||
                mapDeviceDirPathToPivotRoot(destination.dirPath, entry.kind);
              await idbPut('files', {
                ...entry,
                parentId: nextParentId,
                devicePath: res.newPath,
                deviceUri: res.newUri || entry.deviceUri,
                parentFolderName: res.parentFolderName || destination.folderName,
                modifiedAt: res.modifiedAt || Date.now(),
              });
              movedCount += 1;
              onProgress?.({ items: 1, bytes: entry.size || 0, currentName: entry.name });
              continue;
            }
            if (res.needsAllFilesAccess) {
              needsAllFilesAccess = true;
            }
            failedCount += 1;
            continue;
          } catch {
            failedCount += 1;
            continue;
          }
        }

        // Non-android entry (e.g. local Pivot file) -> write to target Android directory
        const bytes = await getFileBlob(entry.id);
        if (bytes) {
          try {
            const targetFilePath = `${destination.dirPath.replace(/\/+$/, '')}/${entry.name}`;
            const written = await PivotDeviceSync.writeDeviceFile({
              path: targetFilePath,
              name: entry.name,
              dataBase64: uint8ToBase64(bytes),
            });
            if (written?.path) {
              const nextParentId =
                destination.pivotParentId ||
                mapDeviceDirPathToPivotRoot(destination.dirPath, entry.kind);
              await idbPut('files', {
                ...entry,
                source: 'android-device',
                parentId: nextParentId,
                devicePath: written.path,
                deviceUri: written.uri,
                parentFolderName: destination.folderName,
                modifiedAt: written.modifiedAt || Date.now(),
              });
              movedCount += 1;
              onProgress?.({ items: 1, bytes: bytes.byteLength, currentName: entry.name });
              continue;
            }
          } catch {
            failedCount += 1;
            continue;
          }
        }
        failedCount += 1;
        continue;
      }
    }

    // Pivot folder destination (or Web folder-sync)
    const targetFolderId =
      destination.kind === 'pivot-folder'
        ? destination.folderId
        : destination.pivotParentId || mapDeviceDirPathToPivotRoot(destination.dirPath, entry.kind);

    if (entry.id === targetFolderId) continue;
    if (entry.kind === 'folder' && isDescendantFolder(allFiles, targetFolderId, entry.id)) {
      failedCount += 1;
      continue;
    }

    // On Capacitor native Android, moving an android-device file into another system Pivot root
    // physically moves the file on disk and deletes the old MediaStore entry so sync does not revert/duplicate it.
    if (
      Capacitor.isNativePlatform() &&
      destination.kind === 'pivot-folder' &&
      entry.kind !== 'folder' &&
      entry.source === 'android-device' &&
      (entry.devicePath || entry.deviceUri)
    ) {
      const physicalRoot = resolveAndroidPhysicalDirForPivotRoot(targetFolderId);
      if (physicalRoot && entry.parentId !== targetFolderId) {
        try {
          const res = await PivotDeviceSync.moveDeviceFile({
            sourcePath: entry.devicePath,
            sourceUri: entry.deviceUri,
            targetDirPath: physicalRoot.dirPath,
            fileName: entry.name,
          });
          if (res.moved && res.newPath) {
            await idbPut('files', {
              ...entry,
              parentId: targetFolderId,
              devicePath: res.newPath,
              deviceUri: res.newUri || entry.deviceUri,
              parentFolderName: res.parentFolderName || physicalRoot.folderName,
              modifiedAt: res.modifiedAt || Date.now(),
            });
            movedCount += 1;
            onProgress?.({ items: 1, bytes: entry.size || 0, currentName: entry.name });
            continue;
          }
          if (res.needsAllFilesAccess) {
            needsAllFilesAccess = true;
          }
        } catch {
          // Fallback to IndexedDB parent update below
        }
      }
    }

    const targetFolder = byId.get(targetFolderId);
    const targetFolderName = targetFolder?.name || entry.parentFolderName;

    if (conflictAction) {
      const siblings = allFiles.filter(
        (f) => !f.trashed && f.parentId === targetFolderId && f.id !== entry.id
      );
      const lower = targetName.toLowerCase();
      const matching = siblings.filter((f) => f.name.toLowerCase() === lower);
      if (matching.length > 0) {
        if (conflictAction === 'skip') {
          continue;
        }
        if (conflictAction === 'overwrite') {
          for (const existing of matching) {
            await deletePivotEntryRecursive(existing, allFiles);
            existing.trashed = true;
          }
        } else if (conflictAction === 'keep-both') {
          const existingLower = new Set(siblings.map((f) => f.name.toLowerCase()));
          targetName = buildUniqueConflictName(targetName, existingLower, entry.kind === 'folder');
        }
      }
    }

    if (
      !Capacitor.isNativePlatform() &&
      entry.kind !== 'folder' &&
      targetFolder?.syncRootId
    ) {
      const syncRoot = await idbGetOne<SyncRootRecord>('syncRoots', targetFolder.syncRootId);
      const bytes = await getFileBlob(entry.id);
      if (syncRoot?.handle && bytes) {
        const relPrefix = targetFolder.relativePath ? `${targetFolder.relativePath}/` : '';
        const nextRelPath = `${relPrefix}${targetName}`;
        const ok = await writeToFolderSyncHandle(syncRoot.handle, nextRelPath, bytes);
        if (ok) {
          if (entry.source === 'folder-sync' && entry.syncRootId && entry.relativePath) {
            const oldRoot =
              entry.syncRootId === syncRoot.id
                ? syncRoot
                : await idbGetOne<SyncRootRecord>('syncRoots', entry.syncRootId);
            if (oldRoot?.handle && entry.relativePath !== nextRelPath) {
              await deleteFromFolderSyncHandle(oldRoot.handle, entry.relativePath).catch(() => {});
            }
          }
          await idbPut('files', {
            ...entry,
            name: targetName,
            parentId: targetFolderId,
            source: 'folder-sync',
            syncRootId: syncRoot.id,
            relativePath: nextRelPath,
            parentFolderName: targetFolderName,
            modifiedAt: Date.now(),
          });
          movedCount += 1;
          onProgress?.({ items: 1, bytes: entry.size || 0, currentName: targetName });
          continue;
        }
      }
    }

    await idbPut('files', {
      ...entry,
      name: targetName,
      parentId: targetFolderId,
      parentFolderName: targetFolderName || entry.parentFolderName,
      modifiedAt: Date.now(),
    });
    movedCount += 1;
    onProgress?.({ items: 1, bytes: entry.size || 0, currentName: targetName });
  }

  return { movedCount, failedCount, needsAllFilesAccess };
}

export async function copyEntriesToDestination(
  ids: string[],
  destination: MoveDestination,
  onProgress?: EntryTransferProgress,
  conflictAction?: TransferConflictAction
): Promise<{
  copiedCount: number;
  failedCount: number;
  needsAllFilesAccess: boolean;
}> {
  if (destination.kind === 'lan-server' || destination.kind === 'cloud-account') {
    return { copiedCount: 0, failedCount: ids.length, needsAllFilesAccess: false };
  }

  const allFiles = await idbGetAll<FileEntry>('files');
  const byId = new Map(allFiles.map((f) => [f.id, f]));
  let copiedCount = 0;
  let failedCount = 0;
  let needsAllFilesAccess = false;

  const readEntryBytesSafe = async (entry: FileEntry): Promise<Uint8Array | null> => {
    const cached = await getFileBlob(entry.id);
    if (cached) return cached;
    if (
      Capacitor.isNativePlatform() &&
      entry.source === 'android-device' &&
      (entry.devicePath || entry.deviceUri)
    ) {
      try {
        const res = await PivotDeviceSync.readDeviceFile({
          path: entry.devicePath,
          uri: entry.deviceUri,
        });
        const bin = atob(res.dataBase64);
        const out = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i += 1) {
          out[i] = bin.charCodeAt(i);
        }
        return out;
      } catch {
        return null;
      }
    }
    return null;
  };

  const copySingleEntry = async (
    entry: FileEntry,
    dest: MoveDestination
  ): Promise<void> => {
    if (entry.isSystem) return;
    onProgress?.({ items: 0, currentName: entry.name });

    if (entry.kind === 'folder') {
      if (dest.kind === 'desktop-path') {
        const nextDesktopDir = joinDesktopFsPath(dest.dirPath, entry.name);
        await createDesktopFsDir(nextDesktopDir);
        const children = allFiles.filter((f) => !f.trashed && f.parentId === entry.id);
        for (const child of children) {
          await copySingleEntry(child, {
            kind: 'desktop-path',
            dirPath: nextDesktopDir,
            driveLabel: entry.name,
            mode: 'copy',
          });
        }
        copiedCount += 1;
        onProgress?.({ items: 1, currentName: entry.name });
        return;
      }

      const targetPivotId =
        dest.kind === 'pivot-folder'
          ? dest.folderId
          : dest.kind === 'android-path'
          ? dest.pivotParentId || mapDeviceDirPathToPivotRoot(dest.dirPath, 'folder')
          : ROOT_IDS.PRIMARY;

      if (isDescendantFolder(allFiles, targetPivotId, entry.id)) {
        failedCount += 1;
        return;
      }

      let folderName = entry.name;
      if (conflictAction && dest.kind === 'pivot-folder') {
        const siblings = allFiles.filter((f) => !f.trashed && f.parentId === targetPivotId);
        const matching = siblings.filter((f) => f.name.toLowerCase() === folderName.toLowerCase());
        if (matching.length > 0) {
          if (conflictAction === 'skip') return;
          if (conflictAction === 'overwrite') {
            for (const existing of matching) {
              await deletePivotEntryRecursive(existing, allFiles);
              existing.trashed = true;
            }
          } else if (conflictAction === 'keep-both') {
            const existingLower = new Set(siblings.map((f) => f.name.toLowerCase()));
            folderName = buildUniqueConflictName(folderName, existingLower, true);
          }
        }
      }

      const clonedFolder = await createFolder(folderName, targetPivotId);
      let nextDest: MoveDestination = { kind: 'pivot-folder', folderId: clonedFolder.id };

      if (dest.kind === 'android-path' && Capacitor.isNativePlatform()) {
        const cleanDir = dest.dirPath.replace(/\/+$/, '');
        const created = await PivotDeviceSync.createDeviceDirectory({
          parentPath: cleanDir,
          name: folderName,
        }).catch(() => ({ created: false, path: '', needsAllFilesAccess: false }));
        if (created.needsAllFilesAccess) {
          needsAllFilesAccess = true;
        }
        nextDest = {
          kind: 'android-path',
          dirPath: created.path || `${cleanDir}/${entry.name}`,
          folderName: entry.name,
          pivotParentId: clonedFolder.id,
          mode: 'copy',
        };
      }

      const children = allFiles.filter((f) => !f.trashed && f.parentId === entry.id);
      for (const child of children) {
        await copySingleEntry(child, nextDest);
      }
      copiedCount += 1;
      onProgress?.({ items: 1, currentName: entry.name });
      return;
    }

    if (
      dest.kind === 'android-path' &&
      Capacitor.isNativePlatform() &&
      entry.source === 'android-device' &&
      (entry.devicePath || entry.deviceUri)
    ) {
      try {
        const nativeRes = await PivotDeviceSync.copyDeviceFile({
          sourcePath: entry.devicePath,
          sourceUri: entry.deviceUri,
          targetDirPath: dest.dirPath,
          name: entry.name,
          isDirectory: false,
        });
        if (nativeRes?.ok && nativeRes.newPath) {
          const nextParentId =
            dest.pivotParentId || mapDeviceDirPathToPivotRoot(dest.dirPath, entry.kind);
          const now = Date.now();
          const newName = nativeRes.newPath.split('/').pop() || entry.name;
          const dupEntry: FileEntry = {
            id: `file-${crypto.randomUUID()}`,
            name: newName,
            parentId: nextParentId,
            kind: entry.kind,
            size: entry.size,
            mimeType: entry.mimeType,
            createdAt: now,
            modifiedAt: nativeRes.modifiedAt || now,
            trashed: false,
            source: 'android-device',
            devicePath: nativeRes.newPath,
            deviceUri: nativeRes.newUri,
            parentFolderName: nativeRes.parentFolderName || dest.folderName,
          };
          await idbPut('files', dupEntry);
          copiedCount += 1;
          onProgress?.({ items: 1, bytes: entry.size || 0, currentName: entry.name });
          return;
        }
        if (nativeRes?.needsAllFilesAccess) {
          needsAllFilesAccess = true;
        }
      } catch {
        // Fallback to byte read + write below
      }
    }

    if (
      dest.kind === 'desktop-path' &&
      entry.source === 'desktop-device' &&
      entry.devicePath &&
      !Capacitor.isNativePlatform()
    ) {
      const cpRes = await fetch('/__pivot_desktop/fs/copy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fromPaths: [entry.devicePath],
          toDirPath: dest.dirPath,
          conflictAction,
        }),
      });
      if (!cpRes.ok) {
        failedCount += 1;
        return;
      }
      copiedCount += 1;
      onProgress?.({ items: 1, bytes: entry.size || 0, currentName: entry.name });
      return;
    }

    let copyName = entry.name;
    if (conflictAction && dest.kind === 'pivot-folder') {
      const siblings = allFiles.filter((f) => !f.trashed && f.parentId === dest.folderId);
      const matching = siblings.filter((f) => f.name.toLowerCase() === copyName.toLowerCase());
      if (matching.length > 0) {
        if (conflictAction === 'skip') return;
        if (conflictAction === 'overwrite') {
          for (const existing of matching) {
            await deletePivotEntryRecursive(existing, allFiles);
            existing.trashed = true;
          }
        } else if (conflictAction === 'keep-both') {
          const existingLower = new Set(siblings.map((f) => f.name.toLowerCase()));
          copyName = buildUniqueConflictName(copyName, existingLower, false);
        }
      }
    } else if (
      (conflictAction === 'skip' || conflictAction === 'keep-both') &&
      dest.kind === 'desktop-path'
    ) {
      const existingDesktopNames = await listDesktopDirNamesLower(dest.dirPath);
      if (existingDesktopNames.has(copyName.toLowerCase())) {
        if (conflictAction === 'skip') return;
        copyName = buildUniqueConflictName(copyName, existingDesktopNames, false);
      }
    }

    const bytes = await readEntryBytesSafe(entry);
    if (!bytes) {
      failedCount += 1;
      return;
    }
    await saveBytesToDestination({
      name: copyName,
      bytes,
      mimeType: entry.mimeType,
      destination: dest,
    });
    copiedCount += 1;
    onProgress?.({ items: 1, bytes: bytes.byteLength, currentName: copyName });
  };

  for (const id of ids) {
    const entry = byId.get(id);
    if (!entry || entry.isSystem) continue;
    try {
      await copySingleEntry(entry, destination);
    } catch {
      failedCount += 1;
    }
  }

  return { copiedCount, failedCount, needsAllFilesAccess };
}

export async function saveBytesToDestination(params: {
  name: string;
  bytes: Uint8Array;
  mimeType?: string;
  destination: MoveDestination;
}): Promise<FileEntry> {
  const kind = detectKindFromFilename(params.name, params.mimeType);
  const now = Date.now();

  if (params.destination.kind === 'desktop-path') {
    await writeBytesToDesktopFs(params.destination.dirPath, params.name, params.bytes);
    const savedPath = joinDesktopFsPath(params.destination.dirPath, params.name);
    return {
      id: `desktop-fs::${savedPath}`,
      name: params.name,
      parentId: ROOT_IDS.PRIMARY,
      kind,
      size: params.bytes.byteLength,
      mimeType: params.mimeType || 'application/octet-stream',
      createdAt: now,
      modifiedAt: now,
      trashed: false,
      source: 'local',
      parentFolderName: params.destination.driveLabel,
    };
  }

  if (params.destination.kind === 'android-path' && Capacitor.isNativePlatform()) {
    const cleanDir = params.destination.dirPath.replace(/\/+$/, '');
    const targetPath = `${cleanDir}/${params.name}`;
    try {
      const written = await PivotDeviceSync.writeDeviceFile({
        path: targetPath,
        name: params.name,
        dataBase64: uint8ToBase64(params.bytes),
      });
      if (written?.path) {
        const pivotParentId =
          params.destination.pivotParentId ||
          mapDeviceDirPathToPivotRoot(cleanDir, kind);
        const entry: FileEntry = {
          id: `file-${crypto.randomUUID()}`,
          name: params.name,
          parentId: pivotParentId,
          kind,
          size: params.bytes.byteLength,
          mimeType:
            params.mimeType ||
            (kind === 'pdf' ? 'application/pdf' : 'application/octet-stream'),
          createdAt: now,
          modifiedAt: written.modifiedAt || now,
          trashed: false,
          source: 'android-device',
          devicePath: written.path,
          deviceUri: written.uri,
          parentFolderName: params.destination.folderName,
        };
        await idbPut('files', entry);
        return entry;
      }
    } catch {
      // Fall back to standard saveNewFile below
    }
  }

  const targetParentId =
    params.destination.kind === 'pivot-folder'
      ? params.destination.folderId
      : params.destination.kind === 'android-path'
      ? params.destination.pivotParentId ||
        mapDeviceDirPathToPivotRoot(params.destination.dirPath, kind)
      : ROOT_IDS.DOWNLOADS;

  return saveNewFile({
    name: params.name,
    parentId: targetParentId,
    mimeType: params.mimeType,
    kind,
    data: params.bytes,
  });
}

export async function trashFileEntry(id: string): Promise<void> {
  const item = await idbGetOne<FileEntry>('files', id);
  if (!item) return;
  await idbPut('files', {
    ...item,
    trashed: true,
    originalParentId: item.parentId,
    modifiedAt: Date.now(),
  });
}

export async function trashMultipleFiles(ids: string[]): Promise<void> {
  for (const id of ids) {
    await trashFileEntry(id);
  }
}

export async function restoreFileEntry(id: string): Promise<void> {
  const item = await idbGetOne<FileEntry>('files', id);
  if (!item) return;
  await idbPut('files', {
    ...item,
    trashed: false,
    parentId: item.originalParentId || ROOT_IDS.PRIMARY,
    modifiedAt: Date.now(),
  });
}

async function deleteEntryFromPhysicalDevice(entry: FileEntry): Promise<{
  deleted: boolean;
  needsAllFilesAccess?: boolean;
}> {
  if (entry.kind === 'folder') return { deleted: true };
  if (entry.source === 'android-device' && Capacitor.isNativePlatform()) {
    try {
      const res = await PivotDeviceSync.deleteDeviceFile({
        path: entry.devicePath,
        uri: entry.deviceUri,
      });
      return {
        deleted: Boolean(res?.deleted),
        needsAllFilesAccess: Boolean(res?.needsAllFilesAccess),
      };
    } catch {
      return { deleted: false };
    }
  }
  if (entry.source === 'desktop-device' && entry.devicePath && !Capacitor.isNativePlatform()) {
    try {
      const res = await fetch('/__pivot_desktop/fs/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: entry.devicePath, isDirectory: false }),
      });
      return { deleted: res.ok };
    } catch {
      return { deleted: false };
    }
  }
  if (entry.source === 'folder-sync' && entry.syncRootId && entry.relativePath) {
    const syncRoot = await idbGetOne<SyncRootRecord>('syncRoots', entry.syncRootId);
    if (syncRoot?.handle) {
      return { deleted: await deleteFromFolderSyncHandle(syncRoot.handle, entry.relativePath) };
    }
  }
  return { deleted: true };
}

export async function permanentlyDeleteFile(
  id: string,
  options: { syncToDevice?: boolean } = { syncToDevice: true }
): Promise<{ deletedFromDevice: boolean; needsAllFilesAccess?: boolean }> {
  const all = await idbGetAll<FileEntry>('files');
  const target = all.find((f) => f.id === id);
  const children = all.filter((f) => f.parentId === id);

  let deviceDeleted = true;
  let needsAllFilesAccess = false;
  for (const child of children) {
    const res = await permanentlyDeleteFile(child.id, options);
    if (!res.deletedFromDevice) deviceDeleted = false;
    if (res.needsAllFilesAccess) needsAllFilesAccess = true;
  }

  if (target && !target.isSystem) {
    if (options.syncToDevice !== false) {
      const res = await deleteEntryFromPhysicalDevice(target);
      if (!res.deleted) deviceDeleted = false;
      if (res.needsAllFilesAccess) needsAllFilesAccess = true;
    }
    if (deviceDeleted || !needsAllFilesAccess) {
      await idbDelete('files', id);
      await idbDelete('blobs', id);
      schedulePersistentBackup(100);
    }
  }

  return { deletedFromDevice: deviceDeleted, needsAllFilesAccess };
}

function normalizeComparableDevicePath(raw: string): string {
  return String(raw || '')
    .replace(/\\/g, '/')
    .replace(/\/+$/, '')
    .toLowerCase();
}

export async function removeSyncedEntriesByDevicePaths(options: {
  paths?: string[];
  uris?: string[];
  isDirectory?: boolean;
  source?: 'android-device' | 'desktop-device';
}): Promise<number> {
  const normPaths = (options.paths || [])
    .map(normalizeComparableDevicePath)
    .filter(Boolean);
  const exactUris = new Set((options.uris || []).filter(Boolean));
  if (normPaths.length === 0 && exactUris.size === 0) return 0;

  const pathSet = new Set(normPaths);
  const checkDescendants = Boolean(options.isDirectory);
  const all = await idbGetAll<FileEntry>('files');
  let removed = 0;

  for (const entry of all) {
    if (entry.isSystem) continue;
    if (options.source && entry.source !== options.source) continue;
    let matched = false;
    if (entry.deviceUri && exactUris.has(entry.deviceUri)) {
      matched = true;
    }
    if (!matched && entry.devicePath) {
      const entryNorm = normalizeComparableDevicePath(entry.devicePath);
      if (entryNorm) {
        if (pathSet.has(entryNorm)) {
          matched = true;
        } else if (checkDescendants) {
          for (const dirNorm of normPaths) {
            if (entryNorm.startsWith(`${dirNorm}/`)) {
              matched = true;
              break;
            }
          }
        }
      }
    }
    if (matched) {
      await idbDelete('files', entry.id).catch(() => {});
      await idbDelete('blobs', entry.id).catch(() => {});
      removed += 1;
    }
  }

  if (removed > 0) {
    schedulePersistentBackup(100);
  }
  return removed;
}

export async function removeEntriesByIds(ids: string[]): Promise<number> {
  if (ids.length === 0) return 0;
  let removed = 0;
  for (const id of ids) {
    const existing = await idbGetOne<FileEntry>('files', id).catch(() => null);
    if (!existing || existing.isSystem) continue;
    await idbDelete('files', id).catch(() => {});
    await idbDelete('blobs', id).catch(() => {});
    removed += 1;
  }
  if (removed > 0) {
    schedulePersistentBackup(100);
  }
  return removed;
}

export async function permanentlyDeleteMultipleFiles(
  ids: string[],
  options: { syncToDevice?: boolean } = { syncToDevice: true }
): Promise<{
  deletedCount: number;
  deviceSyncFailures: number;
  needsAllFilesAccess: boolean;
}> {
  let deletedCount = 0;
  let deviceSyncFailures = 0;
  let needsAllFilesAccess = false;

  for (const id of ids) {
    const item = await idbGetOne<FileEntry>('files', id);
    if (!item || item.isSystem) continue;
    const res = await permanentlyDeleteFile(id, options);
    if (res.deletedFromDevice || !res.needsAllFilesAccess) {
      deletedCount += 1;
    }
    if (!res.deletedFromDevice) {
      deviceSyncFailures += 1;
    }
    if (res.needsAllFilesAccess) {
      needsAllFilesAccess = true;
    }
  }

  return { deletedCount, deviceSyncFailures, needsAllFilesAccess };
}

export async function upsertSyncedEntries(
  entries: FileEntry[],
  blobsById?: Map<string, Uint8Array>,
  sourceToReconcile?: 'android-device' | 'desktop-device' | { syncRootId: string }
): Promise<void> {
  const existing = await idbGetAll<FileEntry>('files');
  const existingById = new Map(existing.map((f) => [f.id, f]));

  const toPut: FileEntry[] = [];
  const staleBlobIdsToClear: string[] = [];
  for (const entry of entries) {
    const prev = existingById.get(entry.id);
    const metaChanged =
      !prev ||
      prev.modifiedAt !== entry.modifiedAt ||
      prev.size !== entry.size ||
      prev.name !== entry.name ||
      prev.parentId !== entry.parentId ||
      prev.devicePath !== entry.devicePath ||
      prev.deviceUri !== entry.deviceUri ||
      prev.parentFolderName !== entry.parentFolderName;

    if (
      prev &&
      (!blobsById || !blobsById.has(entry.id)) &&
      (prev.modifiedAt !== entry.modifiedAt ||
        prev.size !== entry.size ||
        prev.name !== entry.name ||
        prev.devicePath !== entry.devicePath ||
        prev.deviceUri !== entry.deviceUri)
    ) {
      staleBlobIdsToClear.push(entry.id);
    }

    if (metaChanged) {
      toPut.push({
        ...entry,
        createdAt: prev?.createdAt ?? entry.createdAt,
        trashed: prev?.trashed ?? false,
        originalParentId: prev?.originalParentId ?? entry.originalParentId,
      });
    }
  }

  if (toPut.length > 0) {
    await idbPutBatch('files', toPut);
  }

  for (const staleId of staleBlobIdsToClear) {
    await idbDelete('blobs', staleId).catch(() => {});
  }

  // Zero-copy policy: never store synced file bytes in IndexedDB blobs store.

  if (sourceToReconcile) {
    const validIds = new Set(entries.map((e) => e.id));
    for (const prev of existing) {
      if (prev.isSystem) continue;
      const matchesSource =
        sourceToReconcile === 'android-device'
          ? prev.source === 'android-device'
          : sourceToReconcile === 'desktop-device'
          ? prev.source === 'desktop-device'
          : prev.source === 'folder-sync' && prev.syncRootId === sourceToReconcile.syncRootId;

      if (matchesSource && !validIds.has(prev.id)) {
        await idbDelete('files', prev.id);
        await idbDelete('blobs', prev.id);
      }
    }
  }
}

export async function cleanStorageItems(options: {
  cleanCache: boolean;
  emptyTrash: boolean;
}): Promise<number> {
  const all = await idbGetAll<FileEntry>('files');
  let freedBytes = 0;

  for (const item of all) {
    if (options.cleanCache && item.isCache && item.kind !== 'folder') {
      freedBytes += item.size;
      await permanentlyDeleteFile(item.id, { syncToDevice: false });
    } else if (options.emptyTrash && item.trashed && !item.isSystem) {
      freedBytes += item.size;
      await permanentlyDeleteFile(item.id, { syncToDevice: true });
    }
  }
  return freedBytes;
}

export async function listSyncRoots(): Promise<SyncRootRecord[]> {
  return idbGetAll<SyncRootRecord>('syncRoots');
}

export async function saveSyncRoot(record: SyncRootRecord): Promise<void> {
  await idbPut('syncRoots', record);
}

export async function deleteSyncRoot(id: string): Promise<void> {
  const all = await idbGetAll<FileEntry>('files');
  for (const f of all) {
    if (f.source === 'folder-sync' && f.syncRootId === id) {
      await idbDelete('files', f.id);
      await idbDelete('blobs', f.id);
    }
  }
  await idbDelete('syncRoots', id);
}

export async function listSavedSignatures(): Promise<SavedSignature[]> {
  return idbGetAll<SavedSignature>('signatures');
}

export async function saveSignatureProfile(sig: SavedSignature): Promise<void> {
  await idbPut('signatures', sig);
  schedulePersistentBackup(50);
}

export async function deleteSignatureProfile(id: string): Promise<void> {
  await idbDelete('signatures', id);
  schedulePersistentBackup(50);
}

export async function listNetworkConnections(): Promise<NetworkConnection[]> {
  await ensureSystemFolders();
  return idbGetAll<NetworkConnection>('networks');
}

export async function saveNetworkConnection(conn: NetworkConnection): Promise<void> {
  await idbPut('networks', conn);
  schedulePersistentBackup(50);
}

export async function deleteNetworkConnection(id: string): Promise<void> {
  await idbDelete('networks', id);
  schedulePersistentBackup(50);
}

export async function downloadOrShareFile(entry: FileEntry, bytes: Uint8Array): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    try {
      // Remove any previous temporary share copy before staging the current one
      await Filesystem.rmdir({
        path: 'Pivot',
        directory: Directory.Cache,
        recursive: true,
      }).catch(() => {});
      const writeRes = await Filesystem.writeFile({
        path: `Pivot/${entry.name}`,
        data: uint8ToBase64(bytes),
        directory: Directory.Cache,
        recursive: true,
      });
      await Share.share({
        title: entry.name,
        text: `Partager ${entry.name}`,
        url: writeRes.uri,
        dialogTitle: 'Partager ou enregistrer le document',
      });
      return;
    } catch {
      // Fall back to standard browser blob download
    }
  }

  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: entry.mimeType || 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = entry.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
