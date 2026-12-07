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
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/opus',
  '.zip': 'application/zip',
  '.rar': 'application/vnd.rar',
  '.7z': 'application/x-7z-compressed',
  '.tar': 'application/x-tar',
  '.gz': 'application/gzip',
  '.apk': 'application/vnd.android.package-archive',
};

const winSharedFileIndex = new Map();

let drivesInFlightPromise = null;
let cachedDrivesResult = null;
let cachedDrivesTimestamp = 0;
const DRIVES_CACHE_TTL_MS = 4000;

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
      const virtual =
        isVirtualAdapterName(ifaceName) ||
        isMobileHotspotSubnet(addr.address) ||
        isCgnatOrTunnelIpv4(addr.address);
      const isWifiOrEth =
        !virtual &&
        (lower.includes('wi-fi') ||
          lower.includes('wifi') ||
          lower.includes('wlan') ||
          lower.includes('wireless') ||
          lower.includes('sans fil') ||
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
    { key: 'desktop', dir: 'Desktop', label: 'Bureau' },
    { key: 'documents', dir: 'Documents', label: 'Documents' },
    { key: 'downloads', dir: 'Downloads', label: 'Téléchargements' },
    { key: 'pictures', dir: 'Pictures', label: 'Images' },
    { key: 'videos', dir: 'Videos', label: 'Vidéos' },
    { key: 'music', dir: 'Music', label: 'Musique' },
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

async function scanDesktopLibrary(maxFiles = 3500) {
  const userFolders = getDesktopUserFolders();
  const files = [];
  const seenPaths = new Set();

  const walk = async (dirPath, rootKey, depth) => {
    if (depth > 5 || files.length >= maxFiles) return;
    let entries;
    try {
      entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
    } catch {
      return;
    }

    for (const ent of entries) {
      if (files.length >= maxFiles) break;
      const name = ent.name;
      const lower = name.toLowerCase();
      if (
        name.startsWith('.') ||
        lower === 'desktop.ini' ||
        lower === 'thumbs.db'
      ) {
        continue;
      }
      const fullPath = path.join(dirPath, name);
      if (ent.isDirectory()) {
        if (DESKTOP_LIBRARY_SKIP_DIRS.has(lower)) continue;
        await walk(fullPath, rootKey, depth + 1);
      } else if (ent.isFile()) {
        const dedupKey = fullPath.toLowerCase();
        if (seenPaths.has(dedupKey)) continue;
        seenPaths.add(dedupKey);
        try {
          const stat = await fs.promises.stat(fullPath);
          const ext = path.extname(name).toLowerCase();
          files.push({
            id: `win-${Buffer.from(fullPath, 'utf8').toString('base64url')}`,
            name,
            path: fullPath,
            parentFolder: path.basename(dirPath),
            rootKey,
            kind: classifyExtKind(name),
            size: stat.size,
            mimeType: MIME_TYPES[ext] || 'application/octet-stream',
            modifiedAt: Math.round(stat.mtimeMs || Date.now()),
          });
        } catch {
          // Skip unreadable file
        }
      }
    }
  };

  for (const uf of userFolders) {
    if (files.length >= maxFiles) break;
    await walk(uf.path, uf.key, 0);
  }

  files.sort((a, b) => b.modifiedAt - a.modifiedAt);
  return {
    userFolders,
    files,
    total: files.length,
  };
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

async function probeSingleEndpoint(
  host,
  port,
  timeoutMs = 800,
  protocolHint,
  knownTcpLatencyMs = null,
  knownNameHint = null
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
    };
  }

  let tcpLatency = knownTcpLatencyMs;
  if (tcpLatency === null) {
    tcpLatency = await probeTcpSocket(host, port, timeoutMs);
    if (tcpLatency === null) return null;
  }

  const httpInfo = await probeHttpHeaders(host, port, Math.max(950, timeoutMs));
  const isDedicatedSharePort = port === 8765 || port === 5005 || port === 5006;
  if (!httpInfo) {
    if (!isDedicatedSharePort && !protocolHint) return null;
    const fallbackProtocol = port === 5005 || port === 5006 ? 'WebDAV' : 'Wi-Fi (LAN)';
    let fallbackName =
      port === 8765
        ? `Appareil Pivot · ${host}`
        : port === 5005 || port === 5006
        ? `WebDAV · ${host}`
        : `Partage Wi-Fi · ${host}`;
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
      shareAvailable: true,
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
  return {
    id: `${host}:${port}`,
    host,
    port,
    name,
    protocol,
    latencyMs: httpInfo.latencyMs,
    corsReadable: true,
    shareAvailable: true,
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
  if (anonymous || !username || !password) return;
  try {
    await runExecFile(getNetExe(), [
      'use',
      `\\\\${host}\\IPC$`,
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
        const { stdout } = await runExecFile(getNetExe(), ['view', `\\\\${host}`], 7000);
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
      }, 650);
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
    total: Math.max(254, Math.max(1, activeSubnets.slice(0, 2).length) * 254),
    localIp: displayLocalIp,
    subnet: displaySubnet,
  });

  const seenKeys = new Set();
  const openServiceIps = new Set();
  const nameHintsByIp = new Map();
  const serviceSourceByIp = new Map();
  const discoveredPassiveIps = new Set();
  const immediateProbedIps = new Set();
  const immediateProbePromises = [];

  const rememberHint = (ip, name, source) => {
    if (!ip || ownIps.has(ip) || !isPrivateIpv4(ip)) return;
    discoveredPassiveIps.add(ip);
    if (name && !nameHintsByIp.has(ip)) {
      nameHintsByIp.set(ip, name);
    }
    if (source && !serviceSourceByIp.has(ip)) {
      serviceSourceByIp.set(ip, source);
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

  const probeImmediateIp = (ip, extraPorts = [], source = 'lan') => {
    if (!ip || closed || ownIps.has(ip) || !isPrivateIpv4(ip)) return;
    discoveredPassiveIps.add(ip);
    if (source && !serviceSourceByIp.has(ip)) serviceSourceByIp.set(ip, source);
    if (immediateProbedIps.has(ip)) return;
    immediateProbedIps.add(ip);
    const allowedFileSharePorts = new Set([
      8765, 445, 139, 5005, 5006, 21, 2121, 3721, 2221, 9999, 5000, 5001, 8080,
    ]);
    const ports = Array.from(
      new Set([
        ...extraPorts.filter((p) => Number.isInteger(p) && allowedFileSharePorts.has(p)),
        8765,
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
          rememberHint(ip, null, 'tcp-rst');
        } else if (tcpRes.status === 'open' && !closed) {
          const hit = await probeSingleEndpoint(
            ip,
            p,
            950,
            undefined,
            tcpRes.latencyMs,
            nameHintsByIp.get(ip) || null
          );
          if (hit) emitHost(hit);
        }
      }
    })();
    immediateProbePromises.push(task);
  };

  // Start non-blocking net view in background
  const netViewPromise = discoverNetViewComputers(ownIps)
    .then((nvHosts) => {
      for (const nv of nvHosts) {
        rememberHint(nv.ip, nv.name, 'smb-netbios');
        probeImmediateIp(nv.ip, [445], 'smb-netbios');
      }
      return nvHosts;
    })
    .catch(() => []);

  // Multi-interface UDP SSDP + WS-Discovery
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
          if (s.ip && cleanName) rememberHint(s.ip, cleanName, 'mdns');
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

  // Paced UDP ARP warmup + read ARP + Get-NetNeighbor
  await warmupArpTableForSubnets(activeSubnets, ownIps);
  const arpData = await getArpDiscoveryData(ownIps);

  for (const arpIfaceIp of arpData.interfaceIps) {
    const sub = arpIfaceIp.split('.').slice(0, 3).join('.');
    if (!activeSubnets.includes(sub) && !isMobileHotspotSubnet(arpIfaceIp)) {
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
  const targetSubnets = activeSubnets.slice(0, 2);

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
    priorityIps.slice(0, 32).map(async (ip) => {
      if (closed || nameHintsByIp.has(ip)) return;
      const resolved = await resolveHostDisplayName(ip);
      if (resolved) nameHintsByIp.set(ip, resolved);
    })
  );

  const coreSharePorts = [8765, 445, 139, 5005, 5006, 2121, 3721, 21];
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
            nameHintsByIp.get(target.host) || null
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
    netViewPromise,
    new Promise((r) => setTimeout(r, 700)),
  ]);
  await Promise.allSettled(immediateProbePromises);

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
      '$partMap = @{}',
      'try {',
      '  $physById = @{}',
      '  foreach ($p in @(Get-PhysicalDisk)) {',
      '    if ($p.DeviceId -ne $null) { $physById[[string]$p.DeviceId] = $p }',
      '  }',
      '  $diskByNum = @{}',
      '  foreach ($dk in @(Get-Disk)) {',
      '    if ($dk.Number -ne $null) { $diskByNum[[string]$dk.Number] = $dk }',
      '  }',
      '  foreach ($part in @(Get-Partition)) {',
      '    $dlChar = [string]$part.DriveLetter',
      '    if ($dlChar -and $dlChar.Trim().Length -eq 1 -and [char]::IsLetter($dlChar[0])) {',
      "      $dl = ($dlChar.ToUpper() + ':')",
      '      $dk = $diskByNum[[string]$part.DiskNumber]',
      '      $pd = $physById[[string]$part.DiskNumber]',
      "      $bus = if ($dk) { [string]$dk.BusType } else { '' }",
      '      $pBus = if ($pd) { [string]$pd.BusType } else { $bus }',
      "      $mt = if ($pd) { [string]$pd.MediaType } else { '' }",
      "      $kind = 'Disque'",
      "      if ($pBus -match 'NVMe' -or $bus -match 'NVMe') { $kind = 'NVMe' }",
      "      elseif ($mt -eq 'SSD') { $kind = 'SSD' }",
      "      elseif ($mt -eq 'HDD') { $kind = 'HDD' }",
      "      elseif ($pBus -eq 'USB' -or $bus -eq 'USB') { $kind = 'USB' }",
      '      $partMap[$dl] = $kind',
      '    }',
      '  }',
      '} catch {}',
      '$logical = @()',
      'try { $logical = @(Get-CimInstance Win32_LogicalDisk) } catch {}',
      'if ($logical.Count -eq 0) {',
      '  try { $logical = @(Get-WmiObject Win32_LogicalDisk) } catch {}',
      '}',
      '$out = @()',
      'foreach ($d in $logical) {',
      '  $total = 0.0',
      '  try { $total = [double]$d.Size } catch {}',
      '  if ($total -le 0) { continue }',
      '  $id = [string]$d.DeviceID',
      '  $dt = [int]$d.DriveType',
      '  $mk = $partMap[$id]',
      '  if (-not $mk) {',
      "    if ($dt -eq 2) { $mk = 'USB' }",
      "    elseif ($dt -eq 4) { $mk = 'Réseau' }",
      "    elseif ($dt -eq 5) { $mk = 'Optique' }",
      "    else { $mk = 'Disque' }",
      '  }',
      '  $free = 0.0',
      '  try { $free = [double]$d.FreeSpace } catch {}',
      '  $lbl = [string]$d.VolumeName',
      '  if (-not $lbl) {',
      "    if ($dt -eq 2) { $lbl = 'Disque amovible' }",
      "    elseif ($dt -eq 4) { $lbl = 'Lecteur réseau' }",
      "    elseif ($dt -eq 5) { $lbl = 'Lecteur optique' }",
      "    else { $lbl = 'Disque local' }",
      '  }',
      "  $dType = 'fixed'",
      "  if ($dt -eq 2) { $dType = 'removable' }",
      "  elseif ($dt -eq 4) { $dType = 'network' }",
      "  elseif ($dt -eq 5) { $dType = 'optical' }",
      "  elseif ($dt -eq 6) { $dType = 'ram' }",
      '  $fsName = [string]$d.FileSystem',
      "  if (-not $fsName) { $fsName = 'NTFS' }",
      '  $out += [PSCustomObject]@{',
      '    letter = $id',
      "    rootPath = ($id + '\\')",
      '    label = $lbl',
      '    driveType = $dType',
      '    mediaKind = $mk',
      '    fileSystem = $fsName',
      '    totalBytes = $total',
      '    freeBytes = $free',
      '    usedBytes = [Math]::Max(0, $total - $free)',
      '  }',
      '}',
      'ConvertTo-Json -InputObject @($out) -Compress',
    ].join('\n');

    try {
      const { stdout } = await runPowerShellScript(psScript, 7000);
      const parsed = parseJsonFromStdout(stdout);
      const list = Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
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
    } catch {
      // Fallback to fs.statfs below
    }

    // Pure Node fallback probing C..Z asynchronously
    const fallbackDrives = [];
    for (let code = 67; code <= 90; code += 1) {
      const letter = `${String.fromCharCode(code)}:`;
      const rootPath = `${letter}\\`;
      try {
        if (!fs.existsSync(rootPath)) continue;
        let totalBytes = 0;
        let freeBytes = 0;
        if (typeof fs.promises.statfs === 'function') {
          const st = await fs.promises.statfs(rootPath);
          const bsize = Number(st.bsize) || 4096;
          totalBytes = bsize * Number(st.blocks || 0);
          freeBytes = bsize * Number(st.bavail ?? st.bfree ?? 0);
        } else if (typeof fs.statfsSync === 'function') {
          const st = fs.statfsSync(rootPath);
          const bsize = Number(st.bsize) || 4096;
          totalBytes = bsize * Number(st.blocks || 0);
          freeBytes = bsize * Number(st.bavail ?? st.bfree ?? 0);
        }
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

async function getDesktopStorageDrives(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && cachedDrivesResult && now - cachedDrivesTimestamp < DRIVES_CACHE_TTL_MS) {
    return cachedDrivesResult;
  }
  if (drivesInFlightPromise) {
    return drivesInFlightPromise;
  }
  drivesInFlightPromise = computeDesktopStorageDrivesUncached()
    .then((drives) => {
      cachedDrivesResult = drives;
      cachedDrivesTimestamp = Date.now();
      return drives;
    })
    .finally(() => {
      drivesInFlightPromise = null;
    });
  return drivesInFlightPromise;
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
  const socket = net.createConnection({ host, port: port || 21 });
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

  const openPassive = async () => {
    const pasv = await cmd('PASV');
    const m = pasv.match(/\((\d+),(\d+),(\d+),(\d+),(\d+),(\d+)\)/);
    if (!m) throw new Error(`Réponse PASV FTP invalide : ${pasv}`);
    const dataHost = `${m[1]}.${m[2]}.${m[3]}.${m[4]}`;
    const dataPort = Number.parseInt(m[5], 10) * 256 + Number.parseInt(m[6], 10);
    const dataSock = net.createConnection({ host: dataHost, port: dataPort });
    await new Promise((resolve, reject) => {
      dataSock.once('connect', resolve);
      dataSock.once('error', reject);
    });
    return dataSock;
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
        if (parsed) items.push(parsed);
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
  try {
    let sourceStream = null;
    let knownSize = -1;
    const srcProto = String(source.protocol || '').toLowerCase();

    if (srcProto === 'desktop-fs') {
      const abs = normalizeDesktopPath(source.path);
      knownSize = fs.statSync(abs).size;
      sourceStream = fs.createReadStream(abs);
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

    server.once('error', () => {
      const fallback = server.listen(0, '0.0.0.0', () => {
        const addr = fallback.address();
        activePort = addr && typeof addr === 'object' ? addr.port : port;
        if (onActivePort) onActivePort(activePort);
        resolve(fallback);
      });
      fallback.once('error', () => resolve(null));
    });

    server.listen(port, '0.0.0.0', () => {
      activePort = port;
      if (onActivePort) onActivePort(activePort);
      refreshWindowsSharedIndex();
      resolve(server);
    });
  });
}

function normalizeDesktopComparePath(p) {
  const clean = normalizeDesktopPath(p).replace(/[\\/]+$/, '');
  return process.platform === 'win32' ? clean.toLowerCase() : clean;
}

function isSameOrDescendantDesktopPath(ancestorPath, candidateDir) {
  const a = normalizeDesktopComparePath(ancestorPath);
  const c = normalizeDesktopComparePath(candidateDir);
  if (a === c) return true;
  const sep = process.platform === 'win32' ? '\\' : path.sep;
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

async function copyOrMoveDesktopPaths({ fromPaths, toDirPath, mode }) {
  const list = Array.isArray(fromPaths) ? fromPaths.filter(Boolean) : [];
  if (list.length === 0 || !toDirPath) {
    throw new Error('Chemins source et dossier de destination requis.');
  }
  const destDir = normalizeDesktopPath(toDirPath);
  await fs.promises.mkdir(destDir, { recursive: true });

  let processedCount = 0;
  let skippedCount = 0;
  const errors = [];
  const isMove = mode === 'move';

  for (const rawFrom of list) {
    try {
      const srcPath = normalizeDesktopPath(rawFrom);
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

      const targetPath = await resolveUniqueDesktopTarget(
        destDir,
        path.basename(srcPath),
        isDir
      );

      if (isMove) {
        try {
          await fs.promises.rename(srcPath, targetPath);
        } catch (renameErr) {
          // Cross-volume move (e.g. C:\ -> D:\) or Windows busy directory
          await copyDesktopRecursive(srcPath, targetPath);
          if (isDir) {
            await fs.promises.rm(srcPath, { recursive: true, force: true });
          } else {
            await fs.promises.unlink(srcPath);
          }
        }
      } else {
        await copyDesktopRecursive(srcPath, targetPath);
      }

      processedCount += 1;
    } catch (itemErr) {
      skippedCount += 1;
      errors.push(
        itemErr instanceof Error ? itemErr.message : 'Erreur opération fichier'
      );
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
        message: 'Ouverture de l’installateur Windows...',
      });

      let launched = false;
      if (typeof openPath === 'function') {
        const openErr = await openPath(tmpSetup);
        if (!openErr) {
          launched = true;
        }
      }
      if (!launched) {
        const child = spawn(tmpSetup, [], {
          detached: true,
          stdio: 'ignore',
        });
        child.unref();
      }

      updateState({
        status: 'done',
        stage: 'restarting',
        percent: 100,
        requiresRestart: true,
        message: 'Installateur lancé — fermeture de Pivot pour appliquer la mise à jour...',
      });

      setTimeout(() => {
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
    });
    return true;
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
    sendJson(res, 200, {
      localIp: primary ? primary.ip : preferredIp || null,
      subnet: primary
        ? primary.subnet
        : preferredIp
        ? preferredIp.split('.').slice(0, 3).join('.')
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

  if (pathname === '/__pivot_desktop/scan-library') {
    try {
      const limitParam = Number.parseInt(reqUrl.searchParams.get('limit') || '3500', 10);
      const result = await scanDesktopLibrary(
        Number.isFinite(limitParam) && limitParam > 0 ? limitParam : 3500
      );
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

  if (pathname === '/__pivot_desktop/fs/read') {
    const rawPath = reqUrl.searchParams.get('path') || '';
    const targetPath = rawPath ? normalizeDesktopPath(rawPath) : '';
    if (!targetPath || !fs.existsSync(targetPath)) {
      res.writeHead(404);
      res.end('Not Found');
      return true;
    }
    const ext = path.extname(targetPath).toLowerCase();
    streamFileWithRange(req, res, targetPath, MIME_TYPES[ext] || 'application/octet-stream');
    return true;
  }

  if (pathname === '/__pivot_desktop/fs/write-raw' && (req.method === 'POST' || req.method === 'PUT')) {
    const rawPath = reqUrl.searchParams.get('path') || '';
    if (!rawPath) {
      sendJson(res, 400, { error: 'Chemin fichier requis.' });
      return true;
    }
    const targetPath = normalizeDesktopPath(rawPath);
    await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });
    const written = await pipeStreamToFile(req, targetPath);
    sendJson(res, 200, { saved: true, size: written });
    return true;
  }

  if (pathname === '/__pivot_desktop/remote-transfer' && req.method === 'POST') {
    const payload = await getJsonBody();
    try {
      const result = await handleDesktopRemoteTransfer(payload);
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
    await fs.promises.writeFile(normalizeDesktopPath(targetPath), bytes);
    sendJson(res, 200, { saved: true, size: bytes.length });
    return true;
  }

  if (pathname === '/__pivot_desktop/fs/mkdir' && req.method === 'POST') {
    const payload = await getJsonBody();
    if (!payload.path) {
      sendJson(res, 400, { error: 'Chemin dossier requis.' });
      return true;
    }
    await fs.promises.mkdir(normalizeDesktopPath(payload.path), { recursive: true });
    sendJson(res, 200, { created: true });
    return true;
  }

  if (pathname === '/__pivot_desktop/fs/rename' && req.method === 'POST') {
    const payload = await getJsonBody();
    if (!payload.fromPath || !payload.toPath) {
      sendJson(res, 400, { error: 'Chemins source et destination requis.' });
      return true;
    }
    await fs.promises.rename(
      normalizeDesktopPath(payload.fromPath),
      normalizeDesktopPath(payload.toPath)
    );
    sendJson(res, 200, { renamed: true });
    return true;
  }

  if (pathname === '/__pivot_desktop/fs/copy' && req.method === 'POST') {
    const payload = await getJsonBody();
    try {
      const result = await copyOrMoveDesktopPaths({
        fromPaths: payload.fromPaths,
        toDirPath: payload.toDirPath,
        mode: 'copy',
      });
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
      });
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
    const absPath = normalizeDesktopPath(payload.path);
    let trashed = false;
    if (typeof trashItem === 'function') {
      try {
        await trashItem(absPath);
        trashed = true;
      } catch {
        trashed = false;
      }
    }
    if (!trashed) {
      if (payload.isDirectory) {
        await fs.promises.rm(absPath, { recursive: true, force: true });
      } else {
        await fs.promises.unlink(absPath);
      }
    }
    sendJson(res, 200, { deleted: true });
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

  return false;
}

module.exports = {
  LAN_SHARE_PORT,
  MIME_TYPES,
  startWindowsWifiShareServer,
  handleDesktopBridgeRoute,
  getDesktopStorageDrives,
  sendJson,
};
