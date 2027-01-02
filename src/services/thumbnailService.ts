import { Capacitor } from '@capacitor/core';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { FileEntry, FileKind } from '../types/files';
import {
  base64ToUint8,
  getFileBlob,
  getNativeMediaUrl,
} from './fileStore';
import { parseWordDocumentToHtml } from './docEngine';
import { extractAudioCoverArt } from './audioMetadataEngine';
import { PivotDeviceSync } from './pivotDevicePlugin';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface ThumbnailData {
  kind: 'image-url' | 'doc-snippet';
  url?: string;
  title?: string;
  lines?: string[];
  formatBadge?: string;
}

const MAX_CACHE_ENTRIES = 450;
const MAX_REMOTE_CACHE_ENTRIES = 450;
const MAX_CONCURRENT_HEAVY = 3;

const cache = new Map<string, ThumbnailData>();
const remoteCache = new Map<string, ThumbnailData>();
const inflight = new Map<string, Promise<ThumbnailData | null>>();

let activeHeavyTasks = 0;
const heavyQueue: Array<() => void> = [];

function runWithSemaphore<T>(fn: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const start = () => {
      activeHeavyTasks += 1;
      fn()
        .then(resolve, reject)
        .finally(() => {
          activeHeavyTasks = Math.max(0, activeHeavyTasks - 1);
          const next = heavyQueue.shift();
          if (next) next();
        });
    };
    if (activeHeavyTasks < MAX_CONCURRENT_HEAVY) {
      start();
    } else {
      heavyQueue.push(start);
    }
  });
}

function getCacheKey(entry: FileEntry): string {
  return `${entry.id}:${entry.modifiedAt}:${entry.size || 0}`;
}

function evictOverflow(map: Map<string, ThumbnailData>, maxSize: number): void {
  while (map.size > maxSize) {
    const oldestKey = map.keys().next().value;
    if (!oldestKey) break;
    const evicted = map.get(oldestKey);
    map.delete(oldestKey);
    if (evicted?.url && evicted.url.startsWith('blob:')) {
      try {
        URL.revokeObjectURL(evicted.url);
      } catch {
        // Ignore invalid blob URL cleanup
      }
    }
  }
}

function setCachedThumbnail(key: string, value: ThumbnailData): void {
  if (cache.has(key)) {
    cache.delete(key);
  }
  cache.set(key, value);
  evictOverflow(cache, MAX_CACHE_ENTRIES);
}

export function getCachedThumbnailSync(entry: FileEntry): ThumbnailData | null {
  const key = getCacheKey(entry);
  const hit = cache.get(key);
  if (!hit) return null;
  cache.delete(key);
  cache.set(key, hit);
  return hit;
}

export function invalidateThumbnailCache(entryId: string): void {
  const prefix = `${entryId}:`;
  for (const k of Array.from(cache.keys())) {
    if (k.startsWith(prefix)) {
      const evicted = cache.get(k);
      cache.delete(k);
      if (evicted?.url && evicted.url.startsWith('blob:')) {
        try {
          URL.revokeObjectURL(evicted.url);
        } catch {
          // Ignore
        }
      }
    }
  }
}

export function getThumbnailCacheStats(): { count: number; estimatedBytes: number } {
  let count = 0;
  let estimatedBytes = 0;
  const estimate = (item: ThumbnailData) => {
    count += 1;
    if (item.url) {
      estimatedBytes += item.url.startsWith('data:') ? item.url.length : 16 * 1024;
    }
    if (item.lines) {
      estimatedBytes += item.lines.join('').length * 2;
    }
    if (item.title) {
      estimatedBytes += item.title.length * 2;
    }
  };
  for (const item of cache.values()) estimate(item);
  for (const item of remoteCache.values()) estimate(item);
  return { count, estimatedBytes };
}

export function clearThumbnailCache(): { clearedCount: number; freedBytes: number } {
  const stats = getThumbnailCacheStats();
  const clearMap = (map: Map<string, ThumbnailData>) => {
    for (const item of map.values()) {
      if (item.url && item.url.startsWith('blob:')) {
        try {
          URL.revokeObjectURL(item.url);
        } catch {
          // Ignore invalid blob URL cleanup
        }
      }
    }
    map.clear();
  };
  clearMap(cache);
  clearMap(remoteCache);
  return { clearedCount: stats.count, freedBytes: stats.estimatedBytes };
}

