const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const dgram = require('node:dgram');
const dns = require('node:dns');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { execFile, spawn } = require('node:child_process');

const LAN_SHARE_PORT = 8765;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.srt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.heic': 'image/heic',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.ts': 'video/mp2t',
  '.m2ts': 'video/mp2t',
  '.mts': 'video/mp2t',
  '.wmv': 'video/x-ms-wmv',
  '.flv': 'video/x-flv',
  '.f4v': 'video/x-flv',
  '.mpg': 'video/mpeg',
  '.mpeg': 'video/mpeg',
  '.vob': 'video/mpeg',
  '.ogv': 'video/ogg',
  '.3gp': 'video/3gpp',
  '.h265': 'application/octet-stream',
  '.hevc': 'application/octet-stream',
  '.divx': 'video/x-msvideo',
  '.asf': 'video/x-ms-asf',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.wave': 'audio/wav',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
  '.m4b': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/opus',
  '.aiff': 'audio/aiff',
  '.aif': 'audio/aiff',
  '.wma': 'audio/x-ms-wma',
  '.zip': 'application/zip',
  '.rar': 'application/vnd.rar',
  '.7z': 'application/x-7z-compressed',
  '.tar': 'application/x-tar',
  '.gz': 'application/gzip',
  '.apk': 'application/vnd.android.package-archive',
  '.torrent': 'application/x-bittorrent',
};

const winSharedFileIndex = new Map();

let drivesInFlightPromise = null;
let cachedDrivesResult = null;
let cachedDrivesTimestamp = 0;
const DRIVES_CACHE_TTL_MS = 12000;

let mtpDrivesInFlightPromise = null;
let cachedMtpDrivesResult = null;
let cachedMtpDrivesTimestamp = 0;
const MTP_DRIVES_CACHE_TTL_MS = 5000;
const MTP_EMPTY_CACHE_TTL_MS = 1000;
const mtpReadTempCache = new Map();

let libraryScanInFlightPromise = null;
let cachedLibraryScanResult = null;
let cachedLibraryScanTimestamp = 0;
let libraryScanGeneration = 0;
const LIBRARY_SCAN_CACHE_TTL_MS = 5000;

function invalidateDesktopLibraryCache() {
  libraryScanGeneration += 1;
  cachedLibraryScanResult = null;
  cachedLibraryScanTimestamp = 0;
}

function removePathsFromWinSharedIndex(targetPaths, isDirectory = true) {
  const list = Array.isArray(targetPaths) ? targetPaths : [targetPaths];
  const norms = list
    .filter((p) => typeof p === 'string' && p.trim())
    .map((p) => path.resolve(p).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase());
  if (norms.length === 0 || winSharedFileIndex.size === 0) return;

  for (const [id, meta] of winSharedFileIndex.entries()) {
    const raw = meta && meta.fullPath;
    if (!raw) continue;
    const norm = path.resolve(raw).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
    for (const target of norms) {
      if (norm === target || (isDirectory && norm.startsWith(`${target}/`))) {
        winSharedFileIndex.delete(id);
        break;
      }
    }
  }
}

function invalidateMtpTempCache(mtpPath) {
  if (!mtpPath) return;
  const key = normalizeMtpPath(mtpPath).toLowerCase();
  const entry = mtpReadTempCache.get(key);
  if (entry) {
    mtpReadTempCache.delete(key);
    try {
      fs.rmSync(entry.tempDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup error
    }
  }
}

async function mapWithConcurrency(items, limit, worker) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const results = new Array(items.length);
  let cursor = 0;
  const count = Math.min(limit, items.length);
  const runners = Array.from({ length: count }, async () => {
    while (true) {
      const idx = cursor;
      cursor += 1;
      if (idx >= items.length) break;
      results[idx] = await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
  return results;
}

function getWindowsExecutable(relPath, fallbackName) {
  const sysRoot = process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows';
  const full = path.join(sysRoot, relPath);
  try {
    if (fs.existsSync(full)) return full;
  } catch {
    // Ignore
  }
  return fallbackName;
}

function getPowershellExe() {
  return getWindowsExecutable(
    path.join('System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    'powershell.exe'
  );
}

function getArpExe() {
  return getWindowsExecutable(path.join('System32', 'arp.exe'), 'arp');
}

function getNetExe() {
  return getWindowsExecutable(path.join('System32', 'net.exe'), 'net');
}

function isPrivateIpv4(ip) {
  const parts = String(ip || '')
    .split('.')
    .map((n) => Number.parseInt(n, 10));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b] = parts;
  if (a === 127 || (a === 169 && b === 254)) return false;
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

function isCgnatOrTunnelIpv4(ip) {
  const parts = String(ip || '')
    .split('.')
    .map((n) => Number.parseInt(n, 10));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return false;
  return parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127;
}

function sanitizeDesktopRemoteHost(rawHost) {
  let cleaned = String(rawHost || '').trim();
  if (!cleaned) return '';
  if (cleaned.startsWith('\\\\') || (cleaned.startsWith('//') && !cleaned.startsWith('///'))) {
    cleaned = cleaned.replace(/^[\\/]+/, '').replace(/\\/g, '/');
    const slash = cleaned.indexOf('/');
    if (slash >= 0) cleaned = cleaned.slice(0, slash);
  } else {
    cleaned = cleaned.replace(/^(smb|cifs|ftp|ftps|sftp|https?):\/\//i, '');
    const slash = cleaned.indexOf('/');
    if (slash >= 0) cleaned = cleaned.slice(0, slash);
  }
  const bracketed = cleaned.match(/^\[([^\]]+)\](?::\d+)?$/);
  if (bracketed) return bracketed[1].trim();
  const colon = cleaned.lastIndexOf(':');
  if (colon > 0 && /^\d+$/.test(cleaned.slice(colon + 1))) {
    cleaned = cleaned.slice(0, colon);
  }
  return cleaned.trim();
}

async function discoverTailscalePeers() {
  const bins = process.platform === 'win32'
    ? ['tailscale', 'C:\\Program Files\\Tailscale\\tailscale.exe']
    : ['tailscale'];
  for (const bin of bins) {
    try {
      const { stdout } = await runExecFile(bin, ['status', '--json'], 1500);
      const parsed = JSON.parse(stdout || '{}');
      const peers = [];
      const peerMap = parsed && parsed.Peer && typeof parsed.Peer === 'object' ? parsed.Peer : {};
      for (const peer of Object.values(peerMap)) {
        if (!peer || peer.Online === false) continue;
        const ips = Array.isArray(peer.TailscaleIPs) ? peer.TailscaleIPs : [];
        const ipv4 = ips.find((ip) => isCgnatOrTunnelIpv4(ip));
        if (!ipv4) continue;
        const dnsName = String(peer.DNSName || '').replace(/\.+$/, '');
        const shortDns = dnsName ? dnsName.split('.')[0] : '';
        const displayName = String(peer.HostName || shortDns || ipv4).trim();
        peers.push({
          ip: ipv4,
          name: displayName,
          dnsName: dnsName || null,
        });
      }
      return peers;
    } catch {
      // Try next binary path or fail silently if Tailscale CLI is absent
    }
  }
  return [];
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
    lower.includes('bluetooth') ||
    lower.includes('wi-fi direct') ||
    lower.includes('wifi direct') ||
    lower.includes('virtual') ||
    lower.includes('teredo') ||
    lower.includes('isatap') ||
    lower.includes('6to4') ||
    lower.includes('miniport') ||
    lower.includes('hosted network') ||
    lower.includes('local area connection*') ||
    lower.includes('connexion au réseau local*') ||
    lower.includes('connexion au reseau local*')
  );
}

function isMobileHotspotSubnet(ip) {
  return String(ip || '').startsWith('192.168.137.');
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
      const validLan = isPrivateIpv4(addr.address) || isCgnatOrTunnelIpv4(addr.address);
      if (!validLan) continue;

      const lower = ifaceName.toLowerCase();
      const hotspotAdapter =
        lower.includes('hosted network') ||
        lower.includes('local area connection*') ||
        lower.includes('connexion au réseau local*') ||
        lower.includes('connexion au reseau local*') ||
        isMobileHotspotSubnet(addr.address);
      const wireless =
        lower.includes('wi-fi') ||
        lower.includes('wifi') ||
        lower.includes('wlan') ||
        lower.includes('wireless') ||
        lower.includes('sans fil') ||
        hotspotAdapter;
      const virtual =
        isVirtualAdapterName(ifaceName) ||
        isMobileHotspotSubnet(addr.address) ||
        isCgnatOrTunnelIpv4(addr.address);
      const isWifiOrEth =
        !virtual &&
        (wireless ||
          lower.includes('ethernet') ||
          lower.includes('eth') ||
          lower.includes('en0') ||
          lower.includes('en1') ||
          lower.includes('réseau local') ||
          lower.includes('reseau local') ||
          lower.includes('local area'));

      let score = 0;
      if (preferredIp && addr.address === preferredIp && !virtual) score += 100;
      if (!virtual) score += 45;
      if (isWifiOrEth) score += 25;
      if (lower.includes('wi-fi') || lower.includes('wifi') || lower.includes('wlan')) score += 8;
      if (addr.address.startsWith('192.168.') && !isMobileHotspotSubnet(addr.address)) score += 14;
      else if (addr.address.startsWith('10.')) score += 8;
      else if (addr.address.startsWith('172.')) score += 6;

      candidates.push({
        ifaceName,
        ip: addr.address,
        subnet: addr.address.split('.').slice(0, 3).join('.'),
        virtual,
        wireless,
        score,
      });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates;
}

function runExecFile(cmd, args, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    execFile(
      cmd,
      args,
      { windowsHide: true, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          const msg = String(stderr || stdout || err.message || '');
          const e = new Error(msg);
          e.code = err.code;
          reject(e);
          return;
        }
        resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
      }
    );
  });
}

function runPowerShellScript(scriptText, timeoutMs = 6000) {
  const encoded = Buffer.from(scriptText, 'utf16le').toString('base64');
  return runExecFile(
    getPowershellExe(),
    [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-EncodedCommand',
      encoded,
    ],
    timeoutMs
  );
}

function runPowerShellStaScript(scriptText, timeoutMs = 15000) {
  const encoded = Buffer.from(scriptText, 'utf16le').toString('base64');
  return runExecFile(
    getPowershellExe(),
    [
      '-NoProfile',
      '-NonInteractive',
      '-Sta',
      '-ExecutionPolicy',
      'Bypass',
      '-EncodedCommand',
      encoded,
    ],
    timeoutMs
  );
}

function parseJsonFromStdout(raw) {
  const cleaned = String(raw || '')
    .replace(/^\uFEFF/, '')
    .trim();
  if (!cleaned) return null;
  try {
    return JSON.parse(cleaned);
  } catch {
    const arrIdx = cleaned.indexOf('[');
    const objIdx = cleaned.indexOf('{');
    const startIdx =
      arrIdx >= 0 && objIdx >= 0
        ? Math.min(arrIdx, objIdx)
        : Math.max(arrIdx, objIdx);
    if (startIdx >= 0) {
      return JSON.parse(cleaned.slice(startIdx));
    }
    throw new Error('Invalid JSON output');
  }
}

async function getArpDiscoveryData(ownIps) {
  const neighborIps = [];
  const interfaceIps = [];
  const macByIp = new Map();
  const seenNeighbors = new Set();
  const seenInterfaces = new Set();

  const recordNeighbor = (ip, mac) => {
    const parts = String(ip || '').split('.');
    const lastOctet = Number.parseInt(parts[3], 10);
    const normMac = mac ? String(mac).trim().toLowerCase().replace(/:/g, '-') : '';
    if (
      normMac &&
      (normMac === 'ff-ff-ff-ff-ff-ff' || normMac === '00-00-00-00-00-00')
    ) {
      return;
    }
    if (
      isPrivateIpv4(ip) &&
      lastOctet > 0 &&
      lastOctet < 255 &&
      !ownIps.has(ip)
    ) {
      if (normMac && /^[0-9a-f]{2}(-[0-9a-f]{2}){5}$/.test(normMac)) {
        macByIp.set(ip, normMac.toUpperCase());
      }
      if (!seenNeighbors.has(ip)) {
        seenNeighbors.add(ip);
        neighborIps.push(ip);
      }
    }
  };

  try {
    const { stdout } = await runExecFile(getArpExe(), ['-a'], 3500);
    const lines = String(stdout || '').split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const ifaceMatch = trimmed.match(/^(?:interface|adresse\s+ip)\s*:?\s*(\d{1,3}(?:\.\d{1,3}){3})/i);
      if (ifaceMatch) {
        const ip = ifaceMatch[1];
        if (isPrivateIpv4(ip) && !seenInterfaces.has(ip)) {
          seenInterfaces.add(ip);
          interfaceIps.push(ip);
        }
        continue;
      }
      const entryMatch = trimmed.match(
        /^(\d{1,3}(?:\.\d{1,3}){3})\s+([0-9a-f]{2}(?:[:-][0-9a-f]{2}){5})?/i
      );
      if (entryMatch) {
        recordNeighbor(entryMatch[1], entryMatch[2]);
      }
    }
  } catch {
    // Ignore arp.exe failures
  }

  if (process.platform === 'win32') {
    try {
      const psScript = [
        "$ErrorActionPreference='SilentlyContinue';",
        '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8;',
        "$rows=@(Get-NetNeighbor -AddressFamily IPv4 | Where-Object { $st=[string]$_.State; $st -ne 'Unreachable' -and $st -ne 'Incomplete' -and $st -ne 'Permanent' -and $st -ne '0' -and $st -ne '1' -and $st -ne '6' } | ForEach-Object { [PSCustomObject]@{ ip=[string]$_.IPAddress; mac=[string]$_.LinkLayerAddress } });",
        'ConvertTo-Json -InputObject @($rows) -Compress',
      ].join('\n');
      const { stdout } = await runPowerShellScript(psScript, 5000);
      const parsed = parseJsonFromStdout(stdout);
      const rows = Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
      for (const row of rows) {
        if (row && row.ip) {
          recordNeighbor(String(row.ip), row.mac ? String(row.mac) : '');
        }
      }
    } catch {
      // Ignore Get-NetNeighbor failures
    }
  }

  return { neighborIps, interfaceIps, macByIp };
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
  if (process.platform !== 'win32') return [];
  const results = [];
  try {
    const { stdout } = await runExecFile(getNetExe(), ['view'], 3800);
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
        const ip = await dnsLookupIpv4(compName, 1200);
        if (ip && !ownIps.has(ip)) {
          results.push({ name: compName, ip });
        }
      })
    );
  } catch {
    // Ignore if Computer Browser is disabled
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
  header.writeUInt16BE(0, 0);
  header.writeUInt16BE(0, 2);
  header.writeUInt16BE(serviceNames.length, 4);
  const chunks = [header];
  for (const svc of serviceNames) {
    chunks.push(encodeDnsName(svc));
    const qTail = Buffer.alloc(4);
    qTail.writeUInt16BE(12, 0);
    qTail.writeUInt16BE(0x8001, 2);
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
  const hostHints = [];
  const aMap = new Map();
  if (!buf || buf.length < 12) return { ips, srvs, hostHints };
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
          const cleanHost = rr.name.replace(/\.local\.?$/i, '').trim();
          if (cleanHost) {
            hostHints.push({ ip, name: cleanHost });
          }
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
  return { ips, srvs, hostHints };
}

function classifyExtKind(fileName) {
  const ext = path.extname(fileName).toLowerCase();
  if (['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.heic'].includes(ext)) return 'image';
  if (['.mp4', '.mkv', '.avi', '.mov', '.webm', '.m4v'].includes(ext)) return 'video';
  if (['.mp3', '.wav', '.wave', '.flac', '.m4a', '.m4b', '.aac', '.ogg', '.oga', '.opus', '.aiff', '.aif', '.wma', '.mid', '.midi', '.amr'].includes(ext)) return 'audio';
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
      if (
        ent.name.startsWith('.') ||
        (!ent.isDirectory() && ent.name.toLowerCase().endsWith('.ini'))
      ) {
        continue;
      }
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

const DESKTOP_LIBRARY_SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  '.svn',
  '.venv',
  'venv',
  '__pycache__',
  'appdata',
  '$recycle.bin',
  'system volume information',
  'dist',
  'build',
]);

function getDesktopUserFolders() {
  const home = os.homedir();
  const defs = [
    { key: 'music', dir: 'Music', label: 'Musique' },
    { key: 'downloads', dir: 'Downloads', label: 'Téléchargements' },
    { key: 'desktop', dir: 'Desktop', label: 'Bureau' },
    { key: 'documents', dir: 'Documents', label: 'Documents' },
    { key: 'pictures', dir: 'Pictures', label: 'Images' },
    { key: 'videos', dir: 'Videos', label: 'Vidéos' },
  ];
  const out = [];
  for (const d of defs) {
    const fullPath = path.join(home, d.dir);
    try {
      if (fs.existsSync(fullPath) && fs.statSync(fullPath).isDirectory()) {
        out.push({ key: d.key, label: d.label, path: fullPath });
      }
    } catch {
      // Ignore inaccessible folder
    }
  }
  return out;
}

async function getDesktopSharedFolders() {
  if (process.platform !== 'win32') return [];
  const output = await execPowerShellEncoded(
    "$ErrorActionPreference = 'Stop'; $shares = @(Get-CimInstance -ClassName Win32_Share | Where-Object { $_.Type -eq 0 -and $_.Name -notlike '*$' -and $_.Path } | Select-Object Name, Path); ConvertTo-Json -InputObject $shares -Compress"
  );
  if (!output) return [];
  let shares;
  try {
    shares = JSON.parse(output);
  } catch {
    throw new Error('Impossible de lire la liste des dossiers partagés Windows.');
  }
  const entries = Array.isArray(shares) ? shares : [shares];
  return entries
    .filter((share) => typeof share?.Name === 'string' && typeof share?.Path === 'string')
    .map((share) => ({
      key: share.Name,
      label: share.Name,
      path: share.Path,
    }))
    .sort((a, b) => a.label.localeCompare(b.label, 'fr'));
}

async function scanDesktopSharedAudioFolder(sharedPath) {
  const requestedPath = normalizeDesktopPath(sharedPath);
  const shares = await getDesktopSharedFolders();
  const share = shares.find(
    (item) => normalizeDesktopPath(item.path).toLowerCase() === requestedPath.toLowerCase()
  );
  if (!share) {
    throw new Error('Choisissez un dossier Windows activé pour le partage.');
  }

  const audioFiles = [];
  const seenPaths = new Set();
  const walk = async (dirPath) => {
    let entries;
    try {
      entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || DESKTOP_LIBRARY_SKIP_DIRS.has(entry.name.toLowerCase())) {
        continue;
      }
      const fullPath = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath);
      } else if (entry.isFile() && classifyExtKind(entry.name) === 'audio') {
        const key = fullPath.toLowerCase();
        if (seenPaths.has(key)) continue;
        seenPaths.add(key);
        try {
          const stat = await fs.promises.stat(fullPath);
          const ext = path.extname(entry.name).toLowerCase();
          audioFiles.push({
            path: fullPath,
            name: entry.name,
            parentFolder: path.basename(dirPath),
            size: stat.size,
            mimeType: MIME_TYPES[ext] || 'application/octet-stream',
            modifiedAt: Math.round(stat.mtimeMs || Date.now()),
          });
        } catch {
          // Ignore files removed or made inaccessible during the scan.
        }
      }
    }
  };

  await walk(share.path);
  audioFiles.sort((a, b) => b.modifiedAt - a.modifiedAt);
  return {
    files: audioFiles,
  };
}

