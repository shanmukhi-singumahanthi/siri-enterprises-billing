import { checkDatabaseHealth } from '../db/index.js';

export type RuntimeType = 'CLOUD' | 'LOCAL_DUAL';
export type RuntimeModePreference = 'auto' | 'online' | 'offline';
export type ActiveMode = 'ONLINE' | 'OFFLINE';
export type SyncUiStatus = 'ONLINE' | 'OFFLINE' | 'PENDING_SYNC' | 'SYNCING' | 'SYNC_FAILED';

export interface RuntimeStateSnapshot {
  runtimeType: RuntimeType;
  modePreference: RuntimeModePreference;
  activeMode: ActiveMode;
  syncStatus: SyncUiStatus;
  neonReachable: boolean;
  sqliteReady: boolean;
  sqliteProductCount: number;
  pendingCount: number;
  failedCount: number;
  openConflictCount: number;
  lastPullAt: string | null;
  lastSyncAt: string | null;
  lastSyncError: string | null;
  offlineSeriesPreview: string;
}

class OfflineRuntimeManager {
  private enabled = false;
  private modePreference: RuntimeModePreference = 'auto';
  private dbPathOverride?: string;
  private neonReachable = true;
  private lastProbeAt = 0;
  private probePromise: Promise<boolean> | null = null;
  private syncing = false;
  private lastSyncAt: string | null = null;
  private lastSyncError: string | null = null;

  private readonly PROBE_TTL_MS = 10_000;
  private readonly PROBE_TIMEOUT_MS = 3_000;

  isCloudServerless(): boolean {
    return process.env.VERCEL === '1' || Boolean(process.env.VERCEL_ENV);
  }

  enableLocalDualMode(options?: {
    modePreference?: RuntimeModePreference;
    dbPath?: string;
  }): void {
    if (this.isCloudServerless()) return;
    this.enabled = true;
    const envPref = (process.env.SIRI_RUNTIME_MODE || '').toLowerCase();
    if (options?.modePreference) {
      this.modePreference = options.modePreference;
    } else if (envPref === 'offline' || envPref === 'online' || envPref === 'auto') {
      this.modePreference = envPref;
    } else {
      this.modePreference = 'auto';
    }
    this.dbPathOverride = options?.dbPath;
    this.lastProbeAt = 0;
  }

  disableLocalDualMode(): void {
    this.enabled = false;
    this.dbPathOverride = undefined;
    this.syncing = false;
  }

  isLocalDualModeEnabled(): boolean {
    return this.enabled && !this.isCloudServerless();
  }

  getDbPathOverride(): string | undefined {
    return this.dbPathOverride;
  }

  setModePreference(pref: RuntimeModePreference): void {
    this.modePreference = pref;
    this.lastProbeAt = 0;
  }

  getModePreference(): RuntimeModePreference {
    return this.modePreference;
  }

  setSyncing(value: boolean): void {
    this.syncing = value;
  }

  isSyncing(): boolean {
    return this.syncing;
  }

  recordSyncSuccess(syncedAtIso: string): void {
    this.lastSyncAt = syncedAtIso;
    this.lastSyncError = null;
  }

  recordSyncFailure(errorMessage: string): void {
    this.lastSyncError = errorMessage;
  }

  markNeonUnreachable(): void {
    this.neonReachable = false;
    this.lastProbeAt = Date.now();
  }

  async probeNeonReachability(force = false): Promise<boolean> {
    if (!force && Date.now() - this.lastProbeAt < this.PROBE_TTL_MS) {
      return this.neonReachable;
    }
    if (this.probePromise) return this.probePromise;

    this.probePromise = (async () => {
      try {
        const result = await Promise.race([
          checkDatabaseHealth(),
          new Promise<{ connected: boolean }>((resolve) =>
            setTimeout(() => resolve({ connected: false }), this.PROBE_TIMEOUT_MS)
          ),
        ]);
        this.neonReachable = Boolean(result.connected);
      } catch {
        this.neonReachable = false;
      } finally {
        this.lastProbeAt = Date.now();
        this.probePromise = null;
      }
      return this.neonReachable;
    })();

    return this.probePromise;
  }

