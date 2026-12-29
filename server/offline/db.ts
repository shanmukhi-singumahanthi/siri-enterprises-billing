import fs from 'node:fs';
import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import * as offlineSchema from './schema.js';
import { getOfflineDbPath } from './paths.js';

export type OfflineDatabase = BetterSQLite3Database<typeof offlineSchema>;

export interface OfflineDbHandle {
  sqlite: Database.Database;
  db: OfflineDatabase;
  dbPath: string;
}

const OFFLINE_SCHEMA_VERSION = '2026-12-22-phase2-v1';

const activeHandles = new Map<string, OfflineDbHandle>();

/**
 * Idempotent DDL creating all 19 normalized SQLite tables, indexes, constraints,
 * and FTS5 full-text search index for sub-millisecond search across 9,556+ ortho SKUs.
 */
const OFFLINE_DDL_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'OWNER',
  is_active INTEGER NOT NULL DEFAULT 1,
  last_login_at TEXT,
  password_changed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS local_users_email_idx ON users(email);
CREATE UNIQUE INDEX IF NOT EXISTS local_users_single_owner_idx ON users(role) WHERE role = 'OWNER';
CREATE UNIQUE INDEX IF NOT EXISTS local_users_single_admin_idx ON users(role) WHERE role = 'ADMIN';

