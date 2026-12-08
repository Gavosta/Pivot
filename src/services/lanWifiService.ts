import { Capacitor, CapacitorHttp } from '@capacitor/core';
import type {
  CloudAccount,
  CloudRemoteItem,
  DesktopFsItem,
  FileEntry,
  NetworkConnection,
} from '../types/files';
import {
  createCloudFolder,
  deleteCloudRemoteItem,
  downloadCloudFileBytes,
  listCloudFolder,
  uploadCloudFile,
} from './cloudStorageService';
import { base64ToUint8, getFileBlob, uint8ToBase64 } from './fileStore';
import {
  PivotDeviceSync,
  type RemoteTransferEndpoint,
  type WifiShareStatusResult,
} from './pivotDevicePlugin';

export interface LanRemoteItem {
  name: string;
  url: string;
  isDirectory: boolean;
  size?: number;
  ftpPath?: string;
  smbPath?: string;
  isShare?: boolean;
}

export interface WifiStatusInfo {
  online: boolean;
  connectionType: string;
  effectiveType?: string;
}

export interface DiscoveredLanHost {
  id: string;
  host: string;
  port: number;
  name: string;
  protocol: 'Wi-Fi (LAN)' | 'WebDAV' | 'SMB' | 'FTP' | 'SFTP';
  latencyMs: number;
  corsReadable: boolean;
  serviceType?: string;
  shareAvailable?: boolean;
  macAddress?: string;
  hint?: string;
}

export interface LanScanProgress {
  scanned: number;
  total: number;
  localIp: string | null;
  subnet: string | null;
  mixedContentRestricted: boolean;
  permissionDenied?: boolean;
}

let desktopBridgeDetected: boolean | null = null;
let desktopBridgeProbePromise: Promise<boolean> | null = null;

export function isElectronDesktop(): boolean {
  if (typeof window === 'undefined') return false;
  if (
    (window as unknown as { pivotDesktop?: { isElectron?: boolean } }).pivotDesktop
      ?.isElectron
  ) {
    return true;
  }
  if (
    typeof navigator !== 'undefined' &&
    /\bElectron\//i.test(navigator.userAgent || '')
  ) {
    return true;
  }
  return desktopBridgeDetected === true;
}

export async function probeDesktopBridgeAvailability(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (
    (window as unknown as { pivotDesktop?: { isElectron?: boolean } }).pivotDesktop
      ?.isElectron ||
    (typeof navigator !== 'undefined' &&
      /\bElectron\//i.test(navigator.userAgent || ''))
  ) {
    desktopBridgeDetected = true;
    return true;
  }
  if (Capacitor.isNativePlatform()) {
    desktopBridgeDetected = false;
    return false;
  }
  if (desktopBridgeDetected === true) {
    return true;
  }
  const hostname = window.location.hostname.toLowerCase();
  const isLocalHostOrLan =
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '[::1]' ||
    isPrivateIpv4(hostname) ||
    isTailscaleIpv4(hostname) ||
    hostname.endsWith('.ts.net') ||
    hostname.endsWith('.local') ||
    !hostname.includes('.');
  if (window.location.protocol === 'https:' || !isLocalHostOrLan) {
    desktopBridgeDetected = false;
    return false;
  }
  if (desktopBridgeProbePromise) {
    return desktopBridgeProbePromise;
  }
  desktopBridgeProbePromise = fetch('/__pivot_desktop/capabilities', {
    cache: 'no-store',
  })
    .then(async (res) => {
      if (!res.ok) return false;
      const json = (await res.json()) as { available?: boolean };
      return Boolean(json?.available);
    })
    .catch(() => false)
    .then((ok) => {
      desktopBridgeDetected = ok ? true : null;
      return ok;
    })
    .finally(() => {
      desktopBridgeProbePromise = null;
    });
  return desktopBridgeProbePromise;
}

interface DesktopProxyResponse {
  status: number;
  headers: Record<string, string>;
  bodyBase64: string;
}

async function desktopHttpProxy(params: {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  bodyBytes?: Uint8Array;
}): Promise<DesktopProxyResponse> {
  const res = await fetch('/__pivot_desktop/http-proxy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      url: params.url,
      method: params.method || 'GET',
      headers: params.headers || {},
      bodyBase64: params.bodyBytes ? uint8ToBase64(params.bodyBytes) : undefined,
    }),
  });
  const json = (await res.json()) as DesktopProxyResponse & { error?: string };
  if (!res.ok || json.error) {
    throw new Error(json.error || `Erreur proxy réseau (HTTP ${res.status}).`);
  }
  return json;
}

async function desktopSmbCall<T = Record<string, unknown>>(
  payload: Record<string, unknown>
): Promise<T> {
  const res = await fetch('/__pivot_desktop/smb', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const json = (await res.json()) as T & { error?: string };
  if (!res.ok || json.error) {
    throw new Error(json.error || `Erreur SMB Windows (HTTP ${res.status}).`);
  }
  return json;
}

async function desktopFtpCall<T = Record<string, unknown>>(
  payload: Record<string, unknown>
): Promise<T> {
  const res = await fetch('/__pivot_desktop/ftp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const json = (await res.json()) as T & { error?: string };
  if (!res.ok || json.error) {
    throw new Error(json.error || `Erreur FTP Windows (HTTP ${res.status}).`);
  }
  return json;
}

export function isLanHttpMixedContentRestricted(): boolean {
  if (typeof window === 'undefined') return false;
  if (isElectronDesktop()) return false;
  return window.location.protocol === 'https:' && !Capacitor.isNativePlatform();
}

export function getWifiStatus(): WifiStatusInfo {
  const nav = navigator as Navigator & {
    connection?: { type?: string; effectiveType?: string };
  };
  const online = navigator.onLine;
  const rawType = nav.connection?.type;
  const effectiveType = nav.connection?.effectiveType;

  let connectionType = isElectronDesktop()
    ? online
      ? 'Réseau local PC (Windows)'
      : 'Hors ligne'
    : online
    ? 'Réseau actif'
    : 'Hors ligne';
  if (rawType === 'wifi') connectionType = 'Wi-Fi connecté';
  else if (rawType === 'ethernet') connectionType = 'Réseau local (Ethernet)';
  else if (rawType === 'cellular') connectionType = 'Données mobiles';

  return {
    online,
    connectionType,
    effectiveType,
  };
}

export function formatLanConnectionErrorMessage(
  err: unknown,
  host?: string,
  fallback = 'Impossible de joindre cet appareil sur le réseau local Wi-Fi.'
): string {
  const raw = err instanceof Error ? err.message : String(err || '');
  const lower = raw.toLowerCase();
  const cleanHost = (host || '').trim();
  const isTailscaleTarget =
    isTailscaleIpv4(cleanHost) || cleanHost.toLowerCase().endsWith('.ts.net');

  if (lower.includes('not implemented') || lower.includes('unimplemented')) {
    return 'Module Wi-Fi natif absent de cette version d’APK : installez la dernière mise à jour APK pour activer le partage Wi-Fi.';
  }
  if (raw.startsWith('AUTH_REQUIRED:')) {
    return raw;
  }
  if (
    lower.includes('unknownhost') ||
    lower.includes('enotfound') ||
    lower.includes('unable to resolve host') ||
    lower.includes('no address associated with hostname')
  ) {
    if (isTailscaleTarget || cleanHost) {
      return `Nom d’hôte introuvable (${cleanHost || host}). Si vous utilisez Tailscale MagicDNS, essayez l’adresse IP Tailscale directe (100.x.y.z) et vérifiez que Tailscale est actif sur cet appareil.`;
    }
  }
  if (
    lower.includes('failed to connect') ||
    lower.includes('sockettimeoutexception') ||
    lower.includes('timed out') ||
    lower.includes('ehostunreach') ||
    lower.includes('enetunreach')
  ) {
    const target = cleanHost ? ` (${cleanHost})` : '';
    if (isTailscaleTarget) {
      return `Impossible de joindre l’appareil Tailscale${target}. Vérifiez que Tailscale est bien connecté sur les deux appareils, que le pare-feu autorise le port demandé (ex : SMB 445 ou WebDAV) et que vous utilisez Pivot Desktop Windows ou l’APK Android (le navigateur web seul ne peut pas joindre une IP privée 100.x à distance).`;
    }
    return `Impossible de joindre cet appareil${target} sur le Wi-Fi. Vérifiez qu’il est allumé sur le même réseau (ou connecté via Tailscale), installez le dernier fichier .apk (la mise à jour OTA seule ne modifie pas le module réseau Android), et vérifiez qu’Android autorise le réseau local pour Pivot.`;
  }
  if (lower.includes('econnrefused') || lower.includes('connection refused')) {
    const target = cleanHost ? ` (${cleanHost})` : '';
    return `Connexion refusée par l’appareil${target}. Vérifiez que le partage de fichiers est bien activé sur cet ordinateur ou serveur${
      isTailscaleTarget ? ' et qu’il écoute sur l’interface Tailscale' : ''
    }.`;
  }
  return raw || fallback;
}

function formatNativePluginError(err: unknown, fallback: string): string {
  return formatLanConnectionErrorMessage(err, undefined, fallback);
}

export async function startWifiShareServer(
  port = 8765
): Promise<WifiShareStatusResult> {
  if (isElectronDesktop()) {
    try {
      const res = await fetch('/__pivot_desktop/network-info');
      const info = (await res.json()) as {
        localIp?: string | null;
        tailscaleIp?: string | null;
        hostname?: string;
        shareRunning?: boolean;
        sharePort?: number;
      };
      const sharePort = info.sharePort || port;
      const effectiveIp = info.localIp || info.tailscaleIp || null;
      return {
        running: Boolean(info.shareRunning),
        ip: effectiveIp,
        localIp: info.localIp || null,
        tailscaleIp: info.tailscaleIp || null,
        tailscaleUrl: info.tailscaleIp ? `http://${info.tailscaleIp}:${sharePort}` : null,
        port: sharePort,
        url: effectiveIp ? `http://${effectiveIp}:${sharePort}` : null,
        deviceName: info.hostname || 'PC Windows',
      };
    } catch {
      return {
        running: false,
        ip: null,
        port,
        url: null,
        deviceName: 'PC Windows',
      };
    }
  }
  if (!Capacitor.isNativePlatform()) {
    return {
      running: false,
      ip: null,
      port,
      url: null,
      deviceName: 'Navigateur Web',
      error: 'Le partage Wi-Fi de cet appareil nécessite l’application Android Pivot.',
    };
  }
  try {
    const res = await PivotDeviceSync.startWifiShareServer({ port });
    if (!res || !res.running) {
      return {
        running: false,
        ip: res?.ip ?? null,
        port: res?.port ?? port,
        url: null,
        deviceName: res?.deviceName || 'Cet appareil',
        error: 'Le serveur Wi-Fi local n’a pas pu démarrer. Vérifiez que le Wi-Fi est activé.',
      };
    }
    return res;
  } catch (err) {
    return {
      running: false,
      ip: null,
      port,
      url: null,
      deviceName: 'Cet appareil',
      error: formatNativePluginError(
        err,
        'Impossible de démarrer le partage Wi-Fi local.'
      ),
    };
  }
}

export async function stopWifiShareServer(): Promise<WifiShareStatusResult | null> {
  if (!Capacitor.isNativePlatform()) return null;
  try {
    return await PivotDeviceSync.stopWifiShareServer();
  } catch (err) {
    return {
      running: false,
      ip: null,
      port: 8765,
      url: null,
      deviceName: 'Cet appareil',
      error: formatNativePluginError(err, 'Erreur arrêt serveur Wi-Fi.'),
    };
  }
}

export async function getWifiShareStatus(): Promise<WifiShareStatusResult | null> {
  if (isElectronDesktop()) {
    return startWifiShareServer(8765);
  }
  if (!Capacitor.isNativePlatform()) return null;
  try {
    return await PivotDeviceSync.getWifiShareStatus();
  } catch {
    return null;
  }
}

export function isTailscaleIpv4(ip: string): boolean {
  const clean = ip.trim();
  const parts = clean.split('.').map((n) => Number.parseInt(n, 10));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return false;
  }
  return parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127;
}

export function isTailscaleHost(host: string): boolean {
  const clean = host.trim().toLowerCase();
  if (!clean) return false;
  return isTailscaleIpv4(clean) || clean.endsWith('.ts.net');
}

export interface ParsedNetworkTarget {
  host: string;
  protocol?: NetworkConnection['protocol'];
  port?: number;
  shareName?: string;
}

export function parseNetworkTargetInput(
  rawInput: string,
  currentProtocol?: NetworkConnection['protocol'],
  currentPort?: number
): ParsedNetworkTarget {
  const trimmed = rawInput.trim();
  if (!trimmed) return { host: '' };

  // Handle Windows UNC path: \\100.64.1.2\Share\Sub or //100.64.1.2/Share
  if (/^(\\\\|\/\/)[^\\/]+/.test(trimmed)) {
    const normalized = trimmed.replace(/\\/g, '/').replace(/^\/+/, '');
    const parts = normalized.split('/').filter(Boolean);
    const rawHost = parts[0] || '';
    const sharePart = parts.slice(1).join('/');
    const portMatch = rawHost.match(/^([^:]+):(\d+)$/);
    return {
      host: portMatch ? portMatch[1] : rawHost,
      protocol: 'SMB',
      port: portMatch ? Number.parseInt(portMatch[2], 10) || 445 : 445,
      shareName: sharePart || undefined,
    };
  }

  // Handle explicit protocol URLs: smb://, ftp://, sftp://, http://, https://, dav://, davs://
  const schemeMatch = trimmed.match(/^(smb|ftp|sftp|http|https|webdav|dav|davs):\/\/(.+)$/i);
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase();
    const mappedScheme =
      scheme === 'dav' || scheme === 'webdav'
        ? 'http'
        : scheme === 'davs'
        ? 'https'
        : scheme;
    try {
      const url = new URL(`${mappedScheme}://${schemeMatch[2]}`);
      const cleanHost = url.hostname;
      const parsedPort = url.port ? Number.parseInt(url.port, 10) : undefined;
      const cleanPath = decodeURIComponent(url.pathname).replace(/^\/+|\/+$/g, '');
      if (scheme === 'smb') {
        return {
          host: cleanHost,
          protocol: 'SMB',
          port: parsedPort || 445,
          shareName: cleanPath || undefined,
        };
      }
      if (scheme === 'ftp') {
        return {
          host: cleanHost,
          protocol: 'FTP',
          port: parsedPort || 21,
        };
      }
      if (scheme === 'sftp') {
        return {
          host: cleanHost,
          protocol: 'SFTP',
          port: parsedPort || 22,
        };
      }
      const effectivePort = parsedPort || (mappedScheme === 'https' ? 443 : 80);
      const inferredProto: NetworkConnection['protocol'] =
        scheme === 'dav' ||
        scheme === 'davs' ||
        scheme === 'webdav' ||
        mappedScheme === 'https' ||
        effectivePort === 5005 ||
        effectivePort === 5006 ||
        /\/(dav|webdav|remote\.php)/i.test(url.pathname)
          ? 'WebDAV'
          : currentProtocol === 'WebDAV' || currentProtocol === 'Wi-Fi (LAN)'
          ? currentProtocol
          : 'WebDAV';
      const basePath = url.pathname.replace(/\/+$/, '');
      const fullBaseUrl = `${url.origin}${basePath === '/' ? '' : basePath}`;
      return {
        host: fullBaseUrl,
        protocol: inferredProto,
        port: effectivePort,
      };
    } catch {
      // Fallback below
    }
  }

  // Handle host:port[/path] without scheme (e.g. 100.64.1.2:5005 or 100.64.1.2:8765 or machine.ts.net:5005/dav)
  const hpMatch = trimmed.match(/^([a-zA-Z0-9._-]+|\[[^\]]+\]):(\d{1,5})(\/.*)?$/);
  if (hpMatch) {
    const cleanHost = hpMatch[1].replace(/^\[|\]$/g, '');
    const parsedPort = Number.parseInt(hpMatch[2], 10);
    const tailPath = (hpMatch[3] || '').replace(/\/+$/, '');
    if (parsedPort > 0 && parsedPort <= 65535) {
      const inferredProto: NetworkConnection['protocol'] | undefined =
        parsedPort === 445 || parsedPort === 139
          ? 'SMB'
          : parsedPort === 21 || parsedPort === 2121
          ? 'FTP'
          : parsedPort === 22
          ? 'SFTP'
          : parsedPort === 5005 || parsedPort === 5006 || parsedPort === 443
          ? 'WebDAV'
          : parsedPort === 8765
          ? 'Wi-Fi (LAN)'
          : currentProtocol;
      if (tailPath && inferredProto !== 'SMB' && inferredProto !== 'FTP' && inferredProto !== 'SFTP') {
        const scheme = parsedPort === 443 ? 'https' : 'http';
        return {
          host: `${scheme}://${cleanHost}:${parsedPort}${tailPath}`,
          protocol: inferredProto || 'WebDAV',
          port: parsedPort,
        };
      }
      return {
        host: cleanHost,
        protocol: inferredProto,
        port: parsedPort,
      };
    }
  }

  // Handle SMB/FTP bare host/share syntax like 100.64.1.2/Partage
  if (
    (currentProtocol === 'SMB' || !currentProtocol) &&
    /^[a-zA-Z0-9._-]+\/[^/].*$/.test(trimmed)
  ) {
    const slashIdx = trimmed.indexOf('/');
    const h = trimmed.slice(0, slashIdx);
    const rest = trimmed.slice(slashIdx + 1).replace(/^\/+|\/+$/g, '');
    if (currentProtocol === 'SMB') {
      return {
        host: h,
        protocol: 'SMB',
        port: currentPort || 445,
        shareName: rest || undefined,
      };
    }
  }

  return { host: trimmed };
}

