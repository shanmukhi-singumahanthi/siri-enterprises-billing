import { memo } from 'react';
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
import { formatINR } from '@/lib/format';

export interface DashboardChartsData {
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
}

interface Props {
  charts: DashboardChartsData;
  showSalesTrends: boolean;
  showBreakdowns: boolean;
}

export const DashboardCharts = memo(function DashboardCharts({
  charts: c,
  showSalesTrends,
  showBreakdowns,
}: Props) {
  return (
    <>
      {showSalesTrends && (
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
                    isAnimationActive={false}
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
                  <Bar
                    dataKey="sales"
                    name="Monthly Sales"
                    fill="#1E4B7A"
                    radius={[4, 4, 0, 0]}
                    isAnimationActive={false}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {showBreakdowns && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <ChartCard title="Top Selling Products" subtitle="By total billed revenue">
            {c.topSellingProducts.length === 0 ? (
              <EmptyChart message="Create finalized invoices to see top ortho instruments & implants." />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={c.topSellingProducts}
                  layout="vertical"
                  margin={{ left: 10, right: 16 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis type="number" tick={{ fontSize: 10 }} />
                  <YAxis dataKey="shortName" type="category" width={120} tick={{ fontSize: 10 }} />
                  <Tooltip formatter={(v: number) => formatINR(v)} />
                  <Bar
                    dataKey="revenue"
                    name="Revenue"
                    fill="#0F2744"
                    radius={[0, 4, 4, 0]}
                    isAnimationActive={false}
                  />
                </BarChart>
              </ResponsiveContainer>
            )}
          </ChartCard>

          <ChartCard title="Customer-wise Sales" subtitle="Top hospitals & clinics">
            {c.customerWiseSales.length === 0 ? (
              <EmptyChart message="No customer sales recorded yet." />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={c.customerWiseSales}
                  layout="vertical"
                  margin={{ left: 10, right: 16 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis type="number" tick={{ fontSize: 10 }} />
                  <YAxis dataKey="shortName" type="category" width={120} tick={{ fontSize: 10 }} />
                  <Tooltip formatter={(v: number) => formatINR(v)} />
                  <Bar
                    dataKey="sales"
                    name="Net Sales"
                    fill="#0D9488"
                    radius={[0, 4, 4, 0]}
                    isAnimationActive={false}
                  />
                </BarChart>
              </ResponsiveContainer>
            )}
          </ChartCard>

          <ChartCard title="Outstanding Payments" subtitle="Top pending customer balances">
            {c.outstandingPayments.length === 0 ? (
              <EmptyChart message="No outstanding customer balances." />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={c.outstandingPayments}
                  layout="vertical"
                  margin={{ left: 10, right: 16 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis type="number" tick={{ fontSize: 10 }} />
                  <YAxis dataKey="shortName" type="category" width={120} tick={{ fontSize: 10 }} />
                  <Tooltip formatter={(v: number) => formatINR(v)} />
                  <Bar
                    dataKey="outstanding"
                    name="Outstanding"
                    fill="#DC2626"
                    radius={[0, 4, 4, 0]}
                    isAnimationActive={false}
                  />
                </BarChart>
              </ResponsiveContainer>
            )}
          </ChartCard>
        </div>
      )}
    </>
  );
});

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
