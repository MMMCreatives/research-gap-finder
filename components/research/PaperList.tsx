"use client";

/**
 * Paper list in the library and project literature: a toolbar with a facet filter menu (year,
 * method, topic, journal, project), active-filter pills, search, sort and display options, over a
 * single bordered list of paper rows.
 */
import Link from "@/lib/nav/link";
import { useState, type ReactNode } from "react";
import {
  ArrowDownUp,
  BookMarked,
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FileText,
  FlaskConical,
  FolderOpen,
  ListFilter,
  Rows3,
  Rows4,
  Search,
  Tag,
  Target,
  X,
  type LucideIcon,
} from "lucide-react";
import {
  Badge,
  MenuItem,
  Popover,
  Segmented,
  cx,
  inputClass,
} from "@/components/ui";
import {
  STUDY_TYPE_LABELS,
  type StudyType,
} from "@/lib/research/sources/types";

export type FacetKey = "year" | "method" | "tag" | "venue" | "project";
export type FacetOption = { value: string; n: number; label?: string };
export type Facets = Partial<Record<FacetKey, FacetOption[]>>;
export type Filters = Partial<Record<FacetKey, string[]>>;
export type Sort = "default" | "year_desc" | "year_asc" | "cited";
export type Display = "compact" | "detailed";

const FACET_META: Record<FacetKey, { label: string; icon: LucideIcon }> = {
  year: { label: "Year", icon: Calendar },
  method: { label: "Method", icon: FlaskConical },
  tag: { label: "Topic", icon: Tag },
  venue: { label: "Journal", icon: BookMarked },
  project: { label: "Project", icon: FolderOpen },
};

const SORTS: { id: Sort; label: string }[] = [
  { id: "default", label: "Relevance" },
  { id: "year_desc", label: "Newest first" },
  { id: "year_asc", label: "Oldest first" },
  { id: "cited", label: "Most cited" },
];

export const methodLabel = (v: string) =>
  STUDY_TYPE_LABELS[v as StudyType] ?? v.replace(/_/g, " ");

function optionLabel(key: FacetKey, o: FacetOption) {
  if (o.label) return o.label;
  if (key === "method") return methodLabel(o.value);
  if (key === "tag") return `#${o.value}`;
  return o.value;
}

/** Counts each facet value in a list of rows, for client-side filtering. */
export function countFacet<T>(
  rows: T[],
  pick: (row: T) => (string | null | undefined) | (string | null | undefined)[],
): FacetOption[] {
  const m = new Map<string, number>();
  for (const r of rows) {
    const v = pick(r);
    for (const x of Array.isArray(v) ? v : [v])
      if (x) m.set(x, (m.get(x) ?? 0) + 1);
  }
  return [...m].map(([value, n]) => ({ value, n })).sort((a, b) => b.n - a.n);
}

export const activeFilterCount = (f: Filters) =>
  Object.values(f).reduce((n, v) => n + (v?.length ? 1 : 0), 0);

