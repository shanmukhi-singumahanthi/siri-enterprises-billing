import http from 'node:http';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { app } from '../app.js';
import { closeDb } from '../db/index.js';
import { buildCsv } from '../routes/reports.js';

async function run() {
  // 1. Unit-test CSV report exporter escaping (commas, quotes, newlines)
  const csv = buildCsv(
    ['Product', 'Amount (INR)', 'Notes'],
    [
      ['DHS/DCS Lag Screw, 80mm', '1955.00', 'Quoted "SS 316L"'],
      ['Cortex Screw 3.5mm', '493.00', 'Line 1\nLine 2'],
    ]
  );
  assert(csv.includes('"DHS/DCS Lag Screw, 80mm"'));
  assert(csv.includes('"Quoted ""SS 316L"""'));
  assert(csv.includes('"Line 1\nLine 2"'));
  console.log('✓ CSV report exporter quoting & escaping verified');

  // 2. Verify NO pharmaceutical Drug Licence numbers (20B/21B) exist in app source
  const forbiddenPatterns = ['WLF20B2026AP002755', 'WLF21B2026AP002728'];
  const scanDir = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        scanDir(full);
      } else if (/\.(ts|tsx|sql|html|svg)$/.test(entry.name) && !entry.name.includes('phase4_5.verify')) {
        const text = fs.readFileSync(full, 'utf8');
        for (const pat of forbiddenPatterns) {
          assert(!text.includes(pat), `Forbidden pharmacy DL number ${pat} found in ${full}`);
        }
      }
    }
  };
  scanDir(path.resolve(process.cwd(), 'client'));
  scanDir(path.resolve(process.cwd(), 'server'));
  console.log('✓ Verified zero Drug Licence (20B/21B) references in client or server source');

  // 3. Verify all Phase 4 & Phase 5 endpoints enforce Single-Owner 401 protection
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert(addr && typeof addr !== 'string');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const protectedEndpoints: Array<{ method: string; path: string }> = [
      { method: 'GET', path: '/api/payments' },
      { method: 'GET', path: '/api/payments/outstanding' },
      { method: 'POST', path: '/api/payments' },
      { method: 'GET', path: '/api/reports/sales' },
      { method: 'GET', path: '/api/reports/gst-summary' },
      { method: 'GET', path: '/api/reports/product-sales' },
      { method: 'GET', path: '/api/reports/customer-sales' },
      { method: 'GET', path: '/api/reports/purchases' },
      { method: 'GET', path: '/api/reports/payments' },
      { method: 'GET', path: '/api/reports/profit' },
      { method: 'GET', path: '/api/reports/expenses' },
      { method: 'POST', path: '/api/reports/expenses' },
      { method: 'GET', path: '/api/reports/inventory-valuation' },
      { method: 'GET', path: '/api/dashboard' },
    ];

    for (const ep of protectedEndpoints) {
      const res = await fetch(`${baseUrl}${ep.path}`, {
        method: ep.method,
        headers: { 'Content-Type': 'application/json' },
        body: ep.method === 'POST' ? '{}' : undefined,
      });
      assert.equal(
        res.status,
        401,
        `Expected 401 on ${ep.method} ${ep.path}, got ${res.status}`
      );
    }
    console.log(
      `✓ All ${protectedEndpoints.length} Phase 4 & Phase 5 endpoints enforce Single-Owner 401 protection`
    );
    console.log('\nAll Phase 4 & Phase 5 verification checks passed.');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await closeDb();
  }
}

run().catch((err) => {
  console.error('Phase 4 & 5 verification failed:', err);
  process.exit(1);
});
