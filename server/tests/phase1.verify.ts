import http from 'node:http';
import assert from 'node:assert/strict';
import { app } from '../app.js';
import { checkDatabaseHealth, closeDb } from '../db/index.js';

async function run() {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert(addr && typeof addr !== 'string', 'Failed to bind ephemeral port');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // 1. Health endpoint responds properly
    const healthRes = await fetch(`${baseUrl}/api/health`);
    const healthJson = (await healthRes.json()) as {
      status: string;
      service: string;
      database: { connected: boolean };
    };
    assert.equal(healthJson.service, 'SIRI ENTERPRISES Billing & Inventory API');
    console.log(`✓ GET /api/health -> ${healthRes.status} (db connected: ${healthJson.database.connected})`);

    // 2. Protected route rejects unauthenticated access with 401
    const meRes = await fetch(`${baseUrl}/api/auth/me`);
    assert.equal(meRes.status, 401);
    console.log('✓ GET /api/auth/me without session -> 401 UNAUTHORIZED');

    // 3. Unknown API route returns clean JSON 404
    const notFoundRes = await fetch(`${baseUrl}/api/non-existent-route`);
    assert.equal(notFoundRes.status, 404);
    console.log('✓ GET /api/non-existent-route -> 404 NOT_FOUND');

    // 4. Validation rejects invalid login payload with 400
    const badLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'not-an-email', password: '' }),
    });
    assert.equal(badLoginRes.status, 400);
    console.log('✓ POST /api/auth/login invalid body -> 400 VALIDATION_ERROR');

    // 5. Validation rejects weak password on setup
    const weakSetupRes = await fetch(`${baseUrl}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Owner',
        email: 'owner@example.com',
        password: 'weak',
      }),
    });
    assert.equal(weakSetupRes.status, 400);
    console.log('✓ POST /api/auth/setup weak password -> 400 VALIDATION_ERROR');

    // 6. If DATABASE_URL is connected, test /api/auth/status against live PostgreSQL
    const dbHealth = await checkDatabaseHealth();
    if (dbHealth.connected) {
      const statusRes = await fetch(`${baseUrl}/api/auth/status`);
      assert.equal(statusRes.status, 200);
      const statusJson = (await statusRes.json()) as {
        ownerConfigured: boolean;
        authenticated: boolean;
        companyName: string;
      };
      assert.equal(typeof statusJson.ownerConfigured, 'boolean');
      assert.equal(statusJson.authenticated, false);
      console.log(
        `✓ GET /api/auth/status (live PostgreSQL) -> 200 (company: ${statusJson.companyName}, ownerConfigured: ${statusJson.ownerConfigured})`
      );
    } else {
      console.log(
        '• Skipping live PostgreSQL auth flow assertions because DATABASE_URL is not configured yet.'
      );
    }

    console.log('\nAll Phase 1 verification checks passed.');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await closeDb();
  }
}

run().catch((err) => {
  console.error('Phase 1 verification failed:', err);
  process.exit(1);
});
