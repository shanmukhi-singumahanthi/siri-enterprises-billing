# SIRI ENTERPRISES — Owner's Daily Business Handover Guide

**Business:** SIRI ENTERPRISES *(House of Ortho Tools)*  
**Owner:** MONAPATI Venkata Narsimha Rao  
**GSTIN:** `37BETPM3591J1ZP` | **MSME / Udyam:** `Udyam-AP-06-0021160`  
**Online Web App (Phone, Tablet & Anywhere):** https://siri-enterprises-billing.vercel.app  
**Local Desktop App (Works Online & Offline):** `http://127.0.0.1:4005` (Desktop icon: **SIRI ENTERPRISES Billing**)

> This guide is written in simple everyday language for daily billing, inventory, payment, offline work, sync, and backup operations. **No coding or terminal commands are needed for routine daily business.**

---

## Quick Daily Routine (At a Glance)

- **Morning:** Double-click **SIRI ENTERPRISES Billing** on your Desktop → sign in → check the top status bar (**ONLINE** green badge).
- **During the Day:** Create GST bills (**New Bill**), print/download PDF, record hospital/doctor payments (**Payments**), and enter supplier purchases (**Purchases**).
- **If Internet Drops:** Keep billing normally! The top bar turns amber (**OFFLINE**). All invoices, payments, and stock updates save safely on your laptop.
- **When Internet Returns:** Confirm automatic sync completes (or click **Sync Now** in the top bar) so every offline bill reaches the cloud database.
- **Evening Closing:** Check that **Pending Sync = 0**, verify today's backup under **Settings → Offline & Sync**, then double-click **Stop SIRI Billing** on your Desktop before shutting down your laptop.

---

## Before Your Very First Official Live Invoice (2 One-Time Business Checks)

1. **Confirm Offline GST Series with Your CA:**
   - Online invoices use your regular sequential series (`SE/{FY}/0001`).
   - Offline invoices use a separate series (`SE-OFF/...`) so online and offline numbers never collide.
   - Before issuing official live offline GST invoices, go to **Settings → Offline & Sync → Offline Invoice Numbering**, choose your CA-approved format of **16 characters or fewer** (for example, `SE-OFF/2627/0001`), and save. *(See [OFFLINE_GST_COMPLIANCE.md](./OFFLINE_GST_COMPLIANCE.md) to share with your CA.)*
2. **Enter Opening Stock Batches:**
   - All **9,556** orthopaedic instruments and implants from your price list are already loaded with `0` opening stock.
   - Enter real opening batches via **Products → Manage Batches** or by recording supplier bills under **Purchases**.

---

## 1. How to Start the Application

You have **two ways** to open SIRI ENTERPRISES, depending on where you are:

### Option A — On Your Business Laptop (Recommended: Works Online + Offline)
1. Go to your Windows **Desktop**.
2. Double-click **`SIRI ENTERPRISES Billing`**.
3. Wait 2–4 seconds. The application window opens automatically at `http://127.0.0.1:4005`.
4. If the application is already running and you accidentally double-click the icon again, it will **not** start a second copy — it simply opens your existing billing window safely.

### Option B — From Your Mobile Phone, Tablet, or Another Computer (Internet Required)
1. Open Chrome or Safari.
2. Go to: **https://siri-enterprises-billing.vercel.app**
3. Sign in with your Owner email and password.

*(Optional)* If you ever want the local server to start automatically whenever Windows turns on, run `desktop\install-shortcuts.ps1 -EnableAutoStart` once.

---

## 2. How to Log In (and Change or Recover Your Password)

This software has **one Owner account only** (no staff accounts or public signup).

1. Enter your **Owner Email** and **Password**.
2. Click **Sign In**.
3. Your session stays active securely in an encrypted HTTP-only browser cookie (works even when switching between Online and Offline mode on your laptop).

### Changing Your Password or Login Email
1. Click **Settings** in the left sidebar.
2. Open the **Owner Account & Security** tab.
3. Update your name/email or set a new strong password (minimum 8 characters with uppercase, lowercase, and a number).

### If You Forget Your Password (Online)
1. On the Sign In screen, click **Forgot Password?**.
2. Enter your Owner email to receive a single-use 30-minute reset link (or use your configured emergency recovery key if set on the server).

---

## 3. How to Create a GST Invoice

1. Click **New Bill** in the left sidebar.
2. **Select or Enter Buyer / Hospital Details:**
   - Choose an existing customer/hospital from the dropdown **OR** type buyer details directly for a new walk-in/one-time billing (tick **Save as New Customer** if you want to save them to your directory).
   - Confirm the buyer's **State & State Code** — the app automatically applies **CGST + SGST** for Andhra Pradesh (`37`) and **IGST** for inter-state hospitals/buyers.
