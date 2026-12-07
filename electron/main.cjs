const { app, BrowserWindow, shell } = require('electron');
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const dgram = require('node:dgram');
const dns = require('node:dns');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');

const FIXED_PORT = 47831;
const LAN_SHARE_PORT = 8765;
const DIST_DIR = path.join(__dirname, '..', 'dist');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.mp4': 'video/mp4',
  '.mp3': 'audio/mpeg',
};

let staticServer = null;
let wifiShareServer = null;
let wifiShareActivePort = LAN_SHARE_PORT;
let mainWindow = null;

// Shared file index for Windows Pivot LAN Share Server (port 8765)
const winSharedFileIndex = new Map();

function isPrivateIpv4(ip) {
  const parts = String(ip || '')
    .split('.')
    .map((n) => Number.parseInt(n, 10));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return false;
  }
  if (parts[0] === 127 || (parts[0] === 169 && parts[1] === 254)) return false;
  if (parts[0] === 10) return true;
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
  if (parts[0] === 192 && parts[1] === 168) return true;
  return false;
}

function isVirtualAdapterName(name) {
  const lower = String(name || '').toLowerCase();
  return (
    lower.includes('vethernet') ||
    lower.includes('hyper-v') ||
    lower.includes('wsl') ||
    lower.includes('vmware') ||
    lower.includes('virtualbox') ||
    lower.includes('vbox') ||
    lower.includes('docker') ||
    lower.includes('loopback') ||
    lower.includes('tailscale') ||
    lower.includes('zerotier') ||
    lower.includes('nordlynx') ||
    lower.includes('wireguard') ||
    lower.includes('openvpn') ||
    lower.includes('proton') ||
    lower.includes('surfshark') ||
    lower.includes('expressvpn') ||
    lower.includes('mullvad') ||
    lower.includes('cloudflare') ||
    lower.includes('warp') ||
    lower.includes('cisco') ||
    lower.includes('anyconnect') ||
    lower.includes('fortinet') ||
    lower.includes('checkpoint') ||
    lower.includes('kaspersky') ||
    lower.includes('softether') ||
    lower.includes('wintun') ||
    lower.includes('hamachi') ||
    lower.includes('radmin') ||
    lower.includes('npcap') ||
    lower.includes('tap-windows') ||
    lower.includes('bluetooth')
  );
}

function getPrimaryOutboundIpv4(timeoutMs = 350) {
  return new Promise((resolve) => {
    const sock = dgram.createSocket('udp4');
    let settled = false;
    const finish = (ip) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        sock.close();
      } catch {
        // Ignore
      }
      resolve(ip && isPrivateIpv4(ip) ? ip : null);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    sock.on('error', () => finish(null));
    try {
      sock.connect(53, '8.8.8.8', () => {
        try {
          const addr = sock.address();
          finish(addr && addr.address ? addr.address : null);
        } catch {
          finish(null);
        }
      });
    } catch {
      finish(null);
    }
  });
}

function getLocalNetworkInterfaces(preferredIp = null) {
  const ifaces = os.networkInterfaces();
  const candidates = [];
  for (const [ifaceName, addrs] of Object.entries(ifaces)) {
    if (!Array.isArray(addrs)) continue;
    for (const addr of addrs) {
      if (addr.family !== 'IPv4' || addr.internal) continue;
      if (!isPrivateIpv4(addr.address)) continue;
      const lower = ifaceName.toLowerCase();
      const isWifiOrEth =
        lower.includes('wi-fi') ||
        lower.includes('wifi') ||
        lower.includes('wlan') ||
        lower.includes('ethernet') ||
        lower.includes('eth') ||
        lower.includes('réseau local') ||
        lower.includes('local area');
      const virtual = isVirtualAdapterName(ifaceName);
      let score = 0;
      if (preferredIp && addr.address === preferredIp && !virtual) score += 100;
      if (isWifiOrEth) score += 20;
      if (!virtual) score += 30;
      if (addr.address.startsWith('192.168.')) score += 12;
      else if (addr.address.startsWith('10.')) score += 5;
      candidates.push({
        ifaceName,
        ip: addr.address,
        subnet: addr.address.split('.').slice(0, 3).join('.'),
        virtual,
        score,
      });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates;
}

async function getArpDiscoveryData(ownIps) {
  const neighborIps = [];
  const interfaceIps = [];
  const seenNeighbors = new Set();
  const seenInterfaces = new Set();

  try {
    const { stdout } = await runExecFile('arp', ['-a'], 3500);
    const lines = String(stdout || '').split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const ifaceMatch = trimmed.match(/^interface\s*:?\s*(\d{1,3}(?:\.\d{1,3}){3})/i);
      if (ifaceMatch) {
        const ip = ifaceMatch[1];
        if (isPrivateIpv4(ip) && !seenInterfaces.has(ip)) {
          seenInterfaces.add(ip);
          interfaceIps.push(ip);
        }
        continue;
      }
      const ipMatch = trimmed.match(/^(\d{1,3}(?:\.\d{1,3}){3})\s+/);
      if (ipMatch) {
        const ip = ipMatch[1];
        const parts = ip.split('.');
        const lastOctet = Number.parseInt(parts[3], 10);
        if (
          isPrivateIpv4(ip) &&
          lastOctet > 0 &&
          lastOctet < 255 &&
          !ownIps.has(ip) &&
          !seenNeighbors.has(ip)
        ) {
          seenNeighbors.add(ip);
          neighborIps.push(ip);
        }
      }
    }
  } catch {
    // Ignore arp failures
  }

  return { neighborIps, interfaceIps };
}

function dnsLookupIpv4(hostname, timeoutMs = 1500) {
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, timeoutMs);
    dns.lookup(hostname, { family: 4 }, (err, address) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (!err && address && isPrivateIpv4(address)) {
        resolve(address);
      } else {
        resolve(null);
      }
    });
  });
}

async function discoverNetViewComputers(ownIps) {
  const results = [];
  try {
    const { stdout } = await runExecFile('net', ['view'], 4500);
    const matches = String(stdout || '').matchAll(/^\\\\([^\s\\]+)/gm);
    const names = [];
    const seen = new Set();
    for (const m of matches) {
      const compName = String(m[1] || '').trim();
      if (!compName || seen.has(compName.toLowerCase())) continue;
      seen.add(compName.toLowerCase());
      names.push(compName);
    }
    await Promise.all(
      names.slice(0, 24).map(async (compName) => {
        const ip = await dnsLookupIpv4(compName, 1400);
        if (ip && !ownIps.has(ip)) {
          results.push({ name: compName, ip });
        }
      })
    );
  } catch {
    // Net view may fail if Computer Browser / SMB1/WS-Discovery is idle; ignore
  }
  return results;
}

function encodeDnsName(name) {
  const parts = String(name || '')
    .split('.')
    .filter(Boolean);
  const buffers = [];
  for (const part of parts) {
    const label = Buffer.from(part, 'utf8');
    buffers.push(Buffer.from([Math.min(63, label.length)]));
    buffers.push(label.subarray(0, 63));
  }
  buffers.push(Buffer.from([0]));
  return Buffer.concat(buffers);
}

function buildMdnsPtrQuery(serviceNames) {
  const header = Buffer.alloc(12);
  header.writeUInt16BE(0, 0); // ID = 0
  header.writeUInt16BE(0, 2); // Standard query
  header.writeUInt16BE(serviceNames.length, 4); // QDCOUNT
  const chunks = [header];
  for (const svc of serviceNames) {
    chunks.push(encodeDnsName(svc));
    const qTail = Buffer.alloc(4);
    qTail.writeUInt16BE(12, 0); // QTYPE = PTR
    qTail.writeUInt16BE(0x8001, 2); // QCLASS = IN with QU unicast-response bit
    chunks.push(qTail);
  }
  return Buffer.concat(chunks);
}

