import ExcelJS from 'exceljs';
import { SIRI_COMPANY_DEFAULTS } from '../../shared/types.js';

export type ExcelReportType =
  | 'current-stock'
  | 'stock-performance'
  | 'low-out-of-stock'
  | 'stock-valuation'
  | 'product-catalogue'
  | 'purchases'
  | 'sales'
  | 'batch-expiry'
  | 'suppliers'
  | 'customers'
  | 'outstanding-payments'
  | 'gst-financial';

export const EXCEL_REPORT_CATALOG: Record<
  ExcelReportType,
  { title: string; fileSlug: string; sheetName: string; dateScoped: boolean }
> = {
  'current-stock': {
    title: 'Current Stock Availability Report',
    fileSlug: 'Current_Stock_Availability',
    sheetName: 'Current Stock',
    dateScoped: false,
  },
  'stock-performance': {
    title: 'Stock Performance & Movement Summary',
    fileSlug: 'Stock_Performance',
    sheetName: 'Stock Performance',
    dateScoped: true,
  },
  'low-out-of-stock': {
    title: 'Low Stock & Out-of-Stock Alert Report',
    fileSlug: 'Low_and_Out_of_Stock',
    sheetName: 'Low & Out of Stock',
    dateScoped: false,
  },
  'stock-valuation': {
    title: 'Inventory Stock Valuation Report (Cost & MRP)',
    fileSlug: 'Stock_Valuation',
    sheetName: 'Stock Valuation',
    dateScoped: false,
  },
  'product-catalogue': {
    title: 'Complete Orthopaedic Product Catalogue',
    fileSlug: 'Complete_Product_Catalogue',
    sheetName: 'Product Catalogue',
    dateScoped: false,
  },
  purchases: {
    title: 'Purchase Register Report',
    fileSlug: 'Purchase_Report',
    sheetName: 'Purchase Report',
    dateScoped: true,
  },
  sales: {
    title: 'GST Sales Invoice Report',
    fileSlug: 'Sales_Report',
    sheetName: 'Sales Report',
    dateScoped: true,
  },
  'batch-expiry': {
    title: 'Batch-Wise Stock & Expiry Report',
    fileSlug: 'Batch_and_Expiry_Report',
    sheetName: 'Batch & Expiry',
    dateScoped: false,
  },
  suppliers: {
    title: 'Supplier-Wise Purchase & Balance Report',
    fileSlug: 'Supplier_Wise_Report',
    sheetName: 'Supplier Report',
    dateScoped: true,
  },
  customers: {
    title: 'Customer-Wise Sales & Outstanding Report',
    fileSlug: 'Customer_Wise_Report',
    sheetName: 'Customer Report',
    dateScoped: true,
  },
  'outstanding-payments': {
    title: 'Outstanding & Overdue Payments Report',
    fileSlug: 'Outstanding_Payments_Report',
    sheetName: 'Outstanding Payments',
    dateScoped: false,
  },
  'gst-financial': {
    title: 'GST Summary & Financial Profit Report',
    fileSlug: 'GST_and_Financial_Report',
    sheetName: 'GST Summary',
    dateScoped: true,
  },
};

export function isExcelReportType(value: string): value is ExcelReportType {
  return Object.prototype.hasOwnProperty.call(EXCEL_REPORT_CATALOG, value);
}

export type ColumnFormat = 'text' | 'int' | 'currency' | 'percent' | 'date';

export interface ExcelColumnSpec {
  header: string;
  key: string;
  format?: ColumnFormat;
  width?: number;
}

export interface ExcelSheetSpec {
  sheetName: string;
  reportTitle: string;
  periodLabel: string;
  companyName?: string;
  gstin?: string;
  columns: ExcelColumnSpec[];
  rows: Array<Record<string, string | number | null | undefined>>;
  totalsRow?: Record<string, string | number | null | undefined>;
}

const NAVY_FILL = 'FF0F2744';
const SUBHEADER_FILL = 'FFE8EEF5';
const ZEBRA_FILL = 'FFF8FAFC';
const TOTAL_FILL = 'FFE2E8F0';
const BORDER_COLOR = 'FFCBD5E1';

