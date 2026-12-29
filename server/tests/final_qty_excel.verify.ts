import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import ExcelJS from 'exceljs';
import { createApp } from '../app.js';
import { offlineRuntime } from '../offline/runtime.js';
import { openOfflineDb, closeOfflineDb, rebuildProductsFtsIndex } from '../offline/db.js';
import { hashPassword } from '../utils/crypto.js';
import { SESSION_COOKIE_NAME } from '../utils/jwt.js';
import { EXCEL_REPORT_CATALOG, type ExcelReportType } from '../utils/excelReports.js';
import {
  addProductToCart,
  calculateCartSummary,
  changeCartItemBatch,
  parseManualQuantityInput,
  updateCartItemQuantity,
  type BillCartItem,
  type CartProductOption,
} from '../../client/src/lib/billingCart.js';

function sha256File(filePath: string): string | null {
  if (!fs.existsSync(filePath)) return null;
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function extractCookiePair(setCookie: string | null): string {
  assert.ok(setCookie, 'Expected Set-Cookie header');
  const pair = setCookie.split(';')[0];
  assert.ok(pair.startsWith(`${SESSION_COOKIE_NAME}=`), 'Expected session cookie');
  return pair;
}

async function httpReq(
  baseUrl: string,
  method: string,
  route: string,
  options?: { body?: unknown; cookie?: string }
) {
  const headers: Record<string, string> = { Connection: 'close' };
  if (options?.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options?.cookie) headers['Cookie'] = options.cookie;

  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers,
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('spreadsheetml')) {
    const ab = await res.arrayBuffer();
    return {
      status: res.status,
      headers: res.headers,
      buffer: Buffer.from(ab),
      data: null as any,
      setCookie: res.headers.get('set-cookie'),
    };
  }

  const text = await res.text();
  let data: any = {};
  try {
    data = JSON.parse(text);
  } catch {
    data = { rawText: text };
  }
  return {
    status: res.status,
    headers: res.headers,
    buffer: null as Buffer | null,
    data,
    setCookie: res.headers.get('set-cookie'),
  };
}

