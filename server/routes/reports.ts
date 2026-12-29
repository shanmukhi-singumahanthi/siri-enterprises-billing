import { Router } from 'express';
import { z } from 'zod';
import { and, desc, eq, gt, ilike, lte, or, sql } from 'drizzle-orm';
import { getDb } from '../db/index.js';
import {
  customers,
  expenses,
  invoiceItems,
  invoices,
  payments,
  productCategories,
  products,
  purchases,
  suppliers,
} from '../db/schema.js';
import { requireOwner } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { recordAuditLog } from '../utils/audit.js';
import { round2 } from '../utils/gst.js';
import { sanitizeCsvCell } from '../utils/csv.js';
import { excelExportRouter } from './excelExport.js';

export const reportsRouter = Router();
reportsRouter.use(requireOwner);
reportsRouter.use('/excel', excelExportRouter);

const createExpenseSchema = z.object({
  expenseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid expense date'),
  category: z.string().trim().min(2).max(100),
  description: z.string().trim().max(500).optional().or(z.literal('')),
  amount: z.coerce.number().positive('Amount must be greater than 0'),
  paymentMethod: z.enum(['CASH', 'UPI', 'BANK_TRANSFER', 'CHEQUE', 'OTHER']).default('CASH'),
  referenceNumber: z.string().trim().max(100).optional().or(z.literal('')),
});

function parseDateRange(query: Record<string, unknown>) {
  const today = new Date();
  const defaultTo = today.toISOString().slice(0, 10);
  const fyStartYear = today.getMonth() + 1 >= 4 ? today.getFullYear() : today.getFullYear() - 1;
  const defaultFrom = `${fyStartYear}-04-01`;

  const fromRaw = String(query.fromDate ?? '').trim();
  const toRaw = String(query.toDate ?? '').trim();
  const fromDate = /^\d{4}-\d{2}-\d{2}$/.test(fromRaw) ? fromRaw : defaultFrom;
  const toDate = /^\d{4}-\d{2}-\d{2}$/.test(toRaw) ? toRaw : defaultTo;

  return { fromDate, toDate };
}

function escapeCsvCell(val: unknown): string {
  const s = sanitizeCsvCell(val === null || val === undefined ? '' : String(val));
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function buildCsv(headers: string[], rows: Array<Array<unknown>>): string {
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const row of rows) {
    lines.push(row.map(escapeCsvCell).join(','));
  }
  return lines.join('\r\n');
}