const NUM_FORMATS: Record<ColumnFormat, string | undefined> = {
  text: undefined,
  int: '#,##0',
  currency: '"₹"#,##0.00',
  percent: '0.00"%"',
  date: 'dd-mmm-yyyy',
};

function safeTextCell(val: unknown): string {
  if (val === null || val === undefined) return '';
  const s = String(val);
  // Neutralize Excel formula injection on untrusted strings
  if (/^[=+\-@\t\r]/.test(s) && !/^[+-]?\d+(\.\d+)?$/.test(s.trim())) {
    return `'${s}`;
  }
  return s;
}

export function formatIsoDateForExcel(iso: string | Date | null | undefined): string {
  if (!iso) return '';
  const d = typeof iso === 'string' ? new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso) : iso;
  if (Number.isNaN(d.getTime())) return String(iso);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${day}-${months[d.getUTCMonth()]}-${d.getUTCFullYear()}`;
}

function getColumnLetter(colNum: number): string {
  let n = colNum;
  let letters = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

function formatGeneratedTimestampIST(): string {
  const now = new Date();
  return now.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

function addStyledSheet(workbook: ExcelJS.Workbook, spec: ExcelSheetSpec) {
  const safeSheetName = spec.sheetName.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31);
  const ws = workbook.addWorksheet(safeSheetName, {
    views: [{ state: 'frozen', ySplit: 5 }],
    properties: { defaultRowHeight: 20 },
  });

  const colCount = Math.max(1, spec.columns.length);
  const lastCol = getColumnLetter(colCount);
  const companyName = spec.companyName || SIRI_COMPANY_DEFAULTS.companyName;
  const gstin = spec.gstin || SIRI_COMPANY_DEFAULTS.gstin;

  // Row 1: Company Branding Banner
  ws.mergeCells(`A1:${lastCol}1`);
  const r1 = ws.getCell('A1');
  r1.value = `${companyName} — House of Ortho Tools (GSTIN: ${gstin})`;
  r1.font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
  r1.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: NAVY_FILL } };
  r1.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(1).height = 28;

  // Row 2: Report Title
  ws.mergeCells(`A2:${lastCol}2`);
  const r2 = ws.getCell('A2');
  r2.value = spec.reportTitle;
  r2.font = { name: 'Calibri', size: 12, bold: true, color: { argb: NAVY_FILL } };
  r2.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: SUBHEADER_FILL } };
  r2.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(2).height = 23;

  // Row 3: Generation Date, Reporting Period & Record Count
  ws.mergeCells(`A3:${lastCol}3`);
  const r3 = ws.getCell('A3');
  r3.value = `Generated On: ${formatGeneratedTimestampIST()} IST   |   Reporting Period: ${spec.periodLabel}   |   Total Records: ${spec.rows.length}`;
  r3.font = { name: 'Calibri', size: 10, italic: true, color: { argb: 'FF334155' } };
  r3.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(3).height = 19;

  // Row 4: Spacer
  ws.getRow(4).height = 8;

  // Row 5: Styled Bold Table Headers
  const headerRow = ws.getRow(5);
  headerRow.height = 24;
  spec.columns.forEach((col, i) => {
    const cell = headerRow.getCell(i + 1);
    cell.value = col.header;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: NAVY_FILL } };
    cell.alignment = {
      vertical: 'middle',
      horizontal:
        col.format === 'currency' || col.format === 'int' || col.format === 'percent'
          ? 'right'
          : 'left',
      wrapText: true,
    };
    cell.border = {
      top: { style: 'thin', color: { argb: NAVY_FILL } },
      bottom: { style: 'medium', color: { argb: NAVY_FILL } },
      left: { style: 'thin', color: { argb: 'FF334155' } },
      right: { style: 'thin', color: { argb: 'FF334155' } },
    };
  });

  // Track max text lengths for automatic column widths
  const maxLengths = spec.columns.map((c) => Math.max(c.header.length + 3, c.width ?? 12));

  // Data rows (starting at row 6)
  spec.rows.forEach((rowObj, idx) => {
    const excelRow = ws.getRow(6 + idx);
    const isEven = idx % 2 === 1;
    spec.columns.forEach((col, cIdx) => {
      const cell = excelRow.getCell(cIdx + 1);
      const raw = rowObj[col.key];
      const fmt = col.format ?? 'text';

      if (fmt === 'currency' || fmt === 'int' || fmt === 'percent') {
        if (raw === null || raw === undefined || raw === '') {
          cell.value = null;
        } else {
          const num = Number(raw);
          cell.value = Number.isFinite(num) ? num : null;
          if (NUM_FORMATS[fmt]) cell.numFmt = NUM_FORMATS[fmt];
        }
        cell.alignment = { vertical: 'middle', horizontal: 'right' };
      } else if (fmt === 'date') {
        const formatted = typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}/.test(raw)
          ? formatIsoDateForExcel(raw)
          : safeTextCell(raw);
        cell.value = formatted;
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
      } else {
        cell.value = safeTextCell(raw);
        cell.alignment = { vertical: 'middle', horizontal: 'left' };
      }

      cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF0F172A' } };
      if (isEven) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ZEBRA_FILL } };
      }
      cell.border = {
        top: { style: 'thin', color: { argb: BORDER_COLOR } },
        bottom: { style: 'thin', color: { argb: BORDER_COLOR } },
        left: { style: 'thin', color: { argb: BORDER_COLOR } },
        right: { style: 'thin', color: { argb: BORDER_COLOR } },
      };

      const displayLen =
        cell.value === null || cell.value === undefined
          ? 0
          : fmt === 'currency'
            ? String(cell.value).length + 6
            : String(cell.value).length + 2;
      if (displayLen > maxLengths[cIdx]) {
        maxLengths[cIdx] = displayLen;
      }
    });
  });

  // Optional Bold Totals / Summary Row
  if (spec.totalsRow) {
    const totalRowIndex = 6 + spec.rows.length;
    const excelRow = ws.getRow(totalRowIndex);
    excelRow.height = 23;
    spec.columns.forEach((col, cIdx) => {
      const cell = excelRow.getCell(cIdx + 1);
      const raw = spec.totalsRow![col.key];
      const fmt = col.format ?? 'text';
      if (raw !== undefined && raw !== null && raw !== '') {
        if ((fmt === 'currency' || fmt === 'int' || fmt === 'percent') && typeof raw === 'number') {
          cell.value = raw;
          if (NUM_FORMATS[fmt]) cell.numFmt = NUM_FORMATS[fmt];
          cell.alignment = { vertical: 'middle', horizontal: 'right' };
        } else {
          cell.value = safeTextCell(raw);
          cell.alignment = { vertical: 'middle', horizontal: 'left' };
        }
      }
      cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: NAVY_FILL } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: TOTAL_FILL } };
      cell.border = {
        top: { style: 'medium', color: { argb: NAVY_FILL } },
        bottom: { style: 'double', color: { argb: NAVY_FILL } },
        left: { style: 'thin', color: { argb: BORDER_COLOR } },
        right: { style: 'thin', color: { argb: BORDER_COLOR } },
      };
    });
  }

  // AutoFilter on header row across all data rows
  const filterEndRow = Math.max(5, 5 + spec.rows.length);
  ws.autoFilter = {
    from: { row: 5, column: 1 },
    to: { row: filterEndRow, column: colCount },
  };

  // Comfortable column widths
  spec.columns.forEach((col, i) => {
    const computed = Math.min(44, Math.max(col.width ?? 12, maxLengths[i]));
    ws.getColumn(i + 1).width = computed;
  });

  // Page setup for clean A4 landscape printing
  ws.pageSetup = {
    paperSize: 9, // A4
    orientation: 'landscape',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
  };
}

export async function buildExcelWorkbookBuffer(sheets: ExcelSheetSpec[]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'SIRI ENTERPRISES Billing & Inventory System';
  workbook.created = new Date();
  workbook.modified = new Date();

  for (const spec of sheets) {
    addStyledSheet(workbook, spec);
  }

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

export function buildExcelDownloadFilename(reportType: ExcelReportType): string {
  const meta = EXCEL_REPORT_CATALOG[reportType];
  const today = new Date().toISOString().slice(0, 10);
  return `SIRI_ENTERPRISES_${meta.fileSlug}_${today}.xlsx`;
}
