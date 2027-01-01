import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import type { Router } from 'express';
import { z } from 'zod';
import { openOfflineDb } from './db.js';
import { offlineRuntime } from './runtime.js';
import { requireOfflineOwner } from './auth.js';
import { AppError, asyncHandler } from '../middleware/errorHandler.js';
import { toCsvString } from '../utils/csv.js';
import { calculateInvoiceTotals, round2 } from '../utils/gst.js';
import { registerOfflineExcelExports } from './offlineExcelExport.js';
import { SIRI_COMPANY_DEFAULTS } from '../../shared/types.js';

function getSqlite() {
  return openOfflineDb(offlineRuntime.getDbPathOverride()).sqlite;
}

function enqueueSync(
  sqlite: Database.Database,
  entityType: string,
  entityId: string,
  operation: string,
  payload: Record<string, unknown>,
  nowIso: string
) {
  sqlite
    .prepare(
      `INSERT INTO sync_queue (
         id, client_tx_id, entity_type, entity_id, operation, payload_json,
         status, attempts, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, 'PENDING', 0, ?, ?)`
    )
    .run(
      crypto.randomUUID(),
      crypto.randomUUID(),
      entityType,
      entityId,
      operation,
      JSON.stringify(payload),
      nowIso,
      nowIso
    );
}

