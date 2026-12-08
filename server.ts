import 'dotenv/config';
import express, { type Request, type Response } from 'express';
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
const ALLOWED_WEBDAV_METHODS = new Set([
  'PROPFIND',
  'GET',
  'PUT',
  'DELETE',
  'MKCOL',
  'MOVE',
  'COPY',
  'HEAD',
  'OPTIONS',
]);

function isTailscaleCgnatIpv4(rawIp: string): boolean {
  const cleanIp = rawIp.trim().toLowerCase().replace(/^::ffff:/, '');
  if (net.isIP(cleanIp) !== 4) return false;
  if (cleanIp === '100.100.100.200') return false; // Alibaba Cloud metadata
  const parts = cleanIp.split('.').map((n) => Number.parseInt(n, 10));
  return parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127;
}

function isMetadataOrInvalidIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase();
  if (!ip) return true;
  const zoneIdx = ip.indexOf('%');
  const cleanIp = zoneIdx >= 0 ? ip.slice(0, zoneIdx) : ip;
  if (cleanIp.startsWith('::ffff:')) {
    return isMetadataOrInvalidIp(cleanIp.slice(7));
  }
  const family = net.isIP(cleanIp);
  if (family === 4) {
    const parts = cleanIp.split('.').map((n) => Number.parseInt(n, 10));
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
    if (cleanIp === '100.100.100.200') return true; // Alibaba metadata
    if (a >= 224) return true; // Multicast & reserved
    return false;
  }
  if (family === 6) {
    if (cleanIp === '::' || cleanIp === 'fd00:ec2::254') return true;
    if (
      cleanIp.startsWith('fe80:') ||
      cleanIp.startsWith('feb') ||
      cleanIp.startsWith('fe9') ||
      cleanIp.startsWith('fea')
    ) {
      return true; // fe80::/10 link-local
    }
    if (cleanIp.startsWith('ff')) return true; // ff00::/8 multicast
    return false;
  }
  return true;
}

function isPrivateOrReservedIp(rawIp: string): boolean {
  if (isMetadataOrInvalidIp(rawIp)) return true;
  const ip = rawIp.trim().toLowerCase();
  const zoneIdx = ip.indexOf('%');
  const cleanIp = zoneIdx >= 0 ? ip.slice(0, zoneIdx) : ip;

  if (cleanIp.startsWith('::ffff:')) {
    return isPrivateOrReservedIp(cleanIp.slice(7));
  }

  const family = net.isIP(cleanIp);
  if (family === 4) {
    const parts = cleanIp.split('.').map((n) => Number.parseInt(n, 10));
    const [a, b] = parts;
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
    return false;
  }

  if (family === 6) {
    if (cleanIp === '::1') return true;
    if (cleanIp.startsWith('fc') || cleanIp.startsWith('fd')) {
      return true; // fc00::/7 unique local (includes Tailscale IPv6 ULA fd7a:115c:a1e0::/48)
    }
    return false;
  }

  return true;
}

