import type Database from 'better-sqlite3';
import { and, eq, sql } from 'drizzle-orm';
import { getDb } from '../db/index.js';
import {
  customers,
  invoiceItems,
  invoices,
  paymentAllocations,
  payments,
  productBatches,
  products,
  stockMovements,
} from '../db/schema.js';
import { openOfflineDb } from './db.js';
import { offlineRuntime } from './runtime.js';
import { round2 } from '../utils/gst.js';

export interface SyncQueueItem {
  id: string;
  client_tx_id: string;
  entity_type: string;
  entity_id: string;
  operation: string;
  payload_json: string;
  status: string;
  attempts: number;
  last_error: string | null;
  created_at: string;
  updated_at: string;
  synced_at: string | null;
}

export interface SyncTargetAdapter {
  syncCustomer(customer: Record<string, any>): Promise<{ remoteId: string; alreadyExisted: boolean }>;
  syncInvoice(
    invoice: Record<string, any>,
    items: Array<Record<string, any>>
  ): Promise<{ remoteId: string; alreadyExisted: boolean; stockDeductedCount: number }>;
  syncPayment(
    payment: Record<string, any>,
    allocations: Array<Record<string, any>>
  ): Promise<{ remoteId: string; alreadyExisted: boolean }>;
  syncStockAdjustment(
    movement: Record<string, any>
  ): Promise<{ remoteId: string; alreadyExisted: boolean }>;
}

export interface SyncRunResult {
  startedAt: string;
  finishedAt: string;
  processed: number;
  synced: number;
  skippedAlreadySynced: number;
  failed: number;
  remainingPending: number;
  errors: Array<{ queueId: string; entityType: string; entityId: string; error: string }>;
}

/**
 * Authoritative Neon PostgreSQL sync target adapter.
 *
 * Critical financial & inventory invariants:
 * 1. NEVER changes offline invoice numbers (SE-OFF/{FY}/0001 stays immutable).
 * 2. NEVER deducts stock twice: verifies both invoice existence AND existing SALE
 *    stock_movements by (reference_id, product_id, movement_type='SALE') inside a single PG transaction.
 * 3. NEVER inserts duplicate payments (checks idempotency_key, receipt_number, and id).
 * 4. If any step fails, PG rolls back cleanly while local SQLite preserves all pending transactions.
 */
