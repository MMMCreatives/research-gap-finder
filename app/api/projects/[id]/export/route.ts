import { EXPORT_FORMATS, exportFile, type ExportFormat } from '@/lib/export';
import { found, HttpError, route } from '@/lib/http';
import { getProject } from '@/lib/store';

export const GET = route(async (request, ctx: RouteContext<'/api/projects/[id]/export'>) => {
  const { id } = await ctx.params;
  found(await getProject(id), 'Project not found.');
  const format = new URL(request.url).searchParams.get('format') as ExportFormat;
  if (!EXPORT_FORMATS.includes(format)) throw new HttpError(400, `Choose a format: ${EXPORT_FORMATS.join(', ')}.`);
  const file = await exportFile(id, format);
  return new Response(file.body, {
    headers: {
      'Content-Type': file.type,
      'Content-Disposition': `attachment; filename="${file.name}"`,
      'Cache-Control': 'no-store',
    },
  });
});
