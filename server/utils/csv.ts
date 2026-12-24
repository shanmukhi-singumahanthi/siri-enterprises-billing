// Shared CSV parser & generator + ortho product specification extractor

export function parseCsvRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  const normalized = csvText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    if (inQuotes) {
      if (ch === '"') {
        if (normalized[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n') {
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) {
        rows.push(row);
      }
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) {
    rows.push(row);
  }

  return rows;
}

/**
 * Neutralizes spreadsheet formula injection (CSV Injection / CWE-1236) while
 * preserving legitimate numeric values (-150.00) and Indian phone numbers (+91 ...).
 */
export function sanitizeCsvCell(val: string | number | null | undefined): string {
  const str = val === null || val === undefined ? '' : String(val);
  if (/^[=@\t\r]/.test(str) || /^[+-](?![0-9])/.test(str)) {
    return `'${str}`;
  }
  return str;
}

export function toCsvString(headers: string[], rows: Array<Array<string | number | null | undefined>>): string {
  const escape = (val: string | number | null | undefined): string => {
    const str = sanitizeCsvCell(val);
    if (str.includes('"') || str.includes(',') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const lines = [headers.map(escape).join(',')];
  for (const r of rows) {
    lines.push(r.map(escape).join(','));
  }
  return '\uFEFF' + lines.join('\r\n');
}

export interface ParsedOrthoImportProduct {
  name: string;
  categoryName: string;
  description: string;
  hsnSacCode: string;
  partNumber: string;
  productSize: string | null;
  diameter: string | null;
  length: string | null;
  material: string | null;
  unit: string;
  purchasePrice: string;
  sellingPrice: string;
  gstRate: string;
  openingStock: number;
  minimumStockLevel: number;
  batchNumber: string | null;
}

/**
 * Extracts diameter, length, hole count / size specs from ortho product descriptions
 * e.g. "3.5mm Cortex Screws (Self Tapping) 24mm" -> diameter: "3.5mm", length: "24mm", size: "3.5mm x 24mm"
 */
export function extractOrthoSpecs(description: string): {
  diameter: string | null;
  length: string | null;
  productSize: string | null;
} {
  const dimPair = description.match(/(\d+(?:\.\d+)?\s*mm)\s*[xX×*]\s*(\d+(?:\.\d+)?\s*(?:mm|hole|holes))/i);
  if (dimPair) {
    const d = dimPair[1].replace(/\s+/g, '');
    const l = dimPair[2].replace(/\s+/g, '');
    return {
      diameter: d,
      length: l.toLowerCase().includes('mm') ? l : null,
      productSize: `${d} x ${l}`,
    };
  }

  const mmMatches = [...description.matchAll(/(\d+(?:\.\d+)?)\s*mm/gi)].map((m) => `${m[1]}mm`);
  const holeMatch = description.match(/(\d+\s*(?:\+\s*\d+)?\s*hole[s]?)/i);
  const sizeWordMatch = description.match(/\b(Extra\s+Small|Small|Medium|Large|Extra\s+Large|Standard)\b/i);

  let diameter: string | null = null;
  let length: string | null = null;
  let productSize: string | null = null;

  if (mmMatches.length >= 2) {
    diameter = mmMatches[0];
    length = mmMatches[mmMatches.length - 1];
    productSize = `${diameter} x ${length}`;
  } else if (mmMatches.length === 1) {
    const val = parseFloat(mmMatches[0]);
    if (holeMatch) {
      diameter = mmMatches[0];
      productSize = `${diameter} x ${holeMatch[1].replace(/\s+/g, ' ').trim()}`;
    } else if (val <= 12) {
      diameter = mmMatches[0];
      productSize = sizeWordMatch ? `${diameter} (${sizeWordMatch[1]})` : diameter;
    } else {
      length = mmMatches[0];
      productSize = length;
    }
  } else if (holeMatch) {
    productSize = holeMatch[1].replace(/\s+/g, ' ').trim();
  } else if (sizeWordMatch) {
    productSize = sizeWordMatch[1];
  }

  return { diameter, length, productSize };
}

function parsePriceNumber(raw: string | undefined): number {
  if (!raw) return 0;
  const cleaned = raw.replace(/[^0-9.-]/g, '');
  const num = Number.parseFloat(cleaned);
  return Number.isFinite(num) && num >= 0 ? num : 0;
}

/**
 * Supports BOTH:
 * 1) Hardik / SIRI dual-column MRP Price List CSV:
 *    [SS 316L Code No, Titanium Code No, Discription/Description, SS 316L Price, Titanium Price]
 * 2) Standard SIRI Product CSV:
 *    [name, partNumber, category, hsnSacCode, productSize, diameter, length, material, unit, purchasePrice, sellingPrice, gstRate, openingStock, minimumStockLevel, batchNumber]
 */
export function parseOrthoProductCsv(
  csvText: string,
  defaults: { defaultHsn?: string; defaultGstRate?: number; defaultMinStock?: number } = {}
): {
  format: 'HARDIK_MRP_LIST' | 'STANDARD_CSV';
  products: ParsedOrthoImportProduct[];
  skippedRows: number;
} {
  const rows = parseCsvRows(csvText);
  if (rows.length === 0) {
    return { format: 'STANDARD_CSV', products: [], skippedRows: 0 };
  }

  const defaultHsn = defaults.defaultHsn || '90211000';
  const defaultGst = (defaults.defaultGstRate ?? 5).toFixed(2);
  const defaultMinStock = defaults.defaultMinStock ?? 5;

  // Detect Hardik / SIRI MRP Price List format
  let headerRowIndex = -1;
  let isHardikFormat = false;
  for (let i = 0; i < Math.min(rows.length, 5); i++) {
    const joined = rows[i].join('|').toLowerCase();
    if (joined.includes('ss 316l') && joined.includes('titanium')) {
      headerRowIndex = i;
      isHardikFormat = true;
      break;
    }
  }

  if (isHardikFormat) {
    const products: ParsedOrthoImportProduct[] = [];
    let skippedRows = 0;
    let currentCategory = 'Orthopaedic Implants';
    const seenKeys = new Set<string>();

    for (let i = headerRowIndex + 1; i < rows.length; i++) {
      const r = rows[i];
      const ssCode = (r[0] || '').trim();
      const tiCode = (r[1] || '').trim();
      const desc = (r[2] || '').trim();
      const ssPrice = parsePriceNumber(r[3]);
      const tiPrice = parsePriceNumber(r[4]);

      // Section / category heading row (e.g. "1.5mm Screws & Plates,,,," or ",,INSTRUMENTS,,")
      const isSectionHeading =
        (!desc && ssCode && !tiCode && ssPrice === 0 && tiPrice === 0) ||
        (!ssCode && !tiCode && desc && ssPrice === 0 && tiPrice === 0);

      if (isSectionHeading) {
        const headingText = (ssCode || desc).replace(/\s+/g, ' ').trim();
        if (headingText && headingText.toLowerCase() !== 'price list') {
          currentCategory = headingText.slice(0, 115);
        }
        continue;
      }

      if (!desc) {
        skippedRows++;
        continue;
      }

      const specs = extractOrthoSpecs(desc);
      const isInstrument = currentCategory.toLowerCase().includes('instrument') ||
        currentCategory.toLowerCase().includes('drill') ||
        currentCategory.toLowerCase().includes('forceps') ||
        currentCategory.toLowerCase().includes('reamer') ||
        currentCategory.toLowerCase().includes('cutter') ||
        currentCategory.toLowerCase().includes('fixator');
      const hsn = isInstrument ? '90189099' : defaultHsn;

      let addedAny = false;

      if (ssCode || (ssPrice > 0 && !tiCode)) {
        const partNum = ssCode || `SS-${i}`;
        const key = `${partNum}::${specs.productSize || ''}`.toLowerCase();
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          products.push({
            name: desc.slice(0, 250),
            categoryName: currentCategory,
            description: `${desc} (SS 316L)`,
            hsnSacCode: hsn,
            partNumber: partNum.slice(0, 95),
            productSize: specs.productSize,
            diameter: specs.diameter,
            length: specs.length,
            material: 'SS 316L',
            unit: 'Nos',
            purchasePrice: '0.00',
            sellingPrice: ssPrice.toFixed(2),
            gstRate: defaultGst,
            openingStock: 0,
            minimumStockLevel: defaultMinStock,
            batchNumber: null,
          });
          addedAny = true;
        }
      }

      if (tiCode) {
        const key = `${tiCode}::${specs.productSize || ''}`.toLowerCase();
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          products.push({
            name: desc.slice(0, 250),
            categoryName: currentCategory,
            description: `${desc} (Titanium)`,
            hsnSacCode: hsn,
            partNumber: tiCode.slice(0, 95),
            productSize: specs.productSize,
            diameter: specs.diameter,
            length: specs.length,
            material: 'Titanium',
            unit: 'Nos',
            purchasePrice: '0.00',
            sellingPrice: tiPrice.toFixed(2),
            gstRate: defaultGst,
            openingStock: 0,
            minimumStockLevel: defaultMinStock,
            batchNumber: null,
          });
          addedAny = true;
        }
      }

      if (!addedAny) {
        skippedRows++;
      }
    }

    return { format: 'HARDIK_MRP_LIST', products, skippedRows };
  }

  // Standard SIRI Product CSV
  const headers = rows[0].map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
  const colIndex = (aliases: string[]): number =>
    headers.findIndex((h) => aliases.includes(h));

  const idxName = colIndex(['name', 'productname', 'description', 'itemname', 'product']);
  const idxPart = colIndex(['partnumber', 'partno', 'code', 'codeno', 'sku']);
  const idxCat = colIndex(['category', 'productcategory', 'group']);
  const idxDesc = colIndex(['description', 'productdescription', 'details']);
  const idxHsn = colIndex(['hsn', 'hsnsac', 'hsnsaccode', 'hsncode']);
  const idxSize = colIndex(['size', 'productsize']);
  const idxDia = colIndex(['diameter', 'dia']);
  const idxLen = colIndex(['length', 'len']);
  const idxMat = colIndex(['material', 'grade']);
  const idxUnit = colIndex(['unit', 'uom']);
  const idxPurchase = colIndex(['purchaseprice', 'costprice', 'cost', 'buyprice']);
  const idxSelling = colIndex(['sellingprice', 'mrp', 'rate', 'price', 'saleprice']);
  const idxGst = colIndex(['gstrate', 'gst', 'taxrate']);
  const idxStock = colIndex(['openingstock', 'stock', 'currentstock', 'qty', 'quantity']);
  const idxMinStock = colIndex(['minimumstocklevel', 'minstock', 'reorderlevel']);
  const idxBatch = colIndex(['batchnumber', 'batchno', 'batch']);

  const products: ParsedOrthoImportProduct[] = [];
  let skippedRows = 0;

  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const name = idxName >= 0 ? (r[idxName] || '').trim() : '';
    const partNumber = idxPart >= 0 ? (r[idxPart] || '').trim() : '';
    if (!name || !partNumber) {
      skippedRows++;
      continue;
    }

    const extracted = extractOrthoSpecs(name);
    const gstVal = idxGst >= 0 && r[idxGst] ? parsePriceNumber(r[idxGst]) : Number(defaultGst);
    const stockVal = idxStock >= 0 ? Math.max(0, Math.floor(parsePriceNumber(r[idxStock]))) : 0;
    const minStockVal =
      idxMinStock >= 0 && r[idxMinStock]
        ? Math.max(0, Math.floor(parsePriceNumber(r[idxMinStock])))
        : defaultMinStock;

    products.push({
      name: name.slice(0, 250),
      categoryName: (idxCat >= 0 && r[idxCat] ? r[idxCat].trim() : 'Orthopaedic Implants').slice(
        0,
        115
      ),
      description: idxDesc >= 0 && r[idxDesc] ? r[idxDesc].trim() : name,
      hsnSacCode: (idxHsn >= 0 && r[idxHsn] ? r[idxHsn].trim() : defaultHsn).slice(0, 20),
      partNumber: partNumber.slice(0, 95),
      productSize: (idxSize >= 0 && r[idxSize] ? r[idxSize].trim() : extracted.productSize) || null,
      diameter: (idxDia >= 0 && r[idxDia] ? r[idxDia].trim() : extracted.diameter) || null,
      length: (idxLen >= 0 && r[idxLen] ? r[idxLen].trim() : extracted.length) || null,
      material: (idxMat >= 0 && r[idxMat] ? r[idxMat].trim() : null) || null,
      unit: (idxUnit >= 0 && r[idxUnit] ? r[idxUnit].trim() : 'Nos').slice(0, 30),
      purchasePrice: parsePriceNumber(idxPurchase >= 0 ? r[idxPurchase] : '0').toFixed(2),
      sellingPrice: parsePriceNumber(idxSelling >= 0 ? r[idxSelling] : '0').toFixed(2),
      gstRate: gstVal.toFixed(2),
      openingStock: stockVal,
      minimumStockLevel: minStockVal,
      batchNumber: idxBatch >= 0 && r[idxBatch] ? r[idxBatch].trim().slice(0, 95) : null,
    });
  }

  return { format: 'STANDARD_CSV', products, skippedRows };
}
