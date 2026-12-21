import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Plus,
  Trash2,
  Search,
  Save,
  CheckCircle2,
  AlertCircle,
  Loader2,
  FileCheck2,
  ArrowLeft,
} from 'lucide-react';
import { api, apiRequest } from '@/lib/api';
import { formatINR } from '@/lib/format';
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

interface ProductBatchOption {
  id: string;
  batchNumber: string;
  currentQuantity: number;
  sellingPrice: string;
  expiryDate: string | null;
}

interface ProductOption {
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
  batches: ProductBatchOption[];
}

interface BillItemDraft {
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
  batches: ProductBatchOption[];
}

function emptyItem(): BillItemDraft {
  return {
    key: crypto.randomUUID(),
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

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function NewBillPage() {
  const navigate = useNavigate();
  const { id: editId } = useParams();

  const today = new Date().toISOString().slice(0, 10);

  const [companyStateCode, setCompanyStateCode] = useState('37');
  const [gstRates, setGstRates] = useState<number[]>([0, 5, 12, 18, 28]);
  const [units, setUnits] = useState<string[]>(['Nos', 'Pcs', 'Set', 'Box', 'Pair', 'Pack']);
  const [customers, setCustomers] = useState<CustomerOption[]>([]);

  // Product picker search
  const [productQuery, setProductQuery] = useState('');
  const [productResults, setProductResults] = useState<ProductOption[]>([]);
  const [searchingProducts, setSearchingProducts] = useState(false);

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

  const [items, setItems] = useState<BillItemDraft[]>([emptyItem()]);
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

  useEffect(() => {
    if (!productQuery.trim()) {
      setProductResults([]);
      return;
    }
    const t = setTimeout(async () => {
      setSearchingProducts(true);
      try {
        const res = await apiRequest<{ products: ProductOption[] }>(
          `/api/products?search=${encodeURIComponent(productQuery.trim())}&limit=15&compact=true`
        );
        setProductResults(res.products);
      } catch {
        setProductResults([]);
      } finally {
        setSearchingProducts(false);
      }
    }, 220);
    return () => clearTimeout(t);
  }, [productQuery]);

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

  function addProductFromSearch(p: ProductOption) {
    const firstActiveBatch = p.batches.find((b) => b.currentQuantity > 0) || p.batches[0] || null;
    const newItem: BillItemDraft = {
      key: crypto.randomUUID(),
      productId: p.id,
      batchId: firstActiveBatch?.id || null,
      productName: p.material ? `${p.name} (${p.material})` : p.name,
      description: p.productSize || '',
      hsnSacCode: p.hsnSacCode,
      partNumber: p.partNumber,
      productSize: p.productSize || '',
      batchNumber: firstActiveBatch?.batchNumber || '',
      unit: p.unit,
      quantity: 1,
      rate: Number(firstActiveBatch?.sellingPrice || p.sellingPrice || 0),
      discountPercent: 0,
      gstRate: Number(p.gstRate || 5),
      availableStock: p.currentStock,
      batches: p.batches,
    };

    setItems((prev) => {
      if (prev.length === 1 && !prev[0].productName.trim() && prev[0].rate === 0) {
        return [newItem];
      }
      return [...prev, newItem];
    });
    setProductQuery('');
    setProductResults([]);
  }

  function updateItem(key: string, patch: Partial<BillItemDraft>) {
    setItems((prev) => prev.map((it) => (it.key === key ? { ...it, ...patch } : it)));
  }

  function removeItem(key: string) {
    setItems((prev) => (prev.length <= 1 ? [emptyItem()] : prev.filter((it) => it.key !== key)));
  }

  const isIntraState =
    companyStateCode.trim().padStart(2, '0') === placeOfSupplyStateCode.trim().padStart(2, '0');

  const summary = useMemo(() => {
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
      const total = round2(taxable + lineCgst + lineSgst + lineIgst);

      subtotal = round2(subtotal + gross);
      totalDiscount = round2(totalDiscount + disc);
      taxableAmount = round2(taxableAmount + taxable);
      cgst = round2(cgst + lineCgst);
      sgst = round2(sgst + lineSgst);
      igst = round2(igst + lineIgst);

      return { gross, disc, taxable, total };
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
  }, [items, isIntraState]);

  async function submitInvoice(targetStatus: 'DRAFT' | 'FINALIZED', e?: FormEvent) {
    if (e) e.preventDefault();
    setError(null);

    const validItems = items.filter((it) => it.productName.trim().length > 0);
    if (validItems.length === 0) {
      setError('Add at least one ortho product line before saving.');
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
    <form onSubmit={(e) => void submitInvoice('FINALIZED', e)} className="mx-auto max-w-7xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          {editId && (
            <button
              type="button"
              onClick={() => navigate('/invoices')}
              className="rounded-lg border border-slate-200 bg-white p-2 text-slate-600 hover:bg-slate-50"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
          )}
          <div>
            <h1 className="text-2xl font-bold text-navy-900">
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

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={submitting !== null}
            onClick={() => void submitInvoice('DRAFT')}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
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
            className="inline-flex items-center gap-2 rounded-lg bg-navy-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-navy-800 disabled:opacity-60"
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

      {error && (
        <div className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 p-3.5 text-sm text-red-700">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Top Grid: Customer + Invoice Metadata */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Buyer / Hospital Details */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-7 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold uppercase tracking-wide text-navy-900">
              Buyer / Hospital Details
            </h2>
            <select
              value={customerId}
              onChange={(e) => handleSelectCustomer(e.target.value)}
              className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800"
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
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-5 space-y-3">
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

      {/* Product Search & Line Items Table */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-bold uppercase tracking-wide text-navy-900">
            Goods &amp; Ortho Implants
          </h2>
          <div className="relative w-full max-w-lg">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              value={productQuery}
              onChange={(e) => setProductQuery(e.target.value)}
              placeholder="Quick add: type product name, part no. (e.g. 251.80 / T146.20), or batch..."
              className="w-full rounded-lg border border-navy-200 bg-navy-50/40 py-2 pl-9 pr-3 text-sm outline-none focus:border-navy-700 focus:bg-white"
            />
            {(productResults.length > 0 || searchingProducts) && (
              <div className="absolute left-0 right-0 top-full z-20 mt-1 max-h-64 overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-lg">
                {searchingProducts ? (
                  <div className="p-3 text-xs text-slate-500">Searching catalogue...</div>
                ) : (
                  productResults.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => addProductFromSearch(p)}
                      className="flex w-full items-center justify-between gap-3 border-b border-slate-100 px-3.5 py-2.5 text-left text-xs hover:bg-navy-50"
                    >
                      <div>
                        <div className="font-semibold text-navy-900">
                          {p.name}{' '}
                          {p.material && (
                            <span className="ml-1 rounded bg-slate-100 px-1.5 py-0.5 text-[10px]">
                              {p.material}
                            </span>
                          )}
                        </div>
                        <div className="text-slate-500">
                          Part: <span className="font-mono">{p.partNumber}</span> &middot; HSN:{' '}
                          {p.hsnSacCode} &middot; GST: {Number(p.gstRate)}%
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="font-semibold text-slate-900">
                          {formatINR(p.sellingPrice)}
                        </div>
                        <div
                          className={`text-[11px] font-medium ${
                            p.currentStock <= 0 ? 'text-red-600' : 'text-emerald-700'
                          }`}
                        >
                          Stock: {p.currentStock} {p.unit}
                        </div>
                      </div>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 font-semibold uppercase text-slate-600">
              <tr>
                <th className="px-2 py-2.5 w-8">#</th>
                <th className="px-2 py-2.5 min-w-[230px]">Description of Goods</th>
                <th className="px-2 py-2.5 w-24">Part No.</th>
                <th className="px-2 py-2.5 w-28">Batch</th>
                <th className="px-2 py-2.5 w-24">HSN/SAC</th>
                <th className="px-2 py-2.5 w-16">Qty</th>
                <th className="px-2 py-2.5 w-24">Rate (₹)</th>
                <th className="px-2 py-2.5 w-20">Unit</th>
                <th className="px-2 py-2.5 w-16">Disc %</th>
                <th className="px-2 py-2.5 w-20">GST %</th>
                <th className="px-2 py-2.5 text-right w-24">Amount</th>
                <th className="px-2 py-2.5 w-8"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map((it, idx) => {
                const calc = summary.lineCalcs[idx];
                return (
                  <tr key={it.key} className="align-top">
                    <td className="px-2 py-2.5 font-medium text-slate-500">{idx + 1}</td>
                    <td className="px-2 py-2">
                      <input
                        required
                        value={it.productName}
                        onChange={(e) => updateItem(it.key, { productName: e.target.value })}
                        placeholder="Item name / size"
                        className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs"
                      />
                      {it.availableStock !== null && (
                        <span
                          className={`mt-0.5 block text-[10px] ${
                            it.availableStock < it.quantity ? 'text-red-600 font-semibold' : 'text-slate-400'
                          }`}
                        >
                          Available stock: {it.availableStock} {it.unit}
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-2">
                      <input
                        value={it.partNumber}
                        onChange={(e) => updateItem(it.key, { partNumber: e.target.value })}
                        className="w-full rounded border border-slate-300 px-2 py-1.5 font-mono text-xs"
                      />
                    </td>
                    <td className="px-2 py-2">
                      {it.batches.length > 0 ? (
                        <select
                          value={it.batchId || ''}
                          onChange={(e) => {
                            const b = it.batches.find((x) => x.id === e.target.value);
                            updateItem(it.key, {
                              batchId: b?.id || null,
                              batchNumber: b?.batchNumber || '',
                              ...(b && Number(b.sellingPrice) > 0
                                ? { rate: Number(b.sellingPrice) }
                                : {}),
                            });
                          }}
                          className="w-full rounded border border-slate-300 bg-white px-1.5 py-1.5 text-xs"
                        >
                          <option value="">No Batch</option>
                          {it.batches.map((b) => (
                            <option key={b.id} value={b.id}>
                              {b.batchNumber} ({b.currentQuantity})
                            </option>
                          ))}
                        </select>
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
                      <input
                        type="number"
                        min={1}
                        required
                        value={it.quantity}
                        onChange={(e) => updateItem(it.key, { quantity: Number(e.target.value) })}
                        className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs"
                      />
                    </td>
                    <td className="px-2 py-2">
                      <input
                        type="number"
                        step="0.01"
                        min={0}
                        required
                        value={it.rate}
                        onChange={(e) => updateItem(it.key, { rate: Number(e.target.value) })}
                        className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs"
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
                      <input
                        type="number"
                        step="0.5"
                        min={0}
                        max={100}
                        value={it.discountPercent}
                        onChange={(e) =>
                          updateItem(it.key, { discountPercent: Number(e.target.value) })
                        }
                        className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs"
                      />
                    </td>
                    <td className="px-2 py-2">
                      <select
                        value={it.gstRate}
                        onChange={(e) => updateItem(it.key, { gstRate: Number(e.target.value) })}
                        className="w-full rounded border border-slate-300 bg-white px-1.5 py-1.5 text-xs"
                      >
                        {gstRates.map((r) => (
                          <option key={r} value={r}>
                            {r}%
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-2 py-2.5 text-right font-semibold text-slate-900">
                      {formatINR(calc?.total || 0)}
                    </td>
                    <td className="px-2 py-2">
                      <button
                        type="button"
                        onClick={() => removeItem(it.key)}
                        className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                        title="Remove line"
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

        <button
          type="button"
          onClick={() => setItems((prev) => [...prev, emptyItem()])}
          className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-slate-300 px-3 py-1.5 text-xs font-semibold text-navy-900 hover:bg-slate-50"
        >
          <Plus className="h-3.5 w-3.5" />
          Add Blank Line Item
        </button>
      </div>

      {/* Bottom Summary & Notes */}
      <div className="grid gap-6 lg:grid-cols-12">
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-7 space-y-3">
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
          <label className="inline-flex items-center gap-2 text-xs text-slate-600">
            <input
              type="checkbox"
              checked={allowNegativeStockOverride}
              onChange={(e) => setAllowNegativeStockOverride(e.target.checked)}
            />
            Authorize negative stock override if billing emergency consignment items before purchase
            entry
          </label>
          <p className="text-[11px] text-slate-500">
            <CheckCircle2 className="mr-1 inline h-3.5 w-3.5 text-emerald-600" />
            Finalized invoices are created with payment status <strong>UNPAID</strong> — record
            received payments separately in the Payments module.
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-5 space-y-2.5 text-sm">
          <div className="flex justify-between text-slate-600">
            <span>Subtotal</span>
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
            <span>{summary.roundOff >= 0 ? `+${summary.roundOff.toFixed(2)}` : summary.roundOff.toFixed(2)}</span>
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
