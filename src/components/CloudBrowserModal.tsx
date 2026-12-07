import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRightLeft,
  ChevronRight,
  Cloud,
  Download,
  FileText,
  Folder,
  FolderPlus,
  RefreshCw,
  Server,
  Trash2,
  Upload,
  Wifi,
  X,
} from 'lucide-react';
import type {
  CloudAccount,
  CloudRemoteItem,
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
  browseFtpShare,
  browseSmbShare,
  browseWifiLanShare,
  transferBetweenServers,
} from '../services/lanWifiService';
import { formatBytes } from '../services/fileStore';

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
  onClose: () => void;
  onAccountUpdated?: (updated: CloudAccount) => void;
  onRequestReconnect?: (account: CloudAccount) => void;
  onImportRemoteFile: (
    name: string,
    bytes: Uint8Array,
    mimeType: string
  ) => Promise<void>;
  onPreviewCloudFile?: (payload: CloudPreviewPayload) => Promise<void>;
}

export const CloudBrowserModal: React.FC<CloudBrowserModalProps> = ({
  account,
  allConnections = [],
  allCloudAccounts = [],
  onClose,
  onAccountUpdated,
  onRequestReconnect,
  onImportRemoteFile,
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

  // Cloud -> Server / Cloud transfer modal state
  const [transferSourceItem, setTransferSourceItem] = useState<CloudRemoteItem | null>(null);
  const [transferDeleteSource, setTransferDeleteSource] = useState(false);
  const [transferDest, setTransferDest] = useState<
    | { kind: 'lan'; conn: NetworkConnection }
    | { kind: 'cloud'; account: CloudAccount }
    | null
  >(null);
  const [transferDestPath, setTransferDestPath] = useState('');
  const [transferDestFolders, setTransferDestFolders] = useState<
    Array<{ name: string; path: string }>
  >([]);
  const [loadingDestFolders, setLoadingDestFolders] = useState(false);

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

  const loadTransferDestinationFolders = async (
    dest: { kind: 'lan'; conn: NetworkConnection } | { kind: 'cloud'; account: CloudAccount },
    targetPath: string
  ) => {
    setTransferDest(dest);
    setTransferDestPath(targetPath);
    setLoadingDestFolders(true);
    try {
      if (dest.kind === 'lan') {
        const list =
          dest.conn.protocol === 'SMB'
            ? (await browseSmbShare(dest.conn, targetPath)).items
            : dest.conn.protocol === 'FTP'
            ? await browseFtpShare(dest.conn, targetPath)
            : await browseWifiLanShare(
                dest.conn.host,
                dest.conn.port,
                targetPath,
                dest.conn.username,
                dest.conn.password,
                dest.conn.anonymous
              );
        setTransferDestFolders(
          list
            .filter((i) => i.isDirectory)
            .map((i) => ({
              name: i.name,
              path:
                dest.conn.protocol === 'SMB' && i.smbPath
                  ? i.smbPath.replace(/^\/+|\/+$/g, '')
                  : dest.conn.protocol === 'FTP' && i.ftpPath
                  ? i.ftpPath.replace(/^\/+|\/+$/g, '')
                  : targetPath
                  ? `${targetPath}/${i.name}`
                  : i.name,
            }))
        );
      } else {
        const list = await listCloudFolder(dest.account, targetPath, handleAccountRefreshed);
        setTransferDestFolders(
          list.filter((i) => i.isDirectory).map((i) => ({ name: i.name, path: i.path }))
        );
      }
    } catch {
      setTransferDestFolders([]);
    } finally {
      setLoadingDestFolders(false);
    }
  };

  const handleConfirmCloudServerTransfer = async () => {
    if (!transferSourceItem || !transferDest) return;
    const item = transferSourceItem;
    const dest = transferDest;
    const destPath = transferDestPath;
    const del = transferDeleteSource;
    setTransferSourceItem(null);
    setTransferDest(null);
    setError(null);
    setStatusNote(null);
    setBusyMessage(`Transfert de « ${item.name} »...`);
    try {
      const result = await transferBetweenServers({
        source: {
          kind: 'cloud',
          account: liveAccount,
          items: [item],
          onAccountRefreshed: handleAccountRefreshed,
        },
        destination:
          dest.kind === 'lan'
            ? { kind: 'lan', connection: dest.conn, subPath: destPath }
            : {
                kind: 'cloud',
                account: dest.account,
                folderPathOrId: destPath,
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
      const targetName = dest.kind === 'lan' ? dest.conn.name : dest.account.name;
      setStatusNote(
        `${result.transferredFiles} fichier${result.transferredFiles > 1 ? 's' : ''} ${
          del ? 'déplacé' : 'transféré'
        }${result.transferredFiles > 1 ? 's' : ''} vers ${targetName}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Transfert serveur à serveur échoué.');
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
  const otherServersCount =
    allConnections.length +
    allCloudAccounts.filter((c) => c.id !== liveAccount.id).length;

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
                    {otherServersCount > 0 && (
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={() => {
                          setTransferSourceItem(item);
                          setTransferDest(null);
                          setTransferDestPath('');
                          setTransferDeleteSource(false);
                        }}
                        title="Transférer vers un serveur"
                        aria-label="Transférer vers un serveur"
                        className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg text-slate-500 hover:text-indigo-700 hover:bg-indigo-50"
                      >
                        <ArrowRightLeft className="w-3.5 h-3.5" />
                      </button>
                    )}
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

      {/* Server-to-Server Transfer Picker */}
      {transferSourceItem && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
            <div className="flex items-center justify-between px-4 py-3.5 border-b border-slate-100">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-slate-900 truncate">
                  {transferDest
                    ? `Destination : ${
                        transferDest.kind === 'lan'
                          ? transferDest.conn.name
                          : transferDest.account.name
                      }`
                    : `Transférer « ${transferSourceItem.name} »`}
                </h3>
                <p className="text-xs text-slate-500 truncate">
                  {transferDest
                    ? `Dossier : /${transferDestPath || '(racine)'}`
                    : 'Serveur ↔ Serveur sans limite de poids ni quantité'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setTransferSourceItem(null);
                  setTransferDest(null);
                }}
                className="w-8 h-8 rounded-lg text-slate-500 hover:bg-slate-100 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 overflow-y-auto flex-1 space-y-3">
              {!transferDest ? (
                <div className="space-y-2">
                  {allConnections.map((conn) => (
                    <button
                      key={conn.id}
                      type="button"
                      onClick={() =>
                        void loadTransferDestinationFolders(
                          { kind: 'lan', conn },
                          conn.protocol === 'SMB' && conn.shareName
                            ? conn.shareName.replace(/^\/+|\/+$/g, '')
                            : ''
                        )
                      }
                      className="w-full p-3 rounded-xl border border-slate-200 hover:border-sky-300 hover:bg-sky-50/40 flex items-center justify-between gap-2.5 text-left"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-lg bg-sky-100 text-sky-700 flex items-center justify-center shrink-0">
                          {conn.protocol === 'Wi-Fi (LAN)' ? (
                            <Wifi className="w-4 h-4" />
                          ) : (
                            <Server className="w-4 h-4" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs sm:text-sm font-semibold text-slate-900 truncate">
                            {conn.name}
                          </p>
                          <p className="text-[11px] font-mono text-slate-500 truncate">
                            {conn.protocol} · {conn.host}:{conn.port}
                          </p>
                        </div>
                      </div>
                      <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                    </button>
                  ))}

                  {allCloudAccounts
                    .filter((c) => c.id !== liveAccount.id)
                    .map((acc) => {
                      const accMeta = getCloudProviderMeta(acc.provider);
                      return (
                        <button
                          key={acc.id}
                          type="button"
                          onClick={() =>
                            void loadTransferDestinationFolders(
                              { kind: 'cloud', account: acc },
                              ''
                            )
                          }
                          className="w-full p-3 rounded-xl border border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/40 flex items-center justify-between gap-2.5 text-left"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div
                              className="w-8 h-8 rounded-lg text-white flex items-center justify-center shrink-0"
                              style={{ backgroundColor: accMeta.color }}
                            >
                              <Cloud className="w-4 h-4" />
                            </div>
                            <div className="min-w-0">
                              <p className="text-xs sm:text-sm font-semibold text-slate-900 truncate">
                                {acc.name}
                              </p>
                              <p className="text-[11px] text-slate-500 truncate">
                                {accMeta.label}
                              </p>
                            </div>
                          </div>
                          <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                        </button>
                      );
                    })}
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setTransferDest(null)}
                      className="h-8 px-2.5 rounded-lg bg-slate-100 text-slate-700 text-xs font-medium"
                    >
                      ← Changer de serveur
                    </button>
                    {transferDestPath && (
                      <button
                        type="button"
                        onClick={() => {
                          const parts = transferDestPath.split('/').filter(Boolean);
                          parts.pop();
                          void loadTransferDestinationFolders(transferDest, parts.join('/'));
                        }}
                        className="h-8 px-2.5 rounded-lg bg-slate-100 text-slate-700 text-xs font-medium"
                      >
                        Dossier parent
                      </button>
                    )}
                  </div>

                  <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer p-2 rounded-lg bg-slate-50">
                    <input
                      type="checkbox"
                      checked={transferDeleteSource}
                      onChange={(e) => setTransferDeleteSource(e.target.checked)}
                      className="w-4 h-4 accent-sky-600 rounded"
                    />
                    Déplacer (supprimer la source après transfert)
                  </label>

                  {loadingDestFolders ? (
                    <p className="py-8 text-center text-xs text-slate-500">
                      Lecture des dossiers...
                    </p>
                  ) : transferDestFolders.length === 0 ? (
                    <p className="py-8 text-center text-xs text-slate-500">
                      Aucun sous-dossier ici. Transférez directement dans ce dossier.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                      {transferDestFolders.map((dir) => (
                        <button
                          key={dir.path}
                          type="button"
                          onClick={() =>
                            void loadTransferDestinationFolders(transferDest, dir.path)
                          }
                          className="w-full flex items-center justify-between gap-2 px-3 py-2.5 hover:bg-slate-50 text-left"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <Folder className="w-4 h-4 text-amber-500 shrink-0" />
                            <span className="text-xs sm:text-sm font-medium text-slate-900 truncate">
                              {dir.name}
                            </span>
                          </div>
                          <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {transferDest && (
              <div className="px-4 py-3 border-t border-slate-100 flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setTransferSourceItem(null)}
                  className="h-10 px-4 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700"
                >
                  Annuler
                </button>
                <button
                  type="button"
                  onClick={() => void handleConfirmCloudServerTransfer()}
                  className="flex-1 h-10 px-4 rounded-xl bg-sky-600 text-white hover:bg-sky-700 text-xs font-semibold"
                >
                  {transferDeleteSource ? 'Déplacer ici' : 'Transférer ici'}
                </button>
              </div>
            )}
          </div>
        </div>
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
