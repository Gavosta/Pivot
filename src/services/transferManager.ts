import { useSyncExternalStore } from 'react';
import { Capacitor } from '@capacitor/core';
import type { BackgroundTransferTask } from '../types/files';
import { PivotDeviceSync } from './pivotDevicePlugin';

export interface TransferProgressReporter {
  taskId: string;
  signal: AbortSignal;
  isCancelled: () => boolean;
  setTotals: (totalItems: number, totalBytes: number) => void;
  setCurrentItem: (name: string) => void;
  advance: (opts?: { items?: number; bytes?: number; currentItemName?: string }) => void;
  setProgress: (opts: {
    completedItems?: number;
    totalItems?: number;
    transferredBytes?: number;
    totalBytes?: number;
    currentItemName?: string;
  }) => void;
}

interface SpeedSample {
  timeMs: number;
  bytes: number;
  items: number;
}

interface TaskTelemetry {
  samples: SpeedSample[];
  emaBytesPerSec: number;
  emaItemsPerSec: number;
  lastProgressMs: number;
  lastBytes: number;
  lastItems: number;
  abortController: AbortController;
}

const tasksById = new Map<string, BackgroundTransferTask>();
const telemetryById = new Map<string, TaskTelemetry>();
let tasksSnapshot: BackgroundTransferTask[] = [];
const inlineModalTaskIds = new Set<string>();
let inlineIdsSnapshot: Set<string> = new Set();
const listeners = new Set<() => void>();
const autoCleanupTimers = new Map<string, number>();

const lastNativeSyncById = new Map<string, number>();
const lastWebNotifSyncById = new Map<string, number>();
let notifPermissionChecked = false;
let webNotifPermissionChecked = false;
let savedDocumentTitle: string | null = null;
let lifecycleListenersBound = false;
let pendingEmitTimer: number | null = null;
let etaTickInterval: number | null = null;
let wakeLockSentinel: { release?: () => Promise<void> } | null = null;

const UI_THROTTLE_MS = 120;
const SAMPLE_WINDOW_MS = 8000;
const WARMUP_MS = 1200;

function formatShortBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 o';
  if (bytes < 1024) return `${Math.round(bytes)} o`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} Ko`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} Mo`;
  return `${(mb / 1024).toFixed(2)} Go`;
}

export function formatTransferSpeed(bytesPerSec?: number): string {
  if (!bytesPerSec || !Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '';
  if (bytesPerSec < 1024) return `${Math.round(bytesPerSec)} o/s`;
  const kb = bytesPerSec / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} Ko/s`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(mb >= 100 ? 0 : 1)} Mo/s`;
  return `${(mb / 1024).toFixed(2)} Go/s`;
}

export function formatTransferEta(etaSeconds?: number | null): string {
  if (etaSeconds === null || etaSeconds === undefined || !Number.isFinite(etaSeconds)) {
    return 'Calcul…';
  }
  const sec = Math.max(0, Math.round(etaSeconds));
  if (sec <= 1) return '< 2 s';
  if (sec < 60) return `${sec} s`;
  const mins = Math.floor(sec / 60);
  const remSec = sec % 60;
  if (mins < 60) {
    return remSec > 0 ? `${mins} min ${remSec} s` : `${mins} min`;
  }
  const hours = Math.floor(mins / 60);
  const remMin = mins % 60;
  return remMin > 0 ? `${hours} h ${remMin} min` : `${hours} h`;
}

function buildNotificationText(task: BackgroundTransferTask): string {
  const itemPart = task.currentItemName || task.destinationLabel || 'Transfert...';
  const countPart =
    task.totalItems > 1 ? `${task.completedItems}/${task.totalItems} · ` : '';
  const sizePart =
    task.totalBytes > 0
      ? ` (${formatShortBytes(task.transferredBytes)} / ${formatShortBytes(task.totalBytes)})`
      : '';
  const speedPart = formatTransferSpeed(task.speedBytesPerSec);
  const etaPart =
    task.etaSeconds !== null && task.etaSeconds !== undefined
      ? `Reste ${formatTransferEta(task.etaSeconds)}`
      : '';
  const tail = [speedPart, etaPart].filter(Boolean).join(' · ');
  return tail ? `${countPart}${itemPart}${sizePart} — ${tail}` : `${countPart}${itemPart}${sizePart}`;
}

