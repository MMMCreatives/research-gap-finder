
import { z } from 'zod';
import {
  body,
  ok,
  route,
  writeProject,
  HttpError,
  type Ctx,
} from '@/lib/server/api';
import {
  importPapers,
  parseBibliography,
  storePdf,
} from '@/lib/server/intake';
const Schema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('bibliography'),
    text: z.string().min(3).max(2000000),
    format: z.enum(['bibtex', 'ris']),
  }),
]);
export const POST = route(async (request, ctx: Ctx<{ id: string }>) => {
  const { project, user } = await writeProject(request, ctx);
  if (Number(request.headers.get('content-length')) > 22 * 1024 * 1024)
    throw new HttpError(413, 'Upload at most 20 MB per file.');
  if (request.headers.get('content-type')?.includes('multipart/form-data')) {
    const form = await request.formData();
    const file = form.get('file');
    if (!(file instanceof File))
      return ok({ error: 'Choose a PDF.' }, { status: 400 });
    return ok(await storePdf(project.id, user, file), { status: 201 });
  }
  const input = await body(request, Schema);
  return ok(
    await importPapers(
      project.id,
      parseBibliography(input.text, input.format),
      'Bibliography import',
    ),
  );
});
