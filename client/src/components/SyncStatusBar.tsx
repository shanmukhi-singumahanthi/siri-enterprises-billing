import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Wifi,
  WifiOff,
  RefreshCw,
  CloudUpload,
  AlertTriangle,
  Database,
  X,
  CheckCircle2,
  DownloadCloud,
  SlidersHorizontal,
} from 'lucide-react';
import { useRuntime, type SyncQueueEntry } from '@/context/RuntimeContext';

export function SyncStatusBadge() {
  const {
    status,
    busyAction,
    actionMessage,
    actionError,
    clearNotices,
    switchMode,
    triggerSync,
    triggerPull,
    fetchQueue,
    refreshStatus,
  } = useRuntime();

  const [panelOpen, setPanelOpen] = useState(false);
  const [queueEntries, setQueueEntries] = useState<SyncQueueEntry[]>([]);
  const [loadingQueue, setLoadingQueue] = useState(false);

  const pendingTotal = status.pendingCount + status.failedCount;

  useEffect(() => {
    if (!panelOpen || status.runtimeType !== 'LOCAL_DUAL') return;
    setLoadingQueue(true);
    fetchQueue()
      .then(setQueueEntries)
      .catch(() => setQueueEntries([]))
      .finally(() => setLoadingQueue(false));
  }, [panelOpen, status.runtimeType, status.pendingCount, status.failedCount, status.lastSyncAt, fetchQueue]);

  const pillConfig = (() => {
    switch (status.syncStatus) {
      case 'SYNCING':
        return {
          label: 'Syncing...',
          classes: 'border-sky-200 bg-sky-50 text-sky-800',
          icon: <RefreshCw className="h-3.5 w-3.5 animate-spin text-sky-600" />,
        };
      case 'OFFLINE':
        return {
          label: pendingTotal > 0 ? `Offline (${pendingTotal})` : 'Offline',
          classes: 'border-amber-300 bg-amber-50 text-amber-900',
          icon: <WifiOff className="h-3.5 w-3.5 text-amber-600" />,
        };
      case 'SYNC_FAILED':
        return {
          label: `Sync Failed (${status.failedCount || 1})`,
          classes: 'border-red-300 bg-red-50 text-red-800',
          icon: <AlertTriangle className="h-3.5 w-3.5 text-red-600" />,
        };
      case 'PENDING_SYNC':
        return {
          label: `Pending Sync (${status.pendingCount})`,
          classes: 'border-indigo-300 bg-indigo-50 text-indigo-900',
          icon: <CloudUpload className="h-3.5 w-3.5 text-indigo-600" />,
        };
      default:
        return {
          label: 'Online',
          classes: 'border-emerald-200 bg-emerald-50 text-emerald-800',
          icon: <Wifi className="h-3.5 w-3.5 text-emerald-600" />,
        };
    }
  })();

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setPanelOpen((o) => !o)}
        className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-full border px-2.5 sm:px-3 py-1 text-xs font-semibold transition-colors hover:brightness-95 ${pillConfig.classes}`}
        title="Connectivity & Offline Sync Status"
      >
        {pillConfig.icon}
        <span>{pillConfig.label}</span>
      </button>

      {panelOpen && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setPanelOpen(false)} />
          <div className="fixed sm:absolute right-3 sm:right-0 top-16 sm:top-11 z-50 w-[calc(100vw-24px)] sm:w-96 rounded-xl border border-slate-200 bg-white p-4 shadow-xl">
            <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-bold text-navy-900">
                  Connectivity &amp; Offline Billing
                </h3>
                <p className="text-xs text-slate-500">
                  {status.runtimeType === 'LOCAL_DUAL'
                    ? 'Local Dual-Mode Runtime (Neon Cloud + Local SQLite)'
                    : 'Cloud Runtime (Vercel + Neon PostgreSQL)'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPanelOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                aria-label="Close sync panel"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {actionMessage && (
              <div className="mt-3 flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-xs text-emerald-800">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                <div className="flex-1">{actionMessage}</div>
                <button type="button" onClick={clearNotices} className="text-emerald-600 hover:underline">
                  Dismiss
                </button>
              </div>
            )}

            {(actionError || status.lastSyncError) && (
              <div className="mt-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-800">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                <div className="flex-1">
                  <p className="font-semibold">Sync Issue (Local Data Preserved)</p>
                  <p className="mt-0.5">{actionError || status.lastSyncError}</p>
                </div>
              </div>
            )}

            <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-lg border border-slate-100 bg-slate-50 p-2.5">
                <p className="text-[11px] font-medium text-slate-500">Active Mode</p>
                <p className="mt-0.5 font-bold text-slate-900">{status.activeMode}</p>
              </div>
              <div className="rounded-lg border border-slate-100 bg-slate-50 p-2.5">
                <p className="text-[11px] font-medium text-slate-500">Sync Status</p>
                <p className="mt-0.5 font-bold text-slate-900">{status.syncStatus.replace('_', ' ')}</p>
              </div>
              {status.runtimeType === 'LOCAL_DUAL' && (
                <>
                  <div className="rounded-lg border border-slate-100 bg-slate-50 p-2.5">
                    <p className="text-[11px] font-medium text-slate-500">Local SQLite SKUs</p>
                    <p className="mt-0.5 font-bold text-slate-900">
                      {status.sqliteProductCount.toLocaleString('en-IN')}
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-100 bg-slate-50 p-2.5">
                    <p className="text-[11px] font-medium text-slate-500">Next Offline Bill #</p>
                    <p className="mt-0.5 font-mono text-[11px] font-bold text-navy-900">
                      {status.offlineSeriesPreview}
                    </p>
                  </div>
                </>
              )}
            </div>

            {status.runtimeType === 'LOCAL_DUAL' && (
              <>
                <div className="mt-3 flex flex-wrap gap-2">
                  {status.activeMode === 'ONLINE' ? (
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void switchMode('offline')}
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                    >
                      <WifiOff className="h-3.5 w-3.5" />
                      Switch to Offline
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void switchMode('auto')}
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 disabled:opacity-50"
                    >
                      <Wifi className="h-3.5 w-3.5" />
                      Reconnect Online
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={busyAction !== null || pendingTotal === 0}
                    onClick={() => void triggerSync()}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-navy-900 px-3 py-2 text-xs font-semibold text-white hover:bg-navy-800 disabled:opacity-50"
                  >
                    <CloudUpload className="h-3.5 w-3.5" />
                    {busyAction === 'sync'
                      ? 'Syncing...'
                      : status.failedCount > 0
                        ? `Retry Sync (${pendingTotal})`
                        : `Sync Now (${pendingTotal})`}
                  </button>
                </div>

                <div className="mt-2 flex gap-2">
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void triggerPull()}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <DownloadCloud className="h-3.5 w-3.5" />
                    {busyAction === 'pull' ? 'Refreshing...' : 'Refresh Local Catalog'}
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void refreshStatus(true)}
                    className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    title="Re-check Neon connectivity"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                  </button>
                </div>

                <Link
                  to="/settings?tab=offline"
                  onClick={() => setPanelOpen(false)}
                  className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-navy-900/20 bg-navy-900/5 px-3 py-2 text-xs font-semibold text-navy-900 hover:bg-navy-900/10"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  Conflicts ({status.openConflictCount}), Numbering &amp; Local Backups
                </Link>

                <div className="mt-3 border-t border-slate-100 pt-3">
                  <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    <span className="inline-flex items-center gap-1">
                      <Database className="h-3 w-3" />
                      Offline Sync Queue ({pendingTotal} pending)
                    </span>
                    {status.lastPullAt && (
                      <span className="font-normal normal-case text-slate-400">
                        Snapshot: {new Date(status.lastPullAt).toLocaleDateString('en-IN')}
                      </span>
                    )}
                  </div>

                  {loadingQueue ? (
                    <p className="mt-2 text-xs text-slate-400">Loading queue...</p>
                  ) : queueEntries.length === 0 ? (
                    <p className="mt-2 text-xs text-slate-500">
                      All local offline transactions are synced.
                    </p>
                  ) : (
                    <ul className="mt-2 max-h-40 space-y-1.5 overflow-y-auto">
                      {queueEntries.slice(0, 10).map((entry) => (
                        <li
                          key={entry.id}
                          className="flex items-center justify-between gap-2 rounded-md border border-slate-100 bg-slate-50 px-2.5 py-1.5 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="truncate font-semibold text-slate-800">
                              {entry.entity_type}
                            </p>
                            {entry.last_error && (
                              <p className="truncate text-[11px] text-red-600">{entry.last_error}</p>
                            )}
                          </div>
                          <span
                            className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              entry.status === 'SYNCED'
                                ? 'bg-emerald-100 text-emerald-700'
                                : entry.status === 'FAILED'
                                  ? 'bg-red-100 text-red-700'
                                  : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {entry.status}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}

export function OfflineModeBanner() {
  const { status, busyAction, triggerSync } = useRuntime();

  if (status.syncStatus === 'ONLINE') return null;

  if (status.syncStatus === 'OFFLINE') {
    return (
      <div className="no-print mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-950">
        <div className="flex items-center gap-2">
          <WifiOff className="h-4 w-4 shrink-0 text-amber-600" />
          <span>
            <strong>Offline Billing Mode Active</strong> — Saving locally to SQLite. Finalized bills use separate GST series{' '}
            <code className="rounded bg-amber-100 px-1.5 py-0.5 font-mono font-bold">
              {status.offlineSeriesPreview}
            </code>{' '}
            (never changed after sync).
          </span>
        </div>
        {(status.pendingCount > 0 || status.failedCount > 0) && (
          <span className="rounded-full bg-amber-200 px-2.5 py-0.5 font-bold text-amber-950">
            {status.pendingCount + status.failedCount} queued locally
          </span>
        )}
      </div>
    );
  }

  if (status.syncStatus === 'SYNCING') {
    return (
      <div className="no-print mb-4 flex items-center gap-2 rounded-xl border border-sky-200 bg-sky-50 px-4 py-2.5 text-xs font-medium text-sky-900">
        <RefreshCw className="h-4 w-4 animate-spin text-sky-600" />
        <span>Synchronizing offline transactions with Neon Cloud...</span>
      </div>
    );
  }

  if (status.syncStatus === 'SYNC_FAILED') {
    return (
      <div className="no-print mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-300 bg-red-50 px-4 py-2.5 text-xs text-red-900">
        <div className="flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0 text-red-600" />
          <span>
            <strong>Sync Failed</strong> — All {status.pendingCount + status.failedCount} offline
            transaction(s) remain safely preserved in local SQLite.
            {status.lastSyncError ? ` (${status.lastSyncError})` : ''}
          </span>
        </div>
        <button
          type="button"
          disabled={busyAction !== null}
          onClick={() => void triggerSync()}
          className="rounded-lg bg-red-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-50"
        >
          Retry Sync
        </button>
      </div>
    );
  }

  // PENDING_SYNC
  return (
    <div className="no-print mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-xs text-indigo-950">
      <div className="flex items-center gap-2">
        <CloudUpload className="h-4 w-4 shrink-0 text-indigo-600" />
        <span>
          <strong>Back Online</strong> — {status.pendingCount} offline transaction(s) waiting to sync
          to Neon Cloud.
        </span>
      </div>
      <button
        type="button"
        disabled={busyAction !== null}
        onClick={() => void triggerSync()}
        className="rounded-lg bg-navy-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-navy-800 disabled:opacity-50"
      >
        Sync Now
      </button>
    </div>
  );
}
