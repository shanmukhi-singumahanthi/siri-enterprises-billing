import { useCallback, useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Download,
  FileBarChart2,
  FileSpreadsheet,
  Loader2,
  Plus,
  Printer,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import { api } from '@/lib/api';
import { downloadExcelReport, downloadUrl, formatDateIN, formatINR } from '@/lib/format';
import { useDebounce } from '@/hooks/useDebounce';

type ReportTab =
  | 'sales'
  | 'gst'
  | 'products'
  | 'customers'
  | 'purchases'
  | 'payments'
  | 'profit'
  | 'inventory';

function getCurrentFyDates() {
  const now = new Date();
  const toDate = now.toISOString().slice(0, 10);
  const fyStart = now.getMonth() + 1 >= 4 ? now.getFullYear() : now.getFullYear() - 1;
  return { fromDate: `${fyStart}-04-01`, toDate };
}

export function ReportsPage() {
  const fy = getCurrentFyDates();
  const [tab, setTab] = useState<ReportTab>('sales');
  const [fromDate, setFromDate] = useState(fy.fromDate);
  const [toDate, setToDate] = useState(fy.toDate);
  const [groupBy, setGroupBy] = useState<'daily' | 'weekly' | 'monthly' | 'annual'>('monthly');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exportingExcelKey, setExportingExcelKey] = useState<string | null>(null);

  const ALL_EXCEL_REPORTS = [
    { key: 'current-stock', label: 'Current Stock Availability' },
    { key: 'stock-performance', label: 'Stock Performance' },
    { key: 'low-out-of-stock', label: 'Low & Out-of-Stock' },
    { key: 'stock-valuation', label: 'Stock Valuation' },
    { key: 'product-catalogue', label: 'Complete Product Catalogue' },
    { key: 'batch-expiry', label: 'Batch & Expiry Report' },
    { key: 'sales', label: 'Sales Report' },
    { key: 'purchases', label: 'Purchase Report' },
    { key: 'suppliers', label: 'Supplier-wise Report' },
    { key: 'customers', label: 'Customer-wise Report' },
    { key: 'outstanding-payments', label: 'Outstanding Payments' },
    { key: 'gst-financial', label: 'GST & Financial Report' },
  ];

  const tabToExcelKey: Record<ReportTab, string> = {
    sales: 'sales',
    gst: 'gst-financial',
    products: 'product-catalogue',
    customers: 'customers',
    purchases: 'purchases',
    payments: 'outstanding-payments',
    profit: 'gst-financial',
    inventory: 'stock-valuation',
  };

  const handleExportExcel = async (reportKey: string) => {
    setError(null);
    setExportingExcelKey(reportKey);
    try {
      await downloadExcelReport(reportKey, { fromDate, toDate });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Excel export failed.');
    } finally {
      setExportingExcelKey(null);
    }
  };

  // Report payloads
  const [salesData, setSalesData] = useState<any>(null);
  const [gstData, setGstData] = useState<any>(null);
  const [productData, setProductData] = useState<any>(null);
  const [customerData, setCustomerData] = useState<any>(null);
  const [purchaseData, setPurchaseData] = useState<any>(null);
  const [paymentData, setPaymentData] = useState<any>(null);
  const [profitData, setProfitData] = useState<any>(null);
  const [inventoryData, setInventoryData] = useState<any>(null);
  const [invPage, setInvPage] = useState(1);
  const [invSearch, setInvSearch] = useState('');
  const debouncedInvSearch = useDebounce(invSearch, 250);
  const [invStockFilter, setInvStockFilter] = useState('');

  // Add Expense form inside Profit tab
  const [expDate, setExpDate] = useState(new Date().toISOString().slice(0, 10));
  const [expCategory, setExpCategory] = useState('Courier & Freight');
  const [expAmount, setExpAmount] = useState('');
  const [expMethod, setExpMethod] = useState('UPI');
  const [expDescription, setExpDescription] = useState('');
  const [editingExpId, setEditingExpId] = useState<string | null>(null);
  const [savingExp, setSavingExp] = useState(false);

  const loadReport = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = `fromDate=${encodeURIComponent(fromDate)}&toDate=${encodeURIComponent(toDate)}`;
      if (tab === 'sales') {
        setSalesData(await api.get(`/api/reports/sales?${qs}&groupBy=${groupBy}`));
      } else if (tab === 'gst') {
        setGstData(await api.get(`/api/reports/gst-summary?${qs}`));
      } else if (tab === 'products') {
        setProductData(await api.get(`/api/reports/product-sales?${qs}`));
      } else if (tab === 'customers') {
        setCustomerData(await api.get(`/api/reports/customer-sales?${qs}`));
      } else if (tab === 'purchases') {
        setPurchaseData(await api.get(`/api/reports/purchases?${qs}`));
      } else if (tab === 'payments') {
        setPaymentData(await api.get(`/api/reports/payments?${qs}`));
      } else if (tab === 'profit') {
        setProfitData(await api.get(`/api/reports/profit?${qs}`));
      } else if (tab === 'inventory') {
        const invQs = new URLSearchParams({ page: String(invPage), limit: '50' });
        if (debouncedInvSearch.trim()) invQs.set('search', debouncedInvSearch.trim());
        if (invStockFilter) invQs.set('stockStatus', invStockFilter);
        setInventoryData(await api.get(`/api/reports/inventory-valuation?${invQs.toString()}`));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load report.');
    } finally {
      setLoading(false);
    }
  }, [tab, fromDate, toDate, groupBy, invPage, debouncedInvSearch, invStockFilter]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  const applyPreset = (preset: 'today' | 'month' | 'fy' | 'lastFy') => {
    const now = new Date();
    const today = now.toISOString().slice(0, 10);
    if (preset === 'today') {
      setFromDate(today);
      setToDate(today);
    } else if (preset === 'month') {
      setFromDate(`${today.slice(0, 7)}-01`);
      setToDate(today);
    } else if (preset === 'fy') {
      const cur = getCurrentFyDates();
      setFromDate(cur.fromDate);
      setToDate(cur.toDate);
    } else {
      const prevStart = now.getMonth() + 1 >= 4 ? now.getFullYear() - 1 : now.getFullYear() - 2;
      setFromDate(`${prevStart}-04-01`);
      setToDate(`${prevStart + 1}-03-31`);
    }
  };

  const handleExportCsv = () => {
    const qs = `fromDate=${encodeURIComponent(fromDate)}&toDate=${encodeURIComponent(toDate)}&format=csv`;
    const map: Record<ReportTab, string> = {
      sales: `/api/reports/sales?${qs}&groupBy=${groupBy}`,
      gst: `/api/reports/gst-summary?${qs}`,
      products: `/api/reports/product-sales?${qs}`,
      customers: `/api/reports/customer-sales?${qs}`,
      purchases: `/api/reports/purchases?${qs}`,
      payments: `/api/reports/payments?${qs}`,
      profit: `/api/reports/profit?${qs}`,
      inventory: '/api/reports/inventory-valuation?format=csv',
    };
    downloadUrl(map[tab], `SIRI-${tab}-report.csv`);
  };

  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!expAmount || Number(expAmount) <= 0) return;
    setSavingExp(true);
    try {
      const payload = {
        expenseDate: expDate,
        category: expCategory,
        amount: Number(expAmount),
        paymentMethod: expMethod,
        description: expDescription,
      };
      if (editingExpId) {
        await api.put(`/api/reports/expenses/${editingExpId}`, payload);
      } else {
        await api.post('/api/reports/expenses', payload);
      }
      setEditingExpId(null);
      setExpAmount('');
      setExpDescription('');
      await loadReport();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save expense.');
    } finally {
      setSavingExp(false);
    }
  };

  const startEditExpense = (ex: any) => {
    setEditingExpId(ex.id);
    setExpDate(String(ex.expenseDate).slice(0, 10));
    setExpCategory(ex.category || 'Courier & Freight');
    setExpAmount(String(ex.amount));
    setExpMethod(ex.paymentMethod || 'UPI');
    setExpDescription(ex.description || '');
  };

  const handleDeleteExpense = async (id: string) => {
    try {
      await api.delete(`/api/reports/expenses/${id}`);
      await loadReport();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete expense.');
    }
  };

  const tabs: Array<{ id: ReportTab; label: string }> = [
    { id: 'sales', label: 'Sales Report' },
    { id: 'gst', label: 'GST Summary' },
    { id: 'products', label: 'Product Sales' },
    { id: 'customers', label: 'Customer Sales' },
    { id: 'purchases', label: 'Purchases' },
    { id: 'payments', label: 'Collections & Dues' },
    { id: 'profit', label: 'Profit & Expenses' },
    { id: 'inventory', label: 'Inventory Valuation' },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 no-print">
        <div>
          <h1 className="text-2xl font-bold text-[#0F2744]">Reports & Business Analytics</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            GST summaries, sales breakdowns, inventory valuation, and Gross Margin vs Net Profit from live PostgreSQL records.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={exportingExcelKey !== null}
            onClick={() => void handleExportExcel(tabToExcelKey[tab])}
            className="inline-flex min-h-[40px] items-center gap-2 px-3.5 py-2 rounded-lg bg-emerald-700 text-white text-sm font-semibold hover:bg-emerald-800 disabled:opacity-60 shadow-xs"
          >
            {exportingExcelKey === tabToExcelKey[tab] ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <FileSpreadsheet className="w-4 h-4" />
            )}
            Export Excel (.xlsx)
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex min-h-[40px] items-center gap-2 px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Download className="w-3.5 h-3.5" />
            CSV
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex min-h-[40px] items-center gap-2 px-3.5 py-2 rounded-lg bg-[#0F2744] text-white text-sm font-semibold hover:bg-[#193A63]"
          >
            <Printer className="w-4 h-4" />
            Print / Save PDF
          </button>
        </div>
      </div>

      {/* Complete 12-Report Microsoft Excel (.xlsx) Download Center */}
      <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 shadow-xs no-print space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="h-5 w-5 text-emerald-700 shrink-0" />
            <div>
              <h2 className="text-sm font-bold text-[#0F2744]">
                Download Complete Business Reports in Microsoft Excel (.xlsx)
              </h2>
              <p className="text-xs text-slate-600">
                Uses selected reporting period ({formatDateIN(fromDate)} to {formatDateIN(toDate)}) where applicable and exports all matching database records.
              </p>
            </div>
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2">
          {ALL_EXCEL_REPORTS.map((rep) => (
            <button
              key={rep.key}
              type="button"
              disabled={exportingExcelKey !== null}
              onClick={() => void handleExportExcel(rep.key)}
              className="flex min-h-[40px] items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-white px-3 py-2 text-left text-xs font-semibold text-slate-800 hover:border-emerald-400 hover:bg-emerald-50/70 disabled:opacity-60 transition"
            >
              <span className="truncate">{rep.label}</span>
              {exportingExcelKey === rep.key ? (
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-emerald-700" />
              ) : (
                <Download className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
              )}
            </button>
          ))}
        </div>
      </div>

      {/* Print Header */}
      <div className="hidden print:block border-b-2 border-[#0F2744] pb-3 mb-4">
        <h2 className="text-xl font-bold text-[#0F2744]">SIRI ENTERPRISES — Business Report</h2>
        <p className="text-xs text-slate-600">
          Report: {tabs.find((t) => t.id === tab)?.label} | Period: {formatDateIN(fromDate)} to{' '}
          {formatDateIN(toDate)} | GSTIN: 37BETPM3591J1ZP
        </p>
      </div>

      {/* Date Range + Tabs Bar */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-4 shadow-xs no-print">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-wrap items-end gap-3">
            {tab !== 'inventory' && (
              <>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">From Date</label>
                  <input
                    type="date"
                    value={fromDate}
                    onChange={(e) => setFromDate(e.target.value)}
                    className="px-3 py-1.5 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">To Date</label>
                  <input
                    type="date"
                    value={toDate}
                    onChange={(e) => setToDate(e.target.value)}
                    className="px-3 py-1.5 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="flex gap-1.5">
                  {[
                    { k: 'today', l: 'Today' },
                    { k: 'month', l: 'This Month' },
                    { k: 'fy', l: 'Current FY' },
                    { k: 'lastFy', l: 'Last FY' },
                  ].map((p) => (
                    <button
                      key={p.k}
                      type="button"
                      onClick={() => applyPreset(p.k as 'today' | 'month' | 'fy' | 'lastFy')}
                      className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100"
                    >
                      {p.l}
                    </button>
                  ))}
                </div>
              </>
            )}

            {tab === 'sales' && (
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Group By</label>
                <select
                  value={groupBy}
                  onChange={(e) => setGroupBy(e.target.value as typeof groupBy)}
                  className="px-3 py-1.5 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="daily">Daily</option>
                  <option value="weekly">Weekly</option>
                  <option value="monthly">Monthly</option>
                  <option value="annual">Annual</option>
                </select>
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5 border-t border-slate-100 pt-3">
          {tabs.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition ${
                tab === t.id
                  ? 'bg-[#0F2744] text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {loading ? (
        <div className="bg-white rounded-xl border border-slate-200 p-12 text-center text-slate-400">
          Loading live report data...
        </div>
      ) : (
        <>
          {/* 1. SALES REPORT */}
          {tab === 'sales' && salesData && (
            <div className="space-y-5">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <StatCard label="Net Sales (Incl. GST)" value={formatINR(salesData.totals.netSales)} accent />
                <StatCard label="Taxable Sales (Ex-GST)" value={formatINR(salesData.totals.taxableSales)} />
                <StatCard label="Total Output GST" value={formatINR(salesData.totals.totalTax)} />
                <StatCard
                  label="Invoices / Credit Notes"
                  value={`${salesData.totals.invoiceCount} / ${salesData.totals.creditNoteCount}`}
                />
              </div>

              {salesData.periods.length > 0 && (
                <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs">
                  <h3 className="text-sm font-bold text-[#0F2744] mb-4">
                    Sales Trend ({groupBy.toUpperCase()})
                  </h3>
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={salesData.periods}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="period" tick={{ fontSize: 11 }} />
                        <YAxis tick={{ fontSize: 11 }} />
                        <Tooltip formatter={(v: number) => formatINR(v)} />
                        <Bar dataKey="netSales" name="Net Sales" fill="#0F2744" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              )}

              <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto shadow-xs">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 text-xs uppercase text-slate-500 border-b">
                    <tr>
                      <th className="px-4 py-3">Period</th>
                      <th className="px-4 py-3 text-right">Invoices</th>
                      <th className="px-4 py-3 text-right">Taxable</th>
                      <th className="px-4 py-3 text-right">GST</th>
                      <th className="px-4 py-3 text-right">Credit Notes</th>
                      <th className="px-4 py-3 text-right">Net Sales</th>
                      <th className="px-4 py-3 text-right">Collected</th>
                      <th className="px-4 py-3 text-right">Due</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {salesData.periods.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="px-4 py-8 text-center text-slate-400">
                          No finalized sales found in this date range.
                        </td>
                      </tr>
                    ) : (
                      salesData.periods.map((p: any) => (
                        <tr key={p.period}>
                          <td className="px-4 py-2.5 font-medium">{p.period}</td>
                          <td className="px-4 py-2.5 text-right">{p.invoiceCount}</td>
                          <td className="px-4 py-2.5 text-right">{formatINR(p.taxableSales)}</td>
                          <td className="px-4 py-2.5 text-right">{formatINR(p.totalTax)}</td>
                          <td className="px-4 py-2.5 text-right text-red-600">{formatINR(p.creditNotes)}</td>
                          <td className="px-4 py-2.5 text-right font-bold text-[#0F2744]">
                            {formatINR(p.netSales)}
                          </td>
                          <td className="px-4 py-2.5 text-right text-emerald-700">
                            {formatINR(p.collected)}
                          </td>
                          <td className="px-4 py-2.5 text-right text-amber-700">
                            {formatINR(p.outstanding)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 2. GST SUMMARY */}
          {tab === 'gst' && gstData && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <StatCard label="Output GST (Sales)" value={formatINR(gstData.outputGst.totalTax)} accent />
                <StatCard label="Input GST ITC (Purchases)" value={formatINR(gstData.inputGst.totalTax)} />
                <StatCard
                  label="Estimated Net GST Payable"
                  value={formatINR(gstData.netGstPayable)}
                  sub="Output GST minus Input Purchase ITC"
                />
              </div>

              <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto shadow-xs">
                <div className="px-4 py-3 border-b font-bold text-sm text-[#0F2744]">
                  Output GST Breakdown by Tax Rate
                </div>
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 text-xs uppercase text-slate-500 border-b">
                    <tr>
                      <th className="px-4 py-2.5">GST Rate</th>
                      <th className="px-4 py-2.5 text-right">Taxable Value</th>
                      <th className="px-4 py-2.5 text-right">CGST</th>
                      <th className="px-4 py-2.5 text-right">SGST</th>
                      <th className="px-4 py-2.5 text-right">IGST</th>
                      <th className="px-4 py-2.5 text-right">Total Tax</th>
                      <th className="px-4 py-2.5 text-right">Total Value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {gstData.byRate.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-8 text-center text-slate-400">
                          No GST transactions in this period.
                        </td>
                      </tr>
                    ) : (
                      gstData.byRate.map((r: any) => (
                        <tr key={r.gstRate}>
                          <td className="px-4 py-2.5 font-semibold">{r.gstRate}%</td>
                          <td className="px-4 py-2.5 text-right">{formatINR(r.taxableValue)}</td>
                          <td className="px-4 py-2.5 text-right">{formatINR(r.cgst)}</td>
                          <td className="px-4 py-2.5 text-right">{formatINR(r.sgst)}</td>
                          <td className="px-4 py-2.5 text-right">{formatINR(r.igst)}</td>
                          <td className="px-4 py-2.5 text-right font-semibold">{formatINR(r.totalTax)}</td>
                          <td className="px-4 py-2.5 text-right font-bold text-[#0F2744]">
                            {formatINR(r.invoiceValue)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto shadow-xs">
                <div className="px-4 py-3 border-b font-bold text-sm text-[#0F2744]">
                  HSN/SAC-wise Output Summary (GSTR-1 Ready)
                </div>
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 text-xs uppercase text-slate-500 border-b">
                    <tr>
                      <th className="px-4 py-2.5">HSN/SAC</th>
                      <th className="px-4 py-2.5 text-right">Rate</th>
                      <th className="px-4 py-2.5 text-right">Net Qty</th>
                      <th className="px-4 py-2.5 text-right">Taxable</th>
                      <th className="px-4 py-2.5 text-right">CGST</th>
                      <th className="px-4 py-2.5 text-right">SGST</th>
                      <th className="px-4 py-2.5 text-right">IGST</th>
                      <th className="px-4 py-2.5 text-right">Total Tax</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {gstData.byHsn.map((h: any) => (
                      <tr key={`${h.hsnSacCode}-${h.gstRate}`}>
                        <td className="px-4 py-2.5 font-mono font-semibold">{h.hsnSacCode}</td>
                        <td className="px-4 py-2.5 text-right">{h.gstRate}%</td>
                        <td className="px-4 py-2.5 text-right">{h.totalQuantity}</td>
                        <td className="px-4 py-2.5 text-right">{formatINR(h.taxableValue)}</td>
                        <td className="px-4 py-2.5 text-right">{formatINR(h.cgst)}</td>
                        <td className="px-4 py-2.5 text-right">{formatINR(h.sgst)}</td>
                        <td className="px-4 py-2.5 text-right">{formatINR(h.igst)}</td>
                        <td className="px-4 py-2.5 text-right font-semibold">{formatINR(h.totalTax)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 3. PRODUCT SALES */}
          {tab === 'products' && productData && (
            <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto shadow-xs">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 text-xs uppercase text-slate-500 border-b">
                  <tr>
                    <th className="px-4 py-3">Product</th>
                    <th className="px-4 py-3">Part #</th>
                    <th className="px-4 py-3">HSN</th>
                    <th className="px-4 py-3 text-right">Qty Sold</th>
                    <th className="px-4 py-3 text-right">Taxable Rev.</th>
                    <th className="px-4 py-3 text-right">Total Billed</th>
                    <th className="px-4 py-3 text-right">Est. COGS</th>
                    <th className="px-4 py-3 text-right">Est. Gross Margin</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {productData.products.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-8 text-center text-slate-400">
                        No product sales in this period.
                      </td>
                    </tr>
                  ) : (
                    productData.products.map((p: any, idx: number) => (
                      <tr key={idx}>
                        <td className="px-4 py-2.5 font-medium">{p.productName}</td>
                        <td className="px-4 py-2.5 font-mono text-xs">{p.partNumber}</td>
                        <td className="px-4 py-2.5 font-mono text-xs">{p.hsnSacCode}</td>
                        <td className="px-4 py-2.5 text-right font-semibold">{p.quantitySold}</td>
                        <td className="px-4 py-2.5 text-right">{formatINR(p.taxableRevenue)}</td>
                        <td className="px-4 py-2.5 text-right font-bold text-[#0F2744]">
                          {formatINR(p.totalRevenue)}
                        </td>
                        <td className="px-4 py-2.5 text-right text-slate-600">
                          {formatINR(p.estimatedCogs)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-semibold text-emerald-700">
                          {formatINR(p.estimatedGrossMargin)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {/* 4. CUSTOMER SALES */}
          {tab === 'customers' && customerData && (
            <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto shadow-xs">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 text-xs uppercase text-slate-500 border-b">
                  <tr>
                    <th className="px-4 py-3">Customer / Buyer</th>
                    <th className="px-4 py-3">Hospital / Clinic</th>
                    <th className="px-4 py-3">GSTIN</th>
                    <th className="px-4 py-3 text-right">Invoices</th>
                    <th className="px-4 py-3 text-right">Taxable</th>
                    <th className="px-4 py-3 text-right">Net Sales</th>
                    <th className="px-4 py-3 text-right">Paid</th>
                    <th className="px-4 py-3 text-right">Invoice Due</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {customerData.customers.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-8 text-center text-slate-400">
                        No customer sales in this period.
                      </td>
                    </tr>
                  ) : (
                    customerData.customers.map((c: any, idx: number) => (
                      <tr key={idx}>
                        <td className="px-4 py-2.5 font-medium">{c.buyerName}</td>
                        <td className="px-4 py-2.5 text-slate-600">{c.hospitalName}</td>
                        <td className="px-4 py-2.5 font-mono text-xs">{c.buyerGstin}</td>
                        <td className="px-4 py-2.5 text-right">{c.invoiceCount}</td>
                        <td className="px-4 py-2.5 text-right">{formatINR(c.taxableSales)}</td>
                        <td className="px-4 py-2.5 text-right font-bold text-[#0F2744]">
                          {formatINR(c.netSales)}
                        </td>
                        <td className="px-4 py-2.5 text-right text-emerald-700">
                          {formatINR(c.totalPaid)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-semibold text-red-600">
                          {formatINR(c.balanceDue)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {/* 5. PURCHASES */}
          {tab === 'purchases' && purchaseData && (
            <div className="space-y-5">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <StatCard label="Total Purchases" value={formatINR(purchaseData.totals.grandTotal)} accent />
                <StatCard label="Taxable Purchases" value={formatINR(purchaseData.totals.taxableTotal)} />
                <StatCard label="Input GST (ITC)" value={formatINR(purchaseData.totals.gstTotal)} />
                <StatCard label="Pending to Suppliers" value={formatINR(purchaseData.totals.pendingTotal)} />
              </div>

              <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto shadow-xs">
                <div className="px-4 py-3 border-b font-bold text-sm text-[#0F2744]">
                  Supplier-wise Purchase Summary
                </div>
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 text-xs uppercase text-slate-500 border-b">
                    <tr>
                      <th className="px-4 py-2.5">Supplier</th>
                      <th className="px-4 py-2.5">GSTIN</th>
                      <th className="px-4 py-2.5 text-right">Bills</th>
                      <th className="px-4 py-2.5 text-right">Taxable</th>
                      <th className="px-4 py-2.5 text-right">GST</th>
                      <th className="px-4 py-2.5 text-right">Total</th>
                      <th className="px-4 py-2.5 text-right">Pending</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {purchaseData.bySupplier.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-8 text-center text-slate-400">
                          No confirmed purchases in this period.
                        </td>
                      </tr>
                    ) : (
                      purchaseData.bySupplier.map((s: any) => (
                        <tr key={s.supplierId}>
                          <td className="px-4 py-2.5 font-medium">{s.supplierName}</td>
                          <td className="px-4 py-2.5 font-mono text-xs">{s.supplierGstin}</td>
                          <td className="px-4 py-2.5 text-right">{s.billCount}</td>
                          <td className="px-4 py-2.5 text-right">{formatINR(s.taxableTotal)}</td>
                          <td className="px-4 py-2.5 text-right">{formatINR(s.gstTotal)}</td>
                          <td className="px-4 py-2.5 text-right font-bold">{formatINR(s.grandTotal)}</td>
                          <td className="px-4 py-2.5 text-right text-amber-700">
                            {formatINR(s.pendingTotal)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 6. PAYMENTS & OUTSTANDING */}
          {tab === 'payments' && paymentData && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <StatCard
                  label="Collections in Period"
                  value={formatINR(paymentData.summary.totalCollected)}
                  sub={`${paymentData.summary.collectionCount} receipts`}
                  accent
                />
                <StatCard
                  label="Current Total Outstanding"
                  value={formatINR(paymentData.summary.totalOutstanding)}
                  sub="Across all active customers"
                />
                <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
                  <p className="text-xs font-medium text-slate-500">By Payment Mode</p>
                  <div className="mt-2 space-y-1 text-xs">
                    {paymentData.byMethod.length === 0 ? (
                      <p className="text-slate-400">No collections</p>
                    ) : (
                      paymentData.byMethod.map((m: any) => (
                        <div key={m.method} className="flex justify-between">
                          <span className="text-slate-600">{m.method}</span>
                          <strong>{formatINR(m.total)}</strong>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>

              <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto shadow-xs">
                <div className="px-4 py-3 border-b font-bold text-sm text-[#0F2744]">
                  Customer Outstanding Balances
                </div>
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 text-xs uppercase text-slate-500 border-b">
                    <tr>
                      <th className="px-4 py-2.5">Customer</th>
                      <th className="px-4 py-2.5">Hospital</th>
                      <th className="px-4 py-2.5">Mobile</th>
                      <th className="px-4 py-2.5 text-right">Outstanding Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {paymentData.outstandingCustomers.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-4 py-8 text-center text-slate-400">
                          No pending customer balances.
                        </td>
                      </tr>
                    ) : (
                      paymentData.outstandingCustomers.map((c: any) => (
                        <tr key={c.id}>
                          <td className="px-4 py-2.5 font-medium">{c.customerName}</td>
                          <td className="px-4 py-2.5 text-slate-600">{c.hospitalName || '—'}</td>
                          <td className="px-4 py-2.5 text-slate-600">{c.mobileNumber || '—'}</td>
                          <td className="px-4 py-2.5 text-right font-bold text-red-600">
                            {formatINR(c.outstandingBalance)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 7. PROFIT ESTIMATION & OPERATING EXPENSES */}
          {tab === 'profit' && profitData && (
            <div className="space-y-5">
              <div className="rounded-xl border border-blue-200 bg-blue-50/70 px-4 py-3 text-xs text-[#0F2744] flex items-start gap-2">
                <TrendingUp className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  <strong>Accounting Clarity:</strong> <strong>Estimated Gross Margin</strong> equals Net Sales Revenue (Ex-GST) minus Cost of Goods Sold (using each item's frozen purchase cost at billing time).{' '}
                  <strong>Estimated Net Profit</strong> deducts recorded Operating Expenses below from Gross Margin.
                  {profitData.itemsMissingCostCount > 0 && (
                    <span className="text-amber-800 font-semibold">
                      {' '}Note: {profitData.itemsMissingCostCount} billed line item(s) had ₹0 purchase cost recorded, which may overstate margin.
                    </span>
                  )}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <StatCard
                  label="Net Sales Revenue (Ex-GST)"
                  value={formatINR(profitData.netSalesRevenueExGst)}
                  sub={`Incl. GST: ${formatINR(profitData.totalBilledInclGst)}`}
                />
                <StatCard
                  label="Estimated Gross Margin"
                  value={formatINR(profitData.estimatedGrossMargin)}
                  sub={`${profitData.grossMarginPercent}% margin • COGS: ${formatINR(profitData.estimatedCogs)}`}
                  accent
                />
                <StatCard
                  label="Operating Expenses"
                  value={formatINR(profitData.totalOperatingExpenses)}
                  sub={`${profitData.expenses.length} recorded entries`}
                />
                <StatCard
                  label="Estimated Net Profit"
                  value={formatINR(profitData.estimatedNetProfit)}
                  sub={`${profitData.netProfitPercent}% net margin`}
                />
              </div>

              {/* P&L Waterfall + Add Expense */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3 shadow-xs">
                  <h3 className="text-sm font-bold text-[#0F2744] flex items-center gap-2">
                    <FileBarChart2 className="w-4 h-4" />
                    Profit & Loss Statement (Estimated)
                  </h3>
                  <div className="divide-y divide-slate-100 text-sm">
                    <PlRow label="Gross Taxable Sales (Ex-GST)" value={profitData.grossTaxableSales} />
                    <PlRow label="Less: Credit Notes / Returns" value={-profitData.creditNoteTaxable} muted />
                    <PlRow label="Net Sales Revenue (Ex-GST)" value={profitData.netSalesRevenueExGst} bold />
                    <PlRow label="Less: Cost of Goods Sold (COGS)" value={-profitData.estimatedCogs} muted />
                    <PlRow
                      label={`Estimated Gross Margin (${profitData.grossMarginPercent}%)`}
                      value={profitData.estimatedGrossMargin}
                      highlight
                    />
                    <PlRow
                      label="Less: Recorded Operating Expenses"
                      value={-profitData.totalOperatingExpenses}
                      muted
                    />
                    <PlRow
                      label={`Estimated Net Profit (${profitData.netProfitPercent}%)`}
                      value={profitData.estimatedNetProfit}
                      bold
                    />
                  </div>
                </div>

                {/* Add Operating Expense */}
                <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4 shadow-xs no-print">
                  <h3 className="text-sm font-bold text-[#0F2744]">Record Operating Expense</h3>
                  <form onSubmit={handleAddExpense} className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-600 mb-1">Date</label>
                      <input
                        type="date"
                        required
                        value={expDate}
                        onChange={(e) => setExpDate(e.target.value)}
                        className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-600 mb-1">Category</label>
                      <select
                        value={expCategory}
                        onChange={(e) => setExpCategory(e.target.value)}
                        className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg bg-white"
                      >
                        <option>Courier & Freight</option>
                        <option>Office / Warehouse Rent</option>
                        <option>Electricity & Utilities</option>
                        <option>Packaging & Sterilization</option>
                        <option>Travel & Hospital Visits</option>
                        <option>Bank & Payment Charges</option>
                        <option>Accounting & Compliance</option>
                        <option>Miscellaneous</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-600 mb-1">Amount (₹)</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0.01"
                        required
                        value={expAmount}
                        onChange={(e) => setExpAmount(e.target.value)}
                        placeholder="0.00"
                        className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-600 mb-1">Mode</label>
                      <select
                        value={expMethod}
                        onChange={(e) => setExpMethod(e.target.value)}
                        className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="UPI">UPI</option>
                        <option value="CASH">Cash</option>
                        <option value="BANK_TRANSFER">Bank Transfer</option>
                        <option value="CHEQUE">Cheque</option>
                      </select>
                    </div>
                    <div className="col-span-2">
                      <label className="block text-xs font-semibold text-slate-600 mb-1">Description</label>
                      <input
                        type="text"
                        value={expDescription}
                        onChange={(e) => setExpDescription(e.target.value)}
                        placeholder="e.g., DTDC courier for Vijayawada hospital dispatch"
                        className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div className="col-span-2 flex justify-end gap-2">
                      {editingExpId && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingExpId(null);
                            setExpAmount('');
                            setExpDescription('');
                          }}
                          className="px-3 py-2 text-xs font-semibold rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50"
                        >
                          Cancel Edit
                        </button>
                      )}
                      <button
                        type="submit"
                        disabled={savingExp}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#0F2744] text-white hover:bg-[#193A63] disabled:opacity-50"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        {savingExp
                          ? 'Saving...'
                          : editingExpId
                            ? 'Save Expense Changes'
                            : 'Add Expense'}
                      </button>
                    </div>
                  </form>
                </div>
              </div>

              {/* Recorded Expenses Table */}
              <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto shadow-xs">
                <div className="px-4 py-3 border-b font-bold text-sm text-[#0F2744]">
                  Recorded Operating Expenses ({profitData.expenses.length})
                </div>
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 text-xs uppercase text-slate-500 border-b">
                    <tr>
                      <th className="px-4 py-2.5">Date</th>
                      <th className="px-4 py-2.5">Category</th>
                      <th className="px-4 py-2.5">Description</th>
                      <th className="px-4 py-2.5">Mode</th>
                      <th className="px-4 py-2.5 text-right">Amount</th>
                      <th className="px-4 py-2.5 text-right no-print">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {profitData.expenses.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-6 text-center text-slate-400">
                          No operating expenses recorded for this period.
                        </td>
                      </tr>
                    ) : (
                      profitData.expenses.map((ex: any) => (
                        <tr key={ex.id}>
                          <td className="px-4 py-2.5">{formatDateIN(ex.expenseDate)}</td>
                          <td className="px-4 py-2.5 font-medium">{ex.category}</td>
                          <td className="px-4 py-2.5 text-slate-600">{ex.description || '—'}</td>
                          <td className="px-4 py-2.5 text-xs">{ex.paymentMethod}</td>
                          <td className="px-4 py-2.5 text-right font-semibold">{formatINR(ex.amount)}</td>
                          <td className="px-4 py-2.5 text-right no-print">
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => startEditExpense(ex)}
                                className="text-xs font-semibold text-navy-900 hover:underline px-1.5 py-0.5 rounded border border-slate-200"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  if (confirm('Delete this operating expense?')) {
                                    void handleDeleteExpense(ex.id);
                                  }
                                }}
                                className="text-red-500 hover:text-red-700 p-1"
                                title="Delete expense"
                              >
                                <Trash2 className="w-4 h-4" />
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
          )}

          {/* 8. INVENTORY VALUATION */}
          {tab === 'inventory' && inventoryData && (
            <div className="space-y-5">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <StatCard
                  label="Stock Valuation (At Purchase Cost)"
                  value={formatINR(inventoryData.summary.totalCostValue)}
                  accent
                />
                <StatCard
                  label="Stock Valuation (At Selling / MRP)"
                  value={formatINR(inventoryData.summary.totalSellingValue)}
                />
                <StatCard
                  label="Potential Stock Margin"
                  value={formatINR(inventoryData.summary.totalPotentialMargin)}
                />
                <StatCard
                  label="Low / Out of Stock"
                  value={`${inventoryData.summary.lowStockCount} / ${inventoryData.summary.outOfStockCount}`}
                  sub={`${inventoryData.summary.totalProducts} products • ${inventoryData.summary.totalUnits} units`}
                />
              </div>

              <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
                <div className="no-print flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      value={invSearch}
                      onChange={(e) => {
                        setInvSearch(e.target.value);
                        setInvPage(1);
                      }}
                      placeholder="Search product, part #, or HSN..."
                      className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs w-56"
                    />
                    <select
                      value={invStockFilter}
                      onChange={(e) => {
                        setInvStockFilter(e.target.value);
                        setInvPage(1);
                      }}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                    >
                      <option value="">All Stock Statuses</option>
                      <option value="in_stock">In Stock</option>
                      <option value="low">Low Stock</option>
                      <option value="out">Out of Stock</option>
                    </select>
                  </div>
                  {inventoryData.pagination && (
                    <div className="flex items-center gap-2 text-xs text-slate-600">
                      <span>
                        Page {inventoryData.pagination.page} of {inventoryData.pagination.totalPages} (
                        {inventoryData.pagination.total} items)
                      </span>
                      <button
                        type="button"
                        disabled={inventoryData.pagination.page <= 1}
                        onClick={() => setInvPage((p) => Math.max(1, p - 1))}
                        className="rounded border border-slate-300 px-2.5 py-1 font-semibold disabled:opacity-40"
                      >
                        Prev
                      </button>
                      <button
                        type="button"
                        disabled={inventoryData.pagination.page >= inventoryData.pagination.totalPages}
                        onClick={() => setInvPage((p) => p + 1)}
                        className="rounded border border-slate-300 px-2.5 py-1 font-semibold disabled:opacity-40"
                      >
                        Next
                      </button>
                    </div>
                  )}
                </div>
                <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 text-xs uppercase text-slate-500 border-b">
                    <tr>
                      <th className="px-4 py-2.5">Product</th>
                      <th className="px-4 py-2.5">Part #</th>
                      <th className="px-4 py-2.5">Category</th>
                      <th className="px-4 py-2.5 text-right">Stock</th>
                      <th className="px-4 py-2.5 text-right">Purchase Rate</th>
                      <th className="px-4 py-2.5 text-right">Selling Rate</th>
                      <th className="px-4 py-2.5 text-right">Cost Value</th>
                      <th className="px-4 py-2.5 text-right">Selling Value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {inventoryData.items.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="px-4 py-8 text-center text-slate-400">
                          No active products in inventory.
                        </td>
                      </tr>
                    ) : (
                      inventoryData.items.map((item: any) => (
                        <tr key={item.id}>
                          <td className="px-4 py-2.5 font-medium">{item.name}</td>
                          <td className="px-4 py-2.5 font-mono text-xs">{item.partNumber || '—'}</td>
                          <td className="px-4 py-2.5 text-xs text-slate-600">{item.categoryName}</td>
                          <td className="px-4 py-2.5 text-right font-semibold">
                            {item.currentStock} {item.unit}
                          </td>
                          <td className="px-4 py-2.5 text-right">{formatINR(item.purchasePrice)}</td>
                          <td className="px-4 py-2.5 text-right">{formatINR(item.sellingPrice)}</td>
                          <td className="px-4 py-2.5 text-right font-semibold">
                            {formatINR(item.costValue)}
                          </td>
                          <td className="px-4 py-2.5 text-right font-bold text-[#0F2744]">
                            {formatINR(item.sellingValue)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function StatCard({
  label,
  value,
  sub,
  accent,
}: {
  label: string;
  value: string;
  sub?: string;
  accent?: boolean;
}) {
  return (
    <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p className={`mt-2 text-2xl font-bold ${accent ? 'text-[#0F2744]' : 'text-slate-900'}`}>
        {value}
      </p>
      {sub && <p className="mt-1 text-xs text-slate-500">{sub}</p>}
    </div>
  );
}

function PlRow({
  label,
  value,
  bold,
  muted,
  highlight,
}: {
  label: string;
  value: number;
  bold?: boolean;
  muted?: boolean;
  highlight?: boolean;
}) {
  return (
    <div
      className={`flex items-center justify-between py-2.5 ${
        highlight ? 'bg-blue-50/70 -mx-2 px-2 rounded font-bold text-[#0F2744]' : ''
      } ${bold ? 'font-bold text-slate-900' : ''} ${muted ? 'text-slate-500' : ''}`}
    >
      <span>{label}</span>
      <span className={value < 0 ? 'text-red-600' : ''}>{formatINR(value)}</span>
    </div>
  );
}
