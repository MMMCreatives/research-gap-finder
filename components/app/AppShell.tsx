'use client';

/**
 * Workspace frame: sidebar on a neutral frame, with the header and page inside a white rounded
 * card. On small screens the sidebar opens as a drawer from the header.
 */
import Link from '@/lib/nav/link';
import { usePathname, useRouter } from '@/lib/nav';
import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import {
  Bookmark,
  ChevronsLeft,
  ChevronsRight,
  ExternalLink,
  FolderOpen,
  GitBranch,
  Home,
  LogOut,
  Menu,
  Plus,
  X,
} from 'lucide-react';
import { api, useApi } from '@/lib/client/api';
import { Logo } from '../Logo';
import { GITHUB_URL, HOSTED_URL } from '@/lib/edition';
import { Avatar, cx } from '../ui';

export type Me = {
  user: {
    id: string;
    name: string;
    email: string;
    plan: string;
    level: string | null;
    discipline: string | null;
  } | null;
  usage: any;
  ai: boolean;
  /** True when APP_PASSWORD protects this instance (signing out then makes sense). */
  auth?: boolean;
};
const MeContext = createContext<{ me: Me | null; reload: () => void }>({
  me: null,
  reload: () => {},
});
export const useMe = () => useContext(MeContext);

const NAV = [
  { href: '/app/home', label: 'Home', icon: Home },
  { href: '/app/projects', label: 'Projects', icon: FolderOpen },
  { href: '/app/saved-gaps', label: 'Saved gaps', icon: Bookmark },
];
const NAV_BOTTOM = [
  { href: HOSTED_URL, label: 'Hosted edition', icon: ExternalLink },
  { href: GITHUB_URL, label: 'GitHub', icon: GitBranch },
];

