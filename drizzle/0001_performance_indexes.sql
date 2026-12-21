-- Performance optimization indexes (non-destructive, additive only)
-- Accelerates leading-wildcard ILIKE search on 9,556+ ortho SKUs, dashboard KPIs, and date-range reports.

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX IF NOT EXISTS products_name_trgm_idx
  ON products USING gin (name gin_trgm_ops);

CREATE INDEX IF NOT EXISTS products_part_number_trgm_idx
  ON products USING gin (part_number gin_trgm_ops);

CREATE INDEX IF NOT EXISTS products_active_stock_idx
  ON products (is_active, current_stock, minimum_stock_level);

CREATE INDEX IF NOT EXISTS products_active_name_idx
  ON products (name, part_number)
  WHERE is_active = true;

CREATE INDEX IF NOT EXISTS invoices_status_date_idx
  ON invoices (status, invoice_date DESC);

CREATE INDEX IF NOT EXISTS invoices_finalized_due_idx
  ON invoices (status, invoice_type, balance_due)
  WHERE status = 'FINALIZED';

CREATE INDEX IF NOT EXISTS payments_status_date_idx
  ON payments (status, payment_date DESC);

CREATE INDEX IF NOT EXISTS customers_active_outstanding_idx
  ON customers (is_active, outstanding_balance DESC);
