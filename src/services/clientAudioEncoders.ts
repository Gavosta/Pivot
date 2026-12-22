import * as lamejs from '@breezystack/lamejs';
import { ArrayBufferTarget, Muxer } from 'mp4-muxer';

const Mp3EncoderCtor: typeof lamejs.Mp3Encoder =
  lamejs.Mp3Encoder ||
  (lamejs as unknown as { default?: { Mp3Encoder?: typeof lamejs.Mp3Encoder } }).default
    ?.Mp3Encoder ||
  lamejs.Mp3Encoder;

export interface LocalEncodedResult {
  bytes: Uint8Array;
  mimeType: string;
  actualSampleRate: number;
  note: string | null;
}

const VALID_MP3_RATES = [16000, 22050, 24000, 32000, 44100, 48000];
const VALID_AAC_RATES = [16000, 22050, 24000, 32000, 44100, 48000, 88200, 96000];

function snapSampleRate(target: number, allowed: number[]): number {
  let best = allowed[0];
  let bestDiff = Math.abs(target - best);
  for (const r of allowed) {
    const d = Math.abs(target - r);
    if (d < bestDiff) {
      bestDiff = d;
      best = r;
    }
  }
  return best;
}

function allocateMemoryAudioBuffer(
  numberOfChannels: number,
  length: number,
  sampleRate: number
): AudioBuffer {
  const ch = Math.max(1, Math.round(numberOfChannels));
  const len = Math.max(1, Math.round(length));
  const sr = Math.max(3000, Math.min(768000, Math.round(sampleRate)));
  if (typeof AudioBuffer === 'function') {
    try {
      return new AudioBuffer({ numberOfChannels: ch, length: len, sampleRate: sr });
    } catch {
      // Fallback for older WebViews
    }
  }
  const OfflineCtx =
    window.OfflineAudioContext ||
    (window as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext })
      .webkitOfflineAudioContext;
  return new OfflineCtx(ch, 1, sr).createBuffer(ch, len, sr);
}

/**
 * Resample & remix an AudioBuffer to targetSampleRate and targetChannels.
 * Uses linear interpolation so unusual sample rates like 42000 Hz work reliably
 * on every browser and Android WebView without throwing NotSupportedError.
 */
export function resampleAndRemixBuffer(
  source: AudioBuffer,
  targetSampleRate: number,
  targetChannels: number
): AudioBuffer {
  const outSr = Math.max(8000, Math.min(192000, Math.round(targetSampleRate || source.sampleRate)));
  const outCh = Math.max(1, Math.min(8, Math.round(targetChannels || source.numberOfChannels)));

  if (outSr === source.sampleRate && outCh === source.numberOfChannels) {
    return source;
  }

  const ratio = source.sampleRate / outSr;
  const outLength = Math.max(1, Math.round(source.length / ratio));
  const out = allocateMemoryAudioBuffer(outCh, outLength, outSr);

  const srcChCount = source.numberOfChannels;
  const srcChannels: Float32Array[] = [];
  for (let c = 0; c < srcChCount; c += 1) {
    srcChannels.push(source.getChannelData(c));
  }

  // Helper to read a remixed sample at integer source index
  const readSourceSample = (destCh: number, srcIdx: number): number => {
    if (srcChCount === outCh) {
      return srcChannels[destCh][srcIdx];
    }
    if (outCh === 1) {
      let sum = 0;
      for (let c = 0; c < srcChCount; c += 1) sum += srcChannels[c][srcIdx];
      return sum / srcChCount;
    }
    if (srcChCount === 1) {
      return srcChannels[0][srcIdx];
    }
    if (destCh < srcChCount) {
      return srcChannels[destCh][srcIdx];
    }
    // Upmix extra surround channels gracefully from L/R average
    return 0.5 * (srcChannels[0][srcIdx] + srcChannels[Math.min(1, srcChCount - 1)][srcIdx]);
  };

  for (let ch = 0; ch < outCh; ch += 1) {
    const dst = out.getChannelData(ch);
    if (outSr === source.sampleRate) {
      for (let i = 0; i < outLength; i += 1) {
        dst[i] = readSourceSample(ch, i);
      }
    } else {
      for (let i = 0; i < outLength; i += 1) {
        const pos = i * ratio;
        const idx = Math.min(source.length - 1, Math.floor(pos));
        const nextIdx = Math.min(source.length - 1, idx + 1);
        const frac = pos - idx;
        const s0 = readSourceSample(ch, idx);
        const s1 = readSourceSample(ch, nextIdx);
        dst[i] = s0 + (s1 - s0) * frac;
      }
    }
  }

  return out;
}

