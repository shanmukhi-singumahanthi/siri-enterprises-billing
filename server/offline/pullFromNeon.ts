import { sql, inArray } from 'drizzle-orm';
import { getDb } from '../db/index.js';
import {
  users,
  companySettings,
  productCategories,
  suppliers,
  products,
  productBatches,
  customers,
  invoices,
  invoiceItems,
  payments,
  paymentAllocations,
  purchases,
  purchaseItems,
  stockMovements,
  expenses,
} from '../db/schema.js';
import {
  openOfflineDb,
  rebuildProductsFtsIndex,
  checkOfflineDbHealth,
  closeOfflineDb,
} from './db.js';

export interface NeonPullOptions {
  dbPath?: string;
  dryRun?: boolean;
  includeHistory?: boolean;
}

export interface NeonPullSummary {
  mode: 'dry-run' | 'snapshot';
  includeHistory: boolean;
  dbPath: string | null;
  durationMs: number;
  neonCounts: {
    ownerAccounts: number;
    companySettings: number;
    productCategories: number;
    suppliers: number;
    products: number;
    productBatches: number;
    customers: number;
    invoices?: number;
    invoiceItems?: number;
    payments?: number;
    paymentAllocations?: number;
    purchases?: number;
    purchaseItems?: number;
    stockMovements?: number;
    expenses?: number;
  };
  ftsIndexedProducts?: number;
  localDbSizeBytes?: number;
  preservedPendingLocalRecords?: {
    customers: number;
    invoices: number;
    payments: number;
  };
}

function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function toIsoRequired(value: Date | string | null | undefined): string {
  return toIso(value) ?? new Date().toISOString();
}

function toBoolInt(value: boolean | number | null | undefined): number {
  return value ? 1 : 0;
}

/**
 * Controlled, strictly READ-ONLY pull from Neon PostgreSQL into the local SQLite database.
 *
 * Safety invariants:
 * - Executes ONLY SELECT queries on Neon PostgreSQL (never mutates Neon production data).
 * - Preserves any local SQLite rows whose sync_status = 'PENDING' (never overwrites unsynced offline work).
 * - Wraps the entire local snapshot upsert in a single BEGIN IMMEDIATE SQLite transaction.
 * - Rebuilds the FTS5 full-text search index for sub-millisecond search across all 9,556+ ortho SKUs.
 */
