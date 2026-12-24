import crypto from 'node:crypto';
import type { Router } from 'express';
import { z } from 'zod';
import { openOfflineDb } from './db.js';
import { offlineRuntime } from './runtime.js';
import { requireOfflineOwner } from './auth.js';
import { reserveNextOfflineNoteNumber } from './numbering.js';
import { AppError, asyncHandler } from '../middleware/errorHandler.js';
import { toCsvString } from '../utils/csv.js';
import { calculateInvoiceTotals, round2 } from '../utils/gst.js';
import { SIRI_COMPANY_DEFAULTS } from '../../shared/types.js';

function getSqlite() {
  return openOfflineDb(offlineRuntime.getDbPathOverride()).sqlite;
}

function enqueueSync(
  sqlite: ReturnType<typeof getSqlite>,
  entityType: string,
  entityId: string,
  operation: string,
  payload: Record<string, unknown>,
  nowIso: string,
  clientTxId = crypto.randomUUID()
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
      clientTxId,
      entityType,
      entityId,
      operation,
      JSON.stringify(payload),
      nowIso,
      nowIso
    );
  return clientTxId;
}

function audit(
  sqlite: ReturnType<typeof getSqlite>,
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

function syncProductFtsRow(sqlite: ReturnType<typeof getSqlite>, productId: string) {
  sqlite.prepare(`DELETE FROM products_fts WHERE product_id = ?`).run(productId);
  sqlite
    .prepare(
      `INSERT INTO products_fts (product_id, name, part_number, hsn_sac_code, product_size, material)
       SELECT id, name, part_number, hsn_sac_code, COALESCE(product_size, ''), COALESCE(material, '')
       FROM products WHERE id = ? AND is_active = 1`
    )
    .run(productId);
}

const categorySchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).nullable().optional(),
});

const productSchema = z.object({
  name: z.string().trim().min(2).max(255),
  categoryId: z.string().nullable().optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  hsnSacCode: z.string().trim().min(4).max(20),
  partNumber: z.string().trim().min(1).max(100),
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
  defaultSupplierId: z.string().nullable().optional(),
  batchNumber: z.string().trim().max(100).nullable().optional(),
  expiryDate: z.string().trim().max(20).nullable().optional(),
});

const updateBatchSchema = z.object({
  batchNumber: z.string().trim().min(1).max(100),
  purchasePrice: z.coerce.number().min(0),
  sellingPrice: z.coerce.number().min(0),
  manufacturingDate: z.string().trim().max(20).nullable().optional(),
  expiryDate: z.string().trim().max(20).nullable().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
});

const customerEditSchema = z.object({
  customerName: z.string().trim().min(2).max(200),
  hospitalName: z.string().trim().max(200).nullable().optional(),
  doctorName: z.string().trim().max(150).nullable().optional(),
  contactPerson: z.string().trim().max(150).nullable().optional(),
  mobileNumber: z.string().trim().max(30).nullable().optional(),
  email: z.string().trim().email().max(255).or(z.literal('')).nullable().optional(),
  billingAddress: z.string().trim().max(1000).nullable().optional(),
  shippingAddress: z.string().trim().max(1000).nullable().optional(),
  gstin: z.string().trim().toUpperCase().max(15).nullable().optional(),
  state: z.string().trim().min(2).max(100).default('Andhra Pradesh'),
  stateCode: z.string().trim().min(1).max(5).default('37'),
  openingBalance: z.coerce.number().min(0).optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
});

const supplierSchema = z.object({
  name: z.string().trim().min(2).max(200),
  contactPerson: z.string().trim().max(150).nullable().optional(),
  phone: z.string().trim().max(30).nullable().optional(),
  email: z.string().trim().email().max(255).or(z.literal('')).nullable().optional(),
  address: z.string().trim().max(1000).nullable().optional(),
  state: z.string().trim().min(2).max(100).default('Andhra Pradesh'),
  stateCode: z.string().trim().min(1).max(5).default('37'),
  gstin: z.string().trim().toUpperCase().max(15).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
});

const noteItemSchema = z.object({
  productId: z.string().nullable().optional(),
  batchId: z.string().nullable().optional(),
  productName: z.string().trim().min(1).max(255),
  description: z.string().trim().max(500).nullable().optional(),
  hsnSacCode: z.string().trim().min(2).max(20),
  partNumber: z.string().trim().max(100).nullable().optional(),
  productSize: z.string().trim().max(80).nullable().optional(),
  batchNumber: z.string().trim().max(100).nullable().optional(),
  unit: z.string().trim().min(1).max(30).default('Nos'),
  quantity: z.coerce.number().int().min(1),
  rate: z.coerce.number().min(0),
  discountPercent: z.coerce.number().min(0).max(100).default(0),
  discountAmount: z.coerce.number().min(0).default(0),
  gstRate: z.coerce.number().min(0).max(28),
});

/**
 * Registers complete Offline Owner Editability endpoints for:
 * - Company Settings, Categories & Local Audit Logs
 * - Products & Batches full CRUD + CSV Export
 * - Customers & Suppliers full CRUD + CSV Export
 * - Invoices full lifecycle (Draft Delete, Duplicate, Audited Notes, Cancel, Credit Note, Debit Note, CSV Export)
 * - Payments full lifecycle (Audited Edit, Reverse, CSV Export)
 */