function floatToInt16(src: Float32Array): Int16Array {
  const out = new Int16Array(src.length);
  for (let i = 0; i < src.length; i += 1) {
    const s = Math.max(-1, Math.min(1, src[i]));
    out[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
  }
  return out;
}

/**
 * Pure-JS local MP3 encoder via @breezystack/lamejs. Works offline & in Android APKs.
 */
export function encodeMp3Locally(
  source: AudioBuffer,
  bitrateKbps: number,
  targetSampleRate: number,
  targetChannels: number
): LocalEncodedResult {
  const safeChannels = Math.min(2, Math.max(1, targetChannels));
  const actualRate = snapSampleRate(targetSampleRate || source.sampleRate, VALID_MP3_RATES);
  const prepared = resampleAndRemixBuffer(source, actualRate, safeChannels);

  const encoder = new Mp3EncoderCtor(safeChannels, actualRate, bitrateKbps || 192);
  const blockSize = 1152;
  const left = floatToInt16(prepared.getChannelData(0));
  const right = safeChannels === 2 ? floatToInt16(prepared.getChannelData(1)) : undefined;
  const chunks: Uint8Array[] = [];

  for (let i = 0; i < left.length; i += blockSize) {
    const lChunk = left.subarray(i, i + blockSize);
    const mp3buf =
      safeChannels === 2 && right
        ? encoder.encodeBuffer(lChunk, right.subarray(i, i + blockSize))
        : encoder.encodeBuffer(lChunk);
    if (mp3buf.length > 0) chunks.push(new Uint8Array(mp3buf));
  }
  const flushed = encoder.flush();
  if (flushed.length > 0) chunks.push(new Uint8Array(flushed));

  let totalLen = 0;
  for (const c of chunks) totalLen += c.byteLength;
  const bytes = new Uint8Array(totalLen);
  let offset = 0;
  for (const c of chunks) {
    bytes.set(c, offset);
    offset += c.byteLength;
  }

  const notes: string[] = [];
  if (actualRate !== targetSampleRate) {
    notes.push(`${targetSampleRate} Hz → ${actualRate} Hz`);
  }
  if (targetChannels > 2) {
    notes.push('MP3 limité à 2 canaux (stéréo)');
  }

  return {
    bytes,
    mimeType: 'audio/mpeg',
    actualSampleRate: actualRate,
    note: notes.length > 0 ? notes.join(' · ') : null,
  };
}

/**
 * Non-blocking pure-JS local MP3 encoder that yields periodically to the event loop
 * so Electron / mobile UI stays responsive and displays live progress.
 */
export async function encodeMp3LocallyAsync(
  source: AudioBuffer,
  bitrateKbps: number,
  targetSampleRate: number,
  targetChannels: number,
  onProgress?: (percent: number) => void
): Promise<LocalEncodedResult> {
  const safeChannels = Math.min(2, Math.max(1, targetChannels));
  const actualRate = snapSampleRate(targetSampleRate || source.sampleRate, VALID_MP3_RATES);
  const prepared = resampleAndRemixBuffer(source, actualRate, safeChannels);

  const encoder = new Mp3EncoderCtor(safeChannels, actualRate, bitrateKbps || 192);
  const blockSize = 1152;
  const left = floatToInt16(prepared.getChannelData(0));
  const right = safeChannels === 2 ? floatToInt16(prepared.getChannelData(1)) : undefined;
  const chunks: Uint8Array[] = [];
  const totalSamples = Math.max(1, left.length);

  let blocksSinceYield = 0;
  for (let i = 0; i < left.length; i += blockSize) {
    const lChunk = left.subarray(i, i + blockSize);
    const mp3buf =
      safeChannels === 2 && right
        ? encoder.encodeBuffer(lChunk, right.subarray(i, i + blockSize))
        : encoder.encodeBuffer(lChunk);
    if (mp3buf.length > 0) chunks.push(new Uint8Array(mp3buf));

    blocksSinceYield += 1;
    if (blocksSinceYield >= 32) {
      blocksSinceYield = 0;
      onProgress?.(Math.min(99, Math.round((i / totalSamples) * 100)));
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }
  const flushed = encoder.flush();
  if (flushed.length > 0) chunks.push(new Uint8Array(flushed));
  onProgress?.(100);

  let totalLen = 0;
  for (const c of chunks) totalLen += c.byteLength;
  const bytes = new Uint8Array(totalLen);
  let offset = 0;
  for (const c of chunks) {
    bytes.set(c, offset);
    offset += c.byteLength;
  }

  const notes: string[] = [];
  if (actualRate !== targetSampleRate) {
    notes.push(`${targetSampleRate} Hz → ${actualRate} Hz`);
  }
  if (targetChannels > 2) {
    notes.push('MP3 limité à 2 canaux (stéréo)');
  }

  return {
    bytes,
    mimeType: 'audio/mpeg',
    actualSampleRate: actualRate,
    note: notes.length > 0 ? notes.join(' · ') : null,
  };
}

// ---------- Pure-TS RFC 9639 Lossless FLAC Encoder ----------

const FLAC_CRC8_TABLE = new Uint8Array(256);
const FLAC_CRC16_TABLE = new Uint16Array(256);

(function initFlacCrcTables() {
  for (let i = 0; i < 256; i += 1) {
    let c8 = i;
    for (let b = 0; b < 8; b += 1) {
      c8 = (c8 & 0x80) !== 0 ? ((c8 << 1) ^ 0x07) & 0xff : (c8 << 1) & 0xff;
    }
    FLAC_CRC8_TABLE[i] = c8;

    let c16 = i << 8;
    for (let b = 0; b < 8; b += 1) {
      c16 = (c16 & 0x8000) !== 0 ? ((c16 << 1) ^ 0x8005) & 0xffff : (c16 << 1) & 0xffff;
    }
    FLAC_CRC16_TABLE[i] = c16;
  }
})();

function crc8Update(crc: number, byte: number): number {
  return FLAC_CRC8_TABLE[(crc ^ byte) & 0xff];
}

function crc16Update(crc: number, bytes: Uint8Array, start: number, end: number): number {
  let c = crc;
  for (let i = start; i < end; i += 1) {
    c = ((c << 8) ^ FLAC_CRC16_TABLE[((c >> 8) ^ bytes[i]) & 0xff]) & 0xffff;
  }
  return c;
}

class FlacBitWriter {
  private buf: number[] = [];
  private current = 0;
  private bits = 0;

  writeBits(val: number, count: number): void {
    let remaining = count;
    while (remaining > 0) {
      const take = Math.min(remaining, 8 - this.bits);
      const shift = remaining - take;
      const mask = (1 << take) - 1;
      const chunk = (val >>> shift) & mask;
      this.current = (this.current << take) | chunk;
      this.bits += take;
      remaining -= take;
      if (this.bits === 8) {
        this.buf.push(this.current & 0xff);
        this.current = 0;
        this.bits = 0;
      }
    }
  }

  writeSignedSample(val: number, bps: number): void {
    if (bps <= 24) {
      const mask = (1 << bps) - 1;
      this.writeBits(val & mask, bps);
    } else {
      // Safe fallback
      this.writeBits((val >>> 16) & 0xffff, 16);
      this.writeBits(val & 0xffff, bps - 16);
    }
  }

  alignZero(): void {
    if (this.bits > 0) {
      this.buf.push((this.current << (8 - this.bits)) & 0xff);
      this.current = 0;
      this.bits = 0;
    }
  }

  writeByte(byte: number): void {
    this.buf.push(byte & 0xff);
  }

  writeUtf8FrameNumber(n: number): void {
    if (n < 0x80) {
      this.writeByte(n);
    } else if (n < 0x800) {
      this.writeByte(0xc0 | (n >> 6));
      this.writeByte(0x80 | (n & 0x3f));
    } else if (n < 0x10000) {
      this.writeByte(0xe0 | (n >> 12));
      this.writeByte(0x80 | ((n >> 6) & 0x3f));
      this.writeByte(0x80 | (n & 0x3f));
    } else if (n < 0x200000) {
      this.writeByte(0xf0 | (n >> 18));
      this.writeByte(0x80 | ((n >> 12) & 0x3f));
      this.writeByte(0x80 | ((n >> 6) & 0x3f));
      this.writeByte(0x80 | (n & 0x3f));
    } else {
      this.writeByte(0xf8 | (n >> 24));
      this.writeByte(0x80 | ((n >> 18) & 0x3f));
      this.writeByte(0x80 | ((n >> 12) & 0x3f));
      this.writeByte(0x80 | ((n >> 6) & 0x3f));
      this.writeByte(0x80 | (n & 0x3f));
    }
  }

  toUint8Array(): Uint8Array {
    return Uint8Array.from(this.buf);
  }
}

function getFlacSampleRateCode(sr: number): { code: number; extraBits: number; extraVal: number } {
  switch (sr) {
    case 88200:
      return { code: 0x01, extraBits: 0, extraVal: 0 };
    case 176400:
      return { code: 0x02, extraBits: 0, extraVal: 0 };
    case 192000:
      return { code: 0x03, extraBits: 0, extraVal: 0 };
    case 8000:
      return { code: 0x04, extraBits: 0, extraVal: 0 };
    case 16000:
      return { code: 0x05, extraBits: 0, extraVal: 0 };
    case 22050:
      return { code: 0x06, extraBits: 0, extraVal: 0 };
    case 24000:
      return { code: 0x07, extraBits: 0, extraVal: 0 };
    case 32000:
      return { code: 0x08, extraBits: 0, extraVal: 0 };
    case 44100:
      return { code: 0x09, extraBits: 0, extraVal: 0 };
    case 48000:
      return { code: 0x0a, extraBits: 0, extraVal: 0 };
    case 96000:
      return { code: 0x0b, extraBits: 0, extraVal: 0 };
    default:
      if (sr % 1000 === 0 && sr / 1000 <= 255) {
        return { code: 0x0c, extraBits: 8, extraVal: sr / 1000 };
      }
      if (sr <= 65535) {
        return { code: 0x0d, extraBits: 16, extraVal: sr };
      }
      return { code: 0x0e, extraBits: 16, extraVal: Math.round(sr / 10) };
  }
}

function getFlacBpsCode(bps: number): number {
  if (bps === 16) return 0x04;
  if (bps === 24) return 0x06;
  return 0x00;
}

/**
 * Pure-TS lossless FLAC encoder (RFC 9639). Produces 100% standard playable .flac files
 * offline and inside Android APKs using CONSTANT / VERBATIM subframes with CRC-8 & CRC-16.
 */
export function encodeFlacLocally(
  source: AudioBuffer,
  targetSampleRate: number,
  targetChannels: number,
  bitDepth: 16 | 24 = 16
): LocalEncodedResult {
  const actualRate = Math.max(8000, Math.min(96000, Math.round(targetSampleRate || source.sampleRate)));
  const actualChannels = Math.max(1, Math.min(8, Math.round(targetChannels || source.numberOfChannels)));
  const prepared = resampleAndRemixBuffer(source, actualRate, actualChannels);

  const blockSize = 4096;
  const totalSamples = prepared.length;
  const bps = bitDepth === 24 ? 24 : 16;
  const scalePos = bps === 24 ? 0x7fffff : 0x7fff;
  const scaleNeg = bps === 24 ? 0x800000 : 0x8000;

  const channelArrays: Int32Array[] = [];
  for (let ch = 0; ch < actualChannels; ch += 1) {
    const f = prepared.getChannelData(ch);
    const ints = new Int32Array(f.length);
    for (let i = 0; i < f.length; i += 1) {
      const s = Math.max(-1, Math.min(1, f[i]));
      ints[i] = s < 0 ? Math.round(s * scaleNeg) : Math.round(s * scalePos);
    }
    channelArrays.push(ints);
  }

  const outParts: Uint8Array[] = [];

  // STREAMINFO block (4 bytes 'fLaC' + 4 bytes block header + 34 bytes streaminfo = 42 bytes)
  const header = new Uint8Array(42);
  header[0] = 0x66; // 'f'
  header[1] = 0x4c; // 'L'
  header[2] = 0x61; // 'a'
  header[3] = 0x43; // 'C'
  header[4] = 0x80; // isLast=1, type=0 (STREAMINFO)
  header[5] = 0x00;
  header[6] = 0x00;
  header[7] = 0x22; // length = 34 bytes

  const minBlock = Math.min(blockSize, totalSamples);
  header[8] = (minBlock >> 8) & 0xff;
  header[9] = minBlock & 0xff;
  header[10] = (blockSize >> 8) & 0xff;
  header[11] = blockSize & 0xff;
  // min/max frame size = 0 (unknown) -> bytes 12..17 are 0

  // 20-bit sample rate, 3-bit (channels-1), 5-bit (bps-1), 36-bit total samples
  header[18] = (actualRate >> 12) & 0xff;
  header[19] = (actualRate >> 4) & 0xff;
  header[20] = (((actualRate & 0x0f) << 4) | (((actualChannels - 1) & 0x07) << 1) | (((bps - 1) >> 4) & 0x01)) & 0xff;
  header[21] = ((((bps - 1) & 0x0f) << 4) | Math.floor(totalSamples / 0x100000000)) & 0xff;
  header[22] = (totalSamples >>> 24) & 0xff;
  header[23] = (totalSamples >>> 16) & 0xff;
  header[24] = (totalSamples >>> 8) & 0xff;
  header[25] = totalSamples & 0xff;
  // MD5 signature bytes 26..41 left zero (valid "unset" per RFC 9639)
  outParts.push(header);

  const srInfo = getFlacSampleRateCode(actualRate);
  const bpsCode = getFlacBpsCode(bps);

  let frameIndex = 0;
  for (let pos = 0; pos < totalSamples; pos += blockSize) {
    const nSamples = Math.min(blockSize, totalSamples - pos);
    const writer = new FlacBitWriter();

    // Sync code (14 bits: 0x3FFE) + reserved (1 bit: 0) + blocking strategy (1 bit: 1 variable)
    writer.writeBits(0xfff9, 16);

    // Block size code (4 bits) + sample rate code (4 bits)
    let bsCode = 0x07; // 16-bit (nSamples - 1)
    if (nSamples === 4096) bsCode = 0x0c;
    else if (nSamples === 2048) bsCode = 0x0b;
    else if (nSamples === 1024) bsCode = 0x0a;
    else if (nSamples === 512) bsCode = 0x09;
    else if (nSamples === 256) bsCode = 0x08;
    else if (nSamples <= 256) bsCode = 0x06; // 8-bit (nSamples - 1)

    writer.writeBits((bsCode << 4) | srInfo.code, 8);

    // Channel assignment (4 bits) + sample size code (3 bits) + reserved (1 bit: 0)
    writer.writeBits(((actualChannels - 1) << 4) | (bpsCode << 1), 8);

    // Variable blocking strategy uses UTF-8 sample number (or frame number for fixed)
    writer.writeUtf8FrameNumber(pos);

    if (bsCode === 0x06) {
      writer.writeByte(nSamples - 1);
    } else if (bsCode === 0x07) {
      writer.writeByte(((nSamples - 1) >> 8) & 0xff);
      writer.writeByte((nSamples - 1) & 0xff);
    }

    if (srInfo.extraBits === 8) {
      writer.writeByte(srInfo.extraVal);
    } else if (srInfo.extraBits === 16) {
      writer.writeByte((srInfo.extraVal >> 8) & 0xff);
      writer.writeByte(srInfo.extraVal & 0xff);
    }

    // Header CRC-8
    const headerBytes = writer.toUint8Array();
    let crc8 = 0;
    for (let i = 0; i < headerBytes.length; i += 1) {
      crc8 = crc8Update(crc8, headerBytes[i]);
    }
    writer.writeByte(crc8);

    // Subframes (CONSTANT when all samples equal, otherwise VERBATIM)
    for (let ch = 0; ch < actualChannels; ch += 1) {
      const chData = channelArrays[ch];
      const first = chData[pos];
      let isConst = true;
      for (let i = 1; i < nSamples; i += 1) {
        if (chData[pos + i] !== first) {
          isConst = false;
          break;
        }
      }
      if (isConst) {
        // padding (1 bit: 0) + subtype CONSTANT (6 bits: 000000) + wasted (1 bit: 0)
        writer.writeBits(0x00, 8);
        writer.writeSignedSample(first, bps);
      } else {
        // padding (1 bit: 0) + subtype VERBATIM (6 bits: 000001) + wasted (1 bit: 0)
        writer.writeBits(0x02, 8);
        for (let i = 0; i < nSamples; i += 1) {
          writer.writeSignedSample(chData[pos + i], bps);
        }
      }
    }

    writer.alignZero();
    const bodyWithoutFooter = writer.toUint8Array();
    const crc16 = crc16Update(0, bodyWithoutFooter, 0, bodyWithoutFooter.length);
    const frameBytes = new Uint8Array(bodyWithoutFooter.length + 2);
    frameBytes.set(bodyWithoutFooter, 0);
    frameBytes[bodyWithoutFooter.length] = (crc16 >> 8) & 0xff;
    frameBytes[bodyWithoutFooter.length + 1] = crc16 & 0xff;
    outParts.push(frameBytes);
    frameIndex += 1;
  }

  let totalBytes = 0;
  for (const p of outParts) totalBytes += p.byteLength;
  const result = new Uint8Array(totalBytes);
  let off = 0;
  for (const p of outParts) {
    result.set(p, off);
    off += p.byteLength;
  }

  void frameIndex;
  return {
    bytes: result,
    mimeType: 'audio/flac',
    actualSampleRate: actualRate,
    note: null,
  };
}

/**
 * Local MP4 / M4A (AAC-LC) encoder using WebCodecs AudioEncoder + mp4-muxer.
 * Works natively in modern Chrome, Edge, Electron, and Android System WebView.
 */
export async function encodeMp4AacLocally(
  source: AudioBuffer,
  bitrateKbps: number,
  targetSampleRate: number,
  targetChannels: number
): Promise<LocalEncodedResult> {
  if (typeof AudioEncoder === 'undefined' || typeof AudioData === 'undefined') {
    throw new Error(
      'Encodage MP4/AAC local non pris en charge par ce navigateur. Exportez en MP3, FLAC ou WAV.'
    );
  }

  const safeChannels = Math.min(2, Math.max(1, targetChannels));
  const actualRate = snapSampleRate(targetSampleRate || source.sampleRate, VALID_AAC_RATES);
  const prepared = resampleAndRemixBuffer(source, actualRate, safeChannels);

  const bitrate = Math.max(64000, Math.min(320000, (bitrateKbps || 192) * 1000));
  const config: AudioEncoderConfig = {
    codec: 'mp4a.40.2',
    numberOfChannels: safeChannels,
    sampleRate: actualRate,
    bitrate,
  };

  const support = await AudioEncoder.isConfigSupported(config);
  if (!support.supported) {
    throw new Error(
      'Encodage MP4/AAC indisponible sur cet appareil. Essayez MP3, FLAC ou WAV.'
    );
  }

  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    audio: {
      codec: 'aac',
      numberOfChannels: safeChannels,
      sampleRate: actualRate,
    },
    fastStart: 'in-memory',
  });

  let encodeError: Error | null = null;
  const encoder = new AudioEncoder({
    output: (chunk, meta) => {
      muxer.addAudioChunk(chunk, meta);
    },
    error: (err) => {
      encodeError = err instanceof Error ? err : new Error(String(err));
    },
  });

  encoder.configure(config);

  const chunkFrames = 1024;
  const totalFrames = prepared.length;
  for (let offset = 0; offset < totalFrames; offset += chunkFrames) {
    if (encodeError) throw encodeError;
    const count = Math.min(chunkFrames, totalFrames - offset);
    const planar = new Float32Array(count * safeChannels);
    for (let ch = 0; ch < safeChannels; ch += 1) {
      planar.set(prepared.getChannelData(ch).subarray(offset, offset + count), ch * count);
    }
    const timestampUs = Math.round((offset / actualRate) * 1_000_000);
    const audioData = new AudioData({
      format: 'f32-planar',
      sampleRate: actualRate,
      numberOfFrames: count,
      numberOfChannels: safeChannels,
      timestamp: timestampUs,
      data: planar,
    });
    encoder.encode(audioData);
    audioData.close();
  }

  await encoder.flush();
  encoder.close();
  if (encodeError) throw encodeError;

  muxer.finalize();
  const bytes = new Uint8Array(target.buffer);

  const notes: string[] = [];
  if (actualRate !== targetSampleRate) {
    notes.push(`${targetSampleRate} Hz → ${actualRate} Hz`);
  }
  if (targetChannels > 2) {
    notes.push('MP4 local limité à 2 canaux');
  }

  return {
    bytes,
    mimeType: 'audio/mp4',
    actualSampleRate: actualRate,
    note: notes.length > 0 ? notes.join(' · ') : null,
  };
}