// ============================================================================
// GET /api/reports/sales?fromDate=&toDate=&groupBy=daily|weekly|monthly|annual&format=csv
// ============================================================================
reportsRouter.get('/sales', async (req, res, next) => {
  try {
    const db = getDb();
    const { fromDate, toDate } = parseDateRange(req.query);
    const groupBy = String(req.query.groupBy ?? 'monthly').toLowerCase();

    const rows = await db
      .select({
        id: invoices.id,
        invoiceNumber: invoices.invoiceNumber,
        invoiceType: invoices.invoiceType,
        invoiceDate: invoices.invoiceDate,
        buyerName: invoices.buyerName,
        hospitalName: invoices.hospitalName,
        taxType: invoices.taxType,
        taxableAmount: invoices.taxableAmount,
        cgstAmount: invoices.cgstAmount,
        sgstAmount: invoices.sgstAmount,
        igstAmount: invoices.igstAmount,
        totalTax: invoices.totalTax,
        grandTotal: invoices.grandTotal,
        paidAmount: invoices.paidAmount,
        balanceDue: invoices.balanceDue,
      })
      .from(invoices)
      .where(
        and(
          eq(invoices.status, 'FINALIZED'),
          sql`${invoices.invoiceDate} >= ${fromDate}`,
          sql`${invoices.invoiceDate} <= ${toDate}`
        )
      )
      .orderBy(invoices.invoiceDate, invoices.invoiceNumber);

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

    const getBucket = (dateStr: string): string => {
      if (groupBy === 'daily') return dateStr;
      if (groupBy === 'annual') return dateStr.slice(0, 4);
      if (groupBy === 'weekly') {
        const d = new Date(`${dateStr}T00:00:00Z`);
        const day = d.getUTCDay();
        const diff = d.getUTCDate() - day + (day === 0 ? -6 : 1);
        const monday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), diff));
        return `Week of ${monday.toISOString().slice(0, 10)}`;
      }
      return dateStr.slice(0, 7); // monthly YYYY-MM
    };

    for (const r of rows) {
      const bucket = getBucket(r.invoiceDate);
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
      const taxable = Number(r.taxableAmount);
      const tax = Number(r.totalTax);
      const total = Number(r.grandTotal);
      if (r.invoiceType === 'CREDIT_NOTE') {
        entry.creditNoteCount += 1;
        entry.creditNotes = round2(entry.creditNotes + total);
        entry.taxableSales = round2(entry.taxableSales - taxable);
        entry.totalTax = round2(entry.totalTax - tax);
        entry.netSales = round2(entry.netSales - total);
      } else {
        entry.invoiceCount += 1;
        entry.grossSales = round2(entry.grossSales + total);
        entry.taxableSales = round2(entry.taxableSales + taxable);
        entry.totalTax = round2(entry.totalTax + tax);
        entry.netSales = round2(entry.netSales + total);
        entry.collected = round2(entry.collected + Number(r.paidAmount));
        entry.outstanding = round2(entry.outstanding + Number(r.balanceDue));
      }
      periodMap.set(bucket, entry);
    }

    const periods = Array.from(periodMap.values()).sort((a, b) => a.period.localeCompare(b.period));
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
      const csv = buildCsv(
        [
          'Period',
          'Invoices',
          'Credit Notes',
          'Taxable Sales (INR)',
          'Total GST (INR)',
          'Gross Sales (INR)',
          'Credit Note Value (INR)',
          'Net Sales (INR)',
          'Collected (INR)',
          'Outstanding (INR)',
        ],
        periods.map((p) => [
          p.period,
          p.invoiceCount,
          p.creditNoteCount,
          p.taxableSales.toFixed(2),
          p.totalTax.toFixed(2),
          p.grossSales.toFixed(2),
          p.creditNotes.toFixed(2),
          p.netSales.toFixed(2),
          p.collected.toFixed(2),
          p.outstanding.toFixed(2),
        ])
      );
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="SIRI-Sales-${groupBy}-${fromDate}-to-${toDate}.csv"`
      );
      res.send(csv);
      return;
    }

    res.json({ fromDate, toDate, groupBy, periods, totals });
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// GET /api/reports/gst-summary?fromDate=&toDate=&format=csv
// ============================================================================
reportsRouter.get('/gst-summary', async (req, res, next) => {
  try {
    const db = getDb();
    const { fromDate, toDate } = parseDateRange(req.query);

    const itemRows = await db
      .select({
        invoiceType: invoices.invoiceType,
        hsnSacCode: invoiceItems.hsnSacCode,
        gstRate: invoiceItems.gstRate,
        quantity: invoiceItems.quantity,
        taxableAmount: invoiceItems.taxableAmount,
        cgstAmount: invoiceItems.cgstAmount,
        sgstAmount: invoiceItems.sgstAmount,
        igstAmount: invoiceItems.igstAmount,
        totalAmount: invoiceItems.totalAmount,
      })
      .from(invoiceItems)
      .innerJoin(invoices, eq(invoiceItems.invoiceId, invoices.id))
      .where(
        and(
          eq(invoices.status, 'FINALIZED'),
          sql`${invoices.invoiceDate} >= ${fromDate}`,
          sql`${invoices.invoiceDate} <= ${toDate}`
        )
      );

    const rateMap = new Map<
      string,
      {
        gstRate: number;
        taxableValue: number;
        cgst: number;
        sgst: number;
        igst: number;
        totalTax: number;
        invoiceValue: number;
      }
    >();

    const hsnMap = new Map<
      string,
      {
        hsnSacCode: string;
        gstRate: number;
        totalQuantity: number;
        taxableValue: number;
        cgst: number;
        sgst: number;
        igst: number;
        totalTax: number;
      }
    >();

    for (const r of itemRows) {
      const sign = r.invoiceType === 'CREDIT_NOTE' ? -1 : 1;
      const rate = Number(r.gstRate);
      const taxable = sign * Number(r.taxableAmount);
      const cgst = sign * Number(r.cgstAmount);
      const sgst = sign * Number(r.sgstAmount);
      const igst = sign * Number(r.igstAmount);
      const total = sign * Number(r.totalAmount);

      const rateKey = rate.toFixed(2);
      const rateEntry = rateMap.get(rateKey) ?? {
        gstRate: rate,
        taxableValue: 0,
        cgst: 0,
        sgst: 0,
        igst: 0,
        totalTax: 0,
        invoiceValue: 0,
      };
      rateEntry.taxableValue = round2(rateEntry.taxableValue + taxable);
      rateEntry.cgst = round2(rateEntry.cgst + cgst);
      rateEntry.sgst = round2(rateEntry.sgst + sgst);
      rateEntry.igst = round2(rateEntry.igst + igst);
      rateEntry.totalTax = round2(rateEntry.totalTax + cgst + sgst + igst);
      rateEntry.invoiceValue = round2(rateEntry.invoiceValue + total);
      rateMap.set(rateKey, rateEntry);

      const hsnKey = `${r.hsnSacCode}|${rateKey}`;
      const hsnEntry = hsnMap.get(hsnKey) ?? {
        hsnSacCode: r.hsnSacCode,
        gstRate: rate,
        totalQuantity: 0,
        taxableValue: 0,
        cgst: 0,
        sgst: 0,
        igst: 0,
        totalTax: 0,
      };
      hsnEntry.totalQuantity += sign * r.quantity;
      hsnEntry.taxableValue = round2(hsnEntry.taxableValue + taxable);
      hsnEntry.cgst = round2(hsnEntry.cgst + cgst);
      hsnEntry.sgst = round2(hsnEntry.sgst + sgst);
      hsnEntry.igst = round2(hsnEntry.igst + igst);
      hsnEntry.totalTax = round2(hsnEntry.totalTax + cgst + sgst + igst);
      hsnMap.set(hsnKey, hsnEntry);
    }

    // Input Purchase GST (ITC)
    const purchaseRows = await db
      .select({
        taxableAmount: purchases.taxableAmount,
        cgstAmount: purchases.cgstAmount,
        sgstAmount: purchases.sgstAmount,
        igstAmount: purchases.igstAmount,
        totalTax: purchases.totalTax,
        grandTotal: purchases.grandTotal,
      })
      .from(purchases)
      .where(
        and(
          eq(purchases.status, 'CONFIRMED'),
          sql`${purchases.purchaseDate} >= ${fromDate}`,
          sql`${purchases.purchaseDate} <= ${toDate}`
        )
      );

    const inputGst = purchaseRows.reduce(
      (acc, p) => ({
        taxableValue: round2(acc.taxableValue + Number(p.taxableAmount)),
        cgst: round2(acc.cgst + Number(p.cgstAmount)),
        sgst: round2(acc.sgst + Number(p.sgstAmount)),
        igst: round2(acc.igst + Number(p.igstAmount)),
        totalTax: round2(acc.totalTax + Number(p.totalTax)),
        purchaseTotal: round2(acc.purchaseTotal + Number(p.grandTotal)),
      }),
      { taxableValue: 0, cgst: 0, sgst: 0, igst: 0, totalTax: 0, purchaseTotal: 0 }
    );

    const byRate = Array.from(rateMap.values()).sort((a, b) => a.gstRate - b.gstRate);
    const byHsn = Array.from(hsnMap.values()).sort((a, b) =>
      a.hsnSacCode.localeCompare(b.hsnSacCode)
    );
    const outputGst = byRate.reduce(
      (acc, r) => ({
        taxableValue: round2(acc.taxableValue + r.taxableValue),
        cgst: round2(acc.cgst + r.cgst),
        sgst: round2(acc.sgst + r.sgst),
        igst: round2(acc.igst + r.igst),
        totalTax: round2(acc.totalTax + r.totalTax),
        invoiceValue: round2(acc.invoiceValue + r.invoiceValue),
      }),
      { taxableValue: 0, cgst: 0, sgst: 0, igst: 0, totalTax: 0, invoiceValue: 0 }
    );

    const netGstPayable = round2(outputGst.totalTax - inputGst.totalTax);

    if (req.query.format === 'csv') {
      const csv = buildCsv(
        [
          'HSN/SAC',
          'GST Rate (%)',
          'Net Quantity',
          'Taxable Value (INR)',
          'CGST (INR)',
          'SGST (INR)',
          'IGST (INR)',
          'Total GST (INR)',
        ],
        byHsn.map((h) => [
          h.hsnSacCode,
          h.gstRate,
          h.totalQuantity,
          h.taxableValue.toFixed(2),
          h.cgst.toFixed(2),
          h.sgst.toFixed(2),
          h.igst.toFixed(2),
          h.totalTax.toFixed(2),
        ])
      );
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="SIRI-GST-HSN-Summary-${fromDate}-to-${toDate}.csv"`
      );
      res.send(csv);
      return;
    }

    res.json({ fromDate, toDate, outputGst, inputGst, netGstPayable, byRate, byHsn });
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// GET /api/reports/product-sales?fromDate=&toDate=&format=csv
// ============================================================================
reportsRouter.get('/product-sales', async (req, res, next) => {
  try {
    const db = getDb();
    const { fromDate, toDate } = parseDateRange(req.query);

    const rows = await db
      .select({
        invoiceType: invoices.invoiceType,
        productId: invoiceItems.productId,
        productName: invoiceItems.productName,
        partNumber: invoiceItems.partNumber,
        hsnSacCode: invoiceItems.hsnSacCode,
        quantity: invoiceItems.quantity,
        taxableAmount: invoiceItems.taxableAmount,
        totalAmount: invoiceItems.totalAmount,
        purchaseCostSnapshot: invoiceItems.purchaseCostSnapshot,
      })
      .from(invoiceItems)
      .innerJoin(invoices, eq(invoiceItems.invoiceId, invoices.id))
      .where(
        and(
          eq(invoices.status, 'FINALIZED'),
          sql`${invoices.invoiceDate} >= ${fromDate}`,
          sql`${invoices.invoiceDate} <= ${toDate}`
        )
      );

    const map = new Map<
      string,
      {
        productId: string | null;
        productName: string;
        partNumber: string;
        hsnSacCode: string;
        quantitySold: number;
        taxableRevenue: number;
        totalRevenue: number;
        estimatedCogs: number;
        estimatedGrossMargin: number;
      }
    >();

    for (const r of rows) {
      const sign = r.invoiceType === 'CREDIT_NOTE' ? -1 : 1;
      const key = r.productId ?? `${r.productName}|${r.partNumber ?? ''}`;
      const entry = map.get(key) ?? {
        productId: r.productId,
        productName: r.productName,
        partNumber: r.partNumber ?? '—',
        hsnSacCode: r.hsnSacCode,
        quantitySold: 0,
        taxableRevenue: 0,
        totalRevenue: 0,
        estimatedCogs: 0,
        estimatedGrossMargin: 0,
      };
      const qty = sign * r.quantity;
      const taxable = sign * Number(r.taxableAmount);
      const total = sign * Number(r.totalAmount);
      const cogs = sign * round2(Number(r.purchaseCostSnapshot) * r.quantity);

      entry.quantitySold += qty;
      entry.taxableRevenue = round2(entry.taxableRevenue + taxable);
      entry.totalRevenue = round2(entry.totalRevenue + total);
      entry.estimatedCogs = round2(entry.estimatedCogs + cogs);
      entry.estimatedGrossMargin = round2(entry.taxableRevenue - entry.estimatedCogs);
      map.set(key, entry);
    }

    const items = Array.from(map.values()).sort((a, b) => b.totalRevenue - a.totalRevenue);

    if (req.query.format === 'csv') {
      const csv = buildCsv(
        [
          'Product Name',
          'Part Number',
          'HSN/SAC',
          'Qty Sold',
          'Taxable Revenue (INR)',
          'Total Billed Incl. GST (INR)',
          'Estimated COGS (INR)',
          'Estimated Gross Margin (INR)',
        ],
        items.map((p) => [
          p.productName,
          p.partNumber,
          p.hsnSacCode,
          p.quantitySold,
          p.taxableRevenue.toFixed(2),
          p.totalRevenue.toFixed(2),
          p.estimatedCogs.toFixed(2),
          p.estimatedGrossMargin.toFixed(2),
        ])
      );
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="SIRI-Product-Sales-${fromDate}-to-${toDate}.csv"`
      );
      res.send(csv);
      return;
    }

    res.json({ fromDate, toDate, products: items });
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// GET /api/reports/customer-sales?fromDate=&toDate=&format=csv
// ============================================================================
reportsRouter.get('/customer-sales', async (req, res, next) => {
  try {
    const db = getDb();
    const { fromDate, toDate } = parseDateRange(req.query);

    const rows = await db
      .select({
        customerId: invoices.customerId,
        buyerName: invoices.buyerName,
        hospitalName: invoices.hospitalName,
        buyerGstin: invoices.buyerGstin,
        invoiceType: invoices.invoiceType,
        taxableAmount: invoices.taxableAmount,
        totalTax: invoices.totalTax,
        grandTotal: invoices.grandTotal,
        paidAmount: invoices.paidAmount,
        balanceDue: invoices.balanceDue,
      })
      .from(invoices)
      .where(
        and(
          eq(invoices.status, 'FINALIZED'),
          sql`${invoices.invoiceDate} >= ${fromDate}`,
          sql`${invoices.invoiceDate} <= ${toDate}`
        )
      );

    const map = new Map<
      string,
      {
        customerId: string | null;
        buyerName: string;
        hospitalName: string;
        buyerGstin: string;
        invoiceCount: number;
        taxableSales: number;
        totalTax: number;
        netSales: number;
        totalPaid: number;
        balanceDue: number;
      }
    >();

    for (const r of rows) {
      const sign = r.invoiceType === 'CREDIT_NOTE' ? -1 : 1;
      const key = r.customerId ?? r.buyerName;
      const entry = map.get(key) ?? {
        customerId: r.customerId,
        buyerName: r.buyerName,
        hospitalName: r.hospitalName ?? '—',
        buyerGstin: r.buyerGstin ?? '—',
        invoiceCount: 0,
        taxableSales: 0,
        totalTax: 0,
        netSales: 0,
        totalPaid: 0,
        balanceDue: 0,
      };
      if (r.invoiceType !== 'CREDIT_NOTE') {
        entry.invoiceCount += 1;
        entry.totalPaid = round2(entry.totalPaid + Number(r.paidAmount));
        entry.balanceDue = round2(entry.balanceDue + Number(r.balanceDue));
      }
      entry.taxableSales = round2(entry.taxableSales + sign * Number(r.taxableAmount));
      entry.totalTax = round2(entry.totalTax + sign * Number(r.totalTax));
      entry.netSales = round2(entry.netSales + sign * Number(r.grandTotal));
      map.set(key, entry);
    }

    const items = Array.from(map.values()).sort((a, b) => b.netSales - a.netSales);

    if (req.query.format === 'csv') {
      const csv = buildCsv(
        [
          'Customer / Buyer',
          'Hospital / Clinic',
          'GSTIN',
          'Invoices',
          'Taxable Sales (INR)',
          'Total GST (INR)',
          'Net Sales (INR)',
          'Paid (INR)',
          'Invoice Due (INR)',
        ],
        items.map((c) => [
          c.buyerName,
          c.hospitalName,
          c.buyerGstin,
          c.invoiceCount,
          c.taxableSales.toFixed(2),
          c.totalTax.toFixed(2),
          c.netSales.toFixed(2),
          c.totalPaid.toFixed(2),
          c.balanceDue.toFixed(2),
        ])
      );
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="SIRI-Customer-Sales-${fromDate}-to-${toDate}.csv"`
      );
      res.send(csv);
      return;
    }

    res.json({ fromDate, toDate, customers: items });
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// GET /api/reports/purchases?fromDate=&toDate=&format=csv
// ============================================================================
reportsRouter.get('/purchases', async (req, res, next) => {
  try {
    const db = getDb();
    const { fromDate, toDate } = parseDateRange(req.query);

    const rows = await db
      .select({
        id: purchases.id,
        purchaseInvoiceNumber: purchases.purchaseInvoiceNumber,
        purchaseDate: purchases.purchaseDate,
        supplierId: purchases.supplierId,
        supplierName: suppliers.name,
        supplierGstin: suppliers.gstin,
        taxableAmount: purchases.taxableAmount,
        cgstAmount: purchases.cgstAmount,
        sgstAmount: purchases.sgstAmount,
        igstAmount: purchases.igstAmount,
        totalTax: purchases.totalTax,
        grandTotal: purchases.grandTotal,
        paidAmount: purchases.paidAmount,
        paymentStatus: purchases.paymentStatus,
      })
      .from(purchases)
      .innerJoin(suppliers, eq(purchases.supplierId, suppliers.id))
      .where(
        and(
          eq(purchases.status, 'CONFIRMED'),
          sql`${purchases.purchaseDate} >= ${fromDate}`,
          sql`${purchases.purchaseDate} <= ${toDate}`
        )
      )
      .orderBy(desc(purchases.purchaseDate));

    const supplierMap = new Map<
      string,
      {
        supplierId: string;
        supplierName: string;
        supplierGstin: string;
        billCount: number;
        taxableTotal: number;
        gstTotal: number;
        grandTotal: number;
        paidTotal: number;
        pendingTotal: number;
      }
    >();

    for (const r of rows) {
      const entry = supplierMap.get(r.supplierId) ?? {
        supplierId: r.supplierId,
        supplierName: r.supplierName,
        supplierGstin: r.supplierGstin ?? '—',
        billCount: 0,
        taxableTotal: 0,
        gstTotal: 0,
        grandTotal: 0,
        paidTotal: 0,
        pendingTotal: 0,
      };
      entry.billCount += 1;
      entry.taxableTotal = round2(entry.taxableTotal + Number(r.taxableAmount));
      entry.gstTotal = round2(entry.gstTotal + Number(r.totalTax));
      entry.grandTotal = round2(entry.grandTotal + Number(r.grandTotal));
      entry.paidTotal = round2(entry.paidTotal + Number(r.paidAmount));
      entry.pendingTotal = round2(Math.max(0, entry.grandTotal - entry.paidTotal));
      supplierMap.set(r.supplierId, entry);
    }

    const bySupplier = Array.from(supplierMap.values()).sort((a, b) => b.grandTotal - a.grandTotal);
    const totals = bySupplier.reduce(
      (acc, s) => ({
        billCount: acc.billCount + s.billCount,
        taxableTotal: round2(acc.taxableTotal + s.taxableTotal),
        gstTotal: round2(acc.gstTotal + s.gstTotal),
        grandTotal: round2(acc.grandTotal + s.grandTotal),
        paidTotal: round2(acc.paidTotal + s.paidTotal),
        pendingTotal: round2(acc.pendingTotal + s.pendingTotal),
      }),
      { billCount: 0, taxableTotal: 0, gstTotal: 0, grandTotal: 0, paidTotal: 0, pendingTotal: 0 }
    );

    if (req.query.format === 'csv') {
      const csv = buildCsv(
        [
          'Purchase Invoice #',
          'Date',
          'Supplier',
          'Supplier GSTIN',
          'Taxable (INR)',
          'GST (INR)',
          'Total (INR)',
          'Paid (INR)',
          'Status',
        ],
        rows.map((r) => [
          r.purchaseInvoiceNumber,
          r.purchaseDate,
          r.supplierName,
          r.supplierGstin ?? '',
          r.taxableAmount,
          r.totalTax,
          r.grandTotal,
          r.paidAmount,
          r.paymentStatus,
        ])
      );
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="SIRI-Purchases-${fromDate}-to-${toDate}.csv"`
      );
      res.send(csv);
      return;
    }

    res.json({ fromDate, toDate, purchases: rows, bySupplier, totals });
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// GET /api/reports/payments?fromDate=&toDate=&format=csv
// ============================================================================
reportsRouter.get('/payments', async (req, res, next) => {
  try {
    const db = getDb();
    const { fromDate, toDate } = parseDateRange(req.query);

    const rows = await db
      .select({
        id: payments.id,
        receiptNumber: payments.receiptNumber,
        paymentDate: payments.paymentDate,
        customerName: customers.customerName,
        hospitalName: customers.hospitalName,
        amount: payments.amount,
        unallocatedAmount: payments.unallocatedAmount,
        paymentMethod: payments.paymentMethod,
        referenceNumber: payments.referenceNumber,
        remarks: payments.remarks,
      })
      .from(payments)
      .innerJoin(customers, eq(payments.customerId, customers.id))
      .where(
        and(
          eq(payments.status, 'COMPLETED'),
          sql`${payments.paymentDate} >= ${fromDate}`,
          sql`${payments.paymentDate} <= ${toDate}`
        )
      )
      .orderBy(desc(payments.paymentDate));

    const methodMap = new Map<string, { method: string; count: number; total: number }>();
    for (const r of rows) {
      const entry = methodMap.get(r.paymentMethod) ?? {
        method: r.paymentMethod,
        count: 0,
        total: 0,
      };
      entry.count += 1;
      entry.total = round2(entry.total + Number(r.amount));
      methodMap.set(r.paymentMethod, entry);
    }

    const outstandingCustomers = await db
      .select({
        id: customers.id,
        customerName: customers.customerName,
        hospitalName: customers.hospitalName,
        mobileNumber: customers.mobileNumber,
        outstandingBalance: customers.outstandingBalance,
      })
      .from(customers)
      .where(and(eq(customers.isActive, true), gt(customers.outstandingBalance, '0.00')))
      .orderBy(desc(customers.outstandingBalance));

    const totalCollected = round2(rows.reduce((s, r) => s + Number(r.amount), 0));
    const totalOutstanding = round2(
      outstandingCustomers.reduce((s, c) => s + Number(c.outstandingBalance), 0)
    );

    if (req.query.format === 'csv') {
      const csv = buildCsv(
        [
          'Receipt #',
          'Date',
          'Customer',
          'Hospital',
          'Method',
          'Reference #',
          'Amount (INR)',
          'Unallocated (INR)',
          'Remarks',
        ],
        rows.map((r) => [
          r.receiptNumber,
          r.paymentDate,
          r.customerName,
          r.hospitalName ?? '',
          r.paymentMethod,
          r.referenceNumber ?? '',
          r.amount,
          r.unallocatedAmount,
          r.remarks ?? '',
        ])
      );
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="SIRI-Payment-Collections-${fromDate}-to-${toDate}.csv"`
      );
      res.send(csv);
      return;
    }

    res.json({
      fromDate,
      toDate,
      payments: rows,
      byMethod: Array.from(methodMap.values()),
      outstandingCustomers,
      summary: {
        collectionCount: rows.length,
        totalCollected,
        totalOutstanding,
      },
    });
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// GET /api/reports/profit?fromDate=&toDate=&format=csv
// Explicitly separates Estimated Gross Margin vs Estimated Net Profit
// ============================================================================
reportsRouter.get('/profit', async (req, res, next) => {
  try {
    const db = getDb();
    const { fromDate, toDate } = parseDateRange(req.query);

    const salesItems = await db
      .select({
        invoiceType: invoices.invoiceType,
        quantity: invoiceItems.quantity,
        taxableAmount: invoiceItems.taxableAmount,
        totalAmount: invoiceItems.totalAmount,
        purchaseCostSnapshot: invoiceItems.purchaseCostSnapshot,
      })
      .from(invoiceItems)
      .innerJoin(invoices, eq(invoiceItems.invoiceId, invoices.id))
      .where(
        and(
          eq(invoices.status, 'FINALIZED'),
          sql`${invoices.invoiceDate} >= ${fromDate}`,
          sql`${invoices.invoiceDate} <= ${toDate}`
        )
      );

    let grossTaxableSales = 0;
    let creditNoteTaxable = 0;
    let totalBilledInclGst = 0;
    let estimatedCogs = 0;
    let itemsMissingCostCount = 0;

    for (const item of salesItems) {
      const sign = item.invoiceType === 'CREDIT_NOTE' ? -1 : 1;
      const taxable = Number(item.taxableAmount);
      const total = Number(item.totalAmount);
      const unitCost = Number(item.purchaseCostSnapshot);

      if (item.invoiceType === 'CREDIT_NOTE') {
        creditNoteTaxable = round2(creditNoteTaxable + taxable);
      } else {
        grossTaxableSales = round2(grossTaxableSales + taxable);
      }
      if (unitCost <= 0 && item.invoiceType !== 'CREDIT_NOTE') {
        itemsMissingCostCount += 1;
      }
      totalBilledInclGst = round2(totalBilledInclGst + sign * total);
      estimatedCogs = round2(estimatedCogs + sign * round2(unitCost * item.quantity));
    }

    const netSalesRevenueExGst = round2(grossTaxableSales - creditNoteTaxable);
    const estimatedGrossMargin = round2(netSalesRevenueExGst - estimatedCogs);
    const grossMarginPercent =
      netSalesRevenueExGst > 0 ? round2((estimatedGrossMargin / netSalesRevenueExGst) * 100) : 0;

    // Operating expenses in date range
    const expenseRows = await db
      .select()
      .from(expenses)
      .where(
        and(
          sql`${expenses.expenseDate} >= ${fromDate}`,
          sql`${expenses.expenseDate} <= ${toDate}`
        )
      )
      .orderBy(desc(expenses.expenseDate));

    const expenseByCatMap = new Map<string, { category: string; count: number; total: number }>();
    for (const e of expenseRows) {
      const entry = expenseByCatMap.get(e.category) ?? { category: e.category, count: 0, total: 0 };
      entry.count += 1;
      entry.total = round2(entry.total + Number(e.amount));
      expenseByCatMap.set(e.category, entry);
    }

    const totalOperatingExpenses = round2(
      expenseRows.reduce((s, e) => s + Number(e.amount), 0)
    );
    const estimatedNetProfit = round2(estimatedGrossMargin - totalOperatingExpenses);
    const netProfitPercent =
      netSalesRevenueExGst > 0 ? round2((estimatedNetProfit / netSalesRevenueExGst) * 100) : 0;

    // Also provide total confirmed purchase outflow during period (cash-flow context, distinct from COGS)
    const [purchaseTotals] = await db
      .select({
        totalPurchasesExGst: sql<string>`COALESCE(SUM(${purchases.taxableAmount}), 0)`,
        totalPurchasesInclGst: sql<string>`COALESCE(SUM(${purchases.grandTotal}), 0)`,
      })
      .from(purchases)
      .where(
        and(
          eq(purchases.status, 'CONFIRMED'),
          sql`${purchases.purchaseDate} >= ${fromDate}`,
          sql`${purchases.purchaseDate} <= ${toDate}`
        )
      );

    if (req.query.format === 'csv') {
      const csv = buildCsv(
        ['Metric', 'Amount (INR)', 'Notes'],
        [
          ['Gross Taxable Sales (Ex-GST)', grossTaxableSales.toFixed(2), 'Finalized Tax Invoices'],
          ['Less: Credit Notes (Ex-GST)', creditNoteTaxable.toFixed(2), 'Returns / Adjustments'],
          ['Net Sales Revenue (Ex-GST)', netSalesRevenueExGst.toFixed(2), 'GST excluded from P&L'],
          ['Less: Estimated COGS (Purchase Cost)', estimatedCogs.toFixed(2), 'Based on frozen purchase cost snapshot at billing'],
          ['ESTIMATED GROSS MARGIN', estimatedGrossMargin.toFixed(2), `${grossMarginPercent.toFixed(2)}% of Net Sales`],
          ['Less: Recorded Operating Expenses', totalOperatingExpenses.toFixed(2), `${expenseRows.length} expense entries`],
          ['ESTIMATED NET PROFIT', estimatedNetProfit.toFixed(2), `${netProfitPercent.toFixed(2)}% of Net Sales`],
        ]
      );
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="SIRI-Profit-Estimation-${fromDate}-to-${toDate}.csv"`
      );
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
      periodPurchasesExGst: round2(Number(purchaseTotals?.totalPurchasesExGst ?? 0)),
      periodPurchasesInclGst: round2(Number(purchaseTotals?.totalPurchasesInclGst ?? 0)),
      itemsMissingCostCount,
      expensesByCategory: Array.from(expenseByCatMap.values()).sort((a, b) => b.total - a.total),
      expenses: expenseRows,
    });
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// Operating Expenses CRUD (/api/reports/expenses)
// ============================================================================
reportsRouter.get('/expenses', async (req, res, next) => {
  try {
    const db = getDb();
    const { fromDate, toDate } = parseDateRange(req.query);
    const rows = await db
      .select()
      .from(expenses)
      .where(
        and(
          sql`${expenses.expenseDate} >= ${fromDate}`,
          sql`${expenses.expenseDate} <= ${toDate}`
        )
      )
      .orderBy(desc(expenses.expenseDate), desc(expenses.createdAt));

    const total = round2(rows.reduce((s, r) => s + Number(r.amount), 0));
    res.json({ fromDate, toDate, expenses: rows, total });
  } catch (err) {
    next(err);
  }
});

reportsRouter.post('/expenses', async (req, res, next) => {
  try {
    const db = getDb();
    const parsed = createExpenseSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        'Invalid expense details.',
        'VALIDATION_ERROR',
        parsed.error.flatten().fieldErrors
      );
    }

    const d = parsed.data;
    const [created] = await db
      .insert(expenses)
      .values({
        expenseDate: d.expenseDate,
        category: d.category,
        description: d.description || null,
        amount: round2(d.amount).toFixed(2),
        paymentMethod: d.paymentMethod,
        referenceNumber: d.referenceNumber || null,
        createdBy: req.owner!.id,
      })
      .returning();

    await recordAuditLog({
      userId: req.owner!.id,
      action: 'EXPENSE_RECORDED',
      entityType: 'expense',
      entityId: created.id,
      details: { category: created.category, amount: created.amount, date: created.expenseDate },
      req,
    });

    res.status(201).json({ message: 'Operating expense recorded.', expense: created });
  } catch (err) {
    next(err);
  }
});

reportsRouter.put('/expenses/:id', async (req, res, next) => {
  try {
    const db = getDb();
    const parsed = createExpenseSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        'Invalid expense details.',
        'VALIDATION_ERROR',
        parsed.error.flatten().fieldErrors
      );
    }

    const d = parsed.data;
    const [updated] = await db
      .update(expenses)
      .set({
        expenseDate: d.expenseDate,
        category: d.category,
        description: d.description || null,
        amount: round2(d.amount).toFixed(2),
        paymentMethod: d.paymentMethod,
        referenceNumber: d.referenceNumber || null,
        updatedAt: new Date(),
      })
      .where(eq(expenses.id, req.params.id))
      .returning();

    if (!updated) {
      throw new AppError(404, 'Expense not found.', 'EXPENSE_NOT_FOUND');
    }

    await recordAuditLog({
      userId: req.owner!.id,
      action: 'EXPENSE_UPDATED',
      entityType: 'expense',
      entityId: updated.id,
      details: { category: updated.category, amount: updated.amount, date: updated.expenseDate },
      req,
    });

    res.json({ message: 'Operating expense updated.', expense: updated });
  } catch (err) {
    next(err);
  }
});

reportsRouter.delete('/expenses/:id', async (req, res, next) => {
  try {
    const db = getDb();
    const [deleted] = await db
      .delete(expenses)
      .where(eq(expenses.id, req.params.id))
      .returning();

    if (!deleted) {
      throw new AppError(404, 'Expense not found.', 'EXPENSE_NOT_FOUND');
    }

    await recordAuditLog({
      userId: req.owner!.id,
      action: 'EXPENSE_DELETED',
      entityType: 'expense',
      entityId: deleted.id,
      details: { category: deleted.category, amount: deleted.amount },
      req,
    });

    res.json({ message: 'Expense deleted.' });
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// GET /api/reports/inventory-valuation?page=1&limit=50&search=&stockStatus=&format=csv
// SQL-aggregated full valuation + paginated UI rows (prevents 4MB+ payload on 9,556 SKUs)
// ============================================================================
reportsRouter.get('/inventory-valuation', async (req, res, next) => {
  try {
    const db = getDb();
    const isCsv = req.query.format === 'csv';
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const stockStatusFilter =
      typeof req.query.stockStatus === 'string' ? req.query.stockStatus.trim() : '';
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(200, Math.max(10, Number(req.query.limit) || 50));
    const offset = (page - 1) * limit;

    const conditions = [eq(products.isActive, true)];
    if (search) {
      const pattern = `%${search}%`;
      conditions.push(
        or(
          ilike(products.name, pattern),
          ilike(products.partNumber, pattern),
          ilike(products.hsnSacCode, pattern)
        )!
      );
    }
    if (stockStatusFilter === 'out') {
      conditions.push(lte(products.currentStock, 0));
    } else if (stockStatusFilter === 'low') {
      conditions.push(
        and(
          gt(products.currentStock, 0),
          sql`${products.currentStock} <= ${products.minimumStockLevel}`
        )!
      );
    } else if (stockStatusFilter === 'in_stock') {
      conditions.push(sql`${products.currentStock} > ${products.minimumStockLevel}`);
    }

    const whereClause = and(...conditions);

    if (isCsv) {
      const rows = await db
        .select({
          name: products.name,
          partNumber: products.partNumber,
          material: products.material,
          productSize: products.productSize,
          hsnSacCode: products.hsnSacCode,
          categoryName: productCategories.name,
          unit: products.unit,
          currentStock: products.currentStock,
          minimumStockLevel: products.minimumStockLevel,
          purchasePrice: products.purchasePrice,
          sellingPrice: products.sellingPrice,
        })
        .from(products)
        .leftJoin(productCategories, eq(products.categoryId, productCategories.id))
        .where(whereClause)
        .orderBy(products.name);

      const csv = buildCsv(
        [
          'Product Name',
          'Part Number',
          'Category',
          'Material',
          'Size',
          'HSN/SAC',
          'Current Stock',
          'Min Stock',
          'Unit',
          'Purchase Price (INR)',
          'Selling Price (INR)',
          'Cost Valuation (INR)',
          'Selling Valuation (INR)',
          'Status',
        ],
        rows.map((p) => {
          const costValue = round2(p.currentStock * Number(p.purchasePrice));
          const sellingValue = round2(p.currentStock * Number(p.sellingPrice));
          const st =
            p.currentStock <= 0
              ? 'OUT_OF_STOCK'
              : p.currentStock <= p.minimumStockLevel
                ? 'LOW_STOCK'
                : 'IN_STOCK';
          return [
            p.name,
            p.partNumber ?? '',
            p.categoryName ?? 'Uncategorized',
            p.material ?? '',
            p.productSize ?? '',
            p.hsnSacCode,
            p.currentStock,
            p.minimumStockLevel,
            p.unit,
            p.purchasePrice,
            p.sellingPrice,
            costValue.toFixed(2),
            sellingValue.toFixed(2),
            st,
          ];
        })
      );
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="SIRI-Inventory-Valuation-${new Date().toISOString().slice(0, 10)}.csv"`
      );
      res.send(csv);
      return;
    }

    const [summaryRows, rows] = await Promise.all([
      db
        .select({
          totalProducts: sql<number>`count(*)::int`,
          totalUnits: sql<number>`coalesce(sum(${products.currentStock}), 0)::int`,
          totalCostValue: sql<string>`coalesce(sum(${products.currentStock} * ${products.purchasePrice}), 0)::numeric(14,2)::text`,
          totalSellingValue: sql<string>`coalesce(sum(${products.currentStock} * ${products.sellingPrice}), 0)::numeric(14,2)::text`,
          lowStockCount: sql<number>`count(*) filter (where ${products.currentStock} > 0 and ${products.currentStock} <= ${products.minimumStockLevel})::int`,
          outOfStockCount: sql<number>`count(*) filter (where ${products.currentStock} <= 0)::int`,
        })
        .from(products)
        .where(whereClause),

      db
        .select({
          id: products.id,
          name: products.name,
          partNumber: products.partNumber,
          material: products.material,
          productSize: products.productSize,
          hsnSacCode: products.hsnSacCode,
          categoryName: productCategories.name,
          unit: products.unit,
          currentStock: products.currentStock,
          minimumStockLevel: products.minimumStockLevel,
          purchasePrice: products.purchasePrice,
          sellingPrice: products.sellingPrice,
          gstRate: products.gstRate,
        })
        .from(products)
        .leftJoin(productCategories, eq(products.categoryId, productCategories.id))
        .where(whereClause)
        .orderBy(desc(products.currentStock), products.name)
        .limit(limit)
        .offset(offset),
    ]);

    const agg = summaryRows[0];
    const totalCostValue = round2(Number(agg?.totalCostValue ?? 0));
    const totalSellingValue = round2(Number(agg?.totalSellingValue ?? 0));
    const total = agg?.totalProducts ?? 0;

    const items = rows.map((p) => {
      const costValue = round2(p.currentStock * Number(p.purchasePrice));
      const sellingValue = round2(p.currentStock * Number(p.sellingPrice));
      const potentialMargin = round2(sellingValue - costValue);
      const stockStatus =
        p.currentStock <= 0
          ? 'OUT_OF_STOCK'
          : p.currentStock <= p.minimumStockLevel
            ? 'LOW_STOCK'
            : 'IN_STOCK';
      return {
        ...p,
        categoryName: p.categoryName ?? 'Uncategorized',
        costValue,
        sellingValue,
        potentialMargin,
        stockStatus,
      };
    });

    res.json({
      items,
      summary: {
        totalProducts: total,
        totalUnits: agg?.totalUnits ?? 0,
        totalCostValue,
        totalSellingValue,
        totalPotentialMargin: round2(totalSellingValue - totalCostValue),
        lowStockCount: agg?.lowStockCount ?? 0,
        outOfStockCount: agg?.outOfStockCount ?? 0,
      },
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    });
  } catch (err) {
    next(err);
  }
});