export function getCachedRemoteThumbnailSync(key: string): ThumbnailData | null {
  const hit = remoteCache.get(key);
  if (!hit) return null;
  remoteCache.delete(key);
  remoteCache.set(key, hit);
  return hit;
}

export function setCachedRemoteThumbnail(key: string, value: ThumbnailData): void {
  if (remoteCache.has(key)) {
    remoteCache.delete(key);
  }
  remoteCache.set(key, value);
  evictOverflow(remoteCache, MAX_REMOTE_CACHE_ENTRIES);
}

const TEXT_PREVIEW_EXTENSIONS = new Set([
  'txt',
  'md',
  'markdown',
  'csv',
  'tsv',
  'json',
  'xml',
  'html',
  'htm',
  'css',
  'scss',
  'js',
  'mjs',
  'cjs',
  'ts',
  'tsx',
  'jsx',
  'py',
  'java',
  'c',
  'cpp',
  'h',
  'hpp',
  'cs',
  'go',
  'rs',
  'php',
  'rb',
  'sh',
  'bat',
  'cmd',
  'ps1',
  'ini',
  'conf',
  'cfg',
  'yaml',
  'yml',
  'toml',
  'log',
  'srt',
  'vtt',
  'sql',
  'env',
  'rtf',
  'tex',
]);

export function getFileExtensionLower(name: string): string {
  const clean = (name || '').trim().toLowerCase();
  const dot = clean.lastIndexOf('.');
  if (dot <= 0 || dot >= clean.length - 1) return '';
  return clean.slice(dot + 1);
}

export function isReadableTextFilename(name: string): boolean {
  const ext = getFileExtensionLower(name);
  return TEXT_PREVIEW_EXTENSIONS.has(ext);
}

async function generateImageThumbnailFromBytes(
  bytes: Uint8Array,
  mimeType: string,
  filename: string
): Promise<ThumbnailData | null> {
  const ext = getFileExtensionLower(filename);
  const resolvedMime =
    mimeType && mimeType.startsWith('image/')
      ? mimeType
      : ext === 'png'
      ? 'image/png'
      : ext === 'webp'
      ? 'image/webp'
      : ext === 'gif'
      ? 'image/gif'
      : ext === 'svg'
      ? 'image/svg+xml'
      : 'image/jpeg';

  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: resolvedMime });
  const rawUrl = URL.createObjectURL(blob);

  // Keep animated GIFs, SVGs, or already small images directly as blob URL
  if (
    resolvedMime === 'image/gif' ||
    resolvedMime === 'image/svg+xml' ||
    bytes.byteLength <= 180_000
  ) {
    return { kind: 'image-url', url: rawUrl };
  }

  // Downscale larger photos so scrolling folders of hundreds of images uses minimal RAM
  return new Promise<ThumbnailData | null>((resolve) => {
    const img = new Image();
    const timer = window.setTimeout(() => {
      resolve({ kind: 'image-url', url: rawUrl });
    }, 3500);

    img.onload = () => {
      window.clearTimeout(timer);
      try {
        const maxSide = 360;
        const w = img.naturalWidth || 300;
        const h = img.naturalHeight || 300;
        if (w <= maxSide && h <= maxSide) {
          resolve({ kind: 'image-url', url: rawUrl });
          return;
        }
        const scale = Math.min(maxSide / w, maxSide / h);
        const targetW = Math.max(48, Math.round(w * scale));
        const targetH = Math.max(48, Math.round(h * scale));
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({ kind: 'image-url', url: rawUrl });
          return;
        }
        ctx.drawImage(img, 0, 0, targetW, targetH);
        const compressedUrl = canvas.toDataURL('image/jpeg', 0.8);
        canvas.width = 0;
        canvas.height = 0;
        URL.revokeObjectURL(rawUrl);
        resolve({ kind: 'image-url', url: compressedUrl });
      } catch {
        resolve({ kind: 'image-url', url: rawUrl });
      }
    };

    img.onerror = () => {
      window.clearTimeout(timer);
      URL.revokeObjectURL(rawUrl);
      resolve(null);
    };

    img.src = rawUrl;
  });
}