const itemClass = (active: boolean, compact: boolean) =>
  cx(
    'flex min-h-9 items-center gap-2.5 rounded-lg px-3 text-sm transition-colors',
    active
      ? 'bg-surface font-medium text-foreground shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
      : 'text-foreground/75 hover:bg-black/5 hover:text-foreground',
    compact && 'justify-center px-0',
  );

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { data, reload } = useApi<Me>('/api/auth/me');
  const [collapsed, setCollapsed] = useState(false);
  // The drawer belongs to the page it was opened on, so navigating closes it.
  const [drawerPath, setDrawerPath] = useState<string | null>(null);
  const drawer = drawerPath === pathname;
  const setDrawer = (open: boolean) => setDrawerPath(open ? pathname : null);

  useEffect(() => {
    queueMicrotask(() => {
      try {
        setCollapsed(localStorage.getItem('rg-sidebar') === '1');
      } catch {
        /* ignore */
      }
    });
  }, []);
  useEffect(() => {
    if (data && !data.user)
      router.replace(`/login?next=${encodeURIComponent(pathname)}`);
  }, [data, pathname, router]);

  const toggle = () => {
    setCollapsed((c) => {
      try {
        localStorage.setItem('rg-sidebar', c ? '0' : '1');
      } catch {
        /* ignore */
      }
      return !c;
    });
  };
  const logout = async () => {
    await api('/api/auth/logout', { method: 'POST' });
    router.push('/login');
  };

  const nav = (compact: boolean) => (
    <nav
      aria-label="Workspace"
      className="flex h-full flex-col gap-0.5 px-3 py-4"
    >
      <Link
        href="/app/home"
        className={cx(
          'mb-4 flex items-center px-2',
          compact && 'justify-center px-0',
        )}
      >
        <Logo compact={compact} subtitle="Find, validate & develop gaps" />
      </Link>
      <Link
        href="/app/new"
        className={cx(
          'mb-4 flex min-h-10 items-center justify-center gap-2 rounded-lg bg-ink text-sm font-medium text-white shadow-sm hover:bg-ink-strong',
          compact ? 'px-0' : 'px-4',
        )}
        aria-label="New research"
      >
        <Plus className="size-4" aria-hidden />
        {!compact && 'New research'}
      </Link>
      {NAV.map(({ href, label, icon: Icon }) => {
        const active =
          pathname === href ||
          (href !== '/app/home' && pathname.startsWith(href)) ||
          (href === '/app/projects' && pathname.startsWith('/app/project/'));
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? 'page' : undefined}
            title={compact ? label : undefined}
            className={itemClass(active, compact)}
          >
            <Icon
              className={cx(
                'size-4 shrink-0',
                active ? 'text-foreground' : 'text-muted',
              )}
              aria-hidden
            />
            {!compact && label}
          </Link>
        );
      })}
      <div className="my-3 border-t border-black/[0.07]" />
      {NAV_BOTTOM.map(({ href, label, icon: Icon }) => (
        <a
          key={label}
          href={href}
          target="_blank"
          rel="noreferrer"
          title={compact ? label : undefined}
          className={itemClass(false, compact)}
        >
          <Icon className="size-4 shrink-0 text-muted" aria-hidden />
          {!compact && label}
        </a>
      ))}
      <div className="mt-auto border-t border-black/[0.07] pt-3">
        {!compact && data?.user && data.auth && (
          <div className="flex items-center gap-2.5 px-2">
            <Avatar name={data.user.name} round />
            <p className="min-w-0 text-[13px] font-medium">
              <span className="block truncate">{data.user.name}</span>
              <span className="block truncate text-[12px] font-normal text-muted">
                {data.user.email}
              </span>
            </p>
          </div>
        )}
        {data?.auth && <button
          onClick={logout}
          className={cx(
            'mt-2 flex min-h-9 w-full items-center gap-2.5 rounded-lg px-3 text-sm text-muted hover:bg-black/5 hover:text-foreground',
            compact && 'justify-center px-0',
          )}
          title="Sign out"
        >
          <LogOut className="size-4" aria-hidden />
          {!compact && 'Sign out'}
        </button>}
      </div>
    </nav>
  );

  return (
    <MeContext
      value={{
        me: data,
        reload: () => {
          void reload();
        },
      }}
    >
      <div className="app-theme flex min-h-screen bg-frame text-foreground">
        {/* Covers the frame gap above the card while the page scrolls under the sticky header. */}
        <div
          className="pointer-events-none fixed inset-x-0 top-0 z-30 hidden h-2 bg-frame lg:block"
          aria-hidden
        />
        <aside
          className={cx(
            'sticky top-0 hidden h-screen shrink-0 lg:block',
            collapsed ? 'w-16' : 'w-60',
          )}
        >
          {nav(collapsed)}
          <button
            onClick={toggle}
            className="absolute -right-1 top-20 z-40 grid size-6 place-items-center rounded-full border border-line bg-surface text-muted shadow-sm hover:text-foreground"
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {collapsed ? (
              <ChevronsRight className="size-3.5" />
            ) : (
              <ChevronsLeft className="size-3.5" />
            )}
          </button>
        </aside>
        {drawer && (
          <div
            className="fixed inset-0 z-50 lg:hidden"
            role="dialog"
            aria-modal="true"
            aria-label="Navigation"
          >
            <button
              className="absolute inset-0 bg-black/20 backdrop-blur-sm"
              onClick={() => setDrawer(false)}
              aria-label="Close navigation"
            />
            <div className="absolute inset-y-0 left-0 w-72 bg-frame shadow-xl">
              <button
                onClick={() => setDrawer(false)}
                className="absolute right-2 top-2 grid size-11 place-items-center rounded-lg hover:bg-black/5"
                aria-label="Close navigation"
              >
                <X className="size-5" />
              </button>
              {nav(false)}
            </div>
          </div>
        )}
        <div className="flex min-w-0 flex-1 flex-col lg:py-2 lg:pr-2">
          <div className="flex min-h-screen min-w-0 flex-1 flex-col bg-surface lg:min-h-[calc(100vh-1rem)] lg:rounded-xl lg:border lg:border-line lg:shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
            <header className="sticky top-0 z-20 flex h-[60px] shrink-0 items-center gap-2 border-b border-line bg-surface/90 px-4 backdrop-blur lg:top-2 lg:rounded-t-xl">
              <button
                onClick={() => setDrawer(true)}
                className="grid size-11 place-items-center rounded-lg hover:bg-hover lg:hidden"
                aria-label="Open navigation"
              >
                <Menu className="size-5" />
              </button>
              <span className="lg:hidden">
                <Logo />
              </span>
              <p className="hidden text-sm font-medium text-muted lg:block">
                Research workspace
              </p>
              <div className="ml-auto hidden items-center gap-3 whitespace-nowrap text-[13px] sm:flex">
                <span className="rounded-full border border-line bg-hover px-2.5 py-0.5 font-medium text-foreground/80">
                  Open Source Edition
                </span>
                <a
                  href={HOSTED_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium text-muted hover:text-foreground"
                >
                  Hosted edition
                </a>
              </div>
            </header>
            {/* Pages always render (each handles a 401 itself); signed-out visitors are redirected to sign in above. */}
            <main id="main" className="workspace-content min-w-0 flex-1">
              {data && !data.user ? (
                <div className="p-8 text-sm text-muted" role="status">
                  Redirecting to sign in…
                </div>
              ) : (
                children
              )}
            </main>
          </div>
        </div>
      </div>
    </MeContext>
  );
}
