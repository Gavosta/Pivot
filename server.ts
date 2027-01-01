import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import { spawn } from 'node:child_process';
import { createHash, timingSafeEqual } from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const requireCjs = createRequire(import.meta.url);
const desktopBridge = requireCjs('./electron/desktopBridge.cjs') as {
  LAN_SHARE_PORT: number;
  startWindowsWifiShareServer: (
    port?: number,
    onActivePort?: (port: number) => void
  ) => Promise<http.Server | null>;
  handleDesktopBridgeRoute: (
    req: http.IncomingMessage,
    res: http.ServerResponse,
    pathname: string,
    reqUrl: URL,
    options?: {
      wifiShareRunning?: boolean;
      wifiShareActivePort?: number;
      preParsedBody?: unknown;
    }
  ) => Promise<boolean>;
};

let localWifiShareRunning = false;
let localWifiSharePort = desktopBridge.LAN_SHARE_PORT || 8765;

function getOwnLocalHostAddresses(): Set<string> {
  const ips = new Set<string>(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
  try {
    const ifaces = os.networkInterfaces();
    for (const addrs of Object.values(ifaces)) {
      if (!Array.isArray(addrs)) continue;
      for (const addr of addrs) {
        if (!addr?.address) continue;
        const clean = addr.address.toLowerCase();
        ips.add(clean);
        if (addr.family === 'IPv4') {
          ips.add(`::ffff:${clean}`);
        }
      }
    }
  } catch {
    // Ignore interface lookup errors
  }
  return ips;
}

function isLocalLoopbackDesktopRequest(req: Request): boolean {
  if (
    req.headers['x-forwarded-for'] ||
    req.headers['x-real-ip'] ||
    req.headers['forwarded'] ||
    req.headers['cf-connecting-ip']
  ) {
    return false;
  }
  const remote = String(req.socket?.remoteAddress || '')
    .trim()
    .toLowerCase();
  const zoneIdx = remote.indexOf('%');
  const cleanRemote = zoneIdx >= 0 ? remote.slice(0, zoneIdx) : remote;
  const ownAddrs = getOwnLocalHostAddresses();
  return ownAddrs.has(cleanRemote);
}

const PORT = Number.parseInt(process.env.PORT || '3000', 10) || 3000;
const remoteAccessPassword = process.env.PIVOT_REMOTE_ACCESS_PASSWORD || '';
const remoteAccessCredentialHash = remoteAccessPassword
  ? createHash('sha256').update(`pivot:${remoteAccessPassword}`).digest()
  : null;
const ALLOWED_WEBDAV_METHODS = new Set([
  'PROPFIND',
  'GET',
  'PUT',
  'DELETE',
  'MKCOL',
  'HEAD',
  'OPTIONS',
]);

function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase();
  if (!ip) return true;

  // Strip IPv6 zone index if present
  const zoneIdx = ip.indexOf('%');
  const cleanIp = zoneIdx >= 0 ? ip.slice(0, zoneIdx) : ip;

  // Handle IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1
  if (cleanIp.startsWith('::ffff:')) {
    return isPrivateOrReservedIp(cleanIp.slice(7));
  }

  const family = net.isIP(cleanIp);
  if (family === 4) {
    const parts = cleanIp.split('.').map((n) => Number.parseInt(n, 10));
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
    if (a >= 224) return true; // Multicast & reserved
    return false;
  }

  if (family === 6) {
    if (cleanIp === '::' || cleanIp === '::1') return true;
    if (cleanIp.startsWith('fe80:') || cleanIp.startsWith('feb') || cleanIp.startsWith('fe9') || cleanIp.startsWith('fea')) {
      return true; // fe80::/10 link-local
    }
    if (cleanIp.startsWith('fc') || cleanIp.startsWith('fd')) {
      return true; // fc00::/7 unique local
    }
    if (cleanIp.startsWith('ff')) {
      return true; // ff00::/8 multicast
    }
    return false;
  }

  return true;
}

function isLinkLocalOrAlwaysBlockedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase();
  if (!ip) return true;
  const zoneIdx = ip.indexOf('%');
  const cleanIp = zoneIdx >= 0 ? ip.slice(0, zoneIdx) : ip;
  if (cleanIp.startsWith('::ffff:')) {
    return isLinkLocalOrAlwaysBlockedIp(cleanIp.slice(7));
  }
  const family = net.isIP(cleanIp);
  if (family === 4) {
    const parts = cleanIp.split('.').map((n) => Number.parseInt(n, 10));
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 cloud metadata / link-local
    if (a >= 224) return true; // Multicast & reserved
    return false;
  }
  if (family === 6) {
    if (cleanIp === '::') return true;
    if (cleanIp.startsWith('fe80:') || cleanIp.startsWith('feb') || cleanIp.startsWith('fe9') || cleanIp.startsWith('fea')) {
      return true;
    }
    if (cleanIp.startsWith('ff')) return true;
    return false;
  }
  return true;
}

function isLoopbackIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^::ffff:/, '');
  return ip === '::1' || ip === '127.0.0.1' || ip.startsWith('127.');
}

async function assertSafePublicWebDavUrl(
  rawUrl: string,
  allowLocalOrTailnet = false
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('URL WebDAV invalide.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Seuls les protocoles HTTPS et HTTP sont autorisés pour le Cloud WebDAV.');
  }

  const host = parsed.hostname.trim().toLowerCase();
  const targetPort =
    Number.parseInt(parsed.port || '', 10) || (parsed.protocol === 'https:' ? 443 : 80);

  if (!host) {
    throw new Error('Nom d’hôte WebDAV manquant.');
  }

  if (
    !allowLocalOrTailnet &&
    (host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal'))
  ) {
    throw new Error(
      'Les adresses locales, LAN ou Tailscale nécessitent l’application Android, le logiciel Windows Pivot ou le serveur local sur le même réseau/tailnet.'
    );
  }

  if (
    (host === 'localhost' || host.endsWith('.localhost')) &&
    targetPort === PORT
  ) {
    throw new Error('Auto-requête vers le serveur Pivot refusée.');
  }

  if (net.isIP(host)) {
    if (isLinkLocalOrAlwaysBlockedIp(host)) {
      throw new Error('Adresse IP système non autorisée sur le relais Cloud.');
    }
    if (isLoopbackIp(host) && targetPort === PORT) {
      throw new Error('Auto-requête vers le serveur Pivot refusée.');
    }
    if (!allowLocalOrTailnet && isPrivateOrReservedIp(host)) {
      throw new Error(
        'Adresse IP privée ou Tailscale non joignable depuis le relais Cloud distant : ouvrez l’app Android ou Windows Pivot connectée à Tailscale.'
      );
    }
    return parsed;
  }

  const records = await dns.lookup(host, { all: true });
  if (!records || records.length === 0) {
    throw new Error(`Nom d’hôte introuvable : ${host}`);
  }
  for (const rec of records) {
    if (isLinkLocalOrAlwaysBlockedIp(rec.address)) {
      throw new Error(
        'L’adresse résolue du serveur pointe vers une plage système non autorisée.'
      );
    }
    if (isLoopbackIp(rec.address) && targetPort === PORT) {
      throw new Error('Auto-requête vers le serveur Pivot refusée.');
    }
    if (!allowLocalOrTailnet && isPrivateOrReservedIp(rec.address)) {
      throw new Error(
        'L’adresse résolue du serveur pointe vers un réseau privé ou Tailscale non joignable depuis ce serveur distant : utilisez l’app Android ou Windows Pivot.'
      );
    }
  }
  return parsed;
}


