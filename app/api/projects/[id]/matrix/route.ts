
import { z } from 'zod';
import { body, idempotency, ok, paperOr404, readProject, route, writeProject, type Ctx } from '@/lib/server/api';
import { cellsFor, editCell, ensureColumns, removeColumn, revertCell } from '@/lib/server/matrix';
import { listPapers } from '@/lib/server/papers';
import { enqueueJob } from '@/lib/server/jobs';
import { HttpError } from '@/lib/server/http';

export const GET = route(async (request: Request, ctx: Ctx<{ id: string }>) => {
  const { project } = await readProject(request, ctx);
  const sp = new URL(request.url).searchParams;
  const columns = await ensureColumns(project.id);
  const { total, papers } = await listPapers(project.id, { screening: sp.get('screening') ?? 'included', limit: Number(sp.get('limit') ?? 25), offset: Number(sp.get('offset') ?? 0), q: sp.get('q') ?? undefined });
  return ok({ columns, total, papers, cells: await cellsFor(project.id, papers.map((p) => p.id)) });
});

const Action = z.discriminatedUnion('action', [
  z.object({ action: z.literal('add_column'), label: z.string().trim().min(2).max(60), instruction: z.string().trim().min(5).max(400) }),
  z.object({ action: z.literal('remove_column'), key: z.string().max(80) }),
  z.object({ action: z.literal('edit_cell'), paperId: z.string().max(80), key: z.string().max(80), value: z.string().max(2000).nullable() }),
  z.object({ action: z.literal('revert_cell'), paperId: z.string().max(80), key: z.string().max(80) }),
  // Pilot: run new or changed columns on up to five papers first, then extend to the rest.
  z.object({ action: z.literal('extract'), paperIds: z.array(z.string().max(80)).min(1).max(200), columnKeys: z.array(z.string().max(80)).max(30).optional(), force: z.boolean().default(false) }),
]);

export const POST = route(async (request: Request, ctx: Ctx<{ id: string }>) => {
  const { project, user } = await writeProject(request, ctx);
  const input = await body(request, Action);
  switch (input.action) {
    case 'add_column': throw new HttpError(403, 'Custom matrix columns are part of the hosted edition.');
    case 'remove_column': await removeColumn(project.id, input.key); return ok({ ok: true });
    case 'edit_cell': await paperOr404(project.id, input.paperId); await editCell(project.id, input.paperId, input.key, input.value); return ok({ ok: true });
    case 'revert_cell': await paperOr404(project.id, input.paperId); await revertCell(input.paperId, input.key); return ok({ ok: true });
    case 'extract': {
      for (const id of input.paperIds) await paperOr404(project.id, id);
      if (input.paperIds.length > 200) throw new HttpError(400, 'Extract at most 200 papers at a time.');
      const job = await enqueueJob({ projectId: project.id, ownerId: user.id, kind: 'extract', depth: project.depth, params: { paperIds: input.paperIds, columnKeys: input.columnKeys, force: input.force }, idempotencyKey: idempotency(request, `extract:${project.id}`), plan: user.plan, charge: false });
      return ok({ job }, { status: 202 });
    }
  }
});
