// Authoritative backend Indian GST calculation engine & currency-to-words converter

export function round2(val: number): number {
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

export interface InvoiceLineInput {
  quantity: number;
  rate: number;
  discountPercent?: number;
  discountAmount?: number;
  gstRate: number;
}

export interface CalculatedInvoiceLine {
  quantity: number;
  rate: number;
  grossAmount: number;
  discountPercent: number;
  discountAmount: number;
  taxableAmount: number;
  gstRate: number;
  cgstRate: number;
  cgstAmount: number;
  sgstRate: number;
  sgstAmount: number;
  igstRate: number;
  igstAmount: number;
  totalAmount: number;
}

export interface CalculatedInvoiceTotals {
  taxType: 'INTRA_STATE' | 'INTER_STATE';
  lines: CalculatedInvoiceLine[];
  subtotal: number;
  totalDiscount: number;
  taxableAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  totalTax: number;
  rawTotal: number;
  roundOff: number;
  grandTotal: number;
  amountInWords: string;
}

export function determineTaxType(
  companyStateCode: string,
  placeOfSupplyStateCode: string
): 'INTRA_STATE' | 'INTER_STATE' {
  const c = companyStateCode.trim().padStart(2, '0');
  const p = placeOfSupplyStateCode.trim().padStart(2, '0');
  return c === p ? 'INTRA_STATE' : 'INTER_STATE';
}

export function calculateInvoiceTotals(
  items: InvoiceLineInput[],
  companyStateCode: string,
  placeOfSupplyStateCode: string
): CalculatedInvoiceTotals {
  const taxType = determineTaxType(companyStateCode, placeOfSupplyStateCode);

  let subtotal = 0;
  let totalDiscount = 0;
  let taxableAmount = 0;
  let cgstAmount = 0;
  let sgstAmount = 0;
  let igstAmount = 0;

  const lines: CalculatedInvoiceLine[] = items.map((item) => {
    const qty = Math.max(1, Math.floor(item.quantity));
    const rate = round2(Math.max(0, item.rate));
    const gross = round2(qty * rate);

    let discAmt = 0;
    let discPct = 0;
    if (item.discountAmount && item.discountAmount > 0) {
      discAmt = round2(Math.min(gross, item.discountAmount));
      discPct = gross > 0 ? round2((discAmt / gross) * 100) : 0;
    } else if (item.discountPercent && item.discountPercent > 0) {
      discPct = round2(Math.min(100, item.discountPercent));
      discAmt = round2((gross * discPct) / 100);
    }

    const taxable = round2(Math.max(0, gross - discAmt));
    const gstRate = round2(Math.max(0, Math.min(28, item.gstRate)));

    let cgstRate = 0;
    let sgstRate = 0;
    let igstRate = 0;
    let lineCgst = 0;
    let lineSgst = 0;
    let lineIgst = 0;

    if (taxType === 'INTRA_STATE') {
      cgstRate = round2(gstRate / 2);
      sgstRate = round2(gstRate / 2);
      lineCgst = round2((taxable * cgstRate) / 100);
      lineSgst = round2((taxable * sgstRate) / 100);
    } else {
      igstRate = gstRate;
      lineIgst = round2((taxable * igstRate) / 100);
    }

    const lineTotal = round2(taxable + lineCgst + lineSgst + lineIgst);

    subtotal = round2(subtotal + gross);
    totalDiscount = round2(totalDiscount + discAmt);
    taxableAmount = round2(taxableAmount + taxable);
    cgstAmount = round2(cgstAmount + lineCgst);
    sgstAmount = round2(sgstAmount + lineSgst);
    igstAmount = round2(igstAmount + lineIgst);

    return {
      quantity: qty,
      rate,
      grossAmount: gross,
      discountPercent: discPct,
      discountAmount: discAmt,
      taxableAmount: taxable,
      gstRate,
      cgstRate,
      cgstAmount: lineCgst,
      sgstRate,
      sgstAmount: lineSgst,
      igstRate,
      igstAmount: lineIgst,
      totalAmount: lineTotal,
    };
  });

  const totalTax = round2(cgstAmount + sgstAmount + igstAmount);
  const rawTotal = round2(taxableAmount + totalTax);
  const grandTotal = Math.round(rawTotal);
  const roundOff = round2(grandTotal - rawTotal);

  return {
    taxType,
    lines,
    subtotal,
    totalDiscount,
    taxableAmount,
    cgstAmount,
    sgstAmount,
    igstAmount,
    totalTax,
    rawTotal,
    roundOff,
    grandTotal,
    amountInWords: amountToIndianWords(grandTotal),
  };
}

export function getIndianFinancialYear(dateStr?: string): string {
  const d = dateStr ? new Date(dateStr) : new Date();
  const valid = Number.isNaN(d.getTime()) ? new Date() : d;
  const year = valid.getFullYear();
  const month = valid.getMonth() + 1; // 1-12
  if (month >= 4) {
    return `${year}-${String((year + 1) % 100).padStart(2, '0')}`;
  }
  return `${year - 1}-${String(year % 100).padStart(2, '0')}`;
}

export function formatInvoiceNumber(
  format: string,
  prefix: string,
  sequence: number,
  invoiceDate?: string
): string {
  const fy = getIndianFinancialYear(invoiceDate);
  const seq = String(sequence).padStart(4, '0');
  const resolved = format
    .replace(/\{PREFIX\}/gi, prefix)
    .replace(/\{FY\}/gi, fy)
    .replace(/\{SEQ\}/gi, seq);
  // If format used literal prefix like "SE/{FY}/{SEQ}" ensure it still respects configured prefix
  if (!format.includes('{PREFIX}') && !resolved.startsWith(prefix)) {
    return `${prefix}/${fy}/${seq}`;
  }
  return resolved;
}

const ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];

