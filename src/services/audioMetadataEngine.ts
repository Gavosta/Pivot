import type { AudioCodecFormat, AudioCoverArt, AudioMetadata } from '../types/files';

const te = new TextEncoder();
const tdUtf8 = new TextDecoder('utf-8', { fatal: false });
const tdUtf16Le = new TextDecoder('utf-16le', { fatal: false });
const tdUtf16Be = new TextDecoder('utf-16be', { fatal: false });

export function createEmptyAudioMetadata(
  format: AudioCodecFormat = 'unknown',
  writable = false
): AudioMetadata {
  return {
    title: '',
    composer: '',
    artist: '',
    albumArtist: '',
    album: '',
    genre: '',
    year: '',
    track: '',
    lyrics: '',
    coverArt: null,
    format,
    writable,
  };
}

function uint8ToBase64Local(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function base64ToUint8Local(b64: string): Uint8Array {
  const bin = atob(b64.replace(/\s+/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export function coverBytesToDataUrl(data: Uint8Array, mimeType: string): string {
  const cleanMime = mimeType && mimeType.startsWith('image/') ? mimeType : detectImageMime(data);
  return `data:${cleanMime};base64,${uint8ToBase64Local(data)}`;
}

export function detectImageMime(data: Uint8Array): string {
  if (data.length >= 4 && data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) {
    return 'image/png';
  }
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    data.length >= 12 &&
    asciiAt(data, 0, 4) === 'RIFF' &&
    asciiAt(data, 8, 4) === 'WEBP'
  ) {
    return 'image/webp';
  }
  if (data.length >= 4 && asciiAt(data, 0, 3) === 'GIF') {
    return 'image/gif';
  }
  return 'image/jpeg';
}

function asciiAt(buf: Uint8Array, offset: number, len: number): string {
  if (offset < 0 || offset + len > buf.length) return '';
  let out = '';
  for (let i = 0; i < len; i += 1) {
    out += String.fromCharCode(buf[offset + i]);
  }
  return out;
}

function readU32BE(b: Uint8Array, off: number): number {
  return (
    ((b[off] << 24) | (b[off + 1] << 16) | (b[off + 2] << 8) | b[off + 3]) >>> 0
  );
}

function readU32LE(b: Uint8Array, off: number): number {
  return (
    (b[off] | (b[off + 1] << 8) | (b[off + 2] << 16) | (b[off + 3] << 24)) >>> 0
  );
}

function readU24BE(b: Uint8Array, off: number): number {
  return (b[off] << 16) | (b[off + 1] << 8) | b[off + 2];
}

function writeU32BE(val: number): Uint8Array {
  return new Uint8Array([
    (val >>> 24) & 0xff,
    (val >>> 16) & 0xff,
    (val >>> 8) & 0xff,
    val & 0xff,
  ]);
}

function writeU32LE(val: number): Uint8Array {
  return new Uint8Array([
    val & 0xff,
    (val >>> 8) & 0xff,
    (val >>> 16) & 0xff,
    (val >>> 24) & 0xff,
  ]);
}

function readSyncSafe32(b: Uint8Array, off: number): number {
  return (
    ((b[off] & 0x7f) << 21) |
    ((b[off + 1] & 0x7f) << 14) |
    ((b[off + 2] & 0x7f) << 7) |
    (b[off + 3] & 0x7f)
  );
}

function writeSyncSafe32(val: number): Uint8Array {
  return new Uint8Array([
    (val >>> 21) & 0x7f,
    (val >>> 14) & 0x7f,
    (val >>> 7) & 0x7f,
    val & 0x7f,
  ]);
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

function cleanText(raw: string): string {
  return raw.replace(/\u0000+$/g, '').replace(/^\uFEFF/, '').trim();
}

function decodeLatin1(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    const ch = bytes[i];
    if (ch === 0) break;
    out += String.fromCharCode(ch);
  }
  return out;
}

function decodeId3Text(bytes: Uint8Array): string {
  if (bytes.length === 0) return '';
  const enc = bytes[0];
  const payload = bytes.subarray(1);
  if (enc === 0) {
    return cleanText(decodeLatin1(payload));
  }
  if (enc === 1) {
    if (payload.length >= 2 && payload[0] === 0xfe && payload[1] === 0xff) {
      return cleanText(tdUtf16Be.decode(payload.subarray(2)));
    }
    if (payload.length >= 2 && payload[0] === 0xff && payload[1] === 0xfe) {
      return cleanText(tdUtf16Le.decode(payload.subarray(2)));
    }
    return cleanText(tdUtf16Le.decode(payload));
  }
  if (enc === 2) {
    return cleanText(tdUtf16Be.decode(payload));
  }
  if (enc === 3) {
    return cleanText(tdUtf8.decode(payload));
  }
  return cleanText(tdUtf8.decode(bytes));
}

function findTerminator(bytes: Uint8Array, start: number, wide: boolean): number {
  if (wide) {
    for (let i = start; i + 1 < bytes.length; i += 2) {
      if (bytes[i] === 0 && bytes[i + 1] === 0) return i;
    }
    return bytes.length;
  }
  for (let i = start; i < bytes.length; i += 1) {
    if (bytes[i] === 0) return i;
  }
  return bytes.length;
}

function decodeId3Uslt(bytes: Uint8Array): string {
  if (bytes.length < 4) return '';
  const enc = bytes[0];
  const wide = enc === 1 || enc === 2;
  const term = findTerminator(bytes, 4, wide);
  const textStart = Math.min(bytes.length, term + (wide ? 2 : 1));
  const payload = bytes.subarray(textStart);
  if (enc === 0) return cleanText(decodeLatin1(payload));
  if (enc === 1) {
    if (payload.length >= 2 && payload[0] === 0xfe && payload[1] === 0xff) {
      return cleanText(tdUtf16Be.decode(payload.subarray(2)));
    }
    if (payload.length >= 2 && payload[0] === 0xff && payload[1] === 0xfe) {
      return cleanText(tdUtf16Le.decode(payload.subarray(2)));
    }
    return cleanText(tdUtf16Le.decode(payload));
  }
  if (enc === 2) return cleanText(tdUtf16Be.decode(payload));
  return cleanText(tdUtf8.decode(payload));
}

function decodeId3Apic(bytes: Uint8Array, isV22: boolean): AudioCoverArt | null {
  if (bytes.length < 6) return null;
  const enc = bytes[0];
  const wide = enc === 1 || enc === 2;
  let pos = 1;
  let mime = 'image/jpeg';
  if (isV22) {
    const imgFmt = asciiAt(bytes, pos, 3).toUpperCase();
    pos += 3;
    mime = imgFmt === 'PNG' ? 'image/png' : imgFmt === 'GIF' ? 'image/gif' : 'image/jpeg';
  } else {
    const mimeEnd = findTerminator(bytes, pos, false);
    const rawMime = decodeLatin1(bytes.subarray(pos, mimeEnd)).trim().toLowerCase();
    pos = Math.min(bytes.length, mimeEnd + 1);
    if (rawMime === 'png' || rawMime === 'image/png') mime = 'image/png';
    else if (rawMime === 'image/webp') mime = 'image/webp';
    else if (rawMime === 'image/gif') mime = 'image/gif';
    else if (rawMime.startsWith('image/')) mime = rawMime;
  }
  if (pos >= bytes.length) return null;
  pos += 1; // picture type byte
  const descEnd = findTerminator(bytes, pos, wide);
  pos = Math.min(bytes.length, descEnd + (wide ? 2 : 1));
  if (pos >= bytes.length) return null;
  const picData = bytes.subarray(pos);
  if (picData.length < 8) return null;
  const copy = new Uint8Array(picData.length);
  copy.set(picData);
  const resolvedMime = detectImageMime(copy) || mime;
  return {
    mimeType: resolvedMime,
    data: copy,
    dataUrl: coverBytesToDataUrl(copy, resolvedMime),
  };
}

function encodeUtf16LeWithBom(str: string): Uint8Array {
  const out = new Uint8Array(2 + str.length * 2);
  out[0] = 0xff;
  out[1] = 0xfe;
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    out[2 + i * 2] = code & 0xff;
    out[2 + i * 2 + 1] = (code >>> 8) & 0xff;
  }
  return out;
}

function buildId3v23TextFrame(frameId: string, text: string): Uint8Array | null {
  if (!text) return null;
  const payload = concatBytes([new Uint8Array([0x01]), encodeUtf16LeWithBom(text)]);
  return concatBytes([
    te.encode(frameId),
    writeU32BE(payload.length),
    new Uint8Array([0x00, 0x00]),
    payload,
  ]);
}

function buildId3v23UsltFrame(lyrics: string): Uint8Array | null {
  if (!lyrics) return null;
  const payload = concatBytes([
    new Uint8Array([0x01]), // UTF-16 with BOM
    te.encode('eng'),
    new Uint8Array([0x00, 0x00]), // empty content descriptor (UTF-16 null)
    encodeUtf16LeWithBom(lyrics),
  ]);
  return concatBytes([
    te.encode('USLT'),
    writeU32BE(payload.length),
    new Uint8Array([0x00, 0x00]),
    payload,
  ]);
}

function buildId3v23ApicFrame(cover: AudioCoverArt | null): Uint8Array | null {
  if (!cover || !cover.data || cover.data.length === 0) return null;
  const mime = cover.mimeType && cover.mimeType.startsWith('image/')
    ? cover.mimeType
    : detectImageMime(cover.data);
  const payload = concatBytes([
    new Uint8Array([0x00]), // ISO-8859-1 description
    te.encode(mime),
    new Uint8Array([0x00]), // mime terminator
    new Uint8Array([0x03]), // 0x03 = Cover (front)
    new Uint8Array([0x00]), // empty description terminator
    cover.data,
  ]);
  return concatBytes([
    te.encode('APIC'),
    writeU32BE(payload.length),
    new Uint8Array([0x00, 0x00]),
    payload,
  ]);
}

const ID3V1_GENRES = [
  'Blues', 'Classic Rock', 'Country', 'Dance', 'Disco', 'Funk', 'Grunge', 'Hip-Hop',
  'Jazz', 'Metal', 'New Age', 'Oldies', 'Other', 'Pop', 'R&B', 'Rap', 'Reggae',
  'Rock', 'Techno', 'Industrial', 'Alternative', 'Ska', 'Death Metal', 'Pranks',
  'Soundtrack', 'Euro-Techno', 'Ambient', 'Trip-Hop', 'Vocal', 'Jazz+Funk', 'Fusion',
  'Trance', 'Classical', 'Instrumental', 'Acid', 'House', 'Game', 'Sound Clip',
  'Gospel', 'Noise', 'AlternRock', 'Bass', 'Soul', 'Punk', 'Space', 'Meditative',
  'Instrumental Pop', 'Instrumental Rock', 'Ethnic', 'Gothic', 'Darkwave',
  'Techno-Industrial', 'Electronic', 'Pop-Folk', 'Eurodance', 'Dream',
  'Southern Rock', 'Comedy', 'Cult', 'Gangsta', 'Top 40', 'Christian Rap',
  'Pop/Funk', 'Jungle', 'Native American', 'Cabaret', 'New Wave', 'Psychadelic',
  'Rave', 'Showtunes', 'Trailer', 'Lo-Fi', 'Tribal', 'Acid Punk', 'Acid Jazz',
  'Polka', 'Retro', 'Musical', 'Rock & Roll', 'Hard Rock',
];

function stripId3GenreIndex(raw: string): string {
  const m = raw.match(/^\((\d+)\)(.*)$/);
  if (m) {
    const idx = Number.parseInt(m[1], 10);
    const rest = m[2].trim();
    if (rest) return rest;
    if (idx >= 0 && idx < ID3V1_GENRES.length) return ID3V1_GENRES[idx];
  }
  return raw;
}

function removeUnsynchronization(bytes: Uint8Array): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < bytes.length; i += 1) {
    out.push(bytes[i]);
    if (bytes[i] === 0xff && i + 1 < bytes.length && bytes[i + 1] === 0x00) {
      i += 1;
    }
  }
  return new Uint8Array(out);
}

