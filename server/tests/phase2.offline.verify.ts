import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  openOfflineDb,
  closeOfflineDb,
  checkOfflineDbHealth,
  rebuildProductsFtsIndex,
  searchOfflineProductsFts,
} from '../offline/db.js';
import {
  createOfflineBackup,
  verifyOfflineBackup,
  restoreOfflineBackup,
} from '../offline/backup.js';

const __filename = fileURLToPath(import.meta.url);

const EXPECTED_TABLES = [
  'users',
  'company_settings',
  'product_categories',
  'suppliers',
  'products',
  'product_batches',
  'customers',
  'invoices',
  'invoice_items',
  'purchases',
  'purchase_items',
  'payments',
  'payment_allocations',
  'stock_movements',
  'expenses',
  'audit_logs',
  'sync_queue',
  'sync_conflicts',
  'sync_meta',
];

function getArg(prefix: string): string | undefined {
  const match = process.argv.find((a) => a.startsWith(`${prefix}=`));
  return match ? match.slice(prefix.length + 1) : undefined;
}

function runWorkerWrite(dbPath: string) {
  const { sqlite } = openOfflineDb(dbPath);
  const now = new Date().toISOString();

  const tx = sqlite.transaction(() => {
    sqlite
      .prepare(
        `INSERT INTO users (id, full_name, email, password_hash, role, is_active, created_at, updated_at)
         VALUES ('owner-1', 'MONAPATI Venkata Narsimha Rao', 'owner@test.local', '$2b$10$syntheticHashOnly', 'OWNER', 1, ?, ?)`
      )
      .run(now, now);

    sqlite
      .prepare(
        `INSERT INTO company_settings (id, address_line_1, invoice_declaration, invoice_terms, created_at, updated_at)
         VALUES (1, 'VIJAYAWADA, ANDHRA PRADESH - 520011', 'Declaration', 'Terms', ?, ?)`
      )
      .run(now, now);

    sqlite
      .prepare(
        `INSERT INTO product_categories (id, name, description, is_active, created_at, updated_at)
         VALUES ('cat-1', 'DHS/DCS Implants', 'Synthetic test category', 1, ?, ?)`
      )
      .run(now, now);

    sqlite
      .prepare(
        `INSERT INTO suppliers (id, name, phone, gstin, state, state_code, is_active, sync_status, created_at, updated_at)
         VALUES ('sup-1', 'Hardik International Pvt Ltd', '+91 9000000000', '24AAACH0000A1Z5', 'Gujarat', '24', 1, 'SYNCED', ?, ?)`
      )
      .run(now, now);

    sqlite
      .prepare(
        `INSERT INTO products (
           id, name, category_id, hsn_sac_code, part_number, product_size, material, unit,
           purchase_price, selling_price, gst_rate, opening_stock, current_stock, minimum_stock_level,
           default_supplier_id, is_active, sync_status, created_at, updated_at
         ) VALUES (
           'prod-lag-80', 'DHS/DCS Lag Screw 80mm', 'cat-1', '90211000', '251.80', '80mm', 'Titanium', 'Nos',
           '1200.00', '1955.00', '5.00', 25, 25, 5,
           'sup-1', 1, 'SYNCED', ?, ?
         )`
      )
      .run(now, now);

    sqlite
      .prepare(
        `INSERT INTO product_batches (
           id, product_id, batch_number, supplier_id, purchase_price, selling_price,
           opening_quantity, current_quantity, sync_status, created_at, updated_at
         ) VALUES (
           'batch-lag-1', 'prod-lag-80', 'BATCH-ORTHO-9556', 'sup-1', '1200.00', '1955.00',
           25, 25, 'SYNCED', ?, ?
         )`
      )
      .run(now, now);

    sqlite
      .prepare(
        `INSERT INTO customers (
           id, customer_name, hospital_name, doctor_name, mobile_number, state, state_code,
           opening_balance, outstanding_balance, is_active, client_tx_id, sync_status, created_at, updated_at
         ) VALUES (
           'cust-1', 'Apollo Ortho Centre', 'Apollo Hospitals', 'Dr. Rao', '+91 9848011111',
           'Andhra Pradesh', '37', '0.00', '4106.00', 1, 'tx-cust-1', 'PENDING', ?, ?
         )`
      )
      .run(now, now);

    sqlite
      .prepare(
        `INSERT INTO invoices (
           id, invoice_number, invoice_type, status, payment_status, invoice_date,
           customer_id, buyer_name, hospital_name, place_of_supply_state, place_of_supply_state_code,
           tax_type, subtotal, total_discount, taxable_amount, cgst_amount, sgst_amount, igst_amount,
           total_tax, round_off, grand_total, paid_amount, balance_due, client_tx_id, sync_status,
           created_at, updated_at
         ) VALUES (
           'inv-draft-1', 'DRAFT-OFF-0001', 'TAX_INVOICE', 'DRAFT', 'UNPAID', '2026-12-22',
           'cust-1', 'Apollo Ortho Centre', 'Apollo Hospitals', 'Andhra Pradesh', '37',
           'INTRA_STATE', '3910.00', '0.00', '3910.00', '97.75', '97.75', '0.00',
           '195.50', '0.50', '4106.00', '1000.00', '3106.00', 'tx-inv-1', 'PENDING', ?, ?
         )`
      )
      .run(now, now);

    sqlite
      .prepare(
        `INSERT INTO invoice_items (
           id, invoice_id, serial_number, product_id, batch_id, product_name, hsn_sac_code,
           part_number, product_size, batch_number, unit, quantity, rate, purchase_cost_snapshot,
           discount_percent, discount_amount, taxable_amount, gst_rate, cgst_rate, cgst_amount,
           sgst_rate, sgst_amount, igst_rate, igst_amount, total_amount, created_at
         ) VALUES (
           'inv-item-1', 'inv-draft-1', 1, 'prod-lag-80', 'batch-lag-1', 'DHS/DCS Lag Screw 80mm', '90211000',
           '251.80', '80mm', 'BATCH-ORTHO-9556', 'Nos', 2, '1955.00', '1200.00',
           '0.00', '0.00', '3910.00', '5.00', '2.50', '97.75',
           '2.50', '97.75', '0.00', '0.00', '4105.50', ?
         )`
      )
      .run(now);

    sqlite
      .prepare(
        `INSERT INTO payments (
           id, receipt_number, customer_id, payment_date, amount, unallocated_amount,
           payment_method, reference_number, status, idempotency_key, client_tx_id, sync_status,
           created_at, updated_at
         ) VALUES (
           'pay-1', 'OFF-RCPT-0001', 'cust-1', '2026-12-22', '1000.00', '0.00',
           'UPI', 'UPI-TEST-9988', 'COMPLETED', 'idem-pay-1', 'tx-pay-1', 'PENDING', ?, ?
         )`
      )
      .run(now, now);

    sqlite
      .prepare(
        `INSERT INTO payment_allocations (id, payment_id, invoice_id, allocated_amount, created_at)
         VALUES ('alloc-1', 'pay-1', 'inv-draft-1', '1000.00', ?)`
      )
      .run(now);

    sqlite
      .prepare(
        `INSERT INTO stock_movements (
           id, product_id, batch_id, movement_type, quantity_change, previous_stock, new_stock,
           reference_type, reference_id, reason, client_tx_id, sync_status, created_at
         ) VALUES (
           'mov-1', 'prod-lag-80', 'batch-lag-1', 'OPENING', 25, 0, 25,
           'TEST', 'prod-lag-80', 'Synthetic opening stock', 'tx-mov-1', 'SYNCED', ?
         )`
      )
      .run(now);

    sqlite
      .prepare(
        `INSERT INTO sync_queue (
           id, client_tx_id, entity_type, entity_id, operation, payload_json,
           status, attempts, created_at, updated_at
         ) VALUES (
           'q-1', 'tx-inv-1', 'INVOICE_DRAFT', 'inv-draft-1', 'CREATE', '{"invoiceId":"inv-draft-1"}',
           'PENDING', 0, ?, ?
         )`
      )
      .run(now, now);
  });

  tx.immediate();
  closeOfflineDb(dbPath);
}

