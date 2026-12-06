import { Capacitor, CapacitorHttp } from '@capacitor/core';
import type { NetworkConnection } from '../types/files';

export interface LanRemoteItem {
  name: string;
  url: string;
  isDirectory: boolean;
  size?: number;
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
  protocol: 'Wi-Fi (LAN)' | 'WebDAV';
  latencyMs: number;
  corsReadable: boolean;
}

export interface LanScanProgress {
  scanned: number;
  total: number;
  localIp: string | null;
  subnet: string | null;
  mixedContentRestricted: boolean;
}

export function isLanHttpMixedContentRestricted(): boolean {
  if (typeof window === 'undefined') return false;
  return window.location.protocol === 'https:' && !Capacitor.isNativePlatform();
}

export function getWifiStatus(): WifiStatusInfo {
  const nav = navigator as Navigator & {
    connection?: { type?: string; effectiveType?: string };
  };
  const online = navigator.onLine;
  const rawType = nav.connection?.type;
  const effectiveType = nav.connection?.effectiveType;

  let connectionType = online ? 'Réseau actif' : 'Hors ligne';
  if (rawType === 'wifi') connectionType = 'Wi-Fi connecté';
  else if (rawType === 'ethernet') connectionType = 'Réseau local (Ethernet)';
  else if (rawType === 'cellular') connectionType = 'Données mobiles';

  return {
    online,
    connectionType,
    effectiveType,
  };
}

export function normalizeLanUrl(host: string, port: number): string {
  const trimmed = host.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed.replace(/\/+$/, '');
  }
  const cleanHost = trimmed.replace(/^\/+|\/+$/g, '');
  const protocol = port === 443 ? 'https' : 'http';
  const portSuffix =
    (protocol === 'http' && port === 80) || (protocol === 'https' && port === 443)
      ? ''
      : `:${port}`;
  return `${protocol}://${cleanHost}${portSuffix}`;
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