export async function generatePdfThumbnail(
  bytes: Uint8Array
): Promise<ThumbnailData | null> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const loadingTask = pdfjsLib.getDocument({ data: copy });
  const canvas = document.createElement('canvas');
  try {
    const proxy = await loadingTask.promise;
    const page = await proxy.getPage(1);
    const baseVp = page.getViewport({ scale: 1 });
    const targetWidth = 280;
    const scale = targetWidth / baseVp.width;
    const viewport = page.getViewport({ scale });

    canvas.width = Math.max(120, Math.floor(viewport.width));
    canvas.height = Math.max(160, Math.floor(viewport.height));

    await page.render({
      canvas,
      viewport,
      annotationMode: pdfjsLib.AnnotationMode.ENABLE,
    }).promise;

    const url = canvas.toDataURL('image/jpeg', 0.8);
    return { kind: 'image-url', url };
  } catch {
    return null;
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    loadingTask.destroy().catch(() => {});
  }
}

export async function generateVideoThumbnailFromUrl(
  videoUrl: string,
  revokeOnDone: boolean
): Promise<ThumbnailData | null> {
  return new Promise<ThumbnailData | null>((resolve) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;
    video.src = videoUrl;

    let settled = false;
    const cleanup = (result: ThumbnailData | null) => {
      if (settled) return;
      settled = true;
      if (revokeOnDone) {
        URL.revokeObjectURL(videoUrl);
      }
      video.removeAttribute('src');
      video.load();
      resolve(result);
    };

    const timeout = setTimeout(() => cleanup(null), 4500);

    video.onloadedmetadata = () => {
      const seekTime =
        Number.isFinite(video.duration) && video.duration > 0.4
          ? Math.min(1, video.duration * 0.2)
          : 0.05;
      try {
        video.currentTime = seekTime;
      } catch {
        clearTimeout(timeout);
        cleanup(null);
      }
    };

    video.onseeked = () => {
      clearTimeout(timeout);
      const canvas = document.createElement('canvas');
      try {
        const w = Math.max(160, Math.min(360, video.videoWidth || 300));
        const ratio =
          video.videoWidth && video.videoHeight
            ? video.videoHeight / video.videoWidth
            : 9 / 16;
        const h = Math.max(90, Math.round(w * ratio));
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          cleanup(null);
          return;
        }
        ctx.drawImage(video, 0, 0, w, h);
        const url = canvas.toDataURL('image/jpeg', 0.78);
        cleanup({ kind: 'image-url', url });
      } catch {
        cleanup(null);
      } finally {
        canvas.width = 0;
        canvas.height = 0;
      }
    };

    video.onerror = () => {
      clearTimeout(timeout);
      cleanup(null);
    };
  });
}

export async function generateVideoThumbnail(
  bytes: Uint8Array,
  mimeType: string
): Promise<ThumbnailData | null> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: mimeType || 'video/mp4' });
  const objectUrl = URL.createObjectURL(blob);
  return generateVideoThumbnailFromUrl(objectUrl, true);
}

export async function generateWordSnippet(
  bytes: Uint8Array,
  filename: string
): Promise<ThumbnailData | null> {
  try {
    const html = await parseWordDocumentToHtml(bytes, filename);
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');
    const h1 = doc.querySelector('h1, h2')?.textContent?.trim();
    const blocks = Array.from(doc.body.querySelectorAll('p, li, h2, h3'))
      .map((el) => el.textContent?.trim() || '')
      .filter((t) => t.length > 0 && t !== h1)
      .slice(0, 4);

    return {
      kind: 'doc-snippet',
      title: h1 || filename.replace(/\.(docx?|odt|rtf)$/i, ''),
      lines: blocks.length > 0 ? blocks : ['Document Word prêt à éditer'],
      formatBadge: getFileExtensionLower(filename).toUpperCase() || 'DOC',
    };
  } catch {
    return null;
  }
}

