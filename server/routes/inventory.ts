import { Router } from 'express';
import { and, asc, desc, eq, gte, ilike, lte, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '../db/index.js';
import {
  productBatches,
  productCategories,
  products,
  stockMovements,
  suppliers,
  users,
} from '../db/schema.js';
import { requireOwner } from '../middleware/auth.js';
import { AppError, asyncHandler } from '../middleware/errorHandler.js';
import { recordAuditLog } from '../utils/audit.js';

export const inventoryRouter = Router();

inventoryRouter.use(requireOwner);

const adjustmentSchema = z.object({
  productId: z.string().uuid(),
  batchId: z.string().uuid().nullable().optional(),
  adjustmentType: z.enum(['ADJUSTMENT_IN', 'ADJUSTMENT_OUT']),
  quantity: z.coerce.number().int().min(1, 'Adjustment quantity must be at least 1'),
  reason: z.string().trim().min(3, 'A clear reason is mandatory for every stock adjustment').max(500),
  allowNegativeOverride: z.boolean().default(false),
});

/**
 * GET /api/inventory/overview
 * Real-time stock valuation, low stock, out of stock, and batch summary from Neon PostgreSQL.
 */
inventoryRouter.get(
  '/overview',
  asyncHandler(async (_req, res) => {
    const db = getDb();

    const [metricsRows, lowStockProducts, outOfStockProducts] = await Promise.all([
      db
        .select({
          totalProducts: sql<number>`count(*)::int`,
          totalStockUnits: sql<number>`coalesce(sum(${products.currentStock}), 0)::int`,
          lowStockCount: sql<number>`count(*) filter (where ${products.currentStock} > 0 and ${products.currentStock} <= ${products.minimumStockLevel})::int`,
          outOfStockCount: sql<number>`count(*) filter (where ${products.currentStock} <= 0)::int`,
          purchaseValuation: sql<string>`coalesce(sum(${products.currentStock} * ${products.purchasePrice}), 0)::numeric(14,2)::text`,
          sellingValuation: sql<string>`coalesce(sum(${products.currentStock} * ${products.sellingPrice}), 0)::numeric(14,2)::text`,
        })
        .from(products)
        .where(eq(products.isActive, true)),
      db
        .select({
          id: products.id,
          name: products.name,
          partNumber: products.partNumber,
          productSize: products.productSize,
          material: products.material,
          currentStock: products.currentStock,
          minimumStockLevel: products.minimumStockLevel,
          unit: products.unit,
          purchasePrice: products.purchasePrice,
          sellingPrice: products.sellingPrice,
          categoryName: productCategories.name,
        })
        .from(products)
        .leftJoin(productCategories, eq(products.categoryId, productCategories.id))
        .where(
          and(
            eq(products.isActive, true),
            sql`${products.currentStock} > 0`,
            sql`${products.currentStock} <= ${products.minimumStockLevel}`
          )
        )
        .orderBy(asc(products.currentStock), asc(products.name))
        .limit(100),
      db
        .select({
          id: products.id,
          name: products.name,
          partNumber: products.partNumber,
          productSize: products.productSize,
          material: products.material,
          currentStock: products.currentStock,
          minimumStockLevel: products.minimumStockLevel,
          unit: products.unit,
          categoryName: productCategories.name,
        })
        .from(products)
        .leftJoin(productCategories, eq(products.categoryId, productCategories.id))
        .where(and(eq(products.isActive, true), lte(products.currentStock, 0)))
        .orderBy(asc(products.name))
        .limit(100),
    ]);

    res.json({
      metrics: metricsRows[0] || {
        totalProducts: 0,
        totalStockUnits: 0,
        lowStockCount: 0,
        outOfStockCount: 0,
        purchaseValuation: '0.00',
        sellingValuation: '0.00',
      },
      lowStockProducts,
      outOfStockProducts,
    });
  })
);

/**
 * GET /api/inventory/batches
 */
inventoryRouter.get(
  '/batches',
  asyncHandler(async (req, res) => {
    const db = getDb();
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const onlyInStock = req.query.onlyInStock === 'true';

    const conditions = [eq(products.isActive, true)];
    if (onlyInStock) {
      conditions.push(sql`${productBatches.currentQuantity} > 0`);
    }
    if (search) {
      const pattern = `%${search}%`;
      conditions.push(
        or(
          ilike(productBatches.batchNumber, pattern),
          ilike(products.name, pattern),
          ilike(products.partNumber, pattern)
        )!
      );
    }

    const rows = await db
      .select({
        id: productBatches.id,
        productId: productBatches.productId,
        productName: products.name,
        partNumber: products.partNumber,
        material: products.material,
        productSize: products.productSize,
        unit: products.unit,
        batchNumber: productBatches.batchNumber,
        supplierName: suppliers.name,
        purchasePrice: productBatches.purchasePrice,
        sellingPrice: productBatches.sellingPrice,
        openingQuantity: productBatches.openingQuantity,
        currentQuantity: productBatches.currentQuantity,
        expiryDate: productBatches.expiryDate,
        createdAt: productBatches.createdAt,
      })
      .from(productBatches)
      .innerJoin(products, eq(productBatches.productId, products.id))
      .leftJoin(suppliers, eq(productBatches.supplierId, suppliers.id))
      .where(and(...conditions))
      .orderBy(asc(products.name), desc(productBatches.createdAt))
      .limit(300);

    res.json({ batches: rows });
  })
);

/**
 * GET /api/inventory/movements
 */
inventoryRouter.get(
  '/movements',
  asyncHandler(async (req, res) => {
    const db = getDb();
    const movementType =
      typeof req.query.movementType === 'string' ? req.query.movementType.trim() : '';
    const productId = typeof req.query.productId === 'string' ? req.query.productId.trim() : '';
    const fromDate = typeof req.query.fromDate === 'string' ? req.query.fromDate.trim() : '';
    const toDate = typeof req.query.toDate === 'string' ? req.query.toDate.trim() : '';

    const conditions = [];
    if (movementType) conditions.push(eq(stockMovements.movementType, movementType));
    if (productId) conditions.push(eq(stockMovements.productId, productId));
    if (fromDate) conditions.push(gte(stockMovements.createdAt, new Date(`${fromDate}T00:00:00Z`)));
    if (toDate) conditions.push(lte(stockMovements.createdAt, new Date(`${toDate}T23:59:59Z`)));

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const rows = await db
      .select({
        id: stockMovements.id,
        productId: stockMovements.productId,
        productName: products.name,
        partNumber: products.partNumber,
        batchNumber: productBatches.batchNumber,
        movementType: stockMovements.movementType,
        quantityChange: stockMovements.quantityChange,
        previousStock: stockMovements.previousStock,
        newStock: stockMovements.newStock,
        referenceType: stockMovements.referenceType,
        reason: stockMovements.reason,
        allowNegativeOverride: stockMovements.allowNegativeOverride,
        performedBy: users.fullName,
        createdAt: stockMovements.createdAt,
      })
      .from(stockMovements)
      .innerJoin(products, eq(stockMovements.productId, products.id))
      .leftJoin(productBatches, eq(stockMovements.batchId, productBatches.id))
      .leftJoin(users, eq(stockMovements.createdBy, users.id))
      .where(whereClause)
      .orderBy(desc(stockMovements.createdAt))
      .limit(200);

    res.json({ movements: rows });
  })
);

/**
 * POST /api/inventory/adjust
 * Explicitly authorized stock adjustment with mandatory reason, user, and date logging.
 */
inventoryRouter.post(
  '/adjust',
  asyncHandler(async (req, res) => {
    const data = adjustmentSchema.parse(req.body);
    const db = getDb();

    const delta = data.adjustmentType === 'ADJUSTMENT_IN' ? data.quantity : -data.quantity;

    const result = await db.transaction(async (tx) => {
      const [prod] = await tx
        .select()
        .from(products)
        .where(eq(products.id, data.productId))
        .limit(1);

      if (!prod) throw new AppError(404, 'Product not found.', 'NOT_FOUND');

      const previousStock = prod.currentStock;
      const newStock = previousStock + delta;

      if (newStock < 0 && !data.allowNegativeOverride) {
        throw new AppError(
          400,
          `Negative stock is blocked. Current stock is ${previousStock}; check "Explicitly authorize negative stock" if this adjustment is intentional.`,
          'NEGATIVE_STOCK_BLOCKED'
        );
      }

      if (data.batchId) {
        const [batch] = await tx
          .select()
          .from(productBatches)
          .where(and(eq(productBatches.id, data.batchId), eq(productBatches.productId, prod.id)))
          .limit(1);

        if (!batch) throw new AppError(404, 'Selected batch not found for this product.', 'NOT_FOUND');

        const newBatchQty = batch.currentQuantity + delta;
        if (newBatchQty < 0 && !data.allowNegativeOverride) {
          throw new AppError(
            400,
            `Batch "${batch.batchNumber}" only has ${batch.currentQuantity} units available.`,
            'NEGATIVE_BATCH_STOCK_BLOCKED'
          );
        }

        await tx
          .update(productBatches)
          .set({ currentQuantity: newBatchQty, updatedAt: new Date() })
          .where(eq(productBatches.id, batch.id));
      }

      await tx
        .update(products)
        .set({ currentStock: newStock, updatedAt: new Date() })
        .where(eq(products.id, prod.id));

      const [movement] = await tx
        .insert(stockMovements)
        .values({
          productId: prod.id,
          batchId: data.batchId || null,
          movementType: data.adjustmentType,
          quantityChange: delta,
          previousStock,
          newStock,
          referenceType: 'MANUAL',
          reason: data.reason,
          allowNegativeOverride: newStock < 0 && data.allowNegativeOverride,
          createdBy: req.owner!.id,
        })
        .returning();

      return { product: { id: prod.id, name: prod.name, newStock }, movement };
    });

    await recordAuditLog({
      userId: req.owner!.id,
      action: 'STOCK_ADJUSTED',
      entityType: 'PRODUCT',
      entityId: data.productId,
      details: {
        adjustmentType: data.adjustmentType,
        quantityChange: delta,
        reason: data.reason,
        allowNegativeOverride: data.allowNegativeOverride,
      },
      req,
    });

    res.status(201).json({
      message: 'Stock adjustment recorded successfully.',
      ...result,
    });
  })
);
