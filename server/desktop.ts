import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { env } from './config/env.js';
import { createApp } from './app.js';
import { offlineRuntime } from './offline/runtime.js';
import { getOfflineDataDir, getOfflineDbPath } from './offline/paths.js';
import { openOfflineDb, closeOfflineDb, checkOfflineDbHealth } from './offline/db.js';
import { acquireDesktopLock, releaseDesktopLock } from './desktop/lockfile.js';
import { safeCompareStrings } from './utils/crypto.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(PROJECT_ROOT, 'dist');

function getArgValue(prefix: string): string | undefined {
  const match = process.argv.find((a) => a.startsWith(`${prefix}=`));
  return match ? match.slice(prefix.length + 1) : undefined;
}

function assertPersistentStoragePath(dbPath: string): void {
  if (process.env.SIRI_ALLOW_TEMP_DB === 'true') return;
  const resolvedDb = path.resolve(dbPath).toLowerCase();
  const resolvedTmp = path.resolve(os.tmpdir()).toLowerCase();
  if (resolvedDb.startsWith(resolvedTmp)) {
    throw new Error(
      `Refusing to store persistent SQLite database inside temporary directory (${dbPath}). Configure a permanent folder outside TEMP.`
    );
  }
}

function isLoopbackAddress(remoteAddress: string | undefined): boolean {
  if (!remoteAddress) return false;
  return (
    remoteAddress === '127.0.0.1' ||
    remoteAddress === '::1' ||
    remoteAddress === '::ffff:127.0.0.1'
  );
}