export function normalizeLanUrl(host: string, port: number): string {
  const trimmed = host.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed.replace(/\/+$/, '');
  }
  const cleanHost = trimmed.replace(/^\/+|\/+$/g, '');
  const slashIdx = cleanHost.indexOf('/');
  const authorityPart = slashIdx >= 0 ? cleanHost.slice(0, slashIdx) : cleanHost;
  const pathPart = slashIdx >= 0 ? cleanHost.slice(slashIdx).replace(/\/+$/, '') : '';
  const hasExplicitPort = /^(\[[^\]]+\]|[^:]+):\d+$/.test(authorityPart);
  const protocol = port === 443 ? 'https' : 'http';
  const portSuffix =
    hasExplicitPort ||
    (protocol === 'http' && port === 80) ||
    (protocol === 'https' && port === 443)
      ? ''
      : `:${port}`;
  return `${protocol}://${authorityPart}${portSuffix}${pathPart}`;
}

export function formatConnectionAddress(
  conn: Pick<NetworkConnection, 'protocol' | 'host' | 'port'>,
  subPath = ''
): string {
  const cleanSub = subPath.replace(/^\/+/, '');
  if (conn.protocol === 'SMB') {
    const portSuffix = conn.port && conn.port !== 445 ? `:${conn.port}` : '';
    return `smb://${conn.host}${portSuffix}/${cleanSub}`;
  }
  if (conn.protocol === 'FTP') {
    const portSuffix = conn.port && conn.port !== 21 ? `:${conn.port}` : '';
    return `ftp://${conn.host}${portSuffix}/${cleanSub}`;
  }
  if (conn.protocol === 'SFTP') {
    const portSuffix = conn.port && conn.port !== 22 ? `:${conn.port}` : '';
    return `sftp://${conn.host}${portSuffix}/${cleanSub}`;
  }
  return `${normalizeLanUrl(conn.host, conn.port)}${cleanSub ? `/${cleanSub}` : ''}`;
}

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map((n) => Number.parseInt(n, 10));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return false;
  }
  if (parts[0] === 10) return true;
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
  if (parts[0] === 192 && parts[1] === 168) return true;
  return false;
}

export async function detectLocalIpViaWebRTC(timeoutMs = 850): Promise<string | null> {
  if (typeof RTCPeerConnection === 'undefined') return null;

  return new Promise<string | null>((resolve) => {
    let settled = false;
    let pc: RTCPeerConnection | null = null;

    const finish = (ip: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        pc?.close();
      } catch {
        // Ignore cleanup errors
      }
      resolve(ip);
    };

    const timer = window.setTimeout(() => finish(null), timeoutMs);

    try {
      pc = new RTCPeerConnection({ iceServers: [] });
      pc.createDataChannel('lan-probe');
      pc.onicecandidate = (event) => {
        const cand = event.candidate?.candidate;
        if (!cand) return;
        const match = cand.match(/\b(\d{1,3}(?:\.\d{1,3}){3})\b/);
        if (match && isPrivateIpv4(match[1])) {
          finish(match[1]);
        }
      };
      pc.createOffer()
        .then((offer) => pc?.setLocalDescription(offer))
        .catch(() => finish(null));
    } catch {
      finish(null);
    }
  });
}

function isOwnAppOrigin(host: string, port: number): boolean {
  if (typeof window === 'undefined') return false;
  const currentHost = window.location.hostname;
  const currentPort =
    Number.parseInt(window.location.port, 10) ||
    (window.location.protocol === 'https:' ? 443 : 80);
  const normalizedHost = host.trim().toLowerCase();
  const isLoopback = normalizedHost === 'localhost' || normalizedHost === '127.0.0.1';
  const currentIsLoopback = currentHost === 'localhost' || currentHost === '127.0.0.1';
  if (normalizedHost === currentHost.toLowerCase() && port === currentPort) {
    return true;
  }
  if (isLoopback && currentIsLoopback && port === currentPort) {
    return true;
  }
  return false;
}

const RAW_TCP_PORTS = new Set([445, 139, 21, 22, 2121, 3721, 2221, 9999]);

