import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, execFileSync } from 'node:child_process';
import { openOfflineDb, closeOfflineDb, checkOfflineDbHealth } from '../offline/db.js';
import { hashPassword } from '../utils/crypto.js';

const PROJECT_ROOT = path.resolve(process.cwd());
const TSX_CLI = path.join(PROJECT_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close();
        reject(new Error('Could not acquire free port'));
        return;
      }
      const p = addr.port;
      srv.close(() => resolve(p));
    });
    srv.on('error', reject);
  });
}

async function waitForDesktopReady(baseUrl: string, timeoutMs = 20_000): Promise<any> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/desktop/status`, {
        headers: { Connection: 'close' },
      });
      if (res.ok) {
        return await res.json();
      }
    } catch {
      // still booting
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Desktop server did not become ready at ${baseUrl} within ${timeoutMs}ms`);
}

async function runPhase7Verification() {
  console.log('=== SIRI ENTERPRISES — Phase 7 Windows Desktop Runtime Verification ===');

  assert.ok(
    fs.existsSync(path.join(PROJECT_ROOT, 'dist', 'index.html')),
    'Built offline React frontend (dist/index.html) must exist — run npm run build first'
  );

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'siri-phase7-desktop-'));
  const testDbPath = path.join(tmpRoot, 'siri-desktop-test.db');
  const lockPath = path.join(tmpRoot, 'siri-desktop.lock');
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;

  // Seed minimal isolated SQLite DB (Owner + Company)
  const { sqlite } = openOfflineDb(testDbPath);
  const now = new Date().toISOString();
  const hash = await hashPassword('SiriDesktop#2026');
  sqlite
    .transaction(() => {
      sqlite
        .prepare(
          `INSERT INTO users (id, full_name, email, password_hash, role, is_active, created_at, updated_at)
           VALUES ('11111111-1111-4111-8111-111111111111', 'MONAPATI Venkata Narsimha Rao', 'owner@siri.local', ?, 'OWNER', 1, ?, ?)`
        )
        .run(hash, now, now);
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
    })
    .immediate();
  closeOfflineDb(testDbPath);

  let serverProc: ReturnType<typeof spawn> | null = null;

  try {
    // -----------------------------------------------------------------------
    // TEST 1: Persistent Storage Guard (Refuses TEMP directory by default)
    // -----------------------------------------------------------------------
    let refusedTemp = false;
    try {
      execFileSync(
        process.execPath,
        [TSX_CLI, 'server/desktop.ts', '--offline', `--port=${port}`, `--db-path=${testDbPath}`],
        {
          cwd: PROJECT_ROOT,
          env: {
            ...process.env,
            SIRI_OFFLINE_DATA_DIR: tmpRoot,
            SIRI_ALLOW_TEMP_DB: 'false',
            SIRI_DISABLE_BG_WORKERS: 'true',
          },
          stdio: 'pipe',
          timeout: 15_000,
        }
      );
    } catch (err: any) {
      const stderr = String(err?.stderr || '');
      if (stderr.includes('Refusing to store persistent SQLite database inside temporary directory')) {
        refusedTemp = true;
      }
    }
    assert.equal(refusedTemp, true, 'Desktop server must refuse temporary folder DB storage by default');
    console.log('[PASS] Test 1: Persistent storage guard blocks temporary folder SQLite paths');

    // -----------------------------------------------------------------------
    // TEST 2: Stale Lockfile Recovery + Full Offline Desktop Startup
    // -----------------------------------------------------------------------
    fs.writeFileSync(
      lockPath,
      JSON.stringify({
        pid: 999999,
        port,
        host: '127.0.0.1',
        startedAt: '2026-01-01T00:00:00.000Z',
        dbPath: testDbPath,
        shutdownToken: 'stale-token',
      }),
      'utf8'
    );

    const serverEnv = {
      ...process.env,
      SIRI_OFFLINE_DATA_DIR: tmpRoot,
      SIRI_ALLOW_TEMP_DB: 'true',
      SIRI_DISABLE_BG_WORKERS: 'true',
    };

    serverProc = spawn(
      process.execPath,
      [TSX_CLI, 'server/desktop.ts', '--offline', `--port=${port}`, `--db-path=${testDbPath}`],
      {
        cwd: PROJECT_ROOT,
        env: serverEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );

    const status = await waitForDesktopReady(baseUrl);
    assert.equal(status.running, true);
    assert.equal(status.frontendBuilt, true);
    assert.equal(status.activeMode, 'OFFLINE');
    assert.equal(status.database.integrityOk, true);
    assert.equal(status.database.journalMode, 'wal');
    assert.ok(fs.existsSync(lockPath), 'Active desktop lockfile must be present');
    const activeLock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    assert.equal(activeLock.pid, status.pid);
    console.log(
      `[PASS] Test 2: Stale lock recovered & Desktop server running offline (PID ${status.pid}, WAL ok)`
    );

    // -----------------------------------------------------------------------
    // TEST 3: Offline Static React Frontend Serving + SPA Fallback + Same-Origin API
    // -----------------------------------------------------------------------
    const homeRes = await fetch(`${baseUrl}/`, { headers: { Connection: 'close' } });
    assert.equal(homeRes.status, 200);
    const homeHtml = await homeRes.text();
    assert.ok(homeHtml.includes('SIRI ENTERPRISES'), 'Root HTML must serve built SIRI ENTERPRISES app');
    assert.ok(homeHtml.includes('/assets/'), 'Root HTML must reference built Vite assets');

    const spaRes = await fetch(`${baseUrl}/billing/new`, { headers: { Connection: 'close' } });
    assert.equal(spaRes.status, 200);
    assert.ok((await spaRes.text()).includes('SIRI ENTERPRISES'), 'SPA routes must serve index.html offline');

    const authStatusRes = await fetch(`${baseUrl}/api/auth/status`, { headers: { Connection: 'close' } });
    assert.equal(authStatusRes.status, 200);
    const authStatus = (await authStatusRes.json()) as Record<string, any>;
    assert.equal(authStatus.offlineMode, true);
    assert.equal(authStatus.ownerConfigured, true);
    console.log('[PASS] Test 3: Built React frontend, SPA routing & same-origin offline API verified (zero Vite/internet)');

    // -----------------------------------------------------------------------
    // TEST 4: Single-Instance Lock Prevents Duplicate Server Launch
    // -----------------------------------------------------------------------
    const dupOut = execFileSync(
      process.execPath,
      [TSX_CLI, 'server/desktop.ts', '--offline', `--port=${port}`, `--db-path=${testDbPath}`],
      {
        cwd: PROJECT_ROOT,
        env: serverEnv,
        encoding: 'utf8',
        timeout: 15_000,
      }
    );
    const dupLine = dupOut
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.startsWith('{') && l.includes('ALREADY_RUNNING'));
    assert.ok(dupLine, `Second launch must report ALREADY_RUNNING, got: ${dupOut}`);
    const dupJson = JSON.parse(dupLine!);
    assert.equal(dupJson.event, 'ALREADY_RUNNING');
    assert.equal(dupJson.pid, status.pid);
    console.log('[PASS] Test 4: Single-instance lock blocked duplicate server and pointed to active PID');

    // -----------------------------------------------------------------------
    // TEST 5: Clear Status Script + Authenticated Graceful Shutdown + WAL Flush
    // -----------------------------------------------------------------------
    if (process.platform === 'win32') {
      const statusOut = execFileSync(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(PROJECT_ROOT, 'desktop', 'status-siri.ps1'), '-Port', String(port)],
        { cwd: PROJECT_ROOT, env: serverEnv, encoding: 'utf8', timeout: 15_000 }
      );
      assert.ok(statusOut.includes('RUNNING'), 'status-siri.ps1 must display RUNNING');
      assert.ok(statusOut.includes('OFFLINE'), 'status-siri.ps1 must display active mode');
    }

    // Wrong shutdown token must be rejected (401)
    const badShutdown = await fetch(`${baseUrl}/api/desktop/shutdown`, {
      method: 'POST',
      headers: { Connection: 'close', 'X-Siri-Shutdown-Token': 'wrong-token' },
    });
    assert.equal(badShutdown.status, 401, 'Shutdown with invalid token must be rejected (401)');

    // Execute real desktop/stop-siri.ps1 for authenticated graceful shutdown
    const exitPromise = new Promise<number | null>((resolve) => {
      serverProc!.once('exit', (code) => resolve(code));
    });

    if (process.platform === 'win32') {
      execFileSync(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(PROJECT_ROOT, 'desktop', 'stop-siri.ps1'), '-Port', String(port)],
        { cwd: PROJECT_ROOT, env: serverEnv, encoding: 'utf8', timeout: 15_000 }
      );
    } else {
      await fetch(`${baseUrl}/api/desktop/shutdown`, {
        method: 'POST',
        headers: { Connection: 'close', 'X-Siri-Shutdown-Token': activeLock.shutdownToken },
      });
    }

    const exitCode = await exitPromise;
    serverProc = null;
    assert.equal(exitCode, 0, `Graceful shutdown must exit with code 0, got ${exitCode}`);
    assert.equal(fs.existsSync(lockPath), false, 'Lockfile must be removed on graceful shutdown');

    const postShutdownHealth = checkOfflineDbHealth(testDbPath);
    assert.equal(postShutdownHealth.integrityOk, true, 'SQLite integrity must remain ok after graceful shutdown');
    closeOfflineDb(testDbPath);
    console.log('[PASS] Test 5: Status panel, token-guarded graceful shutdown, WAL flush & lock release verified');

    // -----------------------------------------------------------------------
    // TEST 6: Windows Desktop Shortcut & Optional Auto-Start Install/Disable
    // -----------------------------------------------------------------------
    if (process.platform === 'win32') {
      const mockDesktop = path.join(tmpRoot, 'Desktop');
      const mockStartup = path.join(tmpRoot, 'Startup');

      execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          path.join(PROJECT_ROOT, 'desktop', 'install-shortcuts.ps1'),
          '-TargetDir',
          mockDesktop,
          '-StartupDir',
          mockStartup,
          '-EnableAutoStart',
          '-IncludeUtilityShortcuts',
        ],
        { cwd: PROJECT_ROOT, encoding: 'utf8', timeout: 15_000 }
      );

      assert.ok(fs.existsSync(path.join(mockDesktop, 'SIRI ENTERPRISES Billing.lnk')));
      assert.ok(fs.existsSync(path.join(mockDesktop, 'Stop SIRI Billing.lnk')));
      assert.ok(fs.existsSync(path.join(mockDesktop, 'SIRI Billing Status.lnk')));
      assert.ok(fs.existsSync(path.join(mockStartup, 'SIRI ENTERPRISES Billing.lnk')));

      execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          path.join(PROJECT_ROOT, 'desktop', 'install-shortcuts.ps1'),
          '-TargetDir',
          mockDesktop,
          '-StartupDir',
          mockStartup,
          '-DisableAutoStart',
        ],
        { cwd: PROJECT_ROOT, encoding: 'utf8', timeout: 15_000 }
      );
      assert.equal(fs.existsSync(path.join(mockStartup, 'SIRI ENTERPRISES Billing.lnk')), false);
      assert.ok(fs.existsSync(path.join(mockDesktop, 'SIRI ENTERPRISES Billing.lnk')));
      console.log('[PASS] Test 6: Windows Desktop shortcuts & optional Startup Auto-Start enable/disable verified');
    }

    console.log('\n✅ ALL PHASE 7 WINDOWS DESKTOP INSTALLATION CHECKS PASSED!');
  } finally {
    if (serverProc && !serverProc.killed) {
      serverProc.kill();
    }
    closeOfflineDb(testDbPath);
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

runPhase7Verification().catch((err) => {
  console.error('\n❌ Phase 7 Desktop Verification failed:', err);
  process.exit(1);
});