async function assertSafePublicWebDavUrl(
  rawUrl: string,
  options?: { allowLocalNetwork?: boolean }
): Promise<URL> {
  const allowLocal = Boolean(options?.allowLocalNetwork);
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
  const isTailscaleHost = host.endsWith('.ts.net') || isTailscaleCgnatIpv4(host);

  if (
    !allowLocal &&
    (!host ||
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal'))
  ) {
    throw new Error(
      'Les adresses locales/privées ne passent pas par le relais Cloud : utilisez l’onglet Wi-Fi local ou l’application Android.'
    );
  }

  if (net.isIP(host)) {
    if (isMetadataOrInvalidIp(host) || (!allowLocal && isPrivateOrReservedIp(host))) {
      if (isTailscaleCgnatIpv4(host)) {
        throw new Error(
          `Cette adresse Tailscale privée (${host}) n’est pas joignable depuis le relais Cloud distant : utilisez l’application Windows / locale Pivot ou l’APK Android avec Tailscale actif (ou Tailscale Funnel en HTTPS public).`
        );
      }
      throw new Error('Adresse IP privée ou réservée non autorisée sur le relais Cloud.');
    }
    return parsed;
  }

  const records = await dns.lookup(host, { all: true }).catch(() => []);
  if (!records || records.length === 0) {
    if (isTailscaleHost) {
      throw new Error(
        `Nom MagicDNS Tailscale introuvable (${host}). Vérifiez que Tailscale est actif ou saisissez directement l’IP Tailscale (100.x.y.z).`
      );
    }
    throw new Error(`Nom d’hôte introuvable : ${host}`);
  }
  for (const rec of records) {
    if (isMetadataOrInvalidIp(rec.address)) {
      throw new Error('L’adresse résolue du serveur pointe vers une adresse système bloquée.');
    }
    if (!allowLocal && isPrivateOrReservedIp(rec.address)) {
      if (isTailscaleHost || isTailscaleCgnatIpv4(rec.address) || rec.address.toLowerCase().startsWith('fd7a:115c:')) {
        throw new Error(
          `Le domaine Tailscale (${host}) pointe vers une IP privée Tailnet (${rec.address}) non joignable depuis le relais Cloud distant : utilisez l’application Windows / locale Pivot ou l’APK Android avec Tailscale actif (ou activez Tailscale Funnel).`
        );
      }
      throw new Error(
        'L’adresse résolue du serveur pointe vers un réseau privé non autorisé.'
      );
    }
  }
  return parsed;
}


async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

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

      const allowLocalNetwork = isLocalLoopbackDesktopRequest(req);
      let currentUrl = await assertSafePublicWebDavUrl(body.url, { allowLocalNetwork });

      const forwardHeaders: Record<string, string> = {};
      if (body.headers && typeof body.headers === 'object') {
        const allowHeader = new Set([
          'authorization',
          'depth',
          'content-type',
          'accept',
          'overwrite',
          'destination',
          'user-agent',
        ]);
        for (const [k, v] of Object.entries(body.headers)) {
          const lower = k.toLowerCase();
          if (allowHeader.has(lower) && typeof v === 'string') {
            if (lower === 'destination') {
              const safeDest = await assertSafePublicWebDavUrl(v, { allowLocalNetwork });
              forwardHeaders[lower] = safeDest.toString();
            } else {
              forwardHeaders[lower] = v;
            }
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
        } catch (fetchErr) {
          const msg = fetchErr instanceof Error ? fetchErr.message : String(fetchErr || '');
          const causeCode =
            fetchErr && typeof fetchErr === 'object' && 'cause' in fetchErr
              ? String((fetchErr as { cause?: { code?: string } }).cause?.code || '')
              : '';
          if (msg.toLowerCase().includes('abort') || causeCode === 'ETIMEDOUT') {
            throw new Error(`Délai réseau dépassé vers ${currentUrl.hostname}.`);
          }
          if (causeCode === 'ECONNREFUSED') {
            throw new Error(`Connexion refusée par ${currentUrl.host}.`);
          }
          if (causeCode === 'EHOSTUNREACH' || causeCode === 'ENETUNREACH') {
            throw new Error(
              `Appareil ${currentUrl.hostname} injoignable. Vérifiez que Tailscale ou le réseau local est actif.`
            );
          }
          throw fetchErr;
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
          currentUrl = await assertSafePublicWebDavUrl(nextResolved, { allowLocalNetwork });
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
      const allowLocalNetwork = isLocalLoopbackDesktopRequest(req);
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

      const safeBase = await assertSafePublicWebDavUrl(baseClean, { allowLocalNetwork });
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

      const safeLogin = await assertSafePublicWebDavUrl(data.login, { allowLocalNetwork });
      const safePoll = await assertSafePublicWebDavUrl(data.poll.endpoint, { allowLocalNetwork });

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
      const allowLocalNetwork = isLocalLoopbackDesktopRequest(req);
      const body = req.body as { pollEndpoint?: string; token?: string };
      const pollEndpoint = (body.pollEndpoint || '').trim();
      const token = (body.token || '').trim();
      if (!pollEndpoint || !token) {
        res.status(400).json({ error: 'pollEndpoint et token requis.' });
        return;
      }

      const safePoll = await assertSafePublicWebDavUrl(pollEndpoint, { allowLocalNetwork });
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
