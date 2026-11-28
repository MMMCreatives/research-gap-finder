import { found, HttpError, route } from '@/lib/http';
import { importPdf } from '@/lib/intake';
import { getProject, touchProject } from '@/lib/store';

export const POST = route(async (request, ctx: RouteContext<'/api/projects/[id]/papers/pdf'>) => {
  const { id } = await ctx.params;
  found(await getProject(id), 'Project not found.');
  const form = await request.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File)) throw new HttpError(400, 'Attach a PDF in the "file" field.');
  const { paper, created } = await importPdf(id, new Uint8Array(await file.arrayBuffer()), file.name);
  await touchProject(id);
  return Response.json({ paper, created }, { status: created ? 201 : 200 });
});
