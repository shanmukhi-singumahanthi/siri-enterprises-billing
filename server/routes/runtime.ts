import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { offlineRuntime } from '../offline/runtime.js';
import { resolveOwnerFromRequest } from '../middleware/auth.js';
import { AppError, asyncHandler } from '../middleware/errorHandler.js';
import { createRateLimiter } from '../middleware/rateLimit.js';

export const runtimeRouter = Router();

const sensitiveOpsLimiter = createRateLimiter({
  windowMs: 5 * 60 * 1000,
  maxRequests: 20,
  message: 'Too many sync or restore operations. Please wait a few minutes and try again.',
});

const modeSchema = z.object({
  mode: z.enum(['auto', 'online', 'offline']),
});

const autoSyncSchema = z.object({
  enabled: z.boolean(),
});

const numberingUpdateSchema = z.object({
  prefix: z.string().trim().min(1).max(10),
  format: z.string().trim().min(5).max(40),
});

const confirmFySchema = z.object({
  fy: z.string().regex(/^\d{4}-\d{2}$/, 'Financial year must be in YYYY-YY format (e.g. 2027-28)'),
});

const resolveConflictSchema = z.object({
  action: z.enum(['KEEP_CLOUD', 'KEEP_LOCAL', 'APPLY_DELTA', 'PRESERVE_BOTH', 'DISMISS']),
  notes: z.string().trim().max(500).optional(),
});

const backupConfigSchema = z.object({
  enabled: z.boolean().optional(),
  frequency: z.enum(['HOURLY', 'DAILY', 'WEEKLY']).optional(),
  dailyRetention: z.coerce.number().int().min(1).max(90).optional(),
  weeklyRetention: z.coerce.number().int().min(1).max(52).optional(),
});

const backupPathSchema = z.object({
  backupPath: z.string().trim().min(3),
});

async function requireAnyModeOwner(req: Request, _res: Response, next: NextFunction) {
  try {
    const activeMode = await offlineRuntime.resolveActiveMode();
    if (activeMode === 'OFFLINE' && offlineRuntime.isLocalDualModeEnabled()) {
      const { resolveOfflineOwnerFromRequest } = await import('../offline/auth.js');
      const owner = resolveOfflineOwnerFromRequest(req);
      if (!owner) {
        next(new AppError(401, 'Authentication required. Please log in as Owner.', 'UNAUTHORIZED'));
        return;
      }
      req.owner = owner;
      next();
      return;
    }

    const owner = await resolveOwnerFromRequest(req);
    if (!owner) {
      next(new AppError(401, 'Authentication required. Please log in as Owner.', 'UNAUTHORIZED'));
      return;
    }
    req.owner = owner;
    next();
  } catch (err) {
    next(err);
  }
}

function assertLocalDualMode() {
  if (!offlineRuntime.isLocalDualModeEnabled()) {
    throw new AppError(
      400,
      'This offline management control is only available on the local desktop runtime.',
      'CLOUD_ONLY_RUNTIME'
    );
  }
}

/**
 * GET /api/runtime/status
 * Public minimal connectivity & sync indicator (exposes NO business financial records).
 */
runtimeRouter.get(
  '/status',
  asyncHandler(async (req, res) => {
    const forceProbe = req.query.probe === 'true';
    const snapshot = await offlineRuntime.getStatusSnapshot(forceProbe);
    let autoSyncEnabled = false;
    if (offlineRuntime.isLocalDualModeEnabled()) {
      try {
        const [{ openOfflineDb }, { isAutoSyncEnabled }] = await Promise.all([
          import('../offline/db.js'),
          import('../offline/autoSync.js'),
        ]);
        autoSyncEnabled = isAutoSyncEnabled(openOfflineDb(offlineRuntime.getDbPathOverride()).sqlite);
      } catch {
        autoSyncEnabled = false;
      }
    }
    res.json({ ...snapshot, autoSyncEnabled });
  })
);

/**
 * POST /api/runtime/mode
 */
