import { Capacitor, CapacitorHttp } from '@capacitor/core';
import type { CloudAccount, CloudProviderId, CloudRemoteItem } from '../types/files';
import { PivotDeviceSync } from './pivotDevicePlugin';
import { schedulePersistentBackup } from './persistenceBackupService';

const CLOUD_ACCOUNTS_KEY = 'pivot_cloud_accounts_v1';

export interface CloudProviderMeta {
  id: CloudProviderId;
  label: string;
  shortLabel: string;
  description: string;
  authKind: 'oauth-google' | 'oauth-onedrive' | 'oauth-dropbox' | 'webdav';
  defaultUrl?: string;
  urlPlaceholder?: string;
  loginPortalUrl?: string;
  color: string;
}

export const CLOUD_PROVIDERS: CloudProviderMeta[] = [
  {
    id: 'google-drive',
    label: 'Google Drive',
    shortLabel: 'Google Drive',
    description: 'Fichiers Drive, Google Docs, PDF, Word, photos et vidéos.',
    authKind: 'oauth-google',
    loginPortalUrl: 'https://accounts.google.com',
    color: '#2563EB',
  },
  {
    id: 'onedrive',
    label: 'Microsoft OneDrive',
    shortLabel: 'OneDrive',
    description: 'Drive Microsoft (Graph API) — fichiers personnels & Microsoft 365.',
    authKind: 'oauth-onedrive',
    loginPortalUrl: 'https://onedrive.live.com',
    color: '#0078D4',
  },
  {
    id: 'nextcloud',
    label: 'Nextcloud',
    shortLabel: 'Nextcloud',
    description: 'Serveur Nextcloud personnel ou entreprise — connexion directe par page web.',
    authKind: 'webdav',
    urlPlaceholder: 'https://cloud.mondomaine.fr',
    color: '#0082C9',
  },
  {
    id: 'dropbox',
    label: 'Dropbox',
    shortLabel: 'Dropbox',
    description: 'Stockage cloud Dropbox (API v2) — parcourir, ouvrir et envoyer.',
    authKind: 'oauth-dropbox',
    loginPortalUrl: 'https://www.dropbox.com/login',
    color: '#0061FF',
  },
  {
    id: 'kdrive',
    label: 'Infomaniak kDrive',
    shortLabel: 'kDrive',
    description: 'Drive suisse kDrive — connectez-vous avec vos identifiants Infomaniak.',
    authKind: 'webdav',
    defaultUrl: 'https://connect.drive.infomaniak.com',
    urlPlaceholder: 'https://connect.drive.infomaniak.com',
    loginPortalUrl: 'https://login.infomaniak.com',
    color: '#0098FF',
  },
  {
    id: 'pcloud',
    label: 'pCloud',
    shortLabel: 'pCloud',
    description: 'Cloud pCloud Europe / USA — sélectionnez votre région et connectez votre compte.',
    authKind: 'webdav',
    defaultUrl: 'https://ewebdav.pcloud.com',
    urlPlaceholder: 'https://ewebdav.pcloud.com',
    loginPortalUrl: 'https://my.pcloud.com',
    color: '#0E9F6E',
  },
  {
    id: 'koofr',
    label: 'Koofr Cloud',
    shortLabel: 'Koofr',
    description: 'Cloud européen Koofr — connectez-vous directement avec votre compte.',
    authKind: 'webdav',
    defaultUrl: 'https://app.koofr.net/dav/Koofr',
    urlPlaceholder: 'https://app.koofr.net/dav/Koofr',
    loginPortalUrl: 'https://app.koofr.net',
    color: '#16A34A',
  },
  {
    id: 'webdav',
    label: 'Autre Cloud / WebDAV',
    shortLabel: 'WebDAV Cloud',
    description: 'ownCloud, Synology Drive, Box ou serveur personnel.',
    authKind: 'webdav',
    urlPlaceholder: 'https://monserveur.fr',
    color: '#0F766E',
  },
];

export function getCloudProviderMeta(id: CloudProviderId): CloudProviderMeta {
  return CLOUD_PROVIDERS.find((p) => p.id === id) || CLOUD_PROVIDERS[CLOUD_PROVIDERS.length - 1];
}

