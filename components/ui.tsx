'use client';

/**
 * Workspace UI primitives. Matte, compact, thin borders, restrained shadows; every status shows
 * text (not colour alone); controls are at least 40px tall with 44px touch targets on mobile.
 */
import Link from '@/lib/nav/link';
import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import {
  useEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
} from 'react';
import {
  STATUS_LABELS,
  GRADE_LABELS,
  type GapStatus,
  type EvidenceGrade,
} from '@/lib/research/taxonomy';

export const cx = (...parts: (string | false | null | undefined)[]) =>
  parts.filter(Boolean).join(' ');

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
const VARIANTS: Record<Variant, string> = {
  primary: 'bg-ink text-white hover:bg-ink-strong border border-ink',
  secondary:
    'bg-surface text-foreground border border-line hover:bg-hover hover:border-line-strong',
  ghost: 'text-foreground hover:bg-hover border border-transparent',
  danger:
    'bg-surface text-danger border border-line hover:border-danger hover:bg-danger-soft',
};

export function Button({
  variant = 'secondary',
  size = 'md',
  loading,
  icon,
  children,
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant;
  size?: 'sm' | 'md';
  loading?: boolean;
  icon?: ReactNode;
}) {
  return (
    <button
      {...rest}
      disabled={rest.disabled || loading}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-lg font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60',
        size === 'sm'
          ? 'min-h-9 px-3 text-[13px]'
          : 'min-h-10 px-4 text-sm max-sm:min-h-11',
        VARIANTS[variant],
        className,
      )}
    >
      {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  );
}

export function ButtonLink({
  href,
  variant = 'secondary',
  icon,
  children,
  className,
}: {
  href: string;
  variant?: Variant;
  icon?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Link
      href={href}
      className={cx(
        'inline-flex min-h-10 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold transition-colors max-sm:min-h-11',
        VARIANTS[variant],
        className,
      )}
    >
      {icon}
      {children}
    </Link>
  );
}

export function Card({
  children,
  className,
  as: Tag = 'section',
  ...rest
}: {
  children: ReactNode;
  className?: string;
  as?: 'section' | 'div' | 'article';
} & Record<string, unknown>) {
  return (
    <Tag
      {...rest}
      className={cx('rounded-xl border border-line bg-surface', className)}
    >
      {children}
    </Tag>
  );
}

export function CardHeader({
  title,
  action,
  subtitle,
}: {
  title: ReactNode;
  action?: ReactNode;
  subtitle?: ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-3.5">
      <div className="min-w-0">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        {subtitle && (
          <p className="mt-0.5 text-[13px] text-muted">{subtitle}</p>
        )}
      </div>
      {action}
    </div>
  );
}

