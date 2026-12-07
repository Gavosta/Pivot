import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckSquare,
  Cloud,
  Copy,
  Download,
  FileText,
  Folder,
  FolderInput,
  FolderPlus,
  RefreshCw,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import type {
  CloudAccount,
  CloudRemoteItem,
  DesktopFsItem,
  FileEntry,
  NetworkConnection,
} from '../types/files';
import {
  createCloudFolder,
  deleteCloudRemoteItem,
  downloadCloudFileBytes,
  getCloudProviderMeta,
  listCloudFolder,
  uploadCloudFile,
} from '../services/cloudStorageService';
import {
  isElectronDesktop,
  transferBetweenServers,
  transferDesktopItemsToCloud,
} from '../services/lanWifiService';
import {
  type MoveDestination,
  createFolder,
  detectKindFromFilename,
  formatBytes,
  getFileBlob,
  joinDesktopFsPath,
  permanentlyDeleteMultipleFiles,
  saveBytesToDestination,
} from '../services/fileStore';
import {
  createDesktopFolder,
  deleteMobilePath,
  listMobileDirectoryContents,
  readMobileFileBytes,
} from '../services/deviceSyncService';
import { PivotDeviceSync } from '../services/pivotDevicePlugin';
import { startBackgroundTransfer } from '../services/transferManager';
import { DeviceSourcePickerModal } from './DeviceSourcePickerModal';
import { MoveFilesModal } from './MoveFilesModal';

export interface CloudPreviewPayload {
  account: CloudAccount;
  folderId: string;
  item: CloudRemoteItem;
  fileName: string;
  bytes: Uint8Array;
  mimeType: string;
}

interface CloudBrowserModalProps {
  account: CloudAccount;
  allConnections?: NetworkConnection[];
  allCloudAccounts?: CloudAccount[];
  allMobileFiles?: FileEntry[];
  onClose: () => void;
  onAccountUpdated?: (updated: CloudAccount) => void;
  onRequestReconnect?: (account: CloudAccount) => void;
  onImportRemoteFile: (
    name: string,
    bytes: Uint8Array,
    mimeType: string
  ) => Promise<void>;
  onMobileFilesChanged?: () => Promise<void>;
  onRequestAllFilesAccess?: () => Promise<void>;
  onPreviewCloudFile?: (payload: CloudPreviewPayload) => Promise<void>;
}

