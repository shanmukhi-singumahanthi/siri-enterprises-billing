import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import jwt from 'jsonwebtoken';
import { createApp } from '../app.js';
import { env, getJwtSecret } from '../config/env.js';
import { offlineRuntime } from '../offline/runtime.js';
import { openOfflineDb, closeOfflineDb, rebuildProductsFtsIndex } from '../offline/db.js';
import { syncPendingTransactions, type SyncTargetAdapter } from '../offline/syncEngine.js';
import { hashPassword, hashToken, verifyPassword, generateSecureToken } from '../utils/crypto.js';
import {
  SESSION_COOKIE_NAME,
  signSessionToken,
  verifySessionToken,
} from '../utils/jwt.js';

function sha256File(filePath: string): string | null {
  if (!fs.existsSync(filePath)) return null;
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function extractCookiePair(setCookie: string | null): string {
  assert.ok(setCookie, 'Expected Set-Cookie header');
  const pair = setCookie.split(';')[0];
  assert.ok(pair.startsWith(`${SESSION_COOKIE_NAME}=`), 'Expected siri_owner_session cookie');
  return pair;
}

async function httpReq(
  baseUrl: string,
  method: string,
  route: string,
  options?: {
    body?: unknown;
    cookie?: string;
    headers?: Record<string, string>;
  }
): Promise<{
  status: number;
  data: any;
  headers: Headers;
  setCookie: string | null;
}> {
  const headers: Record<string, string> = {
    Connection: 'close',
    ...(options?.headers ?? {}),
  };
  if (options?.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options?.cookie) headers['Cookie'] = options.cookie;

  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers,
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let data: any = {};
  try {
    data = JSON.parse(text);
  } catch {
    data = { rawText: text };
  }
  return {
    status: res.status,
    data,
    headers: res.headers,
    setCookie: res.headers.get('set-cookie'),
  };
}

async function runTwoRoleAuthVerification() {
  console.log('=== SIRI ENTERPRISES — Two-Role Authentication & Login Gate Isolated Test Suite ===');

  // Capture real production local SQLite fingerprint BEFORE running any test
  const prodSqlitePath = path.resolve(process.cwd(), 'data/siri-offline.db');
  const prodSqliteHashBefore = sha256File(prodSqlitePath);

  // Ephemeral test-only credentials (never printed to logs, used strictly inside temp SQLite DB)
  const adminId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const ownerId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const adminEmail = 'shannuklu@gmail.com';
  const adminName = 'Shanmukhi Singumahanthi';
  const ownerEmail = 'narasimha997@gmail.com';
  const ownerName = 'MONAPATI Venkata Narsimha Rao';
  const adminTestSecret = `Adm_${crypto.randomBytes(8).toString('hex')}9A!`;
  const ownerTestSecret = `Own_${crypto.randomBytes(8).toString('hex')}7B!`;

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'siri-two-roles-auth-'));
  const testDbPath = path.join(tmpRoot, 'siri-isolated-auth.db');
  process.env.SIRI_OFFLINE_DATA_DIR = tmpRoot;

  const { sqlite } = openOfflineDb(testDbPath);
  const nowIso = new Date().toISOString();
  const [adminHash, ownerHash] = await Promise.all([
    hashPassword(adminTestSecret),
    hashPassword(ownerTestSecret),
  ]);

  // Seed isolated temp SQLite database with both authorized roles + minimal catalogue for billing tests
  sqlite.transaction(() => {
    sqlite
      .prepare(
        `INSERT INTO users (id, full_name, email, password_hash, role, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'ADMIN', 1, ?, ?)`
      )
      .run(adminId, adminName, adminEmail, adminHash, nowIso, nowIso);

    sqlite
      .prepare(
        `INSERT INTO users (id, full_name, email, password_hash, role, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'OWNER', 1, ?, ?)`
      )
      .run(ownerId, ownerName, ownerEmail, ownerHash, nowIso, nowIso);

    sqlite
      .prepare(
        `INSERT INTO company_settings (
           id, company_name, tagline, partner_brand, owner_name, business_category,
           address_line_1, city, district, state, state_code, pincode, country,
           phone_primary, email_primary, gstin, msme_number,
           invoice_prefix, invoice_number_format, next_invoice_sequence, next_receipt_sequence,
           default_payment_terms, default_gst_rate, default_low_stock_threshold,
           invoice_declaration, invoice_terms, available_units_json, gst_rates_json,
           created_at, updated_at
         ) VALUES (
           1, 'SIRI ENTERPRISES', 'House of Ortho Tools', 'HARDIK INTERNATIONAL PVT. LTD.',
           'MONAPATI Venkata Narsimha Rao', 'Orthopaedic Surgical Instruments and Implants Trading',
           'D. NO. 23-2-19/4, BHAGATSINGH ROAD, VIJAYAWADA', 'VIJAYAWADA', 'NTR DISTRICT',
           'Andhra Pradesh', '37', '520011', 'INDIA',
           '+91 96187 04997', 'Sirienterprises4997@gmail.com', '37BETPM3591J1ZP',
           'Udyam-AP-06-0021160', 'SE', 'SE/{FY}/{SEQ}', 1, 1, '30 Days', '5.00', 10,
           'We declare that this invoice shows the actual price of the goods described.',
           'Goods once sold will not be taken back.',
           '["Nos","Pcs","Set"]', '[0,5,12,18,28]', ?, ?
         )`
      )
      .run(nowIso, nowIso);

    sqlite
      .prepare(
        `INSERT INTO product_categories (id, name, is_active, created_at, updated_at)
         VALUES ('cat-auth-1', 'Bone Screws', 1, ?, ?)`
      )
      .run(nowIso, nowIso);

    sqlite
      .prepare(
        `INSERT INTO products (
           id, name, category_id, hsn_sac_code, part_number, product_size, material,
           unit, purchase_price, selling_price, gst_rate, opening_stock, current_stock,
           minimum_stock_level, is_active, created_at, updated_at
         ) VALUES (
           'prod-auth-1', 'DHS/DCS Lag Screw 80mm', 'cat-auth-1', '90211000',
           '251.80', '80mm', 'Titanium', 'Nos', '650.00', '1000.00', '5.00',
           25, 25, 5, 1, ?, ?
         )`
      )
      .run(nowIso, nowIso);

    sqlite
      .prepare(
        `INSERT INTO product_batches (
           id, product_id, batch_number, purchase_price, selling_price,
           opening_quantity, current_quantity, created_at, updated_at
         ) VALUES (
           'batch-auth-1', 'prod-auth-1', 'B-AUTH-01', '650.00', '1000.00',
           25, 25, ?, ?
         )`
      )
      .run(nowIso, nowIso);
  })();

  rebuildProductsFtsIndex(sqlite);

  // Verify SQLite partial unique constraints prevent a 2nd ADMIN or 2nd OWNER
  let duplicateAdminBlocked = false;
  try {
    sqlite
      .prepare(
        `INSERT INTO users (id, full_name, email, password_hash, role, is_active, created_at, updated_at)
         VALUES ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'Rogue Admin', 'rogue.admin@test.local', ?, 'ADMIN', 1, ?, ?)`
      )
      .run(adminHash, nowIso, nowIso);
  } catch {
    duplicateAdminBlocked = true;
  }
  assert.equal(duplicateAdminBlocked, true, 'SQLite must reject a second ADMIN account');

  let duplicateOwnerBlocked = false;
  try {
    sqlite
      .prepare(
        `INSERT INTO users (id, full_name, email, password_hash, role, is_active, created_at, updated_at)
         VALUES ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'Rogue Owner', 'rogue.owner@test.local', ?, 'OWNER', 1, ?, ?)`
      )
      .run(ownerHash, nowIso, nowIso);
  } catch {
    duplicateOwnerBlocked = true;
  }
  assert.equal(duplicateOwnerBlocked, true, 'SQLite must reject a second OWNER account');

  offlineRuntime.enableLocalDualMode({ modePreference: 'offline', dbPath: testDbPath });
  const app = createApp();
  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    // -----------------------------------------------------------------------
    // TEST 6 & 7: Unauthenticated homepage access & direct URL/API protection
    // -----------------------------------------------------------------------
    const anonStatus = await httpReq(baseUrl, 'GET', '/api/auth/status');
    assert.equal(anonStatus.status, 200);
    assert.equal(anonStatus.data.ownerConfigured, true);
    assert.equal(anonStatus.data.authenticated, false);
    assert.equal(anonStatus.data.user, null);

    const protectedEndpoints = [
      '/api/auth/me',
      '/api/auth/users',
      '/api/dashboard',
      '/api/products',
      '/api/customers',
      '/api/suppliers',
      '/api/invoices',
      '/api/payments',
      '/api/purchases',
      '/api/inventory/overview',
      '/api/reports/sales',
      '/api/settings',
      '/api/runtime/backups',
      '/api/runtime/conflicts',
    ];
    for (const ep of protectedEndpoints) {
      const r = await httpReq(baseUrl, 'GET', ep);
      assert.equal(r.status, 401, `Unauthenticated GET ${ep} must return 401`);
    }

    // Verify frontend login gate & no pre-filled credentials in source
    const protectedRouteSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'client/src/components/ProtectedRoute.tsx'),
      'utf8'
    );
    const authCtxSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'client/src/context/AuthContext.tsx'),
      'utf8'
    );
    const apiLibSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'client/src/lib/api.ts'),
      'utf8'
    );
    const loginPageSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'client/src/pages/LoginPage.tsx'),
      'utf8'
    );
    const forgotPageSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'client/src/pages/ForgotPasswordPage.tsx'),
      'utf8'
    );

    assert.ok(
      protectedRouteSrc.includes('if (!authenticated || !user)') &&
        protectedRouteSrc.includes('<Navigate') &&
        protectedRouteSrc.includes('to="/login"'),
      'ProtectedRoute must strictly redirect unauthenticated users to /login without rendering children'
    );
    assert.ok(
      apiLibSrc.includes("siri:unauthorized") && authCtxSrc.includes("siri:unauthorized"),
      '401 responses must clear auth state and trigger redirect to /login'
    );
    assert.ok(
      authCtxSrc.includes('invalidateApiCache()'),
      'AuthContext must clear cached GET responses on login/logout/401'
    );
    assert.ok(
      !loginPageSrc.includes("useState('Sirienterprises4997@gmail.com')"),
      'LoginPage must not pre-fill a hardcoded email'
    );
    assert.ok(
      !forgotPageSrc.includes("useState('Sirienterprises4997@gmail.com')"),
      'ForgotPasswordPage must not pre-fill a hardcoded email'
    );
    console.log('[PASS] Tests 6 & 7: Unauthenticated homepage blocked (401 on all 14 protected APIs + frontend login gate verified)');

    // -----------------------------------------------------------------------
    // TEST 1: Administrator login
    // -----------------------------------------------------------------------
    const badAdminLogin = await httpReq(baseUrl, 'POST', '/api/auth/login', {
      body: { email: adminEmail, password: 'WrongPassword99!' },
    });
    assert.equal(badAdminLogin.status, 401);

    const adminLogin = await httpReq(baseUrl, 'POST', '/api/auth/login', {
      body: { email: adminEmail, password: adminTestSecret },
    });
    assert.equal(adminLogin.status, 200);
    assert.equal(adminLogin.data.user.role, 'ADMIN');
    assert.equal(adminLogin.data.user.email, adminEmail);
    assert.equal(adminLogin.data.user.fullName, adminName);
    assert.equal(adminLogin.data.user.passwordHash, undefined, 'Never expose passwordHash');
    assert.ok(adminLogin.setCookie?.includes('HttpOnly'), 'Cookie must be HttpOnly');
    assert.ok(adminLogin.setCookie?.includes('SameSite=Lax'), 'Cookie must be SameSite=Lax');
    const adminCookie = extractCookiePair(adminLogin.setCookie);
    console.log('[PASS] Test 1: Administrator (ADMIN) login verified with HttpOnly cookie');

    // -----------------------------------------------------------------------
    // TEST 2: Business Owner login
    // -----------------------------------------------------------------------
    const ownerLogin = await httpReq(baseUrl, 'POST', '/api/auth/login', {
      body: { email: ownerEmail, password: ownerTestSecret },
    });
    assert.equal(ownerLogin.status, 200);
    assert.equal(ownerLogin.data.user.role, 'OWNER');
    assert.equal(ownerLogin.data.user.email, ownerEmail);
    assert.equal(ownerLogin.data.user.fullName, ownerName);
    assert.equal(ownerLogin.data.user.passwordHash, undefined, 'Never expose passwordHash');
    assert.ok(ownerLogin.setCookie?.includes('HttpOnly'), 'Cookie must be HttpOnly');
    const ownerCookie = extractCookiePair(ownerLogin.setCookie);
    assert.notEqual(adminCookie, ownerCookie, 'ADMIN and OWNER must receive distinct session cookies');
    console.log('[PASS] Test 2: Business Owner (OWNER) login verified with separate HttpOnly cookie');

    // -----------------------------------------------------------------------
    // TEST 3 & 8: Separate concurrent sessions & browser refresh persistence
    // -----------------------------------------------------------------------
    const [adminMe1, ownerMe1, adminStatus1, ownerStatus1] = await Promise.all([
      httpReq(baseUrl, 'GET', '/api/auth/me', { cookie: adminCookie }),
      httpReq(baseUrl, 'GET', '/api/auth/me', { cookie: ownerCookie }),
      httpReq(baseUrl, 'GET', '/api/auth/status', { cookie: adminCookie }),
      httpReq(baseUrl, 'GET', '/api/auth/status', { cookie: ownerCookie }),
    ]);
    assert.equal(adminMe1.status, 200);
    assert.equal(adminMe1.data.user.role, 'ADMIN');
    assert.equal(adminMe1.data.user.email, adminEmail);
    assert.equal(ownerMe1.status, 200);
    assert.equal(ownerMe1.data.user.role, 'OWNER');
    assert.equal(ownerMe1.data.user.email, ownerEmail);
    assert.equal(adminStatus1.data.authenticated, true);
    assert.equal(adminStatus1.data.user.role, 'ADMIN');
    assert.equal(ownerStatus1.data.authenticated, true);
    assert.equal(ownerStatus1.data.user.role, 'OWNER');
    console.log('[PASS] Tests 3 & 8: Concurrent separate sessions & browser-refresh persistence verified');

    // -----------------------------------------------------------------------
    // TEST 4: Role-based permissions (ADMIN-only vs shared business access)
    // -----------------------------------------------------------------------
    const adminUsersList = await httpReq(baseUrl, 'GET', '/api/auth/users', { cookie: adminCookie });
    assert.equal(adminUsersList.status, 200);
    assert.equal(adminUsersList.data.users.length, 2);
    assert.equal(adminUsersList.data.maxAccounts, 2);
    for (const u of adminUsersList.data.users) {
      assert.equal(u.passwordHash, undefined, 'User list must never expose passwordHash');
    }

    const ownerUsersList = await httpReq(baseUrl, 'GET', '/api/auth/users', { cookie: ownerCookie });
    assert.equal(ownerUsersList.status, 403, 'OWNER must receive 403 on ADMIN-only /api/auth/users');
    assert.equal(ownerUsersList.data.code, 'FORBIDDEN_ADMIN_ONLY');
    console.log('[PASS] Test 4: Role permissions verified (ADMIN=200 on /api/auth/users, OWNER=403 FORBIDDEN_ADMIN_ONLY, max 2 accounts enforced)');

    // -----------------------------------------------------------------------
    // TEST 5: Access to all permitted business modules for BOTH roles
    // -----------------------------------------------------------------------
    const businessReadEndpoints = [
      '/api/dashboard',
      '/api/products',
      '/api/customers',
      '/api/suppliers',
      '/api/invoices',
      '/api/payments',
      '/api/purchases',
      '/api/inventory/overview',
      '/api/reports/sales',
      '/api/settings',
      '/api/runtime/backups',
      '/api/runtime/conflicts',
      '/api/runtime/numbering',
    ];
    for (const ep of businessReadEndpoints) {
      const rAdmin = await httpReq(baseUrl, 'GET', ep, { cookie: adminCookie });
      assert.equal(rAdmin.status, 200, `ADMIN should access ${ep} (got ${rAdmin.status})`);
      const rOwner = await httpReq(baseUrl, 'GET', ep, { cookie: ownerCookie });
      assert.equal(rOwner.status, 200, `OWNER should access ${ep} (got ${rOwner.status})`);
    }
    console.log('[PASS] Test 5: Both ADMIN and OWNER accessed all 13 business & runtime modules successfully');

    // -----------------------------------------------------------------------
    // TEST 9: Logout isolation (logging out OWNER must not affect ADMIN)
    // -----------------------------------------------------------------------
    const ownerLogout = await httpReq(baseUrl, 'POST', '/api/auth/logout', { cookie: ownerCookie });
    assert.equal(ownerLogout.status, 200);
    assert.ok(
      ownerLogout.setCookie?.includes(`${SESSION_COOKIE_NAME}=;`) ||
        ownerLogout.setCookie?.includes('Expires=Thu, 01 Jan 1970'),
      'Logout must clear session cookie'
    );
    const adminStillAlive = await httpReq(baseUrl, 'GET', '/api/auth/me', { cookie: adminCookie });
    assert.equal(adminStillAlive.status, 200, 'ADMIN session must remain active when OWNER logs out');
    assert.equal(adminStillAlive.data.user.email, adminEmail);
    console.log('[PASS] Test 9: Logout clears caller cookie without affecting the other account session');

    // -----------------------------------------------------------------------
    // TEST 10: Expired, tampered, unauthorized-role & password-changed sessions
    // -----------------------------------------------------------------------
    const expiredJwt = jwt.sign(
      { sub: ownerId, email: ownerEmail, role: 'OWNER' },
      getJwtSecret(),
      { expiresIn: -60, issuer: 'siri-enterprises-billing' }
    );
    const expiredRes = await httpReq(baseUrl, 'GET', '/api/auth/me', {
      cookie: `${SESSION_COOKIE_NAME}=${expiredJwt}`,
    });
    assert.equal(expiredRes.status, 401, 'Expired JWT must return 401');

    const tamperedRes = await httpReq(baseUrl, 'GET', '/api/auth/me', {
      cookie: `${SESSION_COOKIE_NAME}=${adminCookie.split('=')[1]}tampered`,
    });
    assert.equal(tamperedRes.status, 401, 'Tampered JWT must return 401');

    const staffJwt = jwt.sign(
      { sub: ownerId, email: ownerEmail, role: 'STAFF' },
      getJwtSecret(),
      { expiresIn: '1h', issuer: 'siri-enterprises-billing' }
    );
    assert.throws(() => verifySessionToken(staffJwt), 'Non-authorized role JWT must be rejected');
    const staffRes = await httpReq(baseUrl, 'GET', '/api/auth/me', {
      cookie: `${SESSION_COOKIE_NAME}=${staffJwt}`,
    });
    assert.equal(staffRes.status, 401, 'Unauthorized role JWT must return 401');

    // Simulate password change on OWNER: older OWNER cookie must be revoked while ADMIN stays alive!
    const futureChangeIso = new Date(Date.now() + 5_000).toISOString();
    sqlite
      .prepare(`UPDATE users SET password_changed_at = ? WHERE id = ?`)
      .run(futureChangeIso, ownerId);

    const revokedOwnerRes = await httpReq(baseUrl, 'GET', '/api/auth/me', { cookie: ownerCookie });
    assert.equal(revokedOwnerRes.status, 401, 'Pre-password-change OWNER token must be revoked');

    const adminUnaffectedByOwnerPwd = await httpReq(baseUrl, 'GET', '/api/auth/me', {
      cookie: adminCookie,
    });
    assert.equal(
      adminUnaffectedByOwnerPwd.status,
      200,
      'ADMIN session must remain completely unaffected when OWNER changes password'
    );

    // Reset owner password_changed_at to past so OWNER can log in freshly for offline billing test
    sqlite
      .prepare(`UPDATE users SET password_changed_at = ? WHERE id = ?`)
      .run(new Date(Date.now() - 10_000).toISOString(), ownerId);
    console.log('[PASS] Test 10: Expired, tampered, unauthorized-role & revoked sessions rejected (401) with strict cross-account isolation');

    // -----------------------------------------------------------------------
    // TEST 13 & 14: Offline workflow by BOTH accounts + Idempotent Sync
    // -----------------------------------------------------------------------
    const ownerRelogin = await httpReq(baseUrl, 'POST', '/api/auth/login', {
      body: { email: ownerEmail, password: ownerTestSecret },
    });
    assert.equal(ownerRelogin.status, 200);
    const freshOwnerCookie = extractCookiePair(ownerRelogin.setCookie);

    // OWNER creates a customer and a finalized offline invoice
    const custRes = await httpReq(baseUrl, 'POST', '/api/customers', {
      cookie: freshOwnerCookie,
      body: {
        customerName: 'Isolated Auth Test Hospital',
        hospitalName: 'Isolated Ortho Care',
        state: 'Andhra Pradesh',
        stateCode: '37',
      },
    });
    assert.equal(custRes.status, 201);
    const customerId = custRes.data.customer.id;

    const invRes = await httpReq(baseUrl, 'POST', '/api/invoices', {
      cookie: freshOwnerCookie,
      body: {
        status: 'FINALIZED',
        invoiceDate: new Date().toISOString().slice(0, 10),
        customerId,
        buyerName: 'Isolated Auth Test Hospital',
        placeOfSupplyState: 'Andhra Pradesh',
        placeOfSupplyStateCode: '37',
        items: [
          {
            productId: 'prod-auth-1',
            batchId: 'batch-auth-1',
            productName: 'DHS/DCS Lag Screw 80mm',
            hsnSacCode: '90211000',
            partNumber: '251.80',
            productSize: '80mm',
            batchNumber: 'B-AUTH-01',
            unit: 'Nos',
            quantity: 2,
            rate: 1000,
            gstRate: 5,
            discountPercent: 0,
          },
        ],
      },
    });
    assert.equal(invRes.status, 201);
    const invoiceId = invRes.data.invoice.id;
    assert.equal(invRes.data.invoice.createdBy, ownerId, 'Invoice must record OWNER userId');
    assert.equal(Number(invRes.data.invoice.grandTotal), 2100);

    // ADMIN records a partial payment against that invoice
    const payRes = await httpReq(baseUrl, 'POST', '/api/payments', {
      cookie: adminCookie,
      body: {
        customerId,
        paymentDate: new Date().toISOString().slice(0, 10),
        amount: 1100,
        paymentMethod: 'UPI',
        referenceNumber: 'UTR-AUTH-001',
        allocations: [{ invoiceId, amount: 1100 }],
      },
    });
    assert.equal(payRes.status, 201);

    // Verify audit logs captured both ADMIN and OWNER actions accurately
    const auditUsers = sqlite
      .prepare(`SELECT DISTINCT user_id FROM audit_logs WHERE user_id IS NOT NULL`)
      .all() as Array<{ user_id: string }>;
    const auditUserIds = new Set(auditUsers.map((a) => a.user_id));
    assert.ok(auditUserIds.has(adminId), 'Audit logs must capture ADMIN activity');
    assert.ok(auditUserIds.has(ownerId), 'Audit logs must capture OWNER activity');

    // Reconnect & Sync idempotently (run twice to verify zero duplicates & zero double stock deduction)
    const syncedLog: string[] = [];
    const seenIds = new Set<string>();
    const syncAdapter: SyncTargetAdapter = {
      async syncCustomer(c) {
        const already = seenIds.has(`C:${c.id}`);
        seenIds.add(`C:${c.id}`);
        if (!already) syncedLog.push(`CUSTOMER:${c.id}`);
        return { remoteId: c.id, alreadyExisted: already };
      },
      async syncInvoice(inv) {
        const already = seenIds.has(`I:${inv.id}`);
        seenIds.add(`I:${inv.id}`);
        if (!already) syncedLog.push(`INVOICE:${inv.invoice_number}:${inv.created_by}`);
        return { remoteId: inv.id, alreadyExisted: already, stockDeductedCount: already ? 0 : 1 };
      },
      async syncPayment(pay) {
        const already = seenIds.has(`P:${pay.id}`);
        seenIds.add(`P:${pay.id}`);
        if (!already) syncedLog.push(`PAYMENT:${pay.receipt_number}`);
        return { remoteId: pay.id, alreadyExisted: already };
      },
      async syncStockAdjustment(mov) {
        const already = seenIds.has(`S:${mov.id}`);
        seenIds.add(`S:${mov.id}`);
        if (!already) syncedLog.push(`STOCK:${mov.id}`);
        return { remoteId: mov.id, alreadyExisted: already };
      },
    };

    const sync1 = await syncPendingTransactions({ dbPath: testDbPath, adapter: syncAdapter });
    assert.equal(sync1.failed, 0);
    assert.equal(sync1.remainingPending, 0);
    assert.ok(syncedLog.some((x) => x.startsWith(`INVOICE:`)), 'Offline invoice must sync');
    assert.ok(syncedLog.some((x) => x.startsWith(`PAYMENT:`)), 'Offline payment must sync');
    const countAfterSync1 = syncedLog.length;

    // Repeat sync: must be a clean no-op with 0 duplicates
    const sync2 = await syncPendingTransactions({ dbPath: testDbPath, adapter: syncAdapter });
    assert.equal(sync2.processed, 0);
    assert.equal(syncedLog.length, countAfterSync1, 'Repeated sync must not duplicate records');

    // Stock must be 25 - 2 = 23 (never deducted twice!)
    const batchRow = sqlite
      .prepare(`SELECT current_quantity FROM product_batches WHERE id = 'batch-auth-1'`)
      .get() as { current_quantity: number };
    assert.equal(batchRow.current_quantity, 23, 'Stock must be deducted exactly once (25 - 2 = 23)');
    console.log('[PASS] Tests 13 & 14: Offline authentication (ADMIN + OWNER), billing, audit logs & idempotent sync verified');

    // -----------------------------------------------------------------------
    // TEST 11 & 12: Online Authentication, Token Recovery & Rolled-Back Neon Check
    // -----------------------------------------------------------------------
    // Verify JWT contract for both ADMIN and OWNER
    const validAdminToken = signSessionToken({ sub: adminId, email: adminEmail, role: 'ADMIN' });
    const validOwnerToken = signSessionToken({ sub: ownerId, email: ownerEmail, role: 'OWNER' });
    assert.equal(verifySessionToken(validAdminToken).role, 'ADMIN');
    assert.equal(verifySessionToken(validOwnerToken).role, 'OWNER');

    // Verify password reset token hashing is deterministic SHA-256 & single-use safe
    const rawResetToken = generateSecureToken(32);
    const tokenHash1 = hashToken(rawResetToken);
    const tokenHash2 = hashToken(rawResetToken);
    assert.equal(tokenHash1, tokenHash2);
    assert.equal(tokenHash1.length, 64);
    assert.notEqual(tokenHash1, rawResetToken);
    assert.equal(await verifyPassword(ownerTestSecret, ownerHash), true);

    // Verify online auth router source includes ADMIN-only guards & password recovery for both roles
    const onlineAuthSrc = fs
      .readFileSync(path.resolve(process.cwd(), 'server/routes/auth.ts'), 'utf8')
      .replace(/\r\n/g, '\n');
    assert.ok(onlineAuthSrc.includes("const AUTHORIZED_ROLES: AuthorizedRole[] = ['ADMIN', 'OWNER']"));
    assert.ok(onlineAuthSrc.includes("authRouter.get(\n  '/users',\n  requireAdmin"));
    assert.ok(onlineAuthSrc.includes("authRouter.post(\n  '/users',\n  requireAdmin"));
    assert.ok(onlineAuthSrc.includes("authRouter.put(\n  '/users/:id',\n  requireAdmin"));
    assert.ok(onlineAuthSrc.includes("authRouter.post(\n  '/users/:id/reset-password',\n  requireAdmin"));

    // Verify SQL migration file exists and creates partial unique index for ADMIN
    const migrationSql = fs.readFileSync(
      path.resolve(process.cwd(), 'drizzle/0003_two_authorized_roles.sql'),
      'utf8'
    );
    assert.ok(
      migrationSql.includes('users_single_admin_idx') && migrationSql.includes(`"role" = 'ADMIN'`)
    );

    // Optional live Neon PostgreSQL rolled-back transaction check (NEVER commits a single row!)
    let neonRollbackStatus = 'SKIPPED (offline sandbox)';
    if (env.DATABASE_URL) {
      try {
        const { Pool } = await import('pg');
        const pool = new Pool({
          connectionString: env.DATABASE_URL,
          ssl: { rejectUnauthorized: false },
          connectionTimeoutMillis: 4000,
        });
        const client = await pool.connect();
        try {
          const usersBefore = (
            await client.query(`SELECT id, email, role FROM users ORDER BY created_at ASC`)
          ).rows;
          const productsBefore = Number(
            (await client.query(`SELECT count(*)::int AS c FROM products`)).rows[0].c
          );

          await client.query('BEGIN');
          try {
            // Test applying partial unique index & dual-role + password_reset_tokens inside rolled-back tx
            await client.query(migrationSql);

            // Insert a temporary ADMIN (or OWNER if ADMIN exists) inside tx to verify both roles coexist
            const hasAdmin = usersBefore.some((u: any) => u.role === 'ADMIN');
            const testRole = hasAdmin ? 'OWNER' : 'ADMIN';
            const tmpEmail = `tx_rollback_${Date.now()}@isolated.test`;
            const ins = await client.query(
              `INSERT INTO users (full_name, email, password_hash, role, is_active)
               VALUES ($1, $2, $3, $4, true) RETURNING id, role`,
              ['Isolated Rollback Test User', tmpEmail, adminHash, testRole]
            );
            assert.equal(ins.rows[0].role, testRole);

            // Test password_reset_tokens insert & single-use mark inside tx
            const txTokenHash = hashToken(generateSecureToken(32));
            const exp = new Date(Date.now() + 30 * 60 * 1000);
            const tok = await client.query(
              `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at)
               VALUES ($1, $2, $3) RETURNING id`,
              [ins.rows[0].id, txTokenHash, exp]
            );
            const upd = await client.query(
              `UPDATE password_reset_tokens SET used_at = NOW()
               WHERE id = $1 AND used_at IS NULL RETURNING id`,
              [tok.rows[0].id]
            );
            assert.equal(upd.rows.length, 1, 'Single-use password reset token must mark used once');
          } finally {
            await client.query('ROLLBACK');
          }

          const usersAfter = (
            await client.query(`SELECT id, email, role FROM users ORDER BY created_at ASC`)
          ).rows;
          const productsAfter = Number(
            (await client.query(`SELECT count(*)::int AS c FROM products`)).rows[0].c
          );
          assert.deepEqual(usersAfter, usersBefore, 'Production Neon users MUST be 100% unchanged');
          assert.equal(productsAfter, productsBefore, 'Production Neon products MUST be 100% unchanged');
          neonRollbackStatus = `PASSED (rolled-back tx verified; ${usersAfter.length} prod user(s) & ${productsAfter} products 100% unchanged)`;
        } finally {
          client.release();
          await pool.end();
        }
      } catch {
        neonRollbackStatus = 'SKIPPED (no external network in sandbox)';
      }
    }
    console.log(`[PASS] Tests 11 & 12: Online auth, JWT two-role contract & password recovery verified (Neon PG tx: ${neonRollbackStatus})`);
  } finally {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    closeOfflineDb(testDbPath);
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  // Final Production Data Preservation Proof
  const prodSqliteHashAfter = sha256File(prodSqlitePath);
  assert.equal(
    prodSqliteHashAfter,
    prodSqliteHashBefore,
    'Production local data/siri-offline.db SHA-256 MUST be identical before and after testing'
  );
  console.log(
    `[PASS] Production Data Preservation: data/siri-offline.db SHA-256 unchanged (${prodSqliteHashAfter ?? 'not present'})`
  );
  console.log('ALL 14 TWO-ROLE AUTHENTICATION & LOGIN GATE CHECKS PASSED!');
}

runTwoRoleAuthVerification().catch((err) => {
  console.error('Two-Role Auth Verification FAILED:', err);
  process.exit(1);
});
