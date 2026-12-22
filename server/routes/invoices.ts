import { Router } from 'express';
import { and, asc, desc, eq, gte, ilike, lte, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb, type Database } from '../db/index.js';
import {
  companySettings,
  customers,
  invoiceItems,
  invoices,
  paymentAllocations,
  payments,
  productBatches,
  products,
  stockMovements,
} from '../db/schema.js';
import { requireOwner } from '../middleware/auth.js';
import { AppError, asyncHandler } from '../middleware/errorHandler.js';
import { recordAuditLog } from '../utils/audit.js';
import { toCsvString } from '../utils/csv.js';
import {
  calculateInvoiceTotals,
  formatInvoiceNumber,
  round2,
} from '../utils/gst.js';
import { SIRI_COMPANY_DEFAULTS } from '../../shared/types.js';

export const invoicesRouter = Router();

invoicesRouter.use(requireOwner);

const invoiceItemInputSchema = z.object({
  productId: z.string().uuid().nullable().optional(),
  batchId: z.string().uuid().nullable().optional(),
  productName: z.string().trim().min(1, 'Item description is required').max(255),
  description: z.string().trim().max(500).nullable().optional(),
  hsnSacCode: z.string().trim().min(2, 'HSN/SAC code is required').max(20),
  partNumber: z.string().trim().max(100).nullable().optional(),
  productSize: z.string().trim().max(80).nullable().optional(),
  batchNumber: z.string().trim().max(100).nullable().optional(),
  unit: z.string().trim().min(1).max(30).default('Nos'),
  quantity: z.coerce.number().int().min(1, 'Quantity must be at least 1'),
  rate: z.coerce.number().min(0, 'Rate must be 0 or greater'),
  discountPercent: z.coerce.number().min(0).max(100).default(0),
  discountAmount: z.coerce.number().min(0).default(0),
  gstRate: z.coerce.number().min(0).max(28),
});

const invoicePayloadSchema = z.object({
  status: z.enum(['DRAFT', 'FINALIZED']).default('FINALIZED'),
  invoiceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid invoice date (YYYY-MM-DD)'),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal('')).nullable().optional(),
  deliveryNoteNumber: z.string().trim().max(80).nullable().optional(),
  referenceNumber: z.string().trim().max(80).nullable().optional(),
  referenceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal('')).nullable().optional(),
  buyersOrderNumber: z.string().trim().max(80).nullable().optional(),
  buyersOrderDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal('')).nullable().optional(),
  dispatchDocNumber: z.string().trim().max(80).nullable().optional(),
  dispatchThrough: z.string().trim().max(120).nullable().optional(),
  destination: z.string().trim().max(150).nullable().optional(),
  termsOfDelivery: z.string().trim().max(255).nullable().optional(),
  paymentTerms: z.string().trim().max(120).nullable().optional(),
  customerId: z.string().uuid().nullable().optional(),
  saveAsNewCustomer: z.boolean().default(false),
  buyerName: z.string().trim().min(2, 'Buyer / Customer name is required').max(200),
  hospitalName: z.string().trim().max(200).nullable().optional(),
  doctorName: z.string().trim().max(150).nullable().optional(),
  buyerPhone: z.string().trim().max(30).nullable().optional(),
  buyerEmail: z.string().trim().email().max(255).or(z.literal('')).nullable().optional(),
  buyerGstin: z.string().trim().toUpperCase().max(15).nullable().optional(),
  billingAddress: z.string().trim().max(1000).nullable().optional(),
  shippingAddress: z.string().trim().max(1000).nullable().optional(),
  placeOfSupplyState: z.string().trim().min(2).max(100).default('Andhra Pradesh'),
  placeOfSupplyStateCode: z.string().trim().min(1).max(5).default('37'),
  notes: z.string().trim().max(1500).nullable().optional(),
  allowNegativeStockOverride: z.boolean().default(false),
  items: z.array(invoiceItemInputSchema).min(1, 'At least one product line is required'),
});

const cancelSchema = z.object({
  reason: z.string().trim().min(3, 'Cancellation reason is required').max(500),
});

const creditNoteSchema = z.object({
  reason: z.string().trim().min(3, 'Reason for credit note is required').max(500),
  restoreStock: z.boolean().default(true),
  items: z.array(invoiceItemInputSchema).min(1),
});

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

async function getNextInvoiceNumber(tx: Tx, invoiceDate: string, prefixOverride?: string) {
  let [settings] = await tx.select().from(companySettings).limit(1);
  if (!settings) {
    [settings] = await tx
      .insert(companySettings)
      .values({ addressLine1: SIRI_COMPANY_DEFAULTS.addressLine1 })
      .returning();
  }

  // Atomically reserve and increment sequence
  const [updated] = await tx
    .update(companySettings)
    .set({
      nextInvoiceSequence: sql`${companySettings.nextInvoiceSequence} + 1`,
      updatedAt: new Date(),
    })
    .where(eq(companySettings.id, settings.id))
    .returning();

  const seqUsed = updated.nextInvoiceSequence - 1;
  const prefix = prefixOverride || settings.invoicePrefix || 'SE';
  const format = prefixOverride ? `${prefix}/{FY}/{SEQ}` : settings.invoiceNumberFormat;
  const invoiceNumber = formatInvoiceNumber(format, prefix, seqUsed, invoiceDate);

  return { invoiceNumber, settings };
}

async function deductStockForInvoice(
  tx: Tx,
  invoiceId: string,
  invoiceNumber: string,
  items: Array<{
    productId: string | null;
    batchId: string | null;
    productName: string;
    quantity: number;
  }>,
  allowNegativeOverride: boolean,
  userId: string
) {
  for (const item of items) {
    if (!item.productId) continue;

    const [prod] = await tx
      .select()
      .from(products)
      .where(eq(products.id, item.productId))
      .limit(1);

    if (!prod) continue;

    const previousStock = prod.currentStock;
    const newStock = previousStock - item.quantity;

    if (newStock < 0 && !allowNegativeOverride) {
      throw new AppError(
        400,
        `Insufficient stock for "${prod.name}" (Part: ${prod.partNumber}). Available: ${previousStock}, Requested: ${item.quantity}.`,
        'INSUFFICIENT_STOCK'
      );
    }

    if (item.batchId) {
      const [batch] = await tx
        .select()
        .from(productBatches)
        .where(eq(productBatches.id, item.batchId))
        .limit(1);

      if (batch) {
        const newBatchQty = batch.currentQuantity - item.quantity;
        if (newBatchQty < 0 && !allowNegativeOverride) {
          throw new AppError(
            400,
            `Insufficient stock in batch "${batch.batchNumber}" for "${prod.name}". Available: ${batch.currentQuantity}, Requested: ${item.quantity}.`,
            'INSUFFICIENT_BATCH_STOCK'
          );
        }
        await tx
          .update(productBatches)
          .set({ currentQuantity: newBatchQty, updatedAt: new Date() })
          .where(eq(productBatches.id, batch.id));
      }
    }

    await tx
      .update(products)
      .set({ currentStock: newStock, updatedAt: new Date() })
      .where(eq(products.id, prod.id));

    await tx.insert(stockMovements).values({
      productId: prod.id,
      batchId: item.batchId || null,
      movementType: 'SALE',
      quantityChange: -item.quantity,
      previousStock,
      newStock,
      referenceType: 'INVOICE',
      referenceId: invoiceId,
      reason: `Sold via GST Invoice ${invoiceNumber}`,
      allowNegativeOverride: newStock < 0 && allowNegativeOverride,
      createdBy: userId,
    });
  }
}

