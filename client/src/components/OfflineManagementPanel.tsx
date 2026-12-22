import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CloudUpload,
  DatabaseBackup,
  DownloadCloud,
  FileText,
  HardDrive,
  Lock,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { apiRequest } from '@/lib/api';
import { useRuntime } from '@/context/RuntimeContext';
import { ConfirmDialog } from './ConfirmDialog';

interface SyncConflictItem {
  id: string;
  queueId: string | null;
  clientTxId: string | null;
  entityType: string;
  localId: string;
  remoteId: string | null;
  conflictReason: string;
  recommendedResolution: 'KEEP_CLOUD' | 'KEEP_LOCAL' | 'APPLY_DELTA' | 'PRESERVE_BOTH' | 'DISMISS';
  localSnapshot: Record<string, unknown>;
  remoteSnapshot: Record<string, unknown> | null;
  resolutionStatus: string;
  createdAt: string;
  resolvedAt: string | null;
}

interface NumberingPreset {
  id: string;
  label: string;
  prefix: string;
  format: string;
  example: string;
  length: number;
  compliant16Char: boolean;
  note: string;
}

interface NumberingConfig {
  prefix: string;
  format: string;
  currentFy: string;
  nextSequence: number;
  preview: string;
  previewLength: number;
  compliantWith16CharLimit: boolean;
  lockedForFy: boolean;
  finalizedCountInFy: number;
  confirmedFy: string | null;
  lastFinalizedFy: string | null;
  requiresFyConfirmation: boolean;
  caApprovalWarning: string;
  presets: NumberingPreset[];
}

interface BackupSchedule {
  enabled: boolean;
  frequency: 'HOURLY' | 'DAILY' | 'WEEKLY';
  dailyRetention: number;
  weeklyRetention: number;
  lastAutoBackupAt: string | null;
  lastAutoBackupPath: string | null;
  lastAutoBackupSha256: string | null;
  lastAutoBackupStatus: string | null;
}

interface BackupEntry {
  filename: string;
  backupPath: string;
  sizeBytes: number;
  modifiedAt: string;
  hasChecksum: boolean;
}