function readDnsName(buf, offset, depth = 0) {
  if (depth > 8 || offset >= buf.length) return { name: '', nextOffset: buf.length };
  const labels = [];
  let pos = offset;
  let jumped = false;
  let nextOffset = offset;

  while (pos < buf.length) {
    const len = buf[pos];
    if (len === 0) {
      if (!jumped) nextOffset = pos + 1;
      break;
    }
    if ((len & 0xc0) === 0xc0) {
      if (pos + 1 >= buf.length) {
        if (!jumped) nextOffset = buf.length;
        break;
      }
      const ptr = ((len & 0x3f) << 8) | buf[pos + 1];
      if (!jumped) nextOffset = pos + 2;
      jumped = true;
      pos = ptr;
      continue;
    }
    pos += 1;
    if (pos + len > buf.length) break;
    labels.push(buf.subarray(pos, pos + len).toString('utf8'));
    pos += len;
    if (!jumped) nextOffset = pos;
  }

  return { name: labels.join('.'), nextOffset };
}

function parseMdnsResponsePacket(buf) {
  const ips = [];
  const srvs = [];
  const aMap = new Map();
  if (!buf || buf.length < 12) return { ips, srvs };
  try {
    const qdCount = buf.readUInt16BE(4);
    const anCount = buf.readUInt16BE(6);
    const nsCount = buf.readUInt16BE(8);
    const arCount = buf.readUInt16BE(10);
    let pos = 12;

    for (let i = 0; i < qdCount && pos < buf.length; i += 1) {
      const res = readDnsName(buf, pos);
      pos = res.nextOffset + 4;
    }

    const totalRr = anCount + nsCount + arCount;
    for (let i = 0; i < totalRr && pos + 10 <= buf.length; i += 1) {
      const rr = readDnsName(buf, pos);
      pos = rr.nextOffset;
      if (pos + 10 > buf.length) break;
      const rrType = buf.readUInt16BE(pos);
      const rdLen = buf.readUInt16BE(pos + 8);
      const rdataPos = pos + 10;
      pos = rdataPos + rdLen;
      if (pos > buf.length) break;

      if (rrType === 1 && rdLen === 4) {
        const ip = `${buf[rdataPos]}.${buf[rdataPos + 1]}.${buf[rdataPos + 2]}.${buf[rdataPos + 3]}`;
        if (isPrivateIpv4(ip)) {
          ips.push(ip);
          aMap.set(rr.name.toLowerCase(), ip);
        }
      } else if (rrType === 33 && rdLen > 6) {
        const srvPort = buf.readUInt16BE(rdataPos + 4);
        const target = readDnsName(buf, rdataPos + 6).name.toLowerCase();
        if (srvPort > 0) {
          srvs.push({
            instanceName: rr.name,
            target,
            port: srvPort,
          });
        }
      }
    }

    for (const s of srvs) {
      s.ip = aMap.get(s.target) || null;
    }
  } catch {
    // Ignore malformed mDNS frame
  }
  return { ips, srvs };
}

function classifyExtKind(fileName) {
  const ext = path.extname(fileName).toLowerCase();
  if (['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.heic'].includes(ext)) return 'image';
  if (['.mp4', '.mkv', '.avi', '.mov', '.webm', '.m4v'].includes(ext)) return 'video';
  if (['.mp3', '.wav', '.flac', '.m4a', '.aac', '.ogg'].includes(ext)) return 'audio';
  if (ext === '.pdf') return 'pdf';
  if (ext === '.doc' || ext === '.docx') return 'word';
  if (['.zip', '.rar', '.7z', '.tar', '.gz'].includes(ext)) return 'archive';
  return 'document';
}

function refreshWindowsSharedIndex() {
  const home = os.homedir();
  const folders = ['Pictures', 'Videos', 'Music', 'Documents', 'Downloads', 'Desktop'];
  const nextMap = new Map();
  let count = 0;
  const maxFiles = 800;

  const walk = (dirPath, depth) => {
    if (depth > 3 || count >= maxFiles) return;
    let entries;
    try {
      entries = fs.readdirSync(dirPath, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (count >= maxFiles) break;
      if (ent.name.startsWith('.') || ent.name.toLowerCase() === 'desktop.ini') continue;
      const fullPath = path.join(dirPath, ent.name);
      if (ent.isDirectory()) {
        walk(fullPath, depth + 1);
      } else if (ent.isFile()) {
        try {
          const stat = fs.statSync(fullPath);
          const id = Buffer.from(fullPath, 'utf8').toString('base64url');
          nextMap.set(id, {
            id,
            name: ent.name,
            fullPath,
            size: stat.size,
            kind: classifyExtKind(ent.name),
            mimeType:
              MIME_TYPES[path.extname(ent.name).toLowerCase()] || 'application/octet-stream',
          });
          count += 1;
        } catch {
          // Skip unreadable
        }
      }
    }
  };

  for (const folder of folders) {
    walk(path.join(home, folder), 0);
  }

  winSharedFileIndex.clear();
  for (const [k, v] of nextMap.entries()) {
    winSharedFileIndex.set(k, v);
  }
}

function readRequestBody(req, maxBytes = 64 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

function probeTcpSocket(host, port, timeoutMs = 650) {
  return new Promise((resolve) => {
    const start = Date.now();
    const socket = new net.Socket();
    let finished = false;
    const done = (ok) => {
      if (finished) return;
      finished = true;
      try {
        socket.destroy();
      } catch {
        // Ignore
      }
      resolve(ok ? Math.max(1, Date.now() - start) : null);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
    try {
      socket.connect(port, host);
    } catch {
      done(false);
    }
  });
}

function probeHttpHeaders(host, port, timeoutMs = 1100) {
  return new Promise((resolve) => {
    const start = Date.now();
    const mod = port === 443 ? https : http;
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    const req = mod.request(
      {
        host,
        port,
        path: '/',
        method: 'GET',
        timeout: timeoutMs,
        rejectUnauthorized: false,
        headers: {
          Accept: 'application/json, text/html, */*',
          Connection: 'close',
        },
      },
      (res) => {
        res.resume();
        const status = res.statusCode || 200;
        if (status >= 500) {
          finish(null);
          return;
        }
        const latencyMs = Math.max(1, Date.now() - start);
        const headers = res.headers || {};
        const pivotDevice = headers['x-pivot-device'];
        const dav = headers['dav'];
        const server = headers['server'];
        finish({
          status,
          latencyMs,
          pivotDevice: Array.isArray(pivotDevice) ? pivotDevice[0] : pivotDevice,
          dav: Array.isArray(dav) ? dav[0] : dav,
          server: Array.isArray(server) ? server[0] : server,
        });
      }
    );
    req.setTimeout(timeoutMs, () => {
      req.destroy();
      finish(null);
    });
    req.on('error', () => finish(null));
    req.end();
  });
}

const NBSTAT_QUERY_PACKET = Buffer.from([
  0x13, 0x37, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x20, 0x43, 0x4b, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41,
  0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41,
  0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x00, 0x00, 0x21,
  0x00, 0x01,
]);

function parseNbstatResponseName(msg) {
  try {
    if (!msg || msg.length < 58) return null;
    const numNames = msg[56];
    let offset = 57;
    for (let i = 0; i < numNames && offset + 18 <= msg.length; i += 1) {
      const nameBytes = msg.subarray(offset, offset + 15);
      const suffix = msg[offset + 15];
      const flags = msg.readUInt16BE(offset + 16);
      const isGroup = (flags & 0x8000) !== 0;
      if (!isGroup && (suffix === 0x00 || suffix === 0x20)) {
        const decoded = nameBytes.toString('ascii').trim();
        if (decoded && !decoded.startsWith('__')) {
          return decoded;
        }
      }
      offset += 18;
    }
  } catch {
    // Ignore parse error
  }
  return null;
}

function queryNetbiosName(ip, timeoutMs = 420) {
  return new Promise((resolve) => {
    const sock = dgram.createSocket('udp4');
    let settled = false;
    const finish = (name) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        sock.close();
      } catch {
        // Ignore
      }
      resolve(name);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);

    sock.on('message', (msg) => {
      finish(parseNbstatResponseName(msg));
    });
    sock.on('error', () => finish(null));
    try {
      sock.send(NBSTAT_QUERY_PACKET, 137, ip);
    } catch {
      finish(null);
    }
  });
}

async function resolveHostDisplayName(ip) {
  const nb = await queryNetbiosName(ip, 420);
  if (nb) return nb;
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 400);
    dns.reverse(ip, (err, hostnames) => {
      clearTimeout(timer);
      if (!err && Array.isArray(hostnames) && hostnames[0]) {
        resolve(hostnames[0].replace(/\.local\.?$/i, ''));
      } else {
        resolve(null);
      }
    });
  });
}

