import http from 'node:http';
import assert from 'node:assert/strict';
import { app } from '../app.js';
import { closeDb } from '../db/index.js';
import { parseOrthoProductCsv } from '../utils/csv.js';

async function run() {
  // 1. Unit-test Hardik / SIRI dual-column SS 316L & Titanium MRP Price List parser
  const sampleHardikCsv = [
    'Price List,,,MRP Price List,',
    'SS 316L  Code No,Titanium Code No,Discription,SS 316L  Price,Titanium Price',
    'DHS/DCS Plate with DC Holes,,,0,0',
    '251.8,T251.80,DHS/DCS Lag Screws 80mm,1955,9900',
    '451.24,T451.24,Cortex Screw 3.5mm (Self Tapping) 24mm,493,1680',
    ',T001.06,1.5mm Cortex Screws 6mm,0,825',
    'Drill Bits Quick Coupling,,,,',
    '601.008,,Drill Bits 2.5mm x 110mm for Quick Coupling T Handle,1275,',
  ].join('\n');

  const parsed = parseOrthoProductCsv(sampleHardikCsv);
  assert.equal(parsed.format, 'HARDIK_MRP_LIST');
  // 251.8 + T251.80 (2), 451.24 + T451.24 (2), T001.06 (1), 601.008 (1) = 6 products
  assert.equal(parsed.products.length, 6);
  const lagSs = parsed.products.find((p) => p.partNumber === '251.8');
  const lagTi = parsed.products.find((p) => p.partNumber === 'T251.80');
  const drillBit = parsed.products.find((p) => p.partNumber === '601.008');

  assert(lagSs && lagTi && drillBit);
  assert.equal(lagSs.material, 'SS 316L');
  assert.equal(lagSs.sellingPrice, '1955.00');
  assert.equal(lagSs.length, '80mm');
  assert.equal(lagTi.material, 'Titanium');
  assert.equal(lagTi.sellingPrice, '9900.00');
  assert.equal(drillBit.diameter, '2.5mm');
  assert.equal(drillBit.length, '110mm');
  assert.equal(drillBit.hsnSacCode, '90189099');
  console.log('✓ Hardik / SIRI SS 316L & Titanium MRP CSV parser verified (6 variants extracted)');

  // 2. Unit-test standard SIRI product CSV parser
  const standardCsv = [
    'Product Name,Part Number,Category,HSN/SAC,Material,Selling Price,GST Rate,Opening Stock,Batch Number',
    'Steinmann Pin 4.0mm x 200mm,476D.20,Pins & Wires,90211000,SS 316L,680,5,25,B-2026-01',
  ].join('\n');
  const stdParsed = parseOrthoProductCsv(standardCsv);
  assert.equal(stdParsed.format, 'STANDARD_CSV');
  assert.equal(stdParsed.products.length, 1);
  assert.equal(stdParsed.products[0].openingStock, 25);
  assert.equal(stdParsed.products[0].batchNumber, 'B-2026-01');
  console.log('✓ Standard SIRI product CSV parser verified');

  // 3. Verify all Phase 2 business routes require Owner authentication (401 without cookie)
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert(addr && typeof addr !== 'string');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    for (const path of [
      '/api/settings',
      '/api/settings/backup',
      '/api/products',
      '/api/products/export',
      '/api/customers',
      '/api/customers/export',
      '/api/suppliers',
    ]) {
      const res = await fetch(`${baseUrl}${path}`);
      assert.equal(res.status, 401, `Expected 401 on ${path}, got ${res.status}`);
    }
    console.log('✓ All 7 Phase 2 business API endpoints enforce Single-Owner 401 protection');
    console.log('\nAll Phase 2 verification checks passed.');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await closeDb();
  }
}

run().catch((err) => {
  console.error('Phase 2 verification failed:', err);
  process.exit(1);
});
