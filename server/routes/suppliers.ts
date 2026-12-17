import { Router } from 'express';
import { and, asc, desc, eq, ilike, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '../db/index.js';
import { purchases, suppliers } from '../db/schema.js';
import { requireOwner } from '../middleware/auth.js';
import { AppError, asyncHandler } from '../middleware/errorHandler.js';
import { recordAuditLog } from '../utils/audit.js';
import { toCsvString } from '../utils/csv.js';

export const suppliersRouter = Router();

suppliersRouter.use(requireOwner);

const gstinRegex = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

const supplierSchema = z.object({
  name: z.string().trim().min(2, 'Supplier name is required').max(200),
  contactPerson: z.string().trim().max(150).nullable().optional(),
  phone: z.string().trim().max(30).nullable().optional(),
  email: z.string().trim().email('Invalid email').max(255).or(z.literal('')).nullable().optional(),
  address: z.string().trim().max(1000).nullable().optional(),
  state: z.string().trim().min(2).max(100).default('Andhra Pradesh'),
  stateCode: z.string().trim().min(1).max(5).default('37'),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .refine((v) => v === '' || gstinRegex.test(v), 'Invalid 15-character GSTIN')
    .nullable()
    .optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
});

suppliersRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const db = getDb();
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const includeInactive = req.query.includeInactive === 'true';
    const sortBy = typeof req.query.sortBy === 'string' ? req.query.sortBy : 'name';
    const sortDir = req.query.sortDir === 'desc' ? 'desc' : 'asc';

    const conditions = [];
    if (!includeInactive) {
      conditions.push(eq(suppliers.isActive, true));
    }
    if (search) {
      const pattern = `%${search}%`;
      conditions.push(
        or(
          ilike(suppliers.name, pattern),
          ilike(suppliers.contactPerson, pattern),
          ilike(suppliers.phone, pattern),
          ilike(suppliers.gstin, pattern)
        )!
      );
    }

    const sortCol = sortBy === 'createdAt' ? suppliers.createdAt : suppliers.name;
    const orderClause = sortDir === 'desc' ? desc(sortCol) : asc(sortCol);

    const rows = await db
      .select({
        id: suppliers.id,
        name: suppliers.name,
        contactPerson: suppliers.contactPerson,
        phone: suppliers.phone,
        email: suppliers.email,
        address: suppliers.address,
        state: suppliers.state,
        stateCode: suppliers.stateCode,
        gstin: suppliers.gstin,
        notes: suppliers.notes,
        isActive: suppliers.isActive,
        createdAt: suppliers.createdAt,
        purchaseCount: sql<number>`coalesce((select count(*)::int from purchases p where p.supplier_id = ${suppliers.id} and p.status = 'CONFIRMED'), 0)`,
        totalPurchased: sql<string>`coalesce((select sum(p.grand_total) from purchases p where p.supplier_id = ${suppliers.id} and p.status = 'CONFIRMED'), 0)::text`,
      })
      .from(suppliers)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(orderClause);

    res.json({ suppliers: rows });
  })
);

