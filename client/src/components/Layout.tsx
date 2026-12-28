import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  FilePlus2,
  FileText,
  Package,
  Boxes,
  Building2,
  IndianRupee,
  ShoppingCart,
  Truck,
  BarChart3,
  Settings,
  LogOut,
  Menu,
  X,
  Smartphone,
  Download,
  Copy,
  Check,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { BrandMark } from './BrandMark';
import { OfflineModeBanner, SyncStatusBadge } from './SyncStatusBar';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const NAV_ITEMS = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/billing/new', label: 'New Bill', icon: FilePlus2 },
  { to: '/invoices', label: 'All Invoices', icon: FileText },
  { to: '/products', label: 'Products', icon: Package },
  { to: '/inventory', label: 'Inventory', icon: Boxes },
  { to: '/customers', label: 'Customers', icon: Building2 },
  { to: '/payments', label: 'Payments', icon: IndianRupee },
  { to: '/purchases', label: 'Purchases', icon: ShoppingCart },
  { to: '/suppliers', label: 'Suppliers', icon: Truck },
  { to: '/reports', label: 'Reports', icon: BarChart3 },
  { to: '/settings', label: 'Settings', icon: Settings },
];

const MOBILE_QUICK_NAV = [
  { to: '/', label: 'Home', icon: LayoutDashboard, end: true },
  { to: '/billing/new', label: 'Bill', icon: FilePlus2 },
  { to: '/invoices', label: 'Invoices', icon: FileText },
  { to: '/products', label: 'Products', icon: Package },
];