async function probeSingleEndpoint(
  host,
  port,
  timeoutMs = 800,
  protocolHint,
  knownTcpLatencyMs = null,
  knownNameHint = null
) {
  const isRawTcp =
    protocolHint === 'SMB' ||
    protocolHint === 'FTP' ||
    protocolHint === 'SFTP' ||
    [445, 139, 21, 22, 2121, 3721, 2221].includes(port);

  if (isRawTcp) {
    const latencyMs =
      knownTcpLatencyMs !== null
        ? knownTcpLatencyMs
        : await probeTcpSocket(host, port, timeoutMs);
    if (latencyMs === null) return null;
    const protocol =
      protocolHint ||
      (port === 445 || port === 139 ? 'SMB' : port === 22 ? 'SFTP' : 'FTP');
    let displayHost = knownNameHint || host;
    if (!knownNameHint && /^\d+\.\d+\.\d+\.\d+$/.test(host)) {
      const resolved = await resolveHostDisplayName(host);
      if (resolved) displayHost = resolved;
    }
    return {
      id: `${host}:${port}`,
      host,
      port,
      name:
        protocol === 'SMB'
          ? displayHost !== host
            ? `${displayHost} (SMB)`
            : `PC / Mac / NAS (SMB) · ${host}`
          : displayHost !== host
          ? `${displayHost} (${protocol})`
          : `${protocol} · ${host}`,
      protocol,
      latencyMs,
      corsReadable: true,
    };
  }

  let tcpLatency = knownTcpLatencyMs;
  if (tcpLatency === null) {
    tcpLatency = await probeTcpSocket(host, port, timeoutMs);
    if (tcpLatency === null) return null;
  }

  const httpInfo = await probeHttpHeaders(host, port, Math.max(950, timeoutMs));
  if (!httpInfo) {
    // Port IS confirmed open over TCP; never discard it if HTTP banner timed out
    const fallbackProtocol = port === 5005 ? 'WebDAV' : 'Wi-Fi (LAN)';
    let fallbackName =
      port === 8765
        ? `Appareil Pivot · ${host}`
        : port === 5005
        ? `WebDAV · ${host}`
        : `Appareil Wi-Fi · ${host}`;
    if (knownNameHint) {
      fallbackName = `${knownNameHint} (${port === 8765 ? 'Pivot' : fallbackProtocol})`;
    } else if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
      const resolved = await resolveHostDisplayName(host);
      if (resolved) {
        fallbackName = `${resolved} (${port === 8765 ? 'Pivot' : fallbackProtocol})`;
      }
    }
    return {
      id: `${host}:${port}`,
      host,
      port,
      name: fallbackName,
      protocol: fallbackProtocol,
      latencyMs: tcpLatency,
      corsReadable: true,
    };
  }

  const protocol = httpInfo.dav || httpInfo.status === 207 ? 'WebDAV' : 'Wi-Fi (LAN)';
  let name = `Partage Wi-Fi · ${host}`;
  if (httpInfo.pivotDevice) {
    name = httpInfo.pivotDevice;
  } else if (knownNameHint) {
    name = `${knownNameHint} (${protocol})`;
  } else if (httpInfo.server) {
    name = `${host} (${httpInfo.server.split('/')[0]})`;
  } else if (protocol === 'WebDAV') {
    name = `WebDAV · ${host}`;
  }
  return {
    id: `${host}:${port}`,
    host,
    port,
    name,
    protocol,
    latencyMs: httpInfo.latencyMs,
    corsReadable: true,
  };
}

function parseNetViewShares(output) {
  const lines = String(output || '').split(/\r?\n/);
  const shares = [];
  let inTable = false;
  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    if (/^-{5,}/.test(line.trim())) {
      inTable = true;
      continue;
    }
    if (!inTable) continue;
    const trimmed = line.trim();
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();
    if (
      lower.startsWith('the command completed') ||
      lower.startsWith('la commande s')
    ) {
      break;
    }
    // Format: "<ShareName>   Disk|Disque|Print|Imprimante|IPC   ..."
    const cols = trimmed.split(/\s{2,}/);
    if (cols.length >= 2) {
      const shareName = cols[0].trim();
      const shareType = cols[1].trim().toLowerCase();
      if (
        !shareName ||
        shareName.endsWith('$') ||
        shareType.includes('print') ||
        shareType.includes('imprimante') ||
        shareType === 'ipc'
      ) {
        continue;
      }
      if (shareType.includes('disk') || shareType.includes('disque') || shareType === '') {
        shares.push(shareName);
      }
    }
  }
  return shares;
}

