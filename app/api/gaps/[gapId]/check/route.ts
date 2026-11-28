import { checkGap } from '@/lib/engine/check';
import { found, route } from '@/lib/http';
import { getGap } from '@/lib/store';

/** Runs the gap's check searches and judges the results (usually 10 to 60 seconds). */
export const POST = route(async (_request, ctx: RouteContext<'/api/gaps/[gapId]/check'>) => {
  const { gapId } = await ctx.params;
  found(await getGap(gapId), 'Gap not found.');
  const check = await checkGap(gapId);
  return Response.json({ check, gap: await getGap(gapId) });
});