export async function probeLanEndpoint(
  host: string,
  port: number,
  timeoutMs = 650,
  outerSignal?: AbortSignal,
  protocolHint?: DiscoveredLanHost['protocol']
): Promise<DiscoveredLanHost | null> {
  if (outerSignal?.aborted) return null;
  if (isOwnAppOrigin(host, port)) return null;

  const normalizedHost = host.trim().toLowerCase();
  const isLoopback = normalizedHost === 'localhost' || normalizedHost === '127.0.0.1';
  if (Capacitor.isNativePlatform() && isLoopback) {
    return null;
  }

  if (isElectronDesktop()) {
    try {
      const qs = new URLSearchParams({
        host,
        port: String(port),
        timeoutMs: String(timeoutMs),
      });
      if (protocolHint) qs.set('protocol', protocolHint);
      const res = await fetch(`/__pivot_desktop/probe?${qs.toString()}`, {
        signal: outerSignal,
      });
      if (!res.ok) return null;
      const json = (await res.json()) as { hit?: DiscoveredLanHost | null };
      return json.hit || null;
    } catch {
      return null;
    }
  }

  const isRawTcpProtocol =
    protocolHint === 'SMB' ||
    protocolHint === 'FTP' ||
    protocolHint === 'SFTP' ||
    RAW_TCP_PORTS.has(port);

  if (Capacitor.isNativePlatform() && isRawTcpProtocol) {
    try {
      const tcpRes = await PivotDeviceSync.probeTcpPort({
        host,
        port,
        timeoutMs,
      });
      if (outerSignal?.aborted || !tcpRes?.reachable) return null;
      const inferredProto: DiscoveredLanHost['protocol'] =
        protocolHint ||
        (port === 445 || port === 139
          ? 'SMB'
          : port === 22
          ? 'SFTP'
          : 'FTP');
      return {
        id: `${host}:${port}`,
        host,
        port,
        name:
          tcpRes.name ||
          (inferredProto === 'SMB'
            ? `PC / Mac / NAS (SMB) · ${host}`
            : `${inferredProto} · ${host}`),
        protocol: inferredProto,
        latencyMs: Math.max(1, tcpRes.latencyMs || 5),
        corsReadable: false,
      };
    } catch {
      return null;
    }
  }

  const baseUrl = normalizeLanUrl(host, port);
  const targetUrl = `${baseUrl}/`;
  const start = performance.now();

  if (Capacitor.isNativePlatform()) {
    try {
      const res = await CapacitorHttp.request({
        url: targetUrl,
        method: 'GET',
        headers: { Accept: 'application/json, text/html, */*' },
        connectTimeout: timeoutMs,
        readTimeout: timeoutMs,
        responseType: 'text',
      });
      if (outerSignal?.aborted) return null;
      if (res.status >= 200 && res.status < 500) {
        const latencyMs = Math.max(1, Math.round(performance.now() - start));
        const headers = res.headers || {};
        const davHeader = headers.dav || headers.DAV;
        const pivotHeader = headers['x-pivot-device'] || headers['X-Pivot-Device'];
        const serverHeader = (headers.server || headers.Server)?.trim();
        const protocol: DiscoveredLanHost['protocol'] =
          davHeader || res.status === 207 ? 'WebDAV' : 'Wi-Fi (LAN)';
        return {
          id: `${host}:${port}`,
          host,
          port,
          name: pivotHeader
            ? pivotHeader
            : serverHeader
            ? `${host} (${serverHeader.split('/')[0]})`
            : `Partage Wi-Fi · ${host}`,
          protocol,
          latencyMs,
          corsReadable: true,
        };
      }
      return null;
    } catch {
      return null;
    }
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  const onOuterAbort = () => controller.abort();
  outerSignal?.addEventListener('abort', onOuterAbort, { once: true });

  try {
    const res = await fetch(targetUrl, {
      method: 'GET',
      mode: 'cors',
      cache: 'no-store',
      headers: { Accept: 'application/json, text/html, */*' },
      signal: controller.signal,
    });
    const latencyMs = Math.max(1, Math.round(performance.now() - start));
    const davHeader = res.headers.get('dav');
    const pivotHeader = res.headers.get('x-pivot-device')?.trim();
    const serverHeader = res.headers.get('server')?.trim();
    const protocol: DiscoveredLanHost['protocol'] =
      davHeader || res.status === 207 ? 'WebDAV' : 'Wi-Fi (LAN)';

    return {
      id: `${host}:${port}`,
      host,
      port,
      name: pivotHeader
        ? pivotHeader
        : serverHeader
        ? `${host} (${serverHeader.split('/')[0]})`
        : isLoopback
        ? `Serveur local (${host}:${port})`
        : `Partage Wi-Fi · ${host}`,
      protocol,
      latencyMs,
      corsReadable: true,
    };
  } catch (err) {
    if (controller.signal.aborted || outerSignal?.aborted || isLoopback) {
      return null;
    }

    if (
      err instanceof TypeError &&
      (port === 8765 || port === 5005 || port === 5006 || protocolHint)
    ) {
      const elapsed = performance.now() - start;
      const remaining = Math.max(180, timeoutMs - elapsed);
      const fallbackCtrl = new AbortController();
      const fbTimer = window.setTimeout(() => fallbackCtrl.abort(), remaining);
      const onFbAbort = () => fallbackCtrl.abort();
      outerSignal?.addEventListener('abort', onFbAbort, { once: true });

      try {
        await fetch(targetUrl, {
          method: 'GET',
          mode: 'no-cors',
          cache: 'no-store',
          signal: fallbackCtrl.signal,
        });
        const latencyMs = Math.max(1, Math.round(performance.now() - start));
        return {
          id: `${host}:${port}`,
          host,
          port,
          name: port === 8765 ? `Appareil Pivot · ${host}` : `WebDAV · ${host}`,
          protocol: port === 5005 || port === 5006 || port === 443 ? 'WebDAV' : 'Wi-Fi (LAN)',
          latencyMs,
          corsReadable: false,
        };
      } catch {
        return null;
      } finally {
        clearTimeout(fbTimer);
        outerSignal?.removeEventListener('abort', onFbAbort);
      }
    }

    return null;
  } finally {
    clearTimeout(timer);
    outerSignal?.removeEventListener('abort', onOuterAbort);
  }
}

export async function scanLocalWifiNetwork(options: {
  savedConnections?: NetworkConnection[];
  signal?: AbortSignal;
  onProgress?: (progress: LanScanProgress) => void;
  onFound?: (host: DiscoveredLanHost) => void;
}): Promise<{
  hosts: DiscoveredLanHost[];
  localIp: string | null;
  subnet: string | null;
  mixedContentRestricted: boolean;
  permissionDenied?: boolean;
}> {
  const { savedConnections = [], signal, onProgress, onFound } = options;
  const mixedContentRestricted = isLanHttpMixedContentRestricted();

  // Native Android: UDP discovery (SSDP/UPnP + NetBIOS + raw mDNS + WS-Discovery) + Wi-Fi-bound TCP scan
  if (Capacitor.isNativePlatform()) {
    onProgress?.({
      scanned: 1,
      total: 254,
      localIp: null,
      subnet: null,
      mixedContentRestricted: false,
    });

    const found: DiscoveredLanHost[] = [];
    const foundKeys = new Set<string>();
    let nativeIp: string | null = null;
    let nativeSubnet: string | null = null;
    let permissionDenied = false;
    let progressHandle: { remove: () => Promise<void> } | null = null;
    let hostHandle: { remove: () => Promise<void> } | null = null;

    const pushHost = (dev: {
      id?: string;
      host: string;
      port: number;
      name: string;
      protocol: DiscoveredLanHost['protocol'];
      latencyMs?: number;
      corsReadable?: boolean;
      serviceType?: string;
    }) => {
      const id = dev.id || `${dev.host}:${dev.port}`;
      const hostItem: DiscoveredLanHost = {
        id,
        host: dev.host,
        port: dev.port,
        name: dev.name,
        protocol: dev.protocol,
        latencyMs: dev.latencyMs || 10,
        corsReadable: dev.corsReadable !== false,
        serviceType: dev.serviceType,
      };
      if (foundKeys.has(id)) {
        const existingIdx = found.findIndex((item) => item.id === id);
        if (existingIdx >= 0 && found[existingIdx].name !== hostItem.name) {
          found[existingIdx] = hostItem;
          onFound?.(hostItem);
        }
        return;
      }
      foundKeys.add(id);
      found.push(hostItem);
      onFound?.(hostItem);
    };

    try {
      progressHandle = await PivotDeviceSync.addListener('lanScanProgress', (prog) => {
        if (signal?.aborted) return;
        nativeIp = prog.localIp || nativeIp;
        nativeSubnet = prog.subnet || nativeSubnet;
        onProgress?.({
          scanned: prog.scanned,
          total: prog.total || 254,
          localIp: prog.localIp ?? nativeIp,
          subnet: prog.subnet ?? nativeSubnet,
          mixedContentRestricted: false,
        });
      });
      hostHandle = await PivotDeviceSync.addListener('lanHostFound', (dev) => {
        if (!signal?.aborted) pushHost(dev);
      });

      const nativeRes = await PivotDeviceSync.discoverLanDevices({ timeoutMs: 14500 });
      permissionDenied = Boolean(nativeRes.permissionDenied);
      if (signal?.aborted) {
        return {
          hosts: found,
          localIp: nativeRes.localIp,
          subnet: nativeRes.subnet,
          mixedContentRestricted: false,
          permissionDenied,
        };
      }
      nativeIp = nativeRes.localIp || nativeIp;
      nativeSubnet = nativeRes.subnet || nativeSubnet;

      for (const dev of nativeRes.devices || []) {
        pushHost(dev);
      }
    } catch {
      // Fallback: if APK doesn't yet support discoverLanDevices, get IP natively (never WebRTC on Android)
      let fallbackIp: string | null = null;
      try {
        const netInfo = await PivotDeviceSync.getLocalNetworkInfo();
        fallbackIp = netInfo?.localIp || null;
      } catch {
        try {
          const shareStatus = await PivotDeviceSync.getWifiShareStatus();
          fallbackIp = shareStatus?.ip || null;
        } catch {
          fallbackIp = null;
        }
      }

      if (fallbackIp && !signal?.aborted) {
        nativeIp = fallbackIp;
        nativeSubnet = fallbackIp.split('.').slice(0, 3).join('.');
        const ownOctet = Number.parseInt(fallbackIp.split('.')[3], 10);
        const queue: Array<{
          host: string;
          port: number;
          protocol?: DiscoveredLanHost['protocol'];
        }> = [];
        for (let o = 1; o <= 254; o += 1) {
          if (o === ownOctet) continue;
          const ip = `${nativeSubnet}.${o}`;
          queue.push({ host: ip, port: 445, protocol: 'SMB' });
          queue.push({ host: ip, port: 8765, protocol: 'Wi-Fi (LAN)' });
          queue.push({ host: ip, port: 21, protocol: 'FTP' });
          queue.push({ host: ip, port: 8080, protocol: 'Wi-Fi (LAN)' });
          queue.push({ host: ip, port: 5005, protocol: 'WebDAV' });
          queue.push({ host: ip, port: 80, protocol: 'Wi-Fi (LAN)' });
        }
        let done = 0;
        let ptr = 0;
        const fallbackWorkers = Array.from({ length: 32 }, async () => {
          while (ptr < queue.length && !signal?.aborted) {
            const idx = ptr;
            ptr += 1;
            const target = queue[idx];
            const hit = await probeLanEndpoint(
              target.host,
              target.port,
              450,
              signal,
              target.protocol
            );
            done += 1;
            if (hit) pushHost(hit);
            if (done % 16 === 0) {
              onProgress?.({
                scanned: Math.min(254, Math.round((done / queue.length) * 254)),
                total: 254,
                localIp: nativeIp,
                subnet: nativeSubnet,
                mixedContentRestricted: false,
              });
            }
          }
        });
        await Promise.all(fallbackWorkers);
      }
    } finally {
      await progressHandle?.remove().catch(() => {});
      await hostHandle?.remove().catch(() => {});
    }

    // Also probe saved endpoints (including SMB, FTP, Tailscale 100.x, custom ports)
    for (const conn of savedConnections) {
      if (signal?.aborted) break;
      const key = `${conn.host}:${conn.port}`;
      if (foundKeys.has(key)) continue;
      const hit = await probeLanEndpoint(
        conn.host,
        conn.port,
        1200,
        signal,
        conn.protocol
      );
      if (hit) pushHost({ ...hit, name: conn.name || hit.name });
    }

    onProgress?.({
      scanned: 254,
      total: 254,
      localIp: nativeIp,
      subnet: nativeSubnet,
      mixedContentRestricted: false,
      permissionDenied,
    });

    return {
      hosts: found,
      localIp: nativeIp,
      subnet: nativeSubnet,
      mixedContentRestricted: false,
      permissionDenied,
    };
  }

  // Windows Electron / Local PC bridge native discovery
  if (!isElectronDesktop()) {
    await probeDesktopBridgeAvailability();
  }
  if (isElectronDesktop()) {
    const found: DiscoveredLanHost[] = [];
    const foundKeys = new Set<string>();
    let desktopIp: string | null = null;
    let desktopSubnet: string | null = null;

    const pushDesktopHost = (item: DiscoveredLanHost) => {
      if (!item) return;
      if (item.shareAvailable !== false) {
        const passiveId = `${item.host}:0`;
        if (foundKeys.has(passiveId)) {
          foundKeys.delete(passiveId);
          const idx = found.findIndex((f) => f.id === passiveId);
          if (idx >= 0) found.splice(idx, 1);
        }
      } else {
        const hasOpenPort = found.some(
          (f) => f.host === item.host && f.shareAvailable !== false
        );
        if (hasOpenPort) return;
      }
      if (foundKeys.has(item.id)) return;
      foundKeys.add(item.id);
      found.push(item);
      onFound?.(item);
    };

    const parseNdjsonLine = (rawLine: string) => {
      const line = rawLine.trim();
      if (!line) return;
      try {
        const evt = JSON.parse(line) as
          | { type: 'host'; host: DiscoveredLanHost }
          | {
              type: 'progress' | 'done';
              scanned: number;
              total: number;
              localIp: string | null;
              subnet: string | null;
            };
        if (evt.type === 'host') {
          pushDesktopHost(evt.host);
        } else {
          desktopIp = evt.localIp || desktopIp;
          desktopSubnet = evt.subnet || desktopSubnet;
          onProgress?.({
            scanned: evt.scanned,
            total: evt.total || 254,
            localIp: desktopIp,
            subnet: desktopSubnet,
            mixedContentRestricted: false,
          });
        }
      } catch {
        // Ignore partial JSON line
      }
    };

    try {
      const res = await fetch('/__pivot_desktop/discover-lan', {
        signal,
        cache: 'no-store',
      });
      if (res.ok && res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let nlIdx = buffer.indexOf('\n');
          while (nlIdx >= 0) {
            parseNdjsonLine(buffer.slice(0, nlIdx));
            buffer = buffer.slice(nlIdx + 1);
            nlIdx = buffer.indexOf('\n');
          }
        }
        buffer += decoder.decode();
        if (buffer.trim()) {
          for (const tailLine of buffer.split('\n')) {
            parseNdjsonLine(tailLine);
          }
        }
      } else if (res.ok) {
        const text = await res.text();
        for (const line of text.split('\n')) {
          parseNdjsonLine(line);
        }
      }
    } catch {
      // Aborted or unavailable
    }

    for (const conn of savedConnections) {
      if (signal?.aborted) break;
      const key = `${conn.host}:${conn.port}`;
      if (foundKeys.has(key)) continue;
      const hit = await probeLanEndpoint(
        conn.host,
        conn.port,
        900,
        signal,
        conn.protocol
      );
      if (hit) {
        pushDesktopHost({ ...hit, name: conn.name || hit.name });
      }
    }

    return {
      hosts: found,
      localIp: desktopIp,
      subnet: desktopSubnet,
      mixedContentRestricted: false,
    };
  }

  // Browser fallback scan
  const localIp = await detectLocalIpViaWebRTC();
  if (signal?.aborted) {
    return { hosts: [], localIp, subnet: null, mixedContentRestricted };
  }

  const subnet = localIp ? localIp.split('.').slice(0, 3).join('.') : null;

  const targets: Array<{ host: string; port: number; timeoutMs: number }> = [];
  const seenKeys = new Set<string>();

  const addTarget = (host: string, port: number, timeoutMs = 520) => {
    const clean = host.trim();
    if (!clean) return;
    const key = `${clean.toLowerCase()}:${port}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    targets.push({ host: clean, port, timeoutMs });
  };

  for (const conn of savedConnections) {
    if (conn.protocol === 'Wi-Fi (LAN)' || conn.protocol === 'WebDAV') {
      addTarget(conn.host, conn.port, 1100);
    }
  }

  const localPorts = [8765, 5005, 5006];
  for (const port of localPorts) {
    addTarget('127.0.0.1', port, 420);
    addTarget('localhost', port, 420);
  }

  const mdnsHosts = [
    'nas.local',
    'synology.local',
    'diskstation.local',
    'freebox.local',
    'raspberrypi.local',
  ];
  for (const mdns of mdnsHosts) {
    addTarget(mdns, 8765, 650);
    addTarget(mdns, 5005, 650);
  }

  if (!mixedContentRestricted) {
    const lanPorts = [8765, 5005];
    if (subnet) {
      const ownOctet = localIp ? Number.parseInt(localIp.split('.')[3], 10) : -1;
      for (let octet = 1; octet <= 254; octet += 1) {
        if (octet === ownOctet) continue;
        const ip = `${subnet}.${octet}`;
        for (const port of lanPorts) {
          addTarget(ip, port, 400);
        }
      }
    } else {
      const commonSubnets = ['192.168.1', '192.168.0', '10.0.0'];
      for (const s of commonSubnets) {
        for (let octet = 1; octet <= 35; octet += 1) {
          for (const port of lanPorts) {
            addTarget(`${s}.${octet}`, port, 360);
          }
        }
        for (let octet = 100; octet <= 115; octet += 1) {
          addTarget(`${s}.${octet}`, 8765, 360);
        }
      }
    }
  }

  const total = targets.length;
  let scanned = 0;
  const found: DiscoveredLanHost[] = [];
  const foundKeys = new Set<string>();

  onProgress?.({
    scanned: 0,
    total,
    localIp,
    subnet,
    mixedContentRestricted,
  });

  const concurrency = mixedContentRestricted ? 10 : 28;
  let cursor = 0;

  const worker = async () => {
    while (cursor < targets.length && !signal?.aborted) {
      const idx = cursor;
      cursor += 1;
      const t = targets[idx];
      const hit = await probeLanEndpoint(t.host, t.port, t.timeoutMs, signal);
      scanned += 1;

      if (hit && !foundKeys.has(hit.id)) {
        foundKeys.add(hit.id);
        found.push(hit);
        onFound?.(hit);
      }

      if (scanned % 8 === 0 || scanned === total || hit) {
        onProgress?.({
          scanned,
          total,
          localIp,
          subnet,
          mixedContentRestricted,
        });
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, targets.length) }, () => worker())
  );

  return {
    hosts: found,
    localIp,
    subnet,
    mixedContentRestricted,
  };
}

function parseWebDavXml(xmlText: string, targetUrl: string): LanRemoteItem[] | null {
  const parser = new DOMParser();
  const xml = parser.parseFromString(xmlText, 'application/xml');
  const responses = Array.from(xml.getElementsByTagNameNS('*', 'response'));
  if (responses.length === 0) return null;

  const items: LanRemoteItem[] = [];
  for (const resp of responses) {
    const href = resp.getElementsByTagNameNS('*', 'href')[0]?.textContent?.trim() || '';
    if (!href) continue;
    const resolved = new URL(href, targetUrl);
    if (resolved.pathname === new URL(targetUrl).pathname) continue;

    const isDir =
      resp.getElementsByTagNameNS('*', 'collection').length > 0 || href.endsWith('/');
    const rawSize =
      resp.getElementsByTagNameNS('*', 'getcontentlength')[0]?.textContent;
    const segments = resolved.pathname.split('/').filter(Boolean);
    const name = decodeURIComponent(segments[segments.length - 1] || href);

    items.push({
      name,
      url: resolved.toString(),
      isDirectory: isDir,
      size: rawSize ? Number.parseInt(rawSize, 10) : undefined,
    });
  }
  return items;
}

function parseDirectoryListing(
  bodyText: string,
  contentType: string,
  targetUrl: string
): LanRemoteItem[] {
  const trimmed = bodyText.trim();
  if (contentType.includes('application/json') || trimmed.startsWith('[')) {
    try {
      const json = JSON.parse(trimmed) as Array<{
        name?: string;
        url?: string;
        isDirectory?: boolean;
        size?: number;
      }>;
      if (Array.isArray(json)) {
        return json
          .filter((x) => x.name)
          .map((x) => ({
            name: String(x.name),
            url: x.url ? new URL(x.url, targetUrl).toString() : `${targetUrl}${x.name}`,
            isDirectory: Boolean(x.isDirectory),
            size: x.size,
          }));
      }
    } catch {
      // Fallback to HTML directory parser
    }
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(bodyText, 'text/html');
  const links = Array.from(doc.querySelectorAll('a[href]'));
  const items: LanRemoteItem[] = [];

  for (const a of links) {
    const href = a.getAttribute('href') || '';
    if (!href || href === '../' || href === '/' || href.startsWith('?')) continue;
    const resolved = new URL(href, targetUrl);
    const label = a.textContent?.trim() || href;
    items.push({
      name: label.replace(/\/$/, ''),
      url: resolved.toString(),
      isDirectory: href.endsWith('/'),
    });
  }

  return items;
}

function buildBasicAuthHeaders(
  username?: string,
  password?: string,
  anonymous?: boolean
): Record<string, string> {
  if (
    anonymous ||
    !username ||
    username === 'invité' ||
    username === 'anonymous' ||
    !password
  ) {
    return {};
  }
  const raw = `${username}:${password}`;
  const bytes = new TextEncoder().encode(raw);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return { Authorization: `Basic ${btoa(bin)}` };
}

async function webServerProxyRequest(params: {
  url: string;
  method: string;
  headers?: Record<string, string>;
  bodyText?: string;
  bodyBytes?: Uint8Array;
}): Promise<{
  status: number;
  headers: Record<string, string>;
  dataText: string;
  dataBytes?: Uint8Array;
}> {
  const res = await fetch('/api/cloud/webdav', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      url: params.url,
      method: params.method,
      headers: params.headers || {},
      bodyText: params.bodyText,
      bodyBase64: params.bodyBytes ? uint8ToBase64(params.bodyBytes) : undefined,
    }),
  });
  const payload = (await res.json()) as {
    status?: number;
    headers?: Record<string, string>;
    dataText?: string;
    dataBase64?: string;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(payload.error || `Erreur relais serveur (${res.status}).`);
  }
  return {
    status: payload.status ?? 0,
    headers: payload.headers || {},
    dataText: payload.dataText || '',
    dataBytes: payload.dataBase64 ? base64ToUint8(payload.dataBase64) : undefined,
  };
}

export async function browseWifiLanShare(
  host: string,
  port: number,
  subPath = '',
  username?: string,
  password?: string,
  anonymous?: boolean,
  protocol?: NetworkConnection['protocol']
): Promise<LanRemoteItem[]> {
  const baseUrl = normalizeLanUrl(host, port);
  const cleanSub = subPath.replace(/^\/+|\/+$/g, '');
  const targetUrl = cleanSub ? `${baseUrl}/${cleanSub}/` : `${baseUrl}/`;
  const authHeaders = buildBasicAuthHeaders(username, password, anonymous);

  if (Capacitor.isNativePlatform()) {
    if (protocol === 'WebDAV') {
      const propRes = await PivotDeviceSync.webdavRequest({
        url: targetUrl,
        method: 'PROPFIND',
        headers: { Depth: '1', 'Content-Type': 'application/xml; charset=utf-8', ...authHeaders },
      });
      if (propRes.status === 401 || propRes.status === 403) {
        throw new Error(`AUTH_REQUIRED: Identifiants WebDAV requis (HTTP ${propRes.status}).`);
      }
      if (propRes.status >= 200 && propRes.status < 300 && propRes.dataText) {
        const parsed = parseWebDavXml(propRes.dataText, targetUrl);
        if (parsed) return parsed;
      }
      const getRes = await PivotDeviceSync.webdavRequest({
        url: targetUrl,
        method: 'GET',
        headers: { Accept: 'application/json, text/html, */*', ...authHeaders },
      });
      if (getRes.status === 401 || getRes.status === 403) {
        throw new Error(`AUTH_REQUIRED: Identifiants WebDAV requis (HTTP ${getRes.status}).`);
      }
      if (getRes.status < 200 || getRes.status >= 300) {
        throw new Error(
          `Serveur WebDAV inaccessible (HTTP ${getRes.status}). Vérifiez l'adresse et le port.`
        );
      }
      const ct = getRes.headers['content-type'] || getRes.headers['Content-Type'] || '';
      return parseDirectoryListing(getRes.dataText || '', ct, targetUrl);
    }

    try {
      const propRes = await PivotDeviceSync.webdavRequest({
        url: targetUrl,
        method: 'PROPFIND',
        headers: { Depth: '1', ...authHeaders },
      });
      if (propRes.status === 401 || propRes.status === 403) {
        throw new Error(`AUTH_REQUIRED: Authentification requise (HTTP ${propRes.status}).`);
      }
      if (propRes.status >= 200 && propRes.status < 300 && propRes.dataText) {
        const parsed = parseWebDavXml(propRes.dataText, targetUrl);
        if (parsed) return parsed;
      }
    } catch (propErr) {
      if (propErr instanceof Error && propErr.message.startsWith('AUTH_REQUIRED:')) {
        throw propErr;
      }
      // Fallback to native HTTP GET
    }

    try {
      const res = await CapacitorHttp.get({
        url: targetUrl,
        headers: {
          Accept: 'application/json, text/html, */*',
          ...authHeaders,
        },
        responseType: 'text',
      });
      if (res.status === 401 || res.status === 403) {
        throw new Error(`AUTH_REQUIRED: Authentification requise (HTTP ${res.status}).`);
      }
      if (res.status < 200 || res.status >= 300) {
        throw new Error(
          `Serveur Wi-Fi inaccessible (HTTP ${res.status}). Vérifiez l'adresse IP et le port.`
        );
      }
      const headers = res.headers || {};
      const ct = headers['content-type'] || headers['Content-Type'] || '';
      const text = typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
      return parseDirectoryListing(text, ct, targetUrl);
    } catch (httpErr) {
      if (httpErr instanceof Error && httpErr.message.startsWith('AUTH_REQUIRED:')) {
        throw httpErr;
      }
      const nativeGet = await PivotDeviceSync.webdavRequest({
        url: targetUrl,
        method: 'GET',
        headers: { Accept: 'application/json, text/html, */*', ...authHeaders },
      }).catch(() => null);
      if (nativeGet && nativeGet.status >= 200 && nativeGet.status < 300) {
        const ct = nativeGet.headers['content-type'] || nativeGet.headers['Content-Type'] || '';
        return parseDirectoryListing(nativeGet.dataText || '', ct, targetUrl);
      }
      throw httpErr;
    }
  }

  if (!isElectronDesktop()) {
    await probeDesktopBridgeAvailability();
  }

  if (isElectronDesktop()) {
    try {
      const propRes = await desktopHttpProxy({
        url: targetUrl,
        method: 'PROPFIND',
        headers: { Depth: '1', ...authHeaders },
      });
      if (propRes.status === 401 || propRes.status === 403) {
        throw new Error(`AUTH_REQUIRED: Authentification requise (HTTP ${propRes.status}).`);
      }
      if (propRes.status >= 200 && propRes.status < 300) {
        const xmlText = new TextDecoder().decode(base64ToUint8(propRes.bodyBase64));
        const parsed = parseWebDavXml(xmlText, targetUrl);
        if (parsed) return parsed;
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('AUTH_REQUIRED:')) {
        throw err;
      }
      // Fallback to HTTP GET via desktop proxy
    }

    const res = await desktopHttpProxy({
      url: targetUrl,
      method: 'GET',
      headers: {
        Accept: 'application/json, text/html, */*',
        ...authHeaders,
      },
    });
    if (res.status === 401 || res.status === 403) {
      throw new Error(`AUTH_REQUIRED: Authentification requise (HTTP ${res.status}).`);
    }
    if (res.status < 200 || res.status >= 300) {
      throw new Error(
        `Serveur Wi-Fi inaccessible (HTTP ${res.status}). Vérifiez l'adresse IP et le port.`
      );
    }
    const ct = res.headers['content-type'] || '';
    const bodyText = new TextDecoder().decode(base64ToUint8(res.bodyBase64));
    return parseDirectoryListing(bodyText, ct, targetUrl);
  }

  if (protocol === 'WebDAV') {
    const propRes = await webServerProxyRequest({
      url: targetUrl,
      method: 'PROPFIND',
      headers: { Depth: '1', 'Content-Type': 'application/xml; charset=utf-8', ...authHeaders },
    });
    if (propRes.status === 401 || propRes.status === 403) {
      throw new Error(`AUTH_REQUIRED: Identifiants WebDAV requis (HTTP ${propRes.status}).`);
    }
    if (propRes.status >= 200 && propRes.status < 300) {
      const parsed = parseWebDavXml(propRes.dataText, targetUrl);
      if (parsed) return parsed;
    }
    const getRes = await webServerProxyRequest({
      url: targetUrl,
      method: 'GET',
      headers: { Accept: 'application/json, text/html, */*', ...authHeaders },
    });
    if (getRes.status === 401 || getRes.status === 403) {
      throw new Error(`AUTH_REQUIRED: Identifiants WebDAV requis (HTTP ${getRes.status}).`);
    }
    if (getRes.status < 200 || getRes.status >= 300) {
      throw new Error(
        `Serveur WebDAV inaccessible (HTTP ${getRes.status}). Vérifiez l'URL et le port.`
      );
    }
    const bodyText = getRes.dataBytes
      ? new TextDecoder().decode(getRes.dataBytes)
      : getRes.dataText;
    return parseDirectoryListing(bodyText, getRes.headers['content-type'] || '', targetUrl);
  }

  try {
    const propRes = await fetch(targetUrl, {
      method: 'PROPFIND',
      headers: { Depth: '1', ...authHeaders },
    });
    if (propRes.ok || propRes.status === 207) {
      const xmlText = await propRes.text();
      const parsed = parseWebDavXml(xmlText, targetUrl);
      if (parsed) return parsed;
    }
  } catch {
    // Fallback to standard HTTP GET index or backend proxy
  }

  try {
    const res = await fetch(targetUrl, {
      headers: {
        Accept: 'application/json, text/html, */*',
        ...authHeaders,
      },
    });
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        throw new Error(`AUTH_REQUIRED: Authentification requise (HTTP ${res.status}).`);
      }
      throw new Error(
        `Serveur Wi-Fi inaccessible (HTTP ${res.status}). Vérifiez l'adresse IP et le port.`
      );
    }

    const contentType = res.headers.get('content-type') || '';
    const bodyText = await res.text();
    return parseDirectoryListing(bodyText, contentType, targetUrl);
  } catch (directErr) {
    if (directErr instanceof Error && directErr.message.startsWith('AUTH_REQUIRED:')) {
      throw directErr;
    }
    // Fallback through server proxy (helps Tailscale Funnel / CORS-restricted servers in web mode)
    const proxyGet = await webServerProxyRequest({
      url: targetUrl,
      method: 'GET',
      headers: { Accept: 'application/json, text/html, */*', ...authHeaders },
    }).catch(() => null);
    if (proxyGet && proxyGet.status >= 200 && proxyGet.status < 300) {
      const bodyText = proxyGet.dataBytes
        ? new TextDecoder().decode(proxyGet.dataBytes)
        : proxyGet.dataText;
      return parseDirectoryListing(bodyText, proxyGet.headers['content-type'] || '', targetUrl);
    }
    throw directErr;
  }
}

