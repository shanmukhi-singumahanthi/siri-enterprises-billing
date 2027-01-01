import { Router } from 'express';
import { and, desc, eq, gte, ilike, lte, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '../db/index.js';
import {
  companySettings,
  productBatches,
  products,
  purchaseItems,
  purchases,
  stockMovements,
  suppliers,
} from '../db/schema.js';
import { requireOwner } from '../middleware/auth.js';
import { AppError, asyncHandler } from '../middleware/errorHandler.js';
import { recordAuditLog } from '../utils/audit.js';
import { toCsvString } from '../utils/csv.js';
import { calculateInvoiceTotals } from '../utils/gst.js';
import { SIRI_COMPANY_DEFAULTS } from '../../shared/types.js';

export const purchasesRouter = Router();

purchasesRouter.use(requireOwner);

const purchaseItemInputSchema = z.object({
  productId: z.string().uuid('Select a valid product'),
  batchNumber: z.string().trim().min(1, 'Batch number is required').max(100),
  expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal('')).nullable().optional(),
  quantity: z.coerce.number().int().min(1, 'Quantity must be at least 1'),
  purchasePrice: z.coerce.number().min(0),
  sellingPrice: z.coerce.number().min(0).optional(),
  gstRate: z.coerce.number().min(0).max(28),
});

const createPurchaseSchema = z.object({
  supplierId: z.string().uuid('Select a supplier'),
  purchaseInvoiceNumber: z.string().trim().min(1, 'Supplier invoice number is required').max(80),
  purchaseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid purchase date'),
  paymentStatus: z.enum(['UNPAID', 'PARTIALLY_PAID', 'PAID']).default('UNPAID'),
  paidAmount: z.coerce.number().min(0).default(0),
  invoicePdfUrl: z.string().max(5_000_000).nullable().optional(),
  invoicePdfName: z.string().max(255).nullable().optional(),
  notes: z.string().trim().max(1500).nullable().optional(),
  items: z.array(purchaseItemInputSchema).min(1, 'At least one purchase item is required'),
});

const updatePurchasePaymentSchema = z.object({
  paymentStatus: z.enum(['UNPAID', 'PARTIALLY_PAID', 'PAID']),
  paidAmount: z.coerce.number().min(0),
});

const updatePurchaseSchema = z.object({
  purchaseInvoiceNumber: z.string().trim().min(1).max(80).optional(),
  purchaseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  paymentStatus: z.enum(['UNPAID', 'PARTIALLY_PAID', 'PAID']).optional(),
  paidAmount: z.coerce.number().min(0).optional(),
  notes: z.string().trim().max(1500).nullable().optional(),
  invoicePdfUrl: z.string().max(5_000_000).nullable().optional(),
  invoicePdfName: z.string().max(255).nullable().optional(),
});

purchasesRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const db = getDb();
    const supplierId = typeof req.query.supplierId === 'string' ? req.query.supplierId.trim() : '';
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const fromDate = typeof req.query.fromDate === 'string' ? req.query.fromDate.trim() : '';
    const toDate = typeof req.query.toDate === 'string' ? req.query.toDate.trim() : '';

    const conditions = [];
    if (supplierId) conditions.push(eq(purchases.supplierId, supplierId));
    if (fromDate) conditions.push(gte(purchases.purchaseDate, fromDate));
    if (toDate) conditions.push(lte(purchases.purchaseDate, toDate));
    if (search) {
      const pattern = `%${search}%`;
      conditions.push(
        or(ilike(purchases.purchaseInvoiceNumber, pattern), ilike(suppliers.name, pattern))!
      );
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const rows = await db
      .select({
        id: purchases.id,
        purchaseInvoiceNumber: purchases.purchaseInvoiceNumber,
        supplierId: purchases.supplierId,
        supplierName: suppliers.name,
        supplierGstin: suppliers.gstin,
        purchaseDate: purchases.purchaseDate,
        status: purchases.status,
        paymentStatus: purchases.paymentStatus,
        taxType: purchases.taxType,
        taxableAmount: purchases.taxableAmount,
        totalTax: purchases.totalTax,
        grandTotal: purchases.grandTotal,
        paidAmount: purchases.paidAmount,
        invoicePdfName: purchases.invoicePdfName,
        hasPdf: sql<boolean>`${purchases.invoicePdfUrl} IS NOT NULL`,
        notes: purchases.notes,
        createdAt: purchases.createdAt,
      })
      .from(purchases)
      .innerJoin(suppliers, eq(purchases.supplierId, suppliers.id))
      .where(whereClause)
      .orderBy(desc(purchases.purchaseDate), desc(purchases.createdAt))
      .limit(200);

    res.json({ purchases: rows });
  })
);

