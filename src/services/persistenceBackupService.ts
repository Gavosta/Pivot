import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import type {
  CloudAccount,
  FileEntry,
  NetworkConnection,
  SavedSignature,
} from '../types/files';

const BACKUP_FILE_NAME = 'pivot-user-backup.json';
const BACKUP_BAK_FILE_NAME = 'pivot-user-backup.bak.json';
const DB_NAME = 'pivot_explorateur_db';
const DB_VERSION = 2;
const CLOUD_ACCOUNTS_KEY = 'pivot_cloud_accounts_v1';
const PREF_KEYS = [
  'pivot_ui_view_mode_v1',
  'pivot_ui_sort_field_v1',
  'pivot_ui_sort_dir_v1',
  'pivot_desktop_last_path_v1',
] as const;

export interface PersistentUserBackupPayload {
  version: 1;
  updatedAt: number;
  cloudAccounts: CloudAccount[];
  networks: NetworkConnection[];
  signatures: SavedSignature[];
  localFiles: FileEntry[];
  localBlobsBase64: Record<string, string>;
  preferences: Record<string, string>;
}

let restorePromise: Promise<boolean> | null = null;
let backupTimer: number | null = null;
let backupInFlight: Promise<boolean> | null = null;
let lifecycleBound = false;

function isElectronEnv(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as { pivotDesktop?: { isElectron?: boolean } };
  if (w.pivotDesktop?.isElectron) return true;
  return typeof navigator !== 'undefined' && /electron/i.test(navigator.userAgent || '');
}

function openBackupDb(): Promise<IDBDatabase> {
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

function readAllStore<T>(db: IDBDatabase, storeName: string): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve((req.result as T[]) || []);
    req.onerror = () => reject(req.error);
  });
}

async function buildCurrentSnapshot(): Promise<PersistentUserBackupPayload> {
  const db = await openBackupDb();
  const [networks, signatures] = await Promise.all([
    readAllStore<NetworkConnection>(db, 'networks'),
    readAllStore<SavedSignature>(db, 'signatures'),
  ]);

  // Zero-copy policy: never back up or copy user files/blobs into Pivot state storage.
  const localFiles: FileEntry[] = [];
  const localBlobsBase64: Record<string, string> = {};

  let cloudAccounts: CloudAccount[] = [];
  try {
    const raw = localStorage.getItem(CLOUD_ACCOUNTS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as CloudAccount[];
      if (Array.isArray(parsed)) cloudAccounts = parsed;
    }
  } catch {
    cloudAccounts = [];
  }

  const preferences: Record<string, string> = {};
  for (const key of PREF_KEYS) {
    try {
      const val = localStorage.getItem(key);
      if (val !== null) preferences[key] = val;
    } catch {
      // Ignore storage error
    }
  }

  return {
    version: 1,
    updatedAt: Date.now(),
    cloudAccounts,
    networks,
    signatures,
    localFiles,
    localBlobsBase64,
    preferences,
  };
}

