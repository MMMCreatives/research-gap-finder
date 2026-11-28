import { z } from 'zod';
import { body, found, route } from '@/lib/http';
import { importBibliography, importDoi } from '@/lib/intake';
import { getProject, listPapers, touchProject } from '@/lib/store';

export const GET = route(async (_request, ctx: RouteContext<'/api/projects/[id]/papers'>) => {
  const { id } = await ctx.params;
  return Response.json({ papers: await listPapers(id) });
});

const Import = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('doi'), value: z.string().trim().min(6).max(300) }),
  z.object({ kind: z.enum(['bibtex', 'ris']), value: z.string().min(10).max(5_000_000) }),
]);

export const POST = route(async (request, ctx: RouteContext<'/api/projects/[id]/papers'>) => {
  const { id } = await ctx.params;
  found(await getProject(id), 'Project not found.');
  const input = await body(request, Import);
  if (input.kind === 'doi') {
    const { paper, created } = await importDoi(id, input.value);
    await touchProject(id);
    return Response.json({ paper, created }, { status: created ? 201 : 200 });
  }
  const result = await importBibliography(id, input.value, input.kind);
  await touchProject(id);
  return Response.json(result, { status: 201 });
});
