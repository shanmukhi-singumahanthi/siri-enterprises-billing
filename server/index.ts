import { env } from './config/env.js';
import { app } from './app.js';
import { offlineRuntime } from './offline/runtime.js';

const forceOfflineFlag = process.argv.includes('--offline');
const offlineDisabled = process.env.SIRI_OFFLINE_ENABLED === 'false';
const explicitDbPathArg = process.argv.find((a) => a.startsWith('--db-path='));
const explicitDbPath = explicitDbPathArg ? explicitDbPathArg.slice('--db-path='.length) : undefined;

if (!offlineDisabled && !offlineRuntime.isCloudServerless()) {
  offlineRuntime.enableLocalDualMode({
    modePreference: forceOfflineFlag ? 'offline' : undefined,
    dbPath: explicitDbPath,
  });
}

const server = app.listen(env.PORT, async () => {
  const modeLabel = offlineRuntime.isLocalDualModeEnabled()
    ? `LOCAL DUAL-MODE (${offlineRuntime.getModePreference().toUpperCase()})`
    : 'CLOUD ONLINE';
  console.log(
    `[SIRI ENTERPRISES API] Running in ${env.NODE_ENV} / ${modeLabel} on http://localhost:${env.PORT} (DATABASE_URL: ${env.DATABASE_URL ? 'configured' : 'MISSING'})`
  );

  // Start background scheduled backups & auto-sync monitor ONLY on local desktop runtime
  if (offlineRuntime.isLocalDualModeEnabled() && process.env.SIRI_DISABLE_BG_WORKERS !== 'true') {
    try {
      const [{ startBackupScheduler }, { startAutoSyncMonitor }] = await Promise.all([
        import('./offline/backupScheduler.js'),
        import('./offline/autoSync.js'),
      ]);
      startBackupScheduler();
      startAutoSyncMonitor();
    } catch (err) {
      console.error(
        '[SIRI Offline Background Workers Error]',
        err instanceof Error ? err.message : String(err)
      );
    }
  }
});

async function shutdown(signal: string) {
  console.log(`[SIRI ENTERPRISES API] Received ${signal}; closing connections cleanly...`);
  server.close(async () => {
    if (offlineRuntime.isLocalDualModeEnabled()) {
      try {
        const [{ stopBackupScheduler }, { stopAutoSyncMonitor }, { closeOfflineDb }] =
          await Promise.all([
            import('./offline/backupScheduler.js'),
            import('./offline/autoSync.js'),
            import('./offline/db.js'),
          ]);
        stopBackupScheduler();
        stopAutoSyncMonitor();
        closeOfflineDb();
      } catch {
        // ignore
      }
    }
    process.exit(0);
  });
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
