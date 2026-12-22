# SIRI ENTERPRISES — Offline GST Invoice Compliance & Accountant Confirmation Checklist

**Company**: SIRI ENTERPRISES  
**GSTIN**: `37BETPM3591J1ZP` (Andhra Pradesh — State Code `37`)  
**MSME / Udyam**: `Udyam-AP-06-0021160`  
**Effective Architecture**: Dual-Mode Online (Neon PostgreSQL) + Offline (Local SQLite) Billing

---

## 1. Invoice Numbering Strategy (Option A — Separate Consecutive Series)

| Mode | Series Format | Example | Storage & Sequence Owner |
| :--- | :--- | :--- | :--- |
| **Online (Cloud / Neon)** | `SE/{FY}/{SEQ}` | `SE/2026-27/0001` | Neon PostgreSQL `company_settings.next_invoice_sequence` |
| **Offline (Local SQLite)** | `SE-OFF/{FY}/{SEQ}` | `SE-OFF/2026-27/0001` | Local SQLite `sync_meta` (`offline_invoice_seq_{FY}`) |
| **Offline Draft (Non-Tax)** | `DRAFT-OFF-{STAMP}` | `DRAFT-OFF-20261222-...` | Local SQLite (temporary until finalized) |
| **Offline Payment Receipt** | `OFF-RCPT/{FY}/{SEQ}` | `OFF-RCPT/2026-27/0001` | Local SQLite `sync_meta` (`offline_receipt_seq_{FY}`) |

### Immutability Guarantee
- Once an offline invoice is **FINALIZED** with number `SE-OFF/{FY}/0001`, that invoice number is **permanently frozen**.
- When the laptop reconnects to the internet and synchronizes with Neon PostgreSQL, the exact `SE-OFF/{FY}/0001` invoice number is preserved in Neon **without re-numbering**.
- The printed invoice handed to the hospital/doctor/buyer matches the synced Neon record and GSTR-1 export 100%.
- Corrections to finalized offline invoices must follow standard GST workflow (Cancellation with reason or Credit/Debit Note), never silent editing.

---

## 2. CRITICAL ITEMS REQUIRING CHARTERED ACCOUNTANT (CA) CONFIRMATION BEFORE OFFICIAL ISSUANCE

> **IMPORTANT**: Confirm the following points with your Chartered Accountant before issuing official offline GST tax invoices to customers.

### 2.1 CRITICAL: CGST Rule 46(b) — 16-Character Maximum Invoice Number Length
- Under **CGST Rule 46(b)**, a GST tax invoice must carry a consecutive serial number **not exceeding sixteen (16) characters**, containing alphabets, numerals, hyphen (`-`), or slash (`/`).
- **Length comparison**:
  - Online series `SE/2026-27/0001` = **15 characters** (within 16-character statutory limit).
  - Configured offline series `SE-OFF/2026-27/0001` = **19 characters** (**exceeds 16 characters**).
  - The GSTN portal (GSTR-1 JSON upload, e-Way Bill portal, and IRP e-Invoice portal) enforces a **strict 16-character validation cap** and may reject invoice numbers longer than 16 characters.
- **Recommended 16-character compliant alternatives (already supported via `sync_meta.offline_invoice_format`)**:
  - `SE-OFF/2627/0001` (**16 characters** — exact prefix `SE-OFF`, compact FY `2627`, 4-digit seq)
  - `SEO/2026-27/0001` (**16 characters** — full FY `2026-27`, 4-digit seq)
  - `SE-O/26-27/0001` (**15 characters**)
- **Action for CA**: Confirm whether to keep `SE-OFF/{FY}/0001` internally or switch to a <=16-character format (e.g. `SE-OFF/2627/0001` or `SEO/2026-27/0001`) before official GSTR-1 filing.

### 2.2 Multiple Consecutive Series in GSTR-1 Table 13 (Document Summary)
- Indian GST law permits multiple consecutive invoice series within a financial year (e.g., separate series for online counter vs. offline billing counter), provided:
  1. Each series is unique and consecutive with no skipped/unaccounted numbers.
  2. **Both series (`SE/...` and `SE-OFF/...`) are separately disclosed in GSTR-1 Table 13 (Documents Issued)** each month/quarter (`From` serial number, `To` serial number, Total Issued, Cancelled, Net Issued).
- **Action for CA**: Confirm monthly GSTR-1 Table 13 reporting for both `SE/` and `SE-OFF/` series.

### 2.3 Single Offline Counter Assumption (One Billing Laptop per Offline Prefix)
- The `SE-OFF/{FY}/{SEQ}` counter lives locally inside `data/siri-offline.db` on **one designated offline billing laptop**.
- If SIRI ENTERPRISES later uses **two or more offline laptops simultaneously**, each machine MUST have its own unique offline prefix (e.g., `SEO1/...`, `SEO2/...`) to guarantee zero duplicate invoice numbers.

### 2.4 Financial Year Reset (April 1)
- Indian GST Financial Year runs from **April 1 to March 31** (e.g. `2026-27`).
- Both online and offline series automatically derive `{FY}` from `invoiceDate` and maintain separate consecutive counters per financial year (`offline_invoice_seq_{FY}`).
- **Action for CA**: Confirm back-dated invoices across March 31 / April 1 boundaries are avoided or handled under CA guidance.

### 2.5 E-Invoicing (IRP) & E-Way Bill Applicability
- **e-Invoicing (IRN + QR Code)**: Mandatory if aggregate turnover exceeds ₹5 Crore (threshold subject to CBIC notifications). E-Invoice IRN generation requires live internet connectivity to IRP — an offline invoice cannot carry an IRN until synced and submitted online.
- **e-Way Bill**: Mandatory for consignment movement exceeding ₹50,000 (intra-state/inter-state threshold as notified in Andhra Pradesh). Must be generated online prior to dispatch where applicable.
- **Action for CA**: Confirm whether SIRI ENTERPRISES is currently below the mandatory e-Invoicing threshold and confirm SOP for ₹50,000+ dispatches generated during internet outages.

### 2.6 Intra-State vs Inter-State Tax & HSN Summary
- Offline billing uses the **exact same authoritative GST calculation engine** (`server/utils/gst.ts`) as online billing:
  - Registered state `37` (Andhra Pradesh) → Place of Supply `37`: splits GST equally into **CGST + SGST**.
  - Place of Supply != `37`: applies **IGST**.
  - Supports mixed GST rates (`0%`, `5%`, `12%`, `18%`, `28%`) per product line and prints full HSN/SAC tax summary table + Indian rupee words.
  - Round-off is computed to nearest rupee (`grandTotal = Math.round(rawTotal)`).

---

## 3. Operational Safeguards Built Into the System

1. **Zero Double Stock Deduction**: Every offline invoice finalization deducts local SQLite stock once and queues a unique `client_tx_id`. During sync to Neon, the sync engine checks both `invoice_number` uniqueness and existing `stock_movements` (`reference_id + movement_type = 'SALE'`) before applying any stock deduction on Neon.
2. **Failure Preservation**: If internet drops mid-sync or Neon rejects a request, the Neon transaction rolls back cleanly and all local offline invoices, payments, customers, and `sync_queue` entries remain untouched with status `SYNC_FAILED` for safe retry.
3. **No Plaintext Credentials**: Local offline authentication verifies the Owner's password against the `bcrypt` hash synced from Neon and issues standard HTTP-only signed JWT session cookies.
