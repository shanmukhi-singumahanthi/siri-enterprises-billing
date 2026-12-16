import { useEffect, useState } from 'react';
import { CheckCircle2, Database, ShieldCheck, AlertTriangle, Server } from 'lucide-react';
import { apiRequest } from '@/lib/api';

interface HealthResponse {
  status: string;
  environment: string;
  timestamp: string;
  database: {
    connected: boolean;
    latencyMs: number | null;
    error?: string;
  };
}

interface ModuleShellPageProps {
  title: string;
  phase: string;
  description: string;
  showHealth?: boolean;
}

export function ModuleShellPage({
  title,
  phase,
  description,
  showHealth = false,
}: ModuleShellPageProps) {
  const [health, setHealth] = useState<HealthResponse | null>(null);

  useEffect(() => {
    if (!showHealth) return;
    apiRequest<HealthResponse>('/api/health')
      .then(setHealth)
      .catch(() => setHealth(null));
  }, [showHealth]);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <span className="inline-flex items-center rounded-full bg-navy-100 px-2.5 py-0.5 text-xs font-semibold text-navy-900">
          {phase}
        </span>
        <h1 className="mt-2 text-2xl font-bold text-navy-900">{title}</h1>
        <p className="mt-1 text-sm text-slate-600">{description}</p>
      </div>

      {showHealth && (
        <div className="grid gap-4 md:grid-cols-3">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Neon PostgreSQL
              </span>
              <Database className="h-4 w-4 text-navy-700" />
            </div>
            <div className="mt-3 flex items-center gap-2">
              {health?.database.connected ? (
                <>
                  <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                  <span className="text-sm font-semibold text-emerald-700">
                    Connected ({health.database.latencyMs} ms)
                  </span>
                </>
              ) : (
                <>
                  <AlertTriangle className="h-5 w-5 text-amber-600" />
                  <span className="text-sm font-semibold text-amber-700">Checking / Offline</span>
                </>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Authentication
              </span>
              <ShieldCheck className="h-4 w-4 text-navy-700" />
            </div>
            <div className="mt-3 flex items-center gap-2">
              <CheckCircle2 className="h-5 w-5 text-emerald-600" />
              <span className="text-sm font-semibold text-slate-900">Single Owner Active</span>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Backend Runtime
              </span>
              <Server className="h-4 w-4 text-navy-700" />
            </div>
            <div className="mt-3 text-sm font-semibold text-slate-900">
              {health ? `Express API (${health.environment})` : 'Express REST API'}
            </div>
          </div>
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
        <h2 className="text-sm font-semibold text-navy-900">Phase 1 Foundation Active</h2>
        <p className="mt-1 text-sm text-slate-600">
          All database tables, migrations, Neon PostgreSQL connection pooling, and single-owner
          authentication are live. Live business figures and charts will populate from actual
          PostgreSQL records as Phases 2–5 are completed (no static placeholder numbers are shown).
        </p>
      </div>
    </div>
  );
}
