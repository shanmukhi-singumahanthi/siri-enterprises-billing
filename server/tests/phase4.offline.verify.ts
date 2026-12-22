import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import { createApp } from '../app.js';
import { offlineRuntime } from '../offline/runtime.js';
import { openOfflineDb, closeOfflineDb, rebuildProductsFtsIndex } from '../offline/db.js';
import { syncPendingTransactions, type SyncTargetAdapter } from '../offline/syncEngine.js';
import { checkAndRunAutoSync } from '../offline/autoSync.js';
import { runScheduledBackupIfDue } from '../offline/backupScheduler.js';
import { listOfflineBackups } from '../offline/backup.js';
import { hashPassword } from '../utils/crypto.js';

const __filename = fileURLToPath(import.meta.url);

function getArg(prefix: string): string | undefined {
  const match = process.argv.find((a) => a.startsWith(`${prefix}=`));
  return match ? match.slice(prefix.length + 1) : undefined;
}

async function httpJson(
  baseUrl: string,
  method: string,
  route: string,
  body?: unknown,
  cookie?: string
): Promise<{ status: number; data: any; setCookie: string | null }> {
  const headers: Record<string, string> = { Connection: 'close' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (cookie) headers['Cookie'] = cookie;
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return {
    status: res.status,
    data: await res.json().catch(() => ({})),
    setCookie: res.headers.get('set-cookie'),
  };
}

async function runRestartChildWorker(dbPath: string) {
  offlineRuntime.enableLocalDualMode({ modePreference: 'auto', dbPath });
  const { sqlite } = openOfflineDb(dbPath);

  const pendingBefore = (
    sqlite
      .prepare(`SELECT count(*) AS c FROM sync_queue WHERE status = 'PENDING'`)
      .get() as { c: number }
  ).c;
  assert.ok(pendingBefore >= 1, 'Pending sync queue items must survive process restart');

  const syncedEntities: string[] = [];
  const adapter: SyncTargetAdapter = {
    async syncCustomer(c) {
      syncedEntities.push(`CUSTOMER:${c.id}`);
      return { remoteId: c.id, alreadyExisted: false };
    },
    async syncInvoice(inv) {
      syncedEntities.push(`INVOICE:${inv.invoice_number}`);
      return { remoteId: inv.id, alreadyExisted: false, stockDeductedCount: 1 };
    },
    async syncPayment(pay) {
      syncedEntities.push(`PAYMENT:${pay.receipt_number}`);
      return { remoteId: pay.id, alreadyExisted: false };
    },
    async syncStockAdjustment(mov) {
      syncedEntities.push(`STOCK:${mov.id}`);
      return { remoteId: mov.id, alreadyExisted: false };
    },
  };

  const autoRes = await checkAndRunAutoSync({ dbPath, adapter });
  assert.equal(autoRes.triggered, true, 'Auto-sync must trigger on reconnect when pending items exist');
  assert.equal(autoRes.result?.failed, 0);
  assert.equal(autoRes.result?.remainingPending, 0);
  assert.ok(syncedEntities.length >= 1, 'At least one queued transaction must sync after restart');

  closeOfflineDb(dbPath);
}

async function runMainSuite() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'siri-offline-phase4-'));
  const testDbPath = path.join(tmpRoot, 'siri-phase4-test.db');
  const backupDir = path.join(tmpRoot, 'backups');
  process.env.SIRI_OFFLINE_DATA_DIR = tmpRoot;

  const { sqlite } = openOfflineDb(testDbPath);
  const now = new Date().toISOString();
  const testPassword = 'SiriPhase4#2026';
  const bcryptHash = await hashPassword(testPassword);

  sqlite
    .transaction(() => {
      sqlite
        .prepare(
          `INSERT INTO users (id, full_name, email, password_hash, role, is_active, created_at, updated_at)
           VALUES ('11111111-1111-4111-8111-111111111111', 'MONAPATI Venkata Narsimha Rao', 'owner@siri.local', ?, 'OWNER', 1, ?, ?)`
        )
        .run(bcryptHash, now, now);

      sqlite
        .prepare(
          `INSERT INTO company_settings (
             id, company_name, address_line_1, state, state_code, gstin, msme_number,
             invoice_declaration, invoice_terms, created_at, updated_at
           ) VALUES (
             1, 'SIRI ENTERPRISES', 'VIJAYAWADA, AP - 520011', 'Andhra Pradesh', '37',
             '37BETPM3591J1ZP', 'Udyam-AP-06-0021160', 'Declaration', 'Terms', ?, ?
           )`
        )
        .run(now, now);

      sqlite
        .prepare(
          `INSERT INTO product_categories (id, name, is_active, created_at, updated_at)
           VALUES ('22222222-2222-4222-8222-222222222222', 'DHS/DCS Implants', 1, ?, ?)`
        )
        .run(now, now);

      sqlite
        .prepare(
          `INSERT INTO products (
             id, name, category_id, hsn_sac_code, part_number, product_size, material, unit,
             purchase_price, selling_price, gst_rate, opening_stock, current_stock, minimum_stock_level,
             is_active, sync_status, created_at, updated_at
           ) VALUES (
             '33333333-3333-4333-8333-333333333331', 'DHS/DCS Lag Screw 80mm', '22222222-2222-4222-8222-222222222222',
             '90211000', '251.80', '80mm', 'Titanium', 'Nos', '1200.00', '1955.00', '5.00', 20, 20, 5, 1, 'SYNCED', ?, ?
           )`
        )
        .run(now, now);
    })
    .immediate();
  rebuildProductsFtsIndex(sqlite);

  offlineRuntime.enableLocalDualMode({ modePreference: 'offline', dbPath: testDbPath });
  const app = createApp();
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    console.log('=== SIRI ENTERPRISES — Phase 4 Sync, Conflict Resolution & Recovery Verification ===');

    const loginRes = await httpJson(baseUrl, 'POST', '/api/auth/login', {
      email: 'owner@siri.local',
      password: testPassword,
    });
    assert.equal(loginRes.status, 200);
    const cookie = loginRes.setCookie!.split(';')[0];

    // ------------------------------------------------------------------
    // TEST 1: Offline Numbering Config, 16-Char Check, FY Lock & New FY Guard
    // ------------------------------------------------------------------
    const num1 = await httpJson(baseUrl, 'GET', '/api/runtime/numbering', undefined, cookie);
    assert.equal(num1.status, 200);
    assert.equal(num1.data.config.compliantWith16CharLimit, false, 'SE-OFF/2026-27/0001 is 19 chars');
    assert.equal(num1.data.config.lockedForFy, false);

    // Switch to 16-char candidate format SE-OFF/{FY_SHORT}/{SEQ} -> SE-OFF/2627/0001
    const numUpd = await httpJson(
      baseUrl,
      'PUT',
      '/api/runtime/numbering',
      { prefix: 'SE-OFF', format: 'SE-OFF/{FY_SHORT}/{SEQ}' },
      cookie
    );
    assert.equal(numUpd.status, 200);
    assert.equal(numUpd.data.config.preview, 'SE-OFF/2627/0001');
    assert.equal(numUpd.data.config.previewLength, 16);
    assert.equal(numUpd.data.config.compliantWith16CharLimit, true);

    // Create customer & finalize first offline invoice -> locks numbering for FY 2026-27
    const custRes = await httpJson(
      baseUrl,
      'POST',
      '/api/customers',
      { customerName: 'KIMS Ortho Vijayawada', state: 'Andhra Pradesh', stateCode: '37' },
      cookie
    );
    assert.equal(custRes.status, 201);
    const customerId = custRes.data.customer.id;

    const inv1Res = await httpJson(
      baseUrl,
      'POST',
      '/api/invoices',
      {
        status: 'FINALIZED',
        invoiceDate: '2026-12-22',
        customerId,
        buyerName: 'KIMS Ortho Vijayawada',
        placeOfSupplyState: 'Andhra Pradesh',
        placeOfSupplyStateCode: '37',
        items: [
          {
            productId: '33333333-3333-4333-8333-333333333331',
            productName: 'DHS/DCS Lag Screw 80mm',
            hsnSacCode: '90211000',
            partNumber: '251.80',
            unit: 'Nos',
            quantity: 2,
            rate: 1955,
            gstRate: 5,
          },
        ],
      },
      cookie
    );
    assert.equal(inv1Res.status, 201);
    assert.equal(inv1Res.data.invoice.invoiceNumber, 'SE-OFF/2627/0001');

    // Attempt to change numbering format AFTER first finalized invoice -> MUST reject 409 NUMBERING_LOCKED
    const lockedAttempt = await httpJson(
      baseUrl,
      'PUT',
      '/api/runtime/numbering',
      { prefix: 'SEO', format: 'SEO/{FY}/{SEQ}' },
      cookie
    );
    assert.equal(lockedAttempt.status, 409, 'Numbering must lock after first finalized invoice');
    assert.equal(lockedAttempt.data.code, 'NUMBERING_LOCKED');

    // Attempt to finalize in next Financial Year (2027-28) without owner confirmation -> MUST reject 409 FY_CONFIRMATION_REQUIRED
    const nextFyBlocked = await httpJson(
      baseUrl,
      'POST',
      '/api/invoices',
      {
        status: 'FINALIZED',
        invoiceDate: '2027-04-05',
        customerId,
        buyerName: 'KIMS Ortho Vijayawada',
        placeOfSupplyState: 'Andhra Pradesh',
        placeOfSupplyStateCode: '37',
        items: [
          {
            productId: '33333333-3333-4333-8333-333333333331',
            productName: 'DHS/DCS Lag Screw 80mm',
            hsnSacCode: '90211000',
            partNumber: '251.80',
            unit: 'Nos',
            quantity: 1,
            rate: 1955,
            gstRate: 5,
          },
        ],
      },
      cookie
    );
    assert.equal(nextFyBlocked.status, 409);
    assert.equal(nextFyBlocked.data.code, 'FY_CONFIRMATION_REQUIRED');

    // Confirm FY 2027-28 -> invoice now issues cleanly as SE-OFF/2728/0001
    const confirmFyRes = await httpJson(
      baseUrl,
      'POST',
      '/api/runtime/numbering/confirm-fy',
      { fy: '2027-28' },
      cookie
    );
    assert.equal(confirmFyRes.status, 200);

    const nextFyAllowed = await httpJson(
      baseUrl,
      'POST',
      '/api/invoices',
      {
        status: 'FINALIZED',
        invoiceDate: '2027-04-05',
        customerId,
        buyerName: 'KIMS Ortho Vijayawada',
        placeOfSupplyState: 'Andhra Pradesh',
        placeOfSupplyStateCode: '37',
        items: [
          {
            productId: '33333333-3333-4333-8333-333333333331',
            productName: 'DHS/DCS Lag Screw 80mm',
            hsnSacCode: '90211000',
            partNumber: '251.80',
            unit: 'Nos',
            quantity: 1,
            rate: 1955,
            gstRate: 5,
          },
        ],
      },
      cookie
    );
    assert.equal(nextFyAllowed.status, 201);
    assert.equal(nextFyAllowed.data.invoice.invoiceNumber, 'SE-OFF/2728/0001');
    console.log(
      '[PASS] Test 1: 16-char CA candidate format (SE-OFF/2627/0001), post-finalization lock (409) & new FY confirmation (SE-OFF/2728/0001) verified'
    );

    // ------------------------------------------------------------------
    // TEST 2: Simultaneous Online + Offline Stock Conflict & Owner APPLY_DELTA Resolution
    // ------------------------------------------------------------------
    // Local stock is currently 17 (20 - 2 - 1). Offline adjusts -3 -> 14.
    const adjRes = await httpJson(
      baseUrl,
      'POST',
      '/api/inventory/adjust',
      {
        productId: '33333333-3333-4333-8333-333333333331',
        adjustmentType: 'ADJUSTMENT_OUT',
        quantity: 3,
        reason: 'Damaged sterile pouch write-off',
      },
      cookie
    );
    assert.equal(adjRes.status, 201);
    assert.equal(adjRes.data.newStock, 14);

    // Record payment so we also test payment upload interruption + duplicate retry
    const payRes = await httpJson(
      baseUrl,
      'POST',
      '/api/payments',
      {
        customerId,
        paymentDate: '2026-12-22',
        amount: 2000,
        paymentMethod: 'UPI',
        referenceNumber: 'UPI-P4-001',
        allocations: [{ invoiceId: inv1Res.data.invoice.id, amount: 2000 }],
      },
      cookie
    );
    assert.equal(payRes.status, 201);

    // Simulate cloud where stock was concurrently changed online (+10 restocked online -> 27 instead of 17!)
    // AND payment upload drops once on first try
    const cloud = {
      customers: new Map<string, any>(),
      invoices: new Map<string, any>(),
      payments: new Map<string, any>(),
      stockMovements: new Set<string>(),
      stock: 30, // Cloud had +10 restocked online (30 -> after 2 + 1 sales = 27, != offline expected 17!)
      failPaymentOnce: true,
    };

    const conflictAdapter: SyncTargetAdapter = {
      async syncCustomer(c) {
        if (cloud.customers.has(c.id)) return { remoteId: c.id, alreadyExisted: true };
        cloud.customers.set(c.id, c);
        return { remoteId: c.id, alreadyExisted: false };
      },
      async syncInvoice(inv, items) {
        if (cloud.invoices.has(inv.invoice_number)) {
          return { remoteId: inv.id, alreadyExisted: true, stockDeductedCount: 0 };
        }
        cloud.invoices.set(inv.invoice_number, inv);
        for (const it of items) {
          cloud.stock -= Number(it.quantity);
        }
        return { remoteId: inv.id, alreadyExisted: false, stockDeductedCount: items.length };
      },
      async syncStockAdjustment(mov, override) {
        if (cloud.stockMovements.has(mov.id)) return { remoteId: mov.id, alreadyExisted: true };
        const expectedPrev = Number(mov.previous_stock);
        const delta = Number(mov.quantity_change);
        if (cloud.stock !== expectedPrev && override !== 'APPLY_DELTA' && override !== 'KEEP_LOCAL') {
          return {
            conflict: true,
            entityType: 'STOCK',
            remoteId: mov.product_id,
            reason: `Cloud stock (${cloud.stock}) differs from offline baseline (${expectedPrev})`,
            recommendedResolution: 'APPLY_DELTA',
            localSnapshot: {
              productId: mov.product_id,
              expectedPreviousStock: expectedPrev,
              offlineDelta: delta,
              localNewStock: Number(mov.new_stock),
            },
            remoteSnapshot: {
              productId: mov.product_id,
              currentStock: cloud.stock,
              projectedAfterDelta: cloud.stock + delta,
            },
          };
        }
        cloud.stock = override === 'KEEP_LOCAL' ? Number(mov.new_stock) : cloud.stock + delta;
        cloud.stockMovements.add(mov.id);
        return { remoteId: mov.id, alreadyExisted: false };
      },
      async syncPayment(pay) {
        if (cloud.failPaymentOnce) {
          cloud.failPaymentOnce = false;
          throw new Error('Simulated internet disconnect during payment upload');
        }
        if (cloud.payments.has(pay.receipt_number)) return { remoteId: pay.id, alreadyExisted: true };
        cloud.payments.set(pay.receipt_number, pay);
        return { remoteId: pay.id, alreadyExisted: false };
      },
    };

    const pass1 = await syncPendingTransactions({
      dbPath: testDbPath,
      retryFailed: true,
      adapter: conflictAdapter,
    });
    assert.equal(pass1.conflictsDetected, 1, 'Simultaneous stock change must produce 1 conflict');
    assert.equal(pass1.failed, 1, 'Payment disconnect must fail 1 item while preserving local record');
    assert.equal(cloud.stock, 27, 'Conflicting stock adjustment must NOT overwrite cloud before owner approval');

    // Inspect open conflict via Owner API
    const conflictsRes = await httpJson(baseUrl, 'GET', '/api/runtime/conflicts?onlyOpen=true', undefined, cookie);
    assert.equal(conflictsRes.status, 200);
    assert.equal(conflictsRes.data.openCount, 1);
    const openConflict = conflictsRes.data.conflicts[0];
    assert.equal(openConflict.entityType, 'STOCK');
    assert.equal(openConflict.recommendedResolution, 'APPLY_DELTA');
    assert.equal(openConflict.localSnapshot.offlineDelta, -3);
    assert.equal(openConflict.remoteSnapshot.currentStock, 27);

    // Owner approves APPLY_DELTA -> re-sync applies -3 onto cloud's 27 -> 24 AND retries failed payment cleanly!
    const resolveRes = await httpJson(
      baseUrl,
      'POST',
      `/api/runtime/conflicts/${openConflict.id}/resolve`,
      { action: 'APPLY_DELTA', notes: 'Preserve online restock + offline write-off' },
      cookie
    );
    assert.equal(resolveRes.status, 200);
    assert.equal(resolveRes.data.conflict.resolutionStatus, 'RESOLVED_DELTA');

    const pass2 = await syncPendingTransactions({
      dbPath: testDbPath,
      retryFailed: true,
      adapter: conflictAdapter,
    });
    assert.equal(pass2.failed, 0);
    assert.equal(pass2.conflictsDetected, 0);
    assert.equal(pass2.remainingPending, 0);
    assert.equal(cloud.stock, 24, 'Cloud stock must be 27 - 3 = 24 (preserving both online & offline changes!)');
    assert.equal(cloud.payments.size, 1, 'Payment retry must succeed cleanly without duplication');

    // Repeated sync -> zero duplicates
    const pass3 = await syncPendingTransactions({
      dbPath: testDbPath,
      retryFailed: true,
      adapter: conflictAdapter,
    });
    assert.equal(pass3.processed, 0, 'Repeated sync must do zero duplicate work');
    assert.equal(cloud.invoices.size, 2);
    assert.equal(cloud.payments.size, 1);
    assert.equal(cloud.stock, 24);
    console.log(
      '[PASS] Test 2 & 3: Stock conflict detection -> Owner APPLY_DELTA (27-3=24), payment drop retry & repeated sync zero-duplicate verified'
    );

    // ------------------------------------------------------------------
    // TEST 4: Computer Restart During Pending Sync + Auto-Sync Reconnect
    // ------------------------------------------------------------------
    const cust2Res = await httpJson(
      baseUrl,
      'POST',
      '/api/customers',
      { customerName: 'Restart Survival Hospital', state: 'Andhra Pradesh', stateCode: '37' },
      cookie
    );
    assert.equal(cust2Res.status, 201);
    closeOfflineDb(testDbPath);

    const tsxBin = path.resolve(
      path.dirname(__filename),
      '../../node_modules/.bin',
      process.platform === 'win32' ? 'tsx.cmd' : 'tsx'
    );
    execFileSync(tsxBin, [__filename, '--worker=after-restart', `--db-path=${testDbPath}`], {
      stdio: 'pipe',
      shell: process.platform === 'win32',
    });
    console.log('[PASS] Test 4: Cross-process restart during pending sync + auto-sync on reconnect verified');

    // ------------------------------------------------------------------
    // TEST 5: Scheduled Auto Backups, Retention Pruning, Verify & Safe Restore
    // ------------------------------------------------------------------
    const schedRes = await httpJson(
      baseUrl,
      'PUT',
      '/api/runtime/backups/config',
      { enabled: true, frequency: 'DAILY', dailyRetention: 2, weeklyRetention: 2 },
      cookie
    );
    assert.equal(schedRes.status, 200);
    assert.equal(schedRes.data.schedule.dailyRetention, 2);

    // Create 1 manual backup + 3 auto-daily backups -> retention must keep 2 auto-daily & NEVER delete manual!
    const manRes = await httpJson(baseUrl, 'POST', '/api/runtime/backups/run', undefined, cookie);
    assert.equal(manRes.status, 201);
    const manualBackupPath = manRes.data.backup.backupPath;

    for (let i = 0; i < 3; i++) {
      await new Promise((r) => setTimeout(r, 25));
      await runScheduledBackupIfDue({
        dbPath: testDbPath,
        backupDir,
        force: true,
        label: 'auto-daily',
      });
    }

    const allBackups = listOfflineBackups(backupDir);
    const autoDailyRemaining = allBackups.filter((b) => b.filename.includes('-auto-daily.db'));
    const manualRemaining = allBackups.filter((b) => b.filename.includes('-manual.db'));
    assert.equal(autoDailyRemaining.length, 2, 'Retention must prune excess auto-daily backups to 2');
    assert.equal(manualRemaining.length, 1, 'Retention must NEVER prune manual backups');

    const verifyRes = await httpJson(
      baseUrl,
      'POST',
      '/api/runtime/backups/verify',
      { backupPath: manualBackupPath },
      cookie
    );
    assert.equal(verifyRes.status, 200);
    assert.equal(verifyRes.data.verification.valid, true);
    assert.equal(verifyRes.data.verification.checksumMatched, true);

    // Simulate accidental deletion & verify safe restore creates pre-restore safety snapshot
    openOfflineDb(testDbPath).sqlite.exec(`DELETE FROM payment_allocations; DELETE FROM payments;`);
    const restoreRes = await httpJson(
      baseUrl,
      'POST',
      '/api/runtime/backups/restore',
      { backupPath: manualBackupPath },
      cookie
    );
    assert.equal(restoreRes.status, 200);
    assert.ok(restoreRes.data.restored.preRestoreBackupPath, 'Pre-restore backup must be created');
    assert.equal(restoreRes.data.restored.health.counts.payments, 1, 'Payments must be fully restored');
    console.log(
      '[PASS] Test 5: Scheduled auto backups, retention pruning (manual preserved), SHA-256 verify & pre-restore safe restore verified'
    );

    console.log('\nALL PHASE 4 SYNC, CONFLICT RESOLUTION & RECOVERY TESTS PASSED SUCCESSFULLY.');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    offlineRuntime.disableLocalDualMode();
    closeOfflineDb();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

const workerMode = getArg('--worker');
const workerDbPath = getArg('--db-path');

if (workerMode === 'after-restart' && workerDbPath) {
  runRestartChildWorker(workerDbPath).catch((err) => {
    console.error('[FAIL] Restart child worker failed:', err);
    process.exit(1);
  });
} else {
  runMainSuite().catch((err) => {
    console.error('[FAIL] Phase 4 verification failed:', err);
    process.exit(1);
  });
}