function parseId3v2TagInto(
  buf: Uint8Array,
  startOffset: number,
  meta: AudioMetadata
): number {
  if (
    startOffset + 10 > buf.length ||
    buf[startOffset] !== 0x49 ||
    buf[startOffset + 1] !== 0x44 ||
    buf[startOffset + 2] !== 0x33
  ) {
    return startOffset;
  }
  const major = buf[startOffset + 3];
  const flags = buf[startOffset + 5];
  const tagSize = readSyncSafe32(buf, startOffset + 6);
  const tagEnd = Math.min(buf.length, startOffset + 10 + tagSize);
  let body = buf.subarray(startOffset + 10, tagEnd);
  const globalUnsync = (flags & 0x80) !== 0;
  if (globalUnsync && major < 4) {
    body = removeUnsynchronization(body);
  }
  let pos = 0;
  if ((flags & 0x40) !== 0 && body.length >= 4) {
    const extSize = major === 4 ? readSyncSafe32(body, 0) : readU32BE(body, 0);
    pos += major === 4 ? Math.max(4, extSize) : Math.max(4, 4 + extSize);
  }

  const isV22 = major === 2;
  const headerLen = isV22 ? 6 : 10;

  while (pos + headerLen <= body.length) {
    if (body[pos] === 0) break;
    const frameId = asciiAt(body, pos, isV22 ? 3 : 4);
    if (!/^[A-Z0-9]{3,4}$/.test(frameId)) break;
    const frameSize = isV22
      ? readU24BE(body, pos + 3)
      : major === 4
      ? readSyncSafe32(body, pos + 4)
      : readU32BE(body, pos + 4);
    const frameFlags = isV22 ? 0 : body[pos + 9];
    pos += headerLen;
    if (frameSize < 0 || pos + frameSize > body.length) break;
    if (frameSize === 0) continue;
    let frameData = body.subarray(pos, pos + frameSize);
    pos += frameSize;

    if (major === 4 && (frameFlags & 0x02) !== 0) {
      frameData = removeUnsynchronization(frameData);
    }

    if (frameId === 'TIT2' || frameId === 'TT2') {
      meta.title = meta.title || decodeId3Text(frameData);
    } else if (frameId === 'TCOM' || frameId === 'TCM') {
      meta.composer = meta.composer || decodeId3Text(frameData);
    } else if (frameId === 'TPE1' || frameId === 'TP1') {
      meta.artist = meta.artist || decodeId3Text(frameData);
    } else if (frameId === 'TPE2' || frameId === 'TP2') {
      meta.albumArtist = meta.albumArtist || decodeId3Text(frameData);
    } else if (frameId === 'TALB' || frameId === 'TAL') {
      meta.album = meta.album || decodeId3Text(frameData);
    } else if (frameId === 'TCON' || frameId === 'TCO') {
      const g = stripId3GenreIndex(decodeId3Text(frameData));
      meta.genre = meta.genre || g;
    } else if (frameId === 'TYER' || frameId === 'TDRC' || frameId === 'TYE') {
      meta.year = meta.year || decodeId3Text(frameData).slice(0, 4);
    } else if (frameId === 'TRCK' || frameId === 'TRK') {
      meta.track = meta.track || decodeId3Text(frameData);
    } else if (frameId === 'USLT' || frameId === 'ULT') {
      meta.lyrics = meta.lyrics || decodeId3Uslt(frameData);
    } else if ((frameId === 'APIC' || frameId === 'PIC') && !meta.coverArt) {
      meta.coverArt = decodeId3Apic(frameData, isV22);
    }
  }

  return tagEnd;
}

