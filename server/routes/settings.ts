import { Router } from 'express';
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '../db/index.js';
import {
  auditLogs,
  companySettings,
  customers,
  expenses,
  invoiceItems,
  invoices,
  paymentAllocations,
  payments,
  productBatches,
  productCategories,
  products,
  purchaseItems,
  purchases,
  stockMovements,
  suppliers,
} from '../db/schema.js';
import { requireOwner } from '../middleware/auth.js';
import { AppError, asyncHandler } from '../middleware/errorHandler.js';
import { recordAuditLog } from '../utils/audit.js';
import { SIRI_COMPANY_DEFAULTS } from '../../shared/types.js';

export const settingsRouter = Router();

settingsRouter.use(requireOwner);

const safeImageUrlSchema = z
  .string()
  .max(2_000_000)
  .refine(
    (v) => {
      const s = v.trim();
      if (!s) return true;
      return (
        /^https?:\/\//i.test(s) ||
        s.startsWith('/') ||
        /^data:image\/(png|jpeg|jpg|webp|gif);base64,[a-zA-Z0-9+/=\s]+$/i.test(s)
      );
    },
    'Logo must be a valid http(s) URL, relative image path, or PNG/JPG/WebP/GIF data URI.'
  )
  .nullable()
  .optional();

const updateSettingsSchema = z.object({
  companyName: z.string().trim().min(2).max(200),
  tagline: z.string().trim().max(200).default('House of Ortho Tools'),
  partnerBrand: z.string().trim().max(200).default('HARDIK INTERNATIONAL PVT. LTD.'),
  ownerName: z.string().trim().min(2).max(200),
  businessCategory: z.string().trim().min(2).max(255),
  addressLine1: z.string().trim().min(5),
  city: z.string().trim().min(2).max(100),
  district: z.string().trim().min(2).max(100),
  state: z.string().trim().min(2).max(100),
  stateCode: z.string().trim().min(1).max(5),
  pincode: z.string().trim().min(4).max(10),
  country: z.string().trim().min(2).max(60).default('INDIA'),
  phonePrimary: z.string().trim().min(7).max(30),
  phoneSecondary: z.string().trim().max(30).nullable().optional(),
  emailPrimary: z.string().trim().email().max(255),
  emailSecondary: z.string().trim().email().max(255).or(z.literal('')).nullable().optional(),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/, 'Enter a valid 15-character Indian GSTIN'),
  msmeNumber: z.string().trim().max(40).default(''),
  logoUrl: safeImageUrlSchema,
  partnerLogoUrl: safeImageUrlSchema,
  bankName: z.string().trim().max(150).nullable().optional(),
  bankBranch: z.string().trim().max(150).nullable().optional(),
  bankAccountNumber: z.string().trim().max(50).nullable().optional(),
  bankIfsc: z.string().trim().toUpperCase().max(20).nullable().optional(),
  bankAccountHolder: z.string().trim().max(200).nullable().optional(),
  upiId: z.string().trim().max(120).nullable().optional(),
  invoicePrefix: z.string().trim().min(1).max(20),
  invoiceNumberFormat: z.string().trim().min(3).max(50),
  defaultPaymentTerms: z.string().trim().min(1).max(100),
  defaultGstRate: z.coerce.number().min(0).max(28),
  defaultLowStockThreshold: z.coerce.number().int().min(0).max(10000),
  invoiceDeclaration: z.string().trim().min(5),
  invoiceTerms: z.string().trim().default(''),
  availableUnits: z.array(z.string().trim().min(1).max(30)).min(1),
  gstRates: z.array(z.coerce.number().min(0).max(28)).min(1),
});

const categorySchema = z.object({
  name: z.string().trim().min(2, 'Category name is required').max(120),
  description: z.string().trim().max(500).nullable().optional(),
});

