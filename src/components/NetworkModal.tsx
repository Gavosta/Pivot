import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  ExternalLink,
  RefreshCw,
  Server,
  Smartphone,
  UserCheck,
  Wifi,
  X,
} from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import type { NetworkConnection } from '../types/files';
import {
  type DiscoveredLanHost,
  type LanScanProgress,
  getWifiStatus,
  isElectronDesktop,
  isTailscaleTarget,
  normalizeLanUrl,
  parseNetworkHostInput,
  scanLocalWifiNetwork,
} from '../services/lanWifiService';

interface NetworkModalProps {
  initialProtocol?: NetworkConnection['protocol'];
  initialHost?: string;
  initialName?: string;
  initialDiscoveredHosts?: DiscoveredLanHost[];
  initialLocalIp?: string | null;
  initialScanComplete?: boolean;
  savedConnections?: NetworkConnection[];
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
  { id: 'WebDAV', label: 'WebDAV', defaultPort: '5005' },
  { id: 'FTP', label: 'FTP', defaultPort: '21' },
  { id: 'SFTP', label: 'SFTP', defaultPort: '22' },
];

const HOME_PRESETS: Array<{
  label: string;
  protocol: NetworkConnection['protocol'];
  port: string;
  defaultName: string;
  defaultHost?: string;
  anonymous?: boolean;
}> = [
  {
    label: 'Localhost (anonyme)',
    protocol: 'Wi-Fi (LAN)',
    port: '8765',
    defaultName: 'Localhost',
    defaultHost: '127.0.0.1',
    anonymous: true,
  },
  {
    label: 'Appareil Pivot',
    protocol: 'Wi-Fi (LAN)',
    port: '8765',
    defaultName: 'Téléphone Pivot',
    anonymous: true,
  },
  {
    label: 'PC / Mac (SMB)',
    protocol: 'SMB',
    port: '445',
    defaultName: 'PC / Mac',
    anonymous: true,
  },
  {
    label: 'Tailscale (SMB)',
    protocol: 'SMB',
    port: '445',
    defaultName: 'Tailscale PC / NAS',
    anonymous: false,
  },
  {
    label: 'NAS Synology / QNAP',
    protocol: 'WebDAV',
    port: '5005',
    defaultName: 'NAS Maison',
    defaultHost: 'synology.local',
    anonymous: false,
  },
  {
    label: 'Box / Freebox',
    protocol: 'FTP',
    port: '21',
    defaultName: 'Box Internet',
    defaultHost: 'mafreebox.freebox.fr',
    anonymous: true,
  },
];

