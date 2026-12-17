import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  CreditCard,
  Download,
  Pencil,
  Plus,
  Printer,
  Receipt,
  RotateCcw,
  Search,
  Wallet,
  X,
} from 'lucide-react';
import { api } from '@/lib/api';
import { downloadUrl, formatDateIN, formatINR } from '@/lib/format';
import { useDebounce } from '@/hooks/useDebounce';

interface PaymentAllocation {
  invoiceId: string;
  invoiceNumber: string;
  allocatedAmount: string;
}

interface PaymentItem {
  id: string;
  receiptNumber: string;
  customerId: string;
  customerName: string;
  hospitalName: string | null;
  paymentDate: string;
  amount: string;
  unallocatedAmount: string;
  paymentMethod: string;
  referenceNumber: string | null;
  remarks: string | null;
  status: string;
  allocations: PaymentAllocation[];
}

interface OpenInvoice {
  id: string;
  invoiceNumber: string;
  invoiceDate: string;
  dueDate: string | null;
  customerId: string | null;
  buyerName: string;
  hospitalName: string | null;
  buyerPhone: string | null;
  grandTotal: string;
  paidAmount: string;
  balanceDue: string;
  paymentStatus: string;
  effectivePaymentStatus: 'PAID' | 'PARTIALLY_PAID' | 'UNPAID' | 'OVERDUE';
  daysOverdue: number;
}

interface CustomerBalance {
  id: string;
  customerName: string;
  hospitalName: string | null;
  mobileNumber: string | null;
  openingBalance: string;
  outstandingBalance: string;
}

interface CustomerOption {
  id: string;
  customerName: string;
  hospitalName: string | null;
  outstandingBalance: string;
}

interface ReceiptData {
  payment: PaymentItem & {
    doctorName: string | null;
    mobileNumber: string | null;
    billingAddress: string | null;
    gstin: string | null;
    outstandingBalance: string;
    amountInWords: string;
  };
  allocations: Array<{
    id: string;
    invoiceId: string;
    invoiceNumber: string;
    invoiceDate: string;
    invoiceGrandTotal: string;
    invoiceBalanceDue: string;
    allocatedAmount: string;
  }>;
  company: {
    companyName: string;
    tagline: string;
    addressLine1: string;
    city: string;
    state: string;
    pincode: string;
    phonePrimary: string;
    emailPrimary: string;
    gstin: string;
    msmeNumber: string;
    logoUrl: string | null;
  } | null;
}

const METHOD_LABELS: Record<string, string> = {
  CASH: 'Cash',
  UPI: 'UPI',
  BANK_TRANSFER: 'Bank Transfer',
  CHEQUE: 'Cheque',
  OTHER: 'Other',
};