export function listCloudAccounts(): CloudAccount[] {
  try {
    const raw = localStorage.getItem(CLOUD_ACCOUNTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as CloudAccount[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveCloudAccount(account: CloudAccount): CloudAccount[] {
  const existing = listCloudAccounts();
  const idx = existing.findIndex((a) => a.id === account.id);
  const next =
    idx >= 0
      ? existing.map((a) => (a.id === account.id ? account : a))
      : [account, ...existing];
  localStorage.setItem(CLOUD_ACCOUNTS_KEY, JSON.stringify(next));
  schedulePersistentBackup(50);
  return next;
}

export function deleteCloudAccount(id: string): CloudAccount[] {
  const next = listCloudAccounts().filter((a) => a.id !== id);
  localStorage.setItem(CLOUD_ACCOUNTS_KEY, JSON.stringify(next));
  schedulePersistentBackup(50);
  return next;
}

export interface ServerOAuthPublicConfig {
  onedriveClientId: string;
  dropboxAppKey: string;
  googleClientId: string;
  googleHasSecret: boolean;
}

export async function fetchServerOAuthConfig(): Promise<ServerOAuthPublicConfig> {
  if (Capacitor.isNativePlatform()) {
    return {
      onedriveClientId: '',
      dropboxAppKey: '',
      googleClientId: '',
      googleHasSecret: false,
    };
  }
  try {
    const res = await fetch('/api/cloud/oauth-config', { cache: 'no-store' });
    if (!res.ok) {
      return {
        onedriveClientId: '',
        dropboxAppKey: '',
        googleClientId: '',
        googleHasSecret: false,
      };
    }
    return (await res.json()) as ServerOAuthPublicConfig;
  } catch {
    return {
      onedriveClientId: '',
      dropboxAppKey: '',
      googleClientId: '',
      googleHasSecret: false,
    };
  }
}

// ============================================================================
// PKCE OAuth 2.0 & Device Code Helpers (Google Drive, Microsoft OneDrive, Dropbox)
// ============================================================================

function base64UrlEncode(bytes: Uint8Array): string {
  let str = '';
  for (let i = 0; i < bytes.length; i += 1) {
    str += String.fromCharCode(bytes[i]);
  }
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function generatePkcePair(): Promise<{ verifier: string; challenge: string }> {
  const raw = new Uint8Array(32);
  crypto.getRandomValues(raw);
  const verifier = base64UrlEncode(raw);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const challenge = base64UrlEncode(new Uint8Array(digest));
  return { verifier, challenge };
}

function getOAuthRedirectUri(): string {
  if (typeof window === 'undefined') return 'http://localhost:3000/auth/callback';
  if (Capacitor.isNativePlatform()) {
    return 'http://localhost/auth/callback';
  }
  return `${window.location.origin}/auth/callback`;
}

export function getSuggestedOAuthRedirectUri(): string {
  return getOAuthRedirectUri();
}

async function exchangeOAuthToken(params: {
  provider: 'google-drive' | 'onedrive' | 'dropbox';
  grantType: 'authorization_code' | 'refresh_token';
  clientId: string;
  code?: string;
  redirectUri?: string;
  codeVerifier?: string;
  refreshToken?: string;
  scope?: string;
}): Promise<{
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}> {
  if (!Capacitor.isNativePlatform()) {
    const res = await fetch('/api/cloud/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    const json = (await res.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      error?: string;
      error_description?: string;
    };
    if (!res.ok || json.error) {
      throw new Error(
        json.error_description || json.error || `Erreur OAuth (${res.status}).`
      );
    }
    return json;
  }

  const endpoint =
    params.provider === 'google-drive'
      ? 'https://oauth2.googleapis.com/token'
      : params.provider === 'onedrive'
      ? 'https://login.microsoftonline.com/common/oauth2/v2.0/token'
      : 'https://api.dropboxapi.com/oauth2/token';

  const body = new URLSearchParams({
    client_id: params.clientId,
    grant_type: params.grantType,
  });
  if (params.grantType === 'authorization_code') {
    if (params.code) body.set('code', params.code);
    if (params.redirectUri) body.set('redirect_uri', params.redirectUri);
    if (params.codeVerifier) body.set('code_verifier', params.codeVerifier);
  } else if (params.refreshToken) {
    body.set('refresh_token', params.refreshToken);
  }
  if (params.provider === 'onedrive' && params.scope) {
    body.set('scope', params.scope);
  }

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  const json = (await res.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };
  if (!res.ok || json.error) {
    throw new Error(
      json.error_description || json.error || `Erreur OAuth (${res.status}).`
    );
  }
  return json;
}

async function fetchGoogleProfile(
  accessToken: string
): Promise<{ email?: string; displayName?: string }> {
  try {
    const res = await fetch(
      'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,displayName)',
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );
    if (res.ok) {
      const json = (await res.json()) as {
        user?: { emailAddress?: string; displayName?: string };
      };
      return {
        email: json.user?.emailAddress,
        displayName: json.user?.displayName,
      };
    }
  } catch {
    // Ignore optional profile lookup failure
  }
  return {};
}

export async function runGoogleOAuthPopup(
  clientId: string,
  useCodeFlow = false
): Promise<{
  accessToken: string;
  refreshToken?: string;
  expiresIn: number;
  email?: string;
  displayName?: string;
}> {
  const cleanClientId = clientId.trim();
  if (!cleanClientId) {
    throw new Error('Client ID OAuth Google requis pour ouvrir la connexion Google.');
  }

  const state = crypto.randomUUID();
  const redirectUri = getOAuthRedirectUri();
  const scope =
    'https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/documents';

  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authUrl.searchParams.set('client_id', cleanClientId);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('scope', scope);
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('include_granted_scopes', 'true');

  if (useCodeFlow) {
    const { verifier, challenge } = await generatePkcePair();
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('access_type', 'offline');
    authUrl.searchParams.set('prompt', 'consent select_account');
    authUrl.searchParams.set('code_challenge', challenge);
    authUrl.searchParams.set('code_challenge_method', 'S256');

    const result = await openOAuthPopup(authUrl.toString(), redirectUri, state);
    if (result.accessToken) {
      const profile = await fetchGoogleProfile(result.accessToken);
      return {
        accessToken: result.accessToken,
        expiresIn: result.expiresIn || 3600,
        email: profile.email,
        displayName: profile.displayName,
      };
    }
    if (!result.code) {
      throw new Error('Code d’autorisation Google non reçu.');
    }
    const tokenJson = await exchangeOAuthToken({
      provider: 'google-drive',
      grantType: 'authorization_code',
      clientId: cleanClientId,
      code: result.code,
      redirectUri,
      codeVerifier: verifier,
    });
    if (!tokenJson.access_token) {
      throw new Error('Jeton Google Drive non reçu.');
    }
    const profile = await fetchGoogleProfile(tokenJson.access_token);
    return {
      accessToken: tokenJson.access_token,
      refreshToken: tokenJson.refresh_token,
      expiresIn: tokenJson.expires_in || 3600,
      email: profile.email,
      displayName: profile.displayName,
    };
  }

  authUrl.searchParams.set('response_type', 'token');
  authUrl.searchParams.set('prompt', 'select_account');

  const result = await openOAuthPopup(authUrl.toString(), redirectUri, state);
  if (!result.accessToken) {
    throw new Error('Jeton d’accès Google Drive non reçu.');
  }
  const profile = await fetchGoogleProfile(result.accessToken);
  return {
    accessToken: result.accessToken,
    expiresIn: result.expiresIn || 3600,
    email: profile.email,
    displayName: profile.displayName,
  };
}

export interface GoogleDeviceCodeInfo {
  deviceCode: string;
  userCode: string;
  verificationUrl: string;
  expiresIn: number;
  interval: number;
}

export async function startGoogleDeviceCode(
  clientId: string
): Promise<GoogleDeviceCodeInfo> {
  const cleanClientId = clientId.trim();
  if (!cleanClientId) {
    throw new Error('Client ID OAuth Google requis pour la connexion par code.');
  }

  const requestCode = async (scope: string) => {
    if (!Capacitor.isNativePlatform()) {
      const res = await fetch('/api/cloud/oauth/google-device-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientId: cleanClientId, scope }),
      });
      const json = (await res.json()) as {
        device_code?: string;
        user_code?: string;
        verification_url?: string;
        verification_uri?: string;
        expires_in?: number;
        interval?: number;
        error?: string;
        error_description?: string;
      };
      return { ok: res.ok, json };
    }
    const params = new URLSearchParams({ client_id: cleanClientId, scope });
    const res = await fetch('https://oauth2.googleapis.com/device/code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    });
    const json = (await res.json()) as {
      device_code?: string;
      user_code?: string;
      verification_url?: string;
      verification_uri?: string;
      expires_in?: number;
      interval?: number;
      error?: string;
      error_description?: string;
    };
    return { ok: res.ok, json };
  };

  let attempt = await requestCode(
    'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/documents'
  );
  if (
    (!attempt.ok || attempt.json.error) &&
    (attempt.json.error === 'invalid_scope' || !attempt.ok)
  ) {
    attempt = await requestCode('https://www.googleapis.com/auth/drive.file');
  }

  if (!attempt.ok || attempt.json.error) {
    throw new Error(
      attempt.json.error_description ||
        attempt.json.error ||
        'Impossible de générer le code Google.'
    );
  }

  const verificationUrl =
    attempt.json.verification_url ||
    attempt.json.verification_uri ||
    'https://www.google.com/device';
  if (!attempt.json.device_code || !attempt.json.user_code) {
    throw new Error('Réponse Google Device Code incomplète.');
  }

  return {
    deviceCode: attempt.json.device_code,
    userCode: attempt.json.user_code,
    verificationUrl,
    expiresIn: attempt.json.expires_in || 1800,
    interval: attempt.json.interval || 5,
  };
}

export async function pollGoogleDeviceCode(
  clientId: string,
  deviceCode: string
): Promise<
  | { status: 'pending' }
  | {
      status: 'authorized';
      accessToken: string;
      refreshToken?: string;
      expiresIn: number;
      email?: string;
      displayName?: string;
    }
> {
  let json: {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };

  if (!Capacitor.isNativePlatform()) {
    const res = await fetch('/api/cloud/oauth/google-device-poll', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientId: clientId.trim(), deviceCode }),
    });
    json = (await res.json()) as typeof json;
  } else {
    const params = new URLSearchParams({
      client_id: clientId.trim(),
      device_code: deviceCode,
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    });
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    });
    json = (await res.json()) as typeof json;
  }

  if (json.access_token) {
    const profile = await fetchGoogleProfile(json.access_token);
    return {
      status: 'authorized',
      accessToken: json.access_token,
      refreshToken: json.refresh_token,
      expiresIn: json.expires_in || 3600,
      email: profile.email,
      displayName: profile.displayName,
    };
  }

  if (json.error === 'authorization_pending' || json.error === 'slow_down') {
    return { status: 'pending' };
  }

  throw new Error(
    json.error_description || json.error || 'Échec de validation du code Google.'
  );
}