function buildId3v23Tag(meta: AudioMetadata): Uint8Array {
  const frames: Uint8Array[] = [];
  const push = (f: Uint8Array | null) => {
    if (f) frames.push(f);
  };
  push(buildId3v23TextFrame('TIT2', meta.title.trim()));
  push(buildId3v23TextFrame('TCOM', meta.composer.trim()));
  push(buildId3v23TextFrame('TPE1', meta.artist.trim()));
  push(buildId3v23TextFrame('TPE2', meta.albumArtist.trim()));
  push(buildId3v23TextFrame('TALB', meta.album.trim()));
  push(buildId3v23TextFrame('TCON', meta.genre.trim()));
  push(buildId3v23TextFrame('TYER', meta.year.trim()));
  push(buildId3v23TextFrame('TRCK', meta.track.trim()));
  push(buildId3v23UsltFrame(meta.lyrics.trim()));
  push(buildId3v23ApicFrame(meta.coverArt));

  if (frames.length === 0) {
    // Write minimal valid 10-byte padding so tag remains valid even if cleared
    return concatBytes([
      te.encode('ID3'),
      new Uint8Array([0x03, 0x00, 0x00]),
      writeSyncSafe32(10),
      new Uint8Array(10),
    ]);
  }

  const body = concatBytes(frames);
  const padding = new Uint8Array(128);
  const tagSize = body.length + padding.length;
  return concatBytes([
    te.encode('ID3'),
    new Uint8Array([0x03, 0x00, 0x00]),
    writeSyncSafe32(tagSize),
    body,
    padding,
  ]);
}

function parseId3v1TailInto(buf: Uint8Array, meta: AudioMetadata): void {
  if (buf.length < 128) return;
  const off = buf.length - 128;
  if (asciiAt(buf, off, 3) !== 'TAG') return;
  const title = cleanText(decodeLatin1(buf.subarray(off + 3, off + 33)));
  const artist = cleanText(decodeLatin1(buf.subarray(off + 33, off + 63)));
  const album = cleanText(decodeLatin1(buf.subarray(off + 63, off + 93)));
  const year = cleanText(decodeLatin1(buf.subarray(off + 93, off + 97)));
  const genreByte = buf[off + 127];
  if (!meta.title && title) meta.title = title;
  if (!meta.artist && artist) meta.artist = artist;
  if (!meta.album && album) meta.album = album;
  if (!meta.year && year) meta.year = year;
  if (!meta.genre && genreByte < ID3V1_GENRES.length) {
    meta.genre = ID3V1_GENRES[genreByte];
  }
  if (!meta.track && buf[off + 125] === 0 && buf[off + 126] > 0) {
    meta.track = String(buf[off + 126]);
  }
}

export function detectAudioCodec(
  filename: string,
  bytes?: Uint8Array
): AudioCodecFormat {
  if (bytes && bytes.length >= 12) {
    if (asciiAt(bytes, 0, 4) === 'fLaC') return 'flac';
    if (asciiAt(bytes, 0, 4) === 'RIFF' && asciiAt(bytes, 8, 4) === 'WAVE') return 'wav';
    if (
      asciiAt(bytes, 0, 4) === 'FORM' &&
      (asciiAt(bytes, 8, 4) === 'AIFF' || asciiAt(bytes, 8, 4) === 'AIFC')
    ) {
      return 'aiff';
    }
    if (asciiAt(bytes, 0, 4) === 'OggS') {
      const hdr = asciiAt(bytes, 28, 8);
      if (hdr.startsWith('OpusHead')) return 'opus';
      return 'ogg';
    }
    if (asciiAt(bytes, 4, 4) === 'ftyp') return 'm4a';
    if (asciiAt(bytes, 0, 3) === 'ID3') {
      if ((filename || '').toLowerCase().endsWith('.aac')) return 'm4a';
      return 'mp3';
    }
  }
  const lower = (filename || '').toLowerCase();
  if (lower.endsWith('.mp3')) return 'mp3';
  if (lower.endsWith('.wav') || lower.endsWith('.wave')) return 'wav';
  if (lower.endsWith('.flac')) return 'flac';
  if (lower.endsWith('.opus')) return 'opus';
  if (lower.endsWith('.ogg') || lower.endsWith('.oga')) return 'ogg';
  if (lower.endsWith('.m4a') || lower.endsWith('.mp4') || lower.endsWith('.aac')) return 'm4a';
  if (lower.endsWith('.aiff') || lower.endsWith('.aif')) return 'aiff';
  if (lower.endsWith('.wma')) return 'wma';
  return 'unknown';
}

// ---------------- WAV / AIFF ----------------
function parseWavMetadata(buf: Uint8Array, meta: AudioMetadata): void {
  if (buf.length < 12) return;
  let pos = 12;
  while (pos + 8 <= buf.length) {
    const id = asciiAt(buf, pos, 4);
    const size = readU32LE(buf, pos + 4);
    pos += 8;
    if (pos + size > buf.length) break;
    const chunk = buf.subarray(pos, pos + size);
    if (id.toLowerCase() === 'id3 ') {
      parseId3v2TagInto(chunk, 0, meta);
    } else if (id === 'LIST' && chunk.length >= 4 && asciiAt(chunk, 0, 4) === 'INFO') {
      let subPos = 4;
      while (subPos + 8 <= chunk.length) {
        const subId = asciiAt(chunk, subPos, 4);
        const subLen = readU32LE(chunk, subPos + 4);
        subPos += 8;
        if (subPos + subLen > chunk.length) break;
        const val = cleanText(tdUtf8.decode(chunk.subarray(subPos, subPos + subLen)));
        if (subId === 'INAM' && !meta.title) meta.title = val;
        else if (subId === 'IART' && !meta.artist) meta.artist = val;
        else if (subId === 'IPRD' && !meta.album) meta.album = val;
        else if (subId === 'IGNR' && !meta.genre) meta.genre = val;
        else if (subId === 'ICRD' && !meta.year) meta.year = val.slice(0, 4);
        else if ((subId === 'ITRK' || subId === 'TRCK') && !meta.track) meta.track = val;
        else if (subId === 'ICMP' && !meta.composer) meta.composer = val;
        else if (subId === 'ICMT' && !meta.lyrics) meta.lyrics = val;
        else if (subId === 'IAAR' && !meta.albumArtist) meta.albumArtist = val;
        subPos += subLen + (subLen % 2);
      }
    }
    pos += size + (size % 2);
  }
}

function buildWavListInfoChunk(meta: AudioMetadata): Uint8Array | null {
  const pairs: Array<[string, string]> = [
    ['INAM', meta.title.trim()],
    ['IART', meta.artist.trim()],
    ['IAAR', meta.albumArtist.trim()],
    ['IPRD', meta.album.trim()],
    ['IGNR', meta.genre.trim()],
    ['ICRD', meta.year.trim()],
    ['ITRK', meta.track.trim()],
    ['ICMP', meta.composer.trim()],
    ['ICMT', meta.lyrics.trim()],
  ];
  const subChunks: Uint8Array[] = [te.encode('INFO')];
  let count = 0;
  for (const [key, value] of pairs) {
    if (!value) continue;
    count += 1;
    const raw = concatBytes([te.encode(value), new Uint8Array([0x00])]);
    subChunks.push(te.encode(key), writeU32LE(raw.length), raw);
    if (raw.length % 2 === 1) subChunks.push(new Uint8Array([0x00]));
  }
  if (count === 0) return null;
  const listBody = concatBytes(subChunks);
  const outParts = [te.encode('LIST'), writeU32LE(listBody.length), listBody];
  if (listBody.length % 2 === 1) outParts.push(new Uint8Array([0x00]));
  return concatBytes(outParts);
}