async function writeSnapshotToDurableStorage(snapshot: PersistentUserBackupPayload): Promise<boolean> {
  const serialized = JSON.stringify(snapshot);
  if (isElectronEnv()) {
    try {
      const res = await fetch('/__pivot_desktop/user-state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: serialized,
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  if (Capacitor.isNativePlatform()) {
    try {
      await Filesystem.writeFile({
        path: BACKUP_BAK_FILE_NAME,
        data: serialized,
        directory: Directory.Data,
        encoding: Encoding.UTF8,
        recursive: true,
      }).catch(() => {});
      await Filesystem.writeFile({
        path: BACKUP_FILE_NAME,
        data: serialized,
        directory: Directory.Data,
        encoding: Encoding.UTF8,
        recursive: true,
      });
      return true;
    } catch {
      return false;
    }
  }

  return false;
}

async function readNativeBackupFile(fileName: string): Promise<PersistentUserBackupPayload | null> {
  try {
    const file = await Filesystem.readFile({
      path: fileName,
      directory: Directory.Data,
      encoding: Encoding.UTF8,
    });
    const text = typeof file.data === 'string' ? file.data : '';
    if (!text) return null;
    const parsed = JSON.parse(text) as PersistentUserBackupPayload;
    if (parsed && parsed.version === 1) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

async function readSnapshotFromDurableStorage(): Promise<PersistentUserBackupPayload | null> {
  if (isElectronEnv()) {
    try {
      const res = await fetch('/__pivot_desktop/user-state', { cache: 'no-store' });
      if (!res.ok) return null;
      const payload = (await res.json()) as {
        ok?: boolean;
        state?: PersistentUserBackupPayload | null;
      };
      if (payload?.ok && payload.state && payload.state.version === 1) {
        return payload.state;
      }
      return null;
    } catch {
      return null;
    }
  }

  if (Capacitor.isNativePlatform()) {
    const primary = await readNativeBackupFile(BACKUP_FILE_NAME);
    if (primary) return primary;
    return readNativeBackupFile(BACKUP_BAK_FILE_NAME);
  }

  return null;
}

export async function backupPersistentStateNow(): Promise<boolean> {
  if (!isElectronEnv() && !Capacitor.isNativePlatform()) {
    return false;
  }
  if (backupTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(backupTimer);
    backupTimer = null;
  }
  if (backupInFlight) return backupInFlight;
  backupInFlight = (async () => {
    try {
      const snapshot = await buildCurrentSnapshot();
      return await writeSnapshotToDurableStorage(snapshot);
    } catch {
      return false;
    } finally {
      backupInFlight = null;
    }
  })();
  return backupInFlight;
}

function bindBackupLifecycleOnce(): void {
  if (lifecycleBound || typeof window === 'undefined') return;
  if (!isElectronEnv() && !Capacitor.isNativePlatform()) return;
  lifecycleBound = true;

  const flushOnExit = () => {
    if (backupTimer !== null) {
      window.clearTimeout(backupTimer);
      backupTimer = null;
    }
    void backupPersistentStateNow();
  };

  window.addEventListener('pagehide', flushOnExit);
  window.addEventListener('beforeunload', flushOnExit);
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        flushOnExit();
      }
    });
  }
}

export function schedulePersistentBackup(delayMs = 900): void {
  if (typeof window === 'undefined') return;
  if (!isElectronEnv() && !Capacitor.isNativePlatform()) return;
  bindBackupLifecycleOnce();
  if (backupTimer !== null) {
    window.clearTimeout(backupTimer);
  }
  backupTimer = window.setTimeout(() => {
    backupTimer = null;
    void backupPersistentStateNow();
  }, delayMs);
}

export async function restorePersistentStateIfNeeded(): Promise<boolean> {
  if (!isElectronEnv() && !Capacitor.isNativePlatform()) {
    return false;
  }
  bindBackupLifecycleOnce();
  if (restorePromise) return restorePromise;

  restorePromise = (async () => {
    try {
      const snapshot = await readSnapshotFromDurableStorage();
      if (!snapshot) {
        void backupPersistentStateNow();
        return false;
      }

      let restoredSomething = false;

      // 1. Restore missing Cloud Accounts & replenish missing tokens/credentials from backup
      if (Array.isArray(snapshot.cloudAccounts) && snapshot.cloudAccounts.length > 0) {
        try {
          const rawExisting = localStorage.getItem(CLOUD_ACCOUNTS_KEY);
          const existing = rawExisting ? (JSON.parse(rawExisting) as CloudAccount[]) : [];
          const existingList = Array.isArray(existing) ? existing : [];
          const backupById = new Map<string, CloudAccount>(
            snapshot.cloudAccounts.filter((a) => a && a.id).map((a) => [a.id, a])
          );
          let changedCloud = false;
          const merged = existingList.map((localAcc) => {
            const bak = backupById.get(localAcc.id);
            if (!bak) return localAcc;
            const patched: CloudAccount = { ...localAcc };
            if (!patched.accessToken && bak.accessToken) {
              patched.accessToken = bak.accessToken;
              changedCloud = true;
            }
            if (!patched.refreshToken && bak.refreshToken) {
              patched.refreshToken = bak.refreshToken;
              changedCloud = true;
            }
            if (!patched.password && bak.password) {
              patched.password = bak.password;
              changedCloud = true;
            }
            return patched;
          });
          const existingIds = new Set(existingList.map((a) => a.id));
          const missingAccounts = snapshot.cloudAccounts.filter(
            (a) => a && a.id && !existingIds.has(a.id)
          );
          if (missingAccounts.length > 0 || changedCloud) {
            localStorage.setItem(
              CLOUD_ACCOUNTS_KEY,
              JSON.stringify([...merged, ...missingAccounts])
            );
            restoredSomething = true;
          }
        } catch {
          // Ignore cloud restore error
        }
      }

      // 2. Restore missing UI preferences
      if (snapshot.preferences && typeof snapshot.preferences === 'object') {
        for (const key of PREF_KEYS) {
          const backupVal = snapshot.preferences[key];
          if (typeof backupVal === 'string' && localStorage.getItem(key) === null) {
            localStorage.setItem(key, backupVal);
            restoredSomething = true;
          }
        }
      }

      // 3. Restore missing IndexedDB config records only (networks & signatures; zero file/blob copies!)
      const db = await openBackupDb();
      const [existingNets, existingSigs] = await Promise.all([
        readAllStore<NetworkConnection>(db, 'networks'),
        readAllStore<SavedSignature>(db, 'signatures'),
      ]);

      const netIds = new Set(existingNets.map((n) => n.id));
      const sigIds = new Set(existingSigs.map((s) => s.id));

      const missingNets = (snapshot.networks || []).filter((n) => n && n.id && !netIds.has(n.id));
      const missingSigs = (snapshot.signatures || []).filter((s) => s && s.id && !sigIds.has(s.id));

      if (missingNets.length > 0 || missingSigs.length > 0) {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(['networks', 'signatures'], 'readwrite');
          const netStore = tx.objectStore('networks');
          const sigStore = tx.objectStore('signatures');

          for (const net of missingNets) netStore.put(net);
          for (const sig of missingSigs) sigStore.put(sig);

          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
        restoredSomething = true;
      }

      // 3. Immediately scrub any legacy Windows/Android backup that still stored file/blob copies
      const hadLegacyBackupCopies =
        (Array.isArray(snapshot.localFiles) && snapshot.localFiles.length > 0) ||
        (snapshot.localBlobsBase64 &&
          typeof snapshot.localBlobsBase64 === 'object' &&
          Object.keys(snapshot.localBlobsBase64).length > 0);
      if (hadLegacyBackupCopies) {
        void writeSnapshotToDurableStorage({
          ...snapshot,
          updatedAt: Date.now(),
          localFiles: [],
          localBlobsBase64: {},
        });
      }

      return restoredSomething;
    } catch {
      return false;
    }
  })();

  return restorePromise;
}
