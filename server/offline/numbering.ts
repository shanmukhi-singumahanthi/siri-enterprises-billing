import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import { AppError } from '../middleware/errorHandler.js';
import { getIndianFinancialYear } from '../utils/gst.js';

export const DEFAULT_OFFLINE_INVOICE_PREFIX = 'SE-OFF';
export const DEFAULT_OFFLINE_INVOICE_FORMAT = 'SE-OFF/{FY}/{SEQ}';
export const DEFAULT_OFFLINE_RECEIPT_PREFIX = 'OFF-RCPT';
export const GST_MAX_INVOICE_NUMBER_LENGTH = 16;

export interface OfflineNumberingPreset {
  id: string;
  label: string;
  prefix: string;
  format: string;
  example: string;
  length: number;
  compliant16Char: boolean;
  note: string;
}

export interface OfflineNumberingConfig {
  prefix: string;
  format: string;
  currentFy: string;
  nextSequence: number;
  preview: string;
  previewLength: number;
  compliantWith16CharLimit: boolean;
  lockedForFy: boolean;
  finalizedCountInFy: number;
  confirmedFy: string | null;
  lastFinalizedFy: string | null;
  requiresFyConfirmation: boolean;
  caApprovalWarning: string;
  presets: OfflineNumberingPreset[];
}

export function formatOfflineSequence(
  format: string,
  prefix: string,
  fy: string,
  seq: number
): string {
  const padded = String(seq).padStart(4, '0');
  const compactFy = fy.replace(/^20(\d{2})-(\d{2})$/, '$1$2');
  return format
    .replace(/\{PREFIX\}/gi, prefix)
    .replace(/\{FY_SHORT\}/gi, compactFy)
    .replace(/\{FY\}/gi, fy)
    .replace(/\{SEQ\}/gi, padded);
}

