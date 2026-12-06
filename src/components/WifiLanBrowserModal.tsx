import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Download,
  FileText,
  Folder,
  RefreshCw,
  Wifi,
  X,
} from 'lucide-react';
import type { NetworkConnection } from '../types/files';
import {
  type LanRemoteItem,
  browseWifiLanShare,
  fetchWifiLanFileBytes,
  normalizeLanUrl,
} from '../services/lanWifiService';
import { formatBytes } from '../services/fileStore';

interface WifiLanBrowserModalProps {
  connection: NetworkConnection;
  onClose: () => void;
  onImportRemoteFile: (
    name: string,
    bytes: Uint8Array,
    mimeType: string
  ) => Promise<void>;
}

export const WifiLanBrowserModal: React.FC<WifiLanBrowserModalProps> = ({
  connection,
  onClose,
  onImportRemoteFile,
}) => {
  const [subPath, setSubPath] = useState('');
  const [items, setItems] = useState<LanRemoteItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [downloadingName, setDownloadingName] = useState<string | null>(null);

  const loadDirectory = useCallback(
    async (pathToLoad: string) => {
      setLoading(true);
      setError(null);
      try {
        const res = await browseWifiLanShare(
          connection.host,
          connection.port,
          pathToLoad
        );
        setItems(res);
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
    [connection.host, connection.port]
  );

  useEffect(() => {
    if (connection.protocol === 'Wi-Fi (LAN)' || connection.protocol === 'WebDAV') {
      loadDirectory(subPath);
    } else {
      setLoading(false);
      setError(
        `Le protocole ${connection.protocol} (${connection.host}:${connection.port}) nécessite l’APK Android natif ou un pont HTTP/WebDAV Wi-Fi sur le réseau local.`
      );
    }
  }, [connection, subPath, loadDirectory]);

  const handleItemClick = async (item: LanRemoteItem) => {
    if (item.isDirectory) {
      const next = subPath ? `${subPath.replace(/\/$/, '')}/${item.name}` : item.name;
      setSubPath(next);
      return;
    }

    setDownloadingName(item.name);
    try {
      const { bytes, mimeType } = await fetchWifiLanFileBytes(item.url);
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

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
          <div className="flex items-center gap-2.5 min-w-0">
            <Wifi className="w-5 h-5 text-sky-600 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-slate-900 truncate">
                {connection.name}
              </h2>
              <p className="text-xs font-mono text-slate-500 truncate">
                {normalizeLanUrl(connection.host, connection.port)}
                {subPath ? `/${subPath}` : ''}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => loadDirectory(subPath)}
              aria-label="Actualiser"
              className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fermer"
              className="min-w-[40px] min-h-[40px] -mr-2 flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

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

          {loading ? (
            <div className="py-12 text-center text-sm text-slate-500">
              Connexion au partage Wi-Fi en cours...
            </div>
          ) : error ? (
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs sm:text-sm text-amber-900 space-y-2">
              <p className="font-semibold">Partage local non accessible</p>
              <p>{error}</p>
            </div>
          ) : items.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500">
              Aucun fichier trouvé dans ce dossier partagé.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 border border-slate-100 rounded-xl overflow-hidden">
              {items.map((item) => (
                <button
                  key={item.url}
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
                      {item.size !== undefined && !item.isDirectory && (
                        <p className="text-xs text-slate-500 tabular-nums">
                          {formatBytes(item.size)}
                        </p>
                      )}
                    </div>
                  </div>
                  {!item.isDirectory && (
                    <span className="text-xs font-semibold text-sky-600 flex items-center gap-1 shrink-0">
                      <Download className="w-3.5 h-3.5" />
                      {downloadingName === item.name ? 'Import...' : 'Ouvrir'}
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
