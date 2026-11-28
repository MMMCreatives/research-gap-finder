/**
 * Client navigation for React components, replacing next/navigation.
 *
 * Public pages are separate Astro pages, so navigation there is an ordinary page load. Inside the
 * workspace SPA (/app/*, see workspace/router.tsx) the router registers itself here, and links and
 * router calls to paths it handles change the URL with the History API instead of reloading.
 */
import { createContext, useContext, useMemo, useSyncExternalStore, type ReactNode } from 'react';

type Spa = { handles: (pathname: string) => boolean };
let spa: Spa | null = null;

/** Called by the workspace router while it is mounted. */
export function registerSpa(next: Spa | null) {
  spa = next;
}

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) window.addEventListener('popstate', notify);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener('popstate', notify);
  };
}

const currentHref = () => window.location.pathname + window.location.search;
/** Server render has no URL; components that read it render client-side only. */
const serverHref = () => '';

function useHref() {
  return useSyncExternalStore(subscribe, currentHref, serverHref);
}

/** True when the URL is handled by the mounted SPA, so it can be shown without a page load. */
export function isSpaUrl(href: string): URL | null {
  if (typeof window === 'undefined' || !spa) return null;
  const url = new URL(href, window.location.href);
  return url.origin === window.location.origin && spa.handles(url.pathname) ? url : null;
}

export function navigate(href: string, { replace = false, scroll = true } = {}) {
  const url = isSpaUrl(href);
  if (!url) {
    if (replace) window.location.replace(href);
    else window.location.assign(href);
    return;
  }
  if (replace) window.history.replaceState(null, '', url);
  else window.history.pushState(null, '', url);
  notify();
  if (url.hash) document.getElementById(decodeURIComponent(url.hash.slice(1)))?.scrollIntoView();
  else if (scroll) window.scrollTo(0, 0);
}

export type AppRouter = {
  push: (href: string, options?: { scroll?: boolean }) => void;
  replace: (href: string, options?: { scroll?: boolean }) => void;
  back: () => void;
  forward: () => void;
  /** Data is fetched on the client, so there is no server tree to refresh; kept for API parity. */
  refresh: () => void;
  prefetch: (href: string) => void;
};

const router: AppRouter = {
  push: (href, options) => navigate(href, { scroll: options?.scroll }),
  replace: (href, options) => navigate(href, { replace: true, scroll: options?.scroll }),
  back: () => window.history.back(),
  forward: () => window.history.forward(),
  refresh: () => notify(),
  prefetch: () => {},
};

export const useRouter = (): AppRouter => router;

export function usePathname(): string {
  const href = useHref();
  return href ? href.split('?')[0] : '/';
}

export function useSearchParams(): URLSearchParams {
  const href = useHref();
  const search = href.includes('?') ? href.slice(href.indexOf('?')) : '';
  return useMemo(() => new URLSearchParams(search), [search]);
}

type Params = Record<string, string>;
const ParamsContext = createContext<Params>({});

/** Supplies route params to useParams(): the SPA router per route, or an Astro page for its island. */
export function ParamsProvider({ params, children }: { params: Params; children: ReactNode }) {
  return <ParamsContext.Provider value={params}>{children}</ParamsContext.Provider>;
}

export function useParams<P extends Params = Params>(): P {
  return useContext(ParamsContext) as P;
}
