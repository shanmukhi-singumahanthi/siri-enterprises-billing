import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Building2,
  Landmark,
  Tags,
  DatabaseBackup,
  ShieldCheck,
  Save,
  Upload,
  Plus,
  Trash2,
  Download,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Lock,
  History,
  WifiOff,
  Users,
  KeyRound,
  UserPlus,
} from 'lucide-react';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/context/AuthContext';
import { OfflineManagementPanel } from '@/components/OfflineManagementPanel';
import { INDIAN_STATES, type AuthorizedRole } from '@shared/types';

interface CompanySettingsData {
  id: number;
  companyName: string;
  tagline: string;
  partnerBrand: string;
  ownerName: string;
  businessCategory: string;
  addressLine1: string;
  city: string;
  district: string;
  state: string;
  stateCode: string;
  pincode: string;
  country: string;
  phonePrimary: string;
  phoneSecondary: string | null;
  emailPrimary: string;
  emailSecondary: string | null;
  gstin: string;
  msmeNumber: string;
  logoUrl: string | null;
  partnerLogoUrl: string | null;
  bankName: string | null;
  bankBranch: string | null;
  bankAccountNumber: string | null;
  bankIfsc: string | null;
  bankAccountHolder: string | null;
  upiId: string | null;
  invoicePrefix: string;
  invoiceNumberFormat: string;
  defaultPaymentTerms: string;
  defaultGstRate: string;
  defaultLowStockThreshold: number;
  invoiceDeclaration: string;
  invoiceTerms: string;
  availableUnits: string[];
  gstRates: number[];
}

interface ProductCategory {
  id: string;
  name: string;
  description: string | null;
}

interface AuditLogRow {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  ipAddress: string | null;
  createdAt: string;
}

interface ManagedAccountRow {
  id: string;
  fullName: string;
  email: string;
  role: AuthorizedRole;
  isActive: boolean;
  lastLoginAt: string | null;
  passwordChangedAt: string | null;
  createdAt: string;
}

type TabKey = 'company' | 'billing' | 'categories' | 'offline' | 'backup' | 'security';

