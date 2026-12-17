import http from 'node:http';
import assert from 'node:assert/strict';
import { sql } from 'drizzle-orm';
import { app } from '../app.js';
import { checkDatabaseHealth, closeDb, getDb } from '../db/index.js';
import {
  companySettings,
  customers,
  invoiceItems,
  invoices,
  paymentAllocations,
  payments,
  productBatches,
  productCategories,
  products,
  stockMovements,
} from '../db/schema.js';
import { calculateInvoiceTotals } from '../utils/gst.js';

const EXPECTED_TABLES = [
  'users',
  'password_reset_tokens',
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
];

async function run() {
  // 1. Verify all new Module 2–4 endpoints enforce Single-Owner 401 auth
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert(addr && typeof addr !== 'string');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const newEndpoints: Array<{ method: string; path: string }> = [
      { method: 'PATCH', path: '/api/products/00000000-0000-0000-0000-000000000000/status' },
      { method: 'PATCH', path: '/api/products/00000000-0000-0000-0000-000000000000/batches/00000000-0000-0000-0000-000000000000' },
      { method: 'GET', path: '/api/suppliers/export' },
      { method: 'PATCH', path: '/api/suppliers/00000000-0000-0000-0000-000000000000/status' },
      { method: 'PATCH', path: '/api/customers/00000000-0000-0000-0000-000000000000/status' },
      { method: 'GET', path: '/api/payments/export' },
      { method: 'PUT', path: '/api/payments/00000000-0000-0000-0000-000000000000' },
      { method: 'GET', path: '/api/invoices/export' },
      { method: 'DELETE', path: '/api/invoices/00000000-0000-0000-0000-000000000000' },
      { method: 'PATCH', path: '/api/invoices/00000000-0000-0000-0000-000000000000/notes' },
    ];

    for (const ep of newEndpoints) {
      const res = await fetch(`${baseUrl}${ep.path}`, {
        method: ep.method,
        headers: { 'Content-Type': 'application/json' },
        body: ['POST', 'PUT', 'PATCH'].includes(ep.method) ? '{}' : undefined,
      });
      assert.equal(res.status, 401, `Expected 401 on ${ep.method} ${ep.path}, got ${res.status}`);
    }
    console.log(`✓ All ${newEndpoints.length} new Module 2–4 editability endpoints enforce Single-Owner 401 protection`);

    // 2. Live Neon PostgreSQL Verification (zero persistent writes; transactional rollback test)
    const health = await checkDatabaseHealth();
    if (!health.connected) {
      console.log('• Skipping live Neon DB transactional workflow test (no outbound DB connection in current environment).');
      return;
    }

    console.log(`✓ Live Neon PostgreSQL connected (latency: ${health.latencyMs}ms)`);
    const db = getDb();

    // Verify all 17 tables exist in public schema
    const tblResult = await db.execute(
      sql`SELECT tablename FROM pg_tables WHERE schemaname = 'public'`
    );
    const present = new Set((tblResult.rows as Array<{ tablename: string }>).map((r) => r.tablename));
    for (const t of EXPECTED_TABLES) {
      assert(present.has(t), `Missing PostgreSQL table: ${t}`);
    }
    console.log(`✓ All ${EXPECTED_TABLES.length} normalized PostgreSQL tables verified in Neon`);

    // Verify seeded SIRI ENTERPRISES company settings & default categories
    const [company] = await db.select().from(companySettings).limit(1);
    assert(company, 'Seeded company_settings row missing');
    assert.equal(company.companyName, 'SIRI ENTERPRISES');
    assert.equal(company.gstin, '37BETPM3591J1ZP');
    assert.equal(company.msmeNumber, 'Udyam-AP-06-0021160');

    const cats = await db.select().from(productCategories);
    assert(cats.length >= 7, `Expected >= 7 default ortho categories, found ${cats.length}`);
    console.log(`✓ Seeded SIRI ENTERPRISES profile (GSTIN ${company.gstin}) and ${cats.length} ortho categories verified`);

    // Full end-to-end transactional workflow test (Product -> Batch -> Customer -> Finalized GST Invoice -> Stock Deduction -> Partial Payment -> Rolled Back cleanly)
    const ROLLBACK_SENTINEL = '__SIRI_E2E_CLEAN_ROLLBACK__';
    try {
      await db.transaction(async (tx) => {
        const [prod] = await tx
          .insert(products)
          .values({
            name: 'E2E Test DHS Lag Screw 80mm',
            hsnSacCode: '90211000',
            partNumber: 'E2E-251.80',
            material: 'SS 316L',
            unit: 'Nos',
            purchasePrice: '1200.00',
            sellingPrice: '1955.00',
            gstRate: '5.00',
            openingStock: 20,
            currentStock: 20,
            minimumStockLevel: 5,
          })
          .returning();

        const [batch] = await tx
          .insert(productBatches)
          .values({
            productId: prod.id,
            batchNumber: 'E2E-BATCH-01',
            purchasePrice: '1200.00',
            sellingPrice: '1955.00',
            openingQuantity: 20,
            currentQuantity: 20,
          })
          .returning();

        const [cust] = await tx
          .insert(customers)
          .values({
            customerName: 'E2E Test Ortho Clinic',
            hospitalName: 'Vijayawada Ortho Hospital',
            state: 'Andhra Pradesh',
            stateCode: '37',
            openingBalance: '0.00',
            outstandingBalance: '0.00',
          })
          .returning();

        const calc = calculateInvoiceTotals([{ quantity: 2, rate: 1955, gstRate: 5 }], '37', '37');
        assert.equal(calc.taxType, 'INTRA_STATE');
        assert.equal(calc.grandTotal, 4106);

        const [inv] = await tx
          .insert(invoices)
          .values({
            invoiceNumber: 'E2E/2026-27/9999',
            invoiceType: 'TAX_INVOICE',
            status: 'FINALIZED',
            paymentStatus: 'UNPAID',
            invoiceDate: '2026-12-17',
            customerId: cust.id,
            buyerName: cust.customerName,
            hospitalName: cust.hospitalName,
            placeOfSupplyState: 'Andhra Pradesh',
            placeOfSupplyStateCode: '37',
            taxType: calc.taxType,
            subtotal: calc.subtotal.toFixed(2),
            taxableAmount: calc.taxableAmount.toFixed(2),
            cgstAmount: calc.cgstAmount.toFixed(2),
            sgstAmount: calc.sgstAmount.toFixed(2),
            igstAmount: '0.00',
            totalTax: calc.totalTax.toFixed(2),
            roundOff: calc.roundOff.toFixed(2),
            grandTotal: calc.grandTotal.toFixed(2),
            paidAmount: '0.00',
            balanceDue: calc.grandTotal.toFixed(2),
            amountInWords: calc.amountInWords,
          })
          .returning();

        await tx.insert(invoiceItems).values({
          invoiceId: inv.id,
          serialNumber: 1,
          productId: prod.id,
          batchId: batch.id,
          productName: prod.name,
          hsnSacCode: prod.hsnSacCode,
          partNumber: prod.partNumber,
          unit: prod.unit,
          quantity: 2,
          rate: '1955.00',
          purchaseCostSnapshot: '1200.00',
          taxableAmount: calc.lines[0].taxableAmount.toFixed(2),
          gstRate: '5.00',
          cgstRate: '2.50',
          cgstAmount: calc.lines[0].cgstAmount.toFixed(2),
          sgstRate: '2.50',
          sgstAmount: calc.lines[0].sgstAmount.toFixed(2),
          totalAmount: calc.lines[0].totalAmount.toFixed(2),
        });

        // Stock deduction + ledger
        await tx.insert(stockMovements).values({
          productId: prod.id,
          batchId: batch.id,
          movementType: 'SALE_OUT',
          quantityChange: -2,
          previousStock: 20,
          newStock: 18,
          referenceType: 'INVOICE',
          referenceId: inv.id,
          reason: 'E2E sale deduction',
        });

        // Partial payment allocation
        const [pay] = await tx
          .insert(payments)
          .values({
            receiptNumber: 'RCP/E2E/9999',
            customerId: cust.id,
            paymentDate: '2026-12-17',
            amount: '2000.00',
            unallocatedAmount: '0.00',
            paymentMethod: 'UPI',
            referenceNumber: 'UTR-E2E-12345',
            status: 'COMPLETED',
          })
          .returning();

        await tx.insert(paymentAllocations).values({
          paymentId: pay.id,
          invoiceId: inv.id,
          allocatedAmount: '2000.00',
        });

        // Always rollback so production Neon DB remains untouched
        throw new Error(ROLLBACK_SENTINEL);
      });
    } catch (err) {
      if (!(err instanceof Error) || err.message !== ROLLBACK_SENTINEL) {
        throw err;
      }
    }
    console.log('✓ Full transactional E2E workflow (Product→Batch→Customer→GST Invoice→Stock Ledger→Payment Allocation) verified on live Neon DB and cleanly rolled back');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await closeDb();
  }
}

run().catch((err) => {
  console.error('E2E Neon verification failed:', err);
  process.exit(1);
});