function writeWavMetadata(buf: Uint8Array, meta: AudioMetadata): Uint8Array {
  if (buf.length < 12 || asciiAt(buf, 0, 4) !== 'RIFF' || asciiAt(buf, 8, 4) !== 'WAVE') {
    throw new Error('Fichier WAV invalide.');
  }
  const chunks: Uint8Array[] = [te.encode('WAVE')];
  let pos = 12;
  while (pos + 8 <= buf.length) {
    const id = asciiAt(buf, pos, 4);
    const size = readU32LE(buf, pos + 4);
    const bodyStart = pos + 8;
    const bodyEnd = Math.min(buf.length, bodyStart + size);
    const paddedEnd = Math.min(buf.length, bodyEnd + (size % 2));
    pos = paddedEnd;

    const isOldId3 = id.toLowerCase() === 'id3 ';
    const isOldInfoList =
      id === 'LIST' && bodyEnd - bodyStart >= 4 && asciiAt(buf, bodyStart, 4) === 'INFO';
    if (isOldId3 || isOldInfoList) {
      continue;
    }
    const rawChunk = buf.subarray(bodyStart - 8, bodyEnd);
    chunks.push(rawChunk);
    if ((bodyEnd - bodyStart) % 2 === 1) {
      chunks.push(new Uint8Array([0x00]));
    }
  }

  const listChunk = buildWavListInfoChunk(meta);
  if (listChunk) chunks.push(listChunk);

  const id3ChunkBody = buildId3v23Tag(meta);
  if (id3ChunkBody.length > 0) {
    chunks.push(te.encode('id3 '), writeU32LE(id3ChunkBody.length), id3ChunkBody);
    if (id3ChunkBody.length % 2 === 1) chunks.push(new Uint8Array([0x00]));
  }

  const riffPayload = concatBytes(chunks);
  return concatBytes([te.encode('RIFF'), writeU32LE(riffPayload.length), riffPayload]);
}

function parseAiffMetadata(buf: Uint8Array, meta: AudioMetadata): void {
  if (buf.length < 12) return;
  let pos = 12;
  while (pos + 8 <= buf.length) {
    const id = asciiAt(buf, pos, 4);
    const size = readU32BE(buf, pos + 4);
    pos += 8;
    if (pos + size > buf.length) break;
    if (id.toLowerCase() === 'id3 ') {
      parseId3v2TagInto(buf.subarray(pos, pos + size), 0, meta);
    }
    pos += size + (size % 2);
  }
}

function writeAiffMetadata(buf: Uint8Array, meta: AudioMetadata): Uint8Array {
  if (buf.length < 12 || asciiAt(buf, 0, 4) !== 'FORM') {
    throw new Error('Fichier AIFF invalide.');
  }
  const formType = buf.subarray(8, 12);
  const chunks: Uint8Array[] = [formType];
  let pos = 12;
  while (pos + 8 <= buf.length) {
    const id = asciiAt(buf, pos, 4);
    const size = readU32BE(buf, pos + 4);
    const bodyStart = pos + 8;
    const bodyEnd = Math.min(buf.length, bodyStart + size);
    pos = Math.min(buf.length, bodyEnd + (size % 2));
    if (id.toLowerCase() === 'id3 ') continue;
    chunks.push(buf.subarray(bodyStart - 8, bodyEnd));
    if ((bodyEnd - bodyStart) % 2 === 1) chunks.push(new Uint8Array([0x00]));
  }
  const id3 = buildId3v23Tag(meta);
  chunks.push(te.encode('ID3 '), writeU32BE(id3.length), id3);
  if (id3.length % 2 === 1) chunks.push(new Uint8Array([0x00]));
  const body = concatBytes(chunks);
  return concatBytes([te.encode('FORM'), writeU32BE(body.length), body]);
}

// ---------------- FLAC & VORBIS COMMENTS ----------------
function parseFlacPictureBlock(block: Uint8Array): AudioCoverArt | null {
  if (block.length < 32) return null;
  let pos = 4; // skip pictureType
  const mimeLen = readU32BE(block, pos);
  pos += 4;
  if (pos + mimeLen > block.length) return null;
  const mime = decodeLatin1(block.subarray(pos, pos + mimeLen)) || 'image/jpeg';
  pos += mimeLen;
  if (pos + 4 > block.length) return null;
  const descLen = readU32BE(block, pos);
  pos += 4 + descLen + 16; // skip desc + width + height + depth + colors
  if (pos + 4 > block.length) return null;
  const picLen = readU32BE(block, pos);
  pos += 4;
  if (picLen <= 0 || pos + picLen > block.length) return null;
  const data = new Uint8Array(picLen);
  data.set(block.subarray(pos, pos + picLen));
  const resolvedMime = mime.startsWith('image/') ? mime : detectImageMime(data);
  return {
    mimeType: resolvedMime,
    data,
    dataUrl: coverBytesToDataUrl(data, resolvedMime),
  };
}

function buildFlacPictureBlock(cover: AudioCoverArt): Uint8Array {
  const mime = cover.mimeType && cover.mimeType.startsWith('image/')
    ? cover.mimeType
    : detectImageMime(cover.data);
  const mimeBytes = te.encode(mime);
  return concatBytes([
    writeU32BE(3), // Cover (front)
    writeU32BE(mimeBytes.length),
    mimeBytes,
    writeU32BE(0), // description len
    writeU32BE(0),
    writeU32BE(0),
    writeU32BE(0),
    writeU32BE(0),
    writeU32BE(cover.data.length),
    cover.data,
  ]);
}

function parseVorbisCommentPayloadInto(
  block: Uint8Array,
  meta: AudioMetadata
): { vendor: string; extraComments: string[] } {
  let vendor = 'Pivot Audio Editor';
  const extraComments: string[] = [];
  if (block.length < 8) return { vendor, extraComments };
  let pos = 0;
  const vendorLen = readU32LE(block, pos);
  pos += 4;
  if (pos + vendorLen <= block.length) {
    vendor = tdUtf8.decode(block.subarray(pos, pos + vendorLen)) || vendor;
  }
  pos += vendorLen;
  if (pos + 4 > block.length) return { vendor, extraComments };
  const count = readU32LE(block, pos);
  pos += 4;
  const managedKeys = new Set([
    'TITLE',
    'COMPOSER',
    'ARTIST',
    'ALBUMARTIST',
    'ALBUM ARTIST',
    'ALBUM',
    'GENRE',
    'DATE',
    'YEAR',
    'TRACKNUMBER',
    'TRACK',
    'LYRICS',
    'UNSYNCEDLYRICS',
    'METADATA_BLOCK_PICTURE',
  ]);
  for (let i = 0; i < count && pos + 4 <= block.length; i += 1) {
    const len = readU32LE(block, pos);
    pos += 4;
    if (pos + len > block.length) break;
    const item = tdUtf8.decode(block.subarray(pos, pos + len));
    pos += len;
    const eq = item.indexOf('=');
    if (eq <= 0) continue;
    const key = item.slice(0, eq).trim().toUpperCase();
    const val = item.slice(eq + 1);
    if (key === 'TITLE') meta.title = meta.title || val;
    else if (key === 'COMPOSER') meta.composer = meta.composer || val;
    else if (key === 'ARTIST') meta.artist = meta.artist || val;
    else if (key === 'ALBUMARTIST' || key === 'ALBUM ARTIST') {
      meta.albumArtist = meta.albumArtist || val;
    } else if (key === 'ALBUM') meta.album = meta.album || val;
    else if (key === 'GENRE') meta.genre = meta.genre || val;
    else if (key === 'DATE' || key === 'YEAR') meta.year = meta.year || val.slice(0, 4);
    else if (key === 'TRACKNUMBER' || key === 'TRACK') meta.track = meta.track || val;
    else if (key === 'LYRICS' || key === 'UNSYNCEDLYRICS') {
      meta.lyrics = meta.lyrics || val;
    } else if (key === 'METADATA_BLOCK_PICTURE' && !meta.coverArt) {
      try {
        meta.coverArt = parseFlacPictureBlock(base64ToUint8Local(val));
      } catch {
        // Ignore corrupt base64 picture
      }
    }
    if (!managedKeys.has(key)) {
      extraComments.push(item);
    }
  }
  return { vendor, extraComments };
}