function isAnonymousConnection(connection: NetworkConnection): boolean {
  if (connection.anonymous === true) return true;
  if (connection.password) return false;
  const user = (connection.username || '').trim().toLowerCase();
  return !user || user === 'invité' || user === 'invite' || user === 'anonymous' || user === 'guest';
}

export async function browseFtpShare(
  connection: NetworkConnection,
  subPath = ''
): Promise<LanRemoteItem[]> {
  const isAnon = isAnonymousConnection(connection);
  const ftpPath = subPath ? `/${subPath.replace(/^\/+/, '')}` : '/';
  if (isElectronDesktop()) {
    try {
      const res = await desktopFtpCall<{
        items: Array<{ name: string; path: string; isDirectory: boolean; size?: number }>;
      }>({
        action: 'browse',
        host: connection.host,
        port: connection.port || 21,
        username: isAnon ? 'anonymous' : connection.username,
        password: isAnon ? '' : connection.password || '',
        anonymous: isAnon,
        path: ftpPath,
      });
      return (res.items || []).map((item) => ({
        name: item.name,
        url: `ftp://${connection.host}:${connection.port || 21}${item.path}`,
        isDirectory: item.isDirectory,
        size: item.size,
        ftpPath: item.path,
      }));
    } catch (err) {
      throw new Error(formatLanConnectionErrorMessage(err, connection.host));
    }
  }
  if (!Capacitor.isNativePlatform()) {
    throw new Error('Le protocole FTP direct nécessite l’application Android ou Windows Pivot.');
  }
  try {
    const res = await PivotDeviceSync.browseFtp({
      host: connection.host,
      port: connection.port || 21,
      username: isAnon ? 'anonymous' : connection.username,
      password: isAnon ? '' : connection.password || '',
      anonymous: isAnon,
      path: ftpPath,
    });
    return (res.items || []).map((item) => ({
      name: item.name,
      url: `ftp://${connection.host}:${connection.port}${item.path}`,
      isDirectory: item.isDirectory,
      size: item.size,
      ftpPath: item.path,
    }));
  } catch (err) {
    throw new Error(formatLanConnectionErrorMessage(err, connection.host));
  }
}