runtimeRouter.post(
  '/mode',
  requireAnyModeOwner,
  asyncHandler(async (req, res) => {
    assertLocalDualMode();
    const data = modeSchema.parse(req.body);
    offlineRuntime.setModePreference(data.mode);
    const snapshot = await offlineRuntime.getStatusSnapshot(true);
    res.json({
      message: `Runtime mode set to ${data.mode.toUpperCase()} (active: ${snapshot.activeMode}).`,
      status: snapshot,
    });
  })
);

/**
 * PUT /api/runtime/autosync
 */
runtimeRouter.put(
  '/autosync',
  requireAnyModeOwner,
  asyncHandler(async (req, res) => {
    assertLocalDualMode();
    const data = autoSyncSchema.parse(req.body);
    const [{ openOfflineDb }, { setAutoSyncEnabled }] = await Promise.all([
      import('../offline/db.js'),
      import('../offline/autoSync.js'),
    ]);
    const enabled = setAutoSyncEnabled(
      openOfflineDb(offlineRuntime.getDbPathOverride()).sqlite,
      data.enabled
    );
    res.json({
      message: enabled
        ? 'Automatic synchronization on reconnect enabled.'
        : 'Automatic synchronization paused (manual Sync Now still available).',
      autoSyncEnabled: enabled,
    });
  })
);

/**
 * GET /api/runtime/queue
 */
runtimeRouter.get(
  '/queue',
  requireAnyModeOwner,
  asyncHandler(async (_req, res) => {
    if (!offlineRuntime.isLocalDualModeEnabled()) {
      res.json({ entries: [], conflicts: [], runtimeType: 'CLOUD' });
      return;
    }

    const [{ openOfflineDb }, { listSyncQueueEntries }, { listSyncConflicts }] = await Promise.all([
      import('../offline/db.js'),
      import('../offline/syncEngine.js'),
      import('../offline/conflicts.js'),
    ]);
    const { sqlite } = openOfflineDb(offlineRuntime.getDbPathOverride());
    const entries = listSyncQueueEntries(sqlite, 50);
    const conflicts = listSyncConflicts(sqlite, { onlyOpen: false, limit: 50 });

    res.json({
      entries,
      conflicts,
      runtimeType: 'LOCAL_DUAL',
    });
  })
);

/**
 * POST /api/runtime/sync
 */
runtimeRouter.post(
  '/sync',
  requireAnyModeOwner,
  sensitiveOpsLimiter,
  asyncHandler(async (_req, res) => {
    assertLocalDualMode();

    const reachable = await offlineRuntime.probeNeonReachability(true);
    if (!reachable) {
      throw new AppError(
        503,
        'Cannot sync right now — Neon PostgreSQL is unreachable. All local offline transactions remain safely preserved.',
        'NEON_UNREACHABLE'
      );
    }

    const { syncPendingTransactions } = await import('../offline/syncEngine.js');
    const result = await syncPendingTransactions({ retryFailed: true, triggerSource: 'manual' });
    const status = await offlineRuntime.getStatusSnapshot(false);

    res.json({
      message:
        result.failed === 0 && result.conflictsDetected === 0
          ? `Synchronized ${result.synced} offline transaction(s) cleanly.`
          : `Synced ${result.synced}, Conflicts ${result.conflictsDetected}, Failed ${result.failed}. All unresolved local records remain preserved.`,
      result,
      status,
    });
  })
);

/**
 * POST /api/runtime/pull
 */
runtimeRouter.post(
  '/pull',
  requireAnyModeOwner,
  asyncHandler(async (_req, res) => {
    assertLocalDualMode();

    const reachable = await offlineRuntime.probeNeonReachability(true);
    if (!reachable) {
      throw new AppError(
        503,
        'Cannot refresh local snapshot — Neon PostgreSQL is currently unreachable.',
        'NEON_UNREACHABLE'
      );
    }

    const { pullSnapshotFromNeon } = await import('../offline/pullFromNeon.js');
    const summary = await pullSnapshotFromNeon({
      dbPath: offlineRuntime.getDbPathOverride(),
      dryRun: false,
      includeHistory: false,
    });
    const status = await offlineRuntime.getStatusSnapshot(false);

    res.json({
      message: `Refreshed local SQLite snapshot (${summary.neonCounts.products} products).`,
      summary,
      status,
    });
  })
);