function buildVorbisCommentPayload(
  vendor: string,
  meta: AudioMetadata,
  extraComments: string[],
  embedCoverBase64: boolean
): Uint8Array {
  const comments: string[] = [...extraComments];
  const pushTag = (k: string, v: string) => {
    const clean = v.trim();
    if (clean) comments.push(`${k}=${clean}`);
  };
  pushTag('TITLE', meta.title);
  pushTag('COMPOSER', meta.composer);
  pushTag('ARTIST', meta.artist);
  pushTag('ALBUMARTIST', meta.albumArtist);
  pushTag('ALBUM', meta.album);
  pushTag('GENRE', meta.genre);
  pushTag('DATE', meta.year);
  pushTag('TRACKNUMBER', meta.track);
  pushTag('LYRICS', meta.lyrics);
  if (embedCoverBase64 && meta.coverArt && meta.coverArt.data.length > 0) {
    const picBlock = buildFlacPictureBlock(meta.coverArt);
    comments.push(`METADATA_BLOCK_PICTURE=${uint8ToBase64Local(picBlock)}`);
  }

  const vendorBytes = te.encode(vendor || 'Pivot Audio Editor');
  const parts: Uint8Array[] = [
    writeU32LE(vendorBytes.length),
    vendorBytes,
    writeU32LE(comments.length),
  ];
  for (const c of comments) {
    const cb = te.encode(c);
    parts.push(writeU32LE(cb.length), cb);
  }
  return concatBytes(parts);
}

function parseFlacMetadata(buf: Uint8Array, meta: AudioMetadata): void {
  if (buf.length < 8 || asciiAt(buf, 0, 4) !== 'fLaC') return;
  let pos = 4;
  let isLast = false;
  while (!isLast && pos + 4 <= buf.length) {
    const hdr = buf[pos];
    isLast = (hdr & 0x80) !== 0;
    const type = hdr & 0x7f;
    const len = readU24BE(buf, pos + 1);
    pos += 4;
    if (pos + len > buf.length) break;
    const block = buf.subarray(pos, pos + len);
    pos += len;
    if (type === 4) {
      parseVorbisCommentPayloadInto(block, meta);
    } else if (type === 6 && !meta.coverArt) {
      meta.coverArt = parseFlacPictureBlock(block);
    }
  }
}

function writeFlacMetadata(buf: Uint8Array, meta: AudioMetadata): Uint8Array {
  if (buf.length < 8 || asciiAt(buf, 0, 4) !== 'fLaC') {
    throw new Error('Fichier FLAC invalide.');
  }
  let pos = 4;
  let isLast = false;
  let vendor = 'Pivot Audio Editor';
  let extraComments: string[] = [];
  const keptBlocks: Array<{ type: number; data: Uint8Array }> = [];
  while (!isLast && pos + 4 <= buf.length) {
    const hdr = buf[pos];
    isLast = (hdr & 0x80) !== 0;
    const type = hdr & 0x7f;
    const len = readU24BE(buf, pos + 1);
    pos += 4;
    if (pos + len > buf.length) break;
    const data = buf.subarray(pos, pos + len);
    pos += len;
    if (type === 4) {
      const parsed = parseVorbisCommentPayloadInto(
        data,
        createEmptyAudioMetadata('flac', true)
      );
      vendor = parsed.vendor;
      extraComments = parsed.extraComments;
    } else if (type !== 6 && type !== 1) {
      keptBlocks.push({ type, data });
    }
  }
  const audioFrames = buf.subarray(pos);
  const vorbisBlock = buildVorbisCommentPayload(vendor, meta, extraComments, false);
  const newBlocks: Array<{ type: number; data: Uint8Array }> = [
    ...keptBlocks,
    { type: 4, data: vorbisBlock },
  ];
  if (meta.coverArt && meta.coverArt.data.length > 0) {
    newBlocks.push({ type: 6, data: buildFlacPictureBlock(meta.coverArt) });
  }
  const outParts: Uint8Array[] = [te.encode('fLaC')];
  for (let i = 0; i < newBlocks.length; i += 1) {
    const b = newBlocks[i];
    const lastFlag = i === newBlocks.length - 1 ? 0x80 : 0x00;
    const len = b.data.length;
    outParts.push(
      new Uint8Array([
        lastFlag | (b.type & 0x7f),
        (len >>> 16) & 0xff,
        (len >>> 8) & 0xff,
        len & 0xff,
      ]),
      b.data
    );
  }
  outParts.push(audioFrames);
  return concatBytes(outParts);
}

// ---------------- OGG / OPUS ----------------
const OGG_CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let r = i << 24;
    for (let j = 0; j < 8; j += 1) {
      r = (r & 0x80000000) !== 0 ? (r << 1) ^ 0x04c11db7 : r << 1;
    }
    table[i] = r >>> 0;
  }
  return table;
})();

function computeOggCrc(pageBytes: Uint8Array): number {
  let crc = 0;
  for (let i = 0; i < pageBytes.length; i += 1) {
    const b = i >= 22 && i <= 25 ? 0 : pageBytes[i];
    crc = ((crc << 8) ^ OGG_CRC_TABLE[((crc >>> 24) ^ b) & 0xff]) >>> 0;
  }
  return crc >>> 0;
}

interface OggPage {
  headerType: number;
  granuleLo: number;
  granuleHi: number;
  serial: number;
  seqNo: number;
  segments: number[];
  data: Uint8Array;
  startOffset: number;
  endOffset: number;
}

function readOggPages(buf: Uint8Array, maxPages = Infinity): OggPage[] {
  const pages: OggPage[] = [];
  let pos = 0;
  while (pos + 27 <= buf.length && pages.length < maxPages) {
    if (asciiAt(buf, pos, 4) !== 'OggS') break;
    const headerType = buf[pos + 5];
    const granuleLo = readU32LE(buf, pos + 6);
    const granuleHi = readU32LE(buf, pos + 10);
    const serial = readU32LE(buf, pos + 14);
    const seqNo = readU32LE(buf, pos + 18);
    const segCount = buf[pos + 26];
    if (pos + 27 + segCount > buf.length) break;
    const segments: number[] = [];
    let bodyLen = 0;
    for (let i = 0; i < segCount; i += 1) {
      const s = buf[pos + 27 + i];
      segments.push(s);
      bodyLen += s;
    }
    const dataStart = pos + 27 + segCount;
    const dataEnd = dataStart + bodyLen;
    if (dataEnd > buf.length) break;
    pages.push({
      headerType,
      granuleLo,
      granuleHi,
      serial,
      seqNo,
      segments,
      data: buf.subarray(dataStart, dataEnd),
      startOffset: pos,
      endOffset: dataEnd,
    });
    pos = dataEnd;
  }
  return pages;
}