async function restoreStockForInvoice(
  tx: Tx,
  invoiceId: string,
  invoiceNumber: string,
  items: Array<{
    productId: string | null;
    batchId: string | null;
    quantity: number;
  }>,
  movementType: 'INVOICE_CANCEL' | 'SALE_RETURN',
  reason: string,
  userId: string
) {
  for (const item of items) {
    if (!item.productId) continue;

    const [prod] = await tx
      .select()
      .from(products)
      .where(eq(products.id, item.productId))
      .limit(1);

    if (!prod) continue;

    const previousStock = prod.currentStock;
    const newStock = previousStock + item.quantity;

    if (item.batchId) {
      const [batch] = await tx
        .select()
        .from(productBatches)
        .where(eq(productBatches.id, item.batchId))
        .limit(1);

      if (batch) {
        await tx
          .update(productBatches)
          .set({
            currentQuantity: batch.currentQuantity + item.quantity,
            updatedAt: new Date(),
          })
          .where(eq(productBatches.id, batch.id));
      }
    }

    await tx
      .update(products)
      .set({ currentStock: newStock, updatedAt: new Date() })
      .where(eq(products.id, prod.id));

    await tx.insert(stockMovements).values({
      productId: prod.id,
      batchId: item.batchId || null,
      movementType,
      quantityChange: item.quantity,
      previousStock,
      newStock,
      referenceType: 'INVOICE',
      referenceId: invoiceId,
      reason: `${reason} (${invoiceNumber})`,
      createdBy: userId,
    });
  }
}

function computeEffectivePaymentStatus(inv: {
  status: string;
  paymentStatus: string;
  dueDate: string | null;
  balanceDue: string;
}): string {
  if (inv.status !== 'FINALIZED') return inv.paymentStatus;
  if (Number(inv.balanceDue) <= 0) return 'PAID';
  const today = new Date().toISOString().slice(0, 10);
  if (inv.dueDate && inv.dueDate < today) {
    return 'OVERDUE';
  }
  return inv.paymentStatus;
}

/**
 * GET /api/invoices
 */
invoicesRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const db = getDb();
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';
    const paymentStatus =
      typeof req.query.paymentStatus === 'string' ? req.query.paymentStatus.trim() : '';
    const customerId = typeof req.query.customerId === 'string' ? req.query.customerId.trim() : '';
    const fromDate = typeof req.query.fromDate === 'string' ? req.query.fromDate.trim() : '';
    const toDate = typeof req.query.toDate === 'string' ? req.query.toDate.trim() : '';

    const conditions = [];
    if (status) conditions.push(eq(invoices.status, status));
    if (customerId) conditions.push(eq(invoices.customerId, customerId));
    if (fromDate) conditions.push(gte(invoices.invoiceDate, fromDate));
    if (toDate) conditions.push(lte(invoices.invoiceDate, toDate));
    if (search) {
      const pattern = `%${search}%`;
      conditions.push(
        or(
          ilike(invoices.invoiceNumber, pattern),
          ilike(invoices.buyerName, pattern),
          ilike(invoices.hospitalName, pattern),
          ilike(invoices.doctorName, pattern),
          ilike(invoices.buyerGstin, pattern)
        )!
      );
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(200, Math.max(10, Number(req.query.limit) || 100));
    const offset = (page - 1) * limit;

    const [rows, countRows] = await Promise.all([
      db
        .select()
        .from(invoices)
        .where(whereClause)
        .orderBy(desc(invoices.invoiceDate), desc(invoices.createdAt))
        .limit(limit)
        .offset(offset),
      db
        .select({ total: sql<number>`count(*)::int` })
        .from(invoices)
        .where(whereClause),
    ]);

    let enriched = rows.map((inv) => ({
      ...inv,
      effectivePaymentStatus: computeEffectivePaymentStatus(inv),
    }));

    if (paymentStatus) {
      enriched = enriched.filter((inv) => inv.effectivePaymentStatus === paymentStatus);
    }

    const total = countRows[0]?.total ?? enriched.length;

    res.json({
      invoices: enriched,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    });
  })
);

/**
 * GET /api/invoices/export
 * CSV export of invoice register.
 */
