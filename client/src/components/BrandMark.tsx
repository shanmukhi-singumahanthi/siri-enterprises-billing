import { useAuth } from '@/context/AuthContext';

interface BrandMarkProps {
  compact?: boolean;
  dark?: boolean;
}

export function BrandMark({ compact = false, dark = false }: BrandMarkProps) {
  const { companyName, tagline, logoUrl } = useAuth();

  return (
    <div className="flex items-center gap-3">
      <div
        className={`flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border ${
          dark
            ? 'border-white/15 bg-white/10'
            : 'border-slate-200 bg-navy-900'
        }`}
      >
        <img
          src={logoUrl || '/siri-logo.svg'}
          alt={companyName}
          className="h-full w-full object-contain"
        />
      </div>
      {!compact && (
        <div className="min-w-0">
          <div
            className={`truncate text-sm font-bold tracking-wide ${
              dark ? 'text-white' : 'text-navy-900'
            }`}
          >
            {companyName}
          </div>
          <div
            className={`truncate text-[11px] font-medium ${
              dark ? 'text-slate-300' : 'text-slate-500'
            }`}
          >
            {tagline}
          </div>
        </div>
      )}
    </div>
  );
}
