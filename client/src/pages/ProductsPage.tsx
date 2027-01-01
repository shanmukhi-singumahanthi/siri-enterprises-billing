import { useEffect, useState, type ChangeEvent, type FormEvent, type KeyboardEvent } from 'react';
import {
  Plus,
  Search,
  Upload,
  Download,
  Pencil,
  Trash2,
  Layers,
  X,
  Package,
  AlertTriangle,
  CheckCircle2,
  AlertCircle,
  Loader2,
  ChevronLeft,
  ChevronRight,
  Power,
} from 'lucide-react';
import { apiRequest, ApiError } from '@/lib/api';
import { formatDateIN, formatINR } from '@/lib/format';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import {
  ProductSuggestionList,
  type ProductSuggestionItem,
} from '@/components/ProductSuggestionList';

interface ProductBatch {
  id: string;
  batchNumber: string;
  purchasePrice: string;
  sellingPrice: string;
  openingQuantity: number;
  currentQuantity: number;
  expiryDate: string | null;
}

interface ProductRow {
  id: string;
  name: string;
  categoryId: string | null;
  categoryName: string | null;
  description: string | null;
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
  currentStock: number;
  minimumStockLevel: number;
  defaultSupplierId: string | null;
  supplierName: string | null;
  isActive: boolean;
  batches: ProductBatch[];
}

interface CategoryOption {
  id: string;
  name: string;
}

interface SupplierOption {
  id: string;
  name: string;
}

const EMPTY_PRODUCT = {
  name: '',
  categoryId: '',
  description: '',
  hsnSacCode: '90211000',
  partNumber: '',
  productSize: '',
  diameter: '',
  length: '',
  material: 'SS 316L',
  unit: 'Nos',
  purchasePrice: '0',
  sellingPrice: '0',
  gstRate: '5',
  openingStock: '0',
  minimumStockLevel: '5',
  defaultSupplierId: '',
  batchNumber: '',
  expiryDate: '',
};

