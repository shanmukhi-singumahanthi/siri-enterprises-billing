import { useEffect, useState, type ChangeEvent, type FormEvent, type KeyboardEvent } from 'react';
import {
  Plus,
  Search,
  ShoppingCart,
  Trash2,
  X,
  Upload,
  FileText,
  Ban,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Pencil,
  Download,
  Eye,
} from 'lucide-react';
import { apiRequest } from '@/lib/api';
import { downloadUrl, formatDateIN, formatINR } from '@/lib/format';
import {
  ProductSuggestionList,
  type ProductSuggestionItem,
} from '@/components/ProductSuggestionList';

interface PurchaseRow {
  id: string;
  purchaseInvoiceNumber: string;
  supplierId: string;
  supplierName: string;
  purchaseDate: string;
  status: string;
  paymentStatus: string;
  taxableAmount: string;
  totalTax: string;
  grandTotal: string;
  paidAmount: string;
  invoicePdfName: string | null;
  hasPdf: boolean;
}

interface SupplierOption {
  id: string;
  name: string;
}

interface PurchaseLineDraft {
  key: string;
  productId: string;
  productQuery: string;
  partNumber: string;
  productName: string;
  material: string;
  batchNumber: string;
  expiryDate: string;
  quantity: number;
  purchasePrice: number;
  sellingPrice: number;
  gstRate: number;
}

interface PurchaseDetailItem {
  id: string;
  productName: string;
  partNumber: string;
  batchNumber: string;
  expiryDate: string | null;
  quantity: number;
  purchasePrice: string;
  gstRate: string;
  taxableAmount: string;
  taxAmount: string;
  totalAmount: string;
}

function emptyLine(): PurchaseLineDraft {
  return {
    key: crypto.randomUUID(),
    productId: '',
    productQuery: '',
    partNumber: '',
    productName: '',
    material: '',
    batchNumber: '',
    expiryDate: '',
    quantity: 1,
    purchasePrice: 0,
    sellingPrice: 0,
    gstRate: 5,
  };
}