async function scanDesktopLibrary(forceRefresh = false) {
  const now = Date.now();
  if (
    !forceRefresh &&
    cachedLibraryScanResult &&
    now - cachedLibraryScanTimestamp < LIBRARY_SCAN_CACHE_TTL_MS
  ) {
    return cachedLibraryScanResult;
  }
  if (!forceRefresh && libraryScanInFlightPromise) {
    return libraryScanInFlightPromise;
  }

  const scanGen = libraryScanGeneration;
  libraryScanInFlightPromise = (async () => {
    const userFolders = getDesktopUserFolders();
    const pendingFiles = [];
    const seenPaths = new Set();

    const walk = async (dirPath, rootKey) => {
      let entries;
      try {
        entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
      } catch {
        return;
      }

      const subDirs = [];
      for (const ent of entries) {
        const name = ent.name;
        const lower = name.toLowerCase();
        if (
          name.startsWith('.') ||
          (!ent.isDirectory() && lower.endsWith('.ini')) ||
          lower === 'thumbs.db'
        ) {
          continue;
        }
        const fullPath = path.join(dirPath, name);
        if (ent.isDirectory()) {
          if (!DESKTOP_LIBRARY_SKIP_DIRS.has(lower)) {
            subDirs.push(fullPath);
          }
        } else if (ent.isFile()) {
          const dedupKey = fullPath.toLowerCase();
          if (seenPaths.has(dedupKey)) continue;
          seenPaths.add(dedupKey);
          pendingFiles.push({
            name,
            fullPath,
            parentFolder: path.basename(dirPath),
            rootKey,
          });
        }
      }

      for (const subDir of subDirs) {
        await walk(subDir, rootKey);
      }
    };

    for (const uf of userFolders) {
      await walk(uf.path, uf.key);
    }

    const statResults = await mapWithConcurrency(pendingFiles, 24, async (item) => {
      try {
        const stat = await fs.promises.stat(item.fullPath);
        const ext = path.extname(item.name).toLowerCase();
        return {
          id: `win-${Buffer.from(item.fullPath, 'utf8').toString('base64url')}`,
          name: item.name,
          path: item.fullPath,
          parentFolder: item.parentFolder,
          rootKey: item.rootKey,
          kind: classifyExtKind(item.name),
          size: stat.size,
          mimeType: MIME_TYPES[ext] || 'application/octet-stream',
          modifiedAt: Math.round(stat.mtimeMs || Date.now()),
        };
      } catch {
        return null;
      }
    });

    const files = statResults.filter(Boolean);
    files.sort((a, b) => b.modifiedAt - a.modifiedAt);
    const result = {
      userFolders,
      files,
      total: files.length,
    };
    if (scanGen === libraryScanGeneration) {
      cachedLibraryScanResult = result;
      cachedLibraryScanTimestamp = Date.now();
    }
    return result;
  })().finally(() => {
    libraryScanInFlightPromise = null;
  });

  return libraryScanInFlightPromise;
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

function probeTcpSocketDetailed(host, port, timeoutMs = 650) {
  return new Promise((resolve) => {
    const start = Date.now();
    const socket = new net.Socket();
    let finished = false;
    const done = (status) => {
      if (finished) return;
      finished = true;
      try {
        socket.destroy();
      } catch {
        // Ignore
      }
      resolve({
        status,
        latencyMs: Math.max(1, Date.now() - start),
      });
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done('open'));
    socket.once('timeout', () => done('timeout'));
    socket.once('error', (err) => {
      const code = err && err.code ? String(err.code).toUpperCase() : '';
      if (code === 'ECONNREFUSED') {
        done('refused');
      } else {
        done('timeout');
      }
    });
    try {
      socket.connect(port, host);
    } catch {
      done('timeout');
    }
  });
}

async function probeTcpSocket(host, port, timeoutMs = 650) {
  const res = await probeTcpSocketDetailed(host, port, timeoutMs);
  return res.status === 'open' ? res.latencyMs : null;
}

function probeFtpBanner(host, port, timeoutMs = 600) {
  return new Promise((resolve) => {
    const start = Date.now();
    const socket = new net.Socket();
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      try {
        socket.destroy();
      } catch {
        // Ignore
      }
      resolve(ok ? Math.max(1, Date.now() - start) : null);
    };
    socket.setTimeout(timeoutMs);
    socket.on('data', (chunk) => {
      const text = chunk.toString('utf8').trim();
      if (text.startsWith('220') || text.toLowerCase().includes('ftp')) {
        finish(true);
      } else {
        finish(false);
      }
    });
    socket.on('timeout', () => finish(false));
    socket.on('error', () => finish(false));
    socket.on('close', () => finish(false));
    try {
      socket.connect(port, host);
    } catch {
      finish(false);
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
        const status = res.statusCode || 200;
        const chunks = [];
        let readBytes = 0;
        res.on('data', (c) => {
          if (readBytes < 1024) {
            chunks.push(c);
            readBytes += c.length;
          }
        });
        res.on('end', () => {
          if (status >= 500) {
            finish(null);
            return;
          }
          const latencyMs = Math.max(1, Date.now() - start);
          const headers = res.headers || {};
          const pivotDevice = headers['x-pivot-device'];
          const dav = headers['dav'];
          const server = headers['server'];
          const contentType = String(headers['content-type'] || '').toLowerCase();
          const bodySample = Buffer.concat(chunks).toString('utf8').toLowerCase();
          const isVerifiedShare =
            Boolean(pivotDevice) ||
            Boolean(dav) ||
            status === 207 ||
            contentType.includes('application/json') ||
            bodySample.includes('"pivot"') ||
            bodySample.includes('"sharename"') ||
            bodySample.includes('<title>index of') ||
            bodySample.includes('synology') ||
            bodySample.includes('qnap') ||
            bodySample.includes('webdav');
          finish({
            status,
            latencyMs,
            pivotDevice: Array.isArray(pivotDevice) ? pivotDevice[0] : pivotDevice,
            dav: Array.isArray(dav) ? dav[0] : dav,
            server: Array.isArray(server) ? server[0] : server,
            isVerifiedShare,
          });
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

function fetchSmallText(url, timeoutMs = 750) {
  return new Promise((resolve) => {
    try {
      const parsed = new URL(url);
      const mod = parsed.protocol === 'https:' ? https : http;
      let settled = false;
      const finish = (txt) => {
        if (settled) return;
        settled = true;
        resolve(txt);
      };
      const req = mod.request(
        {
          hostname: parsed.hostname,
          port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
          path: `${parsed.pathname}${parsed.search}`,
          method: 'GET',
          timeout: timeoutMs,
          rejectUnauthorized: false,
          headers: { Connection: 'close' },
        },
        (res) => {
          if ((res.statusCode || 500) >= 400) {
            res.resume();
            finish(null);
            return;
          }
          const chunks = [];
          let total = 0;
          res.on('data', (c) => {
            total += c.length;
            if (total <= 32768) chunks.push(c);
          });
          res.on('end', () => finish(Buffer.concat(chunks).toString('utf8')));
        }
      );
      req.setTimeout(timeoutMs, () => {
        req.destroy();
        finish(null);
      });
      req.on('error', () => finish(null));
      req.end();
    } catch {
      resolve(null);
    }
  });
}

function parseSsdpPacketInfo(msgText) {
  const text = String(msgText || '');
  const locMatch = text.match(/^LOCATION:\s*(.+)$/im);
  const srvMatch = text.match(/^SERVER:\s*(.+)$/im);
  const location = locMatch ? locMatch[1].trim() : null;
  const server = srvMatch ? srvMatch[1].trim() : null;
  let port = null;
  if (location) {
    try {
      const u = new URL(location);
      if (u.port) port = Number.parseInt(u.port, 10) || null;
      else if (u.protocol === 'http:') port = 80;
    } catch {
      // Ignore malformed location
    }
  }
  return { location, server, port };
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

function queryNetbiosName(ip, timeoutMs = 450) {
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
  const nb = await queryNetbiosName(ip, 450);
  if (nb) return nb;
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 450);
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

const MOBILE_OUI_VENDORS = {
  // Apple (iPhone / iPad)
  '00-03-93': 'Apple', '00-0A-95': 'Apple', '00-16-CB': 'Apple', '00-17-F2': 'Apple',
  '00-1B-63': 'Apple', '00-1E-52': 'Apple', '00-1F-F3': 'Apple', '00-21-E9': 'Apple',
  '00-23-12': 'Apple', '00-25-00': 'Apple', '00-26-08': 'Apple', '00-26-B0': 'Apple',
  '04-0C-CE': 'Apple', '04-15-52': 'Apple', '0C-74-C2': 'Apple', '10-41-7F': 'Apple',
  '14-10-9F': 'Apple', '18-E7-F4': 'Apple', '1C-AB-A7': 'Apple', '20-78-F0': 'Apple',
  '24-A0-74': 'Apple', '28-CF-E9': 'Apple', '34-15-9E': 'Apple', '38-C9-86': 'Apple',
  '3C-15-C2': 'Apple', '40-30-04': 'Apple', '44-2A-60': 'Apple', '48-60-BC': 'Apple',
  '54-26-96': 'Apple', '5C-96-9D': 'Apple', '60-03-08': 'Apple', '64-20-0C': 'Apple',
  '68-96-7B': 'Apple', '70-CD-60': 'Apple', '78-31-C1': 'Apple', '7C-D1-C3': 'Apple',
  '80-E6-50': 'Apple', '84-38-35': 'Apple', '88-63-DF': 'Apple', '8C-7C-92': 'Apple',
  '90-84-0D': 'Apple', '98-01-A7': 'Apple', 'A4-5E-60': 'Apple', 'AC-87-A3': 'Apple',
  'B8-09-8A': 'Apple', 'BC-52-B7': 'Apple', 'C8-2A-14': 'Apple', 'D0-03-4B': 'Apple',
  'D8-30-62': 'Apple', 'DC-2B-2A': 'Apple', 'E0-F8-47': 'Apple', 'F0-B4-79': 'Apple',
  'F4-F1-5A': 'Apple', 'F8-1E-DF': 'Apple',
  // Samsung Galaxy
  '00-12-47': 'Samsung', '00-15-99': 'Samsung', '00-16-32': 'Samsung', '00-18-AF': 'Samsung',
  '00-1D-25': 'Samsung', '00-21-19': 'Samsung', '00-23-39': 'Samsung', '00-24-54': 'Samsung',
  '08-08-C2': 'Samsung', '0C-14-20': 'Samsung', '10-1D-C0': 'Samsung', '14-49-E0': 'Samsung',
  '18-22-7E': 'Samsung', '1C-5A-3E': 'Samsung', '20-64-32': 'Samsung', '24-4B-81': 'Samsung',
  '28-98-7B': 'Samsung', '30-CD-A7': 'Samsung', '34-23-BA': 'Samsung', '38-AA-3C': 'Samsung',
  '40-0E-85': 'Samsung', '48-44-F7': 'Samsung', '50-CC-F8': 'Samsung', '5C-0A-5B': 'Samsung',
  '60-AF-6D': 'Samsung', '68-EB-AE': 'Samsung', '78-1F-DB': 'Samsung', '84-25-DB': 'Samsung',
  '8C-77-12': 'Samsung', '94-35-0A': 'Samsung', 'A0-82-1F': 'Samsung', 'AC-5F-3E': 'Samsung',
  'B4-3A-28': 'Samsung', 'BC-44-86': 'Samsung', 'C4-73-1E': 'Samsung', 'CC-07-AB': 'Samsung',
  'D0-22-BE': 'Samsung', 'E4-7C-F9': 'Samsung', 'F0-25-B7': 'Samsung', 'FC-A1-3E': 'Samsung',
  // Xiaomi / Redmi / POCO
  '0C-1D-AF': 'Xiaomi', '10-2A-B3': 'Xiaomi', '14-F6-5A': 'Xiaomi', '18-59-36': 'Xiaomi',
  '20-82-C0': 'Xiaomi', '28-6C-07': 'Xiaomi', '34-80-B3': 'Xiaomi', '38-A4-ED': 'Xiaomi',
  '50-64-2B': 'Xiaomi', '58-44-98': 'Xiaomi', '64-09-80': 'Xiaomi', '64-B4-73': 'Xiaomi',
  '74-23-44': 'Xiaomi', '78-11-DC': 'Xiaomi', '8C-BE-BE': 'Xiaomi', '98-FA-E3': 'Xiaomi',
  'A4-50-46': 'Xiaomi', 'B0-E2-35': 'Xiaomi', 'C4-0B-CB': 'Xiaomi', 'D4-97-0B': 'Xiaomi',
  'F0-B4-29': 'Xiaomi', 'F8-A4-5F': 'Xiaomi', 'FC-64-BA': 'Xiaomi',
  // Google Pixel
  '3C-5A-B4': 'Google Pixel', '54-60-09': 'Google Pixel', '6C-AD-F8': 'Google Pixel',
  '94-EB-2C': 'Google Pixel', 'A4-77-33': 'Google Pixel', 'D8-6C-63': 'Google Pixel',
  'F4-F5-D8': 'Google Pixel',
  // Huawei / Honor
  '00-E0-FC': 'Huawei', '04-02-1F': 'Huawei', '10-47-80': 'Huawei', '20-F3-A3': 'Huawei',
  '28-31-52': 'Huawei', '34-6B-D3': 'Huawei', '48-46-FB': 'Huawei', '54-89-98': 'Huawei',
  '60-DE-44': 'Huawei', '70-72-3C': 'Huawei', '80-71-7A': 'Huawei', '88-CE-FA': 'Huawei',
  '9C-28-EF': 'Huawei', 'AC-85-3D': 'Huawei', 'C8-D1-5E': 'Huawei', 'D4-6A-A8': 'Huawei',
  'E0-19-1D': 'Huawei', 'F4-E3-FB': 'Huawei',
  // OnePlus / OPPO / Realme / Motorola
  '1C-48-CE': 'OnePlus', '64-A2-F9': 'OnePlus', '94-65-2D': 'OnePlus', 'C0-EE-FB': 'OnePlus',
  '1C-77-F6': 'OPPO / Realme', '38-29-5A': 'OPPO / Realme', 'A4-3B-FA': 'OPPO / Realme',
  'B8-37-65': 'OPPO / Realme', 'E8-BB-A8': 'OPPO / Realme',
  '14-1A-A3': 'Motorola', '40-78-6A': 'Motorola', '60-BE-B5': 'Motorola', '90-68-C3': 'Motorola',
  'AC-37-43': 'HTC', 'D0-DF-9A': 'Motorola',
};

function identifyMobileVendor(mac) {
  if (!mac) return null;
  const norm = String(mac).trim().toUpperCase().replace(/:/g, '-');
  if (!/^[0-9A-F]{2}(-[0-9A-F]{2}){5}$/.test(norm)) return null;
  const oui = norm.slice(0, 8);
  return MOBILE_OUI_VENDORS[oui] || null;
}

function isLocallyAdministeredMac(mac) {
  if (!mac) return false;
  const clean = String(mac).trim().replace(/[:-]/g, '');
  if (clean.length < 2) return false;
  const firstByte = Number.parseInt(clean.slice(0, 2), 16);
  if (Number.isNaN(firstByte)) return false;
  // Unicast + LAA bit set (Android 10+ & iOS 14+ Wi-Fi randomized MAC)
  return (firstByte & 0x01) === 0 && (firstByte & 0x02) !== 0;
}

function isMobileHostname(name) {
  if (!name) return false;
  return /\b(iphone|ipad|ipod|galaxy|samsung|sm-[a-z0-9]+|pixel|xiaomi|redmi|poco|oneplus|oppo|realme|huawei|honor|android|phone|mobile|itel|tecno|infinix|moto|motorola|vivo|nothing|fairphone|xperia)\b/i.test(
    String(name)
  );
}

function inferDeviceTypeFromName(name) {
  const lower = String(name || '').toLowerCase();
  if (isMobileHostname(lower)) return 'mobile';
  if (/\b(synology|qnap|nas|diskstation|freebox|truenas|openmediavault|asustor)\b/i.test(lower)) {
    return 'nas';
  }
  if (/\b(desktop-|laptop-|win-|pc-|macbook|imac|mac-mini|thinkpad|workstation)\b/i.test(lower)) {
    return 'pc';
  }
  return null;
}

function classifyLanDevice({
  ip,
  mac,
  nameHint,
  mdnsServices = [],
  openMobilePorts = [],
  pivotReply = null,
}) {
  const vendor = identifyMobileVendor(mac);
  const randomizedMac = isLocallyAdministeredMac(mac);
  const svcText = mdnsServices.join(' ').toLowerCase();
  const hasAppleMdns =
    svcText.includes('_apple-mobdev2') ||
    svcText.includes('_companion-link') ||
    svcText.includes('_airplay');
  const hasAndroidMdns =
    svcText.includes('_adb-tls') || svcText.includes('_kdeconnect');
  const hasLockdownd = openMobilePorts.includes(62078);
  const hasAdb = openMobilePorts.includes(5555);
  const hasKde = openMobilePorts.includes(1716);
  const nameLooksMobile = isMobileHostname(nameHint);
  const inferredFromName = inferDeviceTypeFromName(nameHint);
  const isGateway = ip.endsWith('.1') || ip.endsWith('.254');

  if (pivotReply && (pivotReply.deviceType === 'mobile' || isMobileHostname(pivotReply.deviceName))) {
    return {
      deviceType: 'mobile',
      label: pivotReply.deviceName || nameHint || `Mobile Pivot · ${ip}`,
      hint: 'Application Pivot installée (partage fermé)',
    };
  }

  if (hasLockdownd || hasAppleMdns) {
    const cleanName = nameHint || 'iPhone / iPad';
    return {
      deviceType: 'mobile',
      label: cleanName.toLowerCase().includes('iphone') || cleanName.toLowerCase().includes('ipad')
        ? cleanName
        : `${cleanName} · iPhone / iPad`,
      hint: hasLockdownd ? 'iPhone / iPad détecté sur le Wi-Fi (Apple)' : 'Appareil Apple détecté (mDNS)',
    };
  }

  if (hasAdb || hasKde || hasAndroidMdns) {
    const cleanName = nameHint || (vendor ? `Mobile ${vendor}` : 'Mobile Android');
    return {
      deviceType: 'mobile',
      label: cleanName,
      hint: hasAdb
        ? 'Android détecté (ADB Wi-Fi)'
        : hasKde
        ? 'Android détecté (KDE Connect)'
        : 'Mobile Android détecté (mDNS)',
    };
  }

  if (nameLooksMobile) {
    return {
      deviceType: 'mobile',
      label: nameHint,
      hint: vendor ? `Mobile ${vendor} détecté sur le Wi-Fi` : 'Mobile détecté sur le Wi-Fi',
    };
  }

  if (vendor) {
    const label = nameHint || (vendor === 'Apple' ? 'iPhone / Appareil Apple' : `Mobile ${vendor}`);
    return {
      deviceType: 'mobile',
      label,
      hint: `Détecté via réseau Wi-Fi (${vendor})`,
    };
  }

  if (randomizedMac && !isGateway && inferredFromName !== 'pc' && inferredFromName !== 'nas') {
    return {
      deviceType: 'mobile',
      label: nameHint || `Mobile Wi-Fi · ${ip}`,
      hint: 'Mobile détecté (adresse Wi-Fi privée)',
    };
  }

  if (inferredFromName === 'nas') {
    return {
      deviceType: 'nas',
      label: nameHint || `NAS · ${ip}`,
      hint: 'Serveur NAS détecté (SMB/WebDAV fermé)',
    };
  }

  if (inferredFromName === 'pc') {
    return {
      deviceType: 'pc',
      label: nameHint || `PC · ${ip}`,
      hint: 'Ordinateur détecté (partage fermé / pare-feu)',
    };
  }

  return {
    deviceType: 'device',
    label: nameHint || `Appareil Wi-Fi · ${ip}`,
    hint: mac ? 'Détecté sur le réseau Wi-Fi (ARP)' : 'Appareil actif sur le Wi-Fi',
  };
}

async function probeSingleEndpoint(
  host,
  port,
  timeoutMs = 800,
  protocolHint,
  knownTcpLatencyMs = null,
  knownNameHint = null,
  knownDeviceType = null
) {
  const isFtpPort =
    protocolHint === 'FTP' || [21, 2121, 3721, 2221, 9999].includes(port);
  const isRawTcp =
    protocolHint === 'SMB' ||
    isFtpPort ||
    protocolHint === 'SFTP' ||
    [445, 139, 22].includes(port);

  if (isRawTcp) {
    let latencyMs = null;
    if (isFtpPort && protocolHint !== 'FTP') {
      latencyMs = await probeFtpBanner(host, port, Math.max(600, timeoutMs));
    } else {
      latencyMs =
        knownTcpLatencyMs !== null
          ? knownTcpLatencyMs
          : await probeTcpSocket(host, port, timeoutMs);
    }
    if (latencyMs === null) return null;
    const protocol =
      protocolHint ||
      (port === 445 || port === 139 ? 'SMB' : port === 22 ? 'SFTP' : 'FTP');
    let displayHost = knownNameHint || host;
    if (!knownNameHint && /^\d+\.\d+\.\d+\.\d+$/.test(host)) {
      const resolved = await resolveHostDisplayName(host);
      if (resolved) displayHost = resolved;
    }
    const inferredType =
      knownDeviceType ||
      inferDeviceTypeFromName(displayHost) ||
      ([2121, 2221, 3721, 9999].includes(port) ? 'mobile' : protocol === 'SMB' ? 'pc' : 'device');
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
      shareAvailable: true,
      deviceType: inferredType,
    };
  }

  let tcpLatency = knownTcpLatencyMs;
  if (tcpLatency === null) {
    tcpLatency = await probeTcpSocket(host, port, timeoutMs);
    if (tcpLatency === null) return null;
  }

  const httpInfo = await probeHttpHeaders(host, port, Math.max(950, timeoutMs));
  const isPivotSharePort = port >= 8765 && port <= 8773;
  const isDedicatedSharePort = isPivotSharePort || port === 5005 || port === 5006;
  if (!httpInfo) {
    if (!isDedicatedSharePort && !protocolHint) return null;
    const fallbackProtocol = port === 5005 || port === 5006 ? 'WebDAV' : 'Wi-Fi (LAN)';
    let fallbackName =
      isPivotSharePort
        ? `Appareil Pivot · ${host}`
        : port === 5005 || port === 5006
        ? `WebDAV · ${host}`
        : `Partage Wi-Fi · ${host}`;
    if (knownNameHint) {
      fallbackName = `${knownNameHint} (${isPivotSharePort ? 'Pivot' : fallbackProtocol})`;
    } else if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
      const resolved = await resolveHostDisplayName(host);
      if (resolved) {
        fallbackName = `${resolved} (${isPivotSharePort ? 'Pivot' : fallbackProtocol})`;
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
      shareAvailable: true,
      deviceType: knownDeviceType || inferDeviceTypeFromName(fallbackName) || (isPivotSharePort ? 'mobile' : 'device'),
    };
  }

  if (!isDedicatedSharePort && !protocolHint && !httpInfo.isVerifiedShare) {
    return null;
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
  const serverLower = String(httpInfo.server || '').toLowerCase();
  const deviceType =
    knownDeviceType ||
    inferDeviceTypeFromName(name) ||
    (isPivotSharePort && (httpInfo.pivotDevice || serverLower.includes('pivot')) && !serverLower.includes('win')
      ? 'mobile'
      : protocol === 'WebDAV'
      ? 'nas'
      : 'device');
  return {
    id: `${host}:${port}`,
    host,
    port,
    name,
    protocol,
    latencyMs: httpInfo.latencyMs,
    corsReadable: true,
    shareAvailable: true,
    deviceType,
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

async function ensureWindowsSmbSession(host, username, password, anonymous) {
  const cleanHost = sanitizeDesktopRemoteHost(host);
  if (!cleanHost || anonymous || !username || !password || process.platform !== 'win32') return;
  try {
    await runExecFile(getNetExe(), [
      'use',
      `\\\\${cleanHost}\\IPC$`,
      password,
      `/user:${username}`,
      '/persistent:no',
    ]);
  } catch (err) {
    const msg = String(err.message || '').toLowerCase();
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
        throw new Error(`AUTH_REQUIRED:SMB:${cleanHost}`);
      }
    }
  }
}

function resolveUncPath(host, smbPath) {
  const cleanHost = sanitizeDesktopRemoteHost(host);
  const clean = String(smbPath || '')
    .replace(/\//g, '\\')
    .replace(/^\\+/, '');
  if (!clean) return `\\\\${cleanHost}`;
  return `\\\\${cleanHost}\\${clean}`;
}

async function probeCommonSmbShares(host) {
  const commonShares = [
    'Public',
    'Users',
    'Utilisateurs',
    'Shared',
    'Share',
    'Partage',
    'Documents',
    'Downloads',
    'Téléchargements',
    'Data',
    'Files',
    'Media',
    'Videos',
    'Music',
    'Pictures',
    'NAS',
    'Disk',
    'USB',
    'SharedDocs',
  ];
  const found = [];
  await mapWithConcurrency(commonShares, 6, async (share) => {
    const unc = `\\\\${host}\\${share}`;
    try {
      await Promise.race([
        fs.promises.readdir(unc),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 1400)),
      ]);
      found.push(share);
    } catch {
      // Share missing or inaccessible
    }
  });
  return found;
}

async function handleDesktopSmbRequest(body) {
  const {
    action,
    host,
    port = 445,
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

  const cleanHost = sanitizeDesktopRemoteHost(host);
  if (!cleanHost) throw new Error('Adresse serveur SMB requise.');
  if (process.platform !== 'win32') {
    throw new Error('Le parcours SMB direct sur bureau nécessite Windows.');
  }
  await ensureWindowsSmbSession(cleanHost, username, password, anonymous);

  const effectivePath =
    smbPath && smbPath !== '/'
      ? smbPath
      : shareName
      ? `/${String(shareName).replace(/^\/+|\/+$/g, '')}`
      : '/';

  if (action === 'browse') {
    if (effectivePath === '/' || !effectivePath.replace(/^\/+|\/+$/g, '')) {
      try {
        const { stdout } = await runExecFile(getNetExe(), ['view', `\\\\${cleanHost}`], 7000);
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
          msg.includes('1326') ||
          msg.includes('86') ||
          msg.includes('access is denied') ||
          msg.includes('accès refusé') ||
          msg.includes('logon')
        ) {
          throw new Error(`AUTH_REQUIRED:SMB:${cleanHost}`);
        }
        // Over Tailscale/WireGuard L3 tunnels, `net view` (NetBIOS/SRVSVC) often fails with Error 53 / 6118 / 1231 even when SMB2/3 works.
        const smbPortOpen = await probeTcpSocket(cleanHost, Number(port) || 445, 2500);
        if (smbPortOpen === null) {
          throw err;
        }
        const probedShares = await probeCommonSmbShares(cleanHost);
        if (probedShares.length > 0) {
          return {
            items: probedShares.map((s) => ({
              name: s,
              path: `/${s}`,
              isDirectory: true,
              isShare: true,
            })),
          };
        }
        return {
          items: [],
          shareListingWarning:
            'Connexion possible mais la liste des partages est masquée (Windows / Tailscale). Saisissez le nom exact du dossier partagé ci-dessus.',
        };
      }
    }

    const uncDir = resolveUncPath(host, effectivePath);
    try {
      const dirents = await fs.promises.readdir(uncDir, { withFileTypes: true });
      const items = [];
      for (const d of dirents) {
        if (d.name.startsWith('.')) continue;
        if (!d.isDirectory() && d.name.toLowerCase().endsWith('.ini')) continue;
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

function warmupArpTableForSubnets(subnets, ownIps, onPivotUdpReply) {
  return new Promise((resolve) => {
    if (!subnets || subnets.length === 0) {
      resolve();
      return;
    }
    const sock = dgram.createSocket('udp4');
    sock.on('error', () => {});
    sock.on('message', (msg, rinfo) => {
      if (!rinfo || !rinfo.address || ownIps.has(rinfo.address)) return;
      try {
        const text = msg.toString('utf8').trim();
        if (text.startsWith('{')) {
          const json = JSON.parse(text);
          if (json && json.pivot && typeof onPivotUdpReply === 'function') {
            onPivotUdpReply(rinfo.address, json);
          }
        }
      } catch {
        // Ignore non-JSON UDP packets (e.g., NBSTAT)
      }
    });
    const pingPayload = Buffer.from('PIVOT');
    sock.bind(0, async () => {
      try {
        sock.setBroadcast(true);
      } catch {
        // Ignore
      }
      for (const sub of subnets.slice(0, 4)) {
        try {
          sock.send(pingPayload, 8765, `${sub}.255`);
          sock.send(NBSTAT_QUERY_PACKET, 137, `${sub}.255`);
        } catch {
          // Ignore broadcast error
        }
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
            await new Promise((r) => setTimeout(r, 4));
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
      }, 750);
    });
  });
}

async function handleDiscoverLanStream(req, res, wifiShareActivePort = LAN_SHARE_PORT) {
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

  const socketsToClose = [];
  try {
    const preferredIp = await getPrimaryOutboundIpv4();
    const ifaces = getLocalNetworkInterfaces(preferredIp);
    const nonVirtualIfaces = ifaces.filter((x) => !x.virtual);
    const activeIfaces = nonVirtualIfaces.length > 0 ? nonVirtualIfaces : ifaces;
    const primary = activeIfaces[0] || null;
    const ownIps = new Set(ifaces.map((i) => i.ip));
    if (preferredIp) ownIps.add(preferredIp);

    const activeSubnets = [];
    if (preferredIp && isPrivateIpv4(preferredIp) && !isMobileHotspotSubnet(preferredIp)) {
      const prefSub = preferredIp.split('.').slice(0, 3).join('.');
      if (!activeSubnets.includes(prefSub)) {
        activeSubnets.push(prefSub);
      }
    }
    for (const iface of activeIfaces) {
      if (!activeSubnets.includes(iface.subnet)) {
        activeSubnets.push(iface.subnet);
      }
    }
    for (const iface of ifaces) {
      if (isMobileHotspotSubnet(iface.ip) && !activeSubnets.includes(iface.subnet)) {
        activeSubnets.push(iface.subnet);
      }
    }
    const wirelessSubnets = ifaces
      .filter((iface) => iface.wireless)
      .map((iface) => iface.subnet);
    const mobileHotspotSubnets = ifaces
      .filter((iface) => isMobileHotspotSubnet(iface.ip))
      .map((iface) => iface.subnet);
    const prioritizedScanSubnets = Array.from(
      new Set([...wirelessSubnets, ...mobileHotspotSubnets, ...activeSubnets])
    );

    const displayLocalIp =
      preferredIp && isPrivateIpv4(preferredIp) && !isMobileHotspotSubnet(preferredIp)
        ? preferredIp
        : primary
        ? primary.ip
        : preferredIp || null;
    const displaySubnet =
      activeSubnets[0] || (displayLocalIp ? displayLocalIp.split('.').slice(0, 3).join('.') : null);

  emit({
    type: 'progress',
    scanned: 1,
    total: Math.max(254, prioritizedScanSubnets.length * 254),
    localIp: displayLocalIp,
    subnet: displaySubnet,
  });

  const seenKeys = new Set();
  const openServiceIps = new Set();
  const nameHintsByIp = new Map();
  const serviceSourceByIp = new Map();
  const mdnsServicesByIp = new Map();
  const pivotUdpMetaByIp = new Map();
  const deviceTypeByIp = new Map();
  const discoveredPassiveIps = new Set();
  const immediateProbedIps = new Set();
  const immediateProbePromises = [];

  const rememberMdnsService = (ip, serviceLabel) => {
    if (!ip || !serviceLabel || ownIps.has(ip)) return;
    let set = mdnsServicesByIp.get(ip);
    if (!set) {
      set = new Set();
      mdnsServicesByIp.set(ip, set);
    }
    set.add(String(serviceLabel));
  };

  const rememberHint = (ip, name, source, allowTailscale = false, devType = null) => {
    const validIp = isPrivateIpv4(ip) || (allowTailscale && isCgnatOrTunnelIpv4(ip));
    if (!ip || ownIps.has(ip) || !validIp) return;
    discoveredPassiveIps.add(ip);
    if (name && (!nameHintsByIp.has(ip) || source === 'pivot-udp' || source === 'mdns')) {
      nameHintsByIp.set(ip, name);
    }
    if (source && !serviceSourceByIp.has(ip)) {
      serviceSourceByIp.set(ip, source);
    }
    if (devType && !deviceTypeByIp.has(ip)) {
      deviceTypeByIp.set(ip, devType);
    }
  };

  const emitHost = (hostObj) => {
    if (!hostObj || closed) return;
    if (
      ownIps.has(hostObj.host) &&
      (hostObj.port === wifiShareActivePort || hostObj.port === 445 || hostObj.shareAvailable === false)
    ) {
      return;
    }
    const key = `${hostObj.host}:${hostObj.port}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    if (hostObj.shareAvailable !== false) {
      openServiceIps.add(hostObj.host);
    }
    emit({ type: 'host', host: hostObj });
  };

  const probeImmediateIp = (ip, extraPorts = [], source = 'lan', allowTailscale = false) => {
    const validIp = isPrivateIpv4(ip) || (allowTailscale && isCgnatOrTunnelIpv4(ip));
    if (!ip || closed || ownIps.has(ip) || !validIp) return;
    discoveredPassiveIps.add(ip);
    if (source && !serviceSourceByIp.has(ip)) serviceSourceByIp.set(ip, source);
    if (immediateProbedIps.has(ip)) return;
    immediateProbedIps.add(ip);
    const allowedFileSharePorts = new Set([
      ...Array.from({ length: 9 }, (_, i) => 8765 + i),
      445, 139, 5005, 5006, 21, 2121, 3721, 2221, 9999, 5000, 5001, 8080,
    ]);
    const ports = Array.from(
      new Set([
        ...extraPorts.filter((p) => Number.isInteger(p) && allowedFileSharePorts.has(p)),
        ...Array.from({ length: 9 }, (_, i) => 8765 + i),
        445,
        139,
        5005,
        21,
        2121,
        3721,
        2221,
      ])
    );
    const task = (async () => {
      for (const p of ports) {
        if (closed) break;
        if (p === 139 && seenKeys.has(`${ip}:445`)) continue;
        const tcpRes = await probeTcpSocketDetailed(ip, p, 950);
        if (tcpRes.status === 'refused') {
          rememberHint(ip, null, 'tcp-rst', allowTailscale);
        } else if (tcpRes.status === 'open' && !closed) {
          const hit = await probeSingleEndpoint(
            ip,
            p,
            950,
            undefined,
            tcpRes.latencyMs,
            nameHintsByIp.get(ip) || null,
            deviceTypeByIp.get(ip) || null
          );
          if (hit) emitHost(hit);
        }
      }
    })();
    immediateProbePromises.push(task);
  };

  // Start non-blocking net view + Tailscale peer CLI discovery in background
  const netViewPromise = discoverNetViewComputers(ownIps)
    .then((nvHosts) => {
      for (const nv of nvHosts) {
        rememberHint(nv.ip, nv.name, 'smb-netbios', false, 'pc');
        probeImmediateIp(nv.ip, [445], 'smb-netbios');
      }
      return nvHosts;
    })
    .catch(() => []);

  const tailscalePromise = discoverTailscalePeers()
    .then((tsPeers) => {
      for (const tp of tsPeers) {
        rememberHint(tp.ip, `${tp.name} · Tailscale`, 'tailscale', true);
        probeImmediateIp(tp.ip, [8765, 445, 5005, 5006, 21, 2121], 'tailscale', true);
      }
      return tsPeers;
    })
    .catch(() => []);

  // Multi-interface UDP SSDP + WS-Discovery + mDNS (including Apple/Android mobile services)
  const bindBindIps = Array.from(
    new Set([...activeIfaces.slice(0, 3).map((x) => x.ip), '0.0.0.0'])
  );
  for (const bindIp of bindBindIps) {
    try {
      const ssdpSock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      socketsToClose.push(ssdpSock);
      ssdpSock.on('message', (msg, rinfo) => {
        const info = parseSsdpPacketInfo(msg.toString('utf8'));
        const extra = info.port && [8765, 5005, 5006, 5000, 5001, 8080].includes(info.port)
          ? [info.port]
          : [8765, 445, 5005, 21, 2121];
        if (info.location) {
          const xmlTask = fetchSmallText(info.location, 750).then((xml) => {
            if (xml) {
              const fn = xml.match(/<friendlyName>([^<]+)<\/friendlyName>/i);
              const mn = xml.match(/<modelName>([^<]+)<\/modelName>/i);
              const label = (fn?.[1] || mn?.[1] || '').trim();
              if (label) {
                rememberHint(rinfo.address, label, 'ssdp');
              }
            }
            if (!nameHintsByIp.has(rinfo.address) && info.server) {
              rememberHint(rinfo.address, info.server.split(' ')[0], 'ssdp');
            }
          });
          immediateProbePromises.push(xmlTask);
        } else if (info.server) {
          rememberHint(rinfo.address, info.server.split(' ')[0], 'ssdp');
        } else {
          rememberHint(rinfo.address, null, 'ssdp');
        }
        probeImmediateIp(rinfo.address, extra, 'ssdp');
      });
      ssdpSock.on('error', () => {});
      ssdpSock.bind(0, bindIp === '0.0.0.0' ? undefined : bindIp, () => {
        try {
          if (bindIp !== '0.0.0.0') ssdpSock.setMulticastInterface(bindIp);
          else if (displayLocalIp) ssdpSock.setMulticastInterface(displayLocalIp);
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
        for (const h of parsed.hostHints) {
          rememberHint(h.ip, h.name, 'mdns');
        }
        for (const s of parsed.srvs) {
          const cleanName = s.instanceName.split('._')[0];
          const targetIp = s.ip || (parsed.ips.length === 1 ? parsed.ips[0] : rinfo.address);
          if (targetIp) {
            rememberMdnsService(targetIp, s.instanceName);
          }
          if (targetIp && cleanName) {
            const lowerInst = s.instanceName.toLowerCase();
            const isMobileSvc =
              lowerInst.includes('_apple-mobdev2') ||
              lowerInst.includes('_companion-link') ||
              lowerInst.includes('_airplay') ||
              lowerInst.includes('_adb-tls') ||
              lowerInst.includes('_kdeconnect');
            rememberHint(targetIp, cleanName, 'mdns', false, isMobileSvc ? 'mobile' : null);
          }
          if (s.ip) probeImmediateIp(s.ip, [s.port], 'mdns');
        }
        for (const ip of parsed.ips) {
          probeImmediateIp(ip, [], 'mdns');
        }
        probeImmediateIp(rinfo.address, [], 'mdns');
      });
      mdnsSock.on('error', () => {});
      mdnsSock.bind(0, bindIp === '0.0.0.0' ? undefined : bindIp, () => {
        try {
          if (bindIp !== '0.0.0.0') mdnsSock.setMulticastInterface(bindIp);
          else if (displayLocalIp) mdnsSock.setMulticastInterface(displayLocalIp);
        } catch {
          // Ignore
        }
        const query = buildMdnsPtrQuery([
          '_pivot._tcp.local',
          '_smb._tcp.local',
          '_webdav._tcp.local',
          '_ftp._tcp.local',
          '_afpovertcp._tcp.local',
          '_workstation._tcp.local',
          '_apple-mobdev2._tcp.local',
          '_companion-link._tcp.local',
          '_airplay._tcp.local',
          '_adb-tls-connect._tcp.local',
          '_adb-tls-pairing._tcp.local',
          '_kdeconnect._tcp.local',
          '_http._tcp.local',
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
  }

  try {
    const nbSock = dgram.createSocket('udp4');
    socketsToClose.push(nbSock);
    nbSock.on('message', (msg, rinfo) => {
      const nbName = parseNbstatResponseName(msg);
      rememberHint(rinfo.address, nbName, 'netbios');
      probeImmediateIp(rinfo.address, [445, 8765], 'netbios');
    });
    nbSock.on('error', () => {});
    nbSock.bind(0, () => {
      try {
        nbSock.setBroadcast(true);
      } catch {
        // Ignore
      }
      for (const sub of prioritizedScanSubnets) {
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

  // Paced UDP ARP warmup (with Pivot UDP 8765 responder detection) + read ARP + Get-NetNeighbor
  await warmupArpTableForSubnets(prioritizedScanSubnets, ownIps, (senderIp, json) => {
    const replyPort = Number(json.port) || 8765;
    const replyName = typeof json.deviceName === 'string' && json.deviceName.trim()
      ? json.deviceName.trim()
      : null;
    const replyType = json.deviceType || (json.brand || json.model ? 'mobile' : 'device');
    pivotUdpMetaByIp.set(senderIp, {
      deviceName: replyName,
      port: replyPort,
      deviceType: replyType,
    });
    rememberHint(senderIp, replyName, 'pivot-udp', false, replyType);
    probeImmediateIp(senderIp, [replyPort], 'pivot-udp');
  });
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

  for (const ip of arpData.neighborIps) {
    rememberHint(ip, null, 'arp');
  }

  const finalLocalIp = displayLocalIp || arpData.interfaceIps[0] || null;
  const finalSubnet = activeSubnets[0] || displaySubnet;
  const targetSubnets = Array.from(
    new Set([
      ...wirelessSubnets,
      ...mobileHotspotSubnets,
      ...activeSubnets,
    ])
  );

  // Stage 1: Priority live neighbors (ARP/Get-NetNeighbor + mDNS/SSDP/NetBIOS + gateways)
  const priorityIps = [];
  const seenPriority = new Set();
  const addPriorityIp = (ip) => {
    if (!ip || ownIps.has(ip) || !isPrivateIpv4(ip) || seenPriority.has(ip)) return;
    seenPriority.add(ip);
    priorityIps.push(ip);
  };
  for (const ip of arpData.neighborIps) addPriorityIp(ip);
  for (const ip of discoveredPassiveIps) addPriorityIp(ip);
  for (const sub of targetSubnets) {
    addPriorityIp(`${sub}.1`);
    addPriorityIp(`${sub}.254`);
  }

  // Resolve hostnames (NetBIOS + rDNS) for priority IPs concurrently early
  await Promise.allSettled(
    priorityIps.slice(0, 40).map(async (ip) => {
      if (closed || nameHintsByIp.has(ip)) return;
      const resolved = await resolveHostDisplayName(ip);
      if (resolved) nameHintsByIp.set(ip, resolved);
    })
  );

  const coreSharePorts = [
    ...Array.from({ length: 9 }, (_, i) => 8765 + i),
    445, 139, 5005, 5006, 2121, 3721, 21,
  ];
  const extraSharePorts = [2221, 9999, 5000, 5001, 8080];

  const wave1CoreJobs = [];
  for (const port of coreSharePorts) {
    for (const ip of priorityIps) {
      wave1CoreJobs.push({ host: ip, port, timeoutMs: 750 });
    }
  }

  const remainingIps = [];
  for (const sub of targetSubnets) {
    for (let octet = 1; octet <= 254; octet += 1) {
      const ip = `${sub}.${octet}`;
      if (ownIps.has(ip) || seenPriority.has(ip)) continue;
      remainingIps.push(ip);
    }
  }

  const wave2FastSubnetJobs = [];
  for (const port of [8765, 445, 2121, 3721, 21, 5005]) {
    for (const ip of remainingIps) {
      wave2FastSubnetJobs.push({ host: ip, port, timeoutMs: 480 });
    }
  }

  const wave3ExtraJobs = [];
  for (const port of extraSharePorts) {
    for (const ip of priorityIps) {
      wave3ExtraJobs.push({ host: ip, port, timeoutMs: 550 });
    }
  }

  const totalJobs = Math.max(
    1,
    wave1CoreJobs.length + wave2FastSubnetJobs.length + wave3ExtraJobs.length
  );
  const totalIps = Math.max(254, targetSubnets.length * 254);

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
        const tcpRes = await probeTcpSocketDetailed(
          target.host,
          target.port,
          target.timeoutMs
        );
        doneJobs += 1;
        if (tcpRes.status === 'refused' && !closed) {
          rememberHint(target.host, null, 'tcp-rst');
        } else if (tcpRes.status === 'open' && !closed) {
          const enriched = await probeSingleEndpoint(
            target.host,
            target.port,
            Math.max(850, target.timeoutMs),
            undefined,
            tcpRes.latencyMs,
            nameHintsByIp.get(target.host) || null,
            deviceTypeByIp.get(target.host) || null
          );
          if (enriched) {
            emitHost(enriched);
          }
        }
        if (doneJobs % 40 === 0 || doneJobs === totalJobs) {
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

  await runJobBatch(wave1CoreJobs, 28);
  await runJobBatch(wave2FastSubnetJobs, 32);
  await runJobBatch(wave3ExtraJobs, 32);
  await Promise.race([
    Promise.allSettled([netViewPromise, tailscalePromise]),
    new Promise((r) => setTimeout(r, 900)),
  ]);
  await Promise.allSettled(immediateProbePromises);

  // Stage 2: Emit passive live devices & mobiles detected across the Wi-Fi network (even when Pivot is closed)
  if (!closed) {
    const passiveCandidates = new Set();
    for (const ip of arpData.macByIp.keys()) passiveCandidates.add(ip);
    for (const ip of arpData.neighborIps) passiveCandidates.add(ip);
    for (const ip of discoveredPassiveIps) passiveCandidates.add(ip);

    const passiveList = Array.from(passiveCandidates)
      .filter((ip) => ip && !ownIps.has(ip) && !openServiceIps.has(ip))
      .slice(0, 48);

    await mapWithConcurrency(passiveList, 12, async (ip) => {
      if (closed) return;
      const mac = arpData.macByIp.get(ip) || null;
      const mdnsSvcs = mdnsServicesByIp.get(ip) ? Array.from(mdnsServicesByIp.get(ip)) : [];
      const pivotReply = pivotUdpMetaByIp.get(ip) || null;
      let nameHint = nameHintsByIp.get(ip) || null;
      if (!nameHint && /^\d+\.\d+\.\d+\.\d+$/.test(ip)) {
        nameHint = await resolveHostDisplayName(ip);
        if (nameHint) nameHintsByIp.set(ip, nameHint);
      }

      const openMobilePorts = [];
      for (const mp of [62078, 5555, 1716]) {
        if (closed) break;
        const mRes = await probeTcpSocketDetailed(ip, mp, 420);
        if (mRes.status === 'open') {
          openMobilePorts.push(mp);
          break;
        }
      }

      const classified = classifyLanDevice({
        ip,
        mac,
        nameHint,
        mdnsServices: mdnsSvcs,
        openMobilePorts,
        pivotReply,
      });

      const isGateway = ip.endsWith('.1') || ip.endsWith('.254');
      if (isGateway && classified.deviceType !== 'mobile' && !pivotReply) {
        return;
      }

      emitHost({
        id: `${ip}:0`,
        host: ip,
        port: 0,
        name: classified.label,
        protocol: 'Wi-Fi (LAN)',
        latencyMs: 5,
        corsReadable: false,
        shareAvailable: false,
        macAddress: mac || undefined,
        deviceType: classified.deviceType,
        hint: classified.hint,
      });
    });
  }

  emit({
    type: 'done',
    scanned: totalIps,
    total: totalIps,
    localIp: finalLocalIp,
    subnet: finalSubnet,
  });
  } catch (err) {
    emit({
      type: 'error',
      error: err instanceof Error ? err.message : 'Erreur scan réseau local.',
    });
  } finally {
    for (const sock of socketsToClose) {
      try {
        sock.close();
      } catch {
        // Ignore
      }
    }
    if (!res.writableEnded) {
      res.end();
    }
  }
}

function formatDriveFallbackLabel(driveType) {
  if (driveType === 'removable') return 'Disque amovible';
  if (driveType === 'network') return 'Lecteur réseau';
  if (driveType === 'optical') return 'Lecteur optique';
  return 'Disque local';
}



async function computeDesktopStorageDrivesUncached() {
  if (process.platform === 'win32') {
    const psScript = [
      "$ErrorActionPreference = 'SilentlyContinue'",
      '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
      '$drives = @(Get-CimInstance Win32_LogicalDisk | Where-Object { $_.Size -gt 0 } | ForEach-Object {',
      '  $kind = switch ([int]$_.DriveType) { 2 { "removable" } 3 { "fixed" } 4 { "network" } 5 { "optical" } default { "fixed" } }',
      '  [PSCustomObject]@{',
      '    letter = [string]$_.DeviceID',
      '    rootPath = ([string]$_.DeviceID + "\\")',
      '    label = if ($_.VolumeName) { [string]$_.VolumeName } else { $null }',
      '    driveType = $kind',
      '    mediaKind = "Disque"',
      '    fileSystem = if ($_.FileSystem) { [string]$_.FileSystem } else { "—" }',
      '    totalBytes = [double]$_.Size',
      '    freeBytes = [double]$_.FreeSpace',
      '  }',
      '})',
      'ConvertTo-Json -InputObject $drives -Depth 3 -Compress',
    ].join('\n');

    try {
      const { stdout } = await runPowerShellScript(psScript, 10000);
      const parsed = parseJsonFromStdout(stdout);
      const drives = Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
      const cleaned = drives
        .filter((drive) => drive && drive.letter && Number(drive.totalBytes) > 0)
        .map((drive) => ({
          letter: String(drive.letter),
          rootPath: String(drive.rootPath || `${drive.letter}\\`),
          label: String(drive.label || formatDriveFallbackLabel(drive.driveType)),
          driveType: String(drive.driveType || 'fixed'),
          mediaKind: String(drive.mediaKind || 'Disque'),
          fileSystem: String(drive.fileSystem || '—'),
          totalBytes: Number(drive.totalBytes) || 0,
          freeBytes: Number(drive.freeBytes) || 0,
          usedBytes: Math.max(
            0,
            (Number(drive.totalBytes) || 0) - (Number(drive.freeBytes) || 0)
          ),
        }));
      if (cleaned.length > 0) return cleaned;
    } catch {
      // Fall back to filesystem capacity queries below.
    }

    const drives = [];
    for (let code = 67; code <= 90; code += 1) {
      const letter = `${String.fromCharCode(code)}:`;
      const rootPath = `${letter}\\`;
      try {
        if (!fs.existsSync(rootPath) || typeof fs.promises.statfs !== 'function') continue;
        const stats = await fs.promises.statfs(rootPath);
        const blockSize = Number(stats.bsize) || 4096;
        const totalBytes = blockSize * Number(stats.blocks || 0);
        const freeBytes = blockSize * Number(stats.bavail ?? stats.bfree ?? 0);
        if (totalBytes <= 0) continue;
        drives.push({
          letter,
          rootPath,
          label: 'Disque local',
          driveType: 'fixed',
          mediaKind: 'Disque',
          fileSystem: '—',
          totalBytes,
          freeBytes,
          usedBytes: Math.max(0, totalBytes - freeBytes),
        });
      } catch {
        // Skip unavailable drives.
      }
    }
    return drives;
  }

  try {
    if (typeof fs.statfsSync === 'function') {
      const stats = fs.statfsSync('/');
      const totalBytes = Number(stats.bsize) * Number(stats.blocks);
      const freeBytes = Number(stats.bsize) * Number(stats.bavail);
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
    // Ignore unavailable filesystem capacity.
  }
  return [];
}

function isMtpPath(rawPath) {
  return /^mtp:\/\//i.test(String(rawPath || '').trim());
}

function safeDecodeUriSeg(seg) {
  try {
    return decodeURIComponent(seg);
  } catch {
    return seg;
  }
}

function parseMtpPath(rawPath) {
  const trimmed = String(rawPath || '').trim();
  const rest = trimmed.replace(/^mtp:\/*/i, '').replace(/\\/g, '/');
  const rawSegs = rest.split('/').filter(Boolean);
  const decoded = rawSegs.map((s) => safeDecodeUriSeg(s));
  const encoded = decoded.map((s) => encodeURIComponent(s));
  return { decoded, encoded };
}

function normalizeMtpPath(rawPath) {
  const { encoded } = parseMtpPath(rawPath);
  if (encoded.length === 0) return 'mtp://';
  if (encoded.length === 1) return `mtp://${encoded[0]}/`;
  return `mtp://${encoded.join('/')}`;
}

function getMtpParentPath(mtpPath) {
  const { encoded } = parseMtpPath(mtpPath);
  if (encoded.length <= 1) return null;
  if (encoded.length === 2) return `mtp://${encoded[0]}/`;
  return `mtp://${encoded.slice(0, -1).join('/')}`;
}

function getMtpBaseName(mtpPath) {
  const { decoded } = parseMtpPath(mtpPath);
  return decoded[decoded.length - 1] || 'Mobile USB';
}

function joinMtpPath(baseMtpPath, childName) {
  const cleanChild = String(childName || '').replace(/[\\/]+/g, '_').trim();
  const { encoded } = parseMtpPath(baseMtpPath);
  const next = cleanChild ? [...encoded, encodeURIComponent(cleanChild)] : encoded;
  if (next.length === 0) return 'mtp://';
  if (next.length === 1) return `mtp://${next[0]}/`;
  return `mtp://${next.join('/')}`;
}

const WIN_MTP_PS_HELPERS = [
  "$ErrorActionPreference = 'Stop'",
  '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
  'function Test-PivotIsMtpShellItem($item) {',
  '  if ($null -eq $item -or -not $item.IsFolder) { return $false }',
  '  $p = [string]$item.Path',
  "  if ($p -match '^[A-Za-z]:[\\\\/]?$' -or $p -match '^[A-Za-z]:\\\\') { return $false }",
  "  if ($p -match '::\\{(?:21EC2020|F02C1A0D|645FF040|D20EA4E1|26EE0668|031E4825|B4BFCC3A|F874310E|E88865EA|B2B4A4D1)') { return $false }",
  "  $pl = $p.ToLowerInvariant()",
  "  if ($pl.Contains('\\\\?\\') -or $pl.Contains('wpdbusenum') -or $pl.Contains('usb#vid_') -or $pl.Contains('wudfwpd') -or $pl.Contains('#mtp')) { return $true }",
  "  $t = ([string]$item.Type).ToLowerInvariant()",
  "  if ($t -match 'portable|mobile|phone|t[eé]l[eé]phone|smartphone|tablet|appareil mobile|p[eé]riph[eé]rique mobile|appareil photo|digital camera|mtp|wpd|media player|lecteur multim|android|samsung|galaxy|pixel|xiaomi|redmi|poco|oppo|oneplus|vivo|realme|huawei|honor|motorola|iphone|ipad') { return $true }",
  '  return $false',
  '}',
  'function Find-PivotMtpChild($folder, [string]$targetName) {',
  '  if ($null -eq $folder -or [string]::IsNullOrEmpty($targetName)) { return $null }',
  '  $items = @($folder.Items())',
  '  foreach ($c in $items) {',
  '    if ([string]$c.Name -eq $targetName) { return $c }',
  '  }',
  '  $tLower = $targetName.Trim().ToLowerInvariant()',
  '  foreach ($c in $items) {',
  '    if (([string]$c.Name).Trim().ToLowerInvariant() -eq $tLower) { return $c }',
  '  }',
  '  return $null',
  '}',
  'function Resolve-PivotMtpNode($shell, [string[]]$segments, [bool]$allowFallbackStorage = $false) {',
  '  if ($null -eq $segments -or $segments.Count -eq 0) { throw "Chemin MTP vide." }',
  '  $pc = $shell.NameSpace(17)',
  '  if ($null -eq $pc) { throw "Shell This PC indisponible." }',
  '  $devName = $segments[0]',
  '  $targetDevLower = $devName.Trim().ToLowerInvariant()',
  '  $devItem = $null',
  '  $pcItems = @($pc.Items())',
  '  foreach ($c in $pcItems) {',
  '    if (Test-PivotIsMtpShellItem $c) {',
  '      if (([string]$c.Name).Trim().ToLowerInvariant() -eq $targetDevLower) {',
  '        $devItem = $c',
  '        break',
  '      }',
  '    }',
  '  }',
  '  if ($null -eq $devItem) {',
  '    foreach ($c in $pcItems) {',
  '      if ($null -eq $c -or -not $c.IsFolder) { continue }',
  '      $cp = [string]$c.Path',
  "      if ($cp -match '^[A-Za-z]:[\\\\/]?$' -or $cp -match '^[A-Za-z]:\\\\') { continue }",
  "      if ($cp -match '::\\{(?:21EC2020|F02C1A0D|645FF040|D20EA4E1|26EE0668|031E4825|B4BFCC3A|F874310E|E88865EA|B2B4A4D1)') { continue }",
  '      if (([string]$c.Name).Trim().ToLowerInvariant() -eq $targetDevLower) {',
  '        $devItem = $c',
  '        break',
  '      }',
  '    }',
  '  }',
  '  if ($null -eq $devItem) { throw ("Mobile USB déconnecté ou introuvable : " + $devName) }',
  '  $curItem = $devItem',
  '  $parentFolder = $pc',
  '  $curFolder = $devItem.GetFolder',
  '  if ($segments.Count -eq 1 -and $allowFallbackStorage -and $null -ne $curFolder) {',
  '    $storages = @($curFolder.Items() | Where-Object { $_.IsFolder })',
  '    if ($storages.Count -gt 0) {',
  "      $preferred = $storages | Where-Object { ([string]$_.Name).ToLowerInvariant() -match 'interne|internal|stockage|storage|dcim' } | Select-Object -First 1",
  '      $picked = if ($null -ne $preferred) { $preferred } else { $storages[0] }',
  '      $parentFolder = $curFolder',
  '      $curItem = $picked',
  '      $curFolder = $picked.GetFolder',
  '    }',
  '  }',
  '  for ($i = 1; $i -lt $segments.Count; $i++) {',
  '    if ($null -eq $curFolder) { throw ("Dossier parent inaccessible : " + $segments[$i - 1]) }',
  '    $child = Find-PivotMtpChild $curFolder $segments[$i]',
  '    if ($null -eq $child) { throw ("Élément MTP introuvable : " + $segments[$i]) }',
  '    $parentFolder = $curFolder',
  '    $curItem = $child',
  '    $curFolder = if ($child.IsFolder) { $child.GetFolder } else { $null }',
  '  }',
  '  return [PSCustomObject]@{ DeviceItem = $devItem; Item = $curItem; ParentFolder = $parentFolder; Folder = $curFolder }',
  '}',
  'function Ensure-PivotMtpDirectory($shell, [string[]]$segments) {',
  '  $devNode = Resolve-PivotMtpNode $shell @($segments[0]) $false',
  '  $curFolder = $devNode.Folder',
  '  if ($segments.Count -le 1) { return (Resolve-PivotMtpNode $shell @($segments[0]) $true).Folder }',
  '  for ($i = 1; $i -lt $segments.Count; $i++) {',
  '    $seg = $segments[$i]',
  '    if ($null -eq $curFolder) { throw ("Sous-dossier MTP inaccessible : " + $segments[$i - 1]) }',
  '    $child = Find-PivotMtpChild $curFolder $seg',
  '    if ($null -eq $child) {',
  '      if ($i -eq 1) {',
  '        throw ("Stockage mobile introuvable : " + $seg)',
  '      }',
  '      $curFolder.NewFolder($seg)',
  '      for ($w = 0; $w -lt 25; $w++) {',
  '        Start-Sleep -Milliseconds 120',
  '        $child = Find-PivotMtpChild $curFolder $seg',
  '        if ($null -ne $child) { break }',
  '      }',
  '      if ($null -eq $child) { throw ("Impossible de créer le dossier sur le mobile : " + $seg) }',
  '    }',
  '    $curFolder = $child.GetFolder',
  '  }',
  '  return $curFolder',
  '}',
  'function Get-PivotMtpItemSize($item) {',
  '  $sz = 0.0',
  '  try {',
  '    $ep = $item.ExtendedProperty("System.Size")',
  '    if ($null -ne $ep) { $sz = [double]$ep }',
  '  } catch {}',
  '  if ($sz -le 0) {',
  '    try { if ($null -ne $item.Size) { $sz = [double]$item.Size } } catch {}',
  '  }',
  '  return $sz',
  '}',
  'function Get-PivotMtpItemModifiedMs($item) {',
  '  $epoch = New-Object DateTime 1970, 1, 1, 0, 0, 0, ([DateTimeKind]::Utc)',
  '  try {',
  '    $dt = $item.ExtendedProperty("System.DateModified")',
  '    if ($dt -is [DateTime] -and $dt.Year -ge 1980) {',
  '      return [Math]::Floor(($dt.ToUniversalTime() - $epoch).TotalMilliseconds)',
  '    }',
  '  } catch {}',
  '  try {',
  '    $md = $item.ModifyDate',
  '    if ($md -is [DateTime] -and $md.Year -ge 1980) {',
  '      return [Math]::Floor(($md.ToUniversalTime() - $epoch).TotalMilliseconds)',
  '    }',
  '  } catch {}',
  '  return [Math]::Floor(([DateTime]::UtcNow - $epoch).TotalMilliseconds)',
  '}',
  'function Remove-PivotMtpItemSilently($shell, $item) {',
  '  if ($null -eq $item) { return }',
  '  $tmpRoot = Join-Path ([System.IO.Path]::GetTempPath()) ("pivot-mtp-del-" + [Guid]::NewGuid().ToString("N"))',
  '  [void][System.IO.Directory]::CreateDirectory($tmpRoot)',
  '  try {',
  '    $tmpShell = $shell.NameSpace($tmpRoot)',
  '    if ($null -ne $tmpShell) {',
  '      $tmpShell.MoveHere($item, 1044)',
  '      Start-Sleep -Milliseconds 180',
  '    }',
  '  } finally {',
  '    try { [System.IO.Directory]::Delete($tmpRoot, $true) } catch {}',
  '  }',
  '}',
].join('\n');

async function runMtpPowerShellAction(actionPayload, timeoutMs = 45000) {
  const b64Payload = Buffer.from(JSON.stringify(actionPayload || {}), 'utf8').toString('base64');
  const script = [
    WIN_MTP_PS_HELPERS,
    `$rawJson = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64Payload}'))`,
    '$req = ConvertFrom-Json -InputObject $rawJson',
    '$shell = New-Object -ComObject Shell.Application',
    'switch ($req.action) {',
    "  'list' {",
    '    $node = Resolve-PivotMtpNode $shell @($req.segments) $false',
    '    if ($null -eq $node.Folder) { throw "Ce dossier mobile n’est pas consultable." }',
    '    $out = @()',
    '    foreach ($c in @($node.Folder.Items())) {',
    '      $nm = [string]$c.Name',
    '      if ([string]::IsNullOrWhiteSpace($nm) -or $nm.StartsWith(".")) { continue }',
    '      $isDir = [bool]$c.IsFolder',
    '      if (-not $isDir -and $nm.ToLowerInvariant().EndsWith(".ini")) { continue }',
    '      $sz = if ($isDir) { 0 } else { Get-PivotMtpItemSize $c }',
    '      $mod = Get-PivotMtpItemModifiedMs $c',
    '      $out += [PSCustomObject]@{ name = $nm; isDirectory = $isDir; size = $sz; modifiedAt = $mod }',
    '    }',
    '    ConvertTo-Json -InputObject @($out) -Depth 4 -Compress',
    '  }',
    "  'stat' {",
    '    $out = @()',
    '    foreach ($entry in @($req.items)) {',
    '      try {',
    '        $node = Resolve-PivotMtpNode $shell @($entry.segments) $false',
    '        $it = $node.Item',
    '        $isDir = [bool]$it.IsFolder',
    '        $sz = if ($isDir) { 0 } else { Get-PivotMtpItemSize $it }',
    '        $mod = Get-PivotMtpItemModifiedMs $it',
    '        $out += [PSCustomObject]@{ path = [string]$entry.path; exists = $true; name = [string]$it.Name; isDirectory = $isDir; size = $sz; modifiedAt = $mod }',
    '      } catch {}',
    '    }',
    '    ConvertTo-Json -InputObject @($out) -Depth 4 -Compress',
    '  }',
    "  'mkdir' {",
    '    $null = Ensure-PivotMtpDirectory $shell @($req.segments)',
    '    ConvertTo-Json -InputObject ([PSCustomObject]@{ created = $true }) -Compress',
    '  }',
    "  'rename' {",
    '    $node = Resolve-PivotMtpNode $shell @($req.fromSegments) $false',
    '    $node.Item.Name = [string]$req.newName',
    '    Start-Sleep -Milliseconds 150',
    '    ConvertTo-Json -InputObject ([PSCustomObject]@{ renamed = $true }) -Compress',
    '  }',
    "  'delete' {",
    '    $node = Resolve-PivotMtpNode $shell @($req.segments) $false',
    '    Remove-PivotMtpItemSilently $shell $node.Item',
    '    ConvertTo-Json -InputObject ([PSCustomObject]@{ deleted = $true }) -Compress',
    '  }',
    "  'export' {",
    '    $node = Resolve-PivotMtpNode $shell @($req.segments) $false',
    '    $destDir = [string]$req.localDestDir',
    '    [void][System.IO.Directory]::CreateDirectory($destDir)',
    '    $destShell = $shell.NameSpace($destDir)',
    '    if ($null -eq $destShell) { throw "Dossier local de destination inaccessible." }',
    '    $isDir = [bool]$node.Item.IsFolder',
    '    $expSize = if ($isDir) { 0 } else { Get-PivotMtpItemSize $node.Item }',
    '    $itemName = [string]$node.Item.Name',
    '    $destShell.CopyHere($node.Item, 1044)',
    '    $targetLocal = Join-Path $destDir $itemName',
    '    $deadline = [DateTime]::UtcNow.AddSeconds(180)',
    '    $lastSize = -1',
    '    $stableTicks = 0',
    '    while ([DateTime]::UtcNow -lt $deadline) {',
    '      if ($isDir) {',
    '        if ([System.IO.Directory]::Exists($targetLocal)) {',
    '          $entries = @()',
    '          try {',
    '            $entries = [System.IO.Directory]::GetFileSystemEntries($targetLocal, "*", [System.IO.SearchOption]::AllDirectories)',
    '          } catch { $entries = @() }',
    '          if ($entries.Length -eq $lastSize) { $stableTicks++ } else { $stableTicks = 0; $lastSize = $entries.Length }',
    '          if ($stableTicks -ge 3) { break }',
    '        }',
    '      } else {',
    '        if ([System.IO.File]::Exists($targetLocal)) {',
    '          $fi = New-Object System.IO.FileInfo($targetLocal)',
    '          $curSize = [double]$fi.Length',
    '          $locked = $false',
    '          try {',
    "            $fs = [System.IO.File]::Open($targetLocal, 'Open', 'ReadWrite', 'None')",
    '            $fs.Close()',
    '          } catch { $locked = $true }',
    '          if (-not $locked -and ($expSize -le 0 -or $curSize -ge $expSize)) {',
    '            if ($curSize -eq $lastSize) { $stableTicks++ } else { $stableTicks = 0; $lastSize = $curSize }',
    '            if ($stableTicks -ge 1) { break }',
    '          } else {',
    '            $lastSize = $curSize',
    '            $stableTicks = 0',
    '          }',
    '        }',
    '      }',
    '      Start-Sleep -Milliseconds 180',
    '    }',
    '    ConvertTo-Json -InputObject ([PSCustomObject]@{ exported = ([System.IO.File]::Exists($targetLocal) -or [System.IO.Directory]::Exists($targetLocal)); localPath = $targetLocal; isDirectory = $isDir }) -Compress',
    '  }',
    "  'import' {",
    '    $srcLocal = [string]$req.localSrcPath',
    '    $srcIsDir = [System.IO.Directory]::Exists($srcLocal)',
    '    if (-not $srcIsDir -and -not [System.IO.File]::Exists($srcLocal)) { throw "Source locale introuvable." }',
    '    $destFolder = if ($req.segments.Count -eq 1) {',
    '      (Resolve-PivotMtpNode $shell @($req.segments) $true).Folder',
    '    } else {',
    '      Ensure-PivotMtpDirectory $shell @($req.segments)',
    '    }',
    '    if ($null -eq $destFolder) { throw "Ouvrez d’abord le stockage interne ou un dossier du mobile USB." }',
    '    $srcName = [System.IO.Path]::GetFileName($srcLocal)',
    '    $existing = Find-PivotMtpChild $destFolder $srcName',
    '    if ($null -ne $existing) {',
    '      if ($req.overwrite) {',
    '        Remove-PivotMtpItemSilently $shell $existing',
    '      }',
    '    }',
    '    $srcSize = if ($srcIsDir) { 0 } else { [double](Get-Item -LiteralPath $srcLocal).Length }',
    '    $destFolder.CopyHere($srcLocal, 1044)',
    '    $deadline = [DateTime]::UtcNow.AddSeconds(180)',
    '    $found = $null',
    '    while ([DateTime]::UtcNow -lt $deadline) {',
    '      Start-Sleep -Milliseconds 180',
    '      $found = Find-PivotMtpChild $destFolder $srcName',
    '      if ($null -ne $found) {',
    '        if ($srcIsDir -or $srcSize -le 0) { break }',
    '        $mSize = Get-PivotMtpItemSize $found',
    '        if ($mSize -ge $srcSize) { break }',
    '      }',
    '    }',
    '    ConvertTo-Json -InputObject ([PSCustomObject]@{ imported = ($null -ne $found); name = $srcName }) -Compress',
    '  }',
    '}',
  ].join('\n');

  const { stdout } = await runPowerShellStaScript(script, timeoutMs);
  return parseJsonFromStdout(stdout);
}

async function getDesktopMtpDrivesUncached() {
  if (process.platform !== 'win32') return [];
  const psScript = [
    WIN_MTP_PS_HELPERS,
    '$wpdNames = @{}',
    'try {',
    "  foreach ($pnp in @(Get-CimInstance Win32_PnPEntity -Filter \"PNPClass='WPD' OR PNPClass='MTP' OR Service='WUDFWpdMtp' OR Service='WUDFWpdFs'\")) {",
    "    if ($pnp.Status -and $pnp.Status -ne 'OK') { continue }",
    '    if ($pnp.Name) { $wpdNames[([string]$pnp.Name).Trim().ToLowerInvariant()] = $true }',
    '    if ($pnp.FriendlyName) { $wpdNames[([string]$pnp.FriendlyName).Trim().ToLowerInvariant()] = $true }',
    '  }',
    '} catch {}',
    '$shell = New-Object -ComObject Shell.Application',
    '$pc = $shell.NameSpace(17)',
    '$out = @()',
    'if ($null -ne $pc) {',
    '  foreach ($item in @($pc.Items())) {',
    '    if ($null -eq $item -or -not $item.IsFolder) { continue }',
    '    $p = [string]$item.Path',
    "    if ($p -match '^[A-Za-z]:[\\\\/]?$' -or $p -match '^[A-Za-z]:\\\\') { continue }",
    "    if ($p -match '::\\{(?:21EC2020|F02C1A0D|645FF040|D20EA4E1|26EE0668|031E4825|B4BFCC3A|F874310E|E88865EA|B2B4A4D1)') { continue }",
    '    $nm = ([string]$item.Name).Trim()',
    '    if ([string]::IsNullOrWhiteSpace($nm)) { continue }',
    '    $isWpd = (Test-PivotIsMtpShellItem $item) -or $wpdNames.ContainsKey($nm.ToLowerInvariant())',
    '    $total = 0.0',
    '    $free = 0.0',
    '    $volNames = New-Object System.Collections.ArrayList',
    '    $looksLikeStorageChild = $false',
    '    try {',
    '      $devFolder = $item.GetFolder',
    '      if ($null -ne $devFolder) {',
    '        foreach ($vol in @($devFolder.Items())) {',
    '          if ($vol.Name) {',
    '            $vn = [string]$vol.Name',
    '            [void]$volNames.Add($vn)',
    "            if ($vn.ToLowerInvariant() -match 'interne|internal|stockage|storage|carte sd|sd card|dcim') { $looksLikeStorageChild = $true }",
    '          }',
    '          try {',
    '            $cap = $vol.ExtendedProperty("System.Capacity")',
    '            if ($null -ne $cap -and [double]$cap -gt 0) { $total += [double]$cap }',
    '          } catch {}',
    '          try {',
    '            $fr = $vol.ExtendedProperty("System.FreeSpace")',
    '            if ($null -ne $fr -and [double]$fr -ge 0) { $free += [double]$fr }',
    '          } catch {}',
    '        }',
    '      }',
    '    } catch {}',
    '    if (-not $isWpd -and $looksLikeStorageChild) { $isWpd = $true }',
    '    if (-not $isWpd) { continue }',
    '    $out += [PSCustomObject]@{ name = $nm; totalBytes = $total; freeBytes = $free; storages = @($volNames) }',
    '  }',
    '}',
    'ConvertTo-Json -InputObject @($out) -Depth 3 -Compress',
  ].join('\n');

  try {
    const { stdout } = await runPowerShellStaScript(psScript, 15000);
    const parsed = parseJsonFromStdout(stdout);
    const arr = Array.isArray(parsed) ? parsed : parsed && parsed.name ? [parsed] : [];
    const seen = new Set();
    const drives = [];
    for (const dev of arr) {
      const name = String(dev?.name || '').trim();
      if (!name) continue;
      const key = name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const totalBytes = Math.max(0, Number(dev.totalBytes) || 0);
      const freeBytes = Math.max(0, Math.min(totalBytes || Number.MAX_SAFE_INTEGER, Number(dev.freeBytes) || 0));
      const storages = Array.isArray(dev.storages) ? dev.storages.filter(Boolean).map(String) : [];
      drives.push({
        letter: 'USB',
        rootPath: `mtp://${encodeURIComponent(name)}/`,
        label: name,
        driveType: 'mobile-usb',
        mediaKind: 'Mobile USB',
        fileSystem: 'MTP',
        isMtp: true,
        totalBytes,
        freeBytes,
        usedBytes: totalBytes > 0 ? Math.max(0, totalBytes - freeBytes) : 0,
        note:
          storages.length > 0
            ? storages.join(' · ')
            : 'Déverrouillez l’écran du téléphone et autorisez « Transfert de fichiers (MTP) » pour voir tous ses dossiers.',
      });
    }
    return drives;
  } catch {
    return [];
  }
}

async function getDesktopMtpDrives(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && cachedMtpDrivesResult) {
    const ttl =
      cachedMtpDrivesResult.length > 0 ? MTP_DRIVES_CACHE_TTL_MS : MTP_EMPTY_CACHE_TTL_MS;
    if (now - cachedMtpDrivesTimestamp < ttl) {
      return cachedMtpDrivesResult;
    }
  }
  if (mtpDrivesInFlightPromise && !forceRefresh) {
    return mtpDrivesInFlightPromise;
  }
  mtpDrivesInFlightPromise = getDesktopMtpDrivesUncached()
    .then((mtp) => {
      cachedMtpDrivesResult = mtp;
      cachedMtpDrivesTimestamp = Date.now();
      return mtp;
    })
    .finally(() => {
      mtpDrivesInFlightPromise = null;
    });
  return mtpDrivesInFlightPromise;
}

async function listMtpDirectory(mtpPath) {
  const normalized = normalizeMtpPath(mtpPath);
  const { decoded } = parseMtpPath(normalized);
  if (decoded.length === 0) {
    throw new Error('Périphérique mobile USB requis.');
  }
  const raw = await runMtpPowerShellAction({
    action: 'list',
    segments: decoded,
  });
  const list = Array.isArray(raw) ? raw : raw && raw.name ? [raw] : [];
  const items = list
    .map((ent) => {
      const name = String(ent.name || '').trim();
      const isDirectory = Boolean(ent.isDirectory);
      if (!name || (!isDirectory && name.toLowerCase().endsWith('.ini'))) return null;
      const ext = path.extname(name).toLowerCase();
      return {
        name,
        path: joinMtpPath(normalized, name),
        isDirectory,
        size: isDirectory ? 0 : Math.max(0, Number(ent.size) || 0),
        modifiedAt: Number(ent.modifiedAt) || Date.now(),
        mimeType: isDirectory ? 'inode/directory' : MIME_TYPES[ext] || 'application/octet-stream',
      };
    })
    .filter(Boolean);
  items.sort((a, b) => {
    if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
    return a.name.localeCompare(b.name, 'fr');
  });
  return {
    path: normalized,
    parentPath: getMtpParentPath(normalized),
    items,
  };
}

async function inspectMtpPaths(mtpPaths) {
  const valid = (mtpPaths || [])
    .filter((p) => isMtpPath(p))
    .map((p) => {
      const normalized = normalizeMtpPath(p);
      return { path: normalized, segments: parseMtpPath(normalized).decoded };
    })
    .filter((x) => x.segments.length > 0);
  if (valid.length === 0) return [];
  const raw = await runMtpPowerShellAction({ action: 'stat', items: valid });
  const list = Array.isArray(raw) ? raw : raw && raw.path ? [raw] : [];
  return list
    .filter((x) => x && x.exists)
    .map((x) => {
      const name = String(x.name || getMtpBaseName(x.path));
      const isDirectory = Boolean(x.isDirectory);
      const ext = path.extname(name).toLowerCase();
      return {
        name,
        path: String(x.path),
        isDirectory,
        size: isDirectory ? 0 : Math.max(0, Number(x.size) || 0),
        modifiedAt: Number(x.modifiedAt) || Date.now(),
        mimeType: isDirectory ? 'inode/directory' : MIME_TYPES[ext] || 'application/octet-stream',
      };
    });
}

async function resolveMtpReadLocalPath(mtpPath) {
  const normalized = normalizeMtpPath(mtpPath);
  const cacheKey = normalized.toLowerCase();
  const existing = mtpReadTempCache.get(cacheKey);
  if (existing && existing.expiresAt > Date.now() && fs.existsSync(existing.localPath)) {
    existing.expiresAt = Date.now() + 25000;
    return existing.localPath;
  }
  if (existing) {
    mtpReadTempCache.delete(cacheKey);
    try {
      fs.rmSync(existing.tempDir, { recursive: true, force: true });
    } catch {}
  }

  const { decoded } = parseMtpPath(normalized);
  if (decoded.length < 2) {
    throw new Error('Fichier mobile USB invalide.');
  }
  const tempDir = path.join(
    os.tmpdir(),
    `pivot-mtp-read-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );
  await fs.promises.mkdir(tempDir, { recursive: true });
  try {
    const res = await runMtpPowerShellAction(
      { action: 'export', segments: decoded, localDestDir: tempDir },
      180000
    );
    if (!res?.exported || !res?.localPath || !fs.existsSync(res.localPath)) {
      throw new Error('Impossible de lire ce fichier depuis le mobile USB.');
    }
    if (mtpReadTempCache.size >= 8) {
      const oldestKey = mtpReadTempCache.keys().next().value;
      if (oldestKey) {
        const old = mtpReadTempCache.get(oldestKey);
        mtpReadTempCache.delete(oldestKey);
        if (old?.tempDir) {
          fs.promises.rm(old.tempDir, { recursive: true, force: true }).catch(() => {});
        }
      }
    }
    mtpReadTempCache.set(cacheKey, {
      tempDir,
      localPath: res.localPath,
      expiresAt: Date.now() + 25000,
    });
    setTimeout(() => {
      const cur = mtpReadTempCache.get(cacheKey);
      if (cur && cur.expiresAt <= Date.now()) {
        mtpReadTempCache.delete(cacheKey);
        fs.promises.rm(cur.tempDir, { recursive: true, force: true }).catch(() => {});
      }
    }, 26000);
    return res.localPath;
  } catch (err) {
    fs.promises.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    throw err;
  }
}

async function resolveUniqueMtpTargetName(destMtpDir, desiredName, isDirectory) {
  let existingNames = new Set();
  try {
    const listing = await listMtpDirectory(destMtpDir);
    existingNames = new Set(listing.items.map((i) => i.name.toLowerCase()));
  } catch {
    return desiredName;
  }
  const cleanName = String(desiredName || (isDirectory ? 'dossier' : 'fichier')).trim();
  if (!existingNames.has(cleanName.toLowerCase())) {
    return cleanName;
  }
  const ext = isDirectory ? '' : path.extname(cleanName);
  const stem = ext ? cleanName.slice(0, -ext.length) : cleanName;
  for (let i = 1; i < 500; i += 1) {
    const candidate = `${stem} (${i})${ext}`;
    if (!existingNames.has(candidate.toLowerCase())) {
      return candidate;
    }
  }
  return `${stem}_${Date.now()}${ext}`;
}

async function importLocalFileToMtpFilePath(localTempFilePath, targetMtpFilePath) {
  const normalized = normalizeMtpPath(targetMtpFilePath);
  const { decoded } = parseMtpPath(normalized);
  if (decoded.length < 2) {
    throw new Error('Ouvrez d’abord le stockage interne ou un dossier du mobile USB.');
  }
  const destDirSegments = decoded.slice(0, -1);
  invalidateMtpTempCache(normalized);
  const res = await runMtpPowerShellAction(
    {
      action: 'import',
      segments: destDirSegments,
      localSrcPath: localTempFilePath,
      overwrite: true,
    },
    180000
  );
  if (!res?.imported) {
    throw new Error('Impossible d’écrire le fichier sur le mobile USB.');
  }
}

async function createMtpDirectory(mtpDirPath) {
  const { decoded } = parseMtpPath(mtpDirPath);
  if (decoded.length < 2) {
    throw new Error('Ouvrez le stockage interne du mobile avant de créer un dossier.');
  }
  await runMtpPowerShellAction({ action: 'mkdir', segments: decoded }, 30000);
}

async function renameMtpPath(fromMtpPath, toMtpPath) {
  const fromNorm = normalizeMtpPath(fromMtpPath);
  const toNorm = normalizeMtpPath(toMtpPath);
  const fromSegs = parseMtpPath(fromNorm).decoded;
  const toSegs = parseMtpPath(toNorm).decoded;
  if (fromSegs.length < 2 || toSegs.length < 2) {
    throw new Error('Chemin MTP invalide pour le renommage.');
  }
  const newName = toSegs[toSegs.length - 1];
  invalidateMtpTempCache(fromNorm);
  invalidateMtpTempCache(toNorm);
  await runMtpPowerShellAction(
    { action: 'rename', fromSegments: fromSegs, newName },
    30000
  );
}

async function deleteMtpPath(mtpPath) {
  const normalized = normalizeMtpPath(mtpPath);
  const { decoded } = parseMtpPath(normalized);
  if (decoded.length < 2) {
    throw new Error('Impossible de supprimer la racine du mobile USB.');
  }
  invalidateMtpTempCache(normalized);
  await runMtpPowerShellAction({ action: 'delete', segments: decoded }, 45000);
}

async function getDesktopStorageDrives(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && cachedDrivesResult && now - cachedDrivesTimestamp < DRIVES_CACHE_TTL_MS) {
    return cachedDrivesResult;
  }
  if (drivesInFlightPromise && !forceRefresh) {
    return drivesInFlightPromise;
  }
  drivesInFlightPromise = Promise.allSettled([
    computeDesktopStorageDrivesUncached(),
    process.platform === 'win32' ? getDesktopMtpDrives(forceRefresh) : Promise.resolve([]),
  ])
    .then(([fixedRes, mtpRes]) => {
      const fixedDrives = fixedRes.status === 'fulfilled' && Array.isArray(fixedRes.value)
        ? fixedRes.value
        : [];
      const mtpDrives = mtpRes.status === 'fulfilled' && Array.isArray(mtpRes.value)
        ? mtpRes.value
        : [];
      const merged = [...fixedDrives];
      const seenRoots = new Set(merged.map((d) => String(d.rootPath || '').toLowerCase()));
      for (const m of mtpDrives) {
        const key = String(m.rootPath || '').toLowerCase();
        if (key && !seenRoots.has(key)) {
          seenRoots.add(key);
          merged.push(m);
        }
      }
      cachedDrivesResult = merged;
      cachedDrivesTimestamp = Date.now();
      return merged;
    })
    .finally(() => {
      drivesInFlightPromise = null;
    });
  return drivesInFlightPromise;
}

function normalizeDesktopPath(rawPath) {
  const trimmed = String(rawPath || '').trim();
  if (isMtpPath(trimmed)) {
    return normalizeMtpPath(trimmed);
  }
  if (/^[a-zA-Z]:$/.test(trimmed)) {
    return `${trimmed}\\`;
  }
  return path.resolve(trimmed);
}

function getDesktopParentPath(targetPath) {
  if (isMtpPath(targetPath)) {
    return getMtpParentPath(targetPath);
  }
  const clean = normalizeDesktopPath(targetPath);
  const root = path.parse(clean).root;
  if (clean.toLowerCase() === root.toLowerCase()) return null;
  const parent = path.dirname(clean);
  return parent || null;
}

async function listDesktopDirectory(targetPath) {
  if (isMtpPath(targetPath)) {
    return listMtpDirectory(targetPath);
  }
  const resolved = normalizeDesktopPath(targetPath);
  const dirents = await fs.promises.readdir(resolved, { withFileTypes: true });
  const visibleEntries = dirents.filter((ent) => {
    const lower = ent.name.toLowerCase();
    if (!ent.isDirectory() && lower.endsWith('.ini')) return false;
    return (
      ent.name !== '$Recycle.Bin' &&
      ent.name !== 'System Volume Information' &&
      ent.name !== 'pagefile.sys' &&
      ent.name !== 'hiberfil.sys' &&
      ent.name !== 'swapfile.sys'
    );
  });

  const mapped = await mapWithConcurrency(visibleEntries, 32, async (ent) => {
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
      if (ent.isSymbolicLink()) return null;
    }
    if (!isDirectory && ent.name.toLowerCase().endsWith('.ini')) return null;
    const ext = path.extname(ent.name).toLowerCase();
    return {
      name: ent.name,
      path: fullPath,
      isDirectory,
      size,
      modifiedAt,
      mimeType: isDirectory
        ? 'inode/directory'
        : MIME_TYPES[ext] || 'application/octet-stream',
    };
  });

  const items = mapped.filter(Boolean);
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

async function measureDesktopFolderSize(rawPath) {
  if (isMtpPath(rawPath)) {
    throw new Error('Le calcul des tailles MTP n’est pas disponible.');
  }
  const rootPath = normalizeDesktopPath(rawPath);
  const visited = new Set();
  const subfolders = [];

  async function walk(dirPath) {
    const normKey = dirPath.replace(/[\\/]+$/, '').toLowerCase();
    if (visited.has(normKey)) return 0;
    visited.add(normKey);

    let entries;
    try {
      entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
    } catch (err) {
      if (dirPath === rootPath) throw err;
      return 0;
    }

    let totalBytes = 0;
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const entryPath = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        const subTotal = await walk(entryPath);
        totalBytes += subTotal;
        subfolders.push({ path: entryPath, size: subTotal });
      } else if (entry.isFile()) {
        try {
          const stats = await fs.promises.stat(entryPath);
          totalBytes += stats.size;
        } catch {
          // Ignore unreadable individual file
        }
      }
    }
    return totalBytes;
  }

  const size = await walk(rootPath);
  return { size, subfolders };
}

async function calculateDesktopFolderSizes(rawPaths) {
  const paths = Array.isArray(rawPaths) ? Array.from(new Set(rawPaths.filter(Boolean))) : [];
  return mapWithConcurrency(paths, 3, async (folderPath) => {
    try {
      const result = await measureDesktopFolderSize(folderPath);
      return {
        path: folderPath,
        size: result.size,
        subfolders: result.subfolders,
      };
    } catch (err) {
      return {
        path: folderPath,
        error: err instanceof Error ? err.message : 'Impossible de lire ce dossier.',
      };
    }
  });
}

async function inspectDesktopPaths(rawPaths) {
  const list = Array.isArray(rawPaths) ? rawPaths.filter(Boolean) : [];
  const mtpRaw = list.filter((p) => isMtpPath(p));
  const fsRaw = list.filter((p) => !isMtpPath(p));
  const results = [];

  if (mtpRaw.length > 0) {
    try {
      const mtpItems = await inspectMtpPaths(mtpRaw);
      results.push(...mtpItems);
    } catch {
      // Skip unreachable MTP paths
    }
  }

  for (const raw of fsRaw) {
    try {
      const resolved = normalizeDesktopPath(raw);
      if (!resolved || !fs.existsSync(resolved)) continue;
      const st = await fs.promises.stat(resolved);
      const isDirectory = st.isDirectory();
      const name = path.basename(resolved) || resolved;
      const ext = path.extname(name).toLowerCase();
      results.push({
        name,
        path: resolved,
        isDirectory,
        size: isDirectory ? 0 : st.size,
        modifiedAt: st.mtimeMs || Date.now(),
        mimeType: isDirectory
          ? 'inode/directory'
          : MIME_TYPES[ext] || 'application/octet-stream',
      });
    } catch {
      // Skip unreadable path
    }
  }
  return results;
}

function streamFileWithRange(req, res, targetPath, mimeType, extraHeaders = {}) {
  const stat = fs.statSync(targetPath);
  const totalSize = stat.size;
  const baseHeaders = {
    ...extraHeaders,
    'Content-Type': mimeType || 'application/octet-stream',
    'Accept-Ranges': 'bytes',
    'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges',
    'Cache-Control': 'no-store',
  };
  const rangeHeader = String(req.headers.range || '');
  if (rangeHeader.startsWith('bytes=') && totalSize > 0) {
    const spec = rangeHeader.slice(6).trim();
    const dash = spec.indexOf('-');
    let start = 0;
    let end = totalSize - 1;
    if (dash >= 0) {
      const sPart = spec.slice(0, dash).trim();
      const ePart = spec.slice(dash + 1).trim();
      if (sPart) start = Number.parseInt(sPart, 10) || 0;
      if (ePart) end = Number.parseInt(ePart, 10) || totalSize - 1;
    }
    if (start < 0) start = 0;
    if (end >= totalSize) end = totalSize - 1;
    if (start > end) start = 0;
    const chunkSize = end - start + 1;
    res.writeHead(206, {
      ...baseHeaders,
      'Content-Range': `bytes ${start}-${end}/${totalSize}`,
      'Content-Length': String(chunkSize),
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(targetPath, { start, end }).pipe(res);
    return;
  }

  res.writeHead(200, {
    ...baseHeaders,
    'Content-Length': String(totalSize),
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  fs.createReadStream(targetPath).pipe(res);
}

function pipeStreamToFile(readable, destPath) {
  return new Promise((resolve, reject) => {
    let written = 0;
    const ws = fs.createWriteStream(destPath);
    readable.on('data', (chunk) => {
      written += chunk.length;
    });
    readable.on('error', (err) => {
      ws.destroy();
      reject(err);
    });
    ws.on('error', reject);
    ws.on('finish', () => resolve(written));
    readable.pipe(ws);
  });
}

function openDesktopHttpStream(targetUrl, method, headers = {}, hop = 0) {
  return new Promise((resolve, reject) => {
    if (hop > 5) {
      reject(new Error('Trop de redirections HTTP'));
      return;
    }
    const parsed = new URL(targetUrl);
    const mod = parsed.protocol === 'https:' ? https : http;
    const cleanHeaders = {};
    for (const [k, v] of Object.entries(headers || {})) {
      if (v != null && k.toLowerCase() !== 'host') {
        cleanHeaders[k] = v;
      }
    }
    const req = mod.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
        path: `${parsed.pathname}${parsed.search}`,
        method: String(method || 'GET').toUpperCase(),
        headers: cleanHeaders,
        timeout: 180000,
        rejectUnauthorized: false,
      },
      (res) => {
        const status = res.statusCode || 200;
        if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
          res.resume();
          const nextUrl = new URL(res.headers.location, parsed).toString();
          openDesktopHttpStream(nextUrl, method, headers, hop + 1).then(resolve, reject);
          return;
        }
        if (status >= 400) {
          res.resume();
          reject(new Error(`Erreur serveur distant HTTP ${status}`));
          return;
        }
        resolve(res);
      }
    );
    req.on('error', reject);
    req.end();
  });
}

async function createNodeFtpStreamConnection({ host, port = 21, username = 'anonymous', password = '', anonymous = false }) {
  const cleanHost = sanitizeDesktopRemoteHost(host);
  if (!cleanHost) throw new Error('Adresse FTP requise.');
  const socket = net.createConnection({ host: cleanHost, port: port || 21 });
  socket.setTimeout(180000);
  let buf = '';
  const lineQueue = [];
  let waiter = null;

  socket.on('data', (chunk) => {
    buf += chunk.toString('utf8');
    const lines = buf.split(/\r?\n/);
    buf = lines.pop() || '';
    for (const l of lines) {
      if (waiter) {
        const fn = waiter;
        waiter = null;
        fn(l);
      } else {
        lineQueue.push(l);
      }
    }
  });

  const nextLine = () =>
    lineQueue.length > 0
      ? Promise.resolve(lineQueue.shift())
      : new Promise((resolve, reject) => {
          waiter = resolve;
          socket.once('error', reject);
          socket.once('close', () => reject(new Error('Connexion FTP fermée')));
        });

  const readResp = async () => {
    let first = await nextLine();
    if (/^\d{3}-/.test(first)) {
      const code = first.slice(0, 3);
      while (true) {
        const next = await nextLine();
        if (next.startsWith(`${code} `)) {
          first = next;
          break;
        }
      }
    }
    return first;
  };

  const cmd = async (line) => {
    socket.write(`${line}\r\n`);
    return readResp();
  };

  await new Promise((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('error', reject);
  });
  await readResp();
  const effectiveUser = anonymous || !username ? 'anonymous' : username;
  const effectivePass = anonymous ? 'anonymous@pivot' : password || '';
  const rUser = await cmd(`USER ${effectiveUser}`);
  if (rUser.startsWith('331')) {
    const rPass = await cmd(`PASS ${effectivePass}`);
    if (rPass.startsWith('5')) throw new Error(`Authentification FTP refusée : ${rPass}`);
  } else if (rUser.startsWith('5')) {
    throw new Error(`Utilisateur FTP refusé : ${rUser}`);
  }
  await cmd('TYPE I');
  await cmd('OPTS UTF8 ON').catch(() => '');

  const connectPassiveSocket = (targetHost, targetPort, timeoutMs = 4000) =>
    new Promise((resolve, reject) => {
      const s = net.createConnection({ host: targetHost, port: targetPort });
      let settled = false;
      const done = (err) => {
        if (settled) return;
        settled = true;
        s.setTimeout(0);
        if (err) {
          try { s.destroy(); } catch {}
          reject(err);
        } else {
          resolve(s);
        }
      };
      s.setTimeout(timeoutMs, () => done(new Error('Délai PASV dépassé')));
      s.once('connect', () => done(null));
      s.once('error', (err) => done(err));
    });

  const openPassive = async () => {
    const pasv = await cmd('PASV');
    const m = pasv.match(/\((\d+),(\d+),(\d+),(\d+),(\d+),(\d+)\)/);
    if (!m) throw new Error(`Réponse PASV FTP invalide : ${pasv}`);
    const dataHost = `${m[1]}.${m[2]}.${m[3]}.${m[4]}`;
    const dataPort = Number.parseInt(m[5], 10) * 256 + Number.parseInt(m[6], 10);
    // Over Tailscale, FTP servers often reply with an unreachable local 192.168/127.0.0.1/0.0.0.0 IP in PASV.
    const pasvUnroutable =
      dataHost === '0.0.0.0' || dataHost.startsWith('127.');
    if (!pasvUnroutable && dataHost.toLowerCase() !== cleanHost.toLowerCase()) {
      try {
        return await connectPassiveSocket(dataHost, dataPort, 2500);
      } catch {
        // Fall back to control host (Tailscale IP / DNS) on the same PASV data port
      }
    }
    return connectPassiveSocket(cleanHost, dataPort, 8000);
  };

  return { socket, cmd, readResp, openPassive };
}

function parseFtpListLine(line, parentPath) {
  const trimmed = String(line || '').trim();
  if (!trimmed) return null;

  // Unix-style LIST: drwxr-xr-x 2 user group 4096 Jan 01 12:00 name
  const unixMatch = trimmed.match(
    /^([dl-])([rwxsStT-]{9})\s+\d+\s+\S+\s+\S+\s+(\d+)\s+\S+\s+\d+\s+[\d:]+\s+(.+)$/
  );
  if (unixMatch) {
    const typeChar = unixMatch[1];
    const size = Number.parseInt(unixMatch[3], 10) || 0;
    let name = unixMatch[4].trim();
    if (typeChar === 'l' && name.includes(' -> ')) {
      name = name.split(' -> ')[0].trim();
    }
    if (!name || name === '.' || name === '..') return null;
    const base = parentPath === '/' ? '' : parentPath.replace(/\/+$/, '');
    return {
      name,
      path: `${base}/${name}`,
      isDirectory: typeChar === 'd',
      size,
    };
  }

  // Windows IIS FTP LIST: 04-12-26  02:30PM       <DIR>          folder
  const iisMatch = trimmed.match(
    /^\d{2}-\d{2}-\d{2,4}\s+\d{2}:\d{2}(?:AM|PM)?\s+(<DIR>|\d+)\s+(.+)$/i
  );
  if (iisMatch) {
    const isDir = iisMatch[1].toUpperCase() === '<DIR>';
    const size = isDir ? 0 : Number.parseInt(iisMatch[1], 10) || 0;
    const name = iisMatch[2].trim();
    if (!name || name === '.' || name === '..') return null;
    const base = parentPath === '/' ? '' : parentPath.replace(/\/+$/, '');
    return {
      name,
      path: `${base}/${name}`,
      isDirectory: isDir,
      size,
    };
  }

  return null;
}

function readSocketAll(sock) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    sock.on('data', (c) => chunks.push(c));
    sock.on('end', () => resolve(Buffer.concat(chunks)));
    sock.on('error', reject);
  });
}

async function handleDesktopFtpRequest(payload) {
  const {
    action,
    host,
    port = 21,
    username = 'anonymous',
    password = '',
    anonymous = false,
    path: ftpPath = '/',
    fromPath = '',
    toPath = '',
    dataBase64 = '',
    isDirectory = false,
  } = payload || {};

  if (!host) throw new Error('Adresse FTP requise.');
  const ftp = await createNodeFtpStreamConnection({
    host,
    port,
    username,
    password,
    anonymous,
  });

  try {
    const cleanPath = ftpPath ? `/${String(ftpPath).replace(/^\/+/, '')}` : '/';

    if (action === 'browse') {
      const dataSock = await ftp.openPassive();
      const listResp = await ftp.cmd(`LIST ${cleanPath}`);
      if (listResp.startsWith('5')) {
        try { dataSock.destroy(); } catch {}
        throw new Error(`Lecture FTP refusée : ${listResp}`);
      }
      const rawBuf = await readSocketAll(dataSock);
      await ftp.readResp().catch(() => '');
      const lines = rawBuf.toString('utf8').split(/\r?\n/);
      const items = [];
      for (const l of lines) {
        const parsed = parseFtpListLine(l, cleanPath);
        if (parsed && (parsed.isDirectory || !parsed.name.toLowerCase().endsWith('.ini'))) {
          items.push(parsed);
        }
      }
      items.sort((a, b) => {
        if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
        return a.name.localeCompare(b.name, 'fr');
      });
      return { items };
    }

    if (action === 'download') {
      const dataSock = await ftp.openPassive();
      const retrResp = await ftp.cmd(`RETR ${cleanPath}`);
      if (retrResp.startsWith('5')) {
        try { dataSock.destroy(); } catch {}
        throw new Error(`Téléchargement FTP refusé : ${retrResp}`);
      }
      const buf = await readSocketAll(dataSock);
      await ftp.readResp().catch(() => '');
      return { dataBase64: buf.toString('base64') };
    }

    if (action === 'upload') {
      const bytes = Buffer.from(dataBase64 || '', 'base64');
      const dataSock = await ftp.openPassive();
      const storResp = await ftp.cmd(`STOR ${cleanPath}`);
      if (storResp.startsWith('5')) {
        try { dataSock.destroy(); } catch {}
        throw new Error(`Envoi FTP refusé : ${storResp}`);
      }
      await new Promise((resolve, reject) => {
        dataSock.on('error', reject);
        dataSock.end(bytes, resolve);
      });
      await ftp.readResp().catch(() => '');
      return { uploaded: true };
    }

    if (action === 'mkdir') {
      const mkdResp = await ftp.cmd(`MKD ${cleanPath}`);
      if (mkdResp.startsWith('5')) {
        throw new Error(`Création dossier FTP refusée : ${mkdResp}`);
      }
      return { created: true };
    }

    if (action === 'rename') {
      const src = `/${String(fromPath).replace(/^\/+/, '')}`;
      const dst = `/${String(toPath).replace(/^\/+/, '')}`;
      const r1 = await ftp.cmd(`RNFR ${src}`);
      if (r1.startsWith('5')) throw new Error(`Renommage FTP refusé : ${r1}`);
      const r2 = await ftp.cmd(`RNTO ${dst}`);
      if (r2.startsWith('5')) throw new Error(`Renommage FTP refusé : ${r2}`);
      return { renamed: true };
    }

    if (action === 'delete') {
      if (isDirectory) {
        const removeDirRecursive = async (dir) => {
          const dataSock = await ftp.openPassive();
          const listResp = await ftp.cmd(`LIST ${dir}`);
          if (!listResp.startsWith('5')) {
            const rawBuf = await readSocketAll(dataSock);
            await ftp.readResp().catch(() => '');
            for (const l of rawBuf.toString('utf8').split(/\r?\n/)) {
              const entry = parseFtpListLine(l, dir);
              if (!entry) continue;
              if (entry.isDirectory) {
                await removeDirRecursive(entry.path);
              } else {
                await ftp.cmd(`DELE ${entry.path}`);
              }
            }
          } else {
            try { dataSock.destroy(); } catch {}
          }
          const rmdResp = await ftp.cmd(`RMD ${dir}`);
          if (rmdResp.startsWith('5')) {
            throw new Error(`Suppression dossier FTP refusée : ${rmdResp}`);
          }
        };
        await removeDirRecursive(cleanPath);
      } else {
        const delResp = await ftp.cmd(`DELE ${cleanPath}`);
        if (delResp.startsWith('5')) {
          throw new Error(`Suppression FTP refusée : ${delResp}`);
        }
      }
      return { deleted: true };
    }

    throw new Error(`Action FTP non supportée : ${action}`);
  } finally {
    if (ftp && ftp.socket) {
      try {
        ftp.socket.destroy();
      } catch {
        // Ignore close error
      }
    }
  }
}

async function handleDesktopRemoteTransfer(payload) {
  const { source, dest } = payload || {};
  if (!source || !dest) {
    throw new Error('Source et destination requises.');
  }

  let ftpSrc = null;
  let ftpDst = null;
  let tempInDir = null;
  try {
    let sourceStream = null;
    let knownSize = -1;
    const srcProto = String(source.protocol || '').toLowerCase();

    if (srcProto === 'desktop-fs') {
      if (isMtpPath(source.path)) {
        const localTmp = await resolveMtpReadLocalPath(source.path);
        knownSize = fs.statSync(localTmp).size;
        sourceStream = fs.createReadStream(localTmp);
      } else {
        const abs = normalizeDesktopPath(source.path);
        knownSize = fs.statSync(abs).size;
        sourceStream = fs.createReadStream(abs);
      }
    } else if (srcProto === 'smb') {
      const unc = resolveUncPath(source.host, source.path);
      knownSize = fs.statSync(unc).size;
      sourceStream = fs.createReadStream(unc);
    } else if (srcProto === 'ftp') {
      ftpSrc = await createNodeFtpStreamConnection(source);
      const sizeResp = await ftpSrc.cmd(`SIZE ${source.path}`).catch(() => '');
      if (sizeResp.startsWith('213 ')) {
        knownSize = Number.parseInt(sizeResp.slice(4).trim(), 10) || -1;
      }
      const dataSock = await ftpSrc.openPassive();
      const retrResp = await ftpSrc.cmd(`RETR ${source.path}`);
      if (retrResp.startsWith('5')) throw new Error(`Lecture FTP refusée : ${retrResp}`);
      sourceStream = dataSock;
    } else {
      const res = await openDesktopHttpStream(source.url, 'GET', source.headers || {});
      const cl = Number.parseInt(String(res.headers['content-length'] || ''), 10);
      if (Number.isFinite(cl) && cl >= 0) knownSize = cl;
      sourceStream = res;
    }

    const dstProto = String(dest.protocol || '').toLowerCase();
    if (dstProto === 'desktop-fs') {
      if (isMtpPath(dest.path)) {
        const fileName = getMtpBaseName(dest.path);
        tempInDir = path.join(
          os.tmpdir(),
          `pivot-mtp-remote-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
        );
        await fs.promises.mkdir(tempInDir, { recursive: true });
        const tmpFile = path.join(tempInDir, fileName);
        const written = await pipeStreamToFile(sourceStream, tmpFile);
        await importLocalFileToMtpFilePath(tmpFile, dest.path);
        return { transferred: true, bytes: written };
      }
      const abs = normalizeDesktopPath(dest.path);
      await fs.promises.mkdir(path.dirname(abs), { recursive: true });
      const written = await pipeStreamToFile(sourceStream, abs);
      return { transferred: true, bytes: written };
    }
    if (dstProto === 'smb') {
      const unc = resolveUncPath(dest.host, dest.path);
      await fs.promises.mkdir(path.dirname(unc), { recursive: true });
      const written = await pipeStreamToFile(sourceStream, unc);
      return { transferred: true, bytes: written };
    }
    if (dstProto === 'ftp') {
      ftpDst = await createNodeFtpStreamConnection(dest);
      const parts = String(dest.path || '').split('/').filter(Boolean);
      parts.pop();
      let acc = '';
      for (const seg of parts) {
        acc += `/${seg}`;
        await ftpDst.cmd(`MKD ${acc}`).catch(() => '');
      }
      const dataSock = await ftpDst.openPassive();
      const storResp = await ftpDst.cmd(`STOR ${dest.path}`);
      if (storResp.startsWith('5')) throw new Error(`Envoi FTP refusé : ${storResp}`);
      const written = await new Promise((resolve, reject) => {
        let total = 0;
        sourceStream.on('data', (c) => { total += c.length; });
        sourceStream.on('error', reject);
        dataSock.on('error', reject);
        dataSock.on('finish', () => resolve(total));
        sourceStream.pipe(dataSock);
      });
      await ftpDst.readResp().catch(() => '');
      return { transferred: true, bytes: written };
    }

    // HTTP / WebDAV / Wi-Fi LAN streaming PUT/POST
    const parsed = new URL(dest.url);
    const mod = parsed.protocol === 'https:' ? https : http;
    const outHeaders = { ...(dest.headers || {}) };
    if (knownSize >= 0) {
      outHeaders['Content-Length'] = String(knownSize);
    }
    const written = await new Promise((resolve, reject) => {
      let total = 0;
      const req = mod.request(
        {
          hostname: parsed.hostname,
          port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
          path: `${parsed.pathname}${parsed.search}`,
          method: String(dest.method || (dstProto === 'webdav' ? 'PUT' : 'POST')).toUpperCase(),
          headers: outHeaders,
          timeout: 180000,
          rejectUnauthorized: false,
        },
        (res) => {
          res.resume();
          if ((res.statusCode || 200) >= 400) {
            reject(new Error(`Erreur serveur distant HTTP ${res.statusCode}`));
          } else {
            resolve(total);
          }
        }
      );
      req.on('error', reject);
      sourceStream.on('data', (c) => { total += c.length; });
      sourceStream.on('error', reject);
      sourceStream.pipe(req);
    });
    return { transferred: true, bytes: written };
  } finally {
    if (ftpSrc && ftpSrc.socket) try { ftpSrc.socket.destroy(); } catch {}
    if (ftpDst && ftpDst.socket) try { ftpDst.socket.destroy(); } catch {}
    if (tempInDir) {
      fs.promises.rm(tempInDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}

function startWindowsWifiShareServer(port = LAN_SHARE_PORT, onActivePort) {
  return new Promise((resolve) => {
    let activePort = port;
    const server = http.createServer(async (req, res) => {
      const hostnameLabel = `Pivot (${os.hostname()})`;
      const corsHeaders = {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, HEAD, POST, PUT, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, X-File-Name, X-Relative-Dir, Range',
        'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges',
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
        const hostHeader = req.headers.host || `${ifaces[0]?.ip || '127.0.0.1'}:${activePort}`;
        const baseUrl = `http://${hostHeader}`;

        const sanitizeRelSegments = (rawRel) => {
          if (!rawRel) return [];
          return String(rawRel)
            .split(/[\\/]+/)
            .map((s) => s.trim())
            .filter((s) => s && s !== '.' && s !== '..');
        };

        if (reqPath === '/mkdir' && req.method === 'POST') {
          const xRelHeader = req.headers['x-relative-dir'];
          let rawRel = xRelHeader ? decodeURIComponent(String(xRelHeader)) : '';
          if (!rawRel) rawRel = reqUrl.searchParams.get('relDir') || '';
          const relSegments = sanitizeRelSegments(rawRel);
          const downloadsDir = path.join(os.homedir(), 'Downloads');
          const baseDir = fs.existsSync(downloadsDir) ? downloadsDir : os.homedir();
          const targetDir = relSegments.length > 0 ? path.join(baseDir, ...relSegments) : baseDir;
          await fs.promises.mkdir(targetDir, { recursive: true });
          refreshWindowsSharedIndex();
          res.writeHead(200, {
            ...corsHeaders,
            'Content-Type': 'application/json; charset=utf-8',
          });
          res.end(JSON.stringify({ created: true, relDir: relSegments.join('/') }));
          return;
        }

        if (req.method === 'POST' || req.method === 'PUT') {
          const xFileHeader = req.headers['x-file-name'];
          let rawName = xFileHeader ? decodeURIComponent(String(xFileHeader)) : '';
          if (!rawName) rawName = reqUrl.searchParams.get('name') || '';
          if (!rawName && reqPath.length > 1 && reqPath !== '/upload') {
            rawName = decodeURIComponent(reqPath.slice(reqPath.lastIndexOf('/') + 1));
          }
          const xRelHeader = req.headers['x-relative-dir'];
          let rawRel = xRelHeader ? decodeURIComponent(String(xRelHeader)) : '';
          if (!rawRel) rawRel = reqUrl.searchParams.get('relDir') || '';
          const relSegments = sanitizeRelSegments(rawRel);

          const safeName = path.basename(rawName || `transfert-${Date.now()}.bin`);
          const downloadsDir = path.join(os.homedir(), 'Downloads');
          const baseDir = fs.existsSync(downloadsDir) ? downloadsDir : os.homedir();
          const destDir = relSegments.length > 0 ? path.join(baseDir, ...relSegments) : baseDir;
          await fs.promises.mkdir(destDir, { recursive: true });
          const destPath = path.join(destDir, safeName);
          const written = await pipeStreamToFile(req, destPath);
          refreshWindowsSharedIndex();
          res.writeHead(200, {
            ...corsHeaders,
            'Content-Type': 'application/json; charset=utf-8',
          });
          res.end(
            JSON.stringify({
              saved: true,
              name: safeName,
              relDir: relSegments.join('/'),
              size: written,
            })
          );
          return;
        }

        if (reqPath === '/' || reqPath === '/index.html') {
          const cats = ['Photos', 'Videos', 'Audio', 'Documents'];
          if (accept.includes('application/json') || reqUrl.searchParams.get('format') === 'json') {
            const payload = [
              {
                name: 'Dossiers PC',
                url: `${baseUrl}/dir/`,
                isDirectory: true,
              },
              ...cats.map((c) => ({
                name: c,
                url: `${baseUrl}/folder/${c}/`,
                isDirectory: true,
              })),
            ];
            res.writeHead(200, {
              ...corsHeaders,
              'Content-Type': 'application/json; charset=utf-8',
            });
            res.end(JSON.stringify(payload));
            return;
          }
          const html = `<!doctype html><html><head><meta charset="utf-8"><title>${hostnameLabel}</title></head><body><h2>${hostnameLabel}</h2><ul><li><a href="/dir/">Dossiers PC/</a></li>${cats
            .map((c) => `<li><a href="/folder/${c}/">${c}/</a></li>`)
            .join('')}</ul></body></html>`;
          res.writeHead(200, { ...corsHeaders, 'Content-Type': 'text/html; charset=utf-8' });
          res.end(html);
          return;
        }

        if (reqPath === '/dir' || reqPath.startsWith('/dir/')) {
          const rawDirParam = reqUrl.searchParams.get('path') || '';
          let targetDirPath = rawDirParam.trim();
          if (!targetDirPath && reqPath.length > 5) {
            try {
              targetDirPath = decodeURIComponent(reqPath.slice(5));
            } catch {
              targetDirPath = '';
            }
          }
          if (!targetDirPath) {
            const folders = getDesktopUserFolders();
            const drives = await getDesktopStorageDrives(false).catch(() => []);
            const out = [
              ...folders.map((f) => ({
                name: f.label,
                url: `${baseUrl}/dir/?path=${encodeURIComponent(f.path)}`,
                isDirectory: true,
              })),
              ...drives.map((d) => ({
                name: d.isMtp ? `${d.label} (USB)` : `${d.label} (${d.letter})`,
                url: `${baseUrl}/dir/?path=${encodeURIComponent(d.rootPath)}`,
                isDirectory: true,
              })),
            ];
            res.writeHead(200, { ...corsHeaders, 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify(out));
            return;
          }
          const listing = await listDesktopDirectory(targetDirPath);
          const out = listing.items.map((item) => ({
            name: item.name,
            url: item.isDirectory
              ? `${baseUrl}/dir/?path=${encodeURIComponent(item.path)}`
              : `${baseUrl}/dir-file/?path=${encodeURIComponent(item.path)}`,
            isDirectory: item.isDirectory,
            size: item.size,
          }));
          res.writeHead(200, { ...corsHeaders, 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify(out));
          return;
        }

        if (reqPath === '/dir-file' || reqPath === '/dir-file/') {
          const rawFilePath = reqUrl.searchParams.get('path') || '';
          if (!rawFilePath) {
            res.writeHead(400, { ...corsHeaders, 'Content-Type': 'text/plain' });
            res.end('Path required');
            return;
          }
          if (isMtpPath(rawFilePath)) {
            if (req.method === 'DELETE') {
              await deleteMtpPath(rawFilePath);
              res.writeHead(200, { ...corsHeaders, 'Content-Type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify({ deleted: true }));
              return;
            }
            const localTmp = await resolveMtpReadLocalPath(rawFilePath);
            const ext = path.extname(localTmp).toLowerCase();
            streamFileWithRange(req, res, localTmp, MIME_TYPES[ext] || 'application/octet-stream', corsHeaders);
            return;
          }
          const resolved = normalizeDesktopPath(rawFilePath);
          if (!fs.existsSync(resolved)) {
            res.writeHead(404, { ...corsHeaders, 'Content-Type': 'text/plain' });
            res.end('Not found');
            return;
          }
          if (req.method === 'DELETE') {
            await fs.promises.unlink(resolved);
            res.writeHead(200, { ...corsHeaders, 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ deleted: true }));
            return;
          }
          const ext = path.extname(resolved).toLowerCase();
          streamFileWithRange(req, res, resolved, MIME_TYPES[ext] || 'application/octet-stream', corsHeaders);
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
            invalidateDesktopLibraryCache();
            res.writeHead(200, {
              ...corsHeaders,
              'Content-Type': 'application/json; charset=utf-8',
            });
            res.end(JSON.stringify({ deleted: true }));
            return;
          }
          streamFileWithRange(req, res, meta.fullPath, meta.mimeType || 'application/octet-stream', corsHeaders);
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

    const startUdpResponder = (boundPort) => {
      try {
        const udpSock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
        udpSock.on('error', () => {});
        udpSock.on('message', (msg, rinfo) => {
          try {
            const text = msg.toString('utf8').trim().toUpperCase();
            if (text.startsWith('PIVOT')) {
              const payload = JSON.stringify({
                pivot: true,
                deviceName: `Pivot (${os.hostname()})`,
                deviceType: 'pc',
                port: boundPort,
              });
              udpSock.send(Buffer.from(payload, 'utf8'), rinfo.port, rinfo.address);
            }
          } catch {
            // Ignore malformed UDP message
          }
        });
        udpSock.bind(8765);
        server.once('close', () => {
          try {
            udpSock.close();
          } catch {
            // Ignore
          }
        });
      } catch {
        // Ignore if UDP 8765 is already bound
      }
    };

    server.once('error', () => {
      const fallback = server.listen(0, '0.0.0.0', () => {
        const addr = fallback.address();
        activePort = addr && typeof addr === 'object' ? addr.port : port;
        if (onActivePort) onActivePort(activePort);
        startUdpResponder(activePort);
        resolve(fallback);
      });
      fallback.once('error', () => resolve(null));
    });

    server.listen(port, '0.0.0.0', () => {
      activePort = port;
      if (onActivePort) onActivePort(activePort);
      refreshWindowsSharedIndex();
      startUdpResponder(activePort);
      resolve(server);
    });
  });
}

function normalizeDesktopComparePath(p) {
  if (isMtpPath(p)) {
    return normalizeMtpPath(p).replace(/\/+$/, '').toLowerCase();
  }
  const clean = normalizeDesktopPath(p).replace(/[\\/]+$/, '');
  return process.platform === 'win32' ? clean.toLowerCase() : clean;
}

function isSameOrDescendantDesktopPath(ancestorPath, candidateDir) {
  const a = normalizeDesktopComparePath(ancestorPath);
  const c = normalizeDesktopComparePath(candidateDir);
  if (a === c) return true;
  const sep = isMtpPath(ancestorPath) || isMtpPath(candidateDir)
    ? '/'
    : process.platform === 'win32'
    ? '\\'
    : path.sep;
  return c.startsWith(a + sep);
}

async function resolveUniqueDesktopTarget(destDir, desiredName, isDirectory) {
  const cleanName = String(desiredName || (isDirectory ? 'dossier' : 'fichier')).trim();
  const firstCandidate = path.join(destDir, cleanName);
  if (!fs.existsSync(firstCandidate)) {
    return firstCandidate;
  }
  const ext = isDirectory ? '' : path.extname(cleanName);
  const stem = ext ? cleanName.slice(0, -ext.length) : cleanName;
  for (let i = 1; i < 500; i += 1) {
    const alt = path.join(destDir, `${stem} (${i})${ext}`);
    if (!fs.existsSync(alt)) {
      return alt;
    }
  }
  return path.join(destDir, `${stem}_${Date.now()}${ext}`);
}

async function copyDesktopRecursive(srcPath, destPath) {
  const st = await fs.promises.stat(srcPath);
  if (st.isDirectory()) {
    await fs.promises.mkdir(destPath, { recursive: true });
    const entries = await fs.promises.readdir(srcPath, { withFileTypes: true });
    for (const ent of entries) {
      const childSrc = path.join(srcPath, ent.name);
      const childDest = path.join(destPath, ent.name);
      await copyDesktopRecursive(childSrc, childDest);
    }
    return;
  }
  await fs.promises.mkdir(path.dirname(destPath), { recursive: true });
  await fs.promises.copyFile(srcPath, destPath);
}

async function copyOrMoveDesktopPaths({ fromPaths, toDirPath, mode, conflictAction = 'keep-both' }) {
  const list = Array.isArray(fromPaths) ? fromPaths.filter(Boolean) : [];
  if (list.length === 0 || !toDirPath) {
    throw new Error('Chemins source et dossier de destination requis.');
  }
  let destDir = normalizeDesktopPath(toDirPath);
  let destIsMtp = isMtpPath(destDir);
  if (destIsMtp) {
    const parsedDest = parseMtpPath(destDir);
    if (parsedDest.decoded.length === 1) {
      const listing = await listMtpDirectory(destDir);
      const firstVol =
        listing.items.find((i) =>
          /interne|internal|stockage|storage|dcim/i.test(i.name)
        ) || listing.items[0];
      if (!firstVol) {
        throw new Error(
          'Déverrouillez le téléphone USB et ouvrez son stockage interne.'
        );
      }
      destDir = firstVol.path;
    }
  } else {
    await fs.promises.mkdir(destDir, { recursive: true });
  }

  let processedCount = 0;
  let skippedCount = 0;
  const errors = [];
  const isMove = mode === 'move';

  for (const rawFrom of list) {
    let tempStageDir = null;
    try {
      const srcPath = normalizeDesktopPath(rawFrom);
      const srcIsMtp = isMtpPath(srcPath);

      if (srcIsMtp && destIsMtp) {
        const metaList = await inspectMtpPaths([srcPath]);
        const meta = metaList[0];
        if (!meta) {
          skippedCount += 1;
          continue;
        }
        if (meta.isDirectory && isSameOrDescendantDesktopPath(srcPath, destDir)) {
          errors.push(`Impossible de transférer « ${meta.name} » dans lui-même.`);
          skippedCount += 1;
          continue;
        }
        const srcParent = normalizeDesktopComparePath(getMtpParentPath(srcPath) || '');
        const destCompare = normalizeDesktopComparePath(destDir);
        if (isMove && srcParent === destCompare) {
          processedCount += 1;
          continue;
        }
        tempStageDir = path.join(
          os.tmpdir(),
          `pivot-mtp-x-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
        );
        await fs.promises.mkdir(tempStageDir, { recursive: true });
        const expRes = await runMtpPowerShellAction(
          { action: 'export', segments: parseMtpPath(srcPath).decoded, localDestDir: tempStageDir },
          180000
        );
        if (!expRes?.exported || !expRes?.localPath) {
          throw new Error(`Impossible de lire « ${meta.name} » depuis le mobile USB.`);
        }
        let uniqueName = meta.name;
        if (conflictAction === 'skip') {
          const candidate = await resolveUniqueMtpTargetName(destDir, meta.name, meta.isDirectory);
          if (candidate !== meta.name) {
            skippedCount += 1;
            continue;
          }
        } else if (conflictAction !== 'overwrite') {
          uniqueName = await resolveUniqueMtpTargetName(destDir, meta.name, meta.isDirectory);
        }
        let uploadSrc = expRes.localPath;
        if (uniqueName !== meta.name) {
          const renamedLocal = path.join(tempStageDir, uniqueName);
          await fs.promises.rename(expRes.localPath, renamedLocal);
          uploadSrc = renamedLocal;
        }
        const impRes = await runMtpPowerShellAction(
          {
            action: 'import',
            segments: parseMtpPath(destDir).decoded,
            localSrcPath: uploadSrc,
            overwrite: conflictAction === 'overwrite',
          },
          180000
        );
        if (!impRes?.imported) {
          throw new Error(`Impossible d’écrire « ${uniqueName} » sur le mobile USB.`);
        }
        if (isMove) {
          await deleteMtpPath(srcPath);
        }
        processedCount += 1;
        continue;
      }

      if (srcIsMtp && !destIsMtp) {
        const metaList = await inspectMtpPaths([srcPath]);
        const meta = metaList[0];
        if (!meta) {
          skippedCount += 1;
          continue;
        }
        tempStageDir = path.join(
          os.tmpdir(),
          `pivot-mtp-out-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
        );
        await fs.promises.mkdir(tempStageDir, { recursive: true });
        const expRes = await runMtpPowerShellAction(
          { action: 'export', segments: parseMtpPath(srcPath).decoded, localDestDir: tempStageDir },
          180000
        );
        if (!expRes?.exported || !expRes?.localPath) {
          throw new Error(`Impossible de copier « ${meta.name} » depuis le mobile USB.`);
        }
        const directLocal = path.join(destDir, meta.name);
        let targetLocal = directLocal;
        if (fs.existsSync(directLocal)) {
          if (conflictAction === 'skip') {
            skippedCount += 1;
            continue;
          }
          if (conflictAction === 'overwrite') {
            await fs.promises.rm(directLocal, { recursive: true, force: true });
            targetLocal = directLocal;
          } else {
            targetLocal = await resolveUniqueDesktopTarget(destDir, meta.name, meta.isDirectory);
          }
        }
        try {
          await fs.promises.rename(expRes.localPath, targetLocal);
        } catch {
          await copyDesktopRecursive(expRes.localPath, targetLocal);
        }
        if (isMove) {
          await deleteMtpPath(srcPath);
        }
        processedCount += 1;
        continue;
      }

      if (!srcIsMtp && destIsMtp) {
        if (!fs.existsSync(srcPath)) {
          skippedCount += 1;
          continue;
        }
        const st = await fs.promises.stat(srcPath);
        const isDir = st.isDirectory();
        const baseName = path.basename(srcPath);
        let uniqueName = baseName;
        if (conflictAction === 'skip') {
          const candidate = await resolveUniqueMtpTargetName(destDir, baseName, isDir);
          if (candidate !== baseName) {
            skippedCount += 1;
            continue;
          }
        } else if (conflictAction !== 'overwrite') {
          uniqueName = await resolveUniqueMtpTargetName(destDir, baseName, isDir);
        }
        let importLocal = srcPath;
        if (uniqueName !== baseName) {
          tempStageDir = path.join(
            os.tmpdir(),
            `pivot-mtp-in-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
          );
          await fs.promises.mkdir(tempStageDir, { recursive: true });
          const stagedPath = path.join(tempStageDir, uniqueName);
          await copyDesktopRecursive(srcPath, stagedPath);
          importLocal = stagedPath;
        }
        const impRes = await runMtpPowerShellAction(
          {
            action: 'import',
            segments: parseMtpPath(destDir).decoded,
            localSrcPath: importLocal,
            overwrite: conflictAction === 'overwrite',
          },
          180000
        );
        if (!impRes?.imported) {
          throw new Error(`Impossible de copier « ${baseName} » vers le mobile USB.`);
        }
        if (isMove) {
          if (isDir) {
            await fs.promises.rm(srcPath, { recursive: true, force: true });
          } else {
            await fs.promises.unlink(srcPath);
          }
        }
        processedCount += 1;
        continue;
      }

      if (!fs.existsSync(srcPath)) {
        skippedCount += 1;
        continue;
      }
      const st = await fs.promises.stat(srcPath);
      const isDir = st.isDirectory();

      if (isDir && isSameOrDescendantDesktopPath(srcPath, destDir)) {
        errors.push(`Impossible de transférer « ${path.basename(srcPath)} » dans lui-même.`);
        skippedCount += 1;
        continue;
      }

      const srcParent = normalizeDesktopComparePath(path.dirname(srcPath));
      const destCompare = normalizeDesktopComparePath(destDir);
      if (isMove && srcParent === destCompare) {
        processedCount += 1;
        continue;
      }

      const directTarget = path.join(destDir, path.basename(srcPath));
      const sameExactPath =
        normalizeDesktopComparePath(srcPath) === normalizeDesktopComparePath(directTarget);
      if (sameExactPath && isMove) {
        processedCount += 1;
        continue;
      }
      let targetPath = directTarget;
      if (fs.existsSync(directTarget)) {
        if (conflictAction === 'skip' && !sameExactPath) {
          skippedCount += 1;
          continue;
        }
        if (conflictAction === 'overwrite' && !sameExactPath) {
          await fs.promises.rm(directTarget, { recursive: true, force: true });
          targetPath = directTarget;
        } else {
          targetPath = await resolveUniqueDesktopTarget(
            destDir,
            path.basename(srcPath),
            isDir
          );
        }
      }

      if (isMove) {
        let renamed = false;
        let lastRenameErr = null;
        for (let attempt = 0; attempt < 3; attempt += 1) {
          try {
            await fs.promises.rename(srcPath, targetPath);
            renamed = true;
            break;
          } catch (renameErr) {
            lastRenameErr = renameErr;
            const code = renameErr && renameErr.code;
            if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') {
              await new Promise((r) => setTimeout(r, 120 * (attempt + 1)));
              continue;
            }
            break;
          }
        }
        if (!renamed) {
          // Cross-volume move (EXDEV) or persistent Windows/OneDrive lock
          await copyDesktopRecursive(srcPath, targetPath);
          try {
            if (isDir) {
              await fs.promises.rm(srcPath, { recursive: true, force: true });
            } else {
              await fs.promises.unlink(srcPath);
            }
          } catch (unlinkErr) {
            // Remove the newly copied target so we never leave a duplicate on a failed move
            await fs.promises.rm(targetPath, { recursive: true, force: true }).catch(() => {});
            const errCode = (unlinkErr && unlinkErr.code) || (lastRenameErr && lastRenameErr.code);
            if (errCode === 'EBUSY' || errCode === 'EPERM' || errCode === 'EACCES') {
              throw new Error(
                `« ${path.basename(srcPath)} » est utilisé par un autre programme ou OneDrive. Fermez la lecture puis réessayez.`
              );
            }
            throw unlinkErr;
          }
        }
      } else {
        await copyDesktopRecursive(srcPath, targetPath);
      }

      processedCount += 1;
    } catch (itemErr) {
      skippedCount += 1;
      const code = itemErr && itemErr.code;
      if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') {
        errors.push(
          `Accès refusé ou fichier verrouillé : « ${path.basename(String(rawFrom))} ».`
        );
      } else {
        errors.push(
          itemErr instanceof Error ? itemErr.message : 'Erreur opération fichier'
        );
      }
    } finally {
      if (tempStageDir) {
        fs.promises.rm(tempStageDir, { recursive: true, force: true }).catch(() => {});
      }
    }
  }

  return {
    ok: processedCount > 0 || errors.length === 0,
    processedCount,
    skippedCount,
    errors,
  };
}

const TRUSTED_GITHUB_HOSTS = new Set([
  'github.com',
  'api.github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github-releases.githubusercontent.com',
  'codeload.github.com',
]);

let desktopUpdateState = {
  status: 'idle',
  stage: 'idle',
  mode: '',
  percent: 0,
  downloadedBytes: 0,
  totalBytes: 0,
  message: '',
  error: null,
  requiresRestart: false,
  updatedAt: 0,
};

function isTrustedGitHubUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return TRUSTED_GITHUB_HOSTS.has(host) || host.endsWith('.githubusercontent.com');
  } catch {
    return false;
  }
}

function fetchTrustedJson(startUrl, maxHops = 5) {
  return new Promise((resolve, reject) => {
    const step = (currentUrl, hop) => {
      if (!isTrustedGitHubUrl(currentUrl)) {
        reject(new Error('URL distante non autorisée.'));
        return;
      }
      const req = https.get(
        currentUrl,
        {
          headers: {
            Accept: 'application/vnd.github+json',
            'User-Agent': 'Pivot-Desktop-Updater/1.0',
            'Cache-Control': 'no-cache',
          },
          timeout: 12000,
        },
        (res) => {
          const code = res.statusCode || 0;
          if (
            (code === 301 || code === 302 || code === 303 || code === 307 || code === 308) &&
            res.headers.location &&
            hop < maxHops
          ) {
            res.resume();
            const nextUrl = new URL(res.headers.location, currentUrl).toString();
            step(nextUrl, hop + 1);
            return;
          }
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => {
            const raw = Buffer.concat(chunks).toString('utf8');
            if (code < 200 || code >= 300) {
              reject(new Error(`GitHub HTTP ${code}`));
              return;
            }
            try {
              resolve(JSON.parse(raw));
            } catch (err) {
              reject(err);
            }
          });
          res.on('error', reject);
        }
      );
      req.on('timeout', () => {
        req.destroy(new Error('Délai dépassé lors de la vérification GitHub.'));
      });
      req.on('error', reject);
    };
    step(startUrl, 0);
  });
}

function downloadTrustedFile(startUrl, destPath, onProgress, maxHops = 8) {
  return new Promise((resolve, reject) => {
    const step = (currentUrl, hop) => {
      if (!isTrustedGitHubUrl(currentUrl)) {
        reject(new Error('Source de téléchargement non approuvée.'));
        return;
      }
      const req = https.get(
        currentUrl,
        {
          headers: {
            Accept: 'application/octet-stream, */*',
            'User-Agent': 'Pivot-Desktop-Updater/1.0',
          },
          timeout: 60000,
        },
        (res) => {
          const code = res.statusCode || 0;
          if (
            (code === 301 || code === 302 || code === 303 || code === 307 || code === 308) &&
            res.headers.location &&
            hop < maxHops
          ) {
            res.resume();
            const nextUrl = new URL(res.headers.location, currentUrl).toString();
            step(nextUrl, hop + 1);
            return;
          }
          if (code < 200 || code >= 300) {
            res.resume();
            reject(new Error(`Échec téléchargement (HTTP ${code}).`));
            return;
          }
          const ctype = String(res.headers['content-type'] || '').toLowerCase();
          if (ctype.includes('text/html')) {
            res.resume();
            reject(new Error('Réponse HTML inattendue au lieu du fichier de mise à jour.'));
            return;
          }

          const totalBytes = Number.parseInt(res.headers['content-length'] || '0', 10) || 0;
          let downloadedBytes = 0;
          let settled = false;
          const outStream = fs.createWriteStream(destPath);

          const fail = (err) => {
            if (settled) return;
            settled = true;
            try {
              outStream.destroy();
            } catch {
              // Ignore
            }
            fs.promises.unlink(destPath).catch(() => {});
            reject(err);
          };

          res.on('data', (chunk) => {
            downloadedBytes += chunk.length;
            if (onProgress) {
              onProgress(downloadedBytes, totalBytes);
            }
          });
          res.on('error', fail);
          outStream.on('error', fail);
          outStream.on('finish', () => {
            if (settled) return;
            settled = true;
            resolve({ bytes: downloadedBytes, totalBytes, contentType: ctype });
          });
          res.pipe(outStream);
        }
      );
      req.on('timeout', () => {
        req.destroy(new Error('Délai dépassé pendant le téléchargement.'));
      });
      req.on('error', reject);
    };
    step(startUrl, 0);
  });
}

function sanitizeZipRelativePath(rawName) {
  const normalized = String(rawName || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.endsWith('/')) return null;
  const segments = normalized.split('/').filter(Boolean);
  while (segments.length > 0 && segments[0] === '.') {
    segments.shift();
  }
  if (segments.length === 0 || segments.some((s) => s === '.' || s === '..')) {
    return null;
  }
  return segments.join('/');
}

async function extractZipBufferToDir(zipBuffer, destDir) {
  if (!Buffer.isBuffer(zipBuffer) || zipBuffer.length < 22) {
    throw new Error('Archive OTA invalide.');
  }
  const minOffset = Math.max(0, zipBuffer.length - 65557);
  let eocdOffset = -1;
  for (let i = zipBuffer.length - 22; i >= minOffset; i -= 1) {
    if (zipBuffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Archive ZIP corrompue (EOCD introuvable).');
  }

  const totalEntries = zipBuffer.readUInt16LE(eocdOffset + 10);
  const cdOffset = zipBuffer.readUInt32LE(eocdOffset + 16);

  const stagingDir = `${destDir}.staging-${Date.now()}`;
  await fs.promises.rm(stagingDir, { recursive: true, force: true });
  await fs.promises.mkdir(stagingDir, { recursive: true });

  let cursor = cdOffset;
  let extractedCount = 0;
  try {
    for (let i = 0; i < totalEntries; i += 1) {
      if (cursor + 46 > zipBuffer.length || zipBuffer.readUInt32LE(cursor) !== 0x02014b50) {
        throw new Error('En-tête ZIP invalide.');
      }
      const method = zipBuffer.readUInt16LE(cursor + 10);
      const compressedSize = zipBuffer.readUInt32LE(cursor + 20);
      const fileNameLen = zipBuffer.readUInt16LE(cursor + 28);
      const extraLen = zipBuffer.readUInt16LE(cursor + 30);
      const commentLen = zipBuffer.readUInt16LE(cursor + 32);
      const localHeaderOffset = zipBuffer.readUInt32LE(cursor + 42);
      const rawName = zipBuffer.subarray(cursor + 46, cursor + 46 + fileNameLen).toString('utf8');
      cursor += 46 + fileNameLen + extraLen + commentLen;

      const safeRel = sanitizeZipRelativePath(rawName);
      if (!safeRel) continue;

      if (
        localHeaderOffset + 30 > zipBuffer.length ||
        zipBuffer.readUInt32LE(localHeaderOffset) !== 0x04034b50
      ) {
        throw new Error(`Entrée ZIP invalide : ${safeRel}`);
      }
      const localNameLen = zipBuffer.readUInt16LE(localHeaderOffset + 26);
      const localExtraLen = zipBuffer.readUInt16LE(localHeaderOffset + 28);
      const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
      const dataEnd = dataStart + compressedSize;
      if (dataEnd > zipBuffer.length) {
        throw new Error(`Données ZIP tronquées : ${safeRel}`);
      }

      const payload = zipBuffer.subarray(dataStart, dataEnd);
      let fileBuf;
      if (method === 0) {
        fileBuf = payload;
      } else if (method === 8) {
        fileBuf = zlib.inflateRawSync(payload);
      } else {
        throw new Error(`Compression ZIP non supportée (${method}).`);
      }

      const outPath = path.join(stagingDir, safeRel);
      if (!outPath.startsWith(stagingDir + path.sep)) {
        throw new Error(`Chemin ZIP non sécurisé : ${safeRel}`);
      }
      await fs.promises.mkdir(path.dirname(outPath), { recursive: true });
      await fs.promises.writeFile(outPath, fileBuf);
      extractedCount += 1;
    }

    let sourceRoot = stagingDir;
    if (!fs.existsSync(path.join(stagingDir, 'index.html'))) {
      const top = await fs.promises.readdir(stagingDir, { withFileTypes: true });
      if (
        top.length === 1 &&
        top[0].isDirectory() &&
        fs.existsSync(path.join(stagingDir, top[0].name, 'index.html'))
      ) {
        sourceRoot = path.join(stagingDir, top[0].name);
      }
    }

    const indexPath = path.join(sourceRoot, 'index.html');
    if (!fs.existsSync(indexPath) || fs.statSync(indexPath).size < 64) {
      throw new Error('Le paquet OTA ne contient pas un index.html valide.');
    }

    await fs.promises.rm(destDir, { recursive: true, force: true });
    try {
      await fs.promises.rename(sourceRoot, destDir);
    } catch {
      await fs.promises.cp(sourceRoot, destDir, { recursive: true, force: true });
    }
    return extractedCount;
  } finally {
    await fs.promises.rm(stagingDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function runWindowsDesktopUpdateWorker(payload, hostContext) {
  const {
    openPath,
    quitApp,
    reloadWindow,
    otaDistDir,
    appInfo,
  } = hostContext;

  const updateState = (patch) => {
    desktopUpdateState = {
      ...desktopUpdateState,
      ...patch,
      updatedAt: Date.now(),
    };
  };

  try {
    const requestedKind = String(payload?.kind || 'auto');
    const installerUrl = String(payload?.installerUrl || '').trim();
    const portableUrl = String(payload?.portableUrl || '').trim();
    const otaUrl = String(payload?.otaUrl || '').trim();

    let mode = '';
    if (requestedKind === 'ota' && otaUrl && otaDistDir) {
      mode = 'ota-zip';
    } else if (requestedKind === 'portable' && portableUrl && appInfo?.portablePath) {
      mode = 'portable-exe';
    } else if (requestedKind === 'installer' && installerUrl) {
      mode = 'nsis-exe';
    } else if (appInfo?.isPackaged) {
      if (appInfo.isPortable && appInfo.portablePath && portableUrl) {
        mode = 'portable-exe';
      } else if (installerUrl) {
        mode = 'nsis-exe';
      } else if (portableUrl && appInfo.portablePath) {
        mode = 'portable-exe';
      } else if (otaUrl && otaDistDir) {
        mode = 'ota-zip';
      }
    } else if (otaUrl && otaDistDir) {
      mode = 'ota-zip';
    } else if (installerUrl) {
      mode = 'nsis-exe';
    }

    if (!mode) {
      throw new Error('Aucun paquet de mise à jour compatible disponible.');
    }

    updateState({
      status: 'running',
      stage: 'downloading',
      mode,
      percent: 4,
      downloadedBytes: 0,
      totalBytes: 0,
      error: null,
      requiresRestart: false,
      message:
        mode === 'ota-zip'
          ? 'Téléchargement du paquet de mise à jour...'
          : 'Téléchargement de la nouvelle version Windows (.EXE)...',
    });

    if (mode === 'portable-exe') {
      const tmpExe = path.join(os.tmpdir(), `Pivot-Portable-Update-${process.pid}.exe`);
      const dl = await downloadTrustedFile(portableUrl, tmpExe, (done, total) => {
        const pct = total > 0 ? Math.min(86, 5 + Math.round((done / total) * 81)) : 35;
        updateState({
          downloadedBytes: done,
          totalBytes: total,
          percent: pct,
          message:
            total > 0
              ? `Téléchargement Portable .EXE (${Math.round(done / 1048576)} / ${Math.max(1, Math.round(total / 1048576))} Mo)...`
              : `Téléchargement Portable .EXE (${Math.round(done / 1048576)} Mo)...`,
        });
      });

      updateState({ stage: 'verifying', percent: 90, message: 'Vérification du fichier exécutable...' });
      const fd = await fs.promises.open(tmpExe, 'r');
      const hdr = Buffer.alloc(2);
      await fd.read(hdr, 0, 2, 0);
      await fd.close();
      if (dl.bytes < 5 * 1024 * 1024 || hdr[0] !== 0x4d || hdr[1] !== 0x5a) {
        throw new Error('Le fichier Windows Portable téléchargé est incomplet ou invalide.');
      }

      const targetExe = appInfo.portablePath;
      const swapCmd = path.join(os.tmpdir(), `pivot-swap-${process.pid}.cmd`);
      const safeSrc = tmpExe.replace(/"/g, '');
      const safeDst = targetExe.replace(/"/g, '');
      const batLines = [
        '@echo off',
        'chcp 65001 >nul',
        'setlocal',
        `set "SRC=${safeSrc}"`,
        `set "DST=${safeDst}"`,
        'timeout /t 2 /nobreak >nul',
        'for /L %%i in (1,1,25) do (',
        '  copy /y "%SRC%" "%DST%" >nul 2>&1',
        '  if not errorlevel 1 goto launched',
        '  timeout /t 1 /nobreak >nul',
        ')',
        'goto cleanup',
        ':launched',
        'start "" "%DST%"',
        ':cleanup',
        'del /f /q "%SRC%" >nul 2>&1',
        'del "%~f0" >nul 2>&1',
        '',
      ];
      await fs.promises.writeFile(swapCmd, batLines.join('\r\n'), 'utf8');

      updateState({
        status: 'done',
        stage: 'restarting',
        percent: 100,
        requiresRestart: true,
        message: 'Mise à jour prête ! Redémarrage automatique de Pivot...',
      });

      setTimeout(() => {
        try {
          const cmdExe = getWindowsExecutable('System32\\cmd.exe', 'cmd.exe');
          const child = spawn(cmdExe, ['/c', swapCmd], {
            detached: true,
            windowsHide: true,
            stdio: 'ignore',
          });
          child.unref();
        } catch {
          // Ignore spawn fallback error
        }
        if (typeof quitApp === 'function') quitApp();
      }, 550);
      return;
    }

    if (mode === 'nsis-exe') {
      const rawName = path.basename(new URL(installerUrl).pathname || 'Pivot-Setup-Update.exe');
      const safeName = rawName.replace(/[^a-zA-Z0-9._-]/g, '_') || 'Pivot-Setup-Update.exe';
      const tmpSetup = path.join(os.tmpdir(), safeName);

      const dl = await downloadTrustedFile(installerUrl, tmpSetup, (done, total) => {
        const pct = total > 0 ? Math.min(86, 5 + Math.round((done / total) * 81)) : 35;
        updateState({
          downloadedBytes: done,
          totalBytes: total,
          percent: pct,
          message:
            total > 0
              ? `Téléchargement de l’installateur (${Math.round(done / 1048576)} / ${Math.max(1, Math.round(total / 1048576))} Mo)...`
              : `Téléchargement de l’installateur (${Math.round(done / 1048576)} Mo)...`,
        });
      });

      updateState({ stage: 'verifying', percent: 90, message: 'Vérification de l’installateur Windows...' });
      const fd = await fs.promises.open(tmpSetup, 'r');
      const hdr = Buffer.alloc(2);
      await fd.read(hdr, 0, 2, 0);
      await fd.close();
      if (dl.bytes < 5 * 1024 * 1024 || hdr[0] !== 0x4d || hdr[1] !== 0x5a) {
        throw new Error('L’installateur Windows téléchargé est incomplet ou invalide.');
      }

      updateState({
        stage: 'installing',
        percent: 96,
        message: 'Lancement sécurisé de l’installateur Windows...',
      });

      const launchCmd = path.join(os.tmpdir(), `pivot-setup-launch-${process.pid}.cmd`);
      const safeSetup = tmpSetup.replace(/"/g, '');
      const setupLines = [
        '@echo off',
        'chcp 65001 >nul',
        'setlocal',
        `set "SETUP=${safeSetup}"`,
        'timeout /t 2 /nobreak >nul',
        'start "" "%SETUP%"',
        'del "%~f0" >nul 2>&1',
        '',
      ];
      await fs.promises.writeFile(launchCmd, setupLines.join('\r\n'), 'utf8');

      updateState({
        status: 'done',
        stage: 'restarting',
        percent: 100,
        requiresRestart: true,
        message: 'Installateur lancé — fermeture sécurisée de Pivot pour préserver vos données...',
      });

      setTimeout(() => {
        try {
          const cmdExe = getWindowsExecutable('System32\\cmd.exe', 'cmd.exe');
          const child = spawn(cmdExe, ['/c', launchCmd], {
            detached: true,
            windowsHide: true,
            stdio: 'ignore',
          });
          child.unref();
        } catch {
          if (typeof openPath === 'function') void openPath(tmpSetup);
        }
        if (typeof quitApp === 'function') quitApp();
      }, 650);
      return;
    }

    // OTA ZIP fallback (for dev mode or if .exe unavailable)
    const tmpZip = path.join(os.tmpdir(), `pivot-ota-${Date.now()}.zip`);
    try {
      await downloadTrustedFile(otaUrl, tmpZip, (done, total) => {
        const pct = total > 0 ? Math.min(72, 5 + Math.round((done / total) * 67)) : 35;
        updateState({
          downloadedBytes: done,
          totalBytes: total,
          percent: pct,
          message: 'Téléchargement du paquet OTA...',
        });
      });
      updateState({
        stage: 'extracting',
        percent: 84,
        message: 'Extraction et installation de la mise à jour...',
      });
      const zipBuf = await fs.promises.readFile(tmpZip);
      await extractZipBufferToDir(zipBuf, otaDistDir);
      updateState({
        status: 'done',
        stage: 'restarting',
        percent: 100,
        requiresRestart: false,
        message: 'Mise à jour installée ! Rechargement...',
      });
      setTimeout(() => {
        if (typeof reloadWindow === 'function') void reloadWindow();
      }, 450);
    } finally {
      await fs.promises.unlink(tmpZip).catch(() => {});
    }
  } catch (err) {
    updateState({
      status: 'error',
      stage: 'error',
      error: err instanceof Error ? err.message : 'Erreur lors de la mise à jour Windows.',
      message: err instanceof Error ? err.message : 'Erreur lors de la mise à jour Windows.',
    });
  }
}

async function measureDirRecursiveSafe(rootDir, deadlineMs, maxEntries = 18000) {
  let totalBytes = 0;
  let count = 0;
  let latestMtime = 0;
  const stack = [rootDir];
  while (stack.length > 0 && count < maxEntries && Date.now() < deadlineMs) {
    const dir = stack.pop();
    let entries;
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (count >= maxEntries || Date.now() >= deadlineMs) break;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        stack.push(full);
      } else if (ent.isFile()) {
        try {
          const st = await fs.promises.stat(full);
          totalBytes += st.size || 0;
          if (st.mtimeMs > latestMtime) latestMtime = st.mtimeMs;
          count += 1;
        } catch {
          // Ignore locked/inaccessible files
        }
      }
    }
  }
  return { totalBytes, count, latestMtime: latestMtime || Date.now() };
}

function isProtectedCleanerPath(targetPath) {
  if (!targetPath || typeof targetPath !== 'string') return true;
  const resolved = path.resolve(targetPath);
  const lower = resolved.toLowerCase();
  const baseName = path.basename(resolved).toLowerCase();
  if (/^[a-z]:\\?$/i.test(resolved) || resolved === '/' || resolved.length < 6) {
    return true;
  }
  if (
    baseName === '.nomedia' ||
    baseName === '.bashrc' ||
    baseName === '.zshrc' ||
    baseName === '.ssh' ||
    baseName === '.env'
  ) {
    return true;
  }
  if (lower.includes('pivot-user-backup') || lower.includes(`${path.sep}ota-dist`)) {
    return true;
  }
  const home = os.homedir().toLowerCase();
  const protectedExact = new Set([
    home,
    path.join(home, 'documents').toLowerCase(),
    path.join(home, 'downloads').toLowerCase(),
    path.join(home, 'desktop').toLowerCase(),
    path.join(home, 'pictures').toLowerCase(),
    path.join(home, 'videos').toLowerCase(),
    path.join(home, 'music').toLowerCase(),
    'c:\\windows',
    'c:\\windows\\system32',
    'c:\\users',
    'c:\\program files',
    'c:\\program files (x86)',
    '/system',
    '/usr',
    '/bin',
  ]);
  if (protectedExact.has(lower)) return true;
  return false;
}

async function scanWindowsDeepStorageJunk(resolvedUserDir) {
  const deadlineMs = Date.now() + 8000;
  const homeDir = os.homedir();
  const localAppData = process.env.LOCALAPPDATA || path.join(homeDir, 'AppData', 'Local');
  const roamingAppData = process.env.APPDATA || path.join(homeDir, 'AppData', 'Roaming');
  const winDir = process.env.WINDIR || 'C:\\Windows';
  const tempRoots = Array.from(
    new Set(
      [
        os.tmpdir(),
        process.env.TEMP,
        process.env.TMP,
        path.join(localAppData, 'Temp'),
        path.join(winDir, 'Temp'),
      ]
        .filter(Boolean)
        .map((p) => path.resolve(p))
    )
  );

  const buckets = {
    app_cache: {
      id: 'app_cache',
      title: 'Caches des applications & navigateurs',
      description: 'Fichiers cache Chrome, Edge, Firefox, Discord, Spotify, VS Code et Pivot (sans toucher aux mots de passe ni favoris).',
      safetyLevel: 'safe',
      defaultSelected: true,
      items: [],
    },
    temp_files: {
      id: 'temp_files',
      title: 'Fichiers temporaires Windows',
      description: 'Résidus temporaires créés par les applications et Windows.',
      safetyLevel: 'safe',
      defaultSelected: true,
      items: [],
    },
    logs_dumps: {
      id: 'logs_dumps',
      title: 'Journaux & rapports d’erreur',
      description: 'Vidages mémoire (.dmp), rapports d’erreur Windows et anciens logs.',
      safetyLevel: 'safe',
      defaultSelected: true,
      items: [],
    },
    thumbnails: {
      id: 'thumbnails',
      title: 'Cache des miniatures & icônes',
      description: 'Caches de prévisualisation de l’Explorateur Windows (recréés automatiquement).',
      safetyLevel: 'safe',
      defaultSelected: true,
      items: [],
    },
    installers: {
      id: 'installers',
      title: 'Installateurs & paquets système',
      description: 'Fichiers d’installation (.exe, .msi, .iso, .cab) et cache Windows Update.',
      safetyLevel: 'review',
      defaultSelected: false,
      items: [],
    },
    incomplete_junk: {
      id: 'incomplete_junk',
      title: 'Téléchargements incomplets & doublons',
      description: 'Téléchargements interrompus (.crdownload, .part), fichiers vides et copies en double.',
      safetyLevel: 'review',
      defaultSelected: false,
      items: [],
    },
    os_metadata: {
      id: 'os_metadata',
      title: 'Métadonnées OS & fichiers fantômes',
      description: 'Thumbs.db, desktop.ini, .DS_Store et fichiers AppleDouble (._*).',
      safetyLevel: 'safe',
      defaultSelected: true,
      items: [],
    },
    old_downloads: {
      id: 'old_downloads',
      title: 'Téléchargements anciens (> 30 jours)',
      description: 'Fichiers présents dans Téléchargements non modifiés depuis plus de 30 jours.',
      safetyLevel: 'review',
      defaultSelected: false,
      items: [],
    },
    extracted_archives: {
      id: 'extracted_archives',
      title: 'Archives déjà extraites',
      description: 'Fichiers .zip, .rar, .7z ou .tar.gz ayant déjà un dossier du même nom à côté.',
      safetyLevel: 'review',
      defaultSelected: false,
      items: [],
    },
    dev_caches: {
      id: 'dev_caches',
      title: 'Caches de développement',
      description: 'Dossiers .cache, .npm, .gradle, __pycache__, node_modules et .venv à vérifier.',
      safetyLevel: 'review',
      defaultSelected: false,
      items: [],
    },
  };

  const seenPaths = new Set();
  const pushItem = (catId, item) => {
    if (!item || !item.path) return;
    const norm = path.resolve(item.path).toLowerCase();
    if (seenPaths.has(norm) || isProtectedCleanerPath(item.path)) return;
    seenPaths.add(norm);
    buckets[catId].items.push(item);
  };

  // 1. Browser & Desktop App Cache Folders
  const cacheCandidates = [
    { label: 'Google Chrome — Cache Web', dir: path.join(localAppData, 'Google', 'Chrome', 'User Data', 'Default', 'Cache', 'Cache_Data') },
    { label: 'Google Chrome — Code Cache', dir: path.join(localAppData, 'Google', 'Chrome', 'User Data', 'Default', 'Code Cache') },
    { label: 'Google Chrome — GPU Cache', dir: path.join(localAppData, 'Google', 'Chrome', 'User Data', 'Default', 'GPUCache') },
    { label: 'Microsoft Edge — Cache Web', dir: path.join(localAppData, 'Microsoft', 'Edge', 'User Data', 'Default', 'Cache', 'Cache_Data') },
    { label: 'Microsoft Edge — Code Cache', dir: path.join(localAppData, 'Microsoft', 'Edge', 'User Data', 'Default', 'Code Cache') },
    { label: 'Microsoft Edge — GPU Cache', dir: path.join(localAppData, 'Microsoft', 'Edge', 'User Data', 'Default', 'GPUCache') },
    { label: 'Brave — Cache Web', dir: path.join(localAppData, 'BraveSoftware', 'Brave-Browser', 'User Data', 'Default', 'Cache', 'Cache_Data') },
    { label: 'Discord — Cache', dir: path.join(roamingAppData, 'discord', 'Cache', 'Cache_Data') },
    { label: 'Discord — Code Cache', dir: path.join(roamingAppData, 'discord', 'Code Cache') },
    { label: 'Spotify — Stockage hors ligne / Cache', dir: path.join(localAppData, 'Spotify', 'Storage') },
    { label: 'VS Code — CachedData', dir: path.join(roamingAppData, 'Code', 'CachedData') },
    { label: 'VS Code — Cache', dir: path.join(roamingAppData, 'Code', 'Cache', 'Cache_Data') },
    { label: 'npm — Cache paquets', dir: path.join(localAppData, 'npm-cache') },
  ];

  if (resolvedUserDir) {
    cacheCandidates.push(
      { label: 'Pivot — Cache Web', dir: path.join(resolvedUserDir, 'Cache', 'Cache_Data') },
      { label: 'Pivot — Code Cache', dir: path.join(resolvedUserDir, 'Code Cache') },
      { label: 'Pivot — GPU Cache', dir: path.join(resolvedUserDir, 'GPUCache') }
    );
  }

  // Detect Firefox profile cache2 folders
  try {
    const ffRoot = path.join(localAppData, 'Mozilla', 'Firefox', 'Profiles');
    if (fs.existsSync(ffRoot)) {
      const profiles = await fs.promises.readdir(ffRoot, { withFileTypes: true });
      for (const p of profiles) {
        if (p.isDirectory()) {
          cacheCandidates.push({
            label: `Firefox (${p.name.slice(0, 14)}) — Cache`,
            dir: path.join(ffRoot, p.name, 'cache2'),
          });
        }
      }
    }
  } catch {
    // Ignore Firefox discovery errors
  }

  for (const cand of cacheCandidates) {
    if (Date.now() >= deadlineMs) break;
    if (!fs.existsSync(cand.dir)) continue;
    const stats = await measureDirRecursiveSafe(cand.dir, deadlineMs, 10000);
    if (stats.totalBytes > 4096) {
      pushItem('app_cache', {
        id: `win-cache-${Buffer.from(cand.dir).toString('base64url').slice(0, 24)}`,
        name: cand.label,
        path: cand.dir,
        size: stats.totalBytes,
        modifiedAt: stats.latestMtime,
        isDirectory: true,
        categoryId: 'app_cache',
        source: 'windows',
        reason: `${stats.count} fichier(s) en cache`,
        defaultSelected: true,
      });
    }
  }

  // 2. Temp Folders (individual items sorted later by largest first)
  for (const tRoot of tempRoots) {
    if (Date.now() >= deadlineMs) break;
    if (!fs.existsSync(tRoot)) continue;
    let entries;
    try {
      entries = await fs.promises.readdir(tRoot, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (Date.now() >= deadlineMs) break;
      const lowerName = ent.name.toLowerCase();
      if (lowerName.startsWith('pivot-ota-') || lowerName.startsWith('pivot-update-')) continue;
      const full = path.join(tRoot, ent.name);
      try {
        if (ent.isDirectory()) {
          const stats = await measureDirRecursiveSafe(full, deadlineMs, 3500);
          if (stats.totalBytes > 0 || stats.count === 0) {
            pushItem('temp_files', {
              id: `win-temp-dir-${Buffer.from(full).toString('base64url').slice(0, 24)}`,
              name: ent.name,
              path: full,
              size: stats.totalBytes,
              modifiedAt: stats.latestMtime,
              isDirectory: true,
              categoryId: 'temp_files',
              source: 'windows',
              reason: stats.count === 0 ? 'Dossier temporaire vide' : `Dossier temporaire (${stats.count} fichiers)`,
              defaultSelected: true,
            });
          }
        } else if (ent.isFile()) {
          if (lowerName.endsWith('.ini') || lowerName === '.nomedia') continue;
          const st = await fs.promises.stat(full);
          // 24h freshness guard on temp files
          if (Date.now() - (st.mtimeMs || 0) < 24 * 60 * 60 * 1000) continue;
          const targetBucket =
            lowerName.endsWith('.log') || lowerName.endsWith('.dmp') || lowerName.endsWith('.wer')
              ? 'logs_dumps'
              : 'temp_files';
          pushItem(targetBucket, {
            id: `win-temp-file-${Buffer.from(full).toString('base64url').slice(0, 24)}`,
            name: ent.name,
            path: full,
            size: st.size || 0,
            modifiedAt: st.mtimeMs || Date.now(),
            isDirectory: false,
            categoryId: targetBucket,
            source: 'windows',
            reason: targetBucket === 'logs_dumps' ? 'Fichier journal / vidage' : 'Fichier temporaire (> 24 h)',
            defaultSelected: true,
          });
        }
      } catch {
        // Ignore locked entries
      }
    }
  }

  // 3. Crash Dumps, WER & Logs
  const programData = process.env.ProgramData || 'C:\\ProgramData';
  const dumpDirs = [
    path.join(localAppData, 'CrashDumps'),
    path.join(localAppData, 'Microsoft', 'Windows', 'WER', 'ReportArchive'),
    path.join(localAppData, 'Microsoft', 'Windows', 'WER', 'ReportQueue'),
    path.join(programData, 'Microsoft', 'Windows', 'WER', 'ReportArchive'),
    path.join(programData, 'Microsoft', 'Windows', 'WER', 'ReportQueue'),
    path.join(winDir, 'Logs'),
    path.join(winDir, 'Minidump'),
  ];
  for (const dDir of dumpDirs) {
    if (Date.now() >= deadlineMs || !fs.existsSync(dDir)) continue;
    try {
      const entries = await fs.promises.readdir(dDir, { withFileTypes: true });
      for (const ent of entries) {
        const full = path.join(dDir, ent.name);
        if (ent.isDirectory()) {
          const stats = await measureDirRecursiveSafe(full, deadlineMs, 2000);
          pushItem('logs_dumps', {
            id: `win-dump-${Buffer.from(full).toString('base64url').slice(0, 24)}`,
            name: ent.name,
            path: full,
            size: stats.totalBytes,
            modifiedAt: stats.latestMtime,
            isDirectory: true,
            categoryId: 'logs_dumps',
            source: 'windows',
            reason: 'Rapport d’erreur Windows',
            defaultSelected: true,
          });
        } else if (ent.isFile()) {
          if (ent.name.toLowerCase().endsWith('.ini')) continue;
          const st = await fs.promises.stat(full);
          pushItem('logs_dumps', {
            id: `win-dump-${Buffer.from(full).toString('base64url').slice(0, 24)}`,
            name: ent.name,
            path: full,
            size: st.size || 0,
            modifiedAt: st.mtimeMs || Date.now(),
            isDirectory: false,
            categoryId: 'logs_dumps',
            source: 'windows',
            reason: 'Fichier de vidage / diagnostic',
            defaultSelected: true,
          });
        }
      }
    } catch {
      // Ignore permission denied
    }
  }

  // 4. Explorer Thumbnails & Icon Caches
  const explorerDir = path.join(localAppData, 'Microsoft', 'Windows', 'Explorer');
  if (fs.existsSync(explorerDir) && Date.now() < deadlineMs) {
    try {
      const entries = await fs.promises.readdir(explorerDir, { withFileTypes: true });
      for (const ent of entries) {
        if (!ent.isFile()) continue;
        const lower = ent.name.toLowerCase();
        if (!lower.startsWith('thumbcache_') && !lower.startsWith('iconcache_')) continue;
        const full = path.join(explorerDir, ent.name);
        try {
          const st = await fs.promises.stat(full);
          if (st.size > 0) {
            pushItem('thumbnails', {
              id: `win-thumb-${Buffer.from(full).toString('base64url').slice(0, 24)}`,
              name: ent.name,
              path: full,
              size: st.size,
              modifiedAt: st.mtimeMs || Date.now(),
              isDirectory: false,
              categoryId: 'thumbnails',
              source: 'windows',
              reason: 'Cache de miniatures Explorer',
              defaultSelected: true,
            });
          }
        } catch {
          // Ignore locked db
        }
      }
    } catch {
      // Ignore
    }
  }

  // 5. Windows Update Download Cache
  const wuDownload = path.join(winDir, 'SoftwareDistribution', 'Download');
  if (fs.existsSync(wuDownload) && Date.now() < deadlineMs) {
    try {
      const stats = await measureDirRecursiveSafe(wuDownload, deadlineMs, 8000);
      if (stats.totalBytes > 1024 * 1024) {
        pushItem('installers', {
          id: 'win-wu-download-cache',
          name: 'Windows Update — Téléchargements en cache',
          path: wuDownload,
          size: stats.totalBytes,
          modifiedAt: stats.latestMtime,
          isDirectory: true,
          categoryId: 'installers',
          source: 'windows',
          reason: `Cache mises à jour Windows (${stats.count} fichiers)`,
          defaultSelected: true,
        });
      }
    } catch {
      // Ignore
    }
  }

  // 6. User Downloads & Desktop: Installers, Incomplete downloads, Duplicates, Empty files
  const downloadsDir = path.join(homeDir, 'Downloads');
  const userScanQueue = [];
  if (fs.existsSync(downloadsDir)) userScanQueue.push({ dir: downloadsDir, depth: 0 });
  while (userScanQueue.length > 0 && Date.now() < deadlineMs) {
    const { dir, depth } = userScanQueue.shift();
    let entries;
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (Date.now() >= deadlineMs) break;
      const full = path.join(dir, ent.name);
      const lower = ent.name.toLowerCase();
      if (ent.isDirectory()) {
        const lowerDir = ent.name.toLowerCase();
        if (
          lowerDir === 'node_modules' ||
          lowerDir === '.venv' ||
          lowerDir === '__pycache__' ||
          lowerDir === '.gradle' ||
          lowerDir === '.cache'
        ) {
          const dStats = await measureDirRecursiveSafe(full, deadlineMs, 3500);
          if (dStats.totalBytes > 0) {
            pushItem('dev_caches', {
              id: `win-dev-${Buffer.from(full).toString('base64url').slice(0, 24)}`,
              name: ent.name,
              path: full,
              size: dStats.totalBytes,
              modifiedAt: dStats.latestMtime,
              isDirectory: true,
              categoryId: 'dev_caches',
              source: 'windows',
              reason: `Cache développement (${dStats.count} fichiers)`,
              defaultSelected: false,
            });
          }
          continue;
        }
        if (depth < 2) {
          userScanQueue.push({ dir: full, depth: depth + 1 });
        }
        try {
          const sub = await fs.promises.readdir(full);
          if (sub.length === 0) {
            pushItem('incomplete_junk', {
              id: `win-empty-dir-${Buffer.from(full).toString('base64url').slice(0, 24)}`,
              name: ent.name,
              path: full,
              size: 0,
              modifiedAt: Date.now(),
              isDirectory: true,
              categoryId: 'incomplete_junk',
              source: 'windows',
              reason: 'Dossier vide dans Téléchargements',
              defaultSelected: true,
            });
          }
        } catch {
          // Ignore
        }
        continue;
      }
      if (!ent.isFile() || lower === '.nomedia') continue;
      if (lower === 'thumbs.db' || lower === 'desktop.ini' || lower === '.ds_store' || (lower.startsWith('._') && lower.length > 2)) {
        try {
          const st = await fs.promises.stat(full);
          pushItem('os_metadata', {
            id: `win-meta-${Buffer.from(full).toString('base64url').slice(0, 24)}`,
            name: ent.name,
            path: full,
            size: st.size || 0,
            modifiedAt: st.mtimeMs || Date.now(),
            isDirectory: false,
            categoryId: 'os_metadata',
            source: 'windows',
            reason: lower.startsWith('._') ? 'Fichier fantôme macOS (AppleDouble)' : 'Métadonnée OS',
            defaultSelected: true,
          });
        } catch {
          // Ignore
        }
        continue;
      }
      try {
        const st = await fs.promises.stat(full);
        const ext = path.extname(lower);
        const isFresh = Date.now() - (st.mtimeMs || 0) < 24 * 60 * 60 * 1000;
        const isOldDownload = Date.now() - (st.mtimeMs || 0) >= 30 * 24 * 60 * 60 * 1000;
        const isIncomplete =
          ext === '.crdownload' ||
          ext === '.part' ||
          ext === '.partial' ||
          ext === '.tmp' ||
          ext === '.temp' ||
          ext === '.bak' ||
          ext === '.old' ||
          ext === '.swp' ||
          ext === '.chk' ||
          lower.startsWith('~$');
        const isInstaller =
          (ext === '.exe' ||
            ext === '.msi' ||
            ext === '.msix' ||
            ext === '.msp' ||
            ext === '.cab' ||
            ext === '.iso' ||
            ext === '.apk' ||
            ext === '.dmg' ||
            ext === '.deb') &&
          st.size >= 1024 * 1024;
        const isArchive =
          ext === '.zip' || ext === '.rar' || ext === '.7z' || lower.endsWith('.tar.gz');
        const archiveBase = isArchive
          ? lower.endsWith('.tar.gz')
            ? ent.name.slice(0, -7)
            : ent.name.slice(0, -ext.length)
          : '';
        const hasExtractedSibling =
          Boolean(archiveBase) &&
          fs.existsSync(path.join(dir, archiveBase)) &&
          fs.statSync(path.join(dir, archiveBase)).isDirectory();
        const isDuplicate =
          /\(\d+\)\.[^.]+$/i.test(ent.name) ||
          /-\s*copie(\s*\(\d+\))?\.[^.]+$/i.test(ent.name);

        if ((isIncomplete && !isFresh) || st.size === 0) {
          pushItem('incomplete_junk', {
            id: `win-inc-${Buffer.from(full).toString('base64url').slice(0, 24)}`,
            name: ent.name,
            path: full,
            size: st.size || 0,
            modifiedAt: st.mtimeMs || Date.now(),
            isDirectory: false,
            categoryId: 'incomplete_junk',
            source: 'windows',
            reason: st.size === 0 ? 'Fichier vide (0 octet)' : 'Temporaire / résiduel (> 24 h)',
            defaultSelected: true,
          });
        } else if (hasExtractedSibling) {
          pushItem('extracted_archives', {
            id: `win-arch-${Buffer.from(full).toString('base64url').slice(0, 24)}`,
            name: ent.name,
            path: full,
            size: st.size,
            modifiedAt: st.mtimeMs || Date.now(),
            isDirectory: false,
            categoryId: 'extracted_archives',
            source: 'windows',
            reason: `Archive déjà extraite (« ${archiveBase} » présent)`,
            defaultSelected: false,
          });
        } else if (isInstaller) {
          pushItem('installers', {
            id: `win-inst-${Buffer.from(full).toString('base64url').slice(0, 24)}`,
            name: ent.name,
            path: full,
            size: st.size,
            modifiedAt: st.mtimeMs || Date.now(),
            isDirectory: false,
            categoryId: 'installers',
            source: 'windows',
            reason: 'Fichier d’installation dans Téléchargements',
            defaultSelected: false,
          });
        } else if (isDuplicate) {
          pushItem('incomplete_junk', {
            id: `win-dup-${Buffer.from(full).toString('base64url').slice(0, 24)}`,
            name: ent.name,
            path: full,
            size: st.size,
            modifiedAt: st.mtimeMs || Date.now(),
            isDirectory: false,
            categoryId: 'incomplete_junk',
            source: 'windows',
            reason: 'Copie potentielle en double',
            defaultSelected: false,
          });
        } else if (isOldDownload) {
          pushItem('old_downloads', {
            id: `win-olddl-${Buffer.from(full).toString('base64url').slice(0, 24)}`,
            name: ent.name,
            path: full,
            size: st.size,
            modifiedAt: st.mtimeMs || Date.now(),
            isDirectory: false,
            categoryId: 'old_downloads',
            source: 'windows',
            reason: `Dans Téléchargements depuis ${Math.floor((Date.now() - st.mtimeMs) / 86400000)} j`,
            defaultSelected: false,
          });
        }
      } catch {
        // Ignore unreadable file
      }
    }
  }

  // Sort items descending by size, cap to top 250 largest per category, compute category totals & sort categories descending
  const categories = Object.values(buckets)
    .map((cat) => {
      const sortedItems = cat.items
        .sort((a, b) => (b.size || 0) - (a.size || 0))
        .slice(0, 250);
      const totalBytes = sortedItems.reduce((acc, it) => acc + (it.size || 0), 0);
      return {
        id: cat.id,
        title: cat.title,
        description: cat.description,
        safetyLevel: cat.safetyLevel,
        defaultSelected: cat.defaultSelected,
        totalBytes,
        itemCount: sortedItems.length,
        items: sortedItems,
      };
    })
    .filter((cat) => cat.itemCount > 0)
    .sort((a, b) => b.totalBytes - a.totalBytes);

  let totalReclaimableBytes = 0;
  let recommendedBytes = 0;
  let totalItems = 0;
  for (const cat of categories) {
    totalReclaimableBytes += cat.totalBytes;
    totalItems += cat.itemCount;
    for (const it of cat.items) {
      if (it.defaultSelected) recommendedBytes += it.size || 0;
    }
  }

  return {
    scannedAt: Date.now(),
    platform: 'windows',
    totalReclaimableBytes,
    recommendedBytes,
    totalItems,
    allFilesAccess: true,
    categories,
  };
}

async function deleteWindowsDeepStorageItems(items) {
  const list = Array.isArray(items) ? items : [];
  let deletedCount = 0;
  let failedCount = 0;
  let freedBytes = 0;
  const errors = [];

  for (const entry of list) {
    const rawPath = typeof entry === 'string' ? entry : entry?.path;
    const declaredSize = typeof entry === 'object' && entry ? Number(entry.size || 0) : 0;
    if (!rawPath || isProtectedCleanerPath(rawPath)) {
      failedCount += 1;
      continue;
    }
    const targetPath = path.resolve(rawPath);
    try {
      const st = await fs.promises.lstat(targetPath);
      if (st.isDirectory()) {
        // For directory caches (like Chrome Cache_Data or Windows Update Download), clean contents cleanly
        await fs.promises.rm(targetPath, { recursive: true, force: true });
        deletedCount += 1;
        freedBytes += declaredSize > 0 ? declaredSize : 0;
      } else {
        const realSize = st.size || declaredSize || 0;
        await fs.promises.unlink(targetPath);
        deletedCount += 1;
        freedBytes += realSize;
      }
    } catch (err) {
      failedCount += 1;
      if (errors.length < 8) {
        const msg = err instanceof Error ? err.message : 'Verrouillé ou accès refusé';
        errors.push(`${path.basename(targetPath)}: ${msg}`);
      }
    }
  }

  removePathsFromWinSharedIndex(
    list.map((entry) => (typeof entry === 'string' ? entry : entry?.path)).filter(Boolean),
    true
  );
  invalidateDesktopLibraryCache();
  return { deletedCount, failedCount, freedBytes, errors };
}

async function handleDesktopBridgeRoute(req, res, pathname, reqUrl, options = {}) {
  const {
    wifiShareRunning = false,
    wifiShareActivePort = LAN_SHARE_PORT,
    trashItem = null,
    openPath = null,
    openExternal = null,
    quitApp = null,
    reloadWindow = null,
    otaDistDir = null,
    userDataDir = null,
    appInfo = null,
    preParsedBody = undefined,
  } = options;

  const getJsonBody = async (maxBytes = 64 * 1024 * 1024) => {
    if (preParsedBody !== undefined) return preParsedBody;
    const raw = await readRequestBody(req, maxBytes);
    return JSON.parse(raw.toString('utf8'));
  };

  if (pathname === '/__pivot_desktop/capabilities') {
    sendJson(res, 200, {
      available: true,
      platform: process.platform,
      hostname: os.hostname(),
      shareRunning: Boolean(wifiShareRunning),
      sharePort: wifiShareActivePort,
      appInfo: appInfo || null,
      updaterSupported: Boolean(appInfo?.isElectron),
      dragStagingRoot: getDragStagingRoot(),
    });
    return true;
  }

  if (pathname === '/__pivot_desktop/drag/staging-root') {
    const stagingRoot = getDragStagingRoot();
    await fs.promises.mkdir(stagingRoot, { recursive: true });
    sendJson(res, 200, { stagingRoot });
    return true;
  }

  if (pathname === '/__pivot_desktop/drag/stage-mkdir' && req.method === 'POST') {
    const payload = await getJsonBody();
    try {
      const targetDir = resolveSafeDragStagingPath(payload?.path);
      await fs.promises.mkdir(targetDir, { recursive: true });
      sendJson(res, 200, { created: true, path: targetDir });
    } catch (err) {
      sendJson(res, 400, {
        error: err instanceof Error ? err.message : 'Chemin staging invalide.',
      });
    }
    return true;
  }

  if (pathname === '/__pivot_desktop/drag/stage-write-raw' && (req.method === 'POST' || req.method === 'PUT')) {
    const rawPath = reqUrl.searchParams.get('path') || '';
    try {
      const targetPath = resolveSafeDragStagingPath(rawPath);
      await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });
      const written = await pipeStreamToFile(req, targetPath);
      sendJson(res, 200, { saved: true, size: written, path: targetPath });
    } catch (err) {
      sendJson(res, 400, {
        error: err instanceof Error ? err.message : 'Échec écriture staging.',
      });
    }
    return true;
  }

  if (pathname === '/__pivot_desktop/drag/stage-copy' && req.method === 'POST') {
    const payload = await getJsonBody();
    try {
      const toDirPath = resolveSafeDragStagingPath(payload?.toDirPath);
      await fs.promises.mkdir(toDirPath, { recursive: true });
      const result = await copyOrMoveDesktopPaths({
        fromPaths: payload?.fromPaths,
        toDirPath,
        mode: 'copy',
      });
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 400, {
        error: err instanceof Error ? err.message : 'Échec copie staging.',
      });
    }
    return true;
  }

  if (pathname === '/__pivot_desktop/user-state') {
    const resolvedUserDir =
      userDataDir ||
      (appInfo && appInfo.userDataDir) ||
      (otaDistDir ? path.dirname(otaDistDir) : null) ||
      path.join(os.homedir(), '.pivot-user-data');
    const stateFilePath = path.join(resolvedUserDir, 'pivot-user-backup.json');
    const bakFilePath = path.join(resolvedUserDir, 'pivot-user-backup.json.bak');

    const sanitizeBackupState = (raw) => {
      if (!raw || typeof raw !== 'object') return { state: null, hadLegacyCopies: false };
      const hadLegacyFiles = Array.isArray(raw.localFiles) && raw.localFiles.length > 0;
      const hadLegacyBlobs =
        raw.localBlobsBase64 &&
        typeof raw.localBlobsBase64 === 'object' &&
        Object.keys(raw.localBlobsBase64).length > 0;
      return {
        hadLegacyCopies: Boolean(hadLegacyFiles || hadLegacyBlobs),
        state: {
          ...raw,
          localFiles: [],
          localBlobsBase64: {},
        },
      };
    };

    const writeSanitizedStateFiles = async (cleanPayload) => {
      await fs.promises.mkdir(resolvedUserDir, { recursive: true });
      const serialized = JSON.stringify(cleanPayload);
      const tmpFile = `${stateFilePath}.tmp-${process.pid}`;
      await fs.promises.writeFile(tmpFile, serialized, 'utf8');
      try {
        await fs.promises.rename(tmpFile, stateFilePath);
      } catch {
        await fs.promises.copyFile(tmpFile, stateFilePath);
        await fs.promises.unlink(tmpFile).catch(() => {});
      }
      await fs.promises.writeFile(bakFilePath, serialized, 'utf8').catch(() => {});
    };

    if (req.method === 'GET') {
      const tryReadStateFile = async (filePath) => {
        if (!fs.existsSync(filePath)) return null;
        const raw = await fs.promises.readFile(filePath, 'utf8');
        if (!raw || !raw.trim()) return null;
        return JSON.parse(raw);
      };
      try {
        let parsed = null;
        try {
          parsed = await tryReadStateFile(stateFilePath);
        } catch {
          parsed = null;
        }
        if (!parsed) {
          try {
            parsed = await tryReadStateFile(bakFilePath);
          } catch {
            parsed = null;
          }
        }
        const { state: cleanState, hadLegacyCopies } = sanitizeBackupState(parsed);
        if (cleanState && hadLegacyCopies) {
          await writeSanitizedStateFiles(cleanState).catch(() => {});
        }
        sendJson(res, 200, { ok: true, state: cleanState });
      } catch {
        sendJson(res, 200, { ok: true, state: null });
      }
      return true;
    }

    if (req.method === 'POST') {
      try {
        const payload = await getJsonBody(32 * 1024 * 1024);
        const { state: cleanPayload } = sanitizeBackupState(payload);
        await writeSanitizedStateFiles(cleanPayload || { version: 1, localFiles: [], localBlobsBase64: {} });
        sendJson(res, 200, { ok: true, savedAt: Date.now() });
      } catch (err) {
        sendJson(res, 400, {
          ok: false,
          error: err instanceof Error ? err.message : 'Erreur sauvegarde état utilisateur.',
        });
      }
      return true;
    }
  }

  if (pathname === '/__pivot_desktop/update/github-latest') {
    const repoRaw = String(reqUrl.searchParams.get('repo') || 'Gavosta/Pivot').trim();
    const safeRepo = /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(repoRaw)
      ? repoRaw
      : 'Gavosta/Pivot';
    try {
      const release = await fetchTrustedJson(
        `https://api.github.com/repos/${safeRepo}/releases/latest`
      );
      sendJson(res, 200, { ok: true, release });
    } catch (err) {
      sendJson(res, 502, {
        ok: false,
        error: err instanceof Error ? err.message : 'GitHub inaccessible.',
      });
    }
    return true;
  }

  if (pathname === '/__pivot_desktop/update/status') {
    sendJson(res, 200, desktopUpdateState);
    return true;
  }

  if (pathname === '/__pivot_desktop/update/open-external' && req.method === 'POST') {
    const payload = await getJsonBody();
    const targetUrl = String(payload?.url || '').trim();
    if (!isTrustedGitHubUrl(targetUrl)) {
      sendJson(res, 400, { error: 'URL externe non autorisée.' });
      return true;
    }
    if (typeof openExternal === 'function') {
      await openExternal(targetUrl);
    }
    sendJson(res, 200, { opened: true });
    return true;
  }

  if (pathname === '/__pivot_desktop/update/start' && req.method === 'POST') {
    const payload = await getJsonBody();
    if (desktopUpdateState.status === 'running') {
      sendJson(res, 200, { started: false, alreadyRunning: true, state: desktopUpdateState });
      return true;
    }
    desktopUpdateState = {
      status: 'running',
      stage: 'downloading',
      mode: '',
      percent: 2,
      downloadedBytes: 0,
      totalBytes: 0,
      message: 'Préparation de la mise à jour Windows...',
      error: null,
      requiresRestart: false,
      updatedAt: Date.now(),
    };
    void runWindowsDesktopUpdateWorker(payload, {
      openPath,
      quitApp,
      reloadWindow,
      otaDistDir,
      appInfo,
    });
    sendJson(res, 200, { started: true, state: desktopUpdateState });
    return true;
  }

  if (pathname === '/__pivot_desktop/network-info') {
    const preferredIp = await getPrimaryOutboundIpv4();
    const ifaces = getLocalNetworkInterfaces(preferredIp);
    const nonVirtual = ifaces.filter((x) => !x.virtual);
    const primary = nonVirtual[0] || ifaces[0] || null;
    const tailscaleIface = ifaces.find((x) => isCgnatOrTunnelIpv4(x.ip)) || null;
    const tailscaleIp = tailscaleIface ? tailscaleIface.ip : null;
    const localIp = (primary ? primary.ip : preferredIp) || tailscaleIp || null;
    sendJson(res, 200, {
      localIp,
      tailscaleIp,
      subnet: primary
        ? primary.subnet
        : localIp
        ? localIp.split('.').slice(0, 3).join('.')
        : null,
      interfaces: ifaces,
      hostname: os.hostname(),
      shareRunning: Boolean(wifiShareRunning),
      sharePort: wifiShareActivePort,
    });
    return true;
  }

  if (pathname === '/__pivot_desktop/probe') {
    const host = reqUrl.searchParams.get('host') || '';
    const port = Number.parseInt(reqUrl.searchParams.get('port') || '0', 10);
    const timeoutMs = Number.parseInt(reqUrl.searchParams.get('timeoutMs') || '750', 10);
    const protocolHint = reqUrl.searchParams.get('protocol') || undefined;
    if (!host || !port) {
      sendJson(res, 200, { hit: null });
      return true;
    }
    const hit = await probeSingleEndpoint(host, port, timeoutMs, protocolHint);
    sendJson(res, 200, { hit });
    return true;
  }

  if (pathname === '/__pivot_desktop/discover-lan') {
    await handleDiscoverLanStream(req, res, wifiShareActivePort);
    return true;
  }

  if (pathname === '/__pivot_desktop/http-proxy' && req.method === 'POST') {
    const payload = await getJsonBody();
    const proxyRes = await handleDesktopHttpProxy(payload);
    sendJson(res, 200, proxyRes);
    return true;
  }

  if (pathname === '/__pivot_desktop/drives') {
    const force = reqUrl.searchParams.get('refresh') === '1';
    const drives = await getDesktopStorageDrives(force);
    sendJson(res, 200, { drives });
    return true;
  }

  if (pathname === '/__pivot_desktop/user-folders') {
    sendJson(res, 200, { userFolders: getDesktopUserFolders() });
    return true;
  }

  if (pathname === '/__pivot_desktop/shared-folders') {
    try {
      sendJson(res, 200, { folders: await getDesktopSharedFolders() });
    } catch (err) {
      sendJson(res, 500, {
        error: err instanceof Error ? err.message : 'Impossible de lire les dossiers partagés.',
      });
    }
    return true;
  }

  if (pathname === '/__pivot_desktop/scan-shared-audio' && req.method === 'POST') {
    const payload = await getJsonBody();
    try {
      const result = await scanDesktopSharedAudioFolder(payload.path);
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 400, {
        error: err instanceof Error ? err.message : 'Erreur pendant le scan audio partagé.',
      });
    }
    return true;
  }

  if (pathname === '/__pivot_desktop/scan-library') {
    try {
      const force = reqUrl.searchParams.get('refresh') === '1';
      const result = await scanDesktopLibrary(force);
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 500, {
        error: err instanceof Error ? err.message : 'Erreur synchronisation Windows',
      });
    }
    return true;
  }

  if (pathname === '/__pivot_desktop/fs/list') {
    const targetPath = reqUrl.searchParams.get('path') || '';
    if (!targetPath) {
      sendJson(res, 400, { error: 'Chemin requis.' });
      return true;
    }
    try {
      const listing = await listDesktopDirectory(targetPath);
      sendJson(res, 200, listing);
    } catch (err) {
      sendJson(res, 400, {
        error: err instanceof Error ? err.message : 'Dossier inaccessible.',
      });
    }
    return true;
  }

  if (pathname === '/__pivot_desktop/fs/folder-sizes' && req.method === 'POST') {
    const payload = await getJsonBody();
    try {
      const items = await calculateDesktopFolderSizes(payload.paths);
      sendJson(res, 200, { items });
    } catch (err) {
      sendJson(res, 400, {
        error: err instanceof Error ? err.message : 'Calcul des tailles impossible.',
      });
    }
    return true;
  }

  if (pathname === '/__pivot_desktop/fs/stat-paths' && req.method === 'POST') {
    const payload = await getJsonBody();
    try {
      const items = await inspectDesktopPaths(payload.paths);
      sendJson(res, 200, { items });
    } catch (err) {
      sendJson(res, 400, {
        error: err instanceof Error ? err.message : 'Lecture des chemins impossible.',
      });
    }
    return true;
  }

  if (pathname === '/__pivot_desktop/fs/read') {
    const rawPath = reqUrl.searchParams.get('path') || '';
    if (!rawPath) {
      res.writeHead(404);
      res.end('Not Found');
      return true;
    }
    if (isMtpPath(rawPath)) {
      try {
        const localTmp = await resolveMtpReadLocalPath(rawPath);
        const ext = path.extname(localTmp).toLowerCase();
        streamFileWithRange(req, res, localTmp, MIME_TYPES[ext] || 'application/octet-stream');
      } catch {
        res.writeHead(404);
        res.end('Not Found');
      }
      return true;
    }
    const targetPath = normalizeDesktopPath(rawPath);
    if (!targetPath || !fs.existsSync(targetPath)) {
      res.writeHead(404);
      res.end('Not Found');
      return true;
    }
    const ext = path.extname(targetPath).toLowerCase();
    streamFileWithRange(req, res, targetPath, MIME_TYPES[ext] || 'application/octet-stream');
    return true;
  }

  const resolveDesktopMediaBinary = (binName) => {
    const exeName = process.platform === 'win32' ? `${binName}.exe` : binName;
    const candidates = [];
    if (process.resourcesPath) {
      candidates.push(path.join(process.resourcesPath, 'bin', exeName));
      candidates.push(path.join(process.resourcesPath, 'app.asar.unpacked', 'build', 'bin', exeName));
    }
    candidates.push(path.join(__dirname, '..', 'build', 'bin', exeName));
    if (process.platform === 'win32') {
      const localAppData = process.env.LOCALAPPDATA || '';
      const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
      const userProfile = process.env.USERPROFILE || '';
      const choco = process.env.ChocolateyInstall || 'C:\\ProgramData\\chocolatey';
      if (localAppData) {
        candidates.push(path.join(localAppData, 'Microsoft', 'WinGet', 'Links', exeName));
      }
      if (userProfile) {
        candidates.push(path.join(userProfile, 'scoop', 'shims', exeName));
      }
      candidates.push(path.join(choco, 'bin', exeName));
      candidates.push(path.join('C:\\ffmpeg\\bin', exeName));
      candidates.push(path.join(programFiles, 'ffmpeg', 'bin', exeName));
      candidates.push(path.join(programFiles, 'Pivot', 'resources', 'bin', exeName));
    } else {
      candidates.push(path.join('/opt/homebrew/bin', exeName));
      candidates.push(path.join('/usr/local/bin', exeName));
      candidates.push(path.join('/usr/bin', exeName));
    }
    for (const candidate of candidates) {
      try {
        if (candidate && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return candidate;
        }
      } catch {}
    }
    return binName;
  };

  if (pathname === '/__pivot_desktop/video/capabilities') {
    const checkBin = (binName) =>
      new Promise((resolve) => {
        try {
          const bin = resolveDesktopMediaBinary(binName);
          const child = spawn(bin, ['-version'], { shell: false, windowsHide: true, stdio: 'ignore' });
          let done = false;
          const finish = (ok) => {
            if (!done) {
              done = true;
              resolve(ok);
            }
          };
          child.on('error', () => finish(false));
          child.on('close', (code) => finish(code === 0));
          setTimeout(() => {
            try { child.kill('SIGKILL'); } catch {}
            finish(false);
          }, 4000);
        } catch {
          resolve(false);
        }
      });
    const [ffmpeg, ffprobe] = await Promise.all([checkBin('ffmpeg'), checkBin('ffprobe')]);
    sendJson(res, 200, { ffmpeg, ffprobe });
    return true;
  }

  if (pathname === '/__pivot_desktop/video/probe') {
    const rawPath = reqUrl.searchParams.get('path') || '';
    if (!rawPath) {
      sendJson(res, 400, { error: 'Chemin vidéo requis.' });
      return true;
    }
    let targetPath = '';
    try {
      targetPath = isMtpPath(rawPath)
        ? await resolveMtpReadLocalPath(rawPath)
        : normalizeDesktopPath(rawPath);
    } catch {
      targetPath = '';
    }
    if (!targetPath || !fs.existsSync(targetPath)) {
      sendJson(res, 404, { error: 'Fichier vidéo introuvable.' });
      return true;
    }
    try {
      const stat = fs.statSync(targetPath);
      const ffprobeBin = resolveDesktopMediaBinary('ffprobe');
      const out = await new Promise((resolve, reject) => {
        const child = spawn(
          ffprobeBin,
          ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', targetPath],
          { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
        );
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (chunk) => {
          if (stdout.length < 2000000) stdout += chunk.toString('utf8');
        });
        child.stderr.on('data', (chunk) => {
          if (stderr.length < 64000) stderr += chunk.toString('utf8');
        });
        child.on('error', reject);
        child.on('close', (code) => {
          if (code === 0) resolve(stdout);
          else reject(new Error(stderr.trim().split('\n').slice(-1)[0] || 'ffprobe failed'));
        });
      });
      const parsed = JSON.parse(String(out));
      const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
      const videoStream =
        streams.find((s) => s.codec_type === 'video' && (s.width || 0) > 0) ||
        streams.find((s) => s.codec_type === 'video');
      if (!videoStream) {
        sendJson(res, 422, { error: 'Aucune piste vidéo détectée.' });
        return true;
      }
      const textSubCodecs = new Set(['subrip', 'srt', 'ass', 'ssa', 'webvtt', 'mov_text', 'text']);
      const audioTracks = streams
        .filter((s) => s.codec_type === 'audio')
        .map((s, idx) => ({
          index: typeof s.index === 'number' ? s.index : idx,
          audioPos: idx,
          codec: String(s.codec_name || 'unknown').toLowerCase(),
          language: (s.tags && (s.tags.language || s.tags.LANGUAGE)) || '',
          title: (s.tags && (s.tags.title || s.tags.TITLE)) || '',
          channels: s.channels || 2,
        }));
      const subtitleTracks = streams
        .filter((s) => s.codec_type === 'subtitle')
        .map((s, idx) => {
          const codec = String(s.codec_name || 'unknown').toLowerCase();
          return {
            index: typeof s.index === 'number' ? s.index : idx,
            subPos: idx,
            codec,
            language: (s.tags && (s.tags.language || s.tags.LANGUAGE)) || '',
            title: (s.tags && (s.tags.title || s.tags.TITLE)) || '',
            isText: textSubCodecs.has(codec),
          };
        });
      const pixFmt = String(videoStream.pix_fmt || 'yuv420p').toLowerCase();
      const profile = String(videoStream.profile || '');
      const rawBits = Number(videoStream.bits_per_raw_sample || 0);
      const bitDepth =
        rawBits >= 8 && rawBits <= 16
          ? rawBits
          : pixFmt.includes('12')
          ? 12
          : pixFmt.includes('10') || pixFmt.includes('p010') || profile.toLowerCase().includes('main 10')
          ? 10
          : 8;
      const colorTransfer = String(videoStream.color_transfer || '').toLowerCase();
      const isHdr = colorTransfer === 'smpte2084' || colorTransfer === 'arib-std-b67' || colorTransfer === 'bt2020-10';
      const videoCodec = String(videoStream.codec_name || 'unknown').toLowerCase();
      const ext = path.extname(targetPath).toLowerCase();
      const isBrowserVideo = videoCodec === 'h264' && bitDepth <= 8 && (pixFmt === 'yuv420p' || pixFmt === 'yuvj420p');
      const isBrowserAudio =
        audioTracks.length === 0 ||
        audioTracks.every((a) => ['aac', 'mp3', 'opus', 'vorbis', 'flac'].includes(a.codec));
      const canDirectPlay =
        (['.mp4', '.m4v', '.mov'].includes(ext) && isBrowserVideo && isBrowserAudio) ||
        (ext === '.webm' && ['vp8', 'vp9', 'av1'].includes(videoCodec) && bitDepth <= 8);
      const canRemux = isBrowserVideo && !isHdr;
      const rawFps = String(videoStream.avg_frame_rate || videoStream.r_frame_rate || '');
      let fps = null;
      if (rawFps.includes('/')) {
        const [n, d] = rawFps.split('/').map(Number);
        if (Number.isFinite(n) && Number.isFinite(d) && d > 0) fps = Math.round((n / d) * 100) / 100;
      }
      const rawDur = Number((parsed.format && parsed.format.duration) || 0);
      const rawBr = Number((parsed.format && parsed.format.bit_rate) || 0);
      sendJson(res, 200, {
        container: String((parsed.format && parsed.format.format_name) || ext.replace('.', '')).toLowerCase(),
        duration: Number.isFinite(rawDur) && rawDur > 0 ? rawDur : null,
        size: stat.size,
        bitrateKbps: rawBr > 0 ? Math.round(rawBr / 1000) : null,
        videoCodec,
        profile,
        pixFmt,
        bitDepth,
        isHdr,
        width: videoStream.width || null,
        height: videoStream.height || null,
        fps,
        audioTracks,
        subtitleTracks,
        canDirectPlay,
        canRemux,
        needsTranscode: !canDirectPlay,
      });
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : 'Analyse ffprobe impossible.' });
    }
    return true;
  }

  if (pathname === '/__pivot_desktop/video/stream') {
    const rawPath = reqUrl.searchParams.get('path') || '';
    if (!rawPath) {
      res.writeHead(400);
      res.end('Path required');
      return true;
    }
    let targetPath = '';
    try {
      targetPath = isMtpPath(rawPath)
        ? await resolveMtpReadLocalPath(rawPath)
        : normalizeDesktopPath(rawPath);
    } catch {
      targetPath = '';
    }
    if (!targetPath || !fs.existsSync(targetPath)) {
      res.writeHead(404);
      res.end('Not Found');
      return true;
    }
    const mode = String(reqUrl.searchParams.get('mode') || 'transcode').toLowerCase();
    const rawStart = Number(reqUrl.searchParams.get('start') || 0);
    const startSec = Number.isFinite(rawStart) && rawStart > 0 ? rawStart : 0;
    const rawAudio = Number(reqUrl.searchParams.get('audio') || 0);
    const audioPos = Number.isInteger(rawAudio) && rawAudio >= 0 ? rawAudio : 0;
    const quality = String(reqUrl.searchParams.get('quality') || 'original').toLowerCase();
    const useRemux = mode === 'remux' && quality === 'original';

    const args = ['-hide_banner', '-loglevel', 'error'];
    if (startSec > 0) args.push('-ss', startSec.toFixed(3));
    args.push('-i', targetPath, '-map', '0:v:0', '-map', `0:a:${audioPos}?`);
    if (useRemux) {
      args.push('-c:v', 'copy');
    } else {
      const filters = [
        quality === '1080p'
          ? "scale='min(1920,iw)':-2"
          : quality === '720p'
          ? "scale='min(1280,iw)':-2"
          : quality === '480p'
          ? "scale='min(854,iw)':-2"
          : 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
        'format=yuv420p',
      ];
      args.push(
        '-vf', filters.join(','),
        '-c:v', 'libx264',
        '-preset', 'veryfast',
        '-tune', 'zerolatency',
        '-profile:v', 'high',
        '-level:v', '4.1',
        '-pix_fmt', 'yuv420p',
        '-crf', quality === '480p' ? '25' : quality === '720p' ? '23' : '21'
      );
    }
    args.push('-c:a', 'aac', '-ac', '2', '-b:a', '192k', '-f', 'mp4', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', 'pipe:1');
    res.writeHead(200, {
      'Content-Type': 'video/mp4',
      'Cache-Control': 'no-store',
      'X-Pivot-Stream-Mode': useRemux ? 'remux' : 'transcode',
    });
    const ffmpegBin = resolveDesktopMediaBinary('ffmpeg');
    const child = spawn(ffmpegBin, args, { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    child.stdout.pipe(res);
    const kill = () => {
      if (!child.killed) {
        try { child.kill('SIGKILL'); } catch {}
      }
    };
    req.on('close', kill);
    res.on('close', kill);
    child.on('error', () => {
      try { res.end(); } catch {}
    });
    return true;
  }

  if (pathname === '/__pivot_desktop/video/subtitles') {
    const rawPath = reqUrl.searchParams.get('path') || '';
    const subPos = Number(reqUrl.searchParams.get('subPos') || 0);
    if (!rawPath || !Number.isInteger(subPos) || subPos < 0) {
      res.writeHead(400);
      res.end('Invalid params');
      return true;
    }
    let targetPath = '';
    try {
      targetPath = isMtpPath(rawPath) ? await resolveMtpReadLocalPath(rawPath) : normalizeDesktopPath(rawPath);
    } catch {
      targetPath = '';
    }
    if (!targetPath || !fs.existsSync(targetPath)) {
      res.writeHead(404);
      res.end('Not Found');
      return true;
    }
    res.writeHead(200, { 'Content-Type': 'text/vtt; charset=utf-8', 'Cache-Control': 'no-store' });
    const ffmpegBin = resolveDesktopMediaBinary('ffmpeg');
    const child = spawn(
      ffmpegBin,
      ['-hide_banner', '-loglevel', 'error', '-i', targetPath, '-map', `0:s:${subPos}`, '-f', 'webvtt', 'pipe:1'],
      { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }
    );
    child.stdout.pipe(res);
    const kill = () => {
      if (!child.killed) {
        try { child.kill('SIGKILL'); } catch {}
      }
    };
    req.on('close', kill);
    res.on('close', kill);
    child.on('error', () => {
      try { res.end(); } catch {}
    });
    return true;
  }

  if (pathname === '/__pivot_desktop/fs/write-raw' && (req.method === 'POST' || req.method === 'PUT')) {
    const rawPath = reqUrl.searchParams.get('path') || '';
    const forceAdmin = reqUrl.searchParams.get('admin') === '1';
    if (!rawPath) {
      sendJson(res, 400, { error: 'Chemin fichier requis.' });
      return true;
    }
    if (isMtpPath(rawPath)) {
      const targetMtp = normalizeMtpPath(rawPath);
      const fileName = getMtpBaseName(targetMtp);
      const tempDir = path.join(
        os.tmpdir(),
        `pivot-mtp-raw-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
      );
      try {
        await fs.promises.mkdir(tempDir, { recursive: true });
        const tmpFile = path.join(tempDir, fileName);
        const written = await pipeStreamToFile(req, tmpFile);
        await importLocalFileToMtpFilePath(tmpFile, targetMtp);
        sendJson(res, 200, { saved: true, size: written });
      } catch (err) {
        sendJson(res, 400, {
          error: err instanceof Error ? err.message : 'Erreur écriture mobile USB.',
        });
      } finally {
        fs.promises.rm(tempDir, { recursive: true, force: true }).catch(() => {});
      }
      return true;
    }
    const targetPath = normalizeDesktopPath(rawPath);
    try {
      const buf = await readRequestBuffer(req);
      const result = await writeDesktopFileWithPrivilegeFallback(targetPath, buf, { forceAdmin });
      const stat = await fs.promises.stat(targetPath);
      if (stat.size !== buf.length) {
        throw new Error(
          `Taille écrite incohérente (${stat.size} au lieu de ${buf.length} octets).`
        );
      }
      invalidateDesktopLibraryCache();
      sendJson(res, 200, {
        saved: true,
        size: stat.size,
        modifiedAt: stat.mtimeMs,
        elevated: result.elevated,
      });
    } catch (err) {
      sendJson(res, 403, {
        error: err instanceof Error ? err.message : 'Écriture refusée (droits administrateur requis).',
      });
    }
    return true;
  }

  if (pathname === '/__pivot_desktop/remote-transfer' && req.method === 'POST') {
    const payload = await getJsonBody();
    try {
      const result = await handleDesktopRemoteTransfer(payload);
      invalidateDesktopLibraryCache();
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 400, {
        error: err instanceof Error ? err.message : 'Erreur transfert serveur à serveur',
      });
    }
    return true;
  }

  if (pathname === '/__pivot_desktop/fs/write' && req.method === 'POST') {
    const payload = await getJsonBody(512 * 1024 * 1024);
    const targetPath = payload.path;
    if (!targetPath) {
      sendJson(res, 400, { error: 'Chemin fichier requis.' });
      return true;
    }
    const bytes = Buffer.from(payload.dataBase64 || '', 'base64');
    if (isMtpPath(targetPath)) {
      const targetMtp = normalizeMtpPath(targetPath);
      const fileName = getMtpBaseName(targetMtp);
      const tempDir = path.join(
        os.tmpdir(),
        `pivot-mtp-w-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
      );
      try {
        await fs.promises.mkdir(tempDir, { recursive: true });
        const tmpFile = path.join(tempDir, fileName);
        await fs.promises.writeFile(tmpFile, bytes);
        await importLocalFileToMtpFilePath(tmpFile, targetMtp);
        sendJson(res, 200, { saved: true, size: bytes.length });
      } catch (err) {
        sendJson(res, 400, {
          error: err instanceof Error ? err.message : 'Erreur écriture mobile USB.',
        });
      } finally {
        fs.promises.rm(tempDir, { recursive: true, force: true }).catch(() => {});
      }
      return true;
    }
    try {
      const result = await writeDesktopFileWithPrivilegeFallback(
        normalizeDesktopPath(targetPath),
        bytes,
        { forceAdmin: Boolean(payload.forceAdmin) }
      );
      invalidateDesktopLibraryCache();
      sendJson(res, 200, { saved: true, size: bytes.length, elevated: result.elevated });
    } catch (err) {
      sendJson(res, 403, {
        error: err instanceof Error ? err.message : 'Écriture refusée (droits administrateur requis).',
      });
    }
    return true;
  }

  if (pathname === '/__pivot_desktop/admin-status' && req.method === 'GET') {
    const status = await getWindowsAdminStatus();
    sendJson(res, 200, status);
    return true;
  }

  if (pathname === '/__pivot_desktop/installed-apps' && req.method === 'GET') {
    const force = reqUrl.searchParams.get('refresh') === '1';
    try {
      const apps = await listInstalledWindowsApps(force);
      sendJson(res, 200, { apps });
    } catch (err) {
      sendJson(res, 500, {
        apps: [],
        error: err instanceof Error ? err.message : 'Impossible de lister les applications Windows.',
      });
    }
    return true;
  }

  if (pathname === '/__pivot_desktop/apps/launch' && req.method === 'POST') {
    const payload = await getJsonBody();
    try {
      await launchWindowsApp(payload || {});
      sendJson(res, 200, { launched: true });
    } catch (err) {
      sendJson(res, 400, {
        error: err instanceof Error ? err.message : 'Impossible d’ouvrir cette application.',
      });
    }
    return true;
  }

  if (pathname === '/__pivot_desktop/apps/uninstall' && req.method === 'POST') {
    const payload = await getJsonBody();
    try {
      await uninstallWindowsApp(payload || {});
      cachedWindowsApps = null;
      sendJson(res, 200, { started: true });
    } catch (err) {
      sendJson(res, 400, {
        error: err instanceof Error ? err.message : 'Impossible de lancer la désinstallation.',
      });
    }
    return true;
  }

  if (pathname === '/__pivot_desktop/apps/scan-leftovers' && req.method === 'POST') {
    const payload = await getJsonBody();
    try {
      const result = await findWindowsAppLeftovers(payload || {});
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 400, {
        error:
          err instanceof Error
            ? err.message
            : 'Impossible d’analyser les dossiers résiduels.',
      });
    }
    return true;
  }

  if (pathname === '/__pivot_desktop/apps/clean-leftovers' && req.method === 'POST') {
    const payload = await getJsonBody();
    try {
      const result = await deleteWindowsAppLeftovers(payload || {});
      cachedWindowsApps = null;
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 400, {
        error:
          err instanceof Error
            ? err.message
            : 'Impossible de supprimer les dossiers sélectionnés.',
      });
    }
    return true;
  }

  if (pathname === '/__pivot_desktop/fs/open-external' && req.method === 'POST') {
    const payload = await getJsonBody();
    try {
      const action = String(payload?.action || 'open').trim();
      const magnetUri = String(payload?.magnetUri || '').trim();

      if (action === 'magnet' && magnetUri) {
        if (!/^magnet:\?/i.test(magnetUri)) {
          sendJson(res, 400, { error: 'Lien Magnet invalide.' });
          return true;
        }
        if (typeof openExternal === 'function') {
          await openExternal(magnetUri);
        } else {
          await openExternalTargetWithOs(magnetUri, true);
        }
        sendJson(res, 200, { opened: true, mode: 'magnet' });
        return true;
      }

      let targetPath = '';
      const rawFilePath = typeof payload?.filePath === 'string' ? payload.filePath.trim() : '';
      if (rawFilePath && !rawFilePath.includes('\0') && !isMtpPath(rawFilePath)) {
        const normalized = path.resolve(normalizeDesktopPath(rawFilePath));
        if (fs.existsSync(normalized)) {
          const st = fs.statSync(normalized);
          if (st.isFile()) {
            targetPath = normalized;
          }
        }
      }

      if (!targetPath && typeof payload?.dataBase64 === 'string' && payload.dataBase64.length > 0) {
        const rawName = String(payload?.fileName || 'fichier.torrent');
        const safeBase = path
          .basename(rawName)
          .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
          .trim() || 'fichier.torrent';
        const openDir = path.join(os.tmpdir(), 'pivot-open-external');
        await fs.promises.mkdir(openDir, { recursive: true });
        // Clean previous staged temp files older than 10 minutes
        try {
          const oldItems = await fs.promises.readdir(openDir);
          const nowTs = Date.now();
          for (const oldName of oldItems) {
            const oldPath = path.join(openDir, oldName);
            const st = await fs.promises.stat(oldPath).catch(() => null);
            if (st && nowTs - st.mtimeMs > 10 * 60 * 1000) {
              await fs.promises.rm(oldPath, { recursive: true, force: true }).catch(() => {});
            }
          }
        } catch {
          // Ignore cleanup errors
        }
        const stagedPath = path.join(openDir, `${Date.now()}-${safeBase}`);
        await fs.promises.writeFile(stagedPath, Buffer.from(payload.dataBase64, 'base64'));
        targetPath = stagedPath;
      }

      if (!targetPath) {
        sendJson(res, 400, { error: 'Fichier introuvable pour l’ouverture externe.' });
        return true;
      }

      if (action === 'openWith' && process.platform === 'win32') {
        const child = spawn(
          'rundll32.exe',
          ['shell32.dll,OpenAs_RunDLL', targetPath],
          { detached: true, stdio: 'ignore' }
        );
        child.unref();
        sendJson(res, 200, { opened: true, mode: 'openWith', path: targetPath });
        return true;
      }

      if (typeof openPath === 'function') {
        const errMsg = await openPath(targetPath);
        if (errMsg && typeof errMsg === 'string') {
          throw new Error(errMsg);
        }
      } else {
        await openExternalTargetWithOs(targetPath, false);
      }

      sendJson(res, 200, { opened: true, mode: 'open', path: targetPath });
    } catch (err) {
      sendJson(res, 400, {
        error:
          err instanceof Error
            ? err.message
            : 'Impossible d’ouvrir ce fichier avec un programme externe.',
      });
    }
    return true;
  }

  if (pathname === '/__pivot_desktop/fs/mkdir' && req.method === 'POST') {
    const payload = await getJsonBody();
    if (!payload.path) {
      sendJson(res, 400, { error: 'Chemin dossier requis.' });
      return true;
    }
    if (isMtpPath(payload.path)) {
      try {
        await createMtpDirectory(payload.path);
        sendJson(res, 200, { created: true });
      } catch (err) {
        sendJson(res, 400, {
          error: err instanceof Error ? err.message : 'Création dossier mobile USB impossible.',
        });
      }
      return true;
    }
    await fs.promises.mkdir(normalizeDesktopPath(payload.path), { recursive: true });
    invalidateDesktopLibraryCache();
    sendJson(res, 200, { created: true });
    return true;
  }

  if (pathname === '/__pivot_desktop/fs/rename' && req.method === 'POST') {
    const payload = await getJsonBody();
    if (!payload.fromPath || !payload.toPath) {
      sendJson(res, 400, { error: 'Chemins source et destination requis.' });
      return true;
    }
    if (isMtpPath(payload.fromPath) || isMtpPath(payload.toPath)) {
      try {
        await renameMtpPath(payload.fromPath, payload.toPath);
        sendJson(res, 200, { renamed: true });
      } catch (err) {
        sendJson(res, 400, {
          error: err instanceof Error ? err.message : 'Renommage mobile USB impossible.',
        });
      }
      return true;
    }
    try {
      const result = await renameDesktopFileWithPrivilegeFallback(
        normalizeDesktopPath(payload.fromPath),
        normalizeDesktopPath(payload.toPath)
      );
      removePathsFromWinSharedIndex(normalizeDesktopPath(payload.fromPath), true);
      invalidateDesktopLibraryCache();
      sendJson(res, 200, { renamed: true, elevated: Boolean(result.elevated) });
    } catch (err) {
      sendJson(res, 403, {
        error: err instanceof Error ? err.message : 'Renommage impossible sur ce disque.',
      });
    }
    return true;
  }

  if (pathname === '/__pivot_desktop/fs/copy' && req.method === 'POST') {
    const payload = await getJsonBody();
    try {
      const result = await copyOrMoveDesktopPaths({
        fromPaths: payload.fromPaths,
        toDirPath: payload.toDirPath,
        mode: 'copy',
        conflictAction: payload.conflictAction,
      });
      invalidateDesktopLibraryCache();
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 400, {
        error: err instanceof Error ? err.message : 'Erreur copie Windows.',
      });
    }
    return true;
  }

  if (pathname === '/__pivot_desktop/fs/move' && req.method === 'POST') {
    const payload = await getJsonBody();
    try {
      const result = await copyOrMoveDesktopPaths({
        fromPaths: payload.fromPaths,
        toDirPath: payload.toDirPath,
        mode: 'move',
        conflictAction: payload.conflictAction,
      });
      if (result && result.processedCount > 0 && result.skippedCount === 0) {
        removePathsFromWinSharedIndex(payload.fromPaths, true);
      }
      invalidateDesktopLibraryCache();
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 400, {
        error: err instanceof Error ? err.message : 'Erreur déplacement Windows.',
      });
    }
    return true;
  }

  if (pathname === '/__pivot_desktop/fs/delete' && req.method === 'POST') {
    const payload = await getJsonBody();
    if (!payload.path) {
      sendJson(res, 400, { error: 'Chemin requis.' });
      return true;
    }
    if (isMtpPath(payload.path)) {
      try {
        await deleteMtpPath(payload.path);
        sendJson(res, 200, { deleted: true });
      } catch (err) {
        sendJson(res, 400, {
          error: err instanceof Error ? err.message : 'Suppression mobile USB impossible.',
        });
      }
      return true;
    }
    const absPath = normalizeDesktopPath(payload.path);
    const forceAdmin = Boolean(payload.forceAdmin);
    try {
      await fs.promises.stat(absPath);
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        removePathsFromWinSharedIndex(absPath, Boolean(payload.isDirectory));
        invalidateDesktopLibraryCache();
        sendJson(res, 200, { deleted: true, missing: true });
        return true;
      }
      if (
        forceAdmin &&
        process.platform === 'win32' &&
        err &&
        (err.code === 'EACCES' || err.code === 'EPERM')
      ) {
        try {
          await deleteDesktopPathWithPrivilegeFallback(absPath, Boolean(payload.isDirectory));
          invalidateDesktopLibraryCache();
          sendJson(res, 200, { deleted: true, elevated: true });
        } catch (elevatedError) {
          sendJson(res, 400, {
            error:
              elevatedError instanceof Error
                ? elevatedError.message
                : 'Suppression administrateur refusée.',
          });
        }
        return true;
      }
      sendJson(res, 400, {
        error: err instanceof Error ? err.message : 'Chemin inaccessible.',
      });
      return true;
    }

    let trashed = false;
    let elevated = false;
    if (typeof trashItem === 'function') {
      try {
        await trashItem(absPath);
        trashed = !fs.existsSync(absPath);
      } catch {
        trashed = false;
      }
    }
    if (!trashed) {
      try {
        if (payload.isDirectory) {
          await fs.promises.rm(absPath, { recursive: true, force: true });
        } else {
          await fs.promises.unlink(absPath);
        }
      } catch (err) {
        if (err && err.code === 'ENOENT') {
          invalidateDesktopLibraryCache();
          sendJson(res, 200, { deleted: true, missing: true });
          return true;
        }
        if (
          forceAdmin &&
          process.platform === 'win32' &&
          err &&
          (err.code === 'EACCES' || err.code === 'EPERM' || err.code === 'EROFS')
        ) {
          try {
            await deleteDesktopPathWithPrivilegeFallback(absPath, Boolean(payload.isDirectory));
            elevated = true;
          } catch (elevatedError) {
            sendJson(res, 400, {
              error:
                elevatedError instanceof Error
                  ? elevatedError.message
                  : 'Suppression administrateur refusée.',
            });
            return true;
          }
        } else {
          sendJson(res, 400, {
            error: err instanceof Error ? err.message : 'Suppression impossible.',
          });
          return true;
        }
      }
    }
    removePathsFromWinSharedIndex(absPath, Boolean(payload.isDirectory));
    invalidateDesktopLibraryCache();
    sendJson(res, 200, { deleted: true, elevated });
    return true;
  }

  if (pathname === '/__pivot_desktop/smb/read' && (req.method === 'GET' || req.method === 'HEAD')) {
    const host = reqUrl.searchParams.get('host') || '';
    const smbPath = reqUrl.searchParams.get('path') || '';
    if (!host || !smbPath) {
      res.writeHead(400);
      res.end('Host and path required');
      return true;
    }
    try {
      const uncFile = resolveUncPath(host, smbPath);
      if (!fs.existsSync(uncFile)) {
        res.writeHead(404);
        res.end('Not Found');
        return true;
      }
      const ext = path.extname(uncFile).toLowerCase();
      streamFileWithRange(req, res, uncFile, MIME_TYPES[ext] || 'application/octet-stream');
    } catch {
      res.writeHead(404);
      res.end('Not Found');
    }
    return true;
  }

  if (pathname === '/__pivot_desktop/smb' && req.method === 'POST') {
    const payload = await getJsonBody();
    try {
      const smbRes = await handleDesktopSmbRequest(payload);
      sendJson(res, 200, smbRes);
    } catch (err) {
      sendJson(res, 400, {
        error: err instanceof Error ? err.message : 'Erreur SMB Windows',
      });
    }
    return true;
  }

  if (pathname === '/__pivot_desktop/ftp' && req.method === 'POST') {
    const payload = await getJsonBody();
    try {
      const ftpRes = await handleDesktopFtpRequest(payload);
      sendJson(res, 200, ftpRes);
    } catch (err) {
      sendJson(res, 400, {
        error: err instanceof Error ? err.message : 'Erreur FTP Windows',
      });
    }
    return true;
  }

  if (pathname === '/__pivot_desktop/cleaner/scan' && req.method === 'GET') {
    const resolvedUserDir =
      userDataDir ||
      (appInfo && appInfo.userDataDir) ||
      (otaDistDir ? path.dirname(otaDistDir) : null);
    try {
      const scanResult = await scanWindowsDeepStorageJunk(resolvedUserDir);
      sendJson(res, 200, scanResult);
    } catch (err) {
      sendJson(res, 500, {
        error: err instanceof Error ? err.message : 'Erreur analyse stockage Windows.',
      });
    }
    return true;
  }

  if (pathname === '/__pivot_desktop/cleaner/delete' && req.method === 'POST') {
    const payload = await getJsonBody();
    try {
      const deleteResult = await deleteWindowsDeepStorageItems(payload?.items || []);
      sendJson(res, 200, deleteResult);
    } catch (err) {
      sendJson(res, 400, {
        error: err instanceof Error ? err.message : 'Erreur nettoyage Windows.',
      });
    }
    return true;
  }

  return false;
}

function getDragStagingRoot() {
  return path.join(os.tmpdir(), 'pivot-drag-staging');
}

function resolveSafeDragStagingPath(rawPath) {
  if (!rawPath || typeof rawPath !== 'string') {
    throw new Error('Chemin staging requis.');
  }
  const root = path.resolve(getDragStagingRoot());
  const resolved = path.resolve(normalizeDesktopPath(rawPath));
  const rootCmp = process.platform === 'win32' ? root.toLowerCase() : root;
  const resolvedCmp = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  if (resolvedCmp !== rootCmp && !resolvedCmp.startsWith(rootCmp + path.sep)) {
    throw new Error('Chemin en dehors du dossier temporaire de glisser-déposer.');
  }
  return resolved;
}

async function cleanupTempDir(root, maxAgeMs = 0) {
  try {
    if (!fs.existsSync(root)) return;
    if (maxAgeMs <= 0) {
      await fs.promises.rm(root, { recursive: true, force: true });
      return;
    }
    const entries = await fs.promises.readdir(root, { withFileTypes: true });
    const now = Date.now();
    for (const ent of entries) {
      const full = path.join(root, ent.name);
      try {
        const st = await fs.promises.stat(full);
        if (now - st.mtimeMs >= maxAgeMs) {
          await fs.promises.rm(full, { recursive: true, force: true });
        }
      } catch {
        // Ignore locked staging file
      }
    }
  } catch {
    // Ignore cleanup errors
  }
}

async function cleanupDragStagingDir(maxAgeMs = 0) {
  await cleanupTempDir(getDragStagingRoot(), maxAgeMs);
  await cleanupTempDir(path.join(os.tmpdir(), 'pivot-open-external'), maxAgeMs);
}

function readRequestBuffer(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function execPowerShellEncoded(script, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const encoded = Buffer.from(String(script || ''), 'utf16le').toString('base64');
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { windowsHide: true, timeout: timeoutMs, maxBuffer: 12 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          reject(new Error((stderr || err.message || 'Erreur PowerShell').trim()));
          return;
        }
        resolve(String(stdout || '').trim());
      }
    );
  });
}

let cachedWinAdminStatus = null;
let cachedWinAdminAt = 0;

async function getWindowsAdminStatus() {
  if (process.platform !== 'win32') {
    const isRoot = typeof process.getuid === 'function' ? process.getuid() === 0 : false;
    return { platform: process.platform, isElevated: isRoot, canElevate: false };
  }
  const now = Date.now();
  if (cachedWinAdminStatus && now - cachedWinAdminAt < 30_000) {
    return cachedWinAdminStatus;
  }
  try {
    const out = await execPowerShellEncoded(
      '([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)',
      4000
    );
    cachedWinAdminStatus = {
      platform: 'win32',
      isElevated: /^true$/i.test(out),
      canElevate: true,
    };
  } catch {
    cachedWinAdminStatus = { platform: 'win32', isElevated: false, canElevate: true };
  }
  cachedWinAdminAt = now;
  return cachedWinAdminStatus;
}

function escapePsSingleQuoted(str) {
  return String(str || '').replace(/'/g, "''");
}

async function deleteDesktopPathWithPrivilegeFallback(targetPath, isDirectory) {
  if (process.platform !== 'win32') {
    throw new Error('La suppression administrateur est disponible uniquement sous Windows.');
  }
  const escapedPath = escapePsSingleQuoted(targetPath);
  const deleteCommand = isDirectory
    ? `[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory('${escapedPath}', [Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs, [Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin)`
    : `[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile('${escapedPath}', [Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs, [Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin)`;
  const innerCmd = `Add-Type -AssemblyName Microsoft.VisualBasic; ${deleteCommand}`;
  const innerEncoded = Buffer.from(innerCmd, 'utf16le').toString('base64');
  await execPowerShellEncoded(
    `$p = Start-Process -FilePath 'powershell.exe' -Verb RunAs -PassThru -Wait -WindowStyle Hidden -ArgumentList @('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-EncodedCommand','${innerEncoded}'); if (-not $p -or $p.ExitCode -ne 0) { throw 'Autorisation administrateur refusée ou suppression impossible.' }`,
    45000
  );
  cachedWinAdminAt = 0;
}

async function writeDesktopFileWithPrivilegeFallback(targetPath, buffer, options = {}) {
  const { forceAdmin = false } = options;
  await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });

  if (!forceAdmin) {
    let lastErr = null;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      try {
        await fs.promises.writeFile(targetPath, buffer);
        return { elevated: false };
      } catch (err) {
        lastErr = err;
        const code = err && err.code ? String(err.code) : '';
        if (code === 'EBUSY' || code === 'EAGAIN' || code === 'ETXTBSY') {
          if (attempt < 3) {
            await new Promise((r) => setTimeout(r, 150 * (attempt + 1)));
            continue;
          }
          throw new Error(
            'Le fichier source est verrouillé par une autre application. Fermez-la puis réessayez.'
          );
        }
        if (process.platform !== 'win32' || (code !== 'EACCES' && code !== 'EPERM' && code !== 'EROFS')) {
          throw err;
        }
        // Clear Windows Read-Only attribute and retry direct write first
        if (fs.existsSync(targetPath)) {
          try {
            await fs.promises.chmod(targetPath, 0o666);
          } catch {
            // Ignore chmod error
          }
          try {
            await execPowerShellEncoded(
              `Set-ItemProperty -LiteralPath '${escapePsSingleQuoted(targetPath)}' -Name IsReadOnly -Value $false -ErrorAction SilentlyContinue`,
              4000
            ).catch(() => {});
            await fs.promises.writeFile(targetPath, buffer);
            return { elevated: false };
          } catch {
            // Fall through to UAC RunAs elevation below
          }
        }
        break;
      }
    }
    if (lastErr && process.platform !== 'win32') {
      throw lastErr;
    }
  }

  if (process.platform !== 'win32') {
    await fs.promises.writeFile(targetPath, buffer);
    return { elevated: false };
  }

  // Stage to temp and invoke UAC Admin PowerShell copy
  const stagePath = path.join(
    os.tmpdir(),
    `pivot-admin-write-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.tmp`
  );
  try {
    await fs.promises.writeFile(stagePath, buffer);
    const innerCmd = [
      `$dst = '${escapePsSingleQuoted(targetPath)}'`,
      `$src = '${escapePsSingleQuoted(stagePath)}'`,
      '$parent = Split-Path -Parent $dst',
      'if ($parent -and -not (Test-Path -LiteralPath $parent)) { New-Item -ItemType Directory -Force -Path $parent | Out-Null }',
      'if (Test-Path -LiteralPath $dst) { attrib -R -S -H "$dst" 2>$null }',
      'Copy-Item -LiteralPath $src -Destination $dst -Force',
    ].join('; ');
    const innerEncoded = Buffer.from(innerCmd, 'utf16le').toString('base64');
    await execPowerShellEncoded(
      `$p = Start-Process -FilePath 'powershell.exe' -Verb RunAs -PassThru -Wait -WindowStyle Hidden -ArgumentList @('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-EncodedCommand','${innerEncoded}'); if (-not $p -or $p.ExitCode -ne 0) { throw 'Autorisation administrateur refusée.' }`,
      45000
    );
    cachedWinAdminAt = 0;
    return { elevated: true };
  } finally {
    fs.promises.rm(stagePath, { force: true }).catch(() => {});
  }
}

async function renameDesktopFileWithPrivilegeFallback(fromPath, toPath) {
  await fs.promises.mkdir(path.dirname(toPath), { recursive: true });
  try {
    await fs.promises.rename(fromPath, toPath);
    return { elevated: false };
  } catch (err) {
    const code = err && err.code ? String(err.code) : '';
    if (process.platform !== 'win32' || (code !== 'EACCES' && code !== 'EPERM' && code !== 'EROFS')) {
      throw err;
    }
    try {
      await fs.promises.chmod(fromPath, 0o666).catch(() => {});
      await execPowerShellEncoded(
        `Set-ItemProperty -LiteralPath '${escapePsSingleQuoted(fromPath)}' -Name IsReadOnly -Value $false -ErrorAction SilentlyContinue`,
        4000
      ).catch(() => {});
      await fs.promises.rename(fromPath, toPath);
      return { elevated: false };
    } catch {
      const innerCmd = [
        `$src = '${escapePsSingleQuoted(fromPath)}'`,
        `$dst = '${escapePsSingleQuoted(toPath)}'`,
        'if (Test-Path -LiteralPath $src) { attrib -R -S -H "$src" 2>$null }',
        'Move-Item -LiteralPath $src -Destination $dst -Force',
      ].join('; ');
      const innerEncoded = Buffer.from(innerCmd, 'utf16le').toString('base64');
      await execPowerShellEncoded(
        `$p = Start-Process -FilePath 'powershell.exe' -Verb RunAs -PassThru -Wait -WindowStyle Hidden -ArgumentList @('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-EncodedCommand','${innerEncoded}'); if (-not $p -or $p.ExitCode -ne 0) { throw 'Autorisation administrateur refusée pour renommer le fichier.' }`,
        45000
      );
      cachedWinAdminAt = 0;
      return { elevated: true };
    }
  }
}

let cachedWindowsApps = null;
let cachedWindowsAppsAt = 0;

async function listInstalledWindowsApps(force = false) {
  if (process.platform !== 'win32') {
    return [];
  }
  const now = Date.now();
  if (!force && cachedWindowsApps && now - cachedWindowsAppsAt < 90_000) {
    return cachedWindowsApps;
  }

  const psScript = `
$ErrorActionPreference = 'SilentlyContinue'
$paths = @(
  'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
  'HKLM:\\Software\\Wow6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
  'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'
)
$startApps = @{}
try {
  Get-StartApps | ForEach-Object {
    $k = ($_.Name -replace '\\s+', ' ').Trim().ToLowerInvariant()
    if ($k -and -not $startApps.ContainsKey($k)) { $startApps[$k] = $_.AppID }
  }
} catch {}

$seen = @{}
$out = New-Object System.Collections.Generic.List[object]
foreach ($p in $paths) {
  Get-ItemProperty $p | ForEach-Object {
    $name = [string]$_.DisplayName
    if ([string]::IsNullOrWhiteSpace($name)) { return }
    if ($_.SystemComponent -eq 1 -or $_.ParentKeyName) { return }
    $cleanName = $name.Trim()
    $dedupeKey = $cleanName.ToLowerInvariant()
    if ($seen.ContainsKey($dedupeKey)) { return }
    $seen[$dedupeKey] = $true

    $installLoc = [string]$_.InstallLocation
    $dispIcon = [string]$_.DisplayIcon
    $launchPath = ''
    if ($dispIcon) {
      $cand = ($dispIcon -split ',')[0].Trim().Trim('"')
      if ($cand -match '\\.exe$' -and (Test-Path -LiteralPath $cand)) {
        $launchPath = $cand
      }
    }
    if (-not $launchPath -and $installLoc -and (Test-Path -LiteralPath $installLoc)) {
      $exe = Get-ChildItem -LiteralPath $installLoc -Filter '*.exe' -File -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -notmatch 'unins|setup|update|crash' } |
        Select-Object -First 1
      if ($exe) { $launchPath = $exe.FullName }
    }
    if (-not $launchPath) {
      $sk = ($cleanName -replace '\\s+', ' ').ToLowerInvariant()
      if ($startApps.ContainsKey($sk)) {
        $launchPath = 'shell:AppsFolder\\' + $startApps[$sk]
      }
    }

    $uninst = [string]$_.QuietUninstallString
    if (-not $uninst) { $uninst = [string]$_.UninstallString }

    $sizeBytes = 0L
    if ($_.EstimatedSize -and [long]$_.EstimatedSize -gt 0) {
      $sizeBytes = [long]$_.EstimatedSize * 1024L
    }

    $ts = 0L
    $instDate = [string]$_.InstallDate
    if ($instDate -match '^(\\d{4})(\\d{2})(\\d{2})$') {
      try {
        $dt = [datetime]::ParseExact($instDate, 'yyyyMMdd', $null)
        $ts = [DateTimeOffset]$dt | ForEach-Object { $_.ToUnixTimeMilliseconds() }
      } catch {}
    }

    $out.Add([PSCustomObject]@{
      packageName = [string]$_.PSChildName
      name = $cleanName
      versionName = [string]$_.DisplayVersion
      versionCode = 0
      size = $sizeBytes
      isSystem = $false
      lastUpdateTime = $ts
      canLaunch = (-not [string]::IsNullOrWhiteSpace($launchPath))
      launchPath = $launchPath
      installLocation = $installLoc
      uninstallString = $uninst
      publisher = [string]$_.Publisher
    })
  }
}
$sorted = $out | Sort-Object -Property name
$sorted | ConvertTo-Json -Compress -Depth 3
`;

  const raw = await execPowerShellEncoded(psScript, 15000);
  if (!raw) {
    cachedWindowsApps = [];
    cachedWindowsAppsAt = now;
    return [];
  }
  const parsed = JSON.parse(raw);
  const arr = Array.isArray(parsed) ? parsed : [parsed];
  const cleaned = arr
    .filter((a) => a && a.name)
    .map((a) => ({
      packageName: String(a.packageName || a.name),
      name: String(a.name),
      versionName: String(a.versionName || ''),
      versionCode: 0,
      size: Number(a.size) || 0,
      isSystem: false,
      lastUpdateTime: Number(a.lastUpdateTime) || 0,
      canLaunch: Boolean(a.canLaunch && a.launchPath),
      launchPath: String(a.launchPath || ''),
      installLocation: String(a.installLocation || ''),
      uninstallString: String(a.uninstallString || ''),
      publisher: String(a.publisher || ''),
    }));
  cachedWindowsApps = cleaned;
  cachedWindowsAppsAt = now;
  return cleaned;
}

async function launchWindowsApp({ launchPath }) {
  if (process.platform !== 'win32') {
    throw new Error('Lancement d’application Windows uniquement disponible sous Windows.');
  }
  const target = String(launchPath || '').trim();
  if (!target) {
    throw new Error('Aucun exécutable associé à cette application.');
  }
  await execPowerShellEncoded(
    `Start-Process -FilePath '${escapePsSingleQuoted(target)}'`,
    6000
  );
}

async function uninstallWindowsApp({ uninstallString, asAdmin = false }) {
  if (process.platform !== 'win32') {
    throw new Error('Désinstallation Windows uniquement disponible sous Windows.');
  }
  const raw = String(uninstallString || '').trim();
  if (!raw) {
    await execPowerShellEncoded(`Start-Process 'ms-settings:appsfeatures'`, 6000);
    return;
  }
  if (asAdmin) {
    const status = await getWindowsAdminStatus();
    if (!status.isElevated) {
      await execPowerShellEncoded(
        `Start-Process -FilePath 'cmd.exe' -Verb RunAs -ArgumentList @('/c','${escapePsSingleQuoted(raw)}')`,
        15000
      );
      cachedWinAdminAt = 0;
      return;
    }
  }
  await execPowerShellEncoded(
    `Start-Process -FilePath 'cmd.exe' -ArgumentList @('/c','${escapePsSingleQuoted(raw)}')`,
    6000
  );
}

const scannedLeftoverPaths = new Map();
const LEFTOVER_ALLOWLIST_TTL_MS = 30 * 60 * 1000;
const LEFTOVER_ALLOWLIST_MAX = 500;

const GENERIC_APP_TOKENS = new Set([
  'app',
  'apps',
  'application',
  'pro',
  'the',
  'for',
  'and',
  'windows',
  'win',
  'win32',
  'win64',
  'x64',
  'x86',
  'arm64',
  '64bit',
  '32bit',
  'bit',
  'desktop',
  'client',
  'studio',
  'update',
  'updater',
  'launcher',
  'setup',
  'installer',
  'uninstall',
  'microsoft',
  'system',
  'edition',
  'free',
  'lite',
  'plus',
  'home',
  'community',
  'personal',
  'enterprise',
  'version',
  'release',
  'preview',
  'beta',
  'inc',
  'llc',
  'ltd',
  'corp',
  'corporation',
  'software',
  'technologies',
  'foundation',
  'official',
  'portable',
  'package',
  'tools',
  'tool',
  'core',
  'runtime',
  'redistributable',
]);

const PROTECTED_DIR_BASENAMES = new Set([
  'windows',
  'program files',
  'program files (x86)',
  'programdata',
  'users',
  'appdata',
  'local',
  'roaming',
  'locallow',
  'temp',
  'tmp',
  'programs',
  'desktop',
  'documents',
  'downloads',
  'pictures',
  'music',
  'videos',
  'saved games',
  'onedrive',
  'start menu',
  'common files',
  'packages',
  'windowsapps',
  'microsoft',
  'system32',
  'syswow64',
  'recovery',
  'boot',
  '$recycle.bin',
  'system volume information',
  'cache',
  'caches',
  'google',
  'adobe',
  'apple',
  'nvidia',
  'nvidia corporation',
  'intel',
  'amd',
  'realtek',
  'public',
  'default',
  'all users',
]);

function recordAllowedLeftoverPath(resolvedPath) {
  const now = Date.now();
  for (const [k, exp] of scannedLeftoverPaths.entries()) {
    if (exp < now) scannedLeftoverPaths.delete(k);
  }
  while (scannedLeftoverPaths.size >= LEFTOVER_ALLOWLIST_MAX) {
    const firstKey = scannedLeftoverPaths.keys().next().value;
    if (firstKey === undefined) break;
    scannedLeftoverPaths.delete(firstKey);
  }
  scannedLeftoverPaths.set(resolvedPath.toLowerCase(), now + LEFTOVER_ALLOWLIST_TTL_MS);
}

function getWindowsProtectedRoots() {
  const home = os.homedir();
  const winDir = process.env.WINDIR || process.env.SystemRoot || 'C:\\Windows';
  const progFiles = process.env.ProgramFiles || 'C:\\Program Files';
  const progFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const progW6432 = process.env.ProgramW6432 || progFiles;
  const progData = process.env.PROGRAMDATA || 'C:\\ProgramData';
  const userProfile = process.env.USERPROFILE || home;
  const appData = process.env.APPDATA || path.join(userProfile, 'AppData', 'Roaming');
  const localAppData = process.env.LOCALAPPDATA || path.join(userProfile, 'AppData', 'Local');
  const localLow = path.join(userProfile, 'AppData', 'LocalLow');
  const tempDir = process.env.TEMP || process.env.TMP || os.tmpdir();
  const publicDir = process.env.PUBLIC || 'C:\\Users\\Public';

  const exactRoots = new Set();
  const addExact = (p) => {
    if (!p || typeof p !== 'string') return;
    exactRoots.add(path.resolve(p).toLowerCase().replace(/[\\/]+$/, ''));
  };

  [
    winDir,
    path.join(winDir, 'System32'),
    path.join(winDir, 'SysWOW64'),
    progFiles,
    progFilesX86,
    progW6432,
    path.join(progFiles, 'Common Files'),
    path.join(progFilesX86, 'Common Files'),
    path.join(progFiles, 'WindowsApps'),
    progData,
    path.join(progData, 'Microsoft'),
    path.join(progData, 'Microsoft', 'Windows'),
    path.join(progData, 'Microsoft', 'Windows', 'Start Menu'),
    path.join(progData, 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    'C:\\Users',
    path.dirname(userProfile),
    userProfile,
    home,
    publicDir,
    path.join(publicDir, 'Desktop'),
    path.join(userProfile, 'AppData'),
    appData,
    path.join(appData, 'Microsoft'),
    path.join(appData, 'Microsoft', 'Windows'),
    path.join(appData, 'Microsoft', 'Windows', 'Start Menu'),
    path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    localAppData,
    path.join(localAppData, 'Programs'),
    path.join(localAppData, 'Microsoft'),
    path.join(localAppData, 'Packages'),
    localLow,
    tempDir,
    path.join(userProfile, 'Desktop'),
    path.join(userProfile, 'Documents'),
    path.join(userProfile, 'Downloads'),
    path.join(userProfile, 'Pictures'),
    path.join(userProfile, 'Music'),
    path.join(userProfile, 'Videos'),
    path.join(userProfile, 'Saved Games'),
    path.join(userProfile, 'OneDrive'),
  ].forEach(addExact);

  const blockedTrees = [
    winDir,
    path.join(winDir, 'System32'),
    path.join(winDir, 'SysWOW64'),
    path.dirname(process.execPath),
    process.cwd(),
    path.resolve(__dirname, '..'),
  ]
    .filter(Boolean)
    .map((p) => path.resolve(p).toLowerCase().replace(/[\\/]+$/, ''));

  return {
    winDir,
    progFiles,
    progFilesX86,
    progData,
    userProfile,
    appData,
    localAppData,
    localPrograms: path.join(localAppData, 'Programs'),
    localLow,
    tempDir,
    publicDir,
    exactRoots,
    blockedTrees,
  };
}

function isSafeAppLeftoverPath(targetPath, roots) {
  if (!targetPath || typeof targetPath !== 'string' || targetPath.includes('\0')) {
    return false;
  }
  const trimmed = targetPath.trim();
  if (trimmed.length < 10 || !path.isAbsolute(trimmed)) return false;
  let resolved;
  try {
    resolved = path.resolve(trimmed).replace(/[\\/]+$/, '');
  } catch {
    return false;
  }
  if (resolved.length < 10) return false;
  if (/^[a-z]:\\?$/i.test(resolved) || resolved === '/') return false;
  const lower = resolved.toLowerCase();

  // Never allow deleting inside protected system or Pivot own directories
  const cfg = roots || getWindowsProtectedRoots();
  for (const tree of cfg.blockedTrees) {
    if (!tree || tree.length < 4) continue;
    if (lower === tree || lower.startsWith(tree + path.sep)) {
      return false;
    }
  }
  if (lower.includes('pivot-user-backup') || lower.includes(`${path.sep}ota-dist`)) {
    return false;
  }
  if (
    lower.includes(`${path.sep}system32${path.sep}`) ||
    lower.includes(`${path.sep}syswow64${path.sep}`) ||
    lower.includes(`${path.sep}$recycle.bin`) ||
    lower.includes(`${path.sep}system volume information`)
  ) {
    return false;
  }
  if (cfg.exactRoots.has(lower)) {
    return false;
  }

  // Reject deleting an ancestor of any exact protected root (e.g. C:\Users\Bob\AppData)
  for (const root of cfg.exactRoots) {
    if (root.startsWith(lower + path.sep)) {
      return false;
    }
  }

  const baseLower = path.basename(resolved).toLowerCase();
  if (PROTECTED_DIR_BASENAMES.has(baseLower)) {
    return false;
  }

  return true;
}

function normalizeAppTokenString(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b(v?\d+(\.\d+)+|\d+\s*bit|x64|x86|arm64)\b/gi, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function buildAppSearchTokens(appName) {
  const cleanedPhrase = normalizeAppTokenString(appName);
  const rawTokens = cleanedPhrase
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3 && !GENERIC_APP_TOKENS.has(t) && !/^\d+$/.test(t));
  const uniqueTokens = Array.from(new Set(rawTokens));
  const compactPhrase = uniqueTokens.join('');
  const rawCompact = cleanedPhrase.replace(/\s+/g, '');
  const fullNormalized = String(appName || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
  return {
    cleanedPhrase,
    tokens: uniqueTokens,
    compactPhrase: compactPhrase.length >= 3 ? compactPhrase : '',
    rawCompact: rawCompact.length >= 3 ? rawCompact : '',
    fullNormalized: fullNormalized.length >= 3 ? fullNormalized : '',
  };
}

function entryMatchesAppTokens(entryName, info, options = {}) {
  const { exactOnly = false, isShortcut = false } = options;
  if (!entryName) return false;
  let base = String(entryName);
  if (isShortcut) {
    base = base.replace(/\.(lnk|url)$/i, '');
  }
  const lower = base.toLowerCase().trim();
  const strippedDot = lower.replace(/^\.+/, '');
  const entryCompact = strippedDot.replace(/[^a-z0-9]+/g, '');
  const entryWords = strippedDot
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 2);

  if (!entryCompact || entryCompact.length < 3) return false;
  if (PROTECTED_DIR_BASENAMES.has(strippedDot)) return false;

  // Exact compact match with cleaned/full name
  if (
    (info.fullNormalized && entryCompact === info.fullNormalized) ||
    (info.rawCompact && entryCompact === info.rawCompact) ||
    (info.compactPhrase && entryCompact === info.compactPhrase)
  ) {
    return true;
  }

  if (exactOnly) {
    if (info.tokens.length === 1 && info.tokens[0].length >= 4 && entryCompact === info.tokens[0]) {
      return true;
    }
    return false;
  }

  // Strong phrase prefix/contains match for distinctive multi-char names
  if (info.compactPhrase && info.compactPhrase.length >= 5) {
    if (
      entryCompact.startsWith(info.compactPhrase) ||
      entryCompact.includes(info.compactPhrase)
    ) {
      return true;
    }
  }

  // All significant tokens present in entry name
  if (info.tokens.length >= 2 && info.tokens.every((t) => entryWords.includes(t) || entryCompact.includes(t))) {
    return true;
  }

  // Single strong token (len >= 5) matching a word boundary
  if (info.tokens.length === 1 && info.tokens[0].length >= 5) {
    const tok = info.tokens[0];
    if (entryWords.includes(tok) || entryCompact.startsWith(tok)) {
      return true;
    }
  }

  // First distinctive token for shortcuts/temp files (len >= 6)
  if ((isShortcut || options.allowSingleTokenPrefix) && info.tokens.length >= 1) {
    const primary = info.tokens[0];
    if (primary.length >= 6 && (entryWords.includes(primary) || entryCompact.startsWith(primary))) {
      return true;
    }
  }

  return false;
}

function publisherMatchesName(dirName, publisher) {
  if (!dirName || !publisher) return false;
  const pubInfo = buildAppSearchTokens(publisher);
  if (pubInfo.tokens.length === 0 && !pubInfo.compactPhrase) return false;
  return entryMatchesAppTokens(dirName, pubInfo, { exactOnly: false });
}

async function computeLeftoverEntrySizeSafe(resolvedPath, deadlineMs) {
  let lstat;
  try {
    lstat = await fs.promises.lstat(resolvedPath);
  } catch {
    return null;
  }
  if (lstat.isSymbolicLink()) {
    return { size: 0, isDirectory: false };
  }
  if (lstat.isFile()) {
    return { size: Number(lstat.size) || 0, isDirectory: false };
  }
  if (lstat.isDirectory()) {
    const perItemDeadline = Math.min(deadlineMs, Date.now() + 900);
    const measured = await measureDirRecursiveSafe(resolvedPath, perItemDeadline, 8000);
    return { size: Number(measured.totalBytes) || 0, isDirectory: true };
  }
  return null;
}

async function findWindowsAppLeftovers(payload) {
  const appName = String(payload?.name || payload?.appName || '').trim();
  const publisher = String(payload?.publisher || '').trim();
  const rawInstallLoc = String(payload?.installLocation || '').trim().replace(/^"+|"+$/g, '');
  const rawLaunchPath = String(payload?.launchPath || '').trim().replace(/^"+|"+$/g, '');

  if (process.platform !== 'win32') {
    return {
      appName,
      publisher,
      installLocation: rawInstallLoc,
      items: [],
      totalBytes: 0,
    };
  }
  if (!appName && !rawInstallLoc) {
    throw new Error('Nom d’application requis pour l’analyse.');
  }

  const roots = getWindowsProtectedRoots();
  const appInfo = buildAppSearchTokens(appName);
  const deadlineMs = Date.now() + 4000;
  const candidates = new Map();

  const addCandidate = (candPath, kind, kindLabel, defaultSelected = true) => {
    if (!candPath || typeof candPath !== 'string') return;
    if (!isSafeAppLeftoverPath(candPath, roots)) return;
    const resolved = path.resolve(candPath).replace(/[\\/]+$/, '');
    const key = resolved.toLowerCase();
    if (!candidates.has(key)) {
      candidates.set(key, {
        path: resolved,
        kind,
        kindLabel,
        defaultSelected,
      });
    }
  };

  // 1. Official installLocation (only inside known app roots or matching app tokens)
  const knownAppRootLowers = [
    roots.progFiles,
    roots.progFilesX86,
    roots.localPrograms,
    roots.localAppData,
    roots.appData,
    roots.progData,
  ]
    .filter(Boolean)
    .map((r) => path.resolve(r).toLowerCase());

  if (
    rawInstallLoc &&
    !rawInstallLoc.startsWith('shell:') &&
    isSafeAppLeftoverPath(rawInstallLoc, roots)
  ) {
    const instLower = path.resolve(rawInstallLoc).toLowerCase();
    const instBase = path.basename(rawInstallLoc);
    const insideKnownRoot = knownAppRootLowers.some((r) =>
      instLower.startsWith(r + path.sep)
    );
    if (
      insideKnownRoot ||
      (appInfo.tokens.length > 0 &&
        entryMatchesAppTokens(instBase, appInfo, { exactOnly: false }))
    ) {
      addCandidate(rawInstallLoc, 'install', 'Dossier d’installation', true);
    }
  }

  // 2. Parent directory of launchPath (.exe) if distinct & safe
  if (
    rawLaunchPath &&
    !rawLaunchPath.startsWith('shell:') &&
    /\.exe$/i.test(rawLaunchPath)
  ) {
    const parentDir = path.dirname(rawLaunchPath);
    if (isSafeAppLeftoverPath(parentDir, roots)) {
      const parentBase = path.basename(parentDir);
      const parentLower = path.resolve(parentDir).toLowerCase();
      const insideKnownAppRoot = knownAppRootLowers.some((r) =>
        parentLower.startsWith(r + path.sep)
      );
      if (insideKnownAppRoot || entryMatchesAppTokens(parentBase, appInfo, { exactOnly: false })) {
        addCandidate(parentDir, 'install', 'Dossier d’installation', true);
      }
    }
  }

  // 3. Scan standard roots (direct match & publisher-nested app match)
  const scanRoots = [
    { dir: roots.appData, kind: 'appdata', label: 'AppData (Roaming)', allowPubNest: true },
    { dir: roots.localAppData, kind: 'localappdata', label: 'AppData (Local)', allowPubNest: true },
    { dir: roots.localPrograms, kind: 'localappdata', label: 'Programmes utilisateur', allowPubNest: true },
    { dir: roots.progData, kind: 'programdata', label: 'ProgramData', allowPubNest: true },
    { dir: roots.progFiles, kind: 'programfiles', label: 'Program Files', allowPubNest: true },
    { dir: roots.progFilesX86, kind: 'programfiles', label: 'Program Files (x86)', allowPubNest: true },
  ];

  const seenRootDirs = new Set();
  for (const spec of scanRoots) {
    if (Date.now() >= deadlineMs) break;
    if (!spec.dir) continue;
    const normRoot = path.resolve(spec.dir).toLowerCase();
    if (seenRootDirs.has(normRoot)) continue;
    seenRootDirs.add(normRoot);
    let entries;
    try {
      entries = await fs.promises.readdir(spec.dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (Date.now() >= deadlineMs) break;
      if (!ent.isDirectory()) continue;
      const fullPath = path.join(spec.dir, ent.name);
      if (entryMatchesAppTokens(ent.name, appInfo, { exactOnly: false })) {
        if (isSafeAppLeftoverPath(fullPath, roots)) {
          addCandidate(fullPath, spec.kind, spec.label, true);
        }
        continue;
      }
      // Never delete publisher folders as a whole — only inspect matching app subfolders inside them
      if (spec.allowPubNest && publisher && publisherMatchesName(ent.name, publisher)) {
        let subEntries;
        try {
          subEntries = await fs.promises.readdir(fullPath, { withFileTypes: true });
        } catch {
          continue;
        }
        for (const sub of subEntries) {
          if (Date.now() >= deadlineMs) break;
          if (!sub.isDirectory()) continue;
          if (entryMatchesAppTokens(sub.name, appInfo, { exactOnly: false })) {
            const subPath = path.join(fullPath, sub.name);
            if (isSafeAppLeftoverPath(subPath, roots)) {
              addCandidate(subPath, spec.kind, spec.label, true);
            }
          }
        }
      }
    }
  }

  // 4. Scan %TEMP% for matching leftover files/folders
  if (Date.now() < deadlineMs && roots.tempDir) {
    try {
      const tempEntries = await fs.promises.readdir(roots.tempDir, { withFileTypes: true });
      for (const ent of tempEntries) {
        if (Date.now() >= deadlineMs) break;
        if (
          entryMatchesAppTokens(ent.name, appInfo, {
            exactOnly: false,
            allowSingleTokenPrefix: true,
          })
        ) {
          const full = path.join(roots.tempDir, ent.name);
          addCandidate(full, 'temp', 'Fichiers temporaires', true);
        }
      }
    } catch {
      // Ignore unreadable temp folder
    }
  }

  // 5. Scan %USERPROFILE% for exact app/.app folders
  if (Date.now() < deadlineMs && roots.userProfile) {
    try {
      const homeEntries = await fs.promises.readdir(roots.userProfile, { withFileTypes: true });
      for (const ent of homeEntries) {
        if (Date.now() >= deadlineMs) break;
        if (!ent.isDirectory()) continue;
        if (entryMatchesAppTokens(ent.name, appInfo, { exactOnly: true })) {
          const full = path.join(roots.userProfile, ent.name);
          addCandidate(full, 'userprofile', 'Dossier utilisateur', false);
        }
      }
    } catch {
      // Ignore unreadable user profile
    }
  }

  // 6. Scan Start Menu & Desktop shortcuts (.lnk / .url)
  const shortcutDirs = [
    path.join(roots.appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    path.join(roots.progData, 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    path.join(roots.userProfile, 'Desktop'),
    path.join(roots.publicDir, 'Desktop'),
  ];
  for (const scDir of shortcutDirs) {
    if (Date.now() >= deadlineMs) break;
    let entries;
    try {
      entries = await fs.promises.readdir(scDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (Date.now() >= deadlineMs) break;
      const full = path.join(scDir, ent.name);
      if (ent.isFile() && /\.(lnk|url)$/i.test(ent.name)) {
        if (entryMatchesAppTokens(ent.name, appInfo, { isShortcut: true })) {
          addCandidate(full, 'shortcut', 'Raccourci', true);
        }
      } else if (ent.isDirectory() && scDir.toLowerCase().includes('start menu')) {
        if (entryMatchesAppTokens(ent.name, appInfo, { exactOnly: false })) {
          addCandidate(full, 'shortcut', 'Raccourci (Menu Démarrer)', true);
        }
      }
    }
  }

  // Remove redundant child paths when an ancestor folder is already queued
  const sortedKeys = Array.from(candidates.keys()).sort((a, b) => a.length - b.length);
  const deduped = [];
  const acceptedKeys = [];
  for (const key of sortedKeys) {
    const hasAncestor = acceptedKeys.some((parentKey) => key.startsWith(parentKey + path.sep));
    if (hasAncestor) continue;
    acceptedKeys.push(key);
    deduped.push(candidates.get(key));
  }

  // Verify existence, measure sizes within deadline, and register in server allowlist
  const items = [];
  let totalBytes = 0;
  for (let i = 0; i < deduped.length; i += 1) {
    const cand = deduped[i];
    const info = await computeLeftoverEntrySizeSafe(cand.path, deadlineMs);
    if (!info) continue;
    recordAllowedLeftoverPath(cand.path);
    totalBytes += info.size;
    items.push({
      id: `leftover-${i}-${Buffer.from(cand.path).toString('base64url').slice(0, 16)}`,
      path: cand.path,
      kind: cand.kind,
      kindLabel: cand.kindLabel,
      size: info.size,
      isDirectory: info.isDirectory,
      defaultSelected: cand.defaultSelected,
    });
  }

  const kindOrder = {
    install: 0,
    appdata: 1,
    localappdata: 2,
    programdata: 3,
    programfiles: 4,
    userprofile: 5,
    temp: 6,
    shortcut: 7,
  };
  items.sort((a, b) => {
    const ka = kindOrder[a.kind] ?? 99;
    const kb = kindOrder[b.kind] ?? 99;
    if (ka !== kb) return ka - kb;
    return b.size - a.size;
  });

  return {
    appName,
    publisher,
    installLocation: rawInstallLoc,
    items,
    totalBytes,
  };
}

async function deleteLeftoversBatchWithElevation(targets) {
  if (process.platform !== 'win32' || !Array.isArray(targets) || targets.length === 0) {
    return { deleted: [], failed: [] };
  }
  const resultFile = path.join(os.tmpdir(), `pivot-elev-clean-${process.pid}-${Date.now()}.json`);
  const escapedResultFile = escapePsSingleQuoted(resultFile);
  const pathLiterals = targets
    .map((t) => `'${escapePsSingleQuoted(t.resolved)}'`)
    .join(',');

  const innerCmd = [
    `$ErrorActionPreference = 'Stop'`,
    `$targets = @(${pathLiterals})`,
    `$deleted = New-Object System.Collections.Generic.List[string]`,
    `$failed = New-Object System.Collections.Generic.List[object]`,
    `foreach ($p in $targets) {`,
    `  try {`,
    `    if (Test-Path -LiteralPath $p) {`,
    `      Remove-Item -LiteralPath $p -Recurse -Force -ErrorAction Stop`,
    `    }`,
    `    $deleted.Add($p)`,
    `  } catch {`,
    `    $failed.Add([PSCustomObject]@{ path = $p; error = $_.Exception.Message })`,
    `  }`,
    `}`,
    `@{ deleted = $deleted; failed = $failed } | ConvertTo-Json -Compress -Depth 4 | Set-Content -LiteralPath '${escapedResultFile}' -Encoding UTF8`,
  ].join('\n');

  const innerEncoded = Buffer.from(innerCmd, 'utf16le').toString('base64');
  try {
    await execPowerShellEncoded(
      `$p = Start-Process -FilePath 'powershell.exe' -Verb RunAs -PassThru -Wait -WindowStyle Hidden -ArgumentList @('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-EncodedCommand','${innerEncoded}'); if (-not $p) { throw 'Autorisation administrateur refusée.' }`,
      60000
    );
    cachedWinAdminAt = 0;
    const rawJson = await fs.promises.readFile(resultFile, 'utf8').catch(() => '');
    if (!rawJson) {
      return {
        deleted: [],
        failed: targets.map((t) => ({
          path: t.resolved,
          error: 'Autorisation administrateur refusée ou suppression impossible.',
        })),
      };
    }
    const parsed = JSON.parse(rawJson.replace(/^\uFEFF/, ''));
    const deleted = Array.isArray(parsed.deleted)
      ? parsed.deleted.map(String)
      : parsed.deleted
      ? [String(parsed.deleted)]
      : [];
    const failed = Array.isArray(parsed.failed)
      ? parsed.failed
      : parsed.failed
      ? [parsed.failed]
      : [];
    return { deleted, failed };
  } finally {
    await fs.promises.unlink(resultFile).catch(() => {});
  }
}

async function deleteWindowsAppLeftovers(payload) {
  if (process.platform !== 'win32') {
    throw new Error('Nettoyage approfondi Windows uniquement disponible sous Windows.');
  }
  const rawPaths = Array.isArray(payload?.paths) ? payload.paths : [];
  const useAdmin = payload?.useAdmin !== false;
  if (rawPaths.length === 0) {
    return { deletedCount: 0, failedCount: 0, freedBytes: 0, errors: [], elevated: false };
  }

  const roots = getWindowsProtectedRoots();
  const now = Date.now();
  const deadlineMs = now + 8000;
  let deletedCount = 0;
  let failedCount = 0;
  let freedBytes = 0;
  let elevated = false;
  const errors = [];
  const adminRetryTargets = [];

  for (const raw of rawPaths.slice(0, 150)) {
    if (typeof raw !== 'string' || !raw.trim() || raw.includes('\0')) {
      failedCount += 1;
      errors.push('Chemin invalide ignoré.');
      continue;
    }
    const resolved = path.resolve(raw.trim()).replace(/[\\/]+$/, '');
    const key = resolved.toLowerCase();

    // Enforce both server-side scan allowlist and strict path safety guard
    const exp = scannedLeftoverPaths.get(key);
    if (!exp || exp < now) {
      failedCount += 1;
      errors.push(`Refusé (non analysé) : ${resolved}`);
      continue;
    }
    if (!isSafeAppLeftoverPath(resolved, roots)) {
      failedCount += 1;
      errors.push(`Refusé (dossier protégé) : ${resolved}`);
      continue;
    }

    let sizeBefore = 0;
    try {
      const info = await computeLeftoverEntrySizeSafe(resolved, deadlineMs);
      if (!info) {
        scannedLeftoverPaths.delete(key);
        continue;
      }
      sizeBefore = info.size;
    } catch {
      // Proceed to attempt removal
    }

    try {
      await fs.promises.rm(resolved, { recursive: true, force: true });
      scannedLeftoverPaths.delete(key);
      deletedCount += 1;
      freedBytes += sizeBefore;
    } catch (err) {
      const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
      if (useAdmin && (code === 'EPERM' || code === 'EACCES')) {
        adminRetryTargets.push({ resolved, key, sizeBefore });
      } else {
        failedCount += 1;
        const msg =
          code === 'EBUSY' || code === 'EPERM' || code === 'EACCES'
            ? `Fichier verrouillé ou accès refusé : ${resolved}`
            : `Échec de suppression : ${resolved}`;
        errors.push(msg);
      }
    }
  }

  // Retry permission-denied paths in a single elevated PowerShell UAC call
  if (adminRetryTargets.length > 0) {
    try {
      const adminStatus = await getWindowsAdminStatus();
      const elevRes = await deleteLeftoversBatchWithElevation(adminRetryTargets);
      elevated = elevRes.deleted.length > 0 || adminStatus.isElevated;
      const deletedSet = new Set(elevRes.deleted.map((p) => path.resolve(p).toLowerCase()));
      for (const item of adminRetryTargets) {
        if (deletedSet.has(item.key)) {
          scannedLeftoverPaths.delete(item.key);
          deletedCount += 1;
          freedBytes += item.sizeBefore;
        } else {
          failedCount += 1;
          const failObj = elevRes.failed.find(
            (f) => f && f.path && path.resolve(String(f.path)).toLowerCase() === item.key
          );
          const detail = failObj && failObj.error ? ` (${String(failObj.error)})` : '';
          errors.push(`Accès refusé / verrouillé même en administrateur : ${item.resolved}${detail}`);
        }
      }
    } catch (elevErr) {
      const reason =
        elevErr instanceof Error ? elevErr.message : 'Autorisation administrateur refusée.';
      for (const item of adminRetryTargets) {
        failedCount += 1;
        errors.push(`${reason} : ${item.resolved}`);
      }
    }
  }

  return { deletedCount, failedCount, freedBytes, errors, elevated };
}

async function openExternalTargetWithOs(target, isUri) {
  if (!target || typeof target !== 'string' || target.includes('\0')) {
    throw new Error('Cible invalide.');
  }
  if (isUri && !/^magnet:\?/i.test(target)) {
    throw new Error('Protocole externe non autorisé.');
  }
  let cmd = '';
  let args = [];
  if (process.platform === 'win32') {
    cmd = 'rundll32.exe';
    args = ['url.dll,FileProtocolHandler', target];
  } else if (process.platform === 'darwin') {
    cmd = 'open';
    args = [target];
  } else {
    cmd = 'xdg-open';
    args = [target];
  }
  await new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
    let settled = false;
    child.once('error', (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
    child.once('spawn', () => {
      if (!settled) {
        settled = true;
        child.unref();
        resolve();
      }
    });
  });
}

module.exports = {
  LAN_SHARE_PORT,
  MIME_TYPES,
  startWindowsWifiShareServer,
  handleDesktopBridgeRoute,
  getDesktopStorageDrives,
  cleanupDragStagingDir,
  sendJson,
};
