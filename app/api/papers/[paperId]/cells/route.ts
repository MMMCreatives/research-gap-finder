import { z } from 'zod';
import { VISIBLE_COLUMNS } from '@/lib/engine/discover';
import { body, found, route } from '@/lib/http';
import { editCell, getPaper } from '@/lib/store';

const keys = VISIBLE_COLUMNS.map((c) => c.key) as [string, ...string[]];

/** A correction by the user. It is kept over later extractions. */
export const PATCH = route(async (request, ctx: RouteContext<'/api/papers/[paperId]/cells'>) => {
  const { paperId } = await ctx.params;
  found(await getPaper(paperId), 'Paper not found.');
  const { key, value } = await body(request, z.object({ key: z.enum(keys), value: z.string().trim().max(2000).nullable() }));
  await editCell(paperId, key, value || null);
  return Response.json({ ok: true });
});
