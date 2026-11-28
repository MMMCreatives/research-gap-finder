
import { z } from 'zod';
import { body, ok, readProject, route, writeProject, type Ctx } from '@/lib/server/api';
import { createGap, listGaps } from '@/lib/server/gaps';
import { GAP_TYPES_ALL, CONDITIONS_ALL, type GapType, type EvidenceCondition } from '@/lib/research/taxonomy';

export const GET = route(async (request: Request, ctx: Ctx<{ id: string }>) => {
  const { project } = await readProject(request, ctx);
  const sp = new URL(request.url).searchParams;
  const gaps = await listGaps(project.id, { view: sp.get('view') ?? undefined, status: sp.get('status') ?? undefined, type: sp.get('type') ?? undefined, condition: sp.get('condition') ?? undefined, origin: sp.get('origin') ?? undefined, q: sp.get('q') ?? undefined });
  const sort = sp.get('sort');
  if (sort === 'evidence') gaps.sort((a, b) => b.evidenceCounts.supporting - a.evidenceCounts.supporting);
  if (sort === 'updated') gaps.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  const all = await listGaps(project.id, { view: 'all_including_closed' });
  const counts = {
    open: all.filter((g) => !g.merged_into && !['addressed', 'rejected'].includes(g.status)).length,
    supported: all.filter((g) => g.status === 'supported').length,
    provisional: all.filter((g) => g.status === 'provisional' || g.status === 'candidate').length,
    partial: all.filter((g) => g.status === 'partially_addressed').length,
    closed: all.filter((g) => ['addressed', 'rejected'].includes(g.status) || g.merged_into).length,
    saved: all.filter((g) => g.saved).length,
  };
  return ok({ gaps, counts });
});

const Create = z.object({
  title: z.string().trim().min(5).max(200),
  statement: z.string().trim().min(10).max(2000),
  types: z.array(z.enum(GAP_TYPES_ALL as [GapType, ...GapType[]])).min(1).max(4).default(['knowledge']),
  conditions: z.array(z.enum(CONDITIONS_ALL as [EvidenceCondition, ...EvidenceCondition[]])).max(4).default(['insufficient']),
});

/** Your own gap: starts as a candidate with no evidence until you challenge it. */
export const POST = route(async (request: Request, ctx: Ctx<{ id: string }>) => {
  const { project } = await writeProject(request, ctx);
  const input = await body(request, Create);
  const gap = await createGap(project.id, { ...input, origin: 'user', unresolved: input.statement, basis: input.statement, boundaries: 'Added by you; not yet checked against the literature.' }, 'user', 'Added by you');
  return ok({ gap }, { status: 201 });
});
