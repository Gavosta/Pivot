import React, { useState } from 'react';
import { Server, Wifi, X } from 'lucide-react';
import type { NetworkConnection } from '../types/files';
import { getWifiStatus } from '../services/lanWifiService';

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
  { id: 'Wi-Fi (LAN)', label: 'Wi-Fi (LAN)', defaultPort: '8080' },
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
    PROTOCOLS.find((p) => p.id === initialProtocol)?.defaultPort || '8080';

  const [name, setName] = useState('');
  const [protocol, setProtocol] =
    useState<NetworkConnection['protocol']>(initialProtocol);
  const [host, setHost] = useState('');
  const [port, setPort] = useState(defaultPort);
  const [username, setUsername] = useState('');
  const [saving, setSaving] = useState(false);

  const wifiStatus = getWifiStatus();

  const handleProtocolChange = (p: NetworkConnection['protocol']) => {
    setProtocol(p);
    const match = PROTOCOLS.find((item) => item.id === p);
    if (match) setPort(match.defaultPort);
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
        port: Number.parseInt(port, 10) || 8080,
        username: username.trim() || 'invité',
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
      <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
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

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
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

          {protocol === 'Wi-Fi (LAN)' && (
            <div className="rounded-xl bg-sky-50 border border-sky-100 p-3 text-xs text-slate-700 space-y-1">
              <p className="font-semibold text-sky-900">
                {wifiStatus.connectionType}
                {wifiStatus.effectiveType ? ` · ${wifiStatus.effectiveType.toUpperCase()}` : ''}
              </p>
              <p>
                Connectez-vous à un PC, Mac, NAS ou autre téléphone partageant des fichiers sur le même réseau Wi-Fi (ex. serveur local HTTP/WebDAV <code className="font-mono bg-white px-1 rounded">192.168.1.25</code>).
              </p>
            </div>
          )}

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
                    ? 'Ex : PC Bureau Wi-Fi'
                    : 'Ex : NAS Entreprise'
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
