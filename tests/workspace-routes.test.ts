import { describe, expect, it } from 'vitest';
import { handles, matchPath, ROUTES } from '@/workspace/routes';

const page = (path: string) => {
  const m = matchPath(path);
  return m.kind === 'page' ? { segments: m.route.segments.join('/'), params: m.params } : m;
};

describe('workspace routes', () => {
  it('builds one route per workspace page file', () => {
    expect(ROUTES.length).toBe(12);
  });

  it('matches static and dynamic pages with decoded params', () => {
    expect(page('/app/home')).toEqual({ segments: 'home', params: {} });
    expect(page('/app/project/p1/gaps')).toEqual({ segments: 'project/[id]/gaps', params: { id: 'p1' } });
    expect(page('/app/project/p%201/gaps/g2')).toEqual({ segments: 'project/[id]/gaps/[gapId]', params: { id: 'p 1', gapId: 'g2' } });
    expect(page('/app/project/p1/literature/w9/')).toEqual({ segments: 'project/[id]/literature/[paperId]', params: { id: 'p1', paperId: 'w9' } });
  });

  it('redirects the former redirect-only pages', () => {
    expect(matchPath('/app')).toEqual({ kind: 'redirect', to: '/app/home' });
    expect(matchPath('/app/project/abc')).toEqual({ kind: 'redirect', to: '/app/project/abc/overview' });
  });

  it('answers none for unknown paths and paths outside /app', () => {
    expect(matchPath('/app/nope').kind).toBe('none');
    expect(matchPath('/app/project/a/b/c/d/e').kind).toBe('none');
    expect(matchPath('/application').kind).toBe('none');
    expect(handles('/app/anything')).toBe(true);
    expect(handles('/pricing')).toBe(false);
    expect(handles('/application')).toBe(false);
  });
});