function runWorkerRead(dbPath: string) {
  const { sqlite } = openOfflineDb(dbPath);

  const inv = sqlite
    .prepare(`SELECT invoice_number, status, grand_total, balance_due, sync_status FROM invoices WHERE id = 'inv-draft-1'`)
    .get() as any;
  assert.equal(inv?.invoice_number, 'DRAFT-OFF-0001');
  assert.equal(inv?.status, 'DRAFT');
  assert.equal(inv?.grand_total, '4106.00');
  assert.equal(inv?.balance_due, '3106.00');
  assert.equal(inv?.sync_status, 'PENDING');

  const item = sqlite
    .prepare(`SELECT product_name, quantity, total_amount FROM invoice_items WHERE invoice_id = 'inv-draft-1'`)
    .get() as any;
  assert.equal(item?.product_name, 'DHS/DCS Lag Screw 80mm');
  assert.equal(item?.quantity, 2);
  assert.equal(item?.total_amount, '4105.50');

  const pay = sqlite
    .prepare(`SELECT receipt_number, amount, payment_method FROM payments WHERE id = 'pay-1'`)
    .get() as any;
  assert.equal(pay?.receipt_number, 'OFF-RCPT-0001');
  assert.equal(pay?.amount, '1000.00');
  assert.equal(pay?.payment_method, 'UPI');

  const alloc = sqlite
    .prepare(`SELECT allocated_amount FROM payment_allocations WHERE payment_id = 'pay-1' AND invoice_id = 'inv-draft-1'`)
    .get() as any;
  assert.equal(alloc?.allocated_amount, '1000.00');

  const q = sqlite
    .prepare(`SELECT client_tx_id, entity_type, status FROM sync_queue WHERE id = 'q-1'`)
    .get() as any;
  assert.equal(q?.client_tx_id, 'tx-inv-1');
  assert.equal(q?.entity_type, 'INVOICE_DRAFT');
  assert.equal(q?.status, 'PENDING');

  closeOfflineDb(dbPath);
}

