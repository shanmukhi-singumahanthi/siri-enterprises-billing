// Pure, testable shopping-cart & GST preview helpers for NewBillPage

export interface CartProductBatch {
  id: string;
  batchNumber: string;
  currentQuantity: number;
  sellingPrice: string;
  expiryDate: string | null;
}

export interface CartProductOption {
  id: string;
  name: string;
  partNumber: string;
  hsnSacCode: string;
  productSize: string | null;
  material: string | null;
  unit: string;
  sellingPrice: string;
  gstRate: string;
  currentStock: number;
  batches: CartProductBatch[];
}

export interface BillCartItem {
  key: string;
  productId: string | null;
  batchId: string | null;
  productName: string;
  description: string;
  hsnSacCode: string;
  partNumber: string;
  productSize: string;
  batchNumber: string;
  unit: string;
  quantity: number;
  rate: number;
  discountPercent: number;
  gstRate: number;
  availableStock: number | null;
  batches: CartProductBatch[];
}

export interface CartActionResult {
  items: BillCartItem[];
  ok: boolean;
  action?: 'ADDED' | 'INCREMENTED' | 'UPDATED' | 'REMOVED';
  error?: string;
  itemName?: string;
}

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function createBlankCartItem(): BillCartItem {
  return {
    key:
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `line-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    productId: null,
    batchId: null,
    productName: '',
    description: '',
    hsnSacCode: '90211000',
    partNumber: '',
    productSize: '',
    batchNumber: '',
    unit: 'Nos',
    quantity: 1,
    rate: 0,
    discountPercent: 0,
    gstRate: 5,
    availableStock: null,
    batches: [],
  };
}

export function resolveSelectedBatch(
  product: CartProductOption,
  preferredBatchId?: string | null
): CartProductBatch | null {
  if (!product.batches || product.batches.length === 0) return null;
  if (preferredBatchId) {
    const found = product.batches.find((b) => b.id === preferredBatchId);
    if (found) return found;
  }
  return product.batches.find((b) => b.currentQuantity > 0) || product.batches[0] || null;
}

export function getEffectiveStock(
  product: CartProductOption,
  batch: CartProductBatch | null
): number {
  return batch ? batch.currentQuantity : product.currentStock;
}

/**
 * Adds a product (with optional selected batch) to the invoice cart.
 * - Deduplicates by (productId, batchId): increments quantity instead of creating duplicate lines.
 * - Enforces available stock limit unless allowNegativeStockOverride is explicitly enabled.
 */
export function addProductToCart(
  currentItems: BillCartItem[],
  product: CartProductOption,
  preferredBatchId: string | null | undefined,
  allowNegativeStockOverride: boolean
): CartActionResult {
  const selectedBatch = resolveSelectedBatch(product, preferredBatchId);
  const batchId = selectedBatch?.id ?? null;
  const availableStock = getEffectiveStock(product, selectedBatch);
  const displayName = product.material ? `${product.name} (${product.material})` : product.name;

  // Match existing line with same product + same batch
  const existingIdx = currentItems.findIndex(
    (it) => it.productId === product.id && (it.batchId ?? null) === batchId
  );

  if (existingIdx >= 0) {
    const existing = currentItems[existingIdx];
    const nextQty = existing.quantity + 1;
    if (!allowNegativeStockOverride && nextQty > availableStock) {
      return {
        items: currentItems,
        ok: false,
        error:
          availableStock <= 0
            ? `"${displayName}" is out of stock (0 ${product.unit} available). Enable negative stock override or add stock via Purchases.`
            : `Cannot add more "${displayName}" — only ${availableStock} ${product.unit} available in ${selectedBatch ? `batch ${selectedBatch.batchNumber}` : 'stock'}.`,
      };
    }

    const updated = currentItems.map((it, i) =>
      i === existingIdx ? { ...it, quantity: nextQty, availableStock } : it
    );
    return { items: updated, ok: true, action: 'INCREMENTED', itemName: displayName };
  }

  if (!allowNegativeStockOverride && availableStock < 1) {
    return {
      items: currentItems,
      ok: false,
      error: `"${displayName}" has 0 ${product.unit} available in ${selectedBatch ? `batch ${selectedBatch.batchNumber}` : 'stock'}. Enable negative stock override or record a Purchase first.`,
    };
  }

  const unitRate =
    selectedBatch && Number(selectedBatch.sellingPrice) > 0
      ? Number(selectedBatch.sellingPrice)
      : Number(product.sellingPrice || 0);

  const newLine: BillCartItem = {
    key:
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `line-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    productId: product.id,
    batchId,
    productName: displayName,
    description: product.productSize || '',
    hsnSacCode: product.hsnSacCode,
    partNumber: product.partNumber,
    productSize: product.productSize || '',
    batchNumber: selectedBatch?.batchNumber || '',
    unit: product.unit,
    quantity: 1,
    rate: unitRate,
    discountPercent: 0,
    gstRate: Number(product.gstRate || 5),
    availableStock,
    batches: product.batches || [],
  };

  // Drop empty placeholder line if it was the only row
  const cleaned = currentItems.filter(
    (it) => it.productId !== null || it.productName.trim().length > 0 || it.rate > 0
  );

  return {
    items: [...cleaned, newLine],
    ok: true,
    action: 'ADDED',
    itemName: displayName,
  };
}

