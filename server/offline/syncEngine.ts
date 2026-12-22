import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import { and, eq, sql } from 'drizzle-orm';
import { getDb } from '../db/index.js';
import {
  customers,
  expenses,
  invoiceItems,
  invoices,
  paymentAllocations,
  payments,
  productBatches,
  products,
  stockMovements,
  suppliers,
} from '../db/schema.js';
import { openOfflineDb } from './db.js';
import { offlineRuntime } from './runtime.js';
import { recordSyncConflict, type ConflictResolutionAction } from './conflicts.js';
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

export interface SyncConflictSignal {
  conflict: true;
  entityType: 'STOCK' | 'PRODUCT' | 'BATCH' | 'INVOICE' | 'PAYMENT' | 'CUSTOMER' | 'DUPLICATE_TX';
  remoteId?: string | null;
  reason: string;
  recommendedResolution: ConflictResolutionAction;
  localSnapshot: Record<string, unknown>;
  remoteSnapshot: Record<string, unknown> | null;
}

export type SyncItemOutcome =
  | {
      conflict?: false;
      remoteId: string;
      alreadyExisted: boolean;
      stockDeductedCount?: number;
    }
  | SyncConflictSignal;

export interface SyncTargetAdapter {
  syncCustomer(
    customer: Record<string, any>,
    override?: ConflictResolutionAction
  ): Promise<SyncItemOutcome>;
  syncSupplier?(supplier: Record<string, any>): Promise<SyncItemOutcome>;
  syncProduct?(product: Record<string, any>): Promise<SyncItemOutcome>;
  syncBatch?(batch: Record<string, any>): Promise<SyncItemOutcome>;
  syncInvoice(
    invoice: Record<string, any>,
    items: Array<Record<string, any>>,
    override?: ConflictResolutionAction
  ): Promise<SyncItemOutcome>;
  syncPayment(
    payment: Record<string, any>,
    allocations: Array<Record<string, any>>,
    override?: ConflictResolutionAction
  ): Promise<SyncItemOutcome>;
  syncStockAdjustment(
    movement: Record<string, any>,
    override?: ConflictResolutionAction
  ): Promise<SyncItemOutcome>;
  syncExpense?(expense: Record<string, any>): Promise<SyncItemOutcome>;
}

export interface SyncRunResult {
  startedAt: string;
  finishedAt: string;
  processed: number;
  synced: number;
  skippedAlreadySynced: number;
  conflictsDetected: number;
  failed: number;
  remainingPending: number;
  errors: Array<{ queueId: string; entityType: string; entityId: string; error: string }>;
}

function parsePayloadOverride(payloadJson: string): ConflictResolutionAction | undefined {
  try {
    const parsed = JSON.parse(payloadJson) as { _conflictOverride?: ConflictResolutionAction };
    return parsed._conflictOverride;
  } catch {
    return undefined;
  }
}

/**
 * Authoritative Neon PostgreSQL sync target adapter with conflict detection & idempotency.
 *
 * Critical financial & inventory invariants:
 * 1. NEVER changes offline invoice numbers (SE-OFF/{FY}/0001 stays immutable).
 * 2. NEVER deducts stock twice: checks both invoice existence AND existing SALE stock_movements.
 * 3. NEVER silently overwrites conflicting stock, customer, invoice, or payment records —
 *    raises a structured conflict for explicit Owner resolution.
 * 4. Rolls back Neon transaction cleanly on any error while preserving all local SQLite records.
 */