export function PaymentsPage() {
  const [tab, setTab] = useState<'history' | 'outstanding' | 'customers'>('history');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [paymentsList, setPaymentsList] = useState<PaymentItem[]>([]);
  const [paySummary, setPaySummary] = useState({ count: 0, totalCollected: 0, totalUnallocated: 0 });
  const [openInvoices, setOpenInvoices] = useState<OpenInvoice[]>([]);
  const [customerBalances, setCustomerBalances] = useState<CustomerBalance[]>([]);
  const [outSummary, setOutSummary] = useState({
    openInvoiceCount: 0,
    overdueCount: 0,
    totalInvoiceDue: 0,
    totalOverdueAmount: 0,
    totalCustomerOutstanding: 0,
  });

  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search, 250);
  const [methodFilter, setMethodFilter] = useState('');
  const [onlyOverdue, setOnlyOverdue] = useState(false);

  // Edit Payment Modal (with mandatory audit reason)
  const [editingPayment, setEditingPayment] = useState<PaymentItem | null>(null);
  const [editDate, setEditDate] = useState('');
  const [editAmount, setEditAmount] = useState('');
  const [editMethod, setEditMethod] = useState<'CASH' | 'UPI' | 'BANK_TRANSFER' | 'CHEQUE' | 'OTHER'>('UPI');
  const [editRef, setEditRef] = useState('');
  const [editRemarks, setEditRemarks] = useState('');
  const [editReason, setEditReason] = useState('');

  // Record Payment Modal state
  const [showRecordModal, setShowRecordModal] = useState(false);
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [customerOpenInvoices, setCustomerOpenInvoices] = useState<OpenInvoice[]>([]);
  const [paymentDate, setPaymentDate] = useState(new Date().toISOString().slice(0, 10));
  const [amount, setAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'CASH' | 'UPI' | 'BANK_TRANSFER' | 'CHEQUE' | 'OTHER'>('UPI');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [remarks, setRemarks] = useState('');
  const [allocMap, setAllocMap] = useState<Record<string, string>>({});
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Receipt Modal
  const [receipt, setReceipt] = useState<ReceiptData | null>(null);

  // Reverse Modal
  const [reversingPayment, setReversingPayment] = useState<PaymentItem | null>(null);
  const [reverseReason, setReverseReason] = useState('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (debouncedSearch.trim()) qs.set('search', debouncedSearch.trim());
      if (methodFilter) qs.set('method', methodFilter);

      const [payRes, outRes] = await Promise.all([
        api.get<{
          payments: PaymentItem[];
          summary: { count: number; totalCollected: number; totalUnallocated: number };
        }>(`/api/payments?${qs.toString()}`),
        api.get<{
          invoices: OpenInvoice[];
          customerBalances: CustomerBalance[];
          summary: typeof outSummary;
        }>(`/api/payments/outstanding${onlyOverdue ? '?onlyOverdue=true' : ''}`),
      ]);

      setPaymentsList(payRes.payments);
      setPaySummary(payRes.summary);
      setOpenInvoices(outRes.invoices);
      setCustomerBalances(outRes.customerBalances);
      setOutSummary(outRes.summary);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load payments data.');
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, methodFilter, onlyOverdue]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const openRecordPaymentModal = async (preselectCustomerId?: string, preselectInvoice?: OpenInvoice) => {
    setError(null);
    setIdempotencyKey(`pay-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
    setPaymentDate(new Date().toISOString().slice(0, 10));
    setPaymentMethod('UPI');
    setReferenceNumber('');
    setRemarks('');
    setAllocMap({});
    setAmount(preselectInvoice ? String(Number(preselectInvoice.balanceDue)) : '');

    try {
      const custRes = await api.get<{ customers: CustomerOption[] }>('/api/customers?limit=500');
      setCustomers(custRes.customers);
    } catch {
      setCustomers([]);
    }

    const cid = preselectCustomerId ?? preselectInvoice?.customerId ?? '';
    setSelectedCustomerId(cid);
    setShowRecordModal(true);

    if (cid) {
      await fetchCustomerInvoices(cid, preselectInvoice);
    } else {
      setCustomerOpenInvoices([]);
    }
  };

  const fetchCustomerInvoices = async (cid: string, preselectInvoice?: OpenInvoice) => {
    if (!cid) {
      setCustomerOpenInvoices([]);
      setAllocMap({});
      return;
    }
    try {
      const res = await api.get<{ invoices: OpenInvoice[] }>(
        `/api/payments/outstanding?customerId=${encodeURIComponent(cid)}`
      );
      setCustomerOpenInvoices(res.invoices);
      if (preselectInvoice) {
        setAllocMap({ [preselectInvoice.id]: String(Number(preselectInvoice.balanceDue)) });
      } else {
        setAllocMap({});
      }
    } catch {
      setCustomerOpenInvoices([]);
    }
  };

  const handleCustomerChange = async (cid: string) => {
    setSelectedCustomerId(cid);
    await fetchCustomerInvoices(cid);
  };

  const autoAllocateFifo = () => {
    let remaining = Number(amount || 0);
    if (remaining <= 0) return;
    const next: Record<string, string> = {};
    for (const inv of customerOpenInvoices) {
      if (remaining <= 0.009) break;
      const due = Number(inv.balanceDue);
      const take = Math.min(remaining, due);
      next[inv.id] = take.toFixed(2);
      remaining = Math.max(0, remaining - take);
    }
    setAllocMap(next);
  };

  const totalAllocated = Object.values(allocMap).reduce((s, v) => s + (Number(v) || 0), 0);
  const enteredAmount = Number(amount || 0);
  const unallocatedPreview = Math.max(0, enteredAmount - totalAllocated);

  const handleSubmitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCustomerId) {
      setError('Please select a customer.');
      return;
    }
    if (enteredAmount <= 0) {
      setError('Please enter a valid payment amount greater than 0.');
      return;
    }
    if (totalAllocated - enteredAmount > 0.01) {
      setError('Total allocated across invoices cannot exceed the payment amount.');
      return;
    }

    const allocations = Object.entries(allocMap)
      .filter(([, v]) => Number(v) > 0)
      .map(([invoiceId, v]) => ({ invoiceId, amount: Number(v) }));

    setSubmitting(true);
    setError(null);
    try {
      const res = await api.post<{ message: string; payment: { id: string } }>('/api/payments', {
        customerId: selectedCustomerId,
        paymentDate,
        amount: enteredAmount,
        paymentMethod,
        referenceNumber: referenceNumber.trim() || undefined,
        remarks: remarks.trim() || undefined,
        idempotencyKey,
        allocations,
      });
      setShowRecordModal(false);
      setToast(res.message);
      setTimeout(() => setToast(null), 4000);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record payment.');
    } finally {
      setSubmitting(false);
    }
  };

  const openReceipt = async (paymentId: string) => {
    try {
      const res = await api.get<ReceiptData>(`/api/payments/${paymentId}`);
      setReceipt(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load receipt.');
    }
  };

  const openEditPayment = (p: PaymentItem) => {
    setEditingPayment(p);
    setEditDate(p.paymentDate);
    setEditAmount(String(Number(p.amount)));
    setEditMethod((p.paymentMethod as typeof editMethod) || 'UPI');
    setEditRef(p.referenceNumber ?? '');
    setEditRemarks(p.remarks ?? '');
    setEditReason('');
    setError(null);
  };

  const handleSaveEditPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPayment) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await api.put<{ message: string }>(`/api/payments/${editingPayment.id}`, {
        paymentDate: editDate,
        amount: Number(editAmount),
        paymentMethod: editMethod,
        referenceNumber: editRef.trim() || undefined,
        remarks: editRemarks.trim() || undefined,
        editReason: editReason.trim(),
      });
      setEditingPayment(null);
      setToast(res.message);
      setTimeout(() => setToast(null), 4000);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update payment.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReversePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reversingPayment) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await api.post<{ message: string }>(
        `/api/payments/${reversingPayment.id}/reverse`,
        { reason: reverseReason }
      );
      setReversingPayment(null);
      setReverseReason('');
      setToast(res.message);
      setTimeout(() => setToast(null), 4000);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reverse payment.');
    } finally {
      setSubmitting(false);
    }
  };

  const statusBadge = (st: string) => {
    switch (st) {
      case 'PAID':
        return 'bg-emerald-50 text-emerald-700 border-emerald-200';
      case 'PARTIALLY_PAID':
        return 'bg-amber-50 text-amber-700 border-amber-200';
      case 'OVERDUE':
        return 'bg-red-50 text-red-700 border-red-200';
      default:
        return 'bg-slate-100 text-slate-700 border-slate-200';
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 no-print">
        <div>
          <h1 className="text-2xl font-bold text-[#0F2744]">Payments & Outstanding Balances</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Record Cash, UPI, Bank Transfer, or Cheque collections, allocate across multiple invoices, and issue receipts.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => downloadUrl('/api/payments/export', 'siri-payments.csv')}
            className="inline-flex min-h-[42px] items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Download className="w-4 h-4" />
            Export CSV
          </button>
          <button
            onClick={() => void openRecordPaymentModal()}
            className="inline-flex min-h-[42px] items-center gap-2 px-4 py-2 rounded-lg bg-[#0F2744] text-white text-sm font-semibold hover:bg-[#193A63] transition shadow-sm"
          >
            <Plus className="w-4 h-4" />
            Record Payment
          </button>
        </div>
      </div>

      {toast && (
        <div className="no-print flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{toast}</span>
        </div>
      )}
      {error && (
        <div className="no-print flex items-center justify-between rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          <span>{error}</span>
          <button onClick={() => setError(null)} className="text-red-500 hover:text-red-700">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 no-print">
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Total Collected (Filtered)</span>
            <Wallet className="w-4 h-4 text-emerald-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900">{formatINR(paySummary.totalCollected)}</p>
          <p className="mt-1 text-xs text-slate-500">{paySummary.count} completed receipts</p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Total Outstanding Balance</span>
            <CreditCard className="w-4 h-4 text-[#0F2744]" />
          </div>
          <p className="mt-2 text-2xl font-bold text-[#0F2744]">
            {formatINR(outSummary.totalCustomerOutstanding)}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {outSummary.openInvoiceCount} unpaid / partially paid invoices
          </p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Overdue Invoices</span>
            <AlertTriangle className="w-4 h-4 text-red-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-red-600">
            {formatINR(outSummary.totalOverdueAmount)}
          </p>
          <p className="mt-1 text-xs text-slate-500">{outSummary.overdueCount} past due date</p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Unallocated Advances</span>
            <Banknote className="w-4 h-4 text-amber-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900">
            {formatINR(paySummary.totalUnallocated)}
          </p>
          <p className="mt-1 text-xs text-slate-500">On-account customer credits</p>
        </div>
      </div>

      {/* Tabs */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden no-print">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 pt-3">
          <div className="flex gap-1">
            {[
              { id: 'history', label: `Payment History (${paymentsList.length})` },
              { id: 'outstanding', label: `Unpaid & Overdue Invoices (${openInvoices.length})` },
              { id: 'customers', label: `Customer Balances (${customerBalances.length})` },
            ].map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id as typeof tab)}
                className={`px-4 py-2.5 text-sm font-semibold border-b-2 transition ${
                  tab === t.id
                    ? 'border-[#0F2744] text-[#0F2744]'
                    : 'border-transparent text-slate-500 hover:text-slate-700'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {tab === 'history' && (
            <div className="flex flex-wrap items-center gap-2 pb-2">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Receipt #, customer, UTR..."
                  className="pl-9 pr-3 py-1.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F2744]/20"
                />
              </div>
              <select
                value={methodFilter}
                onChange={(e) => setMethodFilter(e.target.value)}
                className="px-3 py-1.5 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="">All Methods</option>
                {Object.entries(METHOD_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
          )}

          {tab === 'outstanding' && (
            <label className="flex items-center gap-2 text-sm text-slate-600 pb-2 cursor-pointer">
              <input
                type="checkbox"
                checked={onlyOverdue}
                onChange={(e) => setOnlyOverdue(e.target.checked)}
                className="rounded border-slate-300"
              />
              Show Overdue Only
            </label>
          )}
        </div>

        {/* Tab 1: Payment History */}
        {tab === 'history' && (
          <>
            {/* Mobile Payment Cards */}
            <div className="divide-y divide-slate-100 md:hidden">
              {loading ? (
                <div className="p-8 text-center text-slate-400">Loading payments...</div>
              ) : paymentsList.length === 0 ? (
                <div className="p-8 text-center text-slate-400">No payments recorded yet.</div>
              ) : (
                paymentsList.map((p) => (
                  <div key={p.id} className="p-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-mono text-sm font-bold text-[#0F2744]">
                          {p.receiptNumber}
                        </div>
                        <div className="text-sm font-semibold text-slate-900">{p.customerName}</div>
                        <div className="text-xs text-slate-500">
                          {formatDateIN(p.paymentDate)} • {METHOD_LABELS[p.paymentMethod] ?? p.paymentMethod}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-base font-bold text-slate-900">{formatINR(p.amount)}</div>
                        <span
                          className={`inline-flex px-2 py-0.5 text-[10px] font-semibold rounded-full border ${
                            p.status === 'COMPLETED'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-red-50 text-red-700 border-red-200'
                          }`}
                        >
                          {p.status}
                        </span>
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5 pt-1">
                      <button
                        onClick={() => void openReceipt(p.id)}
                        className="min-h-[38px] rounded-lg border border-slate-200 text-xs font-semibold text-slate-700"
                      >
                        Receipt
                      </button>
                      {p.status === 'COMPLETED' && (
                        <>
                          <button
                            onClick={() => openEditPayment(p)}
                            className="min-h-[38px] rounded-lg border border-slate-200 text-xs font-semibold text-[#0F2744]"
                          >
                            Edit
                          </button>
                          <button
                            onClick={() => {
                              setReversingPayment(p);
                              setReverseReason('');
                            }}
                            className="min-h-[38px] rounded-lg border border-red-200 text-xs font-semibold text-red-600"
                          >
                            Reverse
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3">Receipt #</th>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Customer / Hospital</th>
                  <th className="px-4 py-3">Method & Ref</th>
                  <th className="px-4 py-3">Allocated Invoices</th>
                  <th className="px-4 py-3 text-right">Amount</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-10 text-center text-slate-400">
                      Loading payments...
                    </td>
                  </tr>
                ) : paymentsList.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-10 text-center text-slate-400">
                      No payments recorded yet. Click "Record Payment" to log your first collection.
                    </td>
                  </tr>
                ) : (
                  paymentsList.map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50/60">
                      <td className="px-4 py-3 font-mono font-semibold text-[#0F2744]">
                        {p.receiptNumber}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-slate-600">
                        {formatDateIN(p.paymentDate)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900">{p.customerName}</div>
                        {p.hospitalName && (
                          <div className="text-xs text-slate-500">{p.hospitalName}</div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span className="inline-block px-2 py-0.5 text-xs font-medium rounded bg-slate-100 text-slate-700">
                          {METHOD_LABELS[p.paymentMethod] ?? p.paymentMethod}
                        </span>
                        {p.referenceNumber && (
                          <div className="text-xs text-slate-500 mt-0.5 font-mono">
                            {p.referenceNumber}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {p.allocations.length > 0 ? (
                          <div className="flex flex-wrap gap-1">
                            {p.allocations.map((a) => (
                              <Link
                                key={a.invoiceId}
                                to={`/invoices/${a.invoiceId}`}
                                className="inline-flex items-center gap-1 px-2 py-0.5 text-xs rounded bg-blue-50 text-blue-700 hover:underline"
                              >
                                {a.invoiceNumber} ({formatINR(a.allocatedAmount)})
                              </Link>
                            ))}
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">On-account / Unallocated</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-semibold text-slate-900 whitespace-nowrap">
                        {formatINR(p.amount)}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex px-2 py-0.5 text-xs font-semibold rounded-full border ${
                            p.status === 'COMPLETED'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-red-50 text-red-700 border-red-200'
                          }`}
                        >
                          {p.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            onClick={() => void openReceipt(p.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded border border-slate-200 text-slate-700 hover:bg-slate-100"
                            title="View / Print Receipt"
                          >
                            <Receipt className="w-3.5 h-3.5" />
                            Receipt
                          </button>
                          {p.status === 'COMPLETED' && (
                            <>
                              <button
                                onClick={() => openEditPayment(p)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded border border-slate-200 text-[#0F2744] hover:bg-slate-100"
                                title="Edit Payment (Audited)"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={() => {
                                  setReversingPayment(p);
                                  setReverseReason('');
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded border border-red-200 text-red-600 hover:bg-red-50"
                                title="Reverse Payment"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          </>
        )}

        {/* Tab 2: Unpaid & Overdue Invoices */}
        {tab === 'outstanding' && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3">Invoice #</th>
                  <th className="px-4 py-3">Invoice Date</th>
                  <th className="px-4 py-3">Due Date</th>
                  <th className="px-4 py-3">Customer / Hospital</th>
                  <th className="px-4 py-3 text-right">Grand Total</th>
                  <th className="px-4 py-3 text-right">Paid</th>
                  <th className="px-4 py-3 text-right">Balance Due</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {openInvoices.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-10 text-center text-slate-400">
                      No unpaid or overdue finalized invoices found.
                    </td>
                  </tr>
                ) : (
                  openInvoices.map((inv) => (
                    <tr key={inv.id} className="hover:bg-slate-50/60">
                      <td className="px-4 py-3 font-mono font-semibold text-[#0F2744]">
                        <Link to={`/invoices/${inv.id}`} className="hover:underline">
                          {inv.invoiceNumber}
                        </Link>
                      </td>
                      <td className="px-4 py-3 text-slate-600">{formatDateIN(inv.invoiceDate)}</td>
                      <td className="px-4 py-3">
                        <div className="text-slate-700">{formatDateIN(inv.dueDate)}</div>
                        {inv.daysOverdue > 0 && (
                          <div className="text-xs font-semibold text-red-600">
                            {inv.daysOverdue} days overdue
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900">{inv.buyerName}</div>
                        {inv.hospitalName && (
                          <div className="text-xs text-slate-500">{inv.hospitalName}</div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right text-slate-700">
                        {formatINR(inv.grandTotal)}
                      </td>
                      <td className="px-4 py-3 text-right text-emerald-700">
                        {formatINR(inv.paidAmount)}
                      </td>
                      <td className="px-4 py-3 text-right font-bold text-red-600">
                        {formatINR(inv.balanceDue)}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex px-2 py-0.5 text-xs font-semibold rounded-full border ${statusBadge(
                            inv.effectivePaymentStatus
                          )}`}
                        >
                          {inv.effectivePaymentStatus.replace('_', ' ')}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        {inv.customerId ? (
                          <button
                            onClick={() => void openRecordPaymentModal(inv.customerId!, inv)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#0F2744] text-white hover:bg-[#193A63]"
                          >
                            Collect
                          </button>
                        ) : (
                          <span className="text-xs text-slate-400">Walk-in</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* Tab 3: Customer Outstanding Balances */}
        {tab === 'customers' && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3">Customer</th>
                  <th className="px-4 py-3">Hospital / Clinic</th>
                  <th className="px-4 py-3">Mobile</th>
                  <th className="px-4 py-3 text-right">Opening Balance</th>
                  <th className="px-4 py-3 text-right">Total Outstanding</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {customerBalances.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-slate-400">
                      All customers are settled with ₹0.00 outstanding balance.
                    </td>
                  </tr>
                ) : (
                  customerBalances.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50/60">
                      <td className="px-4 py-3 font-medium text-slate-900">{c.customerName}</td>
                      <td className="px-4 py-3 text-slate-600">{c.hospitalName || '—'}</td>
                      <td className="px-4 py-3 text-slate-600">{c.mobileNumber || '—'}</td>
                      <td className="px-4 py-3 text-right text-slate-600">
                        {formatINR(c.openingBalance)}
                      </td>
                      <td className="px-4 py-3 text-right font-bold text-red-600">
                        {formatINR(c.outstandingBalance)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          onClick={() => void openRecordPaymentModal(c.id)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#0F2744] text-white hover:bg-[#193A63]"
                        >
                          Record Payment
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Record Payment Modal */}
      {showRecordModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 no-print">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 sticky top-0 bg-white">
              <h2 className="text-lg font-bold text-[#0F2744]">Record Customer Payment</h2>
              <button
                onClick={() => setShowRecordModal(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSubmitPayment} className="p-6 space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Customer / Hospital *
                  </label>
                  <select
                    required
                    value={selectedCustomerId}
                    onChange={(e) => void handleCustomerChange(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">-- Select Customer --</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.customerName}
                        {c.hospitalName ? ` (${c.hospitalName})` : ''} — Bal:{' '}
                        {formatINR(c.outstandingBalance)}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Payment Date *
                  </label>
                  <input
                    type="date"
                    required
                    value={paymentDate}
                    onChange={(e) => setPaymentDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Amount Received (₹) *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="0.00"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-semibold"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Payment Method *
                  </label>
                  <select
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value as typeof paymentMethod)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {Object.entries(METHOD_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Reference / UTR / Cheque #
                  </label>
                  <input
                    type="text"
                    value={referenceNumber}
                    onChange={(e) => setReferenceNumber(e.target.value)}
                    placeholder="UTR / Cheque No / Ref"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Payment Remarks
                  </label>
                  <input
                    type="text"
                    value={remarks}
                    onChange={(e) => setRemarks(e.target.value)}
                    placeholder="Optional notes (e.g., Part payment against OT supplies)"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              {/* Multi-invoice allocation */}
              {selectedCustomerId && (
                <div className="border border-slate-200 rounded-xl p-4 bg-slate-50/70 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-sm font-bold text-[#0F2744]">
                        Allocate Across Open Invoices
                      </h3>
                      <p className="text-xs text-slate-500">
                        Split this payment across one or more unpaid invoices.
                      </p>
                    </div>
                    {customerOpenInvoices.length > 0 && enteredAmount > 0 && (
                      <button
                        type="button"
                        onClick={autoAllocateFifo}
                        className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-50 text-[#0F2744] border border-blue-200 hover:bg-blue-100"
                      >
                        Auto-Allocate Oldest First
                      </button>
                    )}
                  </div>

                  {customerOpenInvoices.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      No open unpaid invoices for this customer — payment will be recorded on account.
                    </p>
                  ) : (
                    <div className="space-y-2 max-h-52 overflow-y-auto pr-1">
                      {customerOpenInvoices.map((inv) => {
                        const val = allocMap[inv.id] ?? '';
                        return (
                          <div
                            key={inv.id}
                            className="flex items-center justify-between gap-3 bg-white border border-slate-200 rounded-lg px-3 py-2"
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-mono font-semibold text-[#0F2744]">
                                {inv.invoiceNumber}
                              </div>
                              <div className="text-xs text-slate-500">
                                {formatDateIN(inv.invoiceDate)} • Due:{' '}
                                <span className="font-semibold text-red-600">
                                  {formatINR(inv.balanceDue)}
                                </span>
                              </div>
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  setAllocMap((prev) => ({
                                    ...prev,
                                    [inv.id]: String(Number(inv.balanceDue)),
                                  }))
                                }
                                className="text-xs text-blue-600 hover:underline whitespace-nowrap"
                              >
                                Full
                              </button>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                max={Number(inv.balanceDue)}
                                value={val}
                                onChange={(e) =>
                                  setAllocMap((prev) => ({ ...prev, [inv.id]: e.target.value }))
                                }
                                placeholder="0.00"
                                className="w-28 px-2.5 py-1 text-sm text-right border border-slate-300 rounded-lg"
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div className="flex flex-wrap justify-between text-xs pt-2 border-t border-slate-200">
                    <span>
                      Allocated: <strong className="text-[#0F2744]">{formatINR(totalAllocated)}</strong>
                    </span>
                    <span>
                      Unallocated / On-Account:{' '}
                      <strong className="text-slate-700">{formatINR(unallocatedPreview)}</strong>
                    </span>
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowRecordModal(false)}
                  className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2 text-sm font-semibold rounded-lg bg-[#0F2744] text-white hover:bg-[#193A63] disabled:opacity-50"
                >
                  {submitting ? 'Saving...' : 'Save Payment & Generate Receipt'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Payment Modal (Audited) */}
      {editingPayment && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 no-print">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-[#0F2744]">
                Edit Payment {editingPayment.receiptNumber}
              </h2>
              <button
                onClick={() => setEditingPayment(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-500">
              All edits are saved with a permanent before/after audit log entry. Customer balances recalculate automatically.
            </p>
            <form onSubmit={handleSaveEditPayment} className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Date *</label>
                  <input
                    type="date"
                    required
                    value={editDate}
                    onChange={(e) => setEditDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Amount (₹) *</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={editAmount}
                    onChange={(e) => setEditAmount(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-semibold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Method *</label>
                  <select
                    value={editMethod}
                    onChange={(e) => setEditMethod(e.target.value as typeof editMethod)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {Object.entries(METHOD_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Reference / UTR #</label>
                  <input
                    type="text"
                    value={editRef}
                    onChange={(e) => setEditRef(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Remarks</label>
                <input
                  type="text"
                  value={editRemarks}
                  onChange={(e) => setEditRemarks(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Audit Reason for Edit *
                </label>
                <input
                  type="text"
                  required
                  minLength={3}
                  value={editReason}
                  onChange={(e) => setEditReason(e.target.value)}
                  placeholder="e.g., Corrected UTR reference number / payment mode"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingPayment(null)}
                  className="min-h-[42px] px-4 py-2 text-sm rounded-lg border border-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="min-h-[42px] px-4 py-2 text-sm font-semibold rounded-lg bg-[#0F2744] text-white hover:bg-[#193A63] disabled:opacity-50"
                >
                  {submitting ? 'Saving...' : 'Save Audited Edit'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reverse Payment Modal */}
      {reversingPayment && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 no-print">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-6 space-y-4">
            <h2 className="text-lg font-bold text-red-700">
              Reverse Receipt {reversingPayment.receiptNumber}?
            </h2>
            <p className="text-sm text-slate-600">
              This will mark the receipt of <strong>{formatINR(reversingPayment.amount)}</strong> as{' '}
              <strong>REVERSED</strong> and restore the customer's outstanding balance and linked invoice dues.
            </p>
            <form onSubmit={handleReversePayment} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Reason for Reversal *
                </label>
                <textarea
                  required
                  minLength={3}
                  rows={3}
                  value={reverseReason}
                  onChange={(e) => setReverseReason(e.target.value)}
                  placeholder="e.g., Cheque bounced / Wrong entry amount"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setReversingPayment(null)}
                  className="px-4 py-2 text-sm rounded-lg border border-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 text-sm font-semibold rounded-lg bg-red-600 text-white hover:bg-red-700 disabled:opacity-50"
                >
                  {submitting ? 'Reversing...' : 'Confirm Reversal'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Printable Payment Receipt Modal */}
      {receipt && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl overflow-hidden">
            <div className="flex items-center justify-between px-6 py-3 bg-slate-100 border-b border-slate-200 no-print">
              <span className="text-sm font-bold text-[#0F2744]">
                Payment Receipt — {receipt.payment.receiptNumber}
              </span>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#0F2744] text-white hover:bg-[#193A63]"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print / Save PDF
                </button>
                <button
                  onClick={() => setReceipt(null)}
                  className="p-1.5 text-slate-500 hover:text-slate-800"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-8 space-y-6 text-slate-800">
              <div className="flex items-start justify-between border-b-2 border-[#0F2744] pb-4">
                <div className="flex items-center gap-3">
                  <img
                    src={receipt.company?.logoUrl || '/siri-logo.svg'}
                    alt="SIRI ENTERPRISES"
                    className="h-12 w-auto object-contain"
                  />
                  <div>
                    <h2 className="text-xl font-extrabold text-[#0F2744]">
                      {receipt.company?.companyName || 'SIRI ENTERPRISES'}
                    </h2>
                    <p className="text-xs text-slate-600 max-w-sm">
                      {receipt.company?.addressLine1}
                    </p>
                    <p className="text-xs text-slate-600 mt-0.5">
                      GSTIN: <strong>{receipt.company?.gstin || '37BETPM3591J1ZP'}</strong> | MSME:{' '}
                      {receipt.company?.msmeNumber || 'Udyam-AP-06-0021160'}
                    </p>
                  </div>
                </div>
                <div className="text-right">
                  <div className="inline-block px-3 py-1 rounded bg-[#0F2744] text-white text-xs font-bold uppercase tracking-wider">
                    Payment Receipt
                  </div>
                  <p className="mt-2 font-mono text-sm font-bold text-[#0F2744]">
                    {receipt.payment.receiptNumber}
                  </p>
                  <p className="text-xs text-slate-500">
                    Date: {formatDateIN(receipt.payment.paymentDate)}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4 bg-slate-50 p-4 rounded-lg border border-slate-200 text-sm">
                <div>
                  <p className="text-xs uppercase font-semibold text-slate-500">Received From</p>
                  <p className="font-bold text-slate-900 mt-0.5">{receipt.payment.customerName}</p>
                  {receipt.payment.hospitalName && (
                    <p className="text-xs text-slate-600">{receipt.payment.hospitalName}</p>
                  )}
                  {receipt.payment.gstin && (
                    <p className="text-xs text-slate-600">GSTIN: {receipt.payment.gstin}</p>
                  )}
                </div>
                <div className="text-right">
                  <p className="text-xs uppercase font-semibold text-slate-500">Amount Received</p>
                  <p className="text-2xl font-extrabold text-[#0F2744] mt-0.5">
                    {formatINR(receipt.payment.amount)}
                  </p>
                  <p className="text-xs text-slate-600">
                    Mode: <strong>{METHOD_LABELS[receipt.payment.paymentMethod] ?? receipt.payment.paymentMethod}</strong>
                    {receipt.payment.referenceNumber ? ` • Ref: ${receipt.payment.referenceNumber}` : ''}
                  </p>
                </div>
              </div>

              <div className="text-xs bg-blue-50/60 border border-blue-100 rounded-lg px-4 py-2.5">
                <span className="text-slate-500">Amount in Words: </span>
                <strong className="text-[#0F2744]">{receipt.payment.amountInWords}</strong>
              </div>

              {receipt.allocations.length > 0 && (
                <div>
                  <h3 className="text-xs font-bold uppercase text-slate-500 mb-2">
                    Allocated Against Invoices
                  </h3>
                  <table className="w-full text-xs border border-slate-200">
                    <thead className="bg-slate-100">
                      <tr>
                        <th className="p-2 text-left border-b">Invoice #</th>
                        <th className="p-2 text-left border-b">Date</th>
                        <th className="p-2 text-right border-b">Invoice Total</th>
                        <th className="p-2 text-right border-b">Paid Now</th>
                        <th className="p-2 text-right border-b">Remaining Due</th>
                      </tr>
                    </thead>
                    <tbody>
                      {receipt.allocations.map((a) => (
                        <tr key={a.id} className="border-b border-slate-100">
                          <td className="p-2 font-mono font-semibold">{a.invoiceNumber}</td>
                          <td className="p-2">{formatDateIN(a.invoiceDate)}</td>
                          <td className="p-2 text-right">{formatINR(a.invoiceGrandTotal)}</td>
                          <td className="p-2 text-right font-semibold text-emerald-700">
                            {formatINR(a.allocatedAmount)}
                          </td>
                          <td className="p-2 text-right">{formatINR(a.invoiceBalanceDue)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {receipt.payment.remarks && (
                <p className="text-xs text-slate-600">
                  <strong>Remarks:</strong> {receipt.payment.remarks}
                </p>
              )}

              <div className="flex items-end justify-between pt-6 border-t border-slate-200 text-xs">
                <div className="text-slate-500">
                  <p>Customer Current Outstanding: <strong>{formatINR(receipt.payment.outstandingBalance)}</strong></p>
                  <p className="mt-1">Thank you for your business with SIRI ENTERPRISES.</p>
                </div>
                <div className="text-right">
                  <p className="font-bold text-[#0F2744]">For SIRI ENTERPRISES</p>
                  <div className="h-10" />
                  <p className="border-t border-slate-400 pt-1 text-slate-600">
                    Authorised Signatory
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
