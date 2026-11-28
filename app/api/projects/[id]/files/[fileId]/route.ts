
import { readProject, route, HttpError, type Ctx } from '@/lib/server/api';
import { db } from '@/lib/server/db';
import { uploadBytes, type Upload } from '@/lib/server/intake';
export const GET = route(
  async (request, ctx: Ctx<{ id: string; fileId: string }>) => {
    const { project } = await readProject(request, ctx);
    const { fileId } = await ctx.params;
    const found = await db.get<Upload>('uploads', fileId);
    const file = found?.project_id === project.id ? found : undefined;
    if (!file) throw new HttpError(404, 'File not found.');
    return new Response(new Uint8Array(await uploadBytes(file)), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${file.filename.replace(/["\r\n]/g, '')}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  },
);
