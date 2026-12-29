import { useEffect, useState, type FormEvent } from 'react';
import {
  Boxes,
  AlertTriangle,
  History,
  SlidersHorizontal,
  Search,
  X,
  Loader2,
  CheckCircle2,
  AlertCircle,
  FileSpreadsheet,
} from 'lucide-react';
import { apiRequest } from '@/lib/api';
import { downloadExcelReport, formatDateIN, formatINR } from '@/lib/format';

interface InventoryOverview {
  metrics: {
    totalProducts: number;
    totalStockUnits: number;
    lowStockCount: number;
    outOfStockCount: number;
    purchaseValuation: string;
    sellingValuation: string;
  };
  lowStockProducts: Array<{
    id: string;
    name: string;
    partNumber: string;
    productSize: string | null;
    material: string | null;
    currentStock: number;
    minimumStockLevel: number;
    unit: string;
    categoryName: string | null;
  }>;
  outOfStockProducts: Array<{
    id: string;
    name: string;
    partNumber: string;
    productSize: string | null;
    material: string | null;
    currentStock: number;
    minimumStockLevel: number;
    unit: string;
    categoryName: string | null;
  }>;
}

interface BatchReportRow {
  id: string;
  productId: string;
  productName: string;
  partNumber: string;
  material: string | null;
  unit: string;
  batchNumber: string;
  supplierName: string | null;
  purchasePrice: string;
  sellingPrice: string;
  currentQuantity: number;
  expiryDate: string | null;
}

interface StockMovementRow {
  id: string;
  productName: string;
  partNumber: string;
  batchNumber: string | null;
  movementType: string;
  quantityChange: number;
  previousStock: number;
  newStock: number;
  reason: string;
  allowNegativeOverride: boolean;
  performedBy: string | null;
  createdAt: string;
}

interface ProductPickOption {
  id: string;
  name: string;
  partNumber: string;
  currentStock: number;
  batches: Array<{ id: string; batchNumber: string; currentQuantity: number }>;
}

type InventoryTab = 'alerts' | 'batches' | 'movements';