const TENS = [
  '',
  '',
  'Twenty',
  'Thirty',
  'Forty',
  'Fifty',
  'Sixty',
  'Seventy',
  'Eighty',
  'Ninety',
];

function twoDigitsToWords(n: number): string {
  if (n < 20) return ONES[n];
  const t = Math.floor(n / 10);
  const o = n % 10;
  return o ? `${TENS[t]} ${ONES[o]}` : TENS[t];
}

function threeDigitsToWords(n: number): string {
  const h = Math.floor(n / 100);
  const rest = n % 100;
  if (h && rest) return `${ONES[h]} Hundred ${twoDigitsToWords(rest)}`;
  if (h) return `${ONES[h]} Hundred`;
  return twoDigitsToWords(rest);
}

/**
 * Converts INR amount to Indian numbering system words (Crore, Lakh, Thousand, Hundred).
 */
export function amountToIndianWords(amount: number): string {
  const abs = Math.abs(round2(amount));
  const rupees = Math.floor(abs);
  const paise = Math.round((abs - rupees) * 100);

  if (rupees === 0 && paise === 0) {
    return 'Rupees Zero Only';
  }

  const parts: string[] = [];
  const crore = Math.floor(rupees / 10_000_000);
  const lakh = Math.floor((rupees % 10_000_000) / 100_000);
  const thousand = Math.floor((rupees % 100_000) / 1_000);
  const hundred = rupees % 1_000;

  if (crore > 0) parts.push(`${twoDigitsToWords(crore)} Crore`);
  if (lakh > 0) parts.push(`${twoDigitsToWords(lakh)} Lakh`);
  if (thousand > 0) parts.push(`${twoDigitsToWords(thousand)} Thousand`);
  if (hundred > 0) parts.push(threeDigitsToWords(hundred));

  let result = parts.length > 0 ? `Rupees ${parts.join(' ')}` : 'Rupees Zero';
  if (paise > 0) {
    result += ` and ${twoDigitsToWords(paise)} Paise`;
  }
  return `${result} Only`;
}
