import type React from 'react';
import type { CloudAccount, DesktopFsItem, NetworkConnection } from '../types/files';
import {
  copyDesktopPaths,
  createDesktopFolder,
  listDesktopDirectory,
  readDesktopFileBytes,
  statDesktopPaths,
  writeDesktopFileBytes,
} from './deviceSyncService';
import {
  createFolder,
  detectKindFromFilename,
  joinDesktopFsPath,
  saveNewFile,
} from './fileStore';
import {
  ensureLanFolderPath,
  isElectronDesktop,
  transferDesktopItemsToCloud,
  transferDesktopItemsToServer,
  uploadWifiLanFile,
} from './lanWifiService';
import {
  createCloudFolder,
  listCloudFolder,
  uploadCloudFile,
} from './cloudStorageService';
import { startBackgroundTransfer } from './transferManager';

declare global {
  interface Window {
    pivotDesktop?: {
      platform?: string;
      isElectron?: boolean;
      readClipboardText?: () => string;
      getPathForFile?: (file: File) => string;
      getPathsForFiles?: (files: FileList | File[]) => string[];
      startNativeDrag?: (paths: string[]) => boolean;
      onNativeDragEnded?: (
        callback: (info?: { started?: boolean }) => void
      ) => () => void;
    };
  }
}

export interface ExternalDropTreeNode {
  name: string;
  isDirectory: boolean;
  file?: File;
  children: ExternalDropTreeNode[];
}

export interface ExtractedExternalDrop {
  nativePaths: string[];
  entries: ExternalDropTreeNode[];
  label: string;
}

interface WebkitFileSystemEntryLike {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file?: (
    success: (file: File) => void,
    error?: (err: DOMException) => void
  ) => void;
  createReader?: () => {
    readEntries: (
      success: (entries: WebkitFileSystemEntryLike[]) => void,
      error?: (err: DOMException) => void
    ) => void;
  };
}

export const PIVOT_INTERNAL_DRAG_MIME = 'application/x-pivot-drag';

let nativeOutboundDragActive = false;

export function setNativeOutboundDragActive(active: boolean): void {
  nativeOutboundDragActive = active;
}

export function isNativeOutboundDragActive(): boolean {
  return nativeOutboundDragActive;
}

export function isExternalFileDrag(
  e: React.DragEvent | DragEvent,
  internalDragActive: boolean
): boolean {
  const dt = e.dataTransfer;
  if (!dt) return false;
  const types = Array.from(dt.types || []);
  if (types.includes(PIVOT_INTERNAL_DRAG_MIME)) return false;
  if (nativeOutboundDragActive && internalDragActive) return false;
  const hasFiles = types.some(
    (t) => t === 'Files' || t.toLowerCase() === 'files' || t === 'application/x-moz-file'
  );
  if (hasFiles) return true;
  if (internalDragActive) return false;
  return false;
}

function readWebkitFileEntry(entry: WebkitFileSystemEntryLike): Promise<File | null> {
  return new Promise((resolve) => {
    if (!entry.file) {
      resolve(null);
      return;
    }
    entry.file(
      (f) => resolve(f),
      () => resolve(null)
    );
  });
}

async function readAllWebkitDirectoryChildren(
  entry: WebkitFileSystemEntryLike
): Promise<WebkitFileSystemEntryLike[]> {
  if (!entry.createReader) return [];
  const reader = entry.createReader();
  const collected: WebkitFileSystemEntryLike[] = [];
  while (true) {
    const batch = await new Promise<WebkitFileSystemEntryLike[]>((resolve) => {
      reader.readEntries(
        (res) => resolve(res || []),
        () => resolve([])
      );
    });
    if (batch.length === 0) break;
    collected.push(...batch);
  }
  return collected;
}

async function buildExternalTreeNode(
  entry: WebkitFileSystemEntryLike
): Promise<ExternalDropTreeNode | null> {
  if (entry.isDirectory) {
    const rawChildren = await readAllWebkitDirectoryChildren(entry);
    const children: ExternalDropTreeNode[] = [];
    for (const child of rawChildren) {
      const node = await buildExternalTreeNode(child);
      if (node) children.push(node);
    }
    return {
      name: entry.name || 'Dossier',
      isDirectory: true,
      children,
    };
  }
  if (entry.isFile) {
    const file = await readWebkitFileEntry(entry);
    if (!file) return null;
    return {
      name: entry.name || file.name,
      isDirectory: false,
      file,
      children: [],
    };
  }
  return null;
}