export function InventoryPage() {
  const [activeTab, setActiveTab] = useState<InventoryTab>('alerts');
  const [overview, setOverview] = useState<InventoryOverview | null>(null);
  const [batches, setBatches] = useState<BatchReportRow[]>([]);
  const [movements, setMovements] = useState<StockMovementRow[]>([]);
  const [batchSearch, setBatchSearch] = useState('');
  const [movementType, setMovementType] = useState('');
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  // Stock adjustment modal
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [productOptions, setProductOptions] = useState<ProductPickOption[]>([]);
  const [adjustForm, setAdjustForm] = useState({
    productId: '',
    batchId: '',
    adjustmentType: 'ADJUSTMENT_IN' as 'ADJUSTMENT_IN' | 'ADJUSTMENT_OUT',
    quantity: '1',
    reason: '',
    allowNegativeOverride: false,
  });
  const [savingAdjust, setSavingAdjust] = useState(false);
  const [exportingKey, setExportingKey] = useState<string | null>(null);

  const INVENTORY_EXCEL_REPORTS = [
    { key: 'current-stock', label: 'Current Stock' },
    { key: 'stock-performance', label: 'Stock Performance' },
    { key: 'low-out-of-stock', label: 'Low & Out-of-Stock' },
    { key: 'stock-valuation', label: 'Stock Valuation' },
    { key: 'batch-expiry', label: 'Batch & Expiry' },
    { key: 'product-catalogue', label: 'Full Catalogue' },
  ];

  async function handleExportExcel(reportKey: string, label: string) {
    setFeedback(null);
    setExportingKey(reportKey);
    try {
      await downloadExcelReport(reportKey);
      setFeedback({ type: 'success', text: `Downloaded ${label} Excel (.xlsx) workbook.` });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : `Unable to export ${label} Excel report.`,
      });
    } finally {
      setExportingKey(null);
    }
  }

  async function loadAll() {
    setLoading(true);
    try {
      const [ov, bRes, mRes] = await Promise.all([
        apiRequest<InventoryOverview>('/api/inventory/overview'),
        apiRequest<{ batches: BatchReportRow[] }>(
          `/api/inventory/batches${batchSearch ? `?search=${encodeURIComponent(batchSearch)}` : ''}`
        ),
        apiRequest<{ movements: StockMovementRow[] }>(
          `/api/inventory/movements${movementType ? `?movementType=${encodeURIComponent(movementType)}` : ''}`
        ),
      ]);
      setOverview(ov);
      setBatches(bRes.batches);
      setMovements(mRes.movements);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to load inventory data.',
      });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, [movementType]);

  useEffect(() => {
    const t = setTimeout(() => {
      if (activeTab === 'batches') {
        apiRequest<{ batches: BatchReportRow[] }>(
          `/api/inventory/batches${batchSearch ? `?search=${encodeURIComponent(batchSearch)}` : ''}`
        )
          .then((res) => setBatches(res.batches))
          .catch(() => {});
      }
    }, 250);
    return () => clearTimeout(t);
  }, [batchSearch, activeTab]);

  async function openAdjustModal() {
    setFeedback(null);
    setAdjustOpen(true);
    try {
      const res = await apiRequest<{ products: ProductPickOption[] }>('/api/products?limit=200');
      setProductOptions(res.products);
    } catch {
      // handled on submit
    }
  }

  async function handleAdjustSubmit(e: FormEvent) {
    e.preventDefault();
    setSavingAdjust(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{ message: string }>('/api/inventory/adjust', {
        method: 'POST',
        body: JSON.stringify({
          productId: adjustForm.productId,
          batchId: adjustForm.batchId || null,
          adjustmentType: adjustForm.adjustmentType,
          quantity: Number(adjustForm.quantity),
          reason: adjustForm.reason,
          allowNegativeOverride: adjustForm.allowNegativeOverride,
        }),
      });
      setFeedback({ type: 'success', text: res.message });
      setAdjustOpen(false);
      setAdjustForm({
        productId: '',
        batchId: '',
        adjustmentType: 'ADJUSTMENT_IN',
        quantity: '1',
        reason: '',
        allowNegativeOverride: false,
      });
      await loadAll();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Stock adjustment failed.',
      });
    } finally {
      setSavingAdjust(false);
    }
  }

  const selectedProduct = productOptions.find((p) => p.id === adjustForm.productId);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-navy-900">Inventory &amp; Stock Ledger</h1>
          <p className="mt-1 text-sm text-slate-600">
            Batch-wise stock levels, stock valuation, low/out-of-stock alerts, authorized
            adjustments, and full movement audit trail.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void openAdjustModal()}
          className="inline-flex items-center gap-2 rounded-lg bg-navy-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-navy-800"
        >
          <SlidersHorizontal className="h-4 w-4" />
          Stock Adjustment
        </button>
      </div>

      {/* Export to Microsoft Excel (.xlsx) Bar */}
      <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/40 p-4 shadow-2xs">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-700 text-white">
              <FileSpreadsheet className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-navy-900">
                Export Inventory Reports to Microsoft Excel (.xlsx)
              </h2>
              <p className="text-xs text-slate-600">
                Downloads complete database records with headers, filters, currency formatting, and totals.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {INVENTORY_EXCEL_REPORTS.map((rep) => (
              <button
                key={rep.key}
                type="button"
                disabled={exportingKey !== null}
                onClick={() => void handleExportExcel(rep.key, rep.label)}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-900 hover:bg-emerald-50 disabled:opacity-60"
              >
                {exportingKey === rep.key ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-700" />
                ) : (
                  <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-700" />
                )}
                {rep.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Valuation & Alert Cards */}
      {overview && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
            <p className="text-xs font-semibold uppercase text-slate-500">Total Stock Units</p>
            <p className="mt-1 text-2xl font-bold text-navy-900">
              {overview.metrics.totalStockUnits}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
            <p className="text-xs font-semibold uppercase text-slate-500">
              Stock Value (Cost)
            </p>
            <p className="mt-1 text-xl font-bold text-slate-900">
              {formatINR(overview.metrics.purchaseValuation)}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
            <p className="text-xs font-semibold uppercase text-slate-500">
              Stock Value (MRP)
            </p>
            <p className="mt-1 text-xl font-bold text-emerald-700">
              {formatINR(overview.metrics.sellingValuation)}
            </p>
          </div>
          <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-4 shadow-xs">
            <p className="text-xs font-semibold uppercase text-amber-800">Low Stock</p>
            <p className="mt-1 text-2xl font-bold text-amber-700">
              {overview.metrics.lowStockCount}
            </p>
          </div>
          <div className="rounded-xl border border-red-200 bg-red-50/60 p-4 shadow-xs">
            <p className="text-xs font-semibold uppercase text-red-800">Out of Stock</p>
            <p className="mt-1 text-2xl font-bold text-red-700">
              {overview.metrics.outOfStockCount}
            </p>
          </div>
        </div>
      )}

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

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        <button
          type="button"
          onClick={() => setActiveTab('alerts')}
          className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium ${
            activeTab === 'alerts'
              ? 'bg-navy-900 text-white'
              : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
          }`}
        >
          <AlertTriangle className="h-4 w-4" />
          Low &amp; Out-of-Stock Alerts
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('batches')}
          className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium ${
            activeTab === 'batches'
              ? 'bg-navy-900 text-white'
              : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
          }`}
        >
          <Boxes className="h-4 w-4" />
          Batch-Wise Stock ({batches.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('movements')}
          className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium ${
            activeTab === 'movements'
              ? 'bg-navy-900 text-white'
              : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
          }`}
        >
          <History className="h-4 w-4" />
          Stock Movement History ({movements.length})
        </button>
      </div>

      {loading ? (
        <div className="py-12 text-center">
          <Loader2 className="mx-auto h-6 w-6 animate-spin text-navy-900" />
        </div>
      ) : activeTab === 'alerts' && overview ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
            <div className="border-b border-amber-100 bg-amber-50/70 px-5 py-3">
              <h2 className="text-sm font-bold text-amber-900">
                Low Stock Products ({overview.lowStockProducts.length})
              </h2>
            </div>
            <div className="divide-y divide-slate-100 max-h-[420px] overflow-y-auto text-xs">
              {overview.lowStockProducts.length === 0 ? (
                <p className="p-6 text-center text-slate-500">No low-stock products.</p>
              ) : (
                overview.lowStockProducts.map((p) => (
                  <div key={p.id} className="flex items-center justify-between px-4 py-3">
                    <div>
                      <div className="font-semibold text-slate-900">{p.name}</div>
                      <div className="text-slate-500">
                        Part: <span className="font-mono">{p.partNumber}</span> &middot; Min:{' '}
                        {p.minimumStockLevel}
                      </div>
                    </div>
                    <span className="rounded-full bg-amber-100 px-2.5 py-0.5 font-bold text-amber-800">
                      {p.currentStock} {p.unit}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
            <div className="border-b border-red-100 bg-red-50/70 px-5 py-3">
              <h2 className="text-sm font-bold text-red-900">
                Out of Stock Products ({overview.outOfStockProducts.length})
              </h2>
            </div>
            <div className="divide-y divide-slate-100 max-h-[420px] overflow-y-auto text-xs">
              {overview.outOfStockProducts.length === 0 ? (
                <p className="p-6 text-center text-slate-500">No out-of-stock products.</p>
              ) : (
                overview.outOfStockProducts.map((p) => (
                  <div key={p.id} className="flex items-center justify-between px-4 py-3">
                    <div>
                      <div className="font-semibold text-slate-900">{p.name}</div>
                      <div className="text-slate-500">
                        Part: <span className="font-mono">{p.partNumber}</span> &middot;{' '}
                        {p.material || 'Ortho'}
                      </div>
                    </div>
                    <span className="rounded-full bg-red-100 px-2.5 py-0.5 font-bold text-red-700">
                      {p.currentStock} {p.unit}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      ) : activeTab === 'batches' ? (
        <div className="rounded-xl border border-slate-200 bg-white shadow-xs">
          <div className="border-b border-slate-200 p-4">
            <div className="relative max-w-md">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                value={batchSearch}
                onChange={(e) => setBatchSearch(e.target.value)}
                placeholder="Search batch number, product name, or part number..."
                className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-sm"
              />
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 font-semibold uppercase text-slate-600">
                <tr>
                  <th className="px-4 py-3">Product / Part No.</th>
                  <th className="px-4 py-3">Batch No.</th>
                  <th className="px-4 py-3">Supplier</th>
                  <th className="px-4 py-3">Expiry</th>
                  <th className="px-4 py-3 text-right">Purchase / Selling</th>
                  <th className="px-4 py-3 text-right">Qty</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {batches.map((b) => (
                  <tr key={b.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-navy-900">{b.productName}</div>
                      <div className="font-mono text-slate-500">{b.partNumber}</div>
                    </td>
                    <td className="px-4 py-3 font-mono font-semibold text-slate-800">
                      {b.batchNumber}
                    </td>
                    <td className="px-4 py-3 text-slate-600">{b.supplierName || '—'}</td>
                    <td className="px-4 py-3 text-slate-600">{formatDateIN(b.expiryDate)}</td>
                    <td className="px-4 py-3 text-right">
                      <div>{formatINR(b.sellingPrice)}</div>
                      <div className="text-slate-400">Cost: {formatINR(b.purchasePrice)}</div>
                    </td>
                    <td className="px-4 py-3 text-right font-bold text-slate-900">
                      {b.currentQuantity} {b.unit}
                    </td>
                  </tr>
                ))}
                {batches.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                      No batches recorded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200 bg-white shadow-xs">
          <div className="flex items-center justify-between border-b border-slate-200 p-4">
            <select
              value={movementType}
              onChange={(e) => setMovementType(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="">All Movement Types</option>
              <option value="OPENING">Opening Stock</option>
              <option value="PURCHASE">Purchases</option>
              <option value="SALE">Sales (Invoices)</option>
              <option value="INVOICE_CANCEL">Invoice Cancellations</option>
              <option value="SALE_RETURN">Credit Note Returns</option>
              <option value="ADJUSTMENT_IN">Adjustment In (+)</option>
              <option value="ADJUSTMENT_OUT">Adjustment Out (-)</option>
            </select>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 font-semibold uppercase text-slate-600">
                <tr>
                  <th className="px-4 py-3">Date &amp; Time</th>
                  <th className="px-4 py-3">Product / Batch</th>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3 text-right">Change</th>
                  <th className="px-4 py-3 text-right">Prev &rarr; New</th>
                  <th className="px-4 py-3">Reason &amp; User</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {movements.map((m) => (
                  <tr key={m.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 text-slate-600">
                      {new Date(m.createdAt).toLocaleString('en-IN')}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-navy-900">{m.productName}</div>
                      <div className="font-mono text-slate-500">
                        {m.partNumber}
                        {m.batchNumber ? ` • Batch: ${m.batchNumber}` : ''}
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono font-semibold text-slate-700">
                      {m.movementType}
                    </td>
                    <td
                      className={`px-4 py-3 text-right font-bold ${
                        m.quantityChange >= 0 ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {m.quantityChange >= 0 ? `+${m.quantityChange}` : m.quantityChange}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-slate-700">
                      {m.previousStock} &rarr; {m.newStock}
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      <div>{m.reason}</div>
                      {m.performedBy && (
                        <div className="text-[10px] text-slate-400">By: {m.performedBy}</div>
                      )}
                    </td>
                  </tr>
                ))}
                {movements.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                      No stock movements recorded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Stock Adjustment Modal */}
      {adjustOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-lg rounded-xl bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <h2 className="text-lg font-bold text-navy-900">Authorized Stock Adjustment</h2>
              <button
                type="button"
                onClick={() => setAdjustOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleAdjustSubmit} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600">
                  Product *
                </label>
                <select
                  required
                  value={adjustForm.productId}
                  onChange={(e) =>
                    setAdjustForm({ ...adjustForm, productId: e.target.value, batchId: '' })
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="">Select product...</option>
                  {productOptions.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.partNumber} — {p.name} (Stock: {p.currentStock})
                    </option>
                  ))}
                </select>
              </div>

              {selectedProduct && selectedProduct.batches.length > 0 && (
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Batch (Optional)
                  </label>
                  <select
                    value={adjustForm.batchId}
                    onChange={(e) => setAdjustForm({ ...adjustForm, batchId: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="">All / General Stock</option>
                    {selectedProduct.batches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.batchNumber} (Qty: {b.currentQuantity})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Adjustment Type *
                  </label>
                  <select
                    value={adjustForm.adjustmentType}
                    onChange={(e) =>
                      setAdjustForm({
                        ...adjustForm,
                        adjustmentType: e.target.value as 'ADJUSTMENT_IN' | 'ADJUSTMENT_OUT',
                      })
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="ADJUSTMENT_IN">Add Stock (+)</option>
                    <option value="ADJUSTMENT_OUT">Reduce Stock (-)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Quantity *
                  </label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={adjustForm.quantity}
                    onChange={(e) => setAdjustForm({ ...adjustForm, quantity: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600">
                  Mandatory Audit Reason *
                </label>
                <textarea
                  rows={2}
                  required
                  minLength={3}
                  value={adjustForm.reason}
                  onChange={(e) => setAdjustForm({ ...adjustForm, reason: e.target.value })}
                  placeholder="e.g. Physical stock audit correction / damaged packaging / sample demo kit"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              {adjustForm.adjustmentType === 'ADJUSTMENT_OUT' && (
                <label className="inline-flex items-center gap-2 text-xs text-slate-600">
                  <input
                    type="checkbox"
                    checked={adjustForm.allowNegativeOverride}
                    onChange={(e) =>
                      setAdjustForm({ ...adjustForm, allowNegativeOverride: e.target.checked })
                    }
                  />
                  Explicitly authorize negative stock if adjustment exceeds current quantity
                </label>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAdjustOpen(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingAdjust}
                  className="inline-flex items-center gap-2 rounded-lg bg-navy-900 px-4 py-2 text-sm font-semibold text-white hover:bg-navy-800 disabled:opacity-60"
                >
                  {savingAdjust && <Loader2 className="h-4 w-4 animate-spin" />}
                  Record Adjustment
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
