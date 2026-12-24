import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { createApp } from '../app.js';
import { offlineRuntime } from '../offline/runtime.js';
import { openOfflineDb, closeOfflineDb, rebuildProductsFtsIndex } from '../offline/db.js';
import { hashPassword } from '../utils/crypto.js';
import { toCsvString } from '../utils/csv.js';
import { buildCsv } from '../routes/reports.js';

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
    data = {};
  }
  return {
    status: res.status,
    data,
    headers: res.headers,
    setCookie: res.headers.get('set-cookie'),
  };
}

async function runPhase6SecurityAudit() {
  console.log('=== SIRI ENTERPRISES — Phase 6 Security, Backup & Production Readiness Audit ===');

  // -------------------------------------------------------------------------
  // 1. Static Source Hygiene, Vercel Isolation & CSV Formula Injection Checks
  // -------------------------------------------------------------------------
  const apiEntry = fs.readFileSync(path.resolve(process.cwd(), 'api/index.ts'), 'utf8');
  assert.ok(!apiEntry.includes('better-sqlite3'), 'Vercel api/index.ts must NEVER import better-sqlite3');
  assert.ok(!apiEntry.includes('offline'), 'Vercel api/index.ts must NEVER bootstrap offline runtime');

  const csvSafe = toCsvString(
    ['Name', 'Phone', 'Balance', 'Formula1', 'Formula2', 'Formula3'],
    [['Test', '+91 96187 04997', '-150.00', '=CMD|\' /C calc\'!A0', '@SUM(A1:A2)', '+cmd|run']]
  );
  assert.ok(csvSafe.includes('+91 96187 04997'), 'Valid Indian phone numbers must be preserved');
  assert.ok(csvSafe.includes('-150.00'), 'Valid negative numeric values must be preserved');
  assert.ok(csvSafe.includes("'=CMD|"), 'Excel = formula injection must be neutralized');
  assert.ok(csvSafe.includes("'@SUM(A1:A2)"), 'Excel @ formula injection must be neutralized');
  assert.ok(csvSafe.includes("'+cmd|run"), 'Non-numeric + formula injection must be neutralized');

  const reportCsvSafe = buildCsv(['Col'], [['=HYPERLINK("http://evil.test","click")']]);
  assert.ok(reportCsvSafe.includes("'=HYPERLINK"), 'Online report buildCsv must neutralize formulas');
  console.log('[PASS] Check 1: Vercel serverless isolation & OWASP CSV formula-injection protection verified');

  // -------------------------------------------------------------------------
  // 2. Isolated Local SQLite Runtime Security Tests
  // -------------------------------------------------------------------------
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'siri-phase6-sec-'));
  const testDbPath = path.join(tmpRoot, 'siri-sec-test.db');
  process.env.SIRI_OFFLINE_DATA_DIR = tmpRoot;

  const { sqlite } = openOfflineDb(testDbPath);
  const now = new Date().toISOString();
  const testPassword = 'SiriPhase6Sec#2026';
  const bcryptHash = await hashPassword(testPassword);
  assert.ok(bcryptHash.startsWith('$2b$12$') || bcryptHash.startsWith('$2a$12$'), 'Must use 12-round bcrypt');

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
          `INSERT INTO products (
             id, name, hsn_sac_code, part_number, unit, purchase_price, selling_price,
             gst_rate, opening_stock, current_stock, minimum_stock_level, is_active,
             sync_status, created_at, updated_at
           ) VALUES (
             '33333333-3333-4333-8333-333333333331', 'DHS/DCS Lag Screw 80mm', '90211000',
             '251.80', 'Nos', '1200.00', '1955.00', '5.00', 10, 10, 5, 1, 'SYNCED', ?, ?
           )`
        )
        .run(now, now);
    })
    .immediate();
  rebuildProductsFtsIndex(sqlite);

  offlineRuntime.enableLocalDualMode({ modePreference: 'offline', dbPath: testDbPath });
  const app = createApp();
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Check 2: Security headers & Cache-Control on /api
    const statusRes = await httpReq(baseUrl, 'GET', '/api/runtime/status');
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(statusRes.headers.get('x-frame-options'), 'SAMEORIGIN');
    assert.equal(statusRes.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.equal(statusRes.headers.get('x-powered-by'), null, 'X-Powered-By header must be stripped');
    assert.ok(
      (statusRes.headers.get('cache-control') || '').includes('no-store'),
      'Financial API responses must enforce Cache-Control: no-store'
    );
    console.log('[PASS] Check 2: Helmet security headers, anti-clickjacking & no-store Cache-Control verified');

    // Check 3: CSRF Origin/Referer protection on mutating API routes
    const evilOrigin = await httpReq(baseUrl, 'POST', '/api/auth/login', {
      body: { email: 'owner@siri.local', password: testPassword },
      headers: { Origin: 'https://evil-attacker.example' },
    });
    assert.equal(evilOrigin.status, 403);
    assert.equal(evilOrigin.data.code, 'CSRF_ORIGIN_REJECTED');

    const evilReferer = await httpReq(baseUrl, 'DELETE', '/api/products/33333333-3333-4333-8333-333333333331', {
      headers: { Referer: 'https://phishing.example/invoice' },
    });
    assert.equal(evilReferer.status, 403);
    assert.equal(evilReferer.data.code, 'CSRF_ORIGIN_REJECTED');
    console.log('[PASS] Check 3: CSRF Origin/Referer guard blocks untrusted cross-origin mutations (403)');

    // Check 4: Zero exposed administrative/runtime endpoints & no public registration
    const adminEndpoints: Array<[string, string]> = [
      ['POST', '/api/runtime/mode'],
      ['PUT', '/api/runtime/autosync'],
      ['GET', '/api/runtime/queue'],
      ['POST', '/api/runtime/sync'],
      ['POST', '/api/runtime/pull'],
      ['GET', '/api/runtime/conflicts'],
      ['GET', '/api/runtime/numbering'],
      ['PUT', '/api/runtime/numbering'],
      ['POST', '/api/runtime/numbering/confirm-fy'],
      ['GET', '/api/runtime/backups'],
      ['PUT', '/api/runtime/backups/config'],
      ['POST', '/api/runtime/backups/run'],
      ['POST', '/api/runtime/backups/verify'],
      ['POST', '/api/runtime/backups/restore'],
    ];
    for (const [m, p] of adminEndpoints) {
      const r = await httpReq(baseUrl, m, p, { body: m === 'GET' ? undefined : {} });
      assert.equal(r.status, 401, `Admin endpoint ${m} ${p} must require Owner auth (401), got ${r.status}`);
    }
    const noReg = await httpReq(baseUrl, 'POST', '/api/auth/register', { body: {} });
    assert.ok(
      noReg.status === 404 || noReg.status === 503,
      `Public user registration endpoint must not exist, got ${noReg.status}`
    );
    console.log(
      `[PASS] Check 4: All ${adminEndpoints.length} runtime/admin endpoints enforce 401 & single-owner model intact`
    );

    // Check 5: Authenticated Owner login (same-origin allowed) + HttpOnly/SameSite cookie flags
    const loginRes = await httpReq(baseUrl, 'POST', '/api/auth/login', {
      body: { email: 'owner@siri.local', password: testPassword },
      headers: { Origin: baseUrl },
    });
    assert.equal(loginRes.status, 200);
    assert.ok(loginRes.setCookie, 'Login must set session cookie');
    assert.ok(/HttpOnly/i.test(loginRes.setCookie!), 'Session cookie must be HttpOnly');
    assert.ok(/SameSite=Lax/i.test(loginRes.setCookie!), 'Session cookie must set SameSite=Lax');
    const cookie = loginRes.setCookie!.split(';')[0];
    console.log('[PASS] Check 5: Owner login issues HttpOnly + SameSite=Lax cookie & permits same-origin');

    // Check 6: Backup Path Traversal Protection
    const traversalPaths = [
      path.resolve(tmpRoot, '../evil.db'),
      '../../.env',
      path.join(tmpRoot, 'backups', 'not-a-db.txt'),
    ];
    for (const badPath of traversalPaths) {
      const v = await httpReq(baseUrl, 'POST', '/api/runtime/backups/verify', {
        body: { backupPath: badPath },
        cookie,
      });
      assert.equal(v.status, 400, `verify must reject traversal path ${badPath}, got ${v.status}`);
      assert.equal(v.data.code, 'INVALID_BACKUP_PATH');

      const r = await httpReq(baseUrl, 'POST', '/api/runtime/backups/restore', {
        body: { backupPath: badPath },
        cookie,
      });
      assert.equal(r.status, 400, `restore must reject traversal path ${badPath}, got ${r.status}`);
      assert.equal(r.data.code, 'INVALID_BACKUP_PATH');
    }
    console.log('[PASS] Check 6: Backup verify/restore endpoints strictly block path traversal & non-.db files');

    // Check 7: Logo XSS Validation & SQL Injection Resistance
    const badLogo1 = await httpReq(baseUrl, 'PUT', '/api/settings', {
      body: { logoUrl: 'javascript:alert(document.cookie)' },
      cookie,
    });
    assert.equal(badLogo1.status, 400);
    assert.equal(badLogo1.data.code, 'INVALID_LOGO_URL');

    const badLogo2 = await httpReq(baseUrl, 'PUT', '/api/settings', {
      body: { logoUrl: 'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+' },
      cookie,
    });
    assert.equal(badLogo2.status, 400);

    const goodLogo = await httpReq(baseUrl, 'PUT', '/api/settings', {
      body: { logoUrl: 'data:image/png;base64,iVBORw0KGgo=' },
      cookie,
    });
    assert.equal(goodLogo.status, 200);

    const sqliPayloads = [
      `' OR '1'='1`,
      `"); DROP TABLE products; --`,
      `251.80' UNION SELECT password_hash FROM users --`,
    ];
    for (const payload of sqliPayloads) {
      const sqliRes = await httpReq(
        baseUrl,
        'GET',
        `/api/products?search=${encodeURIComponent(payload)}`,
        { cookie }
      );
      assert.equal(sqliRes.status, 200, `Parameterized search must survive payload: ${payload}`);
    }
    const stillThere = (
      sqlite.prepare(`SELECT count(*) AS c FROM products`).get() as { c: number }
    ).c;
    assert.equal(stillThere, 1, 'Products table must remain intact after SQL injection attempts');
    console.log('[PASS] Check 7: Logo XSS URI blocking & SQL injection resistance (FTS5 + LIKE) verified');

    // Check 8: Live Backup -> Mutate -> Verified Restore (with Automatic Pre-Restore Snapshot)
    const bkpRun = await httpReq(baseUrl, 'POST', '/api/runtime/backups/run', { body: {}, cookie });
    assert.equal(bkpRun.status, 201);
    const createdBackupPath: string = bkpRun.data.backup.backupPath;

    const bkpVerify = await httpReq(baseUrl, 'POST', '/api/runtime/backups/verify', {
      body: { backupPath: createdBackupPath },
      cookie,
    });
    assert.equal(bkpVerify.status, 200);
    assert.equal(bkpVerify.data.verification.valid, true);
    assert.equal(bkpVerify.data.verification.checksumMatched, true);

    // Add a customer after the backup, then restore from the backup
    const custCreate = await httpReq(baseUrl, 'POST', '/api/customers', {
      body: { customerName: 'Post-Backup Hospital', state: 'Andhra Pradesh', stateCode: '37' },
      cookie,
    });
    assert.equal(custCreate.status, 201);

    const restoreRes = await httpReq(baseUrl, 'POST', '/api/runtime/backups/restore', {
      body: { backupPath: createdBackupPath },
      cookie,
    });
    assert.equal(restoreRes.status, 200, `Restore failed: ${JSON.stringify(restoreRes.data)}`);
    assert.ok(restoreRes.data.restored.preRestoreBackupPath, 'Pre-restore safety backup must be created');
    assert.equal(restoreRes.data.restored.health.integrityOk, true);
    assert.equal(restoreRes.data.restored.health.counts.customers, 0, 'Restored DB must match backup state');
    console.log('[PASS] Check 8: Hot backup, SHA-256 verify, automatic pre-restore snapshot & full restore verified');

    // Check 9: Offline Login Brute-Force Rate Limiting (12 allowed -> 13th returns 429)
    // Note: loginRes above already used 1 of the 12 slots for 127.0.0.1
    let gotRateLimited = false;
    for (let i = 0; i < 14; i++) {
      const failRes = await httpReq(baseUrl, 'POST', '/api/auth/login', {
        body: { email: 'owner@siri.local', password: 'WrongPassword!123' },
      });
      if (failRes.status === 429) {
        assert.equal(failRes.data.code, 'RATE_LIMITED');
        assert.ok(failRes.headers.get('retry-after'), '429 response must include Retry-After header');
        gotRateLimited = true;
        break;
      }
      assert.equal(failRes.status, 401);
    }
    assert.equal(gotRateLimited, true, 'Brute-force login attempts must trigger 429 RATE_LIMITED');
    console.log('[PASS] Check 9: Offline login brute-force rate limiter (429 + Retry-After) verified');

    // Check 10: Real Local Data Directory Windows NTFS ACL Check (no Everyone world access)
    const realDataDir = path.resolve(process.cwd(), 'data');
    if (process.platform === 'win32' && fs.existsSync(realDataDir)) {
      const aclOut = execFileSync('icacls', [realDataDir], { encoding: 'utf8' });
      assert.ok(!aclOut.includes('Everyone:'), 'Local data/ directory must NOT grant permissions to Everyone');
      assert.ok(
        !aclOut.includes('BUILTIN\\Users:'),
        'Local data/ directory must NOT grant permissions to all local users'
      );
      console.log('[PASS] Check 10: Local Windows data/ NTFS ACL confirmed restricted (no Everyone/Users access)');
    }

    console.log('\n✅ ALL PHASE 6 SECURITY, BACKUP & PRODUCTION READINESS CHECKS PASSED!');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    closeOfflineDb(testDbPath);
    offlineRuntime.disableLocalDualMode();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

runPhase6SecurityAudit().catch((err) => {
  console.error('\n❌ Phase 6 Security Audit failed:', err);
  process.exit(1);
});
