import { Router } from 'express';
import { z } from 'zod';
import { and, desc, eq, gt, inArray, lt, ne, sql } from 'drizzle-orm';
import { getDb } from '../db/index.js';
import {
  companySettings,
  customers,
  invoices,
  paymentAllocations,
  payments,
} from '../db/schema.js';
import { requireOwner } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { recordAuditLog } from '../utils/audit.js';
import { toCsvString } from '../utils/csv.js';
import { amountToIndianWords, getIndianFinancialYear, round2 } from '../utils/gst.js';

export const paymentsRouter = Router();
paymentsRouter.use(requireOwner);

const PAYMENT_METHODS = ['CASH', 'UPI', 'BANK_TRANSFER', 'CHEQUE', 'OTHER'] as const;

const recordPaymentSchema = z.object({
  customerId: z.string().uuid('Select a valid customer'),
  paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid payment date (YYYY-MM-DD)'),
  amount: z.coerce.number().positive('Payment amount must be greater than zero'),
  paymentMethod: z.enum(PAYMENT_METHODS),
  referenceNumber: z.string().trim().max(120).optional().or(z.literal('')),
  remarks: z.string().trim().max(1000).optional().or(z.literal('')),
  idempotencyKey: z.string().trim().max(100).optional().or(z.literal('')),
  allocations: z
    .array(
      z.object({
        invoiceId: z.string().uuid(),
        amount: z.coerce.number().positive(),
      })
    )
    .default([]),
});

function computeEffectivePaymentStatus(inv: {
  paymentStatus: string;
  balanceDue: string | number;
  paidAmount: string | number;
  dueDate: string | null;
  status: string;
}): 'PAID' | 'PARTIALLY_PAID' | 'UNPAID' | 'OVERDUE' {
  const balance = Number(inv.balanceDue ?? 0);
  const paid = Number(inv.paidAmount ?? 0);
  if (balance <= 0.009) return 'PAID';
  const todayStr = new Date().toISOString().slice(0, 10);
  if (inv.status === 'FINALIZED' && inv.dueDate && inv.dueDate < todayStr && balance > 0.009) {
    return 'OVERDUE';
  }
  return paid > 0.009 ? 'PARTIALLY_PAID' : 'UNPAID';
}