export async function pullSnapshotFromNeon(options: NeonPullOptions = {}): Promise<NeonPullSummary> {
  const startedAt = Date.now();
  const dryRun = Boolean(options.dryRun);
  const includeHistory = Boolean(options.includeHistory);

  const pgDb = getDb();

  if (dryRun) {
    const countQuery = async (tableSql: string): Promise<number> => {
      const res = await pgDb.execute(sql.raw(`SELECT count(*)::int AS c FROM ${tableSql}`));
      const row = (res.rows?.[0] ?? { c: 0 }) as { c: number };
      return Number(row.c ?? 0);
    };

    const [
      ownerAccounts,
      companySettingsCnt,
      productCategoriesCnt,
      suppliersCnt,
      productsCnt,
      productBatchesCnt,
      customersCnt,
      invoicesCnt,
      invoiceItemsCnt,
      paymentsCnt,
      paymentAllocationsCnt,
      purchasesCnt,
      purchaseItemsCnt,
      stockMovementsCnt,
      expensesCnt,
    ] = await Promise.all([
      countQuery(`users WHERE role IN ('ADMIN', 'OWNER')`),
      countQuery('company_settings'),
      countQuery('product_categories'),
      countQuery('suppliers'),
      countQuery('products'),
      countQuery('product_batches'),
      countQuery('customers'),
      countQuery('invoices'),
      countQuery('invoice_items'),
      countQuery('payments'),
      countQuery('payment_allocations'),
      countQuery('purchases'),
      countQuery('purchase_items'),
      countQuery('stock_movements'),
      countQuery('expenses'),
    ]);

    return {
      mode: 'dry-run',
      includeHistory,
      dbPath: null,
      durationMs: Date.now() - startedAt,
      neonCounts: {
        ownerAccounts,
        companySettings: companySettingsCnt,
        productCategories: productCategoriesCnt,
        suppliers: suppliersCnt,
        products: productsCnt,
        productBatches: productBatchesCnt,
        customers: customersCnt,
        invoices: invoicesCnt,
        invoiceItems: invoiceItemsCnt,
        payments: paymentsCnt,
        paymentAllocations: paymentAllocationsCnt,
        purchases: purchasesCnt,
        purchaseItems: purchaseItemsCnt,
        stockMovements: stockMovementsCnt,
        expenses: expensesCnt,
      },
    };
  }

  // Fetch master data from Neon (strictly SELECT)
  const [
    ownerRows,
    settingsRows,
    categoryRows,
    supplierRows,
    productRows,
    batchRows,
    customerRows,
  ] = await Promise.all([
    pgDb.select().from(users).where(inArray(users.role, ['ADMIN', 'OWNER'])),
    pgDb.select().from(companySettings),
    pgDb.select().from(productCategories),
    pgDb.select().from(suppliers),
    pgDb.select().from(products),
    pgDb.select().from(productBatches),
    pgDb.select().from(customers),
  ]);

  let invoiceRows: (typeof invoices.$inferSelect)[] = [];
  let invoiceItemRows: (typeof invoiceItems.$inferSelect)[] = [];
  let paymentRows: (typeof payments.$inferSelect)[] = [];
  let allocationRows: (typeof paymentAllocations.$inferSelect)[] = [];
  let purchaseRows: (typeof purchases.$inferSelect)[] = [];
  let purchaseItemRows: (typeof purchaseItems.$inferSelect)[] = [];
  let movementRows: (typeof stockMovements.$inferSelect)[] = [];
  let expenseRows: (typeof expenses.$inferSelect)[] = [];

  if (includeHistory) {
    [
      invoiceRows,
      invoiceItemRows,
      paymentRows,
      allocationRows,
      purchaseRows,
      purchaseItemRows,
      movementRows,
      expenseRows,
    ] = await Promise.all([
      pgDb.select().from(invoices),
      pgDb.select().from(invoiceItems),
      pgDb.select().from(payments),
      pgDb.select().from(paymentAllocations),
      pgDb.select().from(purchases),
      pgDb.select().from(purchaseItems),
      pgDb.select().from(stockMovements),
      pgDb.select().from(expenses),
    ]);
  }

  const { sqlite, dbPath } = openOfflineDb(options.dbPath);
  const nowIso = new Date().toISOString();

  const applySnapshot = sqlite.transaction(() => {
    const upsertUser = sqlite.prepare(`
      INSERT INTO users (
        id, full_name, email, password_hash, role, is_active,
        last_login_at, password_changed_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        full_name = excluded.full_name,
        email = excluded.email,
        password_hash = excluded.password_hash,
        role = excluded.role,
        is_active = excluded.is_active,
        last_login_at = excluded.last_login_at,
        password_changed_at = excluded.password_changed_at,
        updated_at = excluded.updated_at
    `);
    for (const u of ownerRows) {
      upsertUser.run(
        u.id,
        u.fullName,
        u.email,
        u.passwordHash,
        u.role,
        toBoolInt(u.isActive),
        toIso(u.lastLoginAt),
        toIso(u.passwordChangedAt),
        toIsoRequired(u.createdAt),
        toIsoRequired(u.updatedAt)
      );
    }

    const upsertSettings = sqlite.prepare(`
      INSERT INTO company_settings (
        id, company_name, tagline, partner_brand, owner_name, business_category,
        address_line_1, city, district, state, state_code, pincode, country,
        phone_primary, phone_secondary, email_primary, email_secondary,
        gstin, msme_number, logo_url, partner_logo_url,
        bank_name, bank_branch, bank_account_number, bank_ifsc, bank_account_holder, upi_id,
        invoice_prefix, invoice_number_format, next_invoice_sequence, next_receipt_sequence,
        default_payment_terms, default_gst_rate, default_low_stock_threshold,
        invoice_declaration, invoice_terms, available_units_json, gst_rates_json,
        created_at, updated_at
      ) VALUES (
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?
      )
      ON CONFLICT(id) DO UPDATE SET
        company_name = excluded.company_name,
        tagline = excluded.tagline,
        partner_brand = excluded.partner_brand,
        owner_name = excluded.owner_name,
        business_category = excluded.business_category,
        address_line_1 = excluded.address_line_1,
        city = excluded.city,
        district = excluded.district,
        state = excluded.state,
        state_code = excluded.state_code,
        pincode = excluded.pincode,
        country = excluded.country,
        phone_primary = excluded.phone_primary,
        phone_secondary = excluded.phone_secondary,
        email_primary = excluded.email_primary,
        email_secondary = excluded.email_secondary,
        gstin = excluded.gstin,
        msme_number = excluded.msme_number,
        logo_url = excluded.logo_url,
        partner_logo_url = excluded.partner_logo_url,
        bank_name = excluded.bank_name,
        bank_branch = excluded.bank_branch,
        bank_account_number = excluded.bank_account_number,
        bank_ifsc = excluded.bank_ifsc,
        bank_account_holder = excluded.bank_account_holder,
        upi_id = excluded.upi_id,
        invoice_prefix = excluded.invoice_prefix,
        invoice_number_format = excluded.invoice_number_format,
        next_invoice_sequence = excluded.next_invoice_sequence,
        next_receipt_sequence = excluded.next_receipt_sequence,
        default_payment_terms = excluded.default_payment_terms,
        default_gst_rate = excluded.default_gst_rate,
        default_low_stock_threshold = excluded.default_low_stock_threshold,
        invoice_declaration = excluded.invoice_declaration,
        invoice_terms = excluded.invoice_terms,
        available_units_json = excluded.available_units_json,
        gst_rates_json = excluded.gst_rates_json,
        updated_at = excluded.updated_at
    `);
    for (const s of settingsRows) {
      upsertSettings.run(
        s.id,
        s.companyName,
        s.tagline,
        s.partnerBrand,
        s.ownerName,
        s.businessCategory,
        s.addressLine1,
        s.city,
        s.district,
        s.state,
        s.stateCode,
        s.pincode,
        s.country,
        s.phonePrimary,
        s.phoneSecondary ?? null,
        s.emailPrimary,
        s.emailSecondary ?? null,
        s.gstin,
        s.msmeNumber,
        s.logoUrl ?? null,
        s.partnerLogoUrl ?? null,
        s.bankName ?? null,
        s.bankBranch ?? null,
        s.bankAccountNumber ?? null,
        s.bankIfsc ?? null,
        s.bankAccountHolder ?? null,
        s.upiId ?? null,
        s.invoicePrefix,
        s.invoiceNumberFormat,
        s.nextInvoiceSequence,
        s.nextReceiptSequence,
        s.defaultPaymentTerms,
        String(s.defaultGstRate),
        s.defaultLowStockThreshold,
        s.invoiceDeclaration,
        s.invoiceTerms,
        JSON.stringify(s.availableUnits ?? ['Nos', 'Pcs', 'Set', 'Box', 'Pair', 'Pack']),
        JSON.stringify(s.gstRates ?? [0, 5, 12, 18, 28]),
        toIsoRequired(s.createdAt),
        toIsoRequired(s.updatedAt)
      );
    }

    const upsertCategory = sqlite.prepare(`
      INSERT INTO product_categories (id, name, description, is_active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        description = excluded.description,
        is_active = excluded.is_active,
        updated_at = excluded.updated_at
    `);
    for (const c of categoryRows) {
      upsertCategory.run(
        c.id,
        c.name,
        c.description ?? null,
        toBoolInt(c.isActive),
        toIsoRequired(c.createdAt),
        toIsoRequired(c.updatedAt)
      );
    }

    const upsertSupplier = sqlite.prepare(`
      INSERT INTO suppliers (
        id, name, contact_person, phone, email, address, state, state_code,
        gstin, notes, is_active, sync_status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SYNCED', ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        contact_person = excluded.contact_person,
        phone = excluded.phone,
        email = excluded.email,
        address = excluded.address,
        state = excluded.state,
        state_code = excluded.state_code,
        gstin = excluded.gstin,
        notes = excluded.notes,
        is_active = excluded.is_active,
        sync_status = 'SYNCED',
        updated_at = excluded.updated_at
      WHERE suppliers.sync_status != 'PENDING'
    `);
    for (const sup of supplierRows) {
      upsertSupplier.run(
        sup.id,
        sup.name,
        sup.contactPerson ?? null,
        sup.phone ?? null,
        sup.email ?? null,
        sup.address ?? null,
        sup.state ?? 'Andhra Pradesh',
        sup.stateCode ?? '37',
        sup.gstin ?? null,
        sup.notes ?? null,
        toBoolInt(sup.isActive),
        toIsoRequired(sup.createdAt),
        toIsoRequired(sup.updatedAt)
      );
    }

    const upsertProduct = sqlite.prepare(`
      INSERT INTO products (
        id, name, category_id, description, hsn_sac_code, part_number,
        product_size, diameter, length, material, unit,
        purchase_price, selling_price, gst_rate,
        opening_stock, current_stock, minimum_stock_level,
        default_supplier_id, is_active, sync_status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SYNCED', ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        category_id = excluded.category_id,
        description = excluded.description,
        hsn_sac_code = excluded.hsn_sac_code,
        part_number = excluded.part_number,
        product_size = excluded.product_size,
        diameter = excluded.diameter,
        length = excluded.length,
        material = excluded.material,
        unit = excluded.unit,
        purchase_price = excluded.purchase_price,
        selling_price = excluded.selling_price,
        gst_rate = excluded.gst_rate,
        opening_stock = excluded.opening_stock,
        current_stock = excluded.current_stock,
        minimum_stock_level = excluded.minimum_stock_level,
        default_supplier_id = excluded.default_supplier_id,
        is_active = excluded.is_active,
        sync_status = 'SYNCED',
        updated_at = excluded.updated_at
      WHERE products.sync_status != 'PENDING'
    `);
    for (const p of productRows) {
      upsertProduct.run(
        p.id,
        p.name,
        p.categoryId ?? null,
        p.description ?? null,
        p.hsnSacCode,
        p.partNumber,
        p.productSize ?? null,
        p.diameter ?? null,
        p.length ?? null,
        p.material ?? null,
        p.unit,
        String(p.purchasePrice),
        String(p.sellingPrice),
        String(p.gstRate),
        p.openingStock,
        p.currentStock,
        p.minimumStockLevel,
        p.defaultSupplierId ?? null,
        toBoolInt(p.isActive),
        toIsoRequired(p.createdAt),
        toIsoRequired(p.updatedAt)
      );
    }

    const upsertBatch = sqlite.prepare(`
      INSERT INTO product_batches (
        id, product_id, batch_number, supplier_id,
        purchase_price, selling_price, opening_quantity, current_quantity,
        manufacturing_date, expiry_date, notes, sync_status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SYNCED', ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        product_id = excluded.product_id,
        batch_number = excluded.batch_number,
        supplier_id = excluded.supplier_id,
        purchase_price = excluded.purchase_price,
        selling_price = excluded.selling_price,
        opening_quantity = excluded.opening_quantity,
        current_quantity = excluded.current_quantity,
        manufacturing_date = excluded.manufacturing_date,
        expiry_date = excluded.expiry_date,
        notes = excluded.notes,
        sync_status = 'SYNCED',
        updated_at = excluded.updated_at
      WHERE product_batches.sync_status != 'PENDING'
    `);
    for (const b of batchRows) {
      upsertBatch.run(
        b.id,
        b.productId,
        b.batchNumber,
        b.supplierId ?? null,
        String(b.purchasePrice),
        String(b.sellingPrice),
        b.openingQuantity,
        b.currentQuantity,
        b.manufacturingDate ?? null,
        b.expiryDate ?? null,
        b.notes ?? null,
        toIsoRequired(b.createdAt),
        toIsoRequired(b.updatedAt)
      );
    }

    const upsertCustomer = sqlite.prepare(`
      INSERT INTO customers (
        id, customer_name, hospital_name, doctor_name, contact_person,
        mobile_number, email, billing_address, shipping_address, gstin,
        state, state_code, opening_balance, outstanding_balance, notes,
        is_active, sync_status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SYNCED', ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        customer_name = excluded.customer_name,
        hospital_name = excluded.hospital_name,
        doctor_name = excluded.doctor_name,
        contact_person = excluded.contact_person,
        mobile_number = excluded.mobile_number,
        email = excluded.email,
        billing_address = excluded.billing_address,
        shipping_address = excluded.shipping_address,
        gstin = excluded.gstin,
        state = excluded.state,
        state_code = excluded.state_code,
        opening_balance = excluded.opening_balance,
        outstanding_balance = excluded.outstanding_balance,
        notes = excluded.notes,
        is_active = excluded.is_active,
        sync_status = 'SYNCED',
        updated_at = excluded.updated_at
      WHERE customers.sync_status != 'PENDING'
    `);
    for (const c of customerRows) {
      upsertCustomer.run(
        c.id,
        c.customerName,
        c.hospitalName ?? null,
        c.doctorName ?? null,
        c.contactPerson ?? null,
        c.mobileNumber ?? null,
        c.email ?? null,
        c.billingAddress ?? null,
        c.shippingAddress ?? null,
        c.gstin ?? null,
        c.state,
        c.stateCode,
        String(c.openingBalance),
        String(c.outstandingBalance),
        c.notes ?? null,
        toBoolInt(c.isActive),
        toIsoRequired(c.createdAt),
        toIsoRequired(c.updatedAt)
      );
    }

    if (includeHistory) {
      const upsertInvoice = sqlite.prepare(`
        INSERT INTO invoices (
          id, invoice_number, invoice_type, reference_invoice_id, status, payment_status,
          invoice_date, due_date, delivery_note_number, reference_number, reference_date,
          buyers_order_number, buyers_order_date, dispatch_doc_number, dispatch_through,
          destination, terms_of_delivery, payment_terms, customer_id,
          buyer_name, hospital_name, doctor_name, buyer_phone, buyer_email, buyer_gstin,
          billing_address, shipping_address, place_of_supply_state, place_of_supply_state_code,
          tax_type, subtotal, total_discount, taxable_amount, cgst_amount, sgst_amount,
          igst_amount, total_tax, round_off, grand_total, paid_amount, balance_due,
          amount_in_words, notes, finalized_at, cancelled_at, cancellation_reason,
          created_by, remote_id, sync_status, created_at, updated_at
        ) VALUES (
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, 'SYNCED', ?, ?
        )
        ON CONFLICT(id) DO UPDATE SET
          status = excluded.status,
          payment_status = excluded.payment_status,
          paid_amount = excluded.paid_amount,
          balance_due = excluded.balance_due,
          finalized_at = excluded.finalized_at,
          cancelled_at = excluded.cancelled_at,
          cancellation_reason = excluded.cancellation_reason,
          remote_id = excluded.remote_id,
          sync_status = 'SYNCED',
          updated_at = excluded.updated_at
        WHERE invoices.sync_status != 'PENDING'
      `);
      for (const inv of invoiceRows) {
        upsertInvoice.run(
          inv.id,
          inv.invoiceNumber,
          inv.invoiceType,
          inv.referenceInvoiceId ?? null,
          inv.status,
          inv.paymentStatus,
          inv.invoiceDate,
          inv.dueDate ?? null,
          inv.deliveryNoteNumber ?? null,
          inv.referenceNumber ?? null,
          inv.referenceDate ?? null,
          inv.buyersOrderNumber ?? null,
          inv.buyersOrderDate ?? null,
          inv.dispatchDocNumber ?? null,
          inv.dispatchThrough ?? null,
          inv.destination ?? null,
          inv.termsOfDelivery ?? null,
          inv.paymentTerms ?? null,
          inv.customerId ?? null,
          inv.buyerName,
          inv.hospitalName ?? null,
          inv.doctorName ?? null,
          inv.buyerPhone ?? null,
          inv.buyerEmail ?? null,
          inv.buyerGstin ?? null,
          inv.billingAddress ?? null,
          inv.shippingAddress ?? null,
          inv.placeOfSupplyState,
          inv.placeOfSupplyStateCode,
          inv.taxType,
          String(inv.subtotal),
          String(inv.totalDiscount),
          String(inv.taxableAmount),
          String(inv.cgstAmount),
          String(inv.sgstAmount),
          String(inv.igstAmount),
          String(inv.totalTax),
          String(inv.roundOff),
          String(inv.grandTotal),
          String(inv.paidAmount),
          String(inv.balanceDue),
          inv.amountInWords ?? null,
          inv.notes ?? null,
          toIso(inv.finalizedAt),
          toIso(inv.cancelledAt),
          inv.cancellationReason ?? null,
          inv.createdBy ?? null,
          inv.id,
          toIsoRequired(inv.createdAt),
          toIsoRequired(inv.updatedAt)
        );
      }

      const upsertInvoiceItem = sqlite.prepare(`
        INSERT OR IGNORE INTO invoice_items (
          id, invoice_id, serial_number, product_id, batch_id, product_name, description,
          hsn_sac_code, part_number, product_size, batch_number, unit, quantity, rate,
          purchase_cost_snapshot, discount_percent, discount_amount, taxable_amount,
          gst_rate, cgst_rate, cgst_amount, sgst_rate, sgst_amount, igst_rate, igst_amount,
          total_amount, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const it of invoiceItemRows) {
        upsertInvoiceItem.run(
          it.id,
          it.invoiceId,
          it.serialNumber,
          it.productId ?? null,
          it.batchId ?? null,
          it.productName,
          it.description ?? null,
          it.hsnSacCode,
          it.partNumber ?? null,
          it.productSize ?? null,
          it.batchNumber ?? null,
          it.unit,
          it.quantity,
          String(it.rate),
          String(it.purchaseCostSnapshot),
          String(it.discountPercent),
          String(it.discountAmount),
          String(it.taxableAmount),
          String(it.gstRate),
          String(it.cgstRate),
          String(it.cgstAmount),
          String(it.sgstRate),
          String(it.sgstAmount),
          String(it.igstRate),
          String(it.igstAmount),
          String(it.totalAmount),
          toIsoRequired(it.createdAt)
        );
      }

      const upsertPayment = sqlite.prepare(`
        INSERT INTO payments (
          id, receipt_number, customer_id, payment_date, amount, unallocated_amount,
          payment_method, reference_number, remarks, status, idempotency_key,
          remote_id, sync_status, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SYNCED', ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          unallocated_amount = excluded.unallocated_amount,
          status = excluded.status,
          remarks = excluded.remarks,
          sync_status = 'SYNCED',
          updated_at = excluded.updated_at
        WHERE payments.sync_status != 'PENDING'
      `);
      for (const pay of paymentRows) {
        upsertPayment.run(
          pay.id,
          pay.receiptNumber,
          pay.customerId,
          pay.paymentDate,
          String(pay.amount),
          String(pay.unallocatedAmount),
          pay.paymentMethod,
          pay.referenceNumber ?? null,
          pay.remarks ?? null,
          pay.status,
          pay.idempotencyKey ?? null,
          pay.id,
          pay.createdBy ?? null,
          toIsoRequired(pay.createdAt),
          toIsoRequired(pay.updatedAt)
        );
      }

      const upsertAlloc = sqlite.prepare(`
        INSERT OR IGNORE INTO payment_allocations (id, payment_id, invoice_id, allocated_amount, created_at)
        VALUES (?, ?, ?, ?, ?)
      `);
      for (const al of allocationRows) {
        upsertAlloc.run(
          al.id,
          al.paymentId,
          al.invoiceId,
          String(al.allocatedAmount),
          toIsoRequired(al.createdAt)
        );
      }

      const upsertPurchase = sqlite.prepare(`
        INSERT OR IGNORE INTO purchases (
          id, purchase_invoice_number, supplier_id, purchase_date, status, payment_status,
          tax_type, subtotal, taxable_amount, cgst_amount, sgst_amount, igst_amount,
          total_tax, grand_total, paid_amount, notes, sync_status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SYNCED', ?, ?)
      `);
      for (const pu of purchaseRows) {
        upsertPurchase.run(
          pu.id,
          pu.purchaseInvoiceNumber,
          pu.supplierId,
          pu.purchaseDate,
          pu.status,
          pu.paymentStatus,
          pu.taxType,
          String(pu.subtotal),
          String(pu.taxableAmount),
          String(pu.cgstAmount),
          String(pu.sgstAmount),
          String(pu.igstAmount),
          String(pu.totalTax),
          String(pu.grandTotal),
          String(pu.paidAmount),
          pu.notes ?? null,
          toIsoRequired(pu.createdAt),
          toIsoRequired(pu.updatedAt)
        );
      }

      const upsertPurchaseItem = sqlite.prepare(`
        INSERT OR IGNORE INTO purchase_items (
          id, purchase_id, product_id, batch_id, batch_number, expiry_date,
          quantity, purchase_price, gst_rate, taxable_amount, tax_amount, total_amount, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const pi of purchaseItemRows) {
        upsertPurchaseItem.run(
          pi.id,
          pi.purchaseId,
          pi.productId,
          pi.batchId ?? null,
          pi.batchNumber,
          pi.expiryDate ?? null,
          pi.quantity,
          String(pi.purchasePrice),
          String(pi.gstRate),
          String(pi.taxableAmount),
          String(pi.taxAmount),
          String(pi.totalAmount),
          toIsoRequired(pi.createdAt)
        );
      }

      const upsertMovement = sqlite.prepare(`
        INSERT OR IGNORE INTO stock_movements (
          id, product_id, batch_id, movement_type, quantity_change, previous_stock, new_stock,
          reference_type, reference_id, reason, allow_negative_override, sync_status, created_by, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SYNCED', ?, ?)
      `);
      for (const m of movementRows) {
        upsertMovement.run(
          m.id,
          m.productId,
          m.batchId ?? null,
          m.movementType,
          m.quantityChange,
          m.previousStock,
          m.newStock,
          m.referenceType ?? null,
          m.referenceId ?? null,
          m.reason,
          toBoolInt(m.allowNegativeOverride),
          m.createdBy ?? null,
          toIsoRequired(m.createdAt)
        );
      }

      const upsertExpense = sqlite.prepare(`
        INSERT OR IGNORE INTO expenses (
          id, expense_date, category, description, amount, payment_method,
          reference_number, sync_status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'SYNCED', ?, ?)
      `);
      for (const ex of expenseRows) {
        upsertExpense.run(
          ex.id,
          ex.expenseDate,
          ex.category,
          ex.description ?? null,
          String(ex.amount),
          ex.paymentMethod ?? 'CASH',
          ex.referenceNumber ?? null,
          toIsoRequired(ex.createdAt),
          toIsoRequired(ex.updatedAt)
        );
      }
    }

    const setMeta = sqlite.prepare(`
      INSERT INTO sync_meta (key, value, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `);
    setMeta.run('last_neon_pull_at', nowIso, nowIso);
    setMeta.run('last_neon_pull_mode', includeHistory ? 'full_with_history' : 'master_data', nowIso);
    setMeta.run('last_neon_pull_products', String(productRows.length), nowIso);
    setMeta.run('last_neon_pull_batches', String(batchRows.length), nowIso);
    setMeta.run('last_neon_pull_customers', String(customerRows.length), nowIso);
  });

  applySnapshot.immediate();
  const ftsIndexedProducts = rebuildProductsFtsIndex(sqlite);
  const health = checkOfflineDbHealth(dbPath);

  const countPending = (table: string) =>
    (
      sqlite
        .prepare(`SELECT count(*) AS c FROM ${table} WHERE sync_status = 'PENDING'`)
        .get() as { c: number }
    ).c;

  const preservedPendingLocalRecords = {
    customers: countPending('customers'),
    invoices: countPending('invoices'),
    payments: countPending('payments'),
  };

  return {
    mode: 'snapshot',
    includeHistory,
    dbPath,
    durationMs: Date.now() - startedAt,
    neonCounts: {
      ownerAccounts: ownerRows.length,
      companySettings: settingsRows.length,
      productCategories: categoryRows.length,
      suppliers: supplierRows.length,
      products: productRows.length,
      productBatches: batchRows.length,
      customers: customerRows.length,
      ...(includeHistory
        ? {
            invoices: invoiceRows.length,
            invoiceItems: invoiceItemRows.length,
            payments: paymentRows.length,
            paymentAllocations: allocationRows.length,
            purchases: purchaseRows.length,
            purchaseItems: purchaseItemRows.length,
            stockMovements: movementRows.length,
            expenses: expenseRows.length,
          }
        : {}),
    },
    ftsIndexedProducts,
    localDbSizeBytes: health.sizeBytes,
    preservedPendingLocalRecords,
  };
}
