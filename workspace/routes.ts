/**
 * Route table for the workspace SPA, built from the folder structure the pages already use:
 * `workspace/project/[id]/gaps/page.tsx` serves `/app/project/:id/gaps`, wrapped in every
 * `layout.tsx` above it. Shared by the client router and the Astro page that serves /app/* (which
 * answers 404s and redirects on the server). Pages are listed in pages.ts.
 */
export const BASE = '/app';

/** Paths that only redirect, as the old `redirect()` pages did. */
const REDIRECTS: { pattern: string; to: (params: Record<string, string>) => string }[] = [
  { pattern: '', to: () => `${BASE}/home` },
  { pattern: 'project/[id]', to: (p) => `${BASE}/project/${encodeURIComponent(p.id)}/overview` },
];

export type RouteDef = { file: string; segments: string[] };

import { PAGES } from './pages';

const PAGE_FILES = Object.keys(PAGES);

const segmentsOf = (file: string) =>
  file.replace(/^\/workspace\/?/, '').replace(/\/?page\.tsx$/, '').split('/').filter(Boolean);

/** Static segments rank above dynamic ones, so `/gaps/compare` would beat `/gaps/[gapId]`. */
const rank = (segments: string[]) => segments.map((s) => (s.startsWith('[') ? '1' : '0')).join('');

export const ROUTES: RouteDef[] = PAGE_FILES.map((file) => ({ file, segments: segmentsOf(file) }))
  .sort((a, b) => rank(a.segments).localeCompare(rank(b.segments)));

function matchSegments(pattern: string[], parts: string[]): Record<string, string> | null {
  if (pattern.length !== parts.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < pattern.length; i++) {
    const seg = pattern[i];
    if (seg.startsWith('[') && seg.endsWith(']')) {
      try {
        params[seg.slice(1, -1)] = decodeURIComponent(parts[i]);
      } catch {
        return null;
      }
    } else if (seg !== parts[i]) return null;
  }
  return params;
}

const partsOf = (pathname: string) => {
  if (pathname !== BASE && !pathname.startsWith(`${BASE}/`)) return null;
  return pathname.slice(BASE.length).split('/').filter(Boolean);
};

export type Match =
  | { kind: 'page'; route: RouteDef; params: Record<string, string> }
  | { kind: 'redirect'; to: string }
  | { kind: 'none' };

export function matchPath(pathname: string): Match {
  const parts = partsOf(pathname.replace(/\/$/, '') || '/');
  if (!parts) return { kind: 'none' };
  for (const r of REDIRECTS) {
    const params = matchSegments(r.pattern.split('/').filter(Boolean), parts);
    if (params) return { kind: 'redirect', to: r.to(params) };
  }
  for (const route of ROUTES) {
    const params = matchSegments(route.segments, parts);
    if (params) return { kind: 'page', route, params };
  }
  return { kind: 'none' };
}

export const handles = (pathname: string) => partsOf(pathname) !== null;
