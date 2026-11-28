
import { z } from 'zod';
import { body, HttpError, ok, readProject, route, writeProject, type Ctx } from '@/lib/server/api';
import { listPapers, recordSearch, upsertPaper } from '@/lib/server/papers';
import { crossrefWork, semanticScholarPaper } from '@/lib/research/sources/providers';
import { doiKey } from '@/lib/research/sources/classify';
import { emptyPaper } from '@/lib/research/sources/types';
import { cellsFor } from '@/lib/server/matrix';
import { db } from '@/lib/server/db';

export const GET = route(async (request: Request, ctx: Ctx<{ id: string }>) => {
  const { project } = await readProject(request, ctx);
  const sp = new URL(request.url).searchParams;
  // Facet filters arrive as repeated or comma-separated params: ?year=2021,2022&method=rct
  const list = (key: string) => sp.getAll(key).flatMap((v) => v.split(',')).map((v) => v.trim()).filter(Boolean);
  const sort = sp.get('sort');
  const result = await listPapers(project.id, {
    screening: sp.get('screening') ?? undefined,
    q: sp.get('q') ?? undefined,
    limit: Number(sp.get('limit') ?? 50),
    offset: Number(sp.get('offset') ?? 0),
    year: list('year').map(Number).filter(Number.isFinite),
    method: list('method'),
    venue: sp.getAll('venue').filter(Boolean),
    tag: list('tag'),
    sort: sort === 'year_desc' || sort === 'year_asc' || sort === 'cited' ? sort : undefined,
  });
  const cells = sp.get('cells') === '1' ? await cellsFor(project.id, result.papers.map((p) => p.id)) : [];
  const ids = result.papers.map((p) => p.id);
  // Distinct gaps per listed paper (gap_evidence carries project_id).
  const gapLinks: Record<string, number> = {};
  if (ids.length) {
    const wanted = new Set(ids);
    const byPaper = new Map<string, Set<string>>();
    for (const e of await db.find<{ paper_id: string; gap_id: string }>('gap_evidence', { project_id: project.id }, { select: ['paper_id', 'gap_id'] }))
      if (wanted.has(e.paper_id)) byPaper.set(e.paper_id, (byPaper.get(e.paper_id) ?? new Set()).add(e.gap_id));
    for (const [paperId, gaps] of byPaper) gapLinks[paperId] = gaps.size;
  }
  return ok({ ...result, cells, gapLinks });
});

const Add = z.object({ doi: z.string().trim().min(6).max(200) });

/** Add a paper by DOI (Semantic Scholar record, else Crossref metadata). */
export const POST = route(async (request: Request, ctx: Ctx<{ id: string }>) => {
  const { project } = await writeProject(request, ctx);
  const { doi } = await body(request, Add);
  const clean = doiKey(doi);
  if (!clean) throw new HttpError(400, 'That does not look like a DOI (it should start with 10.).');
  let found = await semanticScholarPaper(`DOI:${clean}`).catch(() => null);
  if (!found) {
    const record = await crossrefWork(clean);
    if (!record) throw new HttpError(404, 'No record was found for that DOI at Semantic Scholar or Crossref.');
    found = { ...emptyPaper(`DOI:${clean}`, 'crossref'), title: record.title ?? 'Untitled', authors: record.authors.slice(0, 5).map((name) => ({ name })), year: record.year, venue: record.container, doi: clean, abstract: record.abstract, url: `https://doi.org/${clean}` };
  }
  const provider = found.providers.join('+');
  const searchId = await recordSearch({ projectId: project.id, purpose: 'manual', query: `DOI ${clean}`, provider, found: 1, newPapers: 0, status: 'ok' });
  const { paper, isNew } = await upsertPaper(project.id, found, { search_id: searchId, query: `DOI ${clean}`, provider, purpose: 'added by you' }, 'manual');
  return ok({ paper, isNew }, { status: isNew ? 201 : 200 });
});