async function fetchOneDriveProfile(
  accessToken: string
): Promise<{ email?: string; displayName?: string }> {
  try {
    const meRes = await fetch('https://graph.microsoft.com/v1.0/me', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (meRes.ok) {
      const me = (await meRes.json()) as {
        userPrincipalName?: string;
        mail?: string;
        displayName?: string;
      };
      return {
        email: me.mail || me.userPrincipalName,
        displayName: me.displayName,
      };
    }
  } catch {
    // Ignore optional profile lookup failure
  }
  return {};
}

export async function runOneDriveOAuthPkce(clientId: string): Promise<{
  accessToken: string;
  refreshToken?: string;
  expiresIn: number;
  email?: string;
  displayName?: string;
}> {
  const cleanClientId = clientId.trim();
  if (!cleanClientId) {
    throw new Error('Client ID Microsoft Entra / Azure requis pour OAuth.');
  }

  const { verifier, challenge } = await generatePkcePair();
  const state = crypto.randomUUID();
  const redirectUri = getOAuthRedirectUri();
  const scope = 'Files.ReadWrite offline_access User.Read';

  const authUrl = new URL('https://login.microsoftonline.com/common/oauth2/v2.0/authorize');
  authUrl.searchParams.set('client_id', cleanClientId);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('response_mode', 'query');
  authUrl.searchParams.set('scope', scope);
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('code_challenge', challenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');
  authUrl.searchParams.set('prompt', 'select_account');

  const code = await openOAuthPopupForCode(authUrl.toString(), redirectUri, state);

  const tokenJson = await exchangeOAuthToken({
    provider: 'onedrive',
    grantType: 'authorization_code',
    clientId: cleanClientId,
    code,
    redirectUri,
    codeVerifier: verifier,
    scope,
  });
  if (!tokenJson.access_token) {
    throw new Error('Jeton Microsoft OneDrive non reçu.');
  }

  const profile = await fetchOneDriveProfile(tokenJson.access_token);
  return {
    accessToken: tokenJson.access_token,
    refreshToken: tokenJson.refresh_token,
    expiresIn: tokenJson.expires_in || 3600,
    email: profile.email,
    displayName: profile.displayName,
  };
}

export interface OneDriveDeviceCodeInfo {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  expiresIn: number;
  interval: number;
  message: string;
}

export async function startOneDriveDeviceCode(
  clientId: string
): Promise<OneDriveDeviceCodeInfo> {
  const cleanClientId = clientId.trim();
  if (!cleanClientId) {
    throw new Error('Client ID Microsoft Entra / Azure requis.');
  }
  const scope = 'Files.ReadWrite offline_access User.Read';

  let json: {
    device_code?: string;
    user_code?: string;
    verification_uri?: string;
    expires_in?: number;
    interval?: number;
    message?: string;
    error?: string;
    error_description?: string;
  };

  if (!Capacitor.isNativePlatform()) {
    const res = await fetch('/api/cloud/oauth/onedrive-device-code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientId: cleanClientId, scope }),
    });
    json = (await res.json()) as typeof json;
    if (!res.ok || json.error) {
      throw new Error(
        json.error_description ||
          json.error ||
          'Impossible de générer le code Microsoft Device Login.'
      );
    }
  } else {
    const params = new URLSearchParams({ client_id: cleanClientId, scope });
    const res = await fetch(
      'https://login.microsoftonline.com/common/oauth2/v2.0/devicecode',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: params.toString(),
      }
    );
    json = (await res.json()) as typeof json;
    if (!res.ok || json.error) {
      throw new Error(
        json.error_description ||
          json.error ||
          'Impossible de générer le code Microsoft Device Login.'
      );
    }
  }

  if (!json.device_code || !json.user_code || !json.verification_uri) {
    throw new Error('Réponse Microsoft Device Login incomplète.');
  }

  return {
    deviceCode: json.device_code,
    userCode: json.user_code,
    verificationUri: json.verification_uri,
    expiresIn: json.expires_in || 900,
    interval: json.interval || 5,
    message: json.message || '',
  };
}

export async function pollOneDriveDeviceCode(
  clientId: string,
  deviceCode: string
): Promise<
  | { status: 'pending' }
  | {
      status: 'authorized';
      accessToken: string;
      refreshToken?: string;
      expiresIn: number;
      email?: string;
      displayName?: string;
    }
> {
  let json: {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };

  if (!Capacitor.isNativePlatform()) {
    const res = await fetch('/api/cloud/oauth/onedrive-device-poll', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientId: clientId.trim(), deviceCode }),
    });
    json = (await res.json()) as typeof json;
  } else {
    const params = new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      client_id: clientId.trim(),
      device_code: deviceCode,
    });
    const res = await fetch(
      'https://login.microsoftonline.com/common/oauth2/v2.0/token',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: params.toString(),
      }
    );
    json = (await res.json()) as typeof json;
  }

  if (json.access_token) {
    const profile = await fetchOneDriveProfile(json.access_token);
    return {
      status: 'authorized',
      accessToken: json.access_token,
      refreshToken: json.refresh_token,
      expiresIn: json.expires_in || 3600,
      email: profile.email,
      displayName: profile.displayName,
    };
  }

  if (json.error === 'authorization_pending' || json.error === 'slow_down') {
    return { status: 'pending' };
  }

  throw new Error(
    json.error_description || json.error || 'Échec de validation du code Microsoft.'
  );
}