export function PurchasesPage() {
  const [purchases, setPurchases] = useState<PurchaseRow[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierOption[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  // Create modal
  const [modalOpen, setModalOpen] = useState(false);
  const [supplierId, setSupplierId] = useState('');
  const [purchaseInvoiceNumber, setPurchaseInvoiceNumber] = useState('');
  const [purchaseDate, setPurchaseDate] = useState(new Date().toISOString().slice(0, 10));
  const [paymentStatus, setPaymentStatus] = useState<'UNPAID' | 'PARTIALLY_PAID' | 'PAID'>(
    'UNPAID'
  );
  const [paidAmount, setPaidAmount] = useState('0');
  const [notes, setNotes] = useState('');
  const [invoicePdfUrl, setInvoicePdfUrl] = useState<string | null>(null);
  const [invoicePdfName, setInvoicePdfName] = useState<string | null>(null);
  const [items, setItems] = useState<PurchaseLineDraft[]>([emptyLine()]);
  const [saving, setSaving] = useState(false);

  // Live product code/name autocomplete across all 9,950+ products in Purchase rows
  const [activeSuggest, setActiveSuggest] = useState<{ key: string; query: string } | null>(null);
  const [lineSuggestions, setLineSuggestions] = useState<ProductSuggestionItem[]>([]);
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);
  const [suggestionIdx, setSuggestionIdx] = useState(0);

  // View purchase line items modal
  const [viewingPurchase, setViewingPurchase] = useState<{
    purchase: PurchaseRow;
    items: PurchaseDetailItem[];
  } | null>(null);
  const [loadingView, setLoadingView] = useState(false);

  // Edit purchase metadata modal
  const [editingPurchase, setEditingPurchase] = useState<PurchaseRow | null>(null);
  const [editForm, setEditForm] = useState({
    purchaseInvoiceNumber: '',
    purchaseDate: '',
    paymentStatus: 'UNPAID' as 'UNPAID' | 'PARTIALLY_PAID' | 'PAID',
    paidAmount: '0',
    notes: '',
  });
  const [savingEdit, setSavingEdit] = useState(false);

  async function fetchPurchases() {
    setLoading(true);
    try {
      const qs = search.trim() ? `?search=${encodeURIComponent(search.trim())}` : '';
      const res = await apiRequest<{ purchases: PurchaseRow[] }>(`/api/purchases${qs}`);
      setPurchases(res.purchases);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to load purchases.',
      });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const t = setTimeout(() => void fetchPurchases(), 250);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    const trimmed = activeSuggest?.query.trim() || '';
    if (!activeSuggest || trimmed.length < 2) {
      setLineSuggestions([]);
      setLoadingSuggestions(false);
      return;
    }
    let cancelled = false;
    const t = setTimeout(async () => {
      setLoadingSuggestions(true);
      try {
        const looksLikeCode = /^(?:T\d{1,5}|\d{2,4})[A-Za-z]?(?:\.\d*[A-Za-z0-9-]*)?$/i.test(trimmed);
        const params = new URLSearchParams({
          search: trimmed,
          compact: 'true',
          limit: '10',
          sortBy: looksLikeCode ? 'partNumber' : 'name',
          sortDir: 'asc',
        });
        const res = await apiRequest<{ products: ProductSuggestionItem[] }>(
          `/api/products?${params.toString()}`
        );
        if (!cancelled) {
          setLineSuggestions(res.products);
          setSuggestionIdx(0);
        }
      } catch {
        if (!cancelled) setLineSuggestions([]);
      } finally {
        if (!cancelled) setLoadingSuggestions(false);
      }
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [activeSuggest]);

  async function openNewPurchase() {
    setFeedback(null);
    setModalOpen(true);
    try {
      const supRes = await apiRequest<{ suppliers: SupplierOption[] }>('/api/suppliers');
      setSuppliers(supRes.suppliers);
    } catch {
      // handled on save
    }
  }

  function applySuggestionToPurchaseLine(key: string, prod: ProductSuggestionItem) {
    updateLine(key, {
      productId: prod.id,
      productQuery: `${prod.partNumber} — ${prod.name}`,
      partNumber: prod.partNumber,
      productName: prod.name,
      material: prod.material || (/^T\d/i.test(prod.partNumber) ? 'Titanium' : 'SS 316L'),
      purchasePrice: Number(prod.purchasePrice || 0),
      sellingPrice: Number(prod.sellingPrice || 0),
      gstRate: Number(prod.gstRate || 5),
    });
    setActiveSuggest(null);
    setLineSuggestions([]);
  }

  function handleLineKeyDown(key: string, e: KeyboardEvent<HTMLInputElement>) {
    if (!activeSuggest || activeSuggest.key !== key || lineSuggestions.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSuggestionIdx((prev) => (prev + 1) % lineSuggestions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSuggestionIdx((prev) => (prev - 1 + lineSuggestions.length) % lineSuggestions.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const chosen = lineSuggestions[suggestionIdx];
      if (chosen) applySuggestionToPurchaseLine(key, chosen);
    } else if (e.key === 'Escape') {
      setActiveSuggest(null);
    }
  }

  async function openViewPurchase(p: PurchaseRow) {
    setLoadingView(true);
    try {
      const res = await apiRequest<{ purchase: PurchaseRow; items: PurchaseDetailItem[] }>(
        `/api/purchases/${p.id}`
      );
      setViewingPurchase({ purchase: { ...p, ...res.purchase }, items: res.items });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to load purchase items.',
      });
    } finally {
      setLoadingView(false);
    }
  }

  function handlePdfUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 3_500_000) {
      setFeedback({ type: 'error', text: 'Purchase invoice PDF must be under 3.5 MB.' });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setInvoicePdfUrl(String(reader.result));
      setInvoicePdfName(file.name);
    };
    reader.readAsDataURL(file);
  }

  function updateLine(key: string, patch: Partial<PurchaseLineDraft>) {
    setItems((prev) => prev.map((it) => (it.key === key ? { ...it, ...patch } : it)));
  }

  const grandTotalPreview = items.reduce((sum, it) => {
    const taxable = (Number(it.quantity) || 0) * (Number(it.purchasePrice) || 0);
    return sum + taxable + (taxable * (Number(it.gstRate) || 0)) / 100;
  }, 0);

  async function handleSavePurchase(e: FormEvent) {
    e.preventDefault();
    const missingProd = items.findIndex((it) => !it.productId);
    if (missingProd >= 0) {
      setFeedback({
        type: 'error',
        text: `Row #${missingProd + 1}: Select a product from the live suggestion dropdown before saving.`,
      });
      return;
    }
    setSaving(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{ message: string }>('/api/purchases', {
        method: 'POST',
        body: JSON.stringify({
          supplierId,
          purchaseInvoiceNumber,
          purchaseDate,
          paymentStatus,
          paidAmount: Number(paidAmount || 0),
          invoicePdfUrl,
          invoicePdfName,
          notes: notes || null,
          items: items.map((it) => ({
            productId: it.productId,
            batchNumber: it.batchNumber,
            expiryDate: it.expiryDate || null,
            quantity: Number(it.quantity),
            purchasePrice: Number(it.purchasePrice),
            sellingPrice: Number(it.sellingPrice) > 0 ? Number(it.sellingPrice) : undefined,
            gstRate: Number(it.gstRate),
          })),
        }),
      });
      setFeedback({ type: 'success', text: res.message });
      setModalOpen(false);
      setPurchaseInvoiceNumber('');
      setInvoicePdfUrl(null);
      setInvoicePdfName(null);
      setNotes('');
      setItems([emptyLine()]);
      await fetchPurchases();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to save purchase entry.',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleMarkPaid(p: PurchaseRow) {
    try {
      await apiRequest(`/api/purchases/${p.id}/payment-status`, {
        method: 'PATCH',
        body: JSON.stringify({ paymentStatus: 'PAID', paidAmount: Number(p.grandTotal) }),
      });
      await fetchPurchases();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to update payment status.',
      });
    }
  }

  async function handleCancelPurchase(p: PurchaseRow) {
    if (!confirm(`Cancel Purchase #${p.purchaseInvoiceNumber} and reverse added stock?`)) return;
    try {
      const res = await apiRequest<{ message: string }>(`/api/purchases/${p.id}/cancel`, {
        method: 'POST',
      });
      setFeedback({ type: 'success', text: res.message });
      await fetchPurchases();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to cancel purchase.',
      });
    }
  }

  async function openEditPurchase(p: PurchaseRow) {
    setEditingPurchase(p);
    setEditForm({
      purchaseInvoiceNumber: p.purchaseInvoiceNumber,
      purchaseDate: p.purchaseDate.slice(0, 10),
      paymentStatus: (p.paymentStatus as 'UNPAID' | 'PARTIALLY_PAID' | 'PAID') || 'UNPAID',
      paidAmount: String(p.paidAmount || '0'),
      notes: '',
    });
    try {
      const detail = await apiRequest<{ purchase: { notes?: string | null } }>(`/api/purchases/${p.id}`);
      setEditForm((prev) => ({ ...prev, notes: detail.purchase.notes || '' }));
    } catch {
      // ignore
    }
  }

  async function handleSaveEditPurchase(e: FormEvent) {
    e.preventDefault();
    if (!editingPurchase) return;
    setSavingEdit(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{ message: string }>(`/api/purchases/${editingPurchase.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          purchaseInvoiceNumber: editForm.purchaseInvoiceNumber,
          purchaseDate: editForm.purchaseDate,
          paymentStatus: editForm.paymentStatus,
          paidAmount: Number(editForm.paidAmount) || 0,
          notes: editForm.notes,
        }),
      });
      setEditingPurchase(null);
      setFeedback({ type: 'success', text: res.message });
      await fetchPurchases();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to update purchase entry.',
      });
    } finally {
      setSavingEdit(false);
    }
  }

  async function viewPurchasePdf(id: string) {
    try {
      const res = await apiRequest<{
        purchase: { invoicePdfUrl: string | null; invoicePdfName: string | null };
      }>(`/api/purchases/${id}`);
      if (res.purchase.invoicePdfUrl) {
        const win = window.open();
        if (win) {
          win.document.write(
            `<iframe src="${res.purchase.invoicePdfUrl}" style="width:100%;height:100%;border:0;"></iframe>`
          );
        }
      }
    } catch {
      // ignore
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-navy-900">Purchases &amp; Stock Inward</h1>
          <p className="mt-1 text-sm text-slate-600">
            Record supplier purchase invoices, attach supplier PDFs, and automatically update
            batch-wise inventory stock.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => downloadUrl('/api/purchases/export', 'siri-purchases.csv')}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-4 w-4" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => void openNewPurchase()}
            className="inline-flex items-center gap-2 rounded-lg bg-navy-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-navy-800"
          >
            <Plus className="h-4 w-4" />
            New Purchase Entry
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`flex items-center gap-2 rounded-lg border p-3.5 text-sm ${
            feedback.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-700'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="border-b border-slate-200 p-4">
          <div className="relative max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search supplier name or purchase invoice number..."
              className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-sm"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-600">
              <tr>
                <th className="px-4 py-3">Purchase Bill No. / Date</th>
                <th className="px-4 py-3">Supplier</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Payment</th>
                <th className="px-4 py-3 text-right">Total Value</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center">
                    <Loader2 className="mx-auto h-5 w-5 animate-spin text-navy-900" />
                  </td>
                </tr>
              ) : purchases.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-12 text-center">
                    <ShoppingCart className="mx-auto h-8 w-8 text-slate-300" />
                    <p className="mt-2 text-sm font-medium text-slate-600">
                      No purchase entries yet
                    </p>
                  </td>
                </tr>
              ) : (
                purchases.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <div className="font-mono font-semibold text-navy-900">
                        {p.purchaseInvoiceNumber}
                      </div>
                      <div className="text-xs text-slate-500">{formatDateIN(p.purchaseDate)}</div>
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-800">{p.supplierName}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          p.status === 'CONFIRMED'
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-red-50 text-red-700 line-through'
                        }`}
                      >
                        {p.status}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                        {p.paymentStatus.replace('_', ' ')}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right font-semibold text-slate-900">
                      {formatINR(p.grandTotal)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={loadingView}
                          onClick={() => void openViewPurchase(p)}
                          className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-navy-900"
                          title="View purchased product rows"
                        >
                          <Eye className="h-4 w-4" />
                        </button>
                        {p.hasPdf && (
                          <button
                            type="button"
                            onClick={() => void viewPurchasePdf(p.id)}
                            className="rounded-lg p-1.5 text-navy-700 hover:bg-navy-50"
                            title="View attached supplier PDF"
                          >
                            <FileText className="h-4 w-4" />
                          </button>
                        )}
                        {p.status === 'CONFIRMED' && p.paymentStatus !== 'PAID' && (
                          <button
                            type="button"
                            onClick={() => void handleMarkPaid(p)}
                            className="rounded-md border border-emerald-300 bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
                          >
                            Mark Paid
                          </button>
                        )}
                        {p.status === 'CONFIRMED' && (
                          <button
                            type="button"
                            onClick={() => void openEditPurchase(p)}
                            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-navy-900"
                            title="Edit purchase details"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                        )}
                        {p.status === 'CONFIRMED' && (
                          <button
                            type="button"
                            onClick={() => void handleCancelPurchase(p)}
                            className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                            title="Cancel purchase & reverse stock"
                          >
                            <Ban className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* New Purchase Entry Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="max-h-[92vh] w-full max-w-6xl overflow-y-auto rounded-xl bg-white shadow-xl">
            <div className="sticky top-0 flex items-center justify-between border-b border-slate-200 bg-white px-6 py-4">
              <h2 className="text-lg font-bold text-navy-900">New Purchase Entry (Stock Inward)</h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSavePurchase} className="p-6 space-y-5">
              <div className="grid gap-4 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Supplier *
                  </label>
                  <select
                    required
                    value={supplierId}
                    onChange={(e) => setSupplierId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="">Select supplier...</option>
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Purchase Invoice No. *
                  </label>
                  <input
                    required
                    value={purchaseInvoiceNumber}
                    onChange={(e) => setPurchaseInvoiceNumber(e.target.value)}
                    placeholder="Supplier bill number"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Purchase Date *
                  </label>
                  <input
                    type="date"
                    required
                    value={purchaseDate}
                    onChange={(e) => setPurchaseDate(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Payment Status
                  </label>
                  <select
                    value={paymentStatus}
                    onChange={(e) =>
                      setPaymentStatus(e.target.value as 'UNPAID' | 'PARTIALLY_PAID' | 'PAID')
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="UNPAID">Unpaid</option>
                    <option value="PARTIALLY_PAID">Partially Paid</option>
                    <option value="PAID">Paid</option>
                  </select>
                </div>
                {paymentStatus === 'PARTIALLY_PAID' && (
                  <div>
                    <label className="block text-xs font-semibold uppercase text-slate-600">
                      Amount Paid (₹)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      value={paidAmount}
                      onChange={(e) => setPaidAmount(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                )}
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Attach Purchase Invoice PDF
                  </label>
                  <label className="mt-1 flex cursor-pointer items-center gap-2 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100">
                    <Upload className="h-3.5 w-3.5" />
                    <span className="truncate">{invoicePdfName || 'Choose PDF file...'}</span>
                    <input
                      type="file"
                      accept="application/pdf,.pdf"
                      className="hidden"
                      onChange={handlePdfUpload}
                    />
                  </label>
                </div>
              </div>

              {/* Purchase Items with Live Code Autocomplete & Both Purchase (SD) + Sale (MRP) Rates */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold uppercase text-navy-900">
                      Purchased Products (Type SS 316L / Titanium Code or Name)
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Searches all 9,950+ products. Auto-fills SD Purchase Cost &amp; Sale (MRP) — both editable.
                    </p>
                  </div>
                </div>
                <div className={activeSuggest ? 'overflow-visible pb-60' : 'overflow-x-auto'}>
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 uppercase text-slate-600">
                      <tr>
                        <th className="px-2 py-2 min-w-[260px]">Code / Product *</th>
                        <th className="px-2 py-2 w-28">Batch No. *</th>
                        <th className="px-2 py-2 w-32">Expiry (Opt)</th>
                        <th className="px-2 py-2 w-18">Qty</th>
                        <th className="px-2 py-2 w-24">Purchase (₹)</th>
                        <th className="px-2 py-2 w-24">Sale / MRP (₹)</th>
                        <th className="px-2 py-2 w-16">GST %</th>
                        <th className="px-2 py-2 text-right w-24">Line Total</th>
                        <th className="px-2 py-2 w-8"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {items.map((it) => {
                        const isTi = Boolean(
                          it.material?.toLowerCase().includes('titan') ||
                            /^T\d/i.test(it.partNumber || '')
                        );
                        const lineTaxable = (Number(it.quantity) || 0) * (Number(it.purchasePrice) || 0);
                        const lineTotal = lineTaxable + (lineTaxable * (Number(it.gstRate) || 0)) / 100;
                        return (
                          <tr
                            key={it.key}
                            className={`align-top ${
                              it.productId
                                ? isTi
                                  ? 'border-l-4 border-l-purple-600'
                                  : 'border-l-4 border-l-sky-600'
                                : ''
                            }`}
                          >
                            <td className="px-2 py-2">
                              <div className="relative">
                                <input
                                  required
                                  value={it.productQuery}
                                  onFocus={() =>
                                    setActiveSuggest({ key: it.key, query: it.productQuery })
                                  }
                                  onBlur={() =>
                                    window.setTimeout(
                                      () =>
                                        setActiveSuggest((curr) =>
                                          curr?.key === it.key ? null : curr
                                        ),
                                      150
                                    )
                                  }
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    updateLine(it.key, {
                                      productQuery: val,
                                      productId: '',
                                      partNumber: '',
                                      productName: '',
                                      material: '',
                                    });
                                    setActiveSuggest({ key: it.key, query: val });
                                  }}
                                  onKeyDown={(e) => handleLineKeyDown(it.key, e)}
                                  placeholder="Type code (251, T251, 075) or name..."
                                  className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                                />
                                {activeSuggest?.key === it.key &&
                                  activeSuggest.query.trim().length >= 2 && (
                                    <ProductSuggestionList
                                      suggestions={lineSuggestions}
                                      loading={loadingSuggestions}
                                      query={activeSuggest.query}
                                      activeIndex={suggestionIdx}
                                      mode="select"
                                      compact
                                      onHighlight={setSuggestionIdx}
                                      onSelect={(p) => applySuggestionToPurchaseLine(it.key, p)}
                                    />
                                  )}
                              </div>
                              {it.productId && (
                                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
                                  <span
                                    className={`rounded px-1.5 py-0.5 font-bold uppercase ${
                                      isTi
                                        ? 'bg-purple-100 text-purple-800'
                                        : 'bg-sky-100 text-sky-800'
                                    }`}
                                  >
                                    {isTi ? 'Titanium' : 'SS 316L'}
                                  </span>
                                  <span className="font-mono font-bold text-slate-800">
                                    {it.partNumber}
                                  </span>
                                </div>
                              )}
                            </td>
                            <td className="px-2 py-2">
                              <input
                                required
                                value={it.batchNumber}
                                onChange={(e) => updateLine(it.key, { batchNumber: e.target.value })}
                                placeholder="BATCH-01"
                                className="w-full rounded border border-slate-300 px-2 py-1.5 font-mono text-xs"
                              />
                            </td>
                            <td className="px-2 py-2">
                              <input
                                type="date"
                                value={it.expiryDate}
                                onChange={(e) => updateLine(it.key, { expiryDate: e.target.value })}
                                className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs"
                              />
                            </td>
                            <td className="px-2 py-2">
                              <input
                                type="number"
                                min={1}
                                required
                                value={it.quantity}
                                onChange={(e) =>
                                  updateLine(it.key, { quantity: Number(e.target.value) })
                                }
                                className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs"
                              />
                            </td>
                            <td className="px-2 py-2">
                              <input
                                type="number"
                                step="0.01"
                                min={0}
                                required
                                value={it.purchasePrice}
                                onChange={(e) =>
                                  updateLine(it.key, { purchasePrice: Number(e.target.value) })
                                }
                                className="w-full rounded border border-emerald-300 bg-emerald-50/30 px-2 py-1.5 text-xs font-semibold text-emerald-900"
                              />
                            </td>
                            <td className="px-2 py-2">
                              <input
                                type="number"
                                step="0.01"
                                min={0}
                                value={it.sellingPrice}
                                onChange={(e) =>
                                  updateLine(it.key, { sellingPrice: Number(e.target.value) })
                                }
                                placeholder="MRP"
                                className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs font-semibold text-navy-900"
                              />
                            </td>
                            <td className="px-2 py-2">
                              <input
                                type="number"
                                step="0.5"
                                min={0}
                                max={28}
                                required
                                value={it.gstRate}
                                onChange={(e) =>
                                  updateLine(it.key, { gstRate: Number(e.target.value) })
                                }
                                className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs"
                              />
                            </td>
                            <td className="px-2 py-2.5 text-right font-semibold text-slate-900">
                              {formatINR(lineTotal)}
                            </td>
                            <td className="px-2 py-2">
                              <button
                                type="button"
                                onClick={() =>
                                  setItems((prev) =>
                                    prev.length <= 1
                                      ? [emptyLine()]
                                      : prev.filter((x) => x.key !== it.key)
                                  )
                                }
                                className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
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
                  onClick={() => setItems((prev) => [...prev, emptyLine()])}
                  className="inline-flex items-center gap-1 rounded-lg border border-dashed border-slate-300 px-3 py-1.5 text-xs font-semibold text-navy-900 hover:bg-slate-50"
                >
                  <Plus className="h-3.5 w-3.5" /> Add Product Row
                </button>
              </div>

              <div className="flex items-center justify-between border-t border-slate-200 pt-4">
                <div className="text-sm font-bold text-navy-900">
                  Estimated Purchase Total: {formatINR(Math.round(grandTotalPreview))}
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex items-center gap-2 rounded-lg bg-navy-900 px-5 py-2 text-sm font-semibold text-white hover:bg-navy-800 disabled:opacity-60"
                  >
                    {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                    Confirm Purchase &amp; Add Stock
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* View Purchase Items Modal */}
      {viewingPurchase && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-xl bg-white shadow-xl">
            <div className="sticky top-0 flex items-center justify-between border-b border-slate-200 bg-white px-5 py-4">
              <div>
                <h2 className="text-base font-bold text-navy-900">
                  Purchase Bill #{viewingPurchase.purchase.purchaseInvoiceNumber}
                </h2>
                <p className="text-xs text-slate-500">
                  {viewingPurchase.purchase.supplierName} •{' '}
                  {formatDateIN(viewingPurchase.purchase.purchaseDate)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setViewingPurchase(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 uppercase text-slate-600">
                    <tr>
                      <th className="px-3 py-2">Code No.</th>
                      <th className="px-3 py-2">Product</th>
                      <th className="px-3 py-2">Batch</th>
                      <th className="px-3 py-2 text-right">Qty</th>
                      <th className="px-3 py-2 text-right">Purchase Rate</th>
                      <th className="px-3 py-2 text-right">GST</th>
                      <th className="px-3 py-2 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {viewingPurchase.items.map((row) => (
                      <tr key={row.id}>
                        <td className="px-3 py-2 font-mono font-semibold text-slate-800">
                          {row.partNumber}
                        </td>
                        <td className="px-3 py-2 font-medium text-navy-900">{row.productName}</td>
                        <td className="px-3 py-2 font-mono text-slate-600">
                          {row.batchNumber}
                          {row.expiryDate ? ` (Exp ${formatDateIN(row.expiryDate)})` : ''}
                        </td>
                        <td className="px-3 py-2 text-right font-semibold">{row.quantity}</td>
                        <td className="px-3 py-2 text-right">{formatINR(row.purchasePrice)}</td>
                        <td className="px-3 py-2 text-right">
                          {Number(row.gstRate)}% ({formatINR(row.taxAmount)})
                        </td>
                        <td className="px-3 py-2 text-right font-bold text-navy-900">
                          {formatINR(row.totalAmount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex items-center justify-between border-t border-slate-200 pt-3 text-sm">
                <span className="text-slate-600">
                  Taxable: {formatINR(viewingPurchase.purchase.taxableAmount)} + Tax:{' '}
                  {formatINR(viewingPurchase.purchase.totalTax)}
                </span>
                <span className="font-bold text-navy-900">
                  Grand Total: {formatINR(viewingPurchase.purchase.grandTotal)}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Edit Purchase Modal */}
      {editingPurchase && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-lg rounded-xl bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <h2 className="text-base font-bold text-navy-900">Edit Purchase Entry</h2>
              <button
                type="button"
                onClick={() => setEditingPurchase(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleSaveEditPurchase} className="space-y-4 p-5">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-600">
                    Purchase Bill No.
                  </label>
                  <input
                    required
                    value={editForm.purchaseInvoiceNumber}
                    onChange={(e) =>
                      setEditForm({ ...editForm, purchaseInvoiceNumber: e.target.value })
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600">
                    Purchase Date
                  </label>
                  <input
                    type="date"
                    required
                    value={editForm.purchaseDate}
                    onChange={(e) => setEditForm({ ...editForm, purchaseDate: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600">
                    Payment Status
                  </label>
                  <select
                    value={editForm.paymentStatus}
                    onChange={(e) =>
                      setEditForm({
                        ...editForm,
                        paymentStatus: e.target.value as 'UNPAID' | 'PARTIALLY_PAID' | 'PAID',
                      })
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                  >
                    <option value="UNPAID">Unpaid</option>
                    <option value="PARTIALLY_PAID">Partially Paid</option>
                    <option value="PAID">Paid</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600">
                    Paid Amount (₹)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={editForm.paidAmount}
                    onChange={(e) => setEditForm({ ...editForm, paidAmount: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600">Notes</label>
                <textarea
                  rows={2}
                  value={editForm.notes}
                  onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
                <button
                  type="button"
                  onClick={() => setEditingPurchase(null)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-navy-900 px-4 py-2 text-xs font-semibold text-white hover:bg-navy-800 disabled:opacity-50"
                >
                  {savingEdit && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