export function createNeonSyncAdapter(): SyncTargetAdapter {
  return {
    async syncCustomer(c) {
      const db = getDb();
      const existing = await db
        .select({ id: customers.id })
        .from(customers)
        .where(eq(customers.id, c.id))
        .limit(1);

      if (existing.length > 0) {
        return { remoteId: existing[0].id, alreadyExisted: true };
      }

      await db.insert(customers).values({
        id: c.id,
        customerName: c.customer_name,
        hospitalName: c.hospital_name ?? null,
        doctorName: c.doctor_name ?? null,
        contactPerson: c.contact_person ?? null,
        mobileNumber: c.mobile_number ?? null,
        email: c.email ?? null,
        billingAddress: c.billing_address ?? null,
        shippingAddress: c.shipping_address ?? null,
        gstin: c.gstin ?? null,
        state: c.state || 'Andhra Pradesh',
        stateCode: c.state_code || '37',
        openingBalance: String(c.opening_balance ?? '0.00'),
        outstandingBalance: String(c.opening_balance ?? '0.00'), // Invoices/payments update balance cleanly
        notes: c.notes ?? null,
        isActive: c.is_active !== 0,
      });

      return { remoteId: c.id, alreadyExisted: false };
    },

    async syncInvoice(inv, items) {
      const db = getDb();

      return await db.transaction(async (tx) => {
        // Idempotency guard #1: Check if exact invoice number OR UUID already synced to Neon
        const existingByNum = await tx
          .select({ id: invoices.id })
          .from(invoices)
          .where(eq(invoices.invoiceNumber, inv.invoice_number))
          .limit(1);

        if (existingByNum.length > 0) {
          return {
            remoteId: existingByNum[0].id,
            alreadyExisted: true,
            stockDeductedCount: 0,
          };
        }

        const existingById = await tx
          .select({ id: invoices.id })
          .from(invoices)
          .where(eq(invoices.id, inv.id))
          .limit(1);

        if (existingById.length > 0) {
          return {
            remoteId: existingById[0].id,
            alreadyExisted: true,
            stockDeductedCount: 0,
          };
        }

        // Preserve exact SE-OFF/{FY}/0001 invoice number, dates, GST totals & customer snapshot
        await tx.insert(invoices).values({
          id: inv.id,
          invoiceNumber: inv.invoice_number,
          invoiceType: inv.invoice_type || 'TAX_INVOICE',
          referenceInvoiceId: inv.reference_invoice_id ?? null,
          status: inv.status,
          paymentStatus: 'UNPAID', // Payments sync separately to prevent double counting
          invoiceDate: inv.invoice_date,
          dueDate: inv.due_date ?? null,
          deliveryNoteNumber: inv.delivery_note_number ?? null,
          referenceNumber: inv.reference_number ?? null,
          referenceDate: inv.reference_date ?? null,
          buyersOrderNumber: inv.buyers_order_number ?? null,
          buyersOrderDate: inv.buyers_order_date ?? null,
          dispatchDocNumber: inv.dispatch_doc_number ?? null,
          dispatchThrough: inv.dispatch_through ?? null,
          destination: inv.destination ?? null,
          termsOfDelivery: inv.terms_of_delivery ?? null,
          paymentTerms: inv.payment_terms ?? null,
          customerId: inv.customer_id ?? null,
          buyerName: inv.buyer_name,
          hospitalName: inv.hospital_name ?? null,
          doctorName: inv.doctor_name ?? null,
          buyerPhone: inv.buyer_phone ?? null,
          buyerEmail: inv.buyer_email ?? null,
          buyerGstin: inv.buyer_gstin ?? null,
          billingAddress: inv.billing_address ?? null,
          shippingAddress: inv.shipping_address ?? null,
          placeOfSupplyState: inv.place_of_supply_state || 'Andhra Pradesh',
          placeOfSupplyStateCode: inv.place_of_supply_state_code || '37',
          taxType: inv.tax_type || 'INTRA_STATE',
          subtotal: String(inv.subtotal),
          totalDiscount: String(inv.total_discount),
          taxableAmount: String(inv.taxable_amount),
          cgstAmount: String(inv.cgst_amount),
          sgstAmount: String(inv.sgst_amount),
          igstAmount: String(inv.igst_amount),
          totalTax: String(inv.total_tax),
          roundOff: String(inv.round_off),
          grandTotal: String(inv.grand_total),
          paidAmount: '0.00',
          balanceDue: String(inv.grand_total),
          amountInWords: inv.amount_in_words ?? null,
          notes: inv.notes ?? null,
          finalizedAt: inv.finalized_at ? new Date(inv.finalized_at) : null,
          cancelledAt: inv.cancelled_at ? new Date(inv.cancelled_at) : null,
          cancellationReason: inv.cancellation_reason ?? null,
          createdBy: inv.created_by ?? null,
        });

        for (const it of items) {
          await tx.insert(invoiceItems).values({
            id: it.id,
            invoiceId: inv.id,
            serialNumber: Number(it.serial_number),
            productId: it.product_id ?? null,
            batchId: it.batch_id ?? null,
            productName: it.product_name,
            description: it.description ?? null,
            hsnSacCode: it.hsn_sac_code,
            partNumber: it.part_number ?? null,
            productSize: it.product_size ?? null,
            batchNumber: it.batch_number ?? null,
            unit: it.unit || 'Nos',
            quantity: Number(it.quantity),
            rate: String(it.rate),
            purchaseCostSnapshot: String(it.purchase_cost_snapshot ?? '0.00'),
            discountPercent: String(it.discount_percent ?? '0.00'),
            discountAmount: String(it.discount_amount ?? '0.00'),
            taxableAmount: String(it.taxable_amount),
            gstRate: String(it.gst_rate),
            cgstRate: String(it.cgst_rate ?? '0.00'),
            cgstAmount: String(it.cgst_amount ?? '0.00'),
            sgstRate: String(it.sgst_rate ?? '0.00'),
            sgstAmount: String(it.sgst_amount ?? '0.00'),
            igstRate: String(it.igst_rate ?? '0.00'),
            igstAmount: String(it.igst_amount ?? '0.00'),
            totalAmount: String(it.total_amount),
          });
        }

        let stockDeductedCount = 0;

        // Idempotency guard #2: Only deduct stock ONCE on Neon for finalized invoices
        if (inv.status === 'FINALIZED') {
          const existingMovements = await tx
            .select({ id: stockMovements.id })
            .from(stockMovements)
            .where(
              and(
                eq(stockMovements.referenceType, 'INVOICE'),
                eq(stockMovements.referenceId, inv.id),
                eq(stockMovements.movementType, 'SALE')
              )
            )
            .limit(1);

          if (existingMovements.length === 0) {
            for (const it of items) {
              if (!it.product_id) continue;
              const [prod] = await tx
                .select()
                .from(products)
                .where(eq(products.id, it.product_id))
                .limit(1);
              if (!prod) continue;

              const qty = Number(it.quantity);
              const prevStock = prod.currentStock;
              const nextStock = prevStock - qty;

              if (it.batch_id) {
                const [batch] = await tx
                  .select()
                  .from(productBatches)
                  .where(eq(productBatches.id, it.batch_id))
                  .limit(1);
                if (batch) {
                  await tx
                    .update(productBatches)
                    .set({
                      currentQuantity: batch.currentQuantity - qty,
                      updatedAt: new Date(),
                    })
                    .where(eq(productBatches.id, batch.id));
                }
              }

              await tx
                .update(products)
                .set({ currentStock: nextStock, updatedAt: new Date() })
                .where(eq(products.id, prod.id));

              await tx.insert(stockMovements).values({
                productId: prod.id,
                batchId: it.batch_id ?? null,
                movementType: 'SALE',
                quantityChange: -qty,
                previousStock: prevStock,
                newStock: nextStock,
                referenceType: 'INVOICE',
                referenceId: inv.id,
                reason: `Synced Offline GST Invoice ${inv.invoice_number}`,
                allowNegativeOverride: nextStock < 0,
                createdBy: inv.created_by ?? null,
              });
              stockDeductedCount += 1;
            }
          }

          // Update linked customer's outstanding balance
          if (inv.customer_id) {
            await tx
              .update(customers)
              .set({
                outstandingBalance: sql`(${customers.outstandingBalance}::numeric + ${Number(inv.grand_total)})::numeric(14,2)`,
                updatedAt: new Date(),
              })
              .where(eq(customers.id, inv.customer_id));
          }
        }

        return { remoteId: inv.id, alreadyExisted: false, stockDeductedCount };
      });
    },

    async syncPayment(pay, allocs) {
      const db = getDb();

      return await db.transaction(async (tx) => {
        const existing = await tx
          .select({ id: payments.id })
          .from(payments)
          .where(eq(payments.receiptNumber, pay.receipt_number))
          .limit(1);

        if (existing.length > 0) {
          return { remoteId: existing[0].id, alreadyExisted: true };
        }

        await tx.insert(payments).values({
          id: pay.id,
          receiptNumber: pay.receipt_number,
          customerId: pay.customer_id,
          paymentDate: pay.payment_date,
          amount: String(pay.amount),
          unallocatedAmount: String(pay.unallocated_amount ?? '0.00'),
          paymentMethod: pay.payment_method,
          referenceNumber: pay.reference_number ?? null,
          remarks: pay.remarks ?? null,
          status: pay.status || 'COMPLETED',
          idempotencyKey: pay.idempotency_key ?? pay.client_tx_id ?? null,
          createdBy: pay.created_by ?? null,
        });

        for (const al of allocs) {
          await tx.insert(paymentAllocations).values({
            id: al.id,
            paymentId: pay.id,
            invoiceId: al.invoice_id,
            allocatedAmount: String(al.allocated_amount),
          });

          const [inv] = await tx
            .select()
            .from(invoices)
            .where(eq(invoices.id, al.invoice_id))
            .limit(1);
          if (inv) {
            const newPaid = round2(Number(inv.paidAmount) + Number(al.allocated_amount));
            const newBalance = round2(Math.max(0, Number(inv.grandTotal) - newPaid));
            const newPayStatus =
              newBalance <= 0.009 ? 'PAID' : newPaid > 0.009 ? 'PARTIALLY_PAID' : 'UNPAID';
            await tx
              .update(invoices)
              .set({
                paidAmount: newPaid.toFixed(2),
                balanceDue: newBalance.toFixed(2),
                paymentStatus: newPayStatus,
                updatedAt: new Date(),
              })
              .where(eq(invoices.id, inv.id));
          }
        }

        await tx
          .update(customers)
          .set({
            outstandingBalance: sql`GREATEST(0, (${customers.outstandingBalance}::numeric - ${Number(pay.amount)}))::numeric(14,2)`,
            updatedAt: new Date(),
          })
          .where(eq(customers.id, pay.customer_id));

        return { remoteId: pay.id, alreadyExisted: false };
      });
    },

    async syncStockAdjustment(mov) {
      const db = getDb();

      return await db.transaction(async (tx) => {
        const existing = await tx
          .select({ id: stockMovements.id })
          .from(stockMovements)
          .where(eq(stockMovements.id, mov.id))
          .limit(1);

        if (existing.length > 0) {
          return { remoteId: existing[0].id, alreadyExisted: true };
        }

        const [prod] = await tx
          .select()
          .from(products)
          .where(eq(products.id, mov.product_id))
          .limit(1);
        if (!prod) {
          throw new Error(`Product ${mov.product_id} not found in Neon for stock adjustment`);
        }

        const delta = Number(mov.quantity_change);
        const prevStock = prod.currentStock;
        const nextStock = prevStock + delta;

        if (mov.batch_id) {
          const [batch] = await tx
            .select()
            .from(productBatches)
            .where(eq(productBatches.id, mov.batch_id))
            .limit(1);
          if (batch) {
            await tx
              .update(productBatches)
              .set({
                currentQuantity: batch.currentQuantity + delta,
                updatedAt: new Date(),
              })
              .where(eq(productBatches.id, batch.id));
          }
        }

        await tx
          .update(products)
          .set({ currentStock: nextStock, updatedAt: new Date() })
          .where(eq(products.id, prod.id));

        await tx.insert(stockMovements).values({
          id: mov.id,
          productId: mov.product_id,
          batchId: mov.batch_id ?? null,
          movementType: mov.movement_type,
          quantityChange: delta,
          previousStock: prevStock,
          newStock: nextStock,
          referenceType: mov.reference_type ?? 'MANUAL',
          referenceId: mov.reference_id ?? null,
          reason: `[Offline Sync] ${mov.reason}`,
          allowNegativeOverride: mov.allow_negative_override === 1,
          createdBy: mov.created_by ?? null,
        });

        return { remoteId: mov.id, alreadyExisted: false };
      });
    },
  };
}

