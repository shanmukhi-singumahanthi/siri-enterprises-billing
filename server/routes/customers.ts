import { Router } from 'express';
import { and, asc, desc, eq, ilike, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '../db/index.js';
import { customers, invoices, payments } from '../db/schema.js';
import { requireOwner } from '../middleware/auth.js';
import { AppError, asyncHandler } from '../middleware/errorHandler.js';
import { recordAuditLog } from '../utils/audit.js';
import { toCsvString } from '../utils/csv.js';

export const customersRouter = Router();

customersRouter.use(requireOwner);

const gstinRegex = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

const customerSchema = z.object({
  customerName: z.string().trim().min(2, 'Customer / Buyer name is required').max(200),
  hospitalName: z.string().trim().max(200).nullable().optional(),
  doctorName: z.string().trim().max(150).nullable().optional(),
  contactPerson: z.string().trim().max(150).nullable().optional(),
  mobileNumber: z.string().trim().max(30).nullable().optional(),
  email: z.string().trim().email('Invalid email').max(255).or(z.literal('')).nullable().optional(),
  billingAddress: z.string().trim().max(1000).nullable().optional(),
  shippingAddress: z.string().trim().max(1000).nullable().optional(),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .refine((v) => v === '' || gstinRegex.test(v), 'Invalid 15-character GSTIN')
    .nullable()
    .optional(),
  state: z.string().trim().min(2).max(100).default('Andhra Pradesh'),
  stateCode: z.string().trim().min(1).max(5).default('37'),
  openingBalance: z.coerce.number().min(0).default(0),
  notes: z.string().trim().max(1000).nullable().optional(),
});

customersRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const db = getDb();
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const onlyOutstanding = req.query.onlyOutstanding === 'true';
    const includeInactive = req.query.includeInactive === 'true';
    const sortBy = typeof req.query.sortBy === 'string' ? req.query.sortBy : 'customerName';
    const sortDir = req.query.sortDir === 'desc' ? 'desc' : 'asc';

    const conditions = [];
    if (!includeInactive) {
      conditions.push(eq(customers.isActive, true));
    }
    if (onlyOutstanding) {
      conditions.push(sql`${customers.outstandingBalance} > 0`);
    }
    if (search) {
      const pattern = `%${search}%`;
      conditions.push(
        or(
          ilike(customers.customerName, pattern),
          ilike(customers.hospitalName, pattern),
          ilike(customers.doctorName, pattern),
          ilike(customers.mobileNumber, pattern),
          ilike(customers.gstin, pattern)
        )!
      );
    }

    const sortCol =
      sortBy === 'outstandingBalance'
        ? customers.outstandingBalance
        : sortBy === 'createdAt'
          ? customers.createdAt
          : customers.customerName;
    const orderClause = sortDir === 'desc' ? desc(sortCol) : asc(sortCol);
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(500, Math.max(10, Number(req.query.limit) || 200));
    const offset = (page - 1) * limit;
    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    // Single grouped subqueries avoid N+1 correlated subquery scans on large customer lists
    const invoiceStats = db
      .select({
        customerId: invoices.customerId,
        invoiceCount: sql<number>`count(*)::int`.as('invoice_count'),
        totalPurchases: sql<string>`coalesce(sum(${invoices.grandTotal}), 0)::numeric(14,2)::text`.as(
          'total_purchases'
        ),
      })
      .from(invoices)
      .where(eq(invoices.status, 'FINALIZED'))
      .groupBy(invoices.customerId)
      .as('inv_stats');

    const paymentStats = db
      .select({
        customerId: payments.customerId,
        totalPaid: sql<string>`coalesce(sum(${payments.amount}), 0)::numeric(14,2)::text`.as(
          'total_paid'
        ),
      })
      .from(payments)
      .where(eq(payments.status, 'COMPLETED'))
      .groupBy(payments.customerId)
      .as('pay_stats');

    const [rows, summaryRows] = await Promise.all([
      db
        .select({
          id: customers.id,
          customerName: customers.customerName,
          hospitalName: customers.hospitalName,
          doctorName: customers.doctorName,
          contactPerson: customers.contactPerson,
          mobileNumber: customers.mobileNumber,
          email: customers.email,
          billingAddress: customers.billingAddress,
          shippingAddress: customers.shippingAddress,
          gstin: customers.gstin,
          state: customers.state,
          stateCode: customers.stateCode,
          openingBalance: customers.openingBalance,
          outstandingBalance: customers.outstandingBalance,
          notes: customers.notes,
          isActive: customers.isActive,
          createdAt: customers.createdAt,
          invoiceCount: sql<number>`coalesce(${invoiceStats.invoiceCount}, 0)::int`,
          totalPurchases: sql<string>`coalesce(${invoiceStats.totalPurchases}, '0.00')`,
          totalPaid: sql<string>`coalesce(${paymentStats.totalPaid}, '0.00')`,
        })
        .from(customers)
        .leftJoin(invoiceStats, eq(customers.id, invoiceStats.customerId))
        .leftJoin(paymentStats, eq(customers.id, paymentStats.customerId))
        .where(whereClause)
        .orderBy(orderClause)
        .limit(limit)
        .offset(offset),

      db
        .select({
          totalCustomers: sql<number>`count(*)::int`,
          customersWithDue: sql<number>`count(*) filter (where ${customers.outstandingBalance} > 0)::int`,
          totalOutstanding: sql<string>`coalesce(sum(${customers.outstandingBalance}), 0)::numeric(14,2)::text`,
        })
        .from(customers)
        .where(whereClause),
    ]);

    const agg = summaryRows[0];
    const total = agg?.totalCustomers ?? 0;

    res.json({
      customers: rows,
      summary: {
        totalCustomers: total,
        customersWithDue: agg?.customersWithDue ?? 0,
        totalOutstanding: agg?.totalOutstanding ?? '0.00',
      },
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    });
  })
);

