import { useEffect, useState, type FormEvent } from 'react';
import {
  Plus,
  Search,
  Pencil,
  Trash2,
  X,
  Truck,
  Phone,
  Mail,
  Loader2,
  AlertCircle,
  Download,
  Power,
} from 'lucide-react';
import { apiRequest } from '@/lib/api';
import { downloadUrl, formatINR } from '@/lib/format';
import { INDIAN_STATES } from '@shared/types';
import { ConfirmDialog } from '@/components/ConfirmDialog';

interface SupplierRow {
  id: string;
  name: string;
  contactPerson: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  state: string | null;
  stateCode: string | null;
  gstin: string | null;
  notes: string | null;
  isActive: boolean;
  purchaseCount: number;
  totalPurchased: string;
}

const EMPTY_FORM = {
  name: '',
  contactPerson: '',
  phone: '',
  email: '',
  address: '',
  state: 'Andhra Pradesh',
  stateCode: '37',
  gstin: '',
  notes: '',
};

export function SuppliersPage() {
  const [suppliers, setSuppliers] = useState<SupplierRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [sortOption, setSortOption] = useState('name:asc');
  const [includeInactive, setIncludeInactive] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<SupplierRow | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function fetchSuppliers(q = search) {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set('search', q.trim());
      if (includeInactive) params.set('includeInactive', 'true');
      const [sortBy, sortDir] = sortOption.split(':');
      if (sortBy) params.set('sortBy', sortBy);
      if (sortDir) params.set('sortDir', sortDir);
      const res = await apiRequest<{ suppliers: SupplierRow[] }>(`/api/suppliers?${params.toString()}`);
      setSuppliers(res.suppliers);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load suppliers.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const timer = setTimeout(() => void fetchSuppliers(search), 250);
    return () => clearTimeout(timer);
  }, [search, sortOption, includeInactive]);

  function openAdd() {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setError(null);
    setModalOpen(true);
  }

  function openEdit(s: SupplierRow) {
    setEditingId(s.id);
    setForm({
      name: s.name,
      contactPerson: s.contactPerson || '',
      phone: s.phone || '',
      email: s.email || '',
      address: s.address || '',
      state: s.state || 'Andhra Pradesh',
      stateCode: s.stateCode || '37',
      gstin: s.gstin || '',
      notes: s.notes || '',
    });
    setError(null);
    setModalOpen(true);
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (editingId) {
        await apiRequest(`/api/suppliers/${editingId}`, {
          method: 'PUT',
          body: JSON.stringify(form),
        });
      } else {
        await apiRequest('/api/suppliers', {
          method: 'POST',
          body: JSON.stringify(form),
        });
      }
      setModalOpen(false);
      await fetchSuppliers(search);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save supplier.');
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleActive(s: SupplierRow) {
    setError(null);
    try {
      await apiRequest(`/api/suppliers/${s.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !s.isActive }),
      });
      await fetchSuppliers(search);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update supplier status.');
    }
  }

  async function executeDelete(s: SupplierRow) {
    setError(null);
    try {
      await apiRequest(`/api/suppliers/${s.id}`, { method: 'DELETE' });
      setConfirmDelete(null);
      await fetchSuppliers(search);
    } catch (err) {
      setConfirmDelete(null);
      setError(err instanceof Error ? err.message : 'Unable to delete supplier.');
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-navy-900">Suppliers Directory</h1>
          <p className="mt-1 text-sm text-slate-600">
            Manage orthopaedic implant &amp; surgical instrument manufacturers and distributors.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => downloadUrl('/api/suppliers/export', 'siri-suppliers.csv')}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-4 w-4" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={openAdd}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-navy-900 px-4 py-2 text-sm font-semibold text-white hover:bg-navy-800"
          >
            <Plus className="h-4 w-4" />
            Add Supplier
          </button>
        </div>
      </div>

      {error && !modalOpen && (
        <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-4">
          <div className="relative w-full max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by supplier name, contact, phone, or GSTIN..."
              className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-sm outline-none focus:border-navy-700"
            />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <select
              value={sortOption}
              onChange={(e) => setSortOption(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
            >
              <option value="name:asc">Name (A–Z)</option>
              <option value="name:desc">Name (Z–A)</option>
              <option value="createdAt:desc">Newest First</option>
            </select>
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={includeInactive}
                onChange={(e) => setIncludeInactive(e.target.checked)}
                className="rounded border-slate-300"
              />
              Show Inactive
            </label>
            <span className="text-xs font-medium text-slate-500">
              {suppliers.length} supplier{suppliers.length === 1 ? '' : 's'}
            </span>
          </div>
        </div>

        {/* Mobile Cards */}
        <div className="divide-y divide-slate-100 md:hidden">
          {loading ? (
            <div className="p-8 text-center">
              <Loader2 className="mx-auto h-5 w-5 animate-spin text-navy-900" />
            </div>
          ) : suppliers.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">No suppliers found</div>
          ) : (
            suppliers.map((s) => (
              <div key={s.id} className={`p-4 space-y-2 ${!s.isActive ? 'bg-slate-50 opacity-75' : ''}`}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-semibold text-navy-900">{s.name}</div>
                    {s.contactPerson && <div className="text-xs text-slate-600">{s.contactPerson}</div>}
                  </div>
                  <span className="font-bold text-sm text-slate-900">{formatINR(s.totalPurchased)}</span>
                </div>
                <div className="text-xs text-slate-600 flex flex-wrap gap-3">
                  {s.phone && <span>{s.phone}</span>}
                  {s.gstin && <span className="font-mono">GSTIN: {s.gstin}</span>}
                </div>
                <div className="grid grid-cols-3 gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() => openEdit(s)}
                    className="min-h-[38px] rounded-lg border border-slate-200 text-xs font-semibold text-navy-900"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleToggleActive(s)}
                    className="min-h-[38px] rounded-lg border border-slate-200 text-xs font-semibold text-slate-700"
                  >
                    {s.isActive ? 'Disable' : 'Enable'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(s)}
                    className="min-h-[38px] rounded-lg border border-red-200 text-xs font-semibold text-red-600"
                  >
                    Delete
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-600">
              <tr>
                <th className="px-4 py-3">Supplier Name</th>
                <th className="px-4 py-3">Contact</th>
                <th className="px-4 py-3">GSTIN &amp; State</th>
                <th className="px-4 py-3 text-right">Purchases</th>
                <th className="px-4 py-3 text-right">Total Value</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                    <Loader2 className="mx-auto h-5 w-5 animate-spin text-navy-900" />
                  </td>
                </tr>
              ) : suppliers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-12 text-center">
                    <Truck className="mx-auto h-8 w-8 text-slate-300" />
                    <p className="mt-2 text-sm font-medium text-slate-600">No suppliers found</p>
                    <p className="text-xs text-slate-400">
                      Add your suppliers (e.g. Hardik International Pvt. Ltd.) to record purchases.
                    </p>
                  </td>
                </tr>
              ) : (
                suppliers.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-navy-900">{s.name}</div>
                      {s.address && (
                        <div className="mt-0.5 max-w-xs truncate text-xs text-slate-500">
                          {s.address}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-700">
                      {s.contactPerson && <div className="font-medium">{s.contactPerson}</div>}
                      {s.phone && (
                        <div className="mt-0.5 flex items-center gap-1 text-slate-600">
                          <Phone className="h-3 w-3" /> {s.phone}
                        </div>
                      )}
                      {s.email && (
                        <div className="mt-0.5 flex items-center gap-1 text-slate-500">
                          <Mail className="h-3 w-3" /> {s.email}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <div className="font-mono font-medium text-slate-800">{s.gstin || '—'}</div>
                      <div className="text-slate-500">
                        {s.state} {s.stateCode ? `(${s.stateCode})` : ''}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right font-medium text-slate-700">
                      {s.purchaseCount}
                    </td>
                    <td className="px-4 py-3 text-right font-semibold text-slate-900">
                      {formatINR(s.totalPurchased)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEdit(s)}
                          className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-navy-900"
                          title="Edit supplier"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleToggleActive(s)}
                          className={`rounded-lg p-1.5 ${
                            s.isActive
                              ? 'text-slate-500 hover:bg-amber-50 hover:text-amber-700'
                              : 'text-emerald-600 hover:bg-emerald-50'
                          }`}
                          title={s.isActive ? 'Deactivate supplier' : 'Activate supplier'}
                        >
                          <Power className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(s)}
                          className="rounded-lg p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-600"
                          title="Delete supplier"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Supplier Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-xl rounded-xl bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <h2 className="text-lg font-bold text-navy-900">
                {editingId ? 'Edit Supplier' : 'Add New Supplier'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-6 space-y-4">
              {error && (
                <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">
                  {error}
                </div>
              )}

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Supplier Name *
                  </label>
                  <input
                    required
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="e.g. HARDIK INTERNATIONAL PVT. LTD."
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Contact Person
                  </label>
                  <input
                    value={form.contactPerson}
                    onChange={(e) => setForm({ ...form, contactPerson: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Phone Number
                  </label>
                  <input
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Email
                  </label>
                  <input
                    type="email"
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    GSTIN
                  </label>
                  <input
                    maxLength={15}
                    value={form.gstin}
                    onChange={(e) => setForm({ ...form, gstin: e.target.value.toUpperCase() })}
                    placeholder="15-char GSTIN"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm uppercase"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    State (for Purchase GST)
                  </label>
                  <select
                    value={form.stateCode}
                    onChange={(e) => {
                      const st = INDIAN_STATES.find((s) => s.code === e.target.value);
                      if (st) setForm({ ...form, state: st.name, stateCode: st.code });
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
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Address
                  </label>
                  <textarea
                    rows={2}
                    value={form.address}
                    onChange={(e) => setForm({ ...form, address: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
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
                  {editingId ? 'Save Changes' : 'Create Supplier'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      <ConfirmDialog
        open={Boolean(confirmDelete)}
        title="Delete Supplier?"
        description={
          confirmDelete
            ? `Permanently delete supplier "${confirmDelete.name}"? Suppliers with purchase history cannot be deleted (use Disable instead).`
            : ''
        }
        confirmLabel="Delete Supplier"
        onConfirm={() => confirmDelete && void executeDelete(confirmDelete)}
        onCancel={() => setConfirmDelete(null)}
      />
    </div>
  );
}
