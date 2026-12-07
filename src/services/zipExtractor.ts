export interface ZipFileEntry {
  path: string;
  bytes: Uint8Array;
}

async function inflateRawBytes(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('DecompressionStream non pris en charge sur cet appareil.');
  }
  const copy = new Uint8Array(compressed.byteLength);
  copy.set(compressed);
  const stream = new Blob([copy.buffer])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'));
  const buffer = await new Response(stream).arrayBuffer();
  return new Uint8Array(buffer);
}

function sanitizeZipPath(rawName: string): string | null {
  let normalized = rawName.replace(/\\/g, '/').trim();
  while (normalized.startsWith('./') || normalized.startsWith('/')) {
    if (normalized.startsWith('./')) normalized = normalized.slice(2);
    else normalized = normalized.slice(1);
  }
  if (!normalized || normalized.endsWith('/')) return null;
  const segments = normalized.split('/').filter((s) => Boolean(s) && s !== '.');
  if (segments.length === 0 || segments.some((s) => s === '..')) {
    return null;
  }
  return segments.join('/');
}

export async function extractZipArchive(zipBytes: Uint8Array): Promise<ZipFileEntry[]> {
  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  const decoder = new TextDecoder();

  // Locate End of Central Directory (EOCD) signature 0x06054b50
  const minOffset = Math.max(0, zipBytes.length - 65557);
  let eocdOffset = -1;
  for (let i = zipBytes.length - 22; i >= minOffset; i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Archive ZIP invalide (EOCD introuvable).');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);

  const results: ZipFileEntry[] = [];
  let cursor = cdOffset;

  for (let i = 0; i < totalEntries; i += 1) {
    if (cursor + 46 > zipBytes.length || view.getUint32(cursor, true) !== 0x02014b50) {
      throw new Error('En-tête ZIP corrompu.');
    }

    const compressionMethod = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const fileNameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);

    const rawName = decoder.decode(
      zipBytes.subarray(cursor + 46, cursor + 46 + fileNameLen)
    );
    cursor += 46 + fileNameLen + extraLen + commentLen;

    const safePath = sanitizeZipPath(rawName);
    if (!safePath) continue;

    if (
      localHeaderOffset + 30 > zipBytes.length ||
      view.getUint32(localHeaderOffset, true) !== 0x04034b50
    ) {
      throw new Error(`Entrée ZIP invalide : ${safePath}`);
    }

    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;

    if (dataEnd > zipBytes.length) {
      throw new Error(`Données ZIP tronquées : ${safePath}`);
    }

    const payload = zipBytes.subarray(dataStart, dataEnd);
    let fileBytes: Uint8Array;

    if (compressionMethod === 0) {
      fileBytes = new Uint8Array(payload);
    } else if (compressionMethod === 8) {
      fileBytes = await inflateRawBytes(payload);
    } else {
      throw new Error(`Méthode de compression ZIP non supportée (${compressionMethod}).`);
    }

    results.push({ path: safePath, bytes: fileBytes });
  }

  return results;
}