export async function downloadFtpShareBytes(
  connection: NetworkConnection,
  remotePath: string
): Promise<{ bytes: Uint8Array; mimeType: string }> {
  const isAnon = isAnonymousConnection(connection);
  if (isElectronDesktop()) {
    try {
      const res = await desktopFtpCall<{ dataBase64: string }>({
        action: 'download',
        host: connection.host,
        port: connection.port || 21,
        username: isAnon ? 'anonymous' : connection.username,
        password: isAnon ? '' : connection.password || '',
        anonymous: isAnon,
        path: remotePath,
      });
      return {
        bytes: base64ToUint8(res.dataBase64),
        mimeType: 'application/octet-stream',
      };
    } catch (err) {
      throw new Error(formatLanConnectionErrorMessage(err, connection.host));
    }
  }
  if (!Capacitor.isNativePlatform()) {
    throw new Error('Le téléchargement FTP nécessite l’application Android ou Windows Pivot.');
  }
  try {
    const res = await PivotDeviceSync.downloadFtpFile({
      host: connection.host,
      port: connection.port || 21,
      username: isAnon ? 'anonymous' : connection.username,
      password: isAnon ? '' : connection.password || '',
      anonymous: isAnon,
      path: remotePath,
    });
    return {
      bytes: base64ToUint8(res.dataBase64),
      mimeType: 'application/octet-stream',
    };
  } catch (err) {
    throw new Error(formatLanConnectionErrorMessage(err, connection.host));
  }
}

export async function browseSmbShare(
  connection: NetworkConnection,
  subPath = ''
): Promise<{ items: LanRemoteItem[]; shareListingWarning?: string }> {
  const isAnon = isAnonymousConnection(connection);
  const effectiveSub =
    subPath ||
    (connection.shareName ? connection.shareName.replace(/^\/+|\/+$/g, '') : '');
  const smbPath = effectiveSub ? `/${effectiveSub.replace(/^\/+/, '')}` : '/';

  if (isElectronDesktop()) {
    try {
      const res = await desktopSmbCall<{
        items: Array<{
          name: string;
          path: string;
          isDirectory: boolean;
          size?: number;
          isShare?: boolean;
        }>;
        shareListingWarning?: string;
      }>({
        action: 'browse',
        host: connection.host,
        port: connection.port || 445,
        username: isAnon ? '' : connection.username || '',
        password: isAnon ? '' : connection.password || '',
        anonymous: isAnon,
        path: smbPath,
        shareName: connection.shareName,
      });
      return {
        items: (res.items || []).map((item) => ({
          name: item.name,
          url: `smb://${connection.host}:${connection.port || 445}${item.path}`,
          isDirectory: item.isDirectory,
          size: item.size,
          smbPath: item.path,
          isShare: item.isShare,
        })),
        shareListingWarning: res.shareListingWarning,
      };
    } catch (err) {
      throw new Error(formatLanConnectionErrorMessage(err, connection.host));
    }
  }

  if (!Capacitor.isNativePlatform()) {
    throw new Error(
      `Le parcours SMB (${formatConnectionAddress(connection)}) fonctionne nativement dans l’application Android ou Windows Pivot.`
    );
  }
  try {
    const res = await PivotDeviceSync.browseSmb({
      host: connection.host,
      port: connection.port || 445,
      username: isAnon ? '' : connection.username || '',
      password: isAnon ? '' : connection.password || '',
      anonymous: isAnon,
      path: smbPath,
      shareName: connection.shareName,
    });
    return {
      items: (res.items || []).map((item) => ({
        name: item.name,
        url: `smb://${connection.host}:${connection.port || 445}${item.path}`,
        isDirectory: item.isDirectory,
        size: item.size,
        smbPath: item.path,
        isShare: item.isShare,
      })),
      shareListingWarning: res.shareListingWarning,
    };
  } catch (err) {
    throw new Error(formatLanConnectionErrorMessage(err, connection.host));
  }
}

export async function downloadSmbShareBytes(
  connection: NetworkConnection,
  remotePath: string
): Promise<{ bytes: Uint8Array; mimeType: string }> {
  const isAnon = isAnonymousConnection(connection);

  if (isElectronDesktop()) {
    try {
      const res = await desktopSmbCall<{ dataBase64: string }>({
        action: 'download',
        host: connection.host,
        port: connection.port || 445,
        username: isAnon ? '' : connection.username || '',
        password: isAnon ? '' : connection.password || '',
        anonymous: isAnon,
        path: remotePath,
      });
      return {
        bytes: base64ToUint8(res.dataBase64),
        mimeType: 'application/octet-stream',
      };
    } catch (err) {
      throw new Error(formatLanConnectionErrorMessage(err, connection.host));
    }
  }

  if (!Capacitor.isNativePlatform()) {
    throw new Error('Le téléchargement SMB nécessite l’application Android ou Windows Pivot.');
  }
  try {
    const res = await PivotDeviceSync.downloadSmbFile({
      host: connection.host,
      port: connection.port || 445,
      username: isAnon ? '' : connection.username || '',
      password: isAnon ? '' : connection.password || '',
      anonymous: isAnon,
      path: remotePath,
    });
    return {
      bytes: base64ToUint8(res.dataBase64),
      mimeType: 'application/octet-stream',
    };
  } catch (err) {
    throw new Error(formatLanConnectionErrorMessage(err, connection.host));
  }
}

export async function fetchWifiLanFileBytes(
  url: string,
  username?: string,
  password?: string,
  anonymous?: boolean
): Promise<{
  bytes: Uint8Array;
  mimeType: string;
}> {
  const authHeaders = buildBasicAuthHeaders(username, password, anonymous);
  if (Capacitor.isNativePlatform()) {
    try {
      const res = await CapacitorHttp.get({
        url,
        headers: authHeaders,
        responseType: 'arraybuffer',
      });
      if (res.status >= 200 && res.status < 300 && res.data) {
        const headers = res.headers || {};
        const mimeType =
          headers['content-type'] || headers['Content-Type'] || 'application/octet-stream';
        if (typeof res.data === 'string') {
          return {
            bytes: base64ToUint8(res.data.replace(/^data:[^;]+;base64,/, '')),
            mimeType,
          };
        }
        return {
          bytes: new Uint8Array(res.data as ArrayBuffer),
          mimeType,
        };
      }
      if (res.status === 401 || res.status === 403) {
        throw new Error(`AUTH_REQUIRED: Authentification requise (HTTP ${res.status}).`);
      }
      throw new Error(`Impossible de télécharger le fichier (${res.status}).`);
    } catch (capErr) {
      if (capErr instanceof Error && capErr.message.startsWith('AUTH_REQUIRED:')) {
        throw capErr;
      }
      const nativeRes = await PivotDeviceSync.webdavRequest({
        url,
        method: 'GET',
        headers: authHeaders,
      }).catch(() => null);
      if (nativeRes && nativeRes.status >= 200 && nativeRes.status < 300 && nativeRes.dataBase64) {
        return {
          bytes: base64ToUint8(nativeRes.dataBase64),
          mimeType:
            nativeRes.headers['content-type'] ||
            nativeRes.headers['Content-Type'] ||
            'application/octet-stream',
        };
      }
      throw capErr;
    }
  }

  if (isElectronDesktop()) {
    const res = await desktopHttpProxy({
      url,
      method: 'GET',
      headers: authHeaders,
    });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Impossible de télécharger le fichier (${res.status}).`);
    }
    return {
      bytes: base64ToUint8(res.bodyBase64),
      mimeType: res.headers['content-type'] || 'application/octet-stream',
    };
  }

  try {
    const res = await fetch(url, { headers: authHeaders });
    if (!res.ok) {
      throw new Error(`Impossible de télécharger le fichier (${res.status}).`);
    }
    const mimeType = res.headers.get('content-type') || 'application/octet-stream';
    return {
      bytes: new Uint8Array(await res.arrayBuffer()),
      mimeType,
    };
  } catch (err) {
    const proxyRes = await webServerProxyRequest({
      url,
      method: 'GET',
      headers: authHeaders,
    }).catch(() => null);
    if (proxyRes && proxyRes.status >= 200 && proxyRes.status < 300) {
      return {
        bytes: proxyRes.dataBytes || new TextEncoder().encode(proxyRes.dataText),
        mimeType: proxyRes.headers['content-type'] || 'application/octet-stream',
      };
    }
    throw err;
  }
}

export async function downloadRemoteItemBytes(
  connection: NetworkConnection,
  item: LanRemoteItem
): Promise<{ bytes: Uint8Array; mimeType: string }> {
  if (connection.protocol === 'SMB' && item.smbPath) {
    return downloadSmbShareBytes(connection, item.smbPath);
  }
  if (connection.protocol === 'FTP' && item.ftpPath) {
    return downloadFtpShareBytes(connection, item.ftpPath);
  }
  return fetchWifiLanFileBytes(
    item.url,
    connection.username,
    connection.password,
    connection.anonymous
  );
}

export async function uploadWifiLanFile(
  connection: NetworkConnection,
  subPath: string,
  fileName: string,
  bytes: Uint8Array,
  mimeType = 'application/octet-stream'
): Promise<void> {
  if (connection.protocol === 'SMB') {
    const cleanSub = subPath.replace(/^\/+|\/+$/g, '');
    if (!cleanSub) {
      throw new Error('Ouvrez d’abord un dossier ou partage SMB avant d’envoyer un fichier.');
    }
    const isAnon = isAnonymousConnection(connection);
    if (isElectronDesktop()) {
      await desktopSmbCall({
        action: 'upload',
        host: connection.host,
        port: connection.port || 445,
        username: isAnon ? '' : connection.username || '',
        password: isAnon ? '' : connection.password || '',
        anonymous: isAnon,
        path: `/${cleanSub}/${fileName}`,
        dataBase64: uint8ToBase64(bytes),
      });
      return;
    }
    if (!Capacitor.isNativePlatform()) {
      throw new Error('L’envoi SMB nécessite l’application Android ou Windows Pivot.');
    }
    await PivotDeviceSync.uploadSmbFile({
      host: connection.host,
      port: connection.port || 445,
      username: isAnon ? '' : connection.username || '',
      password: isAnon ? '' : connection.password || '',
      anonymous: isAnon,
      path: `/${cleanSub}/${fileName}`,
      dataBase64: uint8ToBase64(bytes),
    });
    return;
  }

  if (connection.protocol === 'FTP') {
    const isAnon = isAnonymousConnection(connection);
    const prefix = subPath ? `/${subPath.replace(/^\/+|\/+$/g, '')}` : '';
    if (isElectronDesktop()) {
      await desktopFtpCall({
        action: 'upload',
        host: connection.host,
        port: connection.port || 21,
        username: isAnon ? 'anonymous' : connection.username,
        password: isAnon ? '' : connection.password || '',
        anonymous: isAnon,
        path: `${prefix}/${fileName}`,
        dataBase64: uint8ToBase64(bytes),
      });
      return;
    }
    if (!Capacitor.isNativePlatform()) {
      throw new Error('L’envoi FTP nécessite l’application Android ou Windows Pivot.');
    }
    await PivotDeviceSync.uploadFtpFile({
      host: connection.host,
      port: connection.port || 21,
      username: isAnon ? 'anonymous' : connection.username,
      password: isAnon ? '' : connection.password || '',
      anonymous: isAnon,
      path: `${prefix}/${fileName}`,
      dataBase64: uint8ToBase64(bytes),
    });
    return;
  }

  const baseUrl = normalizeLanUrl(connection.host, connection.port);
  const authHeaders = buildBasicAuthHeaders(
    connection.username,
    connection.password,
    connection.anonymous
  );

  const isWebDav = connection.protocol === 'WebDAV';
  const rawCleanSub = subPath.replace(/^\/+|\/+$/g, '');
  const wifiRelDir = rawCleanSub.replace(/^folder\//i, '').replace(/^\/+|\/+$/g, '');
  const targetUrl = isWebDav
    ? `${baseUrl}/${rawCleanSub ? `${rawCleanSub}/` : ''}${encodeURIComponent(fileName)}`
    : `${baseUrl}/upload?name=${encodeURIComponent(fileName)}${
        wifiRelDir ? `&relDir=${encodeURIComponent(wifiRelDir)}` : ''
      }`;
  const wifiRelHeaders: Record<string, string> =
    !isWebDav && wifiRelDir ? { 'X-Relative-Dir': encodeURIComponent(wifiRelDir) } : {};

  if (Capacitor.isNativePlatform()) {
    if (isWebDav) {
      const res = await PivotDeviceSync.webdavRequest({
        url: targetUrl,
        method: 'PUT',
        headers: {
          'Content-Type': mimeType,
          ...authHeaders,
        },
        bodyBase64: uint8ToBase64(bytes),
      });
      if (res.status < 200 || res.status >= 300) {
        throw new Error(`Envoi WebDAV refusé (HTTP ${res.status}).`);
      }
      return;
    }

    const res = await CapacitorHttp.request({
      url: targetUrl,
      method: 'POST',
      headers: {
        'Content-Type': mimeType,
        'X-File-Name': encodeURIComponent(fileName),
        ...wifiRelHeaders,
        ...authHeaders,
      },
      data: uint8ToBase64(bytes),
      responseType: 'text',
    });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Envoi Wi-Fi refusé (HTTP ${res.status}).`);
    }
    return;
  }

  if (isElectronDesktop()) {
    const res = await desktopHttpProxy({
      url: targetUrl,
      method: isWebDav ? 'PUT' : 'POST',
      headers: {
        'Content-Type': mimeType,
        'X-File-Name': encodeURIComponent(fileName),
        ...wifiRelHeaders,
        ...authHeaders,
      },
      bodyBytes: bytes,
    });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Envoi Wi-Fi refusé (HTTP ${res.status}).`);
    }
    return;
  }

  if (isWebDav) {
    const res = await webServerProxyRequest({
      url: targetUrl,
      method: 'PUT',
      headers: {
        'Content-Type': mimeType,
        ...authHeaders,
      },
      bodyBytes: bytes,
    });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Envoi WebDAV refusé (HTTP ${res.status}).`);
    }
    return;
  }

  const res = await fetch(targetUrl, {
    method: 'POST',
    headers: {
      'Content-Type': mimeType,
      'X-File-Name': encodeURIComponent(fileName),
      ...wifiRelHeaders,
      ...authHeaders,
    },
    body: new Blob([new Uint8Array(bytes)]),
  });
  if (!res.ok) {
    throw new Error(`Envoi Wi-Fi refusé (HTTP ${res.status}).`);
  }
}

