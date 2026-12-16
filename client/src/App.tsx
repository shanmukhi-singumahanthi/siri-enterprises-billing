import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from '@/context/AuthContext';
import { ProtectedRoute } from '@/components/ProtectedRoute';
import { Layout } from '@/components/Layout';
import { LoginPage } from '@/pages/LoginPage';
import { SetupOwnerPage } from '@/pages/SetupOwnerPage';
import { ForgotPasswordPage } from '@/pages/ForgotPasswordPage';
import { ResetPasswordPage } from '@/pages/ResetPasswordPage';
import { SettingsPage } from '@/pages/SettingsPage';
import { ProductsPage } from '@/pages/ProductsPage';
import { CustomersPage } from '@/pages/CustomersPage';
import { SuppliersPage } from '@/pages/SuppliersPage';
import { NewBillPage } from '@/pages/NewBillPage';
import { InvoicesPage } from '@/pages/InvoicesPage';
import { InvoiceDetailPage } from '@/pages/InvoiceDetailPage';
import { InventoryPage } from '@/pages/InventoryPage';
import { PurchasesPage } from '@/pages/PurchasesPage';
import { ModuleShellPage } from '@/pages/ModuleShellPage';

export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          {/* Public Auth Routes */}
          <Route path="/login" element={<LoginPage />} />
          <Route path="/setup" element={<SetupOwnerPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />

          {/* Protected Single-Owner Business Routes */}
          <Route element={<ProtectedRoute />}>
            <Route element={<Layout />}>
              <Route
                index
                element={
                  <ModuleShellPage
                    title="Business Dashboard"
                    phase="Phase 1 Ready • Analytics in Phase 5"
                    description="Real-time sales, GST collections, inventory value, and outstanding hospital balances backed by Neon PostgreSQL."
                    showHealth
                  />
                }
              />
              <Route path="billing/new" element={<NewBillPage />} />
              <Route path="billing/edit/:id" element={<NewBillPage />} />
              <Route path="invoices" element={<InvoicesPage />} />
              <Route path="invoices/:id" element={<InvoiceDetailPage />} />
              <Route path="products" element={<ProductsPage />} />
              <Route path="inventory" element={<InventoryPage />} />
              <Route path="customers" element={<CustomersPage />} />
              <Route
                path="payments"
                element={
                  <ModuleShellPage
                    title="Payments & Collections"
                    phase="Scheduled for Phase 4"
                    description="Record Cash, UPI, Bank Transfer, and Cheque payments, allocate payments across multiple invoices, track overdue bills, and issue receipts."
                  />
                }
              />
              <Route path="purchases" element={<PurchasesPage />} />
              <Route path="suppliers" element={<SuppliersPage />} />
              <Route
                path="reports"
                element={
                  <ModuleShellPage
                    title="Reports & Business Analytics"
                    phase="Scheduled for Phase 4"
                    description="Generate Daily/Monthly/Annual Sales, GST Summaries, Inventory Valuation, Outstanding Reports, and Gross Margin vs Net Profit exports."
                  />
                }
              />
              <Route path="settings" element={<SettingsPage />} />
            </Route>
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}
export default App;