// ============================================================================
// GET /api/payments — Payment history with allocations & summary
// ============================================================================
paymentsRouter.get('/', async (req, res, next) => {
  try {
    const db = getDb();
    const customerId = String(req.query.customerId ?? '').trim();
    const method = String(req.query.method ?? '').trim().toUpperCase();
    const fromDate = String(req.query.fromDate ?? '').trim();
    const toDate = String(req.query.toDate ?? '').trim();
    const status = String(req.query.status ?? '').trim().toUpperCase();
    const search = String(req.query.search ?? '').trim().toLowerCase();

    const conditions = [];
    if (customerId) conditions.push(eq(payments.customerId, customerId));
    if (method && PAYMENT_METHODS.includes(method as (typeof PAYMENT_METHODS)[number])) {
      conditions.push(eq(payments.paymentMethod, method));
    }
    if (status && ['COMPLETED', 'REVERSED'].includes(status)) {
      conditions.push(eq(payments.status, status));
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(fromDate)) {
      conditions.push(sql`${payments.paymentDate} >= ${fromDate}`);
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(toDate)) {
      conditions.push(sql`${payments.paymentDate} <= ${toDate}`);
    }

    const rows = await db
      .select({
        id: payments.id,
        receiptNumber: payments.receiptNumber,
        customerId: payments.customerId,
        customerName: customers.customerName,
        hospitalName: customers.hospitalName,
        paymentDate: payments.paymentDate,
        amount: payments.amount,
        unallocatedAmount: payments.unallocatedAmount,
        paymentMethod: payments.paymentMethod,
        referenceNumber: payments.referenceNumber,
        remarks: payments.remarks,
        status: payments.status,
        createdAt: payments.createdAt,
      })
      .from(payments)
      .innerJoin(customers, eq(payments.customerId, customers.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(payments.paymentDate), desc(payments.createdAt));

    const filtered = search
      ? rows.filter(
          (r) =>
            r.receiptNumber.toLowerCase().includes(search) ||
            r.customerName.toLowerCase().includes(search) ||
            (r.hospitalName ?? '').toLowerCase().includes(search) ||
            (r.referenceNumber ?? '').toLowerCase().includes(search)
        )
      : rows;

    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(200, Math.max(10, Number(req.query.limit) || 100));
    const total = filtered.length;
    const pageSlice = filtered.slice((page - 1) * limit, page * limit);

    const paymentIds = pageSlice.map((r) => r.id);
    const allocMap = new Map<
      string,
      Array<{ invoiceId: string; invoiceNumber: string; allocatedAmount: string }>
    >();

    if (paymentIds.length > 0) {
      const allocRows = await db
        .select({
          paymentId: paymentAllocations.paymentId,
          invoiceId: paymentAllocations.invoiceId,
          invoiceNumber: invoices.invoiceNumber,
          allocatedAmount: paymentAllocations.allocatedAmount,
        })
        .from(paymentAllocations)
        .innerJoin(invoices, eq(paymentAllocations.invoiceId, invoices.id))
        .where(inArray(paymentAllocations.paymentId, paymentIds));

      for (const a of allocRows) {
        const list = allocMap.get(a.paymentId) ?? [];
        list.push({
          invoiceId: a.invoiceId,
          invoiceNumber: a.invoiceNumber,
          allocatedAmount: a.allocatedAmount,
        });
        allocMap.set(a.paymentId, list);
      }
    }

    const items = pageSlice.map((r) => ({
      ...r,
      allocations: allocMap.get(r.id) ?? [],
    }));

    const completed = filtered.filter((p) => p.status === 'COMPLETED');
    const totalCollected = round2(completed.reduce((sum, p) => sum + Number(p.amount), 0));
    const totalUnallocated = round2(
      completed.reduce((sum, p) => sum + Number(p.unallocatedAmount), 0)
    );

    res.json({
      payments: items,
      summary: {
        count: completed.length,
        totalCollected,
        totalUnallocated,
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

// ============================================================================
// GET /api/payments/export — CSV export of payment history
// ============================================================================
paymentsRouter.get('/export', async (_req, res, next) => {
  try {
    const db = getDb();
    const rows = await db
      .select({
        receiptNumber: payments.receiptNumber,
        paymentDate: payments.paymentDate,
        customerName: customers.customerName,
        hospitalName: customers.hospitalName,
        paymentMethod: payments.paymentMethod,
        referenceNumber: payments.referenceNumber,
        amount: payments.amount,
        unallocatedAmount: payments.unallocatedAmount,
        status: payments.status,
        remarks: payments.remarks,
      })
      .from(payments)
      .innerJoin(customers, eq(payments.customerId, customers.id))
      .orderBy(desc(payments.paymentDate), desc(payments.createdAt));

    const csv = toCsvString(
      [
        'Receipt #',
        'Date',
        'Customer',
        'Hospital',
        'Method',
        'Reference #',
        'Amount (INR)',
        'Unallocated (INR)',
        'Status',
        'Remarks',
      ],
      rows.map((r) => [
        r.receiptNumber,
        r.paymentDate,
        r.customerName,
        r.hospitalName || '',
        r.paymentMethod,
        r.referenceNumber || '',
        r.amount,
        r.unallocatedAmount,
        r.status,
        r.remarks || '',
      ])
    );

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="siri-payments-${new Date().toISOString().slice(0, 10)}.csv"`
    );
    res.send(csv);
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// GET /api/payments/outstanding — Unpaid, Partially Paid & Overdue Invoices
// ============================================================================
paymentsRouter.get('/outstanding', async (req, res, next) => {
  try {
    const db = getDb();
    const customerId = String(req.query.customerId ?? '').trim();
    const onlyOverdue = req.query.onlyOverdue === 'true';

    const todayStr = new Date().toISOString().slice(0, 10);

    const conditions = [
      eq(invoices.status, 'FINALIZED'),
      eq(invoices.invoiceType, 'TAX_INVOICE'),
      gt(invoices.balanceDue, '0.00'),
    ];
    if (customerId) conditions.push(eq(invoices.customerId, customerId));
    if (onlyOverdue) {
      conditions.push(lt(invoices.dueDate, todayStr));
    }

    const openInvoices = await db
      .select({
        id: invoices.id,
        invoiceNumber: invoices.invoiceNumber,
        invoiceDate: invoices.invoiceDate,
        dueDate: invoices.dueDate,
        customerId: invoices.customerId,
        buyerName: invoices.buyerName,
        hospitalName: invoices.hospitalName,
        buyerPhone: invoices.buyerPhone,
        grandTotal: invoices.grandTotal,
        paidAmount: invoices.paidAmount,
        balanceDue: invoices.balanceDue,
        paymentStatus: invoices.paymentStatus,
        status: invoices.status,
      })
      .from(invoices)
      .where(and(...conditions))
      .orderBy(invoices.dueDate, desc(invoices.invoiceDate));

    const enriched = openInvoices.map((inv) => {
      const effectiveStatus = computeEffectivePaymentStatus(inv);
      let daysOverdue = 0;
      if (inv.dueDate && inv.dueDate < todayStr) {
        const diffMs = new Date(todayStr).getTime() - new Date(inv.dueDate).getTime();
        daysOverdue = Math.max(0, Math.floor(diffMs / 86_400_000));
      }
      return {
        ...inv,
        effectivePaymentStatus: effectiveStatus,
        daysOverdue,
      };
    });

    // Customer-wise outstanding balances (including opening balance + unpaid invoices)
    const customerBalances = await db
      .select({
        id: customers.id,
        customerName: customers.customerName,
        hospitalName: customers.hospitalName,
        mobileNumber: customers.mobileNumber,
        openingBalance: customers.openingBalance,
        outstandingBalance: customers.outstandingBalance,
      })
      .from(customers)
      .where(and(eq(customers.isActive, true), gt(customers.outstandingBalance, '0.00')))
      .orderBy(desc(customers.outstandingBalance));

    const totalInvoiceDue = round2(enriched.reduce((s, i) => s + Number(i.balanceDue), 0));
    const overdueInvoices = enriched.filter((i) => i.effectivePaymentStatus === 'OVERDUE');
    const totalOverdueAmount = round2(
      overdueInvoices.reduce((s, i) => s + Number(i.balanceDue), 0)
    );
    const totalCustomerOutstanding = round2(
      customerBalances.reduce((s, c) => s + Number(c.outstandingBalance), 0)
    );

    res.json({
      invoices: enriched,
      customerBalances,
      summary: {
        openInvoiceCount: enriched.length,
        overdueCount: overdueInvoices.length,
        totalInvoiceDue,
        totalOverdueAmount,
        totalCustomerOutstanding,
      },
    });
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// GET /api/payments/:id — Full Payment Receipt (printable)
// ============================================================================
paymentsRouter.get('/:id', async (req, res, next) => {
  try {
    const db = getDb();
    const id = req.params.id;
    const [payment] = await db
      .select({
        id: payments.id,
        receiptNumber: payments.receiptNumber,
        customerId: payments.customerId,
        paymentDate: payments.paymentDate,
        amount: payments.amount,
        unallocatedAmount: payments.unallocatedAmount,
        paymentMethod: payments.paymentMethod,
        referenceNumber: payments.referenceNumber,
        remarks: payments.remarks,
        status: payments.status,
        createdAt: payments.createdAt,
        customerName: customers.customerName,
        hospitalName: customers.hospitalName,
        doctorName: customers.doctorName,
        mobileNumber: customers.mobileNumber,
        email: customers.email,
        billingAddress: customers.billingAddress,
        gstin: customers.gstin,
        outstandingBalance: customers.outstandingBalance,
      })
      .from(payments)
      .innerJoin(customers, eq(payments.customerId, customers.id))
      .where(eq(payments.id, id))
      .limit(1);

    if (!payment) {
      throw new AppError(404, 'Payment receipt not found.', 'PAYMENT_NOT_FOUND');
    }

    const allocations = await db
      .select({
        id: paymentAllocations.id,
        invoiceId: paymentAllocations.invoiceId,
        invoiceNumber: invoices.invoiceNumber,
        invoiceDate: invoices.invoiceDate,
        invoiceGrandTotal: invoices.grandTotal,
        invoiceBalanceDue: invoices.balanceDue,
        allocatedAmount: paymentAllocations.allocatedAmount,
      })
      .from(paymentAllocations)
      .innerJoin(invoices, eq(paymentAllocations.invoiceId, invoices.id))
      .where(eq(paymentAllocations.paymentId, id));

    const [company] = await db.select().from(companySettings).limit(1);

    res.json({
      payment: {
        ...payment,
        amountInWords: amountToIndianWords(Number(payment.amount)),
      },
      allocations,
      company: company ?? null,
    });
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// POST /api/payments — Transactional Payment Recording + Multi-Invoice Allocation
// ============================================================================
paymentsRouter.post('/', async (req, res, next) => {
  try {
    const db = getDb();
    const parsed = recordPaymentSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        'Invalid payment details.',
        'VALIDATION_ERROR',
        parsed.error.flatten().fieldErrors
      );
    }

    const data = parsed.data;
    const totalAmount = round2(data.amount);

    // Deduplicate allocation rows by invoiceId
    const dedupMap = new Map<string, number>();
    for (const alloc of data.allocations) {
      const prev = dedupMap.get(alloc.invoiceId) ?? 0;
      dedupMap.set(alloc.invoiceId, round2(prev + alloc.amount));
    }
    const cleanAllocations = Array.from(dedupMap.entries()).map(([invoiceId, amount]) => ({
      invoiceId,
      amount,
    }));

    const allocatedSum = round2(cleanAllocations.reduce((s, a) => s + a.amount, 0));
    if (allocatedSum - totalAmount > 0.01) {
      throw new AppError(
        400,
        `Total allocated amount (₹${allocatedSum.toFixed(2)}) exceeds payment amount (₹${totalAmount.toFixed(2)}).`,
        'ALLOCATION_EXCEEDS_PAYMENT'
      );
    }

    const unallocatedAmount = round2(Math.max(0, totalAmount - allocatedSum));

    const created = await db.transaction(async (tx) => {
      // Idempotency duplicate protection
      if (data.idempotencyKey) {
        const [existing] = await tx
          .select()
          .from(payments)
          .where(eq(payments.idempotencyKey, data.idempotencyKey))
          .limit(1);
        if (existing) {
          throw new AppError(
            409,
            `Duplicate payment detected (Receipt ${existing.receiptNumber} already recorded).`,
            'DUPLICATE_PAYMENT'
          );
        }
      }

      const [customer] = await tx
        .select()
        .from(customers)
        .where(eq(customers.id, data.customerId))
        .limit(1);
      if (!customer) {
        throw new AppError(404, 'Customer not found.', 'CUSTOMER_NOT_FOUND');
      }

      // Lock & increment receipt sequence atomically
      const [settings] = await tx.select().from(companySettings).limit(1);
      const nextSeq = settings?.nextReceiptSequence ?? 1;
      const fy = getIndianFinancialYear(data.paymentDate);
      const receiptNumber = `RCP/${fy}/${String(nextSeq).padStart(4, '0')}`;

      if (settings) {
        await tx
          .update(companySettings)
          .set({
            nextReceiptSequence: nextSeq + 1,
            updatedAt: new Date(),
          })
          .where(eq(companySettings.id, settings.id));
      }

      const [paymentRow] = await tx
        .insert(payments)
        .values({
          receiptNumber,
          customerId: data.customerId,
          paymentDate: data.paymentDate,
          amount: totalAmount.toFixed(2),
          unallocatedAmount: unallocatedAmount.toFixed(2),
          paymentMethod: data.paymentMethod,
          referenceNumber: data.referenceNumber || null,
          remarks: data.remarks || null,
          status: 'COMPLETED',
          idempotencyKey: data.idempotencyKey || null,
          createdBy: req.owner!.id,
        })
        .returning();

      // Allocate across invoices inside the same transaction
      for (const alloc of cleanAllocations) {
        const [inv] = await tx
          .select()
          .from(invoices)
          .where(eq(invoices.id, alloc.invoiceId))
          .limit(1);

        if (!inv) {
          throw new AppError(404, `Invoice ${alloc.invoiceId} not found.`, 'INVOICE_NOT_FOUND');
        }
        if (inv.customerId !== data.customerId) {
          throw new AppError(
            400,
            `Invoice ${inv.invoiceNumber} does not belong to the selected customer.`,
            'INVOICE_CUSTOMER_MISMATCH'
          );
        }
        if (inv.status !== 'FINALIZED') {
          throw new AppError(
            400,
            `Invoice ${inv.invoiceNumber} is ${inv.status}; only finalized invoices can receive payments.`,
            'INVOICE_NOT_FINALIZED'
          );
        }

        const currentBalance = Number(inv.balanceDue);
        if (alloc.amount - currentBalance > 0.01) {
          throw new AppError(
            400,
            `Allocation ₹${alloc.amount.toFixed(2)} exceeds balance due ₹${currentBalance.toFixed(2)} on invoice ${inv.invoiceNumber}.`,
            'ALLOCATION_EXCEEDS_BALANCE'
          );
        }

        const newPaid = round2(Number(inv.paidAmount) + alloc.amount);
        const newBalance = round2(Math.max(0, Number(inv.grandTotal) - newPaid));
        const newPaymentStatus =
          newBalance <= 0.009 ? 'PAID' : newPaid > 0.009 ? 'PARTIALLY_PAID' : 'UNPAID';

        await tx.insert(paymentAllocations).values({
          paymentId: paymentRow.id,
          invoiceId: inv.id,
          allocatedAmount: alloc.amount.toFixed(2),
        });

        await tx
          .update(invoices)
          .set({
            paidAmount: newPaid.toFixed(2),
            balanceDue: newBalance.toFixed(2),
            paymentStatus: newPaymentStatus,
            updatedAt: new Date(),
          })
          .where(eq(invoices.id, inv.id));
      }

      // Reduce customer's outstanding balance
      const newOutstanding = round2(Math.max(0, Number(customer.outstandingBalance) - totalAmount));
      await tx
        .update(customers)
        .set({
          outstandingBalance: newOutstanding.toFixed(2),
          updatedAt: new Date(),
        })
        .where(eq(customers.id, customer.id));

      return { paymentRow, customerName: customer.customerName };
    });

    await recordAuditLog({
      userId: req.owner!.id,
      action: 'PAYMENT_RECORDED',
      entityType: 'payment',
      entityId: created.paymentRow.id,
      details: {
        receiptNumber: created.paymentRow.receiptNumber,
        customerName: created.customerName,
        amount: totalAmount,
        paymentMethod: data.paymentMethod,
        allocationsCount: cleanAllocations.length,
      },
      req,
    });

    res.status(201).json({
      message: `Payment ${created.paymentRow.receiptNumber} recorded successfully.`,
      payment: created.paymentRow,
    });
  } catch (err) {
    next(err);
  }
});

const editPaymentSchema = z.object({
  paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid payment date (YYYY-MM-DD)'),
  paymentMethod: z.enum(PAYMENT_METHODS),
  referenceNumber: z.string().trim().max(120).optional().or(z.literal('')),
  remarks: z.string().trim().max(1000).optional().or(z.literal('')),
  amount: z.coerce.number().positive('Amount must be greater than 0'),
  editReason: z.string().trim().min(3, 'Please provide a short reason for editing this payment').max(300),
});

// ============================================================================
// PUT /api/payments/:id — Audited Payment Edit (recalculates balances safely)
// ============================================================================
paymentsRouter.put('/:id', async (req, res, next) => {
  try {
    const db = getDb();
    const id = req.params.id;
    const parsed = editPaymentSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        'Invalid payment update details.',
        'VALIDATION_ERROR',
        parsed.error.flatten().fieldErrors
      );
    }

    const d = parsed.data;
    const newAmount = round2(d.amount);

    const result = await db.transaction(async (tx) => {
      const [existing] = await tx.select().from(payments).where(eq(payments.id, id)).limit(1);
      if (!existing) {
        throw new AppError(404, 'Payment not found.', 'PAYMENT_NOT_FOUND');
      }
      if (existing.status !== 'COMPLETED') {
        throw new AppError(400, 'Reversed payments cannot be edited.', 'PAYMENT_REVERSED');
      }

      const allocs = await tx
        .select()
        .from(paymentAllocations)
        .where(eq(paymentAllocations.paymentId, id));

      const allocatedTotal = round2(allocs.reduce((s, a) => s + Number(a.allocatedAmount), 0));
      if (newAmount + 0.009 < allocatedTotal) {
        throw new AppError(
          400,
          `Amount cannot be less than already allocated invoices total (₹${allocatedTotal.toFixed(2)}). Reverse and re-record if reducing below allocated invoices.`,
          'AMOUNT_BELOW_ALLOCATED'
        );
      }

      const oldAmount = Number(existing.amount);
      const delta = round2(newAmount - oldAmount);
      const newUnallocated = round2(Math.max(0, newAmount - allocatedTotal));

      if (Math.abs(delta) > 0.009) {
        const [customer] = await tx
          .select()
          .from(customers)
          .where(eq(customers.id, existing.customerId))
          .limit(1);
        if (customer) {
          const updatedOutstanding = round2(
            Math.max(0, Number(customer.outstandingBalance) - delta)
          );
          await tx
            .update(customers)
            .set({ outstandingBalance: updatedOutstanding.toFixed(2), updatedAt: new Date() })
            .where(eq(customers.id, customer.id));
        }
      }

      const [updated] = await tx
        .update(payments)
        .set({
          paymentDate: d.paymentDate,
          paymentMethod: d.paymentMethod,
          referenceNumber: d.referenceNumber || null,
          remarks: d.remarks || null,
          amount: newAmount.toFixed(2),
          unallocatedAmount: newUnallocated.toFixed(2),
          updatedAt: new Date(),
        })
        .where(eq(payments.id, id))
        .returning();

      return { before: existing, after: updated };
    });

    await recordAuditLog({
      userId: req.owner!.id,
      action: 'PAYMENT_EDITED',
      entityType: 'payment',
      entityId: id,
      details: {
        receiptNumber: result.after.receiptNumber,
        editReason: d.editReason,
        before: {
          paymentDate: result.before.paymentDate,
          paymentMethod: result.before.paymentMethod,
          referenceNumber: result.before.referenceNumber,
          amount: result.before.amount,
          remarks: result.before.remarks,
        },
        after: {
          paymentDate: result.after.paymentDate,
          paymentMethod: result.after.paymentMethod,
          referenceNumber: result.after.referenceNumber,
          amount: result.after.amount,
          remarks: result.after.remarks,
        },
      },
      req,
    });

    res.json({
      message: `Payment ${result.after.receiptNumber} updated (audit trail logged).`,
      payment: result.after,
    });
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// POST /api/payments/:id/reverse — Transactional Payment Reversal
// ============================================================================
paymentsRouter.post('/:id/reverse', async (req, res, next) => {
  try {
    const db = getDb();
    const id = req.params.id;
    const reason = String(req.body?.reason ?? '').trim();
    if (reason.length < 3) {
      throw new AppError(400, 'Please provide a reason for reversing this payment.', 'REASON_REQUIRED');
    }

    const reversed = await db.transaction(async (tx) => {
      const [paymentRow] = await tx
        .select()
        .from(payments)
        .where(eq(payments.id, id))
        .limit(1);

      if (!paymentRow) {
        throw new AppError(404, 'Payment not found.', 'PAYMENT_NOT_FOUND');
      }
      if (paymentRow.status === 'REVERSED') {
        throw new AppError(400, 'Payment is already reversed.', 'ALREADY_REVERSED');
      }

      const allocs = await tx
        .select()
        .from(paymentAllocations)
        .where(eq(paymentAllocations.paymentId, id));

      for (const alloc of allocs) {
        const [inv] = await tx
          .select()
          .from(invoices)
          .where(eq(invoices.id, alloc.invoiceId))
          .limit(1);
        if (!inv) continue;

        const restoredPaid = round2(Math.max(0, Number(inv.paidAmount) - Number(alloc.allocatedAmount)));
        const restoredBalance = round2(Math.max(0, Number(inv.grandTotal) - restoredPaid));
        const restoredStatus =
          restoredBalance <= 0.009
            ? 'PAID'
            : restoredPaid > 0.009
              ? 'PARTIALLY_PAID'
              : 'UNPAID';

        await tx
          .update(invoices)
          .set({
            paidAmount: restoredPaid.toFixed(2),
            balanceDue: restoredBalance.toFixed(2),
            paymentStatus: restoredStatus,
            updatedAt: new Date(),
          })
          .where(eq(invoices.id, inv.id));
      }

      const [customer] = await tx
        .select()
        .from(customers)
        .where(eq(customers.id, paymentRow.customerId))
        .limit(1);

      if (customer) {
        const restoredOutstanding = round2(
          Number(customer.outstandingBalance) + Number(paymentRow.amount)
        );
        await tx
          .update(customers)
          .set({
            outstandingBalance: restoredOutstanding.toFixed(2),
            updatedAt: new Date(),
          })
          .where(eq(customers.id, customer.id));
      }

      const existingRemarks = paymentRow.remarks ? `${paymentRow.remarks}\n` : '';
      const [updated] = await tx
        .update(payments)
        .set({
          status: 'REVERSED',
          remarks: `${existingRemarks}[REVERSED: ${reason}]`,
          updatedAt: new Date(),
        })
        .where(and(eq(payments.id, id), ne(payments.status, 'REVERSED')))
        .returning();

      return updated;
    });

    await recordAuditLog({
      userId: req.owner!.id,
      action: 'PAYMENT_REVERSED',
      entityType: 'payment',
      entityId: id,
      details: { receiptNumber: reversed.receiptNumber, amount: reversed.amount, reason },
      req,
    });

    res.json({
      message: `Payment ${reversed.receiptNumber} reversed and balances restored.`,
      payment: reversed,
    });
  } catch (err) {
    next(err);
  }
});
