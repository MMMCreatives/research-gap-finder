import { z } from 'zod';
import { body, found, route } from '@/lib/http';
import { deletePaper, getPaper, setPaperStatus } from '@/lib/store';

export const PATCH = route(async (request, ctx: RouteContext<'/api/papers/[paperId]'>) => {
  const { paperId } = await ctx.params;
  found(await getPaper(paperId), 'Paper not found.');
  const { status } = await body(request, z.object({ status: z.enum(['pending', 'included', 'excluded']) }));
  await setPaperStatus(paperId, status, status === 'pending' ? null : 'Decided by you');
  return Response.json({ paper: await getPaper(paperId) });
});

export const DELETE = route(async (_request, ctx: RouteContext<'/api/papers/[paperId]'>) => {
  const { paperId } = await ctx.params;
  found(await getPaper(paperId), 'Paper not found.');
  await deletePaper(paperId);
  return Response.json({ ok: true });
});
