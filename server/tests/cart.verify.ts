import assert from 'node:assert/strict';
import {
  addProductToCart,
  calculateCartSummary,
  removeCartItem,
  updateCartItemQuantity,
  type CartProductOption,
} from '../../client/src/lib/billingCart.js';
import { calculateInvoiceTotals } from '../utils/gst.js';

const lagScrew: CartProductOption = {
  id: 'prod-1',
  name: 'DHS/DCS Lag Screws 80mm',
  partNumber: '251.80',
  hsnSacCode: '90211000',
  productSize: '80mm',
  material: 'SS 316L',
  unit: 'Nos',
  sellingPrice: '1955.00',
  gstRate: '5.00',
  currentStock: 5,
  batches: [
    { id: 'batch-a', batchNumber: 'B-2026-A', currentQuantity: 3, sellingPrice: '1955.00', expiryDate: null },
    { id: 'batch-b', batchNumber: 'B-2026-B', currentQuantity: 2, sellingPrice: '2050.00', expiryDate: null },
  ],
};

const cortexScrew: CartProductOption = {
  id: 'prod-2',
  name: 'Cortex Screw 3.5mm Self Tapping',
  partNumber: '451.24',
  hsnSacCode: '90211000',
  productSize: '3.5mm x 24mm',
  material: 'Titanium',
  unit: 'Nos',
  sellingPrice: '1680.00',
  gstRate: '12.00',
  currentStock: 10,
  batches: [],
};

const drillBit: CartProductOption = {
  id: 'prod-3',
  name: 'Drill Bit 2.5mm x 110mm',
  partNumber: '601.008',
  hsnSacCode: '90189099',
  productSize: '2.5mm x 110mm',
  material: 'SS 316L',
  unit: 'Nos',
  sellingPrice: '1275.00',
  gstRate: '18.00',
  currentStock: 4,
  batches: [],
};

const zeroStockItem: CartProductOption = {
  ...drillBit,
  id: 'prod-zero',
  name: 'Zero Stock Implant',
  currentStock: 0,
  batches: [],
};

function run() {
  // 1. Add product with Batch A to cart
  let r = addProductToCart([], lagScrew, 'batch-a', false);
  assert.equal(r.ok, true);
  assert.equal(r.action, 'ADDED');
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].quantity, 1);
  assert.equal(r.items[0].batchNumber, 'B-2026-A');
  assert.equal(r.items[0].availableStock, 3);
  console.log('✓ 1. Add product + selected batch to cart verified');

  // 2. Add SAME product + SAME batch again -> increments quantity (no duplicate row)
  r = addProductToCart(r.items, lagScrew, 'batch-a', false);
  assert.equal(r.ok, true);
  assert.equal(r.action, 'INCREMENTED');
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].quantity, 2);
  console.log('✓ 2. Same product + same batch increments existing cart line (no duplicates)');

  // 3. Add SAME product with DIFFERENT batch (Batch B) -> separate line with batch rate
  r = addProductToCart(r.items, lagScrew, 'batch-b', false);
  assert.equal(r.ok, true);
  assert.equal(r.action, 'ADDED');
  assert.equal(r.items.length, 2);
  assert.equal(r.items[1].batchNumber, 'B-2026-B');
  assert.equal(r.items[1].rate, 2050);
  console.log('✓ 3. Same product with different batch creates separate cart line with batch price');

  // 4. Stock availability validation (cannot exceed batch stock of 3 unless override enabled)
  const overAdd = updateCartItemQuantity(r.items, r.items[0].key, 4, false);
  assert.equal(overAdd.ok, false);
  assert(overAdd.error?.includes('Only 3'));

  const zeroAdd = addProductToCart(r.items, zeroStockItem, null, false);
  assert.equal(zeroAdd.ok, false);
  assert(zeroAdd.error?.includes('0 Nos'));

  const overrideAdd = addProductToCart(r.items, zeroStockItem, null, true);
  assert.equal(overrideAdd.ok, true);
  console.log('✓ 4. Stock availability cap & explicit negative-stock override verified');

  // 5. Quantity update & item removal
  const dec = updateCartItemQuantity(r.items, r.items[0].key, 3, false);
  assert.equal(dec.ok, true);
  assert.equal(dec.items[0].quantity, 3);

  const afterRemove = removeCartItem(dec.items, dec.items[1].key);
  assert.equal(afterRemove.length, 1);
  console.log('✓ 5. Quantity update & cart item removal verified');

  // 6. Multiple products with mixed GST rates (5%, 12%, 18%) & discount -> frontend cart matches backend GST engine
  let cart = addProductToCart(afterRemove, cortexScrew, null, false).items;
  cart = addProductToCart(cart, drillBit, null, false).items;
  cart[0] = { ...cart[0], discountPercent: 10 };
  cart[1] = { ...cart[1], quantity: 2, discountPercent: 5 };

  const backendInput = cart.map((c) => ({
    quantity: c.quantity,
    rate: c.rate,
    discountPercent: c.discountPercent,
    gstRate: c.gstRate,
  }));

  const frontIntra = calculateCartSummary(cart, true);
  const backIntra = calculateInvoiceTotals(backendInput, '37', '37');
  assert.equal(frontIntra.subtotal, backIntra.subtotal);
  assert.equal(frontIntra.totalDiscount, backIntra.totalDiscount);
  assert.equal(frontIntra.taxableAmount, backIntra.taxableAmount);
  assert.equal(frontIntra.cgst, backIntra.cgstAmount);
  assert.equal(frontIntra.sgst, backIntra.sgstAmount);
  assert.equal(frontIntra.igst, 0);
  assert.equal(frontIntra.grandTotal, backIntra.grandTotal);

  const frontInter = calculateCartSummary(cart, false);
  const backInter = calculateInvoiceTotals(backendInput, '37', '36');
  assert.equal(frontInter.cgst, 0);
  assert.equal(frontInter.sgst, 0);
  assert.equal(frontInter.igst, backInter.igstAmount);
  assert.equal(frontInter.grandTotal, backInter.grandTotal);
  console.log('✓ 6. Multi-rate GST (5%/12%/18%) Intra-State (CGST+SGST) & Inter-State (IGST) exact match verified');

  console.log('\nAll Cart & GST billing verification checks passed.');
}

run();
