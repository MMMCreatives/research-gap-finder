import { VISIBLE_COLUMNS } from '@/lib/engine/discover';
import { route } from '@/lib/http';
import { listCells, listPapers } from '@/lib/store';

export const GET = route(async (_request, ctx: RouteContext<'/api/projects/[id]/matrix'>) => {
  const { id } = await ctx.params;
  const [papers, cells] = await Promise.all([listPapers(id, 'included'), listCells(id)]);
  const visible = new Set(VISIBLE_COLUMNS.map((c) => c.key));
  return Response.json({
    columns: VISIBLE_COLUMNS.map(({ key, label, instruction }) => ({ key, label, instruction })),
    papers,
    cells: cells.filter((c) => visible.has(c.column_key)),
  });
});
