/**
 * The workspace (/app/*) as a single-page app, mounted client-side by app/app/[[...path]]/page.tsx.
 * Layouts stay mounted while you move between their pages (AppShell keeps the session, ProjectShell
 * keeps the loaded project), as they did under the Next.js App Router.
 */
import { Fragment, lazy, Suspense, useEffect, type ComponentType, type ReactNode } from 'react';
import { ParamsProvider, registerSpa, usePathname, useRouter } from '@/lib/nav';
import { PageLoader } from '@/components/ui';
import { handles, matchPath, type RouteDef } from './routes';

import { LAYOUTS, PAGES } from './pages';

type Module = { default: ComponentType };

// This module only loads in the workspace page, so links and router calls handle /app/* from the start
// (a page's redirect effect can run before any effect of this component would).
registerSpa({ handles });

const lazyPages = new Map<string, ComponentType>();
function pageComponent(file: string) {
  if (!lazyPages.has(file)) lazyPages.set(file, lazy(PAGES[file] as () => Promise<Module>));
  return lazyPages.get(file)!;
}

/** Layout files from the outermost in, each with the URL prefix it is keyed by. */
function layoutsFor(route: RouteDef, params: Record<string, string>) {
  const chain: { Layout: ComponentType<{ children: ReactNode }>; key: string }[] = [];
  for (let depth = 0; depth <= route.segments.length; depth++) {
    const dir = route.segments.slice(0, depth);
    const file = `/workspace/${dir.length ? `${dir.join('/')}/` : ''}layout.tsx`;
    const mod = LAYOUTS[file];
    // A dynamic segment's layout remounts when its value changes (another project), as in Next.
    const key = dir.map((s) => (s.startsWith('[') ? params[s.slice(1, -1)] : s)).join('/');
    if (mod) chain.push({ Layout: mod.default, key });
  }
  return chain;
}

function Redirect({ to }: { to: string }) {
  const router = useRouter();
  useEffect(() => router.replace(to), [router, to]);
  return null;
}

function NotFound() {
  return (
    <div className="mx-auto max-w-xl px-4 py-24 text-center">
      <h1 className="text-2xl font-semibold">This page could not be found.</h1>
      <a href="/app/home" className="mt-4 inline-block text-brand hover:underline">Back to your workspace</a>
    </div>
  );
}

export default function WorkspaceApp() {
  const pathname = usePathname();
  const match = matchPath(pathname);

  if (match.kind === 'redirect') return <Redirect to={match.to} />;
  if (match.kind === 'none') return <NotFound />;

  const Page = pageComponent(match.route.file);
  let tree: ReactNode = (
    <Suspense fallback={<PageLoader />}>
      {/* Page components are created once per file and cached in lazyPages, not per render. */}
      {/* eslint-disable-next-line react-hooks/static-components */}
      <Page key={pathname} />
    </Suspense>
  );
  for (const { Layout, key } of layoutsFor(match.route, match.params).reverse()) {
    tree = <Fragment key={key}><Layout>{tree}</Layout></Fragment>;
  }
  return <ParamsProvider params={match.params}>{tree}</ParamsProvider>;
}
