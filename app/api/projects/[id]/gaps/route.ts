import { z } from 'zod';
import { basisKey } from '@/lib/research/detect';
import { body, found, HttpError, route } from '@/lib/http';
import { createGap, getProject, listGaps } from '@/lib/store';

export const GET = route(async (_request, ctx: RouteContext<'/api/projects/[id]/gaps'>) => {
  const { id } = await ctx.params;
  return Response.json({ gaps: await listGaps(id) });
});

/** Your own gap, to check against the literature like any other. */
export const POST = route(async (request, ctx: RouteContext<'/api/projects/[id]/gaps'>) => {
  const { id } = await ctx.params;
  const project = found(await getProject(id), 'Project not found.');
  const { statement } = await body(request, z.object({ statement: z.string().trim().min(10).max(1000) }));
  const gap = await createGap(id, {
    basis_key: basisKey(statement),
    title: statement.slice(0, 160),
    statement,
    origin: 'user',
    types: ['knowledge'],
    conditions: ['insufficient'],
    known: null,
    unresolved: statement,
    why_matters: null,
    blocks: null,
    boundaries: 'Your statement. Check it against the literature before relying on it.',
    basis: statement,
    checks: [`${project.topic} ${statement}`.slice(0, 300), statement.slice(0, 300)],
    described_by: 'user',
  });
  if (!gap) throw new HttpError(409, 'This project already has that gap.');
  return Response.json({ gap }, { status: 201 });
});