purchasesRouter.get(
  '/export',
  asyncHandler(async (_req, res) => {
    const db = getDb();
    const rows = await db
      .select({
        purchaseInvoiceNumber: purchases.purchaseInvoiceNumber,
        purchaseDate: purchases.purchaseDate,
        supplierName: suppliers.name,
        supplierGstin: suppliers.gstin,
        status: purchases.status,
        paymentStatus: purchases.paymentStatus,
        taxableAmount: purchases.taxableAmount,
        totalTax: purchases.totalTax,
        grandTotal: purchases.grandTotal,
        paidAmount: purchases.paidAmount,
        notes: purchases.notes,
      })
      .from(purchases)
      .innerJoin(suppliers, eq(purchases.supplierId, suppliers.id))
      .orderBy(desc(purchases.purchaseDate), desc(purchases.createdAt));

    const csv = toCsvString(
      [
        'Purchase Bill #',
        'Date',
        'Supplier',
        'Supplier GSTIN',
        'Status',
        'Payment Status',
        'Taxable (INR)',
        'Total GST (INR)',
        'Grand Total (INR)',
        'Paid (INR)',
        'Notes',
      ],
      rows.map((r) => [
        r.purchaseInvoiceNumber,
        r.purchaseDate,
        r.supplierName,
        r.supplierGstin || '',
        r.status,
        r.paymentStatus,
        r.taxableAmount,
        r.totalTax,
        r.grandTotal,
        r.paidAmount,
        r.notes || '',
      ])
    );

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="siri-purchases-${new Date().toISOString().slice(0, 10)}.csv"`
    );
    res.send(csv);
  })
);

purchasesRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const db = getDb();
    const [purchase] = await db
      .select({
        id: purchases.id,
        purchaseInvoiceNumber: purchases.purchaseInvoiceNumber,
        supplierId: purchases.supplierId,
        supplierName: suppliers.name,
        supplierGstin: suppliers.gstin,
        supplierState: suppliers.state,
        purchaseDate: purchases.purchaseDate,
        status: purchases.status,
        paymentStatus: purchases.paymentStatus,
        taxType: purchases.taxType,
        subtotal: purchases.subtotal,
        taxableAmount: purchases.taxableAmount,
        cgstAmount: purchases.cgstAmount,
        sgstAmount: purchases.sgstAmount,
        igstAmount: purchases.igstAmount,
        totalTax: purchases.totalTax,
        grandTotal: purchases.grandTotal,
        paidAmount: purchases.paidAmount,
        invoicePdfUrl: purchases.invoicePdfUrl,
        invoicePdfName: purchases.invoicePdfName,
        notes: purchases.notes,
        createdAt: purchases.createdAt,
      })
      .from(purchases)
      .innerJoin(suppliers, eq(purchases.supplierId, suppliers.id))
      .where(eq(purchases.id, req.params.id))
      .limit(1);

    if (!purchase) throw new AppError(404, 'Purchase record not found.', 'NOT_FOUND');

    const items = await db
      .select({
        id: purchaseItems.id,
        productId: purchaseItems.productId,
        productName: products.name,
        partNumber: products.partNumber,
        batchNumber: purchaseItems.batchNumber,
        expiryDate: purchaseItems.expiryDate,
        quantity: purchaseItems.quantity,
        purchasePrice: purchaseItems.purchasePrice,
        gstRate: purchaseItems.gstRate,
        taxableAmount: purchaseItems.taxableAmount,
        taxAmount: purchaseItems.taxAmount,
        totalAmount: purchaseItems.totalAmount,
      })
      .from(purchaseItems)
      .innerJoin(products, eq(purchaseItems.productId, products.id))
      .where(eq(purchaseItems.purchaseId, purchase.id));

    res.json({ purchase, items });
  })
);

/**
 * POST /api/purchases
 * Confirms a purchase entry and automatically increases product & batch stock atomically.
 */
purchasesRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const data = createPurchaseSchema.parse(req.body);
    const db = getDb();

    const created = await db.transaction(async (tx) => {
      const [supplier] = await tx
        .select()
        .from(suppliers)
        .where(eq(suppliers.id, data.supplierId))
        .limit(1);

      if (!supplier) throw new AppError(404, 'Selected supplier not found.', 'NOT_FOUND');

      const [settings] = await tx.select().from(companySettings).limit(1);
      const companyStateCode = settings?.stateCode || SIRI_COMPANY_DEFAULTS.stateCode;
      const supplierStateCode = supplier.stateCode || companyStateCode;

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

      const [purchase] = await tx
        .insert(purchases)
        .values({
          purchaseInvoiceNumber: data.purchaseInvoiceNumber,
          supplierId: supplier.id,
          purchaseDate: data.purchaseDate,
          status: 'CONFIRMED',
          paymentStatus: data.paymentStatus,
          taxType: totals.taxType,
          subtotal: totals.subtotal.toFixed(2),
          taxableAmount: totals.taxableAmount.toFixed(2),
          cgstAmount: totals.cgstAmount.toFixed(2),
          sgstAmount: totals.sgstAmount.toFixed(2),
          igstAmount: totals.igstAmount.toFixed(2),
          totalTax: totals.totalTax.toFixed(2),
          grandTotal: totals.grandTotal.toFixed(2),
          paidAmount: paid.toFixed(2),
          invoicePdfUrl: data.invoicePdfUrl || null,
          invoicePdfName: data.invoicePdfName || null,
          notes: data.notes || null,
          createdBy: req.owner!.id,
        })
        .returning();

      for (let i = 0; i < data.items.length; i++) {
        const input = data.items[i];
        const calc = totals.lines[i];

        const [prod] = await tx
          .select()
          .from(products)
          .where(eq(products.id, input.productId))
          .limit(1);

        if (!prod) {
          throw new AppError(404, `Product at row ${i + 1} not found.`, 'NOT_FOUND');
        }

        // Upsert batch for (productId, batchNumber)
        const existingBatches = await tx
          .select()
          .from(productBatches)
          .where(
            and(
              eq(productBatches.productId, prod.id),
              eq(productBatches.batchNumber, input.batchNumber)
            )
          )
          .limit(1);

        const resolvedSellingPrice =
          typeof input.sellingPrice === 'number' && input.sellingPrice > 0
            ? input.sellingPrice.toFixed(2)
            : prod.sellingPrice;

        let batchId: string;
        if (existingBatches.length > 0) {
          const b = existingBatches[0];
          const [updatedBatch] = await tx
            .update(productBatches)
            .set({
              currentQuantity: b.currentQuantity + calc.quantity,
              purchasePrice: calc.rate.toFixed(2),
              sellingPrice:
                typeof input.sellingPrice === 'number' && input.sellingPrice > 0
                  ? input.sellingPrice.toFixed(2)
                  : b.sellingPrice,
              expiryDate: input.expiryDate || b.expiryDate,
              supplierId: supplier.id,
              updatedAt: new Date(),
            })
            .where(eq(productBatches.id, b.id))
            .returning();
          batchId = updatedBatch.id;
        } else {
          const [newBatch] = await tx
            .insert(productBatches)
            .values({
              productId: prod.id,
              batchNumber: input.batchNumber,
              supplierId: supplier.id,
              purchasePrice: calc.rate.toFixed(2),
              sellingPrice: resolvedSellingPrice,
              openingQuantity: calc.quantity,
              currentQuantity: calc.quantity,
              expiryDate: input.expiryDate || null,
            })
            .returning();
          batchId = newBatch.id;
        }

        const taxAmt = calc.cgstAmount + calc.sgstAmount + calc.igstAmount;

        await tx.insert(purchaseItems).values({
          purchaseId: purchase.id,
          productId: prod.id,
          batchId,
          batchNumber: input.batchNumber,
          expiryDate: input.expiryDate || null,
          quantity: calc.quantity,
          purchasePrice: calc.rate.toFixed(2),
          gstRate: calc.gstRate.toFixed(2),
          taxableAmount: calc.taxableAmount.toFixed(2),
          taxAmount: taxAmt.toFixed(2),
          totalAmount: calc.totalAmount.toFixed(2),
        });

        const previousStock = prod.currentStock;
        const newStock = previousStock + calc.quantity;

        await tx
          .update(products)
          .set({
            currentStock: newStock,
            purchasePrice: calc.rate.toFixed(2),
            ...(typeof input.sellingPrice === 'number' && input.sellingPrice > 0
              ? { sellingPrice: input.sellingPrice.toFixed(2) }
              : {}),
            defaultSupplierId: prod.defaultSupplierId || supplier.id,
            updatedAt: new Date(),
          })
          .where(eq(products.id, prod.id));

        await tx.insert(stockMovements).values({
          productId: prod.id,
          batchId,
          movementType: 'PURCHASE',
          quantityChange: calc.quantity,
          previousStock,
          newStock,
          referenceType: 'PURCHASE',
          referenceId: purchase.id,
          reason: `Purchased from ${supplier.name} (Bill #${data.purchaseInvoiceNumber})`,
          createdBy: req.owner!.id,
        });
      }

      return purchase;
    });

    await recordAuditLog({
      userId: req.owner!.id,
      action: 'PURCHASE_CREATED',
      entityType: 'PURCHASE',
      entityId: created.id,
      details: {
        purchaseInvoiceNumber: created.purchaseInvoiceNumber,
        grandTotal: created.grandTotal,
      },
      req,
    });

    res.status(201).json({
      message: 'Purchase recorded and inventory updated automatically.',
      purchase: created,
    });
  })
);