export async function runDropboxOAuthPkce(appKey: string): Promise<{
  accessToken: string;
  refreshToken?: string;
  expiresIn: number;
  email?: string;
}> {
  const cleanKey = appKey.trim();
  if (!cleanKey) {
    throw new Error('App Key Dropbox requise pour OAuth.');
  }
  const { verifier, challenge } = await generatePkcePair();
  const state = crypto.randomUUID();
  const redirectUri = getOAuthRedirectUri();

  const authUrl = new URL('https://www.dropbox.com/oauth2/authorize');
  authUrl.searchParams.set('client_id', cleanKey);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('code_challenge', challenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');
  authUrl.searchParams.set('token_access_type', 'offline');

  const code = await openOAuthPopupForCode(authUrl.toString(), redirectUri, state);

  const tokenJson = await exchangeOAuthToken({
    provider: 'dropbox',
    grantType: 'authorization_code',
    clientId: cleanKey,
    code,
    redirectUri,
    codeVerifier: verifier,
  });
  if (!tokenJson.access_token) {
    throw new Error('Jeton Dropbox non reçu.');
  }

  let email: string | undefined;
  try {
    const accRes = await fetch('https://api.dropboxapi.com/2/users/get_current_account', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenJson.access_token}` },
    });
    if (accRes.ok) {
      const acc = (await accRes.json()) as { email?: string };
      email = acc.email;
    }
  } catch {
    // Ignore optional profile lookup failure
  }

  return {
    accessToken: tokenJson.access_token,
    refreshToken: tokenJson.refresh_token,
    expiresIn: tokenJson.expires_in || 14400,
    email,
  };
}

interface OAuthPopupResult {
  code?: string;
  accessToken?: string;
  expiresIn?: number;
}

function openOAuthPopup(
  authorizeUrl: string,
  redirectUri: string,
  expectedState: string
): Promise<OAuthPopupResult> {
  return new Promise((resolve, reject) => {
    const popup = window.open(
      authorizeUrl,
      'pivot-cloud-oauth',
      'width=540,height=700,menubar=no,toolbar=no,location=yes'
    );
    if (!popup) {
      reject(
        new Error(
          'Fenêtre OAuth bloquée. Autorisez les popups dans votre navigateur ou utilisez la connexion par code / jeton.'
        )
      );
      return;
    }

    const redirectOrigin = new URL(redirectUri).origin;
    let settled = false;
    let channel: BroadcastChannel | null = null;

    const cleanup = () => {
      window.clearInterval(pollId);
      window.clearTimeout(timeoutId);
      window.removeEventListener('message', handleMessage);
      if (channel) {
        try {
          channel.close();
        } catch {
          // Ignore
        }
        channel = null;
      }
    };

    const finishSuccess = (result: OAuthPopupResult, state?: string | null) => {
      if (settled) return;
      if (state && state !== expectedState) {
        settled = true;
        cleanup();
        try {
          popup.close();
        } catch {
          // Ignore
        }
        reject(new Error('État de sécurité OAuth invalide.'));
        return;
      }
      settled = true;
      cleanup();
      try {
        popup.close();
      } catch {
        // Ignore
      }
      resolve(result);
    };

    const finishError = (msg: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        popup.close();
      } catch {
        // Ignore
      }
      reject(new Error(msg));
    };

    const processCallbackPayload = (data: {
      type?: string;
      code?: string;
      access_token?: string;
      expires_in?: string | number;
      state?: string;
      error?: string;
      error_description?: string;
    }) => {
      if (!data || data.type !== 'PIVOT_OAUTH_CALLBACK') return;
      if (data.error) {
        finishError(data.error_description || data.error);
        return;
      }
      if (data.code || data.access_token) {
        const exp =
          typeof data.expires_in === 'number'
            ? data.expires_in
            : Number.parseInt(String(data.expires_in || ''), 10) || undefined;
        finishSuccess(
          {
            code: data.code || undefined,
            accessToken: data.access_token || undefined,
            expiresIn: exp,
          },
          data.state
        );
      }
    };

    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== redirectOrigin && event.origin !== window.location.origin) {
        return;
      }
      processCallbackPayload(event.data as Parameters<typeof processCallbackPayload>[0]);
    };

    window.addEventListener('message', handleMessage);

    if (typeof BroadcastChannel !== 'undefined') {
      try {
        channel = new BroadcastChannel('pivot_oauth_channel');
        channel.onmessage = (ev) => {
          processCallbackPayload(ev.data as Parameters<typeof processCallbackPayload>[0]);
        };
      } catch {
        channel = null;
      }
    }

    const timeoutId = window.setTimeout(() => {
      finishError('Délai d’authentification OAuth expiré.');
    }, 180000);

    const pollId = window.setInterval(() => {
      try {
        if (popup.closed) {
          window.setTimeout(() => {
            if (!settled) {
              finishError('Connexion annulée par l’utilisateur.');
            }
          }, 400);
          window.clearInterval(pollId);
          return;
        }
        const href = popup.location.href;
        if (href && href.startsWith(redirectOrigin)) {
          const parsed = new URL(href);
          const hashParams = new URLSearchParams(parsed.hash.replace(/^#/, ''));
          const err = parsed.searchParams.get('error') || hashParams.get('error');
          const errDesc =
            parsed.searchParams.get('error_description') ||
            hashParams.get('error_description');
          const code = parsed.searchParams.get('code') || hashParams.get('code');
          const token = hashParams.get('access_token');
          const expRaw = hashParams.get('expires_in');
          const state = parsed.searchParams.get('state') || hashParams.get('state');
          if (err) {
            finishError(errDesc || err);
          } else if (code || token) {
            finishSuccess(
              {
                code: code || undefined,
                accessToken: token || undefined,
                expiresIn: expRaw ? Number.parseInt(expRaw, 10) || undefined : undefined,
              },
              state
            );
          }
        }
      } catch {
        // Cross-origin while user is on provider login screen
      }
    }, 350);
  });
}

async function openOAuthPopupForCode(
  authorizeUrl: string,
  redirectUri: string,
  expectedState: string
): Promise<string> {
  const res = await openOAuthPopup(authorizeUrl, redirectUri, expectedState);
  if (!res.code) {
    throw new Error('Code OAuth manquant dans la réponse.');
  }
  return res.code;
}

export async function refreshCloudAccountToken(
  account: CloudAccount
): Promise<CloudAccount> {
  if (!account.refreshToken || !account.clientId) {
    throw new Error(
      `Session ${getCloudProviderMeta(account.provider).shortLabel} expirée — veuillez vous reconnecter.`
    );
  }
  if (
    account.provider !== 'google-drive' &&
    account.provider !== 'onedrive' &&
    account.provider !== 'dropbox'
  ) {
    return account;
  }

  const tokenJson = await exchangeOAuthToken({
    provider: account.provider,
    grantType: 'refresh_token',
    clientId: account.clientId,
    refreshToken: account.refreshToken,
    scope:
      account.provider === 'onedrive'
        ? 'Files.ReadWrite offline_access User.Read'
        : undefined,
  });

  if (!tokenJson.access_token) {
    throw new Error('Impossible de renouveler le jeton OAuth.');
  }

  const updated: CloudAccount = {
    ...account,
    accessToken: tokenJson.access_token,
    refreshToken: tokenJson.refresh_token || account.refreshToken,
    expiresAt: Date.now() + (tokenJson.expires_in || 3600) * 1000,
    lastSyncedAt: Date.now(),
  };
  saveCloudAccount(updated);
  return updated;
}

async function ensureFreshToken(
  account: CloudAccount,
  onAccountRefreshed?: (updated: CloudAccount) => void
): Promise<CloudAccount> {
  if (
    (account.provider === 'google-drive' ||
      account.provider === 'onedrive' ||
      account.provider === 'dropbox') &&
    account.refreshToken &&
    account.expiresAt &&
    Date.now() > account.expiresAt - 60_000
  ) {
    const refreshed = await refreshCloudAccountToken(account);
    onAccountRefreshed?.(refreshed);
    return refreshed;
  }
  return account;
}

// ============================================================================
// WebDAV Helpers (Nextcloud, ownCloud, kDrive, pCloud, Koofr, Generic WebDAV)
// ============================================================================

function isPrivateOrTailscaleHostname(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return false;
  if (h === 'localhost' || h === '127.0.0.1' || h === '::1' || h.endsWith('.local') || h.endsWith('.ts.net')) {
    return true;
  }
  const parts = h.split('.').map((n) => Number.parseInt(n, 10));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return false;
  }
  if (parts[0] === 10) return true;
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
  if (parts[0] === 192 && parts[1] === 168) return true;
  if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
  return false;
}

function isBarePrivateOrTailscaleIp(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return false;
  if (h === 'localhost' || h === '127.0.0.1' || h === '::1') return true;
  const parts = h.split('.').map((n) => Number.parseInt(n, 10));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return false;
  }
  if (parts[0] === 10) return true;
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
  if (parts[0] === 192 && parts[1] === 168) return true;
  if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
  return false;
}

function normalizeWebDavOriginUrl(rawInput: string): string {
  const raw = rawInput.trim().replace(/\/+$/, '');
  if (!raw) throw new Error('URL du serveur Cloud / WebDAV requise.');
  if (/^https?:\/\//i.test(raw)) return raw;
  const authority = raw.split('/')[0] || raw;
  const hpMatch = authority.match(/^([^:]+):(\d+)$/);
  const hostOnly = hpMatch ? hpMatch[1] : authority;
  const portNum = hpMatch ? Number.parseInt(hpMatch[2], 10) : 0;
  if (isBarePrivateOrTailscaleIp(hostOnly) && portNum !== 443 && portNum !== 5006) {
    return `http://${raw}`;
  }
  return `https://${raw}`;
}

export function resolveWebDavBaseUrl(account: CloudAccount): string {
  const normalized = normalizeWebDavOriginUrl(account.serverUrl || '');

  if (account.provider === 'nextcloud') {
    if (/\/remote\.php\/(dav|webdav)/i.test(normalized)) {
      return normalized;
    }
    const stripped = normalized
      .replace(/\/index\.php\/.*$/i, '')
      .replace(/\/apps\/.*$/i, '')
      .replace(/\/login\/?$/i, '')
      .replace(/\/+$/, '');
    const user = encodeURIComponent((account.username || '').trim());
    return user
      ? `${stripped}/remote.php/dav/files/${user}`
      : `${stripped}/remote.php/webdav`;
  }

  return normalized;
}

function getNextcloudFallbackBaseUrl(account: CloudAccount): string | null {
  if (account.provider !== 'nextcloud') return null;
  const normalized = normalizeWebDavOriginUrl(account.serverUrl || '');
  const stripped = normalized
    .replace(/\/remote\.php\/.*$/i, '')
    .replace(/\/index\.php\/.*$/i, '')
    .replace(/\/apps\/.*$/i, '')
    .replace(/\/+$/, '');
  return `${stripped}/remote.php/webdav`;
}

export interface NextcloudLoginV2StartResult {
  loginUrl: string;
  pollEndpoint: string;
  pollToken: string;
  serverOrigin: string;
}

export async function startNextcloudLoginFlow(
  rawServerUrl: string
): Promise<NextcloudLoginV2StartResult> {
  const cleanInput = rawServerUrl.trim();
  if (!cleanInput) {
    throw new Error('Entrez simplement l’adresse de votre Nextcloud (ex. cloud.exemple.fr).');
  }

  if (!Capacitor.isNativePlatform()) {
    const res = await fetch('/api/cloud/nextcloud-login-v2/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ serverUrl: cleanInput }),
    });
    const json = (await res.json()) as NextcloudLoginV2StartResult & { error?: string };
    if (!res.ok || json.error || !json.loginUrl) {
      throw new Error(
        json.error || `Connexion web Nextcloud indisponible (${res.status}).`
      );
    }
    return json;
  }

  const withScheme = /^https?:\/\//i.test(cleanInput) ? cleanInput : `https://${cleanInput}`;
  const baseClean = withScheme
    .replace(/\/remote\.php\/.*$/i, '')
    .replace(/\/index\.php\/.*$/i, '')
    .replace(/\/+$/, '');
  const parsed = new URL(baseClean);

  const candidates = [
    `${parsed.origin}/index.php/login/v2`,
    `${parsed.origin}/login/v2`,
  ];

  for (const endpoint of candidates) {
    try {
      const res = await CapacitorHttp.post({
        url: endpoint,
        headers: {
          'User-Agent': 'Pivot-Cloud-Client/1.0',
          Accept: 'application/json',
        },
        responseType: 'json',
      });
      if (res.status >= 200 && res.status < 300 && res.data?.login && res.data?.poll?.endpoint && res.data?.poll?.token) {
        return {
          loginUrl: String(res.data.login),
          pollEndpoint: String(res.data.poll.endpoint),
          pollToken: String(res.data.poll.token),
          serverOrigin: parsed.origin,
        };
      }
    } catch {
      // Try next endpoint
    }
  }

  throw new Error(
    'Ce serveur Nextcloud ne répond pas sur Login Flow v2. Utilisez vos identifiants ci-dessous.'
  );
}

