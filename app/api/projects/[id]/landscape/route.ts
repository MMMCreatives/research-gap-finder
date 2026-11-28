
/** Coverage matrix (two fields), trends by year, study types and themes for included papers. */
import { ok, readProject, route, type Ctx } from '@/lib/server/api';
import { coverage, listColumns } from '@/lib/server/matrix';
import { db } from '@/lib/server/db';

/** COUNT(*) GROUP BY `key`, as rows of `{ [key]: value, n }`. */
function groupCount<K extends string, R extends Record<string, unknown>>(rows: R[], key: K) {
  const counts = new Map<unknown, number>();
  for (const r of rows) counts.set(r[key] ?? null, (counts.get(r[key] ?? null) ?? 0) + 1);
  return [...counts].map(([value, n]) => ({ [key]: value, n }) as { [P in K]: R[K] | null } & { n: number });
}

export const GET = route(async (request: Request, ctx: Ctx<{ id: string }>) => {
  const { project } = await readProject(request, ctx);
  const sp = new URL(request.url).searchParams;
  const columns = await listColumns(project.id);
  const row = sp.get('row') ?? 'population';
  const column = sp.get('column') ?? 'design';
  const included = await db.find<{ year: number | null; study_type: string | null }>('papers', { project_id: project.id, screening: 'included' }, { select: ['year', 'study_type'] });
  // SQL ordering: NULL years first, then ascending.
  const years = groupCount(included, 'year').sort((a, b) => (a.year ?? -Infinity) - (b.year ?? -Infinity));
  const studyTypes = groupCount(included, 'study_type').sort((a, b) => b.n - a.n);
  const searches = await db.find<{ provider: string; status: string }>('searches', { project_id: project.id }, { select: ['provider', 'status'] });
  const sources = groupCount(searches, 'provider').map((s) => ({
    provider: s.provider as string,
    n: s.n,
    failed: searches.filter((x) => x.provider === s.provider && x.status === 'failed').length,
  }));
  const gapTypes = (await db.find<{ types_json: string; status: string; merged_into: string | null }>('gaps', [['project_id', '==', project.id], ['merged_into', '==', null]], { select: ['types_json', 'status', 'merged_into'] }))
    .map(({ types_json, status }) => ({ types_json, status }));
  return ok({ columns, row, column, coverage: columns.some((c) => c.key === row) && columns.some((c) => c.key === column) ? await coverage(project.id, row, column) : null, years, studyTypes, sources, gapTypes });
});
