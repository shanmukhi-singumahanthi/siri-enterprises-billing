import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Plus,
  Minus,
  Trash2,
  Search,
  Save,
  CheckCircle2,
  AlertCircle,
  Loader2,
  FileCheck2,
  ArrowLeft,
  ShoppingCart,
  Package,
  Check,
  X,
} from 'lucide-react';
import { api, apiRequest } from '@/lib/api';
import { formatINR } from '@/lib/format';
import {
  ProductSuggestionList,
  type ProductSuggestionItem,
} from '@/components/ProductSuggestionList';
import {
  addProductToCart,
  calculateCartSummary,
  changeCartItemBatch,
  createBlankCartItem,
  getEffectiveStock,
  parseManualQuantityInput,
  removeCartItem,
  resolveSelectedBatch,
  updateCartItemQuantity,
  type BillCartItem,
  type CartProductOption,
} from '@/lib/billingCart';
import { INDIAN_STATES } from '@shared/types';

interface CustomerOption {
  id: string;
  customerName: string;
  hospitalName: string | null;
  doctorName: string | null;
  mobileNumber: string | null;
  email: string | null;
  gstin: string | null;
  billingAddress: string | null;
  shippingAddress: string | null;
  state: string;
  stateCode: string;
}

export function NewBillPage() {
  const navigate = useNavigate();
  const { id: editId } = useParams();
  const cartSectionRef = useRef<HTMLDivElement | null>(null);

  const today = new Date().toISOString().slice(0, 10);

  const [companyStateCode, setCompanyStateCode] = useState('37');
  const [gstRates, setGstRates] = useState<number[]>([0, 5, 12, 18, 28]);
  const [units, setUnits] = useState<string[]>(['Nos', 'Pcs', 'Set', 'Box', 'Pair', 'Pack']);
  const [customers, setCustomers] = useState<CustomerOption[]>([]);

  // Product Catalogue & Add-to-Cart state
  const [productQuery, setProductQuery] = useState('');
  const [productMaterialFilter, setProductMaterialFilter] = useState<'' | 'SS 316L' | 'Titanium'>('');
  const [onlyInStockCatalog, setOnlyInStockCatalog] = useState(false);
  const [productResults, setProductResults] = useState<CartProductOption[]>([]);
  const [searchingProducts, setSearchingProducts] = useState(false);
  const [showCatalogSuggestions, setShowCatalogSuggestions] = useState(false);
  const [catalogSuggestionIdx, setCatalogSuggestionIdx] = useState(0);
  const [selectedBatchByProduct, setSelectedBatchByProduct] = useState<Record<string, string>>({});
  const [justAddedKey, setJustAddedKey] = useState<string | null>(null);
  const [cartToast, setCartToast] = useState<string | null>(null);

  // Inline Cart Line Autocomplete (when typing code number or product name right inside a cart row)
  const [activeLineSuggest, setActiveLineSuggest] = useState<{
    key: string;
    field: 'code' | 'name';
    query: string;
  } | null>(null);
  const [lineSuggestions, setLineSuggestions] = useState<ProductSuggestionItem[]>([]);
  const [loadingLineSuggestions, setLoadingLineSuggestions] = useState(false);
  const [lineSuggestionIdx, setLineSuggestionIdx] = useState(0);

  // Invoice Header fields
  const [customerId, setCustomerId] = useState<string>('');
  const [saveAsNewCustomer, setSaveAsNewCustomer] = useState(false);
  const [buyerName, setBuyerName] = useState('');
  const [hospitalName, setHospitalName] = useState('');
  const [doctorName, setDoctorName] = useState('');
  const [buyerPhone, setBuyerPhone] = useState('');
  const [buyerEmail, setBuyerEmail] = useState('');
  const [buyerGstin, setBuyerGstin] = useState('');
  const [billingAddress, setBillingAddress] = useState('');
  const [shippingAddress, setShippingAddress] = useState('');
  const [placeOfSupplyState, setPlaceOfSupplyState] = useState('Andhra Pradesh');
  const [placeOfSupplyStateCode, setPlaceOfSupplyStateCode] = useState('37');

  const [invoiceDate, setInvoiceDate] = useState(today);
  const [dueDate, setDueDate] = useState('');
  const [deliveryNoteNumber, setDeliveryNoteNumber] = useState('');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [referenceDate, setReferenceDate] = useState('');
  const [buyersOrderNumber, setBuyersOrderNumber] = useState('');
  const [buyersOrderDate, setBuyersOrderDate] = useState('');
  const [dispatchDocNumber, setDispatchDocNumber] = useState('');
  const [dispatchThrough, setDispatchThrough] = useState('');
  const [destination, setDestination] = useState('');
  const [termsOfDelivery, setTermsOfDelivery] = useState('');
  const [paymentTerms, setPaymentTerms] = useState('30 Days');
  const [notes, setNotes] = useState('');
  const [allowNegativeStockOverride, setAllowNegativeStockOverride] = useState(false);

  // Cart items = Invoice line items (empty by default for a clean cart experience)
  const [items, setItems] = useState<BillCartItem[]>([]);
  const [qtyDraftByKey, setQtyDraftByKey] = useState<Record<string, string>>({});
  const [qtyErrorByKey, setQtyErrorByKey] = useState<Record<string, string>>({});
  const [rateDraftByKey, setRateDraftByKey] = useState<Record<string, string>>({});
  const [discDraftByKey, setDiscDraftByKey] = useState<Record<string, string>>({});
  const [loadingInit, setLoadingInit] = useState(true);
  const [submitting, setSubmitting] = useState<'DRAFT' | 'FINALIZED' | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function init() {
      setLoadingInit(true);
      try {
        const [settingsRes, customersRes] = await Promise.all([
          api.getCached<{
            settings: {
              stateCode: string;
              defaultPaymentTerms: string;
              gstRates: number[];
              availableUnits: string[];
            };
          }>('/api/settings', 60_000),
          api.getCached<{ customers: CustomerOption[] }>('/api/customers?limit=200', 30_000),
        ]);

        setCompanyStateCode(settingsRes.settings.stateCode || '37');
        setPaymentTerms(settingsRes.settings.defaultPaymentTerms || '30 Days');
        if (settingsRes.settings.gstRates?.length) setGstRates(settingsRes.settings.gstRates);
        if (settingsRes.settings.availableUnits?.length) {
          setUnits(settingsRes.settings.availableUnits);
        }
        setCustomers(customersRes.customers);

        if (editId) {
          const invRes = await apiRequest<{
            invoice: Record<string, string | null>;
            items: Array<Record<string, string | number | null>>;
          }>(`/api/invoices/${editId}`);
          const inv = invRes.invoice;
          if (inv.status !== 'DRAFT') {
            navigate(`/invoices/${editId}`, { replace: true });
            return;
          }
          setCustomerId(inv.customerId || '');
          setBuyerName(inv.buyerName || '');
          setHospitalName(inv.hospitalName || '');
          setDoctorName(inv.doctorName || '');
          setBuyerPhone(inv.buyerPhone || '');
          setBuyerEmail(inv.buyerEmail || '');
          setBuyerGstin(inv.buyerGstin || '');
          setBillingAddress(inv.billingAddress || '');
          setShippingAddress(inv.shippingAddress || '');
          setPlaceOfSupplyState(inv.placeOfSupplyState || 'Andhra Pradesh');
          setPlaceOfSupplyStateCode(inv.placeOfSupplyStateCode || '37');
          setInvoiceDate(inv.invoiceDate || today);
          setDueDate(inv.dueDate || '');
          setDeliveryNoteNumber(inv.deliveryNoteNumber || '');
          setReferenceNumber(inv.referenceNumber || '');
          setReferenceDate(inv.referenceDate || '');
          setBuyersOrderNumber(inv.buyersOrderNumber || '');
          setBuyersOrderDate(inv.buyersOrderDate || '');
          setDispatchDocNumber(inv.dispatchDocNumber || '');
          setDispatchThrough(inv.dispatchThrough || '');
          setDestination(inv.destination || '');
          setTermsOfDelivery(inv.termsOfDelivery || '');
          setPaymentTerms(inv.paymentTerms || '30 Days');
          setNotes(inv.notes || '');

          setItems(
            invRes.items.map((it) => ({
              key: crypto.randomUUID(),
              productId: (it.productId as string) || null,
              batchId: (it.batchId as string) || null,
              productName: String(it.productName || ''),
              description: String(it.description || ''),
              hsnSacCode: String(it.hsnSacCode || '90211000'),
              partNumber: String(it.partNumber || ''),
              productSize: String(it.productSize || ''),
              batchNumber: String(it.batchNumber || ''),
              unit: String(it.unit || 'Nos'),
              quantity: Number(it.quantity || 1),
              rate: Number(it.rate || 0),
              discountPercent: Number(it.discountPercent || 0),
              gstRate: Number(it.gstRate || 5),
              availableStock: null,
              batches: [],
            }))
          );
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to initialize billing screen.');
      } finally {
        setLoadingInit(false);
      }
    }
    void init();
  }, [editId, navigate, today]);

  // Debounced product catalogue search (shows up to 24 matches; keeps SS 316L and Titanium distinct)
  useEffect(() => {
    const t = setTimeout(async () => {
      setSearchingProducts(true);
      try {
        const trimmed = productQuery.trim();
        const looksLikeCode = /^(?:T\d{1,5}|\d{2,4})[A-Za-z]?(?:\.\d*[A-Za-z0-9-]*)?$/i.test(trimmed);
        const params = new URLSearchParams({
          limit: '24',
          compact: 'true',
          sortBy: looksLikeCode ? 'partNumber' : trimmed ? 'name' : 'currentStock',
          sortDir: trimmed ? 'asc' : 'desc',
        });
        if (trimmed) params.set('search', trimmed);
        if (productMaterialFilter) params.set('material', productMaterialFilter);
        if (onlyInStockCatalog) params.set('stockStatus', 'in_stock');

        const res = await apiRequest<{ products: CartProductOption[] }>(
          `/api/products?${params.toString()}`
        );
        setProductResults(res.products);
        setCatalogSuggestionIdx(0);
      } catch {
        setProductResults([]);
      } finally {
        setSearchingProducts(false);
      }
    }, 170);
    return () => clearTimeout(t);
  }, [productQuery, productMaterialFilter, onlyInStockCatalog]);

  // Live inline autocomplete when typing a code number or product name inside any cart row
  useEffect(() => {
    const trimmed = activeLineSuggest?.query.trim() || '';
    if (!activeLineSuggest || trimmed.length < 2) {
      setLineSuggestions([]);
      setLoadingLineSuggestions(false);
      return;
    }
    let cancelled = false;
    const t = setTimeout(async () => {
      setLoadingLineSuggestions(true);
      try {
        const params = new URLSearchParams({
          search: trimmed,
          compact: 'true',
          limit: '10',
          sortBy: activeLineSuggest.field === 'code' ? 'partNumber' : 'name',
          sortDir: 'asc',
        });
        const res = await apiRequest<{ products: ProductSuggestionItem[] }>(
          `/api/products?${params.toString()}`
        );
        if (!cancelled) {
          setLineSuggestions(res.products);
          setLineSuggestionIdx(0);
        }
      } catch {
        if (!cancelled) setLineSuggestions([]);
      } finally {
        if (!cancelled) setLoadingLineSuggestions(false);
      }
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [activeLineSuggest]);

  function handleSelectCustomer(selectedId: string) {
    setCustomerId(selectedId);
    if (!selectedId) return;
    const c = customers.find((x) => x.id === selectedId);
    if (!c) return;
    setSaveAsNewCustomer(false);
    setBuyerName(c.customerName);
    setHospitalName(c.hospitalName || '');
    setDoctorName(c.doctorName || '');
    setBuyerPhone(c.mobileNumber || '');
    setBuyerEmail(c.email || '');
    setBuyerGstin(c.gstin || '');
    setBillingAddress(c.billingAddress || '');
    setShippingAddress(c.shippingAddress || c.billingAddress || '');
    setPlaceOfSupplyState(c.state || 'Andhra Pradesh');
    setPlaceOfSupplyStateCode(c.stateCode || '37');
  }

  function showToastMessage(msg: string) {
    setCartToast(msg);
    window.setTimeout(() => {
      setCartToast((curr) => (curr === msg ? null : curr));
    }, 2600);
  }

  function clearItemQtyFeedback(key: string) {
    setQtyDraftByKey((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setQtyErrorByKey((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  function handleAddToCart(p: CartProductOption) {
    setError(null);
    const chosenBatchId = selectedBatchByProduct[p.id] ?? null;
    const res = addProductToCart(items, p, chosenBatchId, allowNegativeStockOverride);
    if (!res.ok) {
      setError(res.error || 'Unable to add product to cart.');
      return;
    }
    setItems(res.items);
    const affected = res.items.find(
      (it) =>
        it.productId === p.id &&
        (it.batchId ?? null) === (resolveSelectedBatch(p, chosenBatchId)?.id ?? null)
    );
    if (affected) clearItemQtyFeedback(affected.key);
    setJustAddedKey(p.id);
    window.setTimeout(() => {
      setJustAddedKey((curr) => (curr === p.id ? null : curr));
    }, 1200);
    showToastMessage(
      res.action === 'INCREMENTED'
        ? `Increased quantity for "${res.itemName}" in cart.`
        : `Added "${res.itemName}" to invoice cart.`
    );
  }

  function handleQuantityStep(key: string, delta: number) {
    setError(null);
    const target = items.find((it) => it.key === key);
    if (!target) return;
    const nextQty = target.quantity + delta;
    const res = updateCartItemQuantity(items, key, nextQty, allowNegativeStockOverride);
    if (!res.ok) {
      const msg = res.error || 'Invalid quantity.';
      setQtyErrorByKey((prev) => ({ ...prev, [key]: msg }));
      setError(msg);
      return;
    }
    setItems(res.items);
    clearItemQtyFeedback(key);
  }

  function handleManualQuantityInput(key: string, raw: string) {
    setError(null);
    // Keep only digits/minus while typing so user can clear & type multi-digit quantities smoothly
    const cleaned = raw.replace(/[^\d-]/g, '');
    setQtyDraftByKey((prev) => ({ ...prev, [key]: cleaned }));

    if (cleaned === '') {
      setQtyErrorByKey((prev) => ({ ...prev, [key]: 'Enter quantity (min 1)' }));
      return;
    }

    const parsed = parseManualQuantityInput(cleaned);
    if (!parsed.valid || parsed.value === undefined) {
      setQtyErrorByKey((prev) => ({ ...prev, [key]: parsed.error || 'Invalid quantity' }));
      return;
    }

    const res = updateCartItemQuantity(items, key, parsed.value, allowNegativeStockOverride);
    if (!res.ok) {
      const msg = res.error || 'Exceeds available stock.';
      setQtyErrorByKey((prev) => ({ ...prev, [key]: msg }));
      setError(msg);
      return;
    }

    setItems(res.items);
    setQtyErrorByKey((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  function handleManualQuantityBlur(key: string) {
    const draft = qtyDraftByKey[key];
    if (draft === undefined) return;
    const parsed = parseManualQuantityInput(draft);
    if (!parsed.valid || parsed.value === undefined) {
      // Revert draft back to last valid quantity and clear transient error
      clearItemQtyFeedback(key);
      return;
    }
    const target = items.find((it) => it.key === key);
    if (!target) {
      clearItemQtyFeedback(key);
      return;
    }
    if (
      !allowNegativeStockOverride &&
      target.availableStock !== null &&
      parsed.value > target.availableStock
    ) {
      // Revert draft back to valid capped quantity while keeping clear message visible briefly
      setQtyDraftByKey((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      return;
    }
    clearItemQtyFeedback(key);
  }

  function handleBatchChange(key: string, newBatchId: string) {
    setError(null);
    const res = changeCartItemBatch(items, key, newBatchId || null, allowNegativeStockOverride);
    if (!res.ok) {
      const msg = res.error || 'Unable to select batch.';
      setQtyErrorByKey((prev) => ({ ...prev, [key]: msg }));
      setError(msg);
      return;
    }
    setItems(res.items);
    clearItemQtyFeedback(key);
  }

  function updateItem(key: string, patch: Partial<BillCartItem>) {
    setItems((prev) => prev.map((it) => (it.key === key ? { ...it, ...patch } : it)));
  }

  function handleRateInput(key: string, raw: string) {
    const cleaned = raw.replace(/[^0-9.]/g, '');
    setRateDraftByKey((prev) => ({ ...prev, [key]: cleaned }));
    const parsed = Number(cleaned);
    if (cleaned !== '' && Number.isFinite(parsed) && parsed >= 0) {
      updateItem(key, { rate: parsed });
    } else if (cleaned === '') {
      updateItem(key, { rate: 0 });
    }
  }

  function handleRateBlur(key: string) {
    setRateDraftByKey((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  function applyQuickRate(key: string, value: number) {
    setRateDraftByKey((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    updateItem(key, { rate: value });
  }

  function handleDiscInput(key: string, raw: string) {
    const cleaned = raw.replace(/[^0-9.]/g, '');
    setDiscDraftByKey((prev) => ({ ...prev, [key]: cleaned }));
    const parsed = Number(cleaned);
    if (cleaned !== '' && Number.isFinite(parsed)) {
      updateItem(key, { discountPercent: Math.min(100, Math.max(0, parsed)) });
    } else if (cleaned === '') {
      updateItem(key, { discountPercent: 0 });
    }
  }

  function handleDiscBlur(key: string) {
    setDiscDraftByKey((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  function handleRemoveItem(key: string) {
    clearItemQtyFeedback(key);
    handleRateBlur(key);
    handleDiscBlur(key);
    if (activeLineSuggest?.key === key) setActiveLineSuggest(null);
    setItems((prev) => removeCartItem(prev, key));
  }

  function applySuggestionToCartLine(key: string, product: ProductSuggestionItem) {
    const selectedBatch = resolveSelectedBatch(product, null);
    const availableStock = getEffectiveStock(product, selectedBatch);
    const displayName = product.material ? `${product.name} (${product.material})` : product.name;
    const unitRate =
      selectedBatch && Number(selectedBatch.sellingPrice) > 0
        ? Number(selectedBatch.sellingPrice)
        : Number(product.sellingPrice || 0);

    setRateDraftByKey((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    clearItemQtyFeedback(key);

    updateItem(key, {
      productId: product.id,
      batchId: selectedBatch?.id ?? null,
      productName: displayName,
      description: product.productSize || '',
      hsnSacCode: product.hsnSacCode,
      partNumber: product.partNumber,
      productSize: product.productSize || '',
      material: product.material || undefined,
      batchNumber: selectedBatch?.batchNumber || '',
      unit: product.unit,
      rate: unitRate,
      purchasePrice: Number(product.purchasePrice || 0),
      mrpPrice: Number(product.sellingPrice || 0),
      gstRate: Number(product.gstRate || 5),
      availableStock,
      batches: product.batches || [],
    });

    setActiveLineSuggest(null);
    setLineSuggestions([]);
    showToastMessage(`Selected ${product.partNumber} — ${displayName}`);
  }

  function handleCatalogSearchKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    const visible = productResults.slice(0, 10);
    if (!showCatalogSuggestions || visible.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setCatalogSuggestionIdx((prev) => (prev + 1) % visible.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setCatalogSuggestionIdx((prev) => (prev - 1 + visible.length) % visible.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const chosen = visible[catalogSuggestionIdx];
      if (chosen) {
        handleAddToCart(chosen);
        setShowCatalogSuggestions(false);
      }
    } else if (e.key === 'Escape') {
      setShowCatalogSuggestions(false);
    }
  }

  function handleLineSuggestKeyDown(key: string, e: KeyboardEvent<HTMLInputElement>) {
    if (!activeLineSuggest || activeLineSuggest.key !== key || lineSuggestions.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setLineSuggestionIdx((prev) => (prev + 1) % lineSuggestions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setLineSuggestionIdx((prev) => (prev - 1 + lineSuggestions.length) % lineSuggestions.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const chosen = lineSuggestions[lineSuggestionIdx];
      if (chosen) applySuggestionToCartLine(key, chosen);
    } else if (e.key === 'Escape') {
      setActiveLineSuggest(null);
    }
  }

  const isIntraState =
    companyStateCode.trim().padStart(2, '0') === placeOfSupplyStateCode.trim().padStart(2, '0');

  const summary = useMemo(() => calculateCartSummary(items, isIntraState), [items, isIntraState]);

  const totalCartUnits = useMemo(
    () => items.reduce((sum, it) => sum + (Number(it.quantity) || 0), 0),
    [items]
  );

  const estimatedPurchaseCost = useMemo(
    () =>
      items.reduce(
        (sum, it) => sum + (Number(it.purchasePrice) || 0) * (Number(it.quantity) || 0),
        0
      ),
    [items]
  );

  // Quick lookup for showing "In Cart" & inline stepper on product cards
  const cartItemByProductAndBatch = useMemo(() => {
    const map = new Map<string, BillCartItem>();
    for (const it of items) {
      if (!it.productId) continue;
      const k = `${it.productId}::${it.batchId ?? ''}`;
      map.set(k, it);
    }
    return map;
  }, [items]);

  async function submitInvoice(targetStatus: 'DRAFT' | 'FINALIZED', e?: FormEvent) {
    if (e) e.preventDefault();
    setError(null);

    const validItems = items.filter((it) => it.productName.trim().length > 0);
    if (validItems.length === 0) {
      setError('Your invoice cart is empty. Add at least one ortho product before saving.');
      return;
    }

    setSubmitting(targetStatus);
    try {
      const payload = {
        status: targetStatus,
        invoiceDate,
        dueDate: dueDate || null,
        deliveryNoteNumber: deliveryNoteNumber || null,
        referenceNumber: referenceNumber || null,
        referenceDate: referenceDate || null,
        buyersOrderNumber: buyersOrderNumber || null,
        buyersOrderDate: buyersOrderDate || null,
        dispatchDocNumber: dispatchDocNumber || null,
        dispatchThrough: dispatchThrough || null,
        destination: destination || null,
        termsOfDelivery: termsOfDelivery || null,
        paymentTerms: paymentTerms || null,
        customerId: customerId || null,
        saveAsNewCustomer: !customerId && saveAsNewCustomer,
        buyerName,
        hospitalName: hospitalName || null,
        doctorName: doctorName || null,
        buyerPhone: buyerPhone || null,
        buyerEmail: buyerEmail || null,
        buyerGstin: buyerGstin || null,
        billingAddress: billingAddress || null,
        shippingAddress: shippingAddress || billingAddress || null,
        placeOfSupplyState,
        placeOfSupplyStateCode,
        notes: notes || null,
        allowNegativeStockOverride,
        items: validItems.map((it) => ({
          productId: it.productId,
          batchId: it.batchId,
          productName: it.productName,
          description: it.description || null,
          hsnSacCode: it.hsnSacCode,
          partNumber: it.partNumber || null,
          productSize: it.productSize || null,
          batchNumber: it.batchNumber || null,
          unit: it.unit,
          quantity: Number(it.quantity),
          rate: Number(it.rate),
          discountPercent: Number(it.discountPercent || 0),
          discountAmount: 0,
          gstRate: Number(it.gstRate),
        })),
      };

      const res = await apiRequest<{ invoice: { id: string } }>(
        editId ? `/api/invoices/${editId}` : '/api/invoices',
        {
          method: editId ? 'PUT' : 'POST',
          body: JSON.stringify(payload),
        }
      );

      navigate(`/invoices/${res.invoice.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save invoice.');
    } finally {
      setSubmitting(null);
    }
  }

  if (loadingInit) {
    return (
      <div className="flex items-center justify-center py-20 text-slate-500">
        <Loader2 className="h-6 w-6 animate-spin text-navy-900" />
        <span className="ml-2 text-sm">Loading GST Billing screen...</span>
      </div>
    );
  }

  return (
    <form
      onSubmit={(e) => void submitInvoice('FINALIZED', e)}
      className="mx-auto max-w-7xl space-y-6"
    >
      {/* Top Action Header with Live Cart Counter */}
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <div className="flex items-center gap-3 min-w-0">
          {editId && (
            <button
              type="button"
              onClick={() => navigate('/invoices')}
              className="rounded-lg border border-slate-200 bg-white p-2 text-slate-600 hover:bg-slate-50"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
          )}
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-bold text-navy-900 truncate">
              {editId ? 'Edit Draft GST Invoice' : 'New GST Tax Invoice'}
            </h1>
            <p className="mt-0.5 text-xs text-slate-500">
              Tax Treatment:{' '}
              <span
                className={`font-semibold ${
                  isIntraState ? 'text-emerald-700' : 'text-indigo-700'
                }`}
              >
                {isIntraState
                  ? 'Intra-State (CGST + SGST — Andhra Pradesh)'
                  : `Inter-State (IGST — Place of Supply: ${placeOfSupplyState})`}
              </span>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              cartSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
            }
            className="inline-flex min-h-[42px] items-center gap-2 rounded-lg border border-navy-200 bg-navy-50 px-3.5 py-2 text-xs font-bold text-navy-900 hover:bg-navy-100"
          >
            <ShoppingCart className="h-4 w-4" />
            <span>Cart</span>
            <span className="inline-flex min-w-[22px] items-center justify-center rounded-full bg-navy-900 px-1.5 py-0.5 text-[11px] font-bold text-white">
              {items.length}
            </span>
          </button>

          <button
            type="button"
            disabled={submitting !== null}
            onClick={() => void submitInvoice('DRAFT')}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          >
            {submitting === 'DRAFT' ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Save className="h-4 w-4" />
            )}
            Save Draft
          </button>
          <button
            type="submit"
            disabled={submitting !== null}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-navy-900 px-5 py-2 text-sm font-semibold text-white hover:bg-navy-800 disabled:opacity-60"
          >
            {submitting === 'FINALIZED' ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <FileCheck2 className="h-4 w-4" />
            )}
            Finalize GST Invoice
          </button>
        </div>
      </div>

      {cartToast && (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm font-medium text-emerald-800 shadow-xs">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>{cartToast}</span>
          </div>
          <button
            type="button"
            onClick={() => setCartToast(null)}
            className="text-emerald-600 hover:text-emerald-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {error && (
        <div className="flex items-start justify-between gap-2.5 rounded-lg border border-red-200 bg-red-50 p-3.5 text-sm text-red-700">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => setError(null)}
            className="text-red-500 hover:text-red-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Top Grid: Customer + Invoice Metadata */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Buyer / Hospital Details */}
        <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 shadow-xs lg:col-span-7 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold uppercase tracking-wide text-navy-900">
              Buyer / Hospital Details
            </h2>
            <select
              value={customerId}
              onChange={(e) => handleSelectCustomer(e.target.value)}
              className="w-full sm:w-auto max-w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-800"
            >
              <option value="">-- Walk-in / Enter Manually --</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.customerName} {c.hospitalName ? `(${c.hospitalName})` : ''}
                </option>
              ))}
            </select>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-[11px] font-semibold uppercase text-slate-600">
                Customer / Buyer Name *
              </label>
              <input
                required
                value={buyerName}
                onChange={(e) => setBuyerName(e.target.value)}
                placeholder="Hospital / Buyer Name"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase text-slate-600">
                Hospital / Clinic Name
              </label>
              <input
                value={hospitalName}
                onChange={(e) => setHospitalName(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase text-slate-600">
                Doctor Name (Optional)
              </label>
              <input
                value={doctorName}
                onChange={(e) => setDoctorName(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase text-slate-600">
                Phone Number
              </label>
              <input
                value={buyerPhone}
                onChange={(e) => setBuyerPhone(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase text-slate-600">
                Buyer Email (Optional)
              </label>
              <input
                type="email"
                value={buyerEmail}
                onChange={(e) => setBuyerEmail(e.target.value)}
                placeholder="hospital@example.com"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase text-slate-600">
                Buyer GSTIN (Optional)
              </label>
              <input
                maxLength={15}
                value={buyerGstin}
                onChange={(e) => setBuyerGstin(e.target.value.toUpperCase())}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm uppercase"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase text-slate-600">
                Place of Supply (State &amp; Code) *
              </label>
              <select
                value={placeOfSupplyStateCode}
                onChange={(e) => {
                  const st = INDIAN_STATES.find((s) => s.code === e.target.value);
                  if (st) {
                    setPlaceOfSupplyState(st.name);
                    setPlaceOfSupplyStateCode(st.code);
                  }
                }}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {INDIAN_STATES.map((st) => (
                  <option key={st.code} value={st.code}>
                    {st.code} - {st.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase text-slate-600">
                Billing Address
              </label>
              <textarea
                rows={2}
                value={billingAddress}
                onChange={(e) => setBillingAddress(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase text-slate-600">
                Shipping Address
              </label>
              <textarea
                rows={2}
                value={shippingAddress}
                onChange={(e) => setShippingAddress(e.target.value)}
                placeholder="Defaults to billing address if blank"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
            </div>
          </div>

          {!customerId && (
            <label className="inline-flex items-center gap-2 text-xs font-medium text-navy-900">
              <input
                type="checkbox"
                checked={saveAsNewCustomer}
                onChange={(e) => setSaveAsNewCustomer(e.target.checked)}
              />
              Also save this buyer to Customer Directory
            </label>
          )}
        </div>

        {/* Invoice & Dispatch Metadata */}
        <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 shadow-xs lg:col-span-5 space-y-3">
          <h2 className="text-sm font-bold uppercase tracking-wide text-navy-900">
            Invoice &amp; Dispatch Details
          </h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-[11px] font-semibold uppercase text-slate-600">
                Invoice Date *
              </label>
              <input
                type="date"
                required
                value={invoiceDate}
                onChange={(e) => setInvoiceDate(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase text-slate-600">
                Payment Due Date
              </label>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase text-slate-600">
                Delivery Note No.
              </label>
              <input
                value={deliveryNoteNumber}
                onChange={(e) => setDeliveryNoteNumber(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase text-slate-600">
                Payment Terms
              </label>
              <input
                value={paymentTerms}
                onChange={(e) => setPaymentTerms(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase text-slate-600">
                Reference No.
              </label>
              <input
                value={referenceNumber}
                onChange={(e) => setReferenceNumber(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase text-slate-600">
                Reference Date
              </label>
              <input
                type="date"
                value={referenceDate}
                onChange={(e) => setReferenceDate(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase text-slate-600">
                Buyer&apos;s Order No.
              </label>
              <input
                value={buyersOrderNumber}
                onChange={(e) => setBuyersOrderNumber(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase text-slate-600">
                Buyer&apos;s Order Date
              </label>
              <input
                type="date"
                value={buyersOrderDate}
                onChange={(e) => setBuyersOrderDate(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase text-slate-600">
                Dispatch Doc No.
              </label>
              <input
                value={dispatchDocNumber}
                onChange={(e) => setDispatchDocNumber(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase text-slate-600">
                Dispatched Through
              </label>
              <input
                value={dispatchThrough}
                onChange={(e) => setDispatchThrough(e.target.value)}
                placeholder="Hand / Courier / Transport"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase text-slate-600">
                Destination
              </label>
              <input
                value={destination}
                onChange={(e) => setDestination(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase text-slate-600">
                Terms of Delivery
              </label>
              <input
                value={termsOfDelivery}
                onChange={(e) => setTermsOfDelivery(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
          </div>
        </div>
      </div>

      {/* SECTION 1: PRODUCT CATALOGUE SELECTION WITH "ADD TO CART" */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 shadow-xs space-y-4">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div>
            <h2 className="text-sm font-bold uppercase tracking-wide text-navy-900 flex items-center gap-2">
              <Package className="h-4 w-4" />
              Select Ortho Products &amp; Add to Cart
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              SS 316L and Titanium are separate items with distinct codes &amp; prices. Search an SS 316L code (e.g. 251.80) or Titanium code (e.g. T251.80), product name, or batch.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={onlyInStockCatalog}
                onChange={(e) => setOnlyInStockCatalog(e.target.checked)}
                className="rounded border-slate-300"
              />
              In Stock Only
            </label>
            <label
              className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium cursor-pointer transition ${
                allowNegativeStockOverride
                  ? 'border-amber-400 bg-amber-50 text-amber-900'
                  : 'border-slate-200 bg-slate-50 text-slate-700'
              }`}
            >
              <input
                type="checkbox"
                checked={allowNegativeStockOverride}
                onChange={(e) => setAllowNegativeStockOverride(e.target.checked)}
                className="rounded border-slate-300"
              />
              Allow 0-Stock Billing
            </label>
          </div>
        </div>

        {/* Material Filter Tabs: Separate SS 316L vs Titanium */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 mr-1">
            Material:
          </span>
          {(
            [
              { value: '', label: 'All (SS 316L + Titanium)' },
              { value: 'SS 316L', label: 'SS 316L Only' },
              { value: 'Titanium', label: 'Titanium Only' },
            ] as const
          ).map((tab) => {
            const active = productMaterialFilter === tab.value;
            const activeStyle =
              tab.value === 'Titanium'
                ? 'border-purple-600 bg-purple-600 text-white'
                : tab.value === 'SS 316L'
                  ? 'border-sky-700 bg-sky-700 text-white'
                  : 'border-navy-900 bg-navy-900 text-white';
            return (
              <button
                key={tab.label}
                type="button"
                onClick={() => setProductMaterialFilter(tab.value)}
                className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
                  active
                    ? activeStyle
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            value={productQuery}
            onFocus={() => setShowCatalogSuggestions(true)}
            onBlur={() => window.setTimeout(() => setShowCatalogSuggestions(false), 150)}
            onChange={(e) => {
              setProductQuery(e.target.value);
              setShowCatalogSuggestions(true);
            }}
            onKeyDown={handleCatalogSearchKeyDown}
            placeholder="Type code (e.g. 251, 075, T251) or product name for instant add-to-cart suggestions..."
            className="w-full rounded-lg border border-navy-200 bg-navy-50/35 py-2.5 pl-10 pr-10 text-sm outline-none focus:border-navy-700 focus:bg-white"
          />
          {productQuery && (
            <button
              type="button"
              onClick={() => {
                setProductQuery('');
                setShowCatalogSuggestions(false);
              }}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              aria-label="Clear product search"
            >
              <X className="h-4 w-4" />
            </button>
          )}
          {showCatalogSuggestions && productQuery.trim().length >= 2 && (
            <ProductSuggestionList
              suggestions={productResults.slice(0, 10)}
              loading={searchingProducts}
              query={productQuery}
              activeIndex={catalogSuggestionIdx}
              mode="add-to-cart"
              allowZeroStock={allowNegativeStockOverride}
              onEnableZeroStock={() => {
                setAllowNegativeStockOverride(true);
                showToastMessage('0-stock billing enabled — click any suggestion to add to cart.');
              }}
              onHighlight={setCatalogSuggestionIdx}
              onSelect={(p) => {
                handleAddToCart(p);
                setShowCatalogSuggestions(false);
              }}
            />
          )}
        </div>

        {searchingProducts ? (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3 animate-pulse">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-32 rounded-xl border border-slate-200 bg-slate-50" />
            ))}
          </div>
        ) : productResults.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-8 text-center text-xs text-slate-500">
            No matching products found. Try searching by SS 316L code, Titanium code, product name, or switch Material filter to &ldquo;All&rdquo;.
          </div>
        ) : (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {productResults.map((p) => {
              const selectedBatch = resolveSelectedBatch(p, selectedBatchByProduct[p.id]);
              const activeStock = getEffectiveStock(p, selectedBatch);
              const displayRate =
                selectedBatch && Number(selectedBatch.sellingPrice) > 0
                  ? Number(selectedBatch.sellingPrice)
                  : Number(p.sellingPrice || 0);
              const sdCost = Number(p.purchasePrice || 0);
              const isTitanium = Boolean(p.material?.toLowerCase().includes('titan'));
              const cartKey = `${p.id}::${selectedBatch?.id ?? ''}`;
              const existingCartLine = cartItemByProductAndBatch.get(cartKey);
              const qtyInCart = existingCartLine ? Number(existingCartLine.quantity) || 0 : 0;
              const isJustAdded = justAddedKey === p.id;
              const outOfStockBlocked = !allowNegativeStockOverride && activeStock <= 0;
              const atMaxStock = !allowNegativeStockOverride && qtyInCart >= activeStock;

              return (
                <div
                  key={p.id}
                  className={`flex flex-col justify-between rounded-xl border border-slate-200 border-l-4 ${
                    isTitanium ? 'border-l-purple-600' : 'border-l-sky-600'
                  } bg-white p-3.5 shadow-2xs hover:border-navy-300 transition`}
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 mb-1">
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                              isTitanium
                                ? 'bg-purple-100 text-purple-800'
                                : 'bg-sky-100 text-sky-800'
                            }`}
                          >
                            {isTitanium ? 'Titanium Code' : 'SS 316L Code'}
                          </span>
                          <span className="font-mono text-xs font-bold text-slate-900">
                            {p.partNumber}
                          </span>
                          <span className="text-[11px] text-slate-500">
                            • GST {Number(p.gstRate)}%
                          </span>
                        </div>
                        <div className="text-sm font-semibold text-navy-900 leading-snug line-clamp-2">
                          {p.name}
                        </div>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          activeStock <= 0
                            ? 'bg-red-50 text-red-700'
                            : activeStock <= 5
                              ? 'bg-amber-50 text-amber-700'
                              : 'bg-emerald-50 text-emerald-700'
                        }`}
                      >
                        Stock: {activeStock} {p.unit}
                      </span>
                    </div>

                    {/* Batch selector when multiple batches exist, or batch label */}
                    {p.batches.length > 1 ? (
                      <div>
                        <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-0.5">
                          Select Batch
                        </label>
                        <select
                          value={selectedBatch?.id || ''}
                          onChange={(e) =>
                            setSelectedBatchByProduct((prev) => ({
                              ...prev,
                              [p.id]: e.target.value,
                            }))
                          }
                          className="w-full rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs font-mono"
                        >
                          {p.batches.map((b) => (
                            <option key={b.id} value={b.id}>
                              {b.batchNumber} • Stock: {b.currentQuantity} {p.unit}
                              {b.expiryDate ? ` • Exp ${b.expiryDate}` : ''}
                            </option>
                          ))}
                        </select>
                      </div>
                    ) : (
                      <div className="text-[11px] text-slate-500">
                        Batch:{' '}
                        <span className="font-mono font-medium text-slate-700">
                          {selectedBatch?.batchNumber || 'Standard / No batch'}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="mt-3 flex items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
                    <div>
                      <div className="text-sm font-bold text-slate-900">
                        MRP: {formatINR(displayRate)}
                      </div>
                      <div className="text-[11px] font-semibold text-emerald-700">
                        SD Cost: {formatINR(sdCost)}
                      </div>
                      {qtyInCart > 0 && (
                        <div className="text-[11px] font-semibold text-navy-800">
                          In Cart: {qtyInCart} {p.unit}
                        </div>
                      )}
                    </div>

                    {existingCartLine ? (
                      <div className="inline-flex items-center rounded-lg border-2 border-navy-900 bg-white overflow-hidden shadow-2xs">
                        <button
                          type="button"
                          onClick={() =>
                            qtyInCart <= 1
                              ? handleRemoveItem(existingCartLine.key)
                              : handleQuantityStep(existingCartLine.key, -1)
                          }
                          className="flex h-10 w-10 items-center justify-center bg-slate-50 text-navy-900 hover:bg-slate-200 active:bg-slate-300"
                          aria-label={qtyInCart <= 1 ? 'Remove from cart' : 'Decrease quantity'}
                          title={qtyInCart <= 1 ? 'Remove from cart' : 'Decrease quantity'}
                        >
                          <Minus className="h-4 w-4" />
                        </button>
                        <span className="min-w-[36px] px-1.5 text-center text-sm font-bold text-navy-900">
                          {qtyInCart}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleQuantityStep(existingCartLine.key, 1)}
                          disabled={atMaxStock}
                          className="flex h-10 w-10 items-center justify-center bg-navy-900 text-white hover:bg-navy-800 disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed"
                          aria-label="Increase quantity"
                          title={atMaxStock ? `Max stock reached (${activeStock})` : 'Increase quantity'}
                        >
                          <Plus className="h-4 w-4" />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleAddToCart(p)}
                        disabled={outOfStockBlocked}
                        className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
                          isJustAdded
                            ? 'bg-emerald-600 text-white'
                            : outOfStockBlocked
                              ? 'bg-slate-100 text-slate-400 cursor-not-allowed'
                              : 'bg-navy-900 text-white hover:bg-navy-800'
                        }`}
                      >
                        {isJustAdded ? (
                          <>
                            <Check className="h-4 w-4" />
                            Added
                          </>
                        ) : (
                          <>
                            <ShoppingCart className="h-3.5 w-3.5" />
                            Add to Cart
                          </>
                        )}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* SECTION 2: DEDICATED INVOICE CART PANEL */}
      <div
        ref={cartSectionRef}
        className="rounded-xl border-2 border-navy-100 bg-white p-4 sm:p-5 shadow-xs space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-navy-900 text-white">
              <ShoppingCart className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold uppercase tracking-wide text-navy-900 flex items-center gap-2">
                Invoice Cart
                <span className="rounded-full bg-navy-100 px-2 py-0.5 text-xs font-bold text-navy-900">
                  {items.length} {items.length === 1 ? 'item' : 'items'} • {totalCartUnits}{' '}
                  {totalCartUnits === 1 ? 'unit' : 'units'}
                </span>
              </h2>
              <p className="text-xs text-slate-500">
                Adjust quantities, rates, discounts, or GST slabs — totals recalculate automatically.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setItems((prev) => [...prev, createBlankCartItem()])}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-dashed border-slate-300 px-3 py-1.5 text-xs font-semibold text-navy-900 hover:bg-slate-50"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Custom Line
            </button>
            {items.length > 0 && (
              <button
                type="button"
                onClick={() => setItems([])}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear Cart
              </button>
            )}
          </div>
        </div>

        {/* Empty Cart State */}
        {items.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 py-12 px-4 text-center">
            <ShoppingCart className="mx-auto h-10 w-10 text-slate-300" />
            <p className="mt-3 text-sm font-semibold text-slate-700">Your invoice cart is empty</p>
            <p className="mt-1 text-xs text-slate-500 max-w-md mx-auto">
              Search ortho instruments or implants above and click{' '}
              <strong>&ldquo;Add to Cart&rdquo;</strong> to build this GST invoice, or click{' '}
              <strong>&ldquo;Add Custom Line&rdquo;</strong> for a manual entry.
            </p>
          </div>
        ) : (
          <>
            {/* Mobile & Tablet Cart Cards (Zero Horizontal Overflow — Every Field Editable) */}
            <div className="space-y-3 lg:hidden">
              {items.map((it, idx) => {
                const calc = summary.lineCalcs[idx];
                const stockExceeded =
                  !allowNegativeStockOverride &&
                  it.availableStock !== null &&
                  it.quantity > it.availableStock;
                const isTi = Boolean(
                  it.material?.toLowerCase().includes('titan') ||
                    /^T\d/i.test(it.partNumber || '')
                );
                const rateVal = rateDraftByKey[it.key] ?? String(it.rate);
                const discVal = discDraftByKey[it.key] ?? String(it.discountPercent);
                return (
                  <div
                    key={it.key}
                    className={`rounded-xl border border-slate-200 border-l-4 ${
                      isTi ? 'border-l-purple-600' : 'border-l-sky-600'
                    } bg-slate-50/60 p-3.5 space-y-3`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[11px] font-bold text-slate-400">#{idx + 1}</span>
                          {it.material && (
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                                isTi
                                  ? 'bg-purple-100 text-purple-800'
                                  : 'bg-sky-100 text-sky-800'
                              }`}
                            >
                              {it.material}
                            </span>
                          )}
                          {it.availableStock !== null && (
                            <span
                              className={`text-[11px] ${
                                stockExceeded ? 'font-bold text-red-600' : 'text-emerald-700'
                              }`}
                            >
                              Avail: {it.availableStock} {it.unit}
                            </span>
                          )}
                        </div>
                        <div className="relative">
                          <input
                            required
                            value={it.productName}
                            onFocus={() =>
                              setActiveLineSuggest({
                                key: it.key,
                                field: 'name',
                                query: it.productName,
                              })
                            }
                            onBlur={() =>
                              window.setTimeout(
                                () =>
                                  setActiveLineSuggest((curr) =>
                                    curr?.key === it.key && curr.field === 'name' ? null : curr
                                  ),
                                150
                              )
                            }
                            onChange={(e) => {
                              const val = e.target.value;
                              updateItem(it.key, { productName: val });
                              setActiveLineSuggest({ key: it.key, field: 'name', query: val });
                            }}
                            onKeyDown={(e) => handleLineSuggestKeyDown(it.key, e)}
                            placeholder="Type product name or code..."
                            className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-semibold text-navy-900"
                          />
                          {activeLineSuggest?.key === it.key &&
                            activeLineSuggest.field === 'name' &&
                            activeLineSuggest.query.trim().length >= 2 && (
                              <ProductSuggestionList
                                suggestions={lineSuggestions}
                                loading={loadingLineSuggestions}
                                query={activeLineSuggest.query}
                                activeIndex={lineSuggestionIdx}
                                mode="select"
                                compact
                                onHighlight={setLineSuggestionIdx}
                                onSelect={(p) => applySuggestionToCartLine(it.key, p)}
                              />
                            )}
                        </div>
                        <input
                          value={it.productSize}
                          onChange={(e) =>
                            updateItem(it.key, {
                              productSize: e.target.value,
                              description: e.target.value,
                            })
                          }
                          placeholder="Size / Spec note (optional)"
                          className="w-full rounded border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-600"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveItem(it.key)}
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-red-200 bg-white text-red-600 hover:bg-red-50"
                        aria-label="Remove item from cart"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>

                    {/* Editable Part No., HSN/SAC & Unit */}
                    <div className="grid grid-cols-3 gap-2">
                      <div className="relative">
                        <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">
                          Code / Part No.
                        </label>
                        <input
                          value={it.partNumber}
                          onFocus={() =>
                            setActiveLineSuggest({
                              key: it.key,
                              field: 'code',
                              query: it.partNumber,
                            })
                          }
                          onBlur={() =>
                            window.setTimeout(
                              () =>
                                setActiveLineSuggest((curr) =>
                                  curr?.key === it.key && curr.field === 'code' ? null : curr
                                ),
                              150
                            )
                          }
                          onChange={(e) => {
                            const val = e.target.value;
                            updateItem(it.key, { partNumber: val });
                            setActiveLineSuggest({ key: it.key, field: 'code', query: val });
                          }}
                          onKeyDown={(e) => handleLineSuggestKeyDown(it.key, e)}
                          placeholder="251 / T251"
                          className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs"
                        />
                        {activeLineSuggest?.key === it.key &&
                          activeLineSuggest.field === 'code' &&
                          activeLineSuggest.query.trim().length >= 2 && (
                            <ProductSuggestionList
                              suggestions={lineSuggestions}
                              loading={loadingLineSuggestions}
                              query={activeLineSuggest.query}
                              activeIndex={lineSuggestionIdx}
                              mode="select"
                              compact
                              onHighlight={setLineSuggestionIdx}
                              onSelect={(p) => applySuggestionToCartLine(it.key, p)}
                            />
                          )}
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">
                          HSN/SAC *
                        </label>
                        <input
                          required
                          value={it.hsnSacCode}
                          onChange={(e) => updateItem(it.key, { hsnSacCode: e.target.value })}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">
                          Unit
                        </label>
                        <select
                          value={it.unit}
                          onChange={(e) => updateItem(it.key, { unit: e.target.value })}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
                        >
                          {units.map((u) => (
                            <option key={u} value={u}>
                              {u}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {/* Quantity Stepper + Batch */}
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">
                          Quantity ({it.unit})
                        </label>
                        {(() => {
                          const maxReached =
                            !allowNegativeStockOverride &&
                            it.availableStock !== null &&
                            it.quantity >= it.availableStock;
                          const itemErr = qtyErrorByKey[it.key];
                          const draftVal = qtyDraftByKey[it.key] ?? String(it.quantity);
                          return (
                            <>
                              <div className="flex items-center rounded-lg border border-slate-300 bg-white overflow-hidden">
                                <button
                                  type="button"
                                  onClick={() => handleQuantityStep(it.key, -1)}
                                  disabled={it.quantity <= 1}
                                  className="flex h-11 w-11 shrink-0 items-center justify-center bg-slate-50 text-navy-900 hover:bg-slate-200 disabled:opacity-40 disabled:cursor-not-allowed"
                                  aria-label={`Decrease quantity for ${it.productName}`}
                                >
                                  <Minus className="h-4 w-4" />
                                </button>
                                <input
                                  type="text"
                                  inputMode="numeric"
                                  pattern="[0-9]*"
                                  value={draftVal}
                                  onChange={(e) => handleManualQuantityInput(it.key, e.target.value)}
                                  onBlur={() => handleManualQuantityBlur(it.key)}
                                  aria-label={`Quantity for ${it.productName}`}
                                  className="h-11 w-full min-w-[44px] border-x border-slate-200 text-center text-sm font-bold text-slate-900 outline-none focus:bg-navy-50/30"
                                />
                                <button
                                  type="button"
                                  onClick={() => handleQuantityStep(it.key, 1)}
                                  disabled={maxReached}
                                  className="flex h-11 w-11 shrink-0 items-center justify-center bg-slate-50 text-navy-900 hover:bg-slate-200 disabled:opacity-40 disabled:cursor-not-allowed"
                                  aria-label={`Increase quantity for ${it.productName}`}
                                  title={
                                    maxReached
                                      ? `Max available stock reached (${it.availableStock})`
                                      : 'Increase quantity'
                                  }
                                >
                                  <Plus className="h-4 w-4" />
                                </button>
                              </div>
                              {itemErr ? (
                                <p className="mt-1 text-[10px] font-semibold text-red-600">
                                  {itemErr}
                                </p>
                              ) : maxReached ? (
                                <p className="mt-1 text-[10px] font-medium text-amber-700">
                                  Max stock reached ({it.availableStock} {it.unit})
                                </p>
                              ) : null}
                            </>
                          );
                        })()}
                      </div>

                      <div>
                        <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">
                          Batch
                        </label>
                        {it.batches.length > 0 ? (
                          <div className="space-y-1">
                            <select
                              value={it.batchId || ''}
                              onChange={(e) => handleBatchChange(it.key, e.target.value)}
                              className="h-11 w-full rounded-lg border border-slate-300 bg-white px-2 text-xs font-mono"
                            >
                              <option value="">Custom / Manual Batch</option>
                              {it.batches.map((b) => (
                                <option key={b.id} value={b.id}>
                                  {b.batchNumber} ({b.currentQuantity})
                                </option>
                              ))}
                            </select>
                            {!it.batchId && (
                              <input
                                value={it.batchNumber}
                                onChange={(e) =>
                                  updateItem(it.key, { batchNumber: e.target.value })
                                }
                                placeholder="Enter Batch #"
                                className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1 font-mono text-xs"
                              />
                            )}
                          </div>
                        ) : (
                          <input
                            value={it.batchNumber}
                            onChange={(e) => updateItem(it.key, { batchNumber: e.target.value })}
                            placeholder="Batch #"
                            className="h-11 w-full rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-xs"
                          />
                        )}
                      </div>
                    </div>

                    {/* Purchase Cost (SD) Reference + Sale Rate, Discount, GST */}
                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">
                          Sale Rate (₹)
                        </label>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={rateVal}
                          onChange={(e) => handleRateInput(it.key, e.target.value)}
                          onBlur={() => handleRateBlur(it.key)}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm font-semibold"
                        />
                        <div className="mt-1 flex flex-wrap items-center gap-1">
                          <span className="text-[10px] font-medium text-emerald-700">
                            Buy: {formatINR(it.purchasePrice ?? 0)}
                          </span>
                          {(it.mrpPrice ?? 0) > 0 && (
                            <button
                              type="button"
                              onClick={() => applyQuickRate(it.key, it.mrpPrice!)}
                              className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-300"
                            >
                              MRP ₹{it.mrpPrice}
                            </button>
                          )}
                          {(it.purchasePrice ?? 0) > 0 && (
                            <button
                              type="button"
                              onClick={() => applyQuickRate(it.key, it.purchasePrice!)}
                              className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 hover:bg-emerald-200"
                            >
                              SD
                            </button>
                          )}
                        </div>
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">
                          Disc %
                        </label>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={discVal}
                          onChange={(e) => handleDiscInput(it.key, e.target.value)}
                          onBlur={() => handleDiscBlur(it.key)}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">
                          GST %
                        </label>
                        <select
                          value={it.gstRate}
                          onChange={(e) => updateItem(it.key, { gstRate: Number(e.target.value) })}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm"
                        >
                          {gstRates.map((r) => (
                            <option key={r} value={r}>
                              {r}%
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="flex items-center justify-between border-t border-slate-200 pt-2 text-xs">
                      <span className="text-slate-500">
                        Taxable: {formatINR(calc?.taxable || 0)} + GST:{' '}
                        {formatINR(calc?.taxAmount || 0)}
                      </span>
                      <span className="text-sm font-bold text-navy-900">
                        {formatINR(calc?.total || 0)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Cart Table — Every Field Editable + Inline Code/Name Suggestions */}
            <div
              className={`hidden lg:block ${
                activeLineSuggest ? 'overflow-visible pb-64' : 'overflow-x-auto'
              }`}
            >
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 font-semibold uppercase text-slate-600">
                  <tr>
                    <th className="px-2 py-2.5 w-8">#</th>
                    <th className="px-2 py-2.5 min-w-[210px]">Description &amp; Size</th>
                    <th className="px-2 py-2.5 w-28">Code No.</th>
                    <th className="px-2 py-2.5 w-32">Batch</th>
                    <th className="px-2 py-2.5 w-24">HSN/SAC</th>
                    <th className="px-2 py-2.5 w-20">Unit</th>
                    <th className="px-2 py-2.5 w-36 min-w-[144px] text-center">Qty</th>
                    <th className="px-2 py-2.5 w-24 text-right">Purchase (SD)</th>
                    <th className="px-2 py-2.5 w-28">Sale Rate (₹)</th>
                    <th className="px-2 py-2.5 w-16">Disc %</th>
                    <th className="px-2 py-2.5 w-20">GST %</th>
                    <th className="px-2 py-2.5 text-right w-28">Line Total</th>
                    <th className="px-2 py-2.5 w-9"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.map((it, idx) => {
                    const calc = summary.lineCalcs[idx];
                    const isTi = Boolean(
                      it.material?.toLowerCase().includes('titan') ||
                        /^T\d/i.test(it.partNumber || '')
                    );
                    const rateVal = rateDraftByKey[it.key] ?? String(it.rate);
                    const discVal = discDraftByKey[it.key] ?? String(it.discountPercent);
                    return (
                      <tr
                        key={it.key}
                        className={`align-top hover:bg-slate-50/50 border-l-4 ${
                          isTi ? 'border-l-purple-600' : 'border-l-sky-600'
                        }`}
                      >
                        <td className="px-2 py-2.5 font-medium text-slate-500">{idx + 1}</td>
                        <td className="px-2 py-2 space-y-1">
                          <div className="relative">
                            <input
                              required
                              value={it.productName}
                              onFocus={() =>
                                setActiveLineSuggest({
                                  key: it.key,
                                  field: 'name',
                                  query: it.productName,
                                })
                              }
                              onBlur={() =>
                                window.setTimeout(
                                  () =>
                                    setActiveLineSuggest((curr) =>
                                      curr?.key === it.key && curr.field === 'name' ? null : curr
                                    ),
                                  150
                                )
                              }
                              onChange={(e) => {
                                const val = e.target.value;
                                updateItem(it.key, { productName: val });
                                setActiveLineSuggest({ key: it.key, field: 'name', query: val });
                              }}
                              onKeyDown={(e) => handleLineSuggestKeyDown(it.key, e)}
                              placeholder="Type name or code..."
                              className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs font-medium"
                            />
                            {activeLineSuggest?.key === it.key &&
                              activeLineSuggest.field === 'name' &&
                              activeLineSuggest.query.trim().length >= 2 && (
                                <ProductSuggestionList
                                  suggestions={lineSuggestions}
                                  loading={loadingLineSuggestions}
                                  query={activeLineSuggest.query}
                                  activeIndex={lineSuggestionIdx}
                                  mode="select"
                                  compact
                                  onHighlight={setLineSuggestionIdx}
                                  onSelect={(p) => applySuggestionToCartLine(it.key, p)}
                                />
                              )}
                          </div>
                          <input
                            value={it.productSize}
                            onChange={(e) =>
                              updateItem(it.key, {
                                productSize: e.target.value,
                                description: e.target.value,
                              })
                            }
                            placeholder="Size / Spec (optional)"
                            className="w-full rounded border border-slate-200 px-2 py-1 text-[11px] text-slate-600"
                          />
                          {it.availableStock !== null && (
                            <span
                              className={`block text-[10px] ${
                                it.availableStock < it.quantity
                                  ? 'text-red-600 font-semibold'
                                  : 'text-emerald-700'
                              }`}
                            >
                              Available stock: {it.availableStock} {it.unit}
                            </span>
                          )}
                        </td>
                        <td className="px-2 py-2 space-y-1">
                          <div className="relative">
                            <input
                              value={it.partNumber}
                              onFocus={() =>
                                setActiveLineSuggest({
                                  key: it.key,
                                  field: 'code',
                                  query: it.partNumber,
                                })
                              }
                              onBlur={() =>
                                window.setTimeout(
                                  () =>
                                    setActiveLineSuggest((curr) =>
                                      curr?.key === it.key && curr.field === 'code' ? null : curr
                                    ),
                                  150
                                )
                              }
                              onChange={(e) => {
                                const val = e.target.value;
                                updateItem(it.key, { partNumber: val });
                                setActiveLineSuggest({ key: it.key, field: 'code', query: val });
                              }}
                              onKeyDown={(e) => handleLineSuggestKeyDown(it.key, e)}
                              placeholder="251 / T251"
                              className="w-full rounded border border-slate-300 px-2 py-1.5 font-mono text-xs"
                            />
                            {activeLineSuggest?.key === it.key &&
                              activeLineSuggest.field === 'code' &&
                              activeLineSuggest.query.trim().length >= 2 && (
                                <ProductSuggestionList
                                  suggestions={lineSuggestions}
                                  loading={loadingLineSuggestions}
                                  query={activeLineSuggest.query}
                                  activeIndex={lineSuggestionIdx}
                                  mode="select"
                                  compact
                                  onHighlight={setLineSuggestionIdx}
                                  onSelect={(p) => applySuggestionToCartLine(it.key, p)}
                                />
                              )}
                          </div>
                          {it.material && (
                            <span
                              className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                                isTi
                                  ? 'bg-purple-100 text-purple-800'
                                  : 'bg-sky-100 text-sky-800'
                              }`}
                            >
                              {it.material}
                            </span>
                          )}
                        </td>
                        <td className="px-2 py-2 space-y-1">
                          {it.batches.length > 0 ? (
                            <>
                              <select
                                value={it.batchId || ''}
                                onChange={(e) => handleBatchChange(it.key, e.target.value)}
                                className="w-full rounded border border-slate-300 bg-white px-1.5 py-1.5 text-xs font-mono"
                              >
                                <option value="">Custom Batch</option>
                                {it.batches.map((b) => (
                                  <option key={b.id} value={b.id}>
                                    {b.batchNumber} ({b.currentQuantity})
                                  </option>
                                ))}
                              </select>
                              {!it.batchId && (
                                <input
                                  value={it.batchNumber}
                                  onChange={(e) =>
                                    updateItem(it.key, { batchNumber: e.target.value })
                                  }
                                  placeholder="Batch #"
                                  className="w-full rounded border border-slate-300 px-2 py-1 font-mono text-[11px]"
                                />
                              )}
                            </>
                          ) : (
                            <input
                              value={it.batchNumber}
                              onChange={(e) => updateItem(it.key, { batchNumber: e.target.value })}
                              placeholder="Batch"
                              className="w-full rounded border border-slate-300 px-2 py-1.5 font-mono text-xs"
                            />
                          )}
                        </td>
                        <td className="px-2 py-2">
                          <input
                            required
                            value={it.hsnSacCode}
                            onChange={(e) => updateItem(it.key, { hsnSacCode: e.target.value })}
                            className="w-full rounded border border-slate-300 px-2 py-1.5 font-mono text-xs"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <select
                            value={it.unit}
                            onChange={(e) => updateItem(it.key, { unit: e.target.value })}
                            className="w-full rounded border border-slate-300 bg-white px-1.5 py-1.5 text-xs"
                          >
                            {units.map((u) => (
                              <option key={u} value={u}>
                                {u}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-2 py-2">
                          {(() => {
                            const maxReached =
                              !allowNegativeStockOverride &&
                              it.availableStock !== null &&
                              it.quantity >= it.availableStock;
                            const itemErr = qtyErrorByKey[it.key];
                            const draftVal = qtyDraftByKey[it.key] ?? String(it.quantity);
                            return (
                              <div className="flex flex-col items-center">
                                <div className="inline-flex items-center rounded-lg border border-slate-300 bg-white overflow-hidden shadow-2xs">
                                  <button
                                    type="button"
                                    onClick={() => handleQuantityStep(it.key, -1)}
                                    disabled={it.quantity <= 1}
                                    className="flex h-9 w-9 items-center justify-center bg-slate-50 text-navy-900 hover:bg-slate-200 disabled:opacity-35 disabled:cursor-not-allowed"
                                    aria-label={`Decrease quantity for ${it.productName}`}
                                    title="Decrease quantity (-1)"
                                  >
                                    <Minus className="h-3.5 w-3.5" />
                                  </button>
                                  <input
                                    type="text"
                                    inputMode="numeric"
                                    pattern="[0-9]*"
                                    required
                                    value={draftVal}
                                    onChange={(e) =>
                                      handleManualQuantityInput(it.key, e.target.value)
                                    }
                                    onBlur={() => handleManualQuantityBlur(it.key)}
                                    aria-label={`Quantity for ${it.productName}`}
                                    className="h-9 w-14 border-x border-slate-200 text-center text-xs font-bold text-slate-900 outline-none focus:bg-navy-50/30"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => handleQuantityStep(it.key, 1)}
                                    disabled={maxReached}
                                    className="flex h-9 w-9 items-center justify-center bg-slate-50 text-navy-900 hover:bg-slate-200 disabled:opacity-35 disabled:cursor-not-allowed"
                                    aria-label={`Increase quantity for ${it.productName}`}
                                    title={
                                      maxReached
                                        ? `Max stock reached (${it.availableStock})`
                                        : 'Increase quantity (+1)'
                                    }
                                  >
                                    <Plus className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                                {itemErr ? (
                                  <span className="mt-1 text-[10px] font-semibold text-red-600 text-center leading-tight">
                                    {itemErr}
                                  </span>
                                ) : maxReached ? (
                                  <span className="mt-0.5 text-[10px] font-medium text-amber-700">
                                    Max: {it.availableStock}
                                  </span>
                                ) : null}
                              </div>
                            );
                          })()}
                        </td>
                        <td className="px-2 py-2.5 text-right">
                          <div className="font-semibold text-emerald-700">
                            {formatINR(it.purchasePrice ?? 0)}
                          </div>
                          {(it.purchasePrice ?? 0) > 0 && (
                            <button
                              type="button"
                              onClick={() => applyQuickRate(it.key, it.purchasePrice!)}
                              className="mt-1 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 hover:bg-emerald-100"
                              title="Use SD Purchase Cost as Sale Rate"
                            >
                              Use SD
                            </button>
                          )}
                        </td>
                        <td className="px-2 py-2 space-y-1">
                          <input
                            type="text"
                            inputMode="decimal"
                            required
                            value={rateVal}
                            onChange={(e) => handleRateInput(it.key, e.target.value)}
                            onBlur={() => handleRateBlur(it.key)}
                            className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs font-semibold"
                          />
                          {(it.mrpPrice ?? 0) > 0 && (
                            <button
                              type="button"
                              onClick={() => applyQuickRate(it.key, it.mrpPrice!)}
                              className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-200"
                              title={`Use MRP ₹${it.mrpPrice}`}
                            >
                              MRP ₹{it.mrpPrice}
                            </button>
                          )}
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="text"
                            inputMode="decimal"
                            value={discVal}
                            onChange={(e) => handleDiscInput(it.key, e.target.value)}
                            onBlur={() => handleDiscBlur(it.key)}
                            className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <select
                            value={it.gstRate}
                            onChange={(e) =>
                              updateItem(it.key, { gstRate: Number(e.target.value) })
                            }
                            className="w-full rounded border border-slate-300 bg-white px-1.5 py-1.5 text-xs"
                          >
                            {gstRates.map((r) => (
                              <option key={r} value={r}>
                                {r}%
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-2 py-2.5 text-right">
                          <div className="font-semibold text-slate-900">
                            {formatINR(calc?.total || 0)}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            GST: {formatINR(calc?.taxAmount || 0)}
                          </div>
                        </td>
                        <td className="px-2 py-2">
                          <button
                            type="button"
                            onClick={() => handleRemoveItem(it.key)}
                            className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                            title="Remove from cart"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {/* Bottom Summary & Notes */}
      <div className="grid gap-6 lg:grid-cols-12">
        <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 shadow-xs lg:col-span-7 space-y-3">
          <label className="block text-xs font-semibold uppercase text-slate-600">
            Invoice Remarks / Surgical Case Notes (Optional)
          </label>
          <textarea
            rows={3}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Patient/OT reference, courier tracking, or billing remarks..."
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          <label className="inline-flex items-start gap-2 text-xs text-slate-600 cursor-pointer">
            <input
              type="checkbox"
              checked={allowNegativeStockOverride}
              onChange={(e) => setAllowNegativeStockOverride(e.target.checked)}
              className="mt-0.5 rounded border-slate-300"
            />
            <span>
              Authorize negative stock override if billing emergency consignment items before
              purchase entry
            </span>
          </label>
          <p className="text-[11px] text-slate-500">
            <CheckCircle2 className="mr-1 inline h-3.5 w-3.5 text-emerald-600" />
            Finalized invoices are created with payment status <strong>UNPAID</strong> — record
            received payments separately in the Payments module.
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 shadow-xs lg:col-span-5 space-y-2.5 text-sm">
          {estimatedPurchaseCost > 0 && (
            <div className="flex justify-between rounded-lg bg-emerald-50/70 px-2.5 py-1.5 text-xs text-emerald-800">
              <span className="font-medium">Purchase Cost (SD — Internal Reference)</span>
              <span className="font-bold">{formatINR(estimatedPurchaseCost)}</span>
            </div>
          )}
          <div className="flex justify-between text-slate-600">
            <span>Sale Subtotal</span>
            <span>{formatINR(summary.subtotal)}</span>
          </div>
          {summary.totalDiscount > 0 && (
            <div className="flex justify-between text-emerald-700">
              <span>Discount</span>
              <span>- {formatINR(summary.totalDiscount)}</span>
            </div>
          )}
          <div className="flex justify-between font-medium text-slate-800 border-t border-slate-100 pt-2">
            <span>Taxable Amount</span>
            <span>{formatINR(summary.taxableAmount)}</span>
          </div>
          {isIntraState ? (
            <>
              <div className="flex justify-between text-slate-600">
                <span>CGST</span>
                <span>{formatINR(summary.cgst)}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>SGST</span>
                <span>{formatINR(summary.sgst)}</span>
              </div>
            </>
          ) : (
            <div className="flex justify-between text-slate-600">
              <span>IGST</span>
              <span>{formatINR(summary.igst)}</span>
            </div>
          )}
          <div className="flex justify-between text-xs text-slate-500">
            <span>Round Off</span>
            <span>
              {summary.roundOff >= 0 ? `+${summary.roundOff.toFixed(2)}` : summary.roundOff.toFixed(2)}
            </span>
          </div>
          <div className="flex justify-between border-t-2 border-navy-900 pt-3 text-lg font-bold text-navy-900">
            <span>Grand Total</span>
            <span>{formatINR(summary.grandTotal)}</span>
          </div>
        </div>
      </div>
    </form>
  );
}