export async function pollNextcloudLoginFlow(
  pollEndpoint: string,
  token: string
): Promise<
  | { status: 'pending' }
  | { status: 'authorized'; server: string; loginName: string; appPassword: string }
> {
  if (!Capacitor.isNativePlatform()) {
    const res = await fetch('/api/cloud/nextcloud-login-v2/poll', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pollEndpoint, token }),
    });
    const json = (await res.json()) as {
      status?: 'pending' | 'authorized';
      server?: string;
      loginName?: string;
      appPassword?: string;
      error?: string;
    };
    if (!res.ok || json.error) {
      throw new Error(json.error || `Erreur vérification Nextcloud (${res.status}).`);
    }
    if (json.status === 'authorized' && json.server && json.loginName && json.appPassword) {
      return {
        status: 'authorized',
        server: json.server,
        loginName: json.loginName,
        appPassword: json.appPassword,
      };
    }
    return { status: 'pending' };
  }

  const res = await CapacitorHttp.post({
    url: pollEndpoint,
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
      'User-Agent': 'Pivot-Cloud-Client/1.0',
    },
    data: new URLSearchParams({ token }).toString(),
    responseType: 'json',
  });

  if (res.status === 404) return { status: 'pending' };
  if (res.status >= 200 && res.status < 300 && res.data?.server && res.data?.loginName && res.data?.appPassword) {
    return {
      status: 'authorized',
      server: String(res.data.server),
      loginName: String(res.data.loginName),
      appPassword: String(res.data.appPassword),
    };
  }
  return { status: 'pending' };
}

function buildBasicAuthHeader(username?: string, password?: string): string | undefined {
  if (!username && !password) return undefined;
  const raw = `${username || ''}:${password || ''}`;
  const bytes = new TextEncoder().encode(raw);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return `Basic ${btoa(bin)}`;
}

function base64ToUint8Array(b64: string): Uint8Array {
  const bin = atob(b64.replace(/^data:[^;]+;base64,/, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    bin += String.fromCharCode(...slice);
  }
  return btoa(bin);
}

let cloudDesktopBridgeChecked: boolean | null = null;

async function isLocalDesktopProxyAvailable(): Promise<boolean> {
  if (typeof window === 'undefined' || Capacitor.isNativePlatform()) return false;
  if (
    (window as unknown as { pivotDesktop?: { isElectron?: boolean } }).pivotDesktop?.isElectron ||
    (typeof navigator !== 'undefined' && /\bElectron\//i.test(navigator.userAgent || ''))
  ) {
    return true;
  }
  if (cloudDesktopBridgeChecked !== null) return cloudDesktopBridgeChecked;
  const host = window.location.hostname.toLowerCase();
  if (window.location.protocol !== 'http:' || !isPrivateOrTailscaleHostname(host)) {
    cloudDesktopBridgeChecked = false;
    return false;
  }
  try {
    const res = await fetch('/__pivot_desktop/capabilities', { cache: 'no-store' });
    if (!res.ok) {
      cloudDesktopBridgeChecked = false;
      return false;
    }
    const json = (await res.json()) as { available?: boolean };
    cloudDesktopBridgeChecked = Boolean(json?.available);
    return cloudDesktopBridgeChecked;
  } catch {
    cloudDesktopBridgeChecked = false;
    return false;
  }
}

async function webdavRequestBytes(
  url: string,
  method: string,
  headers: Record<string, string>,
  body?: Uint8Array | string
): Promise<{ status: number; dataText: string; dataBytes?: Uint8Array; headers: Record<string, string> }> {
  const bodyBase64 = body instanceof Uint8Array ? uint8ArrayToBase64(body) : undefined;
  const bodyText = typeof body === 'string' ? body : undefined;

  if (Capacitor.isNativePlatform()) {
    const res = await PivotDeviceSync.webdavRequest({
      url,
      method,
      headers,
      bodyText,
      bodyBase64,
    });
    return {
      status: res.status,
      dataText: res.dataText || '',
      dataBytes: res.dataBase64 ? base64ToUint8Array(res.dataBase64) : undefined,
      headers: res.headers || {},
    };
  }

  // On Electron / local desktop PC bridge, route Tailscale/LAN WebDAV through desktop HTTP proxy (supports self-signed certs & Tailscale)
  let targetIsLocalOrTailscale = false;
  try {
    targetIsLocalOrTailscale = isPrivateOrTailscaleHostname(new URL(url).hostname);
  } catch {
    targetIsLocalOrTailscale = false;
  }

  if (targetIsLocalOrTailscale && (await isLocalDesktopProxyAvailable())) {
    const encodedBodyBase64 =
      bodyBase64 ||
      (bodyText !== undefined ? uint8ArrayToBase64(new TextEncoder().encode(bodyText)) : undefined);
    const desktopRes = await fetch('/__pivot_desktop/http-proxy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url,
        method,
        headers,
        bodyBase64: encodedBodyBase64,
      }),
    });
    const desktopPayload = (await desktopRes.json()) as {
      status?: number;
      headers?: Record<string, string>;
      bodyBase64?: string;
      error?: string;
    };
    if (!desktopRes.ok || desktopPayload.error) {
      throw new Error(desktopPayload.error || `Erreur proxy local WebDAV (${desktopRes.status}).`);
    }
    const dataBytes = desktopPayload.bodyBase64
      ? base64ToUint8Array(desktopPayload.bodyBase64)
      : undefined;
    const dataText = dataBytes ? new TextDecoder().decode(dataBytes) : '';
    return {
      status: desktopPayload.status ?? 0,
      dataText,
      dataBytes,
      headers: desktopPayload.headers || {},
    };
  }

  // On web, route through Express backend WebDAV proxy to bypass browser CORS restrictions
  const proxyRes = await fetch('/api/cloud/webdav', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      url,
      method,
      headers,
      bodyText,
      bodyBase64,
    }),
  });

  const payload = (await proxyRes.json()) as {
    status?: number;
    headers?: Record<string, string>;
    dataText?: string;
    dataBase64?: string;
    error?: string;
  };

  if (!proxyRes.ok) {
    throw new Error(payload.error || `Erreur relais Cloud WebDAV (${proxyRes.status}).`);
  }

  return {
    status: payload.status ?? 0,
    dataText: payload.dataText || '',
    dataBytes: payload.dataBase64 ? base64ToUint8Array(payload.dataBase64) : undefined,
    headers: payload.headers || {},
  };
}

function joinUrlPath(baseUrl: string, subPath: string): string {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const cleanSub = subPath
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return cleanSub ? `${cleanBase}/${cleanSub}` : `${cleanBase}/`;
}

function normalizeDecodedPath(pathname: string): string {
  try {
    return decodeURIComponent(pathname).replace(/\/+$/, '');
  } catch {
    return pathname.replace(/\/+$/, '');
  }
}

function parseWebDavPropfind(xmlText: string, requestUrl: string, baseRootUrl: string): CloudRemoteItem[] {
  const parser = new DOMParser();
  const xml = parser.parseFromString(xmlText, 'application/xml');
  if (xml.getElementsByTagName('parsererror').length > 0) {
    throw new Error('Réponse XML WebDAV invalide (vérifiez l’URL WebDAV du serveur).');
  }
  const responses = Array.from(xml.getElementsByTagNameNS('*', 'response'));
  const reqPathname = normalizeDecodedPath(new URL(requestUrl).pathname);
  const rootPathname = normalizeDecodedPath(new URL(baseRootUrl).pathname);

  const items: CloudRemoteItem[] = [];
  for (const resp of responses) {
    const statusText = resp.getElementsByTagNameNS('*', 'status')[0]?.textContent || '';
    if (statusText && /\s(4\d\d|5\d\d)\s/.test(statusText) && resp.getElementsByTagNameNS('*', 'propstat').length === 1) {
      continue;
    }

    const href = resp.getElementsByTagNameNS('*', 'href')[0]?.textContent?.trim() || '';
    if (!href) continue;
    const resolved = new URL(href, requestUrl);
    const resolvedPathname = normalizeDecodedPath(resolved.pathname);
    if (resolvedPathname === reqPathname) continue;

    const isDirectory =
      resp.getElementsByTagNameNS('*', 'collection').length > 0 || href.endsWith('/');
    const rawSize = resp.getElementsByTagNameNS('*', 'getcontentlength')[0]?.textContent;
    const rawMime = resp.getElementsByTagNameNS('*', 'getcontenttype')[0]?.textContent;
    const rawMod = resp.getElementsByTagNameNS('*', 'getlastmodified')[0]?.textContent;

    const segments = resolvedPathname.split('/').filter(Boolean);
    const name = segments[segments.length - 1] || href;
    if (!name) continue;

    let relPath = resolvedPathname;
    if (relPath.toLowerCase().startsWith(rootPathname.toLowerCase())) {
      relPath = relPath.slice(rootPathname.length);
    }
    relPath = relPath.replace(/^\/+|\/+$/g, '');

    items.push({
      id: resolved.toString(),
      name,
      path: relPath || name,
      isDirectory,
      size: rawSize ? Number.parseInt(rawSize, 10) : undefined,
      mimeType: rawMime || undefined,
      modifiedTime: rawMod || undefined,
      downloadUrl: resolved.toString(),
    });
  }

  return items.sort((a, b) => {
    if (a.isDirectory && !b.isDirectory) return -1;
    if (!a.isDirectory && b.isDirectory) return 1;
    return a.name.localeCompare(b.name, 'fr');
  });
}