export function PaperToolbar({
  facets,
  filters,
  onFilters,
  q,
  onQ,
  sort,
  onSort,
  display,
  onDisplay,
  total,
  searchLabel = "Search papers",
  extra,
}: {
  facets: Facets;
  filters: Filters;
  onFilters: (f: Filters) => void;
  q: string;
  onQ: (q: string) => void;
  /** Sort and row display appear only when both handlers are given. */
  sort?: Sort;
  onSort?: (s: Sort) => void;
  display?: Display;
  onDisplay?: (d: Display) => void;
  total?: number;
  searchLabel?: string;
  extra?: ReactNode;
}) {
  const keys = (Object.keys(FACET_META) as FacetKey[]).filter((k) => facets[k]);
  const toggle = (key: FacetKey, value: string) => {
    const cur = filters[key] ?? [];
    const next = cur.includes(value)
      ? cur.filter((v) => v !== value)
      : [...cur, value];
    onFilters({ ...filters, [key]: next });
  };
  const active = keys.filter((k) => filters[k]?.length);

  return (
    <div className="mb-4 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <FilterMenu
          keys={keys}
          facets={facets}
          filters={filters}
          onToggle={toggle}
        />
        {onSort && onDisplay && (
          <Popover
            label="Display options"
            className="w-64"
            trigger={({ toggle: t, open }) => (
              <button
                type="button"
                onClick={t}
                aria-expanded={open}
                className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-line bg-surface px-3 text-sm font-medium hover:bg-hover"
              >
                <ArrowDownUp className="size-4 text-muted" aria-hidden />
                <span className="hidden sm:inline">
                  {SORTS.find((s) => s.id === sort)?.label}
                </span>
                <span className="sm:hidden">Sort</span>
              </button>
            )}
          >
            {(close) => (
              <div className="space-y-2 p-1.5">
                <p className="px-1 text-[12px] font-medium text-muted">Rows</p>
                <Segmented
                  label="Row display"
                  value={display ?? "compact"}
                  onChange={onDisplay}
                  options={[
                    { id: "compact", label: "Compact", icon: <Rows4 /> },
                    { id: "detailed", label: "Detailed", icon: <Rows3 /> },
                  ]}
                />
                <p className="px-1 pt-2 text-[12px] font-medium text-muted">
                  Order by
                </p>
                <div>
                  {SORTS.map((s) => (
                    <MenuItem
                      key={s.id}
                      active={sort === s.id}
                      onClick={() => {
                        onSort(s.id);
                        close();
                      }}
                      right={
                        sort === s.id ? (
                          <Check className="size-4" aria-hidden />
                        ) : null
                      }
                    >
                      {s.label}
                    </MenuItem>
                  ))}
                </div>
              </div>
            )}
          </Popover>
        )}
        {extra}
        <div className="relative ml-auto w-full sm:w-72">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted"
            aria-hidden
          />
          <label htmlFor="paper-q" className="sr-only">
            {searchLabel}
          </label>
          <input
            id="paper-q"
            value={q}
            onChange={(e) => onQ(e.target.value)}
            placeholder={`${searchLabel}…`}
            className={cx(inputClass, "pl-9")}
          />
        </div>
      </div>

      {active.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {active.map((k) => {
            const { label, icon: Icon } = FACET_META[k];
            const values = filters[k] ?? [];
            const names = values.map((v) => {
              const o = facets[k]?.find((x) => x.value === v) ?? {
                value: v,
                n: 0,
              };
              return optionLabel(k, o);
            });
            return (
              <span
                key={k}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-line bg-surface pl-2.5 text-[13px] shadow-sm"
              >
                <Icon className="size-3.5 text-muted" aria-hidden />
                <span className="text-muted">{label}</span>
                <span className="text-muted">
                  {values.length > 1 ? "is any of" : "is"}
                </span>
                <span className="max-w-[24ch] truncate font-medium">
                  {names.join(", ")}
                </span>
                <button
                  type="button"
                  onClick={() => onFilters({ ...filters, [k]: [] })}
                  className="grid min-h-9 w-8 place-items-center rounded-r-lg text-muted hover:bg-hover hover:text-foreground"
                  aria-label={`Remove ${label} filter`}
                >
                  <X className="size-3.5" />
                </button>
              </span>
            );
          })}
          <button
            type="button"
            onClick={() => onFilters({})}
            className="min-h-9 px-2 text-[13px] font-medium text-muted underline-offset-2 hover:text-foreground hover:underline"
          >
            Clear filters
          </button>
          {total != null && (
            <span className="ml-auto text-[13px] text-muted">
              {total} {total === 1 ? "paper" : "papers"}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function FilterMenu({
  keys,
  facets,
  filters,
  onToggle,
}: {
  keys: FacetKey[];
  facets: Facets;
  filters: Filters;
  onToggle: (key: FacetKey, value: string) => void;
}) {
  const [step, setStep] = useState<FacetKey | null>(null);
  const [find, setFind] = useState("");
  const count = activeFilterCount(filters);
  const options = step
    ? (facets[step] ?? []).filter(
        (o) =>
          !find ||
          optionLabel(step, o).toLowerCase().includes(find.toLowerCase()),
      )
    : [];
  return (
    <Popover
      label="Filter papers"
      className="w-72"
      trigger={({ toggle, open }) => (
        <button
          type="button"
          onClick={() => {
            setStep(null);
            setFind("");
            toggle();
          }}
          aria-expanded={open}
          className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-line bg-surface px-3 text-sm font-medium hover:bg-hover"
        >
          <ListFilter className="size-4 text-muted" aria-hidden />
          Filter
          {count > 0 && (
            <span className="grid size-5 place-items-center rounded-full bg-ink text-[11px] font-semibold text-white">
              {count}
            </span>
          )}
        </button>
      )}
    >
      {() =>
        step === null ? (
          <div>
            {keys.map((k) => {
              const { label, icon: Icon } = FACET_META[k];
              const n = filters[k]?.length ?? 0;
              return (
                <MenuItem
                  key={k}
                  icon={<Icon />}
                  onClick={() => {
                    setStep(k);
                    setFind("");
                  }}
                  right={
                    <span className="flex items-center gap-1 text-muted">
                      {n > 0 && (
                        <span className="text-[12px] text-foreground">{n}</span>
                      )}
                      <ChevronRight className="size-4" aria-hidden />
                    </span>
                  }
                >
                  {label}
                </MenuItem>
              );
            })}
          </div>
        ) : (
          <div>
            <button
              type="button"
              onClick={() => setStep(null)}
              className="flex min-h-9 w-full items-center gap-1.5 rounded-lg px-2 text-[13px] font-medium text-muted hover:bg-hover"
            >
              <ChevronLeft className="size-4" aria-hidden />
              {FACET_META[step].label}
            </button>
            {(facets[step]?.length ?? 0) > 8 && (
              <div className="p-1">
                <label htmlFor="facet-find" className="sr-only">
                  Find a {FACET_META[step].label.toLowerCase()}
                </label>
                <input
                  id="facet-find"
                  value={find}
                  onChange={(e) => setFind(e.target.value)}
                  placeholder={`Find ${FACET_META[step].label.toLowerCase()}…`}
                  className={cx(inputClass, "min-h-9")}
                  autoFocus
                />
              </div>
            )}
            <div className="max-h-72 overflow-y-auto">
              {options.length === 0 && (
                <p className="px-2.5 py-3 text-[13px] text-muted">
                  No values in these papers.
                </p>
              )}
              {options.map((o) => {
                const on = filters[step]?.includes(o.value) ?? false;
                return (
                  <button
                    key={o.value}
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={on}
                    onClick={() => onToggle(step, o.value)}
                    className="flex min-h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-sm hover:bg-hover"
                  >
                    <span
                      className={cx(
                        "grid size-4 shrink-0 place-items-center rounded border",
                        on
                          ? "border-ink bg-ink text-white"
                          : "border-line-strong bg-surface",
                      )}
                      aria-hidden
                    >
                      {on && <Check className="size-3" />}
                    </span>
                    <span className="min-w-0 flex-1 truncate">
                      {optionLabel(step, o)}
                    </span>
                    <span className="text-[12px] tabular-nums text-muted">
                      {o.n}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )
      }
    </Popover>
  );
}

export function PaperRows({ children }: { children: ReactNode }) {
  return (
    <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
      {children}
    </ul>
  );
}

export type PaperRowData = {
  id: string;
  href: string;
  title: string;
  refCode?: string | null;
  authors?: string;
  venue?: string | null;
  year?: number | null;
  method?: string | null;
  fulltext: boolean;
  retracted?: boolean;
  preprint?: boolean;
  notice?: boolean;
  gapLinks: number;
  url?: string | null;
  abstract?: string | null;
  tags?: string[];
  project?: { id: string; title: string } | null;
};

export function PaperRow({
  p,
  display,
}: {
  p: PaperRowData;
  display: Display;
}) {
  const meta = [p.authors, p.venue, p.year ?? "n.d."].filter(Boolean);
  return (
    <li className="group relative flex gap-3 px-4 py-3 transition-colors hover:bg-[#fafafa] sm:gap-4">
      <span
        className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-full border border-line bg-gradient-to-t from-hover to-surface"
        aria-hidden
      >
        <FileText className="size-4 text-muted" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          {p.refCode && (
            <span className="shrink-0 font-mono text-[12px] text-muted">
              {p.refCode}
            </span>
          )}
          <Link
            href={p.href}
            className={cx(
              "min-w-0 font-semibold leading-6 after:absolute after:inset-0 hover:underline",
              display === "compact" && "truncate",
            )}
          >
            {p.title}
          </Link>
        </div>
        <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-[13px] text-muted">
          <span className="min-w-0 truncate">{meta.join(" · ")}</span>
          {p.project && (
            <>
              <span aria-hidden>·</span>
              <Link
                href={`/app/project/${p.project.id}/overview`}
                className="relative z-10 inline-flex items-center gap-1 hover:text-foreground hover:underline"
              >
                <FolderOpen className="size-3.5" aria-hidden />
                <span className="max-w-[28ch] truncate">{p.project.title}</span>
              </Link>
            </>
          )}
        </p>
        {display === "detailed" && p.abstract && (
          <p className="mt-1.5 line-clamp-2 text-[13px] leading-relaxed text-muted">
            {p.abstract}
          </p>
        )}
        {(display === "detailed" || p.retracted || p.preprint || p.notice) && (
          <div className="mt-2 flex flex-wrap gap-1.5 sm:hidden md:flex">
            {p.retracted && <Badge tone="danger">Retracted</Badge>}
            {p.preprint && <Badge tone="warn">Preprint</Badge>}
            {p.notice && !p.retracted && (
              <Badge tone="warn">Correction notice</Badge>
            )}
            {display === "detailed" &&
              p.tags?.map((t) => <Badge key={t}>#{t}</Badge>)}
          </div>
        )}
      </div>
      <div className="relative z-10 flex shrink-0 items-start gap-2 pt-0.5">
        {p.method && (
          <span className="hidden lg:inline-flex">
            <Badge>{methodLabel(p.method)}</Badge>
          </span>
        )}
        <span className="hidden sm:inline-flex">
          <Badge tone={p.fulltext ? "blue" : "neutral"}>
            {p.fulltext ? "Full text" : "Abstract"}
          </Badge>
        </span>
        <span
          className={cx(
            "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[12px] font-medium tabular-nums",
            p.gapLinks > 0
              ? "border-line bg-hover text-foreground"
              : "border-transparent text-muted",
          )}
          title={`Cited as evidence for ${p.gapLinks} gap${p.gapLinks === 1 ? "" : "s"}`}
        >
          <Target className="size-3.5" aria-hidden />
          {p.gapLinks}
          <span className="sr-only"> gap links</span>
        </span>
        {p.url && (
          <a
            href={p.url}
            target="_blank"
            rel="noopener noreferrer"
            className="grid size-7 place-items-center rounded-md text-muted hover:bg-hover hover:text-foreground"
            aria-label={`Open source for ${p.title}`}
          >
            <ExternalLink className="size-3.5" />
          </a>
        )}
      </div>
    </li>
  );
}
