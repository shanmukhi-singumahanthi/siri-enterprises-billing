import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { openOfflineDb, rebuildProductsFtsIndex, searchOfflineProductsFts } from './db.js';
import { offlineRuntime } from './runtime.js';
import {
  getOfflineOwnerByEmail,
  requireOfflineAdmin,
  requireOfflineOwner,
  resolveOfflineOwnerFromRequest,
} from './auth.js';
import {
  reserveNextOfflineInvoiceNumber,
  reserveNextOfflineReceiptNumber,
} from './numbering.js';
import { registerOfflineCrudExtensions } from './offlineCrudExtensions.js';
import {
  computeOfflineDashboardCharts,
  registerOfflinePurchasesAndReports,
} from './offlinePurchasesReportsRouter.js';
import { AppError, asyncHandler } from '../middleware/errorHandler.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { verifyPassword } from '../utils/crypto.js';
import { clearSessionCookie, setSessionCookie, signSessionToken } from '../utils/jwt.js';
import { amountToIndianWords, calculateInvoiceTotals, round2 } from '../utils/gst.js';
import { SIRI_COMPANY_DEFAULTS, type AuthorizedRole, type OwnerUser } from '../../shared/types.js';

function getSqlite() {
  return openOfflineDb(offlineRuntime.getDbPathOverride()).sqlite;
}

function serializeOwner(owner: {
  id: string;
  fullName: string;
  email: string;
  role: AuthorizedRole;
  lastLoginAt: Date | null;
  passwordChangedAt: Date | null;
  createdAt: Date;
}): OwnerUser {
  return {
    id: owner.id,
    fullName: owner.fullName,
    email: owner.email,
    role: owner.role,
    lastLoginAt: owner.lastLoginAt ? owner.lastLoginAt.toISOString() : null,
    passwordChangedAt: owner.passwordChangedAt ? owner.passwordChangedAt.toISOString() : null,
    createdAt: owner.createdAt.toISOString(),
  };
}