purchasesRouter.patch(
  '/:id/payment-status',
  asyncHandler(async (req, res) => {
    const data = updatePurchasePaymentSchema.parse(req.body);
    const db = getDb();

    const [existing] = await db
      .select()
      .from(purchases)
      .where(eq(purchases.id, req.params.id))
      .limit(1);

    if (!existing) throw new AppError(404, 'Purchase not found.', 'NOT_FOUND');

    const total = Number(existing.grandTotal);
    const paid =
      data.paymentStatus === 'PAID'
        ? total
        : data.paymentStatus === 'UNPAID'
          ? 0
          : Math.min(total, data.paidAmount);

    const [updated] = await db
      .update(purchases)
      .set({
        paymentStatus: data.paymentStatus,
        paidAmount: paid.toFixed(2),
        updatedAt: new Date(),
      })
      .where(eq(purchases.id, existing.id))
      .returning();

    res.json({ purchase: updated });
  })
);

purchasesRouter.put(
  '/:id',
  asyncHandler(async (req, res) => {
    const data = updatePurchaseSchema.parse(req.body);
    const db = getDb();

    const [existing] = await db
      .select()
      .from(purchases)
      .where(eq(purchases.id, req.params.id))
      .limit(1);

    if (!existing) throw new AppError(404, 'Purchase not found.', 'NOT_FOUND');
    if (existing.status === 'CANCELLED') {
      throw new AppError(400, 'Cancelled purchases cannot be edited.', 'PURCHASE_CANCELLED');
    }

    const total = Number(existing.grandTotal);
    const nextPayStatus = data.paymentStatus ?? existing.paymentStatus;
    let nextPaid = data.paidAmount !== undefined ? data.paidAmount : Number(existing.paidAmount);
    if (nextPayStatus === 'PAID') nextPaid = total;
    else if (nextPayStatus === 'UNPAID') nextPaid = 0;
    else nextPaid = Math.min(total, Math.max(0, nextPaid));

    const [updated] = await db
      .update(purchases)
      .set({
        purchaseInvoiceNumber: data.purchaseInvoiceNumber ?? existing.purchaseInvoiceNumber,
        purchaseDate: data.purchaseDate ?? existing.purchaseDate,
        paymentStatus: nextPayStatus,
        paidAmount: nextPaid.toFixed(2),
        notes: data.notes !== undefined ? data.notes || null : existing.notes,
        invoicePdfUrl:
          data.invoicePdfUrl !== undefined ? data.invoicePdfUrl : existing.invoicePdfUrl,
        invoicePdfName:
          data.invoicePdfName !== undefined ? data.invoicePdfName : existing.invoicePdfName,
        updatedAt: new Date(),
      })
      .where(eq(purchases.id, existing.id))
      .returning();

    await recordAuditLog({
      userId: req.owner!.id,
      action: 'PURCHASE_UPDATED',
      entityType: 'PURCHASE',
      entityId: updated.id,
      details: {
        purchaseInvoiceNumber: updated.purchaseInvoiceNumber,
        paymentStatus: updated.paymentStatus,
        paidAmount: updated.paidAmount,
      },
      req,
    });

    res.json({ message: 'Purchase entry updated successfully.', purchase: updated });
  })
);

