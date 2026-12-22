import 'dotenv/config';
import { closeDb } from '../db/index.js';
import {
  checkOfflineDbHealth,
  closeOfflineDb,
  openOfflineDb,
  searchOfflineProductsFts,
} from './db.js';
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

      case 'verify-import': {
        const { sqlite } = openOfflineDb(dbPath);
        const health = checkOfflineDbHealth(dbPath);
        const fkViolations = sqlite.pragma('foreign_key_check') as unknown[];
        const integrity = String(sqlite.pragma('integrity_check', { simple: true }));
        const owner = sqlite
          .prepare(
            `SELECT id, full_name AS fullName, email, role, is_active AS isActive,
                    CASE WHEN password_hash LIKE '$2%' THEN 'bcrypt' ELSE 'unknown' END AS passwordHashFormat
             FROM users WHERE role = 'OWNER' LIMIT 1`
          )
          .get();
        const company = sqlite
          .prepare(
            `SELECT company_name AS companyName, gstin, msme_number AS msmeNumber,
                    state, state_code AS stateCode, invoice_prefix AS invoicePrefix,
                    next_invoice_sequence AS nextInvoiceSequence
             FROM company_settings LIMIT 1`
          )
          .get();
        const linkedProducts = (
          sqlite
            .prepare(
              `SELECT count(*) AS c FROM products p INNER JOIN product_categories c ON p.category_id = c.id`
            )
            .get() as { c: number }
        ).c;
        const orphanCategoryRefs = (
          sqlite
            .prepare(
              `SELECT count(*) AS c FROM products WHERE category_id IS NOT NULL AND category_id NOT IN (SELECT id FROM product_categories)`
            )
            .get() as { c: number }
        ).c;
        const ftsIndexed = (
          sqlite.prepare(`SELECT count(*) AS c FROM products_fts`).get() as { c: number }
        ).c;
        const t0 = performance.now();
        const sampleResults = searchOfflineProductsFts(sqlite, 'Lag Screw', 5);
        const sampleSearchMs = Number((performance.now() - t0).toFixed(2));

        const ok =
          integrity === 'ok' &&
          fkViolations.length === 0 &&
          orphanCategoryRefs === 0 &&
          Boolean(owner) &&
          Boolean(company) &&
          ftsIndexed === health.counts.products;

        console.log(
          JSON.stringify(
            {
              ok,
              action: 'verify-import',
              integrity,
              fkViolationCount: fkViolations.length,
              orphanCategoryRefs,
              ftsIndexed,
              linkedProducts,
              owner,
              company,
              counts: health.counts,
              sampleSearch: {
                query: 'Lag Screw',
                latencyMs: sampleSearchMs,
                matches: sampleResults.length,
                firstMatch: sampleResults[0]?.name ?? null,
              },
            },
            null,
            2
          )
        );
        if (!ok) process.exitCode = 1;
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