async function ensureSettingsRow() {
  const db = getDb();
  const rows = await db.select().from(companySettings).limit(1);
  if (rows.length > 0) return rows[0];

  const [created] = await db
    .insert(companySettings)
    .values({
      companyName: SIRI_COMPANY_DEFAULTS.companyName,
      tagline: SIRI_COMPANY_DEFAULTS.tagline,
      partnerBrand: SIRI_COMPANY_DEFAULTS.partnerBrand,
      ownerName: SIRI_COMPANY_DEFAULTS.ownerName,
      businessCategory: SIRI_COMPANY_DEFAULTS.businessCategory,
      addressLine1: SIRI_COMPANY_DEFAULTS.addressLine1,
      city: SIRI_COMPANY_DEFAULTS.city,
      district: SIRI_COMPANY_DEFAULTS.district,
      state: SIRI_COMPANY_DEFAULTS.state,
      stateCode: SIRI_COMPANY_DEFAULTS.stateCode,
      pincode: SIRI_COMPANY_DEFAULTS.pincode,
      country: SIRI_COMPANY_DEFAULTS.country,
      phonePrimary: SIRI_COMPANY_DEFAULTS.phonePrimary,
      phoneSecondary: SIRI_COMPANY_DEFAULTS.phoneSecondary,
      emailPrimary: SIRI_COMPANY_DEFAULTS.emailPrimary,
      emailSecondary: SIRI_COMPANY_DEFAULTS.emailSecondary,
      gstin: SIRI_COMPANY_DEFAULTS.gstin,
      msmeNumber: SIRI_COMPANY_DEFAULTS.msmeNumber,
      invoicePrefix: SIRI_COMPANY_DEFAULTS.invoicePrefix,
      invoiceNumberFormat: SIRI_COMPANY_DEFAULTS.invoiceNumberFormat,
      defaultPaymentTerms: SIRI_COMPANY_DEFAULTS.defaultPaymentTerms,
      defaultGstRate: SIRI_COMPANY_DEFAULTS.defaultGstRate,
      defaultLowStockThreshold: SIRI_COMPANY_DEFAULTS.defaultLowStockThreshold,
      invoiceDeclaration: SIRI_COMPANY_DEFAULTS.invoiceDeclaration,
      invoiceTerms: SIRI_COMPANY_DEFAULTS.invoiceTerms,
      availableUnits: [...SIRI_COMPANY_DEFAULTS.availableUnits],
      gstRates: [...SIRI_COMPANY_DEFAULTS.gstRates],
    })
    .returning();
  return created;
}

settingsRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    const db = getDb();
    const [settings, categories] = await Promise.all([
      ensureSettingsRow(),
      db.select().from(productCategories).orderBy(productCategories.name),
    ]);
    res.json({ settings, categories });
  })
);

settingsRouter.put(
  '/',
  asyncHandler(async (req, res) => {
    const data = updateSettingsSchema.parse(req.body);
    const db = getDb();
    const existing = await ensureSettingsRow();

    const uniqueUnits = Array.from(new Set(data.availableUnits.map((u) => u.trim()).filter(Boolean)));
    const uniqueGstRates = Array.from(new Set(data.gstRates)).sort((a, b) => a - b);

    const [updated] = await db
      .update(companySettings)
      .set({
        companyName: data.companyName,
        tagline: data.tagline,
        partnerBrand: data.partnerBrand,
        ownerName: data.ownerName,
        businessCategory: data.businessCategory,
        addressLine1: data.addressLine1,
        city: data.city,
        district: data.district,
        state: data.state,
        stateCode: data.stateCode,
        pincode: data.pincode,
        country: data.country,
        phonePrimary: data.phonePrimary,
        phoneSecondary: data.phoneSecondary || null,
        emailPrimary: data.emailPrimary,
        emailSecondary: data.emailSecondary || null,
        gstin: data.gstin,
        msmeNumber: data.msmeNumber,
        logoUrl: data.logoUrl === undefined ? existing.logoUrl : data.logoUrl,
        partnerLogoUrl:
          data.partnerLogoUrl === undefined ? existing.partnerLogoUrl : data.partnerLogoUrl,
        bankName: data.bankName || null,
        bankBranch: data.bankBranch || null,
        bankAccountNumber: data.bankAccountNumber || null,
        bankIfsc: data.bankIfsc || null,
        bankAccountHolder: data.bankAccountHolder || data.companyName,
        upiId: data.upiId || null,
        invoicePrefix: data.invoicePrefix,
        invoiceNumberFormat: data.invoiceNumberFormat,
        defaultPaymentTerms: data.defaultPaymentTerms,
        defaultGstRate: data.defaultGstRate.toFixed(2),
        defaultLowStockThreshold: data.defaultLowStockThreshold,
        invoiceDeclaration: data.invoiceDeclaration,
        invoiceTerms: data.invoiceTerms,
        availableUnits: uniqueUnits,
        gstRates: uniqueGstRates,
        updatedAt: new Date(),
      })
      .where(eq(companySettings.id, existing.id))
      .returning();

    await recordAuditLog({
      userId: req.owner!.id,
      action: 'SETTINGS_UPDATED',
      entityType: 'COMPANY_SETTINGS',
      entityId: String(updated.id),
      details: { companyName: updated.companyName, gstin: updated.gstin },
      req,
    });

    res.json({ message: 'Company settings saved successfully.', settings: updated });
  })
);