async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  app.use((req: Request, res: Response, next) => {
    if (!remoteAccessCredentialHash) {
      next();
      return;
    }

    const authorization = req.headers.authorization || '';
    const match = authorization.match(/^Basic\s+([A-Za-z0-9+/=]+)$/i);
    let suppliedCredentialHash = Buffer.alloc(remoteAccessCredentialHash.length);
    if (match) {
      const credential = Buffer.from(match[1], 'base64').toString('utf8');
      suppliedCredentialHash = createHash('sha256').update(credential).digest();
    }
    if (timingSafeEqual(suppliedCredentialHash, remoteAccessCredentialHash)) {
      next();
      return;
    }

    res.setHeader('WWW-Authenticate', 'Basic realm="Pivot remote access", charset="UTF-8"');
    res.setHeader('Cache-Control', 'no-store');
    res.status(401).send('Authentification requise.');
  });

  app.use(express.json({ limit: '100mb' }));
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));

  // ============================================================================
  // Local Loopback Desktop Bridge (active only when running directly on user's PC)
  // ============================================================================
  app.use('/__pivot_desktop', async (req: Request, res: Response, next) => {
    const pathname = `/__pivot_desktop${req.path === '/' ? '' : req.path}`;
    if (!isLocalLoopbackDesktopRequest(req)) {
      if (pathname === '/__pivot_desktop/capabilities') {
        res.json({ available: false });
        return;
      }
      res.status(403).json({
        error: 'Le pont système local est uniquement accessible en local (localhost).',
      });
      return;
    }
    try {
      const reqUrl = new URL(req.originalUrl || req.url || '/', 'http://127.0.0.1');
      const handled = await desktopBridge.handleDesktopBridgeRoute(
        req,
        res,
        pathname,
        reqUrl,
        {
          wifiShareRunning: localWifiShareRunning,
          wifiShareActivePort: localWifiSharePort,
          preParsedBody: req.method === 'POST' ? req.body : undefined,
        }
      );
      if (!handled) next();
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Erreur pont bureau local',
        });
      }
    }
  });

  // ============================================================================
  // OAuth Callback Popup Landing Page (postMessage bridge for AI Studio iframe)
  // ============================================================================
  const handleOAuthCallbackPage = (req: Request, res: Response) => {
    const serverPayload = {
      type: 'PIVOT_OAUTH_CALLBACK',
      code: typeof req.query.code === 'string' ? req.query.code : '',
      access_token: '',
      expires_in: '',
      state: typeof req.query.state === 'string' ? req.query.state : '',
      error: typeof req.query.error === 'string' ? req.query.error : '',
      error_description:
        typeof req.query.error_description === 'string'
          ? req.query.error_description
          : '',
    };
    const serialized = JSON.stringify(serverPayload).replace(/</g, '\\u003c');

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.send(`<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Authentification Pivot</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; background: #f8fafc; color: #0f172a; }
    .card { background: #fff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 24px 28px; max-width: 380px; text-align: center; box-shadow: 0 10px 25px rgba(15,23,42,0.06); }
    h1 { font-size: 16px; margin: 0 0 8px; }
    p { font-size: 13px; color: #475569; margin: 0; line-height: 1.5; }
  </style>
</head>
<body>
  <div class="card">
    <h1 id="status-title">Authentification terminée</h1>
    <p id="status-desc">Retour à Pivot en cours... Vous pouvez fermer cette fenêtre si elle ne se ferme pas automatiquement.</p>
  </div>
  <script>
    (function () {
      var payload = ${serialized};
      if (window.location.hash) {
        var hp = new URLSearchParams(window.location.hash.replace(/^#/, ''));
        payload.code = payload.code || hp.get('code') || '';
        payload.access_token = hp.get('access_token') || '';
        payload.expires_in = hp.get('expires_in') || '';
        payload.state = hp.get('state') || payload.state;
        payload.error = payload.error || hp.get('error') || '';
        payload.error_description = payload.error_description || hp.get('error_description') || '';
      }
      if (payload.error) {
        document.getElementById('status-title').textContent = 'Connexion annulée ou refusée';
        document.getElementById('status-desc').textContent = payload.error_description || payload.error;
      }
      try {
        if (window.opener && !window.opener.closed) {
          window.opener.postMessage(payload, '*');
        }
      } catch (e) {}
      try {
        if (window.BroadcastChannel) {
          var ch = new BroadcastChannel('pivot_oauth_channel');
          ch.postMessage(payload);
          ch.close();
        }
      } catch (e) {}
      setTimeout(function () {
        try { window.close(); } catch (e) {}
      }, 250);
    })();
  </script>
</body>
</html>`);
  };

  app.get('/auth/callback', handleOAuthCallbackPage);
  app.get('/auth/callback/', handleOAuthCallbackPage);

  // ============================================================================
  // Public Cloud OAuth Configuration (never exposes secrets)
  // ============================================================================
  app.get('/api/cloud/oauth-config', (_req: Request, res: Response) => {
    res.json({
      onedriveClientId:
        process.env.ONEDRIVE_CLIENT_ID || process.env.VITE_ONEDRIVE_CLIENT_ID || '',
      dropboxAppKey:
        process.env.DROPBOX_APP_KEY || process.env.VITE_DROPBOX_APP_KEY || '',
      googleClientId:
        process.env.GOOGLE_OAUTH_CLIENT_ID ||
        process.env.VITE_GOOGLE_OAUTH_CLIENT_ID ||
        '',
      googleHasSecret: Boolean(process.env.GOOGLE_OAUTH_CLIENT_SECRET),
    });
  });

  // ============================================================================
  // OAuth 2.0 Token Exchange & Refresh Proxy (Google, OneDrive & Dropbox)
  // ============================================================================
  app.post('/api/cloud/oauth/token', async (req: Request, res: Response) => {
    try {
      const body = req.body as {
        provider?: string;
        grantType?: 'authorization_code' | 'refresh_token';
        clientId?: string;
        code?: string;
        redirectUri?: string;
        codeVerifier?: string;
        refreshToken?: string;
        scope?: string;
      };

      const provider = (body.provider || '').trim();
      const grantType = body.grantType === 'refresh_token' ? 'refresh_token' : 'authorization_code';

      let tokenEndpoint = '';
      let clientId = (body.clientId || '').trim();
      let clientSecret = '';

      if (provider === 'google-drive') {
        tokenEndpoint = 'https://oauth2.googleapis.com/token';
        clientId =
          clientId ||
          process.env.GOOGLE_OAUTH_CLIENT_ID ||
          process.env.VITE_GOOGLE_OAUTH_CLIENT_ID ||
          '';
        clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET || '';
      } else if (provider === 'onedrive') {
        tokenEndpoint = 'https://login.microsoftonline.com/common/oauth2/v2.0/token';
        clientId = clientId || process.env.ONEDRIVE_CLIENT_ID || process.env.VITE_ONEDRIVE_CLIENT_ID || '';
        clientSecret = process.env.ONEDRIVE_CLIENT_SECRET || '';
      } else if (provider === 'dropbox') {
        tokenEndpoint = 'https://api.dropboxapi.com/oauth2/token';
        clientId = clientId || process.env.DROPBOX_APP_KEY || process.env.VITE_DROPBOX_APP_KEY || '';
        clientSecret = process.env.DROPBOX_APP_SECRET || '';
      } else {
        res.status(400).json({ error: 'Fournisseur OAuth non supporté sur cet endpoint.' });
        return;
      }

      if (!clientId) {
        res.status(400).json({ error: 'Client ID / App Key requis.' });
        return;
      }

      const params = new URLSearchParams({
        client_id: clientId,
        grant_type: grantType,
      });

      if (grantType === 'authorization_code') {
        if (!body.code || !body.redirectUri) {
          res.status(400).json({ error: 'Code et redirectUri requis.' });
          return;
        }
        params.set('code', body.code);
        params.set('redirect_uri', body.redirectUri);
        if (body.codeVerifier) {
          params.set('code_verifier', body.codeVerifier);
        }
      } else {
        if (!body.refreshToken) {
          res.status(400).json({ error: 'refreshToken requis.' });
          return;
        }
        params.set('refresh_token', body.refreshToken);
      }

      if (provider === 'onedrive' && body.scope) {
        params.set('scope', body.scope);
      }
      if (clientSecret) {
        params.set('client_secret', clientSecret);
      }

      const upstream = await fetch(tokenEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: params.toString(),
      });

      const text = await upstream.text();
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(text) as Record<string, unknown>;
      } catch {
        parsed = { raw: text };
      }

      res.status(upstream.status).json(parsed);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur échange de jeton OAuth.',
      });
    }
  });

  // ============================================================================
  // Microsoft OneDrive Device Code Flow (works without Redirect URI in Azure)
  // ============================================================================
  app.post('/api/cloud/oauth/onedrive-device-code', async (req: Request, res: Response) => {
    try {
      const body = req.body as { clientId?: string; scope?: string };
      const clientId = (
        body.clientId ||
        process.env.ONEDRIVE_CLIENT_ID ||
        process.env.VITE_ONEDRIVE_CLIENT_ID ||
        ''
      ).trim();

      if (!clientId) {
        res.status(400).json({ error: 'Client ID Microsoft Entra / Azure requis.' });
        return;
      }

      const params = new URLSearchParams({
        client_id: clientId,
        scope: body.scope || 'Files.ReadWrite offline_access User.Read',
      });

      const upstream = await fetch(
        'https://login.microsoftonline.com/common/oauth2/v2.0/devicecode',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: params.toString(),
        }
      );

      const text = await upstream.text();
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(text) as Record<string, unknown>;
      } catch {
        parsed = { raw: text };
      }
      res.status(upstream.status).json(parsed);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Impossible de démarrer Device Code Microsoft.',
      });
    }
  });

  app.post('/api/cloud/oauth/onedrive-device-poll', async (req: Request, res: Response) => {
    try {
      const body = req.body as { clientId?: string; deviceCode?: string };
      const clientId = (
        body.clientId ||
        process.env.ONEDRIVE_CLIENT_ID ||
        process.env.VITE_ONEDRIVE_CLIENT_ID ||
        ''
      ).trim();
      const deviceCode = (body.deviceCode || '').trim();

      if (!clientId || !deviceCode) {
        res.status(400).json({ error: 'clientId et deviceCode requis.' });
        return;
      }

      const params = new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        client_id: clientId,
        device_code: deviceCode,
      });

      const upstream = await fetch(
        'https://login.microsoftonline.com/common/oauth2/v2.0/token',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: params.toString(),
        }
      );

      const text = await upstream.text();
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(text) as Record<string, unknown>;
      } catch {
        parsed = { raw: text };
      }
      res.status(upstream.status).json(parsed);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur vérification code Microsoft.',
      });
    }
  });

  // ============================================================================
  // Google OAuth 2.0 Device Code Flow (Option 2: zero Firebase / zero Redirect URI)
  // ============================================================================
  app.post('/api/cloud/oauth/google-device-code', async (req: Request, res: Response) => {
    try {
      const body = req.body as { clientId?: string; scope?: string };
      const clientId = (
        body.clientId ||
        process.env.GOOGLE_OAUTH_CLIENT_ID ||
        process.env.VITE_GOOGLE_OAUTH_CLIENT_ID ||
        ''
      ).trim();

      if (!clientId) {
        res.status(400).json({ error: 'Client ID OAuth Google requis.' });
        return;
      }

      const params = new URLSearchParams({
        client_id: clientId,
        scope:
          body.scope ||
          'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/documents',
      });

      const upstream = await fetch('https://oauth2.googleapis.com/device/code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: params.toString(),
      });

      const text = await upstream.text();
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(text) as Record<string, unknown>;
      } catch {
        parsed = { raw: text };
      }
      res.status(upstream.status).json(parsed);
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Impossible de démarrer la connexion par code Google.',
      });
    }
  });

  app.post('/api/cloud/oauth/google-device-poll', async (req: Request, res: Response) => {
    try {
      const body = req.body as { clientId?: string; deviceCode?: string };
      const clientId = (
        body.clientId ||
        process.env.GOOGLE_OAUTH_CLIENT_ID ||
        process.env.VITE_GOOGLE_OAUTH_CLIENT_ID ||
        ''
      ).trim();
      const deviceCode = (body.deviceCode || '').trim();
      const clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET || '';

      if (!clientId || !deviceCode) {
        res.status(400).json({ error: 'clientId et deviceCode requis.' });
        return;
      }

      const params = new URLSearchParams({
        client_id: clientId,
        device_code: deviceCode,
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      });
      if (clientSecret) {
        params.set('client_secret', clientSecret);
      }

      const upstream = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: params.toString(),
      });

      const text = await upstream.text();
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(text) as Record<string, unknown>;
      } catch {
        parsed = { raw: text };
      }
      res.status(upstream.status).json(parsed);
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Erreur vérification du code Google.',
      });
    }
  });

  // ============================================================================
  // Secure WebDAV Proxy (Nextcloud, Infomaniak kDrive, pCloud, Koofr, ownCloud)
  // ============================================================================
  app.post('/api/cloud/webdav', async (req: Request, res: Response) => {
    try {
      const body = req.body as {
        url?: string;
        method?: string;
        headers?: Record<string, string>;
        bodyText?: string;
        bodyBase64?: string;
      };

      const method = (body.method || 'GET').trim().toUpperCase();
      if (!ALLOWED_WEBDAV_METHODS.has(method)) {
        res.status(400).json({ error: `Méthode HTTP WebDAV non autorisée : ${method}` });
        return;
      }

      if (!body.url || typeof body.url !== 'string') {
        res.status(400).json({ error: 'URL WebDAV manquante.' });
        return;
      }

      const allowLocalOrTailnet = isLocalLoopbackDesktopRequest(req);
      let currentUrl = await assertSafePublicWebDavUrl(body.url, allowLocalOrTailnet);

      const forwardHeaders: Record<string, string> = {};
      if (body.headers && typeof body.headers === 'object') {
        const allowHeader = new Set([
          'authorization',
          'depth',
          'content-type',
          'accept',
          'overwrite',
          'user-agent',
        ]);
        for (const [k, v] of Object.entries(body.headers)) {
          const lower = k.toLowerCase();
          if (allowHeader.has(lower) && typeof v === 'string') {
            forwardHeaders[lower] = v;
          }
        }
      }
      if (!forwardHeaders['user-agent']) {
        forwardHeaders['user-agent'] = 'Pivot-Cloud-Client/1.0';
      }

      let payloadBuffer: Buffer | undefined;
      if (typeof body.bodyBase64 === 'string' && body.bodyBase64.length > 0) {
        payloadBuffer = Buffer.from(body.bodyBase64, 'base64');
      } else if (typeof body.bodyText === 'string' && body.bodyText.length > 0) {
        payloadBuffer = Buffer.from(body.bodyText, 'utf8');
      }

      let upstream: globalThis.Response | null = null;
      const originalHost = currentUrl.hostname.toLowerCase();

      for (let hop = 0; hop < 5; hop += 1) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 25000);
        try {
          const reqHeaders: Record<string, string> = { ...forwardHeaders };
          if (currentUrl.hostname.toLowerCase() !== originalHost) {
            delete reqHeaders.authorization;
          }
          upstream = await fetch(currentUrl.toString(), {
            method,
            headers: reqHeaders,
            body:
              method === 'GET' || method === 'HEAD' || !payloadBuffer
                ? undefined
                : new Uint8Array(payloadBuffer),
            redirect: 'manual',
            signal: controller.signal,
          });
        } finally {
          clearTimeout(timer);
        }

        if (
          upstream.status === 301 ||
          upstream.status === 302 ||
          upstream.status === 303 ||
          upstream.status === 307 ||
          upstream.status === 308
        ) {
          const loc = upstream.headers.get('location');
          if (!loc) break;
          const nextResolved = new URL(loc, currentUrl).toString();
          currentUrl = await assertSafePublicWebDavUrl(nextResolved, allowLocalOrTailnet);
          continue;
        }
        break;
      }

      if (!upstream) {
        res.status(502).json({ error: 'Aucune réponse du serveur WebDAV.' });
        return;
      }

      const respHeaders: Record<string, string> = {};
      upstream.headers.forEach((v, k) => {
        respHeaders[k.toLowerCase()] = v;
      });

      const ab = await upstream.arrayBuffer();
      const buf = Buffer.from(ab);
      const isBinaryGet = method === 'GET' && upstream.status >= 200 && upstream.status < 300;

      res.status(200).json({
        status: upstream.status,
        finalUrl: currentUrl.toString(),
        headers: respHeaders,
        dataText: isBinaryGet ? '' : buf.toString('utf8'),
        dataBase64: isBinaryGet ? buf.toString('base64') : '',
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Erreur proxy WebDAV.',
      });
    }
  });

  // ============================================================================
  // Nextcloud Login Flow v2 (Browser-based login without WebDAV paths)
  // ============================================================================
  app.post('/api/cloud/nextcloud-login-v2/start', async (req: Request, res: Response) => {
    try {
      const body = req.body as { serverUrl?: string };
      const rawInput = (body.serverUrl || '').trim();
      if (!rawInput) {
        res.status(400).json({ error: 'Adresse du serveur Nextcloud requise.' });
        return;
      }
      const withScheme = /^https?:\/\//i.test(rawInput) ? rawInput : `https://${rawInput}`;
      const baseClean = withScheme
        .replace(/\/remote\.php\/.*$/i, '')
        .replace(/\/index\.php\/.*$/i, '')
        .replace(/\/+$/, '');

      const allowLocalOrTailnet = isLocalLoopbackDesktopRequest(req);
      const safeBase = await assertSafePublicWebDavUrl(baseClean, allowLocalOrTailnet);
      const candidates = [
        `${safeBase.origin}/index.php/login/v2`,
        `${safeBase.origin}/login/v2`,
      ];

      let data: {
        login?: string;
        poll?: { endpoint?: string; token?: string };
      } | null = null;
      let lastStatus = 0;

      for (const endpoint of candidates) {
        const upstream = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'User-Agent': 'Pivot-Cloud-Client/1.0',
            Accept: 'application/json',
          },
        });
        lastStatus = upstream.status;
        if (upstream.ok) {
          data = (await upstream.json()) as {
            login?: string;
            poll?: { endpoint?: string; token?: string };
          };
          if (data?.login && data?.poll?.endpoint && data?.poll?.token) {
            break;
          }
        }
      }

      if (!data?.login || !data?.poll?.endpoint || !data?.poll?.token) {
        res.status(400).json({
          error: `Ce serveur Nextcloud ne supporte pas Login Flow v2 (HTTP ${lastStatus || 404}).`,
        });
        return;
      }

      const safeLogin = await assertSafePublicWebDavUrl(data.login, allowLocalOrTailnet);
      const safePoll = await assertSafePublicWebDavUrl(data.poll.endpoint, allowLocalOrTailnet);

      res.json({
        loginUrl: safeLogin.toString(),
        pollEndpoint: safePoll.toString(),
        pollToken: data.poll.token,
        serverOrigin: safeBase.origin,
      });
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error
            ? err.message
            : 'Impossible de démarrer la connexion Nextcloud.',
      });
    }
  });

  app.post('/api/cloud/nextcloud-login-v2/poll', async (req: Request, res: Response) => {
    try {
      const body = req.body as { pollEndpoint?: string; token?: string };
      const pollEndpoint = (body.pollEndpoint || '').trim();
      const token = (body.token || '').trim();
      if (!pollEndpoint || !token) {
        res.status(400).json({ error: 'pollEndpoint et token requis.' });
        return;
      }

      const allowLocalOrTailnet = isLocalLoopbackDesktopRequest(req);
      const safePoll = await assertSafePublicWebDavUrl(pollEndpoint, allowLocalOrTailnet);
      const upstream = await fetch(safePoll.toString(), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
          'User-Agent': 'Pivot-Cloud-Client/1.0',
        },
        body: new URLSearchParams({ token }).toString(),
      });

      if (upstream.status === 404) {
        res.json({ status: 'pending' });
        return;
      }
      if (!upstream.ok) {
        res.status(upstream.status).json({
          error: `Erreur vérification Nextcloud (${upstream.status}).`,
        });
        return;
      }

      const payload = (await upstream.json()) as {
        server?: string;
        loginName?: string;
        appPassword?: string;
      };
      if (!payload.server || !payload.loginName || !payload.appPassword) {
        res.json({ status: 'pending' });
        return;
      }

      res.json({
        status: 'authorized',
        server: payload.server,
        loginName: payload.loginName,
        appPassword: payload.appPassword,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Erreur vérification Nextcloud.',
      });
    }
  });

  // ============================================================================
  // Audio Expertise Engine (ffmpeg / ffprobe + Confined Server Audio Library)
  // ============================================================================
  const AUDIO_ALLOWED_FORMATS = new Set(['mp3', 'mp4', 'wav', 'flac']);
  const AUDIO_ALLOWED_BITRATES = new Set([64, 96, 128, 160, 192, 256, 320]);
  const AUDIO_ALLOWED_SAMPLE_RATES = new Set([
    16000, 22050, 32000, 42000, 44100, 48000, 88200, 96000,
  ]);
  const MP3_VALID_SAMPLE_RATES = [16000, 22050, 24000, 32000, 44100, 48000];
  const AAC_VALID_SAMPLE_RATES = [
    8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000, 64000, 88200, 96000,
  ];
  const AUDIO_ALLOWED_CHANNELS = new Set([1, 2, 3, 6, 8]);
  const AUDIO_ALLOWED_WAV_DEPTHS = new Set([16, 24, 32]);
  const AUDIO_ALLOWED_EXTS = new Set([
    '.mp3',
    '.mp4',
    '.m4a',
    '.wav',
    '.flac',
    '.ogg',
    '.opus',
    '.aac',
    '.aiff',
    '.aif',
    '.wma',
    '.webm',
  ]);
  const AUDIO_MIME_BY_FORMAT: Record<string, string> = {
    mp3: 'audio/mpeg',
    mp4: 'audio/mp4',
    m4a: 'audio/mp4',
    wav: 'audio/wav',
    flac: 'audio/flac',
    ogg: 'audio/ogg',
    opus: 'audio/opus',
    aac: 'audio/aac',
    aiff: 'audio/aiff',
    aif: 'audio/aiff',
    wma: 'audio/x-ms-wma',
    webm: 'audio/webm',
  };
  const SERVER_AUDIO_DIR = path.resolve(__dirname, '.pivot-server-audio');
  const SERVER_AUDIO_INDEX = path.join(SERVER_AUDIO_DIR, 'index.json');
  const SERVER_AUDIO_ID_RE = /^[a-f0-9]{16,32}$/;

  interface ServerAudioRecord {
    id: string;
    name: string;
    storedFile: string;
    size: number;
    mimeType: string;
    modifiedAt: number;
    createdAt: number;
  }

  function ensureServerAudioDir(): void {
    fs.mkdirSync(SERVER_AUDIO_DIR, { recursive: true });
  }

  function readServerAudioIndex(): ServerAudioRecord[] {
    try {
      ensureServerAudioDir();
      if (!fs.existsSync(SERVER_AUDIO_INDEX)) return [];
      const raw = JSON.parse(fs.readFileSync(SERVER_AUDIO_INDEX, 'utf8'));
      if (!Array.isArray(raw)) return [];
      return raw.filter(
        (item): item is ServerAudioRecord =>
          Boolean(item) &&
          typeof item.id === 'string' &&
          SERVER_AUDIO_ID_RE.test(item.id) &&
          typeof item.name === 'string' &&
          typeof item.storedFile === 'string' &&
          typeof item.size === 'number'
      );
    } catch {
      return [];
    }
  }

  function writeServerAudioIndex(records: ServerAudioRecord[]): void {
    ensureServerAudioDir();
    fs.writeFileSync(SERVER_AUDIO_INDEX, JSON.stringify(records, null, 2), 'utf8');
  }

  function sanitizeAudioDisplayName(raw: string): string {
    const base = path
      .basename(String(raw || 'audio.wav'))
      .replace(/[\x00-\x1f\x7f"\\/:*?<>|]/g, '_')
      .trim();
    return (base || 'audio.wav').slice(0, 180);
  }

  function resolveServerAudioPath(storedFile: string): string | null {
    const clean = path.basename(storedFile);
    const resolved = path.resolve(SERVER_AUDIO_DIR, clean);
    if (!resolved.startsWith(SERVER_AUDIO_DIR + path.sep)) return null;
    return resolved;
  }

  function runBinary(
    bin: 'ffmpeg' | 'ffprobe',
    args: string[],
    timeoutMs = 120_000
  ): Promise<{ code: number; stdout: string; stderr: string }> {
    return new Promise((resolve, reject) => {
      const child = spawn(bin, args, { shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
      let stdout = '';
      let stderr = '';
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          child.kill('SIGKILL');
          reject(new Error('Délai dépassé lors du traitement audio.'));
        }
      }, timeoutMs);

      child.stdout.on('data', (chunk: Buffer) => {
        if (stdout.length < 2_000_000) stdout += chunk.toString('utf8');
      });
      child.stderr.on('data', (chunk: Buffer) => {
        if (stderr.length < 500_000) stderr += chunk.toString('utf8');
      });
      child.on('error', (err) => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          reject(err);
        }
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          resolve({ code: code ?? 1, stdout, stderr });
        }
      });
    });
  }

  async function detectAudioBinary(bin: 'ffmpeg' | 'ffprobe'): Promise<boolean> {
    try {
      const res = await runBinary(bin, ['-version'], 5000);
      return res.code === 0;
    } catch {
      return false;
    }
  }

  function pickClosestRate(target: number, validRates: number[]): number {
    let best = validRates[0];
    let minDiff = Math.abs(target - best);
    for (const r of validRates) {
      const diff = Math.abs(target - r);
      if (diff < minDiff) {
        minDiff = diff;
        best = r;
      }
    }
    return best;
  }

  const audioRawParser = express.raw({
    type: ['application/octet-stream', 'audio/*', 'video/mp4'],
    limit: '300mb',
  });

  app.get('/api/audio/capabilities', async (_req: Request, res: Response) => {
    const [ffmpeg, ffprobe] = await Promise.all([
      detectAudioBinary('ffmpeg'),
      detectAudioBinary('ffprobe'),
    ]);
    res.json({
      ffmpeg,
      ffprobe,
      formats: ['mp3', 'mp4', 'wav', 'flac'],
      bitrates: [64, 96, 128, 160, 192, 256, 320],
      sampleRates: [16000, 22050, 32000, 42000, 44100, 48000, 88200, 96000],
      channels: [1, 2, 3, 6, 8],
    });
  });

  app.post('/api/audio/probe', audioRawParser, async (req: Request, res: Response) => {
    const buf = req.body;
    if (!Buffer.isBuffer(buf) || buf.length === 0) {
      res.status(400).json({ error: 'Aucun flux audio reçu.' });
      return;
    }
    const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'pivot-probe-'));
    const inputPath = path.join(tmpDir, 'input.bin');
    try {
      await fs.promises.writeFile(inputPath, buf);
      const out = await runBinary('ffprobe', [
        '-v',
        'quiet',
        '-print_format',
        'json',
        '-show_format',
        '-show_streams',
        inputPath,
      ]);
      if (out.code !== 0) {
        res.status(422).json({ error: 'Analyse audio impossible avec ffprobe.' });
        return;
      }
      const parsed = JSON.parse(out.stdout) as {
        format?: { format_name?: string; duration?: string; bit_rate?: string; size?: string };
        streams?: Array<{
          codec_type?: string;
          codec_name?: string;
          sample_rate?: string;
          channels?: number;
          channel_layout?: string;
          bits_per_sample?: number;
          bits_per_raw_sample?: string;
          bit_rate?: string;
          sample_fmt?: string;
        }>;
      };
      const audioStream = parsed.streams?.find((s) => s.codec_type === 'audio');
      if (!audioStream) {
        res.status(422).json({ error: 'Aucune piste audio détectée dans ce fichier.' });
        return;
      }
      const rawBitRate = Number(audioStream.bit_rate || parsed.format?.bit_rate || 0);
      const bitDepth =
        audioStream.bits_per_sample && audioStream.bits_per_sample > 0
          ? audioStream.bits_per_sample
          : Number(audioStream.bits_per_raw_sample || 0) ||
            (audioStream.sample_fmt?.includes('flt') || audioStream.sample_fmt?.includes('f32')
              ? 32
              : audioStream.sample_fmt?.includes('s24')
              ? 24
              : audioStream.sample_fmt?.includes('s16')
              ? 16
              : null);
      res.json({
        formatName: parsed.format?.format_name || '',
        codec: audioStream.codec_name || '',
        sampleRate: Number(audioStream.sample_rate || 0) || null,
        channels: audioStream.channels || null,
        channelLayout: audioStream.channel_layout || '',
        bitrateKbps: rawBitRate > 0 ? Math.round(rawBitRate / 1000) : null,
        bitDepth,
        sampleFormat: audioStream.sample_fmt || '',
        duration: Number(parsed.format?.duration || 0) || null,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur lors de l’analyse audio.',
      });
    } finally {
      await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  app.post('/api/audio/convert', audioRawParser, async (req: Request, res: Response) => {
    const buf = req.body;
    if (!Buffer.isBuffer(buf) || buf.length === 0) {
      res.status(400).json({ error: 'Aucun fichier audio fourni.' });
      return;
    }

    const format = String(req.query.format || 'mp3').toLowerCase();
    if (!AUDIO_ALLOWED_FORMATS.has(format)) {
      res.status(400).json({ error: 'Format non pris en charge (mp3, mp4, wav, flac).' });
      return;
    }

    const reqBitrate = Number(req.query.bitrate || 192);
    const bitrate = AUDIO_ALLOWED_BITRATES.has(reqBitrate) ? reqBitrate : 192;

    const reqSampleRate = Number(req.query.sampleRate || 44100);
    if (!AUDIO_ALLOWED_SAMPLE_RATES.has(reqSampleRate)) {
      res.status(400).json({ error: 'Taux d’échantillonnage non pris en charge.' });
      return;
    }

    const reqChannels = Number(req.query.channels || 2);
    if (!AUDIO_ALLOWED_CHANNELS.has(reqChannels)) {
      res.status(400).json({ error: 'Configuration de canaux non prise en charge.' });
      return;
    }

    if (format === 'mp3' && reqChannels > 2) {
      res.status(400).json({
        error:
          'Le format MP3 prend en charge Mono (1) ou Stéréo (2). Choisissez WAV, FLAC ou MP4 pour 2.1, 5.1 ou 7.1.',
      });
      return;
    }

    const reqWavDepth = Number(req.query.wavBitDepth || 24);
    const wavBitDepth = AUDIO_ALLOWED_WAV_DEPTHS.has(reqWavDepth) ? reqWavDepth : 24;

    const rawGainDb = Number(req.query.gainDb || 0);
    const gainDb = Number.isFinite(rawGainDb) ? Math.max(-24, Math.min(24, rawGainDb)) : 0;

    const rawTrimStart = req.query.trimStart !== undefined ? Number(req.query.trimStart) : null;
    const rawTrimEnd = req.query.trimEnd !== undefined ? Number(req.query.trimEnd) : null;
    const hasTrim =
      rawTrimStart !== null &&
      rawTrimEnd !== null &&
      Number.isFinite(rawTrimStart) &&
      Number.isFinite(rawTrimEnd) &&
      rawTrimStart >= 0 &&
      rawTrimEnd > rawTrimStart;

    const rawFadeIn = Number(req.query.fadeInSec || 0);
    const fadeInSec = Number.isFinite(rawFadeIn) ? Math.max(0, Math.min(30, rawFadeIn)) : 0;
    const rawFadeOut = Number(req.query.fadeOutSec || 0);
    const fadeOutSec = Number.isFinite(rawFadeOut) ? Math.max(0, Math.min(30, rawFadeOut)) : 0;
    const rawFadeDuration = Number(req.query.duration || 0);
    const trackDuration = Number.isFinite(rawFadeDuration) && rawFadeDuration > 0 ? rawFadeDuration : 0;

    let actualSampleRate = reqSampleRate;
    let audioNote = '';
    if (format === 'mp3' && !MP3_VALID_SAMPLE_RATES.includes(reqSampleRate)) {
      actualSampleRate = pickClosestRate(reqSampleRate, MP3_VALID_SAMPLE_RATES);
      audioNote = `MP3 a ajusté ${reqSampleRate} Hz vers ${actualSampleRate} Hz (standard MPEG).`;
    } else if (format === 'mp4' && !AAC_VALID_SAMPLE_RATES.includes(reqSampleRate)) {
      actualSampleRate = pickClosestRate(reqSampleRate, AAC_VALID_SAMPLE_RATES);
      audioNote = `AAC/MP4 a ajusté ${reqSampleRate} Hz vers ${actualSampleRate} Hz (standard AAC).`;
    }

    const baseName = sanitizeAudioDisplayName(String(req.query.filename || 'audio')).replace(
      /\.[^.]+$/,
      ''
    );
    const outputFileName = `${baseName || 'audio'}.${format}`;

    const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'pivot-conv-'));
    const inputPath = path.join(tmpDir, 'source.bin');
    const outputPath = path.join(tmpDir, `output.${format}`);

    try {
      await fs.promises.writeFile(inputPath, buf);

      const args: string[] = ['-y', '-hide_banner', '-loglevel', 'error'];
      if (hasTrim) {
        args.push('-ss', rawTrimStart!.toFixed(4), '-to', rawTrimEnd!.toFixed(4));
      }
      args.push('-i', inputPath, '-vn');

      const filters: string[] = [];
      if (Math.abs(gainDb) >= 0.01) {
        filters.push(`volume=${gainDb.toFixed(2)}dB`);
      }
      if (fadeInSec > 0) {
        filters.push(`afade=t=in:st=0:d=${fadeInSec.toFixed(3)}`);
      }
      if (fadeOutSec > 0 && trackDuration > 0) {
        const effDuration = hasTrim ? rawTrimEnd! - rawTrimStart! : trackDuration;
        if (effDuration > fadeOutSec) {
          filters.push(
            `afade=t=out:st=${(effDuration - fadeOutSec).toFixed(3)}:d=${fadeOutSec.toFixed(3)}`
          );
        }
      }
      if (reqChannels === 3) {
        filters.push('aformat=channel_layouts=2.1');
      } else if (reqChannels === 6) {
        filters.push('aformat=channel_layouts=5.1');
      } else if (reqChannels === 8) {
        filters.push('aformat=channel_layouts=7.1');
      }
      if (filters.length > 0) {
        args.push('-af', filters.join(','));
      }

      args.push('-ar', String(actualSampleRate), '-ac', String(reqChannels));

      if (format === 'mp3') {
        args.push('-c:a', 'libmp3lame', '-b:a', `${bitrate}k`);
      } else if (format === 'mp4') {
        args.push('-c:a', 'aac', '-b:a', `${bitrate}k`, '-movflags', '+faststart');
      } else if (format === 'flac') {
        args.push('-c:a', 'flac', '-compression_level', '6');
      } else {
        const pcmCodec =
          wavBitDepth === 32 ? 'pcm_f32le' : wavBitDepth === 24 ? 'pcm_s24le' : 'pcm_s16le';
        args.push('-c:a', pcmCodec);
      }

      args.push(outputPath);

      const proc = await runBinary('ffmpeg', args);
      if (proc.code !== 0 || !fs.existsSync(outputPath)) {
        res.status(500).json({
          error:
            proc.stderr.trim().split('\n').slice(-1)[0] ||
            'La conversion audio avec ffmpeg a échoué.',
        });
        return;
      }

      const outBytes = await fs.promises.readFile(outputPath);
      res.setHeader('Content-Type', AUDIO_MIME_BY_FORMAT[format] || 'application/octet-stream');
      const asciiFallback = outputFileName
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^\x20-\x7E]/g, '_')
        .replace(/["\\]/g, '_');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(outputFileName)}`
      );
      res.setHeader('X-Actual-Sample-Rate', String(actualSampleRate));
      res.setHeader('X-Output-Filename', encodeURIComponent(outputFileName));
      if (audioNote) {
        res.setHeader('X-Audio-Note', encodeURIComponent(audioNote));
      }
      res.setHeader('Cache-Control', 'no-store');
      res.send(outBytes);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Erreur lors de la conversion audio.',
      });
    } finally {
      await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  app.get('/api/audio/server-files', (_req: Request, res: Response) => {
    const records = readServerAudioIndex().filter((rec) => {
      const target = resolveServerAudioPath(rec.storedFile);
      return Boolean(target && fs.existsSync(target));
    });
    res.json({
      files: records
        .map((r) => ({
          id: r.id,
          name: r.name,
          size: r.size,
          mimeType: r.mimeType,
          createdAt: r.createdAt,
          modifiedAt: r.modifiedAt,
        }))
        .sort((a, b) => b.modifiedAt - a.modifiedAt),
    });
  });

  app.get('/api/audio/server-files/:id', (req: Request, res: Response) => {
    const id = String(req.params.id || '');
    if (!SERVER_AUDIO_ID_RE.test(id)) {
      res.status(400).json({ error: 'Identifiant invalide.' });
      return;
    }
    const rec = readServerAudioIndex().find((r) => r.id === id);
    if (!rec) {
      res.status(404).json({ error: 'Fichier introuvable sur le serveur.' });
      return;
    }
    const resolved = resolveServerAudioPath(rec.storedFile);
    if (!resolved || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'Fichier manquant sur le disque serveur.' });
      return;
    }
    res.setHeader('Content-Type', rec.mimeType || 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(resolved);
  });

  app.post('/api/audio/server-files', audioRawParser, (req: Request, res: Response) => {
    const buf = req.body;
    if (!Buffer.isBuffer(buf) || buf.length === 0) {
      res.status(400).json({ error: 'Fichier audio vide.' });
      return;
    }
    const safeName = sanitizeAudioDisplayName(String(req.query.name || 'audio.mp3'));
    const rawExt = path.extname(safeName).toLowerCase();
    const ext = AUDIO_ALLOWED_EXTS.has(rawExt) ? rawExt : '.mp3';
    const id = createHash('sha256')
      .update(`${Date.now()}-${Math.random()}-${safeName}`)
      .digest('hex')
      .slice(0, 24);
    const storedFile = `${id}${ext}`;
    const resolved = resolveServerAudioPath(storedFile);
    if (!resolved) {
      res.status(400).json({ error: 'Chemin non autorisé.' });
      return;
    }
    ensureServerAudioDir();
    fs.writeFileSync(resolved, buf);
    const now = Date.now();
    const mimeKey = ext.slice(1);
    const record: ServerAudioRecord = {
      id,
      name: safeName,
      storedFile,
      size: buf.length,
      mimeType: AUDIO_MIME_BY_FORMAT[mimeKey] || 'audio/mpeg',
      createdAt: now,
      modifiedAt: now,
    };
    const records = readServerAudioIndex();
    records.push(record);
    writeServerAudioIndex(records);
    res.status(201).json({
      file: {
        id: record.id,
        name: record.name,
        size: record.size,
        mimeType: record.mimeType,
        createdAt: record.createdAt,
        modifiedAt: record.modifiedAt,
      },
    });
  });

  app.put('/api/audio/server-files/:id', audioRawParser, (req: Request, res: Response) => {
    const id = String(req.params.id || '');
    if (!SERVER_AUDIO_ID_RE.test(id)) {
      res.status(400).json({ error: 'Identifiant invalide.' });
      return;
    }
    const buf = req.body;
    if (!Buffer.isBuffer(buf) || buf.length === 0) {
      res.status(400).json({ error: 'Contenu audio vide.' });
      return;
    }
    const records = readServerAudioIndex();
    const idx = records.findIndex((r) => r.id === id);
    if (idx < 0) {
      res.status(404).json({ error: 'Fichier introuvable sur le serveur.' });
      return;
    }
    const current = records[idx];
    const nextName = req.query.name
      ? sanitizeAudioDisplayName(String(req.query.name))
      : current.name;
    const rawExt = path.extname(nextName).toLowerCase();
    const ext = AUDIO_ALLOWED_EXTS.has(rawExt) ? rawExt : path.extname(current.storedFile) || '.mp3';
    const nextStoredFile = `${id}${ext}`;
    const nextPath = resolveServerAudioPath(nextStoredFile);
    const oldPath = resolveServerAudioPath(current.storedFile);
    if (!nextPath) {
      res.status(400).json({ error: 'Chemin non autorisé.' });
      return;
    }
    ensureServerAudioDir();
    fs.writeFileSync(nextPath, buf);
    if (oldPath && oldPath !== nextPath && fs.existsSync(oldPath)) {
      try {
        fs.unlinkSync(oldPath);
      } catch {
        // Ignore cleanup failure
      }
    }
    const updated: ServerAudioRecord = {
      ...current,
      name: nextName,
      storedFile: nextStoredFile,
      size: buf.length,
      mimeType: AUDIO_MIME_BY_FORMAT[ext.slice(1)] || current.mimeType,
      modifiedAt: Date.now(),
    };
    records[idx] = updated;
    writeServerAudioIndex(records);
    res.json({
      file: {
        id: updated.id,
        name: updated.name,
        size: updated.size,
        mimeType: updated.mimeType,
        createdAt: updated.createdAt,
        modifiedAt: updated.modifiedAt,
      },
    });
  });

  app.delete('/api/audio/server-files/:id', (req: Request, res: Response) => {
    const id = String(req.params.id || '');
    if (!SERVER_AUDIO_ID_RE.test(id)) {
      res.status(400).json({ error: 'Identifiant invalide.' });
      return;
    }
    const records = readServerAudioIndex();
    const target = records.find((r) => r.id === id);
    if (!target) {
      res.status(404).json({ error: 'Fichier introuvable sur le serveur.' });
      return;
    }
    const resolved = resolveServerAudioPath(target.storedFile);
    if (resolved && fs.existsSync(resolved)) {
      try {
        fs.unlinkSync(resolved);
      } catch {
        // Ignore unlink errors
      }
    }
    writeServerAudioIndex(records.filter((r) => r.id !== id));
    res.json({ deleted: true, id });
  });

  // ============================================================================
  // Cinema Video Engine (MKV, MP4, AVI · H.264, H.265/HEVC · 8-bit, 10-bit)
  // ============================================================================
  const SERVER_VIDEO_DIR = path.resolve(__dirname, '.pivot-server-video');
  const SERVER_VIDEO_ID_RE = /^[a-f0-9]{16,32}$/;
  const VIDEO_ALLOWED_EXTS = new Set([
    '.mp4',
    '.mkv',
    '.avi',
    '.mov',
    '.webm',
    '.m4v',
    '.ts',
    '.m2ts',
    '.mts',
    '.flv',
    '.f4v',
    '.wmv',
    '.mpg',
    '.mpeg',
    '.vob',
    '.ogv',
    '.3gp',
    '.hevc',
    '.h265',
    '.divx',
    '.asf',
  ]);
  const VIDEO_MAX_SESSION_TTL_MS = 30 * 60 * 1000;
  const VIDEO_MAX_UPLOAD_BYTES = 1024 * 1024 * 1024 * 2; // 2 GiB streaming cap

  interface VideoTrackAudio {
    index: number;
    audioPos: number;
    codec: string;
    language: string;
    title: string;
    channels: number;
  }

  interface VideoTrackSubtitle {
    index: number;
    subPos: number;
    codec: string;
    language: string;
    title: string;
    isText: boolean;
  }

  interface VideoProbeResult {
    container: string;
    duration: number | null;
    size: number;
    bitrateKbps: number | null;
    videoCodec: string;
    profile: string;
    pixFmt: string;
    bitDepth: number;
    isHdr: boolean;
    width: number | null;
    height: number | null;
    fps: number | null;
    audioTracks: VideoTrackAudio[];
    subtitleTracks: VideoTrackSubtitle[];
    canDirectPlay: boolean;
    canRemux: boolean;
    needsTranscode: boolean;
  }

  interface VideoSessionRecord {
    id: string;
    fileName: string;
    filePath: string;
    size: number;
    mimeType: string;
    createdAt: number;
    lastAccessedAt: number;
    probe: VideoProbeResult;
  }

  const videoSessions = new Map<string, VideoSessionRecord>();

  function resolveVideoSessionDir(sessionId: string): string | null {
    if (!SERVER_VIDEO_ID_RE.test(sessionId)) return null;
    const resolved = path.resolve(SERVER_VIDEO_DIR, sessionId);
    if (!resolved.startsWith(SERVER_VIDEO_DIR + path.sep)) return null;
    return resolved;
  }

  function cleanupExpiredVideoSessions(): void {
    const now = Date.now();
    for (const [id, sess] of videoSessions.entries()) {
      if (now - sess.lastAccessedAt > VIDEO_MAX_SESSION_TTL_MS) {
        videoSessions.delete(id);
        const dir = resolveVideoSessionDir(id);
        if (dir) {
          void fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
        }
      }
    }
  }
  const videoCleanupTimer = setInterval(cleanupExpiredVideoSessions, 5 * 60 * 1000);
  if (typeof videoCleanupTimer.unref === 'function') videoCleanupTimer.unref();

  function parseFpsFraction(raw?: string): number | null {
    if (!raw || raw === '0/0') return null;
    const parts = raw.split('/');
    if (parts.length === 2) {
      const n = Number(parts[0]);
      const d = Number(parts[1]);
      if (Number.isFinite(n) && Number.isFinite(d) && d > 0) {
        return Math.round((n / d) * 100) / 100;
      }
    }
    const single = Number(raw);
    return Number.isFinite(single) && single > 0 ? Math.round(single * 100) / 100 : null;
  }

  function detectBitDepth(pixFmt: string, bitsRaw?: string, profile?: string): number {
    const p = (pixFmt || '').toLowerCase();
    const prof = (profile || '').toLowerCase();
    const rawNum = Number(bitsRaw || 0);
    if (rawNum >= 8 && rawNum <= 16) return rawNum;
    if (p.includes('12le') || p.includes('12be') || prof.includes('12')) return 12;
    if (p.includes('10le') || p.includes('10be') || p.includes('p010') || prof.includes('main 10')) {
      return 10;
    }
    return 8;
  }

  async function probeVideoFile(filePath: string, fileSize: number, ext: string): Promise<VideoProbeResult> {
    const out = await runBinary(
      'ffprobe',
      [
        '-v',
        'quiet',
        '-print_format',
        'json',
        '-show_format',
        '-show_streams',
        filePath,
      ],
      30_000
    );
    if (out.code !== 0) {
      throw new Error('Analyse vidéo impossible avec ffprobe.');
    }
    const parsed = JSON.parse(out.stdout) as {
      format?: { format_name?: string; duration?: string; bit_rate?: string; size?: string };
      streams?: Array<{
        index?: number;
        codec_type?: string;
        codec_name?: string;
        profile?: string;
        pix_fmt?: string;
        bits_per_raw_sample?: string;
        color_transfer?: string;
        color_primaries?: string;
        width?: number;
        height?: number;
        avg_frame_rate?: string;
        r_frame_rate?: string;
        channels?: number;
        tags?: Record<string, string>;
      }>;
    };

    const streams = parsed.streams || [];
    const videoStream =
      streams.find((s) => s.codec_type === 'video' && (s.width || 0) > 0) ||
      streams.find((s) => s.codec_type === 'video');
    if (!videoStream) {
      throw new Error('Aucune piste vidéo détectée dans ce fichier.');
    }

    const audioStreams = streams.filter((s) => s.codec_type === 'audio');
    const subStreams = streams.filter((s) => s.codec_type === 'subtitle');
    const textSubCodecs = new Set(['subrip', 'srt', 'ass', 'ssa', 'webvtt', 'mov_text', 'text']);

    const audioTracks: VideoTrackAudio[] = audioStreams.map((s, idx) => ({
      index: typeof s.index === 'number' ? s.index : idx,
      audioPos: idx,
      codec: (s.codec_name || 'unknown').toLowerCase(),
      language: s.tags?.language || s.tags?.LANGUAGE || '',
      title: s.tags?.title || s.tags?.TITLE || '',
      channels: s.channels || 2,
    }));

    const subtitleTracks: VideoTrackSubtitle[] = subStreams.map((s, idx) => {
      const codec = (s.codec_name || 'unknown').toLowerCase();
      return {
        index: typeof s.index === 'number' ? s.index : idx,
        subPos: idx,
        codec,
        language: s.tags?.language || s.tags?.LANGUAGE || '',
        title: s.tags?.title || s.tags?.TITLE || '',
        isText: textSubCodecs.has(codec),
      };
    });

    const videoCodec = (videoStream.codec_name || 'unknown').toLowerCase();
    const profile = videoStream.profile || '';
    const pixFmt = (videoStream.pix_fmt || 'yuv420p').toLowerCase();
    const bitDepth = detectBitDepth(pixFmt, videoStream.bits_per_raw_sample, profile);
    const colorTransfer = (videoStream.color_transfer || '').toLowerCase();
    const isHdr =
      colorTransfer === 'smpte2084' ||
      colorTransfer === 'arib-std-b67' ||
      colorTransfer === 'bt2020-10';

    const container = (parsed.format?.format_name || ext.replace('.', '')).toLowerCase();
    const isStandardMp4Ext = ext === '.mp4' || ext === '.m4v' || ext === '.mov';
    const isWebmExt = ext === '.webm';
    const isBrowserVideoCodec = videoCodec === 'h264' && bitDepth <= 8 && (pixFmt === 'yuv420p' || pixFmt === 'yuvj420p');
    const isBrowserAudio =
      audioTracks.length === 0 ||
      audioTracks.every((a) => ['aac', 'mp3', 'opus', 'vorbis', 'flac'].includes(a.codec));

    const canDirectPlay =
      (isStandardMp4Ext && isBrowserVideoCodec && isBrowserAudio) ||
      (isWebmExt && ['vp8', 'vp9', 'av1'].includes(videoCodec) && bitDepth <= 8);
    const canRemux = isBrowserVideoCodec && !isHdr;
    const needsTranscode = !canDirectPlay;

    const rawBitrate = Number(parsed.format?.bit_rate || 0);
    const rawDuration = Number(parsed.format?.duration || 0);

    return {
      container,
      duration: Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : null,
      size: fileSize,
      bitrateKbps: rawBitrate > 0 ? Math.round(rawBitrate / 1000) : null,
      videoCodec,
      profile,
      pixFmt,
      bitDepth,
      isHdr,
      width: videoStream.width || null,
      height: videoStream.height || null,
      fps: parseFpsFraction(videoStream.avg_frame_rate || videoStream.r_frame_rate),
      audioTracks,
      subtitleTracks,
      canDirectPlay,
      canRemux,
      needsTranscode,
    };
  }

  function getDirectVideoMime(ext: string): string {
    switch (ext) {
      case '.mp4':
      case '.m4v':
        return 'video/mp4';
      case '.webm':
        return 'video/webm';
      case '.mov':
        return 'video/quicktime';
      case '.mkv':
        return 'video/x-matroska';
      case '.avi':
        return 'video/x-msvideo';
      case '.ogv':
        return 'video/ogg';
      default:
        return 'application/octet-stream';
    }
  }

  function streamLocalVideoWithRange(
    req: Request,
    res: Response,
    filePath: string,
    mimeType: string
  ): void {
    const stat = fs.statSync(filePath);
    const fileSize = stat.size;
    const rangeHeader = req.headers.range;
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', mimeType);

    if (rangeHeader) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
      if (m) {
        const start = m[1] ? Number.parseInt(m[1], 10) : 0;
        const end = m[2] ? Math.min(fileSize - 1, Number.parseInt(m[2], 10)) : fileSize - 1;
        if (Number.isFinite(start) && Number.isFinite(end) && start >= 0 && start <= end && start < fileSize) {
          res.status(206);
          res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
          res.setHeader('Content-Length', String(end - start + 1));
          const rs = fs.createReadStream(filePath, { start, end });
          req.on('close', () => rs.destroy());
          rs.pipe(res);
          return;
        }
      }
    }
    res.status(200);
    res.setHeader('Content-Length', String(fileSize));
    const rs = fs.createReadStream(filePath);
    req.on('close', () => rs.destroy());
    rs.pipe(res);
  }

  app.get('/api/video/capabilities', async (_req: Request, res: Response) => {
    const [ffmpeg, ffprobe] = await Promise.all([
      detectAudioBinary('ffmpeg'),
      detectAudioBinary('ffprobe'),
    ]);
    res.json({
      ffmpeg,
      ffprobe,
      containers: ['mp4', 'mkv', 'avi', 'mov', 'webm', 'm4v', 'ts', 'm2ts', 'wmv', 'flv', 'mpg'],
      codecs: ['h264', 'h265/hevc', 'mpeg4', 'vp9', 'av1', '8-bit', '10-bit'],
    });
  });

  app.post('/api/video/sessions', async (req: Request, res: Response) => {
    cleanupExpiredVideoSessions();
    const rawName = sanitizeAudioDisplayName(String(req.query.name || 'video.mp4'));
    const rawExt = path.extname(rawName).toLowerCase();
    const ext = VIDEO_ALLOWED_EXTS.has(rawExt) ? rawExt : '.mp4';
    const sessionId = createHash('sha256')
      .update(`vid-${Date.now()}-${Math.random()}-${rawName}`)
      .digest('hex')
      .slice(0, 24);
    const sessionDir = resolveVideoSessionDir(sessionId);
    if (!sessionDir) {
      res.status(400).json({ error: 'Session vidéo invalide.' });
      return;
    }

    const filePath = path.join(sessionDir, `source${ext}`);
    try {
      await fs.promises.mkdir(sessionDir, { recursive: true });
      const ws = fs.createWriteStream(filePath);
      let totalBytes = 0;
      let aborted = false;

      await new Promise<void>((resolve, reject) => {
        req.on('data', (chunk: Buffer) => {
          totalBytes += chunk.length;
          if (totalBytes > VIDEO_MAX_UPLOAD_BYTES) {
            aborted = true;
            ws.destroy();
            reject(new Error('Fichier vidéo trop volumineux (limite 2 Go en lecture serveur).'));
          }
        });
        req.on('error', (err) => {
          aborted = true;
          ws.destroy();
          reject(err);
        });
        ws.on('error', (err) => {
          aborted = true;
          reject(err);
        });
        ws.on('finish', () => {
          if (!aborted) resolve();
        });
        req.pipe(ws);
      });

      if (totalBytes === 0) {
        throw new Error('Fichier vidéo vide.');
      }

      const probe = await probeVideoFile(filePath, totalBytes, ext);
      const now = Date.now();
      const record: VideoSessionRecord = {
        id: sessionId,
        fileName: rawName,
        filePath,
        size: totalBytes,
        mimeType: getDirectVideoMime(ext),
        createdAt: now,
        lastAccessedAt: now,
        probe,
      };
      videoSessions.set(sessionId, record);

      res.status(201).json({
        sessionId,
        fileName: rawName,
        probe,
      });
    } catch (err) {
      await fs.promises.rm(sessionDir, { recursive: true, force: true }).catch(() => {});
      res.status(422).json({
        error: err instanceof Error ? err.message : 'Impossible d’analyser ce fichier vidéo.',
      });
    }
  });

  app.get('/api/video/sessions/:id/stream', (req: Request, res: Response) => {
    const id = String(req.params.id || '');
    if (!SERVER_VIDEO_ID_RE.test(id)) {
      res.status(400).json({ error: 'Identifiant vidéo invalide.' });
      return;
    }
    const sess = videoSessions.get(id);
    if (!sess || !fs.existsSync(sess.filePath)) {
      res.status(404).json({ error: 'Session vidéo expirée ou introuvable.' });
      return;
    }
    sess.lastAccessedAt = Date.now();

    const requestedMode = String(req.query.mode || 'auto').toLowerCase();
    const rawStart = Number(req.query.start || 0);
    const startSec =
      Number.isFinite(rawStart) && rawStart > 0
        ? Math.min(rawStart, sess.probe.duration ? Math.max(0, sess.probe.duration - 0.5) : rawStart)
        : 0;
    const rawAudio = req.query.audio !== undefined ? Number(req.query.audio) : 0;
    const audioPos =
      Number.isFinite(rawAudio) && rawAudio >= 0 && rawAudio < Math.max(1, sess.probe.audioTracks.length)
        ? Math.floor(rawAudio)
        : 0;
    const quality = String(req.query.quality || 'original').toLowerCase();

    if (
      (requestedMode === 'direct' || (requestedMode === 'auto' && sess.probe.canDirectPlay)) &&
      startSec === 0 &&
      audioPos === 0 &&
      quality === 'original'
    ) {
      streamLocalVideoWithRange(req, res, sess.filePath, sess.mimeType);
      return;
    }

    const useRemux =
      quality === 'original' &&
      (requestedMode === 'remux' || (requestedMode === 'auto' && sess.probe.canRemux));

    const args: string[] = ['-hide_banner', '-loglevel', 'error'];
    if (startSec > 0) {
      args.push('-ss', startSec.toFixed(3));
    }
    args.push('-i', sess.filePath);
    args.push('-map', '0:v:0');
    if (sess.probe.audioTracks.length > 0) {
      args.push('-map', `0:a:${audioPos}?`);
    }

    if (useRemux) {
      args.push('-c:v', 'copy');
    } else {
      const filters: string[] = ['format=yuv420p'];
      if (quality === '1080p') {
        filters.push("scale='min(1920,iw)':-2");
      } else if (quality === '720p') {
        filters.push("scale='min(1280,iw)':-2");
      } else if (quality === '480p') {
        filters.push("scale='min(854,iw)':-2");
      }
      args.push(
        '-vf',
        filters.join(','),
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-tune',
        'zerolatency',
        '-profile:v',
        'high',
        '-level:v',
        '4.1',
        '-pix_fmt',
        'yuv420p',
        '-crf',
        quality === '480p' ? '25' : quality === '720p' ? '23' : '21'
      );
    }

    if (sess.probe.audioTracks.length > 0) {
      const selTrack = sess.probe.audioTracks[audioPos];
      if (useRemux && selTrack && ['aac', 'mp3'].includes(selTrack.codec) && selTrack.channels <= 2) {
        args.push('-c:a', 'copy');
      } else {
        args.push('-c:a', 'aac', '-ac', '2', '-b:a', '192k');
      }
    }

    args.push(
      '-f',
      'mp4',
      '-movflags',
      'frag_keyframe+empty_moov+default_base_moof',
      'pipe:1'
    );

    res.status(200);
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Pivot-Stream-Mode', useRemux ? 'remux' : 'transcode');

    const child = spawn('ffmpeg', args, { shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    let stderrBuf = '';
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderrBuf.length < 4096) stderrBuf += chunk.toString('utf8');
    });
    child.stdout.pipe(res);

    const killChild = () => {
      if (!child.killed) {
        try {
          child.kill('SIGKILL');
        } catch {
          // Ignore
        }
      }
    };
    req.on('close', killChild);
    res.on('close', killChild);
    child.on('error', () => {
      if (!res.headersSent) {
        res.status(500).json({ error: 'Impossible de démarrer ffmpeg.' });
      } else {
        res.end();
      }
    });
    child.on('close', (code) => {
      if (code && code !== 0 && !res.headersSent) {
        res.status(500).json({
          error: stderrBuf.trim().split('\n').slice(-1)[0] || 'Erreur de streaming vidéo.',
        });
      }
    });
  });

  app.get('/api/video/sessions/:id/subtitles/:subPos', (req: Request, res: Response) => {
    const id = String(req.params.id || '');
    const subPos = Number(req.params.subPos || 0);
    if (!SERVER_VIDEO_ID_RE.test(id) || !Number.isInteger(subPos) || subPos < 0) {
      res.status(400).json({ error: 'Paramètre sous-titres invalide.' });
      return;
    }
    const sess = videoSessions.get(id);
    if (!sess || !fs.existsSync(sess.filePath)) {
      res.status(404).json({ error: 'Session vidéo introuvable.' });
      return;
    }
    const track = sess.probe.subtitleTracks.find((t) => t.subPos === subPos);
    if (!track || !track.isText) {
      res.status(404).json({ error: 'Piste de sous-titres texte introuvable.' });
      return;
    }
    sess.lastAccessedAt = Date.now();
    res.status(200);
    res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    const child = spawn(
      'ffmpeg',
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        sess.filePath,
        '-map',
        `0:s:${subPos}`,
        '-f',
        'webvtt',
        'pipe:1',
      ],
      { shell: false, stdio: ['ignore', 'pipe', 'ignore'] }
    );
    child.stdout.pipe(res);
    req.on('close', () => {
      if (!child.killed) {
        try {
          child.kill('SIGKILL');
        } catch {
          // Ignore
        }
      }
    });
  });

  app.delete('/api/video/sessions/:id', (req: Request, res: Response) => {
    const id = String(req.params.id || '');
    if (!SERVER_VIDEO_ID_RE.test(id)) {
      res.status(400).json({ error: 'Identifiant invalide.' });
      return;
    }
    videoSessions.delete(id);
    const dir = resolveVideoSessionDir(id);
    if (dir) {
      void fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
    res.json({ deleted: true, id });
  });

  app.post('/api/video/crop', async (req: Request, res: Response) => {
    const rawName = sanitizeAudioDisplayName(String(req.query.name || 'video.mp4'));
    const rawExt = path.extname(rawName).toLowerCase();
    const ext = VIDEO_ALLOWED_EXTS.has(rawExt) ? rawExt : '.mp4';
    const reqX = Number(req.query.x ?? 0);
    const reqY = Number(req.query.y ?? 0);
    const reqW = Number(req.query.w ?? 0);
    const reqH = Number(req.query.h ?? 0);
    const reqStart = req.query.start !== undefined ? Number(req.query.start) : null;
    const reqEnd = req.query.end !== undefined ? Number(req.query.end) : null;

    if (
      !Number.isFinite(reqX) ||
      !Number.isFinite(reqY) ||
      !Number.isFinite(reqW) ||
      !Number.isFinite(reqH) ||
      reqX < 0 ||
      reqY < 0 ||
      reqW < 2 ||
      reqH < 2
    ) {
      res.status(400).json({ error: 'Paramètres de recadrage invalides.' });
      return;
    }

    const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'pivot-crop-'));
    const inputPath = path.join(tmpDir, `input${ext}`);
    const outputPath = path.join(tmpDir, 'output.mp4');

    try {
      const ws = fs.createWriteStream(inputPath);
      let totalBytes = 0;
      let aborted = false;

      await new Promise<void>((resolve, reject) => {
        req.on('data', (chunk: Buffer) => {
          totalBytes += chunk.length;
          if (totalBytes > VIDEO_MAX_UPLOAD_BYTES) {
            aborted = true;
            ws.destroy();
            reject(new Error('Fichier vidéo trop volumineux (limite 2 Go).'));
          }
        });
        req.on('error', (err) => {
          aborted = true;
          ws.destroy();
          reject(err);
        });
        ws.on('error', (err) => {
          aborted = true;
          reject(err);
        });
        ws.on('finish', () => {
          if (!aborted) resolve();
        });
        req.pipe(ws);
      });

      if (totalBytes === 0) {
        res.status(400).json({ error: 'Aucune donnée vidéo reçue.' });
        return;
      }

      const probe = await probeVideoFile(inputPath, totalBytes, ext);
      const vidW = probe.width || 0;
      const vidH = probe.height || 0;
      if (vidW < 2 || vidH < 2) {
        res.status(422).json({ error: 'Dimensions vidéo introuvables.' });
        return;
      }

      const toEven = (n: number) => {
        const r = Math.max(2, Math.round(n));
        return r % 2 === 0 ? r : Math.max(2, r - 1);
      };
      const cropX = Math.min(Math.max(0, Math.floor(reqX) - (Math.floor(reqX) % 2)), Math.max(0, vidW - 2));
      const cropY = Math.min(Math.max(0, Math.floor(reqY) - (Math.floor(reqY) % 2)), Math.max(0, vidH - 2));
      const cropW = toEven(Math.min(reqW, vidW - cropX));
      const cropH = toEven(Math.min(reqH, vidH - cropY));

      const args: string[] = ['-y', '-hide_banner', '-loglevel', 'error'];
      if (reqStart !== null && Number.isFinite(reqStart) && reqStart > 0) {
        args.push('-ss', reqStart.toFixed(3));
      }
      if (reqEnd !== null && Number.isFinite(reqEnd) && reqEnd > (reqStart ?? 0)) {
        args.push('-to', reqEnd.toFixed(3));
      }
      args.push(
        '-i',
        inputPath,
        '-vf',
        `crop=${cropW}:${cropH}:${cropX}:${cropY},format=yuv420p`,
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '22',
        '-pix_fmt',
        'yuv420p'
      );
      if (probe.audioTracks.length > 0) {
        args.push('-c:a', 'aac', '-b:a', '192k');
      } else {
        args.push('-an');
      }
      args.push('-movflags', '+faststart', outputPath);

      const result = await runBinary('ffmpeg', args, 5 * 60_000);
      if (result.code !== 0 || !fs.existsSync(outputPath)) {
        res.status(500).json({
          error:
            result.stderr.trim().split('\n').slice(-1)[0] ||
            'Échec du recadrage vidéo avec ffmpeg.',
        });
        return;
      }

      const outStat = await fs.promises.stat(outputPath);
      res.status(200);
      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Content-Length', String(outStat.size));
      res.setHeader('Cache-Control', 'no-store');
      const rs = fs.createReadStream(outputPath);
      req.on('close', () => rs.destroy());
      await new Promise<void>((resolve, reject) => {
        rs.on('end', resolve);
        rs.on('error', reject);
        res.on('close', resolve);
        rs.pipe(res);
      });
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Erreur lors du recadrage vidéo.',
        });
      }
    } finally {
      await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  const httpServer = http.createServer(app);

  // ============================================================================
  // Vite Middleware (Dev) or Static Dist Serving (Prod)
  // ============================================================================
  if (process.env.NODE_ENV !== 'production') {
    const disableHmr =
      process.env.DISABLE_HMR === 'true' ||
      process.env.DISABLE_HMR === '1' ||
      Boolean(process.env.K_SERVICE || process.env.K_REVISION);

    if (disableHmr) {
      app.get('/@vite/client', (_req: Request, res: Response) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(`
const sheetsMap = new Map();
const linkSheetsMap = new Map();
if (typeof document !== 'undefined') {
  document.querySelectorAll('style[data-vite-dev-id]').forEach((el) => {
    sheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
  document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
    linkSheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
}
let lastInsertedStyle;
export function updateStyle(id, content) {
  if (typeof document === 'undefined' || linkSheetsMap.has(id)) return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => { lastInsertedStyle = undefined; }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement('afterend', style);
    }
    lastInsertedStyle = style;
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  if (typeof document === 'undefined') return;
  if (linkSheetsMap.has(id)) {
    document.querySelectorAll(\`link[rel="stylesheet"][data-vite-dev-id="\${CSS.escape(id)}"]\`).forEach((el) => el.remove());
    linkSheetsMap.delete(id);
  }
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== '.' && url[0] !== '/') return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return \`\${pathname}?\${queryToInject}\${search ? '&' + search.slice(1) : ''}\${hash || ''}\`;
}
export class ErrorOverlay {}
`);
      });
    }

    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: disableHmr ? false : { server: httpServer },
        ws: disableHmr ? false : undefined,
        watch: disableHmr ? null : undefined,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  if (process.platform === 'win32' || process.platform === 'darwin') {
    desktopBridge
      .startWindowsWifiShareServer(localWifiSharePort, (activePort) => {
        localWifiSharePort = activePort;
        localWifiShareRunning = true;
      })
      .then((srv) => {
        if (srv) localWifiShareRunning = true;
      })
      .catch(() => {});
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Pivot server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Pivot server:', err);
  process.exit(1);
});