// ============================================================================
// PHASE 4.2 — OWNER-ONLY CONFLICT RESOLUTION ENDPOINTS
// ============================================================================
runtimeRouter.get(
  '/conflicts',
  requireAnyModeOwner,
  asyncHandler(async (req, res) => {
    if (!offlineRuntime.isLocalDualModeEnabled()) {
      res.json({ conflicts: [], openCount: 0, runtimeType: 'CLOUD' });
      return;
    }

    const [{ openOfflineDb }, { listSyncConflicts }] = await Promise.all([
      import('../offline/db.js'),
      import('../offline/conflicts.js'),
    ]);
    const onlyOpen = req.query.onlyOpen === 'true';
    const { sqlite } = openOfflineDb(offlineRuntime.getDbPathOverride());
    const conflicts = listSyncConflicts(sqlite, { onlyOpen, limit: 100 });
    const openCount = conflicts.filter((c) => c.resolutionStatus === 'OPEN').length;
    res.json({ conflicts, openCount, runtimeType: 'LOCAL_DUAL' });
  })
);

runtimeRouter.post(
  '/conflicts/:id/resolve',
  requireAnyModeOwner,
  asyncHandler(async (req, res) => {
    assertLocalDualMode();
    const data = resolveConflictSchema.parse(req.body);
    const [{ openOfflineDb }, { resolveSyncConflict }] = await Promise.all([
      import('../offline/db.js'),
      import('../offline/conflicts.js'),
    ]);
    const { sqlite } = openOfflineDb(offlineRuntime.getDbPathOverride());
    const resolved = resolveSyncConflict(sqlite, {
      conflictId: req.params.id,
      action: data.action,
      ownerId: req.owner!.id,
      notes: data.notes,
    });
    const status = await offlineRuntime.getStatusSnapshot(false);
    res.json({
      message: `Conflict resolved with owner approval (${data.action}).`,
      conflict: resolved,
      status,
    });
  })
);

// ============================================================================
// PHASE 4.3 — OFFLINE INVOICE NUMBERING CONFIGURATION (OWNER-ONLY)
// ============================================================================
runtimeRouter.get(
  '/numbering',
  requireAnyModeOwner,
  asyncHandler(async (_req, res) => {
    assertLocalDualMode();
    const [{ openOfflineDb }, { getOfflineNumberingConfig }] = await Promise.all([
      import('../offline/db.js'),
      import('../offline/numbering.js'),
    ]);
    const { sqlite } = openOfflineDb(offlineRuntime.getDbPathOverride());
    const config = getOfflineNumberingConfig(sqlite);
    res.json({ config });
  })
);

runtimeRouter.put(
  '/numbering',
  requireAnyModeOwner,
  asyncHandler(async (req, res) => {
    assertLocalDualMode();
    const data = numberingUpdateSchema.parse(req.body);
    const [{ openOfflineDb }, { updateOfflineNumberingConfig }] = await Promise.all([
      import('../offline/db.js'),
      import('../offline/numbering.js'),
    ]);
    const { sqlite } = openOfflineDb(offlineRuntime.getDbPathOverride());
    const config = updateOfflineNumberingConfig(sqlite, {
      prefix: data.prefix,
      format: data.format,
      ownerId: req.owner!.id,
    });
    res.json({
      message: `Offline invoice numbering updated (preview: ${config.preview}).`,
      config,
    });
  })
);

