import {
  pgTable,
  uuid,
  varchar,
  text,
  boolean,
  integer,
  numeric,
  timestamp,
  date,
  serial,
  jsonb,
  index,
  uniqueIndex,
  check,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

// ============================================================================
// 1. USERS (Two-Account Authorized Architecture: 1 ADMIN + 1 Business OWNER)
//    No employee accounts or public registration permitted.
// ============================================================================
export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    fullName: varchar('full_name', { length: 150 })
      .notNull()
      .default('MONAPATI Venkata Narsimha Rao'),
    email: varchar('email', { length: 255 }).notNull(),
    passwordHash: text('password_hash').notNull(),
    role: varchar('role', { length: 20 }).notNull().default('OWNER'),
    isActive: boolean('is_active').notNull().default(true),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    passwordChangedAt: timestamp('password_changed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('users_email_unique_idx').on(table.email),
    // Enforces at most one Business Owner account at the database level
    uniqueIndex('users_single_owner_idx')
      .on(table.role)
      .where(sql`${table.role} = 'OWNER'`),
    // Enforces at most one Administrator account at the database level
    uniqueIndex('users_single_admin_idx')
      .on(table.role)
      .where(sql`${table.role} = 'ADMIN'`),
  ]
);

// ============================================================================
// 2. PASSWORD RESET TOKENS (Secure Forgot Password & Account Recovery)
// ============================================================================
export const passwordResetTokens = pgTable(
  'password_reset_tokens',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: varchar('token_hash', { length: 64 }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    ipAddress: varchar('ip_address', { length: 64 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('password_reset_tokens_hash_idx').on(table.tokenHash),
    index('password_reset_tokens_user_idx').on(table.userId),
  ]
);

// ============================================================================
// 3. COMPANY SETTINGS (SIRI ENTERPRISES — Ortho Tools, NO Drug Licence fields)
// ============================================================================
export const companySettings = pgTable('company_settings', {
  id: serial('id').primaryKey(),
  companyName: varchar('company_name', { length: 200 }).notNull().default('SIRI ENTERPRISES'),
  tagline: varchar('tagline', { length: 200 }).notNull().default('House of Ortho Tools'),
  partnerBrand: varchar('partner_brand', { length: 200 })
    .notNull()
    .default('HARDIK INTERNATIONAL PVT. LTD.'),
  ownerName: varchar('owner_name', { length: 200 })
    .notNull()
    .default('MONAPATI Venkata Narsimha Rao'),
  businessCategory: varchar('business_category', { length: 255 })
    .notNull()
    .default('Orthopaedic Surgical Instruments and Implants Trading'),
  addressLine1: text('address_line_1').notNull(),
  city: varchar('city', { length: 100 }).notNull().default('VIJAYAWADA'),
  district: varchar('district', { length: 100 }).notNull().default('NTR DISTRICT'),
  state: varchar('state', { length: 100 }).notNull().default('Andhra Pradesh'),
  stateCode: varchar('state_code', { length: 5 }).notNull().default('37'),
  pincode: varchar('pincode', { length: 10 }).notNull().default('520011'),
  country: varchar('country', { length: 60 }).notNull().default('INDIA'),
  phonePrimary: varchar('phone_primary', { length: 30 }).notNull().default('+91 96187 04997'),
  phoneSecondary: varchar('phone_secondary', { length: 30 }).default('+91 83413 73777'),
  emailPrimary: varchar('email_primary', { length: 255 })
    .notNull()
    .default('Sirienterprises4997@gmail.com'),
  emailSecondary: varchar('email_secondary', { length: 255 }).default(
    'ordersirienterprises4997@gmail.com'
  ),
  gstin: varchar('gstin', { length: 15 }).notNull().default('37BETPM3591J1ZP'),
  msmeNumber: varchar('msme_number', { length: 40 }).notNull().default('Udyam-AP-06-0021160'),
  logoUrl: text('logo_url'),
  partnerLogoUrl: text('partner_logo_url'),
  bankName: varchar('bank_name', { length: 150 }),
  bankBranch: varchar('bank_branch', { length: 150 }),
  bankAccountNumber: varchar('bank_account_number', { length: 50 }),
  bankIfsc: varchar('bank_ifsc', { length: 20 }),
  bankAccountHolder: varchar('bank_account_holder', { length: 200 }).default('SIRI ENTERPRISES'),
  upiId: varchar('upi_id', { length: 120 }),
  invoicePrefix: varchar('invoice_prefix', { length: 20 }).notNull().default('SE'),
  invoiceNumberFormat: varchar('invoice_number_format', { length: 50 })
    .notNull()
    .default('SE/{FY}/{SEQ}'),
  nextInvoiceSequence: integer('next_invoice_sequence').notNull().default(1),
  nextReceiptSequence: integer('next_receipt_sequence').notNull().default(1),
  defaultPaymentTerms: varchar('default_payment_terms', { length: 100 })
    .notNull()
    .default('30 Days'),
  defaultGstRate: numeric('default_gst_rate', { precision: 5, scale: 2 })
    .notNull()
    .default('5.00'),
  defaultLowStockThreshold: integer('default_low_stock_threshold').notNull().default(10),
  invoiceDeclaration: text('invoice_declaration')
    .notNull()
    .default(
      'We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct.'
    ),
  invoiceTerms: text('invoice_terms')
    .notNull()
    .default(
      '1. Goods once sold will not be taken back or exchanged.\n2. All disputes are subject to Vijayawada jurisdiction only.'
    ),
  availableUnits: jsonb('available_units')
    .$type<string[]>()
    .notNull()
    .default(['Nos', 'Pcs', 'Set', 'Box', 'Pair', 'Pack']),
  gstRates: jsonb('gst_rates').$type<number[]>().notNull().default([0, 5, 12, 18, 28]),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// ============================================================================
// 4. PRODUCT CATEGORIES
// ============================================================================
export const productCategories = pgTable(
  'product_categories',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: varchar('name', { length: 120 }).notNull(),
    description: text('description'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('product_categories_name_idx').on(table.name)]
);

// ============================================================================
// 5. SUPPLIERS
// ============================================================================
export const suppliers = pgTable(
  'suppliers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: varchar('name', { length: 200 }).notNull(),
    contactPerson: varchar('contact_person', { length: 150 }),
    phone: varchar('phone', { length: 30 }),
    email: varchar('email', { length: 255 }),
    address: text('address'),
    state: varchar('state', { length: 100 }).default('Andhra Pradesh'),
    stateCode: varchar('state_code', { length: 5 }).default('37'),
    gstin: varchar('gstin', { length: 15 }),
    notes: text('notes'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('suppliers_name_idx').on(table.name)]
);

// ============================================================================
// 6. PRODUCTS (Tracks distinct ortho tool sizes, diameters, lengths & parts)
// ============================================================================
export const products = pgTable(
  'products',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: varchar('name', { length: 255 }).notNull(),
    categoryId: uuid('category_id').references(() => productCategories.id, {
      onDelete: 'set null',
    }),
    description: text('description'),
    hsnSacCode: varchar('hsn_sac_code', { length: 20 }).notNull(),
    partNumber: varchar('part_number', { length: 100 }).notNull(),
    productSize: varchar('product_size', { length: 80 }),
    diameter: varchar('diameter', { length: 40 }),
    length: varchar('length', { length: 40 }),
    material: varchar('material', { length: 80 }),
    unit: varchar('unit', { length: 30 }).notNull().default('Nos'),
    purchasePrice: numeric('purchase_price', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    sellingPrice: numeric('selling_price', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    gstRate: numeric('gst_rate', { precision: 5, scale: 2 }).notNull().default('5.00'),
    openingStock: integer('opening_stock').notNull().default(0),
    currentStock: integer('current_stock').notNull().default(0),
    minimumStockLevel: integer('minimum_stock_level').notNull().default(5),
    defaultSupplierId: uuid('default_supplier_id').references(() => suppliers.id, {
      onDelete: 'set null',
    }),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('products_name_idx').on(table.name),
    index('products_part_number_idx').on(table.partNumber),
    index('products_category_idx').on(table.categoryId),
    index('products_stock_idx').on(table.currentStock),
    uniqueIndex('products_part_size_unique_idx').on(
      table.partNumber,
      sql`COALESCE(${table.productSize}, '')`
    ),
  ]
);

// ============================================================================
// 7. PRODUCT BATCHES (Batch-wise stock, pricing, and optional expiry)
// ============================================================================
export const productBatches = pgTable(
  'product_batches',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    batchNumber: varchar('batch_number', { length: 100 }).notNull(),
    supplierId: uuid('supplier_id').references(() => suppliers.id, {
      onDelete: 'set null',
    }),
    purchasePrice: numeric('purchase_price', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    sellingPrice: numeric('selling_price', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    openingQuantity: integer('opening_quantity').notNull().default(0),
    currentQuantity: integer('current_quantity').notNull().default(0),
    manufacturingDate: date('manufacturing_date'),
    expiryDate: date('expiry_date'),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('product_batches_product_batch_unique_idx').on(
      table.productId,
      table.batchNumber
    ),
    index('product_batches_batch_number_idx').on(table.batchNumber),
    index('product_batches_expiry_idx').on(table.expiryDate),
  ]
);

// ============================================================================
// 8. CUSTOMERS (Hospitals, Clinics, Doctors, Surgical Buyers)
// ============================================================================
export const customers = pgTable(
  'customers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    customerName: varchar('customer_name', { length: 200 }).notNull(),
    hospitalName: varchar('hospital_name', { length: 200 }),
    doctorName: varchar('doctor_name', { length: 150 }),
    contactPerson: varchar('contact_person', { length: 150 }),
    mobileNumber: varchar('mobile_number', { length: 30 }),
    email: varchar('email', { length: 255 }),
    billingAddress: text('billing_address'),
    shippingAddress: text('shipping_address'),
    gstin: varchar('gstin', { length: 15 }),
    state: varchar('state', { length: 100 }).notNull().default('Andhra Pradesh'),
    stateCode: varchar('state_code', { length: 5 }).notNull().default('37'),
    openingBalance: numeric('opening_balance', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    outstandingBalance: numeric('outstanding_balance', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    notes: text('notes'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('customers_name_idx').on(table.customerName),
    index('customers_hospital_idx').on(table.hospitalName),
    index('customers_mobile_idx').on(table.mobileNumber),
    index('customers_gstin_idx').on(table.gstin),
  ]
);

// ============================================================================
// 9. INVOICES (Immutable once finalized; supports Credit/Debit Notes)
// ============================================================================
export const invoices = pgTable(
  'invoices',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    invoiceNumber: varchar('invoice_number', { length: 60 }).notNull(),
    invoiceType: varchar('invoice_type', { length: 20 }).notNull().default('TAX_INVOICE'),
    referenceInvoiceId: uuid('reference_invoice_id'),
    status: varchar('status', { length: 20 }).notNull().default('DRAFT'),
    paymentStatus: varchar('payment_status', { length: 20 }).notNull().default('UNPAID'),
    invoiceDate: date('invoice_date').notNull(),
    dueDate: date('due_date'),
    deliveryNoteNumber: varchar('delivery_note_number', { length: 80 }),
    referenceNumber: varchar('reference_number', { length: 80 }),
    referenceDate: date('reference_date'),
    buyersOrderNumber: varchar('buyers_order_number', { length: 80 }),
    buyersOrderDate: date('buyers_order_date'),
    dispatchDocNumber: varchar('dispatch_doc_number', { length: 80 }),
    dispatchThrough: varchar('dispatch_through', { length: 120 }),
    destination: varchar('destination', { length: 150 }),
    termsOfDelivery: varchar('terms_of_delivery', { length: 255 }),
    paymentTerms: varchar('payment_terms', { length: 120 }),
    customerId: uuid('customer_id').references(() => customers.id, {
      onDelete: 'set null',
    }),
    // Frozen snapshot of customer/buyer details at billing time
    buyerName: varchar('buyer_name', { length: 200 }).notNull(),
    hospitalName: varchar('hospital_name', { length: 200 }),
    doctorName: varchar('doctor_name', { length: 150 }),
    buyerPhone: varchar('buyer_phone', { length: 30 }),
    buyerEmail: varchar('buyer_email', { length: 255 }),
    buyerGstin: varchar('buyer_gstin', { length: 15 }),
    billingAddress: text('billing_address'),
    shippingAddress: text('shipping_address'),
    placeOfSupplyState: varchar('place_of_supply_state', { length: 100 })
      .notNull()
      .default('Andhra Pradesh'),
    placeOfSupplyStateCode: varchar('place_of_supply_state_code', { length: 5 })
      .notNull()
      .default('37'),
    taxType: varchar('tax_type', { length: 20 }).notNull().default('INTRA_STATE'),
    subtotal: numeric('subtotal', { precision: 14, scale: 2 }).notNull().default('0.00'),
    totalDiscount: numeric('total_discount', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    taxableAmount: numeric('taxable_amount', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    cgstAmount: numeric('cgst_amount', { precision: 14, scale: 2 }).notNull().default('0.00'),
    sgstAmount: numeric('sgst_amount', { precision: 14, scale: 2 }).notNull().default('0.00'),
    igstAmount: numeric('igst_amount', { precision: 14, scale: 2 }).notNull().default('0.00'),
    totalTax: numeric('total_tax', { precision: 14, scale: 2 }).notNull().default('0.00'),
    roundOff: numeric('round_off', { precision: 8, scale: 2 }).notNull().default('0.00'),
    grandTotal: numeric('grand_total', { precision: 14, scale: 2 }).notNull().default('0.00'),
    paidAmount: numeric('paid_amount', { precision: 14, scale: 2 }).notNull().default('0.00'),
    balanceDue: numeric('balance_due', { precision: 14, scale: 2 }).notNull().default('0.00'),
    amountInWords: text('amount_in_words'),
    notes: text('notes'),
    finalizedAt: timestamp('finalized_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancellationReason: text('cancellation_reason'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('invoices_number_unique_idx').on(table.invoiceNumber),
    index('invoices_date_idx').on(table.invoiceDate),
    index('invoices_customer_idx').on(table.customerId),
    index('invoices_status_idx').on(table.status),
    index('invoices_payment_status_idx').on(table.paymentStatus),
    check('invoices_grand_total_non_negative', sql`${table.grandTotal} >= 0`),
    check('invoices_paid_amount_non_negative', sql`${table.paidAmount} >= 0`),
  ]
);

// ============================================================================
// 10. INVOICE ITEMS (Historical prices, HSN, part numbers frozen per line)
// ============================================================================
export const invoiceItems = pgTable(
  'invoice_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => invoices.id, { onDelete: 'cascade' }),
    serialNumber: integer('serial_number').notNull(),
    productId: uuid('product_id').references(() => products.id, {
      onDelete: 'set null',
    }),
    batchId: uuid('batch_id').references(() => productBatches.id, {
      onDelete: 'set null',
    }),
    productName: varchar('product_name', { length: 255 }).notNull(),
    description: text('description'),
    hsnSacCode: varchar('hsn_sac_code', { length: 20 }).notNull(),
    partNumber: varchar('part_number', { length: 100 }),
    productSize: varchar('product_size', { length: 80 }),
    batchNumber: varchar('batch_number', { length: 100 }),
    unit: varchar('unit', { length: 30 }).notNull().default('Nos'),
    quantity: integer('quantity').notNull(),
    rate: numeric('rate', { precision: 12, scale: 2 }).notNull(),
    purchaseCostSnapshot: numeric('purchase_cost_snapshot', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    discountPercent: numeric('discount_percent', { precision: 5, scale: 2 })
      .notNull()
      .default('0.00'),
    discountAmount: numeric('discount_amount', { precision: 12, scale: 2 })
      .notNull()
      .default('0.00'),
    taxableAmount: numeric('taxable_amount', { precision: 14, scale: 2 }).notNull(),
    gstRate: numeric('gst_rate', { precision: 5, scale: 2 }).notNull(),
    cgstRate: numeric('cgst_rate', { precision: 5, scale: 2 }).notNull().default('0.00'),
    cgstAmount: numeric('cgst_amount', { precision: 14, scale: 2 }).notNull().default('0.00'),
    sgstRate: numeric('sgst_rate', { precision: 5, scale: 2 }).notNull().default('0.00'),
    sgstAmount: numeric('sgst_amount', { precision: 14, scale: 2 }).notNull().default('0.00'),
    igstRate: numeric('igst_rate', { precision: 5, scale: 2 }).notNull().default('0.00'),
    igstAmount: numeric('igst_amount', { precision: 14, scale: 2 }).notNull().default('0.00'),
    totalAmount: numeric('total_amount', { precision: 14, scale: 2 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('invoice_items_invoice_idx').on(table.invoiceId),
    index('invoice_items_product_idx').on(table.productId),
    check('invoice_items_qty_positive', sql`${table.quantity} > 0`),
  ]
);

// ============================================================================
// 11. PURCHASES (Supplier invoices & automated stock addition)
// ============================================================================
export const purchases = pgTable(
  'purchases',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    purchaseInvoiceNumber: varchar('purchase_invoice_number', { length: 80 }).notNull(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id, { onDelete: 'restrict' }),
    purchaseDate: date('purchase_date').notNull(),
    status: varchar('status', { length: 20 }).notNull().default('CONFIRMED'),
    paymentStatus: varchar('payment_status', { length: 20 }).notNull().default('UNPAID'),
    taxType: varchar('tax_type', { length: 20 }).notNull().default('INTRA_STATE'),
    subtotal: numeric('subtotal', { precision: 14, scale: 2 }).notNull().default('0.00'),
    taxableAmount: numeric('taxable_amount', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    cgstAmount: numeric('cgst_amount', { precision: 14, scale: 2 }).notNull().default('0.00'),
    sgstAmount: numeric('sgst_amount', { precision: 14, scale: 2 }).notNull().default('0.00'),
    igstAmount: numeric('igst_amount', { precision: 14, scale: 2 }).notNull().default('0.00'),
    totalTax: numeric('total_tax', { precision: 14, scale: 2 }).notNull().default('0.00'),
    grandTotal: numeric('grand_total', { precision: 14, scale: 2 }).notNull().default('0.00'),
    paidAmount: numeric('paid_amount', { precision: 14, scale: 2 }).notNull().default('0.00'),
    invoicePdfUrl: text('invoice_pdf_url'),
    invoicePdfName: varchar('invoice_pdf_name', { length: 255 }),
    notes: text('notes'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('purchases_supplier_invoice_unique_idx').on(
      table.supplierId,
      table.purchaseInvoiceNumber
    ),
    index('purchases_date_idx').on(table.purchaseDate),
    index('purchases_supplier_idx').on(table.supplierId),
  ]
);

// ============================================================================
// 12. PURCHASE ITEMS
// ============================================================================
export const purchaseItems = pgTable(
  'purchase_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    purchaseId: uuid('purchase_id')
      .notNull()
      .references(() => purchases.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    batchId: uuid('batch_id').references(() => productBatches.id, {
      onDelete: 'set null',
    }),
    batchNumber: varchar('batch_number', { length: 100 }).notNull(),
    expiryDate: date('expiry_date'),
    quantity: integer('quantity').notNull(),
    purchasePrice: numeric('purchase_price', { precision: 12, scale: 2 }).notNull(),
    gstRate: numeric('gst_rate', { precision: 5, scale: 2 }).notNull(),
    taxableAmount: numeric('taxable_amount', { precision: 14, scale: 2 }).notNull(),
    taxAmount: numeric('tax_amount', { precision: 14, scale: 2 }).notNull(),
    totalAmount: numeric('total_amount', { precision: 14, scale: 2 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('purchase_items_purchase_idx').on(table.purchaseId),
    index('purchase_items_product_idx').on(table.productId),
    check('purchase_items_qty_positive', sql`${table.quantity} > 0`),
  ]
);

// ============================================================================
// 13. PAYMENTS (Customer payments with duplicate protection & idempotency)
// ============================================================================
export const payments = pgTable(
  'payments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    receiptNumber: varchar('receipt_number', { length: 60 }).notNull(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'restrict' }),
    paymentDate: date('payment_date').notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    unallocatedAmount: numeric('unallocated_amount', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    paymentMethod: varchar('payment_method', { length: 30 }).notNull(),
    referenceNumber: varchar('reference_number', { length: 120 }),
    remarks: text('remarks'),
    status: varchar('status', { length: 20 }).notNull().default('COMPLETED'),
    idempotencyKey: varchar('idempotency_key', { length: 100 }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('payments_receipt_number_unique_idx').on(table.receiptNumber),
    uniqueIndex('payments_idempotency_key_unique_idx')
      .on(table.idempotencyKey)
      .where(sql`${table.idempotencyKey} IS NOT NULL`),
    index('payments_customer_idx').on(table.customerId),
    index('payments_date_idx').on(table.paymentDate),
    check('payments_amount_positive', sql`${table.amount} > 0`),
  ]
);

// ============================================================================
// 14. PAYMENT ALLOCATIONS (Many-to-many allocation across invoices)
// ============================================================================
export const paymentAllocations = pgTable(
  'payment_allocations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    paymentId: uuid('payment_id')
      .notNull()
      .references(() => payments.id, { onDelete: 'cascade' }),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => invoices.id, { onDelete: 'restrict' }),
    allocatedAmount: numeric('allocated_amount', { precision: 14, scale: 2 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('payment_allocations_payment_invoice_unique_idx').on(
      table.paymentId,
      table.invoiceId
    ),
    index('payment_allocations_invoice_idx').on(table.invoiceId),
    check('payment_allocations_amount_positive', sql`${table.allocatedAmount} > 0`),
  ]
);

// ============================================================================
// 15. STOCK MOVEMENTS (Complete immutable stock ledger & adjustment trail)
// ============================================================================
export const stockMovements = pgTable(
  'stock_movements',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    batchId: uuid('batch_id').references(() => productBatches.id, {
      onDelete: 'set null',
    }),
    movementType: varchar('movement_type', { length: 30 }).notNull(),
    quantityChange: integer('quantity_change').notNull(),
    previousStock: integer('previous_stock').notNull(),
    newStock: integer('new_stock').notNull(),
    referenceType: varchar('reference_type', { length: 30 }),
    referenceId: uuid('reference_id'),
    reason: text('reason').notNull(),
    allowNegativeOverride: boolean('allow_negative_override').notNull().default(false),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('stock_movements_product_idx').on(table.productId),
    index('stock_movements_batch_idx').on(table.batchId),
    index('stock_movements_created_at_idx').on(table.createdAt),
    index('stock_movements_type_idx').on(table.movementType),
  ]
);

// ============================================================================
// 16. OPERATING EXPENSES (Distinguishes estimated gross margin vs net profit)
// ============================================================================
export const expenses = pgTable(
  'expenses',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    expenseDate: date('expense_date').notNull(),
    category: varchar('category', { length: 100 }).notNull(),
    description: text('description'),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    paymentMethod: varchar('payment_method', { length: 30 }).default('CASH'),
    referenceNumber: varchar('reference_number', { length: 100 }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('expenses_date_idx').on(table.expenseDate),
    check('expenses_amount_positive', sql`${table.amount} > 0`),
  ]
);

// ============================================================================
// 17. AUDIT LOGS (Security, auth, billing, inventory & settings audit trail)
// ============================================================================
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    action: varchar('action', { length: 100 }).notNull(),
    entityType: varchar('entity_type', { length: 60 }).notNull(),
    entityId: varchar('entity_id', { length: 100 }),
    details: jsonb('details').$type<Record<string, unknown>>(),
    ipAddress: varchar('ip_address', { length: 64 }),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('audit_logs_created_at_idx').on(table.createdAt),
    index('audit_logs_entity_idx').on(table.entityType, table.entityId),
    index('audit_logs_action_idx').on(table.action),
  ]
);