export async function createRemoteFolder(
  connection: NetworkConnection,
  subPath: string,
  folderName: string
): Promise<void> {
  const cleanName = folderName.trim().replace(/[/\\]/g, '_');
  if (!cleanName) {
    throw new Error('Nom de dossier requis.');
  }

  if (connection.protocol === 'SMB') {
    const cleanSub = subPath.replace(/^\/+|\/+$/g, '');
    if (!cleanSub) {
      throw new Error('Ouvrez d’abord un partage SMB avant de créer un dossier.');
    }
    const isAnon = isAnonymousConnection(connection);
    if (isElectronDesktop()) {
      await desktopSmbCall({
        action: 'mkdir',
        host: connection.host,
        port: connection.port || 445,
        username: isAnon ? '' : connection.username || '',
        password: isAnon ? '' : connection.password || '',
        anonymous: isAnon,
        path: `/${cleanSub}/${cleanName}`,
      });
      return;
    }
    if (!Capacitor.isNativePlatform()) {
      throw new Error('La création de dossier SMB nécessite l’application Android ou Windows Pivot.');
    }
    await PivotDeviceSync.createSmbFolder({
      host: connection.host,
      port: connection.port || 445,
      username: isAnon ? '' : connection.username || '',
      password: isAnon ? '' : connection.password || '',
      anonymous: isAnon,
      path: `/${cleanSub}/${cleanName}`,
    });
    return;
  }

  if (connection.protocol === 'FTP') {
    const isAnon = isAnonymousConnection(connection);
    const prefix = subPath ? `/${subPath.replace(/^\/+|\/+$/g, '')}` : '';
    if (isElectronDesktop()) {
      await desktopFtpCall({
        action: 'mkdir',
        host: connection.host,
        port: connection.port || 21,
        username: isAnon ? 'anonymous' : connection.username,
        password: isAnon ? '' : connection.password || '',
        anonymous: isAnon,
        path: `${prefix}/${cleanName}`,
      });
      return;
    }
    if (!Capacitor.isNativePlatform()) {
      throw new Error('La création de dossier FTP nécessite l’application Android ou Windows Pivot.');
    }
    await PivotDeviceSync.createFtpFolder({
      host: connection.host,
      port: connection.port || 21,
      username: isAnon ? 'anonymous' : connection.username,
      password: isAnon ? '' : connection.password || '',
      anonymous: isAnon,
      path: `${prefix}/${cleanName}`,
    });
    return;
  }

  if (connection.protocol === 'WebDAV') {
    const baseUrl = normalizeLanUrl(connection.host, connection.port);
    const cleanSub = subPath.replace(/^\/+|\/+$/g, '');
    const targetUrl = `${baseUrl}/${cleanSub ? `${cleanSub}/` : ''}${encodeURIComponent(cleanName)}/`;
    const authHeaders = buildBasicAuthHeaders(
      connection.username,
      connection.password,
      connection.anonymous
    );
    if (Capacitor.isNativePlatform()) {
      const res = await PivotDeviceSync.webdavRequest({
        url: targetUrl,
        method: 'MKCOL',
        headers: authHeaders,
      });
      if (res.status < 200 || res.status >= 300) {
        throw new Error(`Création de dossier WebDAV refusée (HTTP ${res.status}).`);
      }
      return;
    }
    if (isElectronDesktop()) {
      const res = await desktopHttpProxy({
        url: targetUrl,
        method: 'MKCOL',
        headers: authHeaders,
      });
      if (res.status < 200 || res.status >= 300) {
        throw new Error(`Création de dossier WebDAV refusée (HTTP ${res.status}).`);
      }
      return;
    }
    const res = await webServerProxyRequest({
      url: targetUrl,
      method: 'MKCOL',
      headers: authHeaders,
    });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Création de dossier WebDAV refusée (HTTP ${res.status}).`);
    }
    return;
  }

  if (connection.protocol === 'Wi-Fi (LAN)') {
    const baseUrl = normalizeLanUrl(connection.host, connection.port);
    const cleanSub = subPath
      .replace(/^\/+|\/+$/g, '')
      .replace(/^folder\//i, '')
      .replace(/^\/+|\/+$/g, '');
    const nextRel = cleanSub ? `${cleanSub}/${cleanName}` : cleanName;
    const authHeaders = buildBasicAuthHeaders(
      connection.username,
      connection.password,
      connection.anonymous
    );
    const targetUrl = `${baseUrl}/mkdir?relDir=${encodeURIComponent(nextRel)}`;
    const reqHeaders = {
      'X-Relative-Dir': encodeURIComponent(nextRel),
      ...authHeaders,
    };
    if (Capacitor.isNativePlatform()) {
      await CapacitorHttp.request({
        url: targetUrl,
        method: 'POST',
        headers: reqHeaders,
        responseType: 'text',
      }).catch(() => {});
      return;
    }
    if (isElectronDesktop()) {
      await desktopHttpProxy({
        url: targetUrl,
        method: 'POST',
        headers: reqHeaders,
      }).catch(() => {});
      return;
    }
    await fetch(targetUrl, {
      method: 'POST',
      headers: reqHeaders,
    }).catch(() => {});
    return;
  }

  throw new Error(
    `La création de dossier n'est pas prise en charge par le serveur ${connection.protocol}.`
  );
}

export async function deleteRemoteItem(
  connection: NetworkConnection,
  item: LanRemoteItem
): Promise<void> {
  if (item.isShare) {
    throw new Error('Impossible de supprimer la racine d’un partage réseau.');
  }

  if (connection.protocol === 'SMB') {
    if (!item.smbPath) throw new Error('Chemin SMB introuvable.');
    const isAnon = isAnonymousConnection(connection);
    if (isElectronDesktop()) {
      await desktopSmbCall({
        action: 'delete',
        host: connection.host,
        port: connection.port || 445,
        username: isAnon ? '' : connection.username || '',
        password: isAnon ? '' : connection.password || '',
        anonymous: isAnon,
        path: item.smbPath,
        isDirectory: item.isDirectory,
      });
      return;
    }
    if (!Capacitor.isNativePlatform()) {
      throw new Error('La suppression SMB nécessite l’application Android ou Windows Pivot.');
    }
    await PivotDeviceSync.deleteSmbPath({
      host: connection.host,
      port: connection.port || 445,
      username: isAnon ? '' : connection.username || '',
      password: isAnon ? '' : connection.password || '',
      anonymous: isAnon,
      path: item.smbPath,
      isDirectory: item.isDirectory,
    });
    return;
  }

  if (connection.protocol === 'FTP') {
    if (!item.ftpPath) throw new Error('Chemin FTP introuvable.');
    const isAnon = isAnonymousConnection(connection);
    if (isElectronDesktop()) {
      await desktopFtpCall({
        action: 'delete',
        host: connection.host,
        port: connection.port || 21,
        username: isAnon ? 'anonymous' : connection.username,
        password: isAnon ? '' : connection.password || '',
        anonymous: isAnon,
        path: item.ftpPath,
        isDirectory: item.isDirectory,
      });
      return;
    }
    if (!Capacitor.isNativePlatform()) {
      throw new Error('La suppression FTP nécessite l’application Android ou Windows Pivot.');
    }
    await PivotDeviceSync.deleteFtpPath({
      host: connection.host,
      port: connection.port || 21,
      username: isAnon ? 'anonymous' : connection.username,
      password: isAnon ? '' : connection.password || '',
      anonymous: isAnon,
      path: item.ftpPath,
      isDirectory: item.isDirectory,
    });
    return;
  }

  const authHeaders = buildBasicAuthHeaders(
    connection.username,
    connection.password,
    connection.anonymous
  );

  if (Capacitor.isNativePlatform()) {
    if (connection.protocol === 'WebDAV') {
      const res = await PivotDeviceSync.webdavRequest({
        url: item.url,
        method: 'DELETE',
        headers: authHeaders,
      });
      if (res.status < 200 || res.status >= 300) {
        throw new Error(`Suppression refusée (HTTP ${res.status}).`);
      }
      return;
    }

    const res = await CapacitorHttp.request({
      url: item.url,
      method: 'DELETE',
      headers: authHeaders,
      responseType: 'text',
    });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Suppression Wi-Fi refusée (HTTP ${res.status}).`);
    }
    return;
  }

  if (isElectronDesktop()) {
    const res = await desktopHttpProxy({
      url: item.url,
      method: 'DELETE',
      headers: authHeaders,
    });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Suppression réseau refusée (HTTP ${res.status}).`);
    }
    return;
  }

  if (connection.protocol === 'WebDAV') {
    const res = await webServerProxyRequest({
      url: item.url,
      method: 'DELETE',
      headers: authHeaders,
    });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Suppression WebDAV refusée (HTTP ${res.status}).`);
    }
    return;
  }

  const res = await fetch(item.url, {
    method: 'DELETE',
    headers: authHeaders,
  });
  if (!res.ok) {
    throw new Error(`Suppression réseau refusée (HTTP ${res.status}).`);
  }
}

export async function renameRemoteItem(
  connection: NetworkConnection,
  item: LanRemoteItem,
  newName: string
): Promise<void> {
  const cleanName = newName.trim().replace(/[/\\]/g, '_');
  if (!cleanName || cleanName === item.name) return;
  if (item.isShare) {
    throw new Error('Impossible de renommer un partage réseau racine.');
  }

  if (connection.protocol === 'SMB') {
    const fromPath = item.smbPath || '';
    const parent = fromPath.replace(/\/[^/]+$/, '');
    const toPath = `${parent}/${cleanName}`;
    const isAnon = isAnonymousConnection(connection);
    if (isElectronDesktop()) {
      await desktopSmbCall({
        action: 'rename',
        host: connection.host,
        port: connection.port || 445,
        username: isAnon ? '' : connection.username || '',
        password: isAnon ? '' : connection.password || '',
        anonymous: isAnon,
        fromPath,
        toPath,
      });
      return;
    }
    if (!Capacitor.isNativePlatform()) {
      throw new Error('Le renommage SMB nécessite l’application Android ou Windows Pivot.');
    }
    await PivotDeviceSync.renameSmbPath({
      host: connection.host,
      port: connection.port || 445,
      username: isAnon ? '' : connection.username || '',
      password: isAnon ? '' : connection.password || '',
      anonymous: isAnon,
      fromPath,
      toPath,
    });
    return;
  }

  if (connection.protocol === 'FTP') {
    const fromPath = item.ftpPath || '';
    const lastSlash = fromPath.lastIndexOf('/');
    const parent = lastSlash > 0 ? fromPath.slice(0, lastSlash) : '';
    const toPath = `${parent}/${cleanName}`;
    const isAnon = isAnonymousConnection(connection);
    if (isElectronDesktop()) {
      await desktopFtpCall({
        action: 'rename',
        host: connection.host,
        port: connection.port || 21,
        username: isAnon ? 'anonymous' : connection.username,
        password: isAnon ? '' : connection.password || '',
        anonymous: isAnon,
        fromPath,
        toPath,
      });
      return;
    }
    if (!Capacitor.isNativePlatform()) {
      throw new Error('Le renommage FTP nécessite l’application Android ou Windows Pivot.');
    }
    await PivotDeviceSync.renameFtpPath({
      host: connection.host,
      port: connection.port || 21,
      username: isAnon ? 'anonymous' : connection.username,
      password: isAnon ? '' : connection.password || '',
      anonymous: isAnon,
      fromPath,
      toPath,
    });
    return;
  }

  if (connection.protocol === 'WebDAV') {
    const authHeaders = buildBasicAuthHeaders(
      connection.username,
      connection.password,
      connection.anonymous
    );
    const urlObj = new URL(item.url);
    const trimmedPath = urlObj.pathname.replace(/\/+$/, '');
    const parentPath = trimmedPath.replace(/\/[^/]+$/, '');
    const destUrl = `${urlObj.origin}${parentPath}/${encodeURIComponent(cleanName)}${
      item.isDirectory ? '/' : ''
    }`;
    const headers = {
      ...authHeaders,
      Destination: destUrl,
      Overwrite: 'T',
    };
    if (Capacitor.isNativePlatform()) {
      const res = await PivotDeviceSync.webdavRequest({
        url: item.url,
        method: 'MOVE',
        headers,
      });
      if (res.status < 200 || res.status >= 300) {
        throw new Error(`Renommage WebDAV refusé (HTTP ${res.status}).`);
      }
      return;
    }
    if (isElectronDesktop()) {
      const res = await desktopHttpProxy({
        url: item.url,
        method: 'MOVE',
        headers,
      });
      if (res.status < 200 || res.status >= 300) {
        throw new Error(`Renommage WebDAV refusé (HTTP ${res.status}).`);
      }
      return;
    }
    const res = await webServerProxyRequest({
      url: item.url,
      method: 'MOVE',
      headers,
    });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Renommage WebDAV refusé (HTTP ${res.status}).`);
    }
    return;
  }

  throw new Error(
    `Le renommage direct n'est pas pris en charge sur ${connection.protocol}.`
  );
}