// ============================================================================
// Unified Real Cloud Operations (with automatic token refresh & WebDAV fallbacks)
// ============================================================================

const PROPFIND_XML = `<?xml version="1.0" encoding="utf-8" ?>
<d:propfind xmlns:d="DAV:">
  <d:prop>
    <d:resourcetype/>
    <d:getcontentlength/>
    <d:getcontenttype/>
    <d:getlastmodified/>
  </d:prop>
</d:propfind>`;

export async function verifyAndNormalizeCloudAccount(
  account: CloudAccount
): Promise<{ account: CloudAccount; items: CloudRemoteItem[] }> {
  const providerMeta = getCloudProviderMeta(account.provider);
  if (providerMeta.authKind !== 'webdav') {
    const items = await listCloudFolder(account, '');
    return { account, items };
  }

  try {
    const resolvedBase = resolveWebDavBaseUrl(account);
    const normalizedAcc: CloudAccount = { ...account, serverUrl: resolvedBase };
    const items = await listCloudFolder(normalizedAcc, '');
    return { account: normalizedAcc, items };
  } catch (err) {
    // Nextcloud / ownCloud fallback to /remote.php/webdav if /remote.php/dav/files/{user} fails
    if (account.provider === 'nextcloud') {
      const fallbackUrl = getNextcloudFallbackBaseUrl(account);
      if (fallbackUrl && fallbackUrl !== account.serverUrl) {
        try {
          const fallbackAcc: CloudAccount = { ...account, serverUrl: fallbackUrl };
          const items = await listCloudFolder(fallbackAcc, '');
          return { account: fallbackAcc, items };
        } catch {
          // Throw original error below
        }
      }
    }

    // pCloud automatic EU <-> US datacenter fallback
    if (account.provider === 'pcloud') {
      const current = (account.serverUrl || '').toLowerCase();
      const alternate = current.includes('ewebdav.pcloud.com')
        ? 'https://webdav.pcloud.com'
        : current.includes('webdav.pcloud.com')
        ? 'https://ewebdav.pcloud.com'
        : null;
      if (alternate) {
        try {
          const altAcc: CloudAccount = {
            ...account,
            serverUrl: alternate,
            region: alternate.includes('ewebdav') ? 'EU' : 'US',
          };
          const items = await listCloudFolder(altAcc, '');
          return { account: altAcc, items };
        } catch {
          // Throw original error below
        }
      }
    }

    throw err;
  }
}

export async function listCloudFolder(
  rawAccount: CloudAccount,
  folderPathOrId = '',
  onAccountRefreshed?: (updated: CloudAccount) => void
): Promise<CloudRemoteItem[]> {
  let account = await ensureFreshToken(rawAccount, onAccountRefreshed);

  if (account.provider === 'google-drive') {
    const fetchGoogleList = (acc: CloudAccount) => {
      const token = acc.accessToken;
      if (!token) throw new Error('Connexion Google Drive requise.');
      const parentId = folderPathOrId || 'root';
      const q = encodeURIComponent(`'${parentId}' in parents and trashed = false`);
      const url = `https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=folder,modifiedTime%20desc&pageSize=100&fields=files(id,name,mimeType,size,modifiedTime,webViewLink)`;
      return fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
      });
    };
    let res = await fetchGoogleList(account);
    if (res.status === 401 && account.refreshToken && account.clientId) {
      account = await refreshCloudAccountToken(account);
      onAccountRefreshed?.(account);
      res = await fetchGoogleList(account);
    }
    if (res.status === 401) {
      throw new Error('Session Google Drive expirée (401) — reconnectez votre compte Google.');
    }
    if (!res.ok) {
      throw new Error(`Erreur Google Drive (${res.status}) : ${await res.text()}`);
    }
    const data = (await res.json()) as {
      files?: Array<{
        id: string;
        name: string;
        mimeType: string;
        size?: string;
        modifiedTime?: string;
        webViewLink?: string;
      }>;
    };
    return (data.files || []).map((f) => ({
      id: f.id,
      name: f.name,
      path: f.id,
      isDirectory: f.mimeType === 'application/vnd.google-apps.folder',
      size: f.size ? Number.parseInt(f.size, 10) : undefined,
      mimeType: f.mimeType,
      modifiedTime: f.modifiedTime,
      webUrl: f.webViewLink,
    }));
  }

  if (account.provider === 'onedrive') {
    const fetchOneDrive = async (acc: CloudAccount) => {
      const token = acc.accessToken;
      if (!token) throw new Error('Connexion Microsoft OneDrive requise.');
      const cleanId = folderPathOrId.trim();
      const endpoint = cleanId
        ? `https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(cleanId)}/children?$top=100`
        : 'https://graph.microsoft.com/v1.0/me/drive/root/children?$top=100';

      return fetch(endpoint, {
        headers: { Authorization: `Bearer ${token}` },
      });
    };

    let res = await fetchOneDrive(account);
    if (res.status === 401 && account.refreshToken) {
      account = await refreshCloudAccountToken(account);
      onAccountRefreshed?.(account);
      res = await fetchOneDrive(account);
    }
    if (res.status === 401) {
      throw new Error('Jeton Microsoft OneDrive expiré (401) — reconnectez votre compte.');
    }
    if (!res.ok) {
      throw new Error(`Erreur Microsoft OneDrive (${res.status}) : ${await res.text()}`);
    }
    const json = (await res.json()) as {
      value?: Array<{
        id: string;
        name: string;
        size?: number;
        lastModifiedDateTime?: string;
        webUrl?: string;
        folder?: { childCount?: number };
        file?: { mimeType?: string };
        '@microsoft.graph.downloadUrl'?: string;
      }>;
    };
    return (json.value || [])
      .map((item) => ({
        id: item.id,
        name: item.name,
        path: item.id,
        isDirectory: Boolean(item.folder),
        size: item.size,
        mimeType: item.file?.mimeType,
        modifiedTime: item.lastModifiedDateTime,
        downloadUrl: item['@microsoft.graph.downloadUrl'],
        webUrl: item.webUrl,
      }))
      .sort((a, b) => {
        if (a.isDirectory && !b.isDirectory) return -1;
        if (!a.isDirectory && b.isDirectory) return 1;
        return a.name.localeCompare(b.name, 'fr');
      });
  }

  if (account.provider === 'dropbox') {
    const fetchDropbox = async (acc: CloudAccount) => {
      const token = acc.accessToken;
      if (!token) throw new Error('Connexion Dropbox requise.');
      const path = folderPathOrId ? `/${folderPathOrId.replace(/^\/+/, '')}` : '';
      return fetch('https://api.dropboxapi.com/2/files/list_folder', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ path, limit: 100 }),
      });
    };

    let res = await fetchDropbox(account);
    if (res.status === 401 && account.refreshToken) {
      account = await refreshCloudAccountToken(account);
      onAccountRefreshed?.(account);
      res = await fetchDropbox(account);
    }
    if (res.status === 401) {
      throw new Error('Jeton Dropbox expiré (401) — reconnectez votre compte.');
    }
    if (!res.ok) {
      throw new Error(`Erreur Dropbox (${res.status}) : ${await res.text()}`);
    }
    const data = (await res.json()) as {
      entries?: Array<{
        '.tag': 'file' | 'folder' | 'deleted';
        id: string;
        name: string;
        path_display?: string;
        path_lower?: string;
        size?: number;
        client_modified?: string;
        server_modified?: string;
      }>;
    };
    return (data.entries || [])
      .filter((e) => e['.tag'] !== 'deleted')
      .map((e) => ({
        id: e.id,
        name: e.name,
        path: e.path_display || e.path_lower || `/${e.name}`,
        isDirectory: e['.tag'] === 'folder',
        size: e.size,
        modifiedTime: e.server_modified || e.client_modified,
      }))
      .sort((a, b) => {
        if (a.isDirectory && !b.isDirectory) return -1;
        if (!a.isDirectory && b.isDirectory) return 1;
        return a.name.localeCompare(b.name, 'fr');
      });
  }

  // WebDAV (Nextcloud, ownCloud, kDrive, pCloud, Koofr, generic WebDAV)
  const rootUrl = resolveWebDavBaseUrl(account);
  const targetUrl = joinUrlPath(rootUrl, folderPathOrId);
  const headers: Record<string, string> = {
    Depth: '1',
    'Content-Type': 'application/xml; charset=utf-8',
  };
  const auth = buildBasicAuthHeader(account.username, account.password);
  if (auth) headers.Authorization = auth;

  const res = await webdavRequestBytes(targetUrl, 'PROPFIND', headers, PROPFIND_XML);
  if (res.status === 401 || res.status === 403) {
    throw new Error(
      'Identifiants refusés (HTTP 401/403). Si la double authentification (2FA) est activée, utilisez un mot de passe d’application.'
    );
  }
  if (res.status === 404 || res.status === 405) {
    throw new Error(
      `Chemin WebDAV introuvable ou méthode refusée (HTTP ${res.status}) sur ${targetUrl}.`
    );
  }
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`Serveur Cloud WebDAV inaccessible (HTTP ${res.status}).`);
  }

  return parseWebDavPropfind(res.dataText, targetUrl, rootUrl);
}