function buildOggPagesFromPacket(params: {
  packet: Uint8Array;
  serial: number;
  startSeqNo: number;
  isFirstPacket?: boolean;
}): { bytes: Uint8Array; nextSeqNo: number } {
  const { packet, serial, startSeqNo } = params;
  // Split packet into chunks of max 255 * 255 = 65025 bytes per Ogg page
  const maxPageBytes = 255 * 255;
  const pageChunks: Uint8Array[] = [];
  if (packet.length === 0) {
    pageChunks.push(new Uint8Array(0));
  } else {
    let offset = 0;
    while (offset < packet.length) {
      const end = Math.min(packet.length, offset + maxPageBytes);
      pageChunks.push(packet.subarray(offset, end));
      offset = end;
    }
  }
  const built: Uint8Array[] = [];
  let seqNo = startSeqNo;
  for (let pIdx = 0; pIdx < pageChunks.length; pIdx += 1) {
    const chunk = pageChunks[pIdx];
    const isCont = pIdx > 0;
    const isFinalChunk = pIdx === pageChunks.length - 1;
    const segs: number[] = [];
    let rem = chunk.length;
    while (rem >= 255) {
      segs.push(255);
      rem -= 255;
    }
    if (isFinalChunk) {
      segs.push(rem);
    }
    const page = new Uint8Array(27 + segs.length + chunk.length);
    page.set(te.encode('OggS'), 0);
    page[4] = 0; // version
    page[5] = isCont ? 0x01 : 0x00;
    // granule -1 on incomplete continued pages, 0 on header completion page
    if (!isFinalChunk) {
      page.fill(0xff, 6, 14);
    }
    page.set(writeU32LE(serial), 14);
    page.set(writeU32LE(seqNo), 18);
    page[26] = segs.length;
    for (let s = 0; s < segs.length; s += 1) {
      page[27 + s] = segs[s];
    }
    page.set(chunk, 27 + segs.length);
    const crc = computeOggCrc(page);
    page.set(writeU32LE(crc), 22);
    built.push(page);
    seqNo += 1;
  }
  return { bytes: concatBytes(built), nextSeqNo: seqNo };
}

function extractOggHeaderPackets(buf: Uint8Array): {
  isOpus: boolean;
  page0: OggPage | null;
  packetsAfterId: Uint8Array[];
  audioPagesOffset: number;
  lastHeaderSeq: number;
} {
  const pages = readOggPages(buf, 32);
  if (pages.length < 2) {
    return {
      isOpus: false,
      page0: null,
      packetsAfterId: [],
      audioPagesOffset: 0,
      lastHeaderSeq: 0,
    };
  }
  const page0 = pages[0];
  const isOpus = asciiAt(page0.data, 0, 8) === 'OpusHead';
  const targetPackets = isOpus ? 1 : 2; // Vorbis: comment + setup; Opus: OpusTags only
  const packets: Uint8Array[] = [];
  let curParts: Uint8Array[] = [];
  let pageIndex = 1;
  let audioPagesOffset = page0.endOffset;
  let lastHeaderSeq = page0.seqNo;

  for (; pageIndex < pages.length && packets.length < targetPackets; pageIndex += 1) {
    const pg = pages[pageIndex];
    let dataPos = 0;
    for (const segLen of pg.segments) {
      curParts.push(pg.data.subarray(dataPos, dataPos + segLen));
      dataPos += segLen;
      if (segLen < 255) {
        packets.push(concatBytes(curParts));
        curParts = [];
        if (packets.length >= targetPackets) {
          // Remaining segments on the same page belong to the next packet if any
        }
      }
    }
    audioPagesOffset = pg.endOffset;
    lastHeaderSeq = pg.seqNo;
  }
  return {
    isOpus,
    page0,
    packetsAfterId: packets,
    audioPagesOffset,
    lastHeaderSeq,
  };
}

function parseOggMetadata(buf: Uint8Array, meta: AudioMetadata): void {
  const { isOpus, packetsAfterId } = extractOggHeaderPackets(buf);
  if (packetsAfterId.length === 0) return;
  const commentPkt = packetsAfterId[0];
  if (isOpus && asciiAt(commentPkt, 0, 8) === 'OpusTags') {
    parseVorbisCommentPayloadInto(commentPkt.subarray(8), meta);
  } else if (!isOpus && commentPkt.length >= 7 && commentPkt[0] === 0x03 && asciiAt(commentPkt, 1, 6) === 'vorbis') {
    parseVorbisCommentPayloadInto(commentPkt.subarray(7), meta);
  }
}

function writeOggMetadata(buf: Uint8Array, meta: AudioMetadata): Uint8Array {
  const { isOpus, page0, packetsAfterId, audioPagesOffset } = extractOggHeaderPackets(buf);
  if (!page0 || packetsAfterId.length === 0) {
    throw new Error('En-tête OGG/OPUS invalide.');
  }
  const commentPkt = packetsAfterId[0];
  let vendor = 'Pivot Audio Editor';
  let extraComments: string[] = [];
  if (isOpus && asciiAt(commentPkt, 0, 8) === 'OpusTags') {
    const parsed = parseVorbisCommentPayloadInto(
      commentPkt.subarray(8),
      createEmptyAudioMetadata('opus', true)
    );
    vendor = parsed.vendor;
    extraComments = parsed.extraComments;
  } else if (!isOpus && commentPkt.length >= 7 && commentPkt[0] === 0x03 && asciiAt(commentPkt, 1, 6) === 'vorbis') {
    const parsed = parseVorbisCommentPayloadInto(
      commentPkt.subarray(7),
      createEmptyAudioMetadata('ogg', true)
    );
    vendor = parsed.vendor;
    extraComments = parsed.extraComments;
  }

  const vorbisPayload = buildVorbisCommentPayload(vendor, meta, extraComments, true);
  const newCommentPkt = isOpus
    ? concatBytes([te.encode('OpusTags'), vorbisPayload])
    : concatBytes([new Uint8Array([0x03]), te.encode('vorbis'), vorbisPayload, new Uint8Array([0x01])]);

  const page0Raw = buf.subarray(page0.startOffset, page0.endOffset);
  let nextSeq = page0.seqNo + 1;
  const builtComment = buildOggPagesFromPacket({
    packet: newCommentPkt,
    serial: page0.serial,
    startSeqNo: nextSeq,
  });
  nextSeq = builtComment.nextSeqNo;

  const builtParts: Uint8Array[] = [page0Raw, builtComment.bytes];

  // For Vorbis, re-emit the setup packet (packetsAfterId[1]) with updated seqNo
  if (!isOpus && packetsAfterId.length > 1) {
    const builtSetup = buildOggPagesFromPacket({
      packet: packetsAfterId[1],
      serial: page0.serial,
      startSeqNo: nextSeq,
    });
    builtParts.push(builtSetup.bytes);
    nextSeq = builtSetup.nextSeqNo;
  }

  // Re-number sequence & recompute CRC on remaining audio pages so stream stays strictly valid
  let pos = audioPagesOffset;
  while (pos + 27 <= buf.length) {
    if (asciiAt(buf, pos, 4) !== 'OggS') {
      builtParts.push(buf.subarray(pos));
      break;
    }
    const segCount = buf[pos + 26];
    if (pos + 27 + segCount > buf.length) {
      builtParts.push(buf.subarray(pos));
      break;
    }
    let bodyLen = 0;
    for (let i = 0; i < segCount; i += 1) bodyLen += buf[pos + 27 + i];
    const pageEnd = pos + 27 + segCount + bodyLen;
    if (pageEnd > buf.length) {
      builtParts.push(buf.subarray(pos));
      break;
    }
    const pageCopy = new Uint8Array(pageEnd - pos);
    pageCopy.set(buf.subarray(pos, pageEnd));
    const pageSerial = readU32LE(pageCopy, 14);
    if (pageSerial === page0.serial) {
      pageCopy.set(writeU32LE(nextSeq), 18);
      nextSeq += 1;
      const crc = computeOggCrc(pageCopy);
      pageCopy.set(writeU32LE(crc), 22);
    }
    builtParts.push(pageCopy);
    pos = pageEnd;
  }

  return concatBytes(builtParts);
}

