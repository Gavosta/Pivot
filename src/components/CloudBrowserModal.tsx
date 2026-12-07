import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Cloud,
  Download,
  FileText,
  Folder,
  FolderInput,
  FolderPlus,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { CloudAccount, CloudRemoteItem } from '../types/files';
import {
  createCloudFolder,
  deleteCloudRemoteItem,
  downloadCloudFileBytes,
  getCloudProviderMeta,
  listCloudFolder,
  uploadCloudFile,
} from '../services/cloudStorageService';
import { formatBytes } from '../services/fileStore';

interface CloudBrowserModalProps {
  account: CloudAccount;
  onClose: () => void;
  onAccountUpdated?: (updated: CloudAccount) => void;
  onRequestReconnect?: (account: CloudAccount) => void;
  onImportRemoteFile: (
    name: string,
    bytes: Uint8Array,
    mimeType: string
  ) => Promise<void>;
  onTransferRemoteFile?: (
    name: string,
    bytes: Uint8Array,
    mimeType: string,
    sourceLabel: string
  ) => void;
}

export const CloudBrowserModal: React.FC<CloudBrowserModalProps> = ({
  account,
  onClose,
  onAccountUpdated,
  onRequestReconnect,
  onImportRemoteFile,
  onTransferRemoteFile,
}) => {
  const [liveAccount, setLiveAccount] = useState<CloudAccount>(account);
  const meta = getCloudProviderMeta(liveAccount.provider);
  const [breadcrumbs, setBreadcrumbs] = useState<Array<{ id: string; name: string }>>([]);
  const [items, setItems] = useState<CloudRemoteItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmDeleteItem, setConfirmDeleteItem] = useState<CloudRemoteItem | null>(null);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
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
      await onImportRemoteFile(fileName, bytes, mimeType);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Téléchargement Cloud échoué.');
    } finally {
      setBusyId(null);
    }
  };

  const handleTransferItem = async (item: CloudRemoteItem) => {
    if (item.isDirectory || !onTransferRemoteFile) return;
    setBusyId(item.id);
    setError(null);
    try {
      const { bytes, mimeType, fileName } = await downloadCloudFileBytes(
        liveAccount,
        item,
        handleAccountRefreshed
      );
      onClose();
      onTransferRemoteFile(fileName, bytes, mimeType, liveAccount.name);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Téléchargement Cloud échoué.');
    } finally {
      setBusyId(null);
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
    <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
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
                    {!item.isDirectory && onTransferRemoteFile && (
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={() => handleTransferItem(item)}
                        title="Transférer vers le mobile, Pivot ou un serveur"
                        className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 text-xs font-semibold flex items-center gap-1"
                      >
                        <FolderInput className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">Transférer</span>
                      </button>
                    )}
                    {!item.isDirectory && (
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={() => handleOpenItem(item)}
                        className="h-8 px-2.5 rounded-lg bg-sky-50 text-sky-700 hover:bg-sky-100 text-xs font-semibold flex items-center gap-1"
                      >
                        <Download className="w-3.5 h-3.5" />
                        {busyId === item.id ? '...' : 'Ouvrir'}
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

      {confirmDeleteItem && (
        <div className="fixed inset-0 z-[60] bg-slate-950/60 flex items-center justify-center p-4">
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
        <div className="fixed inset-0 z-[60] bg-slate-950/60 flex items-center justify-center p-4">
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