export function generateTextSnippet(
  bytes: Uint8Array,
  filename: string
): ThumbnailData | null {
  try {
    const sample = bytes.subarray(0, Math.min(bytes.byteLength, 2048));
    if (sample.byteLength === 0) {
      return {
        kind: 'doc-snippet',
        title: filename,
        lines: ['Fichier vide'],
        formatBadge: getFileExtensionLower(filename).toUpperCase() || 'TXT',
      };
    }

    const isKnownText = isReadableTextFilename(filename);
    if (!isKnownText) {
      // Guard against binary files misclassified as generic 'document'
      let suspicious = 0;
      const checkLen = Math.min(sample.byteLength, 512);
      for (let i = 0; i < checkLen; i += 1) {
        const b = sample[i];
        if (b === 0) return null;
        if (b < 9 || (b > 13 && b < 32)) suspicious += 1;
      }
      if (suspicious / checkLen > 0.12) {
        return null;
      }
    }

    const raw = new TextDecoder('utf-8', { fatal: false }).decode(sample);
    const cleaned = raw.replace(/\uFFFD/g, '').trim();
    if (!cleaned && !isKnownText) return null;

    const lines = cleaned
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 5);
    const rawExt = getFileExtensionLower(filename).toUpperCase();
    return {
      kind: 'doc-snippet',
      title: filename,
      lines: lines.length > 0 ? lines : ['Document texte'],
      formatBadge: rawExt === 'TORRENT' ? 'TORRENT' : rawExt.slice(0, 4) || 'TXT',
    };
  } catch {
    return null;
  }
}

export async function generateThumbnailFromBytes(params: {
  name: string;
  kind: FileKind;
  mimeType: string;
  bytes: Uint8Array;
}): Promise<ThumbnailData | null> {
  const { name, kind, mimeType, bytes } = params;
  if (!bytes || bytes.byteLength === 0) return null;

  if (kind === 'image') {
    return generateImageThumbnailFromBytes(bytes, mimeType, name);
  }
  if (kind === 'pdf') {
    return runWithSemaphore(() => generatePdfThumbnail(bytes));
  }
  if (kind === 'video') {
    return runWithSemaphore(() => generateVideoThumbnail(bytes, mimeType));
  }
  if (kind === 'word') {
    return runWithSemaphore(() => generateWordSnippet(bytes, name));
  }
  if (kind === 'audio') {
    const cover = extractAudioCoverArt(bytes, name);
    if (cover?.dataUrl) {
      return { kind: 'image-url', url: cover.dataUrl };
    }
    return null;
  }
  if (kind === 'document') {
    return generateTextSnippet(bytes, name);
  }
  return null;
}

async function fetchUrlBytes(
  url: string,
  rangeEndBytes?: number
): Promise<Uint8Array | null> {
  try {
    const headers: Record<string, string> = {};
    if (rangeEndBytes !== undefined) {
      headers.Range = `bytes=0-${rangeEndBytes}`;
    }
    const res = await fetch(url, { headers, cache: 'no-store' });
    if (!res.ok) return null;
    const buf = new Uint8Array(await res.arrayBuffer());
    return rangeEndBytes !== undefined && buf.byteLength > rangeEndBytes + 1
      ? buf.subarray(0, rangeEndBytes + 1)
      : buf;
  } catch {
    return null;
  }
}