export async function probeLanEndpoint(
  host: string,
  port: number,
  timeoutMs = 650,
  outerSignal?: AbortSignal
): Promise<DiscoveredLanHost | null> {
  if (outerSignal?.aborted) return null;
  if (isOwnAppOrigin(host, port)) return null;

  const normalizedHost = host.trim().toLowerCase();
  const isLoopback = normalizedHost === 'localhost' || normalizedHost === '127.0.0.1';
  if (Capacitor.isNativePlatform() && isLoopback) {
    return null;
  }

  const baseUrl = normalizeLanUrl(host, port);
  const targetUrl = `${baseUrl}/`;
  const start = performance.now();

  if (Capacitor.isNativePlatform()) {
    try {
      const res = await CapacitorHttp.request({
        url: targetUrl,
        method: 'GET',
        connectTimeout: timeoutMs,
        readTimeout: timeoutMs,
        responseType: 'text',
      });
      if (outerSignal?.aborted) return null;
      if (res.status >= 200 && res.status < 500) {
        const latencyMs = Math.max(1, Math.round(performance.now() - start));
        const headers = res.headers || {};
        const davHeader = headers.dav || headers.DAV;
        const serverHeader = (headers.server || headers.Server)?.trim();
        const protocol: DiscoveredLanHost['protocol'] =
          davHeader || res.status === 207 ? 'WebDAV' : 'Wi-Fi (LAN)';
        return {
          id: `${host}:${port}`,
          host,
          port,
          name: serverHeader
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
      signal: controller.signal,
    });
    const latencyMs = Math.max(1, Math.round(performance.now() - start));
    const davHeader = res.headers.get('dav');
    const serverHeader = res.headers.get('server')?.trim();
    const protocol: DiscoveredLanHost['protocol'] =
      davHeader || res.status === 207 ? 'WebDAV' : 'Wi-Fi (LAN)';

    return {
      id: `${host}:${port}`,
      host,
      port,
      name: serverHeader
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

    // If CORS blocked reading the response before timeout, check via no-cors probe
    // to confirm whether a local HTTP server is actively listening on this IP/port.
    if (err instanceof TypeError) {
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
          name: `Appareil Wi-Fi · ${host}`,
          protocol: port === 5005 || port === 443 ? 'WebDAV' : 'Wi-Fi (LAN)',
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
}> {
  const { savedConnections = [], signal, onProgress, onFound } = options;
  const mixedContentRestricted = isLanHttpMixedContentRestricted();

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

  // 1. Saved Wi-Fi / WebDAV connections first
  for (const conn of savedConnections) {
    if (conn.protocol === 'Wi-Fi (LAN)' || conn.protocol === 'WebDAV') {
      addTarget(conn.host, conn.port, 1100);
    }
  }

  // 2. Localhost (browser only, excluding port 80) & common mDNS hostnames
  if (!Capacitor.isNativePlatform()) {
    const localPorts = [8080, 8000, 5000, 8888, 5005, 8081, 3001];
    for (const port of localPorts) {
      addTarget('127.0.0.1', port, 420);
      addTarget('localhost', port, 420);
    }
  }

  const mdnsHosts = [
    'nas.local',
    'synology.local',
    'diskstation.local',
    'freebox.local',
    'raspberrypi.local',
  ];
  for (const mdns of mdnsHosts) {
    addTarget(mdns, 8080, 650);
    addTarget(mdns, 5005, 650);
    addTarget(mdns, 80, 650);
  }

  // 3. Subnet sweep (skip full HTTP LAN IP sweep only if browser enforces HTTPS mixed-content blocking,
  //    or still run on localhost/HTTPS; on Android Capacitor or HTTP, sweep the full local subnet)
  if (!mixedContentRestricted) {
    const lanPorts = [8080, 8000, 5000, 8888, 80];
    if (subnet) {
      // Prioritize gateway & lower/common DHCP range first, then the rest of /24
      const ownOctet = localIp ? Number.parseInt(localIp.split('.')[3], 10) : -1;
      for (let octet = 1; octet <= 254; octet += 1) {
        if (octet === ownOctet) continue;
        const ip = `${subnet}.${octet}`;
        for (const port of [8080, 8000, 5000]) {
          addTarget(ip, port, 420);
        }
      }
      // Extra ports on gateway & first 20 hosts
      for (let octet = 1; octet <= 20; octet += 1) {
        if (octet === ownOctet) continue;
        for (const port of [8888, 80, 5005]) {
          addTarget(`${subnet}.${octet}`, port, 450);
        }
      }
    } else {
      const commonSubnets = ['192.168.1', '192.168.0', '10.0.0'];
      for (const s of commonSubnets) {
        for (let octet = 1; octet <= 35; octet += 1) {
          for (const port of lanPorts.slice(0, 3)) {
            addTarget(`${s}.${octet}`, port, 380);
          }
        }
        for (let octet = 100; octet <= 115; octet += 1) {
          addTarget(`${s}.${octet}`, 8080, 380);
          addTarget(`${s}.${octet}`, 8000, 380);
        }
      }
    }
  } else {
    // In HTTPS browser tabs, probe HTTPS LAN endpoints on gateway/mDNS too
    const httpsSubnets = subnet ? [subnet] : ['192.168.1', '192.168.0'];
    for (const s of httpsSubnets) {
      for (const octet of [1, 2, 10, 20, 25, 50, 100]) {
        addTarget(`${s}.${octet}`, 443, 550);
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
  if (contentType.includes('application/json')) {
    const json = JSON.parse(bodyText) as Array<{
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

export async function browseWifiLanShare(
  host: string,
  port: number,
  subPath = ''
): Promise<LanRemoteItem[]> {
  const baseUrl = normalizeLanUrl(host, port);
  const targetUrl = subPath
    ? `${baseUrl}/${subPath.replace(/^\/+/, '')}`
    : `${baseUrl}/`;

  if (Capacitor.isNativePlatform()) {
    try {
      const propRes = await CapacitorHttp.request({
        url: targetUrl,
        method: 'PROPFIND',
        headers: { Depth: '1' },
        responseType: 'text',
      });
      if (propRes.status >= 200 && propRes.status < 300 && typeof propRes.data === 'string') {
        const parsed = parseWebDavXml(propRes.data, targetUrl);
        if (parsed) return parsed;
      }
    } catch {
      // Fallback to native HTTP GET
    }

    const res = await CapacitorHttp.get({
      url: targetUrl,
      responseType: 'text',
    });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(
        `Serveur Wi-Fi inaccessible (HTTP ${res.status}). Vérifiez l'adresse IP et le port.`
      );
    }
    const headers = res.headers || {};
    const ct = headers['content-type'] || headers['Content-Type'] || '';
    const text = typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
    return parseDirectoryListing(text, ct, targetUrl);
  }

  // Try WebDAV PROPFIND first, then fallback to standard HTTP directory index
  try {
    const propRes = await fetch(targetUrl, {
      method: 'PROPFIND',
      headers: { Depth: '1' },
    });
    if (propRes.ok || propRes.status === 207) {
      const xmlText = await propRes.text();
      const parsed = parseWebDavXml(xmlText, targetUrl);
      if (parsed) return parsed;
    }
  } catch {
    // Fallback to standard HTTP GET index
  }

  const res = await fetch(targetUrl);
  if (!res.ok) {
    throw new Error(
      `Serveur Wi-Fi inaccessible (HTTP ${res.status}). Vérifiez l'adresse IP et le port.`
    );
  }

  const contentType = res.headers.get('content-type') || '';
  const bodyText = await res.text();
  return parseDirectoryListing(bodyText, contentType, targetUrl);
}

export async function fetchWifiLanFileBytes(url: string): Promise<{
  bytes: Uint8Array;
  mimeType: string;
}> {
  if (Capacitor.isNativePlatform()) {
    const res = await CapacitorHttp.get({
      url,
      responseType: 'arraybuffer',
    });
    if (res.status < 200 || res.status >= 300 || !res.data) {
      throw new Error(`Impossible de télécharger le fichier (${res.status}).`);
    }
    const headers = res.headers || {};
    const mimeType =
      headers['content-type'] || headers['Content-Type'] || 'application/octet-stream';
    if (typeof res.data === 'string') {
      const bin = atob(res.data.replace(/^data:[^;]+;base64,/, ''));
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) {
        out[i] = bin.charCodeAt(i);
      }
      return { bytes: out, mimeType };
    }
    return {
      bytes: new Uint8Array(res.data as ArrayBuffer),
      mimeType,
    };
  }

  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Impossible de télécharger le fichier (${res.status}).`);
  }
  const mimeType = res.headers.get('content-type') || 'application/octet-stream';
  return {
    bytes: new Uint8Array(await res.arrayBuffer()),
    mimeType,
  };
}
