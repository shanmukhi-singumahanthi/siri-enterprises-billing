import { env } from './config/env.js';
import { app } from './app.js';
import { offlineRuntime } from './offline/runtime.js';

const forceOfflineFlag = process.argv.includes('--offline');
const offlineDisabled = process.env.SIRI_OFFLINE_ENABLED === 'false';

if (!offlineDisabled && !offlineRuntime.isCloudServerless()) {
  offlineRuntime.enableLocalDualMode({
    modePreference: forceOfflineFlag ? 'offline' : undefined,
  });
}

const server = app.listen(env.PORT, () => {
  const modeLabel = offlineRuntime.isLocalDualModeEnabled()
    ? `LOCAL DUAL-MODE (${offlineRuntime.getModePreference().toUpperCase()})`
    : 'CLOUD ONLINE';
  console.log(
    `[SIRI ENTERPRISES API] Running in ${env.NODE_ENV} / ${modeLabel} on http://localhost:${env.PORT} (DATABASE_URL: ${env.DATABASE_URL ? 'configured' : 'MISSING'})`
  );
});

async function shutdown(signal: string) {
  console.log(`[SIRI ENTERPRISES API] Received ${signal}; closing connections cleanly...`);
  server.close(async () => {
    if (offlineRuntime.isLocalDualModeEnabled()) {
      try {
        const { closeOfflineDb } = await import('./offline/db.js');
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