function audit(
  sqlite: Database.Database,
  userId: string | null,
  action: string,
  entityType: string,
  entityId: string | null,
  details?: Record<string, unknown>
) {
  sqlite
    .prepare(
      `INSERT INTO audit_logs (id, user_id, action, entity_type, entity_id, details_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      crypto.randomUUID(),
      userId,
      action,
      entityType,
      entityId,
      details ? JSON.stringify(details) : null,
      new Date().toISOString()
    );
}

function parseDateRange(query: Record<string, unknown>) {
  const today = new Date();
  const defaultTo = today.toISOString().slice(0, 10);
  const fyStartYear = today.getMonth() + 1 >= 4 ? today.getFullYear() : today.getFullYear() - 1;
  const defaultFrom = `${fyStartYear}-04-01`;
  const fromRaw = String(query.fromDate ?? '').trim();
  const toRaw = String(query.toDate ?? '').trim();
  return {
    fromDate: /^\d{4}-\d{2}-\d{2}$/.test(fromRaw) ? fromRaw : defaultFrom,
    toDate: /^\d{4}-\d{2}-\d{2}$/.test(toRaw) ? toRaw : defaultTo,
  };
}

const createPurchaseSchema = z.object({
  supplierId: z.string().min(1),
  purchaseInvoiceNumber: z.string().trim().min(1).max(80),
  purchaseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  paymentStatus: z.enum(['UNPAID', 'PARTIALLY_PAID', 'PAID']).default('UNPAID'),
  paidAmount: z.coerce.number().min(0).default(0),
  notes: z.string().trim().max(1500).nullable().optional(),
  items: z
    .array(
      z.object({
        productId: z.string().min(1),
        batchNumber: z.string().trim().min(1).max(100),
        expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal('')).nullable().optional(),
        quantity: z.coerce.number().int().min(1),
        purchasePrice: z.coerce.number().min(0),
        sellingPrice: z.coerce.number().min(0).optional(),
        gstRate: z.coerce.number().min(0).max(28),
      })
    )
    .min(1),
});

const updatePurchaseSchema = z.object({
  purchaseInvoiceNumber: z.string().trim().min(1).max(80).optional(),
  purchaseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  paymentStatus: z.enum(['UNPAID', 'PARTIALLY_PAID', 'PAID']).optional(),
  paidAmount: z.coerce.number().min(0).optional(),
  notes: z.string().trim().max(1500).nullable().optional(),
});

const expenseSchema = z.object({
  expenseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  category: z.string().trim().min(2).max(100),
  description: z.string().trim().max(500).optional().or(z.literal('')),
  amount: z.coerce.number().positive(),
  paymentMethod: z.enum(['CASH', 'UPI', 'BANK_TRANSFER', 'CHEQUE', 'OTHER']).default('CASH'),
  referenceNumber: z.string().trim().max(100).optional().or(z.literal('')),
});

/**
 * Computes all 5 live dashboard chart series directly from local SQLite records.
 */
export function computeOfflineDashboardCharts(sqlite: Database.Database) {
  const now = new Date();
  const dailyMap = new Map<string, number>();
  for (let i = 29; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(d.getDate() - i);
    dailyMap.set(d.toISOString().slice(0, 10), 0);
  }
  const thirtyDaysAgoStr = Array.from(dailyMap.keys())[0];

  const monthlyMap = new Map<string, { month: string; label: string; sales: number; invoices: number }>();
  for (let i = 11; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const label = d.toLocaleString('en-IN', { month: 'short', year: '2-digit' });
    monthlyMap.set(key, { month: key, label, sales: 0, invoices: 0 });
  }
  const twelveMonthsAgoStr = `${Array.from(monthlyMap.keys())[0]}-01`;

  const finalized = sqlite
    .prepare(
      `SELECT invoice_type, invoice_date, customer_id, buyer_name, hospital_name, grand_total
       FROM invoices WHERE status = 'FINALIZED'`
    )
    .all() as Array<Record<string, any>>;

  const custSalesMap = new Map<string, { name: string; sales: number; invoices: number }>();

  for (const inv of finalized) {
    const sign = inv.invoice_type === 'CREDIT_NOTE' ? -1 : 1;
    const amt = sign * Number(inv.grand_total);

    if (inv.invoice_date >= thirtyDaysAgoStr && dailyMap.has(inv.invoice_date)) {
      dailyMap.set(inv.invoice_date, round2((dailyMap.get(inv.invoice_date) ?? 0) + amt));
    }
    const mKey = String(inv.invoice_date).slice(0, 7);
    if (inv.invoice_date >= twelveMonthsAgoStr && monthlyMap.has(mKey)) {
      const m = monthlyMap.get(mKey)!;
      m.sales = round2(m.sales + amt);
      if (inv.invoice_type === 'TAX_INVOICE') m.invoices += 1;
    }

    const cKey = inv.customer_id || inv.buyer_name;
    const cLabel = inv.hospital_name || inv.buyer_name;
    const cEntry = custSalesMap.get(cKey) ?? { name: cLabel, sales: 0, invoices: 0 };
    cEntry.sales = round2(cEntry.sales + amt);
    if (inv.invoice_type === 'TAX_INVOICE') cEntry.invoices += 1;
    custSalesMap.set(cKey, cEntry);
  }

  const topProdRows = sqlite
    .prepare(
      `SELECT ii.product_name AS productName, ii.part_number AS partNumber,
              SUM(CASE WHEN i.invoice_type = 'CREDIT_NOTE' THEN -ii.quantity ELSE ii.quantity END) AS qty,
              SUM(CASE WHEN i.invoice_type = 'CREDIT_NOTE' THEN -CAST(ii.total_amount AS REAL) ELSE CAST(ii.total_amount AS REAL) END) AS revenue
       FROM invoice_items ii
       INNER JOIN invoices i ON ii.invoice_id = i.id
       WHERE i.status = 'FINALIZED'
       GROUP BY ii.product_name, ii.part_number
       HAVING revenue > 0
       ORDER BY revenue DESC
       LIMIT 8`
    )
    .all() as Array<{ productName: string; partNumber: string | null; qty: number; revenue: number }>;

  const topOutstanding = sqlite
    .prepare(
      `SELECT id, customer_name, hospital_name, outstanding_balance
       FROM customers
       WHERE is_active = 1 AND CAST(outstanding_balance AS REAL) > 0.009
       ORDER BY CAST(outstanding_balance AS REAL) DESC
       LIMIT 8`
    )
    .all() as Array<Record<string, any>>;

  return {
    dailySales: Array.from(dailyMap.entries()).map(([date, sales]) => ({
      date,
      label: date.slice(5),
      sales,
    })),
    monthlySales: Array.from(monthlyMap.values()),
    topSellingProducts: topProdRows.map((p) => ({
      name: p.productName,
      shortName: p.productName.length > 26 ? `${p.productName.slice(0, 24)}…` : p.productName,
      partNumber: p.partNumber ?? '',
      revenue: round2(Number(p.revenue)),
      qty: Number(p.qty),
    })),
    customerWiseSales: Array.from(custSalesMap.values())
      .filter((c) => c.sales > 0)
      .sort((a, b) => b.sales - a.sales)
      .slice(0, 8)
      .map((c) => ({
        ...c,
        shortName: c.name.length > 24 ? `${c.name.slice(0, 22)}…` : c.name,
      })),
    outstandingPayments: topOutstanding.map((c) => {
      const label = c.hospital_name || c.customer_name;
      return {
        id: c.id,
        name: label,
        shortName: label.length > 24 ? `${label.slice(0, 22)}…` : label,
        outstanding: round2(Number(c.outstanding_balance)),
      };
    }),
  };
}

/**
 * Registers Offline Purchases, Operating Expenses, and all 8 Offline Reports (with CSV export).
 */
export function registerOfflinePurchasesAndReports(router: Router): void {
  // Genuine Microsoft Excel (.xlsx) exports for all 12 business reports offline
  registerOfflineExcelExports(router);

  // ==========================================================================
  // 1. OFFLINE PURCHASES FULL CRUD + EXPORT + CANCEL
  // ==========================================================================
  router.get('/purchases', requireOfflineOwner, (req, res) => {
    const sqlite = getSqlite();
    const supplierId = typeof req.query.supplierId === 'string' ? req.query.supplierId.trim() : '';
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const whereParts: string[] = [];
    const params: unknown[] = [];
    if (supplierId) {
      whereParts.push('p.supplier_id = ?');
      params.push(supplierId);
    }
    if (search) {
      const pat = `%${search}%`;
      whereParts.push('(p.purchase_invoice_number LIKE ? COLLATE NOCASE OR s.name LIKE ? COLLATE NOCASE)');
      params.push(pat, pat);
    }
    const whereSql = whereParts.length > 0 ? `WHERE ${whereParts.join(' AND ')}` : '';

    const rows = sqlite
      .prepare(
        `SELECT p.id, p.purchase_invoice_number AS purchaseInvoiceNumber, p.supplier_id AS supplierId,
                s.name AS supplierName, s.gstin AS supplierGstin, p.purchase_date AS purchaseDate,
                p.status, p.payment_status AS paymentStatus, p.tax_type AS taxType,
                p.taxable_amount AS taxableAmount, p.total_tax AS totalTax,
                p.grand_total AS grandTotal, p.paid_amount AS paidAmount,
                p.notes, p.sync_status AS syncStatus, p.created_at AS createdAt
         FROM purchases p
         INNER JOIN suppliers s ON p.supplier_id = s.id
         ${whereSql}
         ORDER BY p.purchase_date DESC, p.created_at DESC
         LIMIT 200`
      )
      .all(...params) as Array<Record<string, any>>;

    res.json({
      purchases: rows.map((r) => ({ ...r, invoicePdfName: null, hasPdf: false })),
      offlineMode: true,
    });
  });

  router.get('/purchases/export', requireOfflineOwner, (_req, res) => {
    const sqlite = getSqlite();
    const rows = sqlite
      .prepare(
        `SELECT p.purchase_invoice_number, p.purchase_date, s.name AS supplier_name, s.gstin,
                p.status, p.payment_status, p.taxable_amount, p.total_tax, p.grand_total, p.paid_amount, p.notes
         FROM purchases p INNER JOIN suppliers s ON p.supplier_id = s.id
         ORDER BY p.purchase_date DESC`
      )
      .all() as Array<Record<string, any>>;
    const csv = toCsvString(
      ['Purchase Bill #', 'Date', 'Supplier', 'GSTIN', 'Status', 'Payment', 'Taxable', 'GST', 'Total', 'Paid', 'Notes'],
      rows.map((r) => [
        r.purchase_invoice_number,
        r.purchase_date,
        r.supplier_name,
        r.gstin || '',
        r.status,
        r.payment_status,
        r.taxable_amount,
        r.total_tax,
        r.grand_total,
        r.paid_amount,
        r.notes || '',
      ])
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="siri-purchases-offline.csv"');
    res.send(csv);
  });

  router.get('/purchases/:id', requireOfflineOwner, (req, res) => {
    const sqlite = getSqlite();
    const purchase = sqlite
      .prepare(
        `SELECT p.id, p.purchase_invoice_number AS purchaseInvoiceNumber, p.supplier_id AS supplierId,
                s.name AS supplierName, s.gstin AS supplierGstin, s.state AS supplierState,
                p.purchase_date AS purchaseDate, p.status, p.payment_status AS paymentStatus,
                p.tax_type AS taxType, p.subtotal, p.taxable_amount AS taxableAmount,
                p.cgst_amount AS cgstAmount, p.sgst_amount AS sgstAmount, p.igst_amount AS igstAmount,
                p.total_tax AS totalTax, p.grand_total AS grandTotal, p.paid_amount AS paidAmount,
                p.notes, p.created_at AS createdAt
         FROM purchases p INNER JOIN suppliers s ON p.supplier_id = s.id
         WHERE p.id = ? LIMIT 1`
      )
      .get(req.params.id) as Record<string, any> | undefined;
    if (!purchase) throw new AppError(404, 'Purchase not found.', 'NOT_FOUND');

    const items = sqlite
      .prepare(
        `SELECT pi.id, pi.product_id AS productId, pr.name AS productName, pr.part_number AS partNumber,
                pi.batch_id AS batchId, pi.batch_number AS batchNumber, pi.expiry_date AS expiryDate,
                pi.quantity, pi.purchase_price AS purchasePrice, pi.gst_rate AS gstRate,
                pi.taxable_amount AS taxableAmount, pi.tax_amount AS taxAmount, pi.total_amount AS totalAmount
         FROM purchase_items pi INNER JOIN products pr ON pi.product_id = pr.id
         WHERE pi.purchase_id = ?`
      )
      .all(purchase.id);

    res.json({ purchase: { ...purchase, invoicePdfUrl: null, invoicePdfName: null }, items, offlineMode: true });
  });

  router.post(
    '/purchases',
    requireOfflineOwner,
    asyncHandler(async (req, res) => {
      const data = createPurchaseSchema.parse(req.body);
      const sqlite = getSqlite();
      const nowIso = new Date().toISOString();
      const purchaseId = crypto.randomUUID();

      const created = sqlite
        .transaction(() => {
          const supplier = sqlite
            .prepare(`SELECT id, name, state_code FROM suppliers WHERE id = ? LIMIT 1`)
            .get(data.supplierId) as { id: string; name: string; state_code: string | null } | undefined;
          if (!supplier) throw new AppError(404, 'Supplier not found.', 'NOT_FOUND');

          const settingsRow = sqlite.prepare(`SELECT state_code FROM company_settings LIMIT 1`).get() as
            | { state_code: string }
            | undefined;
          const companyStateCode = settingsRow?.state_code || SIRI_COMPANY_DEFAULTS.stateCode;
          const supplierStateCode = supplier.state_code || companyStateCode;

          const totals = calculateInvoiceTotals(
            data.items.map((it) => ({
              quantity: it.quantity,
              rate: it.purchasePrice,
              gstRate: it.gstRate,
            })),
            companyStateCode,
            supplierStateCode
          );

          const paid =
            data.paymentStatus === 'PAID'
              ? totals.grandTotal
              : data.paymentStatus === 'UNPAID'
                ? 0
                : Math.min(totals.grandTotal, data.paidAmount);

          sqlite
            .prepare(
              `INSERT INTO purchases (
                 id, purchase_invoice_number, supplier_id, purchase_date, status, payment_status,
                 tax_type, subtotal, taxable_amount, cgst_amount, sgst_amount, igst_amount,
                 total_tax, grand_total, paid_amount, notes, sync_status, created_at, updated_at
               ) VALUES (?, ?, ?, ?, 'CONFIRMED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)`
            )
            .run(
              purchaseId,
              data.purchaseInvoiceNumber,
              data.supplierId,
              data.purchaseDate,
              data.paymentStatus,
              totals.taxType,
              totals.subtotal.toFixed(2),
              totals.taxableAmount.toFixed(2),
              totals.cgstAmount.toFixed(2),
              totals.sgstAmount.toFixed(2),
              totals.igstAmount.toFixed(2),
              totals.totalTax.toFixed(2),
              totals.grandTotal.toFixed(2),
              paid.toFixed(2),
              data.notes || null,
              nowIso,
              nowIso
            );

          for (let i = 0; i < data.items.length; i++) {
            const it = data.items[i];
            const calc = totals.lines[i];
            const prod = sqlite
              .prepare(`SELECT id, selling_price, current_stock FROM products WHERE id = ? LIMIT 1`)
              .get(it.productId) as
              | { id: string; selling_price: string; current_stock: number }
              | undefined;
            if (!prod) throw new AppError(404, `Product ${it.productId} not found.`, 'NOT_FOUND');

            // Upsert batch
            let batchRow = sqlite
              .prepare(
                `SELECT id, current_quantity FROM product_batches WHERE product_id = ? AND batch_number = ? LIMIT 1`
              )
              .get(prod.id, it.batchNumber) as { id: string; current_quantity: number } | undefined;

            const resolvedSellingPrice =
              typeof it.sellingPrice === 'number' && it.sellingPrice > 0
                ? it.sellingPrice.toFixed(2)
                : prod.selling_price;

            let batchId: string;
            if (batchRow) {
              batchId = batchRow.id;
              sqlite
                .prepare(
                  `UPDATE product_batches SET
                     current_quantity = current_quantity + ?, purchase_price = ?,
                     selling_price = ?, expiry_date = COALESCE(?, expiry_date),
                     sync_status = 'PENDING', updated_at = ?
                   WHERE id = ?`
                )
                .run(
                  it.quantity,
                  it.purchasePrice.toFixed(2),
                  resolvedSellingPrice,
                  it.expiryDate || null,
                  nowIso,
                  batchId
                );
            } else {
              batchId = crypto.randomUUID();
              sqlite
                .prepare(
                  `INSERT INTO product_batches (
                     id, product_id, batch_number, supplier_id, purchase_price, selling_price,
                     opening_quantity, current_quantity, expiry_date, sync_status, created_at, updated_at
                   ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)`
                )
                .run(
                  batchId,
                  prod.id,
                  it.batchNumber,
                  data.supplierId,
                  it.purchasePrice.toFixed(2),
                  resolvedSellingPrice,
                  it.quantity,
                  it.quantity,
                  it.expiryDate || null,
                  nowIso,
                  nowIso
                );
            }

            const prevStock = prod.current_stock;
            const nextStock = prevStock + it.quantity;
            sqlite
              .prepare(
                `UPDATE products SET current_stock = ?, purchase_price = ?, selling_price = ?, updated_at = ? WHERE id = ?`
              )
              .run(nextStock, it.purchasePrice.toFixed(2), resolvedSellingPrice, nowIso, prod.id);

            sqlite
              .prepare(
                `INSERT INTO purchase_items (
                   id, purchase_id, product_id, batch_id, batch_number, expiry_date,
                   quantity, purchase_price, gst_rate, taxable_amount, tax_amount, total_amount, created_at
                 ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
              )
              .run(
                crypto.randomUUID(),
                purchaseId,
                prod.id,
                batchId,
                it.batchNumber,
                it.expiryDate || null,
                it.quantity,
                it.purchasePrice.toFixed(2),
                it.gstRate.toFixed(2),
                calc.taxableAmount.toFixed(2),
                round2(calc.cgstAmount + calc.sgstAmount + calc.igstAmount).toFixed(2),
                calc.totalAmount.toFixed(2),
                nowIso
              );

            sqlite
              .prepare(
                `INSERT INTO stock_movements (
                   id, product_id, batch_id, movement_type, quantity_change, previous_stock, new_stock,
                   reference_type, reference_id, reason, sync_status, created_by, created_at
                 ) VALUES (?, ?, ?, 'PURCHASE', ?, ?, ?, 'PURCHASE', ?, ?, 'PENDING', ?, ?)`
              )
              .run(
                crypto.randomUUID(),
                prod.id,
                batchId,
                it.quantity,
                prevStock,
                nextStock,
                purchaseId,
                `Offline Purchase #${data.purchaseInvoiceNumber}`,
                req.owner!.id,
                nowIso
              );
          }

          enqueueSync(
            sqlite,
            'PURCHASE',
            purchaseId,
            'CREATE',
            { purchaseId, purchaseInvoiceNumber: data.purchaseInvoiceNumber },
            nowIso
          );
          audit(sqlite, req.owner!.id, 'OFFLINE_PURCHASE_CREATED', 'PURCHASE', purchaseId, {
            purchaseInvoiceNumber: data.purchaseInvoiceNumber,
            grandTotal: totals.grandTotal.toFixed(2),
          });

          return { id: purchaseId, purchaseInvoiceNumber: data.purchaseInvoiceNumber, grandTotal: totals.grandTotal.toFixed(2) };
        })
        .immediate();

      res.status(201).json({
        message: `Purchase #${created.purchaseInvoiceNumber} recorded locally & stock updated (queued for sync).`,
        purchase: created,
        offlineMode: true,
      });
    })
  );

  router.put(
    '/purchases/:id',
    requireOfflineOwner,
    asyncHandler(async (req, res) => {
      const data = updatePurchaseSchema.parse(req.body);
      const sqlite = getSqlite();
      const nowIso = new Date().toISOString();

      sqlite
        .transaction(() => {
          const existing = sqlite.prepare(`SELECT * FROM purchases WHERE id = ?`).get(req.params.id) as
            | Record<string, any>
            | undefined;
          if (!existing) throw new AppError(404, 'Purchase not found.', 'NOT_FOUND');
          if (existing.status === 'CANCELLED') {
            throw new AppError(400, 'Cancelled purchases cannot be edited.', 'PURCHASE_CANCELLED');
          }

          const total = Number(existing.grand_total);
          const nextPayStatus = data.paymentStatus ?? existing.payment_status;
          let nextPaid = data.paidAmount !== undefined ? data.paidAmount : Number(existing.paid_amount);
          if (nextPayStatus === 'PAID') nextPaid = total;
          else if (nextPayStatus === 'UNPAID') nextPaid = 0;
          else nextPaid = Math.min(total, Math.max(0, nextPaid));

          sqlite
            .prepare(
              `UPDATE purchases SET
                 purchase_invoice_number = ?, purchase_date = ?, payment_status = ?,
                 paid_amount = ?, notes = ?, sync_status = 'PENDING', updated_at = ?
               WHERE id = ?`
            )
            .run(
              data.purchaseInvoiceNumber ?? existing.purchase_invoice_number,
              data.purchaseDate ?? existing.purchase_date,
              nextPayStatus,
              nextPaid.toFixed(2),
              data.notes !== undefined ? data.notes || null : existing.notes,
              nowIso,
              existing.id
            );

          enqueueSync(sqlite, 'PURCHASE', existing.id, 'UPDATE', { purchaseId: existing.id }, nowIso);
          audit(sqlite, req.owner!.id, 'OFFLINE_PURCHASE_UPDATED', 'PURCHASE', existing.id);
        })
        .immediate();

      res.json({ message: 'Purchase entry updated locally (queued for sync).', offlineMode: true });
    })
  );

  router.patch(
    '/purchases/:id/payment-status',
    requireOfflineOwner,
    asyncHandler(async (req, res) => {
      const paymentStatus = String(req.body?.paymentStatus || 'PAID');
      const paidAmount = Number(req.body?.paidAmount ?? 0);
      const sqlite = getSqlite();
      const nowIso = new Date().toISOString();
      const existing = sqlite.prepare(`SELECT * FROM purchases WHERE id = ?`).get(req.params.id) as
        | Record<string, any>
        | undefined;
      if (!existing) throw new AppError(404, 'Purchase not found.', 'NOT_FOUND');

      const total = Number(existing.grand_total);
      const paid =
        paymentStatus === 'PAID'
          ? total
          : paymentStatus === 'UNPAID'
            ? 0
            : Math.min(total, Math.max(0, paidAmount));

      sqlite
        .transaction(() => {
          sqlite
            .prepare(
              `UPDATE purchases SET payment_status = ?, paid_amount = ?, sync_status = 'PENDING', updated_at = ? WHERE id = ?`
            )
            .run(paymentStatus, paid.toFixed(2), nowIso, existing.id);
          enqueueSync(sqlite, 'PURCHASE', existing.id, 'UPDATE', { purchaseId: existing.id }, nowIso);
        })
        .immediate();

      res.json({ purchase: { id: existing.id, paymentStatus, paidAmount: paid.toFixed(2) }, offlineMode: true });
    })
  );

  router.post(
    '/purchases/:id/cancel',
    requireOfflineOwner,
    asyncHandler(async (req, res) => {
      const sqlite = getSqlite();
      const nowIso = new Date().toISOString();

      sqlite
        .transaction(() => {
          const purchase = sqlite.prepare(`SELECT * FROM purchases WHERE id = ?`).get(req.params.id) as
            | Record<string, any>
            | undefined;
          if (!purchase) throw new AppError(404, 'Purchase not found.', 'NOT_FOUND');
          if (purchase.status === 'CANCELLED') {
            throw new AppError(400, 'Purchase is already cancelled.', 'ALREADY_CANCELLED');
          }

          const items = sqlite
            .prepare(`SELECT * FROM purchase_items WHERE purchase_id = ?`)
            .all(purchase.id) as Array<Record<string, any>>;

          for (const it of items) {
            const prod = sqlite
              .prepare(`SELECT id, name, current_stock FROM products WHERE id = ?`)
              .get(it.product_id) as { id: string; name: string; current_stock: number } | undefined;
            if (!prod) continue;
            const nextStock = prod.current_stock - Number(it.quantity);
            if (nextStock < 0) {
              throw new AppError(
                400,
                `Cannot cancel purchase because stock for "${prod.name}" has already been sold.`,
                'STOCK_ALREADY_CONSUMED'
              );
            }
            if (it.batch_id) {
              sqlite
                .prepare(
                  `UPDATE product_batches SET current_quantity = MAX(0, current_quantity - ?), updated_at = ? WHERE id = ?`
                )
                .run(Number(it.quantity), nowIso, it.batch_id);
            }
            sqlite
              .prepare(`UPDATE products SET current_stock = ?, updated_at = ? WHERE id = ?`)
              .run(nextStock, nowIso, prod.id);
            sqlite
              .prepare(
                `INSERT INTO stock_movements (
                   id, product_id, batch_id, movement_type, quantity_change, previous_stock, new_stock,
                   reference_type, reference_id, reason, sync_status, created_by, created_at
                 ) VALUES (?, ?, ?, 'PURCHASE_CANCEL', ?, ?, ?, 'PURCHASE', ?, ?, 'PENDING', ?, ?)`
              )
              .run(
                crypto.randomUUID(),
                prod.id,
                it.batch_id || null,
                -Number(it.quantity),
                prod.current_stock,
                nextStock,
                purchase.id,
                `Cancelled Offline Purchase #${purchase.purchase_invoice_number}`,
                req.owner!.id,
                nowIso
              );
          }

          sqlite
            .prepare(`UPDATE purchases SET status = 'CANCELLED', sync_status = 'PENDING', updated_at = ? WHERE id = ?`)
            .run(nowIso, purchase.id);
          enqueueSync(sqlite, 'PURCHASE_CANCEL', purchase.id, 'UPDATE', { purchaseId: purchase.id }, nowIso);
          audit(sqlite, req.owner!.id, 'OFFLINE_PURCHASE_CANCELLED', 'PURCHASE', purchase.id);
        })
        .immediate();

      res.json({ message: 'Purchase cancelled locally and stock reversed (queued for sync).', offlineMode: true });
    })
  );

  // ==========================================================================
  // 2. OFFLINE OPERATING EXPENSES FULL CRUD
  // ==========================================================================
  router.get('/reports/expenses', requireOfflineOwner, (req, res) => {
    const sqlite = getSqlite();
    const { fromDate, toDate } = parseDateRange(req.query);
    const rows = sqlite
      .prepare(
        `SELECT id, expense_date AS expenseDate, category, description, amount,
                payment_method AS paymentMethod, reference_number AS referenceNumber,
                created_at AS createdAt
         FROM expenses
         WHERE expense_date >= ? AND expense_date <= ?
         ORDER BY expense_date DESC, created_at DESC`
      )
      .all(fromDate, toDate) as Array<Record<string, any>>;
    const total = round2(rows.reduce((s, r) => s + Number(r.amount), 0));
    res.json({ fromDate, toDate, expenses: rows, total, offlineMode: true });
  });

  router.post(
    '/reports/expenses',
    requireOfflineOwner,
    asyncHandler(async (req, res) => {
      const d = expenseSchema.parse(req.body);
      const sqlite = getSqlite();
      const nowIso = new Date().toISOString();
      const id = crypto.randomUUID();
      const amt = round2(d.amount).toFixed(2);

      sqlite
        .transaction(() => {
          sqlite
            .prepare(
              `INSERT INTO expenses (
                 id, expense_date, category, description, amount, payment_method,
                 reference_number, sync_status, created_at, updated_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)`
            )
            .run(
              id,
              d.expenseDate,
              d.category,
              d.description || null,
              amt,
              d.paymentMethod,
              d.referenceNumber || null,
              nowIso,
              nowIso
            );
          enqueueSync(sqlite, 'EXPENSE', id, 'CREATE', { id, category: d.category, amount: amt }, nowIso);
          audit(sqlite, req.owner!.id, 'OFFLINE_EXPENSE_RECORDED', 'EXPENSE', id, {
            category: d.category,
            amount: amt,
          });
        })
        .immediate();

      res.status(201).json({
        message: 'Operating expense recorded locally (queued for sync).',
        expense: { id, ...d, amount: amt, createdAt: nowIso },
        offlineMode: true,
      });
    })
  );

  router.put(
    '/reports/expenses/:id',
    requireOfflineOwner,
    asyncHandler(async (req, res) => {
      const d = expenseSchema.parse(req.body);
      const sqlite = getSqlite();
      const nowIso = new Date().toISOString();
      const amt = round2(d.amount).toFixed(2);

      sqlite
        .transaction(() => {
          const existing = sqlite.prepare(`SELECT id FROM expenses WHERE id = ?`).get(req.params.id);
          if (!existing) throw new AppError(404, 'Expense not found.', 'EXPENSE_NOT_FOUND');

          sqlite
            .prepare(
              `UPDATE expenses SET
                 expense_date = ?, category = ?, description = ?, amount = ?,
                 payment_method = ?, reference_number = ?, sync_status = 'PENDING', updated_at = ?
               WHERE id = ?`
            )
            .run(
              d.expenseDate,
              d.category,
              d.description || null,
              amt,
              d.paymentMethod,
              d.referenceNumber || null,
              nowIso,
              req.params.id
            );
          enqueueSync(sqlite, 'EXPENSE', req.params.id, 'UPDATE', { id: req.params.id }, nowIso);
          audit(sqlite, req.owner!.id, 'OFFLINE_EXPENSE_UPDATED', 'EXPENSE', req.params.id);
        })
        .immediate();

      res.json({
        message: 'Operating expense updated locally (queued for sync).',
        expense: { id: req.params.id, ...d, amount: amt },
        offlineMode: true,
      });
    })
  );

  router.delete(
    '/reports/expenses/:id',
    requireOfflineOwner,
    asyncHandler(async (req, res) => {
      const sqlite = getSqlite();
      const nowIso = new Date().toISOString();

      sqlite
        .transaction(() => {
          const existing = sqlite.prepare(`SELECT id FROM expenses WHERE id = ?`).get(req.params.id);
          if (!existing) throw new AppError(404, 'Expense not found.', 'EXPENSE_NOT_FOUND');

          sqlite.prepare(`DELETE FROM expenses WHERE id = ?`).run(req.params.id);
          enqueueSync(sqlite, 'EXPENSE', req.params.id, 'DELETE', { id: req.params.id }, nowIso);
          audit(sqlite, req.owner!.id, 'OFFLINE_EXPENSE_DELETED', 'EXPENSE', req.params.id);
        })
        .immediate();

      res.json({ message: 'Expense deleted locally (queued for sync).', offlineMode: true });
    })
  );

  // ==========================================================================
  // 3. ALL 8 OFFLINE REPORTS (Date-Range Filters + CSV Export)
  // ==========================================================================
  router.get('/reports/sales', requireOfflineOwner, (req, res) => {
    const sqlite = getSqlite();
    const { fromDate, toDate } = parseDateRange(req.query);
    const groupBy = String(req.query.groupBy ?? 'monthly').toLowerCase();

    const rows = sqlite
      .prepare(
        `SELECT invoice_type, invoice_date, taxable_amount, total_tax, grand_total, paid_amount, balance_due
         FROM invoices
         WHERE status = 'FINALIZED' AND invoice_date >= ? AND invoice_date <= ?
         ORDER BY invoice_date ASC`
      )
      .all(fromDate, toDate) as Array<Record<string, any>>;

    const periodMap = new Map<
      string,
      {
        period: string;
        invoiceCount: number;
        creditNoteCount: number;
        taxableSales: number;
        totalTax: number;
        grossSales: number;
        creditNotes: number;
        netSales: number;
        collected: number;
        outstanding: number;
      }
    >();

    const getBucket = (dateStr: string) => {
      if (groupBy === 'daily') return dateStr;
      if (groupBy === 'annual') return dateStr.slice(0, 4);
      if (groupBy === 'weekly') {
        const d = new Date(`${dateStr}T00:00:00Z`);
        const day = d.getUTCDay() || 7;
        d.setUTCDate(d.getUTCDate() - day + 1);
        return `Wk ${d.toISOString().slice(0, 10)}`;
      }
      return dateStr.slice(0, 7);
    };

    for (const r of rows) {
      const bucket = getBucket(r.invoice_date);
      const entry = periodMap.get(bucket) ?? {
        period: bucket,
        invoiceCount: 0,
        creditNoteCount: 0,
        taxableSales: 0,
        totalTax: 0,
        grossSales: 0,
        creditNotes: 0,
        netSales: 0,
        collected: 0,
        outstanding: 0,
      };
      const isCn = r.invoice_type === 'CREDIT_NOTE';
      const sign = isCn ? -1 : 1;
      if (isCn) {
        entry.creditNoteCount += 1;
        entry.creditNotes = round2(entry.creditNotes + Number(r.grand_total));
      } else {
        entry.invoiceCount += 1;
        entry.grossSales = round2(entry.grossSales + Number(r.grand_total));
      }
      entry.taxableSales = round2(entry.taxableSales + sign * Number(r.taxable_amount));
      entry.totalTax = round2(entry.totalTax + sign * Number(r.total_tax));
      entry.netSales = round2(entry.grossSales - entry.creditNotes);
      entry.collected = round2(entry.collected + Number(r.paid_amount));
      entry.outstanding = round2(entry.outstanding + Number(r.balance_due));
      periodMap.set(bucket, entry);
    }

    const periods = Array.from(periodMap.values());
    const totals = periods.reduce(
      (acc, p) => ({
        invoiceCount: acc.invoiceCount + p.invoiceCount,
        creditNoteCount: acc.creditNoteCount + p.creditNoteCount,
        taxableSales: round2(acc.taxableSales + p.taxableSales),
        totalTax: round2(acc.totalTax + p.totalTax),
        grossSales: round2(acc.grossSales + p.grossSales),
        creditNotes: round2(acc.creditNotes + p.creditNotes),
        netSales: round2(acc.netSales + p.netSales),
        collected: round2(acc.collected + p.collected),
        outstanding: round2(acc.outstanding + p.outstanding),
      }),
      {
        invoiceCount: 0,
        creditNoteCount: 0,
        taxableSales: 0,
        totalTax: 0,
        grossSales: 0,
        creditNotes: 0,
        netSales: 0,
        collected: 0,
        outstanding: 0,
      }
    );

    if (req.query.format === 'csv') {
      const csv = toCsvString(
        ['Period', 'Invoices', 'Credit Notes', 'Taxable', 'GST', 'Gross Sales', 'Net Sales', 'Collected', 'Outstanding'],
        periods.map((p) => [
          p.period,
          p.invoiceCount,
          p.creditNoteCount,
          p.taxableSales.toFixed(2),
          p.totalTax.toFixed(2),
          p.grossSales.toFixed(2),
          p.netSales.toFixed(2),
          p.collected.toFixed(2),
          p.outstanding.toFixed(2),
        ])
      );
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="SIRI-Sales-Offline-${fromDate}.csv"`);
      res.send(csv);
      return;
    }

    res.json({ fromDate, toDate, groupBy, periods, totals, offlineMode: true });
  });

  router.get('/reports/gst-summary', requireOfflineOwner, (req, res) => {
    const sqlite = getSqlite();
    const { fromDate, toDate } = parseDateRange(req.query);

    const items = sqlite
      .prepare(
        `SELECT i.invoice_type, ii.hsn_sac_code, ii.gst_rate, ii.taxable_amount,
                ii.cgst_amount, ii.sgst_amount, ii.igst_amount, ii.quantity
         FROM invoice_items ii INNER JOIN invoices i ON ii.invoice_id = i.id
         WHERE i.status = 'FINALIZED' AND i.invoice_date >= ? AND i.invoice_date <= ?`
      )
      .all(fromDate, toDate) as Array<Record<string, any>>;

    const rateMap = new Map<string, any>();
    const hsnMap = new Map<string, any>();
    const outputGst = { taxable: 0, cgst: 0, sgst: 0, igst: 0, totalGst: 0 };

    for (const r of items) {
      const sign = r.invoice_type === 'CREDIT_NOTE' ? -1 : 1;
      const tax = sign * Number(r.taxable_amount);
      const cgst = sign * Number(r.cgst_amount);
      const sgst = sign * Number(r.sgst_amount);
      const igst = sign * Number(r.igst_amount);
      const tot = round2(cgst + sgst + igst);

      outputGst.taxable = round2(outputGst.taxable + tax);
      outputGst.cgst = round2(outputGst.cgst + cgst);
      outputGst.sgst = round2(outputGst.sgst + sgst);
      outputGst.igst = round2(outputGst.igst + igst);
      outputGst.totalGst = round2(outputGst.totalGst + tot);

      const rKey = String(Number(r.gst_rate));
      const re = rateMap.get(rKey) ?? { gstRate: Number(r.gst_rate), taxable: 0, cgst: 0, sgst: 0, igst: 0, totalGst: 0 };
      re.taxable = round2(re.taxable + tax);
      re.cgst = round2(re.cgst + cgst);
      re.sgst = round2(re.sgst + sgst);
      re.igst = round2(re.igst + igst);
      re.totalGst = round2(re.totalGst + tot);
      rateMap.set(rKey, re);

      const hKey = `${r.hsn_sac_code}::${rKey}`;
      const he = hsnMap.get(hKey) ?? {
        hsnSacCode: r.hsn_sac_code,
        gstRate: Number(r.gst_rate),
        qty: 0,
        taxable: 0,
        cgst: 0,
        sgst: 0,
        igst: 0,
        totalGst: 0,
      };
      he.qty += sign * Number(r.quantity);
      he.taxable = round2(he.taxable + tax);
      he.cgst = round2(he.cgst + cgst);
      he.sgst = round2(he.sgst + sgst);
      he.igst = round2(he.igst + igst);
      he.totalGst = round2(he.totalGst + tot);
      hsnMap.set(hKey, he);
    }

    const purchGst = sqlite
      .prepare(
        `SELECT COALESCE(SUM(CAST(taxable_amount AS REAL)), 0) AS taxable,
                COALESCE(SUM(CAST(cgst_amount AS REAL)), 0) AS cgst,
                COALESCE(SUM(CAST(sgst_amount AS REAL)), 0) AS sgst,
                COALESCE(SUM(CAST(igst_amount AS REAL)), 0) AS igst,
                COALESCE(SUM(CAST(total_tax AS REAL)), 0) AS totalGst
         FROM purchases
         WHERE status = 'CONFIRMED' AND purchase_date >= ? AND purchase_date <= ?`
      )
      .get(fromDate, toDate) as Record<string, number>;

    const inputGst = {
      taxable: round2(Number(purchGst?.taxable ?? 0)),
      cgst: round2(Number(purchGst?.cgst ?? 0)),
      sgst: round2(Number(purchGst?.sgst ?? 0)),
      igst: round2(Number(purchGst?.igst ?? 0)),
      totalGst: round2(Number(purchGst?.totalGst ?? 0)),
    };
    const netGstPayable = round2(outputGst.totalGst - inputGst.totalGst);
    const byRate = Array.from(rateMap.values()).sort((a, b) => a.gstRate - b.gstRate);
    const byHsn = Array.from(hsnMap.values()).sort((a, b) => a.hsnSacCode.localeCompare(b.hsnSacCode));

    if (req.query.format === 'csv') {
      const csv = toCsvString(
        ['HSN/SAC', 'GST Rate (%)', 'Qty', 'Taxable', 'CGST', 'SGST', 'IGST', 'Total GST'],
        byHsn.map((h) => [
          h.hsnSacCode,
          h.gstRate,
          h.qty,
          h.taxable.toFixed(2),
          h.cgst.toFixed(2),
          h.sgst.toFixed(2),
          h.igst.toFixed(2),
          h.totalGst.toFixed(2),
        ])
      );
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="SIRI-GST-Summary-Offline.csv"`);
      res.send(csv);
      return;
    }

    res.json({ fromDate, toDate, outputGst, inputGst, netGstPayable, byRate, byHsn, offlineMode: true });
  });

  router.get('/reports/product-sales', requireOfflineOwner, (req, res) => {
    const sqlite = getSqlite();
    const { fromDate, toDate } = parseDateRange(req.query);
    const rows = sqlite
      .prepare(
        `SELECT ii.product_id AS productId, ii.product_name AS productName, ii.part_number AS partNumber,
                ii.hsn_sac_code AS hsnSacCode,
                SUM(CASE WHEN i.invoice_type = 'CREDIT_NOTE' THEN -ii.quantity ELSE ii.quantity END) AS totalQty,
                SUM(CASE WHEN i.invoice_type = 'CREDIT_NOTE' THEN -CAST(ii.taxable_amount AS REAL) ELSE CAST(ii.taxable_amount AS REAL) END) AS taxableSales,
                SUM(CASE WHEN i.invoice_type = 'CREDIT_NOTE' THEN -CAST(ii.total_amount AS REAL) ELSE CAST(ii.total_amount AS REAL) END) AS totalSales,
                SUM(CASE WHEN i.invoice_type = 'CREDIT_NOTE' THEN -(ii.quantity * CAST(ii.purchase_cost_snapshot AS REAL)) ELSE (ii.quantity * CAST(ii.purchase_cost_snapshot AS REAL)) END) AS estimatedCost
         FROM invoice_items ii INNER JOIN invoices i ON ii.invoice_id = i.id
         WHERE i.status = 'FINALIZED' AND i.invoice_date >= ? AND i.invoice_date <= ?
         GROUP BY ii.product_id, ii.product_name, ii.part_number, ii.hsn_sac_code
         ORDER BY totalSales DESC`
      )
      .all(fromDate, toDate) as Array<Record<string, any>>;

    const productsList: Array<Record<string, any>> = rows.map((r) => {
      const taxableSales = round2(Number(r.taxableSales));
      const estimatedCost = round2(Number(r.estimatedCost));
      return {
        ...r,
        totalQty: Number(r.totalQty),
        taxableSales,
        totalSales: round2(Number(r.totalSales)),
        estimatedCost,
        estimatedMargin: round2(taxableSales - estimatedCost),
      };
    });

    if (req.query.format === 'csv') {
      const csv = toCsvString(
        ['Product', 'Part #', 'HSN', 'Qty Sold', 'Taxable Sales', 'Total Sales', 'Est. Margin'],
        productsList.map((p) => [
          p.productName,
          p.partNumber || '',
          p.hsnSacCode,
          p.totalQty,
          p.taxableSales.toFixed(2),
          p.totalSales.toFixed(2),
          p.estimatedMargin.toFixed(2),
        ])
      );
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="SIRI-Product-Sales-Offline.csv"');
      res.send(csv);
      return;
    }

    res.json({ fromDate, toDate, products: productsList, offlineMode: true });
  });

  router.get('/reports/customer-sales', requireOfflineOwner, (req, res) => {
    const sqlite = getSqlite();
    const { fromDate, toDate } = parseDateRange(req.query);
    const rows = sqlite
      .prepare(
        `SELECT customer_id AS customerId, buyer_name AS buyerName, hospital_name AS hospitalName,
                buyer_gstin AS buyerGstin,
                SUM(CASE WHEN invoice_type = 'TAX_INVOICE' THEN 1 ELSE 0 END) AS invoiceCount,
                SUM(CASE WHEN invoice_type = 'CREDIT_NOTE' THEN -CAST(taxable_amount AS REAL) ELSE CAST(taxable_amount AS REAL) END) AS taxableSales,
                SUM(CASE WHEN invoice_type = 'CREDIT_NOTE' THEN -CAST(total_tax AS REAL) ELSE CAST(total_tax AS REAL) END) AS totalTax,
                SUM(CASE WHEN invoice_type = 'CREDIT_NOTE' THEN -CAST(grand_total AS REAL) ELSE CAST(grand_total AS REAL) END) AS netSales,
                SUM(CAST(paid_amount AS REAL)) AS paidAmount,
                SUM(CAST(balance_due AS REAL)) AS balanceDue
         FROM invoices
         WHERE status = 'FINALIZED' AND invoice_date >= ? AND invoice_date <= ?
         GROUP BY customer_id, buyer_name, hospital_name, buyer_gstin
         ORDER BY netSales DESC`
      )
      .all(fromDate, toDate) as Array<Record<string, any>>;

    const customersList: Array<Record<string, any>> = rows.map((r) => ({
      ...r,
      invoiceCount: Number(r.invoiceCount),
      taxableSales: round2(Number(r.taxableSales)),
      totalTax: round2(Number(r.totalTax)),
      netSales: round2(Number(r.netSales)),
      paidAmount: round2(Number(r.paidAmount)),
      balanceDue: round2(Number(r.balanceDue)),
    }));

    if (req.query.format === 'csv') {
      const csv = toCsvString(
        ['Buyer', 'Hospital', 'GSTIN', 'Invoices', 'Taxable', 'GST', 'Net Sales', 'Paid', 'Due'],
        customersList.map((c) => [
          c.buyerName,
          c.hospitalName || '',
          c.buyerGstin || '',
          c.invoiceCount,
          c.taxableSales.toFixed(2),
          c.totalTax.toFixed(2),
          c.netSales.toFixed(2),
          c.paidAmount.toFixed(2),
          c.balanceDue.toFixed(2),
        ])
      );
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="SIRI-Customer-Sales-Offline.csv"');
      res.send(csv);
      return;
    }

    res.json({ fromDate, toDate, customers: customersList, offlineMode: true });
  });

  router.get('/reports/purchases', requireOfflineOwner, (req, res) => {
    const sqlite = getSqlite();
    const { fromDate, toDate } = parseDateRange(req.query);
    const rows = sqlite
      .prepare(
        `SELECT p.id, p.purchase_invoice_number AS purchaseInvoiceNumber, p.purchase_date AS purchaseDate,
                s.name AS supplierName, s.gstin AS supplierGstin, p.taxable_amount AS taxableAmount,
                p.total_tax AS totalTax, p.grand_total AS grandTotal, p.paid_amount AS paidAmount,
                p.payment_status AS paymentStatus
         FROM purchases p INNER JOIN suppliers s ON p.supplier_id = s.id
         WHERE p.status = 'CONFIRMED' AND p.purchase_date >= ? AND p.purchase_date <= ?
         ORDER BY p.purchase_date DESC`
      )
      .all(fromDate, toDate) as Array<Record<string, any>>;

    const supMap = new Map<string, any>();
    for (const r of rows) {
      const e = supMap.get(r.supplierName) ?? { supplierName: r.supplierName, count: 0, total: 0, paid: 0, due: 0 };
      e.count += 1;
      e.total = round2(e.total + Number(r.grandTotal));
      e.paid = round2(e.paid + Number(r.paidAmount));
      e.due = round2(Math.max(0, e.total - e.paid));
      supMap.set(r.supplierName, e);
    }

    const totals = {
      count: rows.length,
      taxable: round2(rows.reduce((s, r) => s + Number(r.taxableAmount), 0)),
      totalTax: round2(rows.reduce((s, r) => s + Number(r.totalTax), 0)),
      grandTotal: round2(rows.reduce((s, r) => s + Number(r.grandTotal), 0)),
      paid: round2(rows.reduce((s, r) => s + Number(r.paidAmount), 0)),
      due: round2(
        Math.max(
          0,
          rows.reduce((s, r) => s + Number(r.grandTotal) - Number(r.paidAmount), 0)
        )
      ),
    };

    if (req.query.format === 'csv') {
      const csv = toCsvString(
        ['Purchase Bill #', 'Date', 'Supplier', 'GSTIN', 'Taxable', 'GST', 'Total', 'Paid', 'Status'],
        rows.map((r) => [
          r.purchaseInvoiceNumber,
          r.purchaseDate,
          r.supplierName,
          r.supplierGstin || '',
          r.taxableAmount,
          r.totalTax,
          r.grandTotal,
          r.paidAmount,
          r.paymentStatus,
        ])
      );
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="SIRI-Purchases-Report-Offline.csv"');
      res.send(csv);
      return;
    }

    res.json({ fromDate, toDate, purchases: rows, bySupplier: Array.from(supMap.values()), totals, offlineMode: true });
  });

  router.get('/reports/payments', requireOfflineOwner, (req, res) => {
    const sqlite = getSqlite();
    const { fromDate, toDate } = parseDateRange(req.query);
    const rows = sqlite
      .prepare(
        `SELECT p.id, p.receipt_number AS receiptNumber, p.payment_date AS paymentDate,
                c.customer_name AS customerName, c.hospital_name AS hospitalName,
                p.amount, p.unallocated_amount AS unallocatedAmount,
                p.payment_method AS paymentMethod, p.reference_number AS referenceNumber, p.remarks
         FROM payments p INNER JOIN customers c ON p.customer_id = c.id
         WHERE p.status = 'COMPLETED' AND p.payment_date >= ? AND p.payment_date <= ?
         ORDER BY p.payment_date DESC`
      )
      .all(fromDate, toDate) as Array<Record<string, any>>;

    const methodMap = new Map<string, { method: string; count: number; total: number }>();
    for (const r of rows) {
      const m = methodMap.get(r.paymentMethod) ?? { method: r.paymentMethod, count: 0, total: 0 };
      m.count += 1;
      m.total = round2(m.total + Number(r.amount));
      methodMap.set(r.paymentMethod, m);
    }

    const outstandingCustomers = sqlite
      .prepare(
        `SELECT id, customer_name AS customerName, hospital_name AS hospitalName,
                mobile_number AS mobileNumber, outstanding_balance AS outstandingBalance
         FROM customers WHERE is_active = 1 AND CAST(outstanding_balance AS REAL) > 0.009
         ORDER BY CAST(outstanding_balance AS REAL) DESC`
      )
      .all() as Array<Record<string, any>>;

    const totalCollected = round2(rows.reduce((s, r) => s + Number(r.amount), 0));
    const totalOutstanding = round2(
      outstandingCustomers.reduce((s, c) => s + Number(c.outstandingBalance), 0)
    );

    if (req.query.format === 'csv') {
      const csv = toCsvString(
        ['Receipt #', 'Date', 'Customer', 'Hospital', 'Method', 'Reference', 'Amount', 'Unallocated'],
        rows.map((r) => [
          r.receiptNumber,
          r.paymentDate,
          r.customerName,
          r.hospitalName || '',
          r.paymentMethod,
          r.referenceNumber || '',
          r.amount,
          r.unallocatedAmount,
        ])
      );
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="SIRI-Payments-Report-Offline.csv"');
      res.send(csv);
      return;
    }

    res.json({
      fromDate,
      toDate,
      payments: rows,
      byMethod: Array.from(methodMap.values()),
      outstandingCustomers,
      summary: { collectionCount: rows.length, totalCollected, totalOutstanding },
      offlineMode: true,
    });
  });

  router.get('/reports/profit', requireOfflineOwner, (req, res) => {
    const sqlite = getSqlite();
    const { fromDate, toDate } = parseDateRange(req.query);

    const salesItems = sqlite
      .prepare(
        `SELECT i.invoice_type, ii.quantity, ii.taxable_amount, ii.total_amount, ii.purchase_cost_snapshot
         FROM invoice_items ii INNER JOIN invoices i ON ii.invoice_id = i.id
         WHERE i.status = 'FINALIZED' AND i.invoice_date >= ? AND i.invoice_date <= ?`
      )
      .all(fromDate, toDate) as Array<Record<string, any>>;

    let grossTaxableSales = 0;
    let creditNoteTaxable = 0;
    let totalBilledInclGst = 0;
    let estimatedCogs = 0;
    let itemsMissingCostCount = 0;

    for (const item of salesItems) {
      const sign = item.invoice_type === 'CREDIT_NOTE' ? -1 : 1;
      const taxable = Number(item.taxable_amount);
      const total = Number(item.total_amount);
      const unitCost = Number(item.purchase_cost_snapshot);
      if (item.invoice_type === 'CREDIT_NOTE') {
        creditNoteTaxable = round2(creditNoteTaxable + taxable);
      } else {
        grossTaxableSales = round2(grossTaxableSales + taxable);
      }
      if (unitCost <= 0 && item.invoice_type !== 'CREDIT_NOTE') itemsMissingCostCount += 1;
      totalBilledInclGst = round2(totalBilledInclGst + sign * total);
      estimatedCogs = round2(estimatedCogs + sign * round2(unitCost * Number(item.quantity)));
    }

    const netSalesRevenueExGst = round2(grossTaxableSales - creditNoteTaxable);
    const estimatedGrossMargin = round2(netSalesRevenueExGst - estimatedCogs);
    const grossMarginPercent =
      netSalesRevenueExGst > 0 ? round2((estimatedGrossMargin / netSalesRevenueExGst) * 100) : 0;

    const expenseRows = sqlite
      .prepare(
        `SELECT id, expense_date AS expenseDate, category, description, amount,
                payment_method AS paymentMethod, reference_number AS referenceNumber,
                created_at AS createdAt
         FROM expenses WHERE expense_date >= ? AND expense_date <= ?
         ORDER BY expense_date DESC`
      )
      .all(fromDate, toDate) as Array<Record<string, any>>;

    const catMap = new Map<string, { category: string; count: number; total: number }>();
    for (const e of expenseRows) {
      const c = catMap.get(e.category) ?? { category: e.category, count: 0, total: 0 };
      c.count += 1;
      c.total = round2(c.total + Number(e.amount));
      catMap.set(e.category, c);
    }

    const totalOperatingExpenses = round2(expenseRows.reduce((s, e) => s + Number(e.amount), 0));
    const estimatedNetProfit = round2(estimatedGrossMargin - totalOperatingExpenses);
    const netProfitPercent =
      netSalesRevenueExGst > 0 ? round2((estimatedNetProfit / netSalesRevenueExGst) * 100) : 0;

    const purchTotals = sqlite
      .prepare(
        `SELECT COALESCE(SUM(CAST(taxable_amount AS REAL)), 0) AS exGst,
                COALESCE(SUM(CAST(grand_total AS REAL)), 0) AS inclGst
         FROM purchases WHERE status = 'CONFIRMED' AND purchase_date >= ? AND purchase_date <= ?`
      )
      .get(fromDate, toDate) as { exGst: number; inclGst: number };

    if (req.query.format === 'csv') {
      const csv = toCsvString(
        ['Metric', 'Amount (INR)'],
        [
          ['Gross Taxable Sales (Ex-GST)', grossTaxableSales.toFixed(2)],
          ['Less: Credit Notes', creditNoteTaxable.toFixed(2)],
          ['Net Sales Revenue (Ex-GST)', netSalesRevenueExGst.toFixed(2)],
          ['Estimated COGS', estimatedCogs.toFixed(2)],
          ['Estimated Gross Margin', estimatedGrossMargin.toFixed(2)],
          ['Operating Expenses', totalOperatingExpenses.toFixed(2)],
          ['Estimated Net Profit', estimatedNetProfit.toFixed(2)],
        ]
      );
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="SIRI-Profit-Offline.csv"');
      res.send(csv);
      return;
    }

    res.json({
      fromDate,
      toDate,
      grossTaxableSales,
      creditNoteTaxable,
      netSalesRevenueExGst,
      totalBilledInclGst,
      estimatedCogs,
      estimatedGrossMargin,
      grossMarginPercent,
      totalOperatingExpenses,
      estimatedNetProfit,
      netProfitPercent,
      periodPurchasesExGst: round2(Number(purchTotals?.exGst ?? 0)),
      periodPurchasesInclGst: round2(Number(purchTotals?.inclGst ?? 0)),
      itemsMissingCostCount,
      expensesByCategory: Array.from(catMap.values()).sort((a, b) => b.total - a.total),
      expenses: expenseRows,
      offlineMode: true,
    });
  });

  router.get('/reports/inventory-valuation', requireOfflineOwner, (req, res) => {
    const sqlite = getSqlite();
    const isCsv = req.query.format === 'csv';
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const stockStatus = typeof req.query.stockStatus === 'string' ? req.query.stockStatus.trim() : '';
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(200, Math.max(10, Number(req.query.limit) || 50));
    const offset = (page - 1) * limit;

    const whereParts = ['p.is_active = 1'];
    const params: unknown[] = [];
    if (stockStatus === 'out') whereParts.push('p.current_stock <= 0');
    else if (stockStatus === 'low') whereParts.push('p.current_stock > 0 AND p.current_stock <= p.minimum_stock_level');
    else if (stockStatus === 'in_stock') whereParts.push('p.current_stock > p.minimum_stock_level');
    if (search) {
      const pat = `%${search}%`;
      whereParts.push('(p.name LIKE ? COLLATE NOCASE OR p.part_number LIKE ? COLLATE NOCASE)');
      params.push(pat, pat);
    }
    const whereSql = `WHERE ${whereParts.join(' AND ')}`;

    const agg = sqlite
      .prepare(
        `SELECT count(*) AS totalProducts,
                COALESCE(SUM(p.current_stock), 0) AS totalUnits,
                COALESCE(SUM(p.current_stock * CAST(p.purchase_price AS REAL)), 0) AS totalCostValue,
                COALESCE(SUM(p.current_stock * CAST(p.selling_price AS REAL)), 0) AS totalSellingValue,
                SUM(CASE WHEN p.current_stock > 0 AND p.current_stock <= p.minimum_stock_level THEN 1 ELSE 0 END) AS lowStockCount,
                SUM(CASE WHEN p.current_stock <= 0 THEN 1 ELSE 0 END) AS outOfStockCount
         FROM products p ${whereSql}`
      )
      .get(...params) as Record<string, number>;

    const limitSql = isCsv ? '' : 'LIMIT ? OFFSET ?';
    const queryParams = isCsv ? params : [...params, limit, offset];
    const rows = sqlite
      .prepare(
        `SELECT p.id, p.name, p.part_number AS partNumber, p.product_size AS productSize,
                p.material, p.unit, p.current_stock AS currentStock,
                p.minimum_stock_level AS minimumStockLevel, p.purchase_price AS purchasePrice,
                p.selling_price AS sellingPrice, c.name AS categoryName
         FROM products p LEFT JOIN product_categories c ON p.category_id = c.id
         ${whereSql}
         ORDER BY p.current_stock DESC, p.name ASC
         ${limitSql}`
      )
      .all(...queryParams) as Array<Record<string, any>>;

    const items: Array<Record<string, any>> = rows.map((r) => {
      const costValue = round2(Number(r.currentStock) * Number(r.purchasePrice));
      const sellingValue = round2(Number(r.currentStock) * Number(r.sellingPrice));
      return {
        ...r,
        costValue,
        sellingValue,
        potentialMargin: round2(sellingValue - costValue),
        stockStatus:
          Number(r.currentStock) <= 0
            ? 'OUT_OF_STOCK'
            : Number(r.currentStock) <= Number(r.minimumStockLevel)
              ? 'LOW_STOCK'
              : 'IN_STOCK',
      };
    });

    if (isCsv) {
      const csv = toCsvString(
        ['Product', 'Part #', 'Category', 'Stock', 'Purchase Price', 'Selling Price', 'Cost Valuation', 'Selling Valuation'],
        items.map((i) => [
          i.name,
          i.partNumber,
          i.categoryName || '',
          i.currentStock,
          i.purchasePrice,
          i.sellingPrice,
          i.costValue.toFixed(2),
          i.sellingValue.toFixed(2),
        ])
      );
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="SIRI-Inventory-Valuation-Offline.csv"');
      res.send(csv);
      return;
    }

    const total = Number(agg?.totalProducts ?? 0);
    const totalCostValue = round2(Number(agg?.totalCostValue ?? 0));
    const totalSellingValue = round2(Number(agg?.totalSellingValue ?? 0));
    res.json({
      items,
      summary: {
        totalProducts: total,
        totalUnits: Number(agg?.totalUnits ?? 0),
        totalCostValue,
        totalSellingValue,
        totalPotentialMargin: round2(totalSellingValue - totalCostValue),
        lowStockCount: Number(agg?.lowStockCount ?? 0),
        outOfStockCount: Number(agg?.outOfStockCount ?? 0),
      },
      pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
      offlineMode: true,
    });
  });
}