async function runMainSuite() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'siri-offline-phase2-'));
  const testDbPath = path.join(tmpRoot, 'siri-test-offline.db');
  const backupDir = path.join(tmpRoot, 'backups');

  try {
    console.log('=== SIRI ENTERPRISES — Phase 2 Local SQLite Verification ===');
    console.log(`Isolated Test Dir: ${tmpRoot}`);

    // ------------------------------------------------------------------
    // TEST 1: Schema, WAL Durability PRAGMAs & Integrity
    // ------------------------------------------------------------------
    const { sqlite } = openOfflineDb(testDbPath);
    const tables = (
      sqlite
        .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'products_fts%'`)
        .all() as Array<{ name: string }>
    ).map((r) => r.name);

    for (const expected of EXPECTED_TABLES) {
      assert.ok(tables.includes(expected), `Missing table: ${expected}`);
    }

    const journalMode = String(sqlite.pragma('journal_mode', { simple: true })).toLowerCase();
    const synchronous = Number(sqlite.pragma('synchronous', { simple: true }));
    const foreignKeys = Number(sqlite.pragma('foreign_keys', { simple: true }));
    const integrity = String(sqlite.pragma('integrity_check', { simple: true }));

    assert.equal(journalMode, 'wal', 'WAL journal_mode must be enabled');
    assert.equal(synchronous, 2, 'synchronous=FULL (2) must be enabled');
    assert.equal(foreignKeys, 1, 'foreign_keys=ON (1) must be enabled');
    assert.equal(integrity, 'ok', 'PRAGMA integrity_check must return ok');

    const health1 = checkOfflineDbHealth(testDbPath);
    assert.ok(health1.meta.device_id?.startsWith('siri-win-'), 'device_id must be initialized');
    assert.ok(health1.meta.schema_version, 'schema_version must be initialized');
    console.log(
      `[PASS] Test 1: Schema (${EXPECTED_TABLES.length} tables + FTS5), SQLite ${health1.sqliteVersion}, WAL + FULL durability, FK ON, integrity ok`
    );

    // ------------------------------------------------------------------
    // TEST 2: ACID Rollback, Foreign Keys, CHECK & Idempotency Constraints
    // ------------------------------------------------------------------
    const now = new Date().toISOString();
    let rollbackThrew = false;
    try {
      const failingTx = sqlite.transaction(() => {
        sqlite
          .prepare(
            `INSERT INTO products (
               id, name, hsn_sac_code, part_number, selling_price, gst_rate, created_at, updated_at
             ) VALUES ('rollback-prod', 'Should Rollback', '90211000', 'RB-001', '100.00', '5.00', ?, ?)`
          )
          .run(now, now);
        throw new Error('Simulated crash mid-transaction');
      });
      failingTx.immediate();
    } catch {
      rollbackThrew = true;
    }
    assert.ok(rollbackThrew, 'Transaction should throw simulated crash');
    const rolledBackRow = sqlite.prepare(`SELECT id FROM products WHERE id = 'rollback-prod'`).get();
    assert.equal(rolledBackRow, undefined, 'Rolled-back product must not exist');

    // FK violation test
    assert.throws(
      () => {
        sqlite
          .prepare(
            `INSERT INTO product_batches (id, product_id, batch_number, created_at, updated_at)
             VALUES ('bad-b', 'non-existent-prod', 'B-BAD', ?, ?)`
          )
          .run(now, now);
      },
      /FOREIGN KEY/i,
      'Foreign key violation must be rejected'
    );

    // CHECK constraint test (payment amount > 0)
    assert.throws(
      () => {
        sqlite
          .prepare(
            `INSERT INTO customers (id, customer_name, created_at, updated_at) VALUES ('chk-c', 'Temp', ?, ?)`
          )
          .run(now, now);
        sqlite
          .prepare(
            `INSERT INTO payments (id, receipt_number, customer_id, payment_date, amount, payment_method, created_at, updated_at)
             VALUES ('bad-p', 'R-BAD', 'chk-c', '2026-12-22', '0.00', 'CASH', ?, ?)`
          )
          .run(now, now);
      },
      /CHECK/i,
      'Zero-amount payment must be rejected by CHECK constraint'
    );
    sqlite.prepare(`DELETE FROM customers WHERE id = 'chk-c'`).run();

    // Idempotency unique constraint test on sync_queue.client_tx_id
    sqlite
      .prepare(
        `INSERT INTO sync_queue (id, client_tx_id, entity_type, entity_id, operation, payload_json, created_at, updated_at)
         VALUES ('idem-q-1', 'dup-tx-key', 'CUSTOMER', 'c-x', 'CREATE', '{}', ?, ?)`
      )
      .run(now, now);
    assert.throws(
      () => {
        sqlite
          .prepare(
            `INSERT INTO sync_queue (id, client_tx_id, entity_type, entity_id, operation, payload_json, created_at, updated_at)
             VALUES ('idem-q-2', 'dup-tx-key', 'CUSTOMER', 'c-x', 'CREATE', '{}', ?, ?)`
          )
          .run(now, now);
      },
      /UNIQUE/i,
      'Duplicate client_tx_id in sync_queue must be rejected'
    );
    sqlite.prepare(`DELETE FROM sync_queue WHERE id = 'idem-q-1'`).run();
    closeOfflineDb(testDbPath);
    console.log('[PASS] Test 2: ACID rollback, FK constraints, CHECK constraints & sync_queue idempotency verified');

    // ------------------------------------------------------------------
    // TEST 3: True Cross-Process Persistence & Restart Recovery
    // ------------------------------------------------------------------
    const tsxBin = path.resolve(
      path.dirname(__filename),
      '../../node_modules/.bin',
      process.platform === 'win32' ? 'tsx.cmd' : 'tsx'
    );
    const execOpts = {
      stdio: 'pipe' as const,
      shell: process.platform === 'win32',
    };

    execFileSync(tsxBin, [__filename, '--worker=write', `--db-path=${testDbPath}`], execOpts);
    execFileSync(tsxBin, [__filename, '--worker=read', `--db-path=${testDbPath}`], execOpts);
    console.log('[PASS] Test 3: Cross-process persistence & restart recovery verified (Child #1 write -> exit -> Child #2 cold read)');

    // ------------------------------------------------------------------
    // TEST 4: 9,556-Product Synthetic Scale & FTS5 Search Benchmark
    // ------------------------------------------------------------------
    const handle4 = openOfflineDb(testDbPath);
    const bulkStart = Date.now();
    const insertProd = handle4.sqlite.prepare(`
      INSERT INTO products (
        id, name, category_id, hsn_sac_code, part_number, product_size, material, unit,
        purchase_price, selling_price, gst_rate, opening_stock, current_stock, minimum_stock_level,
        default_supplier_id, is_active, sync_status, created_at, updated_at
      ) VALUES (?, ?, 'cat-1', '90211000', ?, ?, ?, 'Nos', '250.00', '480.00', '5.00', 10, 10, 3, 'sup-1', 1, 'SYNCED', ?, ?)
    `);

    const bulkInsert = handle4.sqlite.transaction(() => {
      for (let i = 1; i <= 9555; i++) {
        const material = i % 2 === 0 ? 'Titanium' : 'SS 316L';
        const size = `${10 + (i % 90)}mm`;
        const partNo = `SYN-${String(i).padStart(5, '0')}`;
        const name =
          i % 3 === 0
            ? `Locking Compression Screw 3.5mm x ${size}`
            : i % 3 === 1
              ? `Cortex Screw Self Tapping 4.5mm x ${size}`
              : `Steinmann Pin Trocar Point ${size}`;
        insertProd.run(`syn-prod-${i}`, name, partNo, size, material, now, now);
      }
    });
    bulkInsert.immediate();
    const bulkMs = Date.now() - bulkStart;

    const ftsBuildStart = Date.now();
    const ftsCount = rebuildProductsFtsIndex(handle4.sqlite);
    const ftsBuildMs = Date.now() - ftsBuildStart;
    assert.equal(ftsCount, 9556, 'FTS5 index must contain all 9,556 active products');

    const bench = (q: string) => {
      const t0 = performance.now();
      const rows = searchOfflineProductsFts(handle4.sqlite, q, 20);
      const ms = Number((performance.now() - t0).toFixed(2));
      return { rows, ms };
    };

    const qPart = bench('251.80');
    const qName = bench('DHS Lag Screw');
    const qMat = bench('Titanium 80mm');
    const qBatch = bench('BATCH-ORTHO-9556');

    assert.ok(qPart.rows.some((r) => r.partNumber === '251.80'), 'Part number search must find 251.80');
    assert.ok(qName.rows.some((r) => r.id === 'prod-lag-80'), 'Name search must find DHS/DCS Lag Screw');
    assert.ok(qMat.rows.length > 0, 'Material+size search must return results');
    assert.ok(qBatch.rows.some((r) => r.id === 'prod-lag-80'), 'Batch number search must find product via batch join');

    console.log(
      `[PASS] Test 4: 9,556-SKU bulk insert (${bulkMs}ms) + FTS5 build (${ftsBuildMs}ms) | Search latency: part=${qPart.ms}ms, name=${qName.ms}ms, material+size=${qMat.ms}ms, batch=${qBatch.ms}ms`
    );

    // ------------------------------------------------------------------
    // TEST 5: Hot Online Backup, Tamper Detection & Verified Restore
    // ------------------------------------------------------------------
    const backup = await createOfflineBackup({
      sourceDbPath: testDbPath,
      backupDir,
      label: 'phase2-verify',
    });
    assert.ok(backup.integrityOk, 'Hot backup must pass integrity_check');
    assert.ok(fs.existsSync(backup.backupPath), 'Backup .db file must exist');
    assert.ok(fs.existsSync(backup.checksumPath), 'Backup .sha256 sidecar must exist');

    const verified = verifyOfflineBackup(backup.backupPath);
    assert.equal(verified.valid, true, 'Backup verification must pass');
    assert.equal(verified.checksumMatched, true, 'SHA-256 checksum must match');

    // Tamper detection test
    const tamperedPath = path.join(backupDir, 'tampered.db');
    fs.copyFileSync(backup.backupPath, tamperedPath);
    fs.copyFileSync(backup.checksumPath, `${tamperedPath}.sha256`);
    const fd = fs.openSync(tamperedPath, 'r+');
    const flipped = Buffer.from([crypto.randomBytes(1)[0] ^ 0xff]);
    fs.writeSync(fd, flipped, 0, 1, 1024);
    fs.closeSync(fd);

    const tamperCheck = verifyOfflineBackup(tamperedPath);
    assert.equal(tamperCheck.valid, false, 'Tampered backup must fail verification');
    assert.equal(tamperCheck.checksumMatched, false, 'Tampered backup must fail SHA-256 checksum');

    let restoreRefused = false;
    try {
      await restoreOfflineBackup(tamperedPath, { targetDbPath: testDbPath, backupDir });
    } catch {
      restoreRefused = true;
    }
    assert.ok(restoreRefused, 'restoreOfflineBackup must refuse corrupted/tampered backup');

    // Simulate catastrophic local data loss & verify full restore
    handle4.sqlite.exec(`
      DELETE FROM payment_allocations;
      DELETE FROM payments;
      DELETE FROM invoice_items;
      DELETE FROM invoices;
      DELETE FROM sync_queue;
      DELETE FROM products WHERE id LIKE 'syn-prod-%';
    `);
    const afterLoss = checkOfflineDbHealth(testDbPath);
    assert.equal(afterLoss.counts.products, 1, 'Simulated data loss should drop products to 1');
    assert.equal(afterLoss.counts.invoices, 0, 'Simulated data loss should drop invoices to 0');

    const restored = await restoreOfflineBackup(backup.backupPath, {
      targetDbPath: testDbPath,
      backupDir,
    });
    assert.ok(restored.preRestoreBackupPath && fs.existsSync(restored.preRestoreBackupPath), 'Pre-restore safety backup must be created');
    assert.equal(restored.health.integrityOk, true, 'Restored DB must pass integrity check');
    assert.equal(restored.health.counts.products, 9556, 'All 9,556 products must be restored');
    assert.equal(restored.health.counts.invoices, 1, 'Draft invoice must be restored');
    assert.equal(restored.health.counts.payments, 1, 'Offline payment must be restored');
    assert.equal(restored.health.counts.pendingSyncQueue, 1, 'Pending sync_queue item must be restored');

    const postRestoreSearch = searchOfflineProductsFts(openOfflineDb(testDbPath).sqlite, '251.80', 5);
    assert.ok(postRestoreSearch.some((r) => r.partNumber === '251.80'), 'FTS5 search must work immediately after restore');

    console.log(
      `[PASS] Test 5: Hot backup (${(backup.sizeBytes / (1024 * 1024)).toFixed(2)} MB, SHA-256 ok), tamper rejection & full 9,556-row restore verified`
    );

    closeOfflineDb();
    console.log('\nALL PHASE 2 OFFLINE SQLITE TESTS PASSED SUCCESSFULLY.');
  } finally {
    closeOfflineDb();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

const workerMode = getArg('--worker');
const workerDbPath = getArg('--db-path');

if (workerMode === 'write' && workerDbPath) {
  runWorkerWrite(workerDbPath);
} else if (workerMode === 'read' && workerDbPath) {
  runWorkerRead(workerDbPath);
} else {
  runMainSuite().catch((err) => {
    console.error('[FAIL] Phase 2 offline verification failed:', err);
    process.exit(1);
  });
}
