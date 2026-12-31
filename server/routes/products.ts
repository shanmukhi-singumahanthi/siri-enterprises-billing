import { Router } from 'express';
import { and, asc, desc, eq, ilike, inArray, lte, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '../db/index.js';
import {
  invoiceItems,
  productBatches,
  productCategories,
  products,
  purchaseItems,
  stockMovements,
  suppliers,
} from '../db/schema.js';
import { requireOwner } from '../middleware/auth.js';
import { AppError, asyncHandler } from '../middleware/errorHandler.js';
import { recordAuditLog } from '../utils/audit.js';
import { getServerCache, setServerCache } from '../utils/cache.js';
import { parseOrthoProductCsv, toCsvString } from '../utils/csv.js';

export const productsRouter = Router();

productsRouter.use(requireOwner);

const createProductSchema = z.object({
  name: z.string().trim().min(2, 'Product name is required').max(255),
  categoryId: z.string().uuid().nullable().optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  hsnSacCode: z.string().trim().min(4, 'HSN/SAC code is required').max(20),
  partNumber: z.string().trim().min(1, 'Part number is required').max(100),
  productSize: z.string().trim().max(80).nullable().optional(),
  diameter: z.string().trim().max(40).nullable().optional(),
  length: z.string().trim().max(40).nullable().optional(),
  material: z.string().trim().max(80).nullable().optional(),
  unit: z.string().trim().min(1).max(30).default('Nos'),
  purchasePrice: z.coerce.number().min(0),
  sellingPrice: z.coerce.number().min(0),
  gstRate: z.coerce.number().min(0).max(28),
  openingStock: z.coerce.number().int().min(0).default(0),
  minimumStockLevel: z.coerce.number().int().min(0).default(5),
  defaultSupplierId: z.string().uuid().nullable().optional(),
  batchNumber: z.string().trim().max(100).nullable().optional(),
  expiryDate: z.string().trim().max(20).nullable().optional(),
});

const updateProductSchema = createProductSchema.omit({
  openingStock: true,
  batchNumber: true,
  expiryDate: true,
});

const createBatchSchema = z.object({
  batchNumber: z.string().trim().min(1, 'Batch number is required').max(100),
  supplierId: z.string().uuid().nullable().optional(),
  purchasePrice: z.coerce.number().min(0),
  sellingPrice: z.coerce.number().min(0),
  quantity: z.coerce.number().int().min(0),
  manufacturingDate: z.string().trim().max(20).nullable().optional(),
  expiryDate: z.string().trim().max(20).nullable().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
});

const importCsvSchema = z.object({
  csvText: z.string().min(5, 'CSV content is empty'),
  defaultHsn: z.string().trim().min(4).max(20).default('90211000'),
  defaultGstRate: z.coerce.number().min(0).max(28).default(5),
  defaultMinStock: z.coerce.number().int().min(0).default(5),
  updateExistingPrices: z.boolean().default(false),
});

/**
 * GET /api/products
 * Supports searching by name, partNumber, HSN, or batchNumber + category/material/stock filters.
 */
productsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const db = getDb();
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const categoryId = typeof req.query.categoryId === 'string' ? req.query.categoryId.trim() : '';
    const material = typeof req.query.material === 'string' ? req.query.material.trim() : '';
    const stockStatus = typeof req.query.stockStatus === 'string' ? req.query.stockStatus.trim() : '';
    const includeInactive = req.query.includeInactive === 'true';
    const compact = req.query.compact === 'true';
    const sortBy = typeof req.query.sortBy === 'string' ? req.query.sortBy : 'name';
    const sortDir = req.query.sortDir === 'desc' ? 'desc' : 'asc';
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(200, Math.max(10, Number(req.query.limit) || 50));
    const offset = (page - 1) * limit;

    const sortColumnMap = {
      name: products.name,
      partNumber: products.partNumber,
      sellingPrice: products.sellingPrice,
      purchasePrice: products.purchasePrice,
      currentStock: products.currentStock,
      createdAt: products.createdAt,
    } as const;
    const primarySortCol =
      sortColumnMap[sortBy as keyof typeof sortColumnMap] ?? products.name;
    const primaryOrder = sortDir === 'desc' ? desc(primarySortCol) : asc(primarySortCol);

    const conditions = [];
    if (!includeInactive) {
      conditions.push(eq(products.isActive, true));
    }
    if (categoryId) {
      conditions.push(eq(products.categoryId, categoryId));
    }
    if (material) {
      conditions.push(ilike(products.material, `%${material}%`));
    }
    if (stockStatus === 'out') {
      conditions.push(lte(products.currentStock, 0));
    } else if (stockStatus === 'low') {
      conditions.push(
        and(sql`${products.currentStock} > 0`, sql`${products.currentStock} <= ${products.minimumStockLevel}`)
      );
    } else if (stockStatus === 'in_stock') {
      conditions.push(sql`${products.currentStock} > ${products.minimumStockLevel}`);
    }

    if (search) {
      // Distinguish SS 316L vs Titanium code lookups even while typing partial numbers
      // (e.g. "251", "251.80", "075", "168B" -> SS 316L only; "T251", "T001.04" -> Titanium only).
      // Excludes 1-digit diameters like "3.5" or "2.7" and 8-digit HSN codes like "90211000".
      const isPartCodeQuery = /^(?:T\d{1,5}|\d{2,4})[A-Za-z]?(?:\.\d*[A-Za-z0-9-]*)?$/i.test(search);
      const searchPattern = `%${search}%`;
      if (isPartCodeQuery) {
        const prefixPattern = `${search}%`;
        conditions.push(
          or(
            ilike(products.partNumber, prefixPattern),
            sql`EXISTS (SELECT 1 FROM product_batches pb WHERE pb.product_id = ${products.id} AND pb.batch_number ILIKE ${searchPattern})`
          )
        );
      } else {
        // Single-roundtrip search leveraging pg_trgm GIN indexes + inline EXISTS for batchNumber
        conditions.push(
          or(
            ilike(products.name, searchPattern),
            ilike(products.partNumber, searchPattern),
            ilike(products.hsnSacCode, searchPattern),
            ilike(products.productSize, searchPattern),
            ilike(products.material, searchPattern),
            sql`EXISTS (SELECT 1 FROM product_batches pb WHERE pb.product_id = ${products.id} AND pb.batch_number ILIKE ${searchPattern})`
          )
        );
      }
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const cachedSummary = getServerCache<{
      totalActive: number;
      outOfStock: number;
      lowStock: number;
      totalUnits: number;
    }>('products:summary');

    const rowsPromise = db
      .select({
        id: products.id,
        name: products.name,
        categoryId: products.categoryId,
        categoryName: productCategories.name,
        description: products.description,
        hsnSacCode: products.hsnSacCode,
        partNumber: products.partNumber,
        productSize: products.productSize,
        diameter: products.diameter,
        length: products.length,
        material: products.material,
        unit: products.unit,
        purchasePrice: products.purchasePrice,
        sellingPrice: products.sellingPrice,
        gstRate: products.gstRate,
        openingStock: products.openingStock,
        currentStock: products.currentStock,
        minimumStockLevel: products.minimumStockLevel,
        defaultSupplierId: products.defaultSupplierId,
        supplierName: suppliers.name,
        isActive: products.isActive,
        createdAt: products.createdAt,
        updatedAt: products.updatedAt,
      })
      .from(products)
      .leftJoin(productCategories, eq(products.categoryId, productCategories.id))
      .leftJoin(suppliers, eq(products.defaultSupplierId, suppliers.id))
      .where(whereClause)
      .orderBy(primaryOrder, asc(products.partNumber))
      .limit(limit)
      .offset(offset);

    const countPromise = compact
      ? Promise.resolve([{ total: 0 }])
      : db
          .select({ total: sql<number>`count(*)::int` })
          .from(products)
          .where(whereClause);

    const summaryPromise =
      compact || cachedSummary
        ? Promise.resolve(cachedSummary ? [cachedSummary] : [])
        : db
            .select({
              totalActive: sql<number>`count(*)::int`,
              outOfStock: sql<number>`count(*) filter (where ${products.currentStock} <= 0)::int`,
              lowStock: sql<number>`count(*) filter (where ${products.currentStock} > 0 and ${products.currentStock} <= ${products.minimumStockLevel})::int`,
              totalUnits: sql<number>`coalesce(sum(${products.currentStock}), 0)::int`,
            })
            .from(products)
            .where(eq(products.isActive, true));

    const [rows, countResult, summaryResult] = await Promise.all([
      rowsPromise,
      countPromise,
      summaryPromise,
    ]);

    if (!compact && !cachedSummary && summaryResult[0]) {
      setServerCache('products:summary', summaryResult[0], 20_000);
    }

    // Fetch batches for the current page of products
    const productIds = rows.map((r) => r.id);
    const batches =
      productIds.length > 0
        ? await db
            .select()
            .from(productBatches)
            .where(inArray(productBatches.productId, productIds))
            .orderBy(desc(productBatches.createdAt))
        : [];

    const batchesByProduct = new Map<string, typeof batches>();
    for (const b of batches) {
      const list = batchesByProduct.get(b.productId) || [];
      list.push(b);
      batchesByProduct.set(b.productId, list);
    }

    const enriched = rows.map((p) => ({
      ...p,
      batches: batchesByProduct.get(p.id) || [],
    }));

    const total = countResult[0]?.total ?? 0;

    res.json({
      products: enriched,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
      summary: summaryResult[0] ?? {
        totalActive: 0,
        outOfStock: 0,
        lowStock: 0,
        totalUnits: 0,
      },
    });
  })
);

