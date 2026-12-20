export interface TorrentFileItem {
  path: string;
  length: number;
}

export interface TorrentMetadata {
  name: string;
  infoHash: string;
  magnetUri: string;
  totalSize: number;
  files: TorrentFileItem[];
  trackers: string[];
  pieceLength: number;
  pieceCount: number;
  isPrivate: boolean;
  comment: string;
  createdBy: string;
  creationDate: number | null;
}

type BencodeValue =
  | number
  | Uint8Array
  | BencodeValue[]
  | Map<string, BencodeValue>;

interface DecodeResult {
  value: BencodeValue;
  next: number;
}

const MAX_BENCODE_DEPTH = 32;
const utf8Decoder = new TextDecoder('utf-8', { fatal: false });

export function isTorrentFilename(name: string, mimeType = ''): boolean {
  const lower = (name || '').trim().toLowerCase();
  const mime = (mimeType || '').trim().toLowerCase();
  return lower.endsWith('.torrent') || mime === 'application/x-bittorrent';
}

function bytesToUtf8(val: BencodeValue | undefined): string {
  if (!(val instanceof Uint8Array)) return '';
  return utf8Decoder.decode(val).trim();
}

function readAsciiInt(bytes: Uint8Array, start: number, delimiter: number): { num: number; next: number } {
  let end = start;
  while (end < bytes.length && bytes[end] !== delimiter) {
    end += 1;
  }
  if (end >= bytes.length) {
    throw new Error('Fichier torrent invalide (délimiteur manquant).');
  }
  let str = '';
  for (let i = start; i < end; i += 1) {
    str += String.fromCharCode(bytes[i]);
  }
  if (!/^-?\d+$/.test(str)) {
    throw new Error('Fichier torrent invalide (nombre malformé).');
  }
  const num = Number(str);
  if (!Number.isSafeInteger(num)) {
    throw new Error('Fichier torrent invalide (entier hors limites).');
  }
  return { num, next: end + 1 };
}

