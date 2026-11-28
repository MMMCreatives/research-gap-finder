"use client";

/**
 * Custom select: a button that opens a styled listbox, replacing the browser's native <select>.
 *
 * - The list renders in a portal with fixed positioning, so scrolling cards, tables and modals
 *   never clip it; it flips above the trigger when there is no room below.
 * - Keyboard: ArrowUp/Down/Home/End move, Enter/Space pick, Escape/Tab close, typing jumps to a
 *   matching option. Long lists (or `searchable`) get a filter box.
 * - ARIA combobox/listbox pattern; works with <label htmlFor> because the trigger takes the `id`.
 */
import { Check, ChevronDown, Search } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

const cx = (...parts: (string | false | null | undefined)[]) =>
  parts.filter(Boolean).join(" ");

export type SelectOption<V extends string = string> = {
  value: V;
  label: ReactNode;
  /** Plain text used for type-to-jump and filtering when `label` is not a string. */
  text?: string;
  description?: ReactNode;
  disabled?: boolean;
};

const textOf = (o: SelectOption) =>
  o.text ?? (typeof o.label === "string" ? o.label : String(o.value));

export function Select<V extends string = string>({
  value,
  onChange,
  options,
  placeholder = "Select…",
  id,
  name,
  disabled,
  className,
  variant = "default",
  searchable,
  prefix,
  "aria-label": ariaLabel,
  "aria-describedby": ariaDescribedBy,
}: {
  value: V | "";
  onChange: (value: V) => void;
  options: SelectOption<V>[];
  placeholder?: string;
  id?: string;
  name?: string;
  disabled?: boolean;
  className?: string;
  /** `ghost` drops the border, for a select sitting inside another control. */
  variant?: "default" | "ghost";
  searchable?: boolean;
  /** Muted text shown before the value inside the trigger, e.g. "Depth". */
  prefix?: ReactNode;
  "aria-label"?: string;
  "aria-describedby"?: string;
}) {
  const auto = useId();
  const triggerId = id ?? `select-${auto}`;
  const listId = `${triggerId}-list`;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [query, setQuery] = useState("");
  const [pos, setPos] = useState<{
    left: number;
    width: number;
    top?: number;
    bottom?: number;
    maxHeight: number;
  } | null>(null);
  const typed = useRef({ text: "", at: 0 });

  const withSearch = searchable ?? options.length > 10;
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q
      ? options.filter((o) => textOf(o).toLowerCase().includes(q))
      : options;
  }, [options, query]);
  const selected = options.find((o) => o.value === value);

  const place = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const gap = 6;
    const below = window.innerHeight - r.bottom - gap - 8;
    const above = r.top - gap - 8;
    const want = 320;
    const up = below < Math.min(want, 200) && above > below;
    const width = Math.max(r.width, 200);
    const left = Math.min(r.left, window.innerWidth - width - 8);
    setPos(
      up
        ? {
            left,
            width,
            bottom: window.innerHeight - r.top + gap,
            maxHeight: Math.min(want, above),
          }
        : {
            left,
            width,
            top: r.bottom + gap,
            maxHeight: Math.min(want, below),
          },
    );
  }, []);

  const openList = (startAt?: number) => {
    if (disabled) return;
    const idx = options.findIndex((o) => o.value === value);
    setQuery("");
    setActive(startAt ?? (idx >= 0 ? idx : firstEnabled(options, 0, 1)));
    place();
    setOpen(true);
  };
  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) triggerRef.current?.focus();
  };
  const pick = (o: SelectOption<V> | undefined) => {
    if (!o || o.disabled) return;
    onChange(o.value);
    close();
  };

  useLayoutEffect(() => {
    if (!open) return;
    const onMove = () => place();
    window.addEventListener("resize", onMove);
    window.addEventListener("scroll", onMove, true);
    return () => {
      window.removeEventListener("resize", onMove);
      window.removeEventListener("scroll", onMove, true);
    };
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    if (withSearch) searchRef.current?.focus();
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!listRef.current?.contains(t) && !triggerRef.current?.contains(t))
        close(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open, withSearch]);

  // Keep the active option in view.
  useEffect(() => {
    if (!open || active < 0) return;
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  const onKey = (e: KeyboardEvent) => {
    const list = open ? shown : options;
    if (!open) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) {
        e.preventDefault();
        openList();
      } else if (e.key.length === 1 && /\S/.test(e.key)) {
        // Closed type-to-select, like a native select.
        const i = jump(list, e.key, value);
        if (i >= 0) onChange(list[i].value);
      }
      return;
    }
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        setActive((i) => firstEnabled(list, i + 1, 1, i));
        break;
      case "ArrowUp":
        e.preventDefault();
        setActive((i) => firstEnabled(list, i - 1, -1, i));
        break;
      case "Home":
        e.preventDefault();
        setActive(firstEnabled(list, 0, 1));
        break;
      case "End":
        e.preventDefault();
        setActive(firstEnabled(list, list.length - 1, -1));
        break;
      case "Enter":
        e.preventDefault();
        pick(list[active]);
        break;
      case " ":
        if (!withSearch) {
          e.preventDefault();
          pick(list[active]);
        }
        break;
      case "Escape":
        e.preventDefault();
        close();
        break;
      case "Tab":
        close(false);
        break;
      default:
        if (!withSearch && e.key.length === 1 && /\S/.test(e.key)) {
          const now = Date.now();
          const t = typed.current;
          t.text = now - t.at < 700 ? t.text + e.key : e.key;
          t.at = now;
          const i = list.findIndex(
            (o) =>
              !o.disabled &&
              textOf(o).toLowerCase().startsWith(t.text.toLowerCase()),
          );
          if (i >= 0) setActive(i);
        }
    }
  };

  const activeId =
    open && active >= 0 && shown[active] ? `${listId}-${active}` : undefined;

  return (
    <>
      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={withSearch ? undefined : activeId}
        aria-label={ariaLabel}
        aria-describedby={ariaDescribedBy}
        disabled={disabled}
        onClick={() => (open ? close() : openList())}
        onKeyDown={onKey}
        className={cx(
          "group inline-flex w-full min-w-0 items-center gap-2 text-left text-sm transition-[border-color,box-shadow,background-color] disabled:cursor-not-allowed disabled:opacity-60",
          variant === "default" &&
            "min-h-10 rounded-lg border border-line bg-surface px-3 shadow-[0_1px_2px_rgba(0,0,0,0.04)] hover:border-line-strong focus-visible:border-line-strong focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-black/5 max-sm:min-h-11",
          variant === "default" &&
            open &&
            "border-line-strong ring-4 ring-black/5",
          variant === "ghost" &&
            "min-h-9 rounded-md px-1 font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-black/10",
          className,
        )}
      >
        {prefix && (
          <span className="shrink-0 font-normal text-muted">{prefix}</span>
        )}
        <span
          className={cx(
            "min-w-0 flex-1 truncate",
            !selected && "text-muted/90",
          )}
        >
          {selected ? selected.label : placeholder}
        </span>
        <ChevronDown
          className={cx(
            "size-4 shrink-0 text-muted transition-transform duration-150",
            open && "rotate-180",
          )}
          aria-hidden
        />
      </button>
      {name && <input type="hidden" name={name} value={value} />}
      {open &&
        pos &&
        createPortal(
          <div
            ref={listRef}
            className="fixed z-[100] flex flex-col overflow-hidden rounded-xl border border-line bg-surface text-sm text-foreground shadow-[0_12px_32px_rgba(0,0,0,0.12),0_2px_6px_rgba(0,0,0,0.05)] [animation:select-in_120ms_ease-out]"
            style={{
              left: pos.left,
              width: pos.width,
              top: pos.top,
              bottom: pos.bottom,
              maxHeight: pos.maxHeight,
            }}
          >
            {withSearch && (
              <div className="relative border-b border-line p-1.5">
                <Search
                  className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-muted"
                  aria-hidden
                />
                <input
                  ref={searchRef}
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setActive(0);
                  }}
                  onKeyDown={onKey}
                  placeholder="Search…"
                  aria-label="Search options"
                  aria-controls={listId}
                  aria-activedescendant={activeId}
                  className="w-full rounded-lg bg-hover py-2 pl-8 pr-2 text-sm placeholder:text-muted focus:outline-none"
                />
              </div>
            )}
            <div
              id={listId}
              role="listbox"
              aria-labelledby={ariaLabel ? undefined : triggerId}
              aria-label={ariaLabel}
              className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1"
            >
              {shown.length === 0 && (
                <p className="px-2.5 py-3 text-[13px] text-muted">
                  No matches.
                </p>
              )}
              {shown.map((o, i) => {
                const isSel = o.value === value;
                return (
                  <div
                    key={o.value}
                    id={`${listId}-${i}`}
                    data-index={i}
                    role="option"
                    aria-selected={isSel}
                    aria-disabled={o.disabled || undefined}
                    onPointerMove={() =>
                      !o.disabled && active !== i && setActive(i)
                    }
                    onPointerDown={(e) => e.preventDefault()}
                    onClick={() => pick(o)}
                    className={cx(
                      "flex min-h-9 cursor-pointer select-none items-center gap-2.5 rounded-lg px-2.5 py-1.5",
                      i === active && "bg-hover",
                      o.disabled && "cursor-not-allowed opacity-50",
                    )}
                  >
                    <span className="min-w-0 flex-1">
                      <span
                        className={cx("block truncate", isSel && "font-medium")}
                      >
                        {o.label}
                      </span>
                      {o.description && (
                        <span className="block text-[12px] leading-snug text-muted">
                          {o.description}
                        </span>
                      )}
                    </span>
                    <Check
                      className={cx(
                        "size-4 shrink-0",
                        isSel ? "text-foreground" : "invisible",
                      )}
                      aria-hidden
                    />
                  </div>
                );
              })}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

function firstEnabled(
  list: SelectOption[],
  from: number,
  step: 1 | -1,
  fallback = -1,
): number {
  for (let i = from; i >= 0 && i < list.length; i += step)
    if (!list[i].disabled) return i;
  return fallback;
}

function jump(list: SelectOption[], key: string, current: string): number {
  const k = key.toLowerCase();
  const start = list.findIndex((o) => o.value === current) + 1;
  for (let n = 0; n < list.length; n++) {
    const i = (start + n) % list.length;
    if (!list[i].disabled && textOf(list[i]).toLowerCase().startsWith(k))
      return i;
  }
  return -1;
}
