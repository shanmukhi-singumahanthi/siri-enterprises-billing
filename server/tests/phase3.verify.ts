import http from 'node:http';
import assert from 'node:assert/strict';
import { app } from '../app.js';
import { closeDb } from '../db/index.js';
import {
  calculateInvoiceTotals,
  amountToIndianWords,
  formatInvoiceNumber,
  getIndianFinancialYear,
} from '../utils/gst.js';

async function run() {
  // 1. Intra-state Andhra Pradesh (37 -> 37) with mixed GST rates (5%, 12%, 18%) & discount
  const intra = calculateInvoiceTotals(
    [
      { quantity: 2, rate: 1955, discountPercent: 10, gstRate: 5 }, // DHS Lag Screw: gross 3910, disc 391, taxable 3519, CGST 87.98, SGST 87.98
      { quantity: 5, rate: 493, discountAmount: 65, gstRate: 12 }, // Cortex Screw: gross 2465, disc 65, taxable 2400, CGST 144, SGST 144
      { quantity: 1, rate: 1275, gstRate: 18 }, // Drill Bit: gross 1275, taxable 1275, CGST 114.75, SGST 114.75
    ],
    '37',
    '37'
  );

  assert.equal(intra.taxType, 'INTRA_STATE');
  assert.equal(intra.subtotal, 7650);
  assert.equal(intra.totalDiscount, 456);
  assert.equal(intra.taxableAmount, 7194);
  assert.equal(intra.cgstAmount, 346.73);
  assert.equal(intra.sgstAmount, 346.73);
  assert.equal(intra.igstAmount, 0);
  assert.equal(intra.totalTax, 693.46);
  assert.equal(intra.rawTotal, 7887.46);
  assert.equal(intra.grandTotal, 7887);
  assert.equal(intra.roundOff, -0.46);
  assert.equal(
    intra.amountInWords,
    'Rupees Seven Thousand Eight Hundred Eighty Seven Only'
  );
  console.log('✓ Intra-state (AP 37→37) mixed-GST (5%/12%/18%) invoice calculation verified');

  // 2. Inter-state (AP 37 -> Telangana 36) should compute IGST only
  const inter = calculateInvoiceTotals(
    [
      { quantity: 10, rate: 1680, gstRate: 5 }, // 16800 taxable, 840 IGST
      { quantity: 2, rate: 9900, discountPercent: 5, gstRate: 12 }, // 19800 - 990 = 18810 taxable, 2257.20 IGST
    ],
    '37',
    '36'
  );

  assert.equal(inter.taxType, 'INTER_STATE');
  assert.equal(inter.cgstAmount, 0);
  assert.equal(inter.sgstAmount, 0);
  assert.equal(inter.igstAmount, 3097.2);
  assert.equal(inter.taxableAmount, 35610);
  assert.equal(inter.rawTotal, 38707.2);
  assert.equal(inter.grandTotal, 38707);
  assert.equal(inter.roundOff, -0.2);
  console.log('✓ Inter-state (AP 37→TS 36) IGST calculation verified');

  // 3. Indian numbering words (Crore, Lakh, Thousand, Paise)
  assert.equal(
    amountToIndianWords(12456789.5),
    'Rupees One Crore Twenty Four Lakh Fifty Six Thousand Seven Hundred Eighty Nine and Fifty Paise Only'
  );
  assert.equal(amountToIndianWords(0), 'Rupees Zero Only');
  console.log('✓ Indian currency-to-words converter (Crore/Lakh/Paise) verified');

  // 4. Financial year & invoice number formatting
  assert.equal(getIndianFinancialYear('2026-04-01'), '2026-27');
  assert.equal(getIndianFinancialYear('2026-03-31'), '2025-26');
  assert.equal(
    formatInvoiceNumber('{PREFIX}/{FY}/{SEQ}', 'SE', 42, '2026-12-16'),
    'SE/2026-27/0042'
  );
  console.log('✓ Indian financial year and sequential invoice number formatting verified');

  // 5. Verify all Phase 3 endpoints enforce Single-Owner authentication (401 without cookie)
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert(addr && typeof addr !== 'string');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const protectedEndpoints: Array<{ method: string; path: string }> = [
      { method: 'GET', path: '/api/invoices' },
      { method: 'POST', path: '/api/invoices' },
      { method: 'GET', path: '/api/inventory/overview' },
      { method: 'GET', path: '/api/inventory/batches' },
      { method: 'GET', path: '/api/inventory/movements' },
      { method: 'POST', path: '/api/inventory/adjust' },
      { method: 'GET', path: '/api/purchases' },
      { method: 'POST', path: '/api/purchases' },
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
      `✓ All ${protectedEndpoints.length} Phase 3 billing/inventory/purchase endpoints enforce Single-Owner 401 protection`
    );
    console.log('\nAll Phase 3 verification checks passed.');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await closeDb();
  }
}

run().catch((err) => {
  console.error('Phase 3 verification failed:', err);
  process.exit(1);
});