function parseTorrentMetadataSync(bytes: Uint8Array): {
  meta: Omit<TorrentMetadata, 'infoHash' | 'magnetUri'>;
  infoSlice: Uint8Array;
} | null {
  if (!bytes || bytes.byteLength < 2 || bytes[0] !== 0x64 /* 'd' */) {
    return null;
  }

  let infoStart = -1;
  let infoEnd = -1;

  const decodeAt = (offset: number, depth: number, captureInfoRange: boolean): DecodeResult => {
    if (depth > MAX_BENCODE_DEPTH) {
      throw new Error('Structure torrent trop profonde.');
    }
    if (offset >= bytes.length) {
      throw new Error('Fin inattendue du fichier torrent.');
    }
    const ch = bytes[offset];

    // Integer: i<num>e
    if (ch === 0x69 /* 'i' */) {
      const { num, next } = readAsciiInt(bytes, offset + 1, 0x65 /* 'e' */);
      return { value: num, next };
    }

    // List: l<items>e
    if (ch === 0x6c /* 'l' */) {
      const list: BencodeValue[] = [];
      let cursor = offset + 1;
      while (cursor < bytes.length && bytes[cursor] !== 0x65 /* 'e' */) {
        const item = decodeAt(cursor, depth + 1, false);
        list.push(item.value);
        cursor = item.next;
      }
      if (cursor >= bytes.length) {
        throw new Error('Liste bencode non terminée.');
      }
      return { value: list, next: cursor + 1 };
    }

    // Dictionary: d<key><value>...e
    if (ch === 0x64 /* 'd' */) {
      const dict = new Map<string, BencodeValue>();
      let cursor = offset + 1;
      while (cursor < bytes.length && bytes[cursor] !== 0x65 /* 'e' */) {
        const keyRes = decodeAt(cursor, depth + 1, false);
        if (!(keyRes.value instanceof Uint8Array)) {
          throw new Error('Clé de dictionnaire bencode invalide.');
        }
        const key = utf8Decoder.decode(keyRes.value);
        const valStart = keyRes.next;
        const valRes = decodeAt(valStart, depth + 1, false);
        if (captureInfoRange && key === 'info') {
          infoStart = valStart;
          infoEnd = valRes.next;
        }
        dict.set(key, valRes.value);
        cursor = valRes.next;
      }
      if (cursor >= bytes.length) {
        throw new Error('Dictionnaire bencode non terminé.');
      }
      return { value: dict, next: cursor + 1 };
    }

    // Byte string: <len>:<bytes>
    if (ch >= 0x30 && ch <= 0x39) {
      const { num: strLen, next: dataStart } = readAsciiInt(bytes, offset, 0x3a /* ':' */);
      if (strLen < 0 || dataStart + strLen > bytes.length) {
        throw new Error('Chaîne bencode hors limites.');
      }
      return {
        value: bytes.subarray(dataStart, dataStart + strLen),
        next: dataStart + strLen,
      };
    }

    throw new Error('Jeton bencode inconnu.');
  };

  const rootRes = decodeAt(0, 0, true);
  if (!(rootRes.value instanceof Map) || infoStart < 0 || infoEnd <= infoStart) {
    return null;
  }

  const root = rootRes.value;
  const info = root.get('info');
  if (!(info instanceof Map)) {
    return null;
  }

  const name = bytesToUtf8(info.get('name.utf-8')) || bytesToUtf8(info.get('name')) || 'Torrent';

  // Files
  const files: TorrentFileItem[] = [];
  const rawFiles = info.get('files');
  if (Array.isArray(rawFiles)) {
    for (const item of rawFiles) {
      if (!(item instanceof Map)) continue;
      const len = typeof item.get('length') === 'number' ? (item.get('length') as number) : 0;
      const rawPath = item.get('path.utf-8') ?? item.get('path');
      let relPath = '';
      if (Array.isArray(rawPath)) {
        relPath = rawPath
          .map((seg) => bytesToUtf8(seg))
          .filter(Boolean)
          .join('/');
      } else {
        relPath = bytesToUtf8(rawPath);
      }
      files.push({
        path: relPath || 'fichier',
        length: Math.max(0, len),
      });
    }
  } else {
    const singleLength =
      typeof info.get('length') === 'number' ? Math.max(0, info.get('length') as number) : 0;
    files.push({
      path: name,
      length: singleLength,
    });
  }

  const totalSize = files.reduce((acc, f) => acc + f.length, 0);
  const pieceLength =
    typeof info.get('piece length') === 'number'
      ? Math.max(0, info.get('piece length') as number)
      : 0;
  const piecesVal = info.get('pieces');
  const pieceCount = piecesVal instanceof Uint8Array ? Math.floor(piecesVal.byteLength / 20) : 0;
  const isPrivate = info.get('private') === 1;

  // Trackers
  const trackerSet = new Set<string>();
  const addTracker = (raw: string) => {
    const cleaned = raw.trim();
    if (!cleaned) return;
    if (/^(udp|https?|wss?):\/\//i.test(cleaned)) {
      trackerSet.add(cleaned);
    }
  };
  const announce = bytesToUtf8(root.get('announce'));
  if (announce) addTracker(announce);
  const announceList = root.get('announce-list');
  if (Array.isArray(announceList)) {
    for (const tier of announceList) {
      if (Array.isArray(tier)) {
        for (const item of tier) {
          addTracker(bytesToUtf8(item));
        }
      } else {
        addTracker(bytesToUtf8(tier));
      }
    }
  }

  const comment = bytesToUtf8(root.get('comment.utf-8')) || bytesToUtf8(root.get('comment'));
  const createdBy = bytesToUtf8(root.get('created by.utf-8')) || bytesToUtf8(root.get('created by'));
  const creationDateRaw = root.get('creation date');
  const creationDate =
    typeof creationDateRaw === 'number' && creationDateRaw > 0
      ? creationDateRaw * 1000
      : null;

  return {
    meta: {
      name,
      totalSize,
      files,
      trackers: Array.from(trackerSet),
      pieceLength,
      pieceCount,
      isPrivate,
      comment,
      createdBy,
      creationDate,
    },
    infoSlice: bytes.slice(infoStart, infoEnd),
  };
}

function bytesToHex(buffer: ArrayBuffer): string {
  const arr = new Uint8Array(buffer);
  let out = '';
  for (let i = 0; i < arr.length; i += 1) {
    out += arr[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function buildMagnetUri(
  infoHash: string,
  displayName: string,
  trackers: string[] = []
): string {
  const parts = [`xt=urn:btih:${infoHash.toLowerCase()}`];
  if (displayName) {
    parts.push(`dn=${encodeURIComponent(displayName)}`);
  }
  for (const tr of trackers.slice(0, 12)) {
    parts.push(`tr=${encodeURIComponent(tr)}`);
  }
  return `magnet:?${parts.join('&')}`;
}

export async function parseTorrentMetadata(
  bytes: Uint8Array
): Promise<TorrentMetadata | null> {
  try {
    const parsed = parseTorrentMetadataSync(bytes);
    if (!parsed) return null;

    let infoHash = '';
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const digestInput = new Uint8Array(parsed.infoSlice.byteLength);
      digestInput.set(parsed.infoSlice);
      const hashBuf = await crypto.subtle.digest('SHA-1', digestInput.buffer);
      infoHash = bytesToHex(hashBuf);
    }

    const magnetUri = infoHash
      ? buildMagnetUri(infoHash, parsed.meta.name, parsed.meta.trackers)
      : '';

    return {
      ...parsed.meta,
      infoHash,
      magnetUri,
    };
  } catch {
    return null;
  }
}