export async function downloadCloudFileBytes(
  rawAccount: CloudAccount,
  item: CloudRemoteItem,
  onAccountRefreshed?: (updated: CloudAccount) => void
): Promise<{ bytes: Uint8Array; mimeType: string; fileName: string }> {
  let account = await ensureFreshToken(rawAccount, onAccountRefreshed);

  if (account.provider === 'google-drive') {
    let outName = item.name;
    let outMime = item.mimeType || 'application/octet-stream';
    let url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(item.id)}?alt=media`;

    if (item.mimeType === 'application/vnd.google-apps.document') {
      outMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(item.id)}/export?mimeType=${encodeURIComponent(outMime)}`;
      if (!outName.toLowerCase().endsWith('.docx')) outName = `${outName}.docx`;
    } else if (
      item.mimeType === 'application/vnd.google-apps.spreadsheet' ||
      item.mimeType === 'application/vnd.google-apps.presentation'
    ) {
      outMime = 'application/pdf';
      url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(item.id)}/export?mimeType=application/pdf`;
      if (!outName.toLowerCase().endsWith('.pdf')) outName = `${outName}.pdf`;
    }

    const doDownload = (acc: CloudAccount) => {
      const token = acc.accessToken;
      if (!token) throw new Error('Connexion Google Drive requise.');
      return fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
      });
    };

    let res = await doDownload(account);
    if (res.status === 401 && account.refreshToken && account.clientId) {
      account = await refreshCloudAccountToken(account);
      onAccountRefreshed?.(account);
      res = await doDownload(account);
    }
    if (res.status === 401) {
      throw new Error('Session Google Drive expirée (401) — reconnectez votre compte.');
    }
    if (!res.ok) {
      throw new Error(`Téléchargement Google Drive impossible (${res.status}).`);
    }
    return {
      bytes: new Uint8Array(await res.arrayBuffer()),
      mimeType: outMime,
      fileName: outName,
    };
  }

  if (account.provider === 'onedrive') {
    const doDownload = (acc: CloudAccount) => {
      const token = acc.accessToken;
      if (!token) throw new Error('Connexion Microsoft OneDrive requise.');
      const contentUrl = `https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(item.id)}/content`;
      return fetch(contentUrl, {
        headers: { Authorization: `Bearer ${token}` },
      });
    };

    let res = await doDownload(account);
    if (res.status === 401 && account.refreshToken) {
      account = await refreshCloudAccountToken(account);
      onAccountRefreshed?.(account);
      res = await doDownload(account);
    }
    if (!res.ok) {
      throw new Error(`Téléchargement OneDrive impossible (${res.status}).`);
    }
    return {
      bytes: new Uint8Array(await res.arrayBuffer()),
      mimeType: item.mimeType || res.headers.get('content-type') || 'application/octet-stream',
      fileName: item.name,
    };
  }

  if (account.provider === 'dropbox') {
    const doDownload = (acc: CloudAccount) => {
      const token = acc.accessToken;
      if (!token) throw new Error('Connexion Dropbox requise.');
      return fetch('https://content.dropboxapi.com/2/files/download', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Dropbox-API-Arg': JSON.stringify({ path: item.path }),
        },
      });
    };

    let res = await doDownload(account);
    if (res.status === 401 && account.refreshToken) {
      account = await refreshCloudAccountToken(account);
      onAccountRefreshed?.(account);
      res = await doDownload(account);
    }
    if (!res.ok) {
      throw new Error(`Téléchargement Dropbox impossible (${res.status}).`);
    }
    return {
      bytes: new Uint8Array(await res.arrayBuffer()),
      mimeType: item.mimeType || 'application/octet-stream',
      fileName: item.name,
    };
  }

  // WebDAV GET
  const rootUrl = resolveWebDavBaseUrl(account);
  const url = item.downloadUrl || joinUrlPath(rootUrl, item.path);
  const headers: Record<string, string> = {};
  const auth = buildBasicAuthHeader(account.username, account.password);
  if (auth) headers.Authorization = auth;

  const res = await webdavRequestBytes(url, 'GET', headers);
  if (res.status < 200 || res.status >= 300 || !res.dataBytes) {
    throw new Error(`Téléchargement WebDAV impossible (HTTP ${res.status}).`);
  }
  return {
    bytes: res.dataBytes,
    mimeType:
      item.mimeType || res.headers['content-type'] || 'application/octet-stream',
    fileName: item.name,
  };
}

export async function uploadCloudFile(
  rawAccount: CloudAccount,
  folderPathOrId: string,
  fileName: string,
  bytes: Uint8Array,
  mimeType = 'application/octet-stream',
  onAccountRefreshed?: (updated: CloudAccount) => void
): Promise<void> {
  let account = await ensureFreshToken(rawAccount, onAccountRefreshed);

  if (account.provider === 'google-drive') {
    const boundary = `pivot-drive-${Date.now()}`;
    const metadata: Record<string, unknown> = { name: fileName };
    if (folderPathOrId) {
      metadata.parents = [folderPathOrId];
    }
    const headerPart = new TextEncoder().encode(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(
        metadata
      )}\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`
    );
    const footerPart = new TextEncoder().encode(`\r\n--${boundary}--`);
    const body = new Uint8Array(headerPart.length + bytes.length + footerPart.length);
    body.set(headerPart, 0);
    body.set(bytes, headerPart.length);
    body.set(footerPart, headerPart.length + bytes.length);

    const doUpload = (acc: CloudAccount) => {
      const token = acc.accessToken;
      if (!token) throw new Error('Connexion Google Drive requise.');
      return fetch(
        'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': `multipart/related; boundary=${boundary}`,
          },
          body,
        }
      );
    };

    let res = await doUpload(account);
    if (res.status === 401 && account.refreshToken && account.clientId) {
      account = await refreshCloudAccountToken(account);
      onAccountRefreshed?.(account);
      res = await doUpload(account);
    }
    if (!res.ok) {
      throw new Error(`Envoi Google Drive échoué (${res.status}) : ${await res.text()}`);
    }
    return;
  }

  if (account.provider === 'onedrive') {
    const doUpload = (acc: CloudAccount) => {
      const token = acc.accessToken;
      if (!token) throw new Error('Connexion Microsoft OneDrive requise.');
      const targetUrl = folderPathOrId
        ? `https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(
            folderPathOrId
          )}:/${encodeURIComponent(fileName)}:/content`
        : `https://graph.microsoft.com/v1.0/me/drive/root:/${encodeURIComponent(
            fileName
          )}:/content`;

      return fetch(targetUrl, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': mimeType,
        },
        body: new Blob([new Uint8Array(bytes)]),
      });
    };

    let res = await doUpload(account);
    if (res.status === 401 && account.refreshToken) {
      account = await refreshCloudAccountToken(account);
      onAccountRefreshed?.(account);
      res = await doUpload(account);
    }
    if (!res.ok) {
      throw new Error(`Envoi OneDrive échoué (${res.status}) : ${await res.text()}`);
    }
    return;
  }

  if (account.provider === 'dropbox') {
    const doUpload = (acc: CloudAccount) => {
      const token = acc.accessToken;
      if (!token) throw new Error('Connexion Dropbox requise.');
      const prefix = folderPathOrId ? `/${folderPathOrId.replace(/^\/+|\/+$/g, '')}` : '';
      const dropboxPath = `${prefix}/${fileName}`;
      return fetch('https://content.dropboxapi.com/2/files/upload', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Dropbox-API-Arg': JSON.stringify({
            path: dropboxPath,
            mode: 'overwrite',
            autorename: true,
          }),
          'Content-Type': 'application/octet-stream',
        },
        body: new Blob([new Uint8Array(bytes)]),
      });
    };

    let res = await doUpload(account);
    if (res.status === 401 && account.refreshToken) {
      account = await refreshCloudAccountToken(account);
      onAccountRefreshed?.(account);
      res = await doUpload(account);
    }
    if (!res.ok) {
      throw new Error(`Envoi Dropbox échoué (${res.status}) : ${await res.text()}`);
    }
    return;
  }

  // WebDAV PUT
  const rootUrl = resolveWebDavBaseUrl(account);
  const sub = folderPathOrId
    ? `${folderPathOrId.replace(/\/+$/, '')}/${fileName}`
    : fileName;
  const targetUrl = joinUrlPath(rootUrl, sub);
  const headers: Record<string, string> = {
    'Content-Type': mimeType,
  };
  const auth = buildBasicAuthHeader(account.username, account.password);
  if (auth) headers.Authorization = auth;

  const res = await webdavRequestBytes(targetUrl, 'PUT', headers, bytes);
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`Envoi WebDAV échoué (HTTP ${res.status}).`);
  }
}

