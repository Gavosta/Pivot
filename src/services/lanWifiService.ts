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

export async function browseWifiLanShare(
  host: string,
  port: number,
  subPath = ''
): Promise<LanRemoteItem[]> {
  const baseUrl = normalizeLanUrl(host, port);
  const targetUrl = subPath
    ? `${baseUrl}/${subPath.replace(/^\/+/, '')}`
    : `${baseUrl}/`;

  // Try WebDAV PROPFIND first, then fallback to standard HTTP directory index
  try {
    const propRes = await fetch(targetUrl, {
      method: 'PROPFIND',
      headers: { Depth: '1' },
    });
    if (propRes.ok || propRes.status === 207) {
      const xmlText = await propRes.text();
      const parser = new DOMParser();
      const xml = parser.parseFromString(xmlText, 'application/xml');
      const responses = Array.from(xml.getElementsByTagNameNS('*', 'response'));
      if (responses.length > 0) {
        const items: LanRemoteItem[] = [];
        for (const resp of responses) {
          const href =
            resp.getElementsByTagNameNS('*', 'href')[0]?.textContent?.trim() || '';
          if (!href) continue;
          const resolved = new URL(href, targetUrl);
          if (resolved.pathname === new URL(targetUrl).pathname) continue;

          const isDir =
            resp.getElementsByTagNameNS('*', 'collection').length > 0 ||
            href.endsWith('/');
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
  if (contentType.includes('application/json')) {
    const json = (await res.json()) as Array<{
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

  const html = await res.text();
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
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

export async function fetchWifiLanFileBytes(url: string): Promise<{
  bytes: Uint8Array;
  mimeType: string;
}> {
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