export const CloudBrowserModal: React.FC<CloudBrowserModalProps> = ({
  account,
  allConnections = [],
  allCloudAccounts = [],
  allMobileFiles = [],
  onClose,
  onAccountUpdated,
  onRequestReconnect,
  onImportRemoteFile,
  onMobileFilesChanged,
  onRequestAllFilesAccess,
  onPreviewCloudFile,
}) => {
  const [liveAccount, setLiveAccount] = useState<CloudAccount>(account);
  const meta = getCloudProviderMeta(liveAccount.provider);
  const [breadcrumbs, setBreadcrumbs] = useState<Array<{ id: string; name: string }>>([]);
  const [items, setItems] = useState<CloudRemoteItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [busyMessage, setBusyMessage] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmDeleteItems, setConfirmDeleteItems] = useState<CloudRemoteItem[] | null>(null);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Unified Cloud -> Mobile / Pivot / Server / Cloud transfer modal state
  const [transferRequest, setTransferRequest] = useState<{
    items: CloudRemoteItem[];
    mode: 'copy' | 'move';
  } | null>(null);
  const [sourcePickerOpen, setSourcePickerOpen] = useState(false);

  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setLiveAccount(account);
  }, [account]);

  const handleAccountRefreshed = useCallback(
    (updated: CloudAccount) => {
      setLiveAccount(updated);
      onAccountUpdated?.(updated);
    },
    [onAccountUpdated]
  );

  const currentFolderId =
    breadcrumbs.length > 0 ? breadcrumbs[breadcrumbs.length - 1].id : '';

  const loadFolder = useCallback(
    async (folderId: string) => {
      setLoading(true);
      setError(null);
      try {
        const res = await listCloudFolder(liveAccount, folderId, handleAccountRefreshed);
        setItems(res);
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Impossible de lire ce service Cloud.'
        );
      } finally {
        setLoading(false);
      }
    },
    [liveAccount, handleAccountRefreshed]
  );

  useEffect(() => {
    setSelectionMode(false);
    setSelectedIds(new Set());
    loadFolder(currentFolderId);
  }, [currentFolderId, loadFolder]);

  const selectedCloudItems = useMemo(
    () => items.filter((it) => selectedIds.has(it.id)),
    [items, selectedIds]
  );

  const toggleSelectCloudItem = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleOpenItem = async (item: CloudRemoteItem) => {
    if (selectionMode) {
      toggleSelectCloudItem(item.id);
      return;
    }
    if (item.isDirectory) {
      setBreadcrumbs((prev) => [...prev, { id: item.path, name: item.name }]);
      return;
    }

    setBusyId(item.id);
    setError(null);
    try {
      const { bytes, mimeType, fileName } = await downloadCloudFileBytes(
        liveAccount,
        item,
        handleAccountRefreshed
      );
      if (onPreviewCloudFile) {
        await onPreviewCloudFile({
          account: liveAccount,
          folderId: currentFolderId,
          item,
          fileName,
          bytes,
          mimeType,
        });
        return;
      }
      await onImportRemoteFile(fileName, bytes, mimeType);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ouverture Cloud échouée.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDownloadToDevice = async (item: CloudRemoteItem) => {
    if (item.isDirectory) return;
    setBusyId(item.id);
    setError(null);
    try {
      const { bytes, mimeType, fileName } = await downloadCloudFileBytes(
        liveAccount,
        item,
        handleAccountRefreshed
      );
      await onImportRemoteFile(fileName, bytes, mimeType);
      setStatusNote(`« ${fileName} » enregistré dans Téléchargements.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Téléchargement Cloud échoué.');
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmUnifiedTransfer = async (
    destination: MoveDestination
  ): Promise<string | void> => {
    if (!transferRequest || transferRequest.items.length === 0) return;
    const targetItems = [...transferRequest.items];
    const requestedMode = transferRequest.mode;
    const accountSnapshot = liveAccount;
    const folderSnapshot = currentFolderId;
    setError(null);
    setStatusNote(null);

    const shouldDeleteSource =
      (destination.mode ?? requestedMode) === 'move' ||
      Boolean(
        !destination.mode &&
          (destination.kind === 'lan-server' || destination.kind === 'cloud-account') &&
          destination.deleteSource
      );

    const destLabel =
      destination.kind === 'lan-server'
        ? destination.connection.name
        : destination.kind === 'cloud-account'
        ? destination.account.name
        : destination.kind === 'android-path'
        ? destination.folderName
        : destination.kind === 'desktop-path'
        ? destination.driveLabel
        : 'dossier Pivot';

    const titleText =
      targetItems.length === 1
        ? `${shouldDeleteSource ? 'Déplacement' : 'Copie'} de « ${targetItems[0].name} »`
        : `${shouldDeleteSource ? 'Déplacement' : 'Copie'} de ${targetItems.length} éléments`;

    if (destination.kind === 'lan-server' || destination.kind === 'cloud-account') {
      const { taskId } = startBackgroundTransfer({
        title: titleText,
        destinationLabel: destLabel,
        totalItems: Math.max(1, targetItems.length),
        run: async (reporter) => {
          const result = await transferBetweenServers({
            source: {
              kind: 'cloud',
              account: accountSnapshot,
              items: targetItems,
              onAccountRefreshed: handleAccountRefreshed,
            },
            destination:
              destination.kind === 'lan-server'
                ? {
                    kind: 'lan',
                    connection: destination.connection,
                    subPath: destination.subPath,
                  }
                : {
                    kind: 'cloud',
                    account: destination.account,
                    folderPathOrId: destination.folderPathOrId,
                    onAccountRefreshed: handleAccountRefreshed,
                  },
            deleteSource: shouldDeleteSource,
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
          setSelectionMode(false);
          setSelectedIds(new Set());
          if (shouldDeleteSource) {
            void loadFolder(folderSnapshot);
          }
          const summary = `${result.transferredFiles} élément${
            result.transferredFiles > 1 ? 's' : ''
          } ${shouldDeleteSource ? 'déplacé' : 'transféré'}${
            result.transferredFiles > 1 ? 's' : ''
          } vers « ${destLabel} ».`;
          setStatusNote(summary);
          return summary;
        },
      });
      return taskId;
    }

    const { taskId } = startBackgroundTransfer({
      title: titleText,
      destinationLabel: destLabel,
      totalItems: Math.max(1, targetItems.length),
      run: async (reporter) => {
        const countCloudTree = async (
          item: CloudRemoteItem
        ): Promise<{ items: number; bytes: number }> => {
          if (!item.isDirectory) {
            return { items: 1, bytes: item.size || 0 };
          }
          const children = await listCloudFolder(
            accountSnapshot,
            item.path,
            handleAccountRefreshed
          ).catch(() => [] as CloudRemoteItem[]);
          let itemsSum = 1;
          let bytesSum = 0;
          for (const child of children) {
            const sub = await countCloudTree(child);
            itemsSum += sub.items;
            bytesSum += sub.bytes;
          }
          return { items: itemsSum, bytes: bytesSum };
        };

        try {
          let totalCount = 0;
          let totalByteSize = 0;
          for (const item of targetItems) {
            const sub = await countCloudTree(item);
            totalCount += sub.items;
            totalByteSize += sub.bytes;
          }
          reporter.setTotals(Math.max(1, totalCount), totalByteSize);
        } catch {
          // Keep baseline
        }

        let savedCount = 0;

        const saveCloudFileToDest = async (
          remoteFile: CloudRemoteItem,
          dest: MoveDestination
        ) => {
          reporter.setCurrentItem(remoteFile.name);
          const { bytes, mimeType, fileName } = await downloadCloudFileBytes(
            accountSnapshot,
            remoteFile,
            handleAccountRefreshed
          );
          await saveBytesToDestination({
            name: fileName,
            bytes,
            mimeType,
            destination: dest,
          });
          savedCount += 1;
          reporter.advance({
            items: 1,
            bytes: bytes.byteLength,
            currentItemName: fileName,
          });
        };

        const saveCloudFolderRecursive = async (
          folderItem: CloudRemoteItem,
          dest: MoveDestination
        ) => {
          reporter.setCurrentItem(folderItem.name);
          let nextDest: MoveDestination = dest;
          if (dest.kind === 'pivot-folder') {
            const createdFolder = await createFolder(folderItem.name, dest.folderId);
            nextDest = {
              kind: 'pivot-folder',
              folderId: createdFolder.id,
              mode: dest.mode,
            };
          } else if (dest.kind === 'desktop-path') {
            const nextDir = joinDesktopFsPath(dest.dirPath, folderItem.name);
            await createDesktopFolder(nextDir).catch(() => {});
            nextDest = {
              ...dest,
              dirPath: nextDir,
              driveLabel: folderItem.name,
            };
          } else if (dest.kind === 'android-path') {
            const cleanBase = dest.dirPath.replace(/\/+$/, '');
            let resolvedDir = `${cleanBase}/${folderItem.name}`;
            if (Capacitor.isNativePlatform()) {
              const created = await PivotDeviceSync.createDeviceDirectory({
                parentPath: cleanBase,
                name: folderItem.name,
              }).catch(() => ({ path: resolvedDir }));
              if (created.path) resolvedDir = created.path;
            }
            nextDest = {
              ...dest,
              dirPath: resolvedDir,
              folderName: folderItem.name,
            };
          }

          const children = await listCloudFolder(
            accountSnapshot,
            folderItem.path,
            handleAccountRefreshed
          );
          for (const child of children) {
            if (child.isDirectory) {
              await saveCloudFolderRecursive(child, nextDest);
            } else {
              await saveCloudFileToDest(child, nextDest);
            }
          }
          reporter.advance({
            items: 1,
            bytes: 0,
            currentItemName: folderItem.name,
          });
        };

        for (const item of targetItems) {
          if (item.isDirectory) {
            await saveCloudFolderRecursive(item, destination);
          } else {
            await saveCloudFileToDest(item, destination);
          }
          if (shouldDeleteSource) {
            await deleteCloudRemoteItem(
              accountSnapshot,
              item,
              handleAccountRefreshed
            );
          }
        }

        setSelectionMode(false);
        setSelectedIds(new Set());
        if (shouldDeleteSource) {
          void loadFolder(folderSnapshot);
        }
        if (onMobileFilesChanged) {
          await onMobileFilesChanged();
        }
        const summary = `${savedCount} fichier${savedCount > 1 ? 's' : ''} ${
          shouldDeleteSource ? 'déplacé' : 'enregistré'
        }${savedCount > 1 ? 's' : ''} vers « ${destLabel} ».`;
        setStatusNote(summary);
        return summary;
      },
    });
    return taskId;
  };

  const handleUploadFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files;
    if (!selected || selected.length === 0) return;
    setUploading(true);
    setError(null);
    try {
      for (const file of Array.from(selected)) {
        const buf = new Uint8Array(await file.arrayBuffer());
        await uploadCloudFile(
          liveAccount,
          currentFolderId,
          file.name,
          buf,
          file.type || 'application/octet-stream',
          handleAccountRefreshed
        );
      }
      await loadFolder(currentFolderId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Envoi vers le Cloud échoué.');
    } finally {
      e.target.value = '';
      setUploading(false);
    }
  };

  const handleUploadDesktopItemsToCloud = async (
    chosen: DesktopFsItem[],
    moveMode: boolean
  ) => {
    if (chosen.length === 0) return;
    const accountSnapshot = liveAccount;
    const folderSnapshot = currentFolderId;
    setSourcePickerOpen(false);
    setError(null);
    setStatusNote(null);

    startBackgroundTransfer({
      title:
        chosen.length === 1
          ? `${moveMode ? 'Déplacement' : 'Envoi'} de « ${chosen[0].name} »`
          : `${moveMode ? 'Déplacement' : 'Envoi'} de ${chosen.length} éléments PC`,
      destinationLabel: meta.shortLabel,
      totalItems: Math.max(1, chosen.length),
      run: async (reporter) => {
        const res = await transferDesktopItemsToCloud({
          items: chosen,
          account: accountSnapshot,
          folderPathOrId: folderSnapshot,
          moveMode,
          onAccountRefreshed: handleAccountRefreshed,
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
        if (moveMode && onMobileFilesChanged) {
          await onMobileFilesChanged();
        }
        const summary = `${res.transferredFiles} élément${
          res.transferredFiles > 1 ? 's' : ''
        } ${moveMode ? 'déplacé' : 'envoyé'}${
          res.transferredFiles > 1 ? 's' : ''
        } vers ${meta.shortLabel}.`;
        setStatusNote(summary);
        void loadFolder(folderSnapshot);
        return summary;
      },
    });
  };

  const handleUploadPivotEntriesToCloud = async (
    chosen: FileEntry[],
    moveMode: boolean
  ) => {
    if (chosen.length === 0) return;
    const accountSnapshot = liveAccount;
    const folderSnapshot = currentFolderId;
    const filesSnapshot = [...allMobileFiles];
    setSourcePickerOpen(false);
    setError(null);
    setStatusNote(null);

    startBackgroundTransfer({
      title:
        chosen.length === 1
          ? `${moveMode ? 'Déplacement' : 'Envoi'} de « ${chosen[0].name} »`
          : `${moveMode ? 'Déplacement' : 'Envoi'} de ${chosen.length} éléments`,
      destinationLabel: meta.shortLabel,
      totalItems: Math.max(1, chosen.length),
      run: async (reporter) => {
        const countEntryTree = async (
          entry: FileEntry
        ): Promise<{ items: number; bytes: number }> => {
          if (entry.kind !== 'folder') {
            return { items: 1, bytes: entry.size || 0 };
          }
          let itemsSum = 1;
          let bytesSum = 0;
          if (entry.id.startsWith('mobile-dir::')) {
            const rawKey = entry.id.slice('mobile-dir::'.length);
            const isSaf = Boolean(
              (entry.deviceUri && entry.deviceUri.startsWith('content://')) ||
                entry.safTreeUri
            );
            const listing = await listMobileDirectoryContents({
              dirPath: isSaf ? undefined : entry.devicePath || rawKey,
              safTreeUri: entry.safTreeUri,
              documentId: entry.documentId || (isSaf ? rawKey : undefined),
            }).catch(() => ({ directories: [], files: [] }));
            for (const subDir of listing.directories || []) {
              const sub = await countEntryTree({
                id: `mobile-dir::${subDir.path || subDir.documentId}`,
                name: subDir.name,
                parentId: null,
                kind: 'folder',
                size: 0,
                mimeType: 'inode/directory',
                createdAt: Date.now(),
                modifiedAt: Date.now(),
                trashed: false,
                devicePath: subDir.path,
                deviceUri: subDir.uri,
                safTreeUri: subDir.safTreeUri || entry.safTreeUri,
                documentId: subDir.documentId,
              });
              itemsSum += sub.items;
              bytesSum += sub.bytes;
            }
            for (const f of listing.files || []) {
              itemsSum += 1;
              bytesSum += f.size || 0;
            }
          } else {
            const children = filesSnapshot.filter(
              (f) => !f.trashed && f.parentId === entry.id
            );
            for (const child of children) {
              const sub = await countEntryTree(child);
              itemsSum += sub.items;
              bytesSum += sub.bytes;
            }
          }
          return { items: itemsSum, bytes: bytesSum };
        };

        try {
          let totalCount = 0;
          let totalBytes = 0;
          for (const c of chosen) {
            const sub = await countEntryTree(c);
            totalCount += sub.items;
            totalBytes += sub.bytes;
          }
          reporter.setTotals(Math.max(1, totalCount), totalBytes);
        } catch {
          // Keep baseline
        }

        let sent = 0;
        const pivotSentIds: string[] = [];

        const ensureCloudSub = async (parentIdOrPath: string, name: string) => {
          await createCloudFolder(
            accountSnapshot,
            parentIdOrPath,
            name,
            handleAccountRefreshed
          ).catch(() => {});
          if (
            accountSnapshot.provider === 'google-drive' ||
            accountSnapshot.provider === 'onedrive'
          ) {
            const list = await listCloudFolder(
              accountSnapshot,
              parentIdOrPath,
              handleAccountRefreshed
            ).catch(() => []);
            const found = list.find(
              (c) => c.isDirectory && c.name.toLowerCase() === name.toLowerCase()
            );
            if (found) return found.path;
          }
          const cleanParent = parentIdOrPath.replace(/^\/+|\/+$/g, '');
          return cleanParent ? `${cleanParent}/${name}` : name;
        };

        const sendEntryRecursive = async (
          entry: FileEntry,
          targetIdOrPath: string
        ) => {
          if (entry.kind === 'folder') {
            reporter.setCurrentItem(entry.name);
            const nextTarget = await ensureCloudSub(targetIdOrPath, entry.name);
            if (entry.id.startsWith('mobile-dir::')) {
              const rawKey = entry.id.slice('mobile-dir::'.length);
              const isSaf = Boolean(
                (entry.deviceUri && entry.deviceUri.startsWith('content://')) ||
                  entry.safTreeUri
              );
              const listing = await listMobileDirectoryContents({
                dirPath: isSaf ? undefined : entry.devicePath || rawKey,
                safTreeUri: entry.safTreeUri,
                documentId: entry.documentId || (isSaf ? rawKey : undefined),
              });
              for (const subDir of listing.directories || []) {
                await sendEntryRecursive(
                  {
                    id: `mobile-dir::${subDir.path || subDir.documentId}`,
                    name: subDir.name,
                    parentId: null,
                    kind: 'folder',
                    size: 0,
                    mimeType: 'inode/directory',
                    createdAt: Date.now(),
                    modifiedAt: Date.now(),
                    trashed: false,
                    devicePath: subDir.path,
                    deviceUri: subDir.uri,
                    safTreeUri: subDir.safTreeUri || entry.safTreeUri,
                    documentId: subDir.documentId,
                  },
                  nextTarget
                );
              }
              for (const f of listing.files || []) {
                await sendEntryRecursive(
                  {
                    id: `mobile-fs::${f.path || f.uri}`,
                    name: f.name,
                    parentId: null,
                    kind: detectKindFromFilename(f.name, f.mimeType),
                    size: f.size,
                    mimeType: f.mimeType,
                    createdAt: f.modifiedAt,
                    modifiedAt: f.modifiedAt,
                    trashed: false,
                    devicePath: f.path,
                    deviceUri: f.uri,
                  },
                  nextTarget
                );
              }
              if (moveMode && (entry.devicePath || entry.deviceUri)) {
                await deleteMobilePath({
                  path: entry.devicePath,
                  uri: entry.deviceUri,
                }).catch(() => {});
              }
            } else {
              const children = filesSnapshot.filter(
                (f) => !f.trashed && f.parentId === entry.id
              );
              for (const child of children) {
                await sendEntryRecursive(child, nextTarget);
              }
              pivotSentIds.push(entry.id);
            }
            sent += 1;
            reporter.advance({ items: 1, bytes: 0, currentItemName: entry.name });
            return;
          }

          reporter.setCurrentItem(entry.name);
          let bytes: Uint8Array | null = null;
          if (
            (entry.id.startsWith('mobile-fs::') ||
              entry.source === 'android-device') &&
            (entry.devicePath || entry.deviceUri)
          ) {
            bytes = await readMobileFileBytes({
              path: entry.devicePath,
              uri: entry.deviceUri,
            });
          } else {
            bytes = await getFileBlob(entry.id);
          }
          if (!bytes) {
            throw new Error(`Contenu introuvable pour ${entry.name}`);
          }
          await uploadCloudFile(
            accountSnapshot,
            targetIdOrPath,
            entry.name,
            bytes,
            entry.mimeType || 'application/octet-stream',
            handleAccountRefreshed
          );
          if (moveMode) {
            if (entry.id.startsWith('mobile-fs::')) {
              await deleteMobilePath({
                path: entry.devicePath,
                uri: entry.deviceUri,
              }).catch(() => {});
            } else {
              pivotSentIds.push(entry.id);
            }
          }
          sent += 1;
          reporter.advance({
            items: 1,
            bytes: bytes.byteLength,
            currentItemName: entry.name,
          });
        };

        for (const entry of chosen) {
          await sendEntryRecursive(entry, folderSnapshot);
        }
        if (moveMode && pivotSentIds.length > 0) {
          await permanentlyDeleteMultipleFiles(pivotSentIds, { syncToDevice: true });
          if (onMobileFilesChanged) {
            await onMobileFilesChanged();
          }
        } else if (moveMode && onMobileFilesChanged) {
          await onMobileFilesChanged();
        }
        const summary = `${sent} élément${sent > 1 ? 's' : ''} ${
          moveMode ? 'déplacé' : 'envoyé'
        }${sent > 1 ? 's' : ''} vers ${meta.shortLabel}.`;
        setStatusNote(summary);
        void loadFolder(folderSnapshot);
        return summary;
      },
    });
  };

  const handleCreateFolderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newFolderName.trim();
    if (!clean) return;
    setError(null);
    setNewFolderOpen(false);
    setNewFolderName('');
    setLoading(true);
    try {
      await createCloudFolder(liveAccount, currentFolderId, clean, handleAccountRefreshed);
      await loadFolder(currentFolderId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Création de dossier échouée.');
      setLoading(false);
    }
  };

  const confirmAndDelete = async () => {
    if (!confirmDeleteItems || confirmDeleteItems.length === 0) return;
    const targets = [...confirmDeleteItems];
    setConfirmDeleteItems(null);
    setBusyId(targets[0].id);
    setError(null);
    try {
      for (const item of targets) {
        await deleteCloudRemoteItem(liveAccount, item, handleAccountRefreshed);
      }
      setSelectionMode(false);
      setSelectedIds(new Set());
      await loadFolder(currentFolderId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Suppression impossible.');
    } finally {
      setBusyId(null);
    }
  };

  const looksExpired = Boolean(error && /401|expir|reconnect/i.test(error));

  return (
    <div className="fixed inset-0 z-40 bg-slate-950/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <input
        ref={uploadInputRef}
        type="file"
        multiple
        onChange={handleUploadFiles}
        className="hidden"
      />
      <div className="w-full sm:max-w-xl bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className="w-9 h-9 rounded-xl text-white flex items-center justify-center shrink-0"
              style={{ backgroundColor: meta.color }}
            >
              <Cloud className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-slate-900 truncate">
                {liveAccount.name}
              </h2>
              <p className="text-xs text-slate-500 truncate">
                {meta.label}
                {liveAccount.email
                  ? ` · ${liveAccount.email}`
                  : liveAccount.username
                  ? ` · ${liveAccount.username}`
                  : ''}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => {
                setNewFolderName('');
                setNewFolderOpen(true);
              }}
              aria-label="Nouveau dossier"
              className="min-w-[36px] h-9 px-2.5 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-medium flex items-center gap-1"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Dossier</span>
            </button>
            <button
              type="button"
              disabled={uploading}
              onClick={() => setSourcePickerOpen(true)}
              className="h-9 px-3 rounded-xl bg-sky-600 text-white hover:bg-sky-700 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-60"
            >
              <Upload className="w-3.5 h-3.5" />
              {uploading ? 'Envoi...' : isElectronDesktop() ? 'Dossiers PC' : 'Dossiers'}
            </button>
            <button
              type="button"
              disabled={uploading}
              onClick={() => uploadInputRef.current?.click()}
              className="h-9 px-2.5 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-medium flex items-center gap-1.5 disabled:opacity-60"
            >
              <Upload className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Fichiers</span>
            </button>
            <button
              type="button"
              onClick={() => loadFolder(currentFolderId)}
              aria-label="Actualiser"
              className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fermer"
              className="min-w-[38px] min-h-[38px] -mr-2 flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="p-4 overflow-y-auto flex-1 space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2 min-w-0">
              {breadcrumbs.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => setBreadcrumbs((prev) => prev.slice(0, -1))}
                    className="h-8 px-3 rounded-lg bg-slate-100 text-slate-700 text-xs font-medium flex items-center gap-1.5 hover:bg-slate-200 shrink-0"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Retour
                  </button>
                  <div className="text-xs text-slate-500 truncate">
                    Racine / {breadcrumbs.map((b) => b.name).join(' / ')}
                  </div>
                </>
              )}
            </div>
            {items.length > 0 && (
              <div className="flex items-center gap-1.5 ml-auto">
                <button
                  type="button"
                  onClick={() => {
                    if (selectionMode) {
                      setSelectionMode(false);
                      setSelectedIds(new Set());
                    } else {
                      setSelectionMode(true);
                    }
                  }}
                  className={`h-8 px-2.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 ${
                    selectionMode
                      ? 'bg-sky-600 border-sky-600 text-white'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <CheckSquare className="w-3.5 h-3.5" />
                  {selectionMode ? 'Terminer' : 'Sélectionner'}
                </button>
                {selectionMode && (
                  <button
                    type="button"
                    onClick={() => {
                      if (selectedIds.size >= items.length) {
                        setSelectedIds(new Set());
                      } else {
                        setSelectedIds(new Set(items.map((i) => i.id)));
                      }
                    }}
                    className="h-8 px-2.5 rounded-lg bg-slate-100 text-slate-800 hover:bg-slate-200 text-xs font-medium"
                  >
                    {selectedIds.size >= items.length ? 'Tout désél.' : 'Tout sél.'}
                  </button>
                )}
              </div>
            )}
          </div>

          {busyMessage && (
            <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 text-xs text-sky-900 font-medium flex items-center gap-2">
              <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
              {busyMessage}
            </div>
          )}

          {statusNote && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 font-medium">
              {statusNote}
            </div>
          )}

          {error && (
            <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 space-y-2">
              <p>{error}</p>
              {looksExpired && onRequestReconnect && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onRequestReconnect(liveAccount);
                  }}
                  className="h-8 px-3 rounded-lg bg-rose-600 text-white font-semibold hover:bg-rose-700"
                >
                  Reconnecter ce compte
                </button>
              )}
            </div>
          )}

          {loading ? (
            <div className="py-12 text-center text-sm text-slate-500">
              Chargement des fichiers {meta.shortLabel}...
            </div>
          ) : items.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500">
              Ce dossier Cloud est vide. Utilisez « Envoyer » pour y transférer un fichier.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 border border-slate-100 rounded-xl overflow-hidden">
              {items.map((item) => {
                const isSelected = selectedIds.has(item.id);
                return (
                  <div
                    key={item.id}
                    className={`flex items-center justify-between gap-2 px-3.5 py-2.5 transition-colors ${
                      isSelected ? 'bg-sky-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    {selectionMode && (
                      <button
                        type="button"
                        onClick={() => toggleSelectCloudItem(item.id)}
                        aria-label={isSelected ? 'Désélectionner' : 'Sélectionner'}
                        className="min-w-[30px] min-h-[30px] flex items-center justify-center rounded-lg text-sky-600 shrink-0"
                      >
                        {isSelected ? (
                          <CheckSquare className="w-4 h-4" />
                        ) : (
                          <Square className="w-4 h-4 text-slate-300" />
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busyId === item.id}
                      onClick={() => handleOpenItem(item)}
                      className="flex-1 flex items-center gap-3 min-w-0 text-left"
                    >
                      {item.isDirectory ? (
                        <Folder className="w-5 h-5 text-amber-500 shrink-0" />
                      ) : (
                        <FileText className="w-5 h-5 text-sky-600 shrink-0" />
                      )}
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900 truncate">
                          {item.name}
                        </p>
                        <p className="text-xs text-slate-500 tabular-nums truncate">
                          {item.isDirectory
                            ? 'Dossier'
                            : item.size !== undefined
                            ? formatBytes(item.size)
                            : 'Fichier'}
                          {item.modifiedTime
                            ? ` · ${new Date(item.modifiedTime).toLocaleDateString('fr-FR')}`
                            : ''}
                        </p>
                      </div>
                    </button>
                    {!selectionMode && (
                      <div className="flex items-center gap-1 shrink-0">
                        {!item.isDirectory && (
                          <>
                            <button
                              type="button"
                              disabled={busyId === item.id}
                              onClick={() => handleOpenItem(item)}
                              className="h-8 px-2.5 rounded-lg bg-sky-50 text-sky-700 hover:bg-sky-100 text-xs font-semibold flex items-center gap-1"
                            >
                              {busyId === item.id ? '...' : 'Ouvrir'}
                            </button>
                            <button
                              type="button"
                              disabled={busyId === item.id}
                              onClick={() => void handleDownloadToDevice(item)}
                              title="Télécharger vers Pivot"
                              aria-label="Télécharger vers Pivot"
                              className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg text-slate-500 hover:text-sky-700 hover:bg-sky-50"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          disabled={busyId === item.id}
                          onClick={() => setTransferRequest({ items: [item], mode: 'copy' })}
                          title="Copier (garder l’original)"
                          aria-label="Copier"
                          className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg text-slate-500 hover:text-indigo-700 hover:bg-indigo-50"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={busyId === item.id}
                          onClick={() => setTransferRequest({ items: [item], mode: 'move' })}
                          title="Déplacer (supprimer l’original après transfert)"
                          aria-label="Déplacer"
                          className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg text-slate-500 hover:text-sky-700 hover:bg-sky-50"
                        >
                          <FolderInput className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={busyId === item.id}
                          onClick={() => setConfirmDeleteItems([item])}
                          aria-label="Supprimer du Cloud"
                          className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {selectedCloudItems.length > 0 && (
            <div className="sticky bottom-0 z-10 bg-slate-900 text-white rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-2 shadow-xl">
              <span className="text-xs sm:text-sm font-semibold tabular-nums">
                {selectedCloudItems.length} sélectionné{selectedCloudItems.length > 1 ? 's' : ''}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setSelectionMode(false);
                    setSelectedIds(new Set());
                  }}
                  className="h-8 px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-medium"
                >
                  Annuler
                </button>
                <button
                  type="button"
                  onClick={() => setTransferRequest({ items: selectedCloudItems, mode: 'copy' })}
                  className="h-8 px-3 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Copier
                </button>
                <button
                  type="button"
                  onClick={() => setTransferRequest({ items: selectedCloudItems, mode: 'move' })}
                  className="h-8 px-3 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <FolderInput className="w-3.5 h-3.5" />
                  Déplacer
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteItems(selectedCloudItems)}
                  className="h-8 px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Supprimer
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {sourcePickerOpen && (
        <DeviceSourcePickerModal
          targetLabel={liveAccount.name}
          allMobileFiles={allMobileFiles}
          onClose={() => setSourcePickerOpen(false)}
          onConfirmDesktopItems={handleUploadDesktopItemsToCloud}
          onConfirmMobileEntries={handleUploadPivotEntriesToCloud}
          onOpenSystemFilePicker={() => uploadInputRef.current?.click()}
        />
      )}

      {/* Unified Cloud -> Mobile / Pivot / Server / Cloud Transfer Picker */}
      {transferRequest && transferRequest.items.length > 0 && (
        <MoveFilesModal
          itemsToMove={transferRequest.items.map((it) => {
            const ts =
              typeof it.modifiedTime === 'number'
                ? it.modifiedTime
                : it.modifiedTime
                ? Date.parse(String(it.modifiedTime)) || Date.now()
                : Date.now();
            return {
              id: `cloud-transfer::${it.id}`,
              name: it.name,
              parentId: null,
              kind: it.isDirectory
                ? 'folder'
                : detectKindFromFilename(it.name, it.mimeType),
              size: it.size || 0,
              mimeType: it.mimeType || 'application/octet-stream',
              createdAt: ts,
              modifiedAt: ts,
              trashed: false,
            };
          })}
          allFiles={allMobileFiles}
          networks={allConnections}
          cloudAccounts={allCloudAccounts}
          excludeServerId={liveAccount.id}
          allowDeleteSourceToggle={true}
          defaultMode={transferRequest.mode}
          defaultDeleteSource={transferRequest.mode === 'move'}
          defaultTab={
            Capacitor.isNativePlatform()
              ? 'mobile'
              : isElectronDesktop()
              ? 'desktop'
              : 'servers'
          }
          onCloudAccountUpdated={handleAccountRefreshed}
          onClose={() => setTransferRequest(null)}
          onConfirmMove={handleConfirmUnifiedTransfer}
          onRequestAllFilesAccess={onRequestAllFilesAccess}
          onFolderCreated={onMobileFilesChanged}
          confirmVerb={transferRequest.mode === 'move' ? 'Déplacer' : 'Copier'}
          customSubtitle="Copier conserve les fichiers sur le Cloud · Déplacer les supprime après transfert"
        />
      )}

      {confirmDeleteItems && confirmDeleteItems.length > 0 && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white rounded-2xl shadow-2xl p-5 space-y-4">
            <h3 className="text-base font-semibold text-slate-900">
              Confirmer la suppression
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              {confirmDeleteItems.length === 1
                ? `Voulez-vous vraiment supprimer « ${confirmDeleteItems[0].name} » de ${meta.shortLabel} ?`
                : `Voulez-vous vraiment supprimer ${confirmDeleteItems.length} éléments sélectionnés de ${meta.shortLabel} ?`}
            </p>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmDeleteItems(null)}
                className="flex-1 h-10 rounded-xl border border-slate-200 text-slate-700 text-xs font-semibold hover:bg-slate-50"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={confirmAndDelete}
                className="flex-1 h-10 rounded-xl bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700"
              >
                Supprimer du Cloud
              </button>
            </div>
          </div>
        </div>
      )}

      {newFolderOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateFolderSubmit}
            className="w-full max-w-sm bg-white rounded-2xl shadow-2xl p-5 space-y-4"
          >
            <h3 className="text-base font-semibold text-slate-900">
              Nouveau dossier sur {meta.shortLabel}
            </h3>
            <input
              type="text"
              autoFocus
              required
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="Nom du dossier"
              className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setNewFolderOpen(false)}
                className="flex-1 h-10 rounded-xl border border-slate-200 text-slate-700 text-xs font-semibold hover:bg-slate-50"
              >
                Annuler
              </button>
              <button
                type="submit"
                className="flex-1 h-10 rounded-xl bg-sky-600 text-white text-xs font-semibold hover:bg-sky-700"
              >
                Créer
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
