import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, RefreshCw, Server, Wifi, X } from 'lucide-react';
import type { NetworkConnection } from '../types/files';
import {
  type DiscoveredLanHost,
  type LanScanProgress,
  getWifiStatus,
  scanLocalWifiNetwork,
} from '../services/lanWifiService';

interface NetworkModalProps {
  initialProtocol?: NetworkConnection['protocol'];
  onClose: () => void;
  onAddConnection: (conn: NetworkConnection) => Promise<void>;
}

const PROTOCOLS: Array<{
  id: NetworkConnection['protocol'];
  label: string;
  defaultPort: string;
}> = [
  { id: 'Wi-Fi (LAN)', label: 'Wi-Fi (LAN)', defaultPort: '8765' },
  { id: 'SMB', label: 'SMB', defaultPort: '445' },
  { id: 'WebDAV', label: 'WebDAV', defaultPort: '443' },
  { id: 'FTP', label: 'FTP', defaultPort: '21' },
  { id: 'SFTP', label: 'SFTP', defaultPort: '22' },
];

export const NetworkModal: React.FC<NetworkModalProps> = ({
  initialProtocol = 'Wi-Fi (LAN)',
  onClose,
  onAddConnection,
}) => {
  const defaultPort =
    PROTOCOLS.find((p) => p.id === initialProtocol)?.defaultPort || '8765';

  const [name, setName] = useState('');
  const [protocol, setProtocol] =
    useState<NetworkConnection['protocol']>(initialProtocol);
  const [host, setHost] = useState('');
  const [port, setPort] = useState(defaultPort);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [saving, setSaving] = useState(false);

  const [scanning, setScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState<LanScanProgress | null>(null);
  const [discovered, setDiscovered] = useState<DiscoveredLanHost[]>([]);
  const scanAbortRef = useRef<AbortController | null>(null);

  const wifiStatus = getWifiStatus();

  const runScan = useCallback(async () => {
    scanAbortRef.current?.abort();
    const ctrl = new AbortController();
    scanAbortRef.current = ctrl;
    setScanning(true);
    setDiscovered([]);

    try {
      await scanLocalWifiNetwork({
        signal: ctrl.signal,
        onProgress: (prog) => {
          if (!ctrl.signal.aborted) setScanProgress(prog);
        },
        onFound: (foundHost) => {
          if (!ctrl.signal.aborted) {
            setDiscovered((prev) =>
              prev.some((x) => x.id === foundHost.id) ? prev : [...prev, foundHost]
            );
          }
        },
      });
    } finally {
      if (!ctrl.signal.aborted) {
        setScanning(false);
      }
    }
  }, []);

  useEffect(() => {
    runScan();
    return () => {
      scanAbortRef.current?.abort();
    };
  }, [runScan]);

  const handleProtocolChange = (p: NetworkConnection['protocol']) => {
    setProtocol(p);
    const match = PROTOCOLS.find((item) => item.id === p);
    if (match) setPort(match.defaultPort);
  };

  const handleSelectDiscovered = (item: DiscoveredLanHost) => {
    setProtocol(item.protocol);
    setName(item.name);
    setHost(item.host);
    setPort(String(item.port));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!host.trim()) return;
    setSaving(true);
    try {
      await onAddConnection({
        id: `net-${crypto.randomUUID()}`,
        name:
          name.trim() ||
          (protocol === 'Wi-Fi (LAN)'
            ? `Wi-Fi · ${host.trim()}`
            : `${protocol} ${host.trim()}`),
        protocol,
        host: host.trim(),
        port: Number.parseInt(port, 10) || 8765,
        username: username.trim() || 'invité',
        password: password || undefined,
        connected: true,
        lastSyncedAt: Date.now(),
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 shrink-0">
          <div className="flex items-center gap-2.5">
            {protocol === 'Wi-Fi (LAN)' ? (
              <Wifi className="w-5 h-5 text-sky-600" />
            ) : (
              <Server className="w-5 h-5 text-sky-600" />
            )}
            <h2 className="text-base font-semibold text-slate-900">
              {protocol === 'Wi-Fi (LAN)'
                ? 'Connexion Réseau local (Wi-Fi)'
                : 'Nouvel emplacement réseau'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center rounded-full text-slate-500 hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 overflow-y-auto">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl overflow-x-auto">
            {PROTOCOLS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => handleProtocolChange(p.id)}
                className={`flex-1 h-9 px-2 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                  protocol === p.id
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="rounded-xl bg-sky-50 border border-sky-100 p-3 text-xs text-slate-700 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="font-semibold text-sky-900">
                  {wifiStatus.connectionType}
                  {scanProgress?.subnet ? ` · ${scanProgress.subnet}.x` : ''}
                </p>
                <p className="text-[11px] text-sky-800/80">
                  {scanning
                    ? `Recherche des appareils sur le Wi-Fi (${scanProgress?.scanned ?? 0}/${scanProgress?.total ?? 0})...`
                    : discovered.length > 0
                    ? `${discovered.length} appareil(s) / partage(s) détecté(s)`
                    : 'Aucun partage détecté automatiquement — saisissez l’IP ci-dessous'}
                </p>
              </div>
              <button
                type="button"
                onClick={runScan}
                disabled={scanning}
                className="h-8 px-2.5 rounded-lg bg-white border border-sky-200 text-sky-700 font-semibold flex items-center gap-1 hover:bg-sky-100 disabled:opacity-60 shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
                {scanning ? 'Scan...' : 'Scanner'}
              </button>
            </div>

            {discovered.length > 0 && (
              <div className="space-y-1.5 pt-1 max-h-40 overflow-y-auto">
                {discovered.map((item) => {
                  const selected = host === item.host && port === String(item.port);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleSelectDiscovered(item)}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border text-left transition-colors ${
                        selected
                          ? 'bg-white border-sky-500 ring-1 ring-sky-500'
                          : 'bg-white/85 border-sky-200 hover:bg-white'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 truncate">{item.name}</p>
                        <p className="font-mono text-[11px] text-slate-500 truncate">
                          {item.protocol} · {item.host}:{item.port} · {item.latencyMs} ms
                        </p>
                      </div>
                      <CheckCircle2
                        className={`w-4 h-4 shrink-0 ${
                          selected ? 'text-sky-600' : 'text-emerald-600'
                        }`}
                      />
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Nom de l’appareil ou partage
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={
                  protocol === 'Wi-Fi (LAN)'
                    ? 'Ex : Téléphone / PC Wi-Fi'
                    : 'Ex : NAS / Serveur FTP'
                }
                className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="col-span-2">
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Adresse IP Wi-Fi / Hôte
                </label>
                <input
                  type="text"
                  required
                  value={host}
                  onChange={(e) => setHost(e.target.value)}
                  placeholder="192.168.1.25"
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Port
                </label>
                <input
                  type="number"
                  value={port}
                  onChange={(e) => setPort(e.target.value)}
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Nom d’utilisateur (optionnel)
                </label>
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="invité"
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Mot de passe (optionnel)
                </label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 h-11 rounded-xl border border-slate-200 text-slate-700 text-sm font-medium hover:bg-slate-50"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={saving || !host.trim()}
              className="flex-1 h-11 rounded-xl bg-sky-600 text-white text-sm font-semibold hover:bg-sky-700 disabled:opacity-50"
            >
              {saving ? 'Connexion...' : 'Connecter via Wi-Fi'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