async function startDesktopServer() {
  const forceOfflineFlag = process.argv.includes('--offline');
  const portArg = Number(getArgValue('--port') || process.env.SIRI_DESKTOP_PORT || env.PORT || 4005);
  const port = Number.isInteger(portArg) && portArg > 0 ? portArg : 4005;
  const host = (getArgValue('--host') || process.env.SIRI_DESKTOP_HOST || '127.0.0.1').trim();
  const explicitDbPath = getArgValue('--db-path');
  const dbPath = getOfflineDbPath(explicitDbPath);

  assertPersistentStoragePath(dbPath);

  // Enforce single-instance guarantee before binding port or opening background workers
  const lockAttempt = await acquireDesktopLock({
    port,
    host,
    dbPath,
    dataDir: getOfflineDataDir(),
  });

  if (!lockAttempt.acquired) {
    console.log(
      JSON.stringify({
        event: 'ALREADY_RUNNING',
        pid: lockAttempt.existing.pid,
        url: `http://${lockAttempt.existing.host}:${lockAttempt.existing.port}`,
        startedAt: lockAttempt.existing.startedAt,
        dbPath: lockAttempt.existing.dbPath,
      })
    );
    process.exit(0);
  }

  const { lockPath, lock } = lockAttempt;

  // Initialize local dual-mode runtime + verify SQLite DB opens cleanly with WAL + FULL durability
  offlineRuntime.enableLocalDualMode({
    modePreference: forceOfflineFlag ? 'offline' : 'auto',
    dbPath,
  });
  openOfflineDb(dbPath);

  // Build Express app with Desktop lifecycle endpoints + built React SPA static serving
  const app = express();
  const apiApp = createApp();
  const startedAtMs = Date.now();
  let shuttingDown = false;
  let httpServer: ReturnType<typeof app.listen> | null = null;

  const performGracefulShutdown = async (reason: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[SIRI Desktop] Graceful shutdown started (${reason})...`);

    try {
      const [{ stopBackupScheduler }, { stopAutoSyncMonitor }] = await Promise.all([
        import('./offline/backupScheduler.js'),
        import('./offline/autoSync.js'),
      ]);
      stopBackupScheduler();
      stopAutoSyncMonitor();
    } catch {
      // ignore if workers were disabled
    }

    const finalizeAndExit = () => {
      try {
        closeOfflineDb(dbPath);
      } catch {
        // ignore
      }
      releaseDesktopLock(lockPath, process.pid);
      console.log('[SIRI Desktop] Shutdown complete. SQLite WAL flushed and lock released.');
      process.exit(0);
    };

    if (httpServer) {
      httpServer.close(() => finalizeAndExit());
      // Safety net if a browser keep-alive socket lingers
      setTimeout(finalizeAndExit, 2500).unref();
    } else {
      finalizeAndExit();
    }
  };

  // Minimal local desktop status endpoint (exposes NO business/financial rows)
  app.get('/api/desktop/status', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const runtimeSnapshot = await offlineRuntime.getStatusSnapshot(false);
    const dbHealth = checkOfflineDbHealth(dbPath);
    res.json({
      running: true,
      pid: process.pid,
      host,
      port,
      url: `http://${host}:${port}`,
      startedAt: lock.startedAt,
      uptimeSeconds: Math.floor((Date.now() - startedAtMs) / 1000),
      frontendBuilt: fs.existsSync(path.join(DIST_DIR, 'index.html')),
      activeMode: runtimeSnapshot.activeMode,
      modePreference: runtimeSnapshot.modePreference,
      syncStatus: runtimeSnapshot.syncStatus,
      pendingSyncCount: runtimeSnapshot.pendingCount,
      openConflictCount: runtimeSnapshot.openConflictCount,
      database: {
        path: dbHealth.dbPath,
        sizeBytes: dbHealth.sizeBytes,
        integrityOk: dbHealth.integrityOk,
        journalMode: dbHealth.journalMode,
        productCount: dbHealth.counts.products,
      },
    });
  });

  // Loopback-only token-authenticated graceful shutdown endpoint for Stop script
  app.post('/api/desktop/shutdown', (req, res) => {
    if (!isLoopbackAddress(req.socket.remoteAddress)) {
      res.status(403).json({ error: 'Shutdown allowed from localhost only.', code: 'FORBIDDEN' });
      return;
    }
    const provided = String(req.headers['x-siri-shutdown-token'] || '');
    if (!provided || !safeCompareStrings(provided, lock.shutdownToken)) {
      res.status(401).json({ error: 'Invalid desktop shutdown token.', code: 'UNAUTHORIZED' });
      return;
    }
    res.json({ message: 'Graceful shutdown initiated.', pid: process.pid });
    setTimeout(() => void performGracefulShutdown('desktop-stop-command'), 100);
  });

  // Mount all SIRI ENTERPRISES API routes (online Neon + local SQLite offline dual-mode)
  app.use('/api', (req, res, next) => {
    // Restore original /api prefix when delegating to createApp()
    req.url = `/api${req.url}`;
    apiApp(req, res, next);
  });

  // Serve pre-built React production bundle (100% offline-capable, no Vite dev server needed)
  const indexHtmlPath = path.join(DIST_DIR, 'index.html');
  if (fs.existsSync(indexHtmlPath)) {
    app.use(
      '/assets',
      express.static(path.join(DIST_DIR, 'assets'), {
        maxAge: '30d',
        immutable: true,
      })
    );
    app.use(
      express.static(DIST_DIR, {
        index: false,
      })
    );

    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(indexHtmlPath);
    });
  } else {
    app.get('*', (_req, res) => {
      res.status(503).send(
        '<h1>SIRI ENTERPRISES frontend build missing</h1><p>Please run <code>npm run build</code> once to generate the offline frontend bundle in <code>dist/</code>.</p>'
      );
    });
  }

  httpServer = app.listen(port, host, async () => {
    const statusUrl = `http://${host}:${port}`;
    console.log(
      `[SIRI ENTERPRISES Desktop] Ready at ${statusUrl} (PID ${process.pid}, Mode: ${offlineRuntime.getModePreference().toUpperCase()}, DB: ${dbPath})`
    );

    if (process.env.SIRI_DISABLE_BG_WORKERS !== 'true') {
      try {
        const [{ startBackupScheduler }, { startAutoSyncMonitor }] = await Promise.all([
          import('./offline/backupScheduler.js'),
          import('./offline/autoSync.js'),
        ]);
        startBackupScheduler();
        startAutoSyncMonitor();
      } catch (err) {
        console.error(
          '[SIRI Desktop Background Workers Error]',
          err instanceof Error ? err.message : String(err)
        );
      }
    }
  });

  httpServer.on('error', (err) => {
    console.error('[SIRI Desktop Server Error]', err);
    releaseDesktopLock(lockPath, process.pid);
    process.exit(1);
  });

  process.on('SIGINT', () => void performGracefulShutdown('SIGINT'));
  process.on('SIGTERM', () => void performGracefulShutdown('SIGTERM'));
  process.on('uncaughtException', (err) => {
    console.error('[SIRI Desktop Uncaught Exception]', err);
    void performGracefulShutdown('uncaughtException');
  });
}

startDesktopServer().catch((err) => {
  console.error('[SIRI Desktop Fatal Startup Error]', err);
  process.exit(1);
});
