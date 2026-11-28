import { SITE } from '@/lib/site';

/** Bracket-lens mark (citation brackets as a magnifier, blue dot = the gap) with the wordmark; brand name comes from SITE. */
export function Logo({ compact = false, subtitle }: { compact?: boolean; subtitle?: string }) {
  return (
    <span className="flex items-center gap-2 sm:gap-2.5">
      <svg width="28" height="28" viewBox="0 0 32 32" fill="none" aria-hidden className="shrink-0 text-foreground">
        <path d="M9.5 4.5H4.5v16h5M15.5 4.5h5v16h-5" stroke="currentColor" strokeWidth="3" strokeLinejoin="round" />
        <path d="m20.5 20.5 6.5 6.5" stroke="currentColor" strokeWidth="3.6" strokeLinecap="round" />
        <circle cx="12.5" cy="12.5" r="3" fill="#3454D1" />
      </svg>
      {!compact && (
        <span className="leading-tight">
          <span className="block whitespace-nowrap font-display text-[17px] font-semibold tracking-tight sm:text-[19px]">{SITE.name}</span>
          {subtitle && <span className="block text-[11px] text-muted">{subtitle}</span>}
        </span>
      )}
    </span>
  );
}