function runExecFile(cmd, args, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { windowsHide: true, timeout: timeoutMs }, (err, stdout, stderr) => {
      if (err) {
        const msg = String(stderr || stdout || err.message || '');
        const e = new Error(msg);
        e.code = err.code;
        reject(e);
        return;
      }
      resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

async function ensureWindowsSmbSession(host, username, password, anonymous) {
  if (anonymous || !username || !password) return;
  try {
    await runExecFile('net', [
      'use',
      `\\\\${host}\\IPC$`,
      password,
      `/user:${username}`,
      '/persistent:no',
    ]);
  } catch (err) {
    const msg = String(err.message || '').toLowerCase();
    // Ignore "multiple connections to a server" (1219) if session already established
    if (!msg.includes('1219')) {
      if (
        msg.includes('1326') ||
        msg.includes('86') ||
        msg.includes('5') ||
        msg.includes('logon') ||
        msg.includes('mot de passe') ||
        msg.includes('accès refusé') ||
        msg.includes('access is denied')
      ) {
        throw new Error(`AUTH_REQUIRED:SMB:${host}`);
      }
    }
  }
}

function resolveUncPath(host, smbPath) {
  const clean = String(smbPath || '')
    .replace(/\//g, '\\')
    .replace(/^\\+/, '');
  if (!clean) return `\\\\${host}`;
  return `\\\\${host}\\${clean}`;
}

async function handleDesktopSmbRequest(body) {
  const {
    action,
    host,
    username,
    password,
    anonymous,
    path: smbPath = '/',
    shareName,
    fromPath,
    toPath,
    isDirectory,
    dataBase64,
  } = body;

  if (!host) throw new Error('Adresse serveur SMB requise.');
  await ensureWindowsSmbSession(host, username, password, anonymous);

  const effectivePath =
    smbPath && smbPath !== '/'
      ? smbPath
      : shareName
      ? `/${String(shareName).replace(/^\/+|\/+$/g, '')}`
      : '/';

  if (action === 'browse') {
    if (effectivePath === '/' || !effectivePath.replace(/^\/+|\/+$/g, '')) {
      try {
        const { stdout } = await runExecFile('net', ['view', `\\\\${host}`], 7000);
        const shares = parseNetViewShares(stdout);
        return {
          items: shares.map((s) => ({
            name: s,
            path: `/${s}`,
            isDirectory: true,
            isShare: true,
          })),
        };
      } catch (err) {
        const msg = String(err.message || '').toLowerCase();
        if (
          msg.includes('5') ||
          msg.includes('1326') ||
          msg.includes('access is denied') ||
          msg.includes('accès refusé') ||
          msg.includes('logon')
        ) {
          throw new Error(`AUTH_REQUIRED:SMB:${host}`);
        }
        throw err;
      }
    }

    const uncDir = resolveUncPath(host, effectivePath);
    try {
      const dirents = await fs.promises.readdir(uncDir, { withFileTypes: true });
      const items = [];
      for (const d of dirents) {
        if (d.name.startsWith('.')) continue;
        const rel = `${effectivePath.replace(/\/+$/, '')}/${d.name}`;
        let size = 0;
        if (!d.isDirectory()) {
          try {
            const st = await fs.promises.stat(path.join(uncDir, d.name));
            size = st.size;
          } catch {
            // Ignore stat error
          }
        }
        items.push({
          name: d.name,
          path: rel,
          isDirectory: d.isDirectory(),
          size,
          isShare: false,
        });
      }
      items.sort((a, b) => {
        if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
        return a.name.localeCompare(b.name, 'fr');
      });
      return { items };
    } catch (err) {
      const code = String(err.code || '').toUpperCase();
      const msg = String(err.message || '').toLowerCase();
      if (code === 'EACCES' || code === 'EPERM' || msg.includes('access') || msg.includes('1326')) {
        throw new Error(`AUTH_REQUIRED:SMB:${host}`);
      }
      throw err;
    }
  }

  if (action === 'download') {
    const uncFile = resolveUncPath(host, smbPath);
    const buf = await fs.promises.readFile(uncFile);
    return { dataBase64: buf.toString('base64') };
  }

  if (action === 'upload') {
    const uncFile = resolveUncPath(host, smbPath);
    const buf = Buffer.from(dataBase64 || '', 'base64');
    await fs.promises.writeFile(uncFile, buf);
    return { uploaded: true };
  }

  if (action === 'mkdir') {
    const uncDir = resolveUncPath(host, smbPath);
    await fs.promises.mkdir(uncDir, { recursive: true });
    return { created: true };
  }

  if (action === 'delete') {
    const uncTarget = resolveUncPath(host, smbPath);
    if (isDirectory) {
      await fs.promises.rm(uncTarget, { recursive: true, force: true });
    } else {
      await fs.promises.unlink(uncTarget);
    }
    return { deleted: true };
  }

  if (action === 'rename') {
    const uncFrom = resolveUncPath(host, fromPath);
    const uncTo = resolveUncPath(host, toPath);
    await fs.promises.rename(uncFrom, uncTo);
    return { renamed: true };
  }

  throw new Error(`Action SMB inconnue: ${action}`);
}

async function handleDesktopHttpProxy(body) {
  const { url: targetUrl, method = 'GET', headers = {}, bodyBase64 } = body;
  if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
    throw new Error('URL HTTP/WebDAV invalide.');
  }
  const parsed = new URL(targetUrl);
  const mod = parsed.protocol === 'https:' ? https : http;
  const reqBody = bodyBase64 ? Buffer.from(bodyBase64, 'base64') : null;

  return new Promise((resolve, reject) => {
    const reqHeaders = { ...headers };
    if (reqBody && !reqHeaders['Content-Length'] && !reqHeaders['content-length']) {
      reqHeaders['Content-Length'] = String(reqBody.length);
    }
    const req = mod.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
        path: `${parsed.pathname}${parsed.search}`,
        method: String(method).toUpperCase(),
        headers: reqHeaders,
        timeout: 20000,
        rejectUnauthorized: false,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const buf = Buffer.concat(chunks);
          const outHeaders = {};
          for (const [k, v] of Object.entries(res.headers || {})) {
            if (typeof v === 'string') outHeaders[k.toLowerCase()] = v;
            else if (Array.isArray(v)) outHeaders[k.toLowerCase()] = v.join(', ');
          }
          resolve({
            status: res.statusCode || 200,
            headers: outHeaders,
            bodyBase64: buf.toString('base64'),
          });
        });
      }
    );
    req.setTimeout(20000, () => {
      req.destroy(new Error('Délai réseau dépassé'));
    });
    req.on('error', reject);
    if (reqBody) req.write(reqBody);
    req.end();
  });
}

function warmupArpTableForSubnets(subnets, ownIps) {
  return new Promise((resolve) => {
    if (!subnets || subnets.length === 0) {
      resolve();
      return;
    }
    const sock = dgram.createSocket('udp4');
    sock.on('error', () => {});
    const pingPayload = Buffer.from('PIVOT');
    sock.bind(0, async () => {
      try {
        sock.setBroadcast(true);
      } catch {
        // Ignore
      }
      for (const sub of subnets.slice(0, 2)) {
        for (let octet = 1; octet <= 254; octet += 1) {
          const ip = `${sub}.${octet}`;
          if (ownIps.has(ip)) continue;
          try {
            sock.send(NBSTAT_QUERY_PACKET, 137, ip);
            sock.send(pingPayload, 8765, ip);
          } catch {
            // Ignore transient UDP buffer errors
          }
          if ((octet & 15) === 0) {
            await new Promise((r) => setTimeout(r, 3));
          }
        }
      }
      setTimeout(() => {
        try {
          sock.close();
        } catch {
          // Ignore
        }
        resolve();
      }, 420);
    });
  });
}