3. **Add Orthopaedic Products Using the Cart:**
   - Search by **Product Name**, **Part Number** (e.g., `251.80`), or **Batch Number**.
   - Select the desired **Batch** (available stock and selling price appear immediately).
   - Click **Add to Cart**.
   - Adding the same product and batch again automatically increases its quantity instead of duplicating the row.
4. **Review Cart & Adjust Quantities/Discounts:**
   - Open the Cart panel to adjust quantity, selling rate (where permitted), or line discount (`%` or ₹).
   - The app prevents selling above available batch stock unless you explicitly check the negative-stock override.
   - Verify Taxable Value, CGST/SGST or IGST, Round Off, Grand Total, and Amount in Words.
5. **Save Draft or Finalize:**
   - Click **Save Draft** if the order is still being confirmed (stock is **not** deducted for drafts, and you can edit or delete drafts freely).
   - Click **Finalize Invoice** when ready to issue the official GST bill. This atomically assigns the unique invoice number, deducts batch stock, records the stock ledger entry, and updates the customer's outstanding balance.

> **Important GST Rule:** Once an invoice is **Finalized**, its number and tax totals are permanently locked. To adjust a finalized bill later, open the invoice and use **Credit Note** (returns/reductions), **Debit Note** (upward rate/tax adjustments), **Cancel Invoice** (restores stock), or **Edit Dispatch/Notes** (audited non-financial fields only).

---

## 4. How to Print, Download PDF, or Share an Invoice

1. After finalizing an invoice (or by clicking any invoice in **All Invoices**), you land on the **Invoice Detail** page.
2. Review the A4 GST tax invoice preview (includes SIRI ENTERPRISES logo, GSTIN, MSME, item table, HSN/SAC, tax summary, bank/UPI details, amount in words, declaration, and signature space).
3. Choose an action from the top toolbar:
   - **Print / Save PDF:** Opens the clean A4 print dialog. Choose your office printer to print, or select **Save as PDF** to download the PDF file.
   - **Share via WhatsApp:** Opens WhatsApp with a pre-filled invoice summary (attach the saved PDF to send to the hospital/doctor).
   - **Email Invoice:** Opens your email client pre-addressed to the buyer with invoice details.
   - **Duplicate Invoice:** Creates a fresh Draft copy of the same items for quick repeat hospital orders.

---

## 5. How to Record Customer Payments

Invoices are **never** marked paid automatically when created — they start as **UNPAID** until you record a payment.

1. Click **Payments** in the left sidebar (or click **Record Payment** directly on an invoice).
2. Click **Record Payment**.
3. Select the **Customer / Hospital**, **Payment Date**, **Amount Received**, and **Payment Method** (`Cash`, `UPI`, `Bank Transfer`, `Cheque`, or `Other`).
4. Enter the UTR / Cheque / Reference Number and any remarks.
5. **Allocate Across Invoices:**
   - Allocate a **full payment** to one bill, a **partial payment** to one bill, or split **one lump-sum payment across multiple pending invoices**.
6. Click **Save Payment**.
   - A unique **Receipt Number** is generated automatically.
   - Invoice statuses update to `PARTIALLY PAID` or `PAID`, and customer outstanding balance reduces immediately.
7. **Print Receipt / Edit / Reverse:**
   - Click **Receipt** on any payment row to print a customer payment receipt.
   - Click **Edit** to fix payment date, method, reference number, or remarks (requires a brief audit reason).
   - Click **Reverse** if a cheque bounces or a bank transfer fails — this cleanly restores the invoice balance and customer outstanding amount with a full audit log.

---

## 6. How to Manage Products, Batches, Purchases & Stock

