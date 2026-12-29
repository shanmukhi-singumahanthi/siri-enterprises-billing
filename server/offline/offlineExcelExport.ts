import type { Router } from 'express';
import { openOfflineDb } from './db.js';
import { offlineRuntime } from './runtime.js';
import { requireOfflineOwner } from './auth.js';
import { AppError, asyncHandler } from '../middleware/errorHandler.js';
import { round2 } from '../utils/gst.js';
import {
  buildExcelDownloadFilename,
  buildExcelWorkbookBuffer,
  EXCEL_REPORT_CATALOG,
  formatIsoDateForExcel,
  isExcelReportType,
  type ExcelReportType,
  type ExcelSheetSpec,
} from '../utils/excelReports.js';
import { SIRI_COMPANY_DEFAULTS } from '../../shared/types.js';

function getSqlite() {
  return openOfflineDb(offlineRuntime.getDbPathOverride()).sqlite;
}

function parseDateRange(query: Record<string, unknown>) {
  const today = new Date();
  const defaultTo = today.toISOString().slice(0, 10);
  const fyStartYear = today.getMonth() + 1 >= 4 ? today.getFullYear() : today.getFullYear() - 1;
  const defaultFrom = `${fyStartYear}-04-01`;

  const fromRaw = String(query.fromDate ?? '').trim();
  const toRaw = String(query.toDate ?? '').trim();
  const fromDate = /^\d{4}-\d{2}-\d{2}$/.test(fromRaw) ? fromRaw : defaultFrom;
  const toDate = /^\d{4}-\d{2}-\d{2}$/.test(toRaw) ? toRaw : defaultTo;

  return { fromDate, toDate };
}

function stockStatusLabel(currentStock: number, minLevel: number): string {
  if (currentStock <= 0) return 'OUT OF STOCK';
  if (currentStock <= minLevel) return 'LOW STOCK';
  return 'IN STOCK';
}

