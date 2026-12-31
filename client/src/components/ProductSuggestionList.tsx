import { Loader2, ShoppingCart, Check } from 'lucide-react';
import { formatINR } from '@/lib/format';
import type { CartProductOption } from '@/lib/billingCart';

export interface ProductSuggestionItem extends CartProductOption {
  categoryName?: string | null;
}

interface ProductSuggestionListProps {
  suggestions: ProductSuggestionItem[];
  loading: boolean;
  query: string;
  activeIndex: number;
  mode: 'select' | 'add-to-cart';
  onSelect: (product: ProductSuggestionItem) => void;
  onHighlight?: (index: number) => void;
  allowZeroStock?: boolean;
  onEnableZeroStock?: () => void;
  compact?: boolean;
}

export function ProductSuggestionList({
  suggestions,
  loading,
  query,
  activeIndex,
  mode,
  onSelect,
  onHighlight,
  allowZeroStock = true,
  onEnableZeroStock,
  compact = false,
}: ProductSuggestionListProps) {
  if (!query.trim()) return null;

  return (
    <div
      role="listbox"
      className={`absolute left-0 right-0 top-full z-40 mt-1.5 overflow-hidden rounded-xl border border-navy-200 bg-white shadow-xl ${
        compact ? 'min-w-[290px] sm:min-w-[380px]' : ''
      }`}
    >
      <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-3 py-1.5 text-[11px] font-semibold text-slate-500">
        <span>
          {loading
            ? `Searching "${query.trim()}"...`
            : suggestions.length > 0
              ? `Suggestions for "${query.trim()}" (${suggestions.length})`
              : `No matching products for "${query.trim()}"`}
        </span>
        {!loading && suggestions.length > 0 && (
          <span className="hidden sm:inline text-[10px] font-normal text-slate-400">
            ↑↓ Navigate • Enter to {mode === 'add-to-cart' ? 'add' : 'select'} • Esc to close
          </span>
        )}
      </div>

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-5 text-xs text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin text-navy-900" />
          Loading matching codes...
        </div>
      ) : suggestions.length === 0 ? (
        <div className="px-3 py-4 text-center text-xs text-slate-500">
          No matching SS 316L or Titanium code found. Check leading zeros (e.g.{' '}
          <span className="font-mono font-semibold">075.08</span>) or prefix{' '}
          <span className="font-mono font-semibold">T</span> for Titanium (e.g.{' '}
          <span className="font-mono font-semibold">T251.80</span>).
        </div>
      ) : (
        <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
          {suggestions.map((p, idx) => {
            const isTitanium = Boolean(
              p.material?.toLowerCase().includes('titan') || /^T\d/i.test(p.partNumber)
            );
            const mrp = Number(p.sellingPrice || 0);
            const sd = Number(p.purchasePrice || 0);
            const isActive = idx === activeIndex;
            const outOfStockBlocked =
              mode === 'add-to-cart' && !allowZeroStock && p.currentStock <= 0;

            return (
              <div
                key={p.id}
                role="option"
                aria-selected={isActive}
                onMouseEnter={() => onHighlight?.(idx)}
                onMouseDown={(e) => {
                  // Prevent input blur before selection fires
                  e.preventDefault();
                  if (!outOfStockBlocked) {
                    onSelect(p);
                  }
                }}
                className={`flex items-center justify-between gap-2.5 border-l-4 px-3 py-2.5 transition ${
                  isTitanium ? 'border-l-purple-600' : 'border-l-sky-600'
                } ${
                  isActive ? 'bg-navy-50/75' : 'bg-white hover:bg-slate-50'
                } ${outOfStockBlocked ? 'cursor-default' : 'cursor-pointer'}`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                        isTitanium
                          ? 'bg-purple-100 text-purple-800'
                          : 'bg-sky-100 text-sky-800'
                      }`}
                    >
                      {isTitanium ? 'Titanium' : 'SS 316L'}
                    </span>
                    <span className="font-mono text-xs font-bold text-slate-900">
                      {p.partNumber}
                    </span>
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                        p.currentStock <= 0
                          ? 'bg-red-50 text-red-700'
                          : 'bg-emerald-50 text-emerald-700'
                      }`}
                    >
                      Stock: {p.currentStock} {p.unit}
                    </span>
                  </div>
                  <div className="mt-0.5 truncate text-xs font-medium text-navy-900">
                    {p.name}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px]">
                    <span className="font-bold text-slate-900">MRP: {formatINR(mrp)}</span>
                    <span className="font-semibold text-emerald-700">SD: {formatINR(sd)}</span>
                    <span className="text-slate-400">GST {Number(p.gstRate)}%</span>
                  </div>
                </div>

                {mode === 'add-to-cart' ? (
                  outOfStockBlocked ? (
                    onEnableZeroStock ? (
                      <button
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          onEnableZeroStock();
                        }}
                        className="shrink-0 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
                      >
                        Enable 0-Stock
                      </button>
                    ) : (
                      <span className="shrink-0 rounded bg-slate-100 px-2 py-1 text-[10px] font-semibold text-slate-400">
                        Out of Stock
                      </span>
                    )
                  ) : (
                    <button
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onSelect(p);
                      }}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-navy-900 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-navy-800"
                    >
                      <ShoppingCart className="h-3 w-3" />
                      Add
                    </button>
                  )
                ) : (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-navy-900">
                    <Check className="h-3 w-3" />
                    Select
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
