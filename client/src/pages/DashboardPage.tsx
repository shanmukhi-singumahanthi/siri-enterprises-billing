import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Boxes,
  Building2,
  Database,
  FilePlus2,
  FileText,
  IndianRupee,
  Package,
  PackageX,
  RefreshCw,
  ShoppingCart,
  SlidersHorizontal,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { api } from '@/lib/api';
import { formatDateIN, formatINR } from '@/lib/format';

interface DashboardPayload {
  asOf: string;
  kpis: {
    salesToday: number;
    salesThisMonth: number;
    totalInvoices: number;
    totalCustomers: number;
    totalProducts: number;
    totalStockValueCost: number;
    totalStockValueSelling: number;
    lowStockCount: number;
    outOfStockCount: number;
    totalOutstandingPayments: number;
    totalPaymentsReceived: number;
    overdueInvoicesCount: number;
    overdueInvoicesAmount: number;
  };
  alerts: {
    lowStock: Array<{
      id: string;
      name: string;
      partNumber: string | null;
      currentStock: number;
      minimumStockLevel: number;
      unit: string;
    }>;
    outOfStock: Array<{
      id: string;
      name: string;
      partNumber: string | null;
      currentStock: number;
      minimumStockLevel: number;
      unit: string;
    }>;
  };
  recentInvoices: Array<{
    id: string;
    invoiceNumber: string;
    invoiceType: string;
    invoiceDate: string;
    dueDate: string | null;
    buyerName: string;
    hospitalName: string | null;
    grandTotal: string;
    balanceDue: string;
    status: string;
    paymentStatus: string;
  }>;
  recentPayments: Array<{
    id: string;
    receiptNumber: string;
    paymentDate: string;
    amount: string;
    paymentMethod: string;
    referenceNumber: string | null;
    customerName: string;
    hospitalName: string | null;
  }>;
  charts: {
    dailySales: Array<{ date: string; label: string; sales: number }>;
    monthlySales: Array<{ month: string; label: string; sales: number; invoices: number }>;
    topSellingProducts: Array<{
      name: string;
      shortName: string;
      partNumber: string;
      revenue: number;
      qty: number;
    }>;
    customerWiseSales: Array<{
      name: string;
      shortName: string;
      sales: number;
      invoices: number;
    }>;
    outstandingPayments: Array<{
      id: string;
      name: string;
      shortName: string;
      outstanding: number;
    }>;
  };
}

const WIDGET_STORAGE_KEY = 'siri_dashboard_widgets_v1';

interface WidgetPrefs {
  financialKpis: boolean;
  operationalKpis: boolean;
  salesTrends: boolean;
  breakdowns: boolean;
  stockAlerts: boolean;
  recentActivity: boolean;
}

const DEFAULT_WIDGETS: WidgetPrefs = {
  financialKpis: true,
  operationalKpis: true,
  salesTrends: true,
  breakdowns: true,
  stockAlerts: true,
  recentActivity: true,
};

