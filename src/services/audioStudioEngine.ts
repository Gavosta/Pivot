export type AudioExportFormat = 'mp3' | 'mp4' | 'wav' | 'flac';

export interface AudioProbeInfo {
  formatName: string;
  codec: string;
  sampleRate: number | null;
  channels: number | null;
  channelLayout: string;
  bitrateKbps: number | null;
  bitDepth: number | null;
  sampleFormat: string;
  duration: number | null;
}

export interface ServerAudioFile {
  id: string;
  name: string;
  size: number;
  mimeType: string;
  createdAt: number;
  modifiedAt: number;
}

export interface AudioCapabilities {
  ffmpeg: boolean;
  ffprobe: boolean;
  formats: AudioExportFormat[];
  bitrates: number[];
  sampleRates: number[];
  channels: number[];
}

export interface ChannelWaveformPeaks {
  min: Float32Array;
  max: Float32Array;
}

export const EXPORT_FORMATS: Array<{ id: AudioExportFormat; label: string; ext: string; lossy: boolean }> = [
  { id: 'mp3', label: 'MP3', ext: 'mp3', lossy: true },
  { id: 'mp4', label: 'MP4 (AAC)', ext: 'mp4', lossy: true },
  { id: 'wav', label: 'WAV (PCM)', ext: 'wav', lossy: false },
  { id: 'flac', label: 'FLAC (Sans perte)', ext: 'flac', lossy: false },
];

export const BITRATE_OPTIONS = [320, 256, 192, 160, 128, 96, 64] as const;

export const SAMPLE_RATE_OPTIONS = [
  { value: 96000, label: '96 000 Hz (Studio HD)' },
  { value: 88200, label: '88 200 Hz' },
  { value: 48000, label: '48 000 Hz (Vidéo / Pro)' },
  { value: 44100, label: '44 100 Hz (CD)' },
  { value: 42000, label: '42 000 Hz (WAV/FLAC)' },
  { value: 32000, label: '32 000 Hz' },
  { value: 22050, label: '22 050 Hz' },
  { value: 16000, label: '16 000 Hz (Voix)' },
] as const;

export const CHANNEL_OPTIONS = [
  { value: 1, label: 'Mono (1.0)' },
  { value: 2, label: 'Stéréo (2.0)' },
  { value: 3, label: '2.1' },
  { value: 6, label: '5.1 Surround' },
  { value: 8, label: '7.1 Surround' },
] as const;

export const WAV_DEPTH_OPTIONS = [
  { value: 16 as const, label: '16-bit PCM' },
  { value: 24 as const, label: '24-bit PCM' },
  { value: 32 as const, label: '32-bit Float' },
];

export function formatChannelLabel(channels: number | null | undefined): string {
  if (!channels) return 'Inconnu';
  if (channels === 1) return 'Mono';
  if (channels === 2) return 'Stéréo';
  if (channels === 3) return '2.1';
  if (channels === 6) return '5.1 Surround';
  if (channels === 8) return '7.1 Surround';
  return `${channels} canaux`;
}