### Products & Batches (**Products** Menu)
- **Search & Filter:** Search instantly across all 9,556+ ortho items by name, part number, size, material, or batch number; filter by category or stock status.
- **Add / Edit Product:** Click **Add Product** or **Edit** on any row to update name, category, HSN/SAC, part number, size/diameter/length, material, purchase price, selling price, GST rate, or minimum stock alert level. *(Changing a product's price never alters past finalized invoices.)*
- **Manage Batches:** Click **Batches** on any product to add new batches, edit expiry dates/prices, or safely delete unused `0`-stock batches.
- **Activate / Deactivate / Delete:** Products with invoice or purchase history cannot be deleted (to protect accounting records), but can be **Deactivated** cleanly so they disappear from new billing.
- **CSV Import / Export:** Use **Import CSV** for bulk price lists or **Export CSV** to download your catalog for Excel.

### Recording Supplier Purchases (**Purchases** Menu)
1. Add your suppliers once under **Suppliers** (e.g., Hardik International Pvt. Ltd. with GSTIN and state).
2. Under **Purchases**, click **New Purchase**, enter supplier bill number/date, add received items with batch numbers, quantities, purchase prices, and GST rates, and save.
3. Saving a purchase **automatically increases batch stock & product stock** and logs a `PURCHASE` entry in the stock ledger.
4. You can edit purchase metadata/payment status, export purchases to CSV, or cancel an erroneous purchase (which reverses the added stock cleanly).

### Manual Stock Adjustments & Ledger (**Inventory** Menu)
- Use **Adjust Stock** for physical stock counts, damaged/expired implants, or opening balance corrections. Every adjustment requires a **reason** and is permanently logged in the **Stock Movement Ledger** with date, before/after quantities, and Owner ID.
- Check **Low Stock** and **Out of Stock** tabs anytime to plan restocking.

---

## 7. How to Work Without Internet (Offline Mode)

When running on your Windows laptop via the **`SIRI ENTERPRISES Billing`** Desktop shortcut:

1. If your shop Wi-Fi or broadband disconnects, the app **automatically detects** that Neon Cloud is unreachable and switches to **OFFLINE** mode (amber badge in the top status bar).
2. You can also switch manually between **Auto**, **Online**, and **Offline** inside **Settings → Offline & Sync** if your internet is flickering.
3. **Everything essential works 100% offline:**
   - Sign in locally (verified securely against your local encrypted bcrypt hash).
   - Search all 9,556+ products & batches in milliseconds.
   - Add/edit products, categories, batches, customers, suppliers, purchases, and expenses.
   - Create drafts, finalize offline GST invoices (`SE-OFF/...`), issue offline Credit/Debit Notes (`CN-OFF/...`, `DN-OFF/...`), and print A4 PDFs.
   - Record, edit, or reverse payments and print receipts.
   - View all 8 business reports (with CSV exports) and live Dashboard charts.
4. All offline transactions are safely stored inside your permanent local SQLite database (`data/siri-offline.db`) with crash-safe durability — **closing the browser or restarting your laptop will never lose your offline bills.**

---

## 8. How to Synchronize After Reconnecting to Internet

1. When internet returns, the desktop server automatically detects Neon Cloud within seconds and **syncs pending offline transactions automatically** in exact chronological (FIFO) order (if Auto-Sync is enabled, which is on by default).
2. To sync immediately at any time, click **Sync Now** in the top status bar (or inside **Settings → Offline & Sync**).
3. **Built-in Financial Safety Guarantees:**
   - Finalized offline invoice numbers (`SE-OFF/...`) **never change** during sync.
   - Every transaction carries a unique idempotency key — even if internet drops midway or you click **Sync Now** twice, **no invoice, payment, receipt, or stock deduction is ever duplicated**.
   - If a conflict is detected (for example, the same product's stock or price was edited both online on your phone and offline on your laptop), the system **never silently overwrites data**. Instead, it flags the conflict in **Settings → Offline & Sync → Conflicts** showing Local Value, Cloud Value, reason, and recommended action so **you** approve the resolution.

---

## 9. How to Check Pending Synchronization

You can check pending sync status in **three quick places**:
1. **Top Status Bar (Always Visible):** Shows your live badge:
   - **ONLINE** (Green) — Connected to Neon Cloud, all synced.
   - **OFFLINE** (Amber) — Working on local SQLite database.
   - **PENDING SYNC (`N`)** (Blue/Amber) — `N` local records waiting to upload.
   - **SYNCING** (Blue) — Upload currently in progress.
   - **SYNC FAILED** (Red) — Upload interrupted; all local data remains safely preserved for retry.
2. **Settings → Offline & Sync:** View the exact **Sync Queue** table, **Last Successful Sync** timestamp, and any **Open Conflicts**.
3. **Desktop Shortcut `SIRI Billing Status`:** Double-click on your Desktop to see Running/Stopped state, Active Mode, Pending Sync count, Open Conflicts, and latest backup timestamp without opening a browser.

---

## 10. How to Create Backups

Your local offline database (`data/siri-offline.db`) has **both automatic and manual backups**, stored in `data/backups/` with a matching `.sha256` integrity checksum file.

### Automatic Scheduled Backups
1. Open **Settings → Offline & Sync → Local Backups**.
2. Confirm **Automatic Backups** is enabled and choose your preferred schedule (`DAILY` recommended, with daily and weekly retention counts).
3. Backups run quietly in the background using SQLite's hot backup API — **they never interrupt billing.**

### Manual Backup (Anytime — e.g., Before Tax Filing or Laptop Servicing)
1. Open **Settings → Offline & Sync → Local Backups**.
2. Click **Create Backup Now**.
3. Wait 1–2 seconds until you see **"Verified local backup created (SHA-256 ok)"**.
4. *(Best Practice)* Once a week, copy the latest `.db` + `.db.sha256` files from `data\backups\` onto a USB pen drive or external drive for off-device safety.

---

## 11. How to Restore Data from a Backup

1. Open **Settings → Offline & Sync → Local Backups**.
2. Locate the verified backup date/time you want to restore.
3. First click **Verify** on that backup to confirm its SHA-256 checksum and SQLite integrity pass (`Valid`).
4. Click **Restore** and confirm the warning prompt.
5. **Automatic Safety Protection:** Before replacing the database, the system **automatically saves a `pre-restore` backup** of your current database so you can always undo a restore if needed.
6. Refresh the page after restore completes and verify your invoices and stock counts.

---

## 12. What to Do When an Error Occurs

| Situation | What It Means | What To Do |
|-----------|---------------|------------|
| **Top bar shows `OFFLINE`** | Internet/Wi-Fi disconnected or Neon Cloud unreachable | Keep billing normally! Click **Sync Now** once internet returns. |
| **Top bar shows `SYNC FAILED`** | Internet dropped during upload or a record conflict occurred | Do **not** panic — zero data is lost. Open **Settings → Offline & Sync**, check the error or **Conflicts** tab, resolve any conflict, and click **Sync Now**. |
| **"Insufficient stock" on New Bill** | Selected batch has fewer units than entered | Check if another batch has stock, enter the missing purchase under **Purchases**, or record a stock adjustment under **Inventory**. |
| **Desktop shortcut says server didn't start** | A previous process or antivirus blocked startup | Double-click **`SIRI Billing Status`** to inspect status, or double-click **`Stop SIRI Billing`** followed by **`SIRI ENTERPRISES Billing`**. Check `data\desktop-server.err.log` if it repeats. |
| **Online website shows 503 / DB unavailable** | Temporary Neon Cloud or internet outage | Use your local **`SIRI ENTERPRISES Billing`** Desktop shortcut to continue billing offline without waiting. |
| **Too many failed login attempts (`429`)** | Built-in brute-force security lock after 12 failed tries | Wait 15 minutes and sign in carefully with your Owner password (or use **Forgot Password?** online). |
| **Printer cuts off invoice edges** | Browser print margins or scale set too large | In the browser Print dialog, set **Paper Size: A4**, **Margins: Default/Minimum**, **Scale: 100%**, and enable **Background graphics**. |

---

## 13. How to Safely Shut Down (and Safely Update) the Application

### Daily Safe Shutdown (Before Turning Off Your Laptop)
1. Finish and save any open draft invoice.
2. If internet is connected, check that the top bar shows **0 pending sync** (click **Sync Now** if anything is pending).
3. Close the SIRI ENTERPRISES browser window.
4. Double-click **`Stop SIRI Billing`** on your Desktop.
5. Wait until you see: **`SIRI ENTERPRISES stopped cleanly. All local data safely flushed.`**
   - This flushes SQLite's write-ahead log (WAL) cleanly to disk and removes the lockfile.
6. Shut down Windows normally.

*(Note: Even if a sudden power cut happens, SQLite WAL + `FULL` synchronous mode protects committed invoices automatically and recovers cleanly on the next launch.)*

### Safe Software Updates (When New Features Are Released)
1. Ensure your laptop is connected to the internet and all offline transactions are synced (`Pending Sync = 0`).
2. Double-click **`desktop\Update SIRI ENTERPRISES.bat`**.
3. The updater automatically:
   - Stops the local server cleanly,
   - Creates a mandatory verified `pre-update` backup of your local database,
   - Pulls verified updates, rebuilds the offline app, verifies database integrity, and preserves your `.env` and `data/siri-offline.db` completely untouched!

---

## Quick Reference — Desktop Shortcuts & Important Folders

| Item | Location / Purpose |
|------|--------------------|
| **Start App (One-Click)** | Desktop → **`SIRI ENTERPRISES Billing`** |
| **Check Server / Sync Status** | Desktop → **`SIRI Billing Status`** |
| **Safe Shutdown** | Desktop → **`Stop SIRI Billing`** |
| **Online Production URL** | https://siri-enterprises-billing.vercel.app |
| **Local Offline Database** | `data\siri-offline.db` *(Never delete or email this file)* |
| **Local Verified Backups** | `data\backups\` *(Copy weekly to a USB drive)* |
| **CA Compliance Reference** | `docs\OFFLINE_GST_COMPLIANCE.md` |
