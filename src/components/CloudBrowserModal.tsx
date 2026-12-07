import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRightLeft,
  Cloud,
  Download,
  FileText,
  Folder,
  FolderPlus,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import type {
  CloudAccount,
  CloudRemoteItem,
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
import { transferBetweenServers } from '../services/lanWifiService';
import {
  type MoveDestination,
  detectKindFromFilename,
  formatBytes,
  saveBytesToDestination,
} from '../services/fileStore';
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
  const [confirmDeleteItem, setConfirmDeleteItem] = useState<CloudRemoteItem | null>(null);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');

  // Unified Cloud -> Mobile / Pivot / Server / Cloud transfer modal state
  const [transferSourceItem, setTransferSourceItem] = useState<CloudRemoteItem | null>(null);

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
    loadFolder(currentFolderId);
  }, [currentFolderId, loadFolder]);

  const handleOpenItem = async (item: CloudRemoteItem) => {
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

  const handleConfirmUnifiedTransfer = async (destination: MoveDestination) => {
    if (!transferSourceItem) return;
    const item = transferSourceItem;
    setTransferSourceItem(null);
    setError(null);
    setStatusNote(null);

    if (destination.kind === 'lan-server' || destination.kind === 'cloud-account') {
      const del = Boolean(destination.deleteSource);
      const targetName =
        destination.kind === 'lan-server'
          ? destination.connection.name
          : destination.account.name;
      setBusyMessage(`Transfert de « ${item.name} » vers « ${targetName} »...`);
      try {
        const result = await transferBetweenServers({
          source: {
            kind: 'cloud',
            account: liveAccount,
            items: [item],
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
          deleteSource: del,
          onProgress: ({ transferredFiles, currentName }) => {
            setBusyMessage(`Transfert (${transferredFiles} fichier(s)) · ${currentName}`);
          },
        });
        if (del) {
          await loadFolder(currentFolderId);
        }
        setStatusNote(
          `${result.transferredFiles} fichier${
            result.transferredFiles > 1 ? 's' : ''
          } ${del ? 'déplacé' : 'transféré'}${
            result.transferredFiles > 1 ? 's' : ''
          } vers « ${targetName} ».`
        );
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Transfert serveur à serveur échoué.'
        );
      } finally {
        setBusyMessage(null);
      }
      return;
    }

    // Destination is Mobile or Pivot folder
    setBusyMessage(`Enregistrement de « ${item.name} »...`);
    try {
      let savedCount = 0;

      const saveCloudFileToDest = async (
        remoteFile: CloudRemoteItem,
        dest: MoveDestination,
        relSubDir = ''
      ) => {
        const { bytes, mimeType, fileName } = await downloadCloudFileBytes(
          liveAccount,
          remoteFile,
          handleAccountRefreshed
        );
        const finalDest: MoveDestination =
          dest.kind === 'android-path' && relSubDir
            ? {
                ...dest,
                dirPath: `${dest.dirPath.replace(/\/+$/, '')}/${relSubDir}`,
                folderName: relSubDir.split('/').pop() || dest.folderName,
              }
            : dest;
        await saveBytesToDestination({
          name: fileName,
          bytes,
          mimeType,
          destination: finalDest,
        });
        savedCount += 1;
      };

      const saveCloudFolderRecursive = async (
        folderItem: CloudRemoteItem,
        dest: MoveDestination,
        relParent = ''
      ) => {
        const nextRel = relParent ? `${relParent}/${folderItem.name}` : folderItem.name;
        const children = await listCloudFolder(
          liveAccount,
          folderItem.path,
          handleAccountRefreshed
        );
        for (const child of children) {
          if (child.isDirectory) {
            await saveCloudFolderRecursive(child, dest, nextRel);
          } else {
            await saveCloudFileToDest(child, dest, nextRel);
          }
        }
      };

      if (item.isDirectory) {
        await saveCloudFolderRecursive(item, destination);
      } else {
        await saveCloudFileToDest(item, destination);
      }

      if (onMobileFilesChanged) {
        await onMobileFilesChanged();
      }
      const destName =
        destination.kind === 'android-path'
          ? destination.folderName
          : 'dossier Pivot';
      setStatusNote(
        `${savedCount} fichier${savedCount > 1 ? 's' : ''} enregistré${
          savedCount > 1 ? 's' : ''
        } vers « ${destName} ».`
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Impossible d’enregistrer depuis le Cloud.'
      );
    } finally {
      setBusyMessage(null);
    }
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
    if (!confirmDeleteItem) return;
    const item = confirmDeleteItem;
    setConfirmDeleteItem(null);
    setBusyId(item.id);
    setError(null);
    try {
      await deleteCloudRemoteItem(liveAccount, item, handleAccountRefreshed);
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
              onClick={() => uploadInputRef.current?.click()}
              className="h-9 px-3 rounded-xl bg-sky-600 text-white hover:bg-sky-700 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-60"
            >
              <Upload className="w-3.5 h-3.5" />
              {uploading ? 'Envoi...' : 'Envoyer'}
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
          {breadcrumbs.length > 0 && (
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => setBreadcrumbs((prev) => prev.slice(0, -1))}
                className="h-8 px-3 rounded-lg bg-slate-100 text-slate-700 text-xs font-medium flex items-center gap-1.5 hover:bg-slate-200"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Retour
              </button>
              <div className="text-xs text-slate-500 truncate">
                Racine / {breadcrumbs.map((b) => b.name).join(' / ')}
              </div>
            </div>
          )}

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
              {items.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-2 px-3.5 py-2.5 hover:bg-slate-50 transition-colors"
                >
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
                      onClick={() => setTransferSourceItem(item)}
                      title="Déplacer ou transférer"
                      aria-label="Déplacer ou transférer"
                      className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg text-slate-500 hover:text-indigo-700 hover:bg-indigo-50"
                    >
                      <ArrowRightLeft className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={busyId === item.id}
                      onClick={() => setConfirmDeleteItem(item)}
                      aria-label="Supprimer du Cloud"
                      className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Unified Cloud -> Mobile / Pivot / Server / Cloud Transfer Picker */}
      {transferSourceItem && (
        <MoveFilesModal
          itemsToMove={[
            {
              id: `cloud-transfer::${transferSourceItem.id}`,
              name: transferSourceItem.name,
              parentId: null,
              kind: transferSourceItem.isDirectory
                ? 'folder'
                : detectKindFromFilename(
                    transferSourceItem.name,
                    transferSourceItem.mimeType
                  ),
              size: transferSourceItem.size || 0,
              mimeType:
                transferSourceItem.mimeType || 'application/octet-stream',
              createdAt:
                typeof transferSourceItem.modifiedTime === 'number'
                  ? transferSourceItem.modifiedTime
                  : transferSourceItem.modifiedTime
                  ? Date.parse(String(transferSourceItem.modifiedTime)) || Date.now()
                  : Date.now(),
              modifiedAt:
                typeof transferSourceItem.modifiedTime === 'number'
                  ? transferSourceItem.modifiedTime
                  : transferSourceItem.modifiedTime
                  ? Date.parse(String(transferSourceItem.modifiedTime)) || Date.now()
                  : Date.now(),
              trashed: false,
            },
          ]}
          allFiles={allMobileFiles}
          networks={allConnections}
          cloudAccounts={allCloudAccounts}
          excludeServerId={liveAccount.id}
          allowDeleteSourceToggle={true}
          defaultTab={Capacitor.isNativePlatform() ? 'mobile' : 'servers'}
          onCloudAccountUpdated={handleAccountRefreshed}
          onClose={() => setTransferSourceItem(null)}
          onConfirmMove={handleConfirmUnifiedTransfer}
          onRequestAllFilesAccess={onRequestAllFilesAccess}
          onFolderCreated={onMobileFilesChanged}
          confirmVerb="Transférer"
          customSubtitle="Choisissez le mobile, un dossier Pivot ou un serveur enregistré"
        />
      )}

      {confirmDeleteItem && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white rounded-2xl shadow-2xl p-5 space-y-4">
            <h3 className="text-base font-semibold text-slate-900">
              Confirmer la suppression
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Voulez-vous vraiment supprimer « {confirmDeleteItem.name} » de {meta.shortLabel} ?
            </p>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmDeleteItem(null)}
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
