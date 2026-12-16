import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Plus,
  Search,
  Eye,
  Pencil,
  Copy,
  FileText,
  Loader2,
  AlertCircle,
} from 'lucide-react';
import { apiRequest } from '@/lib/api';
import { formatDateIN, formatINR } from '@/lib/format';

interface InvoiceListRow {
  id: string;
  invoiceNumber: string;
  invoiceType: string;
  status: string;
  paymentStatus: string;
  effectivePaymentStatus: string;
  invoiceDate: string;
  dueDate: string | null;
  buyerName: string;
  hospitalName: string | null;
  doctorName: string | null;
  taxType: string;
  grandTotal: string;
  paidAmount: string;
  balanceDue: string;
}

export function InvoicesPage() {
  const navigate = useNavigate();
  const [invoices, setInvoices] = useState<InvoiceListRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [paymentFilter, setPaymentFilter] = useState('');
  const [error, setError] = useState<string | null>(null);

  async function fetchInvoices() {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      if (statusFilter) params.set('status', statusFilter);
      if (paymentFilter) params.set('paymentStatus', paymentFilter);
      const res = await apiRequest<{ invoices: InvoiceListRow[] }>(
        `/api/invoices?${params.toString()}`
      );
      setInvoices(res.invoices);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load invoices.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const t = setTimeout(() => void fetchInvoices(), 250);
    return () => clearTimeout(t);
  }, [search, statusFilter, paymentFilter]);

  async function handleDuplicate(id: string) {
    try {
      const res = await apiRequest<{ invoice: { id: string } }>(`/api/invoices/${id}/duplicate`, {
        method: 'POST',
      });
      navigate(`/billing/edit/${res.invoice.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to duplicate invoice.');
    }
  }

  function paymentBadge(status: string) {
    const styles: Record<string, string> = {
      PAID: 'bg-emerald-50 text-emerald-700',
      PARTIALLY_PAID: 'bg-amber-50 text-amber-700',
      UNPAID: 'bg-slate-100 text-slate-700',
      OVERDUE: 'bg-red-50 text-red-700',
    };
    return (
      <span
        className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${
          styles[status] || 'bg-slate-100 text-slate-700'
        }`}
      >
        {status.replace('_', ' ')}
      </span>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-navy-900">All GST Invoices</h1>
          <p className="mt-1 text-sm text-slate-600">
            View, print A4 GST PDFs, duplicate, manage drafts, and monitor payment status.
          </p>
        </div>
        <Link
          to="/billing/new"
          className="inline-flex items-center gap-2 rounded-lg bg-navy-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-navy-800"
        >
          <Plus className="h-4 w-4" />
          New GST Bill
        </Link>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="grid gap-3 border-b border-slate-200 p-4 md:grid-cols-12">
          <div className="relative md:col-span-6">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search invoice number, buyer, hospital, doctor, or GSTIN..."
              className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-sm outline-none focus:border-navy-700"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm md:col-span-3"
          >
            <option value="">All Invoice Statuses</option>
            <option value="FINALIZED">Finalized</option>
            <option value="DRAFT">Draft</option>
            <option value="CANCELLED">Cancelled</option>
          </select>
          <select
            value={paymentFilter}
            onChange={(e) => setPaymentFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm md:col-span-3"
          >
            <option value="">All Payment Statuses</option>
            <option value="UNPAID">Unpaid</option>
            <option value="PARTIALLY_PAID">Partially Paid</option>
            <option value="OVERDUE">Overdue</option>
            <option value="PAID">Paid</option>
          </select>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-600">
              <tr>
                <th className="px-4 py-3">Invoice No. / Date</th>
                <th className="px-4 py-3">Buyer / Hospital</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Payment</th>
                <th className="px-4 py-3 text-right">Grand Total</th>
                <th className="px-4 py-3 text-right">Balance Due</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center">
                    <Loader2 className="mx-auto h-5 w-5 animate-spin text-navy-900" />
                  </td>
                </tr>
              ) : invoices.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-12 text-center">
                    <FileText className="mx-auto h-8 w-8 text-slate-300" />
                    <p className="mt-2 text-sm font-medium text-slate-600">No invoices yet</p>
                    <p className="text-xs text-slate-400">
                      Click &ldquo;New GST Bill&rdquo; to issue your first SIRI ENTERPRISES tax
                      invoice.
                    </p>
                  </td>
                </tr>
              ) : (
                invoices.map((inv) => (
                  <tr key={inv.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <Link
                        to={`/invoices/${inv.id}`}
                        className="font-mono font-semibold text-navy-900 hover:underline"
                      >
                        {inv.invoiceNumber}
                      </Link>
                      <div className="text-xs text-slate-500">
                        {formatDateIN(inv.invoiceDate)}
                        {inv.invoiceType === 'CREDIT_NOTE' && (
                          <span className="ml-1.5 rounded bg-purple-50 px-1.5 py-0.5 text-[10px] font-semibold text-purple-700">
                            CREDIT NOTE
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900">{inv.buyerName}</div>
                      <div className="text-xs text-slate-500">
                        {[inv.hospitalName, inv.doctorName].filter(Boolean).join(' • ') || '—'}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          inv.status === 'FINALIZED'
                            ? 'bg-navy-100 text-navy-900'
                            : inv.status === 'DRAFT'
                              ? 'bg-amber-50 text-amber-700'
                              : 'bg-red-50 text-red-700 line-through'
                        }`}
                      >
                        {inv.status}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      {inv.status === 'CANCELLED'
                        ? '—'
                        : paymentBadge(inv.effectivePaymentStatus)}
                    </td>
                    <td className="px-4 py-3 text-right font-semibold text-slate-900">
                      {formatINR(inv.grandTotal)}
                    </td>
                    <td className="px-4 py-3 text-right font-semibold text-red-700">
                      {inv.status === 'CANCELLED' ? '₹0.00' : formatINR(inv.balanceDue)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <Link
                          to={`/invoices/${inv.id}`}
                          className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-navy-900"
                          title="View / Print A4 PDF"
                        >
                          <Eye className="h-4 w-4" />
                        </Link>
                        {inv.status === 'DRAFT' && (
                          <Link
                            to={`/billing/edit/${inv.id}`}
                            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-navy-900"
                            title="Edit Draft"
                          >
                            <Pencil className="h-4 w-4" />
                          </Link>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleDuplicate(inv.id)}
                          className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-navy-900"
                          title="Duplicate as new Draft"
                        >
                          <Copy className="h-4 w-4" />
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
    </div>
  );
}