export function formatTimecode(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00.000';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const ms = Math.floor((seconds % 1) * 1000);
  return `${mins}:${String(secs).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

export function formatRulerTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  if (seconds < 10 && seconds % 1 !== 0) {
    return `${mins}:${String(secs).padStart(2, '0')}.${Math.floor((seconds % 1) * 10)}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function replaceFileExtension(filename: string, ext: AudioExportFormat): string {
  const clean = filename.trim() || 'audio';
  const withoutExt = clean.replace(/\.[^.]+$/, '');
  return `${withoutExt || 'audio'}.${ext}`;
}

export function createAudioContext(): AudioContext {
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  return new Ctx();
}

export function createMemoryAudioBuffer(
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

export async function decodeAudioBytes(bytes: Uint8Array): Promise<AudioBuffer> {
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  const OfflineCtx =
    window.OfflineAudioContext ||
    (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
      .webkitOfflineAudioContext;
  if (OfflineCtx) {
    const offline = new OfflineCtx(1, 1, 44100);
    return offline.decodeAudioData(copy);
  }
  const ctx = createAudioContext();
  try {
    return await ctx.decodeAudioData(copy);
  } finally {
    void ctx.close().catch(() => {});
  }
}

export function cloneAudioBuffer(source: AudioBuffer): AudioBuffer {
  const cloned = createMemoryAudioBuffer(
    source.numberOfChannels,
    source.length,
    source.sampleRate
  );
  for (let ch = 0; ch < source.numberOfChannels; ch += 1) {
    cloned.getChannelData(ch).set(source.getChannelData(ch));
  }
  return cloned;
}

function getSampleRange(
  buffer: AudioBuffer,
  startSec?: number,
  endSec?: number
): { start: number; end: number } {
  const len = buffer.length;
  const start =
    startSec !== undefined && Number.isFinite(startSec)
      ? Math.max(0, Math.min(len - 1, Math.floor(startSec * buffer.sampleRate)))
      : 0;
  const end =
    endSec !== undefined && Number.isFinite(endSec) && endSec > (startSec ?? 0)
      ? Math.max(start + 1, Math.min(len, Math.floor(endSec * buffer.sampleRate)))
      : len;
  return { start, end };
}

export function applyGainToBuffer(
  source: AudioBuffer,
  gainDb: number,
  startSec?: number,
  endSec?: number
): AudioBuffer {
  const out = cloneAudioBuffer(source);
  const factor = Math.pow(10, gainDb / 20);
  const { start, end } = getSampleRange(out, startSec, endSec);
  for (let ch = 0; ch < out.numberOfChannels; ch += 1) {
    const data = out.getChannelData(ch);
    for (let i = start; i < end; i += 1) {
      data[i] = Math.max(-1, Math.min(1, data[i] * factor));
    }
  }
  return out;
}

export function measurePeakAmplitude(
  source: AudioBuffer,
  startSec?: number,
  endSec?: number
): number {
  const { start, end } = getSampleRange(source, startSec, endSec);
  let peak = 0;
  for (let ch = 0; ch < source.numberOfChannels; ch += 1) {
    const data = source.getChannelData(ch);
    for (let i = start; i < end; i += 1) {
      const abs = Math.abs(data[i]);
      if (abs > peak) peak = abs;
    }
  }
  return peak;
}

export function normalizeBuffer(
  source: AudioBuffer,
  targetDb = -0.1,
  startSec?: number,
  endSec?: number
): { buffer: AudioBuffer; appliedDb: number } {
  const peak = measurePeakAmplitude(source, startSec, endSec);
  if (peak < 1e-6) {
    return { buffer: cloneAudioBuffer(source), appliedDb: 0 };
  }
  const targetLinear = Math.pow(10, targetDb / 20);
  const factor = targetLinear / peak;
  const appliedDb = 20 * Math.log10(factor);
  const out = cloneAudioBuffer(source);
  const { start, end } = getSampleRange(out, startSec, endSec);
  for (let ch = 0; ch < out.numberOfChannels; ch += 1) {
    const data = out.getChannelData(ch);
    for (let i = start; i < end; i += 1) {
      data[i] = Math.max(-1, Math.min(1, data[i] * factor));
    }
  }
  return { buffer: out, appliedDb };
}

export function silenceBufferRegion(
  source: AudioBuffer,
  startSec: number,
  endSec: number
): AudioBuffer {
  const out = cloneAudioBuffer(source);
  const { start, end } = getSampleRange(out, startSec, endSec);
  for (let ch = 0; ch < out.numberOfChannels; ch += 1) {
    out.getChannelData(ch).fill(0, start, end);
  }
  return out;
}

export function fadeBufferRegion(
  source: AudioBuffer,
  direction: 'in' | 'out',
  startSec: number,
  endSec: number
): AudioBuffer {
  const out = cloneAudioBuffer(source);
  const { start, end } = getSampleRange(out, startSec, endSec);
  const span = Math.max(1, end - start);
  for (let ch = 0; ch < out.numberOfChannels; ch += 1) {
    const data = out.getChannelData(ch);
    for (let i = start; i < end; i += 1) {
      const ratio = (i - start) / span;
      const gain = direction === 'in' ? ratio : 1 - ratio;
      data[i] *= gain;
    }
  }
  return out;
}

export function reverseBufferRegion(
  source: AudioBuffer,
  startSec?: number,
  endSec?: number
): AudioBuffer {
  const out = cloneAudioBuffer(source);
  const { start, end } = getSampleRange(out, startSec, endSec);
  for (let ch = 0; ch < out.numberOfChannels; ch += 1) {
    const data = out.getChannelData(ch);
    let left = start;
    let right = end - 1;
    while (left < right) {
      const tmp = data[left];
      data[left] = data[right];
      data[right] = tmp;
      left += 1;
      right -= 1;
    }
  }
  return out;
}

export function trimBufferToRange(
  source: AudioBuffer,
  startSec: number,
  endSec: number
): AudioBuffer {
  const { start, end } = getSampleRange(source, startSec, endSec);
  const nextLen = Math.max(1, end - start);
  const out = createMemoryAudioBuffer(source.numberOfChannels, nextLen, source.sampleRate);
  for (let ch = 0; ch < source.numberOfChannels; ch += 1) {
    out.getChannelData(ch).set(source.getChannelData(ch).subarray(start, end));
  }
  return out;
}

export function cutBufferRange(
  source: AudioBuffer,
  startSec: number,
  endSec: number
): AudioBuffer {
  const { start, end } = getSampleRange(source, startSec, endSec);
  const removedLen = end - start;
  const nextLen = source.length - removedLen;
  if (nextLen <= 0) {
    throw new Error('Impossible de supprimer la totalité de la piste.');
  }
  const out = createMemoryAudioBuffer(source.numberOfChannels, nextLen, source.sampleRate);
  for (let ch = 0; ch < source.numberOfChannels; ch += 1) {
    const src = source.getChannelData(ch);
    const dst = out.getChannelData(ch);
    dst.set(src.subarray(0, start), 0);
    dst.set(src.subarray(end), start);
  }
  return out;
}

export function extractBufferRange(
  source: AudioBuffer,
  startSec: number,
  endSec: number
): AudioBuffer {
  return trimBufferToRange(source, startSec, endSec);
}

export function insertBufferAt(
  target: AudioBuffer,
  clip: AudioBuffer,
  insertSec: number
): AudioBuffer {
  const sampleRate = target.sampleRate;
  const clampedSec = Math.max(0, Math.min(target.duration, insertSec));
  const insertFrame = Math.floor(clampedSec * sampleRate);

  const ratio = clip.sampleRate / sampleRate;
  const clipFrames = Math.max(1, Math.round(clip.length / ratio));
  const nextLen = target.length + clipFrames;
  const outChannels = target.numberOfChannels;

  const out = createMemoryAudioBuffer(outChannels, nextLen, sampleRate);

  for (let ch = 0; ch < outChannels; ch += 1) {
    const tgtData = target.getChannelData(ch);
    const clipData = clip.getChannelData(Math.min(ch, clip.numberOfChannels - 1));
    const dst = out.getChannelData(ch);

    dst.set(tgtData.subarray(0, insertFrame), 0);

    if (clip.sampleRate === sampleRate) {
      dst.set(clipData, insertFrame);
    } else {
      for (let i = 0; i < clipFrames; i += 1) {
        const srcPos = i * ratio;
        const idx = Math.floor(srcPos);
        const frac = srcPos - idx;
        const s0 = clipData[Math.min(idx, clipData.length - 1)] ?? 0;
        const s1 = clipData[Math.min(idx + 1, clipData.length - 1)] ?? s0;
        dst[insertFrame + i] = s0 + (s1 - s0) * frac;
      }
    }

    dst.set(tgtData.subarray(insertFrame), insertFrame + clipFrames);
  }

  return out;
}

interface ChannelPeakPyramid {
  l1Block: number;
  l1Min: Float32Array;
  l1Max: Float32Array;
  l2Block: number;
  l2Min: Float32Array;
  l2Max: Float32Array;
}

const PEAK_L1_BLOCK = 256;
const PEAK_L2_FACTOR = 16; // 4096 samples per L2 bucket
const peakPyramidCache = new WeakMap<AudioBuffer, Array<ChannelPeakPyramid | undefined>>();

function getOrBuildChannelPyramid(
  buffer: AudioBuffer,
  channelIndex: number
): ChannelPeakPyramid {
  const chIdx = Math.min(Math.max(0, channelIndex), buffer.numberOfChannels - 1);
  let channels = peakPyramidCache.get(buffer);
  if (!channels) {
    channels = new Array(buffer.numberOfChannels);
    peakPyramidCache.set(buffer, channels);
  }
  const cached = channels[chIdx];
  if (cached) return cached;

  const data = buffer.getChannelData(chIdx);
  const len = data.length;
  const l1Count = Math.max(1, Math.ceil(len / PEAK_L1_BLOCK));
  const l1Min = new Float32Array(l1Count);
  const l1Max = new Float32Array(l1Count);

  for (let b = 0; b < l1Count; b += 1) {
    const s0 = b * PEAK_L1_BLOCK;
    const s1 = Math.min(len, s0 + PEAK_L1_BLOCK);
    let mn = 0;
    let mx = 0;
    for (let j = s0; j < s1; j += 1) {
      const v = data[j];
      if (v < mn) mn = v;
      if (v > mx) mx = v;
    }
    l1Min[b] = mn;
    l1Max[b] = mx;
  }

  const l2Block = PEAK_L1_BLOCK * PEAK_L2_FACTOR;
  const l2Count = Math.max(1, Math.ceil(l1Count / PEAK_L2_FACTOR));
  const l2Min = new Float32Array(l2Count);
  const l2Max = new Float32Array(l2Count);

  for (let b = 0; b < l2Count; b += 1) {
    const i0 = b * PEAK_L2_FACTOR;
    const i1 = Math.min(l1Count, i0 + PEAK_L2_FACTOR);
    let mn = 0;
    let mx = 0;
    for (let i = i0; i < i1; i += 1) {
      if (l1Min[i] < mn) mn = l1Min[i];
      if (l1Max[i] > mx) mx = l1Max[i];
    }
    l2Min[b] = mn;
    l2Max[b] = mx;
  }

  const pyramid: ChannelPeakPyramid = {
    l1Block: PEAK_L1_BLOCK,
    l1Min,
    l1Max,
    l2Block,
    l2Min,
    l2Max,
  };
  channels[chIdx] = pyramid;
  return pyramid;
}

export function measurePeakAmplitudeFast(
  source: AudioBuffer,
  startSec?: number,
  endSec?: number
): number {
  const { start, end } = getSampleRange(source, startSec, endSec);
  const span = end - start;
  if (span <= 0) return 0;

  let peak = 0;
  for (let ch = 0; ch < source.numberOfChannels; ch += 1) {
    if (span < PEAK_L1_BLOCK * 4) {
      const data = source.getChannelData(ch);
      for (let i = start; i < end; i += 1) {
        const abs = Math.abs(data[i]);
        if (abs > peak) peak = abs;
      }
      continue;
    }
    const pyr = getOrBuildChannelPyramid(source, ch);
    const useL2 = span >= pyr.l2Block * 8;
    const block = useL2 ? pyr.l2Block : pyr.l1Block;
    const mnArr = useL2 ? pyr.l2Min : pyr.l1Min;
    const mxArr = useL2 ? pyr.l2Max : pyr.l1Max;
    const b0 = Math.max(0, Math.floor(start / block));
    const b1 = Math.min(mnArr.length, Math.ceil(end / block));
    for (let b = b0; b < b1; b += 1) {
      const a0 = -mnArr[b];
      const a1 = mxArr[b];
      if (a0 > peak) peak = a0;
      if (a1 > peak) peak = a1;
    }
  }
  return peak;
}

export function computeChannelPeaks(
  buffer: AudioBuffer,
  channelIndex: number,
  viewStartSec: number,
  viewEndSec: number,
  columns: number
): ChannelWaveformPeaks {
  const chIdx = Math.min(Math.max(0, channelIndex), buffer.numberOfChannels - 1);
  const safeCols = Math.max(16, Math.floor(columns));
  const minArr = new Float32Array(safeCols);
  const maxArr = new Float32Array(safeCols);

  const startSample = Math.max(0, Math.floor(viewStartSec * buffer.sampleRate));
  const endSample = Math.min(buffer.length, Math.ceil(viewEndSec * buffer.sampleRate));
  const total = Math.max(1, endSample - startSample);
  const samplesPerCol = total / safeCols;

  // Use cached multi-resolution pyramid when zoomed out so panning/zooming is O(width) and shimmer-free.
  if (samplesPerCol >= PEAK_L1_BLOCK * 1.5) {
    const pyr = getOrBuildChannelPyramid(buffer, chIdx);
    const useL2 = samplesPerCol >= pyr.l2Block * 1.5;
    const block = useL2 ? pyr.l2Block : pyr.l1Block;
    const srcMin = useL2 ? pyr.l2Min : pyr.l1Min;
    const srcMax = useL2 ? pyr.l2Max : pyr.l1Max;
    const maxBucket = srcMin.length - 1;

    for (let i = 0; i < safeCols; i += 1) {
      const s0 = startSample + i * samplesPerCol;
      const s1 = startSample + (i + 1) * samplesPerCol;
      const b0 = Math.max(0, Math.min(maxBucket, Math.floor(s0 / block)));
      const b1 = Math.max(b0, Math.min(maxBucket, Math.floor((s1 - 1) / block)));
      let mn = 0;
      let mx = 0;
      for (let b = b0; b <= b1; b += 1) {
        if (srcMin[b] < mn) mn = srcMin[b];
        if (srcMax[b] > mx) mx = srcMax[b];
      }
      minArr[i] = mn;
      maxArr[i] = mx;
    }
    return { min: minArr, max: maxArr };
  }

  const data = buffer.getChannelData(chIdx);
  for (let i = 0; i < safeCols; i += 1) {
    const s0 = startSample + Math.floor(i * samplesPerCol);
    const s1 = Math.min(
      endSample,
      Math.max(s0 + 1, startSample + Math.floor((i + 1) * samplesPerCol))
    );
    let mn = 0;
    let mx = 0;
    for (let j = s0; j < s1; j += 1) {
      const v = data[j];
      if (v < mn) mn = v;
      if (v > mx) mx = v;
    }
    minArr[i] = mn;
    maxArr[i] = mx;
  }

  return { min: minArr, max: maxArr };
}

export function encodeAudioBufferToWav(
  buffer: AudioBuffer,
  bitDepth: 16 | 24 | 32 = 16
): Uint8Array {
  const numChannels = buffer.numberOfChannels;
  const sampleRate = buffer.sampleRate;
  const bytesPerSample = bitDepth / 8;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = buffer.length * blockAlign;
  const arrayBuffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(arrayBuffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, bitDepth === 32 ? 3 : 1, true); // 3 = IEEE float, 1 = PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);

  const channels: Float32Array[] = [];
  for (let ch = 0; ch < numChannels; ch += 1) {
    channels.push(buffer.getChannelData(ch));
  }

  let offset = 44;
  for (let i = 0; i < buffer.length; i += 1) {
    for (let ch = 0; ch < numChannels; ch += 1) {
      const sample = Math.max(-1, Math.min(1, channels[ch][i]));
      if (bitDepth === 16) {
        view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
        offset += 2;
      } else if (bitDepth === 24) {
        const val = Math.round(sample < 0 ? sample * 0x800000 : sample * 0x7fffff);
        view.setUint8(offset, val & 0xff);
        view.setUint8(offset + 1, (val >> 8) & 0xff);
        view.setUint8(offset + 2, (val >> 16) & 0xff);
        offset += 3;
      } else {
        view.setFloat32(offset, sample, true);
        offset += 4;
      }
    }
  }

  return new Uint8Array(arrayBuffer);
}

export async function fetchAudioCapabilities(): Promise<AudioCapabilities | null> {
  try {
    const res = await fetch('/api/audio/capabilities', { cache: 'no-store' });
    if (!res.ok) return null;
    return (await res.json()) as AudioCapabilities;
  } catch {
    return null;
  }
}

export async function probeAudioBytesOnServer(bytes: Uint8Array): Promise<AudioProbeInfo | null> {
  try {
    const body = new Blob([new Uint8Array(bytes)], { type: 'application/octet-stream' });
    const res = await fetch('/api/audio/probe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body,
    });
    if (!res.ok) return null;
    return (await res.json()) as AudioProbeInfo;
  } catch {
    return null;
  }
}

export async function convertAudioOnServer(params: {
  sourceBytes: Uint8Array;
  filename: string;
  format: AudioExportFormat;
  bitrateKbps: number;
  sampleRate: number;
  channels: number;
  wavBitDepth: 16 | 24 | 32;
  gainDb?: number;
  trimStart?: number;
  trimEnd?: number;
  fadeInSec?: number;
  fadeOutSec?: number;
  duration?: number;
}): Promise<{
  bytes: Uint8Array;
  filename: string;
  mimeType: string;
  actualSampleRate: number;
  note: string | null;
}> {
  const qs = new URLSearchParams({
    filename: params.filename,
    format: params.format,
    bitrate: String(params.bitrateKbps),
    sampleRate: String(params.sampleRate),
    channels: String(params.channels),
    wavBitDepth: String(params.wavBitDepth),
    gainDb: String(params.gainDb ?? 0),
  });
  if (params.trimStart !== undefined && params.trimEnd !== undefined && params.trimEnd > params.trimStart) {
    qs.set('trimStart', String(params.trimStart));
    qs.set('trimEnd', String(params.trimEnd));
  }
  if (params.fadeInSec && params.fadeInSec > 0) qs.set('fadeInSec', String(params.fadeInSec));
  if (params.fadeOutSec && params.fadeOutSec > 0) qs.set('fadeOutSec', String(params.fadeOutSec));
  if (params.duration && params.duration > 0) qs.set('duration', String(params.duration));

  const body = new Blob([new Uint8Array(params.sourceBytes)], {
    type: 'application/octet-stream',
  });
  const res = await fetch(`/api/audio/convert?${qs.toString()}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body,
  });

  if (!res.ok) {
    const errPayload = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errPayload.error || 'Échec de la conversion audio sur le serveur.');
  }

  const bytes = new Uint8Array(await res.arrayBuffer());
  const rawName = res.headers.get('X-Output-Filename');
  const noteRaw = res.headers.get('X-Audio-Note');
  const actualSampleRate = Number(res.headers.get('X-Actual-Sample-Rate') || params.sampleRate);

  return {
    bytes,
    filename: rawName ? decodeURIComponent(rawName) : replaceFileExtension(params.filename, params.format),
    mimeType: res.headers.get('Content-Type') || 'application/octet-stream',
    actualSampleRate: Number.isFinite(actualSampleRate) ? actualSampleRate : params.sampleRate,
    note: noteRaw ? decodeURIComponent(noteRaw) : null,
  };
}

export async function listServerAudioFiles(): Promise<ServerAudioFile[]> {
  const res = await fetch('/api/audio/server-files', { cache: 'no-store' });
  if (!res.ok) return [];
  const data = (await res.json()) as { files?: ServerAudioFile[] };
  return Array.isArray(data.files) ? data.files : [];
}

export async function fetchServerAudioBytes(id: string): Promise<Uint8Array> {
  const res = await fetch(`/api/audio/server-files/${encodeURIComponent(id)}`, {
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new Error('Impossible de télécharger la piste depuis le serveur.');
  }
  return new Uint8Array(await res.arrayBuffer());
}

export async function uploadServerAudioFile(
  name: string,
  bytes: Uint8Array
): Promise<ServerAudioFile> {
  const res = await fetch(
    `/api/audio/server-files?name=${encodeURIComponent(name)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: new Blob([new Uint8Array(bytes)], { type: 'application/octet-stream' }),
    }
  );
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Échec de l’envoi sur le serveur.');
  }
  const data = (await res.json()) as { file: ServerAudioFile };
  return data.file;
}

export async function replaceServerAudioFile(
  id: string,
  name: string,
  bytes: Uint8Array
): Promise<ServerAudioFile> {
  const res = await fetch(
    `/api/audio/server-files/${encodeURIComponent(id)}?name=${encodeURIComponent(name)}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: new Blob([new Uint8Array(bytes)], { type: 'application/octet-stream' }),
    }
  );
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Échec du remplacement sur le serveur.');
  }
  const data = (await res.json()) as { file: ServerAudioFile };
  return data.file;
}

export async function deleteServerAudioFile(id: string): Promise<void> {
  const res = await fetch(`/api/audio/server-files/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Échec de la suppression sur le serveur.');
  }
}

export function triggerBrowserDownload(bytes: Uint8Array, filename: string, mimeType: string): void {
  const blob = new Blob([new Uint8Array(bytes)], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
