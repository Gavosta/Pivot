import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import type {
  FileEntry,
  FileKind,
  NetworkConnection,
  SavedSignature,
} from '../types/files';
import {
  createBlankDocumentPdf,
  createOrderFormPdf,
  createServiceContractPdf,
} from './pdfTemplates';

import { createSampleWordDocument } from './docEngine';

const DB_NAME = 'pivot_explorateur_db';
const DB_VERSION = 1;
const SEEDED_KEY = 'pivot_seeded_v1';

export const ROOT_IDS = {
  PRIMARY: 'root-primary',
  DOWNLOADS: 'root-downloads',
  DOCUMENTS: 'root-documents',
  DCIM: 'root-dcim',
  MUSIC: 'root-music',
  VIDEOS: 'root-videos',
  APPS: 'root-apps',
  CACHE: 'root-cache',
} as const;

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('files')) {
        db.createObjectStore('files', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('blobs')) {
        db.createObjectStore('blobs');
      }
      if (!db.objectStoreNames.contains('signatures')) {
        db.createObjectStore('signatures', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('networks')) {
        db.createObjectStore('networks', { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function idbGetAll<T>(storeName: string): Promise<T[]> {
  return openDatabase().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const store = tx.objectStore(storeName);
        const req = store.getAll();
        req.onsuccess = () => resolve(req.result as T[]);
        req.onerror = () => reject(req.error);
      })
  );
}

function idbGetBlob(id: string): Promise<Uint8Array | null> {
  return openDatabase().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction('blobs', 'readonly');
        const req = tx.objectStore('blobs').get(id);
        req.onsuccess = () => {
          const val = req.result;
          if (!val) return resolve(null);
          if (val instanceof Uint8Array) return resolve(val);
          if (val instanceof ArrayBuffer) return resolve(new Uint8Array(val));
          resolve(null);
        };
        req.onerror = () => reject(req.error);
      })
  );
}

function idbPut<T>(storeName: string, value: T, key?: string): Promise<void> {
  return openDatabase().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        if (key !== undefined) store.put(value, key);
        else store.put(value);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      })
  );
}

function idbDelete(storeName: string, key: string): Promise<void> {
  return openDatabase().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      })
  );
}

export function detectKindFromFilename(name: string, mimeType = ''): FileKind {
  const lower = name.toLowerCase();
  if (lower.endsWith('.pdf') || mimeType === 'application/pdf') return 'pdf';
  if (
    lower.endsWith('.docx') ||
    lower.endsWith('.doc') ||
    mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    mimeType === 'application/msword'
  ) {
    return 'word';
  }
  if (lower.endsWith('.apk') || mimeType === 'application/vnd.android.package-archive') return 'apk';
  if (
    /\.(png|jpe?g|webp|gif|svg|bmp|heic)$/.test(lower) ||
    mimeType.startsWith('image/')
  ) {
    return 'image';
  }
  if (/\.(mp3|wav|ogg|m4a|flac|aac)$/.test(lower) || mimeType.startsWith('audio/')) {
    return 'audio';
  }
  if (/\.(mp4|mkv|webm|mov|avi)$/.test(lower) || mimeType.startsWith('video/')) {
    return 'video';
  }
  if (/\.(zip|rar|7z|tar|gz)$/.test(lower)) return 'archive';
  return 'document';
}

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 o';
  const units = ['o', 'Ko', 'Mo', 'Go', 'To'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / Math.pow(1024, i);
  return `${value >= 10 || i === 0 ? value.toFixed(0) : value.toFixed(1).replace('.', ',')} ${units[i]}`;
}

export function formatDateRelative(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const isToday =
    d.getDate() === now.getDate() &&
    d.getMonth() === now.getMonth() &&
    d.getFullYear() === now.getFullYear();
  if (isToday) {
    return `Aujourd'hui ${d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`;
  }
  return d.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' });
}

async function createSampleImageBytes(title: string, bg: string): Promise<Uint8Array> {
  const canvas = document.createElement('canvas');
  canvas.width = 900;
  canvas.height = 600;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, 900, 600);
    grad.addColorStop(0, bg);
    grad.addColorStop(1, '#0f172a');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 900, 600);

    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.beginPath();
    ctx.arc(720, 140, 180, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 42px sans-serif';
    ctx.fillText(title, 64, 300);
    ctx.font = '24px sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.8)';
    ctx.fillText('Stockage local · Pivot', 64, 350);
  }
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
  if (!blob) return new Uint8Array(0);
  return new Uint8Array(await blob.arrayBuffer());
}

