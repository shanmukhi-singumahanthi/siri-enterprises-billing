import { useEffect, useState, type FormEvent } from 'react';
import {
  Plus,
  Search,
  Download,
  Pencil,
  Trash2,
  Eye,
  X,
  Building2,
  Phone,
  Stethoscope,
  Loader2,
  AlertCircle,
  Power,
} from 'lucide-react';
import { apiRequest } from '@/lib/api';
import { formatDateIN, formatINR } from '@/lib/format';
import { INDIAN_STATES } from '@shared/types';
import { ConfirmDialog } from '@/components/ConfirmDialog';

interface CustomerRow {
  id: string;
  customerName: string;
  hospitalName: string | null;
  doctorName: string | null;
  contactPerson: string | null;
  mobileNumber: string | null;
  email: string | null;
  billingAddress: string | null;
  shippingAddress: string | null;
  gstin: string | null;
  state: string;
  stateCode: string;
  openingBalance: string;
  outstandingBalance: string;
  notes: string | null;
  isActive: boolean;
  invoiceCount: number;
  totalPurchases: string;
  totalPaid: string;
}

interface CustomerProfileResponse {
  customer: CustomerRow;
  invoices: Array<{
    id: string;
    invoiceNumber: string;
    invoiceDate: string;
    status: string;
    paymentStatus: string;
    grandTotal: string;
    balanceDue: string;
  }>;
  payments: Array<{
    id: string;
    receiptNumber: string;
    paymentDate: string;
    paymentMethod: string;
    amount: string;
    referenceNumber: string | null;
  }>;
  stats: {
    invoiceCount: number;
    totalBilled: string;
    totalPaid: string;
    outstandingBalance: string;
  };
}

const EMPTY_FORM = {
  customerName: '',
  hospitalName: '',
  doctorName: '',
  contactPerson: '',
  mobileNumber: '',
  email: '',
  billingAddress: '',
  shippingAddress: '',
  sameAsBilling: true,
  gstin: '',
  state: 'Andhra Pradesh',
  stateCode: '37',
  openingBalance: '0',
  notes: '',
};