invoicesRouter.get(
  '/export',
  asyncHandler(async (_req, res) => {
    const db = getDb();
    const rows = await db
      .select()
      .from(invoices)
      .orderBy(desc(invoices.invoiceDate), desc(invoices.createdAt));

    const csv = toCsvString(
      [
        'Invoice #',
        'Type',
        'Date',
        'Due Date',
        'Buyer Name',
        'Hospital',
        'Doctor',
        'GSTIN',
        'Tax Type',
        'Taxable (INR)',
        'CGST (INR)',
        'SGST (INR)',
        'IGST (INR)',
        'Grand Total (INR)',
        'Paid (INR)',
        'Balance Due (INR)',
        'Status',
        'Payment Status',
      ],
      rows.map((i) => [
        i.invoiceNumber,
        i.invoiceType,
        i.invoiceDate,
        i.dueDate || '',
        i.buyerName,
        i.hospitalName || '',
        i.doctorName || '',
        i.buyerGstin || '',
        i.taxType,
        i.taxableAmount,
        i.cgstAmount,
        i.sgstAmount,
        i.igstAmount,
        i.grandTotal,
        i.paidAmount,
        i.balanceDue,
        i.status,
        computeEffectivePaymentStatus(i),
      ])
    );

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="siri-invoices-${new Date().toISOString().slice(0, 10)}.csv"`
    );
    res.send(csv);
  })
);

/**
 * GET /api/invoices/:id
 */
invoicesRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const db = getDb();
    const [invoice] = await db
      .select()
      .from(invoices)
      .where(eq(invoices.id, req.params.id))
      .limit(1);

    if (!invoice) {
      throw new AppError(404, 'Invoice not found.', 'NOT_FOUND');
    }

    const [items, settingsRows, allocations] = await Promise.all([
      db
        .select()
        .from(invoiceItems)
        .where(eq(invoiceItems.invoiceId, invoice.id))
        .orderBy(asc(invoiceItems.serialNumber)),
      db.select().from(companySettings).limit(1),
      db
        .select({
          allocationId: paymentAllocations.id,
          allocatedAmount: paymentAllocations.allocatedAmount,
          paymentId: payments.id,
          receiptNumber: payments.receiptNumber,
          paymentDate: payments.paymentDate,
          paymentMethod: payments.paymentMethod,
          referenceNumber: payments.referenceNumber,
        })
        .from(paymentAllocations)
        .innerJoin(payments, eq(paymentAllocations.paymentId, payments.id))
        .where(eq(paymentAllocations.invoiceId, invoice.id)),
    ]);

    // Build HSN-wise GST summary for Indian GST Invoice PDF
    const hsnMap = new Map<
      string,
      {
        hsnSacCode: string;
        gstRate: number;
        taxableAmount: number;
        cgstRate: number;
        cgstAmount: number;
        sgstRate: number;
        sgstAmount: number;
        igstRate: number;
        igstAmount: number;
        totalTax: number;
      }
    >();

    for (const item of items) {
      const key = `${item.hsnSacCode}::${item.gstRate}`;
      const existing = hsnMap.get(key) || {
        hsnSacCode: item.hsnSacCode,
        gstRate: Number(item.gstRate),
        taxableAmount: 0,
        cgstRate: Number(item.cgstRate),
        cgstAmount: 0,
        sgstRate: Number(item.sgstRate),
        sgstAmount: 0,
        igstRate: Number(item.igstRate),
        igstAmount: 0,
        totalTax: 0,
      };
      existing.taxableAmount = round2(existing.taxableAmount + Number(item.taxableAmount));
      existing.cgstAmount = round2(existing.cgstAmount + Number(item.cgstAmount));
      existing.sgstAmount = round2(existing.sgstAmount + Number(item.sgstAmount));
      existing.igstAmount = round2(existing.igstAmount + Number(item.igstAmount));
      existing.totalTax = round2(existing.cgstAmount + existing.sgstAmount + existing.igstAmount);
      hsnMap.set(key, existing);
    }

    res.json({
      invoice: {
        ...invoice,
        effectivePaymentStatus: computeEffectivePaymentStatus(invoice),
      },
      items,
      hsnSummary: Array.from(hsnMap.values()),
      company: settingsRows[0] || SIRI_COMPANY_DEFAULTS,
      payments: allocations,
    });
  })
);

/**
 * POST /api/invoices
 * Creates a DRAFT or FINALIZED GST invoice inside a single ACID database transaction.
 */
invoicesRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const data = invoicePayloadSchema.parse(req.body);
    const db = getDb();

    const created = await db.transaction(async (tx) => {
      const { invoiceNumber, settings } = await getNextInvoiceNumber(tx, data.invoiceDate);

      let resolvedCustomerId = data.customerId || null;

      // Allow seamless on-the-fly customer creation during billing if requested
      if (!resolvedCustomerId && data.saveAsNewCustomer) {
        const [newCust] = await tx
          .insert(customers)
          .values({
            customerName: data.buyerName,
            hospitalName: data.hospitalName || null,
            doctorName: data.doctorName || null,
            mobileNumber: data.buyerPhone || null,
            email: data.buyerEmail || null,
            gstin: data.buyerGstin || null,
            billingAddress: data.billingAddress || null,
            shippingAddress: data.shippingAddress || data.billingAddress || null,
            state: data.placeOfSupplyState,
            stateCode: data.placeOfSupplyStateCode,
            openingBalance: '0.00',
            outstandingBalance: '0.00',
          })
          .returning();
        resolvedCustomerId = newCust.id;
      }

      const totals = calculateInvoiceTotals(
        data.items.map((it) => ({
          quantity: it.quantity,
          rate: it.rate,
          discountPercent: it.discountPercent,
          discountAmount: it.discountAmount,
          gstRate: it.gstRate,
        })),
        settings.stateCode,
        data.placeOfSupplyStateCode
      );

      const isFinalized = data.status === 'FINALIZED';

      const [inv] = await tx
        .insert(invoices)
        .values({
          invoiceNumber,
          invoiceType: 'TAX_INVOICE',
          status: data.status,
          paymentStatus: 'UNPAID', // NEVER mark paid merely on invoice creation
          invoiceDate: data.invoiceDate,
          dueDate: data.dueDate || null,
          deliveryNoteNumber: data.deliveryNoteNumber || null,
          referenceNumber: data.referenceNumber || null,
          referenceDate: data.referenceDate || null,
          buyersOrderNumber: data.buyersOrderNumber || null,
          buyersOrderDate: data.buyersOrderDate || null,
          dispatchDocNumber: data.dispatchDocNumber || null,
          dispatchThrough: data.dispatchThrough || null,
          destination: data.destination || null,
          termsOfDelivery: data.termsOfDelivery || null,
          paymentTerms: data.paymentTerms || settings.defaultPaymentTerms,
          customerId: resolvedCustomerId,
          buyerName: data.buyerName,
          hospitalName: data.hospitalName || null,
          doctorName: data.doctorName || null,
          buyerPhone: data.buyerPhone || null,
          buyerEmail: data.buyerEmail || null,
          buyerGstin: data.buyerGstin || null,
          billingAddress: data.billingAddress || null,
          shippingAddress: data.shippingAddress || data.billingAddress || null,
          placeOfSupplyState: data.placeOfSupplyState,
          placeOfSupplyStateCode: data.placeOfSupplyStateCode,
          taxType: totals.taxType,
          subtotal: totals.subtotal.toFixed(2),
          totalDiscount: totals.totalDiscount.toFixed(2),
          taxableAmount: totals.taxableAmount.toFixed(2),
          cgstAmount: totals.cgstAmount.toFixed(2),
          sgstAmount: totals.sgstAmount.toFixed(2),
          igstAmount: totals.igstAmount.toFixed(2),
          totalTax: totals.totalTax.toFixed(2),
          roundOff: totals.roundOff.toFixed(2),
          grandTotal: totals.grandTotal.toFixed(2),
          paidAmount: '0.00',
          balanceDue: totals.grandTotal.toFixed(2),
          amountInWords: totals.amountInWords,
          notes: data.notes || null,
          finalizedAt: isFinalized ? new Date() : null,
          createdBy: req.owner!.id,
        })
        .returning();

      // Snapshot purchase cost for gross margin tracking & insert invoice items
      const insertedItems = [];
      for (let i = 0; i < data.items.length; i++) {
        const input = data.items[i];
        const calc = totals.lines[i];

        let purchaseCost = '0.00';
        if (input.batchId) {
          const [b] = await tx
            .select({ purchasePrice: productBatches.purchasePrice })
            .from(productBatches)
            .where(eq(productBatches.id, input.batchId))
            .limit(1);
          if (b) purchaseCost = b.purchasePrice;
        }
        if (purchaseCost === '0.00' && input.productId) {
          const [p] = await tx
            .select({ purchasePrice: products.purchasePrice })
            .from(products)
            .where(eq(products.id, input.productId))
            .limit(1);
          if (p) purchaseCost = p.purchasePrice;
        }

        const [lineRow] = await tx
          .insert(invoiceItems)
          .values({
            invoiceId: inv.id,
            serialNumber: i + 1,
            productId: input.productId || null,
            batchId: input.batchId || null,
            productName: input.productName,
            description: input.description || null,
            hsnSacCode: input.hsnSacCode,
            partNumber: input.partNumber || null,
            productSize: input.productSize || null,
            batchNumber: input.batchNumber || null,
            unit: input.unit,
            quantity: calc.quantity,
            rate: calc.rate.toFixed(2),
            purchaseCostSnapshot: purchaseCost,
            discountPercent: calc.discountPercent.toFixed(2),
            discountAmount: calc.discountAmount.toFixed(2),
            taxableAmount: calc.taxableAmount.toFixed(2),
            gstRate: calc.gstRate.toFixed(2),
            cgstRate: calc.cgstRate.toFixed(2),
            cgstAmount: calc.cgstAmount.toFixed(2),
            sgstRate: calc.sgstRate.toFixed(2),
            sgstAmount: calc.sgstAmount.toFixed(2),
            igstRate: calc.igstRate.toFixed(2),
            igstAmount: calc.igstAmount.toFixed(2),
            totalAmount: calc.totalAmount.toFixed(2),
          })
          .returning();

        insertedItems.push(lineRow);
      }

      if (isFinalized) {
        await deductStockForInvoice(
          tx,
          inv.id,
          inv.invoiceNumber,
          insertedItems,
          data.allowNegativeStockOverride,
          req.owner!.id
        );

        if (resolvedCustomerId) {
          await tx
            .update(customers)
            .set({
              outstandingBalance: sql`${customers.outstandingBalance} + ${totals.grandTotal.toFixed(2)}::numeric`,
              updatedAt: new Date(),
            })
            .where(eq(customers.id, resolvedCustomerId));
        }
      }

      return { invoice: inv, items: insertedItems };
    });

    await recordAuditLog({
      userId: req.owner!.id,
      action: data.status === 'FINALIZED' ? 'INVOICE_FINALIZED' : 'INVOICE_DRAFT_CREATED',
      entityType: 'INVOICE',
      entityId: created.invoice.id,
      details: {
        invoiceNumber: created.invoice.invoiceNumber,
        grandTotal: created.invoice.grandTotal,
        taxType: created.invoice.taxType,
      },
      req,
    });

    res.status(201).json(created);
  })
);

/**
 * PUT /api/invoices/:id
 * Allowed ONLY on DRAFT invoices. Finalized invoices are strictly immutable.
 */
invoicesRouter.put(
  '/:id',
  asyncHandler(async (req, res) => {
    const data = invoicePayloadSchema.parse(req.body);
    const db = getDb();

    const updated = await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(invoices)
        .where(eq(invoices.id, req.params.id))
        .limit(1);

      if (!existing) {
        throw new AppError(404, 'Invoice not found.', 'NOT_FOUND');
      }
      if (existing.status !== 'DRAFT') {
        throw new AppError(
          403,
          'Finalized or cancelled invoices cannot be edited. Issue a Credit Note or Cancel instead.',
          'INVOICE_IMMUTABLE'
        );
      }

      const [settings] = await tx.select().from(companySettings).limit(1);
      const companyStateCode = settings?.stateCode || SIRI_COMPANY_DEFAULTS.stateCode;

      const totals = calculateInvoiceTotals(
        data.items.map((it) => ({
          quantity: it.quantity,
          rate: it.rate,
          discountPercent: it.discountPercent,
          discountAmount: it.discountAmount,
          gstRate: it.gstRate,
        })),
        companyStateCode,
        data.placeOfSupplyStateCode
      );

      const isFinalized = data.status === 'FINALIZED';

      const [inv] = await tx
        .update(invoices)
        .set({
          status: data.status,
          paymentStatus: 'UNPAID',
          invoiceDate: data.invoiceDate,
          dueDate: data.dueDate || null,
          deliveryNoteNumber: data.deliveryNoteNumber || null,
          referenceNumber: data.referenceNumber || null,
          referenceDate: data.referenceDate || null,
          buyersOrderNumber: data.buyersOrderNumber || null,
          buyersOrderDate: data.buyersOrderDate || null,
          dispatchDocNumber: data.dispatchDocNumber || null,
          dispatchThrough: data.dispatchThrough || null,
          destination: data.destination || null,
          termsOfDelivery: data.termsOfDelivery || null,
          paymentTerms: data.paymentTerms || existing.paymentTerms,
          customerId: data.customerId || null,
          buyerName: data.buyerName,
          hospitalName: data.hospitalName || null,
          doctorName: data.doctorName || null,
          buyerPhone: data.buyerPhone || null,
          buyerEmail: data.buyerEmail || null,
          buyerGstin: data.buyerGstin || null,
          billingAddress: data.billingAddress || null,
          shippingAddress: data.shippingAddress || data.billingAddress || null,
          placeOfSupplyState: data.placeOfSupplyState,
          placeOfSupplyStateCode: data.placeOfSupplyStateCode,
          taxType: totals.taxType,
          subtotal: totals.subtotal.toFixed(2),
          totalDiscount: totals.totalDiscount.toFixed(2),
          taxableAmount: totals.taxableAmount.toFixed(2),
          cgstAmount: totals.cgstAmount.toFixed(2),
          sgstAmount: totals.sgstAmount.toFixed(2),
          igstAmount: totals.igstAmount.toFixed(2),
          totalTax: totals.totalTax.toFixed(2),
          roundOff: totals.roundOff.toFixed(2),
          grandTotal: totals.grandTotal.toFixed(2),
          paidAmount: '0.00',
          balanceDue: totals.grandTotal.toFixed(2),
          amountInWords: totals.amountInWords,
          notes: data.notes || null,
          finalizedAt: isFinalized ? new Date() : null,
          updatedAt: new Date(),
        })
        .where(eq(invoices.id, existing.id))
        .returning();

      await tx.delete(invoiceItems).where(eq(invoiceItems.invoiceId, existing.id));

      const insertedItems = [];
      for (let i = 0; i < data.items.length; i++) {
        const input = data.items[i];
        const calc = totals.lines[i];
        let purchaseCost = '0.00';
        if (input.productId) {
          const [p] = await tx
            .select({ purchasePrice: products.purchasePrice })
            .from(products)
            .where(eq(products.id, input.productId))
            .limit(1);
          if (p) purchaseCost = p.purchasePrice;
        }
        const [lineRow] = await tx
          .insert(invoiceItems)
          .values({
            invoiceId: inv.id,
            serialNumber: i + 1,
            productId: input.productId || null,
            batchId: input.batchId || null,
            productName: input.productName,
            description: input.description || null,
            hsnSacCode: input.hsnSacCode,
            partNumber: input.partNumber || null,
            productSize: input.productSize || null,
            batchNumber: input.batchNumber || null,
            unit: input.unit,
            quantity: calc.quantity,
            rate: calc.rate.toFixed(2),
            purchaseCostSnapshot: purchaseCost,
            discountPercent: calc.discountPercent.toFixed(2),
            discountAmount: calc.discountAmount.toFixed(2),
            taxableAmount: calc.taxableAmount.toFixed(2),
            gstRate: calc.gstRate.toFixed(2),
            cgstRate: calc.cgstRate.toFixed(2),
            cgstAmount: calc.cgstAmount.toFixed(2),
            sgstRate: calc.sgstRate.toFixed(2),
            sgstAmount: calc.sgstAmount.toFixed(2),
            igstRate: calc.igstRate.toFixed(2),
            igstAmount: calc.igstAmount.toFixed(2),
            totalAmount: calc.totalAmount.toFixed(2),
          })
          .returning();
        insertedItems.push(lineRow);
      }

      if (isFinalized) {
        await deductStockForInvoice(
          tx,
          inv.id,
          inv.invoiceNumber,
          insertedItems,
          data.allowNegativeStockOverride,
          req.owner!.id
        );

        if (inv.customerId) {
          await tx
            .update(customers)
            .set({
              outstandingBalance: sql`${customers.outstandingBalance} + ${totals.grandTotal.toFixed(2)}::numeric`,
              updatedAt: new Date(),
            })
            .where(eq(customers.id, inv.customerId));
        }
      }

      return { invoice: inv, items: insertedItems };
    });

    res.json(updated);
  })
);

/**
 * POST /api/invoices/:id/finalize
 */
invoicesRouter.post(
  '/:id/finalize',
  asyncHandler(async (req, res) => {
    const allowNegativeStockOverride = Boolean(req.body?.allowNegativeStockOverride);
    const db = getDb();

    const finalized = await db.transaction(async (tx) => {
      const [inv] = await tx
        .select()
        .from(invoices)
        .where(eq(invoices.id, req.params.id))
        .limit(1);

      if (!inv) throw new AppError(404, 'Invoice not found.', 'NOT_FOUND');
      if (inv.status !== 'DRAFT') {
        throw new AppError(400, 'Only DRAFT invoices can be finalized.', 'INVALID_STATUS');
      }

      const items = await tx
        .select()
        .from(invoiceItems)
        .where(eq(invoiceItems.invoiceId, inv.id));

      await deductStockForInvoice(
        tx,
        inv.id,
        inv.invoiceNumber,
        items,
        allowNegativeStockOverride,
        req.owner!.id
      );

      const [updated] = await tx
        .update(invoices)
        .set({
          status: 'FINALIZED',
          paymentStatus: 'UNPAID',
          finalizedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(invoices.id, inv.id))
        .returning();

      if (inv.customerId) {
        await tx
          .update(customers)
          .set({
            outstandingBalance: sql`${customers.outstandingBalance} + ${inv.grandTotal}::numeric`,
            updatedAt: new Date(),
          })
          .where(eq(customers.id, inv.customerId));
      }

      return updated;
    });

    await recordAuditLog({
      userId: req.owner!.id,
      action: 'INVOICE_FINALIZED',
      entityType: 'INVOICE',
      entityId: finalized.id,
      details: { invoiceNumber: finalized.invoiceNumber },
      req,
    });

    res.json({ message: 'Invoice finalized and stock deducted.', invoice: finalized });
  })
);

/**
 * POST /api/invoices/:id/cancel
 * Cancels a DRAFT or FINALIZED invoice, restoring stock & customer outstanding balance atomically.
 */
invoicesRouter.post(
  '/:id/cancel',
  asyncHandler(async (req, res) => {
    const { reason } = cancelSchema.parse(req.body);
    const db = getDb();

    const cancelled = await db.transaction(async (tx) => {
      const [inv] = await tx
        .select()
        .from(invoices)
        .where(eq(invoices.id, req.params.id))
        .limit(1);

      if (!inv) throw new AppError(404, 'Invoice not found.', 'NOT_FOUND');
      if (inv.status === 'CANCELLED') {
        throw new AppError(400, 'Invoice is already cancelled.', 'ALREADY_CANCELLED');
      }
      if (Number(inv.paidAmount) > 0) {
        throw new AppError(
          400,
          'This invoice already has allocated payments. Reverse the payment first or issue a Credit Note instead.',
          'INVOICE_HAS_PAYMENTS'
        );
      }

      if (inv.status === 'FINALIZED') {
        const items = await tx
          .select()
          .from(invoiceItems)
          .where(eq(invoiceItems.invoiceId, inv.id));

        await restoreStockForInvoice(
          tx,
          inv.id,
          inv.invoiceNumber,
          items,
          'INVOICE_CANCEL',
          `Cancelled: ${reason}`,
          req.owner!.id
        );

        if (inv.customerId) {
          await tx
            .update(customers)
            .set({
              outstandingBalance: sql`greatest(0, ${customers.outstandingBalance} - ${inv.balanceDue}::numeric)`,
              updatedAt: new Date(),
            })
            .where(eq(customers.id, inv.customerId));
        }
      }

      const [updated] = await tx
        .update(invoices)
        .set({
          status: 'CANCELLED',
          balanceDue: '0.00',
          cancelledAt: new Date(),
          cancellationReason: reason,
          updatedAt: new Date(),
        })
        .where(eq(invoices.id, inv.id))
        .returning();

      return updated;
    });

    await recordAuditLog({
      userId: req.owner!.id,
      action: 'INVOICE_CANCELLED',
      entityType: 'INVOICE',
      entityId: cancelled.id,
      details: { invoiceNumber: cancelled.invoiceNumber, reason },
      req,
    });

    res.json({ message: 'Invoice cancelled and inventory restored.', invoice: cancelled });
  })
);

/**
 * POST /api/invoices/:id/duplicate
 * Duplicates an invoice into a brand new DRAFT with today's date and fresh invoice number.
 */
invoicesRouter.post(
  '/:id/duplicate',
  asyncHandler(async (req, res) => {
    const db = getDb();
    const today = new Date().toISOString().slice(0, 10);

    const duplicated = await db.transaction(async (tx) => {
      const [source] = await tx
        .select()
        .from(invoices)
        .where(eq(invoices.id, req.params.id))
        .limit(1);

      if (!source) throw new AppError(404, 'Source invoice not found.', 'NOT_FOUND');

      const sourceItems = await tx
        .select()
        .from(invoiceItems)
        .where(eq(invoiceItems.invoiceId, source.id))
        .orderBy(asc(invoiceItems.serialNumber));

      const { invoiceNumber } = await getNextInvoiceNumber(tx, today);

      const [newInv] = await tx
        .insert(invoices)
        .values({
          invoiceNumber,
          invoiceType: 'TAX_INVOICE',
          status: 'DRAFT',
          paymentStatus: 'UNPAID',
          invoiceDate: today,
          dueDate: null,
          paymentTerms: source.paymentTerms,
          customerId: source.customerId,
          buyerName: source.buyerName,
          hospitalName: source.hospitalName,
          doctorName: source.doctorName,
          buyerPhone: source.buyerPhone,
          buyerEmail: source.buyerEmail,
          buyerGstin: source.buyerGstin,
          billingAddress: source.billingAddress,
          shippingAddress: source.shippingAddress,
          placeOfSupplyState: source.placeOfSupplyState,
          placeOfSupplyStateCode: source.placeOfSupplyStateCode,
          taxType: source.taxType,
          subtotal: source.subtotal,
          totalDiscount: source.totalDiscount,
          taxableAmount: source.taxableAmount,
          cgstAmount: source.cgstAmount,
          sgstAmount: source.sgstAmount,
          igstAmount: source.igstAmount,
          totalTax: source.totalTax,
          roundOff: source.roundOff,
          grandTotal: source.grandTotal,
          paidAmount: '0.00',
          balanceDue: source.grandTotal,
          amountInWords: source.amountInWords,
          notes: source.notes,
          createdBy: req.owner!.id,
        })
        .returning();

      for (const item of sourceItems) {
        await tx.insert(invoiceItems).values({
          invoiceId: newInv.id,
          serialNumber: item.serialNumber,
          productId: item.productId,
          batchId: item.batchId,
          productName: item.productName,
          description: item.description,
          hsnSacCode: item.hsnSacCode,
          partNumber: item.partNumber,
          productSize: item.productSize,
          batchNumber: item.batchNumber,
          unit: item.unit,
          quantity: item.quantity,
          rate: item.rate,
          purchaseCostSnapshot: item.purchaseCostSnapshot,
          discountPercent: item.discountPercent,
          discountAmount: item.discountAmount,
          taxableAmount: item.taxableAmount,
          gstRate: item.gstRate,
          cgstRate: item.cgstRate,
          cgstAmount: item.cgstAmount,
          sgstRate: item.sgstRate,
          sgstAmount: item.sgstAmount,
          igstRate: item.igstRate,
          igstAmount: item.igstAmount,
          totalAmount: item.totalAmount,
        });
      }

      return newInv;
    });

    res.status(201).json({ message: 'Invoice duplicated as Draft.', invoice: duplicated });
  })
);

/**
 * POST /api/invoices/:id/credit-note
 * Issues a Credit Note against a finalized invoice without mutating historical invoice data.
 */
invoicesRouter.post(
  '/:id/credit-note',
  asyncHandler(async (req, res) => {
    const data = creditNoteSchema.parse(req.body);
    const db = getDb();
    const today = new Date().toISOString().slice(0, 10);

    const creditNote = await db.transaction(async (tx) => {
      const [source] = await tx
        .select()
        .from(invoices)
        .where(eq(invoices.id, req.params.id))
        .limit(1);

      if (!source) throw new AppError(404, 'Original invoice not found.', 'NOT_FOUND');
      if (source.status !== 'FINALIZED') {
        throw new AppError(
          400,
          'Credit notes can only be issued against finalized invoices.',
          'INVALID_STATUS'
        );
      }

      const { invoiceNumber, settings } = await getNextInvoiceNumber(tx, today, 'CN');
      const totals = calculateInvoiceTotals(
        data.items.map((it) => ({
          quantity: it.quantity,
          rate: it.rate,
          discountPercent: it.discountPercent,
          discountAmount: it.discountAmount,
          gstRate: it.gstRate,
        })),
        settings.stateCode,
        source.placeOfSupplyStateCode
      );

      const [cn] = await tx
        .insert(invoices)
        .values({
          invoiceNumber,
          invoiceType: 'CREDIT_NOTE',
          referenceInvoiceId: source.id,
          status: 'FINALIZED',
          paymentStatus: 'PAID',
          invoiceDate: today,
          referenceNumber: source.invoiceNumber,
          referenceDate: source.invoiceDate,
          customerId: source.customerId,
          buyerName: source.buyerName,
          hospitalName: source.hospitalName,
          doctorName: source.doctorName,
          buyerPhone: source.buyerPhone,
          buyerEmail: source.buyerEmail,
          buyerGstin: source.buyerGstin,
          billingAddress: source.billingAddress,
          shippingAddress: source.shippingAddress,
          placeOfSupplyState: source.placeOfSupplyState,
          placeOfSupplyStateCode: source.placeOfSupplyStateCode,
          taxType: totals.taxType,
          subtotal: totals.subtotal.toFixed(2),
          totalDiscount: totals.totalDiscount.toFixed(2),
          taxableAmount: totals.taxableAmount.toFixed(2),
          cgstAmount: totals.cgstAmount.toFixed(2),
          sgstAmount: totals.sgstAmount.toFixed(2),
          igstAmount: totals.igstAmount.toFixed(2),
          totalTax: totals.totalTax.toFixed(2),
          roundOff: totals.roundOff.toFixed(2),
          grandTotal: totals.grandTotal.toFixed(2),
          paidAmount: totals.grandTotal.toFixed(2),
          balanceDue: '0.00',
          amountInWords: totals.amountInWords,
          notes: `Credit Note against ${source.invoiceNumber}: ${data.reason}`,
          finalizedAt: new Date(),
          createdBy: req.owner!.id,
        })
        .returning();

      const cnItems = [];
      for (let i = 0; i < data.items.length; i++) {
        const input = data.items[i];
        const calc = totals.lines[i];
        const [row] = await tx
          .insert(invoiceItems)
          .values({
            invoiceId: cn.id,
            serialNumber: i + 1,
            productId: input.productId || null,
            batchId: input.batchId || null,
            productName: input.productName,
            description: input.description || null,
            hsnSacCode: input.hsnSacCode,
            partNumber: input.partNumber || null,
            productSize: input.productSize || null,
            batchNumber: input.batchNumber || null,
            unit: input.unit,
            quantity: calc.quantity,
            rate: calc.rate.toFixed(2),
            discountPercent: calc.discountPercent.toFixed(2),
            discountAmount: calc.discountAmount.toFixed(2),
            taxableAmount: calc.taxableAmount.toFixed(2),
            gstRate: calc.gstRate.toFixed(2),
            cgstRate: calc.cgstRate.toFixed(2),
            cgstAmount: calc.cgstAmount.toFixed(2),
            sgstRate: calc.sgstRate.toFixed(2),
            sgstAmount: calc.sgstAmount.toFixed(2),
            igstRate: calc.igstRate.toFixed(2),
            igstAmount: calc.igstAmount.toFixed(2),
            totalAmount: calc.totalAmount.toFixed(2),
          })
          .returning();
        cnItems.push(row);
      }

      if (data.restoreStock) {
        await restoreStockForInvoice(
          tx,
          cn.id,
          cn.invoiceNumber,
          cnItems,
          'SALE_RETURN',
          `Credit Note Return: ${data.reason}`,
          req.owner!.id
        );
      }

      if (source.customerId) {
        await tx
          .update(customers)
          .set({
            outstandingBalance: sql`greatest(0, ${customers.outstandingBalance} - ${totals.grandTotal.toFixed(2)}::numeric)`,
            updatedAt: new Date(),
          })
          .where(eq(customers.id, source.customerId));
      }

      return cn;
    });

    await recordAuditLog({
      userId: req.owner!.id,
      action: 'CREDIT_NOTE_ISSUED',
      entityType: 'INVOICE',
      entityId: creditNote.id,
      details: { invoiceNumber: creditNote.invoiceNumber, reason: data.reason },
      req,
    });

    res.status(201).json({ message: 'Credit Note issued successfully.', invoice: creditNote });
  })
);

/**
 * DELETE /api/invoices/:id
 * Safely deletes DRAFT invoices only. Finalized/Cancelled invoices remain immutable.
 */
invoicesRouter.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const db = getDb();
    const [existing] = await db
      .select()
      .from(invoices)
      .where(eq(invoices.id, req.params.id))
      .limit(1);

    if (!existing) {
      throw new AppError(404, 'Invoice not found.', 'NOT_FOUND');
    }
    if (existing.status !== 'DRAFT') {
      throw new AppError(
        403,
        'Only DRAFT invoices can be deleted. Finalized invoices must be cancelled or adjusted via Credit Note to preserve GST audit history.',
        'INVOICE_IMMUTABLE'
      );
    }

    await db.delete(invoices).where(eq(invoices.id, existing.id));

    await recordAuditLog({
      userId: req.owner!.id,
      action: 'DRAFT_INVOICE_DELETED',
      entityType: 'INVOICE',
      entityId: existing.id,
      details: { invoiceNumber: existing.invoiceNumber, buyerName: existing.buyerName },
      req,
    });

    res.json({ message: `Draft invoice ${existing.invoiceNumber} deleted.` });
  })
);

const updateInvoiceMetadataSchema = z.object({
  dueDate: z.string().trim().max(20).nullable().optional(),
  dispatchDocNumber: z.string().trim().max(80).nullable().optional(),
  dispatchThrough: z.string().trim().max(120).nullable().optional(),
  destination: z.string().trim().max(150).nullable().optional(),
  termsOfDelivery: z.string().trim().max(255).nullable().optional(),
  paymentTerms: z.string().trim().max(120).nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
  editReason: z.string().trim().min(3, 'Please provide a brief reason for the audit log').max(300),
});

/**
 * PATCH /api/invoices/:id/notes
 * Audited edit of non-financial dispatch/notes metadata without altering GST totals.
 */
invoicesRouter.patch(
  '/:id/notes',
  asyncHandler(async (req, res) => {
    const data = updateInvoiceMetadataSchema.parse(req.body);
    const db = getDb();

    const [existing] = await db
      .select()
      .from(invoices)
      .where(eq(invoices.id, req.params.id))
      .limit(1);

    if (!existing) {
      throw new AppError(404, 'Invoice not found.', 'NOT_FOUND');
    }
    if (existing.status === 'CANCELLED') {
      throw new AppError(400, 'Cancelled invoices cannot be edited.', 'INVOICE_CANCELLED');
    }

    const [updated] = await db
      .update(invoices)
      .set({
        dueDate: data.dueDate === '' ? null : (data.dueDate ?? existing.dueDate),
        dispatchDocNumber: data.dispatchDocNumber ?? existing.dispatchDocNumber,
        dispatchThrough: data.dispatchThrough ?? existing.dispatchThrough,
        destination: data.destination ?? existing.destination,
        termsOfDelivery: data.termsOfDelivery ?? existing.termsOfDelivery,
        paymentTerms: data.paymentTerms ?? existing.paymentTerms,
        notes: data.notes ?? existing.notes,
        updatedAt: new Date(),
      })
      .where(eq(invoices.id, existing.id))
      .returning();

    await recordAuditLog({
      userId: req.owner!.id,
      action: 'INVOICE_METADATA_UPDATED',
      entityType: 'INVOICE',
      entityId: updated.id,
      details: {
        invoiceNumber: updated.invoiceNumber,
        editReason: data.editReason,
        before: {
          dueDate: existing.dueDate,
          dispatchDocNumber: existing.dispatchDocNumber,
          dispatchThrough: existing.dispatchThrough,
          destination: existing.destination,
          paymentTerms: existing.paymentTerms,
          notes: existing.notes,
        },
        after: {
          dueDate: updated.dueDate,
          dispatchDocNumber: updated.dispatchDocNumber,
          dispatchThrough: updated.dispatchThrough,
          destination: updated.destination,
          paymentTerms: updated.paymentTerms,
          notes: updated.notes,
        },
      },
      req,
    });

    res.json({
      message: 'Invoice dispatch & notes updated (tax figures preserved, audit logged).',
      invoice: updated,
    });
  })
);

const debitNoteSchema = z.object({
  reason: z.string().trim().min(3, 'Reason for debit note is required').max(500),
  items: z.array(invoiceItemInputSchema).min(1),
});

/**
 * POST /api/invoices/:id/debit-note
 * Issues an official GST Debit Note (DN/{FY}/{SEQ}) against a finalized TAX_INVOICE
 * for upward rate/tax adjustments without silently altering the original finalized invoice.
 */
invoicesRouter.post(
  '/:id/debit-note',
  asyncHandler(async (req, res) => {
    const data = debitNoteSchema.parse(req.body);
    const db = getDb();

    const created = await db.transaction(async (tx) => {
      const [original] = await tx
        .select()
        .from(invoices)
        .where(eq(invoices.id, req.params.id))
        .limit(1);

      if (!original) throw new AppError(404, 'Original invoice not found.', 'NOT_FOUND');
      if (original.status !== 'FINALIZED' || original.invoiceType !== 'TAX_INVOICE') {
        throw new AppError(
          400,
          'Debit notes can only be issued against finalized tax invoices.',
          'INVALID_INVOICE_FOR_DEBIT_NOTE'
        );
      }

      const today = new Date().toISOString().slice(0, 10);
      const { invoiceNumber: dnNumber, settings } = await getNextInvoiceNumber(tx, today, 'DN');

      const totals = calculateInvoiceTotals(
        data.items.map((it) => ({
          quantity: it.quantity,
          rate: it.rate,
          discountPercent: it.discountPercent,
          discountAmount: it.discountAmount,
          gstRate: it.gstRate,
        })),
        settings.stateCode,
        original.placeOfSupplyStateCode
      );

      const [dn] = await tx
        .insert(invoices)
        .values({
          invoiceNumber: dnNumber,
          invoiceType: 'DEBIT_NOTE',
          referenceInvoiceId: original.id,
          status: 'FINALIZED',
          paymentStatus: 'UNPAID',
          invoiceDate: today,
          customerId: original.customerId,
          buyerName: original.buyerName,
          hospitalName: original.hospitalName,
          doctorName: original.doctorName,
          buyerPhone: original.buyerPhone,
          buyerEmail: original.buyerEmail,
          buyerGstin: original.buyerGstin,
          billingAddress: original.billingAddress,
          shippingAddress: original.shippingAddress,
          placeOfSupplyState: original.placeOfSupplyState,
          placeOfSupplyStateCode: original.placeOfSupplyStateCode,
          taxType: totals.taxType,
          subtotal: totals.subtotal.toFixed(2),
          totalDiscount: totals.totalDiscount.toFixed(2),
          taxableAmount: totals.taxableAmount.toFixed(2),
          cgstAmount: totals.cgstAmount.toFixed(2),
          sgstAmount: totals.sgstAmount.toFixed(2),
          igstAmount: totals.igstAmount.toFixed(2),
          totalTax: totals.totalTax.toFixed(2),
          roundOff: totals.roundOff.toFixed(2),
          grandTotal: totals.grandTotal.toFixed(2),
          paidAmount: '0.00',
          balanceDue: totals.grandTotal.toFixed(2),
          amountInWords: totals.amountInWords,
          notes: `Debit Note against ${original.invoiceNumber}: ${data.reason}`,
          finalizedAt: new Date(),
          createdBy: req.owner!.id,
        })
        .returning();

      for (let i = 0; i < data.items.length; i++) {
        const it = data.items[i];
        const calc = totals.lines[i];
        await tx.insert(invoiceItems).values({
          invoiceId: dn.id,
          serialNumber: i + 1,
          productId: it.productId || null,
          batchId: it.batchId || null,
          productName: it.productName,
          description: it.description || null,
          hsnSacCode: it.hsnSacCode,
          partNumber: it.partNumber || null,
          productSize: it.productSize || null,
          batchNumber: it.batchNumber || null,
          unit: it.unit,
          quantity: calc.quantity,
          rate: calc.rate.toFixed(2),
          purchaseCostSnapshot: '0.00',
          discountPercent: calc.discountPercent.toFixed(2),
          discountAmount: calc.discountAmount.toFixed(2),
          taxableAmount: calc.taxableAmount.toFixed(2),
          gstRate: calc.gstRate.toFixed(2),
          cgstRate: calc.cgstRate.toFixed(2),
          cgstAmount: calc.cgstAmount.toFixed(2),
          sgstRate: calc.sgstRate.toFixed(2),
          sgstAmount: calc.sgstAmount.toFixed(2),
          igstRate: calc.igstRate.toFixed(2),
          igstAmount: calc.igstAmount.toFixed(2),
          totalAmount: calc.totalAmount.toFixed(2),
        });
      }

      if (original.customerId) {
        await tx
          .update(customers)
          .set({
            outstandingBalance: sql`(${customers.outstandingBalance}::numeric + ${totals.grandTotal})::numeric(14,2)`,
            updatedAt: new Date(),
          })
          .where(eq(customers.id, original.customerId));
      }

      return dn;
    });

    await recordAuditLog({
      userId: req.owner!.id,
      action: 'DEBIT_NOTE_CREATED',
      entityType: 'INVOICE',
      entityId: created.id,
      details: { debitNoteNumber: created.invoiceNumber, referenceInvoiceId: req.params.id, reason: data.reason },
      req,
    });

    res.status(201).json({
      message: `Debit Note ${created.invoiceNumber} issued successfully.`,
      invoice: created,
    });
  })
);