customersRouter.get(
  '/export',
  asyncHandler(async (_req, res) => {
    const db = getDb();
    const rows = await db
      .select()
      .from(customers)
      .where(eq(customers.isActive, true))
      .orderBy(asc(customers.customerName));

    const headers = [
      'Customer Name',
      'Hospital / Clinic',
      'Doctor Name',
      'Contact Person',
      'Mobile',
      'Email',
      'GSTIN',
      'State',
      'State Code',
      'Billing Address',
      'Shipping Address',
      'Opening Balance',
      'Outstanding Balance',
    ];

    const csv = toCsvString(
      headers,
      rows.map((c) => [
        c.customerName,
        c.hospitalName || '',
        c.doctorName || '',
        c.contactPerson || '',
        c.mobileNumber || '',
        c.email || '',
        c.gstin || '',
        c.state,
        c.stateCode,
        c.billingAddress || '',
        c.shippingAddress || '',
        c.openingBalance,
        c.outstandingBalance,
      ])
    );

    const dateStamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="siri-enterprises-customers-${dateStamp}.csv"`
    );
    res.send(csv);
  })
);

customersRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const db = getDb();
    const [customer] = await db
      .select()
      .from(customers)
      .where(eq(customers.id, req.params.id))
      .limit(1);

    if (!customer) {
      throw new AppError(404, 'Customer not found.', 'NOT_FOUND');
    }

    const [customerInvoices, customerPayments] = await Promise.all([
      db
        .select()
        .from(invoices)
        .where(eq(invoices.customerId, customer.id))
        .orderBy(desc(invoices.invoiceDate), desc(invoices.createdAt)),
      db
        .select()
        .from(payments)
        .where(eq(payments.customerId, customer.id))
        .orderBy(desc(payments.paymentDate), desc(payments.createdAt)),
    ]);

    const finalizedInvoices = customerInvoices.filter((i) => i.status === 'FINALIZED');
    const totalBilled = finalizedInvoices.reduce((s, i) => s + Number(i.grandTotal), 0);
    const totalPaid = customerPayments
      .filter((p) => p.status === 'COMPLETED')
      .reduce((s, p) => s + Number(p.amount), 0);

    res.json({
      customer,
      invoices: customerInvoices,
      payments: customerPayments,
      stats: {
        invoiceCount: finalizedInvoices.length,
        totalBilled: totalBilled.toFixed(2),
        totalPaid: totalPaid.toFixed(2),
        outstandingBalance: customer.outstandingBalance,
      },
    });
  })
);

customersRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const data = customerSchema.parse(req.body);
    const db = getDb();

    const opening = data.openingBalance.toFixed(2);
    const [created] = await db
      .insert(customers)
      .values({
        customerName: data.customerName,
        hospitalName: data.hospitalName || null,
        doctorName: data.doctorName || null,
        contactPerson: data.contactPerson || null,
        mobileNumber: data.mobileNumber || null,
        email: data.email || null,
        billingAddress: data.billingAddress || null,
        shippingAddress: data.shippingAddress || data.billingAddress || null,
        gstin: data.gstin || null,
        state: data.state,
        stateCode: data.stateCode,
        openingBalance: opening,
        outstandingBalance: opening,
        notes: data.notes || null,
      })
      .returning();

    await recordAuditLog({
      userId: req.owner!.id,
      action: 'CUSTOMER_CREATED',
      entityType: 'CUSTOMER',
      entityId: created.id,
      details: { customerName: created.customerName, hospitalName: created.hospitalName },
      req,
    });

    res.status(201).json({ customer: created });
  })
);

customersRouter.patch(
  '/:id/status',
  asyncHandler(async (req, res) => {
    const isActive = Boolean(req.body?.isActive);
    const db = getDb();
    const [updated] = await db
      .update(customers)
      .set({ isActive, updatedAt: new Date() })
      .where(eq(customers.id, req.params.id))
      .returning();

    if (!updated) {
      throw new AppError(404, 'Customer not found.', 'NOT_FOUND');
    }

    await recordAuditLog({
      userId: req.owner!.id,
      action: isActive ? 'CUSTOMER_ACTIVATED' : 'CUSTOMER_DEACTIVATED',
      entityType: 'CUSTOMER',
      entityId: updated.id,
      details: { customerName: updated.customerName, isActive },
      req,
    });

    res.json({
      message: isActive ? 'Customer activated.' : 'Customer deactivated.',
      customer: updated,
    });
  })
);

customersRouter.put(
  '/:id',
  asyncHandler(async (req, res) => {
    const data = customerSchema.parse(req.body);
    const db = getDb();

    const [existing] = await db
      .select()
      .from(customers)
      .where(eq(customers.id, req.params.id))
      .limit(1);

    if (!existing) {
      throw new AppError(404, 'Customer not found.', 'NOT_FOUND');
    }

    // Adjust outstanding balance by any delta in opening balance cleanly
    const openingDelta = data.openingBalance - Number(existing.openingBalance);
    const newOutstanding = Math.max(0, Number(existing.outstandingBalance) + openingDelta);

    const [updated] = await db
      .update(customers)
      .set({
        customerName: data.customerName,
        hospitalName: data.hospitalName || null,
        doctorName: data.doctorName || null,
        contactPerson: data.contactPerson || null,
        mobileNumber: data.mobileNumber || null,
        email: data.email || null,
        billingAddress: data.billingAddress || null,
        shippingAddress: data.shippingAddress || null,
        gstin: data.gstin || null,
        state: data.state,
        stateCode: data.stateCode,
        openingBalance: data.openingBalance.toFixed(2),
        outstandingBalance: newOutstanding.toFixed(2),
        notes: data.notes || null,
        updatedAt: new Date(),
      })
      .where(eq(customers.id, req.params.id))
      .returning();

    await recordAuditLog({
      userId: req.owner!.id,
      action: 'CUSTOMER_UPDATED',
      entityType: 'CUSTOMER',
      entityId: updated.id,
      details: { customerName: updated.customerName },
      req,
    });

    res.json({ customer: updated });
  })
);

customersRouter.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const db = getDb();
    const customerId = req.params.id;

    const [existing] = await db
      .select()
      .from(customers)
      .where(eq(customers.id, customerId))
      .limit(1);

    if (!existing) {
      throw new AppError(404, 'Customer not found.', 'NOT_FOUND');
    }

    const [hasInvoices, hasPayments] = await Promise.all([
      db.select({ id: invoices.id }).from(invoices).where(eq(invoices.customerId, customerId)).limit(1),
      db.select({ id: payments.id }).from(payments).where(eq(payments.customerId, customerId)).limit(1),
    ]);

    if (hasInvoices.length > 0 || hasPayments.length > 0) {
      throw new AppError(
        409,
        'This customer has invoices or payment records and cannot be deleted to preserve financial history.',
        'CUSTOMER_HAS_HISTORY'
      );
    }

    await db.delete(customers).where(eq(customers.id, customerId));

    await recordAuditLog({
      userId: req.owner!.id,
      action: 'CUSTOMER_DELETED',
      entityType: 'CUSTOMER',
      entityId: customerId,
      details: { customerName: existing.customerName },
      req,
    });

    res.json({ message: 'Customer deleted permanently.' });
  })
);