function expiryStatusLabel(expiryDate: string | null): { daysToExpiry: number | null; status: string } {
  if (!expiryDate) return { daysToExpiry: null, status: 'No Expiry Date' };
  const todayMs = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`).getTime();
  const expMs = new Date(`${expiryDate}T00:00:00Z`).getTime();
  if (Number.isNaN(expMs)) return { daysToExpiry: null, status: 'Invalid Date' };
  const days = Math.round((expMs - todayMs) / (1000 * 60 * 60 * 24));
  if (days < 0) return { daysToExpiry: days, status: 'EXPIRED' };
  if (days <= 90) return { daysToExpiry: days, status: 'EXPIRING SOON (<=90d)' };
  return { daysToExpiry: days, status: 'VALID' };
}

function generateOfflineExcelSheets(
  reportType: ExcelReportType,
  fromDate: string,
  toDate: string
): ExcelSheetSpec[] {
  const sqlite = getSqlite();
  const company = sqlite
    .prepare(`SELECT company_name, gstin FROM company_settings LIMIT 1`)
    .get() as { company_name?: string; gstin?: string } | undefined;
  const companyName = company?.company_name || SIRI_COMPANY_DEFAULTS.companyName;
  const gstin = company?.gstin || SIRI_COMPANY_DEFAULTS.gstin;
  const periodLabel = EXCEL_REPORT_CATALOG[reportType].dateScoped
    ? `${formatIsoDateForExcel(fromDate)} to ${formatIsoDateForExcel(toDate)}`
    : `As of ${formatIsoDateForExcel(new Date().toISOString().slice(0, 10))}`;

  switch (reportType) {
    case 'current-stock': {
      const rows = sqlite
        .prepare(
          `SELECT p.part_number, p.name, c.name AS category_name, p.product_size, p.material,
                  p.hsn_sac_code, p.unit, p.current_stock, p.minimum_stock_level,
                  p.selling_price, p.gst_rate
           FROM products p
           LEFT JOIN product_categories c ON p.category_id = c.id
           WHERE p.is_active = 1
           ORDER BY p.name ASC, p.part_number ASC`
        )
        .all() as Array<Record<string, any>>;

      let totalQty = 0;
      const mapped = rows.map((r, i) => {
        const qty = Number(r.current_stock || 0);
        const min = Number(r.minimum_stock_level || 0);
        totalQty += qty;
        return {
          sno: i + 1,
          partNumber: r.part_number,
          name: r.name,
          category: r.category_name || '',
          size: r.product_size || '',
          material: r.material || '',
          hsn: r.hsn_sac_code,
          unit: r.unit,
          currentStock: qty,
          minStock: min,
          sellingPrice: Number(r.selling_price || 0),
          gstRate: Number(r.gst_rate || 0),
          status: stockStatusLabel(qty, min),
        };
      });

      return [
        {
          sheetName: 'Current Stock',
          reportTitle: EXCEL_REPORT_CATALOG['current-stock'].title,
          periodLabel,
          companyName,
          gstin,
          columns: [
            { header: 'S.No', key: 'sno', format: 'int', width: 8 },
            { header: 'Part Number', key: 'partNumber', width: 16 },
            { header: 'Product Name', key: 'name', width: 36 },
            { header: 'Category', key: 'category', width: 22 },
            { header: 'Size', key: 'size', width: 14 },
            { header: 'Material', key: 'material', width: 16 },
            { header: 'HSN/SAC', key: 'hsn', width: 12 },
            { header: 'Unit', key: 'unit', width: 9 },
            { header: 'Available Stock', key: 'currentStock', format: 'int', width: 15 },
            { header: 'Min Stock Level', key: 'minStock', format: 'int', width: 15 },
            { header: 'Selling Price (₹)', key: 'sellingPrice', format: 'currency', width: 16 },
            { header: 'GST %', key: 'gstRate', format: 'percent', width: 10 },
            { header: 'Availability Status', key: 'status', width: 16 },
          ],
          rows: mapped,
          totalsRow: {
            partNumber: 'TOTAL',
            name: `${rows.length} Active Products`,
            currentStock: totalQty,
          },
        },
      ];
    }

    case 'stock-performance': {
      const allProducts = sqlite
        .prepare(
          `SELECT p.id, p.part_number, p.name, c.name AS category_name, p.unit,
                  p.opening_stock, p.current_stock
           FROM products p
           LEFT JOIN product_categories c ON p.category_id = c.id
           WHERE p.is_active = 1
           ORDER BY p.name ASC, p.part_number ASC`
        )
        .all() as Array<Record<string, any>>;

      const periodMovements = sqlite
        .prepare(
          `SELECT product_id, movement_type, quantity_change
           FROM stock_movements
           WHERE substr(created_at, 1, 10) >= ? AND substr(created_at, 1, 10) <= ?`
        )
        .all(fromDate, toDate) as Array<{
        product_id: string;
        movement_type: string;
        quantity_change: number;
      }>;

      const movMap = new Map<
        string,
        { purchased: number; sold: number; adjustedIn: number; adjustedOut: number; movementCount: number }
      >();
      for (const m of periodMovements) {
        const entry = movMap.get(m.product_id) || {
          purchased: 0,
          sold: 0,
          adjustedIn: 0,
          adjustedOut: 0,
          movementCount: 0,
        };
        entry.movementCount += 1;
        const delta = Number(m.quantity_change || 0);
        if (m.movement_type === 'PURCHASE' || m.movement_type === 'OPENING') {
          entry.purchased += Math.max(0, delta);
        } else if (m.movement_type === 'SALE') {
          entry.sold += Math.abs(delta);
        } else if (m.movement_type === 'SALE_REVERSAL' || m.movement_type === 'CREDIT_NOTE') {
          entry.sold -= Math.abs(delta);
        } else if (delta >= 0) {
          entry.adjustedIn += delta;
        } else {
          entry.adjustedOut += Math.abs(delta);
        }
        movMap.set(m.product_id, entry);
      }

      let totOpen = 0;
      let totPurch = 0;
      let totSold = 0;
      let totNetAdj = 0;
      let totMoves = 0;
      let totClose = 0;

      const mapped = allProducts.map((p, i) => {
        const m = movMap.get(p.id) || {
          purchased: 0,
          sold: 0,
          adjustedIn: 0,
          adjustedOut: 0,
          movementCount: 0,
        };
        const opening = Number(p.opening_stock || 0);
        const closing = Number(p.current_stock || 0);
        const netAdj = m.adjustedIn - m.adjustedOut;
        totOpen += opening;
        totPurch += m.purchased;
        totSold += m.sold;
        totNetAdj += netAdj;
        totMoves += m.movementCount;
        totClose += closing;
        return {
          sno: i + 1,
          partNumber: p.part_number,
          name: p.name,
          category: p.category_name || '',
          unit: p.unit,
          openingStock: opening,
          purchased: m.purchased,
          sold: m.sold,
          netAdjustments: netAdj,
          movementCount: m.movementCount,
          closingStock: closing,
        };
      });

      return [
        {
          sheetName: 'Stock Performance',
          reportTitle: EXCEL_REPORT_CATALOG['stock-performance'].title,
          periodLabel,
          companyName,
          gstin,
          columns: [
            { header: 'S.No', key: 'sno', format: 'int', width: 8 },
            { header: 'Part Number', key: 'partNumber', width: 16 },
            { header: 'Product Name', key: 'name', width: 36 },
            { header: 'Category', key: 'category', width: 22 },
            { header: 'Unit', key: 'unit', width: 9 },
            { header: 'Opening Stock', key: 'openingStock', format: 'int', width: 14 },
            { header: 'Purchases In', key: 'purchased', format: 'int', width: 14 },
            { header: 'Sales Out', key: 'sold', format: 'int', width: 13 },
            { header: 'Net Adjustments', key: 'netAdjustments', format: 'int', width: 15 },
            { header: 'Total Movements', key: 'movementCount', format: 'int', width: 15 },
            { header: 'Closing Stock', key: 'closingStock', format: 'int', width: 14 },
          ],
          rows: mapped,
          totalsRow: {
            partNumber: 'TOTAL',
            name: `${allProducts.length} Active Products`,
            openingStock: totOpen,
            purchased: totPurch,
            sold: totSold,
            netAdjustments: totNetAdj,
            movementCount: totMoves,
            closingStock: totClose,
          },
        },
      ];
    }

    case 'low-out-of-stock': {
      const rows = sqlite
        .prepare(
          `SELECT p.part_number, p.name, c.name AS category_name, p.product_size, p.material,
                  p.unit, p.current_stock, p.minimum_stock_level, p.purchase_price,
                  s.name AS supplier_name
           FROM products p
           LEFT JOIN product_categories c ON p.category_id = c.id
           LEFT JOIN suppliers s ON p.default_supplier_id = s.id
           WHERE p.is_active = 1 AND p.current_stock <= p.minimum_stock_level
           ORDER BY p.current_stock ASC, p.name ASC`
        )
        .all() as Array<Record<string, any>>;

      let totalShortfall = 0;
      const mapped = rows.map((r, i) => {
        const cur = Number(r.current_stock || 0);
        const min = Number(r.minimum_stock_level || 0);
        const shortfall = Math.max(0, min - cur);
        totalShortfall += shortfall;
        return {
          sno: i + 1,
          partNumber: r.part_number,
          name: r.name,
          category: r.category_name || '',
          size: r.product_size || '',
          material: r.material || '',
          unit: r.unit,
          currentStock: cur,
          minStock: min,
          shortfall,
          purchasePrice: Number(r.purchase_price || 0),
          supplier: r.supplier_name || '',
          status: cur <= 0 ? 'OUT OF STOCK' : 'LOW STOCK',
        };
      });

      return [
        {
          sheetName: 'Low & Out of Stock',
          reportTitle: EXCEL_REPORT_CATALOG['low-out-of-stock'].title,
          periodLabel,
          companyName,
          gstin,
          columns: [
            { header: 'S.No', key: 'sno', format: 'int', width: 8 },
            { header: 'Part Number', key: 'partNumber', width: 16 },
            { header: 'Product Name', key: 'name', width: 36 },
            { header: 'Category', key: 'category', width: 22 },
            { header: 'Size', key: 'size', width: 14 },
            { header: 'Material', key: 'material', width: 15 },
            { header: 'Unit', key: 'unit', width: 9 },
            { header: 'Current Stock', key: 'currentStock', format: 'int', width: 14 },
            { header: 'Min Stock Level', key: 'minStock', format: 'int', width: 15 },
            { header: 'Reorder Shortfall', key: 'shortfall', format: 'int', width: 16 },
            { header: 'Last Purchase Rate (₹)', key: 'purchasePrice', format: 'currency', width: 18 },
            { header: 'Default Supplier', key: 'supplier', width: 22 },
            { header: 'Alert Level', key: 'status', width: 15 },
          ],
          rows: mapped,
          totalsRow: {
            partNumber: 'TOTAL',
            name: `${rows.length} Products Needing Attention`,
            shortfall: totalShortfall,
          },
        },
      ];
    }

    case 'stock-valuation': {
      const rows = sqlite
        .prepare(
          `SELECT p.part_number, p.name, c.name AS category_name, p.product_size, p.material,
                  p.hsn_sac_code, p.unit, p.current_stock, p.purchase_price, p.selling_price, p.gst_rate
           FROM products p
           LEFT JOIN product_categories c ON p.category_id = c.id
           WHERE p.is_active = 1
           ORDER BY p.name ASC, p.part_number ASC`
        )
        .all() as Array<Record<string, any>>;

      let totQty = 0;
      let totPurchaseVal = 0;
      let totSellingVal = 0;
      let totMargin = 0;

      const mapped = rows.map((r, i) => {
        const qty = Number(r.current_stock || 0);
        const pPrice = Number(r.purchase_price || 0);
        const sPrice = Number(r.selling_price || 0);
        const pVal = round2(qty * pPrice);
        const sVal = round2(qty * sPrice);
        const margin = round2(sVal - pVal);
        totQty += qty;
        totPurchaseVal = round2(totPurchaseVal + pVal);
        totSellingVal = round2(totSellingVal + sVal);
        totMargin = round2(totMargin + margin);
        return {
          sno: i + 1,
          partNumber: r.part_number,
          name: r.name,
          category: r.category_name || '',
          size: r.product_size || '',
          material: r.material || '',
          hsn: r.hsn_sac_code,
          unit: r.unit,
          currentStock: qty,
          purchasePrice: pPrice,
          sellingPrice: sPrice,
          purchaseValue: pVal,
          sellingValue: sVal,
          potentialMargin: margin,
          gstRate: Number(r.gst_rate || 0),
        };
      });

      return [
        {
          sheetName: 'Stock Valuation',
          reportTitle: EXCEL_REPORT_CATALOG['stock-valuation'].title,
          periodLabel,
          companyName,
          gstin,
          columns: [
            { header: 'S.No', key: 'sno', format: 'int', width: 8 },
            { header: 'Part Number', key: 'partNumber', width: 16 },
            { header: 'Product Name', key: 'name', width: 36 },
            { header: 'Category', key: 'category', width: 22 },
            { header: 'Size', key: 'size', width: 13 },
            { header: 'Material', key: 'material', width: 15 },
            { header: 'HSN/SAC', key: 'hsn', width: 12 },
            { header: 'Unit', key: 'unit', width: 9 },
            { header: 'Stock Qty', key: 'currentStock', format: 'int', width: 12 },
            { header: 'Purchase Rate (₹)', key: 'purchasePrice', format: 'currency', width: 16 },
            { header: 'Selling Rate (₹)', key: 'sellingPrice', format: 'currency', width: 16 },
            { header: 'Purchase Value (₹)', key: 'purchaseValue', format: 'currency', width: 18 },
            { header: 'Selling Value (₹)', key: 'sellingValue', format: 'currency', width: 18 },
            { header: 'Est. Margin Value (₹)', key: 'potentialMargin', format: 'currency', width: 18 },
            { header: 'GST %', key: 'gstRate', format: 'percent', width: 10 },
          ],
          rows: mapped,
          totalsRow: {
            partNumber: 'TOTAL',
            name: `${rows.length} Active Products`,
            currentStock: totQty,
            purchaseValue: totPurchaseVal,
            sellingValue: totSellingVal,
            potentialMargin: totMargin,
          },
        },
      ];
    }

    case 'product-catalogue': {
      const rows = sqlite
        .prepare(
          `SELECT p.part_number, p.name, c.name AS category_name, p.description, p.product_size,
                  p.diameter, p.length, p.material, p.hsn_sac_code, p.unit,
                  p.purchase_price, p.selling_price, p.gst_rate, p.opening_stock,
                  p.current_stock, p.minimum_stock_level, s.name AS supplier_name, p.is_active
           FROM products p
           LEFT JOIN product_categories c ON p.category_id = c.id
           LEFT JOIN suppliers s ON p.default_supplier_id = s.id
           ORDER BY p.name ASC, p.part_number ASC`
        )
        .all() as Array<Record<string, any>>;

      let totStock = 0;
      const mapped = rows.map((r, i) => {
        const cur = Number(r.current_stock || 0);
        totStock += cur;
        return {
          sno: i + 1,
          partNumber: r.part_number,
          name: r.name,
          category: r.category_name || '',
          description: r.description || '',
          size: r.product_size || '',
          diameter: r.diameter || '',
          length: r.length || '',
          material: r.material || '',
          hsn: r.hsn_sac_code,
          unit: r.unit,
          purchasePrice: Number(r.purchase_price || 0),
          sellingPrice: Number(r.selling_price || 0),
          gstRate: Number(r.gst_rate || 0),
          openingStock: Number(r.opening_stock || 0),
          currentStock: cur,
          minStock: Number(r.minimum_stock_level || 0),
          supplier: r.supplier_name || '',
          active: r.is_active === 1 ? 'Active' : 'Inactive',
        };
      });

      return [
        {
          sheetName: 'Product Catalogue',
          reportTitle: EXCEL_REPORT_CATALOG['product-catalogue'].title,
          periodLabel,
          companyName,
          gstin,
          columns: [
            { header: 'S.No', key: 'sno', format: 'int', width: 8 },
            { header: 'Part Number', key: 'partNumber', width: 16 },
            { header: 'Product Name', key: 'name', width: 38 },
            { header: 'Category', key: 'category', width: 22 },
            { header: 'Description', key: 'description', width: 26 },
            { header: 'Size', key: 'size', width: 13 },
            { header: 'Diameter', key: 'diameter', width: 12 },
            { header: 'Length', key: 'length', width: 12 },
            { header: 'Material', key: 'material', width: 15 },
            { header: 'HSN/SAC', key: 'hsn', width: 12 },
            { header: 'Unit', key: 'unit', width: 9 },
            { header: 'Purchase Rate (₹)', key: 'purchasePrice', format: 'currency', width: 16 },
            { header: 'Selling Rate (₹)', key: 'sellingPrice', format: 'currency', width: 16 },
            { header: 'GST %', key: 'gstRate', format: 'percent', width: 10 },
            { header: 'Opening Stock', key: 'openingStock', format: 'int', width: 14 },
            { header: 'Current Stock', key: 'currentStock', format: 'int', width: 14 },
            { header: 'Min Stock', key: 'minStock', format: 'int', width: 12 },
            { header: 'Default Supplier', key: 'supplier', width: 22 },
            { header: 'Status', key: 'active', width: 11 },
          ],
          rows: mapped,
          totalsRow: {
            partNumber: 'TOTAL',
            name: `${rows.length} Total Catalogue Items`,
            currentStock: totStock,
          },
        },
      ];
    }

    case 'purchases': {
      const rows = sqlite
        .prepare(
          `SELECT p.purchase_invoice_number, p.purchase_date, s.name AS supplier_name,
                  s.gstin AS supplier_gstin, p.status, p.payment_status,
                  p.taxable_amount, p.cgst_amount, p.sgst_amount, p.igst_amount,
                  p.total_tax, p.grand_total, p.paid_amount, p.notes
           FROM purchases p
           INNER JOIN suppliers s ON p.supplier_id = s.id
           WHERE p.purchase_date >= ? AND p.purchase_date <= ?
           ORDER BY p.purchase_date DESC, p.created_at DESC`
        )
        .all(fromDate, toDate) as Array<Record<string, any>>;

      let totTaxable = 0;
      let totCgst = 0;
      let totSgst = 0;
      let totIgst = 0;
      let totTax = 0;
      let totGrand = 0;
      let totPaid = 0;
      let totBalance = 0;

      const mapped = rows.map((r, i) => {
        const taxable = Number(r.taxable_amount || 0);
        const cgst = Number(r.cgst_amount || 0);
        const sgst = Number(r.sgst_amount || 0);
        const igst = Number(r.igst_amount || 0);
        const tax = Number(r.total_tax || 0);
        const grand = Number(r.grand_total || 0);
        const paid = Number(r.paid_amount || 0);
        const bal = round2(Math.max(0, grand - paid));
        if (r.status !== 'CANCELLED') {
          totTaxable = round2(totTaxable + taxable);
          totCgst = round2(totCgst + cgst);
          totSgst = round2(totSgst + sgst);
          totIgst = round2(totIgst + igst);
          totTax = round2(totTax + tax);
          totGrand = round2(totGrand + grand);
          totPaid = round2(totPaid + paid);
          totBalance = round2(totBalance + bal);
        }
        return {
          sno: i + 1,
          invoiceNo: r.purchase_invoice_number,
          date: r.purchase_date,
          supplier: r.supplier_name,
          gstin: r.supplier_gstin || '',
          status: r.status,
          paymentStatus: r.payment_status,
          taxable,
          cgst,
          sgst,
          igst,
          totalTax: tax,
          grandTotal: grand,
          paid,
          balance: bal,
          notes: r.notes || '',
        };
      });

      return [
        {
          sheetName: 'Purchase Report',
          reportTitle: EXCEL_REPORT_CATALOG.purchases.title,
          periodLabel,
          companyName,
          gstin,
          columns: [
            { header: 'S.No', key: 'sno', format: 'int', width: 8 },
            { header: 'Purchase Invoice No', key: 'invoiceNo', width: 20 },
            { header: 'Purchase Date', key: 'date', format: 'date', width: 14 },
            { header: 'Supplier Name', key: 'supplier', width: 28 },
            { header: 'Supplier GSTIN', key: 'gstin', width: 18 },
            { header: 'Status', key: 'status', width: 13 },
            { header: 'Payment Status', key: 'paymentStatus', width: 15 },
            { header: 'Taxable (₹)', key: 'taxable', format: 'currency', width: 15 },
            { header: 'CGST (₹)', key: 'cgst', format: 'currency', width: 13 },
            { header: 'SGST (₹)', key: 'sgst', format: 'currency', width: 13 },
            { header: 'IGST (₹)', key: 'igst', format: 'currency', width: 13 },
            { header: 'Total GST (₹)', key: 'totalTax', format: 'currency', width: 14 },
            { header: 'Grand Total (₹)', key: 'grandTotal', format: 'currency', width: 16 },
            { header: 'Paid (₹)', key: 'paid', format: 'currency', width: 14 },
            { header: 'Payable Balance (₹)', key: 'balance', format: 'currency', width: 17 },
            { header: 'Notes', key: 'notes', width: 22 },
          ],
          rows: mapped,
          totalsRow: {
            invoiceNo: 'TOTAL (Confirmed)',
            supplier: `${rows.length} Purchase Entries`,
            taxable: totTaxable,
            cgst: totCgst,
            sgst: totSgst,
            igst: totIgst,
            totalTax: totTax,
            grandTotal: totGrand,
            paid: totPaid,
            balance: totBalance,
          },
        },
      ];
    }

    case 'sales': {
      const rows = sqlite
        .prepare(
          `SELECT invoice_number, invoice_type, invoice_date, due_date, buyer_name,
                  hospital_name, buyer_gstin, place_of_supply_state, tax_type,
                  total_discount, taxable_amount, cgst_amount, sgst_amount, igst_amount,
                  total_tax, round_off, grand_total, paid_amount, balance_due, payment_status
           FROM invoices
           WHERE status = 'FINALIZED' AND invoice_date >= ? AND invoice_date <= ?
           ORDER BY invoice_date DESC, invoice_number DESC`
        )
        .all(fromDate, toDate) as Array<Record<string, any>>;

      let totTaxable = 0;
      let totCgst = 0;
      let totSgst = 0;
      let totIgst = 0;
      let totTax = 0;
      let totGrand = 0;
      let totPaid = 0;
      let totBal = 0;

      const mapped = rows.map((r, i) => {
        const sign = r.invoice_type === 'CREDIT_NOTE' ? -1 : 1;
        const taxable = round2(Number(r.taxable_amount || 0) * sign);
        const cgst = round2(Number(r.cgst_amount || 0) * sign);
        const sgst = round2(Number(r.sgst_amount || 0) * sign);
        const igst = round2(Number(r.igst_amount || 0) * sign);
        const tax = round2(Number(r.total_tax || 0) * sign);
        const grand = round2(Number(r.grand_total || 0) * sign);
        const paid = Number(r.paid_amount || 0);
        const bal = Number(r.balance_due || 0);

        totTaxable = round2(totTaxable + taxable);
        totCgst = round2(totCgst + cgst);
        totSgst = round2(totSgst + sgst);
        totIgst = round2(totIgst + igst);
        totTax = round2(totTax + tax);
        totGrand = round2(totGrand + grand);
        totPaid = round2(totPaid + paid);
        totBal = round2(totBal + bal);

        return {
          sno: i + 1,
          invoiceNumber: r.invoice_number,
          type: r.invoice_type,
          date: r.invoice_date,
          dueDate: r.due_date || '',
          buyer: r.buyer_name,
          hospital: r.hospital_name || '',
          buyerGstin: r.buyer_gstin || '',
          placeOfSupply: r.place_of_supply_state,
          taxType: r.tax_type,
          discount: Number(r.total_discount || 0),
          taxable,
          cgst,
          sgst,
          igst,
          totalTax: tax,
          roundOff: Number(r.round_off || 0),
          grandTotal: grand,
          paid,
          balanceDue: bal,
          paymentStatus: r.payment_status,
        };
      });

      return [
        {
          sheetName: 'Sales Report',
          reportTitle: EXCEL_REPORT_CATALOG.sales.title,
          periodLabel,
          companyName,
          gstin,
          columns: [
            { header: 'S.No', key: 'sno', format: 'int', width: 8 },
            { header: 'Invoice No', key: 'invoiceNumber', width: 20 },
            { header: 'Doc Type', key: 'type', width: 14 },
            { header: 'Invoice Date', key: 'date', format: 'date', width: 14 },
            { header: 'Due Date', key: 'dueDate', format: 'date', width: 14 },
            { header: 'Buyer Name', key: 'buyer', width: 26 },
            { header: 'Hospital / Clinic', key: 'hospital', width: 24 },
            { header: 'Buyer GSTIN', key: 'buyerGstin', width: 18 },
            { header: 'Place of Supply', key: 'placeOfSupply', width: 18 },
            { header: 'Tax Mode', key: 'taxType', width: 14 },
            { header: 'Discount (₹)', key: 'discount', format: 'currency', width: 13 },
            { header: 'Taxable (₹)', key: 'taxable', format: 'currency', width: 15 },
            { header: 'CGST (₹)', key: 'cgst', format: 'currency', width: 13 },
            { header: 'SGST (₹)', key: 'sgst', format: 'currency', width: 13 },
            { header: 'IGST (₹)', key: 'igst', format: 'currency', width: 13 },
            { header: 'Total GST (₹)', key: 'totalTax', format: 'currency', width: 14 },
            { header: 'Round Off (₹)', key: 'roundOff', format: 'currency', width: 13 },
            { header: 'Grand Total (₹)', key: 'grandTotal', format: 'currency', width: 16 },
            { header: 'Paid (₹)', key: 'paid', format: 'currency', width: 14 },
            { header: 'Balance Due (₹)', key: 'balanceDue', format: 'currency', width: 15 },
            { header: 'Payment Status', key: 'paymentStatus', width: 15 },
          ],
          rows: mapped,
          totalsRow: {
            invoiceNumber: 'NET TOTAL',
            buyer: `${rows.length} Finalized Docs`,
            taxable: totTaxable,
            cgst: totCgst,
            sgst: totSgst,
            igst: totIgst,
            totalTax: totTax,
            grandTotal: totGrand,
            paid: totPaid,
            balanceDue: totBal,
          },
        },
      ];
    }

    case 'batch-expiry': {
      const rows = sqlite
        .prepare(
          `SELECT p.part_number, p.name AS product_name, p.material, p.unit,
                  b.batch_number, s.name AS supplier_name, b.manufacturing_date,
                  b.expiry_date, b.opening_quantity, b.current_quantity,
                  b.purchase_price, b.selling_price
           FROM product_batches b
           INNER JOIN products p ON b.product_id = p.id
           LEFT JOIN suppliers s ON b.supplier_id = s.id
           ORDER BY CASE WHEN b.expiry_date IS NULL THEN 1 ELSE 0 END, b.expiry_date ASC, p.name ASC`
        )
        .all() as Array<Record<string, any>>;

      let totQty = 0;
      let totPurchaseVal = 0;
      let totSellingVal = 0;

      const mapped = rows.map((r, i) => {
        const exp = expiryStatusLabel(r.expiry_date || null);
        const curQty = Number(r.current_quantity || 0);
        const pPrice = Number(r.purchase_price || 0);
        const sPrice = Number(r.selling_price || 0);
        const pVal = round2(curQty * pPrice);
        const sVal = round2(curQty * sPrice);
        totQty += curQty;
        totPurchaseVal = round2(totPurchaseVal + pVal);
        totSellingVal = round2(totSellingVal + sVal);
        return {
          sno: i + 1,
          partNumber: r.part_number,
          productName: r.product_name,
          material: r.material || '',
          batchNumber: r.batch_number,
          supplier: r.supplier_name || '',
          mfgDate: r.manufacturing_date || '',
          expiryDate: r.expiry_date || '',
          daysToExpiry: exp.daysToExpiry,
          expiryStatus: exp.status,
          unit: r.unit,
          openingQty: Number(r.opening_quantity || 0),
          currentQty: curQty,
          purchasePrice: pPrice,
          sellingPrice: sPrice,
          purchaseValue: pVal,
          sellingValue: sVal,
        };
      });

      return [
        {
          sheetName: 'Batch & Expiry',
          reportTitle: EXCEL_REPORT_CATALOG['batch-expiry'].title,
          periodLabel,
          companyName,
          gstin,
          columns: [
            { header: 'S.No', key: 'sno', format: 'int', width: 8 },
            { header: 'Part Number', key: 'partNumber', width: 16 },
            { header: 'Product Name', key: 'productName', width: 34 },
            { header: 'Material', key: 'material', width: 14 },
            { header: 'Batch Number', key: 'batchNumber', width: 18 },
            { header: 'Supplier', key: 'supplier', width: 22 },
            { header: 'Mfg Date', key: 'mfgDate', format: 'date', width: 13 },
            { header: 'Expiry Date', key: 'expiryDate', format: 'date', width: 13 },
            { header: 'Days to Expiry', key: 'daysToExpiry', format: 'int', width: 14 },
            { header: 'Expiry Status', key: 'expiryStatus', width: 20 },
            { header: 'Unit', key: 'unit', width: 8 },
            { header: 'Opening Qty', key: 'openingQty', format: 'int', width: 12 },
            { header: 'Current Qty', key: 'currentQty', format: 'int', width: 12 },
            { header: 'Purchase Rate (₹)', key: 'purchasePrice', format: 'currency', width: 16 },
            { header: 'Selling Rate (₹)', key: 'sellingPrice', format: 'currency', width: 16 },
            { header: 'Purchase Value (₹)', key: 'purchaseValue', format: 'currency', width: 17 },
            { header: 'Selling Value (₹)', key: 'sellingValue', format: 'currency', width: 17 },
          ],
          rows: mapped,
          totalsRow: {
            partNumber: 'TOTAL',
            productName: `${rows.length} Batches`,
            currentQty: totQty,
            purchaseValue: totPurchaseVal,
            sellingValue: totSellingVal,
          },
        },
      ];
    }

    case 'suppliers': {
      const allSuppliers = sqlite
        .prepare(`SELECT * FROM suppliers ORDER BY name ASC`)
        .all() as Array<Record<string, any>>;

      const periodPurchases = sqlite
        .prepare(
          `SELECT supplier_id, grand_total, paid_amount, total_tax
           FROM purchases
           WHERE status = 'CONFIRMED' AND purchase_date >= ? AND purchase_date <= ?`
        )
        .all(fromDate, toDate) as Array<Record<string, any>>;

      const agg = new Map<string, { count: number; total: number; tax: number; paid: number }>();
      for (const p of periodPurchases) {
        const cur = agg.get(p.supplier_id) || { count: 0, total: 0, tax: 0, paid: 0 };
        cur.count += 1;
        cur.total = round2(cur.total + Number(p.grand_total || 0));
        cur.tax = round2(cur.tax + Number(p.total_tax || 0));
        cur.paid = round2(cur.paid + Number(p.paid_amount || 0));
        agg.set(p.supplier_id, cur);
      }

      let totCount = 0;
      let totPurch = 0;
      let totTax = 0;
      let totPaid = 0;
      let totPayable = 0;

      const mapped = allSuppliers.map((s, i) => {
        const a = agg.get(s.id) || { count: 0, total: 0, tax: 0, paid: 0 };
        const payable = round2(Math.max(0, a.total - a.paid));
        totCount += a.count;
        totPurch = round2(totPurch + a.total);
        totTax = round2(totTax + a.tax);
        totPaid = round2(totPaid + a.paid);
        totPayable = round2(totPayable + payable);
        return {
          sno: i + 1,
          name: s.name,
          contactPerson: s.contact_person || '',
          phone: s.phone || '',
          email: s.email || '',
          gstin: s.gstin || '',
          state: s.state || '',
          purchaseCount: a.count,
          totalTax: a.tax,
          totalPurchased: a.total,
          totalPaid: a.paid,
          payableBalance: payable,
          status: s.is_active === 1 ? 'Active' : 'Inactive',
        };
      });

      return [
        {
          sheetName: 'Supplier Report',
          reportTitle: EXCEL_REPORT_CATALOG.suppliers.title,
          periodLabel,
          companyName,
          gstin,
          columns: [
            { header: 'S.No', key: 'sno', format: 'int', width: 8 },
            { header: 'Supplier Name', key: 'name', width: 28 },
            { header: 'Contact Person', key: 'contactPerson', width: 20 },
            { header: 'Phone', key: 'phone', width: 16 },
            { header: 'Email', key: 'email', width: 24 },
            { header: 'GSTIN', key: 'gstin', width: 18 },
            { header: 'State', key: 'state', width: 18 },
            { header: 'Purchase Bills', key: 'purchaseCount', format: 'int', width: 14 },
            { header: 'Input GST (₹)', key: 'totalTax', format: 'currency', width: 14 },
            { header: 'Total Purchases (₹)', key: 'totalPurchased', format: 'currency', width: 18 },
            { header: 'Total Paid (₹)', key: 'totalPaid', format: 'currency', width: 16 },
            { header: 'Payable Balance (₹)', key: 'payableBalance', format: 'currency', width: 18 },
            { header: 'Status', key: 'status', width: 11 },
          ],
          rows: mapped,
          totalsRow: {
            name: `TOTAL (${allSuppliers.length} Suppliers)`,
            purchaseCount: totCount,
            totalTax: totTax,
            totalPurchased: totPurch,
            totalPaid: totPaid,
            payableBalance: totPayable,
          },
        },
      ];
    }

    case 'customers': {
      const allCustomers = sqlite
        .prepare(`SELECT * FROM customers ORDER BY customer_name ASC`)
        .all() as Array<Record<string, any>>;

      const periodInvoices = sqlite
        .prepare(
          `SELECT customer_id, invoice_type, grand_total, paid_amount, balance_due
           FROM invoices
           WHERE status = 'FINALIZED' AND invoice_date >= ? AND invoice_date <= ?`
        )
        .all(fromDate, toDate) as Array<Record<string, any>>;

      const agg = new Map<string, { count: number; billed: number; paid: number }>();
      for (const inv of periodInvoices) {
        if (!inv.customer_id) continue;
        const sign = inv.invoice_type === 'CREDIT_NOTE' ? -1 : 1;
        const cur = agg.get(inv.customer_id) || { count: 0, billed: 0, paid: 0 };
        cur.count += 1;
        cur.billed = round2(cur.billed + Number(inv.grand_total || 0) * sign);
        cur.paid = round2(cur.paid + Number(inv.paid_amount || 0));
        agg.set(inv.customer_id, cur);
      }

      let totCount = 0;
      let totBilled = 0;
      let totPaid = 0;
      let totOutstanding = 0;

      const mapped = allCustomers.map((c, i) => {
        const a = agg.get(c.id) || { count: 0, billed: 0, paid: 0 };
        const outstanding = Number(c.outstanding_balance || 0);
        totCount += a.count;
        totBilled = round2(totBilled + a.billed);
        totPaid = round2(totPaid + a.paid);
        totOutstanding = round2(totOutstanding + outstanding);
        return {
          sno: i + 1,
          name: c.customer_name,
          hospital: c.hospital_name || '',
          doctor: c.doctor_name || '',
          mobile: c.mobile_number || '',
          gstin: c.gstin || '',
          state: `${c.state_code || '37'} - ${c.state || 'Andhra Pradesh'}`,
          invoiceCount: a.count,
          periodBilled: a.billed,
          periodPaid: a.paid,
          openingBalance: Number(c.opening_balance || 0),
          outstandingBalance: outstanding,
          status: c.is_active === 1 ? 'Active' : 'Inactive',
        };
      });

      return [
        {
          sheetName: 'Customer Report',
          reportTitle: EXCEL_REPORT_CATALOG.customers.title,
          periodLabel,
          companyName,
          gstin,
          columns: [
            { header: 'S.No', key: 'sno', format: 'int', width: 8 },
            { header: 'Customer Name', key: 'name', width: 26 },
            { header: 'Hospital / Clinic', key: 'hospital', width: 24 },
            { header: 'Doctor', key: 'doctor', width: 20 },
            { header: 'Mobile', key: 'mobile', width: 16 },
            { header: 'GSTIN', key: 'gstin', width: 18 },
            { header: 'State', key: 'state', width: 20 },
            { header: 'Period Invoices', key: 'invoiceCount', format: 'int', width: 14 },
            { header: 'Period Sales (₹)', key: 'periodBilled', format: 'currency', width: 16 },
            { header: 'Period Paid (₹)', key: 'periodPaid', format: 'currency', width: 16 },
            { header: 'Opening Bal (₹)', key: 'openingBalance', format: 'currency', width: 15 },
            { header: 'Current Outstanding (₹)', key: 'outstandingBalance', format: 'currency', width: 20 },
            { header: 'Status', key: 'status', width: 11 },
          ],
          rows: mapped,
          totalsRow: {
            name: `TOTAL (${allCustomers.length} Customers)`,
            invoiceCount: totCount,
            periodBilled: totBilled,
            periodPaid: totPaid,
            outstandingBalance: totOutstanding,
          },
        },
      ];
    }

    case 'outstanding-payments': {
      const rows = sqlite
        .prepare(
          `SELECT invoice_number, invoice_date, due_date, buyer_name, hospital_name,
                  buyer_phone, grand_total, paid_amount, balance_due, payment_status
           FROM invoices
           WHERE status = 'FINALIZED'
             AND invoice_type <> 'CREDIT_NOTE'
             AND CAST(balance_due AS REAL) > 0.009
           ORDER BY COALESCE(due_date, invoice_date) ASC, invoice_date ASC`
        )
        .all() as Array<Record<string, any>>;

      const todayMs = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`).getTime();
      let totGrand = 0;
      let totPaid = 0;
      let totDue = 0;

      const mapped = rows.map((r, i) => {
        const refDateStr = r.due_date || r.invoice_date;
        const refMs = new Date(`${refDateStr}T00:00:00Z`).getTime();
        const daysOverdue = Number.isNaN(refMs)
          ? 0
          : Math.max(0, Math.round((todayMs - refMs) / (1000 * 60 * 60 * 24)));
        const grand = Number(r.grand_total || 0);
        const paid = Number(r.paid_amount || 0);
        const due = Number(r.balance_due || 0);
        totGrand = round2(totGrand + grand);
        totPaid = round2(totPaid + paid);
        totDue = round2(totDue + due);
        const effectiveStatus =
          r.due_date && daysOverdue > 0
            ? 'OVERDUE'
            : paid > 0.009
              ? 'PARTIALLY PAID'
              : 'UNPAID';
        return {
          sno: i + 1,
          invoiceNumber: r.invoice_number,
          invoiceDate: r.invoice_date,
          dueDate: r.due_date || '',
          buyer: r.buyer_name,
          hospital: r.hospital_name || '',
          phone: r.buyer_phone || '',
          grandTotal: grand,
          paidAmount: paid,
          balanceDue: due,
          daysOverdue,
          status: effectiveStatus,
        };
      });

      return [
        {
          sheetName: 'Outstanding Payments',
          reportTitle: EXCEL_REPORT_CATALOG['outstanding-payments'].title,
          periodLabel,
          companyName,
          gstin,
          columns: [
            { header: 'S.No', key: 'sno', format: 'int', width: 8 },
            { header: 'Invoice No', key: 'invoiceNumber', width: 20 },
            { header: 'Invoice Date', key: 'invoiceDate', format: 'date', width: 14 },
            { header: 'Due Date', key: 'dueDate', format: 'date', width: 14 },
            { header: 'Customer / Buyer', key: 'buyer', width: 26 },
            { header: 'Hospital / Clinic', key: 'hospital', width: 24 },
            { header: 'Phone', key: 'phone', width: 16 },
            { header: 'Invoice Total (₹)', key: 'grandTotal', format: 'currency', width: 16 },
            { header: 'Amount Paid (₹)', key: 'paidAmount', format: 'currency', width: 16 },
            { header: 'Balance Due (₹)', key: 'balanceDue', format: 'currency', width: 16 },
            { header: 'Overdue Days', key: 'daysOverdue', format: 'int', width: 14 },
            { header: 'Payment Status', key: 'status', width: 16 },
          ],
          rows: mapped,
          totalsRow: {
            invoiceNumber: 'TOTAL',
            buyer: `${rows.length} Pending Bills`,
            grandTotal: totGrand,
            paidAmount: totPaid,
            balanceDue: totDue,
          },
        },
      ];
    }

    case 'gst-financial': {
      const saleItems = sqlite
        .prepare(
          `SELECT ii.gst_rate, ii.taxable_amount, ii.cgst_amount, ii.sgst_amount, ii.igst_amount,
                  ii.quantity, ii.purchase_cost_snapshot, i.invoice_type
           FROM invoice_items ii
           INNER JOIN invoices i ON ii.invoice_id = i.id
           WHERE i.status = 'FINALIZED' AND i.invoice_date >= ? AND i.invoice_date <= ?`
        )
        .all(fromDate, toDate) as Array<Record<string, any>>;

      const periodInvoices = sqlite
        .prepare(
          `SELECT invoice_type, taxable_amount, total_tax, grand_total, paid_amount, balance_due
           FROM invoices
           WHERE status = 'FINALIZED' AND invoice_date >= ? AND invoice_date <= ?`
        )
        .all(fromDate, toDate) as Array<Record<string, any>>;

      const periodPurchaseItems = sqlite
        .prepare(
          `SELECT pi.gst_rate, pi.taxable_amount, pi.tax_amount
           FROM purchase_items pi
           INNER JOIN purchases p ON pi.purchase_id = p.id
           WHERE p.status = 'CONFIRMED' AND p.purchase_date >= ? AND p.purchase_date <= ?`
        )
        .all(fromDate, toDate) as Array<Record<string, any>>;

      const periodExpenses = sqlite
        .prepare(
          `SELECT amount FROM expenses WHERE expense_date >= ? AND expense_date <= ?`
        )
        .all(fromDate, toDate) as Array<{ amount: string }>;

      const gstSlabs = new Map<
        number,
        { outTaxable: number; cgst: number; sgst: number; igst: number; inTaxable: number; inTax: number }
      >();
      let estCogs = 0;

      for (const it of saleItems) {
        const rate = Number(it.gst_rate || 0);
        const sign = it.invoice_type === 'CREDIT_NOTE' ? -1 : 1;
        const cur = gstSlabs.get(rate) || {
          outTaxable: 0,
          cgst: 0,
          sgst: 0,
          igst: 0,
          inTaxable: 0,
          inTax: 0,
        };
        cur.outTaxable = round2(cur.outTaxable + Number(it.taxable_amount || 0) * sign);
        cur.cgst = round2(cur.cgst + Number(it.cgst_amount || 0) * sign);
        cur.sgst = round2(cur.sgst + Number(it.sgst_amount || 0) * sign);
        cur.igst = round2(cur.igst + Number(it.igst_amount || 0) * sign);
        gstSlabs.set(rate, cur);
        estCogs = round2(
          estCogs + Number(it.purchase_cost_snapshot || 0) * Number(it.quantity || 0) * sign
        );
      }

      for (const pi of periodPurchaseItems) {
        const rate = Number(pi.gst_rate || 0);
        const cur = gstSlabs.get(rate) || {
          outTaxable: 0,
          cgst: 0,
          sgst: 0,
          igst: 0,
          inTaxable: 0,
          inTax: 0,
        };
        cur.inTaxable = round2(cur.inTaxable + Number(pi.taxable_amount || 0));
        cur.inTax = round2(cur.inTax + Number(pi.tax_amount || 0));
        gstSlabs.set(rate, cur);
      }

      const sortedRates = Array.from(gstSlabs.keys()).sort((a, b) => a - b);
      let totOutTaxable = 0;
      let totCgst = 0;
      let totSgst = 0;
      let totIgst = 0;
      let totOutGst = 0;
      let totInTaxable = 0;
      let totInGst = 0;
      let totNetGst = 0;

      const gstRows = sortedRates.map((rate) => {
        const s = gstSlabs.get(rate)!;
        const outGst = round2(s.cgst + s.sgst + s.igst);
        const netPayable = round2(outGst - s.inTax);
        totOutTaxable = round2(totOutTaxable + s.outTaxable);
        totCgst = round2(totCgst + s.cgst);
        totSgst = round2(totSgst + s.sgst);
        totIgst = round2(totIgst + s.igst);
        totOutGst = round2(totOutGst + outGst);
        totInTaxable = round2(totInTaxable + s.inTaxable);
        totInGst = round2(totInGst + s.inTax);
        totNetGst = round2(totNetGst + netPayable);
        return {
          gstRate: rate,
          outTaxable: s.outTaxable,
          cgst: s.cgst,
          sgst: s.sgst,
          igst: s.igst,
          outGst,
          inTaxable: s.inTaxable,
          inGst: s.inTax,
          netPayable,
        };
      });

      let netTaxableRevenue = 0;
      let grossInvoiced = 0;
      let totalCollected = 0;
      let totalOutstanding = 0;
      for (const inv of periodInvoices) {
        const sign = inv.invoice_type === 'CREDIT_NOTE' ? -1 : 1;
        netTaxableRevenue = round2(netTaxableRevenue + Number(inv.taxable_amount || 0) * sign);
        grossInvoiced = round2(grossInvoiced + Number(inv.grand_total || 0) * sign);
        totalCollected = round2(totalCollected + Number(inv.paid_amount || 0));
        totalOutstanding = round2(totalOutstanding + Number(inv.balance_due || 0));
      }
      const totalOperatingExpenses = round2(
        periodExpenses.reduce((acc, e) => acc + Number(e.amount || 0), 0)
      );
      const estimatedGrossMargin = round2(netTaxableRevenue - estCogs);
      const estimatedNetProfit = round2(estimatedGrossMargin - totalOperatingExpenses);

      const financialRows = [
        { metric: 'Net Taxable Sales Revenue (Excl. GST)', amount: netTaxableRevenue, notes: 'Tax Invoices + Debit Notes - Credit Notes' },
        { metric: 'Total Output GST Collected', amount: totOutGst, notes: 'CGST + SGST + IGST on finalized sales' },
        { metric: 'Gross Sales Billed (Incl. GST)', amount: grossInvoiced, notes: 'Total invoice value billed to customers' },
        { metric: 'Estimated Cost of Goods Sold (COGS)', amount: estCogs, notes: 'Based on recorded purchase cost snapshot at billing' },
        { metric: 'Estimated Gross Margin', amount: estimatedGrossMargin, notes: 'Net Taxable Revenue minus Estimated COGS' },
        { metric: 'Total Operating Expenses', amount: totalOperatingExpenses, notes: `${periodExpenses.length} recorded business expense entries` },
        { metric: 'Estimated Net Profit (Before Income Tax)', amount: estimatedNetProfit, notes: 'Estimated Gross Margin minus Operating Expenses' },
        { metric: 'Payments Collected (Period Invoices)', amount: totalCollected, notes: 'Allocated receipts against period invoices' },
        { metric: 'Pending Receivables (Period Invoices)', amount: totalOutstanding, notes: 'Unpaid balance on period invoices' },
        { metric: 'Input Tax Credit (ITC) from Confirmed Purchases', amount: totInGst, notes: 'GST paid on confirmed supplier purchases' },
        { metric: 'Net Estimated GST Payable (Output - ITC)', amount: totNetGst, notes: 'Positive = payable; negative = excess ITC credit' },
      ];

      return [
        {
          sheetName: 'GST Summary',
          reportTitle: 'GST Rate-Wise Output vs Input Tax Summary',
          periodLabel,
          companyName,
          gstin,
          columns: [
            { header: 'GST Slab %', key: 'gstRate', format: 'percent', width: 13 },
            { header: 'Sales Taxable (₹)', key: 'outTaxable', format: 'currency', width: 18 },
            { header: 'Output CGST (₹)', key: 'cgst', format: 'currency', width: 16 },
            { header: 'Output SGST (₹)', key: 'sgst', format: 'currency', width: 16 },
            { header: 'Output IGST (₹)', key: 'igst', format: 'currency', width: 16 },
            { header: 'Total Output GST (₹)', key: 'outGst', format: 'currency', width: 18 },
            { header: 'Purchase Taxable (₹)', key: 'inTaxable', format: 'currency', width: 18 },
            { header: 'Input GST / ITC (₹)', key: 'inGst', format: 'currency', width: 18 },
            { header: 'Net GST Payable (₹)', key: 'netPayable', format: 'currency', width: 18 },
          ],
          rows: gstRows,
          totalsRow: {
            gstRate: 'TOTAL',
            outTaxable: totOutTaxable,
            cgst: totCgst,
            sgst: totSgst,
            igst: totIgst,
            outGst: totOutGst,
            inTaxable: totInTaxable,
            inGst: totInGst,
            netPayable: totNetGst,
          },
        },
        {
          sheetName: 'Financial Summary',
          reportTitle: 'Financial Performance — Gross Margin vs Net Profit',
          periodLabel,
          companyName,
          gstin,
          columns: [
            { header: 'Financial Metric', key: 'metric', width: 42 },
            { header: 'Amount (₹)', key: 'amount', format: 'currency', width: 20 },
            { header: 'Calculation Basis / Notes', key: 'notes', width: 44 },
          ],
          rows: financialRows,
        },
      ];
    }
  }
}

export function registerOfflineExcelExports(router: Router) {
  router.get(
    '/reports/excel/:reportType',
    requireOfflineOwner,
    asyncHandler(async (req, res) => {
      const rawType = String(req.params.reportType || '').trim().toLowerCase();
      if (!isExcelReportType(rawType)) {
        throw new AppError(
          400,
          `Invalid Excel report type "${rawType}". Valid types: ${Object.keys(EXCEL_REPORT_CATALOG).join(', ')}`,
          'INVALID_REPORT_TYPE'
        );
      }

      const { fromDate, toDate } = parseDateRange(req.query);
      const sheets = generateOfflineExcelSheets(rawType, fromDate, toDate);
      const buffer = await buildExcelWorkbookBuffer(sheets);
      const filename = buildExcelDownloadFilename(rawType);

      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('Cache-Control', 'no-store');
      res.send(buffer);
    })
  );
}
