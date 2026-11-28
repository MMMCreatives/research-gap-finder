
/**
 * Account-level data: dashboard, saved gaps, settings and data export. `?view=` selects what to
 * return; every query is scoped to the signed-in user.
 */
import { z } from 'zod';
import { body, HttpError, ok, route } from '@/lib/server/api';
import { requireUser } from '@/lib/server/auth';
import { fullTextOf } from '@/lib/server/papers';
import { db, json, type FindOptions } from '@/lib/server/db';
import { listProjects } from '@/lib/server/projects';
import { usageSummary } from '@/lib/server/usage';
import { llmAvailable } from '@/lib/server/llm';

type Doc = Record<string, any>;
const byDesc = (field: string) => (a: Doc, b: Doc) => String(b[field] ?? '').localeCompare(String(a[field] ?? ''));

export const GET = route(async (request: Request) => {
  const user = await requireUser(request);
  const view = new URL(request.url).searchParams.get('view') ?? 'dashboard';
  const owned = await db.find<Doc>('projects', { owner_id: user.id });
  const titles = new Map(owned.map((p) => [p.id as string, p.title as string]));
  /** One query per project (single-field indexes only), concatenated. */
  const perProject = async (collection: string, where: Doc = {}, options?: FindOptions) =>
    (await Promise.all(owned.map((p) => db.find<Doc>(collection, { project_id: p.id, ...where }, options)))).flat();
  const countPerProject = async (collection: string, where: Doc) =>
    (await Promise.all(owned.map((p) => db.count(collection, { project_id: p.id, ...where })))).reduce((a, b) => a + b, 0);

  if (view === 'dashboard') {
    const projects = (await listProjects(user.id)).slice(0, 6);
    const [versions, allJobs, gaps] = await Promise.all([
      perProject('gap_versions', {}, { select: ['gap_id', 'change', 'created_at'] }),
      perProject('jobs', {}, { select: ['kind', 'status', 'stage', 'progress', 'message', 'updated_at'] }),
      perProject('gaps', {}, { select: ['code', 'title', 'saved'] }),
    ]);
    const gapById = new Map(gaps.map((g) => [g.id as string, g]));
    const activity = [
      ...versions
        .filter((v) => gapById.has(v.gap_id))
        .map((v) => {
          const g = gapById.get(v.gap_id)!;
          return { kind: 'version', created_at: v.created_at, detail: v.change, code: g.code, title: g.title, gap_id: g.id, project_id: g.project_id };
        }),
      ...allJobs.map((j) => ({ kind: 'job', created_at: j.updated_at, detail: j.message ?? null, code: j.kind, title: titles.get(j.project_id) ?? null, gap_id: null, project_id: j.project_id })),
    ]
      .sort(byDesc('created_at'))
      .slice(0, 12);
    const jobs = allJobs
      .filter((j) => ['queued', 'running', 'partial', 'failed'].includes(j.status))
      .sort(byDesc('updated_at'))
      .slice(0, 6)
      .map((j) => ({ id: j.id, kind: j.kind, status: j.status, stage: j.stage ?? null, progress: j.progress, message: j.message ?? null, project_id: j.project_id, title: titles.get(j.project_id) ?? null }));
    const totals = {
      projects: owned.filter((p) => !Number(p.archived)).length,
      saved: gaps.filter((g) => Number(g.saved) === 1).length,
      analyzed: await countPerProject('papers', { screening: 'included' }),
      running: allJobs.filter((j) => ['queued', 'running'].includes(j.status)).length,
      alerts: 0,
    };
    return ok({
      user,
      projects,
      activity,
      jobs,
      totals,
      usage: await usageSummary(user.id),
      ai: llmAvailable(),
    });
  }
  if (view === 'saved') {
    const gaps = (await perProject('gaps', { saved: 1 }))
      .sort(byDesc('updated_at'))
      .map((g) => ({
        ...g,
        project_title: titles.get(g.project_id) ?? null,
        types: json(g.types_json, []),
        types_json: undefined,
        assessment_json: undefined,
        conditions_json: undefined,
        checks_json: undefined,
      }));
    return ok({ gaps });
  }
  if (view === 'export') {
    // Your data, all of it, as JSON (export right).
    const data = {
      user,
      exportedAt: new Date().toISOString(),
      projects: owned,
      papers: await withFullText(await perProject('papers')),
      cells: await perProject('cells'),
      gaps: await perProject('gaps'),
      searches: await perProject('searches'),
      evidence: await perProject('gap_evidence'),
      validations: await perProject('gap_validations'),
      history: await perProject('gap_versions'),
      uploads: (await perProject('uploads')).map(({ id, project_id, paper_id, filename, size, mime, created_at }) => ({ id, project_id, paper_id, filename, size, mime, created_at })),
    };
    return new Response(JSON.stringify(data, null, 2), {
      headers: {
        'Content-Type': 'application/json',
        'Content-Disposition':
          'attachment; filename="research-gap-finder-export.json"',
        'Cache-Control': 'private, no-store',
      },
    });
  }
  throw new HttpError(400, 'Unknown view.');
});

/** Full texts in the export are read from Storage; bounded so one export stays a reasonable size. */
const EXPORT_FULLTEXT_MAX = 300;
async function withFullText(papers: Record<string, unknown>[]) {
  let included = 0;
  const out: Record<string, unknown>[] = [];
  for (const { fulltext_json: _legacy, ...paper } of papers) {
    const hasText = paper.fulltext_status === 'read' && (paper.fulltext_key || _legacy);
    if (!hasText) out.push(paper);
    else if (included >= EXPORT_FULLTEXT_MAX)
      out.push({ ...paper, fulltext: null, fulltext_note: `Full text omitted: the export includes at most ${EXPORT_FULLTEXT_MAX} full texts.` });
    else {
      included++;
      out.push({ ...paper, fulltext: await fullTextOf(String(paper.id)) });
    }
  }
  return out;
}

const Patch = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  level: z
    .enum(['undergraduate', 'masters', 'phd', 'academic', 'independent'])
    .nullable()
    .optional(),
  discipline: z.string().trim().max(80).nullable().optional(),
});

export const PATCH = route(async (request: Request) => {
  const user = await requireUser(request);
  const input = await body(request, Patch);
  const changes: Record<string, unknown> = {};
  if (input.name !== undefined) changes.name = input.name;
  if (input.level !== undefined) changes.level = input.level;
  if (input.discipline !== undefined) changes.discipline = input.discipline;
  if (Object.keys(changes).length) await db.update('users', user.id, changes);
  return ok({ ok: true });
});