export function CustomersPage() {
  const [customers, setCustomers] = useState<CustomerRow[]>([]);
  const [summary, setSummary] = useState({
    totalCustomers: 0,
    customersWithDue: 0,
    totalOutstanding: '0.00',
  });
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [onlyOutstanding, setOnlyOutstanding] = useState(false);
  const [includeInactive, setIncludeInactive] = useState(false);
  const [sortOption, setSortOption] = useState('customerName:asc');
  const [confirmDelete, setConfirmDelete] = useState<CustomerRow | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [profile, setProfile] = useState<CustomerProfileResponse | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(false);

  async function fetchCustomers() {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      if (onlyOutstanding) params.set('onlyOutstanding', 'true');
      if (includeInactive) params.set('includeInactive', 'true');
      const [sortBy, sortDir] = sortOption.split(':');
      if (sortBy) params.set('sortBy', sortBy);
      if (sortDir) params.set('sortDir', sortDir);
      const res = await apiRequest<{
        customers: CustomerRow[];
        summary: typeof summary;
      }>(`/api/customers?${params.toString()}`);
      setCustomers(res.customers);
      setSummary(res.summary);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load customers.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const t = setTimeout(() => void fetchCustomers(), 250);
    return () => clearTimeout(t);
  }, [search, onlyOutstanding, includeInactive, sortOption]);

  function openAdd() {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setError(null);
    setModalOpen(true);
  }

  function openEdit(c: CustomerRow) {
    setEditingId(c.id);
    setForm({
      customerName: c.customerName,
      hospitalName: c.hospitalName || '',
      doctorName: c.doctorName || '',
      contactPerson: c.contactPerson || '',
      mobileNumber: c.mobileNumber || '',
      email: c.email || '',
      billingAddress: c.billingAddress || '',
      shippingAddress: c.shippingAddress || '',
      sameAsBilling: !c.shippingAddress || c.shippingAddress === c.billingAddress,
      gstin: c.gstin || '',
      state: c.state,
      stateCode: c.stateCode,
      openingBalance: c.openingBalance,
      notes: c.notes || '',
    });
    setError(null);
    setModalOpen(true);
  }

  async function openProfile(id: string) {
    setLoadingProfile(true);
    setProfile(null);
    try {
      const res = await apiRequest<CustomerProfileResponse>(`/api/customers/${id}`);
      setProfile(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load customer profile.');
    } finally {
      setLoadingProfile(false);
    }
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const payload = {
        customerName: form.customerName,
        hospitalName: form.hospitalName || null,
        doctorName: form.doctorName || null,
        contactPerson: form.contactPerson || null,
        mobileNumber: form.mobileNumber || null,
        email: form.email || null,
        billingAddress: form.billingAddress || null,
        shippingAddress: form.sameAsBilling ? form.billingAddress || null : form.shippingAddress || null,
        gstin: form.gstin || null,
        state: form.state,
        stateCode: form.stateCode,
        openingBalance: Number(form.openingBalance || 0),
        notes: form.notes || null,
      };
      if (editingId) {
        await apiRequest(`/api/customers/${editingId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      } else {
        await apiRequest('/api/customers', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      }
      setModalOpen(false);
      await fetchCustomers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save customer.');
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleActive(c: CustomerRow) {
    setError(null);
    try {
      await apiRequest(`/api/customers/${c.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !c.isActive }),
      });
      await fetchCustomers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update customer status.');
    }
  }

  async function executeDelete(c: CustomerRow) {
    setError(null);
    try {
      await apiRequest(`/api/customers/${c.id}`, { method: 'DELETE' });
      setConfirmDelete(null);
      await fetchCustomers();
    } catch (err) {
      setConfirmDelete(null);
      setError(err instanceof Error ? err.message : 'Unable to delete customer.');
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-navy-900">Hospitals, Doctors &amp; Customers</h1>
          <p className="mt-1 text-sm text-slate-600">
            Manage hospital accounts, orthopaedic surgeons, GSTINs, billing history, and outstanding
            balances.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <a
            href="/api/customers/export"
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
            Add Customer
          </button>
        </div>
      </div>

      {/* Summary Strip */}
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <p className="text-xs font-semibold uppercase text-slate-500">Total Customers</p>
          <p className="mt-1 text-2xl font-bold text-navy-900">{summary.totalCustomers}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <p className="text-xs font-semibold uppercase text-slate-500">Accounts with Dues</p>
          <p className="mt-1 text-2xl font-bold text-amber-700">{summary.customersWithDue}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <p className="text-xs font-semibold uppercase text-slate-500">Total Outstanding</p>
          <p className="mt-1 text-2xl font-bold text-red-700">
            {formatINR(summary.totalOutstanding)}
          </p>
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
              placeholder="Search customer, hospital, doctor, phone, or GSTIN..."
              className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-sm outline-none focus:border-navy-700"
            />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <select
              value={sortOption}
              onChange={(e) => setSortOption(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
            >
              <option value="customerName:asc">Name (A–Z)</option>
              <option value="customerName:desc">Name (Z–A)</option>
              <option value="outstandingBalance:desc">Highest Due First</option>
              <option value="createdAt:desc">Newest Added</option>
            </select>
            <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={onlyOutstanding}
                onChange={(e) => setOnlyOutstanding(e.target.checked)}
                className="rounded border-slate-300 text-navy-900"
              />
              Outstanding only
            </label>
            <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={includeInactive}
                onChange={(e) => setIncludeInactive(e.target.checked)}
                className="rounded border-slate-300 text-navy-900"
              />
              Show Inactive
            </label>
          </div>
        </div>

        {/* Mobile Cards */}
        <div className="divide-y divide-slate-100 md:hidden">
          {loading ? (
            <div className="p-8 text-center">
              <Loader2 className="mx-auto h-5 w-5 animate-spin text-navy-900" />
            </div>
          ) : customers.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">No customers found</div>
          ) : (
            customers.map((c) => {
              const due = Number(c.outstandingBalance || 0);
              return (
                <div key={c.id} className={`p-4 space-y-2.5 ${!c.isActive ? 'bg-slate-50 opacity-75' : ''}`}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-navy-900">{c.customerName}</div>
                      {c.hospitalName && <div className="text-xs text-slate-600">{c.hospitalName}</div>}
                      {c.doctorName && <div className="text-xs text-slate-500">Dr. {c.doctorName}</div>}
                    </div>
                    <div className="text-right shrink-0">
                      <div className={`text-sm font-bold ${due > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                        {formatINR(due)}
                      </div>
                      <div className="text-[11px] text-slate-400">Due</div>
                    </div>
                  </div>
                  <div className="flex flex-wrap justify-between gap-2 text-xs text-slate-600">
                    <span>{c.mobileNumber || 'No phone'} • {c.state} ({c.stateCode})</span>
                    <span>Billed: <strong>{formatINR(c.totalPurchases)}</strong></span>
                  </div>
                  <div className="grid grid-cols-4 gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => void openProfile(c.id)}
                      className="min-h-[38px] rounded-lg border border-slate-200 text-xs font-semibold text-slate-700"
                    >
                      History
                    </button>
                    <button
                      type="button"
                      onClick={() => openEdit(c)}
                      className="min-h-[38px] rounded-lg border border-slate-200 text-xs font-semibold text-navy-900"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleToggleActive(c)}
                      className="min-h-[38px] rounded-lg border border-slate-200 text-xs font-semibold text-slate-700"
                    >
                      {c.isActive ? 'Disable' : 'Enable'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(c)}
                      className="min-h-[38px] rounded-lg border border-red-200 text-xs font-semibold text-red-600"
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
                <th className="px-4 py-3">Customer / Hospital</th>
                <th className="px-4 py-3">Doctor &amp; Contact</th>
                <th className="px-4 py-3">GSTIN / State</th>
                <th className="px-4 py-3 text-right">Total Purchases</th>
                <th className="px-4 py-3 text-right">Outstanding</th>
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
              ) : customers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-12 text-center">
                    <Building2 className="mx-auto h-8 w-8 text-slate-300" />
                    <p className="mt-2 text-sm font-medium text-slate-600">No customers found</p>
                    <p className="text-xs text-slate-400">
                      Add hospitals, clinics, or doctors here—or create them directly while billing.
                    </p>
                  </td>
                </tr>
              ) : (
                customers.map((c) => {
                  const due = Number(c.outstandingBalance || 0);
                  return (
                    <tr key={c.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-navy-900">{c.customerName}</div>
                        {c.hospitalName && (
                          <div className="text-xs text-slate-600">{c.hospitalName}</div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700">
                        {c.doctorName && (
                          <div className="flex items-center gap-1 font-medium text-slate-800">
                            <Stethoscope className="h-3 w-3 text-navy-700" /> {c.doctorName}
                          </div>
                        )}
                        {c.mobileNumber && (
                          <div className="mt-0.5 flex items-center gap-1 text-slate-600">
                            <Phone className="h-3 w-3" /> {c.mobileNumber}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <div className="font-mono text-slate-800">{c.gstin || 'Unregistered'}</div>
                        <div className="text-slate-500">
                          {c.state} ({c.stateCode})
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="font-medium text-slate-900">
                          {formatINR(c.totalPurchases)}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {c.invoiceCount} invoice{c.invoiceCount === 1 ? '' : 's'}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <span
                          className={`font-semibold ${due > 0 ? 'text-red-700' : 'text-emerald-700'}`}
                        >
                          {formatINR(due)}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void openProfile(c.id)}
                            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-navy-900"
                            title="View customer profile"
                          >
                            <Eye className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEdit(c)}
                            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-navy-900"
                            title="Edit customer"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleToggleActive(c)}
                            className={`rounded-lg p-1.5 ${
                              c.isActive
                                ? 'text-slate-500 hover:bg-amber-50 hover:text-amber-700'
                                : 'text-emerald-600 hover:bg-emerald-50'
                            }`}
                            title={c.isActive ? 'Deactivate customer' : 'Activate customer'}
                          >
                            <Power className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDelete(c)}
                            className="rounded-lg p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-600"
                            title="Delete customer"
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
      </div>

      {/* Add / Edit Customer Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl bg-white shadow-xl">
            <div className="sticky top-0 flex items-center justify-between border-b border-slate-200 bg-white px-6 py-4">
              <h2 className="text-lg font-bold text-navy-900">
                {editingId ? 'Edit Customer' : 'Add New Customer'}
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
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Customer / Buyer Name *
                  </label>
                  <input
                    required
                    value={form.customerName}
                    onChange={(e) => setForm({ ...form, customerName: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Hospital / Clinic Name
                  </label>
                  <input
                    value={form.hospitalName}
                    onChange={(e) => setForm({ ...form, hospitalName: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Doctor Name
                  </label>
                  <input
                    value={form.doctorName}
                    onChange={(e) => setForm({ ...form, doctorName: e.target.value })}
                    placeholder="e.g. Dr. K. Srinivas"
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
                    Mobile Number
                  </label>
                  <input
                    value={form.mobileNumber}
                    onChange={(e) => setForm({ ...form, mobileNumber: e.target.value })}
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
                    GSTIN (Optional)
                  </label>
                  <input
                    maxLength={15}
                    value={form.gstin}
                    onChange={(e) => setForm({ ...form, gstin: e.target.value.toUpperCase() })}
                    placeholder="15-character GSTIN"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm uppercase"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    State &amp; State Code *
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
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Opening Balance (₹)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    value={form.openingBalance}
                    onChange={(e) => setForm({ ...form, openingBalance: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Billing Address
                  </label>
                  <textarea
                    rows={2}
                    value={form.billingAddress}
                    onChange={(e) => setForm({ ...form, billingAddress: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700">
                    <input
                      type="checkbox"
                      checked={form.sameAsBilling}
                      onChange={(e) => setForm({ ...form, sameAsBilling: e.target.checked })}
                    />
                    Shipping address same as billing address
                  </label>
                  {!form.sameAsBilling && (
                    <textarea
                      rows={2}
                      value={form.shippingAddress}
                      onChange={(e) => setForm({ ...form, shippingAddress: e.target.value })}
                      placeholder="Enter shipping address"
                      className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  )}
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
                  {editingId ? 'Save Changes' : 'Create Customer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Customer Profile Drawer */}
      {(profile || loadingProfile) && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/50">
          <div className="h-full w-full max-w-2xl overflow-y-auto bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between border-b border-slate-200 pb-4">
              <div>
                <h2 className="text-lg font-bold text-navy-900">
                  {profile?.customer.customerName || 'Loading profile...'}
                </h2>
                {profile?.customer.hospitalName && (
                  <p className="text-sm text-slate-600">{profile.customer.hospitalName}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setProfile(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {loadingProfile ? (
              <div className="py-16 text-center">
                <Loader2 className="mx-auto h-6 w-6 animate-spin text-navy-900" />
              </div>
            ) : (
              profile && (
                <div className="mt-5 space-y-6">
                  <div className="grid grid-cols-3 gap-3">
                    <div className="rounded-lg border border-slate-200 p-3">
                      <p className="text-[11px] font-semibold uppercase text-slate-500">
                        Total Purchases
                      </p>
                      <p className="mt-1 text-base font-bold text-navy-900">
                        {formatINR(profile.stats.totalBilled)}
                      </p>
                    </div>
                    <div className="rounded-lg border border-slate-200 p-3">
                      <p className="text-[11px] font-semibold uppercase text-slate-500">
                        Total Paid
                      </p>
                      <p className="mt-1 text-base font-bold text-emerald-700">
                        {formatINR(profile.stats.totalPaid)}
                      </p>
                    </div>
                    <div className="rounded-lg border border-slate-200 p-3">
                      <p className="text-[11px] font-semibold uppercase text-slate-500">
                        Outstanding
                      </p>
                      <p className="mt-1 text-base font-bold text-red-700">
                        {formatINR(profile.stats.outstandingBalance)}
                      </p>
                    </div>
                  </div>

                  <div className="rounded-lg bg-slate-50 p-4 text-xs text-slate-700 space-y-1">
                    {profile.customer.doctorName && (
                      <p>
                        <strong>Doctor:</strong> {profile.customer.doctorName}
                      </p>
                    )}
                    <p>
                      <strong>Phone:</strong> {profile.customer.mobileNumber || '—'} &middot;{' '}
                      <strong>Email:</strong> {profile.customer.email || '—'}
                    </p>
                    <p>
                      <strong>GSTIN:</strong> {profile.customer.gstin || 'Unregistered'} &middot;{' '}
                      <strong>State:</strong> {profile.customer.state} ({profile.customer.stateCode}
                      )
                    </p>
                    {profile.customer.billingAddress && (
                      <p>
                        <strong>Billing Address:</strong> {profile.customer.billingAddress}
                      </p>
                    )}
                  </div>

                  <div>
                    <h3 className="text-sm font-semibold text-navy-900">
                      Invoices ({profile.invoices.length})
                    </h3>
                    {profile.invoices.length === 0 ? (
                      <p className="mt-2 text-xs text-slate-500">No invoices yet.</p>
                    ) : (
                      <div className="mt-2 divide-y divide-slate-100 rounded-lg border border-slate-200 text-xs">
                        {profile.invoices.map((inv) => (
                          <div
                            key={inv.id}
                            className="flex items-center justify-between px-3 py-2.5"
                          >
                            <div>
                              <span className="font-mono font-semibold text-navy-900">
                                {inv.invoiceNumber}
                              </span>
                              <span className="ml-2 text-slate-500">
                                {formatDateIN(inv.invoiceDate)}
                              </span>
                            </div>
                            <div className="text-right">
                              <span className="font-semibold text-slate-900">
                                {formatINR(inv.grandTotal)}
                              </span>
                              <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold">
                                {inv.paymentStatus}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div>
                    <h3 className="text-sm font-semibold text-navy-900">
                      Payment History ({profile.payments.length})
                    </h3>
                    {profile.payments.length === 0 ? (
                      <p className="mt-2 text-xs text-slate-500">No payments recorded yet.</p>
                    ) : (
                      <div className="mt-2 divide-y divide-slate-100 rounded-lg border border-slate-200 text-xs">
                        {profile.payments.map((pay) => (
                          <div
                            key={pay.id}
                            className="flex items-center justify-between px-3 py-2.5"
                          >
                            <div>
                              <span className="font-mono font-semibold text-navy-900">
                                {pay.receiptNumber}
                              </span>
                              <span className="ml-2 text-slate-500">
                                {formatDateIN(pay.paymentDate)} &middot; {pay.paymentMethod}
                              </span>
                            </div>
                            <span className="font-semibold text-emerald-700">
                              {formatINR(pay.amount)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )
            )}
          </div>
        </div>
      )}
      <ConfirmDialog
        open={Boolean(confirmDelete)}
        title="Delete Customer?"
        description={
          confirmDelete
            ? `Permanently delete "${confirmDelete.customerName}"? Customers with invoices or payments cannot be deleted (use Disable instead to preserve history).`
            : ''
        }
        confirmLabel="Delete Customer"
        onConfirm={() => confirmDelete && void executeDelete(confirmDelete)}
        onCancel={() => setConfirmDelete(null)}
      />
    </div>
  );
}
