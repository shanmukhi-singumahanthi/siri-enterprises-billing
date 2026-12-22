import 'dotenv/config';
import { closeDb } from '../db/index.js';
import { checkOfflineDbHealth, closeOfflineDb, openOfflineDb } from './db.js';
import {
  createOfflineBackup,
  listOfflineBackups,
  restoreOfflineBackup,
  verifyOfflineBackup,
} from './backup.js';
import { pullSnapshotFromNeon } from './pullFromNeon.js';

function getFlag(args: string[], prefix: string): string | undefined {
  const match = args.find((a) => a.startsWith(`${prefix}=`));
  return match ? match.slice(prefix.length + 1) : undefined;
}

async function main() {
  const [, , command = 'health', ...rest] = process.argv;
  const dbPath = getFlag(rest, '--db-path');
  const backupDir = getFlag(rest, '--backup-dir');
  const label = getFlag(rest, '--label');
  const dryRun = rest.includes('--dry-run');
  const includeHistory = rest.includes('--include-history');

  try {
    switch (command) {
      case 'init': {
        openOfflineDb(dbPath);
        const health = checkOfflineDbHealth(dbPath);
        console.log(JSON.stringify({ ok: true, action: 'init', health }, null, 2));
        break;
      }

      case 'health': {
        const health = checkOfflineDbHealth(dbPath);
        console.log(JSON.stringify({ ok: true, action: 'health', health }, null, 2));
        break;
      }

      case 'backup': {
        const result = await createOfflineBackup({
          sourceDbPath: dbPath,
          backupDir,
          label,
        });
        console.log(JSON.stringify({ ok: true, action: 'backup', result }, null, 2));
        break;
      }

      case 'list-backups': {
        const backups = listOfflineBackups(backupDir);
        console.log(JSON.stringify({ ok: true, action: 'list-backups', backups }, null, 2));
        break;
      }

      case 'verify-backup': {
        const target = rest.find((a) => !a.startsWith('--'));
        if (!target) {
          throw new Error('Usage: tsx server/offline/cli.ts verify-backup <backupPath>');
        }
        const verification = verifyOfflineBackup(target);
        console.log(JSON.stringify({ ok: verification.valid, action: 'verify-backup', verification }, null, 2));
        if (!verification.valid) process.exitCode = 1;
        break;
      }

      case 'restore': {
        const target = rest.find((a) => !a.startsWith('--'));
        if (!target) {
          throw new Error('Usage: tsx server/offline/cli.ts restore <backupPath> [--db-path=...]');
        }
        const restored = await restoreOfflineBackup(target, {
          targetDbPath: dbPath,
          backupDir,
        });
        console.log(JSON.stringify({ ok: true, action: 'restore', restored }, null, 2));
        break;
      }

      case 'pull': {
        const summary = await pullSnapshotFromNeon({
          dbPath,
          dryRun,
          includeHistory,
        });
        console.log(JSON.stringify({ ok: true, action: 'pull', summary }, null, 2));
        break;
      }

      default:
        console.error(
          `Unknown command "${command}". Supported: init | health | backup | list-backups | verify-backup | restore | pull`
        );
        process.exitCode = 1;
    }
  } finally {
    closeOfflineDb();
    await closeDb().catch(() => undefined);
  }
}

main().catch((err) => {
  console.error('[Offline CLI Error]', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
