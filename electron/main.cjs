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
    lower.includes('wireguard')
  );
}

function getLocalNetworkInterfaces() {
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
        lower.includes('eth');
      const virtual = isVirtualAdapterName(ifaceName);
      let score = 0;
      if (isWifiOrEth) score += 20;
      if (!virtual) score += 15;
      if (addr.address.startsWith('192.168.')) score += 10;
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

function probeTcpSocket(host, port, timeoutMs = 450) {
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

function probeHttpHeaders(host, port, timeoutMs = 650) {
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

function queryNetbiosName(ip, timeoutMs = 350) {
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

    // NBSTAT wildcard query packet
    const pkt = Buffer.from([
      0x13, 0x37, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
      0x20, 0x43, 0x4b, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41,
      0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41,
      0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x41, 0x00, 0x00, 0x21,
      0x00, 0x01,
    ]);

    sock.on('message', (msg) => {
      try {
        if (msg.length < 58) return finish(null);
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
              return finish(decoded);
            }
          }
          offset += 18;
        }
      } catch {
        // Ignore parse error
      }
      finish(null);
    });
    sock.on('error', () => finish(null));
    try {
      sock.send(pkt, 137, ip);
    } catch {
      finish(null);
    }
  });
}

async function resolveHostDisplayName(ip) {
  const nb = await queryNetbiosName(ip, 380);
  if (nb) return nb;
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 350);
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

async function probeSingleEndpoint(host, port, timeoutMs = 650, protocolHint) {
  const isRawTcp =
    protocolHint === 'SMB' ||
    protocolHint === 'FTP' ||
    protocolHint === 'SFTP' ||
    [445, 139, 21, 22, 2121, 3721, 2221].includes(port);

  if (isRawTcp) {
    const latencyMs = await probeTcpSocket(host, port, timeoutMs);
    if (latencyMs === null) return null;
    const protocol =
      protocolHint ||
      (port === 445 || port === 139 ? 'SMB' : port === 22 ? 'SFTP' : 'FTP');
    let displayHost = host;
    if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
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

  const httpInfo = await probeHttpHeaders(host, port, timeoutMs);
  if (!httpInfo) return null;
  const protocol = httpInfo.dav || httpInfo.status === 207 ? 'WebDAV' : 'Wi-Fi (LAN)';
  let name = `Partage Wi-Fi · ${host}`;
  if (httpInfo.pivotDevice) {
    name = httpInfo.pivotDevice;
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

async function handleDiscoverLanStream(req, res) {
  res.writeHead(200, {
    'Content-Type': 'application/x-ndjson; charset=utf-8',
    'Cache-Control': 'no-store',
  });

  let closed = false;
  req.on('close', () => {
    closed = true;
  });

  const emit = (obj) => {
    if (closed || res.writableEnded) return;
    try {
      res.write(`${JSON.stringify(obj)}\n`);
    } catch {
      // Ignore closed stream
    }
  };

  const ifaces = getLocalNetworkInterfaces();
  const primary = ifaces[0] || null;
  const ownIps = new Set(ifaces.map((i) => i.ip));
  const seenKeys = new Set();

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

  // UDP SSDP discovery for NAS / UPnP devices
  const ssdpSock = dgram.createSocket('udp4');
  ssdpSock.on('message', async (_msg, rinfo) => {
    if (closed || ownIps.has(rinfo.address)) return;
    for (const p of [445, 5005, 8080, 80]) {
      const hit = await probeSingleEndpoint(rinfo.address, p, 450);
      if (hit) {
        emitHost(hit);
        break;
      }
    }
  });
  ssdpSock.on('error', () => {});
  try {
    const ssdpQuery = Buffer.from(
      'M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 2\r\nST: ssdp:all\r\n\r\n',
      'utf8'
    );
    ssdpSock.send(ssdpQuery, 1900, '239.255.255.250');
  } catch {
    // Ignore UDP multicast errors
  }

  // Build scan targets across active non-virtual LAN subnets (or primary subnet)
  const activeSubnets = [];
  for (const iface of ifaces) {
    if (iface.virtual && ifaces.some((x) => !x.virtual)) continue;
    if (!activeSubnets.includes(iface.subnet)) {
      activeSubnets.push(iface.subnet);
    }
  }
  if (activeSubnets.length === 0 && primary) {
    activeSubnets.push(primary.subnet);
  }

  const scanPorts = [8765, 445, 5005, 21, 8080, 80, 22];
  const jobs = [];
  for (const port of scanPorts) {
    for (const sub of activeSubnets.slice(0, 2)) {
      for (let octet = 1; octet <= 254; octet += 1) {
        const ip = `${sub}.${octet}`;
        if (ownIps.has(ip)) continue;
        jobs.push({ host: ip, port });
      }
    }
  }

  const totalIps = Math.max(254, activeSubnets.length * 254);
  emit({
    type: 'progress',
    scanned: 0,
    total: totalIps,
    localIp: primary ? primary.ip : null,
    subnet: primary ? primary.subnet : null,
  });

  let cursor = 0;
  let doneJobs = 0;
  const concurrency = 96;

  const worker = async () => {
    while (cursor < jobs.length && !closed) {
      const idx = cursor;
      cursor += 1;
      const target = jobs[idx];
      const tcpMs = await probeTcpSocket(target.host, target.port, 300);
      doneJobs += 1;
      if (tcpMs !== null && !closed) {
        const enriched = await probeSingleEndpoint(target.host, target.port, 550);
        if (enriched) {
          emitHost(enriched);
        }
      }
      if (doneJobs % 48 === 0 || doneJobs === jobs.length) {
        const scannedApprox = Math.min(
          totalIps,
          Math.round((doneJobs / Math.max(1, jobs.length)) * totalIps)
        );
        emit({
          type: 'progress',
          scanned: scannedApprox,
          total: totalIps,
          localIp: primary ? primary.ip : null,
          subnet: primary ? primary.subnet : null,
        });
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, Math.max(1, jobs.length)) }, () => worker())
  );

  try {
    ssdpSock.close();
  } catch {
    // Ignore
  }

  emit({
    type: 'done',
    scanned: totalIps,
    total: totalIps,
    localIp: primary ? primary.ip : null,
    subnet: primary ? primary.subnet : null,
  });
  if (!res.writableEnded) {
    res.end();
  }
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
          const ifaces = getLocalNetworkInterfaces();
          const primary = ifaces[0] || null;
          sendJson(res, 200, {
            localIp: primary ? primary.ip : null,
            subnet: primary ? primary.subnet : null,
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
      sandbox: true,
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