export function SettingsPage() {
  const { user, refreshStatus } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = (searchParams.get('tab') as TabKey) || 'company';
  const [activeTab, setActiveTab] = useState<TabKey>(
    ['company', 'billing', 'categories', 'offline', 'backup', 'security'].includes(initialTab)
      ? initialTab
      : 'company'
  );

  useEffect(() => {
    const paramTab = searchParams.get('tab') as TabKey | null;
    if (
      paramTab &&
      ['company', 'billing', 'categories', 'offline', 'backup', 'security'].includes(paramTab)
    ) {
      setActiveTab(paramTab);
    }
  }, [searchParams]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  const [form, setForm] = useState<CompanySettingsData | null>(null);
  const [unitsText, setUnitsText] = useState('');
  const [gstRatesText, setGstRatesText] = useState('');
  const [categories, setCategories] = useState<ProductCategory[]>([]);
  const [newCatName, setNewCatName] = useState('');
  const [newCatDesc, setNewCatDesc] = useState('');
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);

  // Change password state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);

  // Owner profile state
  const [ownerFullName, setOwnerFullName] = useState(user?.fullName || '');
  const [ownerEmail, setOwnerEmail] = useState(user?.email || '');
  const [savingProfile, setSavingProfile] = useState(false);

  // Administrator-only User Access Management state (strictly max 1 ADMIN + 1 OWNER)
  const isAdmin = user?.role === 'ADMIN';
  const [managedUsers, setManagedUsers] = useState<ManagedAccountRow[]>([]);
  const [managedUsersReadOnlyOffline, setManagedUsersReadOnlyOffline] = useState(false);
  const [loadingManagedUsers, setLoadingManagedUsers] = useState(false);
  const [editingAccountId, setEditingAccountId] = useState<string | null>(null);
  const [editAccName, setEditAccName] = useState('');
  const [editAccEmail, setEditAccEmail] = useState('');
  const [editAccActive, setEditAccActive] = useState(true);
  const [savingAccount, setSavingAccount] = useState(false);
  const [resetTargetId, setResetTargetId] = useState<string | null>(null);
  const [adminResetPassword, setAdminResetPassword] = useState('');
  const [adminResetConfirm, setAdminResetConfirm] = useState('');
  const [resettingAccountPwd, setResettingAccountPwd] = useState(false);
  const [newAccRole, setNewAccRole] = useState<AuthorizedRole>('OWNER');
  const [newAccName, setNewAccName] = useState('');
  const [newAccEmail, setNewAccEmail] = useState('');
  const [newAccPassword, setNewAccPassword] = useState('');
  const [creatingAccount, setCreatingAccount] = useState(false);

  async function loadManagedUsers() {
    if (!isAdmin) return;
    setLoadingManagedUsers(true);
    try {
      const res = await apiRequest<{
        users: ManagedAccountRow[];
        readOnlyOffline?: boolean;
      }>('/api/auth/users');
      setManagedUsers(res.users);
      setManagedUsersReadOnlyOffline(Boolean(res.readOnlyOffline));
      const hasOwner = res.users.some((u) => u.role === 'OWNER');
      setNewAccRole(hasOwner ? 'ADMIN' : 'OWNER');
    } catch {
      // ignore if user is not admin or offline error
    } finally {
      setLoadingManagedUsers(false);
    }
  }

  async function handleSaveManagedAccount(e: FormEvent) {
    e.preventDefault();
    if (!editingAccountId) return;
    setFeedback(null);
    setSavingAccount(true);
    try {
      const res = await apiRequest<{ message: string }>(`/api/auth/users/${editingAccountId}`, {
        method: 'PUT',
        body: JSON.stringify({
          fullName: editAccName.trim(),
          email: editAccEmail.trim(),
          isActive: editAccActive,
        }),
      });
      setEditingAccountId(null);
      await loadManagedUsers();
      await refreshStatus();
      setFeedback({ type: 'success', text: res.message });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to update authorized account.',
      });
    } finally {
      setSavingAccount(false);
    }
  }

  async function handleAdminResetAccountPassword(e: FormEvent) {
    e.preventDefault();
    if (!resetTargetId) return;
    setFeedback(null);
    if (adminResetPassword !== adminResetConfirm) {
      setFeedback({ type: 'error', text: 'New password and confirmation do not match.' });
      return;
    }
    setResettingAccountPwd(true);
    try {
      const res = await apiRequest<{ message: string }>(
        `/api/auth/users/${resetTargetId}/reset-password`,
        {
          method: 'POST',
          body: JSON.stringify({ newPassword: adminResetPassword }),
        }
      );
      setResetTargetId(null);
      setAdminResetPassword('');
      setAdminResetConfirm('');
      setFeedback({ type: 'success', text: res.message });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to reset account password.',
      });
    } finally {
      setResettingAccountPwd(false);
    }
  }

  async function handleCreateMissingAccount(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setCreatingAccount(true);
    try {
      const res = await apiRequest<{ message: string }>('/api/auth/users', {
        method: 'POST',
        body: JSON.stringify({
          fullName: newAccName.trim(),
          email: newAccEmail.trim(),
          role: newAccRole,
          password: newAccPassword,
        }),
      });
      setNewAccName('');
      setNewAccEmail('');
      setNewAccPassword('');
      await loadManagedUsers();
      setFeedback({ type: 'success', text: res.message });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to create authorized account.',
      });
    } finally {
      setCreatingAccount(false);
    }
  }

  useEffect(() => {
    if (user) {
      setOwnerFullName(user.fullName);
      setOwnerEmail(user.email);
    }
  }, [user]);

  async function handleSaveOwnerProfile(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setSavingProfile(true);
    try {
      const res = await apiRequest<{ message: string }>('/api/auth/profile', {
        method: 'PUT',
        body: JSON.stringify({ fullName: ownerFullName, email: ownerEmail }),
      });
      await refreshStatus();
      setFeedback({ type: 'success', text: res.message });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to update owner profile.',
      });
    } finally {
      setSavingProfile(false);
    }
  }

  // Restore state
  const [restoring, setRestoring] = useState(false);

  async function loadSettings() {
    setLoading(true);
    try {
      const data = await apiRequest<{
        settings: CompanySettingsData;
        categories: ProductCategory[];
      }>('/api/settings');
      setForm(data.settings);
      setUnitsText((data.settings.availableUnits || []).join(', '));
      setGstRatesText((data.settings.gstRates || []).join(', '));
      setCategories(data.categories);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to load company settings.',
      });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadSettings();
  }, []);

  useEffect(() => {
    if (activeTab === 'security') {
      apiRequest<{ logs: AuditLogRow[] }>('/api/settings/audit-logs?limit=40')
        .then((res) => setAuditLogs(res.logs))
        .catch(() => {});
      if (isAdmin) {
        void loadManagedUsers();
      }
    }
  }, [activeTab, isAdmin]);

  function handleLogoUpload(field: 'logoUrl' | 'partnerLogoUrl', e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !form) return;
    if (file.size > 1_000_000) {
      setFeedback({ type: 'error', text: 'Logo image must be under 1 MB.' });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setForm((prev) => (prev ? { ...prev, [field]: String(reader.result) } : prev));
    };
    reader.readAsDataURL(file);
  }

  async function handleSaveSettings(e: FormEvent) {
    e.preventDefault();
    if (!form) return;
    setFeedback(null);
    setSaving(true);
    try {
      const parsedUnits = unitsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const parsedRates = gstRatesText
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isFinite(n) && n >= 0 && n <= 28);

      const res = await apiRequest<{ message: string; settings: CompanySettingsData }>(
        '/api/settings',
        {
          method: 'PUT',
          body: JSON.stringify({
            ...form,
            defaultGstRate: Number(form.defaultGstRate),
            availableUnits: parsedUnits.length ? parsedUnits : ['Nos', 'Pcs', 'Set', 'Box'],
            gstRates: parsedRates.length ? parsedRates : [0, 5, 12, 18, 28],
          }),
        }
      );
      setForm(res.settings);
      setUnitsText(res.settings.availableUnits.join(', '));
      setGstRatesText(res.settings.gstRates.join(', '));
      await refreshStatus();
      setFeedback({ type: 'success', text: res.message });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to save settings.',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleAddCategory(e: FormEvent) {
    e.preventDefault();
    if (!newCatName.trim()) return;
    setFeedback(null);
    try {
      const res = await apiRequest<{ category: ProductCategory }>('/api/settings/categories', {
        method: 'POST',
        body: JSON.stringify({ name: newCatName.trim(), description: newCatDesc.trim() || null }),
      });
      setCategories((prev) =>
        [...prev, res.category].sort((a, b) => a.name.localeCompare(b.name))
      );
      setNewCatName('');
      setNewCatDesc('');
      setFeedback({ type: 'success', text: `Category "${res.category.name}" added.` });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to add category.',
      });
    }
  }

  async function handleDeleteCategory(id: string, name: string) {
    if (!confirm(`Delete category "${name}"?`)) return;
    setFeedback(null);
    try {
      await apiRequest(`/api/settings/categories/${id}`, { method: 'DELETE' });
      setCategories((prev) => prev.filter((c) => c.id !== id));
      setFeedback({ type: 'success', text: `Category "${name}" deleted.` });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to delete category.',
      });
    }
  }

  async function handleChangePassword(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    if (newPassword !== confirmPassword) {
      setFeedback({ type: 'error', text: 'New password and confirmation do not match.' });
      return;
    }
    setChangingPassword(true);
    try {
      const res = await apiRequest<{ message: string }>('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setFeedback({ type: 'success', text: res.message });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to change password.',
      });
    } finally {
      setChangingPassword(false);
    }
  }

  async function handleRestoreFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!confirm('Restore master records from this backup file? Existing records will be preserved safely.')) {
      e.target.value = '';
      return;
    }
    setRestoring(true);
    setFeedback(null);
    try {
      const text = await file.text();
      const backup = JSON.parse(text);
      const res = await apiRequest<{ message: string }>('/api/settings/restore', {
        method: 'POST',
        body: JSON.stringify({ confirmRestore: true, backup }),
      });
      setFeedback({ type: 'success', text: res.message });
      await loadSettings();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Invalid backup file or restore failed.',
      });
    } finally {
      setRestoring(false);
      e.target.value = '';
    }
  }

  if (loading || !form) {
    return (
      <div className="flex items-center justify-center py-20 text-slate-500">
        <Loader2 className="h-6 w-6 animate-spin text-navy-900" />
        <span className="ml-2 text-sm">Loading settings...</span>
      </div>
    );
  }

  const tabs: Array<{ key: TabKey; label: string; icon: typeof Building2 }> = [
    { key: 'company', label: 'Company & Branding', icon: Building2 },
    { key: 'billing', label: 'Bank, GST & Invoice', icon: Landmark },
    { key: 'categories', label: 'Categories', icon: Tags },
    { key: 'offline', label: 'Offline, Sync & Local Backups', icon: WifiOff },
    { key: 'backup', label: 'Cloud Backup & Restore', icon: DatabaseBackup },
    { key: 'security', label: 'Account & Security', icon: ShieldCheck },
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-navy-900">Business Settings</h1>
        <p className="mt-1 text-sm text-slate-600">
          Update SIRI ENTERPRISES profile, logos, GST &amp; bank details, invoice format, product
          categories, backups, and account security.
        </p>
      </div>

      {/* Tab Strip */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        {tabs.map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            type="button"
            onClick={() => {
              setActiveTab(key);
              setSearchParams(key === 'company' ? {} : { tab: key });
              setFeedback(null);
            }}
            className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors ${
              activeTab === key
                ? 'bg-navy-900 text-white shadow-xs'
                : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'
            }`}
          >
            <Icon className="h-4 w-4" />
            {label}
          </button>
        ))}
      </div>

      {feedback && (
        <div
          className={`flex items-start gap-2.5 rounded-lg border p-3.5 text-sm ${
            feedback.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-700'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          ) : (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {activeTab === 'offline' && <OfflineManagementPanel />}

      {(activeTab === 'company' || activeTab === 'billing') && (
        <form onSubmit={handleSaveSettings} className="space-y-6">
          {activeTab === 'company' && (
            <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs space-y-6">
              {/* Branding Preview */}
              <div className="grid gap-6 md:grid-cols-2 rounded-lg border border-slate-100 bg-slate-50 p-4">
                <div className="flex items-center gap-4">
                  <div className="flex h-16 w-20 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white p-1.5">
                    <img
                      src={form.logoUrl || '/siri-logo.svg'}
                      alt="SIRI ENTERPRISES Logo"
                      className="max-h-full max-w-full object-contain"
                    />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                      Main Company Logo (SIRI ENTERPRISES)
                    </p>
                    <label className="mt-2 inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50">
                      <Upload className="h-3.5 w-3.5" />
                      Upload Logo
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => handleLogoUpload('logoUrl', e)}
                      />
                    </label>
                  </div>
                </div>

                <div className="flex items-center gap-4">
                  <div className="flex h-16 w-36 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white p-1.5">
                    <img
                      src={form.partnerLogoUrl || '/hardik-badge.svg'}
                      alt="Partner Brand Logo"
                      className="max-h-full max-w-full object-contain"
                    />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                      Partner Brand Badge
                    </p>
                    <label className="mt-2 inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50">
                      <Upload className="h-3.5 w-3.5" />
                      Upload Badge
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => handleLogoUpload('partnerLogoUrl', e)}
                      />
                    </label>
                  </div>
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Company Name *
                  </label>
                  <input
                    required
                    value={form.companyName}
                    onChange={(e) => setForm({ ...form, companyName: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Owner Name *
                  </label>
                  <input
                    required
                    value={form.ownerName}
                    onChange={(e) => setForm({ ...form, ownerName: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Tagline
                  </label>
                  <input
                    value={form.tagline}
                    onChange={(e) => setForm({ ...form, tagline: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Partner / Associate Brand
                  </label>
                  <input
                    value={form.partnerBrand}
                    onChange={(e) => setForm({ ...form, partnerBrand: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Business Category
                  </label>
                  <input
                    value={form.businessCategory}
                    onChange={(e) => setForm({ ...form, businessCategory: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    GSTIN *
                  </label>
                  <input
                    required
                    maxLength={15}
                    value={form.gstin}
                    onChange={(e) => setForm({ ...form, gstin: e.target.value.toUpperCase() })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm uppercase"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    MSME / Udyam Registration Number
                  </label>
                  <input
                    value={form.msmeNumber}
                    onChange={(e) => setForm({ ...form, msmeNumber: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Primary Phone *
                  </label>
                  <input
                    required
                    value={form.phonePrimary}
                    onChange={(e) => setForm({ ...form, phonePrimary: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Secondary Phone
                  </label>
                  <input
                    value={form.phoneSecondary || ''}
                    onChange={(e) => setForm({ ...form, phoneSecondary: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Primary Email *
                  </label>
                  <input
                    type="email"
                    required
                    value={form.emailPrimary}
                    onChange={(e) => setForm({ ...form, emailPrimary: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Orders / Secondary Email
                  </label>
                  <input
                    type="email"
                    value={form.emailSecondary || ''}
                    onChange={(e) => setForm({ ...form, emailSecondary: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Full Business Address *
                  </label>
                  <textarea
                    rows={3}
                    required
                    value={form.addressLine1}
                    onChange={(e) => setForm({ ...form, addressLine1: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    City *
                  </label>
                  <input
                    required
                    value={form.city}
                    onChange={(e) => setForm({ ...form, city: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    District *
                  </label>
                  <input
                    required
                    value={form.district}
                    onChange={(e) => setForm({ ...form, district: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase text-slate-600">
                    Registered State (for CGST/SGST vs IGST) *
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
                    PIN Code *
                  </label>
                  <input
                    required
                    value={form.pincode}
                    onChange={(e) => setForm({ ...form, pincode: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>
            </div>
          )}

          {activeTab === 'billing' && (
            <div className="space-y-6">
              <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
                <h2 className="text-base font-semibold text-navy-900">
                  Bank &amp; Payment Details (Printed on GST Invoices)
                </h2>
                <div className="mt-4 grid gap-4 md:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold uppercase text-slate-600">
                      Account Holder Name
                    </label>
                    <input
                      value={form.bankAccountHolder || ''}
                      onChange={(e) => setForm({ ...form, bankAccountHolder: e.target.value })}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold uppercase text-slate-600">
                      Bank Name
                    </label>
                    <input
                      value={form.bankName || ''}
                      onChange={(e) => setForm({ ...form, bankName: e.target.value })}
                      placeholder="e.g. Catholic Syrian Bank / SBI"
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold uppercase text-slate-600">
                      Account Number
                    </label>
                    <input
                      value={form.bankAccountNumber || ''}
                      onChange={(e) => setForm({ ...form, bankAccountNumber: e.target.value })}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold uppercase text-slate-600">
                      IFSC Code
                    </label>
                    <input
                      value={form.bankIfsc || ''}
                      onChange={(e) =>
                        setForm({ ...form, bankIfsc: e.target.value.toUpperCase() })
                      }
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm uppercase"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold uppercase text-slate-600">
                      Branch Name
                    </label>
                    <input
                      value={form.bankBranch || ''}
                      onChange={(e) => setForm({ ...form, bankBranch: e.target.value })}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold uppercase text-slate-600">
                      UPI ID (Optional)
                    </label>
                    <input
                      value={form.upiId || ''}
                      onChange={(e) => setForm({ ...form, upiId: e.target.value })}
                      placeholder="e.g. sirienterprises@upi"
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
                <h2 className="text-base font-semibold text-navy-900">
                  Invoice Format, GST &amp; Stock Defaults
                </h2>
                <div className="mt-4 grid gap-4 md:grid-cols-3">
                  <div>
                    <label className="block text-xs font-semibold uppercase text-slate-600">
                      Invoice Prefix *
                    </label>
                    <input
                      required
                      value={form.invoicePrefix}
                      onChange={(e) => setForm({ ...form, invoicePrefix: e.target.value })}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold uppercase text-slate-600">
                      Invoice Number Format *
                    </label>
                    <input
                      required
                      value={form.invoiceNumberFormat}
                      onChange={(e) => setForm({ ...form, invoiceNumberFormat: e.target.value })}
                      placeholder="SE/{FY}/{SEQ}"
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold uppercase text-slate-600">
                      Default Payment Terms
                    </label>
                    <input
                      value={form.defaultPaymentTerms}
                      onChange={(e) => setForm({ ...form, defaultPaymentTerms: e.target.value })}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold uppercase text-slate-600">
                      Default GST Rate (%)
                    </label>
                    <input
                      type="number"
                      step="0.5"
                      min={0}
                      max={28}
                      value={form.defaultGstRate}
                      onChange={(e) => setForm({ ...form, defaultGstRate: e.target.value })}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold uppercase text-slate-600">
                      Configured GST Slabs (comma-separated)
                    </label>
                    <input
                      value={gstRatesText}
                      onChange={(e) => setGstRatesText(e.target.value)}
                      placeholder="0, 5, 12, 18, 28"
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold uppercase text-slate-600">
                      Default Low Stock Alert Threshold
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={form.defaultLowStockThreshold}
                      onChange={(e) =>
                        setForm({ ...form, defaultLowStockThreshold: Number(e.target.value) })
                      }
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div className="md:col-span-3">
                    <label className="block text-xs font-semibold uppercase text-slate-600">
                      Available Units (comma-separated)
                    </label>
                    <input
                      value={unitsText}
                      onChange={(e) => setUnitsText(e.target.value)}
                      placeholder="Nos, Pcs, Set, Box, Pair, Pack"
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div className="md:col-span-3">
                    <label className="block text-xs font-semibold uppercase text-slate-600">
                      Invoice Declaration
                    </label>
                    <textarea
                      rows={2}
                      value={form.invoiceDeclaration}
                      onChange={(e) => setForm({ ...form, invoiceDeclaration: e.target.value })}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div className="md:col-span-3">
                    <label className="block text-xs font-semibold uppercase text-slate-600">
                      Terms &amp; Conditions
                    </label>
                    <textarea
                      rows={3}
                      value={form.invoiceTerms}
                      onChange={(e) => setForm({ ...form, invoiceTerms: e.target.value })}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-lg bg-navy-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-navy-800 disabled:opacity-60"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              {saving ? 'Saving Settings...' : 'Save Settings'}
            </button>
          </div>
        </form>
      )}

      {activeTab === 'categories' && (
        <div className="grid gap-6 lg:grid-cols-3">
          <form
            onSubmit={handleAddCategory}
            className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs space-y-4 h-fit"
          >
            <h2 className="text-base font-semibold text-navy-900">Add Product Category</h2>
            <div>
              <label className="block text-xs font-semibold uppercase text-slate-600">
                Category Name *
              </label>
              <input
                required
                value={newCatName}
                onChange={(e) => setNewCatName(e.target.value)}
                placeholder="e.g. DHS/DCS Implants"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase text-slate-600">
                Description
              </label>
              <textarea
                rows={2}
                value={newCatDesc}
                onChange={(e) => setNewCatDesc(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <button
              type="submit"
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-navy-900 px-4 py-2 text-sm font-semibold text-white hover:bg-navy-800"
            >
              <Plus className="h-4 w-4" />
              Add Category
            </button>
          </form>

          <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
            <div className="border-b border-slate-200 px-5 py-3.5">
              <h2 className="text-sm font-semibold text-navy-900">
                Product Categories ({categories.length})
              </h2>
            </div>
            <div className="divide-y divide-slate-100 max-h-[520px] overflow-y-auto">
              {categories.map((cat) => (
                <div
                  key={cat.id}
                  className="flex items-center justify-between gap-4 px-5 py-3 hover:bg-slate-50"
                >
                  <div>
                    <p className="text-sm font-medium text-slate-900">{cat.name}</p>
                    {cat.description && (
                      <p className="text-xs text-slate-500">{cat.description}</p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDeleteCategory(cat.id, cat.name)}
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                    title="Delete category"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
              {categories.length === 0 && (
                <p className="p-6 text-center text-sm text-slate-500">No categories yet.</p>
              )}
            </div>
          </div>
        </div>
      )}

      {activeTab === 'backup' && (
        <div className="grid gap-6 md:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
            <h2 className="text-base font-semibold text-navy-900">Export Full Database Backup</h2>
            <p className="mt-1.5 text-sm text-slate-600">
              Download a complete JSON snapshot of your Neon PostgreSQL business data (products,
              batches, customers, suppliers, invoices, purchases, payments, and stock history).
            </p>
            <a
              href="/api/settings/backup"
              className="mt-5 inline-flex items-center gap-2 rounded-lg bg-navy-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-navy-800"
            >
              <Download className="h-4 w-4" />
              Download JSON Backup
            </a>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
            <h2 className="text-base font-semibold text-navy-900">Restore from JSON Backup</h2>
            <p className="mt-1.5 text-sm text-slate-600">
              Safely restore master records (categories, suppliers, products, batches, customers)
              from a SIRI ENTERPRISES backup file. Existing records and owner login are preserved.
            </p>
            <label className="mt-5 inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50">
              {restoring ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Upload className="h-4 w-4" />
              )}
              {restoring ? 'Restoring Backup...' : 'Select Backup JSON File'}
              <input
                type="file"
                accept="application/json,.json"
                disabled={restoring}
                className="hidden"
                onChange={handleRestoreFile}
              />
            </label>
          </div>
        </div>
      )}

      {activeTab === 'security' && (
        <div className="space-y-6">
          <div className="grid gap-6 md:grid-cols-2">
            <form
              onSubmit={handleSaveOwnerProfile}
              className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs space-y-3"
            >
              <div className="flex items-center justify-between gap-2 text-navy-900">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-5 w-5" />
                  <h2 className="text-base font-semibold">My Account</h2>
                </div>
                <span
                  className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                    user?.role === 'ADMIN'
                      ? 'bg-navy-900 text-white'
                      : 'bg-blue-100 text-navy-900'
                  }`}
                >
                  {user?.role === 'ADMIN' ? 'Administrator' : 'Business Owner'}
                </span>
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600">
                  Full Name
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  value={ownerFullName}
                  onChange={(e) => setOwnerFullName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600">
                  Login &amp; Password Reset Email
                </label>
                <input
                  type="email"
                  required
                  value={ownerEmail}
                  onChange={(e) => setOwnerEmail(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <p className="mt-1 text-[11px] text-slate-500">
                  Forgot-password links for your account are sent to this email address.
                </p>
              </div>
              <div className="text-xs text-slate-500">
                Last Sign-In:{' '}
                <strong className="text-slate-700">
                  {user?.lastLoginAt
                    ? new Date(user.lastLoginAt).toLocaleString('en-IN')
                    : 'Active session'}
                </strong>
              </div>
              <button
                type="submit"
                disabled={savingProfile}
                className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-lg bg-navy-900 px-4 py-2 text-sm font-semibold text-white hover:bg-navy-800 disabled:opacity-60"
              >
                {savingProfile && <Loader2 className="h-4 w-4 animate-spin" />}
                Save Account Email &amp; Name
              </button>
            </form>

            <form
              onSubmit={handleChangePassword}
              className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs space-y-3"
            >
              <div className="flex items-center gap-2 text-navy-900">
                <Lock className="h-5 w-5" />
                <h2 className="text-base font-semibold">Change My Password</h2>
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600">
                  Current Password
                </label>
                <input
                  type="password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600">
                  New Password
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600">
                  Confirm New Password
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={changingPassword}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-navy-900 px-4 py-2 text-sm font-semibold text-white hover:bg-navy-800 disabled:opacity-60"
              >
                {changingPassword && <Loader2 className="h-4 w-4 animate-spin" />}
                Update Password
              </button>
            </form>
          </div>

          {isAdmin && (
            <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-navy-900">
                  <Users className="h-5 w-5" />
                  <div>
                    <h2 className="text-base font-semibold">
                      Authorized Accounts (Administrator &amp; Business Owner)
                    </h2>
                    <p className="text-xs text-slate-500">
                      Strictly limited to 1 Administrator and 1 Business Owner. No employee accounts or public registration.
                    </p>
                  </div>
                </div>
                {managedUsersReadOnlyOffline && (
                  <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-800">
                    Read-Only While Offline
                  </span>
                )}
              </div>

              {loadingManagedUsers ? (
                <div className="flex items-center gap-2 py-4 text-sm text-slate-500">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Loading authorized accounts...
                </div>
              ) : (
                <div className="grid gap-4 md:grid-cols-2">
                  {managedUsers.map((acc) => (
                    <div
                      key={acc.id}
                      className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span
                              className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                                acc.role === 'ADMIN'
                                  ? 'bg-navy-900 text-white'
                                  : 'bg-blue-100 text-navy-900'
                              }`}
                            >
                              {acc.role === 'ADMIN' ? 'Administrator' : 'Business Owner'}
                            </span>
                            <span
                              className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${
                                acc.isActive
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-red-100 text-red-700'
                              }`}
                            >
                              {acc.isActive ? 'Active' : 'Inactive'}
                            </span>
                          </div>
                          <p className="mt-1.5 text-sm font-semibold text-slate-900">
                            {acc.fullName}
                          </p>
                          <p className="text-xs text-slate-600">{acc.email}</p>
                        </div>
                      </div>

                      <p className="text-[11px] text-slate-500">
                        Last Sign-In:{' '}
                        {acc.lastLoginAt
                          ? new Date(acc.lastLoginAt).toLocaleString('en-IN')
                          : 'Never signed in yet'}
                      </p>

                      {!managedUsersReadOnlyOffline && (
                        <div className="flex flex-wrap gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingAccountId(acc.id);
                              setEditAccName(acc.fullName);
                              setEditAccEmail(acc.email);
                              setEditAccActive(acc.isActive);
                              setResetTargetId(null);
                            }}
                            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                          >
                            Edit Details
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setResetTargetId(acc.id);
                              setAdminResetPassword('');
                              setAdminResetConfirm('');
                              setEditingAccountId(null);
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-navy-200 bg-white px-3 py-1.5 text-xs font-semibold text-navy-900 hover:bg-navy-50"
                          >
                            <KeyRound className="h-3.5 w-3.5" />
                            Reset Password
                          </button>
                        </div>
                      )}

                      {editingAccountId === acc.id && !managedUsersReadOnlyOffline && (
                        <form
                          onSubmit={handleSaveManagedAccount}
                          className="mt-3 space-y-2.5 border-t border-slate-200 pt-3"
                        >
                          <input
                            type="text"
                            required
                            minLength={2}
                            value={editAccName}
                            onChange={(e) => setEditAccName(e.target.value)}
                            placeholder="Full Name"
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                          />
                          <input
                            type="email"
                            required
                            value={editAccEmail}
                            onChange={(e) => setEditAccEmail(e.target.value)}
                            placeholder="Email Address"
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                          />
                          {acc.id !== user?.id && (
                            <label className="flex items-center gap-2 text-xs text-slate-700">
                              <input
                                type="checkbox"
                                checked={editAccActive}
                                onChange={(e) => setEditAccActive(e.target.checked)}
                              />
                              Account Active (allow login)
                            </label>
                          )}
                          <div className="flex gap-2">
                            <button
                              type="submit"
                              disabled={savingAccount}
                              className="rounded-lg bg-navy-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-navy-800 disabled:opacity-60"
                            >
                              {savingAccount ? 'Saving...' : 'Save Changes'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingAccountId(null)}
                              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-600"
                            >
                              Cancel
                            </button>
                          </div>
                        </form>
                      )}

                      {resetTargetId === acc.id && !managedUsersReadOnlyOffline && (
                        <form
                          onSubmit={handleAdminResetAccountPassword}
                          className="mt-3 space-y-2.5 border-t border-slate-200 pt-3"
                        >
                          <input
                            type="password"
                            required
                            minLength={8}
                            value={adminResetPassword}
                            onChange={(e) => setAdminResetPassword(e.target.value)}
                            placeholder="New strong password (8+ chars, upper, lower, number)"
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                          />
                          <input
                            type="password"
                            required
                            minLength={8}
                            value={adminResetConfirm}
                            onChange={(e) => setAdminResetConfirm(e.target.value)}
                            placeholder="Confirm new password"
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                          />
                          <div className="flex gap-2">
                            <button
                              type="submit"
                              disabled={resettingAccountPwd}
                              className="rounded-lg bg-navy-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-navy-800 disabled:opacity-60"
                            >
                              {resettingAccountPwd ? 'Updating...' : 'Set New Password'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setResetTargetId(null)}
                              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-600"
                            >
                              Cancel
                            </button>
                          </div>
                        </form>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {!managedUsersReadOnlyOffline && managedUsers.length < 2 && (
                <form
                  onSubmit={handleCreateMissingAccount}
                  className="rounded-lg border border-dashed border-slate-300 bg-slate-50/50 p-4 space-y-3"
                >
                  <div className="flex items-center gap-2 text-sm font-semibold text-navy-900">
                    <UserPlus className="h-4 w-4" />
                    Provision Missing Authorized Account ({newAccRole === 'OWNER' ? 'Business Owner' : 'Administrator'})
                  </div>
                  <div className="grid gap-3 md:grid-cols-3">
                    <input
                      type="text"
                      required
                      minLength={2}
                      value={newAccName}
                      onChange={(e) => setNewAccName(e.target.value)}
                      placeholder="Full Name"
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                    <input
                      type="email"
                      required
                      value={newAccEmail}
                      onChange={(e) => setNewAccEmail(e.target.value)}
                      placeholder="Login Email"
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={newAccPassword}
                      onChange={(e) => setNewAccPassword(e.target.value)}
                      placeholder="Temporary strong password"
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={creatingAccount}
                    className="inline-flex items-center gap-2 rounded-lg bg-navy-900 px-4 py-2 text-xs font-semibold text-white hover:bg-navy-800 disabled:opacity-60"
                  >
                    {creatingAccount && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Create {newAccRole === 'OWNER' ? 'Business Owner' : 'Administrator'} Account
                  </button>
                </form>
              )}
            </div>
          )}

          <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
            <div className="flex items-center gap-2 border-b border-slate-200 px-5 py-3.5">
              <History className="h-4 w-4 text-navy-900" />
              <h2 className="text-sm font-semibold text-navy-900">Recent Security &amp; Audit Logs</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 uppercase">
                  <tr>
                    <th className="px-4 py-2.5">Timestamp</th>
                    <th className="px-4 py-2.5">Action</th>
                    <th className="px-4 py-2.5">Module</th>
                    <th className="px-4 py-2.5">IP Address</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {auditLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 text-slate-600">
                        {new Date(log.createdAt).toLocaleString('en-IN')}
                      </td>
                      <td className="px-4 py-2.5 font-mono font-medium text-navy-900">
                        {log.action}
                      </td>
                      <td className="px-4 py-2.5 text-slate-700">{log.entityType}</td>
                      <td className="px-4 py-2.5 text-slate-500">{log.ipAddress || '—'}</td>
                    </tr>
                  ))}
                  {auditLogs.length === 0 && (
                    <tr>
                      <td colSpan={4} className="px-4 py-6 text-center text-slate-500">
                        No audit events recorded yet.
                      </td>
                    </tr>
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