export function ProductsPage() {
  const [products, setProducts] = useState<ProductRow[]>([]);
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierOption[]>([]);
  const [units, setUnits] = useState<string[]>(['Nos', 'Pcs', 'Set', 'Box', 'Pair', 'Pack']);
  const [gstRates, setGstRates] = useState<number[]>([0, 5, 12, 18, 28]);

  const [summary, setSummary] = useState({
    totalActive: 0,
    outOfStock: 0,
    lowStock: 0,
    totalUnits: 0,
  });
  const [pagination, setPagination] = useState({ page: 1, limit: 50, total: 0, totalPages: 1 });

  const [search, setSearch] = useState('');
  const [searchSuggestions, setSearchSuggestions] = useState<ProductSuggestionItem[]>([]);
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [suggestionIdx, setSuggestionIdx] = useState(0);
  const [categoryId, setCategoryId] = useState('');
  const [material, setMaterial] = useState('');
  const [stockStatus, setStockStatus] = useState('');
  const [sortOption, setSortOption] = useState('name:asc');
  const [includeInactive, setIncludeInactive] = useState(false);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [confirmDelete, setConfirmDelete] = useState<ProductRow | null>(null);
  const [confirmArchive, setConfirmArchive] = useState<{ product: ProductRow; reason: string } | null>(null);
  const [editingBatchId, setEditingBatchId] = useState<string | null>(null);

  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  // Add/Edit Product modal
  const [productModalOpen, setProductModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_PRODUCT);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  // Batch modal
  const [batchProduct, setBatchProduct] = useState<ProductRow | null>(null);
  const [batchForm, setBatchForm] = useState({
    batchNumber: '',
    quantity: '0',
    purchasePrice: '0',
    sellingPrice: '0',
    expiryDate: '',
    notes: '',
  });
  const [savingBatch, setSavingBatch] = useState(false);

  // Import CSV modal
  const [importOpen, setImportOpen] = useState(false);
  const [csvText, setCsvText] = useState('');
  const [importHsn, setImportHsn] = useState('90211000');
  const [importGst, setImportGst] = useState('5');
  const [updateExistingPrices, setUpdateExistingPrices] = useState(false);
  const [importing, setImporting] = useState(false);

  async function loadMeta() {
    try {
      const [settingsRes, suppliersRes] = await Promise.all([
        apiRequest<{
          settings: { availableUnits: string[]; gstRates: number[] };
          categories: CategoryOption[];
        }>('/api/settings'),
        apiRequest<{ suppliers: SupplierOption[] }>('/api/suppliers'),
      ]);
      setCategories(settingsRes.categories);
      if (settingsRes.settings.availableUnits?.length) setUnits(settingsRes.settings.availableUnits);
      if (settingsRes.settings.gstRates?.length) setGstRates(settingsRes.settings.gstRates);
      setSuppliers(suppliersRes.suppliers);
    } catch {
      // handled in primary product fetch
    }
  }

  async function fetchProducts(targetPage = page) {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      params.set('page', String(targetPage));
      params.set('limit', '50');
      if (search.trim()) params.set('search', search.trim());
      if (categoryId) params.set('categoryId', categoryId);
      if (material) params.set('material', material);
      if (stockStatus) params.set('stockStatus', stockStatus);
      if (includeInactive) params.set('includeInactive', 'true');
      const [sortBy, sortDir] = sortOption.split(':');
      if (sortBy) params.set('sortBy', sortBy);
      if (sortDir) params.set('sortDir', sortDir);

      const res = await apiRequest<{
        products: ProductRow[];
        pagination: typeof pagination;
        summary: typeof summary;
      }>(`/api/products?${params.toString()}`);

      setProducts(res.products);
      setPagination(res.pagination);
      setSummary(res.summary);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to load products.',
      });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadMeta();
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      setPage(1);
      void fetchProducts(1);
    }, 250);
    return () => clearTimeout(t);
  }, [search, categoryId, material, stockStatus, sortOption, includeInactive]);

  // Live code/name autocomplete suggestions when typing in Products search
  useEffect(() => {
    const trimmed = search.trim();
    if (!showSuggestions || trimmed.length < 2) {
      setSearchSuggestions([]);
      setLoadingSuggestions(false);
      return;
    }
    let cancelled = false;
    const t = setTimeout(async () => {
      setLoadingSuggestions(true);
      try {
        const params = new URLSearchParams({
          search: trimmed,
          compact: 'true',
          limit: '10',
          sortBy: 'partNumber',
          sortDir: 'asc',
        });
        if (material) params.set('material', material);
        if (categoryId) params.set('categoryId', categoryId);
        const res = await apiRequest<{ products: ProductSuggestionItem[] }>(
          `/api/products?${params.toString()}`
        );
        if (!cancelled) {
          setSearchSuggestions(res.products);
          setSuggestionIdx(0);
        }
      } catch {
        if (!cancelled) setSearchSuggestions([]);
      } finally {
        if (!cancelled) setLoadingSuggestions(false);
      }
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [search, showSuggestions, material, categoryId]);

  function handleSelectSearchSuggestion(item: ProductSuggestionItem) {
    setSearch(item.partNumber);
    setShowSuggestions(false);
    setSearchSuggestions([]);
  }

  function handleSearchKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (!showSuggestions || searchSuggestions.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSuggestionIdx((prev) => (prev + 1) % searchSuggestions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSuggestionIdx((prev) => (prev - 1 + searchSuggestions.length) % searchSuggestions.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const chosen = searchSuggestions[suggestionIdx];
      if (chosen) handleSelectSearchSuggestion(chosen);
    } else if (e.key === 'Escape') {
      setShowSuggestions(false);
    }
  }

  function openAdd() {
    setEditingId(null);
    setForm(EMPTY_PRODUCT);
    setModalError(null);
    setProductModalOpen(true);
  }

  function openEdit(p: ProductRow) {
    setEditingId(p.id);
    setForm({
      name: p.name,
      categoryId: p.categoryId || '',
      description: p.description || '',
      hsnSacCode: p.hsnSacCode,
      partNumber: p.partNumber,
      productSize: p.productSize || '',
      diameter: p.diameter || '',
      length: p.length || '',
      material: p.material || '',
      unit: p.unit,
      purchasePrice: p.purchasePrice,
      sellingPrice: p.sellingPrice,
      gstRate: String(Number(p.gstRate)),
      openingStock: String(p.openingStock),
      minimumStockLevel: String(p.minimumStockLevel),
      defaultSupplierId: p.defaultSupplierId || '',
      batchNumber: '',
      expiryDate: '',
    });
    setModalError(null);
    setProductModalOpen(true);
  }

  function openBatches(p: ProductRow) {
    setBatchProduct(p);
    setEditingBatchId(null);
    setBatchForm({
      batchNumber: '',
      quantity: '10',
      purchasePrice: p.purchasePrice,
      sellingPrice: p.sellingPrice,
      expiryDate: '',
      notes: '',
    });
    setModalError(null);
  }

  function startEditBatch(b: ProductBatch) {
    setEditingBatchId(b.id);
    setBatchForm({
      batchNumber: b.batchNumber,
      quantity: String(b.currentQuantity),
      purchasePrice: b.purchasePrice,
      sellingPrice: b.sellingPrice,
      expiryDate: b.expiryDate ? b.expiryDate.slice(0, 10) : '',
      notes: '',
    });
    setModalError(null);
  }

  async function handleToggleActive(p: ProductRow) {
    setFeedback(null);
    try {
      const res = await apiRequest<{ message: string }>(`/api/products/${p.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !p.isActive }),
      });
      setFeedback({ type: 'success', text: res.message });
      await fetchProducts(page);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to update product status.',
      });
    }
  }

  async function handleSaveProduct(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setModalError(null);
    try {
      const payload = {
        name: form.name,
        categoryId: form.categoryId || null,
        description: form.description || null,
        hsnSacCode: form.hsnSacCode,
        partNumber: form.partNumber,
        productSize: form.productSize || null,
        diameter: form.diameter || null,
        length: form.length || null,
        material: form.material || null,
        unit: form.unit,
        purchasePrice: Number(form.purchasePrice || 0),
        sellingPrice: Number(form.sellingPrice || 0),
        gstRate: Number(form.gstRate || 0),
        minimumStockLevel: Number(form.minimumStockLevel || 0),
        defaultSupplierId: form.defaultSupplierId || null,
        ...(editingId
          ? {}
          : {
              openingStock: Number(form.openingStock || 0),
              batchNumber: form.batchNumber || null,
              expiryDate: form.expiryDate || null,
            }),
      };

      if (editingId) {
        await apiRequest(`/api/products/${editingId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        setFeedback({ type: 'success', text: `Product "${form.name}" updated.` });
      } else {
        await apiRequest('/api/products', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setFeedback({ type: 'success', text: `Product "${form.name}" added to catalogue.` });
      }
      setProductModalOpen(false);
      await fetchProducts(page);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Unable to save product.');
    } finally {
      setSaving(false);
    }
  }

  async function executeDeleteProduct(p: ProductRow) {
    setFeedback(null);
    try {
      const res = await apiRequest<{ message: string }>(`/api/products/${p.id}`, {
        method: 'DELETE',
      });
      setConfirmDelete(null);
      setFeedback({ type: 'success', text: res.message });
      await fetchProducts(page);
    } catch (err) {
      setConfirmDelete(null);
      if (err instanceof ApiError && err.code === 'PRODUCT_HAS_HISTORY') {
        setConfirmArchive({ product: p, reason: err.message });
      } else {
        setFeedback({
          type: 'error',
          text: err instanceof Error ? err.message : 'Unable to delete product.',
        });
      }
    }
  }

  async function executeArchiveProduct(p: ProductRow) {
    try {
      const res = await apiRequest<{ message: string }>(`/api/products/${p.id}?archive=true`, {
        method: 'DELETE',
      });
      setConfirmArchive(null);
      setFeedback({ type: 'success', text: res.message });
      await fetchProducts(page);
    } catch (err) {
      setConfirmArchive(null);
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to archive product.',
      });
    }
  }

  async function handleAddBatch(e: FormEvent) {
    e.preventDefault();
    if (!batchProduct) return;
    setSavingBatch(true);
    setModalError(null);
    try {
      if (editingBatchId) {
        await apiRequest(`/api/products/${batchProduct.id}/batches/${editingBatchId}`, {
          method: 'PATCH',
          body: JSON.stringify({
            batchNumber: batchForm.batchNumber,
            purchasePrice: Number(batchForm.purchasePrice || 0),
            sellingPrice: Number(batchForm.sellingPrice || 0),
            expiryDate: batchForm.expiryDate || null,
            notes: batchForm.notes || null,
          }),
        });
        setFeedback({
          type: 'success',
          text: `Batch ${batchForm.batchNumber} updated for ${batchProduct.name}.`,
        });
      } else {
        await apiRequest(`/api/products/${batchProduct.id}/batches`, {
          method: 'POST',
          body: JSON.stringify({
            batchNumber: batchForm.batchNumber,
            quantity: Number(batchForm.quantity || 0),
            purchasePrice: Number(batchForm.purchasePrice || 0),
            sellingPrice: Number(batchForm.sellingPrice || 0),
            expiryDate: batchForm.expiryDate || null,
            notes: batchForm.notes || null,
          }),
        });
        setFeedback({
          type: 'success',
          text: `Batch ${batchForm.batchNumber} added to ${batchProduct.name}.`,
        });
      }
      setEditingBatchId(null);
      setBatchProduct(null);
      await fetchProducts(page);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to add batch.');
    } finally {
      setSavingBatch(false);
    }
  }

  async function handleCsvFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setCsvText(text);
  }

  async function handleImportCsv(e: FormEvent) {
    e.preventDefault();
    if (!csvText.trim()) return;
    setImporting(true);
    setModalError(null);
    try {
      const res = await apiRequest<{ message: string }>('/api/products/import', {
        method: 'POST',
        body: JSON.stringify({
          csvText,
          defaultHsn: importHsn,
          defaultGstRate: Number(importGst),
          updateExistingPrices,
        }),
      });
      setFeedback({ type: 'success', text: res.message });
      setImportOpen(false);
      setCsvText('');
      await Promise.all([loadMeta(), fetchProducts(1)]);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'CSV import failed.');
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-navy-900">Ortho Products &amp; Implants</h1>
          <p className="mt-1 text-sm text-slate-600">
            Track surgical instruments, screws, plates, and nails by part number, size, material (SS
            316L / Titanium), and batch.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setModalError(null);
              setImportOpen(true);
            }}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            <Upload className="h-4 w-4" />
            Import CSV / Price List
          </button>
          <a
            href="/api/products/export"
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-4 w-4" />
            Export CSV
          </a>
          <button
            type="button"
            onClick={openAdd}
            className="inline-flex items-center gap-2 rounded-lg bg-navy-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-navy-800"
          >
            <Plus className="h-4 w-4" />
            Add Product
          </button>
        </div>
      </div>

      {/* Live DB KPI Summary */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <p className="text-xs font-semibold uppercase text-slate-500">Total Products</p>
          <p className="mt-1 text-2xl font-bold text-navy-900">{summary.totalActive}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <p className="text-xs font-semibold uppercase text-slate-500">Total Stock Units</p>
          <p className="mt-1 text-2xl font-bold text-slate-900">{summary.totalUnits}</p>
        </div>
        <button
          type="button"
          onClick={() => setStockStatus(stockStatus === 'low' ? '' : 'low')}
          className={`rounded-xl border p-4 text-left shadow-xs transition-colors ${
            stockStatus === 'low'
              ? 'border-amber-400 bg-amber-50'
              : 'border-slate-200 bg-white hover:bg-amber-50/40'
          }`}
        >
          <p className="text-xs font-semibold uppercase text-amber-700">Low Stock Alerts</p>
          <p className="mt-1 text-2xl font-bold text-amber-700">{summary.lowStock}</p>
        </button>
        <button
          type="button"
          onClick={() => setStockStatus(stockStatus === 'out' ? '' : 'out')}
          className={`rounded-xl border p-4 text-left shadow-xs transition-colors ${
            stockStatus === 'out'
              ? 'border-red-400 bg-red-50'
              : 'border-slate-200 bg-white hover:bg-red-50/40'
          }`}
        >
          <p className="text-xs font-semibold uppercase text-red-700">Out of Stock</p>
          <p className="mt-1 text-2xl font-bold text-red-700">{summary.outOfStock}</p>
        </button>
      </div>

      {feedback && (
        <div
          className={`flex items-start gap-2.5 rounded-lg border p-3.5 text-sm ${
            feedback.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-700'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          ) : (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Filters & Table */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="grid gap-3 border-b border-slate-200 p-4 md:grid-cols-12">
          {/* Quick Material Filter Pills: SS 316L vs Titanium */}
          <div className="md:col-span-12 flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 mr-1">
              Material View:
            </span>
            {[
              { value: '', label: 'All Products (SS 316L + Titanium)' },
              { value: 'SS 316L', label: 'SS 316L Only' },
              { value: 'Titanium', label: 'Titanium Only' },
            ].map((tab) => {
              const active = material === tab.value;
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
                  onClick={() => setMaterial(tab.value)}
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
          <div className="relative md:col-span-5">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              value={search}
              onFocus={() => setShowSuggestions(true)}
              onBlur={() => window.setTimeout(() => setShowSuggestions(false), 150)}
              onChange={(e) => {
                setSearch(e.target.value);
                setShowSuggestions(true);
              }}
              onKeyDown={handleSearchKeyDown}
              placeholder="Type code (e.g. 251, 075, T251) or product name for instant suggestions..."
              className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-8 text-sm outline-none focus:border-navy-700"
            />
            {search && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setShowSuggestions(false);
                }}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                aria-label="Clear search"
              >
                <X className="h-4 w-4" />
              </button>
            )}
            {showSuggestions && search.trim().length >= 2 && (
              <ProductSuggestionList
                suggestions={searchSuggestions}
                loading={loadingSuggestions}
                query={search}
                activeIndex={suggestionIdx}
                mode="select"
                onHighlight={setSuggestionIdx}
                onSelect={handleSelectSearchSuggestion}
              />
            )}
          </div>
          <select
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm md:col-span-3"
          >
            <option value="">All Categories</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <select
            value={material}
            onChange={(e) => setMaterial(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm md:col-span-2"
          >
            <option value="">All Materials</option>
            <option value="SS 316L">SS 316L</option>
            <option value="Titanium">Titanium</option>
          </select>
          <select
            value={stockStatus}
            onChange={(e) => setStockStatus(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm md:col-span-2"
          >
            <option value="">All Stock</option>
            <option value="in_stock">In Stock</option>
            <option value="low">Low Stock</option>
            <option value="out">Out of Stock</option>
          </select>
          <div className="md:col-span-12 flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-3">
              <select
                value={sortOption}
                onChange={(e) => setSortOption(e.target.value)}
                aria-label="Sort products"
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
              >
                <option value="name:asc">Sort: Name (A–Z)</option>
                <option value="name:desc">Sort: Name (Z–A)</option>
                <option value="currentStock:asc">Sort: Stock (Low → High)</option>
                <option value="currentStock:desc">Sort: Stock (High → Low)</option>
                <option value="sellingPrice:desc">Sort: Sale / MRP (High → Low)</option>
                <option value="sellingPrice:asc">Sort: Sale / MRP (Low → High)</option>
                <option value="purchasePrice:desc">Sort: Purchase / SD (High → Low)</option>
                <option value="purchasePrice:asc">Sort: Purchase / SD (Low → High)</option>
                <option value="createdAt:desc">Sort: Newest Added</option>
              </select>
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeInactive}
                  onChange={(e) => setIncludeInactive(e.target.checked)}
                  className="rounded border-slate-300"
                />
                Show Inactive / Archived
              </label>
            </div>
            <span className="text-xs text-slate-500">
              Showing {products.length} of {pagination.total} products
            </span>
          </div>
        </div>

        {/* Mobile Card View (Zero Horizontal Scroll on Phones) */}
        <div className="divide-y divide-slate-100 md:hidden">
          {loading ? (
            <div className="p-10 text-center">
              <Loader2 className="mx-auto h-5 w-5 animate-spin text-navy-900" />
            </div>
          ) : products.length === 0 ? (
            <div className="p-10 text-center">
              <Package className="mx-auto h-8 w-8 text-slate-300" />
              <p className="mt-2 text-sm font-medium text-slate-600">No products found</p>
            </div>
          ) : (
            products.map((p) => {
              const isOut = p.currentStock <= 0;
              const isLow = !isOut && p.currentStock <= p.minimumStockLevel;
              const isTitanium = Boolean(p.material?.toLowerCase().includes('titan'));
              return (
                <div
                  key={p.id}
                  className={`p-4 space-y-2.5 border-l-4 ${
                    isTitanium ? 'border-l-purple-600' : 'border-l-sky-600'
                  } ${!p.isActive ? 'bg-slate-50/80 opacity-75' : ''}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-navy-900 leading-snug">{p.name}</div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                            isTitanium
                              ? 'bg-purple-100 text-purple-800'
                              : 'bg-sky-100 text-sky-800'
                          }`}
                        >
                          {isTitanium ? 'Titanium Code' : 'SS 316L Code'}
                        </span>
                        <span className="font-mono font-bold text-slate-900">{p.partNumber}</span>
                        {!p.isActive && (
                          <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                            INACTIVE
                          </span>
                        )}
                      </div>
                    </div>
                    <span
                      className={`shrink-0 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ${
                        isOut
                          ? 'bg-red-50 text-red-700'
                          : isLow
                            ? 'bg-amber-50 text-amber-700'
                            : 'bg-emerald-50 text-emerald-700'
                      }`}
                    >
                      {p.currentStock} {p.unit}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-slate-50/70 p-2 text-xs">
                    <div>
                      <div className="text-[10px] font-semibold uppercase text-emerald-700">
                        Purchase (SD)
                      </div>
                      <div className="font-bold text-emerald-800">
                        {formatINR(p.purchasePrice)}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-[10px] font-semibold uppercase text-slate-500">
                        Sale (MRP)
                      </div>
                      <div className="font-bold text-navy-900">
                        {formatINR(p.sellingPrice)}
                      </div>
                    </div>
                  </div>
                  <div className="text-[11px] text-slate-500">
                    HSN: {p.hsnSacCode} • GST {Number(p.gstRate)}%
                  </div>
                  <div className="grid grid-cols-4 gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => openBatches(p)}
                      className="min-h-[38px] rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      Batches
                    </button>
                    <button
                      type="button"
                      onClick={() => openEdit(p)}
                      className="min-h-[38px] rounded-lg border border-slate-200 text-xs font-semibold text-navy-900 hover:bg-slate-50"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleToggleActive(p)}
                      className="min-h-[38px] rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      {p.isActive ? 'Disable' : 'Enable'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(p)}
                      className="min-h-[38px] rounded-lg border border-red-200 text-xs font-semibold text-red-600 hover:bg-red-50"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-600">
              <tr>
                <th className="px-4 py-3">Product &amp; Specs</th>
                <th className="px-4 py-3">Code No. &amp; Material</th>
                <th className="px-4 py-3">Category / HSN</th>
                <th className="px-4 py-3 text-right">Purchase (SD)</th>
                <th className="px-4 py-3 text-right">Sale (MRP)</th>
                <th className="px-4 py-3 text-right">GST</th>
                <th className="px-4 py-3 text-right">Stock</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center">
                    <Loader2 className="mx-auto h-5 w-5 animate-spin text-navy-900" />
                  </td>
                </tr>
              ) : products.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-12 text-center">
                    <Package className="mx-auto h-8 w-8 text-slate-300" />
                    <p className="mt-2 text-sm font-medium text-slate-600">No products found</p>
                    <p className="text-xs text-slate-400">
                      Add products individually or use &ldquo;Import CSV / Price List&rdquo; to load
                      your entire SS 316L &amp; Titanium catalogue.
                    </p>
                  </td>
                </tr>
              ) : (
                products.map((p) => {
                  const isOut = p.currentStock <= 0;
                  const isLow = !isOut && p.currentStock <= p.minimumStockLevel;
                  const isTitanium = Boolean(p.material?.toLowerCase().includes('titan'));
                  return (
                    <tr
                      key={p.id}
                      className={`hover:bg-slate-50/70 border-l-4 ${
                        isTitanium ? 'border-l-purple-600' : 'border-l-sky-600'
                      }`}
                    >
                      <td className="px-4 py-3">
                        <div className="font-semibold text-navy-900">{p.name}</div>
                        <div className="mt-0.5 flex flex-wrap gap-2 text-[11px] text-slate-500">
                          {p.productSize && <span>Size: {p.productSize}</span>}
                          {p.diameter && <span>Ø {p.diameter}</span>}
                          {p.length && <span>L: {p.length}</span>}
                          <span>Batches: {p.batches.length}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <div className="font-mono font-bold text-slate-900">{p.partNumber}</div>
                        <span
                          className={`mt-1 inline-block rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                            isTitanium
                              ? 'bg-purple-100 text-purple-800'
                              : 'bg-sky-100 text-sky-800'
                          }`}
                        >
                          {p.material || (isTitanium ? 'Titanium' : 'SS 316L')}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <div className="font-medium text-slate-800">{p.categoryName || '—'}</div>
                        <div className="font-mono text-slate-500">HSN: {p.hsnSacCode}</div>
                      </td>
                      <td className="px-4 py-3 text-right text-xs">
                        <div className="font-semibold text-emerald-700">
                          {formatINR(p.purchasePrice)}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right text-xs">
                        <div className="font-semibold text-slate-900">
                          {formatINR(p.sellingPrice)}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right text-xs font-medium text-slate-700">
                        {Number(p.gstRate)}%
                      </td>
                      <td className="px-4 py-3 text-right">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                            isOut
                              ? 'bg-red-50 text-red-700'
                              : isLow
                                ? 'bg-amber-50 text-amber-700'
                                : 'bg-emerald-50 text-emerald-700'
                          }`}
                        >
                          {(isOut || isLow) && <AlertTriangle className="h-3 w-3" />}
                          {p.currentStock} {p.unit}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openBatches(p)}
                            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-navy-900"
                            title="Manage batches"
                          >
                            <Layers className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEdit(p)}
                            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-navy-900"
                            title="Edit product"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleToggleActive(p)}
                            className={`rounded-lg p-1.5 ${
                              p.isActive
                                ? 'text-slate-500 hover:bg-amber-50 hover:text-amber-700'
                                : 'text-emerald-600 hover:bg-emerald-50'
                            }`}
                            title={p.isActive ? 'Deactivate product' : 'Activate product'}
                          >
                            <Power className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDelete(p)}
                            className="rounded-lg p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-600"
                            title="Delete product"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {pagination.totalPages > 1 && (
          <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3 text-xs text-slate-600">
            <span>
              Page {pagination.page} of {pagination.totalPages} ({pagination.total} matching
              products)
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => {
                  const next = page - 1;
                  setPage(next);
                  void fetchProducts(next);
                }}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2.5 py-1 hover:bg-slate-50 disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" /> Prev
              </button>
              <button
                type="button"
                disabled={page >= pagination.totalPages}
                onClick={() => {
                  const next = page + 1;
                  setPage(next);
                  void fetchProducts(next);
                }}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2.5 py-1 hover:bg-slate-50 disabled:opacity-40"
              >
                Next <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Add / Edit Product Modal */}
      {productModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-xl bg-white shadow-xl">
            <div className="sticky top-0 flex items-center justify-between border-b border-slate-200 bg-white px-6 py-4">
              <h2 className="text-lg font-bold text-navy-900">
                {editingId ? 'Edit Ortho Product' : 'Add New Ortho Product'}
              </h2>
              <button
                type="button"
                onClick={() => setProductModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveProduct} className="p-6 space-y-4">
              {modalError && (
                <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">
                  {modalError}
                </div>
              )}

              <div className="grid gap-4 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Product Name *
                  </label>
                  <input
                    required
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="e.g. DHS/DCS Lag Screws 80mm"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Part Number *
                  </label>
                  <input
                    required
                    value={form.partNumber}
                    onChange={(e) => setForm({ ...form, partNumber: e.target.value })}
                    placeholder="e.g. 251.80 or T251.80"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Category
                  </label>
                  <select
                    value={form.categoryId}
                    onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="">Select Category</option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    HSN / SAC Code *
                  </label>
                  <input
                    required
                    value={form.hsnSacCode}
                    onChange={(e) => setForm({ ...form, hsnSacCode: e.target.value })}
                    placeholder="90211000"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Material
                  </label>
                  <input
                    list="ortho-materials"
                    value={form.material}
                    onChange={(e) => setForm({ ...form, material: e.target.value })}
                    placeholder="SS 316L / Titanium"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                  <datalist id="ortho-materials">
                    <option value="SS 316L" />
                    <option value="Titanium" />
                    <option value="Titanium Ti-6Al-4V" />
                    <option value="Carbon Fiber" />
                    <option value="Aluminium" />
                  </datalist>
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Product Size
                  </label>
                  <input
                    value={form.productSize}
                    onChange={(e) => setForm({ ...form, productSize: e.target.value })}
                    placeholder="e.g. 3.5mm x 24mm / 6 Hole"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Diameter
                  </label>
                  <input
                    value={form.diameter}
                    onChange={(e) => setForm({ ...form, diameter: e.target.value })}
                    placeholder="e.g. 3.5mm"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Length
                  </label>
                  <input
                    value={form.length}
                    onChange={(e) => setForm({ ...form, length: e.target.value })}
                    placeholder="e.g. 80mm"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Purchase Price (₹)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    required
                    value={form.purchasePrice}
                    onChange={(e) => setForm({ ...form, purchasePrice: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Selling Price / MRP (₹) *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    required
                    value={form.sellingPrice}
                    onChange={(e) => setForm({ ...form, sellingPrice: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    GST Rate (%) *
                  </label>
                  <select
                    value={form.gstRate}
                    onChange={(e) => setForm({ ...form, gstRate: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    {gstRates.map((r) => (
                      <option key={r} value={String(r)}>
                        {r}% GST
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Unit *
                  </label>
                  <select
                    value={form.unit}
                    onChange={(e) => setForm({ ...form, unit: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    {units.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Min Stock Alert Level
                  </label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={form.minimumStockLevel}
                    onChange={(e) => setForm({ ...form, minimumStockLevel: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Default Supplier
                  </label>
                  <select
                    value={form.defaultSupplierId}
                    onChange={(e) => setForm({ ...form, defaultSupplierId: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="">None</option>
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>

                {!editingId && (
                  <>
                    <div>
                      <label className="block text-xs font-semibold uppercase text-slate-600">
                        Opening Stock
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={form.openingStock}
                        onChange={(e) => setForm({ ...form, openingStock: e.target.value })}
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold uppercase text-slate-600">
                        Initial Batch Number
                      </label>
                      <input
                        value={form.batchNumber}
                        onChange={(e) => setForm({ ...form, batchNumber: e.target.value })}
                        placeholder="e.g. BATCH-2026-01"
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold uppercase text-slate-600">
                        Expiry Date (Optional)
                      </label>
                      <input
                        type="date"
                        value={form.expiryDate}
                        onChange={(e) => setForm({ ...form, expiryDate: e.target.value })}
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                  </>
                )}

                <div className="sm:col-span-3">
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Product Description
                  </label>
                  <textarea
                    rows={2}
                    value={form.description}
                    onChange={(e) => setForm({ ...form, description: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setProductModalOpen(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-2 rounded-lg bg-navy-900 px-4 py-2 text-sm font-semibold text-white hover:bg-navy-800 disabled:opacity-60"
                >
                  {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                  {editingId ? 'Save Changes' : 'Create Product'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Batch Manager Modal */}
      {batchProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <div>
                <h2 className="text-base font-bold text-navy-900">
                  Batches — {batchProduct.name}
                </h2>
                <p className="text-xs text-slate-500">
                  Part No: {batchProduct.partNumber} &middot; Total Stock: {batchProduct.currentStock}{' '}
                  {batchProduct.unit}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBatchProduct(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-6 space-y-6">
              <div>
                <h3 className="text-xs font-semibold uppercase text-slate-600">Existing Batches</h3>
                {batchProduct.batches.length === 0 ? (
                  <p className="mt-2 text-xs text-slate-500">No batches recorded yet.</p>
                ) : (
                  <div className="mt-2 divide-y divide-slate-100 rounded-lg border border-slate-200 text-xs">
                    {batchProduct.batches.map((b) => (
                      <div key={b.id} className="flex items-center justify-between px-3 py-2.5">
                        <div>
                          <span className="font-mono font-semibold text-navy-900">
                            {b.batchNumber}
                          </span>
                          {b.expiryDate && (
                            <span className="ml-2 text-slate-500">
                              Exp: {formatDateIN(b.expiryDate)}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-3 text-right">
                          <div>
                            <span className="font-semibold text-slate-900">
                              Qty: {b.currentQuantity}
                            </span>
                            <span className="ml-3 text-slate-500">
                              Rate: {formatINR(b.sellingPrice)}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => startEditBatch(b)}
                            className="rounded border border-slate-200 px-2 py-1 text-[11px] font-semibold text-navy-900 hover:bg-slate-100"
                          >
                            Edit
                          </button>
                          {b.currentQuantity === 0 && (
                            <button
                              type="button"
                              onClick={async () => {
                                if (!confirm(`Delete unused batch "${b.batchNumber}"?`)) return;
                                setModalError(null);
                                try {
                                  await apiRequest(
                                    `/api/products/${batchProduct.id}/batches/${b.id}`,
                                    { method: 'DELETE' }
                                  );
                                  const refreshed = await apiRequest<{ product: ProductRow }>(
                                    `/api/products/${batchProduct.id}`
                                  );
                                  setBatchProduct(refreshed.product);
                                  await fetchProducts(page);
                                } catch (err) {
                                  setModalError(
                                    err instanceof Error ? err.message : 'Unable to delete batch.'
                                  );
                                }
                              }}
                              className="rounded border border-red-200 px-2 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-50"
                            >
                              Delete
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <form
                onSubmit={handleAddBatch}
                className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase text-navy-900">
                    {editingBatchId ? 'Edit Batch Details' : 'Add New Batch'}
                  </h3>
                  {editingBatchId && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingBatchId(null);
                        setBatchForm({
                          batchNumber: '',
                          quantity: '10',
                          purchasePrice: batchProduct.purchasePrice,
                          sellingPrice: batchProduct.sellingPrice,
                          expiryDate: '',
                          notes: '',
                        });
                      }}
                      className="text-xs text-slate-500 hover:underline"
                    >
                      Cancel Edit
                    </button>
                  )}
                </div>
                {modalError && (
                  <div className="rounded border border-red-200 bg-red-50 p-2 text-xs text-red-700">
                    {modalError}
                  </div>
                )}
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-[11px] font-semibold uppercase text-slate-600">
                      Batch Number *
                    </label>
                    <input
                      required
                      value={batchForm.batchNumber}
                      onChange={(e) => setBatchForm({ ...batchForm, batchNumber: e.target.value })}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold uppercase text-slate-600">
                      {editingBatchId ? 'Current Qty (Adjust via Inventory)' : 'Quantity *'}
                    </label>
                    <input
                      type="number"
                      min={editingBatchId ? 0 : 1}
                      required={!editingBatchId}
                      disabled={Boolean(editingBatchId)}
                      value={batchForm.quantity}
                      onChange={(e) => setBatchForm({ ...batchForm, quantity: e.target.value })}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm disabled:bg-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold uppercase text-slate-600">
                      Purchase Price (₹)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      value={batchForm.purchasePrice}
                      onChange={(e) =>
                        setBatchForm({ ...batchForm, purchasePrice: e.target.value })
                      }
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold uppercase text-slate-600">
                      Selling Price (₹)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      value={batchForm.sellingPrice}
                      onChange={(e) => setBatchForm({ ...batchForm, sellingPrice: e.target.value })}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold uppercase text-slate-600">
                      Expiry Date (Optional)
                    </label>
                    <input
                      type="date"
                      value={batchForm.expiryDate}
                      onChange={(e) => setBatchForm({ ...batchForm, expiryDate: e.target.value })}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold uppercase text-slate-600">
                      Reason / Notes
                    </label>
                    <input
                      value={batchForm.notes}
                      onChange={(e) => setBatchForm({ ...batchForm, notes: e.target.value })}
                      placeholder="e.g. Opening stock / fresh batch"
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                    />
                  </div>
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={savingBatch}
                    className="inline-flex items-center gap-2 rounded-lg bg-navy-900 px-4 py-2 text-xs font-semibold text-white hover:bg-navy-800 disabled:opacity-60"
                  >
                    {savingBatch && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    {editingBatchId ? 'Save Batch Changes' : 'Add Batch & Update Stock'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* CSV / Hardik MRP Price List Import Modal */}
      {importOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <div>
                <h2 className="text-lg font-bold text-navy-900">
                  Import Products CSV / Hardik MRP Price List
                </h2>
                <p className="text-xs text-slate-500">
                  Auto-detects both standard product CSVs and your SS 316L / Titanium MRP Price
                  List.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleImportCsv} className="p-6 space-y-4">
              {modalError && (
                <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">
                  {modalError}
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Default HSN/SAC (for implants)
                  </label>
                  <input
                    value={importHsn}
                    onChange={(e) => setImportHsn(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Default GST Rate (%)
                  </label>
                  <select
                    value={importGst}
                    onChange={(e) => setImportGst(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    {gstRates.map((r) => (
                      <option key={r} value={String(r)}>
                        {r}% GST
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600">
                  Upload .CSV File
                </label>
                <input
                  type="file"
                  accept=".csv,text/csv"
                  onChange={handleCsvFile}
                  className="mt-1.5 block w-full text-sm text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-navy-100 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-navy-900 hover:file:bg-navy-200"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600">
                  Or Paste CSV Content Directly
                </label>
                <textarea
                  rows={6}
                  required
                  value={csvText}
                  onChange={(e) => setCsvText(e.target.value)}
                  placeholder="Paste CSV rows here (SS 316L Code No, Titanium Code No, Discription, SS 316L Price, Titanium Price)..."
                  className="mt-1 w-full rounded-lg border border-slate-300 p-3 font-mono text-xs"
                />
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={updateExistingPrices}
                  onChange={(e) => setUpdateExistingPrices(e.target.checked)}
                />
                Update selling prices if a part number already exists (historical invoices remain
                untouched)
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setImportOpen(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={importing || !csvText.trim()}
                  className="inline-flex items-center gap-2 rounded-lg bg-navy-900 px-4 py-2 text-sm font-semibold text-white hover:bg-navy-800 disabled:opacity-60"
                >
                  {importing && <Loader2 className="h-4 w-4 animate-spin" />}
                  {importing ? 'Importing Products...' : 'Run Import'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      <ConfirmDialog
        open={Boolean(confirmDelete)}
        title="Delete Product?"
        description={
          confirmDelete
            ? `Permanently delete "${confirmDelete.name}" (${confirmDelete.partNumber})? If it has invoice or stock history, you will be prompted to safely archive it instead.`
            : ''
        }
        confirmLabel="Delete Product"
        onConfirm={() => confirmDelete && void executeDeleteProduct(confirmDelete)}
        onCancel={() => setConfirmDelete(null)}
      />

      <ConfirmDialog
        open={Boolean(confirmArchive)}
        title="Archive Product Instead?"
        description={
          confirmArchive
            ? `${confirmArchive.reason} Archiving hides it from new bills while preserving all historical GST invoices and stock records.`
            : ''
        }
        confirmLabel="Archive Product"
        tone="warning"
        onConfirm={() => confirmArchive && void executeArchiveProduct(confirmArchive.product)}
        onCancel={() => setConfirmArchive(null)}
      />
    </div>
  );
}
