import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Download,
  FileText,
  Folder,
  KeyRound,
  RefreshCw,
  Upload,
  UserCheck,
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
  formatConnectionAddress,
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
}

export const WifiLanBrowserModal: React.FC<WifiLanBrowserModalProps> = ({
  connection,
  onClose,
  onUpdateConnection,
  onImportRemoteFile,
}) => {
  const [activeConn, setActiveConn] = useState<NetworkConnection>(connection);
  const [subPath, setSubPath] = useState(
    connection.protocol === 'SMB' && connection.shareName
      ? connection.shareName.replace(/^\/+|\/+$/g, '')
      : ''
  );
  const [items, setItems] = useState<LanRemoteItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warningNote, setWarningNote] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [downloadingName, setDownloadingName] = useState<string | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  const initialAnon =
    typeof connection.anonymous === 'boolean'
      ? connection.anonymous
      : !connection.password &&
        (!connection.username ||
          connection.username === 'invité' ||
          connection.username === 'anonymous');

  const [showAuthBar, setShowAuthBar] = useState(false);
  const [draftAnon, setDraftAnon] = useState(initialAnon);
  const [draftUser, setDraftUser] = useState(
    initialAnon ? '' : connection.username || ''
  );
  const [draftPass, setDraftPass] = useState(connection.password || '');
  const [draftShare, setDraftShare] = useState(connection.shareName || '');

  useEffect(() => {
    setActiveConn(connection);
    const anon =
      typeof connection.anonymous === 'boolean'
        ? connection.anonymous
        : !connection.password &&
          (!connection.username ||
            connection.username === 'invité' ||
            connection.username === 'anonymous');
    setDraftAnon(anon);
    setDraftUser(anon ? '' : connection.username || '');
    setDraftPass(connection.password || '');
    setDraftShare(connection.shareName || '');
    setSubPath(
      connection.protocol === 'SMB' && connection.shareName
        ? connection.shareName.replace(/^\/+|\/+$/g, '')
        : ''
    );
  }, [connection]);

  const supportsTransfer =
    activeConn.protocol === 'Wi-Fi (LAN)' ||
    activeConn.protocol === 'WebDAV' ||
    activeConn.protocol === 'FTP' ||
    activeConn.protocol === 'SMB';

  const loadDirectory = useCallback(
    async (pathToLoad: string, connOverride?: NetworkConnection) => {
      const targetConn = connOverride || activeConn;
      setLoading(true);
      setError(null);
      setWarningNote(null);
      try {
        if (targetConn.protocol === 'SMB') {
          const res = await browseSmbShare(targetConn, pathToLoad);
          setItems(res.items);
          if (res.shareListingWarning) {
            setWarningNote(res.shareListingWarning);
            setShowAuthBar(true);
          }
        } else if (targetConn.protocol === 'FTP') {
          const res = await browseFtpShare(targetConn, pathToLoad);
          setItems(res);
        } else {
          const res = await browseWifiLanShare(
            targetConn.host,
            targetConn.port,
            pathToLoad,
            targetConn.username,
            targetConn.password,
            targetConn.anonymous
          );
          setItems(res);
        }
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Impossible de joindre cet appareil sur le réseau local Wi-Fi.';
        const cleanMsg = msg.replace(/^AUTH_REQUIRED:\s*/i, '');
        setError(cleanMsg);
        if (
          msg.includes('AUTH_REQUIRED') ||
          msg.includes('401') ||
          msg.includes('403') ||
          msg.toLowerCase().includes('authentification') ||
          msg.toLowerCase().includes('logon') ||
          msg.toLowerCase().includes('identifiant')
        ) {
          setShowAuthBar(true);
        }
      } finally {
        setLoading(false);
      }
    },
    [activeConn]
  );

  useEffect(() => {
    if (supportsTransfer) {
      loadDirectory(subPath);
    } else {
      setLoading(false);
      setError(
        `Le protocole ${activeConn.protocol} (${formatConnectionAddress(activeConn)}) n'est pas encore pris en charge pour le transfert direct dans cette vue. Utilisez SMB (port 445), FTP (port 21), WebDAV (port 5005) ou Pivot Partage Wi-Fi (port 8765).`
      );
    }
  }, [activeConn, subPath, loadDirectory, supportsTransfer]);

  const handleApplyAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    const updated: NetworkConnection = {
      ...activeConn,
      anonymous: draftAnon,
      username: draftAnon ? 'anonymous' : draftUser.trim(),
      password: draftAnon ? undefined : draftPass || undefined,
      shareName:
        activeConn.protocol === 'SMB' && draftShare.trim()
          ? draftShare.trim()
          : undefined,
    };
    setActiveConn(updated);
    const nextPath =
      updated.protocol === 'SMB' && updated.shareName
        ? updated.shareName.replace(/^\/+|\/+$/g, '')
        : subPath;
    setSubPath(nextPath);
    if (onUpdateConnection) {
      await onUpdateConnection(updated).catch(() => {});
    }
    await loadDirectory(nextPath, updated);
  };

  const handleToggleAnonymousQuick = async () => {
    const nextAnon = !draftAnon;
    setDraftAnon(nextAnon);
    const updated: NetworkConnection = {
      ...activeConn,
      anonymous: nextAnon,
      username: nextAnon ? 'anonymous' : draftUser.trim(),
      password: nextAnon ? undefined : draftPass || undefined,
    };
    setActiveConn(updated);
    if (onUpdateConnection) {
      await onUpdateConnection(updated).catch(() => {});
    }
    if (nextAnon || draftUser.trim()) {
      await loadDirectory(subPath, updated);
    } else {
      setShowAuthBar(true);
    }
  };

  const handleItemClick = async (item: LanRemoteItem) => {
    if (item.isDirectory) {
      if (activeConn.protocol === 'SMB' && item.smbPath) {
        setSubPath(item.smbPath.replace(/^\/+/, ''));
        return;
      }
      if (activeConn.protocol === 'FTP' && item.ftpPath) {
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
        // Fallback to appending folder name
      }
      const next = subPath ? `${subPath.replace(/\/$/, '')}/${item.name}` : item.name;
      setSubPath(next);
      return;
    }

    setDownloadingName(item.name);
    setError(null);
    try {
      const { bytes, mimeType } =
        activeConn.protocol === 'SMB' && item.smbPath
          ? await downloadSmbShareBytes(activeConn, item.smbPath)
          : activeConn.protocol === 'FTP' && item.ftpPath
          ? await downloadFtpShareBytes(activeConn, item.ftpPath)
          : await fetchWifiLanFileBytes(
              item.url,
              activeConn.username,
              activeConn.password,
              activeConn.anonymous
            );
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
          activeConn,
          subPath,
          file.name,
          buf,
          file.type || 'application/octet-stream'
        );
        sent += 1;
      }
      setStatusNote(
        `${sent} fichier${sent > 1 ? 's' : ''} envoyé${sent > 1 ? 's' : ''} vers ${activeConn.name}.`
      );
      await loadDirectory(subPath);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Envoi réseau échoué.');
    } finally {
      e.target.value = '';
      setUploading(false);
    }
  };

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
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <Wifi className="w-5 h-5 text-sky-600 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-slate-900 truncate">
                {activeConn.name}
              </h2>
              <p className="text-xs font-mono text-slate-500 truncate">
                {formatConnectionAddress(activeConn, subPath)}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {supportsTransfer && (
              <>
                <button
                  type="button"
                  onClick={() => setShowAuthBar((v) => !v)}
                  title="Connexion anonyme ou identifiants"
                  className={`h-9 px-2.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                    showAuthBar
                      ? 'bg-sky-50 border-sky-300 text-sky-800'
                      : draftAnon
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                      : 'bg-slate-50 border-slate-200 text-slate-700'
                  }`}
                >
                  {draftAnon ? (
                    <UserCheck className="w-3.5 h-3.5" />
                  ) : (
                    <KeyRound className="w-3.5 h-3.5" />
                  )}
                  <span className="hidden sm:inline">
                    {draftAnon ? 'Anonyme' : 'Compte'}
                  </span>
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
              </>
            )}
            <button
              type="button"
              onClick={() => loadDirectory(subPath)}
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

        {/* Inline Anonymous / Credentials / SMB Share Bar */}
        {showAuthBar && supportsTransfer && (
          <form
            onSubmit={handleApplyAuth}
            className="px-4 py-3 bg-slate-50 border-b border-slate-200 space-y-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draftAnon}
                  onChange={(e) => setDraftAnon(e.target.checked)}
                  className="w-4 h-4 accent-sky-600 rounded"
                />
                Connexion anonyme (sans identifiant)
              </label>
              <button
                type="button"
                onClick={handleToggleAnonymousQuick}
                className="text-[11px] font-semibold text-sky-700 hover:underline"
              >
                {draftAnon ? 'Passer avec compte' : 'Essayer en anonyme'}
              </button>
            </div>

            {!draftAnon && (
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={draftUser}
                  onChange={(e) => setDraftUser(e.target.value)}
                  placeholder="Identifiant (ex : user)"
                  className="h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
                <input
                  type="password"
                  value={draftPass}
                  onChange={(e) => setDraftPass(e.target.value)}
                  placeholder="Mot de passe"
                  className="h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>
            )}

            <div className="flex items-center gap-2">
              {activeConn.protocol === 'SMB' && (
                <input
                  type="text"
                  value={draftShare}
                  onChange={(e) => setDraftShare(e.target.value)}
                  placeholder="Partage SMB (optionnel, ex : Public)"
                  className="flex-1 h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              )}
              <button
                type="submit"
                className="h-9 px-3.5 rounded-lg bg-sky-600 text-white hover:bg-sky-700 text-xs font-semibold ml-auto"
              >
                Appliquer
              </button>
            </div>
          </form>
        )}

        <div className="p-4 overflow-y-auto flex-1 space-y-3">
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

          {warningNote && !error && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
              {warningNote}
            </div>
          )}

          {loading ? (
            <div className="py-12 text-center text-sm text-slate-500">
              Connexion à {activeConn.protocol} en cours...
            </div>
          ) : error ? (
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs sm:text-sm text-amber-900 space-y-2.5">
              <p className="font-semibold">
                {activeConn.protocol === 'SMB'
                  ? 'Connexion SMB'
                  : 'Partage local détecté'}
              </p>
              <p>{error}</p>
              {supportsTransfer && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {!draftAnon && (
                    <button
                      type="button"
                      onClick={handleToggleAnonymousQuick}
                      className="h-8 px-3 rounded-lg bg-white border border-amber-300 text-amber-950 text-xs font-semibold hover:bg-amber-100"
                    >
                      Essayer en mode anonyme
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowAuthBar(true)}
                    className="h-8 px-3 rounded-lg bg-amber-900 text-white text-xs font-semibold hover:bg-amber-950"
                  >
                    Identifiants / Partage
                  </button>
                </div>
              )}
            </div>
          ) : items.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500">
              Aucun fichier trouvé ici. Utilisez « Envoyer » pour transférer un fichier vers cet appareil.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 border border-slate-100 rounded-xl overflow-hidden">
              {items.map((item) => (
                <button
                  key={`${item.url}-${item.name}`}
                  type="button"
                  disabled={downloadingName === item.name}
                  onClick={() => handleItemClick(item)}
                  className="w-full flex items-center justify-between gap-3 px-3.5 py-3 hover:bg-slate-50 text-left transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {item.isDirectory ? (
                      <Folder className="w-5 h-5 text-amber-500 shrink-0" />
                    ) : (
                      <FileText className="w-5 h-5 text-sky-600 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 truncate">
                        {item.name}
                      </p>
                      {item.isShare ? (
                        <p className="text-xs text-slate-500">Partage réseau SMB</p>
                      ) : item.size !== undefined && !item.isDirectory ? (
                        <p className="text-xs text-slate-500 tabular-nums">
                          {formatBytes(item.size)}
                        </p>
                      ) : null}
                    </div>
                  </div>
                  {!item.isDirectory && (
                    <span className="text-xs font-semibold text-sky-600 flex items-center gap-1 shrink-0">
                      <Download className="w-3.5 h-3.5" />
                      {downloadingName === item.name ? 'Transfert...' : 'Ouvrir'}
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