// ---------------- M4A / MP4 / AAC ----------------
interface Mp4Atom {
  type: string;
  start: number;
  headerSize: number;
  end: number;
}

function iterMp4Atoms(
  buf: Uint8Array,
  start: number,
  end: number
): Mp4Atom[] {
  const atoms: Mp4Atom[] = [];
  let pos = start;
  while (pos + 8 <= end) {
    const rawSize = readU32BE(buf, pos);
    const type = asciiAt(buf, pos + 4, 4);
    let headerSize = 8;
    let atomEnd = pos + rawSize;
    if (rawSize === 0) {
      atomEnd = end;
    } else if (rawSize === 1 && pos + 16 <= end) {
      headerSize = 16;
      const hi = readU32BE(buf, pos + 8);
      const lo = readU32BE(buf, pos + 12);
      atomEnd = pos + hi * 0x100000000 + lo;
    } else if (rawSize < 8) {
      break;
    }
    if (atomEnd > end || atomEnd <= pos) break;
    atoms.push({ type, start: pos, headerSize, end: atomEnd });
    pos = atomEnd;
  }
  return atoms;
}

function readMp4DataAtom(buf: Uint8Array, atom: Mp4Atom): { flags: number; payload: Uint8Array } | null {
  const children = iterMp4Atoms(buf, atom.start + atom.headerSize, atom.end);
  const dataAtom = children.find((c) => c.type === 'data');
  if (!dataAtom || dataAtom.end - (dataAtom.start + dataAtom.headerSize) < 8) {
    return null;
  }
  const dStart = dataAtom.start + dataAtom.headerSize;
  const flags = readU32BE(buf, dStart) & 0x00ffffff;
  return { flags, payload: buf.subarray(dStart + 8, dataAtom.end) };
}

function parseM4aMetadata(buf: Uint8Array, meta: AudioMetadata): void {
  const top = iterMp4Atoms(buf, 0, buf.length);
  const moov = top.find((a) => a.type === 'moov');
  if (!moov) return;
  const moovChildren = iterMp4Atoms(buf, moov.start + moov.headerSize, moov.end);
  const udta = moovChildren.find((a) => a.type === 'udta');
  let metaAtom: Mp4Atom | undefined;
  if (udta) {
    const udtaChildren = iterMp4Atoms(buf, udta.start + udta.headerSize, udta.end);
    metaAtom = udtaChildren.find((a) => a.type === 'meta');
  }
  if (!metaAtom) {
    metaAtom = moovChildren.find((a) => a.type === 'meta');
  }
  if (!metaAtom || metaAtom.end - (metaAtom.start + metaAtom.headerSize) < 4) return;
  // meta box has 4-byte FullBox version+flags header
  const metaChildren = iterMp4Atoms(buf, metaAtom.start + metaAtom.headerSize + 4, metaAtom.end);
  const ilst = metaChildren.find((a) => a.type === 'ilst');
  if (!ilst) return;
  const ilstChildren = iterMp4Atoms(buf, ilst.start + ilst.headerSize, ilst.end);
  for (const item of ilstChildren) {
    const val = readMp4DataAtom(buf, item);
    if (!val) continue;
    const textVal = cleanText(tdUtf8.decode(val.payload));
    if (item.type === '\xA9nam') meta.title = meta.title || textVal;
    else if (item.type === '\xA9wrt') meta.composer = meta.composer || textVal;
    else if (item.type === '\xA9ART') meta.artist = meta.artist || textVal;
    else if (item.type === 'aART') meta.albumArtist = meta.albumArtist || textVal;
    else if (item.type === '\xA9alb') meta.album = meta.album || textVal;
    else if (item.type === '\xA9gen') meta.genre = meta.genre || textVal;
    else if (item.type === '\xA9day') meta.year = meta.year || textVal.slice(0, 4);
    else if (item.type === '\xA9lyr') meta.lyrics = meta.lyrics || textVal;
    else if (item.type === 'trkn' && val.payload.length >= 4) {
      const trk = (val.payload[2] << 8) | val.payload[3];
      if (trk > 0 && !meta.track) meta.track = String(trk);
    } else if (item.type === 'gnre' && val.payload.length >= 2) {
      const idx = ((val.payload[0] << 8) | val.payload[1]) - 1;
      if (!meta.genre && idx >= 0 && idx < ID3V1_GENRES.length) {
        meta.genre = ID3V1_GENRES[idx];
      }
    } else if (item.type === 'covr' && !meta.coverArt && val.payload.length > 8) {
      const copy = new Uint8Array(val.payload.length);
      copy.set(val.payload);
      const mime =
        val.flags === 14
          ? 'image/png'
          : val.flags === 13
          ? 'image/jpeg'
          : detectImageMime(copy);
      meta.coverArt = {
        mimeType: mime,
        data: copy,
        dataUrl: coverBytesToDataUrl(copy, mime),
      };
    }
  }
}

function makeMp4Box(type: string, body: Uint8Array): Uint8Array {
  const typeBytes = new Uint8Array([
    type.charCodeAt(0) & 0xff,
    type.charCodeAt(1) & 0xff,
    type.charCodeAt(2) & 0xff,
    type.charCodeAt(3) & 0xff,
  ]);
  return concatBytes([writeU32BE(8 + body.length), typeBytes, body]);
}

function makeMp4DataItem(type: string, typeCode: number, payload: Uint8Array): Uint8Array {
  const dataBody = concatBytes([
    writeU32BE(typeCode),
    writeU32BE(0),
    payload,
  ]);
  return makeMp4Box(type, makeMp4Box('data', dataBody));
}

function buildM4aIlstMetaBox(
  meta: AudioMetadata,
  preservedIlstAtoms: Uint8Array[]
): Uint8Array {
  const items: Uint8Array[] = [...preservedIlstAtoms];
  const pushText = (type: string, val: string) => {
    const clean = val.trim();
    if (clean) items.push(makeMp4DataItem(type, 1, te.encode(clean)));
  };
  pushText('\xA9nam', meta.title);
  pushText('\xA9wrt', meta.composer);
  pushText('\xA9ART', meta.artist);
  pushText('aART', meta.albumArtist);
  pushText('\xA9alb', meta.album);
  pushText('\xA9gen', meta.genre);
  pushText('\xA9day', meta.year);
  pushText('\xA9lyr', meta.lyrics);
  const trkNum = Number.parseInt(meta.track.split('/')[0] || '', 10);
  if (Number.isFinite(trkNum) && trkNum > 0) {
    const trkBytes = new Uint8Array(8);
    trkBytes[2] = (trkNum >>> 8) & 0xff;
    trkBytes[3] = trkNum & 0xff;
    items.push(makeMp4DataItem('trkn', 0, trkBytes));
  }
  if (meta.coverArt && meta.coverArt.data.length > 0) {
    const mime = meta.coverArt.mimeType || detectImageMime(meta.coverArt.data);
    const covType = mime === 'image/png' ? 14 : 13;
    items.push(makeMp4DataItem('covr', covType, meta.coverArt.data));
  }

  const hdlrBody = concatBytes([
    new Uint8Array(4), // version + flags
    new Uint8Array(4), // pre_defined
    te.encode('mdir'),
    te.encode('appl'),
    new Uint8Array(8),
    new Uint8Array([0x00]),
  ]);
  const metaBody = concatBytes([
    new Uint8Array(4), // meta FullBox version + flags
    makeMp4Box('hdlr', hdlrBody),
    makeMp4Box('ilst', concatBytes(items)),
  ]);
  return makeMp4Box('meta', metaBody);
}

const MP4_CONTAINER_ATOMS = new Set([
  'moov', 'trak', 'mdia', 'minf', 'stbl', 'udta', 'edts', 'dinf',
]);