// Product Categories CRUD
settingsRouter.get(
  '/categories',
  asyncHandler(async (_req, res) => {
    const db = getDb();
    const categories = await db.select().from(productCategories).orderBy(productCategories.name);
    res.json({ categories });
  })
);

settingsRouter.post(
  '/categories',
  asyncHandler(async (req, res) => {
    const data = categorySchema.parse(req.body);
    const db = getDb();

    const [created] = await db
      .insert(productCategories)
      .values({
        name: data.name,
        description: data.description || null,
      })
      .returning();

    await recordAuditLog({
      userId: req.owner!.id,
      action: 'CATEGORY_CREATED',
      entityType: 'PRODUCT_CATEGORY',
      entityId: created.id,
      details: { name: created.name },
      req,
    });

    res.status(201).json({ category: created });
  })
);

settingsRouter.put(
  '/categories/:id',
  asyncHandler(async (req, res) => {
    const data = categorySchema.parse(req.body);
    const db = getDb();
    const [updated] = await db
      .update(productCategories)
      .set({
        name: data.name,
        description: data.description || null,
        updatedAt: new Date(),
      })
      .where(eq(productCategories.id, req.params.id))
      .returning();

    if (!updated) {
      throw new AppError(404, 'Product category not found.', 'NOT_FOUND');
    }

    res.json({ category: updated });
  })
);

settingsRouter.delete(
  '/categories/:id',
  asyncHandler(async (req, res) => {
    const db = getDb();
    const linkedProducts = await db
      .select({ id: products.id })
      .from(products)
      .where(eq(products.categoryId, req.params.id))
      .limit(1);

    if (linkedProducts.length > 0) {
      throw new AppError(
        400,
        'This category is assigned to existing products. Reassign those products before deleting it.',
        'CATEGORY_IN_USE'
      );
    }

    const [deleted] = await db
      .delete(productCategories)
      .where(eq(productCategories.id, req.params.id))
      .returning();

    if (!deleted) {
      throw new AppError(404, 'Product category not found.', 'NOT_FOUND');
    }

    await recordAuditLog({
      userId: req.owner!.id,
      action: 'CATEGORY_DELETED',
      entityType: 'PRODUCT_CATEGORY',
      entityId: deleted.id,
      details: { name: deleted.name },
      req,
    });

    res.json({ message: 'Category deleted.' });
  })
);

// Audit Logs viewer
settingsRouter.get(
  '/audit-logs',
  asyncHandler(async (req, res) => {
    const limit = Math.min(200, Math.max(10, Number(req.query.limit) || 50));
    const db = getDb();
    const logs = await db
      .select()
      .from(auditLogs)
      .orderBy(desc(auditLogs.createdAt))
      .limit(limit);
    res.json({ logs });
  })
);