function getConfiguredMeta(sqlite: Database.Database): Record<string, string> {
  const rows = sqlite
    .prepare(
      `SELECT key, value FROM sync_meta
       WHERE key IN (
         'offline_invoice_prefix',
         'offline_invoice_format',
         'confirmed_offline_fy',
         'last_finalized_offline_fy'
       )`
    )
    .all() as Array<{ key: string; value: string }>;
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

export function buildNumberingPresets(fy: string): OfflineNumberingPreset[] {
  const specs = [
    {
      id: 'dev-default',
      label: 'Internal Dev Format (SE-OFF/{FY}/{SEQ})',
      prefix: 'SE-OFF',
      format: 'SE-OFF/{FY}/{SEQ}',
      note: '19 chars — exceeds 16-char CGST Rule 46(b) GSTN portal cap; for internal development/testing until CA approves.',
    },
    {
      id: 'ca-compact-fy',
      label: 'CA Candidate: Compact FY (SE-OFF/{FY_SHORT}/{SEQ})',
      prefix: 'SE-OFF',
      format: 'SE-OFF/{FY_SHORT}/{SEQ}',
      note: '16 chars — preserves SE-OFF prefix while fitting CGST Rule 46(b) 16-character limit. Confirm with CA.',
    },
    {
      id: 'ca-seo-full-fy',
      label: 'CA Candidate: Full FY (SEO/{FY}/{SEQ})',
      prefix: 'SEO',
      format: 'SEO/{FY}/{SEQ}',
      note: '16 chars — keeps full YYYY-YY financial year within 16-character limit. Confirm with CA.',
    },
    {
      id: 'ca-seo-short',
      label: 'CA Candidate: Short Prefix (SE-O/{FY_SHORT}/{SEQ})',
      prefix: 'SE-O',
      format: 'SE-O/{FY_SHORT}/{SEQ}',
      note: '14 chars — compact & GSTN-safe with room for 5-digit sequence growth. Confirm with CA.',
    },
  ];

  return specs.map((s) => {
    const example = formatOfflineSequence(s.format, s.prefix, fy, 1);
    return {
      ...s,
      example,
      length: example.length,
      compliant16Char: example.length <= GST_MAX_INVOICE_NUMBER_LENGTH,
    };
  });
}

function getFinalizedOfflineCountForFy(sqlite: Database.Database, fy: string): number {
  const [startYearStr] = fy.split('-');
  const startYear = Number(startYearStr);
  const fyStart = `${startYear}-04-01`;
  const fyEnd = `${startYear + 1}-03-31`;

  const row = sqlite
    .prepare(
      `SELECT count(*) AS c FROM invoices
       WHERE status = 'FINALIZED'
         AND invoice_date >= ? AND invoice_date <= ?
         AND client_tx_id IS NOT NULL`
    )
    .get(fyStart, fyEnd) as { c: number };
  return Number(row?.c ?? 0);
}

/**
 * Returns full owner-facing offline invoice numbering configuration, 16-char GST compliance status,
 * FY lock state, and presets.
 */
export function getOfflineNumberingConfig(
  sqlite: Database.Database,
  referenceDate?: string
): OfflineNumberingConfig {
  const currentFy = getIndianFinancialYear(referenceDate);
  const meta = getConfiguredMeta(sqlite);
  const prefix = meta.offline_invoice_prefix || DEFAULT_OFFLINE_INVOICE_PREFIX;
  const format = meta.offline_invoice_format || DEFAULT_OFFLINE_INVOICE_FORMAT;
  const confirmedFy = meta.confirmed_offline_fy || null;
  const lastFinalizedFy = meta.last_finalized_offline_fy || null;

  const seqKey = `offline_invoice_seq_${currentFy}`;
  const seqRow = sqlite
    .prepare(`SELECT value FROM sync_meta WHERE key = ?`)
    .get(seqKey) as { value: string } | undefined;
  const nextSequence = Math.max(1, Number(seqRow?.value ?? 1));

  const preview = formatOfflineSequence(format, prefix, currentFy, nextSequence);
  const previewLength = preview.length;
  const compliantWith16CharLimit = previewLength <= GST_MAX_INVOICE_NUMBER_LENGTH;
  const finalizedCountInFy = getFinalizedOfflineCountForFy(sqlite, currentFy);
  const lockedForFy = finalizedCountInFy > 0;
  const requiresFyConfirmation = Boolean(
    lastFinalizedFy && lastFinalizedFy !== currentFy && confirmedFy !== currentFy
  );

  return {
    prefix,
    format,
    currentFy,
    nextSequence,
    preview,
    previewLength,
    compliantWith16CharLimit,
    lockedForFy,
    finalizedCountInFy,
    confirmedFy,
    lastFinalizedFy,
    requiresFyConfirmation,
    caApprovalWarning: compliantWith16CharLimit
      ? 'Format fits the 16-character CGST Rule 46(b) limit. Confirm the separate offline series and GSTR-1 Table 13 reporting with your Chartered Accountant before issuing official offline tax invoices.'
      : `Format produces ${previewLength} characters, exceeding the 16-character CGST Rule 46(b) GSTN portal limit. Switch to a <=16-character CA-approved format (e.g. SE-OFF/2627/0001) before official GST issuance.`,
    presets: buildNumberingPresets(currentFy),
  };
}

/**
 * Updates the offline invoice numbering format.
 * STRICT LOCK: Refuses modifications once the first finalized offline invoice exists in the current FY.
 */
export function updateOfflineNumberingConfig(
  sqlite: Database.Database,
  input: { prefix: string; format: string; ownerId?: string | null; referenceDate?: string }
): OfflineNumberingConfig {
  const current = getOfflineNumberingConfig(sqlite, input.referenceDate);
  if (current.lockedForFy) {
    throw new AppError(
      409,
      `Offline invoice numbering is permanently locked for FY ${current.currentFy} because ${current.finalizedCountInFy} finalized offline invoice(s) have already been issued. Finalized invoice numbers can never be changed.`,
      'NUMBERING_LOCKED'
    );
  }

  const cleanPrefix = input.prefix.trim().toUpperCase();
  const cleanFormat = input.format.trim();

  if (!/^[A-Z0-9-]{1,10}$/.test(cleanPrefix)) {
    throw new AppError(
      400,
      'Prefix must be 1–10 uppercase letters, digits, or hyphens.',
      'INVALID_PREFIX'
    );
  }
  if (!cleanFormat.includes('{SEQ}')) {
    throw new AppError(
      400,
      'Format must include the {SEQ} sequence placeholder.',
      'INVALID_FORMAT'
    );
  }

  const sample = formatOfflineSequence(cleanFormat, cleanPrefix, current.currentFy, 1);
  if (!/^[A-Za-z0-9/-]+$/.test(sample)) {
    throw new AppError(
      400,
      'Generated invoice number may contain only alphanumeric characters, hyphens (-), and slashes (/).',
      'INVALID_FORMAT_CHARS'
    );
  }

  const now = new Date().toISOString();
  sqlite
    .transaction(() => {
      const setMeta = sqlite.prepare(
        `INSERT INTO sync_meta (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      );
      setMeta.run('offline_invoice_prefix', cleanPrefix, now);
      setMeta.run('offline_invoice_format', cleanFormat, now);

      sqlite
        .prepare(
          `INSERT INTO audit_logs (id, user_id, action, entity_type, entity_id, details_json, created_at)
           VALUES (?, ?, 'OFFLINE_NUMBERING_UPDATED', 'SYNC_META', ?, ?, ?)`
        )
        .run(
          crypto.randomUUID(),
          input.ownerId ?? null,
          current.currentFy,
          JSON.stringify({
            previousFormat: current.format,
            newPrefix: cleanPrefix,
            newFormat: cleanFormat,
            sample,
            length: sample.length,
          }),
          now
        );
    })
    .immediate();

  return getOfflineNumberingConfig(sqlite, input.referenceDate);
}

/**
 * Requires explicit owner confirmation before starting a new financial year offline sequence.
 */
export function confirmOfflineFinancialYear(
  sqlite: Database.Database,
  fy: string,
  ownerId?: string | null
): OfflineNumberingConfig {
  if (!/^\d{4}-\d{2}$/.test(fy)) {
    throw new AppError(
      400,
      'Invalid financial year format. Expected YYYY-YY (e.g. 2027-28).',
      'INVALID_FY'
    );
  }

  const now = new Date().toISOString();
  sqlite
    .transaction(() => {
      const setMeta = sqlite.prepare(
        `INSERT INTO sync_meta (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      );
      setMeta.run('confirmed_offline_fy', fy, now);
      sqlite
        .prepare(
          `INSERT INTO sync_meta (key, value, updated_at) VALUES (?, '1', ?)
           ON CONFLICT(key) DO NOTHING`
        )
        .run(`offline_invoice_seq_${fy}`, now);

      sqlite
        .prepare(
          `INSERT INTO audit_logs (id, user_id, action, entity_type, entity_id, details_json, created_at)
           VALUES (?, ?, 'OFFLINE_FY_CONFIRMED', 'SYNC_META', ?, ?, ?)`
        )
        .run(crypto.randomUUID(), ownerId ?? null, fy, JSON.stringify({ fy }), now);
    })
    .immediate();

  return getOfflineNumberingConfig(sqlite, `${fy.slice(0, 4)}-04-01`);
}

/**
 * Non-mutating preview of the next Option A offline GST invoice number.
 */
export function previewNextOfflineInvoiceNumber(
  sqlite: Database.Database,
  invoiceDate?: string
): string {
  return getOfflineNumberingConfig(sqlite, invoiceDate).preview;
}

/**
 * Atomically reserves and increments the next Option A offline GST invoice number.
 * Must be called inside an active BEGIN IMMEDIATE SQLite transaction.
 * Guarantees consecutive, unique numbering that is NEVER altered after finalization or sync,
 * and enforces new-FY confirmation when crossing into a new Indian Financial Year.
 */
export function reserveNextOfflineInvoiceNumber(
  sqlite: Database.Database,
  invoiceDate: string
): string {
  const fy = getIndianFinancialYear(invoiceDate);
  const meta = getConfiguredMeta(sqlite);
  const prefix = meta.offline_invoice_prefix || DEFAULT_OFFLINE_INVOICE_PREFIX;
  const format = meta.offline_invoice_format || DEFAULT_OFFLINE_INVOICE_FORMAT;
  const lastFinalizedFy = meta.last_finalized_offline_fy || null;
  const confirmedFy = meta.confirmed_offline_fy || null;

  if (lastFinalizedFy && lastFinalizedFy !== fy && confirmedFy !== fy) {
    throw new AppError(
      409,
      `New Financial Year (${fy}) detected (previous offline invoices were issued in FY ${lastFinalizedFy}). Please confirm starting the FY ${fy} offline invoice sequence in Settings -> Offline & Sync before finalizing.`,
      'FY_CONFIRMATION_REQUIRED'
    );
  }

  const seqKey = `offline_invoice_seq_${fy}`;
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

  const setMeta = sqlite.prepare(
    `INSERT INTO sync_meta (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  );
  setMeta.run(seqKey, String(seq + 1), now);
  setMeta.run('last_finalized_offline_fy', fy, now);
  if (!confirmedFy) {
    setMeta.run('confirmed_offline_fy', fy, now);
  }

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

/**
 * Atomically reserves the next offline Credit Note (CN-OFF/{FY}/0001) or Debit Note (DN-OFF/{FY}/0001) number.
 * Must be called inside an active BEGIN IMMEDIATE SQLite transaction.
 */
export function reserveNextOfflineNoteNumber(
  sqlite: Database.Database,
  prefix: 'CN-OFF' | 'DN-OFF',
  noteDate: string
): string {
  const fy = getIndianFinancialYear(noteDate);
  const seqKey = `offline_note_seq_${prefix}_${fy}`;
  const now = new Date().toISOString();

  const row = sqlite
    .prepare(`SELECT value FROM sync_meta WHERE key = ?`)
    .get(seqKey) as { value: string } | undefined;
  let seq = Math.max(1, Number(row?.value ?? 1));

  const existsStmt = sqlite.prepare(`SELECT 1 FROM invoices WHERE invoice_number = ? LIMIT 1`);
  let candidate = `${prefix}/${fy}/${String(seq).padStart(4, '0')}`;
  while (existsStmt.get(candidate)) {
    seq += 1;
    candidate = `${prefix}/${fy}/${String(seq).padStart(4, '0')}`;
  }

  sqlite
    .prepare(
      `INSERT INTO sync_meta (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    )
    .run(seqKey, String(seq + 1), now);

  return candidate;
}