export function OfflineManagementPanel() {
  const { status, busyAction, switchMode, triggerSync, triggerPull, refreshStatus } = useRuntime();
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [conflicts, setConflicts] = useState<SyncConflictItem[]>([]);
  const [numbering, setNumbering] = useState<NumberingConfig | null>(null);
  const [numPrefix, setNumPrefix] = useState('SE-OFF');
  const [numFormat, setNumFormat] = useState('SE-OFF/{FY}/{SEQ}');
  const [savingNumbering, setSavingNumbering] = useState(false);

  const [schedule, setSchedule] = useState<BackupSchedule | null>(null);
  const [backups, setBackups] = useState<BackupEntry[]>([]);
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [runningBackup, setRunningBackup] = useState(false);
  const [verifyingPath, setVerifyingPath] = useState<string | null>(null);
  const [restoreTarget, setRestoreTarget] = useState<BackupEntry | null>(null);
  const [restoringBackup, setRestoringBackup] = useState(false);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [togglingAutoSync, setTogglingAutoSync] = useState(false);

  const isLocalDual = status.runtimeType === 'LOCAL_DUAL';

  const loadAll = useCallback(async () => {
    if (!isLocalDual) return;
    try {
      const [confRes, numRes, bakRes] = await Promise.all([
        apiRequest<{ conflicts: SyncConflictItem[] }>('/api/runtime/conflicts'),
        apiRequest<{ config: NumberingConfig }>('/api/runtime/numbering'),
        apiRequest<{ schedule: BackupSchedule; backups: BackupEntry[] }>('/api/runtime/backups'),
      ]);
      setConflicts(confRes.conflicts);
      setNumbering(numRes.config);
      setNumPrefix(numRes.config.prefix);
      setNumFormat(numRes.config.format);
      setSchedule(bakRes.schedule);
      setBackups(bakRes.backups);
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to load offline control center.',
      });
    }
  }, [isLocalDual]);

  useEffect(() => {
    void loadAll();
  }, [loadAll, status.lastSyncAt, status.openConflictCount]);

  if (!isLocalDual) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
        <div className="flex items-start gap-3">
          <Wifi className="mt-0.5 h-5 w-5 text-emerald-600 shrink-0" />
          <div>
            <h2 className="text-base font-semibold text-navy-900">
              Cloud Online Mode Active (Vercel + Neon PostgreSQL)
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              You are currently using the cloud web deployment. Local SQLite offline billing,
              conflict resolution, offline invoice series configuration, and scheduled local
              backups run exclusively on the local Windows desktop runtime and are never loaded on
              Vercel cloud servers.
            </p>
          </div>
        </div>
      </div>
    );
  }

  async function handleToggleAutoSync() {
    setTogglingAutoSync(true);
    setNotice(null);
    try {
      const next = !status.autoSyncEnabled;
      const res = await apiRequest<{ message: string }>('/api/runtime/autosync', {
        method: 'PUT',
        body: JSON.stringify({ enabled: next }),
      });
      await refreshStatus(false);
      setNotice({ type: 'success', text: res.message });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to update auto-sync setting.',
      });
    } finally {
      setTogglingAutoSync(false);
    }
  }

  async function handleResolveConflict(
    conflictId: string,
    action: SyncConflictItem['recommendedResolution']
  ) {
    setResolvingId(conflictId);
    setNotice(null);
    try {
      const res = await apiRequest<{ message: string }>(
        `/api/runtime/conflicts/${conflictId}/resolve`,
        {
          method: 'POST',
          body: JSON.stringify({ action }),
        }
      );
      setNotice({ type: 'success', text: res.message });
      await Promise.all([refreshStatus(false), loadAll()]);
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to resolve conflict.',
      });
    } finally {
      setResolvingId(null);
    }
  }

  async function handleSaveNumbering() {
    setSavingNumbering(true);
    setNotice(null);
    try {
      const res = await apiRequest<{ message: string; config: NumberingConfig }>(
        '/api/runtime/numbering',
        {
          method: 'PUT',
          body: JSON.stringify({ prefix: numPrefix, format: numFormat }),
        }
      );
      setNumbering(res.config);
      await refreshStatus(false);
      setNotice({ type: 'success', text: res.message });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to update offline invoice numbering.',
      });
    } finally {
      setSavingNumbering(false);
    }
  }

  async function handleConfirmFy() {
    if (!numbering) return;
    setSavingNumbering(true);
    setNotice(null);
    try {
      const res = await apiRequest<{ message: string; config: NumberingConfig }>(
        '/api/runtime/numbering/confirm-fy',
        {
          method: 'POST',
          body: JSON.stringify({ fy: numbering.currentFy }),
        }
      );
      setNumbering(res.config);
      setNotice({ type: 'success', text: res.message });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to confirm financial year.',
      });
    } finally {
      setSavingNumbering(false);
    }
  }

  async function handleSaveSchedule() {
    if (!schedule) return;
    setSavingSchedule(true);
    setNotice(null);
    try {
      const res = await apiRequest<{ message: string; schedule: BackupSchedule }>(
        '/api/runtime/backups/config',
        {
          method: 'PUT',
          body: JSON.stringify({
            enabled: schedule.enabled,
            frequency: schedule.frequency,
            dailyRetention: schedule.dailyRetention,
            weeklyRetention: schedule.weeklyRetention,
          }),
        }
      );
      setSchedule(res.schedule);
      setNotice({ type: 'success', text: res.message });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to save backup schedule.',
      });
    } finally {
      setSavingSchedule(false);
    }
  }

  async function handleRunBackupNow() {
    setRunningBackup(true);
    setNotice(null);
    try {
      const res = await apiRequest<{ message: string; backups: BackupEntry[] }>(
        '/api/runtime/backups/run',
        { method: 'POST' }
      );
      setBackups(res.backups);
      setNotice({ type: 'success', text: res.message });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Backup failed.',
      });
    } finally {
      setRunningBackup(false);
    }
  }

  async function handleVerifyBackup(entry: BackupEntry) {
    setVerifyingPath(entry.backupPath);
    setNotice(null);
    try {
      const res = await apiRequest<{
        verification: { valid: boolean; checksumMatched: boolean | null; integrityOk: boolean; error?: string };
      }>('/api/runtime/backups/verify', {
        method: 'POST',
        body: JSON.stringify({ backupPath: entry.backupPath }),
      });
      const v = res.verification;
      setNotice({
        type: v.valid ? 'success' : 'error',
        text: v.valid
          ? `Backup "${entry.filename}" verified: SQLite integrity OK & SHA-256 checksum matched.`
          : `Backup "${entry.filename}" verification FAILED: ${v.error || 'Integrity error'}`,
      });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Verification failed.',
      });
    } finally {
      setVerifyingPath(null);
    }
  }

  async function handleConfirmRestore() {
    if (!restoreTarget) return;
    setRestoringBackup(true);
    setNotice(null);
    try {
      const res = await apiRequest<{ message: string }>('/api/runtime/backups/restore', {
        method: 'POST',
        body: JSON.stringify({ backupPath: restoreTarget.backupPath }),
      });
      setRestoreTarget(null);
      setNotice({ type: 'success', text: res.message });
      await Promise.all([refreshStatus(false), loadAll()]);
    } catch (err) {
      setRestoreTarget(null);
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Restore failed.',
      });
    } finally {
      setRestoringBackup(false);
    }
  }

  const openConflicts = conflicts.filter((c) => c.resolutionStatus === 'OPEN');
  const pendingTotal = status.pendingCount + status.failedCount;

  return (
    <div className="space-y-6">
      {notice && (
        <div
          className={`flex items-start gap-2.5 rounded-xl border p-3.5 text-sm ${
            notice.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-800'
          }`}
        >
          {notice.type === 'success' ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          ) : (
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          )}
          <span className="min-w-0 break-words">{notice.text}</span>
        </div>
      )}

      {/* 1. SYNCHRONIZATION & AUTO-SYNC */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-6 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h2 className="text-base font-semibold text-navy-900">
              Bidirectional Sync &amp; Connectivity
            </h2>
            <p className="text-xs text-slate-500">
              FIFO idempotent sync between local SQLite ({status.sqliteProductCount.toLocaleString('en-IN')} SKUs) and Neon PostgreSQL.
            </p>
          </div>
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700">
            <input
              type="checkbox"
              checked={Boolean(status.autoSyncEnabled)}
              disabled={togglingAutoSync}
              onChange={() => void handleToggleAutoSync()}
              className="h-4 w-4 rounded border-slate-300 text-navy-900"
            />
            Auto-Sync on Reconnect
          </label>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 text-xs">
          <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
            <p className="text-slate-500">Status</p>
            <p className="mt-1 font-bold text-navy-900">{status.syncStatus.replace('_', ' ')}</p>
          </div>
          <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
            <p className="text-slate-500">Pending / Failed</p>
            <p className="mt-1 font-bold text-slate-900">
              {status.pendingCount} pending / {status.failedCount} failed
            </p>
          </div>
          <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
            <p className="text-slate-500">Open Conflicts</p>
            <p className={`mt-1 font-bold ${openConflicts.length > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
              {openConflicts.length}
            </p>
          </div>
          <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
            <p className="text-slate-500">Last Successful Sync</p>
            <p className="mt-1 font-semibold text-slate-800 truncate">
              {status.lastSyncAt ? new Date(status.lastSyncAt).toLocaleString('en-IN') : 'Not yet synced'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {status.activeMode === 'ONLINE' ? (
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void switchMode('offline')}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
            >
              <WifiOff className="h-4 w-4" />
              Switch to Offline Mode
            </button>
          ) : (
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void switchMode('auto')}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 disabled:opacity-50"
            >
              <Wifi className="h-4 w-4" />
              Reconnect Online (Auto)
            </button>
          )}
          <button
            type="button"
            disabled={busyAction !== null || pendingTotal === 0}
            onClick={() => void triggerSync().then(loadAll)}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-navy-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-navy-800 disabled:opacity-50"
          >
            <CloudUpload className="h-4 w-4" />
            {busyAction === 'sync' ? 'Syncing...' : `Sync Now (${pendingTotal})`}
          </button>
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => void triggerPull().then(loadAll)}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <DownloadCloud className="h-4 w-4" />
            {busyAction === 'pull' ? 'Refreshing...' : 'Refresh Catalog from Neon'}
          </button>
        </div>
      </section>

      {/* 2. OWNER-ONLY CONFLICT RESOLUTION CENTER */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-6 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div>
            <h2 className="text-base font-semibold text-navy-900">
              Conflict Resolution Center (Owner Approval Required)
            </h2>
            <p className="text-xs text-slate-500">
              Financial and stock conflicts are never silently overwritten. Review Local vs Cloud values and approve explicitly.
            </p>
          </div>
          <span
            className={`rounded-full px-2.5 py-1 text-xs font-bold ${
              openConflicts.length > 0
                ? 'bg-red-100 text-red-800'
                : 'bg-emerald-100 text-emerald-800'
            }`}
          >
            {openConflicts.length} Open
          </span>
        </div>

        {conflicts.length === 0 ? (
          <div className="flex items-center gap-2 rounded-lg border border-emerald-100 bg-emerald-50/50 p-4 text-xs text-emerald-800">
            <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>No synchronization conflicts detected. Local SQLite and Neon Cloud are consistent.</span>
          </div>
        ) : (
          <div className="space-y-3">
            {conflicts.map((c) => (
              <div
                key={c.id}
                className={`rounded-xl border p-4 space-y-3 ${
                  c.resolutionStatus === 'OPEN'
                    ? 'border-red-200 bg-red-50/30'
                    : 'border-slate-200 bg-slate-50/60'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded bg-navy-900 px-2 py-0.5 text-[11px] font-bold text-white">
                        {c.entityType}
                      </span>
                      <span className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                        Recommended: {c.recommendedResolution.replace('_', ' ')}
                      </span>
                      <span className="text-[11px] text-slate-500">
                        {new Date(c.createdAt).toLocaleString('en-IN')}
                      </span>
                    </div>
                    <p className="mt-1.5 text-sm font-medium text-slate-900 break-words">
                      {c.conflictReason}
                    </p>
                    <p className="mt-0.5 font-mono text-[11px] text-slate-500 break-all">
                      Tx ID: {c.clientTxId || c.localId}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                      c.resolutionStatus === 'OPEN'
                        ? 'bg-red-100 text-red-700'
                        : 'bg-emerald-100 text-emerald-700'
                    }`}
                  >
                    {c.resolutionStatus}
                  </span>
                </div>

                <div className="grid gap-3 md:grid-cols-2">
                  <div className="rounded-lg border border-slate-200 bg-white p-3">
                    <p className="text-[11px] font-bold uppercase tracking-wide text-amber-800">
                      Local (Offline SQLite) Value
                    </p>
                    <pre className="mt-1.5 overflow-x-auto whitespace-pre-wrap break-all font-mono text-[11px] text-slate-700">
                      {JSON.stringify(c.localSnapshot, null, 2)}
                    </pre>
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-white p-3">
                    <p className="text-[11px] font-bold uppercase tracking-wide text-blue-800">
                      Cloud (Neon PostgreSQL) Value
                    </p>
                    <pre className="mt-1.5 overflow-x-auto whitespace-pre-wrap break-all font-mono text-[11px] text-slate-700">
                      {c.remoteSnapshot ? JSON.stringify(c.remoteSnapshot, null, 2) : 'No cloud record'}
                    </pre>
                  </div>
                </div>

                {c.resolutionStatus === 'OPEN' && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {c.entityType === 'STOCK' && (
                      <button
                        type="button"
                        disabled={resolvingId === c.id}
                        onClick={() => void handleResolveConflict(c.id, 'APPLY_DELTA')}
                        className="rounded-lg bg-navy-900 px-3 py-2 text-xs font-semibold text-white hover:bg-navy-800 disabled:opacity-50"
                      >
                        Approve Delta (Preserve Both Stock Changes)
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={resolvingId === c.id}
                      onClick={() => void handleResolveConflict(c.id, 'KEEP_CLOUD')}
                      className="rounded-lg border border-blue-300 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-900 hover:bg-blue-100 disabled:opacity-50"
                    >
                      Keep Cloud Value
                    </button>
                    <button
                      type="button"
                      disabled={resolvingId === c.id}
                      onClick={() => void handleResolveConflict(c.id, 'KEEP_LOCAL')}
                      className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                    >
                      Keep Local Value
                    </button>
                    <button
                      type="button"
                      disabled={resolvingId === c.id}
                      onClick={() => void handleResolveConflict(c.id, 'PRESERVE_BOTH')}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      Preserve Both Versions
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 3. OFFLINE INVOICE NUMBERING CONFIGURATION */}
      {numbering && (
        <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-6 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <FileText className="h-4 w-4 text-navy-900" />
              <h2 className="text-base font-semibold text-navy-900">
                Offline GST Invoice Series (FY {numbering.currentFy})
              </h2>
            </div>
            {numbering.lockedForFy && (
              <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">
                <Lock className="h-3.5 w-3.5" />
                Locked ({numbering.finalizedCountInFy} finalized in FY {numbering.currentFy})
              </span>
            )}
          </div>

          <div
            className={`rounded-lg border p-3 text-xs ${
              numbering.compliantWith16CharLimit
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-amber-300 bg-amber-50 text-amber-950'
            }`}
          >
            <p className="font-semibold">
              Next Offline Bill Preview:{' '}
              <code className="rounded bg-white/80 px-1.5 py-0.5 font-mono font-bold">
                {numbering.preview}
              </code>{' '}
              ({numbering.previewLength} / 16 characters max under CGST Rule 46(b))
            </p>
            <p className="mt-1">{numbering.caApprovalWarning}</p>
          </div>

          {numbering.requiresFyConfirmation && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-indigo-200 bg-indigo-50 p-3 text-xs text-indigo-950">
              <span>
                New Financial Year <strong>{numbering.currentFy}</strong> requires owner confirmation before issuing the first offline invoice.
              </span>
              <button
                type="button"
                disabled={savingNumbering}
                onClick={() => void handleConfirmFy()}
                className="rounded-lg bg-indigo-700 px-3 py-1.5 font-semibold text-white hover:bg-indigo-800"
              >
                Confirm Start of FY {numbering.currentFy}
              </button>
            </div>
          )}

          <div className="grid gap-2 sm:grid-cols-2">
            {numbering.presets.map((p) => (
              <button
                key={p.id}
                type="button"
                disabled={numbering.lockedForFy}
                onClick={() => {
                  setNumPrefix(p.prefix);
                  setNumFormat(p.format);
                }}
                className={`rounded-lg border p-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                  numFormat === p.format && numPrefix === p.prefix
                    ? 'border-navy-900 bg-navy-900/5'
                    : 'border-slate-200 hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-navy-900">{p.example}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                      p.compliant16Char
                        ? 'bg-emerald-100 text-emerald-700'
                        : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {p.length} chars
                  </span>
                </div>
                <p className="mt-1 text-[11px] font-medium text-slate-700">{p.label}</p>
                <p className="mt-0.5 text-[11px] text-slate-500">{p.note}</p>
              </button>
            ))}
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-medium text-slate-700">Offline Prefix</label>
              <input
                type="text"
                value={numPrefix}
                disabled={numbering.lockedForFy}
                onChange={(e) => setNumPrefix(e.target.value.toUpperCase())}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono disabled:bg-slate-100"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700">
                Format Pattern (supports {'{PREFIX}'}, {'{FY}'}, {'{FY_SHORT}'}, {'{SEQ}'})
              </label>
              <input
                type="text"
                value={numFormat}
                disabled={numbering.lockedForFy}
                onChange={(e) => setNumFormat(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono disabled:bg-slate-100"
              />
            </div>
          </div>

          <button
            type="button"
            disabled={numbering.lockedForFy || savingNumbering}
            onClick={() => void handleSaveNumbering()}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-navy-900 px-4 py-2 text-xs font-semibold text-white hover:bg-navy-800 disabled:opacity-50"
          >
            {savingNumbering ? <RefreshCw className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />}
            Save Offline Numbering Format
          </button>
        </section>
      )}

      {/* 4. AUTOMATIC & MANUAL LOCAL SQLITE BACKUPS */}
      {schedule && (
        <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-6 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <DatabaseBackup className="h-4 w-4 text-navy-900" />
              <div>
                <h2 className="text-base font-semibold text-navy-900">
                  Local SQLite Scheduled Backups &amp; Verified Restore
                </h2>
                <p className="text-xs text-slate-500">
                  Non-blocking hot backups with SHA-256 verification and automatic pre-restore safety snapshots.
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={runningBackup}
              onClick={() => void handleRunBackupNow()}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-navy-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-navy-800 disabled:opacity-50"
            >
              <HardDrive className="h-4 w-4" />
              {runningBackup ? 'Creating Backup...' : 'Create Backup Now'}
            </button>
          </div>

          <div className="grid gap-3 sm:grid-cols-4">
            <label className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={schedule.enabled}
                onChange={(e) => setSchedule({ ...schedule, enabled: e.target.checked })}
                className="h-4 w-4 rounded border-slate-300"
              />
              Enable Auto Backups
            </label>
            <div>
              <label className="block text-[11px] font-medium text-slate-600">Frequency</label>
              <select
                value={schedule.frequency}
                onChange={(e) =>
                  setSchedule({
                    ...schedule,
                    frequency: e.target.value as BackupSchedule['frequency'],
                  })
                }
                className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              >
                <option value="HOURLY">Hourly</option>
                <option value="DAILY">Daily (Recommended)</option>
                <option value="WEEKLY">Weekly</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600">
                Keep Daily Backups
              </label>
              <input
                type="number"
                min={1}
                max={90}
                value={schedule.dailyRetention}
                onChange={(e) =>
                  setSchedule({ ...schedule, dailyRetention: Number(e.target.value) || 7 })
                }
                className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600">
                Keep Weekly Backups
              </label>
              <input
                type="number"
                min={1}
                max={52}
                value={schedule.weeklyRetention}
                onChange={(e) =>
                  setSchedule({ ...schedule, weeklyRetention: Number(e.target.value) || 4 })
                }
                className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-500">
              Last Auto Backup:{' '}
              <strong>
                {schedule.lastAutoBackupAt
                  ? new Date(schedule.lastAutoBackupAt).toLocaleString('en-IN')
                  : 'None yet'}
              </strong>
            </p>
            <button
              type="button"
              disabled={savingSchedule}
              onClick={() => void handleSaveSchedule()}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
            >
              {savingSchedule ? 'Saving...' : 'Save Backup Schedule'}
            </button>
          </div>

          <div className="space-y-2">
            {backups.length === 0 ? (
              <p className="text-xs text-slate-500">No local SQLite backups created yet.</p>
            ) : (
              backups.slice(0, 12).map((b) => (
                <div
                  key={b.backupPath}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-mono font-semibold text-slate-900">{b.filename}</p>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      {new Date(b.modifiedAt).toLocaleString('en-IN')} &middot;{' '}
                      {(b.sizeBytes / (1024 * 1024)).toFixed(2)} MB &middot;{' '}
                      {b.hasChecksum ? 'SHA-256 Protected' : 'No checksum sidecar'}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      disabled={verifyingPath === b.backupPath}
                      onClick={() => void handleVerifyBackup(b)}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                      {verifyingPath === b.backupPath ? 'Checking...' : 'Verify'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setRestoreTarget(b)}
                      className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Restore
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      )}

      <ConfirmDialog
        open={Boolean(restoreTarget)}
        title="Restore Local Offline Database?"
        description={
          restoreTarget
            ? `This will verify SHA-256 & SQLite integrity on "${restoreTarget.filename}", automatically save a pre-restore safety backup of your current local SQLite database, and then restore the selected snapshot.`
            : ''
        }
        confirmLabel={restoringBackup ? 'Restoring...' : 'Verify & Restore Backup'}
        tone="warning"
        busy={restoringBackup}
        onCancel={() => setRestoreTarget(null)}
        onConfirm={() => void handleConfirmRestore()}
      />
    </div>
  );
}
