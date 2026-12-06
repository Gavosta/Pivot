import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { FileEntry } from '../types/files';
import { getFileBlob, getNativeMediaUrl } from './fileStore';
import { parseWordDocumentToHtml } from './docEngine';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface ThumbnailData {
  kind: 'image-url' | 'doc-snippet';
  url?: string;
  title?: string;
  lines?: string[];
}

const MAX_CACHE_ENTRIES = 160;
const MAX_CONCURRENT_HEAVY = 3;

const cache = new Map<string, ThumbnailData>();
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
  return `${entry.id}:${entry.modifiedAt}`;
}

function setCachedThumbnail(key: string, value: ThumbnailData): void {
  if (cache.has(key)) {
    cache.delete(key);
  }
  cache.set(key, value);

  while (cache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (!oldestKey) break;
    const evicted = cache.get(oldestKey);
    cache.delete(oldestKey);
    if (evicted?.url && evicted.url.startsWith('blob:')) {
      try {
        URL.revokeObjectURL(evicted.url);
      } catch {
        // Ignore invalid blob URL cleanup
      }
    }
  }
}

export function getCachedThumbnailSync(entry: FileEntry): ThumbnailData | null {
  const key = getCacheKey(entry);
  const hit = cache.get(key);
  if (!hit) return null;
  // Refresh LRU recency
  cache.delete(key);
  cache.set(key, hit);
  return hit;
}

async function generatePdfThumbnail(bytes: Uint8Array): Promise<ThumbnailData | null> {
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

async function generateVideoThumbnailFromUrl(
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

    const timeout = setTimeout(() => cleanup(null), 3500);

    video.onloadedmetadata = () => {
      const seekTime =
        Number.isFinite(video.duration) && video.duration > 0.4
          ? Math.min(1, video.duration * 0.25)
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

async function generateVideoThumbnail(
  bytes: Uint8Array,
  mimeType: string
): Promise<ThumbnailData | null> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: mimeType || 'video/mp4' });
  const objectUrl = URL.createObjectURL(blob);
  return generateVideoThumbnailFromUrl(objectUrl, true);
}

async function generateWordSnippet(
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
      title: h1 || filename.replace(/\.(docx?|txt)$/i, ''),
      lines: blocks.length > 0 ? blocks : ['Document Word prêt à éditer'],
    };
  } catch {
    return null;
  }
}

function generateTextSnippet(
  bytes: Uint8Array,
  filename: string
): ThumbnailData | null {
  try {
    const raw = new TextDecoder().decode(bytes.subarray(0, 1200));
    const lines = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 5);
    return {
      kind: 'doc-snippet',
      title: filename,
      lines: lines.length > 0 ? lines : ['Fichier texte'],
    };
  } catch {
    return null;
  }
}

export async function getOrCreateThumbnail(
  entry: FileEntry
): Promise<ThumbnailData | null> {
  if (
    entry.kind !== 'image' &&
    entry.kind !== 'pdf' &&
    entry.kind !== 'word' &&
    entry.kind !== 'video' &&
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

    const bytes = await getFileBlob(entry.id);
    if (!bytes || bytes.byteLength === 0) return null;

    let result: ThumbnailData | null = null;

    if (entry.kind === 'image') {
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const blob = new Blob([copy.buffer], {
        type: entry.mimeType || 'image/png',
      });
      const url = URL.createObjectURL(blob);
      result = { kind: 'image-url', url };
    } else if (entry.kind === 'pdf') {
      result = await runWithSemaphore(() => generatePdfThumbnail(bytes));
    } else if (entry.kind === 'video') {
      result = await runWithSemaphore(() =>
        generateVideoThumbnail(bytes, entry.mimeType)
      );
    } else if (entry.kind === 'word') {
      result = await runWithSemaphore(() =>
        generateWordSnippet(bytes, entry.name)
      );
    } else if (entry.kind === 'document') {
      result = generateTextSnippet(bytes, entry.name);
    }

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
