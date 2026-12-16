import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from '@/context/AuthContext';
import { ProtectedRoute } from '@/components/ProtectedRoute';
import { Layout } from '@/components/Layout';
import { LoginPage } from '@/pages/LoginPage';
import { SetupOwnerPage } from '@/pages/SetupOwnerPage';
import { ForgotPasswordPage } from '@/pages/ForgotPasswordPage';
import { ResetPasswordPage } from '@/pages/ResetPasswordPage';
import { SettingsPhase1Page } from '@/pages/SettingsPhase1Page';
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
              <Route
                path="billing/new"
                element={
                  <ModuleShellPage
                    title="New GST Tax Invoice"
                    phase="Scheduled for Phase 3"
                    description="Create Indian GST invoices with intra-state CGST/SGST and inter-state IGST, batch selection, automatic stock deduction, and A4 PDF generation."
                  />
                }
              />
              <Route
                path="invoices"
                element={
                  <ModuleShellPage
                    title="All Invoices"
                    phase="Scheduled for Phase 3"
                    description="Manage draft, finalized, and cancelled GST invoices, credit/debit notes, PDF downloads, and WhatsApp/Email sharing."
                  />
                }
              />
              <Route
                path="products"
                element={
                  <ModuleShellPage
                    title="Ortho Products Catalogue"
                    phase="Scheduled for Phase 2"
                    description="Manage orthopaedic instruments, screws, plates, and implants with part numbers, sizes, diameters, lengths, materials, HSN codes, and CSV/Excel import-export."
                  />
                }
              />
              <Route
                path="inventory"
                element={
                  <ModuleShellPage
                    title="Batch-Wise Inventory & Stock Ledger"
                    phase="Scheduled for Phase 3"
                    description="Monitor batch stock, low-stock and out-of-stock alerts, authorized adjustments, and complete stock movement history."
                  />
                }
              />
              <Route
                path="customers"
                element={
                  <ModuleShellPage
                    title="Hospitals, Doctors & Customers"
                    phase="Scheduled for Phase 2"
                    description="Manage hospitals, clinics, doctors, GSTINs, billing/shipping addresses, invoice histories, and outstanding balances."
                  />
                }
              />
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
              <Route
                path="purchases"
                element={
                  <ModuleShellPage
                    title="Purchases & Stock Inward"
                    phase="Scheduled for Phase 3"
                    description="Record supplier purchase invoices, upload purchase PDFs, and automatically add batch stock into inventory."
                  />
                }
              />
              <Route
                path="suppliers"
                element={
                  <ModuleShellPage
                    title="Suppliers Directory"
                    phase="Scheduled for Phase 2"
                    description="Manage ortho implant & surgical instrument suppliers, GSTINs, contact details, and purchase histories."
                  />
                }
              />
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
              <Route path="settings" element={<SettingsPhase1Page />} />
            </Route>
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}
export default App;