export async function createCloudFolder(
  rawAccount: CloudAccount,
  folderPathOrId: string,
  folderName: string,
  onAccountRefreshed?: (updated: CloudAccount) => void
): Promise<void> {
  const cleanName = folderName.trim();
  if (!cleanName) throw new Error('Nom de dossier requis.');
  let account = await ensureFreshToken(rawAccount, onAccountRefreshed);

  if (account.provider === 'google-drive') {
    const metadata: Record<string, unknown> = {
      name: cleanName,
      mimeType: 'application/vnd.google-apps.folder',
    };
    if (folderPathOrId) {
      metadata.parents = [folderPathOrId];
    }
    const doCreate = (acc: CloudAccount) => {
      const token = acc.accessToken;
      if (!token) throw new Error('Connexion Google Drive requise.');
      return fetch('https://www.googleapis.com/drive/v3/files', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(metadata),
      });
    };

    let res = await doCreate(account);
    if (res.status === 401 && account.refreshToken && account.clientId) {
      account = await refreshCloudAccountToken(account);
      onAccountRefreshed?.(account);
      res = await doCreate(account);
    }
    if (!res.ok) {
      throw new Error(`Création de dossier Google Drive échouée (${res.status}).`);
    }
    return;
  }

  if (account.provider === 'onedrive') {
    const doCreate = (acc: CloudAccount) => {
      const token = acc.accessToken;
      if (!token) throw new Error('Connexion Microsoft OneDrive requise.');
      const endpoint = folderPathOrId
        ? `https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(folderPathOrId)}/children`
        : 'https://graph.microsoft.com/v1.0/me/drive/root/children';
      return fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: cleanName,
          folder: {},
          '@microsoft.graph.conflictBehavior': 'rename',
        }),
      });
    };

    let res = await doCreate(account);
    if (res.status === 401 && account.refreshToken) {
      account = await refreshCloudAccountToken(account);
      onAccountRefreshed?.(account);
      res = await doCreate(account);
    }
    if (!res.ok) {
      throw new Error(`Création de dossier OneDrive échouée (${res.status}).`);
    }
    return;
  }

  if (account.provider === 'dropbox') {
    const doCreate = (acc: CloudAccount) => {
      const token = acc.accessToken;
      if (!token) throw new Error('Connexion Dropbox requise.');
      const prefix = folderPathOrId ? `/${folderPathOrId.replace(/^\/+|\/+$/g, '')}` : '';
      return fetch('https://api.dropboxapi.com/2/files/create_folder_v2', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ path: `${prefix}/${cleanName}`, autorename: true }),
      });
    };

    let res = await doCreate(account);
    if (res.status === 401 && account.refreshToken) {
      account = await refreshCloudAccountToken(account);
      onAccountRefreshed?.(account);
      res = await doCreate(account);
    }
    if (!res.ok) {
      throw new Error(`Création de dossier Dropbox échouée (${res.status}).`);
    }
    return;
  }

  // WebDAV MKCOL
  const rootUrl = resolveWebDavBaseUrl(account);
  const sub = folderPathOrId
    ? `${folderPathOrId.replace(/\/+$/, '')}/${cleanName}`
    : cleanName;
  const targetUrl = `${joinUrlPath(rootUrl, sub).replace(/\/+$/, '')}/`;
  const headers: Record<string, string> = {};
  const auth = buildBasicAuthHeader(account.username, account.password);
  if (auth) headers.Authorization = auth;

  const res = await webdavRequestBytes(targetUrl, 'MKCOL', headers);
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`Création de dossier WebDAV échouée (HTTP ${res.status}).`);
  }
}

export async function deleteCloudRemoteItem(
  rawAccount: CloudAccount,
  item: CloudRemoteItem,
  onAccountRefreshed?: (updated: CloudAccount) => void
): Promise<void> {
  let account = await ensureFreshToken(rawAccount, onAccountRefreshed);

  if (account.provider === 'google-drive') {
    const doDelete = (acc: CloudAccount) => {
      const token = acc.accessToken;
      if (!token) throw new Error('Connexion Google Drive requise.');
      return fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(item.id)}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        }
      );
    };
    let res = await doDelete(account);
    if (res.status === 401 && account.refreshToken && account.clientId) {
      account = await refreshCloudAccountToken(account);
      onAccountRefreshed?.(account);
      res = await doDelete(account);
    }
    if (!res.ok) throw new Error(`Suppression Google Drive échouée (${res.status}).`);
    return;
  }

  if (account.provider === 'onedrive') {
    const doDelete = (acc: CloudAccount) => {
      const token = acc.accessToken;
      if (!token) throw new Error('Connexion Microsoft OneDrive requise.');
      return fetch(
        `https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(item.id)}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        }
      );
    };
    let res = await doDelete(account);
    if (res.status === 401 && account.refreshToken) {
      account = await refreshCloudAccountToken(account);
      onAccountRefreshed?.(account);
      res = await doDelete(account);
    }
    if (!res.ok) throw new Error(`Suppression OneDrive échouée (${res.status}).`);
    return;
  }

  if (account.provider === 'dropbox') {
    const doDelete = (acc: CloudAccount) => {
      const token = acc.accessToken;
      if (!token) throw new Error('Connexion Dropbox requise.');
      return fetch('https://api.dropboxapi.com/2/files/delete_v2', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ path: item.path }),
      });
    };
    let res = await doDelete(account);
    if (res.status === 401 && account.refreshToken) {
      account = await refreshCloudAccountToken(account);
      onAccountRefreshed?.(account);
      res = await doDelete(account);
    }
    if (!res.ok) throw new Error(`Suppression Dropbox échouée (${res.status}).`);
    return;
  }

  const rootUrl = resolveWebDavBaseUrl(account);
  const url = item.downloadUrl || joinUrlPath(rootUrl, item.path);
  const headers: Record<string, string> = {};
  const auth = buildBasicAuthHeader(account.username, account.password);
  if (auth) headers.Authorization = auth;

  const res = await webdavRequestBytes(url, 'DELETE', headers);
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`Suppression WebDAV échouée (HTTP ${res.status}).`);
  }
}
