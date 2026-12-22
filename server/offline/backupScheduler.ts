import crypto from 'node:crypto';
import fs from 'node:fs';
import type Database from 'better-sqlite3';
import { openOfflineDb } from './db.js';
import { createOfflineBackup, listOfflineBackups, type OfflineBackupResult } from './backup.js';
import { offlineRuntime } from './runtime.js';

export type BackupFrequency = 'HOURLY' | 'DAILY' | 'WEEKLY';

export interface BackupScheduleConfig {
  enabled: boolean;
  frequency: BackupFrequency;
  dailyRetention: number;
  weeklyRetention: number;
  lastAutoBackupAt: string | null;
  lastAutoBackupPath: string | null;
  lastAutoBackupSha256: string | null;
  lastAutoBackupStatus: string | null;
}

const FREQUENCY_MS: Record<BackupFrequency, number> = {
  HOURLY: 60 * 60 * 1000,
  DAILY: 24 * 60 * 60 * 1000,
  WEEKLY: 7 * 24 * 60 * 60 * 1000,
};

let schedulerTimer: NodeJS.Timeout | null = null;
let backupInFlight = false;

export function getBackupScheduleConfig(sqlite: Database.Database): BackupScheduleConfig {
  const rows = sqlite
    .prepare(
      `SELECT key, value FROM sync_meta WHERE key IN (
         'backup_enabled',
         'backup_frequency',
         'backup_daily_retention',
         'backup_weekly_retention',
         'last_auto_backup_at',
         'last_auto_backup_path',
         'last_auto_backup_sha256',
         'last_auto_backup_status'
       )`
    )
    .all() as Array<{ key: string; value: string }>;
  const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));

  const freqRaw = (map.backup_frequency || 'DAILY').toUpperCase();
  const frequency: BackupFrequency =
    freqRaw === 'HOURLY' || freqRaw === 'WEEKLY' ? freqRaw : 'DAILY';

  return {
    enabled: map.backup_enabled !== 'false',
    frequency,
    dailyRetention: Math.max(1, Math.min(90, Number(map.backup_daily_retention ?? 7))),
    weeklyRetention: Math.max(1, Math.min(52, Number(map.backup_weekly_retention ?? 4))),
    lastAutoBackupAt: map.last_auto_backup_at || null,
    lastAutoBackupPath: map.last_auto_backup_path || null,
    lastAutoBackupSha256: map.last_auto_backup_sha256 || null,
    lastAutoBackupStatus: map.last_auto_backup_status || null,
  };
}