/**
 * GET /api/products/export
 * Exports all active products as an Excel-compatible CSV file.
 */
productsRouter.get(
  '/export',
  asyncHandler(async (_req, res) => {
    const db = getDb();
    const rows = await db
      .select({
        name: products.name,
        partNumber: products.partNumber,
        categoryName: productCategories.name,
        hsnSacCode: products.hsnSacCode,
        productSize: products.productSize,
        diameter: products.diameter,
        length: products.length,
        material: products.material,
        unit: products.unit,
        purchasePrice: products.purchasePrice,
        sellingPrice: products.sellingPrice,
        gstRate: products.gstRate,
        currentStock: products.currentStock,
        minimumStockLevel: products.minimumStockLevel,
        supplierName: suppliers.name,
      })
      .from(products)
      .leftJoin(productCategories, eq(products.categoryId, productCategories.id))
      .leftJoin(suppliers, eq(products.defaultSupplierId, suppliers.id))
      .where(eq(products.isActive, true))
      .orderBy(asc(products.name), asc(products.partNumber));

    const headers = [
      'Product Name',
      'Part Number',
      'Category',
      'HSN/SAC',
      'Product Size',
      'Diameter',
      'Length',
      'Material',
      'Unit',
      'Purchase Price',
      'Selling Price',
      'GST Rate (%)',
      'Current Stock',
      'Min Stock Level',
      'Default Supplier',
    ];

    const csvRows = rows.map((r) => [
      r.name,
      r.partNumber,
      r.categoryName || '',
      r.hsnSacCode,
      r.productSize || '',
      r.diameter || '',
      r.length || '',
      r.material || '',
      r.unit,
      r.purchasePrice,
      r.sellingPrice,
      r.gstRate,
      r.currentStock,
      r.minimumStockLevel,
      r.supplierName || '',
    ]);

    const csv = toCsvString(headers, csvRows);
    const dateStamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="siri-enterprises-products-${dateStamp}.csv"`
    );
    res.send(csv);
  })
);

/**
 * POST /api/products/import
 * Imports either Standard SIRI Product CSV or Hardik Dual-Column SS 316L / Titanium MRP Price List CSV.
 */
productsRouter.post(
  '/import',
  asyncHandler(async (req, res) => {
    const data = importCsvSchema.parse(req.body);
    const parsed = parseOrthoProductCsv(data.csvText, {
      defaultHsn: data.defaultHsn,
      defaultGstRate: data.defaultGstRate,
      defaultMinStock: data.defaultMinStock,
    });

    if (parsed.products.length === 0) {
      throw new AppError(
        400,
        'No valid products were found in the uploaded CSV file. Please check the column headers.',
        'EMPTY_IMPORT'
      );
    }

    const db = getDb();

    const stats = {
      format: parsed.format,
      parsedCount: parsed.products.length,
      inserted: 0,
      updated: 0,
      skippedExisting: 0,
      skippedInvalid: parsed.skippedRows,
      categoriesCreated: 0,
    };

    await db.transaction(async (tx) => {
      // 1. Resolve / create all categories needed
      const existingCats = await tx.select().from(productCategories);
      const catMap = new Map<string, string>();
      for (const c of existingCats) {
        catMap.set(c.name.toLowerCase(), c.id);
      }

      const neededCatNames = Array.from(
        new Set(parsed.products.map((p) => p.categoryName.trim()).filter(Boolean))
      );

      for (const catName of neededCatNames) {
        const key = catName.toLowerCase();
        if (!catMap.has(key)) {
          const [createdCat] = await tx
            .insert(productCategories)
            .values({ name: catName })
            .onConflictDoNothing()
            .returning();
          if (createdCat) {
            catMap.set(key, createdCat.id);
            stats.categoriesCreated++;
          } else {
            const [refetched] = await tx
              .select()
              .from(productCategories)
              .where(eq(productCategories.name, catName))
              .limit(1);
            if (refetched) catMap.set(key, refetched.id);
          }
        }
      }

      // 2. Load existing partNumber+size keys for safe upsert
      const existingProducts = await tx
        .select({
          id: products.id,
          partNumber: products.partNumber,
          productSize: products.productSize,
        })
        .from(products);

      const existingMap = new Map<string, string>();
      for (const ep of existingProducts) {
        existingMap.set(`${ep.partNumber}::${ep.productSize || ''}`.toLowerCase(), ep.id);
      }

      for (const item of parsed.products) {
        const categoryId = catMap.get(item.categoryName.toLowerCase()) || null;
        const uniqueKey = `${item.partNumber}::${item.productSize || ''}`.toLowerCase();
        const existingId = existingMap.get(uniqueKey);

        if (existingId) {
          if (data.updateExistingPrices) {
            await tx
              .update(products)
              .set({
                name: item.name,
                categoryId,
                sellingPrice: item.sellingPrice,
                ...(Number(item.purchasePrice) > 0 ? { purchasePrice: item.purchasePrice } : {}),
                material: item.material,
                diameter: item.diameter,
                length: item.length,
                updatedAt: new Date(),
              })
              .where(eq(products.id, existingId));
            stats.updated++;
          } else {
            stats.skippedExisting++;
          }
          continue;
        }

        const [inserted] = await tx
          .insert(products)
          .values({
            name: item.name,
            categoryId,
            description: item.description,
            hsnSacCode: item.hsnSacCode,
            partNumber: item.partNumber,
            productSize: item.productSize,
            diameter: item.diameter,
            length: item.length,
            material: item.material,
            unit: item.unit,
            purchasePrice: item.purchasePrice,
            sellingPrice: item.sellingPrice,
            gstRate: item.gstRate,
            openingStock: item.openingStock,
            currentStock: item.openingStock,
            minimumStockLevel: item.minimumStockLevel,
          })
          .returning();

        existingMap.set(uniqueKey, inserted.id);
        stats.inserted++;

        if (item.openingStock > 0 || item.batchNumber) {
          const batchCode = item.batchNumber || `OPEN-${inserted.partNumber}`;
          const [batch] = await tx
            .insert(productBatches)
            .values({
              productId: inserted.id,
              batchNumber: batchCode.slice(0, 100),
              purchasePrice: item.purchasePrice,
              sellingPrice: item.sellingPrice,
              openingQuantity: item.openingStock,
              currentQuantity: item.openingStock,
            })
            .returning();

          if (item.openingStock > 0) {
            await tx.insert(stockMovements).values({
              productId: inserted.id,
              batchId: batch.id,
              movementType: 'OPENING',
              quantityChange: item.openingStock,
              previousStock: 0,
              newStock: item.openingStock,
              referenceType: 'PRODUCT_OPENING',
              referenceId: inserted.id,
              reason: 'Opening stock via CSV import',
              createdBy: req.owner!.id,
            });
          }
        }
      }
    });

    await recordAuditLog({
      userId: req.owner!.id,
      action: 'PRODUCTS_CSV_IMPORTED',
      entityType: 'PRODUCT',
      details: stats,
      req,
    });

    res.status(201).json({
      message: `Import complete: ${stats.inserted} added, ${stats.updated} updated, ${stats.skippedExisting} already existed.`,
      stats,
    });
  })
);

/**
 * GET /api/products/:id
 */
productsRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const db = getDb();
    const [product] = await db
      .select()
      .from(products)
      .where(eq(products.id, req.params.id))
      .limit(1);

    if (!product) {
      throw new AppError(404, 'Product not found.', 'NOT_FOUND');
    }

    const [batches, movements] = await Promise.all([
      db
        .select()
        .from(productBatches)
        .where(eq(productBatches.productId, product.id))
        .orderBy(desc(productBatches.createdAt)),
      db
        .select()
        .from(stockMovements)
        .where(eq(stockMovements.productId, product.id))
        .orderBy(desc(stockMovements.createdAt))
        .limit(50),
    ]);

    res.json({ product, batches, movements });
  })
);

/**
 * POST /api/products
 * Transactionally creates a product, optional opening batch, and opening stock movement.
 */
productsRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const data = createProductSchema.parse(req.body);
    const db = getDb();

    const created = await db.transaction(async (tx) => {
      const [product] = await tx
        .insert(products)
        .values({
          name: data.name,
          categoryId: data.categoryId || null,
          description: data.description || null,
          hsnSacCode: data.hsnSacCode,
          partNumber: data.partNumber,
          productSize: data.productSize || null,
          diameter: data.diameter || null,
          length: data.length || null,
          material: data.material || null,
          unit: data.unit,
          purchasePrice: data.purchasePrice.toFixed(2),
          sellingPrice: data.sellingPrice.toFixed(2),
          gstRate: data.gstRate.toFixed(2),
          openingStock: data.openingStock,
          currentStock: data.openingStock,
          minimumStockLevel: data.minimumStockLevel,
          defaultSupplierId: data.defaultSupplierId || null,
        })
        .returning();

      if (data.openingStock > 0 || data.batchNumber) {
        const batchNo = data.batchNumber?.trim() || `OPEN-${data.partNumber}`;
        const [batch] = await tx
          .insert(productBatches)
          .values({
            productId: product.id,
            batchNumber: batchNo.slice(0, 100),
            supplierId: data.defaultSupplierId || null,
            purchasePrice: data.purchasePrice.toFixed(2),
            sellingPrice: data.sellingPrice.toFixed(2),
            openingQuantity: data.openingStock,
            currentQuantity: data.openingStock,
            expiryDate: data.expiryDate || null,
          })
          .returning();

        if (data.openingStock > 0) {
          await tx.insert(stockMovements).values({
            productId: product.id,
            batchId: batch.id,
            movementType: 'OPENING',
            quantityChange: data.openingStock,
            previousStock: 0,
            newStock: data.openingStock,
            referenceType: 'PRODUCT_OPENING',
            referenceId: product.id,
            reason: 'Initial opening stock on product creation',
            createdBy: req.owner!.id,
          });
        }
      }

      return product;
    });

    await recordAuditLog({
      userId: req.owner!.id,
      action: 'PRODUCT_CREATED',
      entityType: 'PRODUCT',
      entityId: created.id,
      details: { name: created.name, partNumber: created.partNumber },
      req,
    });

    res.status(201).json({ product: created });
  })
);

/**
 * PUT /api/products/:id
 * Updates product metadata/prices without modifying any historical invoice_items.
 */
productsRouter.put(
  '/:id',
  asyncHandler(async (req, res) => {
    const data = updateProductSchema.parse(req.body);
    const db = getDb();

    const [updated] = await db
      .update(products)
      .set({
        name: data.name,
        categoryId: data.categoryId || null,
        description: data.description || null,
        hsnSacCode: data.hsnSacCode,
        partNumber: data.partNumber,
        productSize: data.productSize || null,
        diameter: data.diameter || null,
        length: data.length || null,
        material: data.material || null,
        unit: data.unit,
        purchasePrice: data.purchasePrice.toFixed(2),
        sellingPrice: data.sellingPrice.toFixed(2),
        gstRate: data.gstRate.toFixed(2),
        minimumStockLevel: data.minimumStockLevel,
        defaultSupplierId: data.defaultSupplierId || null,
        updatedAt: new Date(),
      })
      .where(eq(products.id, req.params.id))
      .returning();

    if (!updated) {
      throw new AppError(404, 'Product not found.', 'NOT_FOUND');
    }

    await recordAuditLog({
      userId: req.owner!.id,
      action: 'PRODUCT_UPDATED',
      entityType: 'PRODUCT',
      entityId: updated.id,
      details: { name: updated.name, partNumber: updated.partNumber, sellingPrice: updated.sellingPrice },
      req,
    });

    res.json({ product: updated });
  })
);

/**
 * DELETE /api/products/:id
 * Validates that product has no invoice/purchase history before hard deleting.
 */
productsRouter.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const db = getDb();
    const productId = req.params.id;

    const [existing] = await db
      .select()
      .from(products)
      .where(eq(products.id, productId))
      .limit(1);

    if (!existing) {
      throw new AppError(404, 'Product not found.', 'NOT_FOUND');
    }

    const [inInvoices, inPurchases, inMovements] = await Promise.all([
      db.select({ id: invoiceItems.id }).from(invoiceItems).where(eq(invoiceItems.productId, productId)).limit(1),
      db.select({ id: purchaseItems.id }).from(purchaseItems).where(eq(purchaseItems.productId, productId)).limit(1),
      db.select({ id: stockMovements.id }).from(stockMovements).where(eq(stockMovements.productId, productId)).limit(1),
    ]);

    if (inInvoices.length > 0 || inPurchases.length > 0 || inMovements.length > 0) {
      if (req.query.archive === 'true') {
        await db
          .update(products)
          .set({ isActive: false, updatedAt: new Date() })
          .where(eq(products.id, productId));

        await recordAuditLog({
          userId: req.owner!.id,
          action: 'PRODUCT_ARCHIVED',
          entityType: 'PRODUCT',
          entityId: productId,
          details: { name: existing.name, partNumber: existing.partNumber },
          req,
        });

        res.json({ message: 'Product archived (historical records preserved).', archived: true });
        return;
      }

      throw new AppError(
        409,
        'This product has invoice, purchase, or stock ledger history and cannot be permanently deleted. Archive it instead to preserve audit history.',
        'PRODUCT_HAS_HISTORY'
      );
    }

    await db.delete(products).where(eq(products.id, productId));

    await recordAuditLog({
      userId: req.owner!.id,
      action: 'PRODUCT_DELETED',
      entityType: 'PRODUCT',
      entityId: productId,
      details: { name: existing.name, partNumber: existing.partNumber },
      req,
    });

    res.json({ message: 'Product deleted permanently.', archived: false });
  })
);

/**
 * POST /api/products/:id/batches
 * Adds a new batch (or tops up stock cleanly) in a transaction with stock movement audit trail.
 */
productsRouter.post(
  '/:id/batches',
  asyncHandler(async (req, res) => {
    const data = createBatchSchema.parse(req.body);
    const db = getDb();
    const productId = req.params.id;

    const result = await db.transaction(async (tx) => {
      const [product] = await tx
        .select()
        .from(products)
        .where(eq(products.id, productId))
        .limit(1);

      if (!product) {
        throw new AppError(404, 'Product not found.', 'NOT_FOUND');
      }

      const [batch] = await tx
        .insert(productBatches)
        .values({
          productId,
          batchNumber: data.batchNumber,
          supplierId: data.supplierId || product.defaultSupplierId || null,
          purchasePrice: data.purchasePrice.toFixed(2),
          sellingPrice: data.sellingPrice.toFixed(2),
          openingQuantity: data.quantity,
          currentQuantity: data.quantity,
          manufacturingDate: data.manufacturingDate || null,
          expiryDate: data.expiryDate || null,
          notes: data.notes || null,
        })
        .returning();

      const previousStock = product.currentStock;
      const newStock = previousStock + data.quantity;

      await tx
        .update(products)
        .set({ currentStock: newStock, updatedAt: new Date() })
        .where(eq(products.id, productId));

      if (data.quantity > 0) {
        await tx.insert(stockMovements).values({
          productId,
          batchId: batch.id,
          movementType: 'ADJUSTMENT_IN',
          quantityChange: data.quantity,
          previousStock,
          newStock,
          referenceType: 'MANUAL',
          referenceId: batch.id,
          reason: data.notes || `Added batch ${data.batchNumber}`,
          createdBy: req.owner!.id,
        });
      }

      return { batch, newStock };
    });

    await recordAuditLog({
      userId: req.owner!.id,
      action: 'BATCH_ADDED',
      entityType: 'PRODUCT_BATCH',
      entityId: result.batch.id,
      details: { productId, batchNumber: data.batchNumber, quantity: data.quantity },
      req,
    });

    res.status(201).json(result);
  })
);

/**
 * PATCH /api/products/:id/status
 * Activate or deactivate a product without deleting historical records.
 */
productsRouter.patch(
  '/:id/status',
  asyncHandler(async (req, res) => {
    const isActive = Boolean(req.body?.isActive);
    const db = getDb();

    const [updated] = await db
      .update(products)
      .set({ isActive, updatedAt: new Date() })
      .where(eq(products.id, req.params.id))
      .returning();

    if (!updated) {
      throw new AppError(404, 'Product not found.', 'NOT_FOUND');
    }

    await recordAuditLog({
      userId: req.owner!.id,
      action: isActive ? 'PRODUCT_ACTIVATED' : 'PRODUCT_DEACTIVATED',
      entityType: 'PRODUCT',
      entityId: updated.id,
      details: { name: updated.name, partNumber: updated.partNumber, isActive },
      req,
    });

    res.json({
      message: isActive ? 'Product activated.' : 'Product deactivated.',
      product: updated,
    });
  })
);

const updateBatchSchema = z.object({
  batchNumber: z.string().trim().min(1, 'Batch number is required').max(100),
  purchasePrice: z.coerce.number().min(0),
  sellingPrice: z.coerce.number().min(0),
  manufacturingDate: z.string().trim().max(20).nullable().optional(),
  expiryDate: z.string().trim().max(20).nullable().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
});

/**
 * PATCH /api/products/:id/batches/:batchId
 * Edit batch metadata (batch number, prices, expiry date, notes) with audit trail.
 */
productsRouter.patch(
  '/:id/batches/:batchId',
  asyncHandler(async (req, res) => {
    const data = updateBatchSchema.parse(req.body);
    const db = getDb();

    const [updated] = await db
      .update(productBatches)
      .set({
        batchNumber: data.batchNumber,
        purchasePrice: data.purchasePrice.toFixed(2),
        sellingPrice: data.sellingPrice.toFixed(2),
        manufacturingDate: data.manufacturingDate || null,
        expiryDate: data.expiryDate || null,
        notes: data.notes || null,
        updatedAt: new Date(),
      })
      .where(
        and(eq(productBatches.id, req.params.batchId), eq(productBatches.productId, req.params.id))
      )
      .returning();

    if (!updated) {
      throw new AppError(404, 'Batch not found for this product.', 'NOT_FOUND');
    }

    await recordAuditLog({
      userId: req.owner!.id,
      action: 'BATCH_UPDATED',
      entityType: 'PRODUCT_BATCH',
      entityId: updated.id,
      details: {
        productId: req.params.id,
        batchNumber: updated.batchNumber,
        expiryDate: updated.expiryDate,
      },
      req,
    });

    res.json({ message: 'Batch updated successfully.', batch: updated });
  })
);

/**
 * DELETE /api/products/:id/batches/:batchId
 * Safely deletes a batch ONLY when stock is 0 and no invoice/purchase references it.
 */
productsRouter.delete(
  '/:id/batches/:batchId',
  asyncHandler(async (req, res) => {
    const db = getDb();
    const { id: productId, batchId } = req.params;

    const [batch] = await db
      .select()
      .from(productBatches)
      .where(and(eq(productBatches.id, batchId), eq(productBatches.productId, productId)))
      .limit(1);

    if (!batch) {
      throw new AppError(404, 'Batch not found for this product.', 'NOT_FOUND');
    }

    if (batch.currentQuantity !== 0) {
      throw new AppError(
        400,
        `Cannot delete batch "${batch.batchNumber}" while ${batch.currentQuantity} unit(s) remain in stock. Adjust stock to 0 first.`,
        'BATCH_HAS_STOCK'
      );
    }

    const [invRef, purRef] = await Promise.all([
      db.select({ id: invoiceItems.id }).from(invoiceItems).where(eq(invoiceItems.batchId, batchId)).limit(1),
      db.select({ id: purchaseItems.id }).from(purchaseItems).where(eq(purchaseItems.batchId, batchId)).limit(1),
    ]);

    if (invRef.length > 0 || purRef.length > 0) {
      throw new AppError(
        409,
        `Batch "${batch.batchNumber}" is referenced by historical invoices or purchases and cannot be deleted.`,
        'BATCH_IN_USE'
      );
    }

    await db.delete(productBatches).where(eq(productBatches.id, batchId));

    await recordAuditLog({
      userId: req.owner!.id,
      action: 'BATCH_DELETED',
      entityType: 'PRODUCT_BATCH',
      entityId: batchId,
      details: { productId, batchNumber: batch.batchNumber },
      req,
    });

    res.json({ message: `Batch "${batch.batchNumber}" deleted.` });
  })
);