purchasesRouter.post(
  '/:id/cancel',
  asyncHandler(async (req, res) => {
    const db = getDb();

    const cancelled = await db.transaction(async (tx) => {
      const [purchase] = await tx
        .select()
        .from(purchases)
        .where(eq(purchases.id, req.params.id))
        .limit(1);

      if (!purchase) throw new AppError(404, 'Purchase not found.', 'NOT_FOUND');
      if (purchase.status === 'CANCELLED') {
        throw new AppError(400, 'Purchase is already cancelled.', 'ALREADY_CANCELLED');
      }

      const items = await tx
        .select()
        .from(purchaseItems)
        .where(eq(purchaseItems.purchaseId, purchase.id));

      for (const item of items) {
        const [prod] = await tx
          .select()
          .from(products)
          .where(eq(products.id, item.productId))
          .limit(1);

        if (!prod) continue;

        const newStock = prod.currentStock - item.quantity;
        if (newStock < 0) {
          throw new AppError(
            400,
            `Cannot cancel purchase because stock for "${prod.name}" has already been sold (available: ${prod.currentStock}, purchase qty: ${item.quantity}).`,
            'STOCK_ALREADY_CONSUMED'
          );
        }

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
                currentQuantity: Math.max(0, batch.currentQuantity - item.quantity),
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
          batchId: item.batchId,
          movementType: 'PURCHASE_CANCEL',
          quantityChange: -item.quantity,
          previousStock: prod.currentStock,
          newStock,
          referenceType: 'PURCHASE',
          referenceId: purchase.id,
          reason: `Cancelled Purchase #${purchase.purchaseInvoiceNumber}`,
          createdBy: req.owner!.id,
        });
      }

      const [updated] = await tx
        .update(purchases)
        .set({ status: 'CANCELLED', updatedAt: new Date() })
        .where(eq(purchases.id, purchase.id))
        .returning();

      return updated;
    });

    await recordAuditLog({
      userId: req.owner!.id,
      action: 'PURCHASE_CANCELLED',
      entityType: 'PURCHASE',
      entityId: cancelled.id,
      details: { purchaseInvoiceNumber: cancelled.purchaseInvoiceNumber },
      req,
    });

    res.json({ message: 'Purchase cancelled and stock reversed.', purchase: cancelled });
  })
);