export async function moveRemoteItem(
  connection: NetworkConnection,
  item: LanRemoteItem,
  targetSubPath: string
): Promise<void> {
  if (item.isShare) {
    throw new Error('Impossible de déplacer la racine d’un partage réseau.');
  }
  const cleanTarget = targetSubPath.replace(/^\/+|\/+$/g, '');

  if (connection.protocol === 'SMB') {
    if (!cleanTarget) {
      throw new Error('Choisissez un partage ou dossier SMB de destination.');
    }
    const fromPath = item.smbPath || '';
    const toPath = `/${cleanTarget}/${item.name}`;
    const fromShare = fromPath.replace(/^\/+/, '').split('/')[0] || '';
    const toShare = cleanTarget.split('/')[0] || '';
    const isAnon = isAnonymousConnection(connection);

    if (fromShare.toLowerCase() === toShare.toLowerCase()) {
      if (isElectronDesktop()) {
        await desktopSmbCall({
          action: 'rename',
          host: connection.host,
          port: connection.port || 445,
          username: isAnon ? '' : connection.username || '',
          password: isAnon ? '' : connection.password || '',
          anonymous: isAnon,
          fromPath,
          toPath,
        });
        return;
      }
      if (!Capacitor.isNativePlatform()) {
        throw new Error('Le déplacement SMB nécessite l’application Android ou Windows Pivot.');
      }
      await PivotDeviceSync.renameSmbPath({
        host: connection.host,
        port: connection.port || 445,
        username: isAnon ? '' : connection.username || '',
        password: isAnon ? '' : connection.password || '',
        anonymous: isAnon,
        fromPath,
        toPath,
      });
      return;
    }

    if (item.isDirectory) {
      throw new Error('Le déplacement d’un dossier doit rester dans le même partage SMB.');
    }
    const { bytes, mimeType } = await downloadSmbShareBytes(connection, fromPath);
    await uploadWifiLanFile(connection, cleanTarget, item.name, bytes, mimeType);
    await deleteRemoteItem(connection, item);
    return;
  }

  if (connection.protocol === 'FTP') {
    const fromPath = item.ftpPath || '';
    const toPath = `${cleanTarget ? `/${cleanTarget}` : ''}/${item.name}`;
    const isAnon = isAnonymousConnection(connection);
    if (isElectronDesktop()) {
      await desktopFtpCall({
        action: 'rename',
        host: connection.host,
        port: connection.port || 21,
        username: isAnon ? 'anonymous' : connection.username,
        password: isAnon ? '' : connection.password || '',
        anonymous: isAnon,
        fromPath,
        toPath,
      });
      return;
    }
    if (!Capacitor.isNativePlatform()) {
      throw new Error('Le déplacement FTP nécessite l’application Android ou Windows Pivot.');
    }
    await PivotDeviceSync.renameFtpPath({
      host: connection.host,
      port: connection.port || 21,
      username: isAnon ? 'anonymous' : connection.username,
      password: isAnon ? '' : connection.password || '',
      anonymous: isAnon,
      fromPath,
      toPath,
    });
    return;
  }

  if (connection.protocol === 'WebDAV') {
    const baseUrl = normalizeLanUrl(connection.host, connection.port);
    const destUrl = `${baseUrl}/${cleanTarget ? `${cleanTarget}/` : ''}${encodeURIComponent(
      item.name
    )}${item.isDirectory ? '/' : ''}`;
    const authHeaders = buildBasicAuthHeaders(
      connection.username,
      connection.password,
      connection.anonymous
    );
    const headers = {
      ...authHeaders,
      Destination: destUrl,
      Overwrite: 'T',
    };
    if (Capacitor.isNativePlatform()) {
      const res = await PivotDeviceSync.webdavRequest({
        url: item.url,
        method: 'MOVE',
        headers,
      });
      if (res.status < 200 || res.status >= 300) {
        throw new Error(`Déplacement WebDAV refusé (HTTP ${res.status}).`);
      }
      return;
    }
    if (isElectronDesktop()) {
      const res = await desktopHttpProxy({
        url: item.url,
        method: 'MOVE',
        headers,
      });
      if (res.status < 200 || res.status >= 300) {
        throw new Error(`Déplacement WebDAV refusé (HTTP ${res.status}).`);
      }
      return;
    }
    const res = await webServerProxyRequest({
      url: item.url,
      method: 'MOVE',
      headers,
    });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Déplacement WebDAV refusé (HTTP ${res.status}).`);
    }
    return;
  }

  throw new Error(
    `Le déplacement entre dossiers du serveur n'est pas pris en charge sur ${connection.protocol}.`
  );
}

export function getRemoteDirectStreamUrl(
  connection: NetworkConnection,
  item: LanRemoteItem
): string | null {
  if (item.isDirectory) return null;
  if (connection.protocol === 'Wi-Fi (LAN)') {
    return item.url;
  }
  if (connection.protocol === 'SMB' && item.smbPath && isElectronDesktop()) {
    const qs = new URLSearchParams({
      host: connection.host,
      path: item.smbPath,
    });
    return `/__pivot_desktop/smb/read?${qs.toString()}`;
  }
  return null;
}

export function buildServerTransferEndpoint(
  connection: NetworkConnection,
  options: {
    item?: LanRemoteItem;
    subPath?: string;
    fileName?: string;
    mode: 'read' | 'write';
  }
): RemoteTransferEndpoint {
  const isAnon = isAnonymousConnection(connection);
  if (connection.protocol === 'SMB') {
    const cleanSub = (options.subPath || '').replace(/^\/+|\/+$/g, '');
    const targetPath =
      options.mode === 'read' && options.item?.smbPath
        ? options.item.smbPath
        : `/${cleanSub}/${options.fileName || options.item?.name || 'fichier'}`;
    return {
      protocol: 'smb',
      host: connection.host,
      port: connection.port || 445,
      username: isAnon ? '' : connection.username || '',
      password: isAnon ? '' : connection.password || '',
      anonymous: isAnon,
      path: targetPath,
    };
  }

  if (connection.protocol === 'FTP') {
    const cleanSub = (options.subPath || '').replace(/^\/+|\/+$/g, '');
    const prefix = cleanSub ? `/${cleanSub}` : '';
    const targetPath =
      options.mode === 'read' && options.item?.ftpPath
        ? options.item.ftpPath
        : `${prefix}/${options.fileName || options.item?.name || 'fichier'}`;
    return {
      protocol: 'ftp',
      host: connection.host,
      port: connection.port || 21,
      username: isAnon ? 'anonymous' : connection.username || 'anonymous',
      password: isAnon ? '' : connection.password || '',
      anonymous: isAnon,
      path: targetPath,
    };
  }

  const baseUrl = normalizeLanUrl(connection.host, connection.port);
  const authHeaders = buildBasicAuthHeaders(
    connection.username,
    connection.password,
    connection.anonymous
  );
  const isWebDav = connection.protocol === 'WebDAV';
  const cleanSub = (options.subPath || '').replace(/^\/+|\/+$/g, '');
  const fName = options.fileName || options.item?.name || 'fichier';

  if (options.mode === 'read') {
    return {
      protocol: isWebDav ? 'webdav' : 'wifi-lan',
      url: options.item?.url || `${baseUrl}/${cleanSub ? `${cleanSub}/` : ''}${encodeURIComponent(fName)}`,
      method: 'GET',
      headers: authHeaders,
    };
  }

  const wifiRelDir = cleanSub.replace(/^folder\//i, '').replace(/^\/+|\/+$/g, '');
  const writeUrl = isWebDav
    ? `${baseUrl}/${cleanSub ? `${cleanSub}/` : ''}${encodeURIComponent(fName)}`
    : `${baseUrl}/upload?name=${encodeURIComponent(fName)}${
        wifiRelDir ? `&relDir=${encodeURIComponent(wifiRelDir)}` : ''
      }`;

  return {
    protocol: isWebDav ? 'webdav' : 'wifi-lan',
    url: writeUrl,
    method: isWebDav ? 'PUT' : 'POST',
    headers: {
      ...authHeaders,
      ...(isWebDav
        ? {}
        : {
            'X-File-Name': encodeURIComponent(fName),
            ...(wifiRelDir ? { 'X-Relative-Dir': encodeURIComponent(wifiRelDir) } : {}),
          }),
    },
  };
}

export async function transferDeviceEntryToServer(params: {
  entry: FileEntry;
  connection: NetworkConnection;
  subPath: string;
}): Promise<void> {
  const { entry, connection, subPath } = params;
  if (
    Capacitor.isNativePlatform() &&
    (entry.devicePath || entry.deviceUri) &&
    entry.kind !== 'folder'
  ) {
    const dest = buildServerTransferEndpoint(connection, {
      subPath,
      fileName: entry.name,
      mode: 'write',
    });
    await PivotDeviceSync.transferDeviceToRemote({
      sourcePath: entry.devicePath,
      sourceUri: entry.deviceUri,
      dest,
    });
    return;
  }

  if (
    isElectronDesktop() &&
    !Capacitor.isNativePlatform() &&
    entry.devicePath &&
    entry.kind !== 'folder'
  ) {
    if (connection.protocol === 'SMB' && !subPath.replace(/^\/+|\/+$/g, '')) {
      throw new Error('Ouvrez d’abord un dossier ou partage SMB avant d’envoyer un fichier.');
    }
    const dest = buildServerTransferEndpoint(connection, {
      subPath,
      fileName: entry.name,
      mode: 'write',
    });
    const resp = await fetch('/__pivot_desktop/remote-transfer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        source: { protocol: 'desktop-fs', path: entry.devicePath },
        dest,
      }),
    });
    const json = (await resp.json()) as { transferred?: boolean; error?: string };
    if (!resp.ok || json.error) {
      throw new Error(json.error || `Échec du transfert de ${entry.name}`);
    }
    return;
  }

  const bytes = await getFileBlob(entry.id);
  if (!bytes) {
    throw new Error(`Contenu introuvable pour ${entry.name}`);
  }
  await uploadWifiLanFile(
    connection,
    subPath,
    entry.name,
    bytes,
    entry.mimeType || 'application/octet-stream'
  );
}

export async function downloadRemoteToMobileFolder(params: {
  connection: NetworkConnection;
  item: LanRemoteItem;
  targetDirPath: string;
}): Promise<{ path: string; uri: string; bytes: number }> {
  const source = buildServerTransferEndpoint(params.connection, {
    item: params.item,
    mode: 'read',
  });
  return PivotDeviceSync.transferRemoteToDevice({
    source,
    targetDirPath: params.targetDirPath,
    fileName: params.item.name,
  });
}

export type ServerTransferSource =
  | {
      kind: 'lan';
      connection: NetworkConnection;
      items: LanRemoteItem[];
    }
  | {
      kind: 'cloud';
      account: CloudAccount;
      items: CloudRemoteItem[];
      onAccountRefreshed?: (updated: CloudAccount) => void;
    };

export type ServerTransferDestination =
  | {
      kind: 'lan';
      connection: NetworkConnection;
      subPath: string;
    }
  | {
      kind: 'cloud';
      account: CloudAccount;
      folderPathOrId: string;
      onAccountRefreshed?: (updated: CloudAccount) => void;
    };

async function listLanChildrenForItem(
  connection: NetworkConnection,
  dirItem: LanRemoteItem
): Promise<LanRemoteItem[]> {
  if (connection.protocol === 'SMB') {
    const cleanSub = (dirItem.smbPath || '').replace(/^\/+|\/+$/g, '');
    const res = await browseSmbShare(connection, cleanSub);
    return res.items;
  }
  if (connection.protocol === 'FTP') {
    const cleanSub = (dirItem.ftpPath || '').replace(/^\/+|\/+$/g, '');
    return browseFtpShare(connection, cleanSub);
  }
  const baseUrl = normalizeLanUrl(connection.host, connection.port);
  let rel = '';
  try {
    const baseParsed = new URL(baseUrl);
    const itemParsed = new URL(dirItem.url, baseUrl);
    const basePath = baseParsed.pathname.replace(/\/+$/, '');
    let itemPath = itemParsed.pathname.replace(/\/+$/, '');
    if (basePath && itemPath.toLowerCase().startsWith(basePath.toLowerCase())) {
      itemPath = itemPath.slice(basePath.length);
    }
    rel = decodeURIComponent(itemPath).replace(/^\/+|\/+$/g, '');
  } catch {
    if (dirItem.url.startsWith(baseUrl)) {
      rel = decodeURIComponent(dirItem.url.slice(baseUrl.length)).replace(/^\/+|\/+$/g, '');
    }
  }
  return browseWifiLanShare(
    connection.host,
    connection.port,
    rel,
    connection.username,
    connection.password,
    connection.anonymous,
    connection.protocol
  );
}

