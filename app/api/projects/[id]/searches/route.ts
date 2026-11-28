
import { z } from 'zod';
import { body, ok, readProject, route, writeProject, type Ctx } from '@/lib/server/api';
import { listSearches, recordSearch, upsertPaper } from '@/lib/server/papers';
import { searchSources } from '@/lib/research/sources';

export const GET = route(async (request: Request, ctx: Ctx<{ id: string }>) => {
  const { project } = await readProject(request, ctx);
  return ok({ searches: (await listSearches(project.id)).reverse() });
});

const Search = z.object({
  query: z.string().trim().min(2).max(250),
  groups: z.array(z.enum(['papers', 'medical', 'preprints'])).min(1).max(3).default(['papers']),
  fromYear: z.number().int().min(1800).max(2100).optional(),
  toYear: z.number().int().min(1800).max(2100).optional(),
  openAccess: z.boolean().optional(),
  limit: z.number().int().min(5).max(50).default(20),
});

/** A manual search: results join the project's screening queue with provenance. */
export const POST = route(async (request: Request, ctx: Ctx<{ id: string }>) => {
  const { project } = await writeProject(request, ctx);
  const input = await body(request, Search);
  const filters = { fromYear: input.fromYear, toYear: input.toYear, openAccess: input.openAccess };
  const result = await searchSources({ query: input.query, groups: input.groups, limit: input.limit, filters });
  const ids = new Map<string, string>();
  for (const r of result.runs) ids.set(r.provider, await recordSearch({ projectId: project.id, purpose: 'manual', query: input.query, provider: r.provider, filters, found: r.count, newPapers: 0, status: r.status, error: r.error }));
  let added = 0;
  const papers = [];
  for (const paper of result.papers) {
    const sid = ids.get(paper.providers[0]) ?? [...ids.values()][0];
    const { paper: stored, isNew } = await upsertPaper(project.id, paper, { search_id: sid, query: input.query, provider: paper.providers.join('+'), purpose: 'manual search' }, 'manual');
    if (isNew) added += 1;
    papers.push({ ...stored, isNew });
  }
  return ok({ papers, runs: result.runs, added });
});
