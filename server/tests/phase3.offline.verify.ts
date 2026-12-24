import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createApp } from '../app.js';
import { offlineRuntime } from '../offline/runtime.js';
import { openOfflineDb, closeOfflineDb, rebuildProductsFtsIndex } from '../offline/db.js';
import { syncPendingTransactions, type SyncTargetAdapter } from '../offline/syncEngine.js';
import { hashPassword } from '../utils/crypto.js';
import { calculateInvoiceTotals } from '../utils/gst.js';

async function httpJson(
  baseUrl: string,
  method: string,
  route: string,
  body?: unknown,
  cookie?: string
): Promise<{ status: number; data: any; setCookie: string | null }> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (cookie) headers['Cookie'] = cookie;

  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const rawCookie = res.headers.get('set-cookie');
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data, setCookie: rawCookie };
}

async function main() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'siri-offline-phase3-'));
  const testDbPath = path.join(tmpRoot, 'siri-phase3-test.db');

  // Seed isolated synthetic SQLite test DB (never touches data/siri-offline.db or Neon!)
  const { sqlite } = openOfflineDb(testDbPath);
  const now = new Date().toISOString();
  const testPassword = 'SiriOwner#2026';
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
             1, 'SIRI ENTERPRISES', 'VIJAYAWADA, ANDHRA PRADESH - 520011', 'Andhra Pradesh', '37',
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
           ) VALUES
           ('33333333-3333-4333-8333-333333333331', 'DHS/DCS Lag Screw 80mm', '22222222-2222-4222-8222-222222222222',
            '90211000', '251.80', '80mm', 'Titanium', 'Nos', '1200.00', '1955.00', '5.00', 20, 20, 5, 1, 'SYNCED', ?, ?),
           ('33333333-3333-4333-8333-333333333332', 'Locking Compression Plate 8 Hole', '22222222-2222-4222-8222-222222222222',
            '90211090', 'LCP-45-08', '8 Hole', 'SS 316L', 'Nos', '2000.00', '3500.00', '12.00', 15, 15, 3, 1, 'SYNCED', ?, ?)`
        )
        .run(now, now, now, now);

      sqlite
        .prepare(
          `INSERT INTO product_batches (
             id, product_id, batch_number, purchase_price, selling_price,
             opening_quantity, current_quantity, sync_status, created_at, updated_at
           ) VALUES
           ('44444444-4444-4444-8444-444444444441', '33333333-3333-4333-8333-333333333331', 'BATCH-OFF-01', '1200.00', '1955.00', 20, 20, 'SYNCED', ?, ?),
           ('44444444-4444-4444-8444-444444444442', '33333333-3333-4333-8333-333333333332', 'BATCH-LCP-09', '2000.00', '3500.00', 15, 15, 'SYNCED', ?, ?)`
        )
        .run(now, now, now, now);
    })
    .immediate();

  rebuildProductsFtsIndex(sqlite);

  // Enable local dual-mode pointed at isolated temp DB & force OFFLINE mode
  offlineRuntime.enableLocalDualMode({ modePreference: 'offline', dbPath: testDbPath });
  const app = createApp();
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    console.log('=== SIRI ENTERPRISES — Phase 3 Offline Billing & Sync Verification ===');

    // ------------------------------------------------------------------
    // TEST 1: Local Auth (bcrypt, NO plaintext, 401 guard, Runtime Status)
    // ------------------------------------------------------------------
    const storedHash = (
      sqlite.prepare(`SELECT password_hash FROM users LIMIT 1`).get() as { password_hash: string }
    ).password_hash;
    assert.ok(storedHash.startsWith('$2'), 'Password must be bcrypt hashed');
    assert.ok(!storedHash.includes(testPassword), 'Plaintext password must NEVER be stored');

    const unauth = await httpJson(baseUrl, 'GET', '/api/products');
    assert.equal(unauth.status, 401, 'Unauthenticated offline product request must return 401');

    const badLogin = await httpJson(baseUrl, 'POST', '/api/auth/login', {
      email: 'owner@siri.local',
      password: 'WrongPassword1',
    });
    assert.equal(badLogin.status, 401, 'Wrong password must return 401');

    const goodLogin = await httpJson(baseUrl, 'POST', '/api/auth/login', {
      email: 'owner@siri.local',
      password: testPassword,
    });
    assert.equal(goodLogin.status, 200, 'Valid offline login must succeed');
    assert.equal(goodLogin.data.offlineMode, true);
    assert.ok(goodLogin.setCookie, 'Session cookie must be issued');
    const cookie = goodLogin.setCookie!.split(';')[0];

    const meRes = await httpJson(baseUrl, 'GET', '/api/auth/me', undefined, cookie);
    assert.equal(meRes.status, 200);
    assert.equal(meRes.data.user.email, 'owner@siri.local');

    const statusOffline = await httpJson(baseUrl, 'GET', '/api/runtime/status');
    assert.equal(statusOffline.status, 200);
    assert.equal(statusOffline.data.activeMode, 'OFFLINE');
    assert.equal(statusOffline.data.syncStatus, 'OFFLINE');
    assert.ok(
      statusOffline.data.offlineSeriesPreview.startsWith('SE-OFF/'),
      `Expected SE-OFF/ preview, got ${statusOffline.data.offlineSeriesPreview}`
    );
    console.log(
      `[PASS] Test 1: Offline bcrypt auth (zero plaintext), 401 protection & status (${statusOffline.data.syncStatus}, next: ${statusOffline.data.offlineSeriesPreview})`
    );

    // ------------------------------------------------------------------
    // TEST 2: Offline Product Search (FTS5 + Batch) & Customer Creation
    // ------------------------------------------------------------------
    const searchPart = await httpJson(baseUrl, 'GET', '/api/products?search=251.80', undefined, cookie);
    assert.equal(searchPart.status, 200);
    assert.equal(searchPart.data.products.length, 1);
    assert.equal(searchPart.data.products[0].batches[0].batchNumber, 'BATCH-OFF-01');

    const searchBatch = await httpJson(baseUrl, 'GET', '/api/products?search=BATCH-LCP-09', undefined, cookie);
    assert.equal(searchBatch.status, 200);
    assert.equal(searchBatch.data.products.length, 1);
    assert.equal(searchBatch.data.products[0].partNumber, 'LCP-45-08');

    const custRes = await httpJson(
      baseUrl,
      'POST',
      '/api/customers',
      {
        customerName: 'Sri Sai Ortho Hospital',
        hospitalName: 'Sri Sai Multispeciality',
        doctorName: 'Dr. K. Prasad',
        mobileNumber: '+91 9848099999',
        state: 'Andhra Pradesh',
        stateCode: '37',
      },
      cookie
    );
    assert.equal(custRes.status, 201);
    const customerId = custRes.data.customer.id;
    console.log('[PASS] Test 2: Offline FTS5 product + batch search & customer creation queued cleanly');

    // ------------------------------------------------------------------
    // TEST 3: Offline Draft -> Edit -> Finalize (SE-OFF/{FY}/0001) & Inter-State (0002)
    // ------------------------------------------------------------------
    const today = new Date().toISOString().slice(0, 10);
    const draftRes = await httpJson(
      baseUrl,
      'POST',
      '/api/invoices',
      {
        status: 'DRAFT',
        invoiceDate: today,
        customerId,
        buyerName: 'Sri Sai Ortho Hospital',
        hospitalName: 'Sri Sai Multispeciality',
        placeOfSupplyState: 'Andhra Pradesh',
        placeOfSupplyStateCode: '37',
        items: [
          {
            productId: '33333333-3333-4333-8333-333333333331',
            batchId: '44444444-4444-4444-8444-444444444441',
            productName: 'DHS/DCS Lag Screw 80mm',
            hsnSacCode: '90211000',
            partNumber: '251.80',
            productSize: '80mm',
            batchNumber: 'BATCH-OFF-01',
            unit: 'Nos',
            quantity: 2,
            rate: 1955,
            discountPercent: 0,
            gstRate: 5,
          },
        ],
      },
      cookie
    );
    assert.equal(draftRes.status, 201);
    assert.ok(draftRes.data.invoice.invoiceNumber.startsWith('DRAFT-OFF-'));
    const draftId = draftRes.data.invoice.id;

    // Draft must NOT deduct stock
    const stockBeforeFinalize = (
      sqlite
        .prepare(`SELECT current_stock FROM products WHERE id = '33333333-3333-4333-8333-333333333331'`)
        .get() as { current_stock: number }
    ).current_stock;
    assert.equal(stockBeforeFinalize, 20, 'Draft invoice must not deduct stock');

    // Edit draft to add second mixed-GST (12%) item
    const editDraftRes = await httpJson(
      baseUrl,
      'PUT',
      `/api/invoices/${draftId}`,
      {
        status: 'DRAFT',
        invoiceDate: today,
        customerId,
        buyerName: 'Sri Sai Ortho Hospital',
        hospitalName: 'Sri Sai Multispeciality',
        placeOfSupplyState: 'Andhra Pradesh',
        placeOfSupplyStateCode: '37',
        items: [
          {
            productId: '33333333-3333-4333-8333-333333333331',
            batchId: '44444444-4444-4444-8444-444444444441',
            productName: 'DHS/DCS Lag Screw 80mm',
            hsnSacCode: '90211000',
            partNumber: '251.80',
            productSize: '80mm',
            batchNumber: 'BATCH-OFF-01',
            unit: 'Nos',
            quantity: 2,
            rate: 1955,
            discountPercent: 0,
            gstRate: 5,
          },
          {
            productId: '33333333-3333-4333-8333-333333333332',
            batchId: '44444444-4444-4444-8444-444444444442',
            productName: 'Locking Compression Plate 8 Hole',
            hsnSacCode: '90211090',
            partNumber: 'LCP-45-08',
            productSize: '8 Hole',
            batchNumber: 'BATCH-LCP-09',
            unit: 'Nos',
            quantity: 1,
            rate: 3500,
            discountPercent: 0,
            gstRate: 12,
          },
        ],
      },
      cookie
    );
    assert.equal(editDraftRes.status, 200);

    // Finalize Draft -> MUST get SE-OFF/2026-27/0001
    const fin1Res = await httpJson(baseUrl, 'POST', `/api/invoices/${draftId}/finalize`, {}, cookie);
    assert.equal(fin1Res.status, 200);
    const inv1 = fin1Res.data.invoice;
    assert.equal(inv1.invoiceNumber, 'SE-OFF/2026-27/0001');
    assert.equal(inv1.status, 'FINALIZED');
    assert.equal(inv1.taxType, 'INTRA_STATE');

    const expected1 = calculateInvoiceTotals(
      [
        { quantity: 2, rate: 1955, gstRate: 5 },
        { quantity: 1, rate: 3500, gstRate: 12 },
      ],
      '37',
      '37'
    );
    assert.equal(Number(inv1.cgstAmount), expected1.cgstAmount);
    assert.equal(Number(inv1.sgstAmount), expected1.sgstAmount);
    assert.equal(Number(inv1.igstAmount), 0);
    assert.equal(Number(inv1.grandTotal), expected1.grandTotal);
    assert.equal(inv1.amountInWords, expected1.amountInWords);

    // Finalized invoice must be immutable
    const editFinRes = await httpJson(
      baseUrl,
      'PUT',
      `/api/invoices/${draftId}`,
      {
        status: 'FINALIZED',
        invoiceDate: today,
        buyerName: 'Tamper Attempt',
        placeOfSupplyState: 'Andhra Pradesh',
        placeOfSupplyStateCode: '37',
        items: [
          {
            productName: 'Tamper',
            hsnSacCode: '90211000',
            unit: 'Nos',
            quantity: 1,
            rate: 100,
            gstRate: 5,
          },
        ],
      },
      cookie
    );
    assert.equal(editFinRes.status, 400, 'Finalized offline invoice must be immutable');

    // Verify local stock deducted accurately (Lag Screw: 20->18, Plate: 15->14)
    const stock1After = (
      sqlite
        .prepare(`SELECT current_stock FROM products WHERE id = '33333333-3333-4333-8333-333333333331'`)
        .get() as { current_stock: number }
    ).current_stock;
    const batch1After = (
      sqlite
        .prepare(`SELECT current_quantity FROM product_batches WHERE id = '44444444-4444-4444-8444-444444444441'`)
        .get() as { current_quantity: number }
    ).current_quantity;
    assert.equal(stock1After, 18);
    assert.equal(batch1After, 18);

    // Create 2nd finalized Inter-State invoice (37 -> 36 Telangana) -> SE-OFF/2026-27/0002
    const fin2Res = await httpJson(
      baseUrl,
      'POST',
      '/api/invoices',
      {
        status: 'FINALIZED',
        invoiceDate: today,
        customerId,
        buyerName: 'Sri Sai Ortho Hospital',
        placeOfSupplyState: 'Telangana',
        placeOfSupplyStateCode: '36',
        items: [
          {
            productId: '33333333-3333-4333-8333-333333333331',
            batchId: '44444444-4444-4444-8444-444444444441',
            productName: 'DHS/DCS Lag Screw 80mm',
            hsnSacCode: '90211000',
            partNumber: '251.80',
            batchNumber: 'BATCH-OFF-01',
            unit: 'Nos',
            quantity: 3,
            rate: 1955,
            gstRate: 5,
          },
        ],
      },
      cookie
    );
    assert.equal(fin2Res.status, 201);
    const inv2 = fin2Res.data.invoice;
    assert.equal(inv2.invoiceNumber, 'SE-OFF/2026-27/0002');
    assert.equal(inv2.taxType, 'INTER_STATE');
    assert.equal(Number(inv2.cgstAmount), 0);
    assert.equal(Number(inv2.sgstAmount), 0);
    assert.ok(Number(inv2.igstAmount) > 0, 'Inter-state offline invoice must compute IGST');

    // Verify printable invoice payload (company + items + hsnSummary)
    const printRes = await httpJson(baseUrl, 'GET', `/api/invoices/${inv1.id}`, undefined, cookie);
    assert.equal(printRes.status, 200);
    assert.equal(printRes.data.company.gstin, '37BETPM3591J1ZP');
    assert.equal(printRes.data.items.length, 2);
    assert.equal(printRes.data.hsnSummary.length, 2);
    console.log(
      `[PASS] Test 3: Option A sequential series verified (${inv1.invoiceNumber} Intra-State CGST+SGST & ${inv2.invoiceNumber} Inter-State IGST), immutable & printable`
    );

    // ------------------------------------------------------------------
    // TEST 4: Offline Partial Payment, Multi-Invoice Allocation & Receipt
    // ------------------------------------------------------------------
    const payRes = await httpJson(
      baseUrl,
      'POST',
      '/api/payments',
      {
        customerId,
        paymentDate: today,
        amount: 5000,
        paymentMethod: 'UPI',
        referenceNumber: 'UPI-OFF-7788',
        idempotencyKey: 'pay-idem-phase3-1',
        allocations: [
          { invoiceId: inv1.id, amount: 3000 },
          { invoiceId: inv2.id, amount: 2000 },
        ],
      },
      cookie
    );
    assert.equal(payRes.status, 201);
    assert.equal(payRes.data.payment.receiptNumber, 'OFF-RCPT/2026-27/0001');

    // Duplicate idempotencyKey blocked
    const dupPay = await httpJson(
      baseUrl,
      'POST',
      '/api/payments',
      {
        customerId,
        paymentDate: today,
        amount: 5000,
        paymentMethod: 'UPI',
        idempotencyKey: 'pay-idem-phase3-1',
        allocations: [],
      },
      cookie
    );
    assert.equal(dupPay.status, 409, 'Duplicate payment idempotencyKey must be rejected');

    const receiptRes = await httpJson(
      baseUrl,
      'GET',
      `/api/payments/${payRes.data.payment.id}`,
      undefined,
      cookie
    );
    assert.equal(receiptRes.status, 200);
    assert.equal(receiptRes.data.allocations.length, 2);
    assert.equal(receiptRes.data.payment.amountInWords, 'Rupees Five Thousand Only');
    console.log(
      `[PASS] Test 4: Offline payment ${payRes.data.payment.receiptNumber} allocated across 2 invoices, duplicate guard & printable receipt verified`
    );

    // ------------------------------------------------------------------
    // TEST 5: Offline Stock Adjustment & Live SQLite Dashboard Metrics
    // ------------------------------------------------------------------
    const adjRes = await httpJson(
      baseUrl,
      'POST',
      '/api/inventory/adjust',
      {
        productId: '33333333-3333-4333-8333-333333333332',
        batchId: '44444444-4444-4444-8444-444444444442',
        adjustmentType: 'ADJUSTMENT_IN',
        quantity: 5,
        reason: 'Physical shelf count reconciliation',
      },
      cookie
    );
    assert.equal(adjRes.status, 201);
    assert.equal(adjRes.data.newStock, 19); // 15 - 1 sold + 5 adj

    const dashRes = await httpJson(baseUrl, 'GET', '/api/dashboard', undefined, cookie);
    assert.equal(dashRes.status, 200);
    assert.equal(dashRes.data.kpis.totalInvoices, 2);
    assert.equal(dashRes.data.kpis.totalPaymentsReceived, 5000);
    assert.ok(dashRes.data.kpis.salesToday > 0);
    console.log('[PASS] Test 5: Offline stock adjustment & live SQLite Dashboard metrics verified');

    // ------------------------------------------------------------------
    // TEST 6: Sync Failure Preservation, Retry, Number Immutability & ZERO Double Stock Deduction
    // ------------------------------------------------------------------
    const remoteState = {
      customers: new Map<string, any>(),
      invoices: new Map<string, any>(),
      payments: new Map<string, any>(),
      adjustments: new Map<string, any>(),
      stock: new Map<string, number>([
        ['33333333-3333-4333-8333-333333333331', 20],
        ['33333333-3333-4333-8333-333333333332', 15],
      ]),
      saleDeductedInvoiceIds: new Set<string>(),
      failOnInvoiceOnce: true,
    };

    const mockAdapter: SyncTargetAdapter = {
      async syncCustomer(c) {
        if (remoteState.customers.has(c.id)) return { remoteId: c.id, alreadyExisted: true };
        remoteState.customers.set(c.id, c);
        return { remoteId: c.id, alreadyExisted: false };
      },
      async syncInvoice(inv, items) {
        if (remoteState.failOnInvoiceOnce) {
          remoteState.failOnInvoiceOnce = false;
          throw new Error('Simulated Neon network drop mid-sync');
        }
        if (remoteState.invoices.has(inv.invoice_number)) {
          return {
            remoteId: remoteState.invoices.get(inv.invoice_number).id,
            alreadyExisted: true,
            stockDeductedCount: 0,
          };
        }
        remoteState.invoices.set(inv.invoice_number, { ...inv, items });
        let deducted = 0;
        if (inv.status === 'FINALIZED' && !remoteState.saleDeductedInvoiceIds.has(inv.id)) {
          remoteState.saleDeductedInvoiceIds.add(inv.id);
          for (const it of items) {
            if (!it.product_id) continue;
            const prev = remoteState.stock.get(it.product_id) ?? 0;
            remoteState.stock.set(it.product_id, prev - Number(it.quantity));
            deducted += 1;
          }
        }
        return { remoteId: inv.id, alreadyExisted: false, stockDeductedCount: deducted };
      },
      async syncPayment(pay, allocs) {
        if (remoteState.payments.has(pay.receipt_number)) {
          return { remoteId: pay.id, alreadyExisted: true };
        }
        remoteState.payments.set(pay.receipt_number, { ...pay, allocs });
        return { remoteId: pay.id, alreadyExisted: false };
      },
      async syncStockAdjustment(mov) {
        if (remoteState.adjustments.has(mov.id)) {
          return { remoteId: mov.id, alreadyExisted: true };
        }
        remoteState.adjustments.set(mov.id, mov);
        const prev = remoteState.stock.get(mov.product_id) ?? 0;
        remoteState.stock.set(mov.product_id, prev + Number(mov.quantity_change));
        return { remoteId: mov.id, alreadyExisted: false };
      },
    };

    // 6a. Simulated failure mid-sync -> local records preserved, status becomes SYNC_FAILED
    const failRun = await syncPendingTransactions({
      dbPath: testDbPath,
      retryFailed: true,
      adapter: mockAdapter,
    });
    assert.equal(failRun.failed, 1, 'Simulated Neon drop should fail exactly 1 item');
    assert.equal(failRun.remainingPending, 1, 'Failed item must remain preserved in sync_queue');
    const localInvStillPresent = sqlite
      .prepare(`SELECT invoice_number, sync_status FROM invoices WHERE id = ?`)
      .get(inv1.id) as { invoice_number: string; sync_status: string };
    assert.equal(localInvStillPresent.invoice_number, 'SE-OFF/2026-27/0001');
    assert.equal(localInvStillPresent.sync_status, 'PENDING');

    // Switch runtime preference to online so status reports SYNC_FAILED
    offlineRuntime.setModePreference('online');
    const failedStatus = await httpJson(baseUrl, 'GET', '/api/runtime/status');
    assert.equal(failedStatus.data.syncStatus, 'SYNC_FAILED');

    // 6b. Retry sync -> succeeds cleanly; invoice numbers immutable; stock matches SQLite 100%
    const retryRun = await syncPendingTransactions({
      dbPath: testDbPath,
      retryFailed: true,
      adapter: mockAdapter,
    });
    assert.equal(retryRun.failed, 0, 'Retry sync should finish with 0 failures');
    assert.equal(retryRun.remainingPending, 0, 'Queue should be completely drained');
    assert.ok(remoteState.invoices.has('SE-OFF/2026-27/0001'), 'Offline invoice #1 number preserved on Neon');
    assert.ok(remoteState.invoices.has('SE-OFF/2026-27/0002'), 'Offline invoice #2 number preserved on Neon');
    // Lag screw: 20 - 2 (inv1) - 3 (inv2) = 15 on BOTH local SQLite and remote Neon!
    assert.equal(remoteState.stock.get('33333333-3333-4333-8333-333333333331'), 15);
    // Plate: 15 - 1 (inv1) + 5 (adj) = 19 on BOTH local SQLite and remote Neon!
    assert.equal(remoteState.stock.get('33333333-3333-4333-8333-333333333332'), 19);

    // 6c. Duplicate replay simulation (crash before local ack) -> ZERO double stock deduction!
    sqlite
      .prepare(`UPDATE sync_queue SET status = 'PENDING' WHERE entity_id = ?`)
      .run(inv1.id);
    const replayRun = await syncPendingTransactions({
      dbPath: testDbPath,
      retryFailed: true,
      adapter: mockAdapter,
    });
    assert.equal(replayRun.skippedAlreadySynced, 1, 'Duplicate replay must be detected as already synced');
    assert.equal(
      remoteState.stock.get('33333333-3333-4333-8333-333333333331'),
      15,
      'CRITICAL: Stock must NEVER be deducted twice on sync replay!'
    );
    assert.equal(
      remoteState.stock.get('33333333-3333-4333-8333-333333333332'),
      19,
      'CRITICAL: Stock must NEVER be deducted twice on sync replay!'
    );

    const onlineCleanStatus = await httpJson(baseUrl, 'GET', '/api/runtime/status');
    assert.equal(onlineCleanStatus.data.syncStatus, 'ONLINE');
    console.log(
      '[PASS] Test 6: Sync failure preservation, SYNC_FAILED -> ONLINE transitions, immutable SE-OFF numbers & ZERO double stock deduction verified'
    );

    console.log('\nALL PHASE 3 OFFLINE BILLING & SYNC TESTS PASSED SUCCESSFULLY.');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    offlineRuntime.disableLocalDualMode();
    closeOfflineDb(testDbPath);
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[FAIL] Phase 3 offline verification failed:', err);
  process.exit(1);
});