function updateEtaAndSpeed(task: BackgroundTransferTask, now: number): void {
  const tel = telemetryById.get(task.id);
  if (!tel || task.status !== 'running') return;

  const elapsedMs = Math.max(0, now - task.startedAt);
  task.elapsedMs = elapsedMs;

  // Record a new sample whenever progress changes or after 500ms
  const bytesAdvanced = task.transferredBytes > tel.lastBytes;
  const itemsAdvanced = task.completedItems > tel.lastItems;
  if (bytesAdvanced || itemsAdvanced || tel.samples.length === 0) {
    const lastSample = tel.samples[tel.samples.length - 1];
    if (!lastSample || now - lastSample.timeMs >= 180 || bytesAdvanced || itemsAdvanced) {
      tel.samples.push({
        timeMs: now,
        bytes: task.transferredBytes,
        items: task.completedItems,
      });
    }
    tel.lastBytes = Math.max(tel.lastBytes, task.transferredBytes);
    tel.lastItems = Math.max(tel.lastItems, task.completedItems);
    tel.lastProgressMs = now;
  }

  // Prune samples older than SAMPLE_WINDOW_MS (keep at least the anchor sample)
  const cutoff = now - SAMPLE_WINDOW_MS;
  while (tel.samples.length > 2 && tel.samples[0].timeMs < cutoff) {
    tel.samples.shift();
  }

  // Compute byte speed from sliding window
  const first = tel.samples[0];
  const last = tel.samples[tel.samples.length - 1];
  const windowDtSec = first && last ? (last.timeMs - first.timeMs) / 1000 : 0;
  const overallDtSec = elapsedMs / 1000;

  let instantBytesPerSec = 0;
  if (windowDtSec >= 0.4 && last.bytes > first.bytes) {
    instantBytesPerSec = (last.bytes - first.bytes) / windowDtSec;
  } else if (overallDtSec >= 0.5 && task.transferredBytes > 0) {
    instantBytesPerSec = task.transferredBytes / overallDtSec;
  }

  // Smooth byte speed using EMA so spikes don't make ETA jump wildly
  if (instantBytesPerSec > 0) {
    // Decay gently if stalled for >2.5s
    const stallSec = (now - tel.lastProgressMs) / 1000;
    const adjusted = stallSec > 2.5 ? instantBytesPerSec * Math.max(0.25, 1 / (1 + (stallSec - 2.5) * 0.4)) : instantBytesPerSec;
    if (tel.emaBytesPerSec <= 0) {
      tel.emaBytesPerSec = adjusted;
    } else {
      const alpha = stallSec > 2.5 ? 0.15 : 0.25;
      tel.emaBytesPerSec = tel.emaBytesPerSec * (1 - alpha) + adjusted * alpha;
    }
  } else if (now - tel.lastProgressMs > 3000) {
    // Gentle decay during long stall
    tel.emaBytesPerSec *= 0.88;
    if (tel.emaBytesPerSec < 10) tel.emaBytesPerSec = 0;
  }

  // Compute item speed fallback (for directory creation or unknown-byte transfers)
  let instantItemsPerSec = 0;
  if (windowDtSec >= 0.4 && last.items > first.items) {
    instantItemsPerSec = (last.items - first.items) / windowDtSec;
  } else if (overallDtSec >= 0.5 && task.completedItems > 0) {
    instantItemsPerSec = task.completedItems / overallDtSec;
  }
  if (instantItemsPerSec > 0) {
    tel.emaItemsPerSec =
      tel.emaItemsPerSec <= 0
        ? instantItemsPerSec
        : tel.emaItemsPerSec * 0.72 + instantItemsPerSec * 0.28;
  }

  task.speedBytesPerSec = tel.emaBytesPerSec > 0 ? Math.round(tel.emaBytesPerSec) : 0;

  if (elapsedMs < WARMUP_MS) {
    task.etaSeconds = null;
    return;
  }

  if (task.totalBytes > 0 && tel.emaBytesPerSec > 0) {
    const remainingBytes = Math.max(0, task.totalBytes - task.transferredBytes);
    if (remainingBytes <= 0) {
      task.etaSeconds = 0;
    } else {
      const rawEta = remainingBytes / tel.emaBytesPerSec;
      // Blend with previous ETA to keep countdown visually steady
      if (task.etaSeconds === null || task.etaSeconds === undefined || !Number.isFinite(task.etaSeconds)) {
        task.etaSeconds = Math.min(86400 * 7, rawEta);
      } else {
        const diffRatio = Math.abs(rawEta - task.etaSeconds) / Math.max(1, task.etaSeconds);
        const blend = diffRatio > 0.5 ? 0.35 : 0.2;
        task.etaSeconds = Math.min(86400 * 7, task.etaSeconds * (1 - blend) + rawEta * blend);
      }
    }
    return;
  }

  if (task.totalItems > task.completedItems && tel.emaItemsPerSec > 0) {
    const remainingItems = Math.max(0, task.totalItems - task.completedItems);
    const rawEta = remainingItems / tel.emaItemsPerSec;
    task.etaSeconds = Number.isFinite(rawEta) ? Math.min(86400 * 7, rawEta) : null;
    return;
  }

  task.etaSeconds = null;
}

