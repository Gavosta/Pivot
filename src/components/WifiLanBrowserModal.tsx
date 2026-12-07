import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Download,
  FileText,
  Folder,
  FolderInput,
  KeyRound,
  RefreshCw,
  Upload,
  Wifi,
  X,
} from 'lucide-react';
import type { NetworkConnection } from '../types/files';
import {
  type LanRemoteItem,
  browseFtpShare,
  browseSmbShare,
  browseWifiLanShare,
  downloadFtpShareBytes,
  downloadSmbShareBytes,
  fetchWifiLanFileBytes,
  normalizeLanUrl,
  uploadWifiLanFile,
} from '../services/lanWifiService';
import { formatBytes } from '../services/fileStore';

interface WifiLanBrowserModalProps {
  connection: NetworkConnection;
  onClose: () => void;
  onUpdateConnection?: (updated: NetworkConnection) => Promise<void>;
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

export const WifiLanBrowserModal: React.FC<WifiLanBrowserModalProps> = ({
  connection,
  onClose,
  onUpdateConnection,
  onImportRemoteFile,
  onTransferRemoteFile,
}) => {
  const [liveConn, setLiveConn] = useState<NetworkConnection>(connection);
  const [subPath, setSubPath] = useState('');
  const [items, setItems] = useState<LanRemoteItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [downloadingName, setDownloadingName] = useState<string | null>(null);
  const [authPanelOpen, setAuthPanelOpen] = useState(false);
  const [authAnon, setAuthAnon] = useState<boolean>(
    connection.anonymous ??
      (!connection.username || connection.username === 'invité' || connection.username === 'anonymous')
  );
  const [authUser, setAuthUser] = useState(
    connection.username && connection.username !== 'invité' ? connection.username : ''
  );
  const [authPass, setAuthPass] = useState(connection.password || '');
  const [manualShareInput, setManualShareInput] = useState('');
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setLiveConn(connection);
  }, [connection]);

  const supportsTransfer =
    liveConn.protocol === 'Wi-Fi (LAN)' ||
    liveConn.protocol === 'WebDAV' ||
    liveConn.protocol === 'FTP' ||
    liveConn.protocol === 'SMB';

  const loadDirectory = useCallback(
    async (conn: NetworkConnection, pathToLoad: string) => {
      setLoading(true);
      setError(null);
      try {
        if (conn.protocol === 'SMB') {
          const res = await browseSmbShare(conn, pathToLoad);
          setItems(res);
        } else if (conn.protocol === 'FTP') {
          const res = await browseFtpShare(conn, pathToLoad);
          setItems(res);
        } else {
          const res = await browseWifiLanShare(
            conn.host,
            conn.port,
            pathToLoad,
            conn.anonymous ? undefined : conn.username,
            conn.anonymous ? undefined : conn.password
          );
          setItems(res);
        }
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'Impossible de joindre cet appareil sur le réseau local Wi-Fi.'
        );
      } finally {
        setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    if (supportsTransfer) {
      loadDirectory(liveConn, subPath);
    } else {
      setLoading(false);
      setError(
        `Protocole ${liveConn.protocol} sur ${liveConn.host}:${liveConn.port} non pris en charge directement. Utilisez SMB (445), FTP (21), WebDAV (5005) ou Partage Wi-Fi (8765).`
      );
    }
  }, [liveConn, subPath, loadDirectory, supportsTransfer]);

  const downloadRemoteBytes = async (
    item: LanRemoteItem
  ): Promise<{ bytes: Uint8Array; mimeType: string }> => {
    if (liveConn.protocol === 'SMB' && item.smbPath) {
      return downloadSmbShareBytes(liveConn, item.smbPath);
    }
    if (liveConn.protocol === 'FTP' && item.ftpPath) {
      return downloadFtpShareBytes(liveConn, item.ftpPath);
    }
    return fetchWifiLanFileBytes(
      item.url,
      liveConn.anonymous ? undefined : liveConn.username,
      liveConn.anonymous ? undefined : liveConn.password
    );
  };

  const handleOpenOrBrowse = async (item: LanRemoteItem) => {
    if (item.isDirectory) {
      if (liveConn.protocol === 'SMB' && item.smbPath) {
        setSubPath(item.smbPath.replace(/^\/+|\/+$/g, ''));
        return;
      }
      if (liveConn.protocol === 'FTP' && item.ftpPath) {
        setSubPath(item.ftpPath.replace(/^\/+/, ''));
        return;
      }
      try {
        const parsed = new URL(item.url);
        const rel = parsed.pathname.replace(/^\/+|\/+$/g, '');
        if (rel) {
          setSubPath(rel);
          return;
        }
      } catch {
        // Fallback below
      }
      const next = subPath ? `${subPath.replace(/\/$/, '')}/${item.name}` : item.name;
      setSubPath(next);
      return;
    }

    setDownloadingName(item.name);
    setError(null);
    try {
      const { bytes, mimeType } = await downloadRemoteBytes(item);
      await onImportRemoteFile(item.name, bytes, mimeType);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Erreur lors du transfert Wi-Fi.'
      );
    } finally {
      setDownloadingName(null);
    }
  };

  const handleTransferItem = async (item: LanRemoteItem) => {
    if (item.isDirectory || !onTransferRemoteFile) return;
    setDownloadingName(item.name);
    setError(null);
    try {
      const { bytes, mimeType } = await downloadRemoteBytes(item);
      onClose();
      onTransferRemoteFile(item.name, bytes, mimeType, liveConn.name);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Impossible de récupérer le fichier du serveur.'
      );
    } finally {
      setDownloadingName(null);
    }
  };

  const handleApplyAuthSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const updated: NetworkConnection = {
      ...liveConn,
      anonymous: authAnon,
      username: authAnon ? 'invité' : authUser.trim() || 'invité',
      password: authAnon ? undefined : authPass || undefined,
      lastSyncedAt: Date.now(),
    };
    setLiveConn(updated);
    setAuthPanelOpen(false);
    if (onUpdateConnection) {
      await onUpdateConnection(updated);
    }
  };

  const handleUploadFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files;
    if (!selected || selected.length === 0) return;
    setUploading(true);
    setError(null);
    setStatusNote(null);
    try {
      let sent = 0;
      for (const file of Array.from(selected)) {
        const buf = new Uint8Array(await file.arrayBuffer());
        await uploadWifiLanFile(
          liveConn,
          subPath,
          file.name,
          buf,
          file.type || 'application/octet-stream'
        );
        sent += 1;
      }
      setStatusNote(
        `${sent} fichier${sent > 1 ? 's' : ''} envoyé${sent > 1 ? 's' : ''} vers ${liveConn.name}.`
      );
      await loadDirectory(liveConn, subPath);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Envoi réseau échoué.');
    } finally {
      e.target.value = '';
      setUploading(false);
    }
  };

  const displayAddress =
    liveConn.protocol === 'SMB'
      ? `smb://${liveConn.host}/${subPath}`
      : liveConn.protocol === 'FTP'
      ? `ftp://${liveConn.host}:${liveConn.port}/${subPath}`
      : liveConn.protocol === 'SFTP'
      ? `sftp://${liveConn.host}:${liveConn.port}/${subPath}`
      : `${normalizeLanUrl(liveConn.host, liveConn.port)}${subPath ? `/${subPath}` : ''}`;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <input
        ref={uploadInputRef}
        type="file"
        multiple
        onChange={handleUploadFiles}
        className="hidden"
      />
      <div className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
          <div className="flex items-center gap-2.5 min-w-0">
            <Wifi className="w-5 h-5 text-sky-600 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-slate-900 truncate">
                {liveConn.name}
              </h2>
              <p className="text-xs font-mono text-slate-500 truncate">{displayAddress}</p>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setAuthPanelOpen((v) => !v)}
              aria-label="Mode d'accès"
              title="Identifiants ou connexion anonyme"
              className={`min-w-[36px] h-9 px-2.5 rounded-xl border text-xs font-medium flex items-center gap-1 ${
                authPanelOpen
                  ? 'border-sky-500 bg-sky-50 text-sky-700'
                  : 'border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Accès</span>
            </button>
            {supportsTransfer && (
              <button
                type="button"
                disabled={uploading}
                onClick={() => uploadInputRef.current?.click()}
                className="h-9 px-3 rounded-xl bg-sky-600 text-white hover:bg-sky-700 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-60"
              >
                <Upload className="w-3.5 h-3.5" />
                {uploading ? 'Envoi...' : 'Envoyer'}
              </button>
            )}
            <button
              type="button"
              onClick={() => loadDirectory(liveConn, subPath)}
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
          {authPanelOpen && (
            <form
              onSubmit={handleApplyAuthSettings}
              className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-3"
            >
              <label className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                <span>Connexion anonyme (Invité)</span>
                <input
                  type="checkbox"
                  checked={authAnon}
                  onChange={(e) => setAuthAnon(e.target.checked)}
                  className="w-4 h-4 accent-sky-600"
                />
              </label>
              {!authAnon && (
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={authUser}
                    onChange={(e) => setAuthUser(e.target.value)}
                    placeholder="Identifiant"
                    className="h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs"
                  />
                  <input
                    type="password"
                    value={authPass}
                    onChange={(e) => setAuthPass(e.target.value)}
                    placeholder="Mot de passe"
                    className="h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs"
                  />
                </div>
              )}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setAuthPanelOpen(false)}
                  className="h-8 px-3 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700"
                >
                  Fermer
                </button>
                <button
                  type="submit"
                  className="h-8 px-3 rounded-lg bg-sky-600 text-white text-xs font-semibold"
                >
                  Appliquer &amp; reconnecter
                </button>
              </div>
            </form>
          )}

          {subPath && (
            <button
              type="button"
              onClick={() => {
                const parts = subPath.split('/').filter(Boolean);
                parts.pop();
                setSubPath(parts.join('/'));
              }}
              className="h-9 px-3 rounded-lg bg-slate-100 text-slate-700 text-xs font-medium flex items-center gap-1.5 hover:bg-slate-200"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Dossier parent
            </button>
          )}

          {statusNote && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 font-medium">
              {statusNote}
            </div>
          )}

          {loading ? (
            <div className="py-12 text-center text-sm text-slate-500">
              Connexion au serveur en cours...
            </div>
          ) : error ? (
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs sm:text-sm text-amber-900 space-y-3">
              <div>
                <p className="font-semibold">Accès au partage</p>
                <p className="mt-0.5">{error}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setAuthPanelOpen(true)}
                  className="h-8 px-3 rounded-lg bg-white border border-amber-300 text-amber-900 text-xs font-semibold"
                >
                  Modifier identifiants / Anonyme
                </button>
              </div>
              {liveConn.protocol === 'SMB' && !subPath && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const clean = manualShareInput.trim().replace(/^\/+|\/+$/g, '');
                    if (clean) setSubPath(clean);
                  }}
                  className="flex items-center gap-2 pt-1"
                >
                  <input
                    type="text"
                    value={manualShareInput}
                    onChange={(e) => setManualShareInput(e.target.value)}
                    placeholder="Nom du partage (ex : Public, Disque dur)"
                    className="flex-1 h-9 px-3 rounded-lg border border-amber-300 bg-white text-xs"
                  />
                  <button
                    type="submit"
                    className="h-9 px-3 rounded-lg bg-amber-700 text-white text-xs font-semibold"
                  >
                    Ouvrir
                  </button>
                </form>
              )}
            </div>
          ) : items.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500 space-y-3">
              <p>
                {liveConn.protocol === 'SMB' && !subPath
                  ? 'Aucun dossier partagé listé automatiquement.'
                  : 'Aucun fichier trouvé ici. Utilisez « Envoyer » pour transférer un fichier.'}
              </p>
              {liveConn.protocol === 'SMB' && !subPath && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const clean = manualShareInput.trim().replace(/^\/+|\/+$/g, '');
                    if (clean) setSubPath(clean);
                  }}
                  className="max-w-xs mx-auto flex items-center gap-2"
                >
                  <input
                    type="text"
                    value={manualShareInput}
                    onChange={(e) => setManualShareInput(e.target.value)}
                    placeholder="Nom du partage SMB (ex : Public)"
                    className="flex-1 h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs"
                  />
                  <button
                    type="submit"
                    className="h-9 px-3 rounded-lg bg-sky-600 text-white text-xs font-semibold"
                  >
                    Ouvrir
                  </button>
                </form>
              )}
            </div>
          ) : (
            <div className="divide-y divide-slate-100 border border-slate-100 rounded-xl overflow-hidden">
              {items.map((item) => (
                <div
                  key={`${item.url}-${item.name}`}
                  className="flex items-center justify-between gap-2 px-3.5 py-2.5 hover:bg-slate-50 transition-colors"
                >
                  <button
                    type="button"
                    disabled={downloadingName === item.name}
                    onClick={() => handleOpenOrBrowse(item)}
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
                      {item.size !== undefined && !item.isDirectory && (
                        <p className="text-xs text-slate-500 tabular-nums">
                          {formatBytes(item.size)}
                        </p>
                      )}
                    </div>
                  </button>
                  {!item.isDirectory && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      {onTransferRemoteFile && (
                        <button
                          type="button"
                          disabled={downloadingName === item.name}
                          onClick={() => handleTransferItem(item)}
                          title="Transférer vers le mobile, Pivot ou un autre serveur"
                          className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 text-xs font-semibold flex items-center gap-1"
                        >
                          <FolderInput className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">Transférer</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={downloadingName === item.name}
                        onClick={() => handleOpenOrBrowse(item)}
                        className="h-8 px-2.5 rounded-lg bg-sky-50 text-sky-700 hover:bg-sky-100 text-xs font-semibold flex items-center gap-1"
                      >
                        <Download className="w-3.5 h-3.5" />
                        {downloadingName === item.name ? '...' : 'Ouvrir'}
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
