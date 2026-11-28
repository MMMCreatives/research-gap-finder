import { found, route } from '@/lib/http';
import { llmAvailable } from '@/lib/llm';
import { deleteProject, getProject, latestRun } from '@/lib/store';

export const GET = route(async (_request, ctx: RouteContext<'/api/projects/[id]'>) => {
  const { id } = await ctx.params;
  const project = found(await getProject(id), 'Project not found.');
  return Response.json({ project, run: await latestRun(id), ai: llmAvailable() });
});

export const DELETE = route(async (_request, ctx: RouteContext<'/api/projects/[id]'>) => {
  const { id } = await ctx.params;
  found(await getProject(id), 'Project not found.');
  await deleteProject(id);
  return Response.json({ ok: true });
});