function startEtaTickIfNeeded(): void {
  if (typeof window === 'undefined' || etaTickInterval !== null) return;
  etaTickInterval = window.setInterval(() => {
    const running = Array.from(tasksById.values()).filter((t) => t.status === 'running');
    if (running.length === 0) {
      if (etaTickInterval !== null) {
        window.clearInterval(etaTickInterval);
        etaTickInterval = null;
      }
      void releaseWakeLockIfIdle();
      return;
    }
    const now = Date.now();
    for (const task of running) {
      updateEtaAndSpeed(task, now);
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        syncWebProgressNotification(task, false);
      }
      syncNativeProgressNotification(task, false);
    }
    syncDocumentTitle();
    emitChangeImmediate();
  }, 1000);
}

async function acquireWakeLock(): Promise<void> {
  if (typeof navigator === 'undefined' || Capacitor.isNativePlatform()) return;
  try {
    const wl = (navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<{ release?: () => Promise<void> }> } }).wakeLock;
    if (!wl || wakeLockSentinel) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      wakeLockSentinel = await wl.request('screen');
    }
  } catch {
    // Wake lock not permitted or unsupported
  }
}

async function releaseWakeLockIfIdle(): Promise<void> {
  const hasRunning = Array.from(tasksById.values()).some((t) => t.status === 'running');
  if (hasRunning || !wakeLockSentinel) return;
  try {
    await wakeLockSentinel.release?.();
  } catch {
    // Ignore
  } finally {
    wakeLockSentinel = null;
  }
}

function ensureNativeNotifPermission(): void {
  if (notifPermissionChecked) return;
  notifPermissionChecked = true;
  if (!Capacitor.isNativePlatform()) return;
  try {
    void PivotDeviceSync.requestNotificationPermission?.().catch(() => {});
  } catch {
    // Ignore on older platforms
  }
}

function ensureWebNotifPermission(): void {
  if (webNotifPermissionChecked || Capacitor.isNativePlatform()) return;
  webNotifPermissionChecked = true;
  if (typeof window === 'undefined' || typeof Notification === 'undefined') return;
  if (Notification.permission === 'default') {
    void Notification.requestPermission().catch(() => {});
  }
}

function syncWebProgressNotification(task: BackgroundTransferTask, force = false): void {
  if (Capacitor.isNativePlatform()) return;
  if (typeof window === 'undefined' || typeof Notification === 'undefined') return;
  if (Notification.permission !== 'granted') return;
  const now = Date.now();
  const prevMs = lastWebNotifSyncById.get(task.id) ?? 0;
  if (!force && now - prevMs < 2000) return;
  lastWebNotifSyncById.set(task.id, now);
  try {
    const n = new Notification(`${task.percent}% — ${task.title || 'Transfert Pivot'}`, {
      body: buildNotificationText(task),
      tag: `pivot-tx-${task.id}`,
      icon: '/pivot-icon.png',
      silent: true,
    });
    n.onclick = () => {
      try {
        window.focus();
        n.close();
      } catch {
        // Ignore
      }
    };
  } catch {
    // Ignore browser notification restrictions (e.g. mobile SW-only)
  }
}