// Full JSON Database Backup Export
settingsRouter.get(
  '/backup',
  asyncHandler(async (req, res) => {
    const db = getDb();
    const [
      settingsRows,
      categoryRows,
      supplierRows,
      productRows,
      batchRows,
      customerRows,
      invoiceRows,
      invoiceItemRows,
      purchaseRows,
      purchaseItemRows,
      paymentRows,
      allocationRows,
      stockMovementRows,
      expenseRows,
    ] = await Promise.all([
      db.select().from(companySettings),
      db.select().from(productCategories),
      db.select().from(suppliers),
      db.select().from(products),
      db.select().from(productBatches),
      db.select().from(customers),
      db.select().from(invoices),
      db.select().from(invoiceItems),
      db.select().from(purchases),
      db.select().from(purchaseItems),
      db.select().from(payments),
      db.select().from(paymentAllocations),
      db.select().from(stockMovements),
      db.select().from(expenses),
    ]);

    const backupPayload = {
      schemaVersion: '1.0',
      application: 'SIRI ENTERPRISES – Ortho Tools Billing & Inventory',
      exportedAt: new Date().toISOString(),
      exportedBy: req.owner!.email,
      data: {
        companySettings: settingsRows,
        productCategories: categoryRows,
        suppliers: supplierRows,
        products: productRows,
        productBatches: batchRows,
        customers: customerRows,
        invoices: invoiceRows,
        invoiceItems: invoiceItemRows,
        purchases: purchaseRows,
        purchaseItems: purchaseItemRows,
        payments: paymentRows,
        paymentAllocations: allocationRows,
        stockMovements: stockMovementRows,
        expenses: expenseRows,
      },
    };

    await recordAuditLog({
      userId: req.owner!.id,
      action: 'DATABASE_BACKUP_EXPORTED',
      entityType: 'SYSTEM',
      details: {
        counts: {
          products: productRows.length,
          customers: customerRows.length,
          invoices: invoiceRows.length,
          payments: paymentRows.length,
        },
      },
      req,
    });

    const dateStamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="siri-enterprises-backup-${dateStamp}.json"`
    );
    res.send(JSON.stringify(backupPayload, null, 2));
  })
);

const restoreSchema = z.object({
  confirmRestore: z.literal(true),
  backup: z.object({
    schemaVersion: z.string(),
    data: z.object({
      companySettings: z.array(z.record(z.unknown())).optional(),
      productCategories: z.array(z.record(z.unknown())).optional(),
      suppliers: z.array(z.record(z.unknown())).optional(),
      products: z.array(z.record(z.unknown())).optional(),
      productBatches: z.array(z.record(z.unknown())).optional(),
      customers: z.array(z.record(z.unknown())).optional(),
    }),
  }),
});

/**
 * POST /api/settings/restore
 * Restores master data (settings, categories, suppliers, products, batches, customers)
 * safely inside a single transaction using upsert semantics so historical invoices/users are never wiped accidentally.
 */
settingsRouter.post(
  '/restore',
  asyncHandler(async (req, res) => {
    const parsed = restoreSchema.parse(req.body);
    const { data } = parsed.backup;
    const db = getDb();

    const restoredCounts = {
      categories: 0,
      suppliers: 0,
      products: 0,
      batches: 0,
      customers: 0,
    };

    await db.transaction(async (tx) => {
      if (data.productCategories?.length) {
        for (const row of data.productCategories) {
          if (typeof row.name === 'string') {
            await tx
              .insert(productCategories)
              .values({
                id: typeof row.id === 'string' ? row.id : undefined,
                name: row.name,
                description: typeof row.description === 'string' ? row.description : null,
                isActive: typeof row.isActive === 'boolean' ? row.isActive : true,
              })
              .onConflictDoNothing();
            restoredCounts.categories++;
          }
        }
      }

      if (data.suppliers?.length) {
        for (const row of data.suppliers) {
          if (typeof row.name === 'string') {
            await tx
              .insert(suppliers)
              .values({
                id: typeof row.id === 'string' ? row.id : undefined,
                name: row.name,
                contactPerson: typeof row.contactPerson === 'string' ? row.contactPerson : null,
                phone: typeof row.phone === 'string' ? row.phone : null,
                email: typeof row.email === 'string' ? row.email : null,
                address: typeof row.address === 'string' ? row.address : null,
                state: typeof row.state === 'string' ? row.state : 'Andhra Pradesh',
                stateCode: typeof row.stateCode === 'string' ? row.stateCode : '37',
                gstin: typeof row.gstin === 'string' ? row.gstin : null,
                notes: typeof row.notes === 'string' ? row.notes : null,
              })
              .onConflictDoNothing();
            restoredCounts.suppliers++;
          }
        }
      }

      if (data.products?.length) {
        for (const row of data.products) {
          if (typeof row.name === 'string' && typeof row.partNumber === 'string') {
            await tx
              .insert(products)
              .values({
                id: typeof row.id === 'string' ? row.id : undefined,
                name: row.name,
                categoryId: typeof row.categoryId === 'string' ? row.categoryId : null,
                description: typeof row.description === 'string' ? row.description : null,
                hsnSacCode: typeof row.hsnSacCode === 'string' ? row.hsnSacCode : '90211000',
                partNumber: row.partNumber,
                productSize: typeof row.productSize === 'string' ? row.productSize : null,
                diameter: typeof row.diameter === 'string' ? row.diameter : null,
                length: typeof row.length === 'string' ? row.length : null,
                material: typeof row.material === 'string' ? row.material : null,
                unit: typeof row.unit === 'string' ? row.unit : 'Nos',
                purchasePrice: String(row.purchasePrice ?? '0.00'),
                sellingPrice: String(row.sellingPrice ?? '0.00'),
                gstRate: String(row.gstRate ?? '5.00'),
                openingStock: Number(row.openingStock ?? 0),
                currentStock: Number(row.currentStock ?? 0),
                minimumStockLevel: Number(row.minimumStockLevel ?? 5),
                defaultSupplierId:
                  typeof row.defaultSupplierId === 'string' ? row.defaultSupplierId : null,
              })
              .onConflictDoNothing();
            restoredCounts.products++;
          }
        }
      }

      if (data.productBatches?.length) {
        for (const row of data.productBatches) {
          if (typeof row.productId === 'string' && typeof row.batchNumber === 'string') {
            await tx
              .insert(productBatches)
              .values({
                id: typeof row.id === 'string' ? row.id : undefined,
                productId: row.productId,
                batchNumber: row.batchNumber,
                supplierId: typeof row.supplierId === 'string' ? row.supplierId : null,
                purchasePrice: String(row.purchasePrice ?? '0.00'),
                sellingPrice: String(row.sellingPrice ?? '0.00'),
                openingQuantity: Number(row.openingQuantity ?? 0),
                currentQuantity: Number(row.currentQuantity ?? 0),
                expiryDate: typeof row.expiryDate === 'string' ? row.expiryDate : null,
              })
              .onConflictDoNothing();
            restoredCounts.batches++;
          }
        }
      }

      if (data.customers?.length) {
        for (const row of data.customers) {
          if (typeof row.customerName === 'string') {
            await tx
              .insert(customers)
              .values({
                id: typeof row.id === 'string' ? row.id : undefined,
                customerName: row.customerName,
                hospitalName: typeof row.hospitalName === 'string' ? row.hospitalName : null,
                doctorName: typeof row.doctorName === 'string' ? row.doctorName : null,
                contactPerson: typeof row.contactPerson === 'string' ? row.contactPerson : null,
                mobileNumber: typeof row.mobileNumber === 'string' ? row.mobileNumber : null,
                email: typeof row.email === 'string' ? row.email : null,
                billingAddress: typeof row.billingAddress === 'string' ? row.billingAddress : null,
                shippingAddress: typeof row.shippingAddress === 'string' ? row.shippingAddress : null,
                gstin: typeof row.gstin === 'string' ? row.gstin : null,
                state: typeof row.state === 'string' ? row.state : 'Andhra Pradesh',
                stateCode: typeof row.stateCode === 'string' ? row.stateCode : '37',
                openingBalance: String(row.openingBalance ?? '0.00'),
                outstandingBalance: String(row.outstandingBalance ?? '0.00'),
              })
              .onConflictDoNothing();
            restoredCounts.customers++;
          }
        }
      }
    });

    await recordAuditLog({
      userId: req.owner!.id,
      action: 'DATABASE_BACKUP_RESTORED',
      entityType: 'SYSTEM',
      details: { restoredCounts },
      req,
    });

    res.json({
      message: 'Backup restored safely (existing records preserved without overwriting).',
      restoredCounts,
    });
  })
);
