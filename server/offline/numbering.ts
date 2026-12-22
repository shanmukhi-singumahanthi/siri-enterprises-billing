import type Database from 'better-sqlite3';
import { getIndianFinancialYear } from '../utils/gst.js';

export const DEFAULT_OFFLINE_INVOICE_PREFIX = 'SE-OFF';
export const DEFAULT_OFFLINE_INVOICE_FORMAT = 'SE-OFF/{FY}/{SEQ}';
export const DEFAULT_OFFLINE_RECEIPT_PREFIX = 'OFF-RCPT';

function formatOfflineSequence(format: string, prefix: string, fy: string, seq: number): string {
  const padded = String(seq).padStart(4, '0');
  const compactFy = fy.replace(/^20(\d{2})-(\d{2})$/, '$1$2');
  return format
    .replace(/\{PREFIX\}/gi, prefix)
    .replace(/\{FY_SHORT\}/gi, compactFy)
    .replace(/\{FY\}/gi, fy)
    .replace(/\{SEQ\}/gi, padded);
}

function getConfiguredFormat(sqlite: Database.Database): { prefix: string; format: string } {
  const rows = sqlite
    .prepare(
      `SELECT key, value FROM sync_meta WHERE key IN ('offline_invoice_prefix', 'offline_invoice_format')`
    )
    .all() as Array<{ key: string; value: string }>;
  const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return {
    prefix: map.offline_invoice_prefix || DEFAULT_OFFLINE_INVOICE_PREFIX,
    format: map.offline_invoice_format || DEFAULT_OFFLINE_INVOICE_FORMAT,
  };
}

/**
 * Non-mutating preview of the next Option A offline GST invoice number (e.g. SE-OFF/2026-27/0001).
 */
export function previewNextOfflineInvoiceNumber(
  sqlite: Database.Database,
  invoiceDate?: string
): string {
  const fy = getIndianFinancialYear(invoiceDate);
  const seqKey = `offline_invoice_seq_${fy}`;
  const { prefix, format } = getConfiguredFormat(sqlite);

  const row = sqlite
    .prepare(`SELECT value FROM sync_meta WHERE key = ?`)
    .get(seqKey) as { value: string } | undefined;
  const nextSeq = Math.max(1, Number(row?.value ?? 1));
  return formatOfflineSequence(format, prefix, fy, nextSeq);
}

/**
 * Atomically reserves and increments the next Option A offline GST invoice number
 * (SE-OFF/{FY}/0001, SE-OFF/{FY}/0002, ...).
 *
 * Must be called inside an active BEGIN IMMEDIATE SQLite transaction.
 * Guarantees consecutive, unique numbering that is NEVER altered after finalization or sync.
 */
export function reserveNextOfflineInvoiceNumber(
  sqlite: Database.Database,
  invoiceDate: string
): string {
  const fy = getIndianFinancialYear(invoiceDate);
  const seqKey = `offline_invoice_seq_${fy}`;
  const { prefix, format } = getConfiguredFormat(sqlite);
  const now = new Date().toISOString();

  const row = sqlite
    .prepare(`SELECT value FROM sync_meta WHERE key = ?`)
    .get(seqKey) as { value: string } | undefined;
  let seq = Math.max(1, Number(row?.value ?? 1));

  const existsStmt = sqlite.prepare(`SELECT 1 FROM invoices WHERE invoice_number = ? LIMIT 1`);
  let candidate = formatOfflineSequence(format, prefix, fy, seq);
  while (existsStmt.get(candidate)) {
    seq += 1;
    candidate = formatOfflineSequence(format, prefix, fy, seq);
  }

  sqlite
    .prepare(
      `INSERT INTO sync_meta (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    )
    .run(seqKey, String(seq + 1), now);

  return candidate;
}

/**
 * Atomically reserves the next offline payment receipt number (OFF-RCPT/{FY}/0001, ...).
 * Must be called inside an active BEGIN IMMEDIATE SQLite transaction.
 */
export function reserveNextOfflineReceiptNumber(
  sqlite: Database.Database,
  paymentDate: string
): string {
  const fy = getIndianFinancialYear(paymentDate);
  const seqKey = `offline_receipt_seq_${fy}`;
  const now = new Date().toISOString();

  const row = sqlite
    .prepare(`SELECT value FROM sync_meta WHERE key = ?`)
    .get(seqKey) as { value: string } | undefined;
  let seq = Math.max(1, Number(row?.value ?? 1));

  const existsStmt = sqlite.prepare(`SELECT 1 FROM payments WHERE receipt_number = ? LIMIT 1`);
  let candidate = `${DEFAULT_OFFLINE_RECEIPT_PREFIX}/${fy}/${String(seq).padStart(4, '0')}`;
  while (existsStmt.get(candidate)) {
    seq += 1;
    candidate = `${DEFAULT_OFFLINE_RECEIPT_PREFIX}/${fy}/${String(seq).padStart(4, '0')}`;
  }

  sqlite
    .prepare(
      `INSERT INTO sync_meta (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    )
    .run(seqKey, String(seq + 1), now);

  return candidate;
}