function adjustMp4ChunkOffsetsInPlace(
  moovBytes: Uint8Array,
  start: number,
  end: number,
  delta: number
): void {
  if (delta === 0) return;
  const atoms = iterMp4Atoms(moovBytes, start, end);
  for (const atom of atoms) {
    const bodyStart = atom.start + atom.headerSize;
    if (atom.type === 'stco' && bodyStart + 8 <= atom.end) {
      const count = readU32BE(moovBytes, bodyStart + 4);
      for (let i = 0; i < count && bodyStart + 8 + i * 4 + 4 <= atom.end; i += 1) {
        const offPos = bodyStart + 8 + i * 4;
        const val = readU32BE(moovBytes, offPos);
        const nextVal = Math.max(0, val + delta);
        moovBytes.set(writeU32BE(nextVal), offPos);
      }
    } else if (atom.type === 'co64' && bodyStart + 8 <= atom.end) {
      const count = readU32BE(moovBytes, bodyStart + 4);
      for (let i = 0; i < count && bodyStart + 8 + i * 8 + 8 <= atom.end; i += 1) {
        const offPos = bodyStart + 8 + i * 8;
        const hi = readU32BE(moovBytes, offPos);
        const lo = readU32BE(moovBytes, offPos + 4);
        const combined = Math.max(0, hi * 0x100000000 + lo + delta);
        const newHi = Math.floor(combined / 0x100000000);
        const newLo = combined >>> 0;
        moovBytes.set(writeU32BE(newHi), offPos);
        moovBytes.set(writeU32BE(newLo), offPos + 4);
      }
    } else if (MP4_CONTAINER_ATOMS.has(atom.type)) {
      adjustMp4ChunkOffsetsInPlace(moovBytes, bodyStart, atom.end, delta);
    }
  }
}

const MANAGED_M4A_TYPES = new Set([
  '\xA9nam', '\xA9wrt', '\xA9ART', 'aART', '\xA9alb',
  '\xA9gen', 'gnre', '\xA9day', 'trkn', '\xA9lyr', 'covr',
]);

function writeM4aMetadata(buf: Uint8Array, meta: AudioMetadata): Uint8Array {
  const top = iterMp4Atoms(buf, 0, buf.length);
  const moovIdx = top.findIndex((a) => a.type === 'moov');
  if (moovIdx < 0) {
    throw new Error('Conteneur MP4/M4A sans atome moov.');
  }
  const moov = top[moovIdx];
  const mdat = top.find((a) => a.type === 'mdat');
  const moovChildren = iterMp4Atoms(buf, moov.start + moov.headerSize, moov.end);

  const preservedUdta: Uint8Array[] = [];
  const preservedIlst: Uint8Array[] = [];
  const oldUdta = moovChildren.find((a) => a.type === 'udta');
  if (oldUdta) {
    const udtaChildren = iterMp4Atoms(buf, oldUdta.start + oldUdta.headerSize, oldUdta.end);
    for (const c of udtaChildren) {
      if (c.type === 'meta') {
        const mKids = iterMp4Atoms(buf, c.start + c.headerSize + 4, c.end);
        const oldIlst = mKids.find((x) => x.type === 'ilst');
        if (oldIlst) {
          for (const item of iterMp4Atoms(buf, oldIlst.start + oldIlst.headerSize, oldIlst.end)) {
            if (!MANAGED_M4A_TYPES.has(item.type)) {
              preservedIlst.push(buf.subarray(item.start, item.end));
            }
          }
        }
      } else {
        preservedUdta.push(buf.subarray(c.start, c.end));
      }
    }
  }

  const newMetaBox = buildM4aIlstMetaBox(meta, preservedIlst);
  const newUdtaBox = makeMp4Box('udta', concatBytes([...preservedUdta, newMetaBox]));
  const newMoovParts: Uint8Array[] = [];
  for (const child of moovChildren) {
    if (child.type !== 'udta') {
      newMoovParts.push(buf.subarray(child.start, child.end));
    }
  }
  newMoovParts.push(newUdtaBox);
  const newMoov = makeMp4Box('moov', concatBytes(newMoovParts));

  // If moov precedes mdat, mdat shifts by delta bytes -> update stco/co64 inside moov
  if (mdat && moov.start < mdat.start) {
    const delta = newMoov.length - (moov.end - moov.start);
    adjustMp4ChunkOffsetsInPlace(newMoov, 8, newMoov.length, delta);
  }

  const beforeMoov = buf.subarray(0, moov.start);
  const afterMoov = buf.subarray(moov.end);
  return concatBytes([beforeMoov, newMoov, afterMoov]);
}

// ---------------- PUBLIC API ----------------
export function parseAudioMetadata(
  bytes: Uint8Array,
  filename: string
): AudioMetadata {
  const format = detectAudioCodec(filename, bytes);
  const writable =
    format === 'mp3' ||
    format === 'wav' ||
    format === 'flac' ||
    format === 'ogg' ||
    format === 'opus' ||
    format === 'm4a' ||
    format === 'aiff';
  const meta = createEmptyAudioMetadata(format, writable);
  if (!bytes || bytes.length === 0) return meta;

  try {
    if (format === 'mp3') {
      parseId3v2TagInto(bytes, 0, meta);
      parseId3v1TailInto(bytes, meta);
    } else if (format === 'wav') {
      parseWavMetadata(bytes, meta);
    } else if (format === 'flac') {
      parseFlacMetadata(bytes, meta);
    } else if (format === 'ogg' || format === 'opus') {
      parseOggMetadata(bytes, meta);
    } else if (format === 'm4a') {
      if (asciiAt(bytes, 0, 3) === 'ID3') {
        parseId3v2TagInto(bytes, 0, meta);
      } else {
        parseM4aMetadata(bytes, meta);
      }
    } else if (format === 'aiff') {
      parseAiffMetadata(bytes, meta);
    }
  } catch {
    // Return best partial metadata safely
  }

  return meta;
}

export function extractAudioCoverArt(
  bytes: Uint8Array,
  filename: string
): AudioCoverArt | null {
  const parsed = parseAudioMetadata(bytes, filename);
  return parsed.coverArt;
}

export function writeAudioMetadata(
  bytes: Uint8Array,
  filename: string,
  meta: AudioMetadata
): Uint8Array {
  const format = detectAudioCodec(filename, bytes);
  if (format === 'mp3' || (format === 'm4a' && asciiAt(bytes, 4, 4) !== 'ftyp')) {
    let audioStart = 0;
    while (audioStart + 10 <= bytes.length && asciiAt(bytes, audioStart, 3) === 'ID3') {
      const tagFlags = bytes[audioStart + 5];
      const size = readSyncSafe32(bytes, audioStart + 6);
      const footerLen = (tagFlags & 0x10) !== 0 ? 10 : 0;
      const nextOffset = Math.min(bytes.length, audioStart + 10 + size + footerLen);
      if (nextOffset <= audioStart) break;
      audioStart = nextOffset;
    }
    let audioEnd = bytes.length;
    if (audioEnd - audioStart >= 128 && asciiAt(bytes, audioEnd - 128, 3) === 'TAG') {
      audioEnd -= 128;
    }
    const audioPayload = bytes.subarray(audioStart, audioEnd);
    const id3Tag = buildId3v23Tag(meta);
    return concatBytes([id3Tag, audioPayload]);
  }
  if (format === 'wav') {
    return writeWavMetadata(bytes, meta);
  }
  if (format === 'aiff') {
    return writeAiffMetadata(bytes, meta);
  }
  if (format === 'flac') {
    return writeFlacMetadata(bytes, meta);
  }
  if (format === 'ogg' || format === 'opus') {
    return writeOggMetadata(bytes, meta);
  }
  if (format === 'm4a') {
    return writeM4aMetadata(bytes, meta);
  }
  throw new Error('Écriture binaire non supportée pour ce format audio.');
}