function loadWidgetPrefs(): WidgetPrefs {
  try {
    const raw = localStorage.getItem(WIDGET_STORAGE_KEY);
    if (!raw) return DEFAULT_WIDGETS;
    return { ...DEFAULT_WIDGETS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_WIDGETS;
  }
}

export function DashboardPage() {
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [widgets, setWidgets] = useState<WidgetPrefs>(loadWidgetPrefs);
  const [customizeOpen, setCustomizeOpen] = useState(false);

  const toggleWidget = (key: keyof WidgetPrefs) => {
    setWidgets((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      try {
        localStorage.setItem(WIDGET_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const loadDashboard = async (forceRefresh = false) => {
    setLoading(true);
    setError(null);
    try {
      const res = forceRefresh
        ? await api.get<DashboardPayload>('/api/dashboard')
        : await api.getCached<DashboardPayload>('/api/dashboard', 15_000);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load dashboard metrics.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadDashboard(false);
  }, []);

  if (loading && !data) {
    return (
      <div className="p-12 text-center text-slate-500">
        Loading live business metrics from Neon PostgreSQL...
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-red-700 space-y-3">
        <p className="font-semibold">{error}</p>
        <button
          onClick={() => void loadDashboard()}
          className="px-4 py-2 rounded-lg bg-[#0F2744] text-white text-sm font-semibold"
        >
          Retry
        </button>
      </div>
    );
  }

  const k = data!.kpis;
  const c = data!.charts;

  return (
    <div className="space-y-6">
      {/* Header + Quick Actions */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-bold text-[#0F2744]">SIRI ENTERPRISES Dashboard</h1>
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
              <Database className="w-3 h-3" />
              Live DB
            </span>
          </div>
          <p className="text-sm text-slate-500 mt-0.5">
            Real-time orthopaedic billing, GST collections, inventory valuation, and hospital dues.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setCustomizeOpen((o) => !o)}
            className={`inline-flex min-h-[38px] items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-semibold transition ${
              customizeOpen
                ? 'border-[#0F2744] bg-[#0F2744] text-white'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            Customize
          </button>
          <button
            onClick={() => void loadDashboard(true)}
            className="inline-flex min-h-[38px] items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <Link
            to="/billing/new"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F2744] text-white text-xs font-semibold hover:bg-[#193A63] shadow-xs"
          >
            <FilePlus2 className="w-4 h-4" />
            New GST Bill
          </Link>
          <Link
            to="/payments"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800 shadow-xs"
          >
            <Wallet className="w-4 h-4" />
            Record Payment
          </Link>
          <Link
            to="/purchases"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-[#0F2744] hover:bg-slate-50"
          >
            <ShoppingCart className="w-4 h-4" />
            Add Purchase
          </Link>
        </div>
      </div>

      {/* Customizable Widgets Panel */}
      {customizeOpen && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <h2 className="text-xs font-bold uppercase tracking-wider text-[#0F2744]">
              Customize Dashboard Widgets
            </h2>
            <button
              type="button"
              onClick={() => {
                setWidgets(DEFAULT_WIDGETS);
                try {
                  localStorage.setItem(WIDGET_STORAGE_KEY, JSON.stringify(DEFAULT_WIDGETS));
                } catch {
                  // ignore
                }
              }}
              className="text-xs font-semibold text-blue-700 hover:underline"
            >
              Reset All
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {(
              [
                ['financialKpis', 'Financial KPIs'],
                ['operationalKpis', 'Operational KPIs'],
                ['salesTrends', 'Daily & Monthly Sales'],
                ['breakdowns', 'Product / Customer / Dues Charts'],
                ['stockAlerts', 'Low & Out-of-Stock Alerts'],
                ['recentActivity', 'Recent Invoices & Payments'],
              ] as Array<[keyof WidgetPrefs, string]>
            ).map(([key, label]) => (
              <label
                key={key}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={widgets[key]}
                  onChange={() => toggleWidget(key)}
                  className="rounded border-slate-300"
                />
                {label}
              </label>
            ))}
          </div>
        </div>
      )}

      {/* Row 1: 5 Primary Financial KPIs */}
      {widgets.financialKpis && (
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <KpiCard
          title="Total Sales Today"
          value={formatINR(k.salesToday)}
          icon={<IndianRupee className="w-4 h-4 text-[#0F2744]" />}
          tone="navy"
        />
        <KpiCard
          title="Total Sales This Month"
          value={formatINR(k.salesThisMonth)}
          icon={<TrendingUp className="w-4 h-4 text-blue-600" />}
        />
        <KpiCard
          title="Payments Received"
          value={formatINR(k.totalPaymentsReceived)}
          icon={<Wallet className="w-4 h-4 text-emerald-600" />}
          tone="green"
        />
        <KpiCard
          title="Outstanding Payments"
          value={formatINR(k.totalOutstandingPayments)}
          sub={
            k.overdueInvoicesCount > 0
              ? `${k.overdueInvoicesCount} overdue (${formatINR(k.overdueInvoicesAmount)})`
              : 'No overdue invoices'
          }
          icon={<AlertCircle className="w-4 h-4 text-red-600" />}
          tone={k.totalOutstandingPayments > 0 ? 'red' : 'default'}
        />
        <KpiCard
          title="Total Stock Value"
          value={formatINR(k.totalStockValueCost)}
          sub={`MRP / Selling: ${formatINR(k.totalStockValueSelling)}`}
          icon={<Boxes className="w-4 h-4 text-indigo-600" />}
        />
      </div>
      )}

      {/* Row 2: 5 Operational KPIs */}
      {widgets.operationalKpis && (
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
        <KpiCard
          title="Total Invoices"
          value={String(k.totalInvoices)}
          sub="Finalized GST invoices"
          icon={<FileText className="w-4 h-4 text-slate-600" />}
          to="/invoices"
        />
        <KpiCard
          title="Total Customers"
          value={String(k.totalCustomers)}
          sub="Hospitals & clinics"
          icon={<Building2 className="w-4 h-4 text-slate-600" />}
          to="/customers"
        />
        <KpiCard
          title="Total Products"
          value={String(k.totalProducts)}
          sub="Active ortho SKUs"
          icon={<Package className="w-4 h-4 text-slate-600" />}
          to="/products"
        />
        <KpiCard
          title="Low Stock Products"
          value={String(k.lowStockCount)}
          sub="At or below min level"
          icon={<AlertTriangle className="w-4 h-4 text-amber-600" />}
          tone={k.lowStockCount > 0 ? 'amber' : 'default'}
          to="/inventory"
        />
        <KpiCard
          title="Out of Stock Products"
          value={String(k.outOfStockCount)}
          sub="Zero stock SKUs"
          icon={<PackageX className="w-4 h-4 text-red-600" />}
          tone={k.outOfStockCount > 0 ? 'red' : 'default'}
          to="/inventory"
        />
      </div>
      )}

      {/* Charts Row 1: Daily Sales & Monthly Sales */}
      {widgets.salesTrends && (
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-sm font-bold text-[#0F2744]">Daily Sales (Last 30 Days)</h2>
              <p className="text-xs text-slate-500">Net finalized GST billing per day</p>
            </div>
            <Link to="/reports" className="text-xs font-semibold text-blue-700 hover:underline">
              Full Report
            </Link>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={c.dailySales}>
                <defs>
                  <linearGradient id="dailySalesFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#0F2744" stopOpacity={0.28} />
                    <stop offset="95%" stopColor="#0F2744" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="label" tick={{ fontSize: 10 }} interval={4} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip formatter={(v: number) => formatINR(v)} />
                <Area
                  type="monotone"
                  dataKey="sales"
                  name="Daily Sales"
                  stroke="#0F2744"
                  strokeWidth={2}
                  fill="url(#dailySalesFill)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-sm font-bold text-[#0F2744]">Monthly Sales (Last 12 Months)</h2>
              <p className="text-xs text-slate-500">Monthly revenue trend</p>
            </div>
            <Link to="/reports" className="text-xs font-semibold text-blue-700 hover:underline">
              GST Summary
            </Link>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={c.monthlySales}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip formatter={(v: number) => formatINR(v)} />
                <Bar dataKey="sales" name="Monthly Sales" fill="#1E4B7A" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
      )}

      {/* Charts Row 2: Top Selling Products, Customer-wise Sales, Outstanding Payments */}
      {widgets.breakdowns && (
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <ChartCard title="Top Selling Products" subtitle="By total billed revenue">
          {c.topSellingProducts.length === 0 ? (
            <EmptyChart message="Create finalized invoices to see top ortho instruments & implants." />
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={c.topSellingProducts} layout="vertical" margin={{ left: 10, right: 16 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis type="number" tick={{ fontSize: 10 }} />
                <YAxis dataKey="shortName" type="category" width={120} tick={{ fontSize: 10 }} />
                <Tooltip formatter={(v: number) => formatINR(v)} />
                <Bar dataKey="revenue" name="Revenue" fill="#0F2744" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </ChartCard>

        <ChartCard title="Customer-wise Sales" subtitle="Top hospitals & clinics">
          {c.customerWiseSales.length === 0 ? (
            <EmptyChart message="No customer sales recorded yet." />
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={c.customerWiseSales} layout="vertical" margin={{ left: 10, right: 16 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis type="number" tick={{ fontSize: 10 }} />
                <YAxis dataKey="shortName" type="category" width={120} tick={{ fontSize: 10 }} />
                <Tooltip formatter={(v: number) => formatINR(v)} />
                <Bar dataKey="sales" name="Net Sales" fill="#0D9488" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </ChartCard>

        <ChartCard title="Outstanding Payments" subtitle="Top pending customer balances">
          {c.outstandingPayments.length === 0 ? (
            <EmptyChart message="No outstanding customer balances." />
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={c.outstandingPayments} layout="vertical" margin={{ left: 10, right: 16 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis type="number" tick={{ fontSize: 10 }} />
                <YAxis dataKey="shortName" type="category" width={120} tick={{ fontSize: 10 }} />
                <Tooltip formatter={(v: number) => formatINR(v)} />
                <Bar dataKey="outstanding" name="Outstanding" fill="#DC2626" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </ChartCard>
      </div>
      )}

      {/* Stock Alert Strip (when applicable) */}
      {widgets.stockAlerts && (data!.alerts.outOfStock.length > 0 || data!.alerts.lowStock.length > 0) && (
        <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-4">
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-sm font-bold text-amber-900 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600" />
              Inventory Attention Required
            </h3>
            <Link
              to="/inventory"
              className="text-xs font-semibold text-[#0F2744] hover:underline inline-flex items-center gap-1"
            >
              Manage Stock <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
            {[...data!.alerts.outOfStock, ...data!.alerts.lowStock].slice(0, 6).map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between bg-white border border-amber-200/80 rounded-lg px-3 py-2 text-xs"
              >
                <div className="min-w-0 pr-2">
                  <div className="font-semibold text-slate-900 truncate">{item.name}</div>
                  {item.partNumber && (
                    <div className="font-mono text-[11px] text-slate-500">{item.partNumber}</div>
                  )}
                </div>
                <span
                  className={`px-2 py-0.5 rounded-full font-bold whitespace-nowrap ${
                    item.currentStock <= 0
                      ? 'bg-red-100 text-red-700'
                      : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {item.currentStock} {item.unit}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Recent Invoices & Recent Customer Payments */}
      {widgets.recentActivity && (
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200">
            <h2 className="text-sm font-bold text-[#0F2744]">Recent Invoices</h2>
            <Link
              to="/invoices"
              className="text-xs font-semibold text-blue-700 hover:underline inline-flex items-center gap-1"
            >
              View All <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-500 uppercase border-b">
                <tr>
                  <th className="px-4 py-2.5">Invoice #</th>
                  <th className="px-4 py-2.5">Buyer / Hospital</th>
                  <th className="px-4 py-2.5 text-right">Amount</th>
                  <th className="px-4 py-2.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data!.recentInvoices.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-8 text-center text-slate-400">
                      No invoices generated yet.
                    </td>
                  </tr>
                ) : (
                  data!.recentInvoices.map((inv) => (
                    <tr key={inv.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5">
                        <Link
                          to={`/invoices/${inv.id}`}
                          className="font-mono font-semibold text-[#0F2744] hover:underline"
                        >
                          {inv.invoiceNumber}
                        </Link>
                        <div className="text-[11px] text-slate-400">
                          {formatDateIN(inv.invoiceDate)}
                        </div>
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="font-medium text-slate-900">{inv.buyerName}</div>
                        {inv.hospitalName && (
                          <div className="text-[11px] text-slate-500">{inv.hospitalName}</div>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right font-semibold text-slate-900 whitespace-nowrap">
                        {formatINR(inv.grandTotal)}
                      </td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                            inv.status === 'CANCELLED'
                              ? 'bg-slate-100 text-slate-500'
                              : inv.status === 'DRAFT'
                                ? 'bg-amber-50 text-amber-700'
                                : inv.paymentStatus === 'PAID'
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : 'bg-blue-50 text-blue-700'
                          }`}
                        >
                          {inv.status === 'FINALIZED' ? inv.paymentStatus.replace('_', ' ') : inv.status}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200">
            <h2 className="text-sm font-bold text-[#0F2744]">Recent Customer Payments</h2>
            <Link
              to="/payments"
              className="text-xs font-semibold text-blue-700 hover:underline inline-flex items-center gap-1"
            >
              View All <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-500 uppercase border-b">
                <tr>
                  <th className="px-4 py-2.5">Receipt #</th>
                  <th className="px-4 py-2.5">Customer / Hospital</th>
                  <th className="px-4 py-2.5">Mode</th>
                  <th className="px-4 py-2.5 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data!.recentPayments.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-8 text-center text-slate-400">
                      No payments recorded yet.
                    </td>
                  </tr>
                ) : (
                  data!.recentPayments.map((pay) => (
                    <tr key={pay.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5">
                        <div className="font-mono font-semibold text-[#0F2744]">
                          {pay.receiptNumber}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {formatDateIN(pay.paymentDate)}
                        </div>
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="font-medium text-slate-900">{pay.customerName}</div>
                        {pay.hospitalName && (
                          <div className="text-[11px] text-slate-500">{pay.hospitalName}</div>
                        )}
                      </td>
                      <td className="px-4 py-2.5">
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-medium">
                          {pay.paymentMethod}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right font-bold text-emerald-700 whitespace-nowrap">
                        {formatINR(pay.amount)}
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
    </div>
  );
}

function KpiCard({
  title,
  value,
  sub,
  icon,
  tone = 'default',
  to,
}: {
  title: string;
  value: string;
  sub?: string;
  icon: React.ReactNode;
  tone?: 'default' | 'navy' | 'green' | 'amber' | 'red';
  to?: string;
}) {
  const valueColors = {
    default: 'text-slate-900',
    navy: 'text-[#0F2744]',
    green: 'text-emerald-700',
    amber: 'text-amber-700',
    red: 'text-red-600',
  };

  const inner = (
    <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs hover:border-slate-300 transition h-full">
      <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500">
        <span className="truncate">{title}</span>
        {icon}
      </div>
      <p className={`mt-2 text-xl font-extrabold truncate ${valueColors[tone]}`}>{value}</p>
      {sub && <p className="mt-1 text-[11px] text-slate-500 truncate">{sub}</p>}
    </div>
  );

  return to ? <Link to={to}>{inner}</Link> : inner;
}

function ChartCard({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  return (
    <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs">
      <h2 className="text-sm font-bold text-[#0F2744]">{title}</h2>
      <p className="text-xs text-slate-500 mb-3">{subtitle}</p>
      <div className="h-60">{children}</div>
    </div>
  );
}

function EmptyChart({ message }: { message: string }) {
  return (
    <div className="h-full flex items-center justify-center text-center px-6 text-xs text-slate-400 bg-slate-50/70 rounded-lg border border-dashed border-slate-200">
      {message}
    </div>
  );
}