function syncWebFinishNotification(task: BackgroundTransferTask, isError: boolean): void {
  lastWebNotifSyncById.delete(task.id);
  if (Capacitor.isNativePlatform()) return;
  if (typeof window === 'undefined' || typeof Notification === 'undefined') return;
  if (Notification.permission !== 'granted') return;
  if (typeof document !== 'undefined' && document.visibilityState === 'visible') return;
  try {
    new Notification(
      isError ? 'Échec du transfert Pivot' : `${task.title || 'Transfert'} terminé`,
      {
        body: isError
          ? task.errorMessage || 'Le transfert a échoué.'
          : task.resultMessage || task.destinationLabel || 'Transfert terminé.',
        tag: `pivot-tx-${task.id}`,
        icon: '/pivot-icon.png',
      }
    );
  } catch {
    // Ignore
  }
}

function syncNativeProgressNotification(
  task: BackgroundTransferTask,
  force = false
): void {
  if (!Capacitor.isNativePlatform()) return;
  const now = Date.now();
  const prevMs = lastNativeSyncById.get(task.id) ?? 0;
  if (!force && now - prevMs < 550) return;
  lastNativeSyncById.set(task.id, now);
  try {
    const runningCount = Array.from(tasksById.values()).filter(
      (t) => t.status === 'running'
    ).length;
    const title =
      runningCount > 1
        ? `${runningCount} transferts Pivot en cours`
        : task.title || 'Transfert Pivot en cours';
    const speedText = formatTransferSpeed(task.speedBytesPerSec);
    const etaText =
      task.etaSeconds !== null && task.etaSeconds !== undefined
        ? formatTransferEta(task.etaSeconds)
        : '';
    void PivotDeviceSync.updateTransferNotification?.({
      id: task.id,
      title,
      text: buildNotificationText(task),
      percent: task.percent,
      indeterminate: task.percent <= 0 && task.totalBytes <= 0,
      speedText,
      etaText,
    }).catch(() => {});
  } catch {
    // Ignore notification bridge failures
  }
}

function syncNativeFinishNotification(
  task: BackgroundTransferTask,
  isError: boolean
): void {
  lastNativeSyncById.delete(task.id);
  if (!Capacitor.isNativePlatform()) return;
  try {
    const title = isError
      ? task.cancelled
        ? 'Transfert annulé'
        : 'Échec du transfert'
      : task.title
      ? `${task.title} — terminé`
      : 'Transfert terminé';
    const text = isError
      ? task.errorMessage || (task.cancelled ? 'Annulé par l’utilisateur.' : 'Le transfert a échoué.')
      : task.resultMessage || task.destinationLabel || 'Transfert effectué.';
    void PivotDeviceSync.finishTransferNotification?.({
      id: task.id,
      title,
      text,
      isError,
    }).catch(() => {});
  } catch {
    // Ignore
  }
}

function syncNativeCancelNotification(taskId: string): void {
  lastNativeSyncById.delete(taskId);
  if (!Capacitor.isNativePlatform()) return;
  try {
    void PivotDeviceSync.cancelTransferNotification?.({ id: taskId }).catch(() => {});
  } catch {
    // Ignore
  }
}

function syncDocumentTitle(): void {
  if (typeof document === 'undefined' || Capacitor.isNativePlatform()) return;
  const running = Array.from(tasksById.values()).filter((t) => t.status === 'running');
  if (running.length > 0) {
    if (savedDocumentTitle === null) {
      savedDocumentTitle = document.title;
    }
    const primary = running[0];
    const etaStr =
      primary.etaSeconds !== null && primary.etaSeconds !== undefined
        ? ` · ${formatTransferEta(primary.etaSeconds)}`
        : '';
    document.title =
      running.length > 1
        ? `(${running.length}) ${primary.percent}%${etaStr} — Pivot`
        : `${primary.percent}%${etaStr} — ${primary.title || 'Transfert Pivot'}`;
  } else if (savedDocumentTitle !== null) {
    document.title = savedDocumentTitle;
    savedDocumentTitle = null;
  }
}