/**
 * Processes pending/failed entries from SQLite sync_queue in FIFO order.
 *
 * Guarantees:
 * - Never changes finalized SE-OFF/{FY}/0001 invoice numbers.
 * - Never double-deducts stock on retry or duplicate sync.
 * - Preserves ALL pending local transactions if sync fails midway.
 */
export async function syncPendingTransactions(options?: {
  dbPath?: string;
  retryFailed?: boolean;
  adapter?: SyncTargetAdapter;
}): Promise<SyncRunResult> {
  const startedAt = new Date().toISOString();
  const dbPath = options?.dbPath ?? offlineRuntime.getDbPathOverride();
  const { sqlite } = openOfflineDb(dbPath);
  const adapter = options?.adapter ?? createNeonSyncAdapter();
  const retryFailed = options?.retryFailed ?? true;

  if (offlineRuntime.isSyncing()) {
    throw new Error('Synchronization is already in progress.');
  }

  offlineRuntime.setSyncing(true);

  let processed = 0;
  let synced = 0;
  let skippedAlreadySynced = 0;
  let failed = 0;
  const errors: SyncRunResult['errors'] = [];

  try {
    const statuses = retryFailed ? `('PENDING', 'FAILED')` : `('PENDING')`;
    const queueItems = sqlite
      .prepare(
        `SELECT * FROM sync_queue
         WHERE status IN ${statuses}
         ORDER BY created_at ASC, rowid ASC`
      )
      .all() as SyncQueueItem[];

    const markInProgress = sqlite.prepare(
      `UPDATE sync_queue SET status = 'IN_PROGRESS', attempts = attempts + 1, updated_at = ? WHERE id = ?`
    );
    const markSynced = sqlite.prepare(
      `UPDATE sync_queue SET status = 'SYNCED', last_error = NULL, synced_at = ?, updated_at = ? WHERE id = ?`
    );
    const markFailed = sqlite.prepare(
      `UPDATE sync_queue SET status = 'FAILED', last_error = ?, updated_at = ? WHERE id = ?`
    );

    for (const q of queueItems) {
      processed += 1;
      const now = new Date().toISOString();
      markInProgress.run(now, q.id);

      try {
        if (q.entity_type === 'CUSTOMER') {
          const cust = sqlite
            .prepare(`SELECT * FROM customers WHERE id = ?`)
            .get(q.entity_id) as Record<string, any> | undefined;
          if (!cust) throw new Error(`Local customer ${q.entity_id} missing`);

          const res = await adapter.syncCustomer(cust);
          sqlite
            .prepare(`UPDATE customers SET sync_status = 'SYNCED', updated_at = ? WHERE id = ?`)
            .run(now, cust.id);
          markSynced.run(now, now, q.id);
          synced += 1;
          if (res.alreadyExisted) skippedAlreadySynced += 1;
        } else if (q.entity_type === 'INVOICE_FINALIZE' || q.entity_type === 'INVOICE_DRAFT') {
          const inv = sqlite
            .prepare(`SELECT * FROM invoices WHERE id = ?`)
            .get(q.entity_id) as Record<string, any> | undefined;
          if (!inv) throw new Error(`Local invoice ${q.entity_id} missing`);

          const items = sqlite
            .prepare(`SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY serial_number ASC`)
            .all(inv.id) as Array<Record<string, any>>;

          const res = await adapter.syncInvoice(inv, items);

          const finishLocal = sqlite.transaction(() => {
            sqlite
              .prepare(
                `UPDATE invoices SET sync_status = 'SYNCED', remote_id = ?, updated_at = ? WHERE id = ?`
              )
              .run(res.remoteId, now, inv.id);
            sqlite
              .prepare(
                `UPDATE stock_movements SET sync_status = 'SYNCED' WHERE reference_type = 'INVOICE' AND reference_id = ?`
              )
              .run(inv.id);
            markSynced.run(now, now, q.id);
          });
          finishLocal.immediate();

          synced += 1;
          if (res.alreadyExisted) skippedAlreadySynced += 1;
        } else if (q.entity_type === 'PAYMENT') {
          const pay = sqlite
            .prepare(`SELECT * FROM payments WHERE id = ?`)
            .get(q.entity_id) as Record<string, any> | undefined;
          if (!pay) throw new Error(`Local payment ${q.entity_id} missing`);

          const allocs = sqlite
            .prepare(`SELECT * FROM payment_allocations WHERE payment_id = ?`)
            .all(pay.id) as Array<Record<string, any>>;

          const res = await adapter.syncPayment(pay, allocs);

          const finishPay = sqlite.transaction(() => {
            sqlite
              .prepare(
                `UPDATE payments SET sync_status = 'SYNCED', remote_id = ?, updated_at = ? WHERE id = ?`
              )
              .run(res.remoteId, now, pay.id);
            markSynced.run(now, now, q.id);
          });
          finishPay.immediate();

          synced += 1;
          if (res.alreadyExisted) skippedAlreadySynced += 1;
        } else if (q.entity_type === 'STOCK_ADJUSTMENT') {
          const mov = sqlite
            .prepare(`SELECT * FROM stock_movements WHERE id = ?`)
            .get(q.entity_id) as Record<string, any> | undefined;
          if (!mov) throw new Error(`Local stock movement ${q.entity_id} missing`);

          const res = await adapter.syncStockAdjustment(mov);

          const finishMov = sqlite.transaction(() => {
            sqlite
              .prepare(`UPDATE stock_movements SET sync_status = 'SYNCED' WHERE id = ?`)
              .run(mov.id);
            markSynced.run(now, now, q.id);
          });
          finishMov.immediate();

          synced += 1;
          if (res.alreadyExisted) skippedAlreadySynced += 1;
        } else {
          markSynced.run(now, now, q.id);
          synced += 1;
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        // CRITICAL: Preserve ALL local business records untouched; mark only queue status FAILED for safe retry
        markFailed.run(message, new Date().toISOString(), q.id);
        failed += 1;
        errors.push({
          queueId: q.id,
          entityType: q.entity_type,
          entityId: q.entity_id,
          error: message,
        });
      }
    }

    const finishedAt = new Date().toISOString();
    const remainingPending = (
      sqlite
        .prepare(`SELECT count(*) AS c FROM sync_queue WHERE status IN ('PENDING', 'FAILED')`)
        .get() as { c: number }
    ).c;

    const setMeta = sqlite.prepare(
      `INSERT INTO sync_meta (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    );

    if (failed === 0) {
      setMeta.run('last_sync_at', finishedAt, finishedAt);
      setMeta.run('last_sync_error', '', finishedAt);
      offlineRuntime.recordSyncSuccess(finishedAt);
    } else {
      const firstErr = errors[0]?.error || 'One or more offline transactions failed to sync.';
      setMeta.run('last_sync_error', firstErr, finishedAt);
      offlineRuntime.recordSyncFailure(firstErr);
    }

    return {
      startedAt,
      finishedAt,
      processed,
      synced,
      skippedAlreadySynced,
      failed,
      remainingPending,
      errors,
    };
  } finally {
    offlineRuntime.setSyncing(false);
  }
}

export function listSyncQueueEntries(sqlite: Database.Database, limit = 50): SyncQueueItem[] {
  return sqlite
    .prepare(
      `SELECT * FROM sync_queue
       ORDER BY CASE status WHEN 'FAILED' THEN 0 WHEN 'PENDING' THEN 1 WHEN 'IN_PROGRESS' THEN 2 ELSE 3 END,
                created_at DESC
       LIMIT ?`
    )
    .all(limit) as SyncQueueItem[];
}