export const NetworkModal: React.FC<NetworkModalProps> = ({
  initialProtocol = 'Wi-Fi (LAN)',
  initialHost = '',
  initialName = '',
  initialDiscoveredHosts = [],
  initialLocalIp = null,
  initialScanComplete = false,
  savedConnections = [],
  onClose,
  onAddConnection,
}) => {
  const defaultPort =
    PROTOCOLS.find((p) => p.id === initialProtocol)?.defaultPort || '8765';

  const DRAFT_KEY = 'pivot_network_modal_draft_v1';
  const loadDraft = () => {
    try {
      const raw = sessionStorage.getItem(DRAFT_KEY);
      if (!raw) return null;
      return JSON.parse(raw) as Partial<{
        name: string;
        protocol: NetworkConnection['protocol'];
        host: string;
        port: string;
        anonymous: boolean;
        shareName: string;
        selectedPresetLabel: string | null;
      }>;
    } catch {
      return null;
    }
  };
  const savedDraft = useRef(initialHost ? null : loadDraft()).current;

  const [name, setName] = useState(initialName || savedDraft?.name || '');
  const [protocol, setProtocol] =
    useState<NetworkConnection['protocol']>(
      savedDraft?.protocol || initialProtocol
    );
  const [host, setHost] = useState(initialHost || savedDraft?.host || '');
  const [port, setPort] = useState(savedDraft?.port || defaultPort);
  const [anonymous, setAnonymous] = useState(
    typeof savedDraft?.anonymous === 'boolean' ? savedDraft.anonymous : true
  );
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [shareName, setShareName] = useState(savedDraft?.shareName || '');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [selectedPresetLabel, setSelectedPresetLabel] = useState<string | null>(
    savedDraft?.selectedPresetLabel ?? null
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const hostInputRef = useRef<HTMLInputElement | null>(null);
  const hostValueRef = useRef<string>(initialHost || savedDraft?.host || '');

  const clearDraft = useCallback(() => {
    try {
      sessionStorage.removeItem(DRAFT_KEY);
    } catch {
      // Ignore storage errors
    }
  }, []);

  useEffect(() => {
    try {
      sessionStorage.setItem(
        DRAFT_KEY,
        JSON.stringify({
          name,
          protocol,
          host: hostValueRef.current || host,
          port,
          anonymous,
          shareName,
          selectedPresetLabel,
        })
      );
    } catch {
      // Ignore storage errors
    }
  }, [name, protocol, host, port, anonymous, shareName, selectedPresetLabel]);

  const applyHostProgrammatically = useCallback((nextVal: string) => {
    hostValueRef.current = nextVal;
    if (hostInputRef.current && hostInputRef.current.value !== nextVal) {
      hostInputRef.current.value = nextVal;
    }
    setHost(nextVal);
  }, []);

  const preserveLiveDomHost = useCallback(() => {
    const domVal = hostInputRef.current?.value;
    if (typeof domVal === 'string' && domVal.length > 0 && domVal !== hostValueRef.current) {
      hostValueRef.current = domVal;
      setHost(domVal);
    }
  }, []);

  const handleClose = useCallback(() => {
    clearDraft();
    onClose();
  }, [clearDraft, onClose]);

  const [scanning, setScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState<LanScanProgress | null>(
    initialLocalIp
      ? {
          scanned: initialScanComplete ? 254 : 0,
          total: 254,
          localIp: initialLocalIp,
          subnet: initialLocalIp.split('.').slice(0, 3).join('.'),
          mixedContentRestricted: false,
        }
      : null
  );
  const [discovered, setDiscovered] = useState<DiscoveredLanHost[]>(
    () => initialDiscoveredHosts.filter((item) => item.shareAvailable !== false)
  );
  const scanAbortRef = useRef<AbortController | null>(null);

  const wifiStatus = getWifiStatus();

  const runScan = useCallback(
    async (clearExisting = true) => {
      scanAbortRef.current?.abort();
      const ctrl = new AbortController();
      scanAbortRef.current = ctrl;
      setScanning(true);
      if (clearExisting) {
        setDiscovered([]);
      }

      try {
        await scanLocalWifiNetwork({
          savedConnections,
          signal: ctrl.signal,
          onProgress: (prog) => {
            if (!ctrl.signal.aborted) setScanProgress(prog);
          },
          onFound: (foundHost) => {
            if (!ctrl.signal.aborted && foundHost.shareAvailable !== false) {
              setDiscovered((prev) => {
                let base = prev;
                if (foundHost.shareAvailable !== false) {
                  base = prev.filter((x) => x.id !== `${foundHost.host}:0`);
                } else if (
                  prev.some(
                    (x) =>
                      x.host === foundHost.host && x.shareAvailable !== false
                  )
                ) {
                  return prev;
                }
                const idx = base.findIndex((x) => x.id === foundHost.id);
                if (idx >= 0) {
                  const next = [...base];
                  next[idx] = foundHost;
                  return next;
                }
                return [...base, foundHost];
              });
            }
          },
        });
      } finally {
        if (!ctrl.signal.aborted) {
          setScanning(false);
        }
      }
    },
    [savedConnections]
  );

  useEffect(() => {
    return () => {
      scanAbortRef.current?.abort();
    };
  }, []);

  const handleProtocolChange = (p: NetworkConnection['protocol']) => {
    preserveLiveDomHost();
    setProtocol(p);
    setSelectedPresetLabel(null);
    setFormError(null);
    const match = PROTOCOLS.find((item) => item.id === p);
    if (match) setPort(match.defaultPort);
  };

  const handleSelectDiscovered = (item: DiscoveredLanHost) => {
    setName(item.name);
    applyHostProgrammatically(item.host);
    if (item.shareAvailable === false) {
      if (item.deviceType === 'mobile') {
        setProtocol('Wi-Fi (LAN)');
        setPort('8765');
      } else if (protocol === 'Wi-Fi (LAN)') {
        setProtocol('SMB');
        setPort('445');
      }
      return;
    }
    setProtocol(item.protocol);
    setPort(String(item.port));
  };

  const handleQuickConnectDiscovered = async (item: DiscoveredLanHost) => {
    setSaving(true);
    setFormError(null);
    try {
      await onAddConnection({
        id: `net-${crypto.randomUUID()}`,
        name: item.name,
        protocol: item.protocol,
        host: item.host,
        port: item.port,
        username: anonymous ? 'anonymous' : username.trim() || 'anonymous',
        password: anonymous ? undefined : password || undefined,
        anonymous,
        connected: true,
        lastSyncedAt: Date.now(),
      });
      clearDraft();
      onClose();
    } catch (err) {
      setFormError(
        err instanceof Error
          ? err.message
          : 'Impossible d’enregistrer cette connexion.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleApplyPreset = (preset: (typeof HOME_PRESETS)[number]) => {
    preserveLiveDomHost();
    setSelectedPresetLabel(preset.label);
    setFormError(null);
    setProtocol(preset.protocol);
    setPort(preset.port);
    setName(preset.defaultName);
    if (preset.defaultHost) {
      applyHostProgrammatically(preset.defaultHost);
    }
    if (typeof preset.anonymous === 'boolean') {
      setAnonymous(preset.anonymous);
    }
  };

  const handleToggleAnonymous = (checked: boolean) => {
    preserveLiveDomHost();
    setFormError(null);
    setAnonymous(checked);
  };

  const handleHostChange = (val: string) => {
    hostValueRef.current = val;
    setHost(val);
    setFormError(null);
    const trimmed = val.trim();
    const lower = trimmed.toLowerCase();
    if (lower === 'localhost' || lower === '127.0.0.1') {
      setAnonymous(true);
      return;
    }
    // Auto-detect full pasted URL or UNC path (e.g. smb://100.x.y.z/Share, \\100.x.y.z\Share, https://pc.ts.net)
    if (
      trimmed.startsWith('\\\\') ||
      /^(smb|cifs|ftp|ftps|sftp|https?):\/\//i.test(trimmed)
    ) {
      const parsed = parseNetworkHostInput(trimmed, protocol);
      if (parsed.protocol && parsed.protocol !== protocol) {
        setProtocol(parsed.protocol);
      }
      if (parsed.port) {
        setPort(String(parsed.port));
      }
      if (parsed.shareName && !shareName.trim()) {
        setShareName(parsed.shareName);
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const rawHost = (
      hostInputRef.current?.value ||
      hostValueRef.current ||
      host
    ).trim();
    if (!rawHost) {
      setFormError('Veuillez saisir une adresse IP ou un nom de serveur.');
      hostInputRef.current?.focus();
      return;
    }
    setSaving(true);
    try {
      const parsed = parseNetworkHostInput(
        rawHost,
        protocol,
        Number.parseInt(port, 10) || undefined
      );
      const effectiveProtocol = parsed.protocol || protocol;
      const cleanHost = (parsed.host || rawHost).trim();
      const effectivePort =
        parsed.port ||
        Number.parseInt(port, 10) ||
        Number.parseInt(
          PROTOCOLS.find((p) => p.id === effectiveProtocol)?.defaultPort || defaultPort,
          10
        ) ||
        8765;
      const effectiveShare =
        effectiveProtocol === 'SMB'
          ? (shareName.trim() || parsed.shareName || '').trim() || undefined
          : undefined;
      const displayHostLabel = cleanHost.replace(/^https?:\/\//i, '').split('/')[0] || cleanHost;
      const isAnon = anonymous || (!username.trim() && !password);
      await onAddConnection({
        id: `net-${crypto.randomUUID()}`,
        name:
          name.trim() ||
          (displayHostLabel === 'localhost' || displayHostLabel === '127.0.0.1'
            ? `Localhost · ${displayHostLabel}`
            : effectiveProtocol === 'Wi-Fi (LAN)'
            ? `Wi-Fi · ${displayHostLabel}`
            : `${effectiveProtocol} · ${displayHostLabel}`),
        protocol: effectiveProtocol,
        host: cleanHost,
        port: effectivePort,
        username: isAnon ? 'anonymous' : username.trim(),
        password: isAnon ? undefined : password || undefined,
        anonymous: isAnon,
        shareName: effectiveShare,
        connected: true,
        lastSyncedAt: Date.now(),
      });
      clearDraft();
      onClose();
    } catch (err) {
      setFormError(
        err instanceof Error
          ? err.message
          : 'Impossible d’enregistrer cette connexion.'
      );
    } finally {
      setSaving(false);
    }
  };

  const trimmedHost = host.trim();
  const isLocalhostHost =
    trimmedHost.toLowerCase() === 'localhost' || trimmedHost === '127.0.0.1';
  const isTailscaleMode =
    selectedPresetLabel === 'Tailscale (SMB)' || isTailscaleTarget(trimmedHost);
  const isWebBrowserOnly =
    !Capacitor.isNativePlatform() && !isElectronDesktop();
  const parsedPort = Number.parseInt(port, 10) || 80;
  const webPortalUrl =
    trimmedHost && protocol !== 'SMB' && protocol !== 'FTP' && protocol !== 'SFTP'
      ? normalizeLanUrl(trimmedHost, parsedPort)
      : null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 shrink-0">
          <div className="flex items-center gap-2.5">
            {protocol === 'Wi-Fi (LAN)' ? (
              <Wifi className="w-5 h-5 text-sky-600" />
            ) : (
              <Server className="w-5 h-5 text-sky-600" />
            )}
            <h2 className="text-base font-semibold text-slate-900">
              {protocol === 'Wi-Fi (LAN)'
                ? 'Appareils & Serveurs Wi-Fi'
                : 'Connecter un serveur maison'}
            </h2>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Fermer"
            className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center rounded-full text-slate-500 hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate autoComplete="off" className="flex flex-col flex-1 min-h-0">
          <div className="p-5 space-y-4 overflow-y-auto flex-1">
          {/* Discovered Wi-Fi Devices & Home Servers */}
          <div className="rounded-xl bg-sky-50 border border-sky-100 p-3.5 text-xs text-slate-700 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="font-semibold text-sky-900 truncate">
                  {wifiStatus.connectionType}
                  {scanProgress?.localIp ? ` · ${scanProgress.localIp}` : ''}
                </p>
                <p className="text-[11px] text-sky-800/80">
                  {scanning
                    ? `Recherche sur le Wi-Fi (${scanProgress?.scanned ?? 0}/${scanProgress?.total ?? 254})...`
                    : discovered.length > 0
                    ? `${discovered.length} appareil(s) prêt(s) sur votre Wi-Fi`
                    : scanProgress?.mixedContentRestricted
                    ? 'Aperçu navigateur HTTPS : utilisez l’APK Android pour le scan Wi-Fi complet.'
                    : scanProgress === null
                    ? 'Appuyez sur « Scanner » pour rechercher vos appareils et serveurs de fichiers sur le Wi-Fi.'
                    : 'Aucun appareil trouvé — vérifiez que les deux appareils sont sur le même Wi-Fi ou utilisez les modèles ci-dessous.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => runScan(true)}
                disabled={scanning}
                className="h-9 px-3 rounded-lg bg-white border border-sky-200 text-sky-700 font-semibold flex items-center gap-1.5 hover:bg-sky-100 disabled:opacity-60 shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
                {scanning ? 'Scan...' : 'Scanner'}
              </button>
            </div>

            {discovered.length > 0 && (
              <div className="space-y-2 pt-1 max-h-48 overflow-y-auto">
                {[...discovered]
                  .sort((a, b) => {
                    const aMatch = a.protocol === protocol ? 0 : 1;
                    const bMatch = b.protocol === protocol ? 0 : 1;
                    if (aMatch !== bMatch) return aMatch - bMatch;
                    return a.latencyMs - b.latencyMs;
                  })
                  .map((item) => {
                  const selected = host === item.host && port === String(item.port);
                  return (
                    <div
                      key={item.id}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl border transition-colors ${
                        selected
                          ? 'bg-white border-sky-500 ring-1 ring-sky-500'
                          : 'bg-white border-sky-200'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleSelectDiscovered(item)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          {item.deviceType === 'mobile' && (
                            <Smartphone className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          )}
                          <p className="text-xs font-semibold text-slate-900 truncate leading-tight">
                            {item.name}
                          </p>
                          {item.deviceType === 'mobile' ? (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[9.5px] font-semibold shrink-0 leading-none">
                              Mobile Wi-Fi
                            </span>
                          ) : null}
                        </div>
                        <p className="font-mono text-[10.5px] text-slate-500 truncate leading-tight mt-0.5">
                          {`${item.protocol} · ${item.host}:${item.port} · ${item.latencyMs} ms`}
                        </p>
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => handleQuickConnectDiscovered(item)}
                        className="h-7 px-2.5 rounded-lg bg-sky-600 text-white hover:bg-sky-700 text-[11px] font-semibold shrink-0 disabled:opacity-60"
                      >
                        Connecter
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Quick Home Server Presets */}
          <div className="space-y-1.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Serveurs maison &amp; localhost rapides
            </p>
            <div className="grid grid-cols-2 gap-2">
              {HOME_PRESETS.map((preset) => {
                const active = selectedPresetLabel
                  ? selectedPresetLabel === preset.label
                  : protocol === preset.protocol &&
                    port === preset.port &&
                    preset.label !== 'Tailscale (SMB)' &&
                    (!preset.defaultHost || host === preset.defaultHost);
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => handleApplyPreset(preset)}
                    className={`h-9 px-3 rounded-xl border text-xs font-semibold text-left truncate transition-colors ${
                      active
                        ? 'border-sky-500 bg-sky-50 text-sky-900'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>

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

          <div className="space-y-3">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-medium text-slate-600">
                  Adresse IP ou nom du serveur
                </label>
                {!isLocalhostHost && (
                  <button
                    type="button"
                    onClick={() => {
                      applyHostProgrammatically('localhost');
                      setAnonymous(true);
                      if (!name.trim()) setName('Localhost');
                    }}
                    className="text-[11px] font-semibold text-sky-600 hover:text-sky-700"
                  >
                    Utiliser localhost
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <input
                  ref={hostInputRef}
                  id="pivot-network-host"
                  name="pivot-network-host"
                  type="text"
                  inputMode="url"
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  data-lpignore="true"
                  data-1p-ignore="true"
                  data-bwignore="true"
                  defaultValue={initialHost || savedDraft?.host || ''}
                  onChange={(e) => handleHostChange(e.currentTarget.value)}
                  onInput={(e) => handleHostChange(e.currentTarget.value)}
                  onCompositionEnd={(e) => handleHostChange(e.currentTarget.value)}
                  onKeyUp={(e) => handleHostChange(e.currentTarget.value)}
                  onBlur={(e) => handleHostChange(e.currentTarget.value)}
                  onPaste={() => {
                    window.setTimeout(() => {
                      if (hostInputRef.current) {
                        handleHostChange(hostInputRef.current.value);
                      }
                    }, 0);
                  }}
                  placeholder="Ex : 192.168.1.25, 100.x.y.z ou mon-pc.ts.net"
                  className="flex-1 h-11 px-3.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
                {webPortalUrl && (
                  <a
                    href={webPortalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="Ouvrir la page de connexion du serveur"
                    className="h-11 px-3 rounded-xl border border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100 text-xs font-semibold flex items-center gap-1.5 shrink-0"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Page web
                  </a>
                )}
              </div>
              {isTailscaleMode && (
                <div className="mt-2 rounded-xl border border-indigo-200 bg-indigo-50/80 p-3 text-[11px] leading-relaxed text-indigo-950 space-y-2">
                  <p className="font-semibold text-indigo-900">
                    Connexion via Tailscale ({trimmedHost || '100.x.y.z'})
                  </p>
                  <p>
                    Assurez-vous que Tailscale VPN est actif sur les deux appareils. Choisissez le bon protocole selon le partage actif sur la machine cible :
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        preserveLiveDomHost();
                        setProtocol('Wi-Fi (LAN)');
                        setPort('8765');
                        setAnonymous(true);
                        if (!name.trim() || name === 'Tailscale PC / NAS') {
                          setName('Tailscale Pivot');
                        }
                      }}
                      className={`px-2.5 py-1 rounded-lg border font-semibold transition-colors ${
                        protocol === 'Wi-Fi (LAN)' && port === '8765'
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-white text-indigo-800 border-indigo-200 hover:bg-indigo-100'
                      }`}
                    >
                      Appareil Pivot (8765)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        preserveLiveDomHost();
                        setProtocol('SMB');
                        setPort('445');
                        if (!name.trim() || name === 'Tailscale Pivot') {
                          setName('Tailscale PC / NAS');
                        }
                      }}
                      className={`px-2.5 py-1 rounded-lg border font-semibold transition-colors ${
                        protocol === 'SMB'
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-white text-indigo-800 border-indigo-200 hover:bg-indigo-100'
                      }`}
                    >
                      PC / NAS SMB (445)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        preserveLiveDomHost();
                        setProtocol('WebDAV');
                        setPort('5005');
                      }}
                      className={`px-2.5 py-1 rounded-lg border font-semibold transition-colors ${
                        protocol === 'WebDAV'
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-white text-indigo-800 border-indigo-200 hover:bg-indigo-100'
                      }`}
                    >
                      WebDAV (5005)
                    </button>
                  </div>
                  {protocol === 'SMB' && (
                    <p className="text-indigo-900/90">
                      Windows 10/11 : le pare-feu bloque souvent le port <strong>445</strong> sur l’interface Tailscale (« réseau public »), et l’accès anonyme SMB est désactivé par défaut — utilisez votre compte Windows (mot de passe, pas code PIN) si la connexion est refusée.
                    </p>
                  )}
                  {protocol === 'SMB' && isWebBrowserOnly && (
                    <p className="font-semibold text-amber-800">
                      Navigateur web détecté : SMB (445) fonctionne uniquement dans l’application Android (APK) ou Windows Pivot.
                    </p>
                  )}
                </div>
              )}
            </div>

            {protocol === 'SMB' && (
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Dossier partagé SMB (optionnel)
                </label>
                <input
                  type="text"
                  name="pivot-smb-share"
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={shareName}
                  onChange={(e) => setShareName(e.target.value)}
                  placeholder="Laisser vide pour lister tous les partages (ex : Public)"
                  className="w-full h-10 px-3.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>
            )}

            {/* Anonymous connection toggle (especially for localhost, LAN, SMB & FTP) */}
            <label className="flex items-center justify-between gap-3 p-3 rounded-xl border border-slate-200 bg-slate-50/70 cursor-pointer select-none">
              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                    anonymous
                      ? 'bg-emerald-100 text-emerald-700'
                      : 'bg-slate-200 text-slate-600'
                  }`}
                >
                  <UserCheck className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900">
                    Connexion anonyme {isLocalhostHost ? '(localhost)' : ''}
                  </p>
                  <p className="text-[11px] text-slate-500 truncate">
                    {anonymous
                      ? 'Accès invité sans identifiant ni mot de passe'
                      : 'Utiliser un identifiant et mot de passe'}
                  </p>
                </div>
              </div>
              <input
                type="checkbox"
                checked={anonymous}
                onChange={(e) => handleToggleAnonymous(e.target.checked)}
                className="w-4 h-4 accent-sky-600 rounded shrink-0"
              />
            </label>

            {protocol === 'SMB' && anonymous && (
              <p className="text-[11px] text-slate-500 px-1 -mt-1.5">
                Windows 10/11 : si un identifiant est réclamé malgré tout, désactivez « Partage protégé par mot de passe » dans les paramètres de partage avancés du PC.
              </p>
            )}

            {!anonymous && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Identifiant compte
                  </label>
                  <input
                    type="text"
                    name="pivot-net-user"
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    data-lpignore="true"
                    data-1p-ignore="true"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Ex : admin ou WORKGROUP\\user"
                    className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Mot de passe
                  </label>
                  <input
                    type="password"
                    name="pivot-net-pass"
                    autoComplete="new-password"
                    data-lpignore="true"
                    data-1p-ignore="true"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                preserveLiveDomHost();
                setShowAdvanced((v) => !v);
              }}
              className="w-full flex items-center justify-between px-3 py-2 rounded-xl border border-slate-200 bg-slate-50/80 text-xs font-medium text-slate-600 hover:bg-slate-100"
            >
              <span>Nom affiché &amp; options avancées</span>
              {showAdvanced ? (
                <ChevronUp className="w-4 h-4" />
              ) : (
                <ChevronDown className="w-4 h-4" />
              )}
            </button>

            {showAdvanced && (
              <div className="grid grid-cols-3 gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="col-span-2">
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Nom affiché dans Pivot
                  </label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Ex : NAS Maison"
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Port (auto : {defaultPort})
                  </label>
                  <input
                    type="number"
                    value={port}
                    onChange={(e) => {
                      setPort(e.target.value);
                      setSelectedPresetLabel(null);
                    }}
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                </div>
              </div>
            )}

            {formError && (
              <div
                role="alert"
                className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800"
              >
                {formError}
              </div>
            )}
          </div>
          </div>

          <div className="flex items-center gap-3 px-5 py-3.5 border-t border-slate-100 bg-white shrink-0">
            <button
              type="button"
              onClick={handleClose}
              className="flex-1 h-11 rounded-xl border border-slate-200 text-slate-700 text-sm font-medium hover:bg-slate-50"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={saving}
              className={`flex-1 h-11 rounded-xl bg-sky-600 text-white text-sm font-semibold hover:bg-sky-700 active:bg-sky-800 disabled:opacity-50 ${
                !trimmedHost ? 'opacity-85' : ''
              }`}
            >
              {saving ? 'Connexion...' : `Connecter (${protocol})`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