export function registerOfflineCrudExtensions(router: Router): void {
  // ==========================================================================
  // A. SETTINGS, CATEGORIES & LOCAL AUDIT LOGS
  // ==========================================================================
  router.put(
    '/settings',
    requireOfflineOwner,
    asyncHandler(async (req, res) => {
      const b = req.body ?? {};
      const isSafeLogo = (v: unknown) => {
        if (v === null || v === undefined || v === '') return true;
        if (typeof v !== 'string' || v.length > 2_000_000) return false;
        const s = v.trim();
        return (
          /^https?:\/\//i.test(s) ||
          s.startsWith('/') ||
          /^data:image\/(png|jpeg|jpg|webp|gif);base64,[a-zA-Z0-9+/=\s]+$/i.test(s)
        );
      };
      if (!isSafeLogo(b.logoUrl) || !isSafeLogo(b.partnerLogoUrl)) {
        throw new AppError(
          400,
          'Logo must be a valid http(s) URL, relative image path, or PNG/JPG/WebP/GIF data URI.',
          'INVALID_LOGO_URL'
        );
      }
      const sqlite = getSqlite();
      const nowIso = new Date().toISOString();

      const updated = sqlite
        .transaction(() => {
          const existing = sqlite.prepare(`SELECT * FROM company_settings LIMIT 1`).get() as
            | Record<string, any>
            | undefined;
          if (!existing) throw new AppError(404, 'Company settings not initialized.', 'NOT_FOUND');

          const units = Array.isArray(b.availableUnits)
            ? JSON.stringify(b.availableUnits)
            : existing.available_units_json;
          const gstRates = Array.isArray(b.gstRates)
            ? JSON.stringify(b.gstRates)
            : existing.gst_rates_json;

          sqlite
            .prepare(
              `UPDATE company_settings SET
                 company_name = ?, tagline = ?, partner_brand = ?, owner_name = ?,
                 business_category = ?, address_line_1 = ?, city = ?, district = ?,
                 state = ?, state_code = ?, pincode = ?, country = ?,
                 phone_primary = ?, phone_secondary = ?, email_primary = ?, email_secondary = ?,
                 gstin = ?, msme_number = ?, logo_url = ?, partner_logo_url = ?,
                 bank_name = ?, bank_branch = ?, bank_account_number = ?, bank_ifsc = ?,
                 bank_account_holder = ?, upi_id = ?, invoice_prefix = ?, invoice_number_format = ?,
                 default_payment_terms = ?, default_gst_rate = ?, default_low_stock_threshold = ?,
                 invoice_declaration = ?, invoice_terms = ?, available_units_json = ?,
                 gst_rates_json = ?, updated_at = ?
               WHERE id = ?`
            )
            .run(
              b.companyName ?? existing.company_name,
              b.tagline ?? existing.tagline,
              b.partnerBrand ?? existing.partner_brand,
              b.ownerName ?? existing.owner_name,
              b.businessCategory ?? existing.business_category,
              b.addressLine1 ?? existing.address_line_1,
              b.city ?? existing.city,
              b.district ?? existing.district,
              b.state ?? existing.state,
              b.stateCode ?? existing.state_code,
              b.pincode ?? existing.pincode,
              b.country ?? existing.country,
              b.phonePrimary ?? existing.phone_primary,
              b.phoneSecondary !== undefined ? b.phoneSecondary || null : existing.phone_secondary,
              b.emailPrimary ?? existing.email_primary,
              b.emailSecondary !== undefined ? b.emailSecondary || null : existing.email_secondary,
              b.gstin ?? existing.gstin,
              b.msmeNumber ?? existing.msme_number,
              b.logoUrl !== undefined ? b.logoUrl : existing.logo_url,
              b.partnerLogoUrl !== undefined ? b.partnerLogoUrl : existing.partner_logo_url,
              b.bankName !== undefined ? b.bankName || null : existing.bank_name,
              b.bankBranch !== undefined ? b.bankBranch || null : existing.bank_branch,
              b.bankAccountNumber !== undefined
                ? b.bankAccountNumber || null
                : existing.bank_account_number,
              b.bankIfsc !== undefined ? b.bankIfsc || null : existing.bank_ifsc,
              b.bankAccountHolder !== undefined
                ? b.bankAccountHolder || null
                : existing.bank_account_holder,
              b.upiId !== undefined ? b.upiId || null : existing.upi_id,
              b.invoicePrefix ?? existing.invoice_prefix,
              b.invoiceNumberFormat ?? existing.invoice_number_format,
              b.defaultPaymentTerms ?? existing.default_payment_terms,
              b.defaultGstRate !== undefined
                ? Number(b.defaultGstRate).toFixed(2)
                : existing.default_gst_rate,
              b.defaultLowStockThreshold !== undefined
                ? Number(b.defaultLowStockThreshold)
                : existing.default_low_stock_threshold,
              b.invoiceDeclaration ?? existing.invoice_declaration,
              b.invoiceTerms ?? existing.invoice_terms,
              units,
              gstRates,
              nowIso,
              existing.id
            );

          enqueueSync(
            sqlite,
            'COMPANY_SETTINGS',
            String(existing.id),
            'UPDATE',
            { id: existing.id },
            nowIso
          );
          audit(sqlite, req.owner!.id, 'OFFLINE_SETTINGS_UPDATED', 'COMPANY_SETTINGS', String(existing.id));

          return sqlite.prepare(`SELECT * FROM company_settings WHERE id = ?`).get(existing.id) as Record<
            string,
            any
          >;
        })
        .immediate();

      res.json({
        message: 'Company settings updated locally (queued for sync).',
        settings: {
          ...updated,
          companyName: updated.company_name,
          availableUnits: JSON.parse(updated.available_units_json || '[]'),
          gstRates: JSON.parse(updated.gst_rates_json || '[]'),
        },
        offlineMode: true,
      });
    })
  );

  router.post(
    '/settings/categories',
    requireOfflineOwner,
    asyncHandler(async (req, res) => {
      const data = categorySchema.parse(req.body);
      const sqlite = getSqlite();
      const nowIso = new Date().toISOString();
      const id = crypto.randomUUID();

      sqlite
        .transaction(() => {
          sqlite
            .prepare(
              `INSERT INTO product_categories (id, name, description, is_active, created_at, updated_at)
               VALUES (?, ?, ?, 1, ?, ?)`
            )
            .run(id, data.name, data.description || null, nowIso, nowIso);
          enqueueSync(sqlite, 'CATEGORY', id, 'CREATE', { id, name: data.name }, nowIso);
          audit(sqlite, req.owner!.id, 'OFFLINE_CATEGORY_CREATED', 'PRODUCT_CATEGORY', id, {
            name: data.name,
          });
        })
        .immediate();

      res.status(201).json({
        category: {
          id,
          name: data.name,
          description: data.description || null,
          isActive: true,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        offlineMode: true,
      });
    })
  );

  router.put(
    '/settings/categories/:id',
    requireOfflineOwner,
    asyncHandler(async (req, res) => {
      const data = categorySchema.parse(req.body);
      const sqlite = getSqlite();
      const nowIso = new Date().toISOString();

      sqlite
        .transaction(() => {
          const existing = sqlite
            .prepare(`SELECT id FROM product_categories WHERE id = ?`)
            .get(req.params.id);
          if (!existing) throw new AppError(404, 'Category not found.', 'NOT_FOUND');

          sqlite
            .prepare(
              `UPDATE product_categories SET name = ?, description = ?, updated_at = ? WHERE id = ?`
            )
            .run(data.name, data.description || null, nowIso, req.params.id);
          enqueueSync(sqlite, 'CATEGORY', req.params.id, 'UPDATE', { id: req.params.id, name: data.name }, nowIso);
          audit(sqlite, req.owner!.id, 'OFFLINE_CATEGORY_UPDATED', 'PRODUCT_CATEGORY', req.params.id);
        })
        .immediate();

      res.json({
        category: {
          id: req.params.id,
          name: data.name,
          description: data.description || null,
          isActive: true,
          updatedAt: nowIso,
        },
        offlineMode: true,
      });
    })
  );

  router.delete(
    '/settings/categories/:id',
    requireOfflineOwner,
    asyncHandler(async (req, res) => {
      const sqlite = getSqlite();
      const nowIso = new Date().toISOString();

      sqlite
        .transaction(() => {
          const existing = sqlite
            .prepare(`SELECT id, name FROM product_categories WHERE id = ?`)
            .get(req.params.id) as { id: string; name: string } | undefined;
          if (!existing) throw new AppError(404, 'Category not found.', 'NOT_FOUND');

          const used = (
            sqlite
              .prepare(`SELECT count(*) AS c FROM products WHERE category_id = ?`)
              .get(req.params.id) as { c: number }
          ).c;
          if (used > 0) {
            throw new AppError(
              409,
              `Category "${existing.name}" is linked to ${used} product(s). Reassign products before deleting.`,
              'CATEGORY_IN_USE'
            );
          }

          sqlite.prepare(`DELETE FROM product_categories WHERE id = ?`).run(req.params.id);
          enqueueSync(sqlite, 'CATEGORY', req.params.id, 'DELETE', { id: req.params.id }, nowIso);
          audit(sqlite, req.owner!.id, 'OFFLINE_CATEGORY_DELETED', 'PRODUCT_CATEGORY', req.params.id, {
            name: existing.name,
          });
        })
        .immediate();

      res.json({ message: 'Category deleted locally (queued for sync).', offlineMode: true });
    })
  );

  router.get('/settings/audit-logs', requireOfflineOwner, (req, res) => {
    const sqlite = getSqlite();
    const limit = Math.min(200, Math.max(10, Number(req.query.limit) || 50));
    const logs = sqlite
      .prepare(
        `SELECT id, user_id AS userId, action, entity_type AS entityType, entity_id AS entityId,
                details_json AS detailsJson, created_at AS createdAt
         FROM audit_logs ORDER BY created_at DESC LIMIT ?`
      )
      .all(limit) as Array<Record<string, any>>;

    res.json({
      logs: logs.map((l) => ({
        ...l,
        ipAddress: 'local-offline',
      })),
      offlineMode: true,
    });
  });

  // ==========================================================================
  // B. PRODUCTS & BATCHES FULL OFFLINE CRUD + EXPORT
  // ==========================================================================
  router.get('/products/export', requireOfflineOwner, (_req, res) => {
    const sqlite = getSqlite();
    const rows = sqlite
      .prepare(
        `SELECT p.name, c.name AS categoryName, p.hsn_sac_code, p.part_number, p.product_size,
                p.diameter, p.length, p.material, p.unit, p.purchase_price, p.selling_price,
                p.gst_rate, p.current_stock, p.minimum_stock_level, p.is_active
         FROM products p
         LEFT JOIN product_categories c ON p.category_id = c.id
         ORDER BY p.name ASC`
      )
      .all() as Array<Record<string, any>>;

    const csv = toCsvString(
      [
        'Product Name',
        'Category',
        'HSN/SAC',
        'Part Number',
        'Size',
        'Diameter',
        'Length',
        'Material',
        'Unit',
        'Purchase Price',
        'Selling Price',
        'GST Rate (%)',
        'Current Stock',
        'Min Stock',
        'Status',
      ],
      rows.map((r) => [
        r.name,
        r.categoryName || '',
        r.hsn_sac_code,
        r.part_number,
        r.product_size || '',
        r.diameter || '',
        r.length || '',
        r.material || '',
        r.unit,
        r.purchase_price,
        r.selling_price,
        r.gst_rate,
        r.current_stock,
        r.minimum_stock_level,
        r.is_active ? 'ACTIVE' : 'INACTIVE',
      ])
    );

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="siri-products-offline.csv"');
    res.send(csv);
  });

  router.post(
    '/products',
    requireOfflineOwner,
    asyncHandler(async (req, res) => {
      const data = productSchema.parse(req.body);
      const sqlite = getSqlite();
      const nowIso = new Date().toISOString();
      const prodId = crypto.randomUUID();

      sqlite
        .transaction(() => {
          sqlite
            .prepare(
              `INSERT INTO products (
                 id, name, category_id, description, hsn_sac_code, part_number,
                 product_size, diameter, length, material, unit,
                 purchase_price, selling_price, gst_rate, opening_stock, current_stock,
                 minimum_stock_level, default_supplier_id, is_active, sync_status,
                 created_at, updated_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'PENDING', ?, ?)`
            )
            .run(
              prodId,
              data.name,
              data.categoryId || null,
              data.description || null,
              data.hsnSacCode,
              data.partNumber,
              data.productSize || null,
              data.diameter || null,
              data.length || null,
              data.material || null,
              data.unit,
              data.purchasePrice.toFixed(2),
              data.sellingPrice.toFixed(2),
              data.gstRate.toFixed(2),
              data.openingStock,
              data.openingStock,
              data.minimumStockLevel,
              data.defaultSupplierId || null,
              nowIso,
              nowIso
            );

          syncProductFtsRow(sqlite, prodId);
          enqueueSync(sqlite, 'PRODUCT', prodId, 'CREATE', { id: prodId, partNumber: data.partNumber }, nowIso);

          if (data.batchNumber || data.openingStock > 0) {
            const batchId = crypto.randomUUID();
            const bn = data.batchNumber?.trim() || `OPEN-${nowIso.slice(0, 10)}`;
            sqlite
              .prepare(
                `INSERT INTO product_batches (
                   id, product_id, batch_number, supplier_id, purchase_price, selling_price,
                   opening_quantity, current_quantity, expiry_date, sync_status, created_at, updated_at
                 ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)`
              )
              .run(
                batchId,
                prodId,
                bn,
                data.defaultSupplierId || null,
                data.purchasePrice.toFixed(2),
                data.sellingPrice.toFixed(2),
                data.openingStock,
                data.openingStock,
                data.expiryDate || null,
                nowIso,
                nowIso
              );
            enqueueSync(sqlite, 'BATCH', batchId, 'CREATE', { id: batchId, productId: prodId }, nowIso);

            if (data.openingStock > 0) {
              const movId = crypto.randomUUID();
              sqlite
                .prepare(
                  `INSERT INTO stock_movements (
                     id, product_id, batch_id, movement_type, quantity_change, previous_stock, new_stock,
                     reference_type, reference_id, reason, sync_status, created_by, created_at
                   ) VALUES (?, ?, ?, 'OPENING', ?, 0, ?, 'PRODUCT', ?, ?, 'PENDING', ?, ?)`
                )
                .run(movId, prodId, batchId, data.openingStock, data.openingStock, prodId, `Opening stock (Offline)`, req.owner!.id, nowIso);
            }
          }

          audit(sqlite, req.owner!.id, 'OFFLINE_PRODUCT_CREATED', 'PRODUCT', prodId, {
            name: data.name,
            partNumber: data.partNumber,
          });
        })
        .immediate();

      const created = sqlite
        .prepare(
          `SELECT id, name, category_id AS categoryId, description, hsn_sac_code AS hsnSacCode,
                  part_number AS partNumber, product_size AS productSize, diameter, length,
                  material, unit, purchase_price AS purchasePrice, selling_price AS sellingPrice,
                  gst_rate AS gstRate, opening_stock AS openingStock, current_stock AS currentStock,
                  minimum_stock_level AS minimumStockLevel, is_active AS isActive, created_at AS createdAt
           FROM products WHERE id = ?`
        )
        .get(prodId) as Record<string, any>;

      res.status(201).json({
        message: 'Product created locally (queued for sync).',
        product: { ...created, isActive: Boolean(created.isActive) },
        offlineMode: true,
      });
    })
  );

  router.put(
    '/products/:id',
    requireOfflineOwner,
    asyncHandler(async (req, res) => {
      const data = productSchema.omit({ openingStock: true, batchNumber: true, expiryDate: true }).parse(req.body);
      const sqlite = getSqlite();
      const nowIso = new Date().toISOString();

      sqlite
        .transaction(() => {
          const existing = sqlite
            .prepare(`SELECT id, selling_price, purchase_price FROM products WHERE id = ?`)
            .get(req.params.id) as { id: string; selling_price: string; purchase_price: string } | undefined;
          if (!existing) throw new AppError(404, 'Product not found.', 'NOT_FOUND');

          sqlite
            .prepare(
              `UPDATE products SET
                 name = ?, category_id = ?, description = ?, hsn_sac_code = ?, part_number = ?,
                 product_size = ?, diameter = ?, length = ?, material = ?, unit = ?,
                 purchase_price = ?, selling_price = ?, gst_rate = ?, minimum_stock_level = ?,
                 default_supplier_id = ?, sync_status = 'PENDING', updated_at = ?
               WHERE id = ?`
            )
            .run(
              data.name,
              data.categoryId || null,
              data.description || null,
              data.hsnSacCode,
              data.partNumber,
              data.productSize || null,
              data.diameter || null,
              data.length || null,
              data.material || null,
              data.unit,
              data.purchasePrice.toFixed(2),
              data.sellingPrice.toFixed(2),
              data.gstRate.toFixed(2),
              data.minimumStockLevel,
              data.defaultSupplierId || null,
              nowIso,
              req.params.id
            );

          syncProductFtsRow(sqlite, req.params.id);
          enqueueSync(
            sqlite,
            'PRODUCT',
            req.params.id,
            'UPDATE',
            {
              id: req.params.id,
              previousSellingPrice: existing.selling_price,
              previousPurchasePrice: existing.purchase_price,
            },
            nowIso
          );
          audit(sqlite, req.owner!.id, 'OFFLINE_PRODUCT_UPDATED', 'PRODUCT', req.params.id, {
            name: data.name,
            sellingPrice: data.sellingPrice.toFixed(2),
          });
        })
        .immediate();

      res.json({ message: 'Product updated locally (queued for sync).', offlineMode: true });
    })
  );

  router.patch(
    '/products/:id/status',
    requireOfflineOwner,
    asyncHandler(async (req, res) => {
      const isActive = Boolean(req.body?.isActive);
      const sqlite = getSqlite();
      const nowIso = new Date().toISOString();

      sqlite
        .transaction(() => {
          const existing = sqlite.prepare(`SELECT id FROM products WHERE id = ?`).get(req.params.id);
          if (!existing) throw new AppError(404, 'Product not found.', 'NOT_FOUND');

          sqlite
            .prepare(`UPDATE products SET is_active = ?, sync_status = 'PENDING', updated_at = ? WHERE id = ?`)
            .run(isActive ? 1 : 0, nowIso, req.params.id);

          syncProductFtsRow(sqlite, req.params.id);
          enqueueSync(sqlite, 'PRODUCT', req.params.id, 'UPDATE', { id: req.params.id, isActive }, nowIso);
          audit(
            sqlite,
            req.owner!.id,
            isActive ? 'OFFLINE_PRODUCT_ACTIVATED' : 'OFFLINE_PRODUCT_DEACTIVATED',
            'PRODUCT',
            req.params.id
          );
        })
        .immediate();

      res.json({
        message: isActive ? 'Product activated locally.' : 'Product deactivated locally.',
        offlineMode: true,
      });
    })
  );

  router.delete(
    '/products/:id',
    requireOfflineOwner,
    asyncHandler(async (req, res) => {
      const sqlite = getSqlite();
      const nowIso = new Date().toISOString();

      sqlite
        .transaction(() => {
          const prod = sqlite
            .prepare(`SELECT id, name FROM products WHERE id = ?`)
            .get(req.params.id) as { id: string; name: string } | undefined;
          if (!prod) throw new AppError(404, 'Product not found.', 'NOT_FOUND');

          const invCount = (
            sqlite.prepare(`SELECT count(*) AS c FROM invoice_items WHERE product_id = ?`).get(prod.id) as { c: number }
          ).c;
          const purCount = (
            sqlite.prepare(`SELECT count(*) AS c FROM purchase_items WHERE product_id = ?`).get(prod.id) as { c: number }
          ).c;
          const movCount = (
            sqlite.prepare(`SELECT count(*) AS c FROM stock_movements WHERE product_id = ?`).get(prod.id) as { c: number }
          ).c;

          if (invCount > 0 || purCount > 0 || movCount > 0) {
            throw new AppError(
              409,
              `Cannot delete "${prod.name}" because it has historical invoices, purchases, or stock movements. Deactivate it instead.`,
              'PRODUCT_IN_USE'
            );
          }

          sqlite.prepare(`DELETE FROM products_fts WHERE product_id = ?`).run(prod.id);
          sqlite.prepare(`DELETE FROM products WHERE id = ?`).run(prod.id);
          enqueueSync(sqlite, 'PRODUCT', prod.id, 'DELETE', { id: prod.id }, nowIso);
          audit(sqlite, req.owner!.id, 'OFFLINE_PRODUCT_DELETED', 'PRODUCT', prod.id, { name: prod.name });
        })
        .immediate();

      res.json({ message: 'Product deleted locally (queued for sync).', offlineMode: true });
    })
  );

  router.patch(
    '/products/:id/batches/:batchId',
    requireOfflineOwner,
    asyncHandler(async (req, res) => {
      const data = updateBatchSchema.parse(req.body);
      const sqlite = getSqlite();
      const nowIso = new Date().toISOString();

      sqlite
        .transaction(() => {
          const existing = sqlite
            .prepare(`SELECT id FROM product_batches WHERE id = ? AND product_id = ?`)
            .get(req.params.batchId, req.params.id);
          if (!existing) throw new AppError(404, 'Batch not found for this product.', 'NOT_FOUND');

          sqlite
            .prepare(
              `UPDATE product_batches SET
                 batch_number = ?, purchase_price = ?, selling_price = ?,
                 manufacturing_date = ?, expiry_date = ?, notes = ?,
                 sync_status = 'PENDING', updated_at = ?
               WHERE id = ?`
            )
            .run(
              data.batchNumber,
              data.purchasePrice.toFixed(2),
              data.sellingPrice.toFixed(2),
              data.manufacturingDate || null,
              data.expiryDate || null,
              data.notes || null,
              nowIso,
              req.params.batchId
            );

          enqueueSync(
            sqlite,
            'BATCH',
            req.params.batchId,
            'UPDATE',
            { id: req.params.batchId, productId: req.params.id },
            nowIso
          );
          audit(sqlite, req.owner!.id, 'OFFLINE_BATCH_UPDATED', 'PRODUCT_BATCH', req.params.batchId);
        })
        .immediate();

      res.json({ message: 'Batch updated locally (queued for sync).', offlineMode: true });
    })
  );

  router.delete(
    '/products/:id/batches/:batchId',
    requireOfflineOwner,
    asyncHandler(async (req, res) => {
      const sqlite = getSqlite();
      const nowIso = new Date().toISOString();

      sqlite
        .transaction(() => {
          const batch = sqlite
            .prepare(
              `SELECT id, batch_number, current_quantity FROM product_batches WHERE id = ? AND product_id = ?`
            )
            .get(req.params.batchId, req.params.id) as
            | { id: string; batch_number: string; current_quantity: number }
            | undefined;
          if (!batch) throw new AppError(404, 'Batch not found.', 'NOT_FOUND');
          if (batch.current_quantity !== 0) {
            throw new AppError(
              400,
              `Cannot delete batch "${batch.batch_number}" while ${batch.current_quantity} unit(s) remain in stock.`,
              'BATCH_HAS_STOCK'
            );
          }

          const invRef = (
            sqlite.prepare(`SELECT count(*) AS c FROM invoice_items WHERE batch_id = ?`).get(batch.id) as { c: number }
          ).c;
          const purRef = (
            sqlite.prepare(`SELECT count(*) AS c FROM purchase_items WHERE batch_id = ?`).get(batch.id) as { c: number }
          ).c;
          if (invRef > 0 || purRef > 0) {
            throw new AppError(
              409,
              `Batch "${batch.batch_number}" is referenced by historical records and cannot be deleted.`,
              'BATCH_IN_USE'
            );
          }

          sqlite.prepare(`DELETE FROM product_batches WHERE id = ?`).run(batch.id);
          enqueueSync(sqlite, 'BATCH', batch.id, 'DELETE', { id: batch.id, productId: req.params.id }, nowIso);
          audit(sqlite, req.owner!.id, 'OFFLINE_BATCH_DELETED', 'PRODUCT_BATCH', batch.id);
        })
        .immediate();

      res.json({ message: 'Batch deleted locally (queued for sync).', offlineMode: true });
    })
  );

  // ==========================================================================
  // C. CUSTOMERS & SUPPLIERS FULL OFFLINE CRUD + EXPORT
  // ==========================================================================
  router.get('/customers/export', requireOfflineOwner, (_req, res) => {
    const sqlite = getSqlite();
    const rows = sqlite
      .prepare(`SELECT * FROM customers ORDER BY customer_name ASC`)
      .all() as Array<Record<string, any>>;
    const csv = toCsvString(
      ['Customer Name', 'Hospital', 'Doctor', 'Mobile', 'Email', 'GSTIN', 'State', 'Outstanding', 'Status'],
      rows.map((c) => [
        c.customer_name,
        c.hospital_name || '',
        c.doctor_name || '',
        c.mobile_number || '',
        c.email || '',
        c.gstin || '',
        c.state,
        c.outstanding_balance,
        c.is_active ? 'ACTIVE' : 'INACTIVE',
      ])
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="siri-customers-offline.csv"');
    res.send(csv);
  });

  router.put(
    '/customers/:id',
    requireOfflineOwner,
    asyncHandler(async (req, res) => {
      const data = customerEditSchema.parse(req.body);
      const sqlite = getSqlite();
      const nowIso = new Date().toISOString();

      sqlite
        .transaction(() => {
          const existing = sqlite
            .prepare(`SELECT id, opening_balance, outstanding_balance FROM customers WHERE id = ?`)
            .get(req.params.id) as { id: string; opening_balance: string; outstanding_balance: string } | undefined;
          if (!existing) throw new AppError(404, 'Customer not found.', 'NOT_FOUND');

          const newOpening =
            data.openingBalance !== undefined
              ? data.openingBalance
              : Number(existing.opening_balance);
          const openingDiff = round2(newOpening - Number(existing.opening_balance));
          const newOutstanding = round2(Math.max(0, Number(existing.outstanding_balance) + openingDiff));

          sqlite
            .prepare(
              `UPDATE customers SET
                 customer_name = ?, hospital_name = ?, doctor_name = ?, contact_person = ?,
                 mobile_number = ?, email = ?, billing_address = ?, shipping_address = ?,
                 gstin = ?, state = ?, state_code = ?, opening_balance = ?,
                 outstanding_balance = ?, notes = ?, sync_status = 'PENDING', updated_at = ?
               WHERE id = ?`
            )
            .run(
              data.customerName,
              data.hospitalName || null,
              data.doctorName || null,
              data.contactPerson || null,
              data.mobileNumber || null,
              data.email || null,
              data.billingAddress || null,
              data.shippingAddress || data.billingAddress || null,
              data.gstin || null,
              data.state,
              data.stateCode,
              newOpening.toFixed(2),
              newOutstanding.toFixed(2),
              data.notes || null,
              nowIso,
              req.params.id
            );

          enqueueSync(sqlite, 'CUSTOMER', req.params.id, 'UPDATE', { id: req.params.id }, nowIso);
          audit(sqlite, req.owner!.id, 'OFFLINE_CUSTOMER_UPDATED', 'CUSTOMER', req.params.id);
        })
        .immediate();

      res.json({ message: 'Customer updated locally (queued for sync).', offlineMode: true });
    })
  );

  router.patch(
    '/customers/:id/status',
    requireOfflineOwner,
    asyncHandler(async (req, res) => {
      const isActive = Boolean(req.body?.isActive);
      const sqlite = getSqlite();
      const nowIso = new Date().toISOString();
      const existing = sqlite.prepare(`SELECT id FROM customers WHERE id = ?`).get(req.params.id);
      if (!existing) throw new AppError(404, 'Customer not found.', 'NOT_FOUND');

      sqlite
        .transaction(() => {
          sqlite
            .prepare(`UPDATE customers SET is_active = ?, sync_status = 'PENDING', updated_at = ? WHERE id = ?`)
            .run(isActive ? 1 : 0, nowIso, req.params.id);
          enqueueSync(sqlite, 'CUSTOMER', req.params.id, 'UPDATE', { id: req.params.id, isActive }, nowIso);
          audit(sqlite, req.owner!.id, isActive ? 'OFFLINE_CUSTOMER_ACTIVATED' : 'OFFLINE_CUSTOMER_DEACTIVATED', 'CUSTOMER', req.params.id);
        })
        .immediate();

      res.json({ message: isActive ? 'Customer activated.' : 'Customer deactivated.', offlineMode: true });
    })
  );

  router.delete(
    '/customers/:id',
    requireOfflineOwner,
    asyncHandler(async (req, res) => {
      const sqlite = getSqlite();
      const nowIso = new Date().toISOString();

      sqlite
        .transaction(() => {
          const existing = sqlite.prepare(`SELECT id, customer_name FROM customers WHERE id = ?`).get(req.params.id) as
            | { id: string; customer_name: string }
            | undefined;
          if (!existing) throw new AppError(404, 'Customer not found.', 'NOT_FOUND');

          const invCnt = (
            sqlite.prepare(`SELECT count(*) AS c FROM invoices WHERE customer_id = ?`).get(existing.id) as { c: number }
          ).c;
          const payCnt = (
            sqlite.prepare(`SELECT count(*) AS c FROM payments WHERE customer_id = ?`).get(existing.id) as { c: number }
          ).c;
          if (invCnt > 0 || payCnt > 0) {
            throw new AppError(
              409,
              `Cannot delete "${existing.customer_name}" with existing invoices or payments. Deactivate instead.`,
              'CUSTOMER_IN_USE'
            );
          }

          sqlite.prepare(`DELETE FROM customers WHERE id = ?`).run(existing.id);
          enqueueSync(sqlite, 'CUSTOMER', existing.id, 'DELETE', { id: existing.id }, nowIso);
          audit(sqlite, req.owner!.id, 'OFFLINE_CUSTOMER_DELETED', 'CUSTOMER', existing.id);
        })
        .immediate();

      res.json({ message: 'Customer deleted locally (queued for sync).', offlineMode: true });
    })
  );

  router.get('/suppliers/export', requireOfflineOwner, (_req, res) => {
    const sqlite = getSqlite();
    const rows = sqlite.prepare(`SELECT * FROM suppliers ORDER BY name ASC`).all() as Array<Record<string, any>>;
    const csv = toCsvString(
      ['Supplier Name', 'Contact Person', 'Phone', 'Email', 'GSTIN', 'State', 'Address', 'Status'],
      rows.map((s) => [
        s.name,
        s.contact_person || '',
        s.phone || '',
        s.email || '',
        s.gstin || '',
        s.state || '',
        s.address || '',
        s.is_active ? 'ACTIVE' : 'INACTIVE',
      ])
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="siri-suppliers-offline.csv"');
    res.send(csv);
  });

  router.post(
    '/suppliers',
    requireOfflineOwner,
    asyncHandler(async (req, res) => {
      const data = supplierSchema.parse(req.body);
      const sqlite = getSqlite();
      const nowIso = new Date().toISOString();
      const id = crypto.randomUUID();

      sqlite
        .transaction(() => {
          sqlite
            .prepare(
              `INSERT INTO suppliers (
                 id, name, contact_person, phone, email, address, state, state_code,
                 gstin, notes, is_active, sync_status, created_at, updated_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'PENDING', ?, ?)`
            )
            .run(
              id,
              data.name,
              data.contactPerson || null,
              data.phone || null,
              data.email || null,
              data.address || null,
              data.state,
              data.stateCode,
              data.gstin || null,
              data.notes || null,
              nowIso,
              nowIso
            );
          enqueueSync(sqlite, 'SUPPLIER', id, 'CREATE', { id, name: data.name }, nowIso);
          audit(sqlite, req.owner!.id, 'OFFLINE_SUPPLIER_CREATED', 'SUPPLIER', id, { name: data.name });
        })
        .immediate();

      res.status(201).json({
        message: 'Supplier created locally (queued for sync).',
        supplier: { id, ...data, isActive: true, createdAt: nowIso },
        offlineMode: true,
      });
    })
  );

  router.put(
    '/suppliers/:id',
    requireOfflineOwner,
    asyncHandler(async (req, res) => {
      const data = supplierSchema.parse(req.body);
      const sqlite = getSqlite();
      const nowIso = new Date().toISOString();

      sqlite
        .transaction(() => {
          const existing = sqlite.prepare(`SELECT id FROM suppliers WHERE id = ?`).get(req.params.id);
          if (!existing) throw new AppError(404, 'Supplier not found.', 'NOT_FOUND');

          sqlite
            .prepare(
              `UPDATE suppliers SET
                 name = ?, contact_person = ?, phone = ?, email = ?, address = ?,
                 state = ?, state_code = ?, gstin = ?, notes = ?,
                 sync_status = 'PENDING', updated_at = ?
               WHERE id = ?`
            )
            .run(
              data.name,
              data.contactPerson || null,
              data.phone || null,
              data.email || null,
              data.address || null,
              data.state,
              data.stateCode,
              data.gstin || null,
              data.notes || null,
              nowIso,
              req.params.id
            );
          enqueueSync(sqlite, 'SUPPLIER', req.params.id, 'UPDATE', { id: req.params.id }, nowIso);
          audit(sqlite, req.owner!.id, 'OFFLINE_SUPPLIER_UPDATED', 'SUPPLIER', req.params.id);
        })
        .immediate();

      res.json({ message: 'Supplier updated locally (queued for sync).', offlineMode: true });
    })
  );

  router.patch(
    '/suppliers/:id/status',
    requireOfflineOwner,
    asyncHandler(async (req, res) => {
      const isActive = Boolean(req.body?.isActive);
      const sqlite = getSqlite();
      const nowIso = new Date().toISOString();
      const existing = sqlite.prepare(`SELECT id FROM suppliers WHERE id = ?`).get(req.params.id);
      if (!existing) throw new AppError(404, 'Supplier not found.', 'NOT_FOUND');

      sqlite
        .transaction(() => {
          sqlite
            .prepare(`UPDATE suppliers SET is_active = ?, sync_status = 'PENDING', updated_at = ? WHERE id = ?`)
            .run(isActive ? 1 : 0, nowIso, req.params.id);
          enqueueSync(sqlite, 'SUPPLIER', req.params.id, 'UPDATE', { id: req.params.id, isActive }, nowIso);
          audit(sqlite, req.owner!.id, isActive ? 'OFFLINE_SUPPLIER_ACTIVATED' : 'OFFLINE_SUPPLIER_DEACTIVATED', 'SUPPLIER', req.params.id);
        })
        .immediate();

      res.json({ message: isActive ? 'Supplier activated.' : 'Supplier deactivated.', offlineMode: true });
    })
  );

  router.delete(
    '/suppliers/:id',
    requireOfflineOwner,
    asyncHandler(async (req, res) => {
      const sqlite = getSqlite();
      const nowIso = new Date().toISOString();

      sqlite
        .transaction(() => {
          const sup = sqlite.prepare(`SELECT id, name FROM suppliers WHERE id = ?`).get(req.params.id) as
            | { id: string; name: string }
            | undefined;
          if (!sup) throw new AppError(404, 'Supplier not found.', 'NOT_FOUND');

          const purCnt = (
            sqlite.prepare(`SELECT count(*) AS c FROM purchases WHERE supplier_id = ?`).get(sup.id) as { c: number }
          ).c;
          if (purCnt > 0) {
            throw new AppError(
              409,
              `Cannot delete supplier "${sup.name}" with existing purchase entries. Deactivate instead.`,
              'SUPPLIER_IN_USE'
            );
          }

          sqlite.prepare(`DELETE FROM suppliers WHERE id = ?`).run(sup.id);
          enqueueSync(sqlite, 'SUPPLIER', sup.id, 'DELETE', { id: sup.id }, nowIso);
          audit(sqlite, req.owner!.id, 'OFFLINE_SUPPLIER_DELETED', 'SUPPLIER', sup.id);
        })
        .immediate();

      res.json({ message: 'Supplier deleted locally (queued for sync).', offlineMode: true });
    })
  );

  // ==========================================================================
  // D. INVOICES FULL OFFLINE LIFECYCLE (Delete Draft, Duplicate, Notes, Cancel, Credit/Debit Note, Export)
  // ==========================================================================
  router.get('/invoices/export', requireOfflineOwner, (_req, res) => {
    const sqlite = getSqlite();
    const rows = sqlite
      .prepare(`SELECT * FROM invoices ORDER BY invoice_date DESC, created_at DESC`)
      .all() as Array<Record<string, any>>;
    const csv = toCsvString(
      [
        'Invoice #',
        'Type',
        'Date',
        'Buyer',
        'Hospital',
        'GSTIN',
        'Tax Type',
        'Taxable',
        'CGST',
        'SGST',
        'IGST',
        'Grand Total',
        'Paid',
        'Balance Due',
        'Status',
        'Payment Status',
      ],
      rows.map((i) => [
        i.invoice_number,
        i.invoice_type,
        i.invoice_date,
        i.buyer_name,
        i.hospital_name || '',
        i.buyer_gstin || '',
        i.tax_type,
        i.taxable_amount,
        i.cgst_amount,
        i.sgst_amount,
        i.igst_amount,
        i.grand_total,
        i.paid_amount,
        i.balance_due,
        i.status,
        i.payment_status,
      ])
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="siri-invoices-offline.csv"');
    res.send(csv);
  });

  router.delete(
    '/invoices/:id',
    requireOfflineOwner,
    asyncHandler(async (req, res) => {
      const sqlite = getSqlite();
      const existing = sqlite
        .prepare(`SELECT id, invoice_number, status FROM invoices WHERE id = ?`)
        .get(req.params.id) as { id: string; invoice_number: string; status: string } | undefined;
      if (!existing) throw new AppError(404, 'Invoice not found.', 'NOT_FOUND');
      if (existing.status !== 'DRAFT') {
        throw new AppError(
          403,
          'Only DRAFT invoices can be deleted. Finalized invoices must be cancelled or adjusted via Credit/Debit Note.',
          'INVOICE_IMMUTABLE'
        );
      }

      sqlite
        .transaction(() => {
          sqlite.prepare(`DELETE FROM invoices WHERE id = ?`).run(existing.id);
          audit(sqlite, req.owner!.id, 'OFFLINE_DRAFT_INVOICE_DELETED', 'INVOICE', existing.id, {
            invoiceNumber: existing.invoice_number,
          });
        })
        .immediate();

      res.json({ message: `Offline draft ${existing.invoice_number} deleted.`, offlineMode: true });
    })
  );

  router.post(
    '/invoices/:id/duplicate',
    requireOfflineOwner,
    asyncHandler(async (req, res) => {
      const sqlite = getSqlite();
      const nowIso = new Date().toISOString();
      const today = nowIso.slice(0, 10);

      const newId = sqlite
        .transaction(() => {
          const orig = sqlite.prepare(`SELECT * FROM invoices WHERE id = ?`).get(req.params.id) as
            | Record<string, any>
            | undefined;
          if (!orig) throw new AppError(404, 'Invoice not found.', 'NOT_FOUND');
          const origItems = sqlite
            .prepare(`SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY serial_number ASC`)
            .all(orig.id) as Array<Record<string, any>>;

          const dupId = crypto.randomUUID();
          const draftNo = `DRAFT-OFF-${nowIso.replace(/[-:.TZ]/g, '').slice(0, 14)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

          sqlite
            .prepare(
              `INSERT INTO invoices (
                 id, invoice_number, invoice_type, status, payment_status, invoice_date, due_date,
                 customer_id, buyer_name, hospital_name, doctor_name, buyer_phone, buyer_email,
                 buyer_gstin, billing_address, shipping_address, place_of_supply_state,
                 place_of_supply_state_code, tax_type, subtotal, total_discount, taxable_amount,
                 cgst_amount, sgst_amount, igst_amount, total_tax, round_off, grand_total,
                 paid_amount, balance_due, amount_in_words, notes, created_by, sync_status,
                 created_at, updated_at
               ) VALUES (
                 ?, ?, 'TAX_INVOICE', 'DRAFT', 'UNPAID', ?, ?,
                 ?, ?, ?, ?, ?, ?,
                 ?, ?, ?, ?,
                 ?, ?, ?, ?, ?,
                 ?, ?, ?, ?, ?, ?,
                 '0.00', ?, ?, ?, ?, 'PENDING',
                 ?, ?
               )`
            )
            .run(
              dupId,
              draftNo,
              today,
              orig.due_date,
              orig.customer_id,
              orig.buyer_name,
              orig.hospital_name,
              orig.doctor_name,
              orig.buyer_phone,
              orig.buyer_email,
              orig.buyer_gstin,
              orig.billing_address,
              orig.shipping_address,
              orig.place_of_supply_state,
              orig.place_of_supply_state_code,
              orig.tax_type,
              orig.subtotal,
              orig.total_discount,
              orig.taxable_amount,
              orig.cgst_amount,
              orig.sgst_amount,
              orig.igst_amount,
              orig.total_tax,
              orig.round_off,
              orig.grand_total,
              orig.grand_total,
              orig.amount_in_words,
              orig.notes,
              req.owner!.id,
              nowIso,
              nowIso
            );

          const ins = sqlite.prepare(
            `INSERT INTO invoice_items (
               id, invoice_id, serial_number, product_id, batch_id, product_name, description,
               hsn_sac_code, part_number, product_size, batch_number, unit, quantity, rate,
               purchase_cost_snapshot, discount_percent, discount_amount, taxable_amount,
               gst_rate, cgst_rate, cgst_amount, sgst_rate, sgst_amount, igst_rate, igst_amount,
               total_amount, created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          );
          for (const it of origItems) {
            ins.run(
              crypto.randomUUID(),
              dupId,
              it.serial_number,
              it.product_id,
              it.batch_id,
              it.product_name,
              it.description,
              it.hsn_sac_code,
              it.part_number,
              it.product_size,
              it.batch_number,
              it.unit,
              it.quantity,
              it.rate,
              it.purchase_cost_snapshot,
              it.discount_percent,
              it.discount_amount,
              it.taxable_amount,
              it.gst_rate,
              it.cgst_rate,
              it.cgst_amount,
              it.sgst_rate,
              it.sgst_amount,
              it.igst_rate,
              it.igst_amount,
              it.total_amount,
              nowIso
            );
          }
          return { id: dupId, invoiceNumber: draftNo, status: 'DRAFT' };
        })
        .immediate();

      res.status(201).json({ invoice: newId, offlineMode: true });
    })
  );

  router.patch(
    '/invoices/:id/notes',
    requireOfflineOwner,
    asyncHandler(async (req, res) => {
      const b = req.body ?? {};
      const editReason = String(b.editReason ?? '').trim();
      if (editReason.length < 3) {
        throw new AppError(400, 'Please provide a brief edit reason for the audit log.', 'VALIDATION_ERROR');
      }
      const sqlite = getSqlite();
      const nowIso = new Date().toISOString();

      sqlite
        .transaction(() => {
          const existing = sqlite.prepare(`SELECT * FROM invoices WHERE id = ?`).get(req.params.id) as
            | Record<string, any>
            | undefined;
          if (!existing) throw new AppError(404, 'Invoice not found.', 'NOT_FOUND');
          if (existing.status === 'CANCELLED') {
            throw new AppError(400, 'Cancelled invoices cannot be edited.', 'INVOICE_CANCELLED');
          }

          sqlite
            .prepare(
              `UPDATE invoices SET
                 due_date = ?, dispatch_doc_number = ?, dispatch_through = ?, destination = ?,
                 terms_of_delivery = ?, payment_terms = ?, notes = ?, updated_at = ?
               WHERE id = ?`
            )
            .run(
              b.dueDate === '' ? null : (b.dueDate ?? existing.due_date),
              b.dispatchDocNumber ?? existing.dispatch_doc_number,
              b.dispatchThrough ?? existing.dispatch_through,
              b.destination ?? existing.destination,
              b.termsOfDelivery ?? existing.terms_of_delivery,
              b.paymentTerms ?? existing.payment_terms,
              b.notes ?? existing.notes,
              nowIso,
              existing.id
            );

          enqueueSync(
            sqlite,
            'INVOICE_METADATA',
            existing.id,
            'UPDATE',
            { invoiceId: existing.id, editReason },
            nowIso
          );
          audit(sqlite, req.owner!.id, 'OFFLINE_INVOICE_METADATA_UPDATED', 'INVOICE', existing.id, {
            invoiceNumber: existing.invoice_number,
            editReason,
          });
        })
        .immediate();

      res.json({
        message: 'Invoice dispatch & notes updated locally (GST figures preserved, audit logged).',
        offlineMode: true,
      });
    })
  );

  router.post(
    '/invoices/:id/cancel',
    requireOfflineOwner,
    asyncHandler(async (req, res) => {
      const reason = String(req.body?.reason ?? '').trim();
      if (reason.length < 3) {
        throw new AppError(400, 'Cancellation reason is required.', 'VALIDATION_ERROR');
      }
      const sqlite = getSqlite();
      const nowIso = new Date().toISOString();

      sqlite
        .transaction(() => {
          const inv = sqlite.prepare(`SELECT * FROM invoices WHERE id = ?`).get(req.params.id) as
            | Record<string, any>
            | undefined;
          if (!inv) throw new AppError(404, 'Invoice not found.', 'NOT_FOUND');
          if (inv.status === 'CANCELLED') {
            throw new AppError(400, 'Invoice is already cancelled.', 'ALREADY_CANCELLED');
          }
          if (Number(inv.paid_amount) > 0.009) {
            throw new AppError(
              400,
              'Cannot cancel an invoice with recorded payments. Reverse the payment first.',
              'INVOICE_HAS_PAYMENTS'
            );
          }

          if (inv.status === 'FINALIZED') {
            const items = sqlite
              .prepare(`SELECT * FROM invoice_items WHERE invoice_id = ?`)
              .all(inv.id) as Array<Record<string, any>>;

            for (const it of items) {
              if (!it.product_id) continue;
              const prod = sqlite
                .prepare(`SELECT id, current_stock FROM products WHERE id = ?`)
                .get(it.product_id) as { id: string; current_stock: number } | undefined;
              if (!prod) continue;
              const qty = Number(it.quantity);
              const nextStock = prod.current_stock + qty;
              if (it.batch_id) {
                sqlite
                  .prepare(`UPDATE product_batches SET current_quantity = current_quantity + ?, updated_at = ? WHERE id = ?`)
                  .run(qty, nowIso, it.batch_id);
              }
              sqlite
                .prepare(`UPDATE products SET current_stock = ?, updated_at = ? WHERE id = ?`)
                .run(nextStock, nowIso, prod.id);
              sqlite
                .prepare(
                  `INSERT INTO stock_movements (
                     id, product_id, batch_id, movement_type, quantity_change, previous_stock, new_stock,
                     reference_type, reference_id, reason, sync_status, created_by, created_at
                   ) VALUES (?, ?, ?, 'INVOICE_CANCEL', ?, ?, ?, 'INVOICE', ?, ?, 'PENDING', ?, ?)`
                )
                .run(
                  crypto.randomUUID(),
                  prod.id,
                  it.batch_id || null,
                  qty,
                  prod.current_stock,
                  nextStock,
                  inv.id,
                  `Cancelled ${inv.invoice_number}: ${reason}`,
                  req.owner!.id,
                  nowIso
                );
            }

            if (inv.customer_id) {
              const c = sqlite
                .prepare(`SELECT outstanding_balance FROM customers WHERE id = ?`)
                .get(inv.customer_id) as { outstanding_balance: string } | undefined;
              if (c) {
                const nextBal = round2(Math.max(0, Number(c.outstanding_balance) - Number(inv.grand_total)));
                sqlite
                  .prepare(`UPDATE customers SET outstanding_balance = ?, updated_at = ? WHERE id = ?`)
                  .run(nextBal.toFixed(2), nowIso, inv.customer_id);
              }
            }
          }

          sqlite
            .prepare(
              `UPDATE invoices SET status = 'CANCELLED', cancelled_at = ?, cancellation_reason = ?,
                 balance_due = '0.00', sync_status = 'PENDING', updated_at = ?
               WHERE id = ?`
            )
            .run(nowIso, reason, nowIso, inv.id);

          enqueueSync(sqlite, 'INVOICE_CANCEL', inv.id, 'UPDATE', { invoiceId: inv.id, reason }, nowIso);
          audit(sqlite, req.owner!.id, 'OFFLINE_INVOICE_CANCELLED', 'INVOICE', inv.id, {
            invoiceNumber: inv.invoice_number,
            reason,
          });
        })
        .immediate();

      res.json({ message: 'Invoice cancelled locally and stock restored (queued for sync).', offlineMode: true });
    })
  );

  // Offline Credit Note (CN-OFF/{FY}/0001) & Debit Note (DN-OFF/{FY}/0001)
  const createNoteHandler = (noteType: 'CREDIT_NOTE' | 'DEBIT_NOTE') =>
    asyncHandler(async (req, res) => {
      const schema = z.object({
        reason: z.string().trim().min(3).max(500),
        restoreStock: z.boolean().default(true),
        items: z.array(noteItemSchema).min(1),
      });
      const data = schema.parse(req.body);
      const sqlite = getSqlite();
      const nowIso = new Date().toISOString();
      const today = nowIso.slice(0, 10);
      const noteId = crypto.randomUUID();
      const clientTxId = crypto.randomUUID();

      const created = sqlite
        .transaction(() => {
          const orig = sqlite.prepare(`SELECT * FROM invoices WHERE id = ?`).get(req.params.id) as
            | Record<string, any>
            | undefined;
          if (!orig) throw new AppError(404, 'Original invoice not found.', 'NOT_FOUND');
          if (orig.status !== 'FINALIZED' || orig.invoice_type !== 'TAX_INVOICE') {
            throw new AppError(
              400,
              `${noteType === 'CREDIT_NOTE' ? 'Credit' : 'Debit'} notes require a finalized tax invoice.`,
              'INVALID_INVOICE_FOR_NOTE'
            );
          }

          const settingsRow = sqlite.prepare(`SELECT state_code FROM company_settings LIMIT 1`).get() as
            | { state_code: string }
            | undefined;
          const companyStateCode = settingsRow?.state_code || SIRI_COMPANY_DEFAULTS.stateCode;
          const totals = calculateInvoiceTotals(
            data.items.map((it) => ({
              quantity: it.quantity,
              rate: it.rate,
              discountPercent: it.discountPercent,
              discountAmount: it.discountAmount,
              gstRate: it.gstRate,
            })),
            companyStateCode,
            orig.place_of_supply_state_code
          );

          const noteNumber = reserveNextOfflineNoteNumber(
            sqlite,
            noteType === 'CREDIT_NOTE' ? 'CN-OFF' : 'DN-OFF',
            today
          );

          sqlite
            .prepare(
              `INSERT INTO invoices (
                 id, invoice_number, invoice_type, reference_invoice_id, status, payment_status,
                 invoice_date, customer_id, buyer_name, hospital_name, doctor_name, buyer_phone,
                 buyer_email, buyer_gstin, billing_address, shipping_address, place_of_supply_state,
                 place_of_supply_state_code, tax_type, subtotal, total_discount, taxable_amount,
                 cgst_amount, sgst_amount, igst_amount, total_tax, round_off, grand_total,
                 paid_amount, balance_due, amount_in_words, notes, finalized_at, created_by,
                 client_tx_id, sync_status, created_at, updated_at
               ) VALUES (
                 ?, ?, ?, ?, 'FINALIZED', ?,
                 ?, ?, ?, ?, ?, ?,
                 ?, ?, ?, ?, ?,
                 ?, ?, ?, ?, ?,
                 ?, ?, ?, ?, ?, ?,
                 '0.00', ?, ?, ?, ?, ?,
                 ?, 'PENDING', ?, ?
               )`
            )
            .run(
              noteId,
              noteNumber,
              noteType,
              orig.id,
              noteType === 'CREDIT_NOTE' ? 'PAID' : 'UNPAID',
              today,
              orig.customer_id,
              orig.buyer_name,
              orig.hospital_name,
              orig.doctor_name,
              orig.buyer_phone,
              orig.buyer_email,
              orig.buyer_gstin,
              orig.billing_address,
              orig.shipping_address,
              orig.place_of_supply_state,
              orig.place_of_supply_state_code,
              totals.taxType,
              totals.subtotal.toFixed(2),
              totals.totalDiscount.toFixed(2),
              totals.taxableAmount.toFixed(2),
              totals.cgstAmount.toFixed(2),
              totals.sgstAmount.toFixed(2),
              totals.igstAmount.toFixed(2),
              totals.totalTax.toFixed(2),
              totals.roundOff.toFixed(2),
              totals.grandTotal.toFixed(2),
              noteType === 'CREDIT_NOTE' ? '0.00' : totals.grandTotal.toFixed(2),
              totals.amountInWords,
              `${noteType === 'CREDIT_NOTE' ? 'Credit' : 'Debit'} Note against ${orig.invoice_number}: ${data.reason}`,
              nowIso,
              req.owner!.id,
              clientTxId,
              nowIso,
              nowIso
            );

          const ins = sqlite.prepare(
            `INSERT INTO invoice_items (
               id, invoice_id, serial_number, product_id, batch_id, product_name, description,
               hsn_sac_code, part_number, product_size, batch_number, unit, quantity, rate,
               purchase_cost_snapshot, discount_percent, discount_amount, taxable_amount,
               gst_rate, cgst_rate, cgst_amount, sgst_rate, sgst_amount, igst_rate, igst_amount,
               total_amount, created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '0.00', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          );
          data.items.forEach((it, idx) => {
            const c = totals.lines[idx];
            ins.run(
              crypto.randomUUID(),
              noteId,
              idx + 1,
              it.productId || null,
              it.batchId || null,
              it.productName,
              it.description || null,
              it.hsnSacCode,
              it.partNumber || null,
              it.productSize || null,
              it.batchNumber || null,
              it.unit,
              c.quantity,
              c.rate.toFixed(2),
              c.discountPercent.toFixed(2),
              c.discountAmount.toFixed(2),
              c.taxableAmount.toFixed(2),
              c.gstRate.toFixed(2),
              c.cgstRate.toFixed(2),
              c.cgstAmount.toFixed(2),
              c.sgstRate.toFixed(2),
              c.sgstAmount.toFixed(2),
              c.igstRate.toFixed(2),
              c.igstAmount.toFixed(2),
              c.totalAmount.toFixed(2),
              nowIso
            );
          });

          if (noteType === 'CREDIT_NOTE' && data.restoreStock) {
            for (const it of data.items) {
              if (!it.productId) continue;
              const prod = sqlite
                .prepare(`SELECT id, current_stock FROM products WHERE id = ?`)
                .get(it.productId) as { id: string; current_stock: number } | undefined;
              if (!prod) continue;
              const nextStock = prod.current_stock + it.quantity;
              if (it.batchId) {
                sqlite
                  .prepare(`UPDATE product_batches SET current_quantity = current_quantity + ?, updated_at = ? WHERE id = ?`)
                  .run(it.quantity, nowIso, it.batchId);
              }
              sqlite
                .prepare(`UPDATE products SET current_stock = ?, updated_at = ? WHERE id = ?`)
                .run(nextStock, nowIso, prod.id);
              sqlite
                .prepare(
                  `INSERT INTO stock_movements (
                     id, product_id, batch_id, movement_type, quantity_change, previous_stock, new_stock,
                     reference_type, reference_id, reason, sync_status, created_by, created_at
                   ) VALUES (?, ?, ?, 'SALE_RETURN', ?, ?, ?, 'INVOICE', ?, ?, 'PENDING', ?, ?)`
                )
                .run(
                  crypto.randomUUID(),
                  prod.id,
                  it.batchId || null,
                  it.quantity,
                  prod.current_stock,
                  nextStock,
                  noteId,
                  `Credit Note ${noteNumber}: ${data.reason}`,
                  req.owner!.id,
                  nowIso
                );
            }
          }

          if (orig.customer_id) {
            const c = sqlite
              .prepare(`SELECT outstanding_balance FROM customers WHERE id = ?`)
              .get(orig.customer_id) as { outstanding_balance: string } | undefined;
            if (c) {
              const delta = noteType === 'CREDIT_NOTE' ? -totals.grandTotal : totals.grandTotal;
              const nextBal = round2(Math.max(0, Number(c.outstanding_balance) + delta));
              sqlite
                .prepare(`UPDATE customers SET outstanding_balance = ?, updated_at = ? WHERE id = ?`)
                .run(nextBal.toFixed(2), nowIso, orig.customer_id);
            }
          }

          enqueueSync(
            sqlite,
            'INVOICE_FINALIZE',
            noteId,
            'FINALIZE',
            { invoiceId: noteId, invoiceNumber: noteNumber, invoiceType: noteType },
            nowIso,
            clientTxId
          );
          audit(
            sqlite,
            req.owner!.id,
            noteType === 'CREDIT_NOTE' ? 'OFFLINE_CREDIT_NOTE_CREATED' : 'OFFLINE_DEBIT_NOTE_CREATED',
            'INVOICE',
            noteId,
            { noteNumber, referenceInvoiceId: orig.id, reason: data.reason }
          );

          return { id: noteId, invoiceNumber: noteNumber, invoiceType: noteType, grandTotal: totals.grandTotal.toFixed(2) };
        })
        .immediate();

      res.status(201).json({
        message: `${noteType === 'CREDIT_NOTE' ? 'Credit' : 'Debit'} Note ${created.invoiceNumber} issued locally.`,
        invoice: created,
        offlineMode: true,
      });
    });

  router.post('/invoices/:id/credit-note', requireOfflineOwner, createNoteHandler('CREDIT_NOTE'));
  router.post('/invoices/:id/debit-note', requireOfflineOwner, createNoteHandler('DEBIT_NOTE'));

  // ==========================================================================
  // E. PAYMENTS FULL OFFLINE LIFECYCLE (Export, Audited Edit, Reverse)
  // ==========================================================================
  router.get('/payments/export', requireOfflineOwner, (_req, res) => {
    const sqlite = getSqlite();
    const rows = sqlite
      .prepare(
        `SELECT p.receipt_number, p.payment_date, c.customer_name, c.hospital_name,
                p.payment_method, p.reference_number, p.amount, p.unallocated_amount, p.status, p.remarks
         FROM payments p
         INNER JOIN customers c ON p.customer_id = c.id
         ORDER BY p.payment_date DESC, p.created_at DESC`
      )
      .all() as Array<Record<string, any>>;

    const csv = toCsvString(
      ['Receipt #', 'Date', 'Customer', 'Hospital', 'Method', 'Reference #', 'Amount', 'Unallocated', 'Status', 'Remarks'],
      rows.map((r) => [
        r.receipt_number,
        r.payment_date,
        r.customer_name,
        r.hospital_name || '',
        r.payment_method,
        r.reference_number || '',
        r.amount,
        r.unallocated_amount,
        r.status,
        r.remarks || '',
      ])
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="siri-payments-offline.csv"');
    res.send(csv);
  });

  router.put(
    '/payments/:id',
    requireOfflineOwner,
    asyncHandler(async (req, res) => {
      const schema = z.object({
        paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        paymentMethod: z.enum(['CASH', 'UPI', 'BANK_TRANSFER', 'CHEQUE', 'OTHER']),
        referenceNumber: z.string().trim().max(120).optional().or(z.literal('')),
        remarks: z.string().trim().max(1000).optional().or(z.literal('')),
        editReason: z.string().trim().min(3, 'Edit reason is required for audit trail').max(300),
      });
      const data = schema.parse(req.body);
      const sqlite = getSqlite();
      const nowIso = new Date().toISOString();

      sqlite
        .transaction(() => {
          const existing = sqlite.prepare(`SELECT * FROM payments WHERE id = ?`).get(req.params.id) as
            | Record<string, any>
            | undefined;
          if (!existing) throw new AppError(404, 'Payment not found.', 'PAYMENT_NOT_FOUND');
          if (existing.status === 'REVERSED') {
            throw new AppError(400, 'Reversed payments cannot be edited.', 'PAYMENT_REVERSED');
          }

          sqlite
            .prepare(
              `UPDATE payments SET
                 payment_date = ?, payment_method = ?, reference_number = ?, remarks = ?,
                 sync_status = 'PENDING', updated_at = ?
               WHERE id = ?`
            )
            .run(
              data.paymentDate,
              data.paymentMethod,
              data.referenceNumber || null,
              data.remarks || null,
              nowIso,
              existing.id
            );

          enqueueSync(
            sqlite,
            'PAYMENT_UPDATE',
            existing.id,
            'UPDATE',
            { paymentId: existing.id, editReason: data.editReason },
            nowIso
          );
          audit(sqlite, req.owner!.id, 'OFFLINE_PAYMENT_UPDATED', 'PAYMENT', existing.id, {
            receiptNumber: existing.receipt_number,
            editReason: data.editReason,
          });
        })
        .immediate();

      res.json({ message: 'Payment details updated locally (audit logged & queued for sync).', offlineMode: true });
    })
  );

  router.post(
    '/payments/:id/reverse',
    requireOfflineOwner,
    asyncHandler(async (req, res) => {
      const reason = String(req.body?.reason ?? 'Reversed by Owner').trim();
      const sqlite = getSqlite();
      const nowIso = new Date().toISOString();

      sqlite
        .transaction(() => {
          const pay = sqlite.prepare(`SELECT * FROM payments WHERE id = ?`).get(req.params.id) as
            | Record<string, any>
            | undefined;
          if (!pay) throw new AppError(404, 'Payment not found.', 'PAYMENT_NOT_FOUND');
          if (pay.status === 'REVERSED') {
            throw new AppError(400, 'Payment is already reversed.', 'ALREADY_REVERSED');
          }

          const allocs = sqlite
            .prepare(`SELECT * FROM payment_allocations WHERE payment_id = ?`)
            .all(pay.id) as Array<Record<string, any>>;

          for (const al of allocs) {
            const inv = sqlite
              .prepare(`SELECT id, grand_total, paid_amount FROM invoices WHERE id = ?`)
              .get(al.invoice_id) as { id: string; grand_total: string; paid_amount: string } | undefined;
            if (!inv) continue;
            const nextPaid = round2(Math.max(0, Number(inv.paid_amount) - Number(al.allocated_amount)));
            const nextBal = round2(Math.max(0, Number(inv.grand_total) - nextPaid));
            const nextStatus =
              nextBal <= 0.009 ? 'PAID' : nextPaid > 0.009 ? 'PARTIALLY_PAID' : 'UNPAID';
            sqlite
              .prepare(
                `UPDATE invoices SET paid_amount = ?, balance_due = ?, payment_status = ?, updated_at = ? WHERE id = ?`
              )
              .run(nextPaid.toFixed(2), nextBal.toFixed(2), nextStatus, nowIso, inv.id);
          }

          const cust = sqlite
            .prepare(`SELECT outstanding_balance FROM customers WHERE id = ?`)
            .get(pay.customer_id) as { outstanding_balance: string } | undefined;
          if (cust) {
            const nextOut = round2(Number(cust.outstanding_balance) + Number(pay.amount));
            sqlite
              .prepare(`UPDATE customers SET outstanding_balance = ?, updated_at = ? WHERE id = ?`)
              .run(nextOut.toFixed(2), nowIso, pay.customer_id);
          }

          sqlite
            .prepare(
              `UPDATE payments SET status = 'REVERSED', remarks = ?, sync_status = 'PENDING', updated_at = ? WHERE id = ?`
            )
            .run(
              pay.remarks ? `${pay.remarks} | Reversed: ${reason}` : `Reversed: ${reason}`,
              nowIso,
              pay.id
            );

          enqueueSync(sqlite, 'PAYMENT_REVERSE', pay.id, 'UPDATE', { paymentId: pay.id, reason }, nowIso);
          audit(sqlite, req.owner!.id, 'OFFLINE_PAYMENT_REVERSED', 'PAYMENT', pay.id, {
            receiptNumber: pay.receipt_number,
            reason,
          });
        })
        .immediate();

      res.json({
        message: 'Payment reversed locally and invoice/customer balances restored (queued for sync).',
        offlineMode: true,
      });
    })
  );
}