function createSampleAudioBytes(): Uint8Array {
  const sampleRate = 22050;
  const durationSec = 4;
  const numSamples = sampleRate * durationSec;
  const dataSize = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i += 1) {
      view.setUint8(offset + i, s.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  // Gentle 4-note harmonic chime sequence (C5, E5, G5, B5)
  const notes = [523.25, 659.25, 783.99, 987.77];
  for (let i = 0; i < numSamples; i += 1) {
    const t = i / sampleRate;
    const noteIdx = Math.min(notes.length - 1, Math.floor(t));
    const localT = t - noteIdx;
    const freq = notes[noteIdx];
    const env = Math.sin(Math.min(1, localT * 14) * (Math.PI / 2)) * Math.exp(-localT * 2.2);
    const sample =
      (Math.sin(2 * Math.PI * freq * t) * 0.65 +
        Math.sin(2 * Math.PI * (freq * 0.5) * t) * 0.35) *
      env *
      0.32;
    view.setInt16(44 + i * 2, Math.max(-32767, Math.min(32767, sample * 32767)), true);
  }

  return new Uint8Array(buffer);
}

const AUDIO_SEEDED_KEY = 'pivot_seeded_audio_v1';

export async function ensureSeeded(): Promise<void> {
  const existing = await idbGetAll<FileEntry>('files');
  if (localStorage.getItem(SEEDED_KEY) && existing.length > 0) {
    if (!localStorage.getItem(AUDIO_SEEDED_KEY) && !existing.some((f) => f.kind === 'audio')) {
      const audioBytes = createSampleAudioBytes();
      const now = Date.now();
      const audioEntry: FileEntry = {
        id: 'file-audio-demo',
        name: 'Memo_Audio_Reunion.wav',
        parentId: ROOT_IDS.MUSIC,
        kind: 'audio',
        size: audioBytes.byteLength,
        mimeType: 'audio/wav',
        createdAt: now - 3600000 * 2,
        modifiedAt: now - 3600000 * 2,
        trashed: false,
      };
      await idbPut('files', audioEntry);
      await idbPut('blobs', audioBytes, audioEntry.id);
    }
    localStorage.setItem(AUDIO_SEEDED_KEY, '1');
    return;
  }

  const now = Date.now();
  const folders: FileEntry[] = [
    {
      id: ROOT_IDS.DOCUMENTS,
      name: 'Documents',
      parentId: ROOT_IDS.PRIMARY,
      kind: 'folder',
      size: 0,
      mimeType: 'inode/directory',
      createdAt: now - 86400000 * 14,
      modifiedAt: now - 3600000 * 2,
      trashed: false,
      isSystem: true,
    },
    {
      id: ROOT_IDS.DOWNLOADS,
      name: 'Téléchargements',
      parentId: ROOT_IDS.PRIMARY,
      kind: 'folder',
      size: 0,
      mimeType: 'inode/directory',
      createdAt: now - 86400000 * 20,
      modifiedAt: now - 3600000 * 5,
      trashed: false,
      isSystem: true,
    },
    {
      id: ROOT_IDS.DCIM,
      name: 'DCIM & Photos',
      parentId: ROOT_IDS.PRIMARY,
      kind: 'folder',
      size: 0,
      mimeType: 'inode/directory',
      createdAt: now - 86400000 * 30,
      modifiedAt: now - 86400000,
      trashed: false,
      isSystem: true,
    },
    {
      id: ROOT_IDS.MUSIC,
      name: 'Audio',
      parentId: ROOT_IDS.PRIMARY,
      kind: 'folder',
      size: 0,
      mimeType: 'inode/directory',
      createdAt: now - 86400000 * 25,
      modifiedAt: now - 86400000 * 3,
      trashed: false,
      isSystem: true,
    },
    {
      id: ROOT_IDS.APPS,
      name: 'Packages APK',
      parentId: ROOT_IDS.PRIMARY,
      kind: 'folder',
      size: 0,
      mimeType: 'inode/directory',
      createdAt: now - 86400000 * 10,
      modifiedAt: now - 3600000 * 8,
      trashed: false,
      isSystem: true,
    },
    {
      id: ROOT_IDS.CACHE,
      name: 'Android / Cache',
      parentId: ROOT_IDS.PRIMARY,
      kind: 'folder',
      size: 0,
      mimeType: 'inode/directory',
      createdAt: now - 86400000 * 12,
      modifiedAt: now - 3600000 * 12,
      trashed: false,
      isSystem: true,
      isCache: true,
    },
  ];

  for (const f of folders) {
    await idbPut('files', f);
  }

  // Generate real PDF & Word (.docx) documents
  const contractBytes = await createServiceContractPdf();
  const orderBytes = await createOrderFormPdf();
  const attestationBytes = await createBlankDocumentPdf('Attestation sur l’honneur — Formulaire vierge');
  const wordBytes = await createSampleWordDocument();

  const encoder = new TextEncoder();
  const notesBytes = encoder.encode(
    'Liste de vérification Pivot :\n1. Ouvrir Contrat_de_Prestation_2026.pdf pour remplir et signer\n2. Éditer Compte_Rendu_Projet.docx dans le lecteur Word\n3. Connecter Google Docs / Drive pour modifier vos documents en ligne\n'
  );
  const imgBytes = await createSampleImageBytes('Scan Facture Bureau', '#26A6DF');
  const img2Bytes = await createSampleImageBytes('Justificatif Identité', '#4F46E5');
  const audioBytes = createSampleAudioBytes();
  const apkStubBytes = encoder.encode('PK\x03\x04Pivot-Android-Package');
  const cacheStubBytes = new Uint8Array(1024 * 640); // 640 Ko cleanable cache

  const filesWithBlobs: Array<{ entry: FileEntry; data: Uint8Array }> = [
    {
      entry: {
        id: 'file-audio-demo',
        name: 'Memo_Audio_Reunion.wav',
        parentId: ROOT_IDS.MUSIC,
        kind: 'audio',
        size: audioBytes.byteLength,
        mimeType: 'audio/wav',
        createdAt: now - 3600000 * 2,
        modifiedAt: now - 3600000 * 2,
        trashed: false,
      },
      data: audioBytes,
    },
    {
      entry: {
        id: 'file-word-docx',
        name: 'Compte_Rendu_Projet.docx',
        parentId: ROOT_IDS.DOCUMENTS,
        kind: 'word',
        size: wordBytes.byteLength,
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        createdAt: now - 3600000 * 3,
        modifiedAt: now - 3600000 * 1,
        trashed: false,
      },
      data: wordBytes,
    },
    {
      entry: {
        id: 'file-contract-pdf',
        name: 'Contrat_de_Prestation_2026.pdf',
        parentId: ROOT_IDS.DOCUMENTS,
        kind: 'pdf',
        size: contractBytes.byteLength,
        mimeType: 'application/pdf',
        createdAt: now - 3600000 * 4,
        modifiedAt: now - 3600000 * 2,
        trashed: false,
      },
      data: contractBytes,
    },
    {
      entry: {
        id: 'file-order-pdf',
        name: 'Bon_de_Commande_Materiel.pdf',
        parentId: ROOT_IDS.DOCUMENTS,
        kind: 'pdf',
        size: orderBytes.byteLength,
        mimeType: 'application/pdf',
        createdAt: now - 86400000 * 2,
        modifiedAt: now - 3600000 * 16,
        trashed: false,
      },
      data: orderBytes,
    },
    {
      entry: {
        id: 'file-attestation-pdf',
        name: 'Attestation_Libre_A_Signer.pdf',
        parentId: ROOT_IDS.DOWNLOADS,
        kind: 'pdf',
        size: attestationBytes.byteLength,
        mimeType: 'application/pdf',
        createdAt: now - 3600000 * 6,
        modifiedAt: now - 3600000 * 6,
        trashed: false,
      },
      data: attestationBytes,
    },
    {
      entry: {
        id: 'file-notes-txt',
        name: 'Notes_Procedures_Signature.txt',
        parentId: ROOT_IDS.DOCUMENTS,
        kind: 'document',
        size: notesBytes.byteLength,
        mimeType: 'text/plain',
        createdAt: now - 86400000 * 5,
        modifiedAt: now - 86400000 * 2,
        trashed: false,
      },
      data: notesBytes,
    },
    {
      entry: {
        id: 'file-scan-1',
        name: 'Scan_Facture_Bureau.png',
        parentId: ROOT_IDS.DCIM,
        kind: 'image',
        size: imgBytes.byteLength,
        mimeType: 'image/png',
        createdAt: now - 86400000 * 3,
        modifiedAt: now - 86400000 * 3,
        trashed: false,
      },
      data: imgBytes,
    },
    {
      entry: {
        id: 'file-scan-2',
        name: 'Piece_Justificative.png',
        parentId: ROOT_IDS.DCIM,
        kind: 'image',
        size: img2Bytes.byteLength,
        mimeType: 'image/png',
        createdAt: now - 3600000 * 10,
        modifiedAt: now - 3600000 * 10,
        trashed: false,
      },
      data: img2Bytes,
    },
    {
      entry: {
        id: 'file-apk-1',
        name: 'Pivot-v1.0.apk',
        parentId: ROOT_IDS.APPS,
        kind: 'apk',
        size: 14_820_000,
        mimeType: 'application/vnd.android.package-archive',
        createdAt: now - 3600000 * 1,
        modifiedAt: now - 3600000 * 1,
        trashed: false,
        apkPackage: 'com.pivot.explorateur',
        apkVersion: '1.0.0',
      },
      data: apkStubBytes,
    },
    {
      entry: {
        id: 'file-cache-1',
        name: 'thumbnails_cache.tmp',
        parentId: ROOT_IDS.CACHE,
        kind: 'archive',
        size: cacheStubBytes.byteLength,
        mimeType: 'application/octet-stream',
        createdAt: now - 86400000 * 7,
        modifiedAt: now - 86400000 * 7,
        trashed: false,
        isCache: true,
      },
      data: cacheStubBytes,
    },
  ];

  for (const item of filesWithBlobs) {
    await idbPut('files', item.entry);
    await idbPut('blobs', item.data, item.entry.id);
  }

  // Seed default network entries
  const defaultNetworks: NetworkConnection[] = [
    {
      id: 'net-local-nas',
      name: 'Serveur NAS Bureau',
      protocol: 'SMB',
      host: '192.168.1.45',
      port: 445,
      username: 'admin',
      connected: false,
    },
    {
      id: 'net-ftp-docs',
      name: 'Dépôt FTP Contrats',
      protocol: 'FTP',
      host: 'ftp.cabinet-docs.local',
      port: 21,
      username: 'gestionnaire',
      connected: false,
    },
  ];

  for (const net of defaultNetworks) {
    await idbPut('networks', net);
  }

  localStorage.setItem(SEEDED_KEY, '1');
}

export async function listAllFiles(): Promise<FileEntry[]> {
  await ensureSeeded();
  return idbGetAll<FileEntry>('files');
}

export async function getFileBlob(id: string): Promise<Uint8Array | null> {
  return idbGetBlob(id);
}

export async function saveNewFile(
  params: {
    name: string;
    parentId: string;
    mimeType?: string;
    kind?: FileKind;
    data: Uint8Array;
  }
): Promise<FileEntry> {
  const now = Date.now();
  const kind = params.kind || detectKindFromFilename(params.name, params.mimeType);
  const entry: FileEntry = {
    id: `file-${crypto.randomUUID()}`,
    name: params.name,
    parentId: params.parentId,
    kind,
    size: params.data.byteLength,
    mimeType: params.mimeType || (kind === 'pdf' ? 'application/pdf' : 'application/octet-stream'),
    createdAt: now,
    modifiedAt: now,
    trashed: false,
  };
  await idbPut('files', entry);
  await idbPut('blobs', params.data, entry.id);

  // If running on native Android APK via Capacitor, also mirror saved PDFs & Word docs into Android Documents
  if (Capacitor.isNativePlatform() && (kind === 'pdf' || kind === 'word')) {
    try {
      const base64 = uint8ToBase64(params.data);
      await Filesystem.writeFile({
        path: `Pivot/${params.name}`,
        data: base64,
        directory: Directory.Documents,
        recursive: true,
      });
    } catch {
      // Permission might not yet be granted; IndexedDB remains authoritative fallback
    }
  }

  return entry;
}

export async function updateFileBlob(id: string, data: Uint8Array, newName?: string): Promise<FileEntry | null> {
  const all = await idbGetAll<FileEntry>('files');
  const target = all.find((f) => f.id === id);
  if (!target) return null;

  const updated: FileEntry = {
    ...target,
    name: newName || target.name,
    size: data.byteLength,
    modifiedAt: Date.now(),
  };
  await idbPut('files', updated);
  await idbPut('blobs', data, id);

  if (Capacitor.isNativePlatform() && (updated.kind === 'pdf' || updated.kind === 'word')) {
    try {
      await Filesystem.writeFile({
        path: `Pivot/${updated.name}`,
        data: uint8ToBase64(data),
        directory: Directory.Documents,
        recursive: true,
      });
    } catch {
      // Ignore if native storage permission declined
    }
  }

  return updated;
}

export async function createFolder(name: string, parentId: string): Promise<FileEntry> {
  const now = Date.now();
  const folder: FileEntry = {
    id: `folder-${crypto.randomUUID()}`,
    name: name.trim() || 'Nouveau dossier',
    parentId,
    kind: 'folder',
    size: 0,
    mimeType: 'inode/directory',
    createdAt: now,
    modifiedAt: now,
    trashed: false,
  };
  await idbPut('files', folder);
  return folder;
}

export async function renameFileEntry(id: string, newName: string): Promise<void> {
  const all = await idbGetAll<FileEntry>('files');
  const item = all.find((f) => f.id === id);
  if (!item || !newName.trim()) return;
  await idbPut('files', {
    ...item,
    name: newName.trim(),
    modifiedAt: Date.now(),
  });
}

export async function moveFileEntry(id: string, newParentId: string): Promise<void> {
  const all = await idbGetAll<FileEntry>('files');
  const item = all.find((f) => f.id === id);
  if (!item || item.id === newParentId) return;
  await idbPut('files', {
    ...item,
    parentId: newParentId,
    modifiedAt: Date.now(),
  });
}

export async function trashFileEntry(id: string): Promise<void> {
  const all = await idbGetAll<FileEntry>('files');
  const item = all.find((f) => f.id === id);
  if (!item) return;
  await idbPut('files', {
    ...item,
    trashed: true,
    originalParentId: item.parentId,
    modifiedAt: Date.now(),
  });
}

export async function restoreFileEntry(id: string): Promise<void> {
  const all = await idbGetAll<FileEntry>('files');
  const item = all.find((f) => f.id === id);
  if (!item) return;
  await idbPut('files', {
    ...item,
    trashed: false,
    parentId: item.originalParentId || ROOT_IDS.PRIMARY,
    modifiedAt: Date.now(),
  });
}

export async function permanentlyDeleteFile(id: string): Promise<void> {
  const all = await idbGetAll<FileEntry>('files');
  const children = all.filter((f) => f.parentId === id);
  for (const child of children) {
    await permanentlyDeleteFile(child.id);
  }
  await idbDelete('files', id);
  await idbDelete('blobs', id);
}

export async function cleanStorageItems(options: {
  cleanCache: boolean;
  emptyTrash: boolean;
}): Promise<number> {
  const all = await idbGetAll<FileEntry>('files');
  let freedBytes = 0;

  for (const item of all) {
    if (options.cleanCache && item.isCache && item.kind !== 'folder') {
      freedBytes += item.size;
      await permanentlyDeleteFile(item.id);
    } else if (options.emptyTrash && item.trashed) {
      freedBytes += item.size;
      await permanentlyDeleteFile(item.id);
    }
  }
  return freedBytes;
}

export async function listSavedSignatures(): Promise<SavedSignature[]> {
  return idbGetAll<SavedSignature>('signatures');
}

export async function saveSignatureProfile(sig: SavedSignature): Promise<void> {
  await idbPut('signatures', sig);
}

export async function deleteSignatureProfile(id: string): Promise<void> {
  await idbDelete('signatures', id);
}

export async function listNetworkConnections(): Promise<NetworkConnection[]> {
  await ensureSeeded();
  return idbGetAll<NetworkConnection>('networks');
}

export async function saveNetworkConnection(conn: NetworkConnection): Promise<void> {
  await idbPut('networks', conn);
}

export async function deleteNetworkConnection(id: string): Promise<void> {
  await idbDelete('networks', id);
}

export function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export async function downloadOrShareFile(entry: FileEntry, bytes: Uint8Array): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    try {
      const writeRes = await Filesystem.writeFile({
        path: `Pivot/${entry.name}`,
        data: uint8ToBase64(bytes),
        directory: Directory.Cache,
        recursive: true,
      });
      await Share.share({
        title: entry.name,
        text: `Partager ${entry.name}`,
        url: writeRes.uri,
        dialogTitle: 'Partager ou enregistrer le document',
      });
      return;
    } catch {
      // Fall back to standard browser blob download
    }
  }

  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: entry.mimeType || 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = entry.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
