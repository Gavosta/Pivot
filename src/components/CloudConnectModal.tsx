import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Cloud,
  Copy,
  ExternalLink,
  KeyRound,
  Lock,
  Server,
  Smartphone,
  X,
} from 'lucide-react';
import type { CloudAccount, CloudProviderId } from '../types/files';
import {
  CLOUD_PROVIDERS,
  type ServerOAuthPublicConfig,
  fetchServerOAuthConfig,
  getCloudProviderMeta,
  getSuggestedOAuthRedirectUri,
  pollGoogleDeviceCode,
  pollOneDriveDeviceCode,
  runDropboxOAuthPkce,
  runGoogleOAuthPopup,
  runOneDriveOAuthPkce,
  startGoogleDeviceCode,
  startOneDriveDeviceCode,
  verifyAndNormalizeCloudAccount,
} from '../services/cloudStorageService';

interface ActiveDeviceCodeState {
  provider: 'google-drive' | 'onedrive';
  deviceCode: string;
  userCode: string;
  verificationUrl: string;
  expiresIn: number;
  interval: number;
}

interface CloudConnectModalProps {
  initialProvider?: CloudProviderId;
  reconnectAccount?: CloudAccount | null;
  existingGoogleToken?: string | null;
  existingGoogleEmail?: string | null;
  onGoogleSessionCreated?: (session: {
    accessToken: string;
    email?: string;
    displayName?: string;
  }) => void;
  onClose: () => void;
  onSaveAccount: (account: CloudAccount) => void;
}