export async function ensureLanFolderPath(
  connection: NetworkConnection,
  parentSubPath: string,
  folderName: string
): Promise<string> {
  const cleanParent = parentSubPath.replace(/^\/+|\/+$/g, '');
  const normalizedParent =
    connection.protocol === 'Wi-Fi (LAN)'
      ? cleanParent.replace(/^folder\//i, '').replace(/^\/+|\/+$/g, '')
      : cleanParent;
  const nextPath = normalizedParent ? `${normalizedParent}/${folderName}` : folderName;
  if (
    connection.protocol === 'SMB' ||
    connection.protocol === 'FTP' ||
    connection.protocol === 'WebDAV' ||
    connection.protocol === 'Wi-Fi (LAN)'
  ) {
    await createRemoteFolder(connection, normalizedParent, folderName).catch(() => {});
    return nextPath;
  }
  return cleanParent;
}

async function ensureCloudFolderPathOrId(
  account: CloudAccount,
  parentFolderPathOrId: string,
  folderName: string,
  onAccountRefreshed?: (updated: CloudAccount) => void
): Promise<string> {
  await createCloudFolder(account, parentFolderPathOrId, folderName, onAccountRefreshed).catch(
    () => {}
  );
  if (account.provider === 'google-drive' || account.provider === 'onedrive') {
    const children = await listCloudFolder(
      account,
      parentFolderPathOrId,
      onAccountRefreshed
    );
    const match = children.find(
      (c) => c.isDirectory && c.name.toLowerCase() === folderName.toLowerCase()
    );
    if (match) return match.path;
  }
  const cleanParent = parentFolderPathOrId.replace(/^\/+|\/+$/g, '');
  return cleanParent ? `${cleanParent}/${folderName}` : folderName;
}

export async function transferBetweenServers(params: {
  source: ServerTransferSource;
  destination: ServerTransferDestination;
  deleteSource?: boolean;
  onProgress?: (info: {
    transferredFiles: number;
    totalFiles?: number;
    transferredBytes?: number;
    totalBytes?: number;
    currentName: string;
  }) => void;
}): Promise<{ transferredFiles: number; totalBytes: number }> {
  const { source, destination, deleteSource = false, onProgress } = params;
  let transferredFiles = 0;
  let totalBytes = 0;
  let knownTotalFiles = Math.max(1, source.items.length);
  let knownTotalBytes = 0;

  const countRemoteTree = async (item: LanRemoteItem | CloudRemoteItem): Promise<{ files: number; bytes: number }> => {
    if (!item.isDirectory) {
      return { files: 1, bytes: item.size || 0 };
    }
    const children =
      source.kind === 'lan'
        ? await listLanChildrenForItem(source.connection, item as LanRemoteItem).catch(() => [])
        : await listCloudFolder(
            source.account,
            (item as CloudRemoteItem).path,
            source.onAccountRefreshed
          ).catch(() => []);
    let filesCount = 1;
    let bytesSum = 0;
    for (const child of children) {
      const sub = await countRemoteTree(child);
      filesCount += sub.files;
      bytesSum += sub.bytes;
    }
    return { files: filesCount, bytes: bytesSum };
  };

  try {
    let fSum = 0;
    let bSum = 0;
    for (const rootItem of source.items) {
      const c = await countRemoteTree(rootItem);
      fSum += c.files;
      bSum += c.bytes;
    }
    knownTotalFiles = Math.max(1, fSum);
    knownTotalBytes = bSum;
  } catch {
    // Keep baseline count
  }

  const transferSingleFile = async (
    srcItem: LanRemoteItem | CloudRemoteItem,
    destTarget: string
  ) => {
    onProgress?.({
      transferredFiles,
      totalFiles: knownTotalFiles,
      transferredBytes: totalBytes,
      totalBytes: knownTotalBytes,
      currentName: srcItem.name,
    });

    if (source.kind === 'lan' && destination.kind === 'lan') {
      const srcEndpoint = buildServerTransferEndpoint(source.connection, {
        item: srcItem as LanRemoteItem,
        mode: 'read',
      });
      const dstEndpoint = buildServerTransferEndpoint(destination.connection, {
        subPath: destTarget,
        fileName: srcItem.name,
        mode: 'write',
      });

      if (Capacitor.isNativePlatform()) {
        const res = await PivotDeviceSync.transferRemoteToRemote({
          source: srcEndpoint,
          dest: dstEndpoint,
        });
        transferredFiles += 1;
        totalBytes += res.bytes || srcItem.size || 0;
        onProgress?.({
          transferredFiles,
          totalFiles: knownTotalFiles,
          transferredBytes: totalBytes,
          totalBytes: knownTotalBytes,
          currentName: srcItem.name,
        });
        return;
      }

      if (isElectronDesktop()) {
        const resp = await fetch('/__pivot_desktop/remote-transfer', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ source: srcEndpoint, dest: dstEndpoint }),
        });
        const json = (await resp.json()) as {
          transferred?: boolean;
          bytes?: number;
          error?: string;
        };
        if (!resp.ok || json.error) {
          throw new Error(json.error || 'Échec du transfert serveur à serveur.');
        }
        transferredFiles += 1;
        totalBytes += json.bytes || srcItem.size || 0;
        onProgress?.({
          transferredFiles,
          totalFiles: knownTotalFiles,
          transferredBytes: totalBytes,
          totalBytes: knownTotalBytes,
          currentName: srcItem.name,
        });
        return;
      }

      const { bytes, mimeType } = await downloadRemoteItemBytes(
        source.connection,
        srcItem as LanRemoteItem
      );
      await uploadWifiLanFile(
        destination.connection,
        destTarget,
        srcItem.name,
        bytes,
        mimeType
      );
      transferredFiles += 1;
      totalBytes += bytes.byteLength;
      onProgress?.({
        transferredFiles,
        totalFiles: knownTotalFiles,
        transferredBytes: totalBytes,
        totalBytes: knownTotalBytes,
        currentName: srcItem.name,
      });
      return;
    }

    if (source.kind === 'lan' && destination.kind === 'cloud') {
      const { bytes, mimeType } = await downloadRemoteItemBytes(
        source.connection,
        srcItem as LanRemoteItem
      );
      await uploadCloudFile(
        destination.account,
        destTarget,
        srcItem.name,
        bytes,
        mimeType,
        destination.onAccountRefreshed
      );
      transferredFiles += 1;
      totalBytes += bytes.byteLength;
      onProgress?.({
        transferredFiles,
        totalFiles: knownTotalFiles,
        transferredBytes: totalBytes,
        totalBytes: knownTotalBytes,
        currentName: srcItem.name,
      });
      return;
    }

    if (source.kind === 'cloud' && destination.kind === 'lan') {
      const { bytes, mimeType, fileName } = await downloadCloudFileBytes(
        source.account,
        srcItem as CloudRemoteItem,
        source.onAccountRefreshed
      );
      await uploadWifiLanFile(
        destination.connection,
        destTarget,
        fileName,
        bytes,
        mimeType
      );
      transferredFiles += 1;
      totalBytes += bytes.byteLength;
      onProgress?.({
        transferredFiles,
        totalFiles: knownTotalFiles,
        transferredBytes: totalBytes,
        totalBytes: knownTotalBytes,
        currentName: fileName,
      });
      return;
    }

    if (source.kind === 'cloud' && destination.kind === 'cloud') {
      const { bytes, mimeType, fileName } = await downloadCloudFileBytes(
        source.account,
        srcItem as CloudRemoteItem,
        source.onAccountRefreshed
      );
      await uploadCloudFile(
        destination.account,
        destTarget,
        fileName,
        bytes,
        mimeType,
        destination.onAccountRefreshed
      );
      transferredFiles += 1;
      totalBytes += bytes.byteLength;
      onProgress?.({
        transferredFiles,
        totalFiles: knownTotalFiles,
        transferredBytes: totalBytes,
        totalBytes: knownTotalBytes,
        currentName: fileName,
      });
    }
  };

  const transferNodeRecursive = async (
    item: LanRemoteItem | CloudRemoteItem,
    destTarget: string
  ) => {
    if (item.isDirectory) {
      const nextDest =
        destination.kind === 'lan'
          ? await ensureLanFolderPath(destination.connection, destTarget, item.name)
          : await ensureCloudFolderPathOrId(
              destination.account,
              destTarget,
              item.name,
              destination.onAccountRefreshed
            );

      const children =
        source.kind === 'lan'
          ? await listLanChildrenForItem(source.connection, item as LanRemoteItem)
          : await listCloudFolder(
              source.account,
              (item as CloudRemoteItem).path,
              source.onAccountRefreshed
            );

      for (const child of children) {
        await transferNodeRecursive(child, nextDest);
      }
      transferredFiles += 1;
      onProgress?.({
        transferredFiles,
        totalFiles: knownTotalFiles,
        transferredBytes: totalBytes,
        totalBytes: knownTotalBytes,
        currentName: item.name,
      });
      return;
    }

    await transferSingleFile(item, destTarget);
  };

  const initialDest =
    destination.kind === 'lan' ? destination.subPath : destination.folderPathOrId;

  for (const rootItem of source.items) {
    await transferNodeRecursive(rootItem, initialDest);
    if (deleteSource) {
      if (source.kind === 'lan') {
        await deleteRemoteItem(source.connection, rootItem as LanRemoteItem);
      } else {
        await deleteCloudRemoteItem(
          source.account,
          rootItem as CloudRemoteItem,
          source.onAccountRefreshed
        );
      }
    }
  }

  return { transferredFiles, totalBytes };
}

async function fetchDesktopChildren(dirPath: string): Promise<DesktopFsItem[]> {
  const qs = new URLSearchParams({ path: dirPath });
  const res = await fetch(`/__pivot_desktop/fs/list?${qs.toString()}`, {
    cache: 'no-store',
  });
  const json = (await res.json()) as { items?: DesktopFsItem[]; error?: string };
  if (!res.ok || json.error) {
    throw new Error(json.error || 'Dossier PC inaccessible.');
  }
  return Array.isArray(json.items) ? json.items : [];
}

async function deleteDesktopFsPath(targetPath: string, isDirectory: boolean): Promise<void> {
  const res = await fetch('/__pivot_desktop/fs/delete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: targetPath, isDirectory }),
  });
  if (!res.ok) {
    const json = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(json.error || 'Impossible de supprimer l’élément source sur le PC.');
  }
}

export async function transferDesktopItemsToServer(params: {
  items: DesktopFsItem[];
  connection: NetworkConnection;
  subPath: string;
  moveMode?: boolean;
  onProgress?: (info: {
    transferredFiles: number;
    totalFiles?: number;
    transferredBytes?: number;
    totalBytes?: number;
    currentName: string;
  }) => void;
}): Promise<{ transferredFiles: number }> {
  const { items, connection, subPath, moveMode = false, onProgress } = params;
  if (connection.protocol === 'SMB' && !subPath.replace(/^\/+|\/+$/g, '')) {
    throw new Error('Ouvrez d’abord un partage SMB avant de transférer depuis le PC.');
  }

  let transferredFiles = 0;
  let transferredBytes = 0;
  let knownTotalFiles = Math.max(1, items.length);
  let knownTotalBytes = 0;

  const countDesktopTree = async (item: DesktopFsItem): Promise<{ files: number; bytes: number }> => {
    if (!item.isDirectory) return { files: 1, bytes: item.size || 0 };
    const children = await fetchDesktopChildren(item.path).catch(() => []);
    let f = 1;
    let b = 0;
    for (const ch of children) {
      const sub = await countDesktopTree(ch);
      f += sub.files;
      b += sub.bytes;
    }
    return { files: f, bytes: b };
  };

  try {
    let fSum = 0;
    let bSum = 0;
    for (const item of items) {
      const c = await countDesktopTree(item);
      fSum += c.files;
      bSum += c.bytes;
    }
    knownTotalFiles = Math.max(1, fSum);
    knownTotalBytes = bSum;
  } catch {
    // Keep baseline count
  }

  const sendNode = async (item: DesktopFsItem, targetSub: string) => {
    if (item.isDirectory) {
      const nextSub = await ensureLanFolderPath(connection, targetSub, item.name);
      const children = await fetchDesktopChildren(item.path);
      for (const child of children) {
        await sendNode(child, nextSub);
      }
      if (moveMode) {
        await deleteDesktopFsPath(item.path, true);
      }
      transferredFiles += 1;
      onProgress?.({
        transferredFiles,
        totalFiles: knownTotalFiles,
        transferredBytes,
        totalBytes: knownTotalBytes,
        currentName: item.name,
      });
      return;
    }

    onProgress?.({
      transferredFiles,
      totalFiles: knownTotalFiles,
      transferredBytes,
      totalBytes: knownTotalBytes,
      currentName: item.name,
    });
    const dest = buildServerTransferEndpoint(connection, {
      subPath: targetSub,
      fileName: item.name,
      mode: 'write',
    });
    const resp = await fetch('/__pivot_desktop/remote-transfer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        source: { protocol: 'desktop-fs', path: item.path },
        dest,
      }),
    });
    const json = (await resp.json()) as { transferred?: boolean; bytes?: number; error?: string };
    if (!resp.ok || json.error) {
      throw new Error(json.error || `Échec du transfert de ${item.name}`);
    }
    if (moveMode) {
      await deleteDesktopFsPath(item.path, false);
    }
    transferredFiles += 1;
    transferredBytes += json.bytes || item.size || 0;
    onProgress?.({
      transferredFiles,
      totalFiles: knownTotalFiles,
      transferredBytes,
      totalBytes: knownTotalBytes,
      currentName: item.name,
    });
  };

  for (const item of items) {
    await sendNode(item, subPath);
  }

  return { transferredFiles };
}

export async function transferDesktopItemsToCloud(params: {
  items: DesktopFsItem[];
  account: CloudAccount;
  folderPathOrId: string;
  moveMode?: boolean;
  onAccountRefreshed?: (updated: CloudAccount) => void;
  onProgress?: (info: {
    transferredFiles: number;
    totalFiles?: number;
    transferredBytes?: number;
    totalBytes?: number;
    currentName: string;
  }) => void;
}): Promise<{ transferredFiles: number }> {
  const {
    items,
    account,
    folderPathOrId,
    moveMode = false,
    onAccountRefreshed,
    onProgress,
  } = params;

  let transferredFiles = 0;
  let transferredBytes = 0;
  let knownTotalFiles = Math.max(1, items.length);
  let knownTotalBytes = 0;

  const countDesktopTree = async (item: DesktopFsItem): Promise<{ files: number; bytes: number }> => {
    if (!item.isDirectory) return { files: 1, bytes: item.size || 0 };
    const children = await fetchDesktopChildren(item.path).catch(() => []);
    let f = 1;
    let b = 0;
    for (const ch of children) {
      const sub = await countDesktopTree(ch);
      f += sub.files;
      b += sub.bytes;
    }
    return { files: f, bytes: b };
  };

  try {
    let fSum = 0;
    let bSum = 0;
    for (const item of items) {
      const c = await countDesktopTree(item);
      fSum += c.files;
      bSum += c.bytes;
    }
    knownTotalFiles = Math.max(1, fSum);
    knownTotalBytes = bSum;
  } catch {
    // Keep baseline count
  }

  const sendNode = async (item: DesktopFsItem, targetFolderIdOrPath: string) => {
    if (item.isDirectory) {
      const nextFolder = await ensureCloudFolderPathOrId(
        account,
        targetFolderIdOrPath,
        item.name,
        onAccountRefreshed
      );
      const children = await fetchDesktopChildren(item.path);
      for (const child of children) {
        await sendNode(child, nextFolder);
      }
      if (moveMode) {
        await deleteDesktopFsPath(item.path, true);
      }
      transferredFiles += 1;
      onProgress?.({
        transferredFiles,
        totalFiles: knownTotalFiles,
        transferredBytes,
        totalBytes: knownTotalBytes,
        currentName: item.name,
      });
      return;
    }

    onProgress?.({
      transferredFiles,
      totalFiles: knownTotalFiles,
      transferredBytes,
      totalBytes: knownTotalBytes,
      currentName: item.name,
    });
    const qs = new URLSearchParams({ path: item.path });
    const readRes = await fetch(`/__pivot_desktop/fs/read?${qs.toString()}`, {
      cache: 'no-store',
    });
    if (!readRes.ok) {
      throw new Error(`Impossible de lire ${item.name} sur le PC.`);
    }
    const bytes = new Uint8Array(await readRes.arrayBuffer());
    await uploadCloudFile(
      account,
      targetFolderIdOrPath,
      item.name,
      bytes,
      item.mimeType || 'application/octet-stream',
      onAccountRefreshed
    );
    if (moveMode) {
      await deleteDesktopFsPath(item.path, false);
    }
    transferredFiles += 1;
    transferredBytes += bytes.byteLength;
    onProgress?.({
      transferredFiles,
      totalFiles: knownTotalFiles,
      transferredBytes,
      totalBytes: knownTotalBytes,
      currentName: item.name,
    });
  };

  for (const item of items) {
    await sendNode(item, folderPathOrId);
  }

  return { transferredFiles };
}
