import { z } from 'zod';
import { body, found, route } from '@/lib/http';
import { deleteGap, getGap, listEvidence, updateGap } from '@/lib/store';

export const GET = route(async (_request, ctx: RouteContext<'/api/gaps/[gapId]'>) => {
  const { gapId } = await ctx.params;
  const gap = found(await getGap(gapId), 'Gap not found.');
  return Response.json({ gap, evidence: await listEvidence(gapId) });
});

const Patch = z.object({
  status: z.enum(['candidate', 'provisional', 'supported', 'partially_addressed', 'addressed', 'rejected']).optional(),
  saved: z.boolean().optional(),
  notes: z.string().max(5000).nullable().optional(),
});

export const PATCH = route(async (request, ctx: RouteContext<'/api/gaps/[gapId]'>) => {
  const { gapId } = await ctx.params;
  found(await getGap(gapId), 'Gap not found.');
  return Response.json({ gap: await updateGap(gapId, await body(request, Patch)) });
});

export const DELETE = route(async (_request, ctx: RouteContext<'/api/gaps/[gapId]'>) => {
  const { gapId } = await ctx.params;
  found(await getGap(gapId), 'Gap not found.');
  await deleteGap(gapId);
  return Response.json({ ok: true });
});
