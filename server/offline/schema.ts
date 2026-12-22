import {
  sqliteTable,
  text,
  integer,
  index,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';

// ============================================================================
// SIRI ENTERPRISES — Local Offline SQLite Schema (19 Normalized Tables)
// Mirrors Neon PostgreSQL business schema + offline sync queue & conflict tables.
// Monetary values are stored as exact decimal strings (e.g. "1955.00") matching PG numeric.
// Timestamps are stored as ISO-8601 UTC strings.
// ============================================================================

export const localUsers = sqliteTable(
  'users',
  {
    id: text('id').primaryKey(),
    fullName: text('full_name').notNull(),
    email: text('email').notNull(),
    passwordHash: text('password_hash').notNull(),
    role: text('role').notNull().default('OWNER'),
    isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
    lastLoginAt: text('last_login_at'),
    passwordChangedAt: text('password_changed_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [uniqueIndex('local_users_email_idx').on(t.email)]
);

export const localCompanySettings = sqliteTable('company_settings', {
  id: integer('id').primaryKey(),
  companyName: text('company_name').notNull().default('SIRI ENTERPRISES'),
  tagline: text('tagline').notNull().default('House of Ortho Tools'),
  partnerBrand: text('partner_brand').notNull().default('HARDIK INTERNATIONAL PVT. LTD.'),
  ownerName: text('owner_name').notNull().default('MONAPATI Venkata Narsimha Rao'),
  businessCategory: text('business_category')
    .notNull()
    .default('Orthopaedic Surgical Instruments and Implants Trading'),
  addressLine1: text('address_line_1').notNull(),
  city: text('city').notNull().default('VIJAYAWADA'),
  district: text('district').notNull().default('NTR DISTRICT'),
  state: text('state').notNull().default('Andhra Pradesh'),
  stateCode: text('state_code').notNull().default('37'),
  pincode: text('pincode').notNull().default('520011'),
  country: text('country').notNull().default('INDIA'),
  phonePrimary: text('phone_primary').notNull().default('+91 96187 04997'),
  phoneSecondary: text('phone_secondary'),
  emailPrimary: text('email_primary').notNull().default('Sirienterprises4997@gmail.com'),
  emailSecondary: text('email_secondary'),
  gstin: text('gstin').notNull().default('37BETPM3591J1ZP'),
  msmeNumber: text('msme_number').notNull().default('Udyam-AP-06-0021160'),
  logoUrl: text('logo_url'),
  partnerLogoUrl: text('partner_logo_url'),
  bankName: text('bank_name'),
  bankBranch: text('bank_branch'),
  bankAccountNumber: text('bank_account_number'),
  bankIfsc: text('bank_ifsc'),
  bankAccountHolder: text('bank_account_holder'),
  upiId: text('upi_id'),
  invoicePrefix: text('invoice_prefix').notNull().default('SE'),
  invoiceNumberFormat: text('invoice_number_format').notNull().default('SE/{FY}/{SEQ}'),
  nextInvoiceSequence: integer('next_invoice_sequence').notNull().default(1),
  nextReceiptSequence: integer('next_receipt_sequence').notNull().default(1),
  defaultPaymentTerms: text('default_payment_terms').notNull().default('30 Days'),
  defaultGstRate: text('default_gst_rate').notNull().default('5.00'),
  defaultLowStockThreshold: integer('default_low_stock_threshold').notNull().default(10),
  invoiceDeclaration: text('invoice_declaration').notNull(),
  invoiceTerms: text('invoice_terms').notNull(),
  availableUnitsJson: text('available_units_json').notNull().default('["Nos","Pcs","Set","Box","Pair","Pack"]'),
  gstRatesJson: text('gst_rates_json').notNull().default('[0,5,12,18,28]'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const localProductCategories = sqliteTable(
  'product_categories',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    description: text('description'),
    isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [uniqueIndex('local_product_categories_name_idx').on(t.name)]
);

export const localSuppliers = sqliteTable(
  'suppliers',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    contactPerson: text('contact_person'),
    phone: text('phone'),
    email: text('email'),
    address: text('address'),
    state: text('state').default('Andhra Pradesh'),
    stateCode: text('state_code').default('37'),
    gstin: text('gstin'),
    notes: text('notes'),
    isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
    syncStatus: text('sync_status').notNull().default('SYNCED'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [index('local_suppliers_name_idx').on(t.name)]
);

export const localProducts = sqliteTable(
  'products',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    categoryId: text('category_id').references(() => localProductCategories.id, {
      onDelete: 'set null',
    }),
    description: text('description'),
    hsnSacCode: text('hsn_sac_code').notNull(),
    partNumber: text('part_number').notNull(),
    productSize: text('product_size'),
    diameter: text('diameter'),
    length: text('length'),
    material: text('material'),
    unit: text('unit').notNull().default('Nos'),
    purchasePrice: text('purchase_price').notNull().default('0.00'),
    sellingPrice: text('selling_price').notNull().default('0.00'),
    gstRate: text('gst_rate').notNull().default('5.00'),
    openingStock: integer('opening_stock').notNull().default(0),
    currentStock: integer('current_stock').notNull().default(0),
    minimumStockLevel: integer('minimum_stock_level').notNull().default(5),
    defaultSupplierId: text('default_supplier_id').references(() => localSuppliers.id, {
      onDelete: 'set null',
    }),
    isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
    syncStatus: text('sync_status').notNull().default('SYNCED'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [
    index('local_products_name_idx').on(t.name),
    index('local_products_part_idx').on(t.partNumber),
    index('local_products_cat_idx').on(t.categoryId),
    index('local_products_active_stock_idx').on(t.isActive, t.currentStock),
    uniqueIndex('local_products_part_size_idx').on(t.partNumber, sql`COALESCE(${t.productSize}, '')`),
  ]
);

export const localProductBatches = sqliteTable(
  'product_batches',
  {
    id: text('id').primaryKey(),
    productId: text('product_id')
      .notNull()
      .references(() => localProducts.id, { onDelete: 'cascade' }),
    batchNumber: text('batch_number').notNull(),
    supplierId: text('supplier_id').references(() => localSuppliers.id, {
      onDelete: 'set null',
    }),
    purchasePrice: text('purchase_price').notNull().default('0.00'),
    sellingPrice: text('selling_price').notNull().default('0.00'),
    openingQuantity: integer('opening_quantity').notNull().default(0),
    currentQuantity: integer('current_quantity').notNull().default(0),
    manufacturingDate: text('manufacturing_date'),
    expiryDate: text('expiry_date'),
    notes: text('notes'),
    syncStatus: text('sync_status').notNull().default('SYNCED'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('local_batches_product_batch_idx').on(t.productId, t.batchNumber),
    index('local_batches_number_idx').on(t.batchNumber),
    index('local_batches_product_idx').on(t.productId),
  ]
);

export const localCustomers = sqliteTable(
  'customers',
  {
    id: text('id').primaryKey(),
    customerName: text('customer_name').notNull(),
    hospitalName: text('hospital_name'),
    doctorName: text('doctor_name'),
    contactPerson: text('contact_person'),
    mobileNumber: text('mobile_number'),
    email: text('email'),
    billingAddress: text('billing_address'),
    shippingAddress: text('shipping_address'),
    gstin: text('gstin'),
    state: text('state').notNull().default('Andhra Pradesh'),
    stateCode: text('state_code').notNull().default('37'),
    openingBalance: text('opening_balance').notNull().default('0.00'),
    outstandingBalance: text('outstanding_balance').notNull().default('0.00'),
    notes: text('notes'),
    isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
    clientTxId: text('client_tx_id'),
    syncStatus: text('sync_status').notNull().default('SYNCED'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [
    index('local_customers_name_idx').on(t.customerName),
    index('local_customers_mobile_idx').on(t.mobileNumber),
    index('local_customers_sync_idx').on(t.syncStatus),
  ]
);

export const localInvoices = sqliteTable(
  'invoices',
  {
    id: text('id').primaryKey(),
    invoiceNumber: text('invoice_number').notNull(),
    invoiceType: text('invoice_type').notNull().default('TAX_INVOICE'),
    referenceInvoiceId: text('reference_invoice_id'),
    status: text('status').notNull().default('DRAFT'),
    paymentStatus: text('payment_status').notNull().default('UNPAID'),
    invoiceDate: text('invoice_date').notNull(),
    dueDate: text('due_date'),
    deliveryNoteNumber: text('delivery_note_number'),
    referenceNumber: text('reference_number'),
    referenceDate: text('reference_date'),
    buyersOrderNumber: text('buyers_order_number'),
    buyersOrderDate: text('buyers_order_date'),
    dispatchDocNumber: text('dispatch_doc_number'),
    dispatchThrough: text('dispatch_through'),
    destination: text('destination'),
    termsOfDelivery: text('terms_of_delivery'),
    paymentTerms: text('payment_terms'),
    customerId: text('customer_id').references(() => localCustomers.id, {
      onDelete: 'set null',
    }),
    buyerName: text('buyer_name').notNull(),
    hospitalName: text('hospital_name'),
    doctorName: text('doctor_name'),
    buyerPhone: text('buyer_phone'),
    buyerEmail: text('buyer_email'),
    buyerGstin: text('buyer_gstin'),
    billingAddress: text('billing_address'),
    shippingAddress: text('shipping_address'),
    placeOfSupplyState: text('place_of_supply_state').notNull().default('Andhra Pradesh'),
    placeOfSupplyStateCode: text('place_of_supply_state_code').notNull().default('37'),
    taxType: text('tax_type').notNull().default('INTRA_STATE'),
    subtotal: text('subtotal').notNull().default('0.00'),
    totalDiscount: text('total_discount').notNull().default('0.00'),
    taxableAmount: text('taxable_amount').notNull().default('0.00'),
    cgstAmount: text('cgst_amount').notNull().default('0.00'),
    sgstAmount: text('sgst_amount').notNull().default('0.00'),
    igstAmount: text('igst_amount').notNull().default('0.00'),
    totalTax: text('total_tax').notNull().default('0.00'),
    roundOff: text('round_off').notNull().default('0.00'),
    grandTotal: text('grand_total').notNull().default('0.00'),
    paidAmount: text('paid_amount').notNull().default('0.00'),
    balanceDue: text('balance_due').notNull().default('0.00'),
    amountInWords: text('amount_in_words'),
    notes: text('notes'),
    finalizedAt: text('finalized_at'),
    cancelledAt: text('cancelled_at'),
    cancellationReason: text('cancellation_reason'),
    createdBy: text('created_by'),
    // Offline sync tracking
    clientTxId: text('client_tx_id'),
    remoteId: text('remote_id'),
    syncStatus: text('sync_status').notNull().default('SYNCED'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('local_invoices_number_idx').on(t.invoiceNumber),
    uniqueIndex('local_invoices_client_tx_idx').on(t.clientTxId),
    index('local_invoices_date_idx').on(t.invoiceDate),
    index('local_invoices_customer_idx').on(t.customerId),
    index('local_invoices_status_idx').on(t.status),
    index('local_invoices_sync_idx').on(t.syncStatus),
  ]
);

export const localInvoiceItems = sqliteTable(
  'invoice_items',
  {
    id: text('id').primaryKey(),
    invoiceId: text('invoice_id')
      .notNull()
      .references(() => localInvoices.id, { onDelete: 'cascade' }),
    serialNumber: integer('serial_number').notNull(),
    productId: text('product_id').references(() => localProducts.id, { onDelete: 'set null' }),
    batchId: text('batch_id').references(() => localProductBatches.id, { onDelete: 'set null' }),
    productName: text('product_name').notNull(),
    description: text('description'),
    hsnSacCode: text('hsn_sac_code').notNull(),
    partNumber: text('part_number'),
    productSize: text('product_size'),
    batchNumber: text('batch_number'),
    unit: text('unit').notNull().default('Nos'),
    quantity: integer('quantity').notNull(),
    rate: text('rate').notNull(),
    purchaseCostSnapshot: text('purchase_cost_snapshot').notNull().default('0.00'),
    discountPercent: text('discount_percent').notNull().default('0.00'),
    discountAmount: text('discount_amount').notNull().default('0.00'),
    taxableAmount: text('taxable_amount').notNull(),
    gstRate: text('gst_rate').notNull(),
    cgstRate: text('cgst_rate').notNull().default('0.00'),
    cgstAmount: text('cgst_amount').notNull().default('0.00'),
    sgstRate: text('sgst_rate').notNull().default('0.00'),
    sgstAmount: text('sgst_amount').notNull().default('0.00'),
    igstRate: text('igst_rate').notNull().default('0.00'),
    igstAmount: text('igst_amount').notNull().default('0.00'),
    totalAmount: text('total_amount').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (t) => [
    index('local_invoice_items_invoice_idx').on(t.invoiceId),
    index('local_invoice_items_product_idx').on(t.productId),
  ]
);

export const localPurchases = sqliteTable(
  'purchases',
  {
    id: text('id').primaryKey(),
    purchaseInvoiceNumber: text('purchase_invoice_number').notNull(),
    supplierId: text('supplier_id')
      .notNull()
      .references(() => localSuppliers.id, { onDelete: 'restrict' }),
    purchaseDate: text('purchase_date').notNull(),
    status: text('status').notNull().default('CONFIRMED'),
    paymentStatus: text('payment_status').notNull().default('UNPAID'),
    taxType: text('tax_type').notNull().default('INTRA_STATE'),
    subtotal: text('subtotal').notNull().default('0.00'),
    taxableAmount: text('taxable_amount').notNull().default('0.00'),
    cgstAmount: text('cgst_amount').notNull().default('0.00'),
    sgstAmount: text('sgst_amount').notNull().default('0.00'),
    igstAmount: text('igst_amount').notNull().default('0.00'),
    totalTax: text('total_tax').notNull().default('0.00'),
    grandTotal: text('grand_total').notNull().default('0.00'),
    paidAmount: text('paid_amount').notNull().default('0.00'),
    notes: text('notes'),
    syncStatus: text('sync_status').notNull().default('SYNCED'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('local_purchases_supplier_inv_idx').on(t.supplierId, t.purchaseInvoiceNumber),
    index('local_purchases_date_idx').on(t.purchaseDate),
  ]
);

export const localPurchaseItems = sqliteTable(
  'purchase_items',
  {
    id: text('id').primaryKey(),
    purchaseId: text('purchase_id')
      .notNull()
      .references(() => localPurchases.id, { onDelete: 'cascade' }),
    productId: text('product_id')
      .notNull()
      .references(() => localProducts.id, { onDelete: 'restrict' }),
    batchId: text('batch_id').references(() => localProductBatches.id, { onDelete: 'set null' }),
    batchNumber: text('batch_number').notNull(),
    expiryDate: text('expiry_date'),
    quantity: integer('quantity').notNull(),
    purchasePrice: text('purchase_price').notNull(),
    gstRate: text('gst_rate').notNull(),
    taxableAmount: text('taxable_amount').notNull(),
    taxAmount: text('tax_amount').notNull(),
    totalAmount: text('total_amount').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (t) => [index('local_purchase_items_purchase_idx').on(t.purchaseId)]
);

export const localPayments = sqliteTable(
  'payments',
  {
    id: text('id').primaryKey(),
    receiptNumber: text('receipt_number').notNull(),
    customerId: text('customer_id')
      .notNull()
      .references(() => localCustomers.id, { onDelete: 'restrict' }),
    paymentDate: text('payment_date').notNull(),
    amount: text('amount').notNull(),
    unallocatedAmount: text('unallocated_amount').notNull().default('0.00'),
    paymentMethod: text('payment_method').notNull(),
    referenceNumber: text('reference_number'),
    remarks: text('remarks'),
    status: text('status').notNull().default('COMPLETED'),
    idempotencyKey: text('idempotency_key'),
    clientTxId: text('client_tx_id'),
    remoteId: text('remote_id'),
    syncStatus: text('sync_status').notNull().default('SYNCED'),
    createdBy: text('created_by'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('local_payments_receipt_idx').on(t.receiptNumber),
    uniqueIndex('local_payments_idempotency_idx').on(t.idempotencyKey),
    uniqueIndex('local_payments_client_tx_idx').on(t.clientTxId),
    index('local_payments_customer_idx').on(t.customerId),
    index('local_payments_date_idx').on(t.paymentDate),
    index('local_payments_sync_idx').on(t.syncStatus),
  ]
);

export const localPaymentAllocations = sqliteTable(
  'payment_allocations',
  {
    id: text('id').primaryKey(),
    paymentId: text('payment_id')
      .notNull()
      .references(() => localPayments.id, { onDelete: 'cascade' }),
    invoiceId: text('invoice_id')
      .notNull()
      .references(() => localInvoices.id, { onDelete: 'restrict' }),
    allocatedAmount: text('allocated_amount').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('local_alloc_payment_invoice_idx').on(t.paymentId, t.invoiceId),
    index('local_alloc_invoice_idx').on(t.invoiceId),
  ]
);

export const localStockMovements = sqliteTable(
  'stock_movements',
  {
    id: text('id').primaryKey(),
    productId: text('product_id')
      .notNull()
      .references(() => localProducts.id, { onDelete: 'restrict' }),
    batchId: text('batch_id').references(() => localProductBatches.id, { onDelete: 'set null' }),
    movementType: text('movement_type').notNull(),
    quantityChange: integer('quantity_change').notNull(),
    previousStock: integer('previous_stock').notNull(),
    newStock: integer('new_stock').notNull(),
    referenceType: text('reference_type'),
    referenceId: text('reference_id'),
    reason: text('reason').notNull(),
    allowNegativeOverride: integer('allow_negative_override', { mode: 'boolean' })
      .notNull()
      .default(false),
    clientTxId: text('client_tx_id'),
    syncStatus: text('sync_status').notNull().default('SYNCED'),
    createdBy: text('created_by'),
    createdAt: text('created_at').notNull(),
  },
  (t) => [
    index('local_movements_product_idx').on(t.productId),
    index('local_movements_created_idx').on(t.createdAt),
    index('local_movements_sync_idx').on(t.syncStatus),
  ]
);

export const localExpenses = sqliteTable(
  'expenses',
  {
    id: text('id').primaryKey(),
    expenseDate: text('expense_date').notNull(),
    category: text('category').notNull(),
    description: text('description'),
    amount: text('amount').notNull(),
    paymentMethod: text('payment_method').default('CASH'),
    referenceNumber: text('reference_number'),
    syncStatus: text('sync_status').notNull().default('SYNCED'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [index('local_expenses_date_idx').on(t.expenseDate)]
);

export const localAuditLogs = sqliteTable(
  'audit_logs',
  {
    id: text('id').primaryKey(),
    userId: text('user_id'),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id'),
    detailsJson: text('details_json'),
    createdAt: text('created_at').notNull(),
  },
  (t) => [index('local_audit_created_idx').on(t.createdAt)]
);

// ============================================================================
// OFFLINE SYNC ENGINE TABLES (Idempotent Outbox, Conflicts & Sync Metadata)
// ============================================================================

export const syncQueue = sqliteTable(
  'sync_queue',
  {
    id: text('id').primaryKey(),
    clientTxId: text('client_tx_id').notNull(),
    entityType: text('entity_type').notNull(), // CUSTOMER | INVOICE_DRAFT | INVOICE_FINALIZE | PAYMENT | STOCK_ADJUSTMENT
    entityId: text('entity_id').notNull(),
    operation: text('operation').notNull(), // CREATE | UPDATE | FINALIZE
    payloadJson: text('payload_json').notNull(),
    status: text('status').notNull().default('PENDING'), // PENDING | IN_PROGRESS | SYNCED | CONFLICT | FAILED
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    syncedAt: text('synced_at'),
  },
  (t) => [
    uniqueIndex('sync_queue_client_tx_unique_idx').on(t.clientTxId),
    index('sync_queue_status_created_idx').on(t.status, t.createdAt),
  ]
);

export const syncConflicts = sqliteTable(
  'sync_conflicts',
  {
    id: text('id').primaryKey(),
    queueId: text('queue_id').references(() => syncQueue.id, { onDelete: 'cascade' }),
    entityType: text('entity_type').notNull(),
    localId: text('local_id').notNull(),
    remoteId: text('remote_id'),
    conflictReason: text('conflict_reason').notNull(),
    localSnapshotJson: text('local_snapshot_json').notNull(),
    remoteSnapshotJson: text('remote_snapshot_json'),
    resolutionStatus: text('resolution_status').notNull().default('OPEN'), // OPEN | RESOLVED_LOCAL | RESOLVED_REMOTE | DISMISSED
    createdAt: text('created_at').notNull(),
    resolvedAt: text('resolved_at'),
  },
  (t) => [index('sync_conflicts_status_idx').on(t.resolutionStatus)]
);

export const syncMeta = sqliteTable('sync_meta', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: text('updated_at').notNull(),
});