async function handleDiscoverLanStream(req, res) {
  res.writeHead(200, {
    'Content-Type': 'application/x-ndjson; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  if (typeof res.flushHeaders === 'function') {
    res.flushHeaders();
  }

  let closed = false;
  res.on('close', () => {
    if (!res.writableEnded) {
      closed = true;
    }
  });

  const emit = (obj) => {
    if (closed || res.writableEnded) return;
    try {
      res.write(`${JSON.stringify(obj)}\n`);
    } catch {
      // Ignore closed stream
    }
  };

  const preferredIp = await getPrimaryOutboundIpv4();
  const ifaces = getLocalNetworkInterfaces(preferredIp);
  const nonVirtualIfaces = ifaces.filter((x) => !x.virtual);
  const primary = nonVirtualIfaces[0] || ifaces[0] || null;
  const ownIps = new Set(ifaces.map((i) => i.ip));
  if (preferredIp) ownIps.add(preferredIp);

  // Build active subnets prioritizing physical Wi-Fi/Ethernet adapters
  const activeSubnets = [];
  for (const iface of nonVirtualIfaces.length > 0 ? nonVirtualIfaces : ifaces) {
    if (!activeSubnets.includes(iface.subnet)) {
      activeSubnets.push(iface.subnet);
    }
  }

  const displayLocalIp =
    primary ? primary.ip : preferredIp || null;
  const displaySubnet =
    activeSubnets[0] || (displayLocalIp ? displayLocalIp.split('.').slice(0, 3).join('.') : null);

  // Emit immediate progress event so UI displays local IP & starts progress smoothly
  emit({
    type: 'progress',
    scanned: 1,
    total: Math.max(254, Math.max(1, activeSubnets.slice(0, 3).length) * 254),
    localIp: displayLocalIp,
    subnet: displaySubnet,
  });

  const seenKeys = new Set();
  const nameHintsByIp = new Map();
  const immediateProbedIps = new Set();
  const immediateProbePromises = [];
  const socketsToClose = [];

  const emitHost = (hostObj) => {
    if (!hostObj || closed) return;
    if (ownIps.has(hostObj.host) && (hostObj.port === wifiShareActivePort || hostObj.port === 445)) {
      return;
    }
    const key = `${hostObj.host}:${hostObj.port}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    emit({ type: 'host', host: hostObj });
  };

  const probeImmediateIp = (ip, extraPorts = []) => {
    if (!ip || closed || ownIps.has(ip) || !isPrivateIpv4(ip)) return;
    if (immediateProbedIps.has(ip)) return;
    immediateProbedIps.add(ip);
    const ports = Array.from(
      new Set([
        ...extraPorts,
        8765,
        445,
        139,
        5005,
        21,
        2121,
        3721,
        2221,
        8080,
        80,
        443,
        5000,
        5001,
        8000,
        22,
      ])
    );
    const task = (async () => {
      for (const p of ports) {
        if (closed) break;
        if (p === 139 && seenKeys.has(`${ip}:445`)) continue;
        const tcpMs = await probeTcpSocket(ip, p, 1150);
        if (tcpMs !== null && !closed) {
          const hit = await probeSingleEndpoint(
            ip,
            p,
            1150,
            undefined,
            tcpMs,
            nameHintsByIp.get(ip) || null
          );
          if (hit) emitHost(hit);
        }
      }
    })();
    immediateProbePromises.push(task);
  };

  // Start non-blocking net view in background (never block scan start if Windows SMB1 is disabled)
  const netViewPromise = discoverNetViewComputers(ownIps)
    .then((nvHosts) => {
      for (const nv of nvHosts) {
        nameHintsByIp.set(nv.ip, nv.name);
        probeImmediateIp(nv.ip, [445]);
      }
      return nvHosts;
    })
    .catch(() => []);

  // Concurrent UDP Discovery (bind to 0.0.0.0 so Windows Winsock receives broadcasts & multicasts)
  try {
    const ssdpSock = dgram.createSocket('udp4');
    socketsToClose.push(ssdpSock);
    ssdpSock.on('message', (_msg, rinfo) => {
      probeImmediateIp(rinfo.address, [8765, 445, 5005, 8080, 80]);
    });
    ssdpSock.on('error', () => {});
    ssdpSock.bind(0, () => {
      try {
        if (displayLocalIp) ssdpSock.setMulticastInterface(displayLocalIp);
      } catch {
        // Ignore
      }
      const ssdpQuery = Buffer.from(
        'M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 2\r\nST: ssdp:all\r\n\r\n',
        'utf8'
      );
      const wsdQuery = Buffer.from(
        '<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope" xmlns:wsa="http://schemas.xmlsoap.org/ws/2004/08/addressing" xmlns:wsd="http://schemas.xmlsoap.org/ws/2005/04/discovery"><soap:Header><wsa:To>urn:schemas-xmlsoap-org:ws:2005:04:discovery</wsa:To><wsa:Action>http://schemas.xmlsoap.org/ws/2005/04/discovery/Probe</wsa:Action><wsa:MessageID>urn:uuid:pivot-wsd-probe</wsa:MessageID></soap:Header><soap:Body><wsd:Probe/></soap:Body></soap:Envelope>',
        'utf8'
      );
      try {
        ssdpSock.send(ssdpQuery, 1900, '239.255.255.250');
        ssdpSock.send(wsdQuery, 3702, '239.255.255.250');
      } catch {
        // Ignore
      }
    });
  } catch {
    // Ignore UDP setup errors
  }

  try {
    const mdnsSock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    socketsToClose.push(mdnsSock);
    mdnsSock.on('message', (msg, rinfo) => {
      const parsed = parseMdnsResponsePacket(msg);
      for (const s of parsed.srvs) {
        const cleanName = s.instanceName.split('._')[0];
        if (s.ip && cleanName) nameHintsByIp.set(s.ip, cleanName);
        if (s.ip) probeImmediateIp(s.ip, [s.port]);
      }
      for (const ip of parsed.ips) {
        probeImmediateIp(ip);
      }
      probeImmediateIp(rinfo.address);
    });
    mdnsSock.on('error', () => {});
    mdnsSock.bind(0, () => {
      try {
        if (displayLocalIp) mdnsSock.setMulticastInterface(displayLocalIp);
      } catch {
        // Ignore
      }
      const query = buildMdnsPtrQuery([
        '_pivot._tcp.local',
        '_smb._tcp.local',
        '_http._tcp.local',
        '_webdav._tcp.local',
        '_ftp._tcp.local',
        '_workstation._tcp.local',
      ]);
      try {
        mdnsSock.send(query, 5353, '224.0.0.251');
      } catch {
        // Ignore
      }
    });
  } catch {
    // Ignore mDNS errors
  }

  try {
    const nbSock = dgram.createSocket('udp4');
    socketsToClose.push(nbSock);
    nbSock.on('message', (msg, rinfo) => {
      const nbName = parseNbstatResponseName(msg);
      if (nbName) nameHintsByIp.set(rinfo.address, nbName);
      probeImmediateIp(rinfo.address, [445, 8765]);
    });
    nbSock.on('error', () => {});
    nbSock.bind(0, () => {
      try {
        nbSock.setBroadcast(true);
      } catch {
        // Ignore
      }
      for (const sub of activeSubnets.slice(0, 3)) {
        try {
          nbSock.send(NBSTAT_QUERY_PACKET, 137, `${sub}.255`);
        } catch {
          // Ignore
        }
      }
    });
  } catch {
    // Ignore NetBIOS broadcast errors
  }

  // Send paced UDP ARP-warmup across active subnets so Windows ARP table discovers sleeping phones/PCs
  await warmupArpTableForSubnets(activeSubnets, ownIps);
  const arpData = await getArpDiscoveryData(ownIps);

  for (const arpIfaceIp of arpData.interfaceIps) {
    const sub = arpIfaceIp.split('.').slice(0, 3).join('.');
    if (!activeSubnets.includes(sub)) {
      activeSubnets.push(sub);
    }
  }
  if (activeSubnets.length === 0 && arpData.neighborIps.length > 0) {
    for (const ip of arpData.neighborIps) {
      const sub = ip.split('.').slice(0, 3).join('.');
      if (!activeSubnets.includes(sub)) activeSubnets.push(sub);
    }
  }
  if (activeSubnets.length === 0) {
    activeSubnets.push('192.168.1', '192.168.0');
  }

  const finalLocalIp = displayLocalIp || arpData.interfaceIps[0] || null;
  const finalSubnet = activeSubnets[0] || displaySubnet;
  const targetSubnets = activeSubnets.slice(0, 3);

  // Stage 1: Priority live neighbors (ARP cache after warmup + router/gateway)
  // Wave 1A checks core file-sharing ports first with high concurrency so devices appear immediately (< 2s)
  const priorityIps = [];
  const seenPriority = new Set();
  const addPriorityIp = (ip) => {
    if (!ip || ownIps.has(ip) || !isPrivateIpv4(ip) || seenPriority.has(ip)) return;
    seenPriority.add(ip);
    priorityIps.push(ip);
  };
  for (const ip of arpData.neighborIps) addPriorityIp(ip);
  for (const sub of targetSubnets) {
    addPriorityIp(`${sub}.1`);
    addPriorityIp(`${sub}.254`);
  }

  const coreSharePorts = [8765, 445, 139, 2121, 3721, 5005, 21, 8080, 80, 443];
  const extraSharePorts = [2221, 5000, 5001, 8000, 22];

  const wave1CoreJobs = [];
  for (const port of coreSharePorts) {
    for (const ip of priorityIps) {
      wave1CoreJobs.push({ host: ip, port, timeoutMs: 900 });
    }
  }

  // Stage 2: Remaining /24 subnet IPs — fast Pivot, SMB & FTP ports first, then WebDAV/HTTP/SFTP
  const remainingIps = [];
  for (const sub of targetSubnets.slice(0, 2)) {
    for (let octet = 1; octet <= 254; octet += 1) {
      const ip = `${sub}.${octet}`;
      if (ownIps.has(ip) || seenPriority.has(ip)) continue;
      remainingIps.push(ip);
    }
  }

  const wave2FastSubnetJobs = [];
  for (const port of [8765, 445, 2121, 3721]) {
    for (const ip of remainingIps) {
      wave2FastSubnetJobs.push({ host: ip, port, timeoutMs: 650 });
    }
  }

  const wave3ExtraJobs = [];
  for (const port of extraSharePorts) {
    for (const ip of priorityIps) {
      wave3ExtraJobs.push({ host: ip, port, timeoutMs: 650 });
    }
  }
  for (const port of [5005, 21, 2221, 8080, 80, 443, 5000, 5001, 8000, 22]) {
    for (const ip of remainingIps) {
      wave3ExtraJobs.push({ host: ip, port, timeoutMs: 550 });
    }
  }

  const totalJobs = Math.max(
    1,
    wave1CoreJobs.length + wave2FastSubnetJobs.length + wave3ExtraJobs.length
  );
  const totalIps = Math.max(254, targetSubnets.slice(0, 2).length * 254);

  let doneJobs = 0;
  const runJobBatch = async (jobs, concurrency) => {
    if (jobs.length === 0 || closed) return;
    let cursor = 0;
    const worker = async () => {
      while (cursor < jobs.length && !closed) {
        const idx = cursor;
        cursor += 1;
        const target = jobs[idx];
        if (target.port === 139 && seenKeys.has(`${target.host}:445`)) {
          doneJobs += 1;
          continue;
        }
        const tcpMs = await probeTcpSocket(target.host, target.port, target.timeoutMs);
        doneJobs += 1;
        if (tcpMs !== null && !closed) {
          const enriched = await probeSingleEndpoint(
            target.host,
            target.port,
            Math.max(850, target.timeoutMs),
            undefined,
            tcpMs,
            nameHintsByIp.get(target.host) || null
          );
          if (enriched) {
            emitHost(enriched);
          }
        }
        if (doneJobs % 48 === 0 || doneJobs === totalJobs) {
          const scannedApprox = Math.min(
            totalIps,
            Math.max(1, Math.round((doneJobs / totalJobs) * totalIps))
          );
          emit({
            type: 'progress',
            scanned: scannedApprox,
            total: totalIps,
            localIp: finalLocalIp,
            subnet: finalSubnet,
          });
        }
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(concurrency, jobs.length) }, () => worker())
    );
  };

  await runJobBatch(wave1CoreJobs, 64);
  await runJobBatch(wave2FastSubnetJobs, 96);
  await runJobBatch(wave3ExtraJobs, 80);
  await Promise.race([
    netViewPromise,
    new Promise((r) => setTimeout(r, 800)),
  ]);
  await Promise.allSettled(immediateProbePromises);

  for (const sock of socketsToClose) {
    try {
      sock.close();
    } catch {
      // Ignore
    }
  }

  emit({
    type: 'done',
    scanned: totalIps,
    total: totalIps,
    localIp: finalLocalIp,
    subnet: finalSubnet,
  });
  if (!res.writableEnded) {
    res.end();
  }
}

function formatDriveFallbackLabel(driveType) {
  if (driveType === 'removable') return 'Disque amovible';
  if (driveType === 'network') return 'Lecteur réseau';
  if (driveType === 'optical') return 'Lecteur optique';
  return 'Disque local';
}

async function getDesktopStorageDrives() {
  if (process.platform === 'win32') {
    const psScript = [
      "$ErrorActionPreference='SilentlyContinue';",
      '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8;',
      '$partMap=@{};',
      '$disks=@{};',
      'Get-PhysicalDisk | ForEach-Object { $disks[[string]$_.DeviceId]=$_ };',
      'Get-Partition | Where-Object { [char]::IsLetter($_.DriveLetter) } | ForEach-Object {',
      "  $dl=([string]$_.DriveLetter + ':');",
      '  $dk=Get-Disk -Number $_.DiskNumber;',
      "  $bus=if($dk){[string]$dk.BusType}else{''};",
      '  $pd=if($dk){$disks[[string]$dk.Number]}else{$null};',
      "  $mt=if($pd){[string]$pd.MediaType}else{''};",
      "  $pBus=if($pd){[string]$pd.BusType}else{$bus};",
      "  $kind=if($pBus -match 'NVMe' -or $bus -match 'NVMe'){'NVMe'}elseif($mt -eq 'SSD'){'SSD'}elseif($mt -eq 'HDD'){'HDD'}elseif($pBus -eq 'USB' -or $bus -eq 'USB'){'USB'}else{''};",
      '  $partMap[$dl]=$kind',
      '};',
      '$out=@(Get-CimInstance Win32_LogicalDisk | Where-Object { $_.Size -gt 0 } | ForEach-Object {',
      '  $id=[string]$_.DeviceID;',
      '  $dt=[int]$_.DriveType;',
      '  $mk=$partMap[$id];',
      "  if(-not $mk){if($dt -eq 2){$mk='USB'}elseif($dt -eq 4){$mk='Réseau'}elseif($dt -eq 5){$mk='Optique'}else{$mk='Disque'}};",
      '  $total=[double]$_.Size;',
      '  $free=[double]$_.FreeSpace;',
      '  [PSCustomObject]@{',
      '    letter=$id;',
      "    rootPath=($id + '\\');",
      "    label=if($_.VolumeName){[string]$_.VolumeName}elseif($dt -eq 2){'Disque amovible'}elseif($dt -eq 4){'Lecteur réseau'}else{'Disque local'};",
      "    driveType=switch($dt){2{'removable'}3{'fixed'}4{'network'}5{'optical'}6{'ram'}default{'fixed'}};",
      '    mediaKind=$mk;',
      '    fileSystem=[string]$_.FileSystem;',
      '    totalBytes=$total;',
      '    freeBytes=$free;',
      '    usedBytes=[Math]::Max(0, $total - $free)',
      '  }',
      '});',
      'ConvertTo-Json -InputObject $out -Compress',
    ].join(' ');

    try {
      const { stdout } = await runExecFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
        12000
      );
      const raw = String(stdout || '').trim();
      if (raw) {
        const parsed = JSON.parse(raw);
        const list = Array.isArray(parsed) ? parsed : [parsed];
        const clean = list
          .filter((d) => d && d.letter && Number(d.totalBytes) > 0)
          .map((d) => ({
            letter: String(d.letter),
            rootPath: String(d.rootPath || `${d.letter}\\`),
            label: String(d.label || formatDriveFallbackLabel(d.driveType)),
            driveType: String(d.driveType || 'fixed'),
            mediaKind: String(d.mediaKind || 'Disque'),
            fileSystem: String(d.fileSystem || 'NTFS'),
            totalBytes: Number(d.totalBytes) || 0,
            freeBytes: Number(d.freeBytes) || 0,
            usedBytes: Math.max(0, (Number(d.totalBytes) || 0) - (Number(d.freeBytes) || 0)),
          }));
        if (clean.length > 0) return clean;
      }
    } catch {
      // Fallback to fs.statfs below
    }

    // Pure Node fallback probing C..Z
    const fallbackDrives = [];
    for (let code = 67; code <= 90; code += 1) {
      const letter = `${String.fromCharCode(code)}:`;
      const rootPath = `${letter}\\`;
      try {
        if (!fs.existsSync(rootPath) || typeof fs.statfsSync !== 'function') continue;
        const st = fs.statfsSync(rootPath);
        const totalBytes = Number(st.bsize) * Number(st.blocks);
        const freeBytes = Number(st.bsize) * Number(st.bavail);
        if (totalBytes > 0) {
          fallbackDrives.push({
            letter,
            rootPath,
            label: 'Disque local',
            driveType: 'fixed',
            mediaKind: 'Disque',
            fileSystem: 'NTFS',
            totalBytes,
            freeBytes,
            usedBytes: Math.max(0, totalBytes - freeBytes),
          });
        }
      } catch {
        // Skip unreadable drive
      }
    }
    return fallbackDrives;
  }

  // POSIX fallback for non-Windows environments
  try {
    if (typeof fs.statfsSync === 'function') {
      const st = fs.statfsSync('/');
      const totalBytes = Number(st.bsize) * Number(st.blocks);
      const freeBytes = Number(st.bsize) * Number(st.bavail);
      return [
        {
          letter: '/',
          rootPath: '/',
          label: 'Disque système',
          driveType: 'fixed',
          mediaKind: 'SSD',
          fileSystem: 'APFS/EXT4',
          totalBytes,
          freeBytes,
          usedBytes: Math.max(0, totalBytes - freeBytes),
        },
      ];
    }
  } catch {
    // Ignore
  }
  return [];
}

function normalizeDesktopPath(rawPath) {
  const trimmed = String(rawPath || '').trim();
  if (/^[a-zA-Z]:$/.test(trimmed)) {
    return `${trimmed}\\`;
  }
  return path.resolve(trimmed);
}

function getDesktopParentPath(targetPath) {
  const clean = normalizeDesktopPath(targetPath);
  const root = path.parse(clean).root;
  if (clean.toLowerCase() === root.toLowerCase()) return null;
  const parent = path.dirname(clean);
  return parent || null;
}

async function listDesktopDirectory(targetPath) {
  const resolved = normalizeDesktopPath(targetPath);
  const dirents = await fs.promises.readdir(resolved, { withFileTypes: true });
  const items = [];
  for (const ent of dirents) {
    if (
      ent.name === '$Recycle.Bin' ||
      ent.name === 'System Volume Information' ||
      ent.name === 'pagefile.sys' ||
      ent.name === 'hiberfil.sys' ||
      ent.name === 'swapfile.sys'
    ) {
      continue;
    }
    const fullPath = path.join(resolved, ent.name);
    let isDirectory = ent.isDirectory();
    let size = 0;
    let modifiedAt = Date.now();
    try {
      const st = await fs.promises.stat(fullPath);
      isDirectory = st.isDirectory();
      size = isDirectory ? 0 : st.size;
      modifiedAt = st.mtimeMs || Date.now();
    } catch {
      // Locked OS entry or symlink target inaccessible
      if (ent.isSymbolicLink()) continue;
    }
    const ext = path.extname(ent.name).toLowerCase();
    items.push({
      name: ent.name,
      path: fullPath,
      isDirectory,
      size,
      modifiedAt,
      mimeType: isDirectory
        ? 'inode/directory'
        : MIME_TYPES[ext] || 'application/octet-stream',
    });
  }
  items.sort((a, b) => {
    if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
    return a.name.localeCompare(b.name, 'fr');
  });
  return {
    path: resolved,
    parentPath: getDesktopParentPath(resolved),
    items,
  };
}

function startWindowsWifiShareServer(port = LAN_SHARE_PORT) {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      const hostnameLabel = `Pivot (${os.hostname()})`;
      const corsHeaders = {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, X-File-Name',
        Server: 'Pivot-WiFi-Share/1.0',
        'X-Pivot-Device': hostnameLabel,
        'Cache-Control': 'no-store',
      };

      if (req.method === 'OPTIONS') {
        res.writeHead(204, corsHeaders);
        res.end();
        return;
      }

      try {
        const reqUrl = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
        const reqPath = reqUrl.pathname;
        const accept = String(req.headers.accept || '').toLowerCase();
        const ifaces = getLocalNetworkInterfaces();
        const hostHeader = req.headers.host || `${ifaces[0]?.ip || '127.0.0.1'}:${wifiShareActivePort}`;
        const baseUrl = `http://${hostHeader}`;

        if (req.method === 'POST' || req.method === 'PUT') {
          const xFileHeader = req.headers['x-file-name'];
          let rawName = xFileHeader ? decodeURIComponent(String(xFileHeader)) : '';
          if (!rawName) rawName = reqUrl.searchParams.get('name') || '';
          if (!rawName && reqPath.length > 1 && reqPath !== '/upload') {
            rawName = decodeURIComponent(reqPath.slice(reqPath.lastIndexOf('/') + 1));
          }
          const safeName = path.basename(rawName || `transfert-${Date.now()}.bin`);
          const bytes = await readRequestBody(req, 64 * 1024 * 1024);
          const downloadsDir = path.join(os.homedir(), 'Downloads');
          const destDir = fs.existsSync(downloadsDir) ? downloadsDir : os.homedir();
          fs.writeFileSync(path.join(destDir, safeName), bytes);
          refreshWindowsSharedIndex();
          res.writeHead(200, {
            ...corsHeaders,
            'Content-Type': 'application/json; charset=utf-8',
          });
          res.end(JSON.stringify({ saved: true, name: safeName, size: bytes.length }));
          return;
        }

        if (reqPath === '/' || reqPath === '/index.html') {
          const cats = ['Photos', 'Videos', 'Audio', 'Documents'];
          if (accept.includes('application/json') || reqUrl.searchParams.get('format') === 'json') {
            const payload = cats.map((c) => ({
              name: c,
              url: `${baseUrl}/folder/${c}/`,
              isDirectory: true,
            }));
            res.writeHead(200, {
              ...corsHeaders,
              'Content-Type': 'application/json; charset=utf-8',
            });
            res.end(JSON.stringify(payload));
            return;
          }
          const html = `<!doctype html><html><head><meta charset="utf-8"><title>${hostnameLabel}</title></head><body><h2>${hostnameLabel}</h2><ul>${cats
            .map((c) => `<li><a href="/folder/${c}/">${c}/</a></li>`)
            .join('')}</ul></body></html>`;
          res.writeHead(200, { ...corsHeaders, 'Content-Type': 'text/html; charset=utf-8' });
          res.end(html);
          return;
        }

        if (winSharedFileIndex.size === 0) {
          refreshWindowsSharedIndex();
        }

        if (reqPath.startsWith('/file/')) {
          const id = decodeURIComponent(reqPath.slice(6));
          const meta = winSharedFileIndex.get(id);
          if (!meta || !fs.existsSync(meta.fullPath)) {
            res.writeHead(404, { ...corsHeaders, 'Content-Type': 'text/plain' });
            res.end('Not found');
            return;
          }
          if (req.method === 'DELETE') {
            fs.unlinkSync(meta.fullPath);
            winSharedFileIndex.delete(id);
            res.writeHead(200, {
              ...corsHeaders,
              'Content-Type': 'application/json; charset=utf-8',
            });
            res.end(JSON.stringify({ deleted: true }));
            return;
          }
          res.writeHead(200, {
            ...corsHeaders,
            'Content-Type': meta.mimeType || 'application/octet-stream',
            'Content-Length': String(fs.statSync(meta.fullPath).size),
          });
          fs.createReadStream(meta.fullPath).pipe(res);
          return;
        }



        if (reqPath.startsWith('/folder/')) {
          refreshWindowsSharedIndex();
          const cat = reqPath.slice(8).replace(/\/+$/, '').toLowerCase();
          const out = [];
          for (const item of winSharedFileIndex.values()) {
            const match =
              (cat === 'photos' && item.kind === 'image') ||
              (cat === 'videos' && item.kind === 'video') ||
              (cat === 'audio' && item.kind === 'audio') ||
              (cat === 'documents' &&
                (item.kind === 'pdf' ||
                  item.kind === 'word' ||
                  item.kind === 'document' ||
                  item.kind === 'archive'));
            if (!match) continue;
            out.push({
              name: item.name,
              url: `${baseUrl}/file/${encodeURIComponent(item.id)}`,
              isDirectory: false,
              size: item.size,
            });
          }
          res.writeHead(200, {
            ...corsHeaders,
            'Content-Type': 'application/json; charset=utf-8',
          });
          res.end(JSON.stringify(out));
          return;
        }

        res.writeHead(404, { ...corsHeaders, 'Content-Type': 'text/plain' });
        res.end('Not found');
      } catch (err) {
        res.writeHead(500, { ...corsHeaders, 'Content-Type': 'text/plain' });
        res.end(err instanceof Error ? err.message : 'Server error');
      }
    });

    server.once('error', () => {
      // Fallback gracefully if port 8765 is already bound
      const fallback = server.listen(0, '0.0.0.0', () => {
        const addr = fallback.address();
        wifiShareActivePort = addr && typeof addr === 'object' ? addr.port : port;
        resolve(fallback);
      });
      fallback.once('error', () => resolve(null));
    });

    server.listen(port, '0.0.0.0', () => {
      wifiShareActivePort = port;
      refreshWindowsSharedIndex();
      resolve(server);
    });
  });
}

function startStaticServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      try {
        const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
        let pathname = decodeURIComponent(reqUrl.pathname || '/');

        // Local Desktop Bridge Routes (only reachable on 127.0.0.1)
        if (pathname === '/__pivot_desktop/network-info') {
          const preferredIp = await getPrimaryOutboundIpv4();
          const ifaces = getLocalNetworkInterfaces(preferredIp);
          const primary = ifaces[0] || null;
          sendJson(res, 200, {
            localIp: primary ? primary.ip : preferredIp || null,
            subnet: primary
              ? primary.subnet
              : preferredIp
              ? preferredIp.split('.').slice(0, 3).join('.')
              : null,
            interfaces: ifaces,
            hostname: os.hostname(),
            shareRunning: Boolean(wifiShareServer),
            sharePort: wifiShareActivePort,
          });
          return;
        }

        if (pathname === '/__pivot_desktop/probe') {
          const host = reqUrl.searchParams.get('host') || '';
          const port = Number.parseInt(reqUrl.searchParams.get('port') || '0', 10);
          const timeoutMs = Number.parseInt(reqUrl.searchParams.get('timeoutMs') || '700', 10);
          const protocolHint = reqUrl.searchParams.get('protocol') || undefined;
          if (!host || !port) {
            sendJson(res, 200, { hit: null });
            return;
          }
          const hit = await probeSingleEndpoint(host, port, timeoutMs, protocolHint);
          sendJson(res, 200, { hit });
          return;
        }

        if (pathname === '/__pivot_desktop/discover-lan') {
          await handleDiscoverLanStream(req, res);
          return;
        }

        if (pathname === '/__pivot_desktop/http-proxy' && req.method === 'POST') {
          const raw = await readRequestBody(req);
          const payload = JSON.parse(raw.toString('utf8'));
          const proxyRes = await handleDesktopHttpProxy(payload);
          sendJson(res, 200, proxyRes);
          return;
        }

        if (pathname === '/__pivot_desktop/drives') {
          const drives = await getDesktopStorageDrives();
          sendJson(res, 200, { drives });
          return;
        }

        if (pathname === '/__pivot_desktop/fs/list') {
          const targetPath = reqUrl.searchParams.get('path') || '';
          if (!targetPath) {
            sendJson(res, 400, { error: 'Chemin requis.' });
            return;
          }
          try {
            const listing = await listDesktopDirectory(targetPath);
            sendJson(res, 200, listing);
          } catch (err) {
            sendJson(res, 400, {
              error: err instanceof Error ? err.message : 'Dossier inaccessible.',
            });
          }
          return;
        }

        if (pathname === '/__pivot_desktop/fs/read') {
          const rawPath = reqUrl.searchParams.get('path') || '';
          const targetPath = rawPath ? normalizeDesktopPath(rawPath) : '';
          if (!targetPath || !fs.existsSync(targetPath)) {
            res.writeHead(404);
            res.end('Not Found');
            return;
          }
          const stat = fs.statSync(targetPath);
          const ext = path.extname(targetPath).toLowerCase();
          res.writeHead(200, {
            'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
            'Content-Length': String(stat.size),
            'Cache-Control': 'no-store',
          });
          fs.createReadStream(targetPath).pipe(res);
          return;
        }

        if (pathname === '/__pivot_desktop/fs/write' && req.method === 'POST') {
          const raw = await readRequestBody(req, 128 * 1024 * 1024);
          const payload = JSON.parse(raw.toString('utf8'));
          const targetPath = payload.path;
          if (!targetPath) {
            sendJson(res, 400, { error: 'Chemin fichier requis.' });
            return;
          }
          const bytes = Buffer.from(payload.dataBase64 || '', 'base64');
          await fs.promises.writeFile(normalizeDesktopPath(targetPath), bytes);
          sendJson(res, 200, { saved: true, size: bytes.length });
          return;
        }

        if (pathname === '/__pivot_desktop/fs/mkdir' && req.method === 'POST') {
          const raw = await readRequestBody(req);
          const payload = JSON.parse(raw.toString('utf8'));
          if (!payload.path) {
            sendJson(res, 400, { error: 'Chemin dossier requis.' });
            return;
          }
          await fs.promises.mkdir(normalizeDesktopPath(payload.path), { recursive: true });
          sendJson(res, 200, { created: true });
          return;
        }

        if (pathname === '/__pivot_desktop/fs/rename' && req.method === 'POST') {
          const raw = await readRequestBody(req);
          const payload = JSON.parse(raw.toString('utf8'));
          if (!payload.fromPath || !payload.toPath) {
            sendJson(res, 400, { error: 'Chemins source et destination requis.' });
            return;
          }
          await fs.promises.rename(
            normalizeDesktopPath(payload.fromPath),
            normalizeDesktopPath(payload.toPath)
          );
          sendJson(res, 200, { renamed: true });
          return;
        }

        if (pathname === '/__pivot_desktop/fs/delete' && req.method === 'POST') {
          const raw = await readRequestBody(req);
          const payload = JSON.parse(raw.toString('utf8'));
          if (!payload.path) {
            sendJson(res, 400, { error: 'Chemin requis.' });
            return;
          }
          const absPath = normalizeDesktopPath(payload.path);
          try {
            await shell.trashItem(absPath);
          } catch {
            if (payload.isDirectory) {
              await fs.promises.rm(absPath, { recursive: true, force: true });
            } else {
              await fs.promises.unlink(absPath);
            }
          }
          sendJson(res, 200, { deleted: true });
          return;
        }

        if (pathname === '/__pivot_desktop/smb' && req.method === 'POST') {
          const raw = await readRequestBody(req);
          const payload = JSON.parse(raw.toString('utf8'));
          try {
            const smbRes = await handleDesktopSmbRequest(payload);
            sendJson(res, 200, smbRes);
          } catch (err) {
            sendJson(res, 400, {
              error: err instanceof Error ? err.message : 'Erreur SMB Windows',
            });
          }
          return;
        }

        if (pathname === '/') pathname = '/index.html';

        const safeRelative = path.normalize(pathname).replace(/^([/\\])+/, '');
        let targetPath = path.join(DIST_DIR, safeRelative);

        if (!targetPath.startsWith(DIST_DIR)) {
          res.writeHead(403);
          res.end('Forbidden');
          return;
        }

        if (!fs.existsSync(targetPath) || fs.statSync(targetPath).isDirectory()) {
          if (!path.extname(pathname)) {
            targetPath = path.join(DIST_DIR, 'index.html');
          } else {
            res.writeHead(404);
            res.end('Not Found');
            return;
          }
        }

        const ext = path.extname(targetPath).toLowerCase();
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'Cache-Control': 'no-store',
        });
        fs.createReadStream(targetPath).pipe(res);
      } catch (err) {
        sendJson(res, 500, {
          error: err instanceof Error ? err.message : 'Internal Server Error',
        });
      }
    });

    server.once('error', (err) => {
      if (err && err.code === 'EADDRINUSE') {
        const fallback = server.listen(0, '127.0.0.1', () => {
          const addr = fallback.address();
          resolve({ server: fallback, port: addr.port });
        });
      } else {
        reject(err);
      }
    });

    server.listen(FIXED_PORT, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

function resolveWindowIcon() {
  const candidates = [
    path.join(__dirname, '..', 'build', 'icon.ico'),
    path.join(DIST_DIR, 'pivot-icon.png'),
    path.join(__dirname, '..', 'public', 'pivot-icon.png'),
  ];
  return candidates.find((p) => fs.existsSync(p));
}

async function createWindow() {
  const started = await startStaticServer();
  staticServer = started.server;
  wifiShareServer = await startWindowsWifiShareServer(LAN_SHARE_PORT);
  const appUrl = `http://127.0.0.1:${started.port}`;

  mainWindow = new BrowserWindow({
    width: 1220,
    height: 820,
    minWidth: 820,
    minHeight: 560,
    title: 'Pivot — Gestionnaire de fichiers, PDF & Docs',
    icon: resolveWindowIcon(),
    autoHideMenuBar: true,
    backgroundColor: '#F8FAFC',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url) && !url.startsWith(appUrl)) {
      void shell.openExternal(url);
      return { action: 'deny' };
    }
    return { action: 'allow' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (/^https?:\/\//i.test(url) && !url.startsWith(appUrl)) {
      event.preventDefault();
      void shell.openExternal(url);
    }
  });

  await mainWindow.loadURL(appUrl);
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    void createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        void createWindow();
      }
    });
  });
}

app.on('window-all-closed', () => {
  if (wifiShareServer) {
    wifiShareServer.close();
    wifiShareServer = null;
  }
  if (staticServer) {
    staticServer.close();
    staticServer = null;
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