function flushActiveNotifications(): void {
  for (const task of tasksById.values()) {
    if (task.status === 'running') {
      syncNativeProgressNotification(task, true);
      syncWebProgressNotification(task, true);
    }
  }
}

function bindLifecycleListeners(): void {
  if (lifecycleListenersBound || typeof window === 'undefined') return;
  lifecycleListenersBound = true;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      flushActiveNotifications();
    } else if (document.visibilityState === 'visible') {
      const hasRunning = Array.from(tasksById.values()).some((t) => t.status === 'running');
      if (hasRunning) {
        void acquireWakeLock();
      }
    }
  });
  window.addEventListener('pagehide', () => {
    flushActiveNotifications();
  });
  window.addEventListener('beforeunload', (e) => {
    const hasRunning = Array.from(tasksById.values()).some((t) => t.status === 'running');
    if (hasRunning && !Capacitor.isNativePlatform()) {
      flushActiveNotifications();
      e.preventDefault();
      e.returnValue = '';
    }
  });
}

function emitChangeImmediate(): void {
  if (pendingEmitTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(pendingEmitTimer);
    pendingEmitTimer = null;
  }
  tasksSnapshot = Array.from(tasksById.values()).sort(
    (a, b) => b.startedAt - a.startedAt
  );
  inlineIdsSnapshot = new Set(inlineModalTaskIds);
  for (const listener of listeners) {
    listener();
  }
}