async function runFinalQtyAndExcelSuite() {
  console.log('=== SIRI ENTERPRISES — Billing Quantity Controls, Single-Login UI & 12 Excel Reports Verification ===');

  const prodSqlitePath = path.resolve(process.cwd(), 'data/siri-offline.db');
  const prodHashBefore = sha256File(prodSqlitePath);

  // -------------------------------------------------------------------------
  // 1. Billing Quantity Controls, Manual Entry, Stock Caps & Batch Switching
  // -------------------------------------------------------------------------
  const sampleProduct: CartProductOption = {
    id: 'p-screw-1',
    name: 'DHS/DCS Lag Screw 80mm',
    partNumber: '251.80',
    hsnSacCode: '90211000',
    productSize: '80mm',
    material: 'Titanium',
    unit: 'Nos',
    sellingPrice: '1000.00',
    gstRate: '5.00',
    currentStock: 8,
    batches: [
      { id: 'b-1', batchNumber: 'BATCH-A', currentQuantity: 5, sellingPrice: '1000.00', expiryDate: '2028-06-30' },
      { id: 'b-2', batchNumber: 'BATCH-B', currentQuantity: 3, sellingPrice: '1050.00', expiryDate: '2027-03-31' },
    ],
  };

  // Manual quantity parser checks
  assert.equal(parseManualQuantityInput('').valid, false);
  assert.equal(parseManualQuantityInput('0').valid, false);
  assert.equal(parseManualQuantityInput('-5').valid, false);
  assert.equal(parseManualQuantityInput('2.5').valid, false);
  assert.equal(parseManualQuantityInput('abc').valid, false);
  const okManual = parseManualQuantityInput('4');
  assert.equal(okManual.valid, true);
  assert.equal(okManual.value, 4);

  // Add to cart -> qty 1
  let cart: BillCartItem[] = [];
  const add1 = addProductToCart(cart, sampleProduct, 'b-1', false);
  assert.equal(add1.ok, true);
  cart = add1.items;
  assert.equal(cart.length, 1);
  assert.equal(cart[0].quantity, 1);

  // Increase (+) -> 2 -> 5 (batch max) -> 6 blocked without override
  const inc2 = updateCartItemQuantity(cart, cart[0].key, 2, false);
  assert.equal(inc2.ok, true);
  cart = inc2.items;

  const manual5 = updateCartItemQuantity(cart, cart[0].key, 5, false);
  assert.equal(manual5.ok, true);
  cart = manual5.items;
  assert.equal(cart[0].quantity, 5);

  const exceed6 = updateCartItemQuantity(cart, cart[0].key, 6, false);
  assert.equal(exceed6.ok, false, 'Must block quantity exceeding selected batch available stock');

  // Invalid zero / negative / decimal rejected
  assert.equal(updateCartItemQuantity(cart, cart[0].key, 0, false).ok, false);
  assert.equal(updateCartItemQuantity(cart, cart[0].key, -1, false).ok, false);
  assert.equal(updateCartItemQuantity(cart, cart[0].key, 2.5, false).ok, false);

  // Negative stock override allows exceeding stock explicitly
  const override6 = updateCartItemQuantity(cart, cart[0].key, 6, true);
  assert.equal(override6.ok, true);

  // Decrease (-) back to 4
  const dec4 = updateCartItemQuantity(cart, cart[0].key, 4, false);
  assert.equal(dec4.ok, true);
  cart = dec4.items;
  assert.equal(cart[0].quantity, 4);

  // Immediate GST recalculation check (4 * 1000 = 4000 taxable, 5% GST => 100 CGST + 100 SGST = 4200)
  const intraSum = calculateCartSummary(cart, true);
  assert.equal(intraSum.subtotal, 4000);
  assert.equal(intraSum.cgst, 100);
  assert.equal(intraSum.sgst, 100);
  assert.equal(intraSum.igst, 0);
  assert.equal(intraSum.grandTotal, 4200);

  const interSum = calculateCartSummary(cart, false);
  assert.equal(interSum.igst, 200);
  assert.equal(interSum.cgst, 0);
  assert.equal(interSum.grandTotal, 4200);

  // Switching batch from b-1 (qty 4) to b-2 (stock 3) clamps safely to 3 and picks batch rate 1050
  const switched = changeCartItemBatch(cart, cart[0].key, 'b-2', false);
  assert.equal(switched.ok, true);
  cart = switched.items;
  assert.equal(cart[0].batchId, 'b-2');
  assert.equal(cart[0].quantity, 3);
  assert.equal(cart[0].rate, 1050);
  assert.equal(cart[0].availableStock, 3);

  // Adding b-1 again creates 2nd line; switching b-1 line into b-2 merges (and blocks if > 3)
  const addB1 = addProductToCart(cart, sampleProduct, 'b-1', false);
  assert.equal(addB1.ok, true);
  cart = addB1.items;
  assert.equal(cart.length, 2);
  const blockedMerge = changeCartItemBatch(cart, cart[1].key, 'b-2', false);
  assert.equal(blockedMerge.ok, false, 'Merging into batch with insufficient stock must be blocked');
  console.log('[PASS] Check 1: Billing quantity (-/+/manual), stock validation, batch switching & GST math verified');

  // -------------------------------------------------------------------------
  // 2. Clean Single-Login UI Verification (No multi-account provisioning UI)
  // -------------------------------------------------------------------------
  const settingsSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'client/src/pages/SettingsPage.tsx'),
    'utf8'
  );
  assert.ok(
    !settingsSrc.includes('Provision Missing Authorized Account'),
    'SettingsPage must NOT expose multi-user account creation UI'
  );
  assert.ok(
    !settingsSrc.includes('/api/auth/users'),
    'SettingsPage must NOT expose developer/multi-user management API controls'
  );
  const newBillSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'client/src/pages/NewBillPage.tsx'),
    'utf8'
  );
  assert.ok(
    newBillSrc.includes('handleQuantityStep') && newBillSrc.includes('handleManualQuantityInput'),
    'NewBillPage must implement dedicated +/- stepper and manual quantity handlers'
  );
  console.log('[PASS] Check 2: Single-login clean business UI & responsive billing controls verified');

  // -------------------------------------------------------------------------
  // 3. Isolated SQLite Server — Full Invoice Stock Deduction & All 12 Excel (.xlsx) Workbooks
  // -------------------------------------------------------------------------
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'siri-qty-excel-'));
  const testDbPath = path.join(tmpRoot, 'siri-qty-excel.db');
  process.env.SIRI_OFFLINE_DATA_DIR = tmpRoot;

  const { sqlite } = openOfflineDb(testDbPath);
  const nowIso = new Date().toISOString();
  const today = nowIso.slice(0, 10);
  const testSecret = `SiriExcel_${crypto.randomBytes(6).toString('hex')}9A!`;
  const bcryptHash = await hashPassword(testSecret);
  const userId = 'ca1c2a02-e13a-4eeb-941b-7640ceb18b6c';

  sqlite.transaction(() => {
    // Existing single login model (shannuklu@gmail.com)
    sqlite
      .prepare(
        `INSERT INTO users (id, full_name, email, password_hash, role, is_active, created_at, updated_at)
         VALUES (?, 'Shanmukhi Singumahanthi', 'shannuklu@gmail.com', ?, 'ADMIN', 1, ?, ?)`
      )
      .run(userId, bcryptHash, nowIso, nowIso);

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
           'Udyam-AP-06-0021160', 'SE', 'SE/{FY}/{SEQ}', 1, 1, '30 Days', '5.00', 5,
           'We declare that this invoice shows the actual price of the goods described.',
           'Goods once sold will not be taken back.',
           '["Nos","Pcs","Set"]', '[0,5,12,18,28]', ?, ?
         )`
      )
      .run(nowIso, nowIso);

    sqlite
      .prepare(
        `INSERT INTO product_categories (id, name, is_active, created_at, updated_at)
         VALUES ('cat-1', 'DHS/DCS Implants', 1, ?, ?)`
      )
      .run(nowIso, nowIso);

    sqlite
      .prepare(
        `INSERT INTO suppliers (id, name, contact_person, phone, state, state_code, gstin, is_active, created_at, updated_at)
         VALUES ('sup-1', 'Hardik International Pvt Ltd', 'Sales Desk', '+91 9876543210', 'Gujarat', '24', '24AABCH1234F1Z5', 1, ?, ?)`
      )
      .run(nowIso, nowIso);

    // Product 1: Healthy stock (opening 20, current 20)
    sqlite
      .prepare(
        `INSERT INTO products (
           id, name, category_id, hsn_sac_code, part_number, product_size, material,
           unit, purchase_price, selling_price, gst_rate, opening_stock, current_stock,
           minimum_stock_level, default_supplier_id, is_active, created_at, updated_at
         ) VALUES (
           'prod-1', 'DHS/DCS Lag Screw 80mm', 'cat-1', '90211000',
           '251.80', '80mm', 'Titanium', 'Nos', '600.00', '1000.00', '5.00',
           20, 20, 5, 'sup-1', 1, ?, ?
         )`
      )
      .run(nowIso, nowIso);

    // Product 2: Low stock (3 <= min 5)
    sqlite
      .prepare(
        `INSERT INTO products (
           id, name, category_id, hsn_sac_code, part_number, product_size, material,
           unit, purchase_price, selling_price, gst_rate, opening_stock, current_stock,
           minimum_stock_level, default_supplier_id, is_active, created_at, updated_at
         ) VALUES (
           'prod-2', 'Cortex Screw 3.5mm 24mm', 'cat-1', '90211000',
           '204.24', '24mm', 'SS 316L', 'Nos', '120.00', '250.00', '12.00',
           3, 3, 5, 'sup-1', 1, ?, ?
         )`
      )
      .run(nowIso, nowIso);

    // Product 3: Out of stock (0) — no batch expiry invented
    sqlite
      .prepare(
        `INSERT INTO products (
           id, name, category_id, hsn_sac_code, part_number, product_size, material,
           unit, purchase_price, selling_price, gst_rate, opening_stock, current_stock,
           minimum_stock_level, default_supplier_id, is_active, created_at, updated_at
         ) VALUES (
           'prod-3', 'Steinmann Pin 4.5mm', 'cat-1', '90211000',
           '292.45', '4.5mm', 'SS 316L', 'Nos', '80.00', '180.00', '5.00',
           0, 0, 5, 'sup-1', 1, ?, ?
         )`
      )
      .run(nowIso, nowIso);

    sqlite
      .prepare(
        `INSERT INTO product_batches (
           id, product_id, batch_number, supplier_id, purchase_price, selling_price,
           opening_quantity, current_quantity, expiry_date, created_at, updated_at
         ) VALUES
           ('batch-1', 'prod-1', 'LOT-2026-01', 'sup-1', '600.00', '1000.00', 20, 20, '2028-12-31', ?, ?),
           ('batch-2', 'prod-2', 'LOT-2026-02', 'sup-1', '120.00', '250.00', 3, 3, NULL, ?, ?)`
      )
      .run(nowIso, nowIso, nowIso, nowIso);
  })();

  rebuildProductsFtsIndex(sqlite);
  offlineRuntime.enableLocalDualMode({ modePreference: 'offline', dbPath: testDbPath });

  const app = createApp();
  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  try {
    // Unauthenticated Excel download MUST return 401
    const unauthExcel = await httpReq(baseUrl, 'GET', '/api/reports/excel/current-stock');
    assert.equal(unauthExcel.status, 401, 'Unauthenticated Excel export must be rejected with 401');

    // Sign in with single login shannuklu@gmail.com
    const loginRes = await httpReq(baseUrl, 'POST', '/api/auth/login', {
      body: { email: 'shannuklu@gmail.com', password: testSecret },
    });
    assert.equal(loginRes.status, 200);
    const cookie = extractCookiePair(loginRes.setCookie);

    // Create customer, purchase (+5 units of prod-1), draft invoice (NO stock deduction),
    // finalized invoice (-4 units of prod-1), partial payment, and operating expense
    const custRes = await httpReq(baseUrl, 'POST', '/api/customers', {
      cookie,
      body: {
        customerName: 'Vijayawada Ortho Hospital',
        hospitalName: 'VOH Trauma Centre',
        doctorName: 'Dr. Ramesh',
        mobileNumber: '9848012345',
        state: 'Andhra Pradesh',
        stateCode: '37',
      },
    });
    assert.equal(custRes.status, 201);
    const customerId = custRes.data.customer.id;

    // Purchase +5 of prod-1 => stock 20 -> 25
    const purchRes = await httpReq(baseUrl, 'POST', '/api/purchases', {
      cookie,
      body: {
        purchaseInvoiceNumber: 'HI-2026-001',
        supplierId: 'sup-1',
        purchaseDate: today,
        paymentStatus: 'UNPAID',
        paidAmount: 0,
        items: [
          {
            productId: 'prod-1',
            batchNumber: 'LOT-2026-01',
            expiryDate: '2028-12-31',
            quantity: 5,
            purchasePrice: 600,
            sellingPrice: 1000,
            gstRate: 5,
          },
        ],
      },
    });
    assert.equal(purchRes.status, 201);
    const stockAfterPurch = (
      sqlite.prepare(`SELECT current_stock FROM products WHERE id = 'prod-1'`).get() as {
        current_stock: number;
      }
    ).current_stock;
    assert.equal(stockAfterPurch, 25, 'Purchase must increase stock 20 -> 25');

    // Draft invoice for 4 units MUST NOT deduct stock
    const draftRes = await httpReq(baseUrl, 'POST', '/api/invoices', {
      cookie,
      body: {
        status: 'DRAFT',
        invoiceDate: today,
        customerId,
        buyerName: 'Vijayawada Ortho Hospital',
        placeOfSupplyState: 'Andhra Pradesh',
        placeOfSupplyStateCode: '37',
        items: [
          {
            productId: 'prod-1',
            batchId: 'batch-1',
            productName: 'DHS/DCS Lag Screw 80mm',
            hsnSacCode: '90211000',
            partNumber: '251.80',
            batchNumber: 'LOT-2026-01',
            unit: 'Nos',
            quantity: 4,
            rate: 1000,
            gstRate: 5,
            discountPercent: 0,
          },
        ],
      },
    });
    assert.equal(draftRes.status, 201);
    const stockAfterDraft = (
      sqlite.prepare(`SELECT current_stock FROM products WHERE id = 'prod-1'`).get() as {
        current_stock: number;
      }
    ).current_stock;
    assert.equal(stockAfterDraft, 25, 'Draft invoice must NOT deduct stock');

    // Finalized invoice for 4 units MUST deduct stock 25 -> 21 (Total = 4200)
    const invRes = await httpReq(baseUrl, 'POST', '/api/invoices', {
      cookie,
      body: {
        status: 'FINALIZED',
        invoiceDate: today,
        dueDate: today,
        customerId,
        buyerName: 'Vijayawada Ortho Hospital',
        hospitalName: 'VOH Trauma Centre',
        placeOfSupplyState: 'Andhra Pradesh',
        placeOfSupplyStateCode: '37',
        items: [
          {
            productId: 'prod-1',
            batchId: 'batch-1',
            productName: 'DHS/DCS Lag Screw 80mm',
            hsnSacCode: '90211000',
            partNumber: '251.80',
            batchNumber: 'LOT-2026-01',
            unit: 'Nos',
            quantity: 4,
            rate: 1000,
            gstRate: 5,
            discountPercent: 0,
          },
        ],
      },
    });
    assert.equal(invRes.status, 201);
    const invoiceId = invRes.data.invoice.id;
    assert.equal(Number(invRes.data.invoice.grandTotal), 4200);
    const stockAfterFinalize = (
      sqlite.prepare(`SELECT current_stock FROM products WHERE id = 'prod-1'`).get() as {
        current_stock: number;
      }
    ).current_stock;
    assert.equal(stockAfterFinalize, 21, 'Finalized invoice must deduct stock 25 -> 21');

    // Record partial payment of ₹1,200 (leaving ₹3,000 outstanding) + ₹500 operating expense
    const payRes = await httpReq(baseUrl, 'POST', '/api/payments', {
      cookie,
      body: {
        customerId,
        paymentDate: today,
        amount: 1200,
        paymentMethod: 'UPI',
        referenceNumber: 'UPI-TEST-01',
        allocations: [{ invoiceId, amount: 1200 }],
      },
    });
    assert.equal(payRes.status, 201);

    const expRes = await httpReq(baseUrl, 'POST', '/api/reports/expenses', {
      cookie,
      body: {
        expenseDate: today,
        category: 'Courier & Freight',
        amount: 500,
        paymentMethod: 'CASH',
        description: 'Surgical courier dispatch',
      },
    });
    assert.equal(expRes.status, 201);

    // Invalid report type must return 400
    const badType = await httpReq(baseUrl, 'GET', '/api/reports/excel/nonexistent', { cookie });
    assert.equal(badType.status, 400);

    // Download and parse ALL 12 genuine .xlsx workbooks via ExcelJS!
    const allTypes = Object.keys(EXCEL_REPORT_CATALOG) as ExcelReportType[];
    assert.equal(allTypes.length, 12, 'Must provide all 12 Excel report types');

    for (const reportType of allTypes) {
      const res = await httpReq(
        baseUrl,
        'GET',
        `/api/reports/excel/${reportType}?fromDate=${today}&toDate=${today}`,
        { cookie }
      );
      assert.equal(res.status, 200, `Excel export ${reportType} must return HTTP 200`);
      assert.ok(
        res.headers
          .get('content-type')
          ?.includes('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),
        `${reportType} must return genuine .xlsx Content-Type`
      );
      assert.ok(
        res.headers.get('content-disposition')?.includes('.xlsx"'),
        `${reportType} must have .xlsx attachment filename`
      );
      assert.ok(res.buffer && res.buffer.length > 2000, `${reportType} buffer must be non-empty`);
      assert.equal(res.buffer[0], 0x50, `${reportType} must start with ZIP magic byte P`);
      assert.equal(res.buffer[1], 0x4b, `${reportType} must start with ZIP magic byte K`);

      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(res.buffer as any);
      const ws = wb.worksheets[0];
      assert.ok(ws, `${reportType} workbook must have at least 1 worksheet`);

      // Verify branding, title, generated timestamp, frozen header row & AutoFilter
      assert.ok(String(ws.getCell('A1').value).includes('SIRI ENTERPRISES'));
      assert.ok(String(ws.getCell('A1').value).includes('37BETPM3591J1ZP'));
      assert.ok(String(ws.getCell('A3').value).includes('Generated On:'));
      assert.ok(String(ws.getCell('A3').value).includes('Reporting Period:'));
      assert.equal(ws.views[0]?.state, 'frozen', `${reportType} must freeze header rows`);
      assert.equal(ws.views[0]?.ySplit, 5, `${reportType} must freeze at row 5`);
      assert.ok(ws.autoFilter, `${reportType} must enable AutoFilter on header row`);
      assert.equal(ws.getRow(5).getCell(1).font?.bold, true, `${reportType} header row must be bold`);

      // Spot-check exact business numbers in key workbooks
      if (reportType === 'current-stock') {
        // 3 active products: 21 + 3 + 0 = 24 total units
        assert.equal(ws.getRow(9).getCell(9).value, 24, 'Current stock total must be 24');
      } else if (reportType === 'stock-performance') {
        // Total Opening 23, Purchases In 5, Sales Out 4, Closing 24
        assert.equal(ws.getRow(9).getCell(6).value, 23, 'Stock Performance Opening must be 23');
        assert.equal(ws.getRow(9).getCell(7).value, 5, 'Stock Performance Purchases In must be 5');
        assert.equal(ws.getRow(9).getCell(8).value, 4, 'Stock Performance Sales Out must be 4');
        assert.equal(ws.getRow(9).getCell(11).value, 24, 'Stock Performance Closing must be 24');
      } else if (reportType === 'low-out-of-stock') {
        // 2 products (prod-2 qty 3, prod-3 qty 0) -> data rows 6 & 7, totals row 8
        assert.equal(ws.getRow(8).getCell(10).value, 7, 'Reorder shortfall must be (5-0)+(5-3)=7');
      } else if (reportType === 'stock-valuation') {
        // Purchase val: 21*600 + 3*120 = 12600 + 360 = 12960; Selling val: 21*1000 + 3*250 = 21750
        assert.equal(ws.getRow(9).getCell(12).value, 12960, 'Stock Purchase Valuation must be 12960');
        assert.equal(ws.getRow(9).getCell(13).value, 21750, 'Stock Selling Valuation must be 21750');
        assert.equal(ws.getRow(9).getCell(12).numFmt, '"₹"#,##0.00', 'Currency must use INR format');
      } else if (reportType === 'batch-expiry') {
        // Verify batch-2 (NULL expiry) did NOT invent an expiry date
        const expiryVals = [ws.getRow(6).getCell(8).value, ws.getRow(7).getCell(8).value];
        assert.ok(expiryVals.includes(''), 'Missing expiry date must remain blank (never invented)');
      } else if (reportType === 'outstanding-payments') {
        // 1 pending bill: Total 4200, Paid 1200, Balance Due 3000
        assert.equal(ws.getRow(7).getCell(10).value, 3000, 'Outstanding Balance Due must be 3000');
      } else if (reportType === 'gst-financial') {
        assert.equal(wb.worksheets.length, 2, 'GST & Financial workbook must have 2 sheets');
        const finSheet = wb.worksheets[1];
        assert.equal(finSheet.name, 'Financial Summary');
        // Revenue = 4000, COGS = 4*600 = 2400, Gross Margin = 1600, Expenses = 500, Net Profit = 1100
        const metricMap = new Map<string, number>();
        for (let r = 6; r <= 16; r++) {
          metricMap.set(
            String(finSheet.getRow(r).getCell(1).value),
            Number(finSheet.getRow(r).getCell(2).value)
          );
        }
        assert.equal(metricMap.get('Net Taxable Sales Revenue (Excl. GST)'), 4000);
        assert.equal(metricMap.get('Estimated Cost of Goods Sold (COGS)'), 2400);
        assert.equal(metricMap.get('Estimated Gross Margin'), 1600);
        assert.equal(metricMap.get('Total Operating Expenses'), 500);
        assert.equal(metricMap.get('Estimated Net Profit (Before Income Tax)'), 1100);
      }
    }

    console.log('[PASS] Check 3: All 12 genuine Microsoft Excel (.xlsx) reports parsed & verified (formatting, headers, filters, freeze panes, INR currency & exact totals)');
  } finally {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    closeOfflineDb(testDbPath);
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  // Confirm production local SQLite DB remained 100% untouched
  const prodHashAfter = sha256File(prodSqlitePath);
  assert.equal(prodHashAfter, prodHashBefore, 'Production data/siri-offline.db MUST remain unchanged');
  console.log(`[PASS] Check 4: Production data/siri-offline.db SHA-256 unchanged (${prodHashAfter})`);
  console.log('ALL BILLING QUANTITY, SINGLE-LOGIN & 12-REPORT EXCEL VERIFICATION CHECKS PASSED!');
}

runFinalQtyAndExcelSuite().catch((err) => {
  console.error('Final Qty & Excel Verification FAILED:', err);
  process.exit(1);
});