export function createNeonSyncAdapter(): SyncTargetAdapter {
  return {
    async syncCustomer(c, override) {
      const db = getDb();
      const existingRows = await db
        .select()
        .from(customers)
        .where(eq(customers.id, c.id))
        .limit(1);

      if (existingRows.length > 0) {
        const remote = existingRows[0];
        const differs =
          remote.customerName !== c.customer_name ||
          (remote.mobileNumber ?? null) !== (c.mobile_number ?? null) ||
          (remote.gstin ?? null) !== (c.gstin ?? null);

        if (differs && override !== 'KEEP_LOCAL') {
          return {
            conflict: true,
            entityType: 'CUSTOMER',
            remoteId: remote.id,
            reason: `Customer "${c.customer_name}" was modified both offline and in Neon Cloud.`,
            recommendedResolution: 'KEEP_CLOUD',
            localSnapshot: {
              customerName: c.customer_name,
              mobileNumber: c.mobile_number,
              gstin: c.gstin,
              billingAddress: c.billing_address,
            },
            remoteSnapshot: {
              customerName: remote.customerName,
              mobileNumber: remote.mobileNumber,
              gstin: remote.gstin,
              billingAddress: remote.billingAddress,
            },
          };
        }

        if (differs && override === 'KEEP_LOCAL') {
          await db
            .update(customers)
            .set({
              customerName: c.customer_name,
              hospitalName: c.hospital_name ?? null,
              doctorName: c.doctor_name ?? null,
              mobileNumber: c.mobile_number ?? null,
              gstin: c.gstin ?? null,
              billingAddress: c.billing_address ?? null,
              updatedAt: new Date(),
            })
            .where(eq(customers.id, c.id));
        }

        return { remoteId: remote.id, alreadyExisted: true };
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
        outstandingBalance: String(c.opening_balance ?? '0.00'),
        notes: c.notes ?? null,
        isActive: c.is_active !== 0,
      });

      return { remoteId: c.id, alreadyExisted: false };
    },

    async syncSupplier(sup) {
      const db = getDb();
      const existing = await db
        .select({ id: suppliers.id })
        .from(suppliers)
        .where(eq(suppliers.id, sup.id))
        .limit(1);
      if (existing.length > 0) return { remoteId: existing[0].id, alreadyExisted: true };

      await db.insert(suppliers).values({
        id: sup.id,
        name: sup.name,
        contactPerson: sup.contact_person ?? null,
        phone: sup.phone ?? null,
        email: sup.email ?? null,
        address: sup.address ?? null,
        state: sup.state || 'Andhra Pradesh',
        stateCode: sup.state_code || '37',
        gstin: sup.gstin ?? null,
        notes: sup.notes ?? null,
        isActive: sup.is_active !== 0,
      });
      return { remoteId: sup.id, alreadyExisted: false };
    },

    async syncProduct(prod) {
      const db = getDb();
      const existing = await db
        .select({ id: products.id })
        .from(products)
        .where(eq(products.id, prod.id))
        .limit(1);
      if (existing.length > 0) return { remoteId: existing[0].id, alreadyExisted: true };

      await db.insert(products).values({
        id: prod.id,
        name: prod.name,
        categoryId: prod.category_id ?? null,
        description: prod.description ?? null,
        hsnSacCode: prod.hsn_sac_code,
        partNumber: prod.part_number,
        productSize: prod.product_size ?? null,
        diameter: prod.diameter ?? null,
        length: prod.length ?? null,
        material: prod.material ?? null,
        unit: prod.unit || 'Nos',
        purchasePrice: String(prod.purchase_price ?? '0.00'),
        sellingPrice: String(prod.selling_price ?? '0.00'),
        gstRate: String(prod.gst_rate ?? '5.00'),
        openingStock: Number(prod.opening_stock ?? 0),
        currentStock: Number(prod.current_stock ?? 0),
        minimumStockLevel: Number(prod.minimum_stock_level ?? 5),
        defaultSupplierId: prod.default_supplier_id ?? null,
        isActive: prod.is_active !== 0,
      });
      return { remoteId: prod.id, alreadyExisted: false };
    },

    async syncBatch(b) {
      const db = getDb();
      const existing = await db
        .select({ id: productBatches.id })
        .from(productBatches)
        .where(eq(productBatches.id, b.id))
        .limit(1);
      if (existing.length > 0) return { remoteId: existing[0].id, alreadyExisted: true };

      await db.insert(productBatches).values({
        id: b.id,
        productId: b.product_id,
        batchNumber: b.batch_number,
        supplierId: b.supplier_id ?? null,
        purchasePrice: String(b.purchase_price ?? '0.00'),
        sellingPrice: String(b.selling_price ?? '0.00'),
        openingQuantity: Number(b.opening_quantity ?? 0),
        currentQuantity: Number(b.current_quantity ?? 0),
        manufacturingDate: b.manufacturing_date ?? null,
        expiryDate: b.expiry_date ?? null,
        notes: b.notes ?? null,
      });
      return { remoteId: b.id, alreadyExisted: false };
    },

    async syncInvoice(inv, items, override) {
      const db = getDb();

      return await db.transaction(async (tx) => {
        // Idempotency & conflict guard #1: check invoice_number
        const existingByNum = await tx
          .select()
          .from(invoices)
          .where(eq(invoices.invoiceNumber, inv.invoice_number))
          .limit(1);

        if (existingByNum.length > 0) {
          const remote = existingByNum[0];
          const sameInvoice =
            remote.id === inv.id &&
            Math.abs(Number(remote.grandTotal) - Number(inv.grand_total)) < 0.01;

          if (!sameInvoice && override !== 'PRESERVE_BOTH') {
            return {
              conflict: true,
              entityType: 'INVOICE',
              remoteId: remote.id,
              reason: `Invoice number ${inv.invoice_number} already exists on Neon Cloud with different details (Local ₹${inv.grand_total} vs Cloud ₹${remote.grandTotal}).`,
              recommendedResolution: 'PRESERVE_BOTH',
              localSnapshot: {
                id: inv.id,
                invoiceNumber: inv.invoice_number,
                invoiceDate: inv.invoice_date,
                buyerName: inv.buyer_name,
                grandTotal: inv.grand_total,
                status: inv.status,
              },
              remoteSnapshot: {
                id: remote.id,
                invoiceNumber: remote.invoiceNumber,
                invoiceDate: remote.invoiceDate,
                buyerName: remote.buyerName,
                grandTotal: remote.grandTotal,
                status: remote.status,
              },
            };
          }

          return {
            remoteId: remote.id,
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

        await tx.insert(invoices).values({
          id: inv.id,
          invoiceNumber: inv.invoice_number,
          invoiceType: inv.invoice_type || 'TAX_INVOICE',
          referenceInvoiceId: inv.reference_invoice_id ?? null,
          status: inv.status,
          paymentStatus: 'UNPAID',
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

    async syncPayment(pay, allocs, override) {
      const db = getDb();

      return await db.transaction(async (tx) => {
        const existing = await tx
          .select()
          .from(payments)
          .where(eq(payments.receiptNumber, pay.receipt_number))
          .limit(1);

        if (existing.length > 0) {
          const remote = existing[0];
          const samePay =
            remote.id === pay.id && Math.abs(Number(remote.amount) - Number(pay.amount)) < 0.01;
          if (!samePay && override !== 'PRESERVE_BOTH') {
            return {
              conflict: true,
              entityType: 'PAYMENT',
              remoteId: remote.id,
              reason: `Payment receipt ${pay.receipt_number} exists on Neon Cloud with different amount (Local ₹${pay.amount} vs Cloud ₹${remote.amount}).`,
              recommendedResolution: 'PRESERVE_BOTH',
              localSnapshot: {
                id: pay.id,
                receiptNumber: pay.receipt_number,
                amount: pay.amount,
                paymentMethod: pay.payment_method,
              },
              remoteSnapshot: {
                id: remote.id,
                receiptNumber: remote.receiptNumber,
                amount: remote.amount,
                paymentMethod: remote.paymentMethod,
              },
            };
          }
          return { remoteId: remote.id, alreadyExisted: true };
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

    async syncStockAdjustment(mov, override) {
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
        const expectedPrev = Number(mov.previous_stock);
        const cloudStock = prod.currentStock;

        // Detect concurrent Online + Offline stock change before modifying Neon stock
        if (cloudStock !== expectedPrev && override !== 'APPLY_DELTA' && override !== 'KEEP_LOCAL') {
          return {
            conflict: true,
            entityType: 'STOCK',
            remoteId: prod.id,
            reason: `Stock for "${prod.name}" (${prod.partNumber}) changed online (Cloud: ${cloudStock}) while offline adjustment expected baseline ${expectedPrev} (Delta: ${delta >= 0 ? `+${delta}` : delta}).`,
            recommendedResolution: 'APPLY_DELTA',
            localSnapshot: {
              productId: prod.id,
              productName: prod.name,
              partNumber: prod.partNumber,
              expectedPreviousStock: expectedPrev,
              offlineDelta: delta,
              localNewStock: Number(mov.new_stock),
              reason: mov.reason,
            },
            remoteSnapshot: {
              productId: prod.id,
              productName: prod.name,
              partNumber: prod.partNumber,
              currentStock: cloudStock,
              projectedAfterDelta: cloudStock + delta,
            },
          };
        }

        const nextStock = override === 'KEEP_LOCAL' ? Number(mov.new_stock) : cloudStock + delta;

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
          quantityChange: nextStock - cloudStock,
          previousStock: cloudStock,
          newStock: nextStock,
          referenceType: mov.reference_type ?? 'MANUAL',
          referenceId: mov.reference_id ?? null,
          reason: `[Offline Sync] ${mov.reason}`,
          allowNegativeOverride: nextStock < 0 || mov.allow_negative_override === 1,
          createdBy: mov.created_by ?? null,
        });

        return { remoteId: mov.id, alreadyExisted: false };
      });
    },

    async syncExpense(ex) {
      const db = getDb();
      const existing = await db
        .select({ id: expenses.id })
        .from(expenses)
        .where(eq(expenses.id, ex.id))
        .limit(1);
      if (existing.length > 0) return { remoteId: existing[0].id, alreadyExisted: true };

      await db.insert(expenses).values({
        id: ex.id,
        expenseDate: ex.expense_date,
        category: ex.category,
        description: ex.description ?? null,
        amount: String(ex.amount),
        paymentMethod: ex.payment_method ?? 'CASH',
        referenceNumber: ex.reference_number ?? null,
      });
      return { remoteId: ex.id, alreadyExisted: false };
    },
  };
}

/**
 * Processes pending/failed entries from SQLite sync_queue in strict FIFO order.
 *
 * Guarantees:
 * - Never changes finalized SE-OFF/{FY}/0001 invoice numbers.
 * - Never double-deducts stock on retry or duplicate sync.
 * - Detects concurrent conflicts cleanly into sync_conflicts for explicit Owner resolution.
 * - Preserves ALL pending local transactions if sync fails midway.
 */
export async function syncPendingTransactions(options?: {
  dbPath?: string;
  retryFailed?: boolean;
  adapter?: SyncTargetAdapter;
  triggerSource?: 'manual' | 'auto_reconnect' | 'test';
}): Promise<SyncRunResult> {
  const startedAt = new Date().toISOString();
  const dbPath = options?.dbPath ?? offlineRuntime.getDbPathOverride();
  const { sqlite } = openOfflineDb(dbPath);
  const adapter = options?.adapter ?? createNeonSyncAdapter();
  const retryFailed = options?.retryFailed ?? true;
  const triggerSource = options?.triggerSource ?? 'manual';

  if (offlineRuntime.isSyncing()) {
    throw new Error('Synchronization is already in progress.');
  }

  offlineRuntime.setSyncing(true);

  let processed = 0;
  let synced = 0;
  let skippedAlreadySynced = 0;
  let conflictsDetected = 0;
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

    const handleOutcome = (
      q: SyncQueueItem,
      outcome: SyncItemOutcome,
      onSynced: (remoteId: string, nowIso: string) => void
    ) => {
      const now = new Date().toISOString();
      if (outcome.conflict) {
        recordSyncConflict(sqlite, {
          queueId: q.id,
          entityType: outcome.entityType,
          localId: q.entity_id,
          remoteId: outcome.remoteId ?? null,
          conflictReason: outcome.reason,
          recommendedResolution: outcome.recommendedResolution,
          localSnapshot: outcome.localSnapshot,
          remoteSnapshot: outcome.remoteSnapshot,
        });
        conflictsDetected += 1;
        return;
      }

      const finish = sqlite.transaction(() => {
        onSynced(outcome.remoteId, now);
        markSynced.run(now, now, q.id);
      });
      finish.immediate();

      synced += 1;
      if (outcome.alreadyExisted) skippedAlreadySynced += 1;
    };

    for (const q of queueItems) {
      processed += 1;
      const now = new Date().toISOString();
      const override = parsePayloadOverride(q.payload_json);
      markInProgress.run(now, q.id);

      try {
        if (q.entity_type === 'CUSTOMER') {
          const cust = sqlite
            .prepare(`SELECT * FROM customers WHERE id = ?`)
            .get(q.entity_id) as Record<string, any> | undefined;
          if (!cust) throw new Error(`Local customer ${q.entity_id} missing`);
          const res = await adapter.syncCustomer(cust, override);
          handleOutcome(q, res, (_remoteId, ts) => {
            sqlite
              .prepare(`UPDATE customers SET sync_status = 'SYNCED', updated_at = ? WHERE id = ?`)
              .run(ts, cust.id);
          });
        } else if (q.entity_type === 'SUPPLIER' && adapter.syncSupplier) {
          const sup = sqlite
            .prepare(`SELECT * FROM suppliers WHERE id = ?`)
            .get(q.entity_id) as Record<string, any> | undefined;
          if (!sup) throw new Error(`Local supplier ${q.entity_id} missing`);
          const res = await adapter.syncSupplier(sup);
          handleOutcome(q, res, (_remoteId, ts) => {
            sqlite
              .prepare(`UPDATE suppliers SET sync_status = 'SYNCED', updated_at = ? WHERE id = ?`)
              .run(ts, sup.id);
          });
        } else if (q.entity_type === 'PRODUCT' && adapter.syncProduct) {
          const prod = sqlite
            .prepare(`SELECT * FROM products WHERE id = ?`)
            .get(q.entity_id) as Record<string, any> | undefined;
          if (!prod) throw new Error(`Local product ${q.entity_id} missing`);
          const res = await adapter.syncProduct(prod);
          handleOutcome(q, res, (_remoteId, ts) => {
            sqlite
              .prepare(`UPDATE products SET sync_status = 'SYNCED', updated_at = ? WHERE id = ?`)
              .run(ts, prod.id);
          });
        } else if (q.entity_type === 'BATCH' && adapter.syncBatch) {
          const batch = sqlite
            .prepare(`SELECT * FROM product_batches WHERE id = ?`)
            .get(q.entity_id) as Record<string, any> | undefined;
          if (!batch) throw new Error(`Local batch ${q.entity_id} missing`);
          const res = await adapter.syncBatch(batch);
          handleOutcome(q, res, (_remoteId, ts) => {
            sqlite
              .prepare(`UPDATE product_batches SET sync_status = 'SYNCED', updated_at = ? WHERE id = ?`)
              .run(ts, batch.id);
          });
        } else if (q.entity_type === 'INVOICE_FINALIZE' || q.entity_type === 'INVOICE_DRAFT') {
          const inv = sqlite
            .prepare(`SELECT * FROM invoices WHERE id = ?`)
            .get(q.entity_id) as Record<string, any> | undefined;
          if (!inv) throw new Error(`Local invoice ${q.entity_id} missing`);
          const items = sqlite
            .prepare(`SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY serial_number ASC`)
            .all(inv.id) as Array<Record<string, any>>;

          const res = await adapter.syncInvoice(inv, items, override);
          handleOutcome(q, res, (remoteId, ts) => {
            sqlite
              .prepare(
                `UPDATE invoices SET sync_status = 'SYNCED', remote_id = ?, updated_at = ? WHERE id = ?`
              )
              .run(remoteId, ts, inv.id);
            sqlite
              .prepare(
                `UPDATE stock_movements SET sync_status = 'SYNCED' WHERE reference_type = 'INVOICE' AND reference_id = ?`
              )
              .run(inv.id);
          });
        } else if (q.entity_type === 'PAYMENT') {
          const pay = sqlite
            .prepare(`SELECT * FROM payments WHERE id = ?`)
            .get(q.entity_id) as Record<string, any> | undefined;
          if (!pay) throw new Error(`Local payment ${q.entity_id} missing`);
          const allocs = sqlite
            .prepare(`SELECT * FROM payment_allocations WHERE payment_id = ?`)
            .all(pay.id) as Array<Record<string, any>>;

          const res = await adapter.syncPayment(pay, allocs, override);
          handleOutcome(q, res, (remoteId, ts) => {
            sqlite
              .prepare(
                `UPDATE payments SET sync_status = 'SYNCED', remote_id = ?, updated_at = ? WHERE id = ?`
              )
              .run(remoteId, ts, pay.id);
          });
        } else if (q.entity_type === 'STOCK_ADJUSTMENT') {
          const mov = sqlite
            .prepare(`SELECT * FROM stock_movements WHERE id = ?`)
            .get(q.entity_id) as Record<string, any> | undefined;
          if (!mov) throw new Error(`Local stock movement ${q.entity_id} missing`);

          const res = await adapter.syncStockAdjustment(mov, override);
          handleOutcome(q, res, () => {
            sqlite
              .prepare(`UPDATE stock_movements SET sync_status = 'SYNCED' WHERE id = ?`)
              .run(mov.id);
          });
        } else if (q.entity_type === 'EXPENSE' && adapter.syncExpense) {
          const ex = sqlite
            .prepare(`SELECT * FROM expenses WHERE id = ?`)
            .get(q.entity_id) as Record<string, any> | undefined;
          if (!ex) throw new Error(`Local expense ${q.entity_id} missing`);
          const res = await adapter.syncExpense(ex);
          handleOutcome(q, res, (_remoteId, ts) => {
            sqlite
              .prepare(`UPDATE expenses SET sync_status = 'SYNCED', updated_at = ? WHERE id = ?`)
              .run(ts, ex.id);
          });
        } else {
          markSynced.run(now, now, q.id);
          synced += 1;
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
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

    if (processed > 0) {
      sqlite
        .prepare(
          `INSERT INTO audit_logs (id, action, entity_type, details_json, created_at)
           VALUES (?, ?, 'SYNC_ENGINE', ?, ?)`
        )
        .run(
          crypto.randomUUID(),
          failed === 0 ? 'SYNC_COMPLETED' : 'SYNC_PARTIAL_FAILURE',
          JSON.stringify({
            triggerSource,
            processed,
            synced,
            skippedAlreadySynced,
            conflictsDetected,
            failed,
            remainingPending,
          }),
          finishedAt
        );
    }

    return {
      startedAt,
      finishedAt,
      processed,
      synced,
      skippedAlreadySynced,
      conflictsDetected,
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
       ORDER BY CASE status
                  WHEN 'CONFLICT' THEN 0
                  WHEN 'FAILED' THEN 1
                  WHEN 'PENDING' THEN 2
                  WHEN 'IN_PROGRESS' THEN 3
                  ELSE 4
                END,
                created_at DESC
       LIMIT ?`
    )
    .all(limit) as SyncQueueItem[];
}
