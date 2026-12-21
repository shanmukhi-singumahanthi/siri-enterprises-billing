import { useAuth } from '@/context/AuthContext';

interface BrandMarkProps {
  compact?: boolean;
  dark?: boolean;
}

export function BrandMark({ compact = false, dark = false }: BrandMarkProps) {
  const { companyName, tagline, logoUrl } = useAuth();

  return (
    <div className="flex items-center gap-3 min-w-0">
      <div
        className={`flex shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white px-2 py-1 ${
          compact ? 'h-9 w-12' : 'h-11 w-14'
        } ${
          dark
            ? 'border border-white/30 shadow-md ring-1 ring-black/15'
            : 'border border-slate-200 shadow-xs'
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
