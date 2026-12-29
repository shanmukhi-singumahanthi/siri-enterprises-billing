import { Router } from 'express';
import { and, asc, desc, eq, lte, sql } from 'drizzle-orm';
import { getDb } from '../db/index.js';
import {
  companySettings,
  customers,
  expenses,
  invoiceItems,
  invoices,
  productBatches,
  productCategories,
  products,
  purchaseItems,
  purchases,
  stockMovements,
  suppliers,
} from '../db/schema.js';
import { requireOwner } from '../middleware/auth.js';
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

export const excelExportRouter = Router();
excelExportRouter.use(requireOwner);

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

async function generateOnlineExcelSheets(
  reportType: ExcelReportType,
  fromDate: string,
  toDate: string
): Promise<ExcelSheetSpec[]> {
  const db = getDb();
  const [company] = await db
    .select({ companyName: companySettings.companyName, gstin: companySettings.gstin })
    .from(companySettings)
    .limit(1);
  const companyName = company?.companyName || SIRI_COMPANY_DEFAULTS.companyName;
  const gstin = company?.gstin || SIRI_COMPANY_DEFAULTS.gstin;
  const periodLabel = EXCEL_REPORT_CATALOG[reportType].dateScoped
    ? `${formatIsoDateForExcel(fromDate)} to ${formatIsoDateForExcel(toDate)}`
    : `As of ${formatIsoDateForExcel(new Date().toISOString().slice(0, 10))}`;

  switch (reportType) {
    case 'current-stock': {
      const rows = await db
        .select({
          partNumber: products.partNumber,
          name: products.name,
          categoryName: productCategories.name,
          productSize: products.productSize,
          material: products.material,
          hsnSacCode: products.hsnSacCode,
          unit: products.unit,
          currentStock: products.currentStock,
          minimumStockLevel: products.minimumStockLevel,
          sellingPrice: products.sellingPrice,
          gstRate: products.gstRate,
        })
        .from(products)
        .leftJoin(productCategories, eq(products.categoryId, productCategories.id))
        .where(eq(products.isActive, true))
        .orderBy(asc(products.name), asc(products.partNumber));

      let totalQty = 0;
      const mapped = rows.map((r, i) => {
        totalQty += r.currentStock;
        return {
          sno: i + 1,
          partNumber: r.partNumber,
          name: r.name,
          category: r.categoryName || '',
          size: r.productSize || '',
          material: r.material || '',
          hsn: r.hsnSacCode,
          unit: r.unit,
          currentStock: r.currentStock,
          minStock: r.minimumStockLevel,
          sellingPrice: Number(r.sellingPrice),
          gstRate: Number(r.gstRate),
          status: stockStatusLabel(r.currentStock, r.minimumStockLevel),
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
      const [allProducts, periodMovements] = await Promise.all([
        db
          .select({
            id: products.id,
            partNumber: products.partNumber,
            name: products.name,
            categoryName: productCategories.name,
            unit: products.unit,
            openingStock: products.openingStock,
            currentStock: products.currentStock,
          })
          .from(products)
          .leftJoin(productCategories, eq(products.categoryId, productCategories.id))
          .where(eq(products.isActive, true))
          .orderBy(asc(products.name), asc(products.partNumber)),
        db
          .select({
            productId: stockMovements.productId,
            movementType: stockMovements.movementType,
            quantityChange: stockMovements.quantityChange,
          })
          .from(stockMovements)
          .where(
            and(
              sql`(${stockMovements.createdAt} AT TIME ZONE 'UTC')::date >= ${fromDate}::date`,
              sql`(${stockMovements.createdAt} AT TIME ZONE 'UTC')::date <= ${toDate}::date`
            )
          ),
      ]);

      const movMap = new Map<
        string,
        { purchased: number; sold: number; adjustedIn: number; adjustedOut: number; movementCount: number }
      >();
      for (const m of periodMovements) {
        const entry = movMap.get(m.productId) || {
          purchased: 0,
          sold: 0,
          adjustedIn: 0,
          adjustedOut: 0,
          movementCount: 0,
        };
        entry.movementCount += 1;
        if (m.movementType === 'PURCHASE' || m.movementType === 'OPENING') {
          entry.purchased += Math.max(0, m.quantityChange);
        } else if (m.movementType === 'SALE') {
          entry.sold += Math.abs(m.quantityChange);
        } else if (m.movementType === 'SALE_REVERSAL' || m.movementType === 'CREDIT_NOTE') {
          entry.sold -= Math.abs(m.quantityChange);
        } else if (m.quantityChange >= 0) {
          entry.adjustedIn += m.quantityChange;
        } else {
          entry.adjustedOut += Math.abs(m.quantityChange);
        }
        movMap.set(m.productId, entry);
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
        const netAdj = m.adjustedIn - m.adjustedOut;
        totOpen += p.openingStock;
        totPurch += m.purchased;
        totSold += m.sold;
        totNetAdj += netAdj;
        totMoves += m.movementCount;
        totClose += p.currentStock;
        return {
          sno: i + 1,
          partNumber: p.partNumber,
          name: p.name,
          category: p.categoryName || '',
          unit: p.unit,
          openingStock: p.openingStock,
          purchased: m.purchased,
          sold: m.sold,
          netAdjustments: netAdj,
          movementCount: m.movementCount,
          closingStock: p.currentStock,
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
      const rows = await db
        .select({
          partNumber: products.partNumber,
          name: products.name,
          categoryName: productCategories.name,
          productSize: products.productSize,
          material: products.material,
          unit: products.unit,
          currentStock: products.currentStock,
          minimumStockLevel: products.minimumStockLevel,
          purchasePrice: products.purchasePrice,
          supplierName: suppliers.name,
        })
        .from(products)
        .leftJoin(productCategories, eq(products.categoryId, productCategories.id))
        .leftJoin(suppliers, eq(products.defaultSupplierId, suppliers.id))
        .where(
          and(eq(products.isActive, true), lte(products.currentStock, products.minimumStockLevel))
        )
        .orderBy(asc(products.currentStock), asc(products.name));

      let totalShortfall = 0;
      const mapped = rows.map((r, i) => {
        const shortfall = Math.max(0, r.minimumStockLevel - r.currentStock);
        totalShortfall += shortfall;
        return {
          sno: i + 1,
          partNumber: r.partNumber,
          name: r.name,
          category: r.categoryName || '',
          size: r.productSize || '',
          material: r.material || '',
          unit: r.unit,
          currentStock: r.currentStock,
          minStock: r.minimumStockLevel,
          shortfall,
          purchasePrice: Number(r.purchasePrice),
          supplier: r.supplierName || '',
          status: r.currentStock <= 0 ? 'OUT OF STOCK' : 'LOW STOCK',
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
      const rows = await db
        .select({
          partNumber: products.partNumber,
          name: products.name,
          categoryName: productCategories.name,
          productSize: products.productSize,
          material: products.material,
          hsnSacCode: products.hsnSacCode,
          unit: products.unit,
          currentStock: products.currentStock,
          purchasePrice: products.purchasePrice,
          sellingPrice: products.sellingPrice,
          gstRate: products.gstRate,
        })
        .from(products)
        .leftJoin(productCategories, eq(products.categoryId, productCategories.id))
        .where(eq(products.isActive, true))
        .orderBy(asc(products.name), asc(products.partNumber));

      let totQty = 0;
      let totPurchaseVal = 0;
      let totSellingVal = 0;
      let totMargin = 0;

      const mapped = rows.map((r, i) => {
        const pPrice = Number(r.purchasePrice);
        const sPrice = Number(r.sellingPrice);
        const pVal = round2(r.currentStock * pPrice);
        const sVal = round2(r.currentStock * sPrice);
        const margin = round2(sVal - pVal);
        totQty += r.currentStock;
        totPurchaseVal = round2(totPurchaseVal + pVal);
        totSellingVal = round2(totSellingVal + sVal);
        totMargin = round2(totMargin + margin);
        return {
          sno: i + 1,
          partNumber: r.partNumber,
          name: r.name,
          category: r.categoryName || '',
          size: r.productSize || '',
          material: r.material || '',
          hsn: r.hsnSacCode,
          unit: r.unit,
          currentStock: r.currentStock,
          purchasePrice: pPrice,
          sellingPrice: sPrice,
          purchaseValue: pVal,
          sellingValue: sVal,
          potentialMargin: margin,
          gstRate: Number(r.gstRate),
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
      const rows = await db
        .select({
          partNumber: products.partNumber,
          name: products.name,
          categoryName: productCategories.name,
          description: products.description,
          productSize: products.productSize,
          diameter: products.diameter,
          length: products.length,
          material: products.material,
          hsnSacCode: products.hsnSacCode,
          unit: products.unit,
          purchasePrice: products.purchasePrice,
          sellingPrice: products.sellingPrice,
          gstRate: products.gstRate,
          openingStock: products.openingStock,
          currentStock: products.currentStock,
          minimumStockLevel: products.minimumStockLevel,
          supplierName: suppliers.name,
          isActive: products.isActive,
        })
        .from(products)
        .leftJoin(productCategories, eq(products.categoryId, productCategories.id))
        .leftJoin(suppliers, eq(products.defaultSupplierId, suppliers.id))
        .orderBy(asc(products.name), asc(products.partNumber));

      let totStock = 0;
      const mapped = rows.map((r, i) => {
        totStock += r.currentStock;
        return {
          sno: i + 1,
          partNumber: r.partNumber,
          name: r.name,
          category: r.categoryName || '',
          description: r.description || '',
          size: r.productSize || '',
          diameter: r.diameter || '',
          length: r.length || '',
          material: r.material || '',
          hsn: r.hsnSacCode,
          unit: r.unit,
          purchasePrice: Number(r.purchasePrice),
          sellingPrice: Number(r.sellingPrice),
          gstRate: Number(r.gstRate),
          openingStock: r.openingStock,
          currentStock: r.currentStock,
          minStock: r.minimumStockLevel,
          supplier: r.supplierName || '',
          active: r.isActive ? 'Active' : 'Inactive',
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
      const rows = await db
        .select({
          purchaseInvoiceNumber: purchases.purchaseInvoiceNumber,
          purchaseDate: purchases.purchaseDate,
          supplierName: suppliers.name,
          supplierGstin: suppliers.gstin,
          status: purchases.status,
          paymentStatus: purchases.paymentStatus,
          taxableAmount: purchases.taxableAmount,
          cgstAmount: purchases.cgstAmount,
          sgstAmount: purchases.sgstAmount,
          igstAmount: purchases.igstAmount,
          totalTax: purchases.totalTax,
          grandTotal: purchases.grandTotal,
          paidAmount: purchases.paidAmount,
          notes: purchases.notes,
        })
        .from(purchases)
        .innerJoin(suppliers, eq(purchases.supplierId, suppliers.id))
        .where(
          and(
            sql`${purchases.purchaseDate} >= ${fromDate}`,
            sql`${purchases.purchaseDate} <= ${toDate}`
          )
        )
        .orderBy(desc(purchases.purchaseDate), desc(purchases.createdAt));

      let totTaxable = 0;
      let totCgst = 0;
      let totSgst = 0;
      let totIgst = 0;
      let totTax = 0;
      let totGrand = 0;
      let totPaid = 0;
      let totBalance = 0;

      const mapped = rows.map((r, i) => {
        const taxable = Number(r.taxableAmount);
        const cgst = Number(r.cgstAmount);
        const sgst = Number(r.sgstAmount);
        const igst = Number(r.igstAmount);
        const tax = Number(r.totalTax);
        const grand = Number(r.grandTotal);
        const paid = Number(r.paidAmount);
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
          invoiceNo: r.purchaseInvoiceNumber,
          date: r.purchaseDate,
          supplier: r.supplierName,
          gstin: r.supplierGstin || '',
          status: r.status,
          paymentStatus: r.paymentStatus,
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
      const rows = await db
        .select({
          invoiceNumber: invoices.invoiceNumber,
          invoiceType: invoices.invoiceType,
          invoiceDate: invoices.invoiceDate,
          dueDate: invoices.dueDate,
          buyerName: invoices.buyerName,
          hospitalName: invoices.hospitalName,
          buyerGstin: invoices.buyerGstin,
          placeOfSupplyState: invoices.placeOfSupplyState,
          taxType: invoices.taxType,
          subtotal: invoices.subtotal,
          totalDiscount: invoices.totalDiscount,
          taxableAmount: invoices.taxableAmount,
          cgstAmount: invoices.cgstAmount,
          sgstAmount: invoices.sgstAmount,
          igstAmount: invoices.igstAmount,
          totalTax: invoices.totalTax,
          roundOff: invoices.roundOff,
          grandTotal: invoices.grandTotal,
          paidAmount: invoices.paidAmount,
          balanceDue: invoices.balanceDue,
          paymentStatus: invoices.paymentStatus,
        })
        .from(invoices)
        .where(
          and(
            eq(invoices.status, 'FINALIZED'),
            sql`${invoices.invoiceDate} >= ${fromDate}`,
            sql`${invoices.invoiceDate} <= ${toDate}`
          )
        )
        .orderBy(desc(invoices.invoiceDate), desc(invoices.invoiceNumber));

      let totTaxable = 0;
      let totCgst = 0;
      let totSgst = 0;
      let totIgst = 0;
      let totTax = 0;
      let totGrand = 0;
      let totPaid = 0;
      let totBal = 0;

      const mapped = rows.map((r, i) => {
        const sign = r.invoiceType === 'CREDIT_NOTE' ? -1 : 1;
        const taxable = round2(Number(r.taxableAmount) * sign);
        const cgst = round2(Number(r.cgstAmount) * sign);
        const sgst = round2(Number(r.sgstAmount) * sign);
        const igst = round2(Number(r.igstAmount) * sign);
        const tax = round2(Number(r.totalTax) * sign);
        const grand = round2(Number(r.grandTotal) * sign);
        const paid = Number(r.paidAmount);
        const bal = Number(r.balanceDue);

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
          invoiceNumber: r.invoiceNumber,
          type: r.invoiceType,
          date: r.invoiceDate,
          dueDate: r.dueDate || '',
          buyer: r.buyerName,
          hospital: r.hospitalName || '',
          buyerGstin: r.buyerGstin || '',
          placeOfSupply: r.placeOfSupplyState,
          taxType: r.taxType,
          discount: Number(r.totalDiscount),
          taxable,
          cgst,
          sgst,
          igst,
          totalTax: tax,
          roundOff: Number(r.roundOff),
          grandTotal: grand,
          paid,
          balanceDue: bal,
          paymentStatus: r.paymentStatus,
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
      const rows = await db
        .select({
          partNumber: products.partNumber,
          productName: products.name,
          material: products.material,
          unit: products.unit,
          batchNumber: productBatches.batchNumber,
          supplierName: suppliers.name,
          manufacturingDate: productBatches.manufacturingDate,
          expiryDate: productBatches.expiryDate,
          openingQuantity: productBatches.openingQuantity,
          currentQuantity: productBatches.currentQuantity,
          purchasePrice: productBatches.purchasePrice,
          sellingPrice: productBatches.sellingPrice,
        })
        .from(productBatches)
        .innerJoin(products, eq(productBatches.productId, products.id))
        .leftJoin(suppliers, eq(productBatches.supplierId, suppliers.id))
        .orderBy(asc(productBatches.expiryDate), asc(products.name));

      let totQty = 0;
      let totPurchaseVal = 0;
      let totSellingVal = 0;

      const mapped = rows.map((r, i) => {
        const exp = expiryStatusLabel(r.expiryDate);
        const pPrice = Number(r.purchasePrice);
        const sPrice = Number(r.sellingPrice);
        const pVal = round2(r.currentQuantity * pPrice);
        const sVal = round2(r.currentQuantity * sPrice);
        totQty += r.currentQuantity;
        totPurchaseVal = round2(totPurchaseVal + pVal);
        totSellingVal = round2(totSellingVal + sVal);
        return {
          sno: i + 1,
          partNumber: r.partNumber,
          productName: r.productName,
          material: r.material || '',
          batchNumber: r.batchNumber,
          supplier: r.supplierName || '',
          mfgDate: r.manufacturingDate || '',
          expiryDate: r.expiryDate || '',
          daysToExpiry: exp.daysToExpiry,
          expiryStatus: exp.status,
          unit: r.unit,
          openingQty: r.openingQuantity,
          currentQty: r.currentQuantity,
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
      const [allSuppliers, periodPurchases] = await Promise.all([
        db.select().from(suppliers).orderBy(asc(suppliers.name)),
        db
          .select({
            supplierId: purchases.supplierId,
            grandTotal: purchases.grandTotal,
            paidAmount: purchases.paidAmount,
            totalTax: purchases.totalTax,
          })
          .from(purchases)
          .where(
            and(
              eq(purchases.status, 'CONFIRMED'),
              sql`${purchases.purchaseDate} >= ${fromDate}`,
              sql`${purchases.purchaseDate} <= ${toDate}`
            )
          ),
      ]);

      const agg = new Map<string, { count: number; total: number; tax: number; paid: number }>();
      for (const p of periodPurchases) {
        const cur = agg.get(p.supplierId) || { count: 0, total: 0, tax: 0, paid: 0 };
        cur.count += 1;
        cur.total = round2(cur.total + Number(p.grandTotal));
        cur.tax = round2(cur.tax + Number(p.totalTax));
        cur.paid = round2(cur.paid + Number(p.paidAmount));
        agg.set(p.supplierId, cur);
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
          contactPerson: s.contactPerson || '',
          phone: s.phone || '',
          email: s.email || '',
          gstin: s.gstin || '',
          state: s.state || '',
          purchaseCount: a.count,
          totalTax: a.tax,
          totalPurchased: a.total,
          totalPaid: a.paid,
          payableBalance: payable,
          status: s.isActive ? 'Active' : 'Inactive',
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
      const [allCustomers, periodInvoices] = await Promise.all([
        db.select().from(customers).orderBy(asc(customers.customerName)),
        db
          .select({
            customerId: invoices.customerId,
            invoiceType: invoices.invoiceType,
            grandTotal: invoices.grandTotal,
            paidAmount: invoices.paidAmount,
            balanceDue: invoices.balanceDue,
          })
          .from(invoices)
          .where(
            and(
              eq(invoices.status, 'FINALIZED'),
              sql`${invoices.invoiceDate} >= ${fromDate}`,
              sql`${invoices.invoiceDate} <= ${toDate}`
            )
          ),
      ]);

      const agg = new Map<string, { count: number; billed: number; paid: number; periodDue: number }>();
      for (const inv of periodInvoices) {
        if (!inv.customerId) continue;
        const sign = inv.invoiceType === 'CREDIT_NOTE' ? -1 : 1;
        const cur = agg.get(inv.customerId) || { count: 0, billed: 0, paid: 0, periodDue: 0 };
        cur.count += 1;
        cur.billed = round2(cur.billed + Number(inv.grandTotal) * sign);
        cur.paid = round2(cur.paid + Number(inv.paidAmount));
        cur.periodDue = round2(cur.periodDue + Number(inv.balanceDue));
        agg.set(inv.customerId, cur);
      }

      let totCount = 0;
      let totBilled = 0;
      let totPaid = 0;
      let totOutstanding = 0;

      const mapped = allCustomers.map((c, i) => {
        const a = agg.get(c.id) || { count: 0, billed: 0, paid: 0, periodDue: 0 };
        const outstanding = Number(c.outstandingBalance);
        totCount += a.count;
        totBilled = round2(totBilled + a.billed);
        totPaid = round2(totPaid + a.paid);
        totOutstanding = round2(totOutstanding + outstanding);
        return {
          sno: i + 1,
          name: c.customerName,
          hospital: c.hospitalName || '',
          doctor: c.doctorName || '',
          mobile: c.mobileNumber || '',
          gstin: c.gstin || '',
          state: `${c.stateCode} - ${c.state}`,
          invoiceCount: a.count,
          periodBilled: a.billed,
          periodPaid: a.paid,
          openingBalance: Number(c.openingBalance),
          outstandingBalance: outstanding,
          status: c.isActive ? 'Active' : 'Inactive',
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
      const rows = await db
        .select({
          invoiceNumber: invoices.invoiceNumber,
          invoiceDate: invoices.invoiceDate,
          dueDate: invoices.dueDate,
          buyerName: invoices.buyerName,
          hospitalName: invoices.hospitalName,
          buyerPhone: invoices.buyerPhone,
          grandTotal: invoices.grandTotal,
          paidAmount: invoices.paidAmount,
          balanceDue: invoices.balanceDue,
          paymentStatus: invoices.paymentStatus,
        })
        .from(invoices)
        .where(
          and(
            eq(invoices.status, 'FINALIZED'),
            sql`${invoices.invoiceType} <> 'CREDIT_NOTE'`,
            sql`${invoices.balanceDue} > 0`
          )
        )
        .orderBy(asc(invoices.dueDate), asc(invoices.invoiceDate));

      const todayMs = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`).getTime();
      let totGrand = 0;
      let totPaid = 0;
      let totDue = 0;

      const mapped = rows.map((r, i) => {
        const refDateStr = r.dueDate || r.invoiceDate;
        const refMs = new Date(`${refDateStr}T00:00:00Z`).getTime();
        const daysOverdue = Number.isNaN(refMs)
          ? 0
          : Math.max(0, Math.round((todayMs - refMs) / (1000 * 60 * 60 * 24)));
        const grand = Number(r.grandTotal);
        const paid = Number(r.paidAmount);
        const due = Number(r.balanceDue);
        totGrand = round2(totGrand + grand);
        totPaid = round2(totPaid + paid);
        totDue = round2(totDue + due);
        const effectiveStatus =
          r.dueDate && daysOverdue > 0
            ? 'OVERDUE'
            : paid > 0.009
              ? 'PARTIALLY PAID'
              : 'UNPAID';
        return {
          sno: i + 1,
          invoiceNumber: r.invoiceNumber,
          invoiceDate: r.invoiceDate,
          dueDate: r.dueDate || '',
          buyer: r.buyerName,
          hospital: r.hospitalName || '',
          phone: r.buyerPhone || '',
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
      // Sheet 1: GST Rate-Wise Summary (Output GST vs Input GST)
      // Sheet 2: Financial Profit & Loss Summary (Revenue, COGS, Gross Margin, Operating Expenses, Net Profit)
      const [saleItems, periodInvoices, periodPurchaseItems, periodExpenses] = await Promise.all([
        db
          .select({
            gstRate: invoiceItems.gstRate,
            taxableAmount: invoiceItems.taxableAmount,
            cgstAmount: invoiceItems.cgstAmount,
            sgstAmount: invoiceItems.sgstAmount,
            igstAmount: invoiceItems.igstAmount,
            quantity: invoiceItems.quantity,
            purchaseCostSnapshot: invoiceItems.purchaseCostSnapshot,
            invoiceType: invoices.invoiceType,
          })
          .from(invoiceItems)
          .innerJoin(invoices, eq(invoiceItems.invoiceId, invoices.id))
          .where(
            and(
              eq(invoices.status, 'FINALIZED'),
              sql`${invoices.invoiceDate} >= ${fromDate}`,
              sql`${invoices.invoiceDate} <= ${toDate}`
            )
          ),
        db
          .select({
            invoiceType: invoices.invoiceType,
            taxableAmount: invoices.taxableAmount,
            totalTax: invoices.totalTax,
            grandTotal: invoices.grandTotal,
            paidAmount: invoices.paidAmount,
            balanceDue: invoices.balanceDue,
          })
          .from(invoices)
          .where(
            and(
              eq(invoices.status, 'FINALIZED'),
              sql`${invoices.invoiceDate} >= ${fromDate}`,
              sql`${invoices.invoiceDate} <= ${toDate}`
            )
          ),
        db
          .select({
            gstRate: purchaseItems.gstRate,
            taxableAmount: purchaseItems.taxableAmount,
            taxAmount: purchaseItems.taxAmount,
          })
          .from(purchaseItems)
          .innerJoin(purchases, eq(purchaseItems.purchaseId, purchases.id))
          .where(
            and(
              eq(purchases.status, 'CONFIRMED'),
              sql`${purchases.purchaseDate} >= ${fromDate}`,
              sql`${purchases.purchaseDate} <= ${toDate}`
            )
          ),
        db
          .select({
            expenseDate: expenses.expenseDate,
            category: expenses.category,
            description: expenses.description,
            amount: expenses.amount,
            paymentMethod: expenses.paymentMethod,
          })
          .from(expenses)
          .where(
            and(
              sql`${expenses.expenseDate} >= ${fromDate}`,
              sql`${expenses.expenseDate} <= ${toDate}`
            )
          )
          .orderBy(desc(expenses.expenseDate)),
      ]);

      const gstSlabs = new Map<
        number,
        { outTaxable: number; cgst: number; sgst: number; igst: number; inTaxable: number; inTax: number }
      >();
      let estCogs = 0;

      for (const it of saleItems) {
        const rate = Number(it.gstRate);
        const sign = it.invoiceType === 'CREDIT_NOTE' ? -1 : 1;
        const cur = gstSlabs.get(rate) || {
          outTaxable: 0,
          cgst: 0,
          sgst: 0,
          igst: 0,
          inTaxable: 0,
          inTax: 0,
        };
        cur.outTaxable = round2(cur.outTaxable + Number(it.taxableAmount) * sign);
        cur.cgst = round2(cur.cgst + Number(it.cgstAmount) * sign);
        cur.sgst = round2(cur.sgst + Number(it.sgstAmount) * sign);
        cur.igst = round2(cur.igst + Number(it.igstAmount) * sign);
        gstSlabs.set(rate, cur);
        estCogs = round2(estCogs + Number(it.purchaseCostSnapshot || 0) * it.quantity * sign);
      }

      for (const pi of periodPurchaseItems) {
        const rate = Number(pi.gstRate);
        const cur = gstSlabs.get(rate) || {
          outTaxable: 0,
          cgst: 0,
          sgst: 0,
          igst: 0,
          inTaxable: 0,
          inTax: 0,
        };
        cur.inTaxable = round2(cur.inTaxable + Number(pi.taxableAmount));
        cur.inTax = round2(cur.inTax + Number(pi.taxAmount));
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

      // Financial P&L Calculations
      let netTaxableRevenue = 0;
      let grossInvoiced = 0;
      let totalCollected = 0;
      let totalOutstanding = 0;
      for (const inv of periodInvoices) {
        const sign = inv.invoiceType === 'CREDIT_NOTE' ? -1 : 1;
        netTaxableRevenue = round2(netTaxableRevenue + Number(inv.taxableAmount) * sign);
        grossInvoiced = round2(grossInvoiced + Number(inv.grandTotal) * sign);
        totalCollected = round2(totalCollected + Number(inv.paidAmount));
        totalOutstanding = round2(totalOutstanding + Number(inv.balanceDue));
      }
      const totalOperatingExpenses = round2(
        periodExpenses.reduce((acc, e) => acc + Number(e.amount), 0)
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

/**
 * GET /api/reports/excel/:reportType?fromDate=YYYY-MM-DD&toDate=YYYY-MM-DD
 * Streams a genuine Microsoft Excel (.xlsx) workbook containing ALL matching database records.
 */
excelExportRouter.get(
  '/:reportType',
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
    const sheets = await generateOnlineExcelSheets(rawType, fromDate, toDate);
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