runtimeRouter.post(
  '/numbering/confirm-fy',
  requireAnyModeOwner,
  asyncHandler(async (req, res) => {
    assertLocalDualMode();
    const data = confirmFySchema.parse(req.body);
    const [{ openOfflineDb }, { confirmOfflineFinancialYear }] = await Promise.all([
      import('../offline/db.js'),
      import('../offline/numbering.js'),
    ]);
    const { sqlite } = openOfflineDb(offlineRuntime.getDbPathOverride());
    const config = confirmOfflineFinancialYear(sqlite, data.fy, req.owner!.id);
    res.json({
      message: `Confirmed start of offline invoice sequence for Financial Year ${data.fy}.`,
      config,
    });
  })
);

// ============================================================================
// PHASE 4.4 — AUTOMATIC & MANUAL LOCAL SQLITE BACKUPS (OWNER-ONLY)
// ============================================================================
runtimeRouter.get(
  '/backups',
  requireAnyModeOwner,
  asyncHandler(async (_req, res) => {
    assertLocalDualMode();
    const [{ openOfflineDb }, { listOfflineBackups }, { getBackupScheduleConfig }] =
      await Promise.all([
        import('../offline/db.js'),
        import('../offline/backup.js'),
        import('../offline/backupScheduler.js'),
      ]);
    const { sqlite } = openOfflineDb(offlineRuntime.getDbPathOverride());
    const schedule = getBackupScheduleConfig(sqlite);
    const backups = listOfflineBackups();
    res.json({ schedule, backups });
  })
);

runtimeRouter.put(
  '/backups/config',
  requireAnyModeOwner,
  asyncHandler(async (req, res) => {
    assertLocalDualMode();
    const data = backupConfigSchema.parse(req.body);
    const [{ openOfflineDb }, { updateBackupScheduleConfig }] = await Promise.all([
      import('../offline/db.js'),
      import('../offline/backupScheduler.js'),
    ]);
    const { sqlite } = openOfflineDb(offlineRuntime.getDbPathOverride());
    const schedule = updateBackupScheduleConfig(sqlite, data, req.owner!.id);
    res.json({
      message: 'Automatic backup schedule updated.',
      schedule,
    });
  })
);

runtimeRouter.post(
  '/backups/run',
  requireAnyModeOwner,
  asyncHandler(async (req, res) => {
    assertLocalDualMode();
    const [{ runScheduledBackupIfDue }, { listOfflineBackups }] = await Promise.all([
      import('../offline/backupScheduler.js'),
      import('../offline/backup.js'),
    ]);
    const result = await runScheduledBackupIfDue({
      force: true,
      label: 'manual',
      ownerId: req.owner!.id,
    });
    const backups = listOfflineBackups();
    res.status(201).json({
      message: result.backup
        ? `Verified local backup created (${(result.backup.sizeBytes / (1024 * 1024)).toFixed(2)} MB, SHA-256 ok).`
        : 'Backup is already in progress.',
      backup: result.backup,
      backups,
    });
  })
);

runtimeRouter.post(
  '/backups/verify',
  requireAnyModeOwner,
  asyncHandler(async (req, res) => {
    assertLocalDualMode();
    const data = backupPathSchema.parse(req.body);
    const { assertBackupPathWithinDir, verifyOfflineBackup } = await import('../offline/backup.js');
    const safePath = assertBackupPathWithinDir(data.backupPath);
    const verification = verifyOfflineBackup(safePath);
    res.json({ verification });
  })
);

runtimeRouter.post(
  '/backups/restore',
  requireAnyModeOwner,
  sensitiveOpsLimiter,
  asyncHandler(async (req, res) => {
    assertLocalDualMode();
    const data = backupPathSchema.parse(req.body);
    const { assertBackupPathWithinDir, restoreOfflineBackup } = await import('../offline/backup.js');
    const safePath = assertBackupPathWithinDir(data.backupPath);
    const restored = await restoreOfflineBackup(safePath, {
      targetDbPath: offlineRuntime.getDbPathOverride(),
    });
    res.json({
      message:
        'Local SQLite database restored cleanly after integrity & SHA-256 verification (a pre-restore safety backup was saved automatically).',
      restored,
    });
  })
);