/**
 * Updates quantity on a cart line with stock cap enforcement.
 */
export function updateCartItemQuantity(
  currentItems: BillCartItem[],
  key: string,
  nextQty: number,
  allowNegativeStockOverride: boolean
): CartActionResult {
  const safeQty = Math.floor(Number(nextQty));
  if (!Number.isFinite(safeQty) || safeQty < 1) {
    return { items: currentItems, ok: false, error: 'Quantity must be at least 1.' };
  }

  const target = currentItems.find((it) => it.key === key);
  if (!target) {
    return { items: currentItems, ok: false, error: 'Cart item not found.' };
  }

  if (
    !allowNegativeStockOverride &&
    target.availableStock !== null &&
    safeQty > target.availableStock
  ) {
    return {
      items: currentItems,
      ok: false,
      error: `Only ${target.availableStock} ${target.unit} available for "${target.productName}".`,
    };
  }

  return {
    items: currentItems.map((it) => (it.key === key ? { ...it, quantity: safeQty } : it)),
    ok: true,
    action: 'UPDATED',
    itemName: target.productName,
  };
}

export function removeCartItem(currentItems: BillCartItem[], key: string): BillCartItem[] {
  return currentItems.filter((it) => it.key !== key);
}

export function calculateCartSummary(items: BillCartItem[], isIntraState: boolean) {
  let subtotal = 0;
  let totalDiscount = 0;
  let taxableAmount = 0;
  let cgst = 0;
  let sgst = 0;
  let igst = 0;

  const lineCalcs = items.map((it) => {
    const gross = round2((Number(it.quantity) || 0) * (Number(it.rate) || 0));
    const disc = round2((gross * (Number(it.discountPercent) || 0)) / 100);
    const taxable = round2(Math.max(0, gross - disc));
    const gst = Number(it.gstRate) || 0;
    const lineCgst = isIntraState ? round2((taxable * (gst / 2)) / 100) : 0;
    const lineSgst = isIntraState ? round2((taxable * (gst / 2)) / 100) : 0;
    const lineIgst = !isIntraState ? round2((taxable * gst) / 100) : 0;
    const taxAmount = round2(lineCgst + lineSgst + lineIgst);
    const total = round2(taxable + taxAmount);

    subtotal = round2(subtotal + gross);
    totalDiscount = round2(totalDiscount + disc);
    taxableAmount = round2(taxableAmount + taxable);
    cgst = round2(cgst + lineCgst);
    sgst = round2(sgst + lineSgst);
    igst = round2(igst + lineIgst);

    return { gross, disc, taxable, taxAmount, lineCgst, lineSgst, lineIgst, total };
  });

  const totalTax = round2(cgst + sgst + igst);
  const rawTotal = round2(taxableAmount + totalTax);
  const grandTotal = Math.round(rawTotal);
  const roundOff = round2(grandTotal - rawTotal);

  return {
    lineCalcs,
    subtotal,
    totalDiscount,
    taxableAmount,
    cgst,
    sgst,
    igst,
    totalTax,
    roundOff,
    grandTotal,
  };
}