function normalizeCmp(p: string): string {
  const trimmed = p.trim();
  if (/^mtp:\/\//i.test(trimmed)) {
    return trimmed
      .replace(/^mtp:\/\//i, 'mtp://')
      .replace(/\\+/g, '/')
      .replace(/\/+$/, '')
      .toLowerCase();
  }
  return trimmed.replace(/[\\/]+/g, '\\').replace(/\\+$/, '').toLowerCase();
}

function isSameOrDescendantPath(srcPath: string, targetDirPath: string): boolean {
  const s = normalizeCmp(srcPath);
  const t = normalizeCmp(targetDirPath);
  if (!s || !t) return false;
  const sep = s.startsWith('mtp://') ? '/' : '\\';
  return t === s || t.startsWith(`${s}${sep}`);
}

function countTreeNodes(nodes: ExternalDropTreeNode[]): {
  items: number;
  bytes: number;
} {
  let items = 0;
  let bytes = 0;
  for (const node of nodes) {
    items += 1;
    if (node.isDirectory) {
      const sub = countTreeNodes(node.children);
      items += sub.items;
      bytes += sub.bytes;
    } else {
      bytes += node.file?.size || 0;
    }
  }
  return { items, bytes };
}

export async function extractExternalDropPayload(
  dataTransfer: DataTransfer | null | undefined
): Promise<ExtractedExternalDrop | null> {
  if (!dataTransfer) return null;

  // Capture synchronous DataTransfer handles BEFORE any async await.
  const rawFileList = dataTransfer.files;
  const rawFiles = Array.from(rawFileList || []);
  const rawItems = Array.from(dataTransfer.items || []);

  const nativePaths: string[] = [];
  const pushNative = (candidate: string | undefined | null) => {
    const clean = String(candidate || '').trim();
    if (clean && !nativePaths.includes(clean)) {
      nativePaths.push(clean);
    }
  };

  // Capture webkitGetAsEntry handles synchronously BEFORE any async await so fallback works even if any file lacks a native path.
  const webkitEntries: WebkitFileSystemEntryLike[] = [];
  const itemFiles: File[] = [];
  for (const item of rawItems) {
    if (item.kind !== 'file') continue;
    const withEntry = item as DataTransferItem & {
      webkitGetAsEntry?: () => WebkitFileSystemEntryLike | null;
    };
    if (typeof withEntry.webkitGetAsEntry === 'function') {
      const entry = withEntry.webkitGetAsEntry();
      if (entry) webkitEntries.push(entry);
    }
    try {
      const asFile = item.getAsFile();
      if (asFile) itemFiles.push(asFile);
    } catch {
      // Ignore
    }
  }

  const allCandidateFiles = rawFiles.length > 0 ? rawFiles : itemFiles;

  // Query individual File objects first (avoids File[] array cloning issues across Electron contextBridge)
  if (typeof window !== 'undefined' && window.pivotDesktop?.getPathForFile) {
    for (const file of allCandidateFiles) {
      pushNative(window.pivotDesktop.getPathForFile(file));
    }
  }
  if (
    nativePaths.length < allCandidateFiles.length &&
    typeof window !== 'undefined' &&
    window.pivotDesktop?.getPathsForFiles
  ) {
    if (rawFileList) {
      for (const p of window.pivotDesktop.getPathsForFiles(rawFileList)) {
        pushNative(p);
      }
    }
    if (nativePaths.length < allCandidateFiles.length) {
      for (const p of window.pivotDesktop.getPathsForFiles(allCandidateFiles)) {
        pushNative(p);
      }
    }
  }
  if (nativePaths.length < allCandidateFiles.length) {
    for (const file of allCandidateFiles) {
      pushNative((file as File & { path?: string }).path);
    }
  }

  const expectedCount = Math.max(allCandidateFiles.length, webkitEntries.length);
  if (nativePaths.length > 0 && (expectedCount === 0 || nativePaths.length >= expectedCount)) {
    const firstName =
      nativePaths[0].split(/[\\/]+/).filter(Boolean).pop() || nativePaths[0];
    const label =
      nativePaths.length === 1
        ? firstName
        : `${nativePaths.length} éléments`;
    return { nativePaths, entries: [], label };
  }

  const nativeBaseNames = new Set(
    nativePaths.map((p) => (p.split(/[\\/]+/).filter(Boolean).pop() || p).toLowerCase())
  );

  const entries: ExternalDropTreeNode[] = [];
  if (webkitEntries.length > 0) {
    for (const ent of webkitEntries) {
      if (nativePaths.length > 0 && nativeBaseNames.has((ent.name || '').toLowerCase())) {
        continue;
      }
      const node = await buildExternalTreeNode(ent);
      if (node) entries.push(node);
    }
  }
  if (entries.length === 0 && nativePaths.length === 0 && allCandidateFiles.length > 0) {
    for (const file of allCandidateFiles) {
      entries.push({
        name: file.name,
        isDirectory: false,
        file,
        children: [],
      });
    }
  }

  if (nativePaths.length === 0 && entries.length === 0) return null;
  const totalTopLevel = nativePaths.length + entries.length;
  const firstLabel =
    nativePaths.length > 0
      ? nativePaths[0].split(/[\\/]+/).filter(Boolean).pop() || nativePaths[0]
      : entries[0]?.name || 'éléments';
  const label = totalTopLevel === 1 ? firstLabel : `${totalTopLevel} éléments`;
  return { nativePaths, entries, label };
}

export function dropExternalToDesktopDir(params: {
  drop: ExtractedExternalDrop;
  targetDirPath: string;
  destinationLabel?: string;
  onRefresh?: () => Promise<void>;
  onNotify?: (msg: string) => void;
}): string {
  const { drop, targetDirPath, destinationLabel, onRefresh, onNotify } = params;
  const destLabel =
    destinationLabel ||
    targetDirPath.split(/[\\/]+/).filter(Boolean).pop() ||
    targetDirPath;

  return startBackgroundTransfer({
    title:
      drop.nativePaths.length === 1 || drop.entries.length === 1
        ? `Importation de « ${drop.label} »`
        : `Importation de ${drop.label}`,
    destinationLabel: destLabel,
    totalItems: Math.max(1, drop.nativePaths.length + drop.entries.length),
    run: async (reporter) => {
      let processed = 0;
      const errors: string[] = [];

      let validNativeItems: DesktopFsItem[] = [];
      if (drop.nativePaths.length > 0) {
        let items: DesktopFsItem[] = [];
        try {
          items = await statDesktopPaths(drop.nativePaths);
        } catch {
          items = drop.nativePaths.map((p) => ({
            name: p.split(/[\\/]+/).filter(Boolean).pop() || p,
            path: p,
            isDirectory: false,
            size: 0,
            modifiedAt: Date.now(),
            mimeType: 'application/octet-stream',
          }));
        }

        if (items.length === 0 && drop.entries.length === 0) {
          throw new Error('Impossible de lire les éléments déposés.');
        }

        validNativeItems = items.filter(
          (item) => !item.isDirectory || !isSameOrDescendantPath(item.path, targetDirPath)
        );
        if (validNativeItems.length === 0 && drop.entries.length === 0) {
          throw new Error('Impossible de déposer un dossier dans lui-même.');
        }
      }

      const webTotals = drop.entries.length > 0 ? countTreeNodes(drop.entries) : { items: 0, bytes: 0 };
      let estItems = validNativeItems.length + webTotals.items;
      let estBytes = webTotals.bytes;

      if (validNativeItems.length > 0) {
        let inspectedDirs = 0;
        const quickCount = async (it: DesktopFsItem) => {
          if (!it.isDirectory) {
            estBytes += it.size || 0;
            return;
          }
          if (inspectedDirs >= 40) return;
          inspectedDirs += 1;
          const listing = await listDesktopDirectory(it.path).catch(() => ({
            items: [] as DesktopFsItem[],
          }));
          for (const ch of listing.items) {
            estItems += 1;
            if (!ch.isDirectory) {
              estBytes += ch.size || 0;
            } else if (inspectedDirs < 40) {
              await quickCount(ch);
            }
          }
        };
        for (const it of validNativeItems) {
          await quickCount(it).catch(() => {});
        }
      }

      reporter.setTotals(Math.max(1, estItems), estBytes);

      for (const it of validNativeItems) {
        reporter.setCurrentItem(it.name);
        const res = await copyDesktopPaths([it.path], targetDirPath);
        processed += res.processedCount;
        if (res.errors.length > 0) errors.push(...res.errors);
        reporter.advance({
          items: 1,
          bytes: it.isDirectory ? 0 : it.size || 0,
          currentItemName: it.name,
        });
      }

      if (drop.entries.length > 0) {
        const writeNode = async (node: ExternalDropTreeNode, dirPath: string) => {
          if (node.isDirectory) {
            reporter.setCurrentItem(node.name);
            const nextDir = joinDesktopFsPath(dirPath, node.name);
            await createDesktopFolder(nextDir);
            processed += 1;
            reporter.advance({ items: 1, bytes: 0, currentItemName: node.name });
            for (const ch of node.children) {
              await writeNode(ch, nextDir);
            }
            return;
          }
          if (!node.file) return;
          reporter.setCurrentItem(node.name);
          const bytes = new Uint8Array(await node.file.arrayBuffer());
          await writeDesktopFileBytes(joinDesktopFsPath(dirPath, node.name), bytes);
          processed += 1;
          reporter.advance({
            items: 1,
            bytes: bytes.byteLength,
            currentItemName: node.name,
          });
        };

        for (const node of drop.entries) {
          await writeNode(node, targetDirPath);
        }
      }

      if (onRefresh) await onRefresh();
      if (errors.length > 0 && processed === 0) {
        onNotify?.(errors[0]);
        throw new Error(errors[0]);
      }
      const summary = `${processed} élément${processed > 1 ? 's' : ''} copié${
        processed > 1 ? 's' : ''
      } vers « ${destLabel} ».`;
      onNotify?.(summary);
      return summary;
    },
  }).taskId;
}

export function dropExternalToPivotFolder(params: {
  drop: ExtractedExternalDrop;
  targetFolderId: string;
  destinationLabel?: string;
  onRefresh?: () => Promise<void>;
  onNotify?: (msg: string) => void;
}): string {
  const { drop, targetFolderId, destinationLabel, onRefresh, onNotify } = params;
  const destLabel = destinationLabel || 'dossier Pivot';

  return startBackgroundTransfer({
    title:
      drop.nativePaths.length + drop.entries.length === 1
        ? `Importation de « ${drop.label} »`
        : `Importation de ${drop.label}`,
    destinationLabel: destLabel,
    totalItems: Math.max(1, drop.nativePaths.length + drop.entries.length),
    run: async (reporter) => {
      let savedCount = 0;

      const nativeItems =
        drop.nativePaths.length > 0 ? await statDesktopPaths(drop.nativePaths) : [];
      const webTotals =
        drop.entries.length > 0 ? countTreeNodes(drop.entries) : { items: 0, bytes: 0 };

      let estItems = webTotals.items;
      let estBytes = webTotals.bytes;

      const countDesktop = async (
        item: DesktopFsItem
      ): Promise<{ items: number; bytes: number }> => {
        if (!item.isDirectory) return { items: 1, bytes: item.size || 0 };
        const listing = await listDesktopDirectory(item.path).catch(() => ({
          items: [] as DesktopFsItem[],
        }));
        let totalItems = 1;
        let totalBytes = 0;
        for (const ch of listing.items) {
          const sub = await countDesktop(ch);
          totalItems += sub.items;
          totalBytes += sub.bytes;
        }
        return { items: totalItems, bytes: totalBytes };
      };

      for (const it of nativeItems) {
        const c = await countDesktop(it).catch(() => ({ items: 1, bytes: it.size || 0 }));
        estItems += c.items;
        estBytes += c.bytes;
      }
      reporter.setTotals(Math.max(1, estItems), estBytes);

      if (nativeItems.length > 0) {
        const importDesktopItem = async (
          item: DesktopFsItem,
          parentId: string
        ) => {
          if (item.isDirectory) {
            reporter.setCurrentItem(item.name);
            const created = await createFolder(item.name, parentId);
            savedCount += 1;
            reporter.advance({ items: 1, bytes: 0, currentItemName: item.name });
            const listing = await listDesktopDirectory(item.path);
            for (const child of listing.items) {
              await importDesktopItem(child, created.id);
            }
            return;
          }
          reporter.setCurrentItem(item.name);
          const bytes = await readDesktopFileBytes(item.path);
          const mimeType = item.mimeType || 'application/octet-stream';
          await saveNewFile({
            name: item.name,
            parentId,
            mimeType,
            kind: detectKindFromFilename(item.name, mimeType),
            data: bytes,
          });
          savedCount += 1;
          reporter.advance({
            items: 1,
            bytes: bytes.byteLength,
            currentItemName: item.name,
          });
        };

        for (const it of nativeItems) {
          await importDesktopItem(it, targetFolderId);
        }
      }

      if (drop.entries.length > 0) {
        const importWebNode = async (
          node: ExternalDropTreeNode,
          parentId: string
        ) => {
          if (node.isDirectory) {
            reporter.setCurrentItem(node.name);
            const created = await createFolder(node.name, parentId);
            savedCount += 1;
            reporter.advance({ items: 1, bytes: 0, currentItemName: node.name });
            for (const ch of node.children) {
              await importWebNode(ch, created.id);
            }
            return;
          }
          if (!node.file) return;
          reporter.setCurrentItem(node.name);
          const bytes = new Uint8Array(await node.file.arrayBuffer());
          const mimeType = node.file.type || 'application/octet-stream';
          await saveNewFile({
            name: node.name,
            parentId,
            mimeType,
            kind: detectKindFromFilename(node.name, mimeType),
            data: bytes,
          });
          savedCount += 1;
          reporter.advance({
            items: 1,
            bytes: bytes.byteLength,
            currentItemName: node.name,
          });
        };

        for (const node of drop.entries) {
          await importWebNode(node, targetFolderId);
        }
      }

      if (onRefresh) await onRefresh();
      const summary = `${savedCount} élément${savedCount > 1 ? 's' : ''} importé${
        savedCount > 1 ? 's' : ''
      } dans « ${destLabel} ».`;
      onNotify?.(summary);
      return summary;
    },
  }).taskId;
}

export function dropExternalToLanServer(params: {
  drop: ExtractedExternalDrop;
  connection: NetworkConnection;
  targetSubPath: string;
  onComplete?: (summary: string) => Promise<void> | void;
}): string {
  const { drop, connection, targetSubPath, onComplete } = params;
  return startBackgroundTransfer({
    title:
      drop.nativePaths.length + drop.entries.length === 1
        ? `Envoi de « ${drop.label} »`
        : `Envoi de ${drop.label}`,
    destinationLabel: connection.name,
    totalItems: Math.max(1, drop.nativePaths.length + drop.entries.length),
    run: async (reporter) => {
      let sent = 0;

      if (drop.nativePaths.length > 0 && isElectronDesktop()) {
        const items = await statDesktopPaths(drop.nativePaths);
        const res = await transferDesktopItemsToServer({
          items,
          connection,
          subPath: targetSubPath,
          moveMode: false,
          onProgress: ({
            transferredFiles,
            totalFiles,
            transferredBytes,
            totalBytes,
            currentName,
          }) => {
            reporter.setProgress({
              completedItems: transferredFiles,
              totalItems: totalFiles,
              transferredBytes,
              totalBytes,
              currentItemName: currentName,
            });
          },
        });
        sent += res.transferredFiles;
      }

      if (drop.entries.length > 0) {
        const totals = countTreeNodes(drop.entries);
        reporter.setTotals(Math.max(1, sent + totals.items), totals.bytes);

        const uploadWebNode = async (
          node: ExternalDropTreeNode,
          remoteSubPath: string
        ) => {
          if (node.isDirectory) {
            reporter.setCurrentItem(node.name);
            const nextRemote = await ensureLanFolderPath(
              connection,
              remoteSubPath,
              node.name
            );
            sent += 1;
            reporter.advance({ items: 1, bytes: 0, currentItemName: node.name });
            for (const ch of node.children) {
              await uploadWebNode(ch, nextRemote);
            }
            return;
          }
          if (!node.file) return;
          reporter.setCurrentItem(node.name);
          const bytes = new Uint8Array(await node.file.arrayBuffer());
          await uploadWifiLanFile(connection, remoteSubPath, node.name, bytes);
          sent += 1;
          reporter.advance({
            items: 1,
            bytes: bytes.byteLength,
            currentItemName: node.name,
          });
        };

        for (const node of drop.entries) {
          await uploadWebNode(node, targetSubPath);
        }
      }

      const summary = `${sent} élément${sent > 1 ? 's' : ''} ajouté${
        sent > 1 ? 's' : ''
      } vers ${connection.name}.`;
      await onComplete?.(summary);
      return summary;
    },
  }).taskId;
}

export function dropExternalToCloudFolder(params: {
  drop: ExtractedExternalDrop;
  account: CloudAccount;
  targetFolderIdOrPath: string;
  destinationLabel: string;
  onAccountRefreshed?: (updated: CloudAccount) => void;
  onComplete?: (summary: string) => Promise<void> | void;
}): string {
  const {
    drop,
    account,
    targetFolderIdOrPath,
    destinationLabel,
    onAccountRefreshed,
    onComplete,
  } = params;

  return startBackgroundTransfer({
    title:
      drop.nativePaths.length + drop.entries.length === 1
        ? `Envoi de « ${drop.label} »`
        : `Envoi de ${drop.label}`,
    destinationLabel,
    totalItems: Math.max(1, drop.nativePaths.length + drop.entries.length),
    run: async (reporter) => {
      let sent = 0;

      if (drop.nativePaths.length > 0 && isElectronDesktop()) {
        const items = await statDesktopPaths(drop.nativePaths);
        const res = await transferDesktopItemsToCloud({
          items,
          account,
          folderPathOrId: targetFolderIdOrPath,
          moveMode: false,
          onAccountRefreshed,
          onProgress: ({
            transferredFiles,
            totalFiles,
            transferredBytes,
            totalBytes,
            currentName,
          }) => {
            reporter.setProgress({
              completedItems: transferredFiles,
              totalItems: totalFiles,
              transferredBytes,
              totalBytes,
              currentItemName: currentName,
            });
          },
        });
        sent += res.transferredFiles;
      }

      if (drop.entries.length > 0) {
        const totals = countTreeNodes(drop.entries);
        reporter.setTotals(Math.max(1, sent + totals.items), totals.bytes);

        const ensureCloudSub = async (parentIdOrPath: string, name: string) => {
          await createCloudFolder(
            account,
            parentIdOrPath,
            name,
            onAccountRefreshed
          ).catch(() => {});
          if (account.provider === 'google-drive' || account.provider === 'onedrive') {
            const list = await listCloudFolder(
              account,
              parentIdOrPath,
              onAccountRefreshed
            ).catch(() => []);
            const found = list.find(
              (c) => c.isDirectory && c.name.toLowerCase() === name.toLowerCase()
            );
            if (found) return found.path;
          }
          const cleanParent = parentIdOrPath.replace(/^\/+|\/+$/g, '');
          return cleanParent ? `${cleanParent}/${name}` : name;
        };

        const uploadWebNode = async (
          node: ExternalDropTreeNode,
          folderIdOrPath: string
        ) => {
          if (node.isDirectory) {
            reporter.setCurrentItem(node.name);
            const nextFolder = await ensureCloudSub(folderIdOrPath, node.name);
            sent += 1;
            reporter.advance({ items: 1, bytes: 0, currentItemName: node.name });
            for (const ch of node.children) {
              await uploadWebNode(ch, nextFolder);
            }
            return;
          }
          if (!node.file) return;
          reporter.setCurrentItem(node.name);
          const bytes = new Uint8Array(await node.file.arrayBuffer());
          await uploadCloudFile(
            account,
            folderIdOrPath,
            node.name,
            bytes,
            node.file.type || 'application/octet-stream',
            onAccountRefreshed
          );
          sent += 1;
          reporter.advance({
            items: 1,
            bytes: bytes.byteLength,
            currentItemName: node.name,
          });
        };

        for (const node of drop.entries) {
          await uploadWebNode(node, targetFolderIdOrPath);
        }
      }

      const summary = `${sent} élément${sent > 1 ? 's' : ''} envoyé${
        sent > 1 ? 's' : ''
      } vers ${destinationLabel}.`;
      await onComplete?.(summary);
      return summary;
    },
  }).taskId;
}
