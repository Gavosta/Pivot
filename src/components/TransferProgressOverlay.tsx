import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FolderInput,
  Loader2,
  X,
} from 'lucide-react';
import { formatBytes } from '../services/fileStore';
import {
  dismissTransferTask,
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

  if (collapsed && runningCount > 0) {
    return (
      <div className="fixed bottom-4 right-4 z-[60]">
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl bg-slate-900 text-white shadow-2xl border border-slate-700/70 hover:bg-slate-800 transition-colors"
        >
          <Loader2 className="w-4 h-4 text-sky-400 animate-spin shrink-0" />
          <span className="text-xs font-semibold tabular-nums">
            {runningCount > 1
              ? `${runningCount} transferts en arrière-plan · ${aggregateRunningPercent}%`
              : `Transfert en arrière-plan · ${topTask.percent}%`}
          </span>
          <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
        </button>
      </div>
    );
  }

  return (
    <div className="fixed bottom-4 left-3 right-3 sm:left-auto sm:right-4 sm:w-96 z-[60] space-y-2 pointer-events-none">
      {visibleTasks.length > 1 && (
        <div className="pointer-events-auto flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-slate-900/95 text-white shadow-lg border border-slate-700/70 text-[11px]">
          <span className="font-semibold tabular-nums truncate">
            {runningCount > 0
              ? `${runningCount} transfert${runningCount > 1 ? 's' : ''} actif${runningCount > 1 ? 's' : ''}`
              : `${visibleTasks.length} transferts terminés`}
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
                className="px-2 py-0.5 rounded-md bg-white/10 hover:bg-white/20 text-[10px] font-medium"
              >
                Effacer terminés
              </button>
            )}
            {runningCount > 0 && (
              <button
                type="button"
                onClick={() => setCollapsed(true)}
                aria-label="Réduire les transferts"
                className="px-1.5 py-0.5 rounded-md bg-white/10 hover:bg-white/20 text-[10px] font-medium flex items-center gap-0.5"
              >
                <ChevronDown className="w-3 h-3" />
                Réduire
              </button>
            )}
          </div>
        </div>
      )}

      <div className="max-h-[56vh] overflow-y-auto space-y-2 pr-0.5">
        {visibleTasks.map((task) => {
          const isRunning = task.status === 'running';
          const isDone = task.status === 'done';
          const isError = task.status === 'error';

          return (
            <div
              key={task.id}
              className="pointer-events-auto bg-white/95 backdrop-blur-md border border-slate-200/90 rounded-2xl shadow-2xl p-3.5 space-y-2"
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
                      <FolderInput className="w-4 h-4 animate-pulse" />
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
                    className={`text-xs font-bold tabular-nums px-1.5 py-0.5 rounded-md ${
                      isDone
                        ? 'bg-emerald-50 text-emerald-700'
                        : isError
                        ? 'bg-rose-50 text-rose-700'
                        : 'bg-sky-50 text-sky-700'
                    }`}
                  >
                    {task.percent}%
                  </span>
                  {isRunning ? (
                    <button
                      type="button"
                      onClick={() => setCollapsed(true)}
                      title="Réduire"
                      aria-label="Réduire"
                      className="w-6 h-6 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center"
                    >
                      <ChevronDown className="w-3.5 h-3.5" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => dismissTransferTask(task.id)}
                      title="Fermer"
                      aria-label="Fermer"
                      className="w-6 h-6 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Progress bar */}
              <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-200 ${
                    isDone
                      ? 'bg-emerald-500'
                      : isError
                      ? 'bg-rose-500'
                      : 'bg-sky-600'
                  }`}
                  style={{ width: `${Math.max(isRunning ? 4 : 0, task.percent)}%` }}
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
                <span className="text-slate-500 tabular-nums shrink-0">
                  {task.completedItems}/{task.totalItems}
                  {task.totalBytes > 0
                    ? ` · ${formatBytes(task.transferredBytes)}/${formatBytes(task.totalBytes)}`
                    : ''}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

