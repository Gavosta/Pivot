import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FolderInput,
  Loader2,
  Square,
  X,
} from 'lucide-react';
import { formatBytes } from '../services/fileStore';
import {
  cancelTransferTask,
  dismissTransferTask,
  formatTransferEta,
  formatTransferSpeed,
  useTransferTasks,
} from '../services/transferManager';

export const TransferProgressOverlay: React.FC = () => {
  const { tasks, inlineModalTaskIds } = useTransferTasks();
  const [collapsed, setCollapsed] = useState(false);

  // Show tasks that are running in background (not currently covered by an open modal's inline progress)
  const visibleTasks = tasks.filter((t) => !inlineModalTaskIds.has(t.id));
  if (visibleTasks.length === 0) return null;

  const runningTasks = visibleTasks.filter((t) => t.status === 'running');
  const runningCount = runningTasks.length;
  const finishedTasks = visibleTasks.filter((t) => t.status !== 'running');
  const topTask = visibleTasks[0];

  const aggregateRunningPercent = (() => {
    if (runningCount === 0) return 100;
    let totalBytes = 0;
    let transferredBytes = 0;
    for (const t of runningTasks) {
      if (t.totalBytes > 0) {
        totalBytes += t.totalBytes;
        transferredBytes += Math.min(t.totalBytes, t.transferredBytes);
      }
    }
    if (totalBytes > 0) {
      return Math.min(99, Math.round((transferredBytes / totalBytes) * 100));
    }
    const sumPct = runningTasks.reduce((acc, t) => acc + t.percent, 0);
    return Math.round(sumPct / runningCount);
  })();

  const primaryRunning = runningTasks[0];
  const collapsedEta =
    primaryRunning && primaryRunning.etaSeconds !== null && primaryRunning.etaSeconds !== undefined
      ? formatTransferEta(primaryRunning.etaSeconds)
      : '';

  if (collapsed && runningCount > 0) {
    return (
      <div className="fixed bottom-4 right-4 z-[60]">
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl bg-slate-900/95 backdrop-blur-md text-white shadow-2xl ring-1 ring-white/15 hover:bg-slate-800 transition-colors whitespace-nowrap"
        >
          <Loader2 className="w-4 h-4 text-sky-400 animate-spin shrink-0" />
          <span className="text-xs font-semibold tabular-nums">
            {runningCount > 1
              ? `${runningCount} transferts · ${aggregateRunningPercent}%`
              : `${topTask.percent}%`}
            {collapsedEta && collapsedEta !== 'Calcul…' ? ` · ${collapsedEta}` : ''}
          </span>
          <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
        </button>
      </div>
    );
  }

  return (
    <div className="fixed bottom-4 left-3 right-3 sm:left-auto sm:right-4 sm:w-[400px] z-[60] space-y-2 pointer-events-none pb-safe">
      {visibleTasks.length > 1 && (
        <div className="pointer-events-auto flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-slate-900/95 backdrop-blur-md text-white shadow-lg ring-1 ring-white/10 text-[11px]">
          <span className="font-semibold tabular-nums truncate">
            {runningCount > 0
              ? `${runningCount} actif${runningCount > 1 ? 's' : ''}`
              : `${visibleTasks.length} terminé${visibleTasks.length > 1 ? 's' : ''}`}
            {runningCount > 0 && finishedTasks.length > 0
              ? ` · ${finishedTasks.length} terminé${finishedTasks.length > 1 ? 's' : ''}`
              : ''}
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            {finishedTasks.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  for (const t of finishedTasks) dismissTransferTask(t.id);
                }}
                className="px-2 py-0.5 rounded-md bg-white/10 hover:bg-white/20 text-[11px] font-medium whitespace-nowrap"
              >
                Effacer
              </button>
            )}
            {runningCount > 0 && (
              <button
                type="button"
                onClick={() => setCollapsed(true)}
                aria-label="Réduire les transferts"
                className="px-2 py-0.5 rounded-md bg-white/10 hover:bg-white/20 text-[11px] font-medium flex items-center gap-0.5 whitespace-nowrap"
              >
                <ChevronDown className="w-3 h-3" />
                Réduire
              </button>
            )}
          </div>
        </div>
      )}

      <div className="max-h-[48vh] overflow-y-auto space-y-2 pr-0.5">
        {visibleTasks.map((task) => {
          const isRunning = task.status === 'running';
          const isDone = task.status === 'done';
          const isError = task.status === 'error';
          const speedText = isRunning ? formatTransferSpeed(task.speedBytesPerSec) : '';
          const etaText = isRunning ? formatTransferEta(task.etaSeconds) : '';
          const barScale = Math.min(1, Math.max(isRunning ? 0.03 : 0, task.percent / 100));

          return (
            <div
              key={task.id}
              className="pointer-events-auto bg-white/95 backdrop-blur-md ring-1 ring-slate-900/8 rounded-2xl shadow-xl p-3.5 space-y-2"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                      isDone
                        ? 'bg-emerald-50 text-emerald-600'
                        : isError
                        ? 'bg-rose-50 text-rose-600'
                        : 'bg-sky-50 text-sky-600'
                    }`}
                  >
                    {isDone ? (
                      <CheckCircle2 className="w-4 h-4" />
                    ) : isError ? (
                      <AlertCircle className="w-4 h-4" />
                    ) : (
                      <FolderInput className="w-4 h-4" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-900 truncate">
                      {task.title}
                    </p>
                    <p className="text-[11px] text-slate-500 truncate">
                      Vers « {task.destinationLabel} »
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <span
                    className={`text-xs font-bold tabular-nums px-1 ${
                      isDone
                        ? 'text-emerald-700'
                        : isError
                        ? 'text-rose-700'
                        : 'text-sky-700'
                    }`}
                  >
                    {task.percent}%
                  </span>
                  {isRunning ? (
                    <>
                      <button
                        type="button"
                        onClick={() => cancelTransferTask(task.id)}
                        title="Annuler le transfert"
                        aria-label="Annuler le transfert"
                        className="w-7 h-7 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 flex items-center justify-center transition-colors"
                      >
                        <Square className="w-3 h-3 fill-current" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setCollapsed(true)}
                        title="Réduire"
                        aria-label="Réduire"
                        className="w-7 h-7 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center transition-colors"
                      >
                        <ChevronDown className="w-3.5 h-3.5" />
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => dismissTransferTask(task.id)}
                      title="Fermer"
                      aria-label="Fermer"
                      className="w-7 h-7 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center transition-colors"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Compositor-only progress bar */}
              <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
                <div
                  className={`h-full w-full rounded-full transition-transform duration-150 ease-out ${
                    isDone
                      ? 'bg-emerald-500'
                      : isError
                      ? 'bg-rose-500'
                      : 'bg-sky-600'
                  }`}
                  style={{
                    transform: `scaleX(${barScale})`,
                    transformOrigin: 'left',
                  }}
                />
              </div>

              <div className="flex items-center justify-between gap-2 text-[11px]">
                <p
                  className={`truncate ${
                    isError
                      ? 'text-rose-700 font-medium'
                      : isDone
                      ? 'text-emerald-700 font-medium'
                      : 'text-slate-600'
                  }`}
                >
                  {isError
                    ? task.errorMessage || 'Erreur lors du transfert.'
                    : isDone
                    ? task.resultMessage || 'Transfert terminé.'
                    : task.currentItemName || 'Transfert en cours...'}
                </p>
                <span className="text-slate-500 tabular-nums shrink-0 whitespace-nowrap">
                  {task.completedItems}/{task.totalItems}
                  {task.totalBytes > 0
                    ? ` · ${formatBytes(task.transferredBytes)}/${formatBytes(task.totalBytes)}`
                    : ''}
                </span>
              </div>

              {isRunning && (
                <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px] text-slate-500 tabular-nums">
                  <span>{speedText || 'Synchronisation…'}</span>
                  <span className="font-medium text-slate-700">
                    {etaText === 'Calcul…' ? 'Estimation…' : `Reste ${etaText}`}
                  </span>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
