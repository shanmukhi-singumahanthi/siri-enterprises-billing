import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { offlineRuntime } from '../offline/runtime.js';
import { resolveOwnerFromRequest } from '../middleware/auth.js';
import { AppError, asyncHandler } from '../middleware/errorHandler.js';

export const runtimeRouter = Router();

const modeSchema = z.object({
  mode: z.enum(['auto', 'online', 'offline']),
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

/**
 * GET /api/runtime/status
 * Public minimal connectivity & sync indicator (exposes NO business financial records).
 */
runtimeRouter.get(
  '/status',
  asyncHandler(async (req, res) => {
    const forceProbe = req.query.probe === 'true';
    const snapshot = await offlineRuntime.getStatusSnapshot(forceProbe);
    res.json(snapshot);
  })
);

/**
 * POST /api/runtime/mode
 * Allows the authenticated Owner on the local dual-mode runtime to toggle Online / Offline / Auto.
 */
runtimeRouter.post(
  '/mode',
  requireAnyModeOwner,
  asyncHandler(async (req, res) => {
    if (!offlineRuntime.isLocalDualModeEnabled()) {
      throw new AppError(
        400,
        'Offline mode switching is only available on the local desktop runtime.',
        'CLOUD_ONLY_RUNTIME'
      );
    }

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
 * GET /api/runtime/queue
 * Lists pending, failed, and recent sync queue entries from local SQLite.
 */
runtimeRouter.get(
  '/queue',
  requireAnyModeOwner,
  asyncHandler(async (_req, res) => {
    if (!offlineRuntime.isLocalDualModeEnabled()) {
      res.json({ entries: [], conflicts: [], runtimeType: 'CLOUD' });
      return;
    }

    const [{ openOfflineDb }, { listSyncQueueEntries }] = await Promise.all([
      import('../offline/db.js'),
      import('../offline/syncEngine.js'),
    ]);
    const { sqlite } = openOfflineDb(offlineRuntime.getDbPathOverride());
    const entries = listSyncQueueEntries(sqlite, 50);
    const conflicts = sqlite
      .prepare(`SELECT * FROM sync_conflicts ORDER BY created_at DESC LIMIT 20`)
      .all();

    res.json({
      entries,
      conflicts,
      runtimeType: 'LOCAL_DUAL',
    });
  })
);

/**
 * POST /api/runtime/sync
 * Runs safe, idempotent synchronization of pending offline transactions to Neon PostgreSQL.
 */
runtimeRouter.post(
  '/sync',
  requireAnyModeOwner,
  asyncHandler(async (_req, res) => {
    if (!offlineRuntime.isLocalDualModeEnabled()) {
      throw new AppError(400, 'Synchronization is only needed on the local offline runtime.', 'CLOUD_ONLY_RUNTIME');
    }

    const reachable = await offlineRuntime.probeNeonReachability(true);
    if (!reachable) {
      throw new AppError(
        503,
        'Cannot sync right now — Neon PostgreSQL is unreachable. All local offline transactions remain safely preserved.',
        'NEON_UNREACHABLE'
      );
    }

    const { syncPendingTransactions } = await import('../offline/syncEngine.js');
    const result = await syncPendingTransactions({ retryFailed: true });
    const status = await offlineRuntime.getStatusSnapshot(false);

    res.json({
      message:
        result.failed === 0
          ? `Synchronized ${result.synced} offline transaction(s) cleanly.`
          : `Synchronized ${result.synced} item(s); ${result.failed} failed and remain preserved locally for retry.`,
      result,
      status,
    });
  })
);

/**
 * POST /api/runtime/pull
 * Controlled read-only pull from Neon into local SQLite (preserves any PENDING local records).
 */
runtimeRouter.post(
  '/pull',
  requireAnyModeOwner,
  asyncHandler(async (_req, res) => {
    if (!offlineRuntime.isLocalDualModeEnabled()) {
      throw new AppError(400, 'Local snapshot pull is only available on the local desktop runtime.', 'CLOUD_ONLY_RUNTIME');
    }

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