export function Layout() {
  const { logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalledApp, setIsInstalledApp] = useState(false);
  const [mobileInstallModalOpen, setMobileInstallModalOpen] = useState(false);
  const [copiedAppUrl, setCopiedAppUrl] = useState(false);

  // Close mobile drawer automatically on route change
  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname]);

  // Listen for native PWA install prompt (Android Chrome / Edge / Desktop Chrome)
  useEffect(() => {
    const checkStandalone = () =>
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true;

    setIsInstalledApp(checkStandalone());

    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    const handleInstalled = () => {
      setIsInstalledApp(true);
      setInstallPrompt(null);
      setMobileInstallModalOpen(false);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, []);

  async function handleDownloadMobileApp() {
    if (installPrompt) {
      try {
        await installPrompt.prompt();
        const choice = await installPrompt.userChoice;
        if (choice.outcome === 'accepted') {
          setIsInstalledApp(true);
          setInstallPrompt(null);
        }
        return;
      } catch {
        // fallback to manual install guide modal
      }
    }
    setMobileMenuOpen(false);
    setMobileInstallModalOpen(true);
  }

  async function handleCopyMobileUrl() {
    const mobileUrl = 'https://siri-enterprises-billing.vercel.app';
    try {
      await navigator.clipboard.writeText(mobileUrl);
      setCopiedAppUrl(true);
      setTimeout(() => setCopiedAppUrl(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  }

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await logout();
      navigate('/login', { replace: true });
    } finally {
      setLoggingOut(false);
    }
  }

  const sidebarContent = (
    <div className="flex h-full flex-col bg-navy-900 text-slate-100">
      <div className="flex h-16 items-center justify-between border-b border-white/10 px-4">
        <BrandMark dark />
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 lg:hidden"
          aria-label="Close navigation menu"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
        {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            onClick={() => setMobileMenuOpen(false)}
            className={({ isActive }) =>
              `flex min-h-[42px] items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                isActive
                  ? 'bg-white text-navy-900 shadow-sm'
                  : 'text-slate-200 hover:bg-white/10 hover:text-white'
              }`
            }
          >
            <Icon className="h-4 w-4 shrink-0" />
            <span className="truncate">{label}</span>
          </NavLink>
        ))}
      </nav>

      <div className="border-t border-white/10 p-3 space-y-2">
        {!isInstalledApp && (
          <button
            type="button"
            onClick={() => void handleDownloadMobileApp()}
            className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-lg bg-blue-500/20 border border-blue-400/30 px-3 py-2 text-xs font-semibold text-blue-100 transition-colors hover:bg-blue-500/30"
          >
            <Smartphone className="h-4 w-4 shrink-0" />
            <span>Download Mobile App</span>
          </button>
        )}

        <button
          type="button"
          onClick={handleLogout}
          disabled={loggingOut}
          className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-xs font-semibold text-slate-200 transition-colors hover:bg-white/15 disabled:opacity-60"
        >
          <LogOut className="h-3.5 w-3.5" />
          {loggingOut ? 'Signing out...' : 'Sign Out'}
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen w-full max-w-full overflow-x-hidden bg-slate-50">
      {/* Desktop Sidebar */}
      <aside className="no-print hidden w-64 shrink-0 lg:fixed lg:inset-y-0 lg:flex lg:flex-col">
        {sidebarContent}
      </aside>

      {/* Mobile & Tablet Slide-over Drawer */}
      {mobileMenuOpen && (
        <div className="no-print fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-900/60 backdrop-blur-[1px]"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative z-10 flex w-72 max-w-[85vw] flex-col shadow-2xl">
            {sidebarContent}
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col lg:pl-64">
        <header className="no-print sticky top-0 z-30 flex h-14 sm:h-16 items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 lg:hidden"
              aria-label="Open menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="lg:hidden shrink-0">
              <BrandMark compact />
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-bold text-navy-900">
                SIRI ENTERPRISES
                <span className="hidden sm:inline font-semibold text-slate-600">
                  {' '}— Billing &amp; Inventory
                </span>
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <SyncStatusBadge />
            <NavLink
              to="/billing/new"
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-navy-900 px-3 py-2 text-xs font-semibold text-white hover:bg-navy-800 shadow-xs"
            >
              <FilePlus2 className="h-3.5 w-3.5" />
              <span className="hidden xs:inline sm:inline">New Bill</span>
            </NavLink>
          </div>
        </header>

        <main className="flex-1 min-w-0 p-3 sm:p-6 lg:p-8 pb-20 lg:pb-8">
          <OfflineModeBanner />
          <Outlet />
        </main>
      </div>

      {/* Mobile App Download / Install Guide Modal */}
      {mobileInstallModalOpen && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-[1px]">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-navy-900 text-white">
                  <Download className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-navy-900">Download SIRI Mobile App</h3>
                  <p className="text-xs text-slate-500">Install on Android or iPhone Home Screen</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileInstallModalOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                aria-label="Close download dialog"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3 text-xs text-slate-700">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <p className="font-semibold text-navy-900">App Link for Your Phone</p>
                <div className="mt-1.5 flex items-center gap-2">
                  <code className="flex-1 truncate rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-[11px] text-slate-800">
                    https://siri-enterprises-billing.vercel.app
                  </code>
                  <button
                    type="button"
                    onClick={() => void handleCopyMobileUrl()}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-navy-900 px-3 py-1.5 font-semibold text-white hover:bg-navy-800"
                  >
                    {copiedAppUrl ? (
                      <>
                        <Check className="h-3.5 w-3.5" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Copy
                      </>
                    )}
                  </button>
                </div>
              </div>

              <div className="rounded-xl border border-slate-100 bg-white p-3 space-y-1.5">
                <p className="font-bold text-navy-900">Android (Chrome)</p>
                <ol className="list-decimal pl-4 space-y-1 text-slate-600">
                  <li>Open the link above in <strong>Chrome</strong> on your phone.</li>
                  <li>Tap the <strong>3 dots (⋮)</strong> menu in the top-right corner.</li>
                  <li>Tap <strong>Install app</strong> (or <strong>Add to Home screen</strong>).</li>
                </ol>
              </div>

              <div className="rounded-xl border border-slate-100 bg-white p-3 space-y-1.5">
                <p className="font-bold text-navy-900">iPhone (Safari)</p>
                <ol className="list-decimal pl-4 space-y-1 text-slate-600">
                  <li>Open the link above in <strong>Safari</strong>.</li>
                  <li>Tap the <strong>Share</strong> button at the bottom of the screen.</li>
                  <li>Tap <strong>Add to Home Screen</strong> and confirm <strong>Add</strong>.</li>
                </ol>
              </div>
            </div>

            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={() => setMobileInstallModalOpen(false)}
                className="rounded-lg bg-navy-900 px-4 py-2 text-xs font-semibold text-white hover:bg-navy-800"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mobile / Tablet Bottom Quick-Access Bar */}
      <nav
        aria-label="Quick navigation"
        className="no-print fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-slate-200 bg-white/95 backdrop-blur-xs lg:hidden safe-bottom"
      >
        {MOBILE_QUICK_NAV.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) =>
              `flex flex-col items-center justify-center gap-0.5 py-2 text-[11px] font-semibold transition-colors ${
                isActive ? 'text-navy-900' : 'text-slate-500 hover:text-slate-800'
              }`
            }
          >
            <Icon className="h-5 w-5" />
            <span>{label}</span>
          </NavLink>
        ))}
        <button
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          className="flex flex-col items-center justify-center gap-0.5 py-2 text-[11px] font-semibold text-slate-500 hover:text-slate-800"
        >
          <Menu className="h-5 w-5" />
          <span>More</span>
        </button>
      </nav>
    </div>
  );
}