suppliersRouter.get(
  '/export',
  asyncHandler(async (_req, res) => {
    const db = getDb();
    const rows = await db.select().from(suppliers).orderBy(asc(suppliers.name));
    const csv = toCsvString(
      ['Supplier Name', 'Contact Person', 'Phone', 'Email', 'GSTIN', 'State', 'State Code', 'Address', 'Status'],
      rows.map((s) => [
        s.name,
        s.contactPerson || '',
        s.phone || '',
        s.email || '',
        s.gstin || '',
        s.state || '',
        s.stateCode || '',
        s.address || '',
        s.isActive ? 'ACTIVE' : 'INACTIVE',
      ])
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="siri-suppliers.csv"');
    res.send(csv);
  })
);

suppliersRouter.patch(
  '/:id/status',
  asyncHandler(async (req, res) => {
    const isActive = Boolean(req.body?.isActive);
    const db = getDb();
    const [updated] = await db
      .update(suppliers)
      .set({ isActive, updatedAt: new Date() })
      .where(eq(suppliers.id, req.params.id))
      .returning();

    if (!updated) {
      throw new AppError(404, 'Supplier not found.', 'NOT_FOUND');
    }

    await recordAuditLog({
      userId: req.owner!.id,
      action: isActive ? 'SUPPLIER_ACTIVATED' : 'SUPPLIER_DEACTIVATED',
      entityType: 'SUPPLIER',
      entityId: updated.id,
      details: { name: updated.name, isActive },
      req,
    });

    res.json({
      message: isActive ? 'Supplier activated.' : 'Supplier deactivated.',
      supplier: updated,
    });
  })
);

suppliersRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const db = getDb();
    const [supplier] = await db
      .select()
      .from(suppliers)
      .where(eq(suppliers.id, req.params.id))
      .limit(1);

    if (!supplier) {
      throw new AppError(404, 'Supplier not found.', 'NOT_FOUND');
    }

    const supplierPurchases = await db
      .select()
      .from(purchases)
      .where(eq(purchases.supplierId, supplier.id))
      .orderBy(desc(purchases.purchaseDate));

    res.json({ supplier, purchases: supplierPurchases });
  })
);

suppliersRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const data = supplierSchema.parse(req.body);
    const db = getDb();

    const [created] = await db
      .insert(suppliers)
      .values({
        name: data.name,
        contactPerson: data.contactPerson || null,
        phone: data.phone || null,
        email: data.email || null,
        address: data.address || null,
        state: data.state,
        stateCode: data.stateCode,
        gstin: data.gstin || null,
        notes: data.notes || null,
      })
      .returning();

    await recordAuditLog({
      userId: req.owner!.id,
      action: 'SUPPLIER_CREATED',
      entityType: 'SUPPLIER',
      entityId: created.id,
      details: { name: created.name },
      req,
    });

    res.status(201).json({ supplier: created });
  })
);

suppliersRouter.put(
  '/:id',
  asyncHandler(async (req, res) => {
    const data = supplierSchema.parse(req.body);
    const db = getDb();

    const [updated] = await db
      .update(suppliers)
      .set({
        name: data.name,
        contactPerson: data.contactPerson || null,
        phone: data.phone || null,
        email: data.email || null,
        address: data.address || null,
        state: data.state,
        stateCode: data.stateCode,
        gstin: data.gstin || null,
        notes: data.notes || null,
        updatedAt: new Date(),
      })
      .where(eq(suppliers.id, req.params.id))
      .returning();

    if (!updated) {
      throw new AppError(404, 'Supplier not found.', 'NOT_FOUND');
    }

    await recordAuditLog({
      userId: req.owner!.id,
      action: 'SUPPLIER_UPDATED',
      entityType: 'SUPPLIER',
      entityId: updated.id,
      details: { name: updated.name },
      req,
    });

    res.json({ supplier: updated });
  })
);

suppliersRouter.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const db = getDb();
    const supplierId = req.params.id;

    const [existing] = await db
      .select()
      .from(suppliers)
      .where(eq(suppliers.id, supplierId))
      .limit(1);

    if (!existing) {
      throw new AppError(404, 'Supplier not found.', 'NOT_FOUND');
    }

    const linkedPurchases = await db
      .select({ id: purchases.id })
      .from(purchases)
      .where(eq(purchases.supplierId, supplierId))
      .limit(1);

    if (linkedPurchases.length > 0) {
      throw new AppError(
        409,
        'This supplier has purchase entries and cannot be deleted to preserve audit history.',
        'SUPPLIER_HAS_HISTORY'
      );
    }

    await db.delete(suppliers).where(eq(suppliers.id, supplierId));

    await recordAuditLog({
      userId: req.owner!.id,
      action: 'SUPPLIER_DELETED',
      entityType: 'SUPPLIER',
      entityId: supplierId,
      details: { name: existing.name },
      req,
    });

    res.json({ message: 'Supplier deleted permanently.' });
  })
);