async function readPreviewBytesForEntry(
  entry: FileEntry,
  nativeUrl: string | null
): Promise<Uint8Array | null> {
  const isDesktopFs =
    entry.source === 'desktop-device' || entry.id.startsWith('desktop-fs::');
  const isMobileFs =
    entry.source === 'android-device' || entry.id.startsWith('mobile-fs::');

  const maxBytesForKind =
    entry.kind === 'pdf'
      ? 25 * 1024 * 1024
      : entry.kind === 'word'
      ? 12 * 1024 * 1024
      : entry.kind === 'video'
      ? 35 * 1024 * 1024
      : entry.kind === 'audio'
      ? 32 * 1024 * 1024
      : entry.kind === 'image'
      ? 25 * 1024 * 1024
      : 4 * 1024 * 1024;

  // For document snippets on desktop or native mobile, a tiny 8KB range read avoids loading huge files
  if (entry.kind === 'document') {
    if (!isReadableTextFilename(entry.name) && entry.size > 512 * 1024) {
      return null;
    }
    if (nativeUrl) {
      const ranged = await fetchUrlBytes(nativeUrl, 8191);
      if (ranged && ranged.byteLength > 0) return ranged;
    }
  }

  if (entry.size > 0 && entry.size > maxBytesForKind) {
    return null;
  }

  if (isDesktopFs && nativeUrl) {
    return fetchUrlBytes(nativeUrl);
  }

  if (isMobileFs) {
    if (nativeUrl) {
      const fromUrl = await fetchUrlBytes(nativeUrl);
      if (fromUrl && fromUrl.byteLength > 0) return fromUrl;
    }
    if (Capacitor.isNativePlatform() && (entry.devicePath || entry.deviceUri)) {
      try {
        const res = await PivotDeviceSync.readDeviceFile({
          path: entry.devicePath,
          uri: entry.deviceUri,
        });
        if (res?.dataBase64) {
          return base64ToUint8(res.dataBase64);
        }
      } catch {
        return null;
      }
    }
  }

  return getFileBlob(entry.id);
}

export async function getOrCreateThumbnail(
  entry: FileEntry
): Promise<ThumbnailData | null> {
  if (
    entry.kind !== 'image' &&
    entry.kind !== 'pdf' &&
    entry.kind !== 'word' &&
    entry.kind !== 'video' &&
    entry.kind !== 'audio' &&
    entry.kind !== 'document'
  ) {
    return null;
  }

  const key = getCacheKey(entry);
  const cached = getCachedThumbnailSync(entry);
  if (cached) return cached;

  const existingPromise = inflight.get(key);
  if (existingPromise) return existingPromise;

  const task = (async (): Promise<ThumbnailData | null> => {
    const nativeUrl = getNativeMediaUrl(entry);
    if (nativeUrl && entry.kind === 'image') {
      const result: ThumbnailData = { kind: 'image-url', url: nativeUrl };
      setCachedThumbnail(key, result);
      return result;
    }
    if (nativeUrl && entry.kind === 'video') {
      const result = await runWithSemaphore(() =>
        generateVideoThumbnailFromUrl(nativeUrl, false)
      );
      if (result) {
        setCachedThumbnail(key, result);
        return result;
      }
    }
    if (entry.kind === 'audio') {
      if (Capacitor.isNativePlatform() && (entry.devicePath || entry.deviceUri)) {
        try {
          const nativeArt = await runWithSemaphore(() =>
            PivotDeviceSync.getAudioCoverArt({
              path: entry.devicePath,
              uri: entry.deviceUri,
            })
          );
          if (nativeArt?.dataBase64) {
            const url = `data:${nativeArt.mimeType || 'image/jpeg'};base64,${nativeArt.dataBase64}`;
            const result: ThumbnailData = { kind: 'image-url', url };
            setCachedThumbnail(key, result);
            return result;
          }
        } catch {
          // Fall back to byte parsing below
        }
      }
      if (nativeUrl && entry.size > 32 * 1024 * 1024) {
        const headerBytes = await fetchUrlBytes(nativeUrl, 786431);
        if (headerBytes && headerBytes.byteLength > 0) {
          const cover = extractAudioCoverArt(headerBytes, entry.name);
          if (cover?.dataUrl) {
            const result: ThumbnailData = { kind: 'image-url', url: cover.dataUrl };
            setCachedThumbnail(key, result);
            return result;
          }
        }
      }
    }

    const bytes = await readPreviewBytesForEntry(entry, nativeUrl);
    if (!bytes || bytes.byteLength === 0) return null;

    const result = await generateThumbnailFromBytes({
      name: entry.name,
      kind: entry.kind,
      mimeType: entry.mimeType,
      bytes,
    });

    if (result) {
      setCachedThumbnail(key, result);
    }
    return result;
  })().finally(() => {
    inflight.delete(key);
  });

  inflight.set(key, task);
  return task;
}