export function updateBackupScheduleConfig(
  sqlite: Database.Database,
  input: Partial<{
    enabled: boolean;
    frequency: BackupFrequency;
    dailyRetention: number;
    weeklyRetention: number;
  }>,
  ownerId?: string | null
): BackupScheduleConfig {
  const current = getBackupScheduleConfig(sqlite);
  const next: BackupScheduleConfig = {
    ...current,
    enabled: input.enabled ?? current.enabled,
    frequency: input.frequency ?? current.frequency,
    dailyRetention:
      input.dailyRetention !== undefined
        ? Math.max(1, Math.min(90, Math.floor(input.dailyRetention)))
        : current.dailyRetention,
    weeklyRetention:
      input.weeklyRetention !== undefined
        ? Math.max(1, Math.min(52, Math.floor(input.weeklyRetention)))
        : current.weeklyRetention,
  };

  const now = new Date().toISOString();
  sqlite
    .transaction(() => {
      const setMeta = sqlite.prepare(
        `INSERT INTO sync_meta (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      );
      setMeta.run('backup_enabled', String(next.enabled), now);
      setMeta.run('backup_frequency', next.frequency, now);
      setMeta.run('backup_daily_retention', String(next.dailyRetention), now);
      setMeta.run('backup_weekly_retention', String(next.weeklyRetention), now);

      sqlite
        .prepare(
          `INSERT INTO audit_logs (id, user_id, action, entity_type, details_json, created_at)
           VALUES (?, ?, 'BACKUP_SCHEDULE_UPDATED', 'BACKUP', ?, ?)`
        )
        .run(
          crypto.randomUUID(),
          ownerId ?? null,
          JSON.stringify({
            enabled: next.enabled,
            frequency: next.frequency,
            dailyRetention: next.dailyRetention,
            weeklyRetention: next.weeklyRetention,
          }),
          now
        );
    })
    .immediate();

  return getBackupScheduleConfig(sqlite);
}

/**
 * Prunes expired automatic backups according to daily/weekly retention limits.
 * NEVER deletes manual, initial-import, or pre-restore safety backups.
 */
export function pruneExpiredAutoBackups(
  backupDir: string | undefined,
  dailyRetention: number,
  weeklyRetention: number
): string[] {
  const all = listOfflineBackups(backupDir);
  const removed: string[] = [];

  const autoDaily = all.filter(
    (b) => b.filename.includes('-auto-daily.db') || b.filename.includes('-auto-hourly.db')
  );
  const autoWeekly = all.filter((b) => b.filename.includes('-auto-weekly.db'));

  const deleteBackup = (backupPath: string) => {
    try {
      if (fs.existsSync(backupPath)) fs.unlinkSync(backupPath);
      if (fs.existsSync(`${backupPath}.sha256`)) fs.unlinkSync(`${backupPath}.sha256`);
      removed.push(backupPath);
    } catch {
      // ignore individual unlink failure
    }
  };

  for (const stale of autoDaily.slice(dailyRetention)) {
    deleteBackup(stale.backupPath);
  }
  for (const stale of autoWeekly.slice(weeklyRetention)) {
    deleteBackup(stale.backupPath);
  }

  return removed;
}

/**
 * Runs a non-blocking hot SQLite backup if due (or when force=true),
 * verifies integrity + SHA-256, and applies retention pruning.
 */
export async function runScheduledBackupIfDue(options?: {
  dbPath?: string;
  backupDir?: string;
  force?: boolean;
  label?: string;
  ownerId?: string | null;
}): Promise<{
  ran: boolean;
  backup: OfflineBackupResult | null;
  prunedCount: number;
}> {
  if (backupInFlight) {
    return { ran: false, backup: null, prunedCount: 0 };
  }

  const dbPath = options?.dbPath ?? offlineRuntime.getDbPathOverride();
  const { sqlite } = openOfflineDb(dbPath);
  const config = getBackupScheduleConfig(sqlite);

  if (!options?.force) {
    if (!config.enabled) {
      return { ran: false, backup: null, prunedCount: 0 };
    }
    const intervalMs = FREQUENCY_MS[config.frequency];
    const lastMs = config.lastAutoBackupAt ? new Date(config.lastAutoBackupAt).getTime() : 0;
    if (lastMs > 0 && Date.now() - lastMs < intervalMs) {
      return { ran: false, backup: null, prunedCount: 0 };
    }
  }

  backupInFlight = true;
  try {
    const label =
      options?.label ||
      (options?.force ? 'manual' : `auto-${config.frequency.toLowerCase()}`);

    const backup = await createOfflineBackup({
      sourceDbPath: dbPath,
      backupDir: options?.backupDir,
      label,
    });

    const now = new Date().toISOString();
    const setMeta = sqlite.prepare(
      `INSERT INTO sync_meta (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    );

    if (!options?.force || label.startsWith('auto-')) {
      setMeta.run('last_auto_backup_at', backup.createdAt, now);
      setMeta.run('last_auto_backup_path', backup.backupPath, now);
      setMeta.run('last_auto_backup_sha256', backup.sha256, now);
      setMeta.run('last_auto_backup_status', 'OK', now);
    }

    const pruned = pruneExpiredAutoBackups(
      options?.backupDir,
      config.dailyRetention,
      config.weeklyRetention
    );

    sqlite
      .prepare(
        `INSERT INTO audit_logs (id, user_id, action, entity_type, details_json, created_at)
         VALUES (?, ?, 'OFFLINE_BACKUP_CREATED', 'BACKUP', ?, ?)`
      )
      .run(
        crypto.randomUUID(),
        options?.ownerId ?? null,
        JSON.stringify({
          label,
          backupPath: backup.backupPath,
          sizeBytes: backup.sizeBytes,
          sha256: backup.sha256,
          prunedCount: pruned.length,
        }),
        now
      );

    return { ran: true, backup, prunedCount: pruned.length };
  } finally {
    backupInFlight = false;
  }
}

export function startBackupScheduler(checkIntervalMs = 15 * 60 * 1000): void {
  if (schedulerTimer || !offlineRuntime.isLocalDualModeEnabled()) return;
  schedulerTimer = setInterval(() => {
    void runScheduledBackupIfDue().catch((err) => {
      console.error('[Backup Scheduler Error]', err instanceof Error ? err.message : String(err));
    });
  }, checkIntervalMs);
  schedulerTimer.unref();
}

export function stopBackupScheduler(): void {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
}
