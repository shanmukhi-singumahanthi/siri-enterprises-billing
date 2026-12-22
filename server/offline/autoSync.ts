import type Database from 'better-sqlite3';
import { openOfflineDb } from './db.js';
import { offlineRuntime } from './runtime.js';
import { syncPendingTransactions, type SyncRunResult, type SyncTargetAdapter } from './syncEngine.js';

let autoSyncTimer: NodeJS.Timeout | null = null;
let previousReachable = true;

export function isAutoSyncEnabled(sqlite: Database.Database): boolean {
  const row = sqlite
    .prepare(`SELECT value FROM sync_meta WHERE key = 'auto_sync_enabled'`)
    .get() as { value: string } | undefined;
  return row?.value !== 'false';
}

export function setAutoSyncEnabled(sqlite: Database.Database, enabled: boolean): boolean {
  const now = new Date().toISOString();
  sqlite
    .prepare(
      `INSERT INTO sync_meta (key, value, updated_at) VALUES ('auto_sync_enabled', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    )
    .run(String(enabled), now);
  return enabled;
}

/**
 * Checks if internet/Neon connectivity is available and automatically runs FIFO sync
 * for pending local transactions without interrupting the user.
 */
export async function checkAndRunAutoSync(options?: {
  dbPath?: string;
  adapter?: SyncTargetAdapter;
  forceProbe?: boolean;
}): Promise<{
  triggered: boolean;
  reason?: string;
  result?: SyncRunResult;
}> {
  if (!offlineRuntime.isLocalDualModeEnabled()) {
    return { triggered: false, reason: 'local_dual_mode_disabled' };
  }
  if (offlineRuntime.getModePreference() === 'offline') {
    previousReachable = false;
    return { triggered: false, reason: 'manual_offline_mode' };
  }
  if (offlineRuntime.isSyncing()) {
    return { triggered: false, reason: 'already_syncing' };
  }

  const dbPath = options?.dbPath ?? offlineRuntime.getDbPathOverride();
  const { sqlite } = openOfflineDb(dbPath);

  if (!isAutoSyncEnabled(sqlite)) {
    return { triggered: false, reason: 'auto_sync_disabled' };
  }

  const pendingCount = (
    sqlite
      .prepare(`SELECT count(*) AS c FROM sync_queue WHERE status = 'PENDING'`)
      .get() as { c: number }
  ).c;

  const reachable = options?.adapter
    ? true
    : await offlineRuntime.probeNeonReachability(options?.forceProbe ?? true);

  if (!reachable) {
    previousReachable = false;
    return { triggered: false, reason: 'neon_unreachable' };
  }

  const justReconnected = !previousReachable;
  previousReachable = true;

  if (pendingCount === 0) {
    return { triggered: false, reason: 'no_pending_items' };
  }

  const result = await syncPendingTransactions({
    dbPath,
    retryFailed: justReconnected,
    adapter: options?.adapter,
    triggerSource: 'auto_reconnect',
  });

  return { triggered: true, result };
}

export function startAutoSyncMonitor(pollIntervalMs = 30_000): void {
  if (autoSyncTimer || !offlineRuntime.isLocalDualModeEnabled()) return;
  autoSyncTimer = setInterval(() => {
    void checkAndRunAutoSync({ forceProbe: true }).catch((err) => {
      console.error('[Auto-Sync Monitor Error]', err instanceof Error ? err.message : String(err));
    });
  }, pollIntervalMs);
  autoSyncTimer.unref();
}

export function stopAutoSyncMonitor(): void {
  if (autoSyncTimer) {
    clearInterval(autoSyncTimer);
    autoSyncTimer = null;
  }
}