CREATE TABLE IF NOT EXISTS company_settings (
  id INTEGER PRIMARY KEY,
  company_name TEXT NOT NULL DEFAULT 'SIRI ENTERPRISES',
  tagline TEXT NOT NULL DEFAULT 'House of Ortho Tools',
  partner_brand TEXT NOT NULL DEFAULT 'HARDIK INTERNATIONAL PVT. LTD.',
  owner_name TEXT NOT NULL DEFAULT 'MONAPATI Venkata Narsimha Rao',
  business_category TEXT NOT NULL DEFAULT 'Orthopaedic Surgical Instruments and Implants Trading',
  address_line_1 TEXT NOT NULL,
  city TEXT NOT NULL DEFAULT 'VIJAYAWADA',
  district TEXT NOT NULL DEFAULT 'NTR DISTRICT',
  state TEXT NOT NULL DEFAULT 'Andhra Pradesh',
  state_code TEXT NOT NULL DEFAULT '37',
  pincode TEXT NOT NULL DEFAULT '520011',
  country TEXT NOT NULL DEFAULT 'INDIA',
  phone_primary TEXT NOT NULL DEFAULT '+91 96187 04997',
  phone_secondary TEXT,
  email_primary TEXT NOT NULL DEFAULT 'Sirienterprises4997@gmail.com',
  email_secondary TEXT,
  gstin TEXT NOT NULL DEFAULT '37BETPM3591J1ZP',
  msme_number TEXT NOT NULL DEFAULT 'Udyam-AP-06-0021160',
  logo_url TEXT,
  partner_logo_url TEXT,
  bank_name TEXT,
  bank_branch TEXT,
  bank_account_number TEXT,
  bank_ifsc TEXT,
  bank_account_holder TEXT,
  upi_id TEXT,
  invoice_prefix TEXT NOT NULL DEFAULT 'SE',
  invoice_number_format TEXT NOT NULL DEFAULT 'SE/{FY}/{SEQ}',
  next_invoice_sequence INTEGER NOT NULL DEFAULT 1,
  next_receipt_sequence INTEGER NOT NULL DEFAULT 1,
  default_payment_terms TEXT NOT NULL DEFAULT '30 Days',
  default_gst_rate TEXT NOT NULL DEFAULT '5.00',
  default_low_stock_threshold INTEGER NOT NULL DEFAULT 10,
  invoice_declaration TEXT NOT NULL,
  invoice_terms TEXT NOT NULL,
  available_units_json TEXT NOT NULL DEFAULT '["Nos","Pcs","Set","Box","Pair","Pack"]',
  gst_rates_json TEXT NOT NULL DEFAULT '[0,5,12,18,28]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS product_categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS local_product_categories_name_idx ON product_categories(name);

CREATE TABLE IF NOT EXISTS suppliers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  contact_person TEXT,
  phone TEXT,
  email TEXT,
  address TEXT,
  state TEXT DEFAULT 'Andhra Pradesh',
  state_code TEXT DEFAULT '37',
  gstin TEXT,
  notes TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  sync_status TEXT NOT NULL DEFAULT 'SYNCED',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS local_suppliers_name_idx ON suppliers(name);

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category_id TEXT REFERENCES product_categories(id) ON DELETE SET NULL,
  description TEXT,
  hsn_sac_code TEXT NOT NULL,
  part_number TEXT NOT NULL,
  product_size TEXT,
  diameter TEXT,
  length TEXT,
  material TEXT,
  unit TEXT NOT NULL DEFAULT 'Nos',
  purchase_price TEXT NOT NULL DEFAULT '0.00',
  selling_price TEXT NOT NULL DEFAULT '0.00',
  gst_rate TEXT NOT NULL DEFAULT '5.00',
  opening_stock INTEGER NOT NULL DEFAULT 0,
  current_stock INTEGER NOT NULL DEFAULT 0,
  minimum_stock_level INTEGER NOT NULL DEFAULT 5,
  default_supplier_id TEXT REFERENCES suppliers(id) ON DELETE SET NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  sync_status TEXT NOT NULL DEFAULT 'SYNCED',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS local_products_name_idx ON products(name);
CREATE INDEX IF NOT EXISTS local_products_part_idx ON products(part_number);
CREATE INDEX IF NOT EXISTS local_products_cat_idx ON products(category_id);
CREATE INDEX IF NOT EXISTS local_products_active_stock_idx ON products(is_active, current_stock);
CREATE UNIQUE INDEX IF NOT EXISTS local_products_part_size_idx ON products(part_number, COALESCE(product_size, ''));

CREATE TABLE IF NOT EXISTS product_batches (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  batch_number TEXT NOT NULL,
  supplier_id TEXT REFERENCES suppliers(id) ON DELETE SET NULL,
  purchase_price TEXT NOT NULL DEFAULT '0.00',
  selling_price TEXT NOT NULL DEFAULT '0.00',
  opening_quantity INTEGER NOT NULL DEFAULT 0,
  current_quantity INTEGER NOT NULL DEFAULT 0,
  manufacturing_date TEXT,
  expiry_date TEXT,
  notes TEXT,
  sync_status TEXT NOT NULL DEFAULT 'SYNCED',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS local_batches_product_batch_idx ON product_batches(product_id, batch_number);
CREATE INDEX IF NOT EXISTS local_batches_number_idx ON product_batches(batch_number);
CREATE INDEX IF NOT EXISTS local_batches_product_idx ON product_batches(product_id);

CREATE TABLE IF NOT EXISTS customers (
  id TEXT PRIMARY KEY,
  customer_name TEXT NOT NULL,
  hospital_name TEXT,
  doctor_name TEXT,
  contact_person TEXT,
  mobile_number TEXT,
  email TEXT,
  billing_address TEXT,
  shipping_address TEXT,
  gstin TEXT,
  state TEXT NOT NULL DEFAULT 'Andhra Pradesh',
  state_code TEXT NOT NULL DEFAULT '37',
  opening_balance TEXT NOT NULL DEFAULT '0.00',
  outstanding_balance TEXT NOT NULL DEFAULT '0.00',
  notes TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  client_tx_id TEXT,
  sync_status TEXT NOT NULL DEFAULT 'SYNCED',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS local_customers_name_idx ON customers(customer_name);
CREATE INDEX IF NOT EXISTS local_customers_mobile_idx ON customers(mobile_number);
CREATE INDEX IF NOT EXISTS local_customers_sync_idx ON customers(sync_status);

CREATE TABLE IF NOT EXISTS invoices (
  id TEXT PRIMARY KEY,
  invoice_number TEXT NOT NULL,
  invoice_type TEXT NOT NULL DEFAULT 'TAX_INVOICE',
  reference_invoice_id TEXT,
  status TEXT NOT NULL DEFAULT 'DRAFT',
  payment_status TEXT NOT NULL DEFAULT 'UNPAID',
  invoice_date TEXT NOT NULL,
  due_date TEXT,
  delivery_note_number TEXT,
  reference_number TEXT,
  reference_date TEXT,
  buyers_order_number TEXT,
  buyers_order_date TEXT,
  dispatch_doc_number TEXT,
  dispatch_through TEXT,
  destination TEXT,
  terms_of_delivery TEXT,
  payment_terms TEXT,
  customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
  buyer_name TEXT NOT NULL,
  hospital_name TEXT,
  doctor_name TEXT,
  buyer_phone TEXT,
  buyer_email TEXT,
  buyer_gstin TEXT,
  billing_address TEXT,
  shipping_address TEXT,
  place_of_supply_state TEXT NOT NULL DEFAULT 'Andhra Pradesh',
  place_of_supply_state_code TEXT NOT NULL DEFAULT '37',
  tax_type TEXT NOT NULL DEFAULT 'INTRA_STATE',
  subtotal TEXT NOT NULL DEFAULT '0.00',
  total_discount TEXT NOT NULL DEFAULT '0.00',
  taxable_amount TEXT NOT NULL DEFAULT '0.00',
  cgst_amount TEXT NOT NULL DEFAULT '0.00',
  sgst_amount TEXT NOT NULL DEFAULT '0.00',
  igst_amount TEXT NOT NULL DEFAULT '0.00',
  total_tax TEXT NOT NULL DEFAULT '0.00',
  round_off TEXT NOT NULL DEFAULT '0.00',
  grand_total TEXT NOT NULL DEFAULT '0.00',
  paid_amount TEXT NOT NULL DEFAULT '0.00',
  balance_due TEXT NOT NULL DEFAULT '0.00',
  amount_in_words TEXT,
  notes TEXT,
  finalized_at TEXT,
  cancelled_at TEXT,
  cancellation_reason TEXT,
  created_by TEXT,
  client_tx_id TEXT,
  remote_id TEXT,
  sync_status TEXT NOT NULL DEFAULT 'SYNCED',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (CAST(grand_total AS REAL) >= 0),
  CHECK (CAST(paid_amount AS REAL) >= 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS local_invoices_number_idx ON invoices(invoice_number);
CREATE UNIQUE INDEX IF NOT EXISTS local_invoices_client_tx_idx ON invoices(client_tx_id) WHERE client_tx_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS local_invoices_date_idx ON invoices(invoice_date);
CREATE INDEX IF NOT EXISTS local_invoices_customer_idx ON invoices(customer_id);
CREATE INDEX IF NOT EXISTS local_invoices_status_idx ON invoices(status);
CREATE INDEX IF NOT EXISTS local_invoices_sync_idx ON invoices(sync_status);

CREATE TABLE IF NOT EXISTS invoice_items (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  serial_number INTEGER NOT NULL,
  product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
  batch_id TEXT REFERENCES product_batches(id) ON DELETE SET NULL,
  product_name TEXT NOT NULL,
  description TEXT,
  hsn_sac_code TEXT NOT NULL,
  part_number TEXT,
  product_size TEXT,
  batch_number TEXT,
  unit TEXT NOT NULL DEFAULT 'Nos',
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  rate TEXT NOT NULL,
  purchase_cost_snapshot TEXT NOT NULL DEFAULT '0.00',
  discount_percent TEXT NOT NULL DEFAULT '0.00',
  discount_amount TEXT NOT NULL DEFAULT '0.00',
  taxable_amount TEXT NOT NULL,
  gst_rate TEXT NOT NULL,
  cgst_rate TEXT NOT NULL DEFAULT '0.00',
  cgst_amount TEXT NOT NULL DEFAULT '0.00',
  sgst_rate TEXT NOT NULL DEFAULT '0.00',
  sgst_amount TEXT NOT NULL DEFAULT '0.00',
  igst_rate TEXT NOT NULL DEFAULT '0.00',
  igst_amount TEXT NOT NULL DEFAULT '0.00',
  total_amount TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS local_invoice_items_invoice_idx ON invoice_items(invoice_id);
CREATE INDEX IF NOT EXISTS local_invoice_items_product_idx ON invoice_items(product_id);

CREATE TABLE IF NOT EXISTS purchases (
  id TEXT PRIMARY KEY,
  purchase_invoice_number TEXT NOT NULL,
  supplier_id TEXT NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
  purchase_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'CONFIRMED',
  payment_status TEXT NOT NULL DEFAULT 'UNPAID',
  tax_type TEXT NOT NULL DEFAULT 'INTRA_STATE',
  subtotal TEXT NOT NULL DEFAULT '0.00',
  taxable_amount TEXT NOT NULL DEFAULT '0.00',
  cgst_amount TEXT NOT NULL DEFAULT '0.00',
  sgst_amount TEXT NOT NULL DEFAULT '0.00',
  igst_amount TEXT NOT NULL DEFAULT '0.00',
  total_tax TEXT NOT NULL DEFAULT '0.00',
  grand_total TEXT NOT NULL DEFAULT '0.00',
  paid_amount TEXT NOT NULL DEFAULT '0.00',
  notes TEXT,
  sync_status TEXT NOT NULL DEFAULT 'SYNCED',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS local_purchases_supplier_inv_idx ON purchases(supplier_id, purchase_invoice_number);
CREATE INDEX IF NOT EXISTS local_purchases_date_idx ON purchases(purchase_date);

CREATE TABLE IF NOT EXISTS purchase_items (
  id TEXT PRIMARY KEY,
  purchase_id TEXT NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  batch_id TEXT REFERENCES product_batches(id) ON DELETE SET NULL,
  batch_number TEXT NOT NULL,
  expiry_date TEXT,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  purchase_price TEXT NOT NULL,
  gst_rate TEXT NOT NULL,
  taxable_amount TEXT NOT NULL,
  tax_amount TEXT NOT NULL,
  total_amount TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS local_purchase_items_purchase_idx ON purchase_items(purchase_id);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  receipt_number TEXT NOT NULL,
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  payment_date TEXT NOT NULL,
  amount TEXT NOT NULL CHECK (CAST(amount AS REAL) > 0),
  unallocated_amount TEXT NOT NULL DEFAULT '0.00',
  payment_method TEXT NOT NULL,
  reference_number TEXT,
  remarks TEXT,
  status TEXT NOT NULL DEFAULT 'COMPLETED',
  idempotency_key TEXT,
  client_tx_id TEXT,
  remote_id TEXT,
  sync_status TEXT NOT NULL DEFAULT 'SYNCED',
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS local_payments_receipt_idx ON payments(receipt_number);
CREATE UNIQUE INDEX IF NOT EXISTS local_payments_idempotency_idx ON payments(idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS local_payments_client_tx_idx ON payments(client_tx_id) WHERE client_tx_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS local_payments_customer_idx ON payments(customer_id);
CREATE INDEX IF NOT EXISTS local_payments_date_idx ON payments(payment_date);
CREATE INDEX IF NOT EXISTS local_payments_sync_idx ON payments(sync_status);

CREATE TABLE IF NOT EXISTS payment_allocations (
  id TEXT PRIMARY KEY,
  payment_id TEXT NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
  invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE RESTRICT,
  allocated_amount TEXT NOT NULL CHECK (CAST(allocated_amount AS REAL) > 0),
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS local_alloc_payment_invoice_idx ON payment_allocations(payment_id, invoice_id);
CREATE INDEX IF NOT EXISTS local_alloc_invoice_idx ON payment_allocations(invoice_id);

CREATE TABLE IF NOT EXISTS stock_movements (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  batch_id TEXT REFERENCES product_batches(id) ON DELETE SET NULL,
  movement_type TEXT NOT NULL,
  quantity_change INTEGER NOT NULL,
  previous_stock INTEGER NOT NULL,
  new_stock INTEGER NOT NULL,
  reference_type TEXT,
  reference_id TEXT,
  reason TEXT NOT NULL,
  allow_negative_override INTEGER NOT NULL DEFAULT 0,
  client_tx_id TEXT,
  sync_status TEXT NOT NULL DEFAULT 'SYNCED',
  created_by TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS local_movements_product_idx ON stock_movements(product_id);
CREATE INDEX IF NOT EXISTS local_movements_created_idx ON stock_movements(created_at);
CREATE INDEX IF NOT EXISTS local_movements_sync_idx ON stock_movements(sync_status);

CREATE TABLE IF NOT EXISTS expenses (
  id TEXT PRIMARY KEY,
  expense_date TEXT NOT NULL,
  category TEXT NOT NULL,
  description TEXT,
  amount TEXT NOT NULL CHECK (CAST(amount AS REAL) > 0),
  payment_method TEXT DEFAULT 'CASH',
  reference_number TEXT,
  sync_status TEXT NOT NULL DEFAULT 'SYNCED',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS local_expenses_date_idx ON expenses(expense_date);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  details_json TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS local_audit_created_idx ON audit_logs(created_at);

CREATE TABLE IF NOT EXISTS sync_queue (
  id TEXT PRIMARY KEY,
  client_tx_id TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  operation TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING',
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  synced_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS sync_queue_client_tx_unique_idx ON sync_queue(client_tx_id);
CREATE INDEX IF NOT EXISTS sync_queue_status_created_idx ON sync_queue(status, created_at);

CREATE TABLE IF NOT EXISTS sync_conflicts (
  id TEXT PRIMARY KEY,
  queue_id TEXT REFERENCES sync_queue(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL,
  local_id TEXT NOT NULL,
  remote_id TEXT,
  conflict_reason TEXT NOT NULL,
  local_snapshot_json TEXT NOT NULL,
  remote_snapshot_json TEXT,
  resolution_status TEXT NOT NULL DEFAULT 'OPEN',
  created_at TEXT NOT NULL,
  resolved_at TEXT
);
CREATE INDEX IF NOT EXISTS sync_conflicts_status_idx ON sync_conflicts(resolution_status);

CREATE TABLE IF NOT EXISTS sync_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- FTS5 full-text search table for sub-millisecond product search across 9,556+ SKUs
CREATE VIRTUAL TABLE IF NOT EXISTS products_fts USING fts5(
  product_id UNINDEXED,
  name,
  part_number,
  hsn_sac_code,
  product_size,
  material
);
`;

export function openOfflineDb(explicitPath?: string): OfflineDbHandle {
  const dbPath = getOfflineDbPath(explicitPath);
  const existing = activeHandles.get(dbPath);
  if (existing && existing.sqlite.open) {
    return existing;
  }

  const sqlite = new Database(dbPath);

  // Maximum durability & concurrency settings for local billing laptop
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('synchronous = FULL');
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('busy_timeout = 5000');
  sqlite.pragma('temp_store = MEMORY');
  sqlite.pragma('cache_size = -32000');

  sqlite.exec(OFFLINE_DDL_SQL);

  // Restrict permissions on DB file where supported
  try {
    fs.chmodSync(dbPath, 0o600);
  } catch {
    // Windows ACLs handle user-scoped profile security
  }

  // Ensure device_id and schema_version metadata exist
  const now = new Date().toISOString();
  const upsertMeta = sqlite.prepare(
    `INSERT INTO sync_meta (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO NOTHING`
  );
  upsertMeta.run('device_id', `siri-win-${crypto.randomBytes(6).toString('hex')}`, now);
  sqlite
    .prepare(
      `INSERT INTO sync_meta (key, value, updated_at) VALUES ('schema_version', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    )
    .run(OFFLINE_SCHEMA_VERSION, now);

  const db = drizzle(sqlite, { schema: offlineSchema });
  const handle: OfflineDbHandle = { sqlite, db, dbPath };
  activeHandles.set(dbPath, handle);
  return handle;
}

export function rebuildProductsFtsIndex(sqlite: Database.Database): number {
  const rebuild = sqlite.transaction(() => {
    sqlite.exec('DELETE FROM products_fts');
    sqlite.exec(`
      INSERT INTO products_fts (product_id, name, part_number, hsn_sac_code, product_size, material)
      SELECT id, name, part_number, hsn_sac_code, COALESCE(product_size, ''), COALESCE(material, '')
      FROM products
      WHERE is_active = 1
    `);
    const row = sqlite.prepare('SELECT count(*) AS cnt FROM products_fts').get() as { cnt: number };
    return row.cnt;
  });
  return rebuild.immediate();
}

export function searchOfflineProductsFts(
  sqlite: Database.Database,
  query: string,
  limit = 20
): Array<{
  id: string;
  name: string;
  partNumber: string;
  hsnSacCode: string;
  productSize: string | null;
  material: string | null;
  sellingPrice: string;
  gstRate: string;
  currentStock: number;
  unit: string;
}> {
  const cleaned = query
    .trim()
    .replace(/["'*^():-]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  if (cleaned.length === 0) {
    return sqlite
      .prepare(
        `SELECT id, name, part_number AS partNumber, hsn_sac_code AS hsnSacCode,
                product_size AS productSize, material, selling_price AS sellingPrice,
                gst_rate AS gstRate, current_stock AS currentStock, unit
         FROM products
         WHERE is_active = 1
         ORDER BY current_stock DESC, name ASC
         LIMIT ?`
      )
      .all(limit) as any[];
  }

  // Prefix-match every token via FTS5 + fallback LIKE for part numbers containing dots (e.g. 251.80)
  const ftsQuery = cleaned.map((t) => `"${t}"*`).join(' AND ');
  const likePattern = `%${query.trim()}%`;

  return sqlite
    .prepare(
      `SELECT p.id, p.name, p.part_number AS partNumber, p.hsn_sac_code AS hsnSacCode,
              p.product_size AS productSize, p.material, p.selling_price AS sellingPrice,
              p.gst_rate AS gstRate, p.current_stock AS currentStock, p.unit
       FROM products p
       WHERE p.is_active = 1
         AND (
           p.id IN (SELECT product_id FROM products_fts WHERE products_fts MATCH ?)
           OR p.part_number LIKE ? COLLATE NOCASE
           OR EXISTS (
             SELECT 1 FROM product_batches pb
             WHERE pb.product_id = p.id AND pb.batch_number LIKE ? COLLATE NOCASE
           )
         )
       ORDER BY p.current_stock DESC, p.name ASC
       LIMIT ?`
    )
    .all(ftsQuery, likePattern, likePattern, limit) as any[];
}

export function checkOfflineDbHealth(explicitPath?: string) {
  const { sqlite, dbPath } = openOfflineDb(explicitPath);
  const sqliteVersion = (sqlite.prepare('SELECT sqlite_version() AS v').get() as { v: string }).v;
  const journalMode = (sqlite.pragma('journal_mode', { simple: true }) as string) || 'unknown';
  const foreignKeys = Number(sqlite.pragma('foreign_keys', { simple: true }));
  const quickCheck = sqlite.pragma('quick_check', { simple: true }) as string;

  const count = (tbl: string) =>
    (sqlite.prepare(`SELECT count(*) AS c FROM ${tbl}`).get() as { c: number }).c;

  const metaRows = sqlite.prepare('SELECT key, value FROM sync_meta').all() as Array<{
    key: string;
    value: string;
  }>;
  const meta = Object.fromEntries(metaRows.map((r) => [r.key, r.value]));
  const stat = fs.existsSync(dbPath) ? fs.statSync(dbPath) : null;

  return {
    dbPath,
    sizeBytes: stat?.size ?? 0,
    sqliteVersion,
    journalMode,
    foreignKeysEnabled: foreignKeys === 1,
    integrityOk: quickCheck === 'ok',
    counts: {
      products: count('products'),
      productBatches: count('product_batches'),
      categories: count('product_categories'),
      customers: count('customers'),
      suppliers: count('suppliers'),
      invoices: count('invoices'),
      payments: count('payments'),
      stockMovements: count('stock_movements'),
      pendingSyncQueue: (
        sqlite
          .prepare(`SELECT count(*) AS c FROM sync_queue WHERE status = 'PENDING'`)
          .get() as { c: number }
      ).c,
      openConflicts: (
        sqlite
          .prepare(`SELECT count(*) AS c FROM sync_conflicts WHERE resolution_status = 'OPEN'`)
          .get() as { c: number }
      ).c,
    },
    meta,
  };
}

export function closeOfflineDb(explicitPath?: string): void {
  if (explicitPath) {
    const resolved = getOfflineDbPath(explicitPath);
    const handle = activeHandles.get(resolved);
    if (handle) {
      if (handle.sqlite.open) {
        try {
          handle.sqlite.pragma('wal_checkpoint(TRUNCATE)');
        } catch {
          // ignore checkpoint error on closing
        }
        handle.sqlite.close();
      }
      activeHandles.delete(resolved);
    }
    return;
  }

  for (const [key, handle] of activeHandles.entries()) {
    if (handle.sqlite.open) {
      try {
        handle.sqlite.pragma('wal_checkpoint(TRUNCATE)');
      } catch {
        // ignore
      }
      handle.sqlite.close();
    }
    activeHandles.delete(key);
  }
}