type Tone = 'blue' | 'violet' | 'warn' | 'danger' | 'closed' | 'neutral';
const TONES: Record<Tone, string> = {
  blue: 'bg-soft text-brand border-brand/20',
  violet: 'bg-soft-violet text-violet border-violet/20',
  warn: 'bg-warn-soft text-warn border-warn/20',
  danger: 'bg-danger-soft text-danger border-danger/20',
  closed: 'bg-closed-soft text-closed border-closed/20',
  neutral: 'bg-background text-muted border-line',
};
export function Badge({
  tone = 'neutral',
  children,
  className,
  title,
}: {
  tone?: Tone;
  children: ReactNode;
  className?: string;
  title?: string;
}) {
  return (
    <span
      title={title}
      className={cx(
        'inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-2 py-0.5 text-[12px] font-medium',
        TONES[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

const STATUS_TONE: Record<GapStatus, Tone> = {
  candidate: 'neutral',
  provisional: 'warn',
  supported: 'blue',
  partially_addressed: 'violet',
  addressed: 'closed',
  rejected: 'closed',
};
const STATUS_MARK: Record<GapStatus, string> = {
  candidate: '○',
  provisional: '◐',
  supported: '●',
  partially_addressed: '◑',
  addressed: '✓',
  rejected: '×',
};
export function StatusBadge({ status }: { status: GapStatus }) {
  return (
    <Badge tone={STATUS_TONE[status]}>
      <span aria-hidden>{STATUS_MARK[status]}</span>
      {STATUS_LABELS[status]}
    </Badge>
  );
}
export function GradeBadge({ grade }: { grade: EvidenceGrade | null }) {
  if (!grade) return <Badge>Not graded</Badge>;
  return (
    <Badge
      tone={
        grade === 'strong' ? 'blue' : grade === 'moderate' ? 'violet' : 'warn'
      }
    >
      Evidence: {GRADE_LABELS[grade]}
    </Badge>
  );
}

/** A single figure: small label over a large number, in the style of an analytics tile. */
export function Stat({
  label,
  value,
  icon,
  hint,
}: {
  label: string;
  value: ReactNode;
  icon?: ReactNode;
  hint?: string;
}) {
  return (
    <Card as="div" className="p-4">
      <p className="flex items-center gap-1.5 text-[13px] font-medium text-muted">
        {icon && (
          <span className="[&_svg]:size-4" aria-hidden>
            {icon}
          </span>
        )}
        {label}
      </p>
      <p className="mt-1.5 text-2xl font-semibold tabular-nums leading-tight">
        {value}
      </p>
      {hint && <p className="mt-0.5 text-[12px] text-muted">{hint}</p>}
    </Card>
  );
}

const AVATAR_TONES = [
  'bg-[#e0e7ff] text-[#3730a3]',
  'bg-[#dcfce7] text-[#166534]',
  'bg-[#fef3c7] text-[#92400e]',
  'bg-[#fce7f3] text-[#9d174d]',
  'bg-[#e0f2fe] text-[#075985]',
  'bg-[#ede9fe] text-[#5b21b6]',
];
/** Initial in a tinted square, coloured stably from the name (projects, users). */
export function Avatar({
  name,
  size = 'md',
  round,
}: {
  name: string;
  size?: 'sm' | 'md' | 'lg';
  round?: boolean;
}) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return (
    <span
      aria-hidden
      className={cx(
        'grid shrink-0 place-items-center font-semibold uppercase',
        AVATAR_TONES[h % AVATAR_TONES.length],
        round ? 'rounded-full' : 'rounded-lg',
        size === 'sm' && 'size-6 text-[11px]',
        size === 'md' && 'size-8 text-[13px]',
        size === 'lg' && 'size-10 text-sm',
      )}
    >
      {name.trim().charAt(0) || '?'}
    </span>
  );
}

/**
 * Click-to-open popover anchored under its trigger. Closes on outside click or Escape; content
 * receives `close` to dismiss after a pick.
 */
export function Popover({
  trigger,
  children,
  align = 'start',
  side = 'bottom',
  className,
  label,
}: {
  trigger: (state: { open: boolean; toggle: () => void }) => ReactNode;
  children: (close: () => void) => ReactNode;
  align?: 'start' | 'end';
  side?: 'bottom' | 'top' | 'right';
  className?: string;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node))
        setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      {trigger({ open, toggle: () => setOpen((v) => !v) })}
      {open && (
        <div
          role="dialog"
          aria-label={label}
          className={cx(
            'absolute z-50 min-w-56 overflow-hidden rounded-xl border border-line bg-surface p-1 text-sm text-foreground shadow-[0_8px_30px_rgba(0,0,0,0.12)]',
            side === 'bottom' && 'top-full mt-1.5',
            side === 'top' && 'bottom-full mb-1.5',
            side === 'right' && 'bottom-0 left-full ml-2',
            side !== 'right' && (align === 'end' ? 'right-0' : 'left-0'),
            className,
          )}
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

/** A row inside a Popover menu. */
export function MenuItem({
  icon,
  children,
  onClick,
  href,
  right,
  active,
  danger,
}: {
  icon?: ReactNode;
  children: ReactNode;
  onClick?: () => void;
  href?: string;
  right?: ReactNode;
  active?: boolean;
  danger?: boolean;
}) {
  const cls = cx(
    'flex min-h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-sm',
    danger ? 'text-danger hover:bg-danger-soft' : 'hover:bg-hover',
    active && 'bg-hover font-medium',
  );
  const inner = (
    <>
      {icon && (
        <span className="shrink-0 text-muted [&_svg]:size-4" aria-hidden>
          {icon}
        </span>
      )}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {right}
    </>
  );
  return href ? (
    <Link href={href} onClick={onClick} className={cls}>
      {inner}
    </Link>
  ) : (
    <button type="button" onClick={onClick} className={cls}>
      {inner}
    </button>
  );
}

/** Two or three mutually exclusive options shown as a compact segmented control. */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: { id: T; label: ReactNode; icon?: ReactNode }[];
  value: T;
  onChange: (id: T) => void;
  label: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="flex rounded-lg border border-line bg-hover p-0.5"
    >
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={value === o.id}
          onClick={() => onChange(o.id)}
          className={cx(
            'flex min-h-9 items-center gap-1.5 rounded-md px-2.5 text-[13px] font-medium',
            value === o.id
              ? 'bg-surface text-foreground shadow-sm'
              : 'text-muted hover:text-foreground',
          )}
        >
          {o.icon && (
            <span className="[&_svg]:size-4" aria-hidden>
              {o.icon}
            </span>
          )}
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Progress({ value, label }: { value: number; label?: string }) {
  const pct = Math.round(Math.max(0, Math.min(1, value)) * 100);
  return (
    <div className="flex items-center gap-3">
      <div
        className="h-2 flex-1 overflow-hidden rounded-full bg-soft"
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={label ?? 'Progress'}
      >
        <div
          className="h-full rounded-full bg-brand transition-[width]"
          style={{ width: `${pct}%` }}
        />
      </div>
      <span className="w-10 text-right text-[13px] tabular-nums text-muted">
        {pct}%
      </span>
    </div>
  );
}

export function Loading({
  label = 'Loading…',
  rows = 3,
}: {
  label?: string;
  rows?: number;
}) {
  return (
    <div role="status" aria-live="polite" className="space-y-3 p-1">
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="h-12 animate-pulse rounded-lg bg-line/60" />
      ))}
    </div>
  );
}

/**
 * Whole-page or whole-panel loading state: the logo's bracket lens with its blue "gap" dot pulsing.
 * Pure markup + CSS (styles/globals.css, `.page-loader`), so Astro can render it as the static
 * fallback before React boots. It fades in after a short delay so fast loads never flash it.
 */
export function PageLoader({
  label = 'Loading…',
  fullscreen = false,
  className,
}: {
  label?: string;
  fullscreen?: boolean;
  className?: string;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={cx(
        'page-loader flex flex-col items-center justify-center gap-4 text-center',
        fullscreen ? 'min-h-dvh bg-background' : 'min-h-[40vh] py-16',
        className,
      )}
    >
      <svg width="44" height="44" viewBox="0 0 32 32" fill="none" aria-hidden className="text-foreground">
        <path d="M9.5 4.5H4.5v16h5M15.5 4.5h5v16h-5" stroke="currentColor" strokeWidth="3" strokeLinejoin="round" />
        <path d="m20.5 20.5 6.5 6.5" stroke="currentColor" strokeWidth="3.6" strokeLinecap="round" />
        <circle className="page-loader-ripple" cx="12.5" cy="12.5" r="3" fill="none" stroke="var(--brand)" strokeWidth="1.2" />
        <circle className="page-loader-dot" cx="12.5" cy="12.5" r="3" fill="var(--brand)" />
      </svg>
      <span className="text-sm text-muted">{label}</span>
    </div>
  );
}

export function ErrorState({
  error,
  retry,
}: {
  error: { message: string; status?: number } | null;
  retry?: () => void;
}) {
  if (!error) return null;
  const auth = error.status === 401;
  return (
    <div
      role="alert"
      className="flex flex-wrap items-start gap-3 rounded-xl border border-danger/30 bg-danger-soft p-4 text-sm"
    >
      <AlertTriangle className="mt-0.5 size-4 text-danger" aria-hidden />
      <p className="flex-1 text-foreground">{error.message}</p>
      {auth ? (
        <ButtonLink
          href={`/login?next=${typeof window !== 'undefined' ? encodeURIComponent(location.pathname) : ''}`}
          variant="secondary"
        >
          Sign in
        </ButtonLink>
      ) : (
        retry && (
          <Button
            size="sm"
            onClick={retry}
            icon={<RefreshCw className="size-3.5" />}
          >
            Retry
          </Button>
        )
      )}
    </div>
  );
}

export function Notice({
  tone = 'blue',
  children,
  title,
}: {
  tone?: Tone;
  children: ReactNode;
  title?: string;
}) {
  return (
    <div className={cx('rounded-xl border p-4 text-sm', TONES[tone])}>
      {title && <p className="mb-1 font-semibold">{title}</p>}
      <div className="text-foreground">{children}</div>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  children,
  action,
}: {
  icon?: ReactNode;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center">
      {icon && (
        <span
          className="grid size-12 place-items-center rounded-xl border border-line bg-surface text-foreground shadow-sm"
          aria-hidden
        >
          {icon}
        </span>
      )}
      <h3 className="mt-3 font-semibold">{title}</h3>
      {children && (
        <div className="mt-1 max-w-md text-sm text-muted">{children}</div>
      )}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function PageHeader({
  title,
  subtitle,
  actions,
  eyebrow,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  eyebrow?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-b border-line pb-5">
      <div className="min-w-0">
        {eyebrow && <div className="mb-2">{eyebrow}</div>}
        <h1 className="text-xl font-semibold leading-7 tracking-tight">
          {title}
        </h1>
        {subtitle && (
          <p className="mt-0.5 max-w-3xl text-sm text-muted">{subtitle}</p>
        )}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
  label,
}: {
  tabs: { id: T; label: ReactNode }[];
  value: T;
  onChange: (id: T) => void;
  label: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className="flex gap-1 overflow-x-auto border-b border-line"
    >
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          aria-selected={value === t.id}
          onClick={() => onChange(t.id)}
          className={cx(
            '-mb-px min-h-11 whitespace-nowrap border-b-2 px-3 text-sm font-medium',
            value === t.id
              ? 'border-foreground text-foreground'
              : 'border-transparent text-muted hover:text-foreground',
          )}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

export const inputClass =
  'w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm min-h-10 shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-[border-color,box-shadow] placeholder:text-muted/80 hover:border-line-strong focus:border-line-strong focus:outline-none focus:ring-4 focus:ring-black/5 disabled:cursor-not-allowed disabled:bg-hover disabled:opacity-70 max-sm:min-h-11';

export { Select, type SelectOption } from './Select';

export function Field({
  label,
  hint,
  children,
  id,
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode;
  id?: string;
}) {
  return (
    <label className="block" htmlFor={id}>
      <span className="mb-1 block text-[13px] font-medium">{label}</span>
      {children}
      {hint && (
        <span className="mt-1 block text-[12px] text-muted">{hint}</span>
      )}
    </label>
  );
}

/** Accessible modal dialog using the native <dialog> element (focus trap and Escape built in). */
export function Modal({
  open,
  onClose,
  title,
  children,
  wide,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      className={cx(
        'm-auto w-[calc(100%-2rem)] rounded-2xl border border-line bg-surface p-0 text-foreground shadow-xl backdrop:bg-foreground/30',
        wide ? 'max-w-3xl' : 'max-w-lg',
      )}
    >
      <div className="flex items-center justify-between border-b border-line px-5 py-4">
        <h2 className="text-base font-semibold">{title}</h2>
        <button
          onClick={onClose}
          className="grid size-10 place-items-center rounded-lg hover:bg-hover"
          aria-label="Close"
        >
          ×
        </button>
      </div>
      <div className="max-h-[75vh] overflow-y-auto p-5">{children}</div>
    </dialog>
  );
}

/** Right-hand inspector: side panel on desktop, full-screen sheet on mobile. */
export function Inspector({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <aside
      aria-label={title}
      className="fixed inset-0 z-40 flex flex-col bg-surface lg:inset-y-0 lg:left-auto lg:right-0 lg:w-[440px] lg:border-l lg:border-line lg:shadow-xl"
    >
      <div className="flex items-center justify-between border-b border-line px-5 py-4">
        <h2 className="font-semibold">{title}</h2>
        <button
          onClick={onClose}
          className="grid size-10 place-items-center rounded-lg hover:bg-hover"
          aria-label="Close inspector"
        >
          ×
        </button>
      </div>
      <div className="flex-1 overflow-y-auto p-5">{children}</div>
    </aside>
  );
}

export function Mono({ children }: { children: ReactNode }) {
  return <span className="font-mono text-[12px] text-muted">{children}</span>;
}