function mapCompanySettings(row: Record<string, any> | undefined) {
  if (!row) return SIRI_COMPANY_DEFAULTS;
  return {
    id: row.id,
    companyName: row.company_name,
    tagline: row.tagline,
    partnerBrand: row.partner_brand,
    ownerName: row.owner_name,
    businessCategory: row.business_category,
    addressLine1: row.address_line_1,
    city: row.city,
    district: row.district,
    state: row.state,
    stateCode: row.state_code,
    pincode: row.pincode,
    country: row.country,
    phonePrimary: row.phone_primary,
    phoneSecondary: row.phone_secondary,
    emailPrimary: row.email_primary,
    emailSecondary: row.email_secondary,
    gstin: row.gstin,
    msmeNumber: row.msme_number,
    logoUrl: row.logo_url,
    partnerLogoUrl: row.partner_logo_url,
    bankName: row.bank_name,
    bankBranch: row.bank_branch,
    bankAccountNumber: row.bank_account_number,
    bankIfsc: row.bank_ifsc,
    bankAccountHolder: row.bank_account_holder,
    upiId: row.upi_id,
    invoicePrefix: row.invoice_prefix,
    invoiceNumberFormat: row.invoice_number_format,
    nextInvoiceSequence: row.next_invoice_sequence,
    nextReceiptSequence: row.next_receipt_sequence,
    defaultPaymentTerms: row.default_payment_terms,
    defaultGstRate: row.default_gst_rate,
    defaultLowStockThreshold: row.default_low_stock_threshold,
    invoiceDeclaration: row.invoice_declaration,
    invoiceTerms: row.invoice_terms,
    availableUnits: JSON.parse(row.available_units_json || '["Nos","Pcs","Set","Box","Pair","Pack"]'),
    gstRates: JSON.parse(row.gst_rates_json || '[0,5,12,18,28]'),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapInvoiceRow(r: Record<string, any>) {
  const balanceDue = Number(r.balance_due ?? 0);
  const paidAmount = Number(r.paid_amount ?? 0);
  const todayStr = new Date().toISOString().slice(0, 10);
  let effectivePaymentStatus = r.payment_status;
  if (r.status === 'FINALIZED') {
    if (balanceDue <= 0.009) effectivePaymentStatus = 'PAID';
    else if (r.due_date && r.due_date < todayStr) effectivePaymentStatus = 'OVERDUE';
    else effectivePaymentStatus = paidAmount > 0.009 ? 'PARTIALLY_PAID' : 'UNPAID';
  }

  return {
    id: r.id,
    invoiceNumber: r.invoice_number,
    invoiceType: r.invoice_type,
    referenceInvoiceId: r.reference_invoice_id,
    status: r.status,
    paymentStatus: r.payment_status,
    effectivePaymentStatus,
    invoiceDate: r.invoice_date,
    dueDate: r.due_date,
    deliveryNoteNumber: r.delivery_note_number,
    referenceNumber: r.reference_number,
    referenceDate: r.reference_date,
    buyersOrderNumber: r.buyers_order_number,
    buyersOrderDate: r.buyers_order_date,
    dispatchDocNumber: r.dispatch_doc_number,
    dispatchThrough: r.dispatch_through,
    destination: r.destination,
    termsOfDelivery: r.terms_of_delivery,
    paymentTerms: r.payment_terms,
    customerId: r.customer_id,
    buyerName: r.buyer_name,
    hospitalName: r.hospital_name,
    doctorName: r.doctor_name,
    buyerPhone: r.buyer_phone,
    buyerEmail: r.buyer_email,
    buyerGstin: r.buyer_gstin,
    billingAddress: r.billing_address,
    shippingAddress: r.shipping_address,
    placeOfSupplyState: r.place_of_supply_state,
    placeOfSupplyStateCode: r.place_of_supply_state_code,
    taxType: r.tax_type,
    subtotal: r.subtotal,
    totalDiscount: r.total_discount,
    taxableAmount: r.taxable_amount,
    cgstAmount: r.cgst_amount,
    sgstAmount: r.sgst_amount,
    igstAmount: r.igst_amount,
    totalTax: r.total_tax,
    roundOff: r.round_off,
    grandTotal: r.grand_total,
    paidAmount: r.paid_amount,
    balanceDue: r.balance_due,
    amountInWords: r.amount_in_words,
    notes: r.notes,
    finalizedAt: r.finalized_at,
    cancelledAt: r.cancelled_at,
    cancellationReason: r.cancellation_reason,
    createdBy: r.created_by,
    syncStatus: r.sync_status,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function mapInvoiceItemRow(r: Record<string, any>) {
  return {
    id: r.id,
    invoiceId: r.invoice_id,
    serialNumber: r.serial_number,
    productId: r.product_id,
    batchId: r.batch_id,
    productName: r.product_name,
    description: r.description,
    hsnSacCode: r.hsn_sac_code,
    partNumber: r.part_number,
    productSize: r.product_size,
    batchNumber: r.batch_number,
    unit: r.unit,
    quantity: r.quantity,
    rate: r.rate,
    purchaseCostSnapshot: r.purchase_cost_snapshot,
    discountPercent: r.discount_percent,
    discountAmount: r.discount_amount,
    taxableAmount: r.taxable_amount,
    gstRate: r.gst_rate,
    cgstRate: r.cgst_rate,
    cgstAmount: r.cgst_amount,
    sgstRate: r.sgst_rate,
    sgstAmount: r.sgst_amount,
    igstRate: r.igst_rate,
    igstAmount: r.igst_amount,
    totalAmount: r.total_amount,
    createdAt: r.created_at,
  };
}

function recordLocalAudit(
  userId: string | null,
  action: string,
  entityType: string,
  entityId: string | null,
  details?: Record<string, unknown>
) {
  const sqlite = getSqlite();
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

const loginSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
});

const customerSchema = z.object({
  customerName: z.string().trim().min(2, 'Customer / Buyer name is required').max(200),
  hospitalName: z.string().trim().max(200).nullable().optional(),
  doctorName: z.string().trim().max(150).nullable().optional(),
  contactPerson: z.string().trim().max(150).nullable().optional(),
  mobileNumber: z.string().trim().max(30).nullable().optional(),
  email: z.string().trim().email('Invalid email').max(255).or(z.literal('')).nullable().optional(),
  billingAddress: z.string().trim().max(1000).nullable().optional(),
  shippingAddress: z.string().trim().max(1000).nullable().optional(),
  gstin: z.string().trim().toUpperCase().max(15).nullable().optional(),
  state: z.string().trim().min(2).max(100).default('Andhra Pradesh'),
  stateCode: z.string().trim().min(1).max(5).default('37'),
  openingBalance: z.coerce.number().min(0).default(0),
  notes: z.string().trim().max(1000).nullable().optional(),
});

const invoiceItemInputSchema = z.object({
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

const invoicePayloadSchema = z.object({
  status: z.enum(['DRAFT', 'FINALIZED']).default('FINALIZED'),
  invoiceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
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
  customerId: z.string().nullable().optional(),
  saveAsNewCustomer: z.boolean().default(false),
  buyerName: z.string().trim().min(2).max(200),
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
  items: z.array(invoiceItemInputSchema).min(1),
});

const paymentSchema = z.object({
  customerId: z.string().min(1),
  paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  amount: z.coerce.number().positive(),
  paymentMethod: z.enum(['CASH', 'UPI', 'BANK_TRANSFER', 'CHEQUE', 'OTHER']),
  referenceNumber: z.string().trim().max(120).optional().or(z.literal('')),
  remarks: z.string().trim().max(1000).optional().or(z.literal('')),
  idempotencyKey: z.string().trim().max(100).optional().or(z.literal('')),
  allocations: z
    .array(
      z.object({
        invoiceId: z.string().min(1),
        amount: z.coerce.number().positive(),
      })
    )
    .default([]),
});

const adjustmentSchema = z.object({
  productId: z.string().min(1),
  batchId: z.string().nullable().optional(),
  adjustmentType: z.enum(['ADJUSTMENT_IN', 'ADJUSTMENT_OUT']),
  quantity: z.coerce.number().int().min(1),
  reason: z.string().trim().min(3).max(500),
  allowNegativeOverride: z.boolean().default(false),
});

const batchSchema = z.object({
  batchNumber: z.string().trim().min(1).max(100),
  supplierId: z.string().nullable().optional(),
  purchasePrice: z.coerce.number().min(0),
  sellingPrice: z.coerce.number().min(0),
  quantity: z.coerce.number().int().min(0),
  manufacturingDate: z.string().trim().max(20).nullable().optional(),
  expiryDate: z.string().trim().max(20).nullable().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
});

/**
 * Creates the local SQLite offline API router.
 * Only executes when offlineRuntime.resolveActiveMode() === 'OFFLINE'.
 * Every response mirrors the online Neon API contract 1-to-1 so the entire React UI works seamlessly offline.
 */
export function createOfflineApiRouter(): Router {
  const router = Router();

  // Gate middleware: pass straight through to Neon online routes when ONLINE
  router.use(async (req, res, next) => {
    // Always let /api/runtime/* and /api/health be handled by their own routers
    if (req.path.startsWith('/runtime') || req.path === '/health' || req.path.startsWith('/health/')) {
      next('router');
      return;
    }
    const mode = await offlineRuntime.resolveActiveMode();
    if (mode !== 'OFFLINE') {
      next('router');
      return;
    }
    res.setHeader('X-Siri-Mode', 'OFFLINE');
    next();
  });

  // Register extended Offline CRUD (incl. static /export routes BEFORE /:id routes),
  // Offline Purchases, Operating Expenses & all 8 Offline Reports
  registerOfflineCrudExtensions(router);
  registerOfflinePurchasesAndReports(router);

  // ==========================================================================
  // 1. LOCAL AUTHENTICATION (bcrypt against SQLite users — NO plaintext storage)
  // ==========================================================================
  router.get(
    '/auth/status',
    asyncHandler(async (req, res) => {
      const sqlite = getSqlite();
      const ownerRow = sqlite
        .prepare(`SELECT id FROM users WHERE role IN ('ADMIN', 'OWNER') LIMIT 1`)
        .get() as { id: string } | undefined;
      const branding = sqlite
        .prepare(`SELECT company_name, tagline, logo_url FROM company_settings LIMIT 1`)
        .get() as { company_name?: string; tagline?: string; logo_url?: string | null } | undefined;

      const authenticatedOwner = resolveOfflineOwnerFromRequest(req);

      res.json({
        ownerConfigured: Boolean(ownerRow),
        authenticated: Boolean(authenticatedOwner),
        user: authenticatedOwner ? serializeOwner(authenticatedOwner) : null,
        companyName: branding?.company_name || SIRI_COMPANY_DEFAULTS.companyName,
        tagline: branding?.tagline || SIRI_COMPANY_DEFAULTS.tagline,
        logoUrl: branding?.logo_url || null,
        recoveryKeyEnabled: false,
        offlineMode: true,
      });
    })
  );

  const offlineLoginLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    maxRequests: 12,
    message: 'Too many offline login attempts. Please wait 15 minutes before trying again.',
  });
  const DUMMY_OFFLINE_HASH = '$2b$12$C6UzMDM.H6dfI/f/IKcEeO7H4Q4H8K9hV/4G3r1vK.wR9Y5xK8eOe';

  router.post(
    '/auth/login',
    offlineLoginLimiter,
    asyncHandler(async (req, res) => {
      const data = loginSchema.parse(req.body);
      const owner = getOfflineOwnerByEmail(data.email);

      if (!owner || owner.is_active !== 1) {
        await verifyPassword(data.password, DUMMY_OFFLINE_HASH).catch(() => false);
        recordLocalAudit(null, 'OFFLINE_AUTH_LOGIN_FAILED', 'USER', null, {
          email: data.email.toLowerCase(),
        });
        throw new AppError(401, 'Invalid email or password.', 'INVALID_CREDENTIALS');
      }

      const validPassword = await verifyPassword(data.password, owner.password_hash);
      if (!validPassword) {
        recordLocalAudit(owner.id, 'OFFLINE_AUTH_LOGIN_FAILED', 'USER', owner.id, {
          reason: 'invalid_password',
        });
        throw new AppError(401, 'Invalid email or password.', 'INVALID_CREDENTIALS');
      }

      const nowIso = new Date().toISOString();
      const sqlite = getSqlite();
      sqlite
        .prepare(`UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?`)
        .run(nowIso, nowIso, owner.id);

      const accountRole: AuthorizedRole = owner.role === 'ADMIN' ? 'ADMIN' : 'OWNER';
      const token = signSessionToken({
        sub: owner.id,
        email: owner.email,
        role: accountRole,
      });
      setSessionCookie(res, token);

      recordLocalAudit(owner.id, 'OFFLINE_AUTH_LOGIN_SUCCESS', 'USER', owner.id, {
        role: accountRole,
      });

      res.json({
        message: 'Signed in locally (Offline Mode).',
        offlineMode: true,
        user: {
          id: owner.id,
          fullName: owner.full_name,
          email: owner.email,
          role: accountRole,
          lastLoginAt: nowIso,
          passwordChangedAt: owner.password_changed_at,
          createdAt: owner.created_at,
        },
      });
    })
  );

  router.post('/auth/logout', (req, res) => {
    const owner = resolveOfflineOwnerFromRequest(req);
    clearSessionCookie(res);
    if (owner) {
      recordLocalAudit(owner.id, 'OFFLINE_AUTH_LOGOUT', 'USER', owner.id, { role: owner.role });
    }
    res.json({ message: 'Signed out successfully.' });
  });

  router.get('/auth/me', requireOfflineOwner, (req, res) => {
    res.json({ user: serializeOwner(req.owner!), offlineMode: true });
  });

  router.get('/auth/users', requireOfflineAdmin, (_req, res) => {
    const sqlite = getSqlite();
    const rows = sqlite
      .prepare(
        `SELECT id, full_name, email, role, is_active, last_login_at, password_changed_at, created_at
         FROM users
         WHERE role IN ('ADMIN', 'OWNER')
         ORDER BY role ASC, created_at ASC`
      )
      .all() as Array<{
      id: string;
      full_name: string;
      email: string;
      role: string;
      is_active: number;
      last_login_at: string | null;
      password_changed_at: string | null;
      created_at: string;
    }>;

    res.json({
      offlineMode: true,
      readOnlyOffline: true,
      maxAccounts: 2,
      allowedRoles: ['ADMIN', 'OWNER'],
      users: rows.map((r) => ({
        id: r.id,
        fullName: r.full_name,
        email: r.email,
        role: r.role === 'ADMIN' ? 'ADMIN' : 'OWNER',
        isActive: r.is_active === 1,
        lastLoginAt: r.last_login_at,
        passwordChangedAt: r.password_changed_at,
        createdAt: r.created_at,
      })),
    });
  });

  // ==========================================================================
  // 2. SETTINGS & CATEGORIES (Read-only profile offline)
  // ==========================================================================
  router.get('/settings', requireOfflineOwner, (_req, res) => {
    const sqlite = getSqlite();
    const row = sqlite.prepare(`SELECT * FROM company_settings LIMIT 1`).get() as
      | Record<string, any>
      | undefined;
    const cats = sqlite
      .prepare(
        `SELECT id, name, description, is_active AS isActive, created_at AS createdAt, updated_at AS updatedAt
         FROM product_categories ORDER BY name ASC`
      )
      .all() as Array<Record<string, any>>;

    res.json({
      settings: mapCompanySettings(row),
      categories: cats.map((c) => ({ ...c, isActive: Boolean(c.isActive) })),
      offlineMode: true,
    });
  });

  router.get('/settings/categories', requireOfflineOwner, (_req, res) => {
    const sqlite = getSqlite();
    const cats = sqlite
      .prepare(
        `SELECT id, name, description, is_active AS isActive, created_at AS createdAt, updated_at AS updatedAt
         FROM product_categories ORDER BY name ASC`
      )
      .all() as Array<Record<string, any>>;
    res.json({ categories: cats.map((c) => ({ ...c, isActive: Boolean(c.isActive) })) });
  });

  // ==========================================================================
  // 3. PRODUCTS & BATCHES (FTS5 across 9,556+ SKUs)
  // ==========================================================================
  router.get('/products', requireOfflineOwner, (req, res) => {
    const sqlite = getSqlite();
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const categoryId = typeof req.query.categoryId === 'string' ? req.query.categoryId.trim() : '';
    const material = typeof req.query.material === 'string' ? req.query.material.trim() : '';
    const stockStatus = typeof req.query.stockStatus === 'string' ? req.query.stockStatus.trim() : '';
    const includeInactive = req.query.includeInactive === 'true';
    const compact = req.query.compact === 'true';
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(200, Math.max(10, Number(req.query.limit) || 50));
    const offset = (page - 1) * limit;

    const whereParts: string[] = [];
    const params: unknown[] = [];

    if (!includeInactive) whereParts.push('p.is_active = 1');
    if (categoryId) {
      whereParts.push('p.category_id = ?');
      params.push(categoryId);
    }
    if (material) {
      whereParts.push('p.material LIKE ? COLLATE NOCASE');
      params.push(`%${material}%`);
    }
    if (stockStatus === 'out') {
      whereParts.push('p.current_stock <= 0');
    } else if (stockStatus === 'low') {
      whereParts.push('p.current_stock > 0 AND p.current_stock <= p.minimum_stock_level');
    } else if (stockStatus === 'in_stock') {
      whereParts.push('p.current_stock > p.minimum_stock_level');
    }

    if (search) {
      // Keep SS 316L code lookups ("251", "251.80", "075") strictly separate from Titanium ("T251", "T075")
      // while leaving 1-digit diameters ("3.5", "2.7") and 8-digit HSN codes ("90211000") as full search.
      const isPartCodeQuery = /^(?:T\d{1,5}|\d{2,4})[A-Za-z]?(?:\.\d*[A-Za-z0-9-]*)?$/i.test(search);
      const likePattern = `%${search}%`;
      if (isPartCodeQuery) {
        const prefixPattern = `${search}%`;
        whereParts.push(`(
          p.part_number LIKE ? COLLATE NOCASE
          OR EXISTS (SELECT 1 FROM product_batches pb WHERE pb.product_id = p.id AND pb.batch_number LIKE ? COLLATE NOCASE)
        )`);
        params.push(prefixPattern, likePattern);
      } else {
        const cleaned = search
          .replace(/["'*^():-]/g, ' ')
          .split(/\s+/)
          .filter(Boolean);
        if (cleaned.length > 0) {
          const ftsQuery = cleaned.map((t) => `"${t}"*`).join(' AND ');
          whereParts.push(`(
            p.id IN (SELECT product_id FROM products_fts WHERE products_fts MATCH ?)
            OR p.part_number LIKE ? COLLATE NOCASE
            OR p.material LIKE ? COLLATE NOCASE
            OR EXISTS (SELECT 1 FROM product_batches pb WHERE pb.product_id = p.id AND pb.batch_number LIKE ? COLLATE NOCASE)
          )`);
          params.push(ftsQuery, likePattern, likePattern, likePattern);
        } else {
          whereParts.push(
            `(p.name LIKE ? COLLATE NOCASE OR p.part_number LIKE ? COLLATE NOCASE OR p.material LIKE ? COLLATE NOCASE)`
          );
          params.push(likePattern, likePattern, likePattern);
        }
      }
    }

    const whereSql = whereParts.length > 0 ? `WHERE ${whereParts.join(' AND ')}` : '';

    const sortBy = typeof req.query.sortBy === 'string' ? req.query.sortBy : 'name';
    const sortDir = req.query.sortDir === 'desc' ? 'DESC' : 'ASC';
    const offlineSortColMap: Record<string, string> = {
      name: 'p.name',
      partNumber: 'p.part_number',
      sellingPrice: 'CAST(p.selling_price AS REAL)',
      purchasePrice: 'CAST(p.purchase_price AS REAL)',
      currentStock: 'p.current_stock',
      createdAt: 'p.created_at',
    };
    const primarySortSql = offlineSortColMap[sortBy] || 'p.name';

    const rows = sqlite
      .prepare(
        `SELECT p.id, p.name, p.category_id AS categoryId, c.name AS categoryName,
                p.description, p.hsn_sac_code AS hsnSacCode, p.part_number AS partNumber,
                p.product_size AS productSize, p.diameter, p.length, p.material, p.unit,
                p.purchase_price AS purchasePrice, p.selling_price AS sellingPrice,
                p.gst_rate AS gstRate, p.opening_stock AS openingStock,
                p.current_stock AS currentStock, p.minimum_stock_level AS minimumStockLevel,
                p.default_supplier_id AS defaultSupplierId, s.name AS supplierName,
                p.is_active AS isActive, p.created_at AS createdAt, p.updated_at AS updatedAt
         FROM products p
         LEFT JOIN product_categories c ON p.category_id = c.id
         LEFT JOIN suppliers s ON p.default_supplier_id = s.id
         ${whereSql}
         ORDER BY ${primarySortSql} ${sortDir}, p.part_number ASC
         LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset) as Array<Record<string, any>>;

    const total = compact
      ? rows.length
      : (
          sqlite
            .prepare(`SELECT count(*) AS total FROM products p ${whereSql}`)
            .get(...params) as { total: number }
        ).total;

    const summary = compact
      ? { totalActive: 0, outOfStock: 0, lowStock: 0, totalUnits: 0 }
      : (sqlite
          .prepare(
            `SELECT count(*) AS totalActive,
                    SUM(CASE WHEN current_stock <= 0 THEN 1 ELSE 0 END) AS outOfStock,
                    SUM(CASE WHEN current_stock > 0 AND current_stock <= minimum_stock_level THEN 1 ELSE 0 END) AS lowStock,
                    COALESCE(SUM(current_stock), 0) AS totalUnits
             FROM products WHERE is_active = 1`
          )
          .get() as Record<string, number>);

    const productIds = rows.map((r) => r.id);
    const batchesByProduct = new Map<string, Array<Record<string, any>>>();
    if (productIds.length > 0) {
      const placeholders = productIds.map(() => '?').join(',');
      const batchRows = sqlite
        .prepare(
          `SELECT id, product_id AS productId, batch_number AS batchNumber, supplier_id AS supplierId,
                  purchase_price AS purchasePrice, selling_price AS sellingPrice,
                  opening_quantity AS openingQuantity, current_quantity AS currentQuantity,
                  manufacturing_date AS manufacturingDate, expiry_date AS expiryDate,
                  notes, created_at AS createdAt, updated_at AS updatedAt
           FROM product_batches
           WHERE product_id IN (${placeholders})
           ORDER BY created_at DESC`
        )
        .all(...productIds) as Array<Record<string, any>>;

      for (const b of batchRows) {
        const list = batchesByProduct.get(b.productId) ?? [];
        list.push(b);
        batchesByProduct.set(b.productId, list);
      }
    }

    res.json({
      products: rows.map((r) => ({
        ...r,
        isActive: Boolean(r.isActive),
        batches: batchesByProduct.get(r.id) ?? [],
      })),
      summary: {
        totalActive: Number(summary?.totalActive ?? 0),
        outOfStock: Number(summary?.outOfStock ?? 0),
        lowStock: Number(summary?.lowStock ?? 0),
        totalUnits: Number(summary?.totalUnits ?? 0),
      },
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
      offlineMode: true,
    });
  });

  router.get('/products/:id', requireOfflineOwner, (req, res) => {
    const sqlite = getSqlite();
    const prod = sqlite
      .prepare(
        `SELECT p.id, p.name, p.category_id AS categoryId, c.name AS categoryName,
                p.description, p.hsn_sac_code AS hsnSacCode, p.part_number AS partNumber,
                p.product_size AS productSize, p.diameter, p.length, p.material, p.unit,
                p.purchase_price AS purchasePrice, p.selling_price AS sellingPrice,
                p.gst_rate AS gstRate, p.opening_stock AS openingStock,
                p.current_stock AS currentStock, p.minimum_stock_level AS minimumStockLevel,
                p.default_supplier_id AS defaultSupplierId, p.is_active AS isActive,
                p.created_at AS createdAt, p.updated_at AS updatedAt
         FROM products p
         LEFT JOIN product_categories c ON p.category_id = c.id
         WHERE p.id = ? LIMIT 1`
      )
      .get(req.params.id) as Record<string, any> | undefined;

    if (!prod) {
      throw new AppError(404, 'Product not found.', 'NOT_FOUND');
    }

    const batches = sqlite
      .prepare(
        `SELECT id, product_id AS productId, batch_number AS batchNumber, supplier_id AS supplierId,
                purchase_price AS purchasePrice, selling_price AS sellingPrice,
                opening_quantity AS openingQuantity, current_quantity AS currentQuantity,
                manufacturing_date AS manufacturingDate, expiry_date AS expiryDate,
                notes, created_at AS createdAt, updated_at AS updatedAt
         FROM product_batches WHERE product_id = ? ORDER BY created_at DESC`
      )
      .all(prod.id);

    res.json({
      product: { ...prod, isActive: Boolean(prod.isActive), batches },
    });
  });

  router.post(
    '/products/:id/batches',
    requireOfflineOwner,
    asyncHandler(async (req, res) => {
      const data = batchSchema.parse(req.body);
      const sqlite = getSqlite();
      const nowIso = new Date().toISOString();

      const created = sqlite
        .transaction(() => {
          const prod = sqlite
            .prepare(`SELECT id, name, current_stock FROM products WHERE id = ? LIMIT 1`)
            .get(req.params.id) as { id: string; name: string; current_stock: number } | undefined;
          if (!prod) throw new AppError(404, 'Product not found.', 'NOT_FOUND');

          const batchId = crypto.randomUUID();
          sqlite
            .prepare(
              `INSERT INTO product_batches (
                 id, product_id, batch_number, supplier_id, purchase_price, selling_price,
                 opening_quantity, current_quantity, manufacturing_date, expiry_date, notes,
                 sync_status, created_at, updated_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)`
            )
            .run(
              batchId,
              prod.id,
              data.batchNumber,
              data.supplierId || null,
              data.purchasePrice.toFixed(2),
              data.sellingPrice.toFixed(2),
              data.quantity,
              data.quantity,
              data.manufacturingDate || null,
              data.expiryDate || null,
              data.notes || null,
              nowIso,
              nowIso
            );

          if (data.quantity > 0) {
            const newStock = prod.current_stock + data.quantity;
            sqlite
              .prepare(`UPDATE products SET current_stock = ?, updated_at = ? WHERE id = ?`)
              .run(newStock, nowIso, prod.id);
            const movId = crypto.randomUUID();
            const txId = crypto.randomUUID();
            sqlite
              .prepare(
                `INSERT INTO stock_movements (
                   id, product_id, batch_id, movement_type, quantity_change, previous_stock, new_stock,
                   reference_type, reference_id, reason, client_tx_id, sync_status, created_by, created_at
                 ) VALUES (?, ?, ?, 'ADJUSTMENT_IN', ?, ?, ?, 'BATCH_ADD', ?, ?, ?, 'PENDING', ?, ?)`
              )
              .run(
                movId,
                prod.id,
                batchId,
                data.quantity,
                prod.current_stock,
                newStock,
                batchId,
                `Added batch ${data.batchNumber} (Offline)`,
                txId,
                req.owner!.id,
                nowIso
              );
          }

          sqlite
            .prepare(
              `INSERT INTO sync_queue (
                 id, client_tx_id, entity_type, entity_id, operation, payload_json,
                 status, attempts, created_at, updated_at
               ) VALUES (?, ?, 'BATCH', ?, 'CREATE', ?, 'PENDING', 0, ?, ?)`
            )
            .run(
              crypto.randomUUID(),
              crypto.randomUUID(),
              batchId,
              JSON.stringify({ id: batchId, productId: prod.id, batchNumber: data.batchNumber }),
              nowIso,
              nowIso
            );

          return sqlite
            .prepare(
              `SELECT id, product_id AS productId, batch_number AS batchNumber, supplier_id AS supplierId,
                      purchase_price AS purchasePrice, selling_price AS sellingPrice,
                      opening_quantity AS openingQuantity, current_quantity AS currentQuantity,
                      manufacturing_date AS manufacturingDate, expiry_date AS expiryDate,
                      notes, created_at AS createdAt, updated_at AS updatedAt
               FROM product_batches WHERE id = ?`
            )
            .get(batchId);
        })
        .immediate();

      res.status(201).json({ batch: created, offlineMode: true });
    })
  );

  // ==========================================================================
  // 4. CUSTOMERS (Search, list, detail & offline creation with sync_queue)
  // ==========================================================================
  router.get('/customers', requireOfflineOwner, (req, res) => {
    const sqlite = getSqlite();
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const onlyOutstanding = req.query.onlyOutstanding === 'true';
    const includeInactive = req.query.includeInactive === 'true';
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(500, Math.max(10, Number(req.query.limit) || 200));
    const offset = (page - 1) * limit;

    const whereParts: string[] = [];
    const params: unknown[] = [];
    if (!includeInactive) whereParts.push('c.is_active = 1');
    if (onlyOutstanding) whereParts.push('CAST(c.outstanding_balance AS REAL) > 0');
    if (search) {
      const p = `%${search}%`;
      whereParts.push(
        `(c.customer_name LIKE ? COLLATE NOCASE OR c.hospital_name LIKE ? COLLATE NOCASE OR c.doctor_name LIKE ? COLLATE NOCASE OR c.mobile_number LIKE ? COLLATE NOCASE OR c.gstin LIKE ? COLLATE NOCASE)`
      );
      params.push(p, p, p, p, p);
    }
    const whereSql = whereParts.length > 0 ? `WHERE ${whereParts.join(' AND ')}` : '';

    const rows = sqlite
      .prepare(
        `SELECT c.id, c.customer_name AS customerName, c.hospital_name AS hospitalName,
                c.doctor_name AS doctorName, c.contact_person AS contactPerson,
                c.mobile_number AS mobileNumber, c.email, c.billing_address AS billingAddress,
                c.shipping_address AS shippingAddress, c.gstin, c.state, c.state_code AS stateCode,
                c.opening_balance AS openingBalance, c.outstanding_balance AS outstandingBalance,
                c.notes, c.is_active AS isActive, c.sync_status AS syncStatus, c.created_at AS createdAt,
                COALESCE((SELECT count(*) FROM invoices i WHERE i.customer_id = c.id AND i.status = 'FINALIZED'), 0) AS invoiceCount,
                printf('%.2f', COALESCE((SELECT SUM(CAST(i.grand_total AS REAL)) FROM invoices i WHERE i.customer_id = c.id AND i.status = 'FINALIZED'), 0)) AS totalPurchases,
                printf('%.2f', COALESCE((SELECT SUM(CAST(p.amount AS REAL)) FROM payments p WHERE p.customer_id = c.id AND p.status = 'COMPLETED'), 0)) AS totalPaid
         FROM customers c
         ${whereSql}
         ORDER BY c.customer_name ASC
         LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset) as Array<Record<string, any>>;

    const agg = sqlite
      .prepare(
        `SELECT count(*) AS totalCustomers,
                SUM(CASE WHEN CAST(outstanding_balance AS REAL) > 0 THEN 1 ELSE 0 END) AS customersWithDue,
                printf('%.2f', COALESCE(SUM(CAST(outstanding_balance AS REAL)), 0)) AS totalOutstanding
         FROM customers c ${whereSql}`
      )
      .get(...params) as {
      totalCustomers: number;
      customersWithDue: number;
      totalOutstanding: string;
    };

    const total = Number(agg?.totalCustomers ?? 0);
    res.json({
      customers: rows.map((r) => ({ ...r, isActive: Boolean(r.isActive) })),
      summary: {
        totalCustomers: total,
        customersWithDue: Number(agg?.customersWithDue ?? 0),
        totalOutstanding: agg?.totalOutstanding ?? '0.00',
      },
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
      offlineMode: true,
    });
  });

  router.post(
    '/customers',
    requireOfflineOwner,
    asyncHandler(async (req, res) => {
      const data = customerSchema.parse(req.body);
      const sqlite = getSqlite();
      const nowIso = new Date().toISOString();
      const id = crypto.randomUUID();
      const clientTxId = crypto.randomUUID();
      const openingStr = data.openingBalance.toFixed(2);

      sqlite
        .transaction(() => {
          sqlite
            .prepare(
              `INSERT INTO customers (
                 id, customer_name, hospital_name, doctor_name, contact_person,
                 mobile_number, email, billing_address, shipping_address, gstin,
                 state, state_code, opening_balance, outstanding_balance, notes,
                 is_active, client_tx_id, sync_status, created_at, updated_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 'PENDING', ?, ?)`
            )
            .run(
              id,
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
              openingStr,
              openingStr,
              data.notes || null,
              clientTxId,
              nowIso,
              nowIso
            );

          sqlite
            .prepare(
              `INSERT INTO sync_queue (
                 id, client_tx_id, entity_type, entity_id, operation, payload_json,
                 status, attempts, created_at, updated_at
               ) VALUES (?, ?, 'CUSTOMER', ?, 'CREATE', ?, 'PENDING', 0, ?, ?)`
            )
            .run(
              crypto.randomUUID(),
              clientTxId,
              id,
              JSON.stringify({ id, customerName: data.customerName }),
              nowIso,
              nowIso
            );
        })
        .immediate();

      recordLocalAudit(req.owner!.id, 'OFFLINE_CUSTOMER_CREATED', 'CUSTOMER', id, {
        customerName: data.customerName,
      });

      const created = sqlite
        .prepare(
          `SELECT id, customer_name AS customerName, hospital_name AS hospitalName,
                  doctor_name AS doctorName, contact_person AS contactPerson,
                  mobile_number AS mobileNumber, email, billing_address AS billingAddress,
                  shipping_address AS shippingAddress, gstin, state, state_code AS stateCode,
                  opening_balance AS openingBalance, outstanding_balance AS outstandingBalance,
                  notes, is_active AS isActive, sync_status AS syncStatus, created_at AS createdAt
           FROM customers WHERE id = ?`
        )
        .get(id) as Record<string, any>;

      res.status(201).json({
        message: 'Customer created locally (queued for sync).',
        customer: { ...created, isActive: Boolean(created.isActive) },
        offlineMode: true,
      });
    })
  );

  router.get('/customers/:id', requireOfflineOwner, (req, res) => {
    const sqlite = getSqlite();
    const customer = sqlite
      .prepare(
        `SELECT id, customer_name AS customerName, hospital_name AS hospitalName,
                doctor_name AS doctorName, contact_person AS contactPerson,
                mobile_number AS mobileNumber, email, billing_address AS billingAddress,
                shipping_address AS shippingAddress, gstin, state, state_code AS stateCode,
                opening_balance AS openingBalance, outstanding_balance AS outstandingBalance,
                notes, is_active AS isActive, sync_status AS syncStatus, created_at AS createdAt
         FROM customers WHERE id = ? LIMIT 1`
      )
      .get(req.params.id) as Record<string, any> | undefined;

    if (!customer) throw new AppError(404, 'Customer not found.', 'NOT_FOUND');

    const custInvoices = (
      sqlite
        .prepare(`SELECT * FROM invoices WHERE customer_id = ? ORDER BY invoice_date DESC, created_at DESC`)
        .all(customer.id) as Array<Record<string, any>>
    ).map(mapInvoiceRow);

    const custPayments = sqlite
      .prepare(
        `SELECT id, receipt_number AS receiptNumber, payment_date AS paymentDate, amount,
                unallocated_amount AS unallocatedAmount, payment_method AS paymentMethod,
                reference_number AS referenceNumber, remarks, status, sync_status AS syncStatus,
                created_at AS createdAt
         FROM payments WHERE customer_id = ? ORDER BY payment_date DESC, created_at DESC`
      )
      .all(customer.id);

    res.json({
      customer: { ...customer, isActive: Boolean(customer.isActive) },
      invoices: custInvoices,
      payments: custPayments,
      offlineMode: true,
    });
  });

  router.get('/suppliers', requireOfflineOwner, (_req, res) => {
    const sqlite = getSqlite();
    const rows = sqlite
      .prepare(
        `SELECT id, name, contact_person AS contactPerson, phone, email, address, state,
                state_code AS stateCode, gstin, notes, is_active AS isActive, created_at AS createdAt
         FROM suppliers WHERE is_active = 1 ORDER BY name ASC`
      )
      .all() as Array<Record<string, any>>;
    res.json({ suppliers: rows.map((r) => ({ ...r, isActive: Boolean(r.isActive) })), offlineMode: true });
  });

  // ==========================================================================
  // 5. OFFLINE GST BILLING & INVOICES (Option A: SE-OFF/{FY}/0001)
  // ==========================================================================
  router.get('/invoices', requireOfflineOwner, (req, res) => {
    const sqlite = getSqlite();
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';
    const paymentStatus = typeof req.query.paymentStatus === 'string' ? req.query.paymentStatus.trim() : '';
    const customerId = typeof req.query.customerId === 'string' ? req.query.customerId.trim() : '';
    const fromDate = typeof req.query.fromDate === 'string' ? req.query.fromDate.trim() : '';
    const toDate = typeof req.query.toDate === 'string' ? req.query.toDate.trim() : '';
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(200, Math.max(10, Number(req.query.limit) || 100));
    const offset = (page - 1) * limit;

    const whereParts: string[] = [];
    const params: unknown[] = [];
    if (status) {
      whereParts.push('status = ?');
      params.push(status);
    }
    if (customerId) {
      whereParts.push('customer_id = ?');
      params.push(customerId);
    }
    if (fromDate) {
      whereParts.push('invoice_date >= ?');
      params.push(fromDate);
    }
    if (toDate) {
      whereParts.push('invoice_date <= ?');
      params.push(toDate);
    }
    if (search) {
      const p = `%${search}%`;
      whereParts.push(
        `(invoice_number LIKE ? COLLATE NOCASE OR buyer_name LIKE ? COLLATE NOCASE OR hospital_name LIKE ? COLLATE NOCASE OR doctor_name LIKE ? COLLATE NOCASE OR buyer_gstin LIKE ? COLLATE NOCASE)`
      );
      params.push(p, p, p, p, p);
    }
    const whereSql = whereParts.length > 0 ? `WHERE ${whereParts.join(' AND ')}` : '';

    const rawRows = sqlite
      .prepare(`SELECT * FROM invoices ${whereSql} ORDER BY invoice_date DESC, created_at DESC LIMIT ? OFFSET ?`)
      .all(...params, limit, offset) as Array<Record<string, any>>;

    const totalRow = sqlite
      .prepare(`SELECT count(*) AS total FROM invoices ${whereSql}`)
      .get(...params) as { total: number };

    let enriched = rawRows.map(mapInvoiceRow);
    if (paymentStatus) {
      enriched = enriched.filter((inv) => inv.effectivePaymentStatus === paymentStatus);
    }

    const total = Number(totalRow?.total ?? enriched.length);
    res.json({
      invoices: enriched,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
      offlineMode: true,
    });
  });

  router.get('/invoices/:id', requireOfflineOwner, (req, res) => {
    const sqlite = getSqlite();
    const invRow = sqlite
      .prepare(`SELECT * FROM invoices WHERE id = ? LIMIT 1`)
      .get(req.params.id) as Record<string, any> | undefined;

    if (!invRow) throw new AppError(404, 'Invoice not found.', 'NOT_FOUND');

    const rawItems = sqlite
      .prepare(`SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY serial_number ASC`)
      .all(invRow.id) as Array<Record<string, any>>;
    const items = rawItems.map(mapInvoiceItemRow);

    const settingsRow = sqlite.prepare(`SELECT * FROM company_settings LIMIT 1`).get() as
      | Record<string, any>
      | undefined;

    const allocations = sqlite
      .prepare(
        `SELECT pa.id AS allocationId, pa.allocated_amount AS allocatedAmount,
                p.id AS paymentId, p.receipt_number AS receiptNumber,
                p.payment_date AS paymentDate, p.payment_method AS paymentMethod,
                p.reference_number AS referenceNumber
         FROM payment_allocations pa
         INNER JOIN payments p ON pa.payment_id = p.id
         WHERE pa.invoice_id = ?`
      )
      .all(invRow.id);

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
      invoice: mapInvoiceRow(invRow),
      items,
      hsnSummary: Array.from(hsnMap.values()),
      company: mapCompanySettings(settingsRow),
      payments: allocations,
      offlineMode: true,
    });
  });

  function deductLocalStockForInvoice(
    sqlite: ReturnType<typeof getSqlite>,
    invoiceId: string,
    invoiceNumber: string,
    items: Array<{
      productId?: string | null;
      batchId?: string | null;
      productName: string;
      quantity: number;
    }>,
    allowNegativeOverride: boolean,
    userId: string,
    nowIso: string
  ) {
    for (const item of items) {
      if (!item.productId) continue;

      const prod = sqlite
        .prepare(`SELECT id, name, part_number, current_stock FROM products WHERE id = ? LIMIT 1`)
        .get(item.productId) as
        | { id: string; name: string; part_number: string; current_stock: number }
        | undefined;
      if (!prod) continue;

      const prevStock = prod.current_stock;
      const newStock = prevStock - item.quantity;
      if (newStock < 0 && !allowNegativeOverride) {
        throw new AppError(
          400,
          `Insufficient stock for "${prod.name}" (Part: ${prod.part_number}). Available: ${prevStock}, Requested: ${item.quantity}.`,
          'INSUFFICIENT_STOCK'
        );
      }

      if (item.batchId) {
        const batch = sqlite
          .prepare(`SELECT id, batch_number, current_quantity FROM product_batches WHERE id = ? LIMIT 1`)
          .get(item.batchId) as
          | { id: string; batch_number: string; current_quantity: number }
          | undefined;
        if (batch) {
          const newBatchQty = batch.current_quantity - item.quantity;
          if (newBatchQty < 0 && !allowNegativeOverride) {
            throw new AppError(
              400,
              `Insufficient stock in batch "${batch.batch_number}" for "${prod.name}". Available: ${batch.current_quantity}, Requested: ${item.quantity}.`,
              'INSUFFICIENT_BATCH_STOCK'
            );
          }
          sqlite
            .prepare(`UPDATE product_batches SET current_quantity = ?, updated_at = ? WHERE id = ?`)
            .run(newBatchQty, nowIso, batch.id);
        }
      }

      sqlite
        .prepare(`UPDATE products SET current_stock = ?, updated_at = ? WHERE id = ?`)
        .run(newStock, nowIso, prod.id);

      sqlite
        .prepare(
          `INSERT INTO stock_movements (
             id, product_id, batch_id, movement_type, quantity_change, previous_stock, new_stock,
             reference_type, reference_id, reason, allow_negative_override, client_tx_id,
             sync_status, created_by, created_at
           ) VALUES (?, ?, ?, 'SALE', ?, ?, ?, 'INVOICE', ?, ?, ?, ?, 'PENDING', ?, ?)`
        )
        .run(
          crypto.randomUUID(),
          prod.id,
          item.batchId || null,
          -item.quantity,
          prevStock,
          newStock,
          invoiceId,
          `Sold via Offline GST Invoice ${invoiceNumber}`,
          newStock < 0 && allowNegativeOverride ? 1 : 0,
          crypto.randomUUID(),
          userId,
          nowIso
        );
    }
  }

  router.post(
    '/invoices',
    requireOfflineOwner,
    asyncHandler(async (req, res) => {
      const data = invoicePayloadSchema.parse(req.body);
      const sqlite = getSqlite();
      const nowIso = new Date().toISOString();
      const invoiceId = crypto.randomUUID();
      const clientTxId = crypto.randomUUID();

      const created = sqlite
        .transaction(() => {
          const settingsRow = sqlite.prepare(`SELECT * FROM company_settings LIMIT 1`).get() as
            | Record<string, any>
            | undefined;
          const companyStateCode = settingsRow?.state_code || SIRI_COMPANY_DEFAULTS.stateCode;

          let resolvedCustomerId = data.customerId || null;

          // Inline customer creation during offline billing
          if (!resolvedCustomerId && data.saveAsNewCustomer) {
            const newCustId = crypto.randomUUID();
            const custTxId = crypto.randomUUID();
            sqlite
              .prepare(
                `INSERT INTO customers (
                   id, customer_name, hospital_name, doctor_name, mobile_number, email,
                   billing_address, shipping_address, gstin, state, state_code,
                   opening_balance, outstanding_balance, is_active, client_tx_id, sync_status,
                   created_at, updated_at
                 ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '0.00', '0.00', 1, ?, 'PENDING', ?, ?)`
              )
              .run(
                newCustId,
                data.buyerName,
                data.hospitalName || null,
                data.doctorName || null,
                data.buyerPhone || null,
                data.buyerEmail || null,
                data.billingAddress || null,
                data.shippingAddress || data.billingAddress || null,
                data.buyerGstin || null,
                data.placeOfSupplyState,
                data.placeOfSupplyStateCode,
                custTxId,
                nowIso,
                nowIso
              );

            sqlite
              .prepare(
                `INSERT INTO sync_queue (
                   id, client_tx_id, entity_type, entity_id, operation, payload_json,
                   status, attempts, created_at, updated_at
                 ) VALUES (?, ?, 'CUSTOMER', ?, 'CREATE', ?, 'PENDING', 0, ?, ?)`
              )
              .run(
                crypto.randomUUID(),
                custTxId,
                newCustId,
                JSON.stringify({ id: newCustId, customerName: data.buyerName }),
                nowIso,
                nowIso
              );
            resolvedCustomerId = newCustId;
          }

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
          // Option A: Finalized offline invoices get immutable sequential SE-OFF/{FY}/0001.
          // Drafts get temporary DRAFT-OFF-... until finalized.
          const invoiceNumber = isFinalized
            ? reserveNextOfflineInvoiceNumber(sqlite, data.invoiceDate)
            : `DRAFT-OFF-${nowIso.replace(/[-:.TZ]/g, '').slice(0, 14)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

          sqlite
            .prepare(
              `INSERT INTO invoices (
                 id, invoice_number, invoice_type, status, payment_status,
                 invoice_date, due_date, delivery_note_number, reference_number, reference_date,
                 buyers_order_number, buyers_order_date, dispatch_doc_number, dispatch_through,
                 destination, terms_of_delivery, payment_terms, customer_id,
                 buyer_name, hospital_name, doctor_name, buyer_phone, buyer_email, buyer_gstin,
                 billing_address, shipping_address, place_of_supply_state, place_of_supply_state_code,
                 tax_type, subtotal, total_discount, taxable_amount, cgst_amount, sgst_amount,
                 igst_amount, total_tax, round_off, grand_total, paid_amount, balance_due,
                 amount_in_words, notes, finalized_at, created_by, client_tx_id, sync_status,
                 created_at, updated_at
               ) VALUES (
                 ?, ?, 'TAX_INVOICE', ?, 'UNPAID',
                 ?, ?, ?, ?, ?,
                 ?, ?, ?, ?,
                 ?, ?, ?, ?,
                 ?, ?, ?, ?, ?, ?,
                 ?, ?, ?, ?,
                 ?, ?, ?, ?, ?, ?,
                 ?, ?, ?, ?, '0.00', ?,
                 ?, ?, ?, ?, ?, 'PENDING',
                 ?, ?
               )`
            )
            .run(
              invoiceId,
              invoiceNumber,
              isFinalized ? 'FINALIZED' : 'DRAFT',
              data.invoiceDate,
              data.dueDate || null,
              data.deliveryNoteNumber || null,
              data.referenceNumber || null,
              data.referenceDate || null,
              data.buyersOrderNumber || null,
              data.buyersOrderDate || null,
              data.dispatchDocNumber || null,
              data.dispatchThrough || null,
              data.destination || null,
              data.termsOfDelivery || null,
              data.paymentTerms || settingsRow?.default_payment_terms || '30 Days',
              resolvedCustomerId,
              data.buyerName,
              data.hospitalName || null,
              data.doctorName || null,
              data.buyerPhone || null,
              data.buyerEmail || null,
              data.buyerGstin || null,
              data.billingAddress || null,
              data.shippingAddress || data.billingAddress || null,
              data.placeOfSupplyState,
              data.placeOfSupplyStateCode,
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
              totals.grandTotal.toFixed(2),
              totals.amountInWords,
              data.notes || null,
              isFinalized ? nowIso : null,
              req.owner!.id,
              clientTxId,
              nowIso,
              nowIso
            );

          const insertItem = sqlite.prepare(
            `INSERT INTO invoice_items (
               id, invoice_id, serial_number, product_id, batch_id, product_name, description,
               hsn_sac_code, part_number, product_size, batch_number, unit, quantity, rate,
               purchase_cost_snapshot, discount_percent, discount_amount, taxable_amount,
               gst_rate, cgst_rate, cgst_amount, sgst_rate, sgst_amount, igst_rate, igst_amount,
               total_amount, created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          );

          data.items.forEach((it, idx) => {
            const calc = totals.lines[idx];
            let purchaseCost = '0.00';
            if (it.productId) {
              const pRow = sqlite
                .prepare(`SELECT purchase_price FROM products WHERE id = ?`)
                .get(it.productId) as { purchase_price: string } | undefined;
              if (pRow) purchaseCost = pRow.purchase_price;
            }
            insertItem.run(
              crypto.randomUUID(),
              invoiceId,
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
              calc.quantity,
              calc.rate.toFixed(2),
              purchaseCost,
              calc.discountPercent.toFixed(2),
              calc.discountAmount.toFixed(2),
              calc.taxableAmount.toFixed(2),
              calc.gstRate.toFixed(2),
              calc.cgstRate.toFixed(2),
              calc.cgstAmount.toFixed(2),
              calc.sgstRate.toFixed(2),
              calc.sgstAmount.toFixed(2),
              calc.igstRate.toFixed(2),
              calc.igstAmount.toFixed(2),
              calc.totalAmount.toFixed(2),
              nowIso
            );
          });

          if (isFinalized) {
            deductLocalStockForInvoice(
              sqlite,
              invoiceId,
              invoiceNumber,
              data.items,
              data.allowNegativeStockOverride,
              req.owner!.id,
              nowIso
            );

            if (resolvedCustomerId) {
              const cRow = sqlite
                .prepare(`SELECT outstanding_balance FROM customers WHERE id = ?`)
                .get(resolvedCustomerId) as { outstanding_balance: string } | undefined;
              if (cRow) {
                const nextBal = round2(Number(cRow.outstanding_balance) + totals.grandTotal);
                sqlite
                  .prepare(`UPDATE customers SET outstanding_balance = ?, updated_at = ? WHERE id = ?`)
                  .run(nextBal.toFixed(2), nowIso, resolvedCustomerId);
              }
            }

            // Enqueue finalized offline invoice for idempotent Neon sync
            sqlite
              .prepare(
                `INSERT INTO sync_queue (
                   id, client_tx_id, entity_type, entity_id, operation, payload_json,
                   status, attempts, created_at, updated_at
                 ) VALUES (?, ?, 'INVOICE_FINALIZE', ?, 'FINALIZE', ?, 'PENDING', 0, ?, ?)`
              )
              .run(
                crypto.randomUUID(),
                clientTxId,
                invoiceId,
                JSON.stringify({
                  invoiceId,
                  invoiceNumber,
                  grandTotal: totals.grandTotal.toFixed(2),
                  stockDeductedLocally: true,
                }),
                nowIso,
                nowIso
              );
          }

          return sqlite.prepare(`SELECT * FROM invoices WHERE id = ?`).get(invoiceId) as Record<
            string,
            any
          >;
        })
        .immediate();

      recordLocalAudit(
        req.owner!.id,
        data.status === 'FINALIZED' ? 'OFFLINE_INVOICE_FINALIZED' : 'OFFLINE_INVOICE_DRAFT_CREATED',
        'INVOICE',
        invoiceId,
        { invoiceNumber: created.invoice_number, grandTotal: created.grand_total }
      );

      res.status(201).json({
        message:
          data.status === 'FINALIZED'
            ? `Offline GST invoice ${created.invoice_number} finalized and queued for sync.`
            : `Offline draft ${created.invoice_number} saved locally.`,
        invoice: mapInvoiceRow(created),
        offlineMode: true,
      });
    })
  );

  // Edit offline DRAFT invoice
  router.put(
    '/invoices/:id',
    requireOfflineOwner,
    asyncHandler(async (req, res) => {
      const data = invoicePayloadSchema.parse(req.body);
      const sqlite = getSqlite();
      const nowIso = new Date().toISOString();

      const updated = sqlite
        .transaction(() => {
          const existing = sqlite
            .prepare(`SELECT * FROM invoices WHERE id = ? LIMIT 1`)
            .get(req.params.id) as Record<string, any> | undefined;
          if (!existing) throw new AppError(404, 'Invoice not found.', 'NOT_FOUND');
          if (existing.status !== 'DRAFT') {
            throw new AppError(
              400,
              'Finalized invoices are immutable and cannot be edited directly.',
              'INVOICE_IMMUTABLE'
            );
          }

          const settingsRow = sqlite.prepare(`SELECT * FROM company_settings LIMIT 1`).get() as
            | Record<string, any>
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
            data.placeOfSupplyStateCode
          );

          const isFinalizing = data.status === 'FINALIZED';
          const finalInvoiceNumber = isFinalizing
            ? reserveNextOfflineInvoiceNumber(sqlite, data.invoiceDate)
            : existing.invoice_number;

          sqlite
            .prepare(
              `UPDATE invoices SET
                 invoice_number = ?, status = ?, invoice_date = ?, due_date = ?,
                 delivery_note_number = ?, reference_number = ?, reference_date = ?,
                 buyers_order_number = ?, buyers_order_date = ?, dispatch_doc_number = ?,
                 dispatch_through = ?, destination = ?, terms_of_delivery = ?, payment_terms = ?,
                 customer_id = ?, buyer_name = ?, hospital_name = ?, doctor_name = ?,
                 buyer_phone = ?, buyer_email = ?, buyer_gstin = ?, billing_address = ?,
                 shipping_address = ?, place_of_supply_state = ?, place_of_supply_state_code = ?,
                 tax_type = ?, subtotal = ?, total_discount = ?, taxable_amount = ?,
                 cgst_amount = ?, sgst_amount = ?, igst_amount = ?, total_tax = ?,
                 round_off = ?, grand_total = ?, balance_due = ?, amount_in_words = ?,
                 notes = ?, finalized_at = ?, updated_at = ?
               WHERE id = ?`
            )
            .run(
              finalInvoiceNumber,
              isFinalizing ? 'FINALIZED' : 'DRAFT',
              data.invoiceDate,
              data.dueDate || null,
              data.deliveryNoteNumber || null,
              data.referenceNumber || null,
              data.referenceDate || null,
              data.buyersOrderNumber || null,
              data.buyersOrderDate || null,
              data.dispatchDocNumber || null,
              data.dispatchThrough || null,
              data.destination || null,
              data.termsOfDelivery || null,
              data.paymentTerms || null,
              data.customerId || null,
              data.buyerName,
              data.hospitalName || null,
              data.doctorName || null,
              data.buyerPhone || null,
              data.buyerEmail || null,
              data.buyerGstin || null,
              data.billingAddress || null,
              data.shippingAddress || data.billingAddress || null,
              data.placeOfSupplyState,
              data.placeOfSupplyStateCode,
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
              totals.grandTotal.toFixed(2),
              totals.amountInWords,
              data.notes || null,
              isFinalizing ? nowIso : null,
              nowIso,
              existing.id
            );

          sqlite.prepare(`DELETE FROM invoice_items WHERE invoice_id = ?`).run(existing.id);

          const insertItem = sqlite.prepare(
            `INSERT INTO invoice_items (
               id, invoice_id, serial_number, product_id, batch_id, product_name, description,
               hsn_sac_code, part_number, product_size, batch_number, unit, quantity, rate,
               purchase_cost_snapshot, discount_percent, discount_amount, taxable_amount,
               gst_rate, cgst_rate, cgst_amount, sgst_rate, sgst_amount, igst_rate, igst_amount,
               total_amount, created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          );
          data.items.forEach((it, idx) => {
            const calc = totals.lines[idx];
            insertItem.run(
              crypto.randomUUID(),
              existing.id,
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
              calc.quantity,
              calc.rate.toFixed(2),
              '0.00',
              calc.discountPercent.toFixed(2),
              calc.discountAmount.toFixed(2),
              calc.taxableAmount.toFixed(2),
              calc.gstRate.toFixed(2),
              calc.cgstRate.toFixed(2),
              calc.cgstAmount.toFixed(2),
              calc.sgstRate.toFixed(2),
              calc.sgstAmount.toFixed(2),
              calc.igstRate.toFixed(2),
              calc.igstAmount.toFixed(2),
              calc.totalAmount.toFixed(2),
              nowIso
            );
          });

          if (isFinalizing) {
            deductLocalStockForInvoice(
              sqlite,
              existing.id,
              finalInvoiceNumber,
              data.items,
              data.allowNegativeStockOverride,
              req.owner!.id,
              nowIso
            );

            if (data.customerId) {
              const cRow = sqlite
                .prepare(`SELECT outstanding_balance FROM customers WHERE id = ?`)
                .get(data.customerId) as { outstanding_balance: string } | undefined;
              if (cRow) {
                const nextBal = round2(Number(cRow.outstanding_balance) + totals.grandTotal);
                sqlite
                  .prepare(`UPDATE customers SET outstanding_balance = ?, updated_at = ? WHERE id = ?`)
                  .run(nextBal.toFixed(2), nowIso, data.customerId);
              }
            }

            const qTxId = existing.client_tx_id || crypto.randomUUID();
            sqlite
              .prepare(
                `INSERT OR IGNORE INTO sync_queue (
                   id, client_tx_id, entity_type, entity_id, operation, payload_json,
                   status, attempts, created_at, updated_at
                 ) VALUES (?, ?, 'INVOICE_FINALIZE', ?, 'FINALIZE', ?, 'PENDING', 0, ?, ?)`
              )
              .run(
                crypto.randomUUID(),
                qTxId,
                existing.id,
                JSON.stringify({
                  invoiceId: existing.id,
                  invoiceNumber: finalInvoiceNumber,
                  grandTotal: totals.grandTotal.toFixed(2),
                  stockDeductedLocally: true,
                }),
                nowIso,
                nowIso
              );
          }

          return sqlite.prepare(`SELECT * FROM invoices WHERE id = ?`).get(existing.id) as Record<
            string,
            any
          >;
        })
        .immediate();

      res.json({
        message: 'Offline invoice updated successfully.',
        invoice: mapInvoiceRow(updated),
        offlineMode: true,
      });
    })
  );

  // Finalize an existing offline DRAFT invoice -> assigns SE-OFF/{FY}/0001 & deducts stock
  router.post(
    '/invoices/:id/finalize',
    requireOfflineOwner,
    asyncHandler(async (req, res) => {
      const allowNegative = Boolean(req.body?.allowNegativeStockOverride);
      const sqlite = getSqlite();
      const nowIso = new Date().toISOString();

      const finalized = sqlite
        .transaction(() => {
          const existing = sqlite
            .prepare(`SELECT * FROM invoices WHERE id = ? LIMIT 1`)
            .get(req.params.id) as Record<string, any> | undefined;
          if (!existing) throw new AppError(404, 'Invoice not found.', 'NOT_FOUND');
          if (existing.status !== 'DRAFT') {
            throw new AppError(400, 'Only DRAFT invoices can be finalized.', 'INVALID_STATUS');
          }

          const items = sqlite
            .prepare(`SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY serial_number ASC`)
            .all(existing.id) as Array<Record<string, any>>;

          const finalInvoiceNumber = reserveNextOfflineInvoiceNumber(sqlite, existing.invoice_date);

          deductLocalStockForInvoice(
            sqlite,
            existing.id,
            finalInvoiceNumber,
            items.map((it) => ({
              productId: it.product_id,
              batchId: it.batch_id,
              productName: it.product_name,
              quantity: Number(it.quantity),
            })),
            allowNegative,
            req.owner!.id,
            nowIso
          );

          sqlite
            .prepare(
              `UPDATE invoices SET
                 invoice_number = ?, status = 'FINALIZED', finalized_at = ?,
                 sync_status = 'PENDING', updated_at = ?
               WHERE id = ?`
            )
            .run(finalInvoiceNumber, nowIso, nowIso, existing.id);

          if (existing.customer_id) {
            const cRow = sqlite
              .prepare(`SELECT outstanding_balance FROM customers WHERE id = ?`)
              .get(existing.customer_id) as { outstanding_balance: string } | undefined;
            if (cRow) {
              const nextBal = round2(
                Number(cRow.outstanding_balance) + Number(existing.grand_total)
              );
              sqlite
                .prepare(`UPDATE customers SET outstanding_balance = ?, updated_at = ? WHERE id = ?`)
                .run(nextBal.toFixed(2), nowIso, existing.customer_id);
            }
          }

          const txId = existing.client_tx_id || crypto.randomUUID();
          sqlite
            .prepare(
              `INSERT OR IGNORE INTO sync_queue (
                 id, client_tx_id, entity_type, entity_id, operation, payload_json,
                 status, attempts, created_at, updated_at
               ) VALUES (?, ?, 'INVOICE_FINALIZE', ?, 'FINALIZE', ?, 'PENDING', 0, ?, ?)`
            )
            .run(
              crypto.randomUUID(),
              txId,
              existing.id,
              JSON.stringify({
                invoiceId: existing.id,
                invoiceNumber: finalInvoiceNumber,
                grandTotal: existing.grand_total,
                stockDeductedLocally: true,
              }),
              nowIso,
              nowIso
            );

          return sqlite.prepare(`SELECT * FROM invoices WHERE id = ?`).get(existing.id) as Record<
            string,
            any
          >;
        })
        .immediate();

      recordLocalAudit(req.owner!.id, 'OFFLINE_INVOICE_FINALIZED', 'INVOICE', finalized.id, {
        invoiceNumber: finalized.invoice_number,
      });

      res.json({
        message: `Offline GST invoice ${finalized.invoice_number} finalized.`,
        invoice: mapInvoiceRow(finalized),
        offlineMode: true,
      });
    })
  );

  // ==========================================================================
  // 6. OFFLINE PAYMENTS & MULTI-INVOICE ALLOCATIONS (OFF-RCPT/{FY}/0001)
  // ==========================================================================
  router.get('/payments', requireOfflineOwner, (req, res) => {
    const sqlite = getSqlite();
    const customerId = String(req.query.customerId ?? '').trim();
    const method = String(req.query.method ?? '').trim().toUpperCase();
    const search = String(req.query.search ?? '').trim().toLowerCase();

    const whereParts: string[] = [];
    const params: unknown[] = [];
    if (customerId) {
      whereParts.push('p.customer_id = ?');
      params.push(customerId);
    }
    if (method) {
      whereParts.push('p.payment_method = ?');
      params.push(method);
    }
    const whereSql = whereParts.length > 0 ? `WHERE ${whereParts.join(' AND ')}` : '';

    const rows = sqlite
      .prepare(
        `SELECT p.id, p.receipt_number AS receiptNumber, p.customer_id AS customerId,
                c.customer_name AS customerName, c.hospital_name AS hospitalName,
                p.payment_date AS paymentDate, p.amount, p.unallocated_amount AS unallocatedAmount,
                p.payment_method AS paymentMethod, p.reference_number AS referenceNumber,
                p.remarks, p.status, p.sync_status AS syncStatus, p.created_at AS createdAt
         FROM payments p
         INNER JOIN customers c ON p.customer_id = c.id
         ${whereSql}
         ORDER BY p.payment_date DESC, p.created_at DESC`
      )
      .all(...params) as Array<Record<string, any>>;

    const filtered = search
      ? rows.filter(
          (r) =>
            String(r.receiptNumber).toLowerCase().includes(search) ||
            String(r.customerName).toLowerCase().includes(search) ||
            String(r.hospitalName ?? '').toLowerCase().includes(search) ||
            String(r.referenceNumber ?? '').toLowerCase().includes(search)
        )
      : rows;

    const items: Array<Record<string, any>> = filtered.map((r) => {
      const allocations = sqlite
        .prepare(
          `SELECT pa.invoice_id AS invoiceId, i.invoice_number AS invoiceNumber,
                  pa.allocated_amount AS allocatedAmount
           FROM payment_allocations pa
           INNER JOIN invoices i ON pa.invoice_id = i.id
           WHERE pa.payment_id = ?`
        )
        .all(r.id);
      return { ...r, allocations };
    });

    const completed = items.filter((p) => p.status === 'COMPLETED');
    const totalCollected = round2(completed.reduce((s, p) => s + Number(p.amount), 0));
    const totalUnallocated = round2(completed.reduce((s, p) => s + Number(p.unallocatedAmount), 0));

    res.json({
      payments: items,
      summary: { count: completed.length, totalCollected, totalUnallocated },
      pagination: { page: 1, limit: 100, total: items.length, totalPages: 1 },
      offlineMode: true,
    });
  });

  router.get('/payments/outstanding', requireOfflineOwner, (req, res) => {
    const sqlite = getSqlite();
    const customerId = String(req.query.customerId ?? '').trim();
    const todayStr = new Date().toISOString().slice(0, 10);

    const params: unknown[] = [];
    const custFilter = customerId ? 'AND customer_id = ?' : '';
    if (customerId) params.push(customerId);

    const openInvoices = sqlite
      .prepare(
        `SELECT id, invoice_number AS invoiceNumber, invoice_date AS invoiceDate, due_date AS dueDate,
                customer_id AS customerId, buyer_name AS buyerName, hospital_name AS hospitalName,
                buyer_phone AS buyerPhone, grand_total AS grandTotal, paid_amount AS paidAmount,
                balance_due AS balanceDue, payment_status AS paymentStatus, status
         FROM invoices
         WHERE status = 'FINALIZED' AND invoice_type = 'TAX_INVOICE' AND CAST(balance_due AS REAL) > 0.009
         ${custFilter}
         ORDER BY due_date ASC, invoice_date DESC`
      )
      .all(...params) as Array<Record<string, any>>;

    const enriched: Array<Record<string, any>> = openInvoices.map((inv) => {
      let daysOverdue = 0;
      let effectivePaymentStatus = Number(inv.paidAmount) > 0.009 ? 'PARTIALLY_PAID' : 'UNPAID';
      if (inv.dueDate && inv.dueDate < todayStr) {
        daysOverdue = Math.max(
          0,
          Math.floor((new Date(todayStr).getTime() - new Date(inv.dueDate).getTime()) / 86_400_000)
        );
        effectivePaymentStatus = 'OVERDUE';
      }
      return { ...inv, effectivePaymentStatus, daysOverdue };
    });

    const customerBalances = sqlite
      .prepare(
        `SELECT id, customer_name AS customerName, hospital_name AS hospitalName,
                mobile_number AS mobileNumber, opening_balance AS openingBalance,
                outstanding_balance AS outstandingBalance
         FROM customers
         WHERE is_active = 1 AND CAST(outstanding_balance AS REAL) > 0.009
         ORDER BY CAST(outstanding_balance AS REAL) DESC`
      )
      .all() as Array<Record<string, any>>;

    const totalInvoiceDue = round2(enriched.reduce((s, i) => s + Number(i.balanceDue), 0));
    const overdue = enriched.filter((i) => i.effectivePaymentStatus === 'OVERDUE');
    const totalOverdueAmount = round2(overdue.reduce((s, i) => s + Number(i.balanceDue), 0));
    const totalCustomerOutstanding = round2(
      customerBalances.reduce((s, c) => s + Number(c.outstandingBalance), 0)
    );

    res.json({
      invoices: enriched,
      customerBalances,
      summary: {
        openInvoiceCount: enriched.length,
        overdueCount: overdue.length,
        totalInvoiceDue,
        totalOverdueAmount,
        totalCustomerOutstanding,
      },
      offlineMode: true,
    });
  });

  router.get('/payments/:id', requireOfflineOwner, (req, res) => {
    const sqlite = getSqlite();
    const payment = sqlite
      .prepare(
        `SELECT p.id, p.receipt_number AS receiptNumber, p.customer_id AS customerId,
                p.payment_date AS paymentDate, p.amount, p.unallocated_amount AS unallocatedAmount,
                p.payment_method AS paymentMethod, p.reference_number AS referenceNumber,
                p.remarks, p.status, p.created_at AS createdAt,
                c.customer_name AS customerName, c.hospital_name AS hospitalName,
                c.doctor_name AS doctorName, c.mobile_number AS mobileNumber, c.email,
                c.billing_address AS billingAddress, c.gstin, c.outstanding_balance AS outstandingBalance
         FROM payments p
         INNER JOIN customers c ON p.customer_id = c.id
         WHERE p.id = ? LIMIT 1`
      )
      .get(req.params.id) as Record<string, any> | undefined;

    if (!payment) throw new AppError(404, 'Payment receipt not found.', 'PAYMENT_NOT_FOUND');

    const allocations = sqlite
      .prepare(
        `SELECT pa.id, pa.invoice_id AS invoiceId, i.invoice_number AS invoiceNumber,
                i.invoice_date AS invoiceDate, i.grand_total AS invoiceGrandTotal,
                i.balance_due AS invoiceBalanceDue, pa.allocated_amount AS allocatedAmount
         FROM payment_allocations pa
         INNER JOIN invoices i ON pa.invoice_id = i.id
         WHERE pa.payment_id = ?`
      )
      .all(payment.id);

    const settingsRow = sqlite.prepare(`SELECT * FROM company_settings LIMIT 1`).get() as
      | Record<string, any>
      | undefined;

    res.json({
      payment: { ...payment, amountInWords: amountToIndianWords(Number(payment.amount)) },
      allocations,
      company: mapCompanySettings(settingsRow),
      offlineMode: true,
    });
  });

  router.post(
    '/payments',
    requireOfflineOwner,
    asyncHandler(async (req, res) => {
      const data = paymentSchema.parse(req.body);
      const sqlite = getSqlite();
      const nowIso = new Date().toISOString();
      const totalAmount = round2(data.amount);

      const allocSum = round2(data.allocations.reduce((s, a) => s + round2(a.amount), 0));
      if (allocSum > totalAmount + 0.01) {
        throw new AppError(
          400,
          'Total allocated amount cannot exceed the payment amount.',
          'ALLOCATION_EXCEEDS_PAYMENT'
        );
      }

      const result = sqlite
        .transaction(() => {
          if (data.idempotencyKey) {
            const dup = sqlite
              .prepare(`SELECT id, receipt_number FROM payments WHERE idempotency_key = ? LIMIT 1`)
              .get(data.idempotencyKey) as { id: string; receipt_number: string } | undefined;
            if (dup) {
              throw new AppError(
                409,
                `Duplicate payment prevented (Receipt ${dup.receipt_number}).`,
                'DUPLICATE_PAYMENT'
              );
            }
          }

          const cust = sqlite
            .prepare(`SELECT id, outstanding_balance FROM customers WHERE id = ? LIMIT 1`)
            .get(data.customerId) as { id: string; outstanding_balance: string } | undefined;
          if (!cust) throw new AppError(404, 'Customer not found.', 'CUSTOMER_NOT_FOUND');

          const paymentId = crypto.randomUUID();
          const clientTxId = crypto.randomUUID();
          const receiptNumber = reserveNextOfflineReceiptNumber(sqlite, data.paymentDate);
          const unallocated = round2(Math.max(0, totalAmount - allocSum));

          sqlite
            .prepare(
              `INSERT INTO payments (
                 id, receipt_number, customer_id, payment_date, amount, unallocated_amount,
                 payment_method, reference_number, remarks, status, idempotency_key,
                 client_tx_id, sync_status, created_by, created_at, updated_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'COMPLETED', ?, ?, 'PENDING', ?, ?, ?)`
            )
            .run(
              paymentId,
              receiptNumber,
              data.customerId,
              data.paymentDate,
              totalAmount.toFixed(2),
              unallocated.toFixed(2),
              data.paymentMethod,
              data.referenceNumber || null,
              data.remarks || null,
              data.idempotencyKey || clientTxId,
              clientTxId,
              req.owner!.id,
              nowIso,
              nowIso
            );

          for (const al of data.allocations) {
            const inv = sqlite
              .prepare(`SELECT id, grand_total, paid_amount, balance_due, status FROM invoices WHERE id = ? LIMIT 1`)
              .get(al.invoiceId) as Record<string, any> | undefined;
            if (!inv) throw new AppError(404, `Invoice ${al.invoiceId} not found.`, 'INVOICE_NOT_FOUND');
            if (inv.status !== 'FINALIZED') {
              throw new AppError(400, 'Payments can only be allocated to finalized invoices.', 'INVALID_STATUS');
            }
            const allocAmt = round2(al.amount);
            if (allocAmt > Number(inv.balance_due) + 0.01) {
              throw new AppError(
                400,
                `Allocation ₹${allocAmt.toFixed(2)} exceeds balance due ₹${Number(inv.balance_due).toFixed(2)}.`,
                'EXCEEDS_BALANCE_DUE'
              );
            }

            sqlite
              .prepare(
                `INSERT INTO payment_allocations (id, payment_id, invoice_id, allocated_amount, created_at)
                 VALUES (?, ?, ?, ?, ?)`
              )
              .run(crypto.randomUUID(), paymentId, inv.id, allocAmt.toFixed(2), nowIso);

            const newPaid = round2(Number(inv.paid_amount) + allocAmt);
            const newBalance = round2(Math.max(0, Number(inv.grand_total) - newPaid));
            const newPayStatus =
              newBalance <= 0.009 ? 'PAID' : newPaid > 0.009 ? 'PARTIALLY_PAID' : 'UNPAID';

            sqlite
              .prepare(
                `UPDATE invoices SET paid_amount = ?, balance_due = ?, payment_status = ?, updated_at = ?
                 WHERE id = ?`
              )
              .run(newPaid.toFixed(2), newBalance.toFixed(2), newPayStatus, nowIso, inv.id);
          }

          const newCustOutstanding = round2(Math.max(0, Number(cust.outstanding_balance) - totalAmount));
          sqlite
            .prepare(`UPDATE customers SET outstanding_balance = ?, updated_at = ? WHERE id = ?`)
            .run(newCustOutstanding.toFixed(2), nowIso, cust.id);

          sqlite
            .prepare(
              `INSERT INTO sync_queue (
                 id, client_tx_id, entity_type, entity_id, operation, payload_json,
                 status, attempts, created_at, updated_at
               ) VALUES (?, ?, 'PAYMENT', ?, 'CREATE', ?, 'PENDING', 0, ?, ?)`
            )
            .run(
              crypto.randomUUID(),
              clientTxId,
              paymentId,
              JSON.stringify({ paymentId, receiptNumber, amount: totalAmount.toFixed(2) }),
              nowIso,
              nowIso
            );

          return { paymentId, receiptNumber, amount: totalAmount.toFixed(2), unallocated: unallocated.toFixed(2) };
        })
        .immediate();

      recordLocalAudit(req.owner!.id, 'OFFLINE_PAYMENT_RECORDED', 'PAYMENT', result.paymentId, {
        receiptNumber: result.receiptNumber,
        amount: result.amount,
      });

      res.status(201).json({
        message: `Offline payment receipt ${result.receiptNumber} recorded and queued for sync.`,
        payment: {
          id: result.paymentId,
          receiptNumber: result.receiptNumber,
          amount: result.amount,
          unallocatedAmount: result.unallocated,
        },
        offlineMode: true,
      });
    })
  );

  // ==========================================================================
  // 7. OFFLINE INVENTORY & STOCK MOVEMENTS
  // ==========================================================================
  router.get('/inventory/overview', requireOfflineOwner, (_req, res) => {
    const sqlite = getSqlite();
    const metrics = sqlite
      .prepare(
        `SELECT count(*) AS totalProducts,
                COALESCE(SUM(current_stock), 0) AS totalStockUnits,
                SUM(CASE WHEN current_stock > 0 AND current_stock <= minimum_stock_level THEN 1 ELSE 0 END) AS lowStockCount,
                SUM(CASE WHEN current_stock <= 0 THEN 1 ELSE 0 END) AS outOfStockCount,
                printf('%.2f', COALESCE(SUM(current_stock * CAST(purchase_price AS REAL)), 0)) AS purchaseValuation,
                printf('%.2f', COALESCE(SUM(current_stock * CAST(selling_price AS REAL)), 0)) AS sellingValuation
         FROM products WHERE is_active = 1`
      )
      .get() as Record<string, any>;

    const lowStockProducts = sqlite
      .prepare(
        `SELECT p.id, p.name, p.part_number AS partNumber, p.product_size AS productSize,
                p.material, p.current_stock AS currentStock, p.minimum_stock_level AS minimumStockLevel,
                p.unit, p.purchase_price AS purchasePrice, p.selling_price AS sellingPrice,
                c.name AS categoryName
         FROM products p
         LEFT JOIN product_categories c ON p.category_id = c.id
         WHERE p.is_active = 1 AND p.current_stock > 0 AND p.current_stock <= p.minimum_stock_level
         ORDER BY p.current_stock ASC, p.name ASC LIMIT 100`
      )
      .all();

    const outOfStockProducts = sqlite
      .prepare(
        `SELECT p.id, p.name, p.part_number AS partNumber, p.product_size AS productSize,
                p.material, p.current_stock AS currentStock, p.minimum_stock_level AS minimumStockLevel,
                p.unit, c.name AS categoryName
         FROM products p
         LEFT JOIN product_categories c ON p.category_id = c.id
         WHERE p.is_active = 1 AND p.current_stock <= 0
         ORDER BY p.name ASC LIMIT 100`
      )
      .all();

    res.json({
      metrics: {
        totalProducts: Number(metrics?.totalProducts ?? 0),
        totalStockUnits: Number(metrics?.totalStockUnits ?? 0),
        lowStockCount: Number(metrics?.lowStockCount ?? 0),
        outOfStockCount: Number(metrics?.outOfStockCount ?? 0),
        purchaseValuation: metrics?.purchaseValuation ?? '0.00',
        sellingValuation: metrics?.sellingValuation ?? '0.00',
      },
      lowStockProducts,
      outOfStockProducts,
      offlineMode: true,
    });
  });

  router.get('/inventory/batches', requireOfflineOwner, (req, res) => {
    const sqlite = getSqlite();
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const onlyInStock = req.query.onlyInStock === 'true';

    const whereParts = ['p.is_active = 1'];
    const params: unknown[] = [];
    if (onlyInStock) whereParts.push('pb.current_quantity > 0');
    if (search) {
      const p = `%${search}%`;
      whereParts.push(
        '(pb.batch_number LIKE ? COLLATE NOCASE OR p.name LIKE ? COLLATE NOCASE OR p.part_number LIKE ? COLLATE NOCASE)'
      );
      params.push(p, p, p);
    }

    const batches = sqlite
      .prepare(
        `SELECT pb.id, pb.product_id AS productId, p.name AS productName, p.part_number AS partNumber,
                p.material, p.product_size AS productSize, p.unit, pb.batch_number AS batchNumber,
                s.name AS supplierName, pb.purchase_price AS purchasePrice, pb.selling_price AS sellingPrice,
                pb.opening_quantity AS openingQuantity, pb.current_quantity AS currentQuantity,
                pb.expiry_date AS expiryDate, pb.created_at AS createdAt
         FROM product_batches pb
         INNER JOIN products p ON pb.product_id = p.id
         LEFT JOIN suppliers s ON pb.supplier_id = s.id
         WHERE ${whereParts.join(' AND ')}
         ORDER BY p.name ASC, pb.created_at DESC
         LIMIT 300`
      )
      .all(...params);

    res.json({ batches, offlineMode: true });
  });

  router.get('/inventory/movements', requireOfflineOwner, (req, res) => {
    const sqlite = getSqlite();
    const productId = typeof req.query.productId === 'string' ? req.query.productId.trim() : '';
    const movementType = typeof req.query.movementType === 'string' ? req.query.movementType.trim() : '';

    const whereParts: string[] = [];
    const params: unknown[] = [];
    if (productId) {
      whereParts.push('sm.product_id = ?');
      params.push(productId);
    }
    if (movementType) {
      whereParts.push('sm.movement_type = ?');
      params.push(movementType);
    }
    const whereSql = whereParts.length > 0 ? `WHERE ${whereParts.join(' AND ')}` : '';

    const movements = sqlite
      .prepare(
        `SELECT sm.id, sm.product_id AS productId, p.name AS productName, p.part_number AS partNumber,
                pb.batch_number AS batchNumber, sm.movement_type AS movementType,
                sm.quantity_change AS quantityChange, sm.previous_stock AS previousStock,
                sm.new_stock AS newStock, sm.reference_type AS referenceType, sm.reason,
                sm.allow_negative_override AS allowNegativeOverride, sm.sync_status AS syncStatus,
                u.full_name AS performedBy, sm.created_at AS createdAt
         FROM stock_movements sm
         INNER JOIN products p ON sm.product_id = p.id
         LEFT JOIN product_batches pb ON sm.batch_id = pb.id
         LEFT JOIN users u ON sm.created_by = u.id
         ${whereSql}
         ORDER BY sm.created_at DESC
         LIMIT 200`
      )
      .all(...params) as Array<Record<string, any>>;

    res.json({
      movements: movements.map((m) => ({
        ...m,
        allowNegativeOverride: Boolean(m.allowNegativeOverride),
      })),
      offlineMode: true,
    });
  });

  router.post(
    '/inventory/adjust',
    requireOfflineOwner,
    asyncHandler(async (req, res) => {
      const data = adjustmentSchema.parse(req.body);
      const sqlite = getSqlite();
      const nowIso = new Date().toISOString();
      const delta = data.adjustmentType === 'ADJUSTMENT_IN' ? data.quantity : -data.quantity;

      const result = sqlite
        .transaction(() => {
          const prod = sqlite
            .prepare(`SELECT id, name, current_stock FROM products WHERE id = ? LIMIT 1`)
            .get(data.productId) as { id: string; name: string; current_stock: number } | undefined;
          if (!prod) throw new AppError(404, 'Product not found.', 'NOT_FOUND');

          const prevStock = prod.current_stock;
          const newStock = prevStock + delta;
          if (newStock < 0 && !data.allowNegativeOverride) {
            throw new AppError(
              400,
              `Negative stock is blocked. Current stock is ${prevStock}.`,
              'NEGATIVE_STOCK_BLOCKED'
            );
          }

          if (data.batchId) {
            const batch = sqlite
              .prepare(
                `SELECT id, batch_number, current_quantity FROM product_batches WHERE id = ? AND product_id = ? LIMIT 1`
              )
              .get(data.batchId, prod.id) as
              | { id: string; batch_number: string; current_quantity: number }
              | undefined;
            if (!batch) throw new AppError(404, 'Selected batch not found.', 'NOT_FOUND');
            const nextBatchQty = batch.current_quantity + delta;
            if (nextBatchQty < 0 && !data.allowNegativeOverride) {
              throw new AppError(
                400,
                `Batch "${batch.batch_number}" only has ${batch.current_quantity} units available.`,
                'NEGATIVE_BATCH_STOCK_BLOCKED'
              );
            }
            sqlite
              .prepare(`UPDATE product_batches SET current_quantity = ?, updated_at = ? WHERE id = ?`)
              .run(nextBatchQty, nowIso, batch.id);
          }

          sqlite
            .prepare(`UPDATE products SET current_stock = ?, updated_at = ? WHERE id = ?`)
            .run(newStock, nowIso, prod.id);

          const movId = crypto.randomUUID();
          const clientTxId = crypto.randomUUID();
          sqlite
            .prepare(
              `INSERT INTO stock_movements (
                 id, product_id, batch_id, movement_type, quantity_change, previous_stock, new_stock,
                 reference_type, reason, allow_negative_override, client_tx_id, sync_status,
                 created_by, created_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, 'MANUAL', ?, ?, ?, 'PENDING', ?, ?)`
            )
            .run(
              movId,
              prod.id,
              data.batchId || null,
              data.adjustmentType,
              delta,
              prevStock,
              newStock,
              data.reason,
              newStock < 0 && data.allowNegativeOverride ? 1 : 0,
              clientTxId,
              req.owner!.id,
              nowIso
            );

          sqlite
            .prepare(
              `INSERT INTO sync_queue (
                 id, client_tx_id, entity_type, entity_id, operation, payload_json,
                 status, attempts, created_at, updated_at
               ) VALUES (?, ?, 'STOCK_ADJUSTMENT', ?, 'CREATE', ?, 'PENDING', 0, ?, ?)`
            )
            .run(
              crypto.randomUUID(),
              clientTxId,
              movId,
              JSON.stringify({ movementId: movId, productId: prod.id, delta, reason: data.reason }),
              nowIso,
              nowIso
            );

          return { movementId: movId, previousStock: prevStock, newStock };
        })
        .immediate();

      res.status(201).json({
        message: 'Offline stock adjustment recorded and queued for sync.',
        ...result,
        offlineMode: true,
      });
    })
  );

  // ==========================================================================
  // 8. OFFLINE DASHBOARD (Live SQLite metrics)
  // ==========================================================================
  router.get('/dashboard', requireOfflineOwner, (_req, res) => {
    const sqlite = getSqlite();
    const now = new Date();
    const todayStr = now.toISOString().slice(0, 10);
    const monthStartStr = `${todayStr.slice(0, 7)}-01`;

    const prodAgg = sqlite
      .prepare(
        `SELECT count(*) AS totalProducts,
                SUM(CASE WHEN current_stock > 0 AND current_stock <= minimum_stock_level THEN 1 ELSE 0 END) AS lowStockCount,
                SUM(CASE WHEN current_stock <= 0 THEN 1 ELSE 0 END) AS outOfStockCount,
                COALESCE(SUM(current_stock * CAST(purchase_price AS REAL)), 0) AS totalStockValueCost,
                COALESCE(SUM(current_stock * CAST(selling_price AS REAL)), 0) AS totalStockValueSelling
         FROM products WHERE is_active = 1`
      )
      .get() as Record<string, number>;

    const custAgg = sqlite
      .prepare(
        `SELECT count(*) AS totalCustomers,
                COALESCE(SUM(CASE WHEN CAST(outstanding_balance AS REAL) > 0 THEN CAST(outstanding_balance AS REAL) ELSE 0 END), 0) AS totalOutstanding
         FROM customers WHERE is_active = 1`
      )
      .get() as Record<string, number>;

    const payAgg = sqlite
      .prepare(
        `SELECT COALESCE(SUM(CAST(amount AS REAL)), 0) AS totalPaymentsReceived
         FROM payments WHERE status = 'COMPLETED'`
      )
      .get() as { totalPaymentsReceived: number };

    const finalized = sqlite
      .prepare(
        `SELECT invoice_type, invoice_date, due_date, customer_id, buyer_name, hospital_name,
                grand_total, balance_due
         FROM invoices WHERE status = 'FINALIZED'`
      )
      .all() as Array<Record<string, any>>;

    let salesToday = 0;
    let salesThisMonth = 0;
    let totalTaxInvoices = 0;
    let overdueInvoicesCount = 0;
    let overdueInvoicesAmount = 0;
    for (const inv of finalized) {
      const sign = inv.invoice_type === 'CREDIT_NOTE' ? -1 : 1;
      const amt = sign * Number(inv.grand_total);
      if (inv.invoice_type === 'TAX_INVOICE') {
        totalTaxInvoices += 1;
        const bal = Number(inv.balance_due);
        if (inv.due_date && inv.due_date < todayStr && bal > 0.009) {
          overdueInvoicesCount += 1;
          overdueInvoicesAmount = round2(overdueInvoicesAmount + bal);
        }
      }
      if (inv.invoice_date === todayStr) salesToday = round2(salesToday + amt);
      if (inv.invoice_date >= monthStartStr && inv.invoice_date <= todayStr) {
        salesThisMonth = round2(salesThisMonth + amt);
      }
    }

    const recentInvoices = sqlite
      .prepare(
        `SELECT id, invoice_number AS invoiceNumber, invoice_date AS invoiceDate,
                buyer_name AS buyerName, hospital_name AS hospitalName,
                grand_total AS grandTotal, balance_due AS balanceDue,
                status, payment_status AS paymentStatus, sync_status AS syncStatus
         FROM invoices ORDER BY created_at DESC LIMIT 8`
      )
      .all();

    const recentPayments = sqlite
      .prepare(
        `SELECT p.id, p.receipt_number AS receiptNumber, p.payment_date AS paymentDate,
                p.amount, p.payment_method AS paymentMethod, p.status,
                c.customer_name AS customerName, c.hospital_name AS hospitalName
         FROM payments p
         INNER JOIN customers c ON p.customer_id = c.id
         ORDER BY p.created_at DESC LIMIT 8`
      )
      .all();

    const lowStock = sqlite
      .prepare(
        `SELECT id, name, part_number AS partNumber, current_stock AS currentStock,
                minimum_stock_level AS minimumStockLevel, unit
         FROM products WHERE is_active = 1 AND current_stock > 0 AND current_stock <= minimum_stock_level
         ORDER BY current_stock ASC LIMIT 6`
      )
      .all();

    const outOfStock = sqlite
      .prepare(
        `SELECT id, name, part_number AS partNumber, current_stock AS currentStock,
                minimum_stock_level AS minimumStockLevel, unit
         FROM products WHERE is_active = 1 AND current_stock <= 0
         ORDER BY name ASC LIMIT 6`
      )
      .all();

    res.json({
      asOf: now.toISOString(),
      offlineMode: true,
      kpis: {
        salesToday,
        salesThisMonth,
        totalInvoices: totalTaxInvoices,
        totalCustomers: Number(custAgg?.totalCustomers ?? 0),
        totalProducts: Number(prodAgg?.totalProducts ?? 0),
        totalStockValueCost: round2(Number(prodAgg?.totalStockValueCost ?? 0)),
        totalStockValueSelling: round2(Number(prodAgg?.totalStockValueSelling ?? 0)),
        lowStockCount: Number(prodAgg?.lowStockCount ?? 0),
        outOfStockCount: Number(prodAgg?.outOfStockCount ?? 0),
        totalOutstandingPayments: round2(Number(custAgg?.totalOutstanding ?? 0)),
        totalPaymentsReceived: round2(Number(payAgg?.totalPaymentsReceived ?? 0)),
        overdueInvoicesCount,
        overdueInvoicesAmount,
      },
      alerts: { lowStock, outOfStock },
      recentInvoices,
      recentPayments,
      charts: computeOfflineDashboardCharts(sqlite),
    });
  });

  // Explicit friendly message for non-offline endpoints while offline
  router.use((_req, res) => {
    res.status(503).json({
      error:
        'This action requires an active internet connection to Neon Cloud. Core offline billing, products, customers, payments, and inventory remain fully available.',
      code: 'OFFLINE_ACTION_UNAVAILABLE',
    });
  });

  return router;
}

export { rebuildProductsFtsIndex, searchOfflineProductsFts };