export const CloudConnectModal: React.FC<CloudConnectModalProps> = ({
  initialProvider = 'google-drive',
  reconnectAccount = null,
  existingGoogleToken,
  existingGoogleEmail,
  onGoogleSessionCreated,
  onClose,
  onSaveAccount,
}) => {
  const startProvider = reconnectAccount?.provider || initialProvider;
  const [provider, setProvider] = useState<CloudProviderId>(startProvider);
  const meta = getCloudProviderMeta(provider);

  const [serverOAuthConfig, setServerOAuthConfig] =
    useState<ServerOAuthPublicConfig | null>(null);

  const [name, setName] = useState(
    reconnectAccount?.name || getCloudProviderMeta(startProvider).shortLabel
  );
  const [serverUrl, setServerUrl] = useState(
    reconnectAccount?.serverUrl || getCloudProviderMeta(startProvider).defaultUrl || ''
  );
  const [username, setUsername] = useState(reconnectAccount?.username || '');
  const [password, setPassword] = useState(reconnectAccount?.password || '');
  const [clientId, setClientId] = useState(reconnectAccount?.clientId || '');
  const [accessToken, setAccessToken] = useState(
    startProvider === 'google-drive' && existingGoogleToken
      ? existingGoogleToken
      : reconnectAccount?.accessToken || ''
  );

  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedRedirect, setCopiedRedirect] = useState(false);
  const [copiedDeviceCode, setCopiedDeviceCode] = useState(false);
  const [deviceCodeState, setDeviceCodeState] =
    useState<ActiveDeviceCodeState | null>(null);
  const devicePollTimerRef = useRef<number | null>(null);

  const stopDevicePolling = () => {
    if (devicePollTimerRef.current !== null) {
      window.clearInterval(devicePollTimerRef.current);
      devicePollTimerRef.current = null;
    }
    setDeviceCodeState(null);
  };

  useEffect(() => {
    fetchServerOAuthConfig().then((cfg) => {
      setServerOAuthConfig(cfg);
      if (!reconnectAccount?.clientId) {
        if (startProvider === 'google-drive' && cfg.googleClientId) {
          setClientId(cfg.googleClientId);
        } else if (startProvider === 'onedrive' && cfg.onedriveClientId) {
          setClientId(cfg.onedriveClientId);
        } else if (startProvider === 'dropbox' && cfg.dropboxAppKey) {
          setClientId(cfg.dropboxAppKey);
        }
      }
    });
    return () => {
      if (devicePollTimerRef.current !== null) {
        window.clearInterval(devicePollTimerRef.current);
        devicePollTimerRef.current = null;
      }
    };
  }, [reconnectAccount?.clientId, startProvider]);

  const handleSelectProvider = (nextId: CloudProviderId) => {
    stopDevicePolling();
    const nextMeta = getCloudProviderMeta(nextId);
    setProvider(nextId);
    setName(nextMeta.shortLabel);
    setServerUrl(nextMeta.defaultUrl || '');
    setError(null);
    if (nextId === 'google-drive' && existingGoogleToken) {
      setAccessToken(existingGoogleToken);
    } else {
      setAccessToken('');
    }
    if (nextId === 'google-drive') {
      setClientId(serverOAuthConfig?.googleClientId || '');
    } else if (nextId === 'onedrive') {
      setClientId(serverOAuthConfig?.onedriveClientId || '');
    } else if (nextId === 'dropbox') {
      setClientId(serverOAuthConfig?.dropboxAppKey || '');
    } else {
      setClientId('');
    }
  };

  const buildAccountId = () => reconnectAccount?.id || `cloud-${crypto.randomUUID()}`;

  const handleOAuthPopup = async () => {
    stopDevicePolling();
    setError(null);
    setConnecting(true);
    try {
      if (provider === 'google-drive') {
        const res = await runGoogleOAuthPopup(
          clientId,
          Boolean(serverOAuthConfig?.googleHasSecret)
        );
        const account: CloudAccount = {
          id: buildAccountId(),
          provider: 'google-drive',
          name:
            name.trim() ||
            (res.displayName ? `Google Drive · ${res.displayName}` : 'Google Drive'),
          clientId: clientId.trim(),
          accessToken: res.accessToken,
          refreshToken: res.refreshToken,
          expiresAt: Date.now() + res.expiresIn * 1000,
          email: res.email || existingGoogleEmail || undefined,
          createdAt: reconnectAccount?.createdAt || Date.now(),
          lastSyncedAt: Date.now(),
        };
        const verified = await verifyAndNormalizeCloudAccount(account);
        onGoogleSessionCreated?.({
          accessToken: res.accessToken,
          email: res.email,
          displayName: res.displayName,
        });
        onSaveAccount(verified.account);
        onClose();
        return;
      }

      if (provider === 'onedrive') {
        const res = await runOneDriveOAuthPkce(clientId);
        const account: CloudAccount = {
          id: buildAccountId(),
          provider: 'onedrive',
          name:
            name.trim() ||
            (res.displayName ? `OneDrive · ${res.displayName}` : 'Microsoft OneDrive'),
          clientId: clientId.trim(),
          accessToken: res.accessToken,
          refreshToken: res.refreshToken,
          expiresAt: Date.now() + res.expiresIn * 1000,
          email: res.email,
          createdAt: reconnectAccount?.createdAt || Date.now(),
          lastSyncedAt: Date.now(),
        };
        const verified = await verifyAndNormalizeCloudAccount(account);
        onSaveAccount(verified.account);
        onClose();
        return;
      }

      if (provider === 'dropbox') {
        const res = await runDropboxOAuthPkce(clientId);
        const account: CloudAccount = {
          id: buildAccountId(),
          provider: 'dropbox',
          name: name.trim() || 'Dropbox',
          clientId: clientId.trim(),
          accessToken: res.accessToken,
          refreshToken: res.refreshToken,
          expiresAt: Date.now() + res.expiresIn * 1000,
          email: res.email,
          createdAt: reconnectAccount?.createdAt || Date.now(),
          lastSyncedAt: Date.now(),
        };
        const verified = await verifyAndNormalizeCloudAccount(account);
        onSaveAccount(verified.account);
        onClose();
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Erreur de connexion au service Cloud.'
      );
    } finally {
      setConnecting(false);
    }
  };

  const handleStartDeviceFlow = async () => {
    if (provider !== 'google-drive' && provider !== 'onedrive') return;
    stopDevicePolling();
    setError(null);
    setConnecting(true);
    const activeProvider = provider;
    const cleanClientId = clientId.trim();

    try {
      const info: ActiveDeviceCodeState =
        activeProvider === 'google-drive'
          ? {
              provider: 'google-drive',
              ...(await startGoogleDeviceCode(cleanClientId)),
            }
          : {
              provider: 'onedrive',
              deviceCode: (await startOneDriveDeviceCode(cleanClientId)).deviceCode,
              userCode: '',
              verificationUrl: '',
              expiresIn: 600,
              interval: 5,
            };

      if (activeProvider === 'onedrive') {
        const msInfo = await startOneDriveDeviceCode(cleanClientId);
        info.deviceCode = msInfo.deviceCode;
        info.userCode = msInfo.userCode;
        info.verificationUrl = msInfo.verificationUri;
        info.expiresIn = msInfo.expiresIn;
        info.interval = msInfo.interval;
      }

      setDeviceCodeState(info);
      setConnecting(false);

      const pollMs = Math.max(3000, (info.interval || 5) * 1000);
      const deadline = Date.now() + (info.expiresIn || 600) * 1000;

      devicePollTimerRef.current = window.setInterval(async () => {
        if (Date.now() > deadline) {
          stopDevicePolling();
          setError('Code expiré. Veuillez relancer la demande.');
          return;
        }
        try {
          const status =
            activeProvider === 'google-drive'
              ? await pollGoogleDeviceCode(cleanClientId, info.deviceCode)
              : await pollOneDriveDeviceCode(cleanClientId, info.deviceCode);

          if (status.status === 'authorized') {
            stopDevicePolling();
            setConnecting(true);
            try {
              const account: CloudAccount = {
                id: buildAccountId(),
                provider: activeProvider,
                name:
                  name.trim() ||
                  (activeProvider === 'google-drive'
                    ? status.displayName
                      ? `Google Drive · ${status.displayName}`
                      : 'Google Drive'
                    : status.displayName
                    ? `OneDrive · ${status.displayName}`
                    : 'Microsoft OneDrive'),
                clientId: cleanClientId,
                accessToken: status.accessToken,
                refreshToken: status.refreshToken,
                expiresAt: Date.now() + status.expiresIn * 1000,
                email: status.email,
                createdAt: reconnectAccount?.createdAt || Date.now(),
                lastSyncedAt: Date.now(),
              };
              const verified = await verifyAndNormalizeCloudAccount(account);
              if (activeProvider === 'google-drive') {
                onGoogleSessionCreated?.({
                  accessToken: status.accessToken,
                  email: status.email,
                  displayName: status.displayName,
                });
              }
              onSaveAccount(verified.account);
              onClose();
            } catch (verifyErr) {
              setError(
                verifyErr instanceof Error
                  ? verifyErr.message
                  : 'Connexion impossible.'
              );
              setConnecting(false);
            }
          }
        } catch (pollErr) {
          stopDevicePolling();
          setError(
            pollErr instanceof Error
              ? pollErr.message
              : 'Authentification refusée.'
          );
        }
      }, pollMs);
    } catch (err) {
      setConnecting(false);
      setError(
        err instanceof Error
          ? err.message
          : 'Impossible de démarrer la connexion par code.'
      );
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    stopDevicePolling();
    setError(null);
    setConnecting(true);
    try {
      const cleanToken = accessToken.trim();
      const account: CloudAccount = {
        id: buildAccountId(),
        provider,
        name: name.trim() || meta.shortLabel,
        serverUrl: meta.authKind === 'webdav' ? serverUrl.trim() : undefined,
        username: meta.authKind === 'webdav' ? username.trim() : undefined,
        password: meta.authKind === 'webdav' ? password : undefined,
        accessToken: meta.authKind !== 'webdav' ? cleanToken : undefined,
        clientId: clientId.trim() || undefined,
        email:
          provider === 'google-drive'
            ? existingGoogleEmail || reconnectAccount?.email || undefined
            : reconnectAccount?.email,
        createdAt: reconnectAccount?.createdAt || Date.now(),
        lastSyncedAt: Date.now(),
      };

      const verified = await verifyAndNormalizeCloudAccount(account);
      if (provider === 'google-drive' && cleanToken) {
        onGoogleSessionCreated?.({
          accessToken: cleanToken,
          email: verified.account.email,
        });
      }
      onSaveAccount(verified.account);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connexion au Cloud impossible.');
    } finally {
      setConnecting(false);
    }
  };

  const redirectUri = getSuggestedOAuthRedirectUri();
  const isOAuthProvider =
    provider === 'google-drive' || provider === 'onedrive' || provider === 'dropbox';

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 shrink-0">
          <div className="flex items-center gap-2.5">
            <div
              className="w-9 h-9 rounded-xl text-white flex items-center justify-center shrink-0"
              style={{ backgroundColor: meta.color }}
            >
              <Cloud className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                {reconnectAccount ? 'Reconnecter le service Cloud' : 'Connecter un service Cloud'}
              </h2>
              <p className="text-xs text-slate-500 truncate">{meta.label}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="min-w-[40px] min-h-[40px] -mr-2 flex items-center justify-center rounded-full text-slate-500 hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 overflow-y-auto">
          {!reconnectAccount && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {CLOUD_PROVIDERS.map((p) => {
                const active = p.id === provider;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => handleSelectProvider(p.id)}
                    className={`px-2.5 py-2 rounded-xl border text-xs font-semibold text-left transition-all ${
                      active
                        ? 'border-sky-500 bg-sky-50 text-sky-900 ring-1 ring-sky-500'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span
                      className="inline-block w-2 h-2 rounded-full mr-1.5"
                      style={{ backgroundColor: p.color }}
                    />
                    {p.shortLabel}
                  </button>
                );
              })}
            </div>
          )}

          <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5">
            {meta.description}
          </p>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">
              Nom du compte dans Pivot
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={meta.shortLabel}
              className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
          </div>

          {meta.authKind === 'webdav' ? (
            <div className="space-y-3">
              {provider === 'pcloud' && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setServerUrl('https://ewebdav.pcloud.com')}
                    className={`flex-1 h-9 rounded-xl border text-xs font-semibold ${
                      serverUrl.includes('ewebdav')
                        ? 'border-emerald-500 bg-emerald-50 text-emerald-900'
                        : 'border-slate-200 bg-white text-slate-700'
                    }`}
                  >
                    Europe (ewebdav.pcloud.com)
                  </button>
                  <button
                    type="button"
                    onClick={() => setServerUrl('https://webdav.pcloud.com')}
                    className={`flex-1 h-9 rounded-xl border text-xs font-semibold ${
                      !serverUrl.includes('ewebdav')
                        ? 'border-emerald-500 bg-emerald-50 text-emerald-900'
                        : 'border-slate-200 bg-white text-slate-700'
                    }`}
                  >
                    USA (webdav.pcloud.com)
                  </button>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Adresse du serveur ({meta.shortLabel})
                </label>
                <div className="relative">
                  <Server className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                  <input
                    type="text"
                    required
                    value={serverUrl}
                    onChange={(e) => setServerUrl(e.target.value)}
                    placeholder={meta.urlPlaceholder}
                    className="w-full h-11 pl-10 pr-3.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                </div>
                {provider === 'nextcloud' && (
                  <p className="text-[11px] text-slate-500 mt-1">
                    Entrez simplement l’URL racine (ex. https://cloud.exemple.fr). Pivot détecte automatiquement /remote.php/dav/files/utilisateur/ ou /remote.php/webdav/.
                  </p>
                )}
                {(provider === 'kdrive' || provider === 'koofr' || provider === 'pcloud') && (
                  <p className="text-[11px] text-slate-500 mt-1">
                    Astuce : si l’authentification à deux facteurs (2FA) est activée, générez un mot de passe d’application dédié dans les paramètres sécurité de {meta.shortLabel}.
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Nom d’utilisateur / e-mail
                  </label>
                  <input
                    type="text"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="utilisateur@exemple.fr"
                    className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Mot de passe / mot de passe d’app
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                    <input
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full h-11 pl-10 pr-3.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
                    />
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {isOAuthProvider && (
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-800">
                      Connexion OAuth 2.0 (
                      {provider === 'google-drive'
                        ? 'Google Cloud — sans Firebase'
                        : provider === 'onedrive'
                        ? 'Microsoft Entra ID'
                        : 'Dropbox App'}
                      )
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(redirectUri);
                        setCopiedRedirect(true);
                        setTimeout(() => setCopiedRedirect(false), 1800);
                      }}
                      className="text-[11px] font-medium text-sky-600 hover:text-sky-700 flex items-center gap-1"
                    >
                      {copiedRedirect ? (
                        <Check className="w-3 h-3" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      {copiedRedirect ? 'URI copiée' : 'Copier Redirect URI'}
                    </button>
                  </div>

                  <p className="text-[11px] font-mono text-slate-500 break-all bg-white border border-slate-200 rounded-lg px-2.5 py-1.5">
                    {redirectUri}
                  </p>

                  <input
                    type="text"
                    value={clientId}
                    onChange={(e) => setClientId(e.target.value)}
                    placeholder={
                      provider === 'google-drive'
                        ? 'Client ID OAuth Google (...apps.googleusercontent.com)'
                        : provider === 'onedrive'
                        ? 'Client ID Azure / Entra (obligatoire pour OAuth ou code)'
                        : 'App Key Dropbox (obligatoire pour OAuth)'
                    }
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-xs font-mono focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />

                  {clientId.trim() && (
                    <div className="grid grid-cols-1 gap-2">
                      <button
                        type="button"
                        disabled={connecting}
                        onClick={handleOAuthPopup}
                        className="w-full h-10 rounded-lg text-white text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-60"
                        style={{ backgroundColor: meta.color }}
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Ouvrir la connexion {meta.shortLabel}
                      </button>

                      {(provider === 'google-drive' || provider === 'onedrive') && (
                        <button
                          type="button"
                          disabled={connecting}
                          onClick={handleStartDeviceFlow}
                          className="w-full h-10 rounded-lg border border-sky-300 bg-white text-sky-800 hover:bg-sky-50 text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-60"
                        >
                          <Smartphone className="w-3.5 h-3.5" />
                          {provider === 'google-drive'
                            ? 'Connexion par code Google (google.com/device)'
                            : 'Connexion par code Microsoft (sans Redirect URI)'}
                        </button>
                      )}
                    </div>
                  )}

                  {deviceCodeState && (
                    <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-blue-950">
                          Entrez ce code sur{' '}
                          {deviceCodeState.provider === 'google-drive' ? 'Google' : 'Microsoft'} :
                        </span>
                        <button
                          type="button"
                          onClick={stopDevicePolling}
                          className="text-[11px] font-medium text-blue-700 hover:underline"
                        >
                          Annuler
                        </button>
                      </div>
                      <div className="flex items-center justify-between gap-2 bg-white border border-blue-200 rounded-lg px-3 py-2">
                        <span className="text-base font-mono font-bold tracking-widest text-blue-900">
                          {deviceCodeState.userCode}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(deviceCodeState.userCode);
                            setCopiedDeviceCode(true);
                            setTimeout(() => setCopiedDeviceCode(false), 1800);
                          }}
                          className="text-xs font-semibold text-blue-700 flex items-center gap-1"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          {copiedDeviceCode ? 'Copié' : 'Copier'}
                        </button>
                      </div>
                      <a
                        href={deviceCodeState.verificationUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="w-full h-9 rounded-lg text-white text-xs font-semibold flex items-center justify-center gap-1.5"
                        style={{
                          backgroundColor:
                            deviceCodeState.provider === 'google-drive'
                              ? '#2563EB'
                              : '#0078D4',
                        }}
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Ouvrir {deviceCodeState.verificationUrl}
                      </a>
                      <p className="text-[11px] text-blue-800 text-center">
                        En attente de validation dans votre compte...
                      </p>
                    </div>
                  )}
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Ou collez directement un jeton d’accès (Bearer token)
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                  <input
                    type="password"
                    value={accessToken}
                    onChange={(e) => setAccessToken(e.target.value)}
                    placeholder={`Jeton ${meta.shortLabel} valide...`}
                    className="w-full h-11 pl-10 pr-3.5 rounded-xl border border-slate-300 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                </div>
                {provider === 'google-drive' && (
                  <p className="text-[11px] text-slate-500 mt-1">
                    Fonctionne immédiatement sans Client ID ni Firebase (ex. jeton obtenu depuis Google OAuth 2.0 Playground).
                  </p>
                )}
              </div>
            </div>
          )}

          {error && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 leading-relaxed">
              {error}
            </div>
          )}

          <div className="flex items-center gap-3 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 h-11 rounded-xl border border-slate-200 text-slate-700 text-sm font-medium hover:bg-slate-50"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={
                connecting ||
                (meta.authKind === 'webdav'
                  ? !serverUrl.trim() || !username.trim()
                  : !accessToken.trim())
              }
              className="flex-1 h-11 rounded-xl text-white text-sm font-semibold disabled:opacity-50"
              style={{ backgroundColor: meta.color }}
            >
              {connecting ? 'Vérification...' : 'Tester et enregistrer'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
