import { useSyncExternalStore } from 'react';
import { Capacitor } from '@capacitor/core';
import type { BackgroundTransferTask } from '../types/files';
import { PivotDeviceSync } from './pivotDevicePlugin';

export interface TransferProgressReporter {
  taskId: string;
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

const tasksById = new Map<string, BackgroundTransferTask>();
let tasksSnapshot: BackgroundTransferTask[] = [];
const inlineModalTaskIds = new Set<string>();
let inlineIdsSnapshot: Set<string> = new Set();
const listeners = new Set<() => void>();
const autoCleanupTimers = new Map<string, number>();

const lastNativeSyncById = new Map<string, number>();
let notifPermissionChecked = false;
let savedDocumentTitle: string | null = null;
let lifecycleListenersBound = false;

function formatShortBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 o';
  if (bytes < 1024) return `${Math.round(bytes)} o`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} Ko`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} Mo`;
  return `${(mb / 1024).toFixed(2)} Go`;
}

function buildNotificationText(task: BackgroundTransferTask): string {
  const itemPart = task.currentItemName || task.destinationLabel || 'Transfert...';
  const countPart =
    task.totalItems > 1 ? `${task.completedItems}/${task.totalItems} · ` : '';
  const sizePart =
    task.totalBytes > 0
      ? ` (${formatShortBytes(task.transferredBytes)} / ${formatShortBytes(task.totalBytes)})`
      : '';
  return `${countPart}${itemPart}${sizePart}`;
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

function syncNativeProgressNotification(
  task: BackgroundTransferTask,
  force = false
): void {
  if (!Capacitor.isNativePlatform()) return;
  const now = Date.now();
  const prevMs = lastNativeSyncById.get(task.id) ?? 0;
  if (!force && now - prevMs < 400) return;
  lastNativeSyncById.set(task.id, now);
  try {
    const runningCount = Array.from(tasksById.values()).filter(
      (t) => t.status === 'running'
    ).length;
    const title =
      runningCount > 1
        ? `${runningCount} transferts Pivot en cours`
        : task.title || 'Transfert Pivot en cours';
    void PivotDeviceSync.updateTransferNotification?.({
      id: task.id,
      title,
      text: buildNotificationText(task),
      percent: task.percent,
      indeterminate: task.percent <= 0 && task.totalBytes <= 0,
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
      ? 'Échec du transfert'
      : task.title
      ? `${task.title} — terminé`
      : 'Transfert terminé';
    const text = isError
      ? task.errorMessage || 'Le transfert a échoué.'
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
    document.title =
      running.length > 1
        ? `(${running.length}) ${primary.percent}% — Transfert Pivot`
        : `${primary.percent}% — ${primary.title || 'Transfert Pivot'}`;
  } else if (savedDocumentTitle !== null) {
    document.title = savedDocumentTitle;
    savedDocumentTitle = null;
  }
}

function flushActiveNotifications(): void {
  if (!Capacitor.isNativePlatform()) return;
  for (const task of tasksById.values()) {
    if (task.status === 'running') {
      syncNativeProgressNotification(task, true);
    }
  }
}

function bindLifecycleListeners(): void {
  if (lifecycleListenersBound || typeof window === 'undefined') return;
  lifecycleListenersBound = true;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      flushActiveNotifications();
    }
  });
  window.addEventListener('pagehide', () => {
    flushActiveNotifications();
  });
}

function emitChange() {
  tasksSnapshot = Array.from(tasksById.values()).sort(
    (a, b) => b.startedAt - a.startedAt
  );
  inlineIdsSnapshot = new Set(inlineModalTaskIds);
  for (const listener of listeners) {
    listener();
  }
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
    rawRatio = byteRatio * 0.85 + itemRatio * 0.15;
  }

  const pct = Math.round(rawRatio * 100);
  return Math.max(0, Math.min(99, pct));
}

function scheduleAutoDismiss(taskId: string, delayMs = 12000) {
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
      inlineModalTaskIds.delete(taskId);
      emitChange();
    }
  }, delayMs);
  autoCleanupTimers.set(taskId, timer);
}

export function markTaskDisplayedInline(taskId: string, displayed: boolean): void {
  const had = inlineModalTaskIds.has(taskId);
  if (displayed && !had) {
    inlineModalTaskIds.add(taskId);
    emitChange();
  } else if (!displayed && had) {
    inlineModalTaskIds.delete(taskId);
    emitChange();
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
  if (tasksById.delete(taskId)) {
    if (removed?.status === 'running') {
      syncNativeCancelNotification(taskId);
    }
    syncDocumentTitle();
    emitChange();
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
    startedAt: Date.now(),
  };

  bindLifecycleListeners();
  ensureNativeNotifPermission();

  tasksById.set(taskId, initialTask);
  syncNativeProgressNotification(initialTask, true);
  syncDocumentTitle();
  emitChange();

  const patchTask = (updater: (prev: BackgroundTransferTask) => BackgroundTransferTask) => {
    const prev = tasksById.get(taskId);
    if (!prev) return;
    const next = updater(prev);
    next.percent = computePercent(next);
    tasksById.set(taskId, next);
    if (next.status === 'running') {
      syncNativeProgressNotification(next, false);
    }
    syncDocumentTitle();
    emitChange();
  };

  const reporter: TransferProgressReporter = {
    taskId,
    setTotals: (totalItems, totalBytes) => {
      patchTask((prev) => ({
        ...prev,
        totalItems: Math.max(1, totalItems),
        totalBytes: Math.max(0, totalBytes),
      }));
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
          completedItems: Math.min(Math.max(prev.totalItems, nextItems), nextItems),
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
      if (prev) {
        const doneTask: BackgroundTransferTask = {
          ...prev,
          status: 'done',
          percent: 100,
          completedItems: Math.max(prev.totalItems, prev.completedItems),
          transferredBytes: Math.max(prev.totalBytes, prev.transferredBytes),
          currentItemName: '',
          resultMessage: typeof resultMsg === 'string' && resultMsg ? resultMsg : 'Transfert terminé.',
          finishedAt: Date.now(),
        };
        tasksById.set(taskId, doneTask);
        syncNativeFinishNotification(doneTask, false);
        syncDocumentTitle();
        emitChange();
        scheduleAutoDismiss(taskId, 12000);
      }
    } catch (err) {
      const prev = tasksById.get(taskId);
      if (prev) {
        const errMsg = err instanceof Error ? err.message : 'Échec du transfert.';
        const failedTask: BackgroundTransferTask = {
          ...prev,
          status: 'error',
          errorMessage: errMsg,
          finishedAt: Date.now(),
        };
        tasksById.set(taskId, failedTask);
        syncNativeFinishNotification(failedTask, true);
        syncDocumentTitle();
        emitChange();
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
