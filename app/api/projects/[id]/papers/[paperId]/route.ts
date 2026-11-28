
import { z } from 'zod';
import { body, ok, paperOr404, route, type Ctx } from '@/lib/server/api';
import { ownedProject, projectFor } from '@/lib/server/projects';
import {
  fullTextOf,
  screeningLog,
  setScreening,
  updatePaperNotes,
} from '@/lib/server/papers';
import { cellsFor, listColumns } from '@/lib/server/matrix';
import { db } from '@/lib/server/db';

type P = Ctx<{ id: string; paperId: string }>;

export const GET = route(async (request: Request, ctx: P) => {
  const { id, paperId } = await ctx.params;
  const { project } = await projectFor(request, id);
  const paper = await paperOr404(project.id, paperId);
  // Gap links for this paper, joined to their gaps in memory and ordered by gap code.
  const evidence = await db.find<{ gap_id: string; relation: string; quote: string | null }>(
    'gap_evidence',
    { paper_id: paper.id },
  );
  const gapRows = new Map(
    (await db.getMany<{ id: string; code: string; title: string }>('gaps', evidence.map((e) => e.gap_id))).map((g) => [g.id, g]),
  );
  const gaps = evidence
    .filter((e) => gapRows.has(e.gap_id))
    .map((e) => {
      const g = gapRows.get(e.gap_id)!;
      return { id: g.id, code: g.code, title: g.title, relation: e.relation, quote: e.quote ?? null };
    })
    .sort((a, b) => String(a.code).localeCompare(String(b.code)));
  const uploads = (
    await db.find<{ id: string; filename: string }>('uploads', { project_id: project.id, paper_id: paper.id })
  ).map(({ id, filename }) => ({ id, filename }));
  const edges = await db.find<{ source_id: string; target_id: string }>(
    'citation_edges',
    { project_id: project.id },
    { select: ['source_id', 'target_id'] },
  );
  const linked = [
    ...new Set(
      edges
        .filter((e) => e.source_id === paper.id || e.target_id === paper.id)
        .map((e) => (e.source_id === paper.id ? e.target_id : e.source_id)),
    ),
  ];
  const related = (
    await db.getMany<{ id: string; project_id: string; ref: string; title: string; year: number | null }>('papers', linked)
  )
    .filter((p) => p.project_id === project.id)
    .slice(0, 30)
    .map(({ id, ref, title, year }) => ({ id, ref, title, year }));
  const [fullText, cells, columns, screening] = await Promise.all([
    fullTextOf(paper.id),
    cellsFor(project.id, [paper.id]),
    listColumns(project.id),
    screeningLog(paper.id),
  ]);
  return ok({
    paper,
    uploads,
    related,
    fullText,
    cells,
    columns,
    screening,
    gaps,
  });
});

const Patch = z.object({
  screening: z.enum(['included', 'excluded', 'pending']).optional(),
  reason: z.string().trim().max(300).optional(),
  notes: z.string().max(5000).nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  fetchFullText: z.boolean().optional(),
});

export const PATCH = route(async (request: Request, ctx: P) => {
  const { id, paperId } = await ctx.params;
  const { project } = await ownedProject(request, id);
  const paper = await paperOr404(project.id, paperId);
  const input = await body(request, Patch);
  if (input.screening)
    await setScreening(
      paper.id,
      input.screening,
      input.reason?.trim() || `Set by you to ${input.screening}`,
      'user',
    );
  if (input.notes !== undefined || input.tags)
    await updatePaperNotes(paper.id, { notes: input.notes, tags: input.tags });
  let fullText: { status: string; url?: string | null } | undefined;
  // Fetching open-access full text is part of the hosted edition; upload the PDF instead.
  if (input.fetchFullText) fullText = { status: 'unavailable', url: paper.oa_url ?? paper.url };
  return ok({ ok: true, fullText });
});
