import { after } from 'next/server';
import { runDiscovery } from '@/lib/engine/discover';
import { found, HttpError, route } from '@/lib/http';
import { llmAvailable } from '@/lib/llm';
import { activeRun, createRun, getProject, latestRun } from '@/lib/store';

export const GET = route(async (_request, ctx: RouteContext<'/api/projects/[id]/runs'>) => {
  const { id } = await ctx.params;
  return Response.json({ run: await latestRun(id) });
});

/** Starts a quick run. It continues after the response, so the server must be a long-running Node process. */
export const POST = route(async (_request, ctx: RouteContext<'/api/projects/[id]/runs'>) => {
  const { id } = await ctx.params;
  found(await getProject(id), 'Project not found.');
  if (await activeRun(id)) throw new HttpError(409, 'A run is already in progress for this project.');
  const run = await createRun(id, llmAvailable());
  after(() => runDiscovery(run.id));
  return Response.json({ run }, { status: 202 });
});