function emitChangeThrottled(): void {
  if (typeof window === 'undefined') {
    emitChangeImmediate();
    return;
  }
  if (pendingEmitTimer !== null) return;
  pendingEmitTimer = window.setTimeout(() => {
    pendingEmitTimer = null;
    emitChangeImmediate();
  }, UI_THROTTLE_MS);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function computePercent(task: {
  status: 'running' | 'done' | 'error';
  completedItems: number;
  totalItems: number;
  transferredBytes: number;
  totalBytes: number;
}): number {
  if (task.status === 'done') return 100;
  const safeTotalItems = Math.max(1, task.totalItems);
  const itemRatio = Math.min(1, Math.max(0, task.completedItems / safeTotalItems));

  let rawRatio = itemRatio;
  if (task.totalBytes > 0) {
    const byteRatio = Math.min(1, Math.max(0, task.transferredBytes / task.totalBytes));
    // Prefer byte progress strongly so large movie files advance smoothly
    rawRatio = byteRatio * 0.94 + itemRatio * 0.06;
  }

  const pct = Math.round(rawRatio * 100);
  return Math.max(0, Math.min(99, pct));
}

function scheduleAutoDismiss(taskId: string, delayMs = 12000): void {
  const existing = autoCleanupTimers.get(taskId);
  if (existing !== undefined && typeof window !== 'undefined') {
    window.clearTimeout(existing);
  }
  if (typeof window === 'undefined') return;
  const timer = window.setTimeout(() => {
    autoCleanupTimers.delete(taskId);
    const cur = tasksById.get(taskId);
    if (cur && cur.status === 'done') {
      tasksById.delete(taskId);
      telemetryById.delete(taskId);
      inlineModalTaskIds.delete(taskId);
      emitChangeImmediate();
    }
  }, delayMs);
  autoCleanupTimers.set(taskId, timer);
}

export function hasActiveTransfers(): boolean {
  for (const task of tasksById.values()) {
    if (task.status === 'running') return true;
  }
  return false;
}

export function markTaskDisplayedInline(taskId: string, displayed: boolean): void {
  const had = inlineModalTaskIds.has(taskId);
  if (displayed && !had) {
    inlineModalTaskIds.add(taskId);
    emitChangeImmediate();
  } else if (!displayed && had) {
    inlineModalTaskIds.delete(taskId);
    emitChangeImmediate();
  }
}

export function cancelTransferTask(taskId: string): void {
  const tel = telemetryById.get(taskId);
  if (tel) {
    tel.abortController.abort();
  }
  const prev = tasksById.get(taskId);
  if (prev && prev.status === 'running') {
    const cancelledTask: BackgroundTransferTask = {
      ...prev,
      status: 'error',
      cancelled: true,
      errorMessage: 'Transfert annulé.',
      etaSeconds: null,
      speedBytesPerSec: 0,
      finishedAt: Date.now(),
    };
    tasksById.set(taskId, cancelledTask);
    syncNativeFinishNotification(cancelledTask, true);
    syncDocumentTitle();
    emitChangeImmediate();
    void releaseWakeLockIfIdle();
  }
}

export function dismissTransferTask(taskId: string): void {
  const existing = autoCleanupTimers.get(taskId);
  if (existing !== undefined && typeof window !== 'undefined') {
    window.clearTimeout(existing);
    autoCleanupTimers.delete(taskId);
  }
  inlineModalTaskIds.delete(taskId);
  const removed = tasksById.get(taskId);
  telemetryById.delete(taskId);
  if (tasksById.delete(taskId)) {
    if (removed?.status === 'running') {
      syncNativeCancelNotification(taskId);
    }
    syncDocumentTitle();
    emitChangeImmediate();
    void releaseWakeLockIfIdle();
  }
}

export function getTransferTask(taskId: string): BackgroundTransferTask | null {
  return tasksById.get(taskId) || null;
}

export function startBackgroundTransfer(params: {
  title: string;
  destinationLabel: string;
  totalItems?: number;
  totalBytes?: number;
  run: (reporter: TransferProgressReporter) => Promise<string | void>;
}): { taskId: string; promise: Promise<void> } {
  const taskId = `tx-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const initialTotalItems = Math.max(1, params.totalItems ?? 1);
  const initialTotalBytes = Math.max(0, params.totalBytes ?? 0);
  const startedAt = Date.now();
  const abortController = new AbortController();

  const initialTask: BackgroundTransferTask = {
    id: taskId,
    title: params.title,
    destinationLabel: params.destinationLabel,
    status: 'running',
    percent: 0,
    completedItems: 0,
    totalItems: initialTotalItems,
    transferredBytes: 0,
    totalBytes: initialTotalBytes,
    currentItemName: 'Préparation du transfert...',
    startedAt,
    elapsedMs: 0,
    speedBytesPerSec: 0,
    etaSeconds: null,
  };

  telemetryById.set(taskId, {
    samples: [{ timeMs: startedAt, bytes: 0, items: 0 }],
    emaBytesPerSec: 0,
    emaItemsPerSec: 0,
    lastProgressMs: startedAt,
    lastBytes: 0,
    lastItems: 0,
    abortController,
  });

  bindLifecycleListeners();
  ensureNativeNotifPermission();
  ensureWebNotifPermission();
  void acquireWakeLock();
  startEtaTickIfNeeded();

  tasksById.set(taskId, initialTask);
  syncNativeProgressNotification(initialTask, true);
  syncDocumentTitle();
  emitChangeImmediate();

  const patchTask = (
    updater: (prev: BackgroundTransferTask) => BackgroundTransferTask,
    immediate = false
  ) => {
    const prev = tasksById.get(taskId);
    if (!prev || prev.status !== 'running') return;
    const next = updater(prev);
    const now = Date.now();
    next.percent = computePercent(next);
    updateEtaAndSpeed(next, now);
    tasksById.set(taskId, next);
    if (next.status === 'running') {
      syncNativeProgressNotification(next, false);
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        syncWebProgressNotification(next, false);
      }
    }
    syncDocumentTitle();
    if (immediate) {
      emitChangeImmediate();
    } else {
      emitChangeThrottled();
    }
  };

  const reporter: TransferProgressReporter = {
    taskId,
    signal: abortController.signal,
    isCancelled: () => abortController.signal.aborted,
    setTotals: (totalItems, totalBytes) => {
      patchTask(
        (prev) => ({
          ...prev,
          totalItems: Math.max(1, totalItems),
          totalBytes: Math.max(0, totalBytes),
        }),
        true
      );
    },
    setCurrentItem: (name) => {
      patchTask((prev) => ({
        ...prev,
        currentItemName: name,
      }));
    },
    advance: (opts) => {
      patchTask((prev) => {
        const nextItems = prev.completedItems + (opts?.items ?? 1);
        const nextBytes = prev.transferredBytes + (opts?.bytes ?? 0);
        return {
          ...prev,
          completedItems: nextItems,
          totalItems: Math.max(prev.totalItems, nextItems),
          transferredBytes: nextBytes,
          totalBytes: Math.max(prev.totalBytes, nextBytes),
          currentItemName: opts?.currentItemName ?? prev.currentItemName,
        };
      });
    },
    setProgress: (opts) => {
      patchTask((prev) => {
        const totalItems =
          opts.totalItems !== undefined ? Math.max(1, opts.totalItems) : prev.totalItems;
        const completedItems =
          opts.completedItems !== undefined ? Math.max(0, opts.completedItems) : prev.completedItems;
        const totalBytes =
          opts.totalBytes !== undefined ? Math.max(0, opts.totalBytes) : prev.totalBytes;
        const transferredBytes =
          opts.transferredBytes !== undefined
            ? Math.max(0, opts.transferredBytes)
            : prev.transferredBytes;
        return {
          ...prev,
          totalItems: Math.max(totalItems, completedItems),
          completedItems,
          totalBytes: Math.max(totalBytes, transferredBytes),
          transferredBytes,
          currentItemName: opts.currentItemName ?? prev.currentItemName,
        };
      });
    },
  };

  const promise = (async () => {
    try {
      const resultMsg = await params.run(reporter);
      const prev = tasksById.get(taskId);
      if (prev && !prev.cancelled) {
        const finishedAt = Date.now();
        const doneTask: BackgroundTransferTask = {
          ...prev,
          status: 'done',
          percent: 100,
          completedItems: Math.max(prev.totalItems, prev.completedItems),
          transferredBytes: Math.max(prev.totalBytes, prev.transferredBytes),
          currentItemName: '',
          resultMessage:
            typeof resultMsg === 'string' && resultMsg ? resultMsg : 'Transfert terminé.',
          finishedAt,
          elapsedMs: Math.max(0, finishedAt - prev.startedAt),
          speedBytesPerSec: 0,
          etaSeconds: 0,
        };
        tasksById.set(taskId, doneTask);
        telemetryById.delete(taskId);
        syncNativeFinishNotification(doneTask, false);
        syncWebFinishNotification(doneTask, false);
        syncDocumentTitle();
        emitChangeImmediate();
        void releaseWakeLockIfIdle();
        scheduleAutoDismiss(taskId, 12000);
      }
    } catch (err) {
      const prev = tasksById.get(taskId);
      if (prev && !prev.cancelled) {
        const errMsg = err instanceof Error ? err.message : 'Échec du transfert.';
        const finishedAt = Date.now();
        const failedTask: BackgroundTransferTask = {
          ...prev,
          status: 'error',
          errorMessage: errMsg,
          finishedAt,
          elapsedMs: Math.max(0, finishedAt - prev.startedAt),
          speedBytesPerSec: 0,
          etaSeconds: null,
        };
        tasksById.set(taskId, failedTask);
        telemetryById.delete(taskId);
        syncNativeFinishNotification(failedTask, true);
        syncWebFinishNotification(failedTask, true);
        syncDocumentTitle();
        emitChangeImmediate();
        void releaseWakeLockIfIdle();
      }
    }
  })();

  return { taskId, promise };
}

export function useTransferTasks(): {
  tasks: BackgroundTransferTask[];
  inlineModalTaskIds: Set<string>;
} {
  const tasks = useSyncExternalStore(
    subscribe,
    () => tasksSnapshot,
    () => tasksSnapshot
  );
  const inlineIds = useSyncExternalStore(
    subscribe,
    () => inlineIdsSnapshot,
    () => inlineIdsSnapshot
  );
  return { tasks, inlineModalTaskIds: inlineIds };
}

export function useTransferTask(taskId: string | null): BackgroundTransferTask | null {
  const { tasks } = useTransferTasks();
  if (!taskId) return null;
  return tasks.find((t) => t.id === taskId) || null;
}