  async resolveActiveMode(forceProbe = false): Promise<ActiveMode> {
    if (!this.isLocalDualModeEnabled()) {
      return 'ONLINE';
    }
    if (this.modePreference === 'offline') {
      return 'OFFLINE';
    }
    if (this.modePreference === 'online') {
      return 'ONLINE';
    }
    const reachable = await this.probeNeonReachability(forceProbe);
    return reachable ? 'ONLINE' : 'OFFLINE';
  }

  async getStatusSnapshot(forceProbe = false): Promise<RuntimeStateSnapshot> {
    if (!this.isLocalDualModeEnabled()) {
      return {
        runtimeType: 'CLOUD',
        modePreference: 'online',
        activeMode: 'ONLINE',
        syncStatus: 'ONLINE',
        neonReachable: true,
        sqliteReady: false,
        sqliteProductCount: 0,
        pendingCount: 0,
        failedCount: 0,
        openConflictCount: 0,
        lastPullAt: null,
        lastSyncAt: null,
        lastSyncError: null,
        offlineSeriesPreview: 'SE-OFF/{FY}/0001',
      };
    }

    const activeMode = await this.resolveActiveMode(forceProbe);

    let sqliteReady = false;
    let sqliteProductCount = 0;
    let pendingCount = 0;
    let failedCount = 0;
    let openConflictCount = 0;
    let lastPullAt: string | null = null;
    let lastSyncAt = this.lastSyncAt;
    let offlineSeriesPreview = 'SE-OFF/{FY}/0001';

    try {
      const [{ openOfflineDb }, { previewNextOfflineInvoiceNumber }] = await Promise.all([
        import('./db.js'),
        import('./numbering.js'),
      ]);
      const { sqlite } = openOfflineDb(this.dbPathOverride);
      sqliteReady = true;

      sqliteProductCount = (
        sqlite.prepare(`SELECT count(*) AS c FROM products WHERE is_active = 1`).get() as { c: number }
      ).c;
      pendingCount = (
        sqlite
          .prepare(`SELECT count(*) AS c FROM sync_queue WHERE status = 'PENDING'`)
          .get() as { c: number }
      ).c;
      failedCount = (
        sqlite
          .prepare(`SELECT count(*) AS c FROM sync_queue WHERE status = 'FAILED'`)
          .get() as { c: number }
      ).c;
      openConflictCount = (
        sqlite
          .prepare(`SELECT count(*) AS c FROM sync_conflicts WHERE resolution_status = 'OPEN'`)
          .get() as { c: number }
      ).c;

      const metaRows = sqlite
        .prepare(`SELECT key, value FROM sync_meta WHERE key IN ('last_neon_pull_at', 'last_sync_at', 'last_sync_error')`)
        .all() as Array<{ key: string; value: string }>;
      const meta = Object.fromEntries(metaRows.map((r) => [r.key, r.value]));
      lastPullAt = meta.last_neon_pull_at ?? null;
      if (!lastSyncAt && meta.last_sync_at) {
        lastSyncAt = meta.last_sync_at;
      }
      offlineSeriesPreview = previewNextOfflineInvoiceNumber(sqlite);
    } catch {
      sqliteReady = false;
    }

    let syncStatus: SyncUiStatus = 'ONLINE';
    if (this.syncing) {
      syncStatus = 'SYNCING';
    } else if (activeMode === 'OFFLINE') {
      syncStatus = 'OFFLINE';
    } else if (failedCount > 0 || Boolean(this.lastSyncError)) {
      syncStatus = 'SYNC_FAILED';
    } else if (pendingCount > 0) {
      syncStatus = 'PENDING_SYNC';
    } else {
      syncStatus = 'ONLINE';
    }

    return {
      runtimeType: 'LOCAL_DUAL',
      modePreference: this.modePreference,
      activeMode,
      syncStatus,
      neonReachable: this.neonReachable,
      sqliteReady,
      sqliteProductCount,
      pendingCount,
      failedCount,
      openConflictCount,
      lastPullAt,
      lastSyncAt,
      lastSyncError: this.lastSyncError,
      offlineSeriesPreview,
    };
  }
}

export const offlineRuntime = new OfflineRuntimeManager();
